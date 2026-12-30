import { app } from 'electron'
import { convert } from 'html-to-text'
import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from 'imapflow'
import type { Readable } from 'node:stream'
import type { Attachment, Folder, Mail } from '../renderer/src/types'
import type { Account } from './account'

// Archivio e cestino arrivano nella tappa 4: per ora le cartelle si aprono sempre con readOnly, quindi leggere non cambia niente sul server.

const LIMIT = 100
const MAX_TEXT = 2 * 1024 * 1024
const FIELDS = { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true, labels: true } as const
const SPECIAL: Record<Exclude<Folder, 'inbox'>, string> = {
  sent: '\\Sent',
  archive: '\\All',
  trash: '\\Trash',
  spam: '\\Junk'
}

let account: Account | null = null
let client: ImapFlow | null = null
let connecting: Promise<ImapFlow> | null = null
let paths = new Map<Folder, string>()

function server() {
  // Solo per la prova automatica, mai nell'app installata.
  const port = app.isPackaged ? 0 : Number(process.env['POSTA_TEST_IMAP'] ?? 0)
  return port
    ? { host: '127.0.0.1', port, secure: false, doSTARTTLS: false }
    : { host: 'imap.gmail.com', port: 993, secure: true }
}

async function open(login: Account): Promise<ImapFlow> {
  const c = new ImapFlow({
    ...server(),
    auth: { user: login.email, pass: login.password },
    logger: false,
    connectionTimeout: 20_000,
    greetingTimeout: 20_000
  })
  // Senza questo, una caduta di rete chiuderebbe l'app.
  c.on('error', () => undefined)
  c.on('close', () => {
    if (client === c) client = null
  })
  await c.connect()
  const found = new Map<Folder, string>([['inbox', 'INBOX']])
  for (const box of await c.list()) {
    for (const [folder, use] of Object.entries(SPECIAL)) if (box.specialUse === use) found.set(folder as Folder, box.path)
  }
  paths = found
  return c
}

async function connected(): Promise<ImapFlow> {
  if (client?.usable) return client
  const login = account
  if (!login) throw new Error('Nessuna casella collegata.')
  connecting ??= open(login).finally(() => {
    connecting = null
  })
  const c = await connecting
  if (account !== login) {
    c.close()
    throw new Error('Nessuna casella collegata.')
  }
  client = c
  return c
}

export function use(next: Account | null): void {
  account = next
  drop()
}

/** Dopo la sospensione del computer la vecchia connessione è morta: se ne apre un'altra. */
export function drop(): void {
  const old = client
  client = null
  old?.close()
}

/** Prova indirizzo e password senza toccare la casella già collegata. */
export async function check(login: Account): Promise<void> {
  const c = await open(login)
  c.close()
}

async function inFolder<T>(folder: Folder, work: (c: ImapFlow) => Promise<T>): Promise<T> {
  const c = await connected()
  const path = paths.get(folder)
  if (!path)
    throw new Error('Gmail non mostra questa cartella. Nelle impostazioni di Gmail, in Etichette, attiva "Mostra in IMAP".')
  const lock = await c.getMailboxLock(path, { readOnly: true })
  try {
    return await work(c)
  } finally {
    lock.release()
  }
}

interface Contents {
  texts: { part: string; html: boolean }[]
  files: Attachment[]
}

function contents(node: MessageStructureObject | undefined, parent = ''): Contents {
  if (!node) return { texts: [], files: [] }
  const type = node.type.toLowerCase()
  if (type.startsWith('multipart/')) {
    const children = (node.childNodes ?? []).map((child) => contents(child, type))
    const files = children.flatMap((c) => c.files)
    if (type !== 'multipart/alternative') return { texts: children.flatMap((c) => c.texts), files }
    // Stesso testo in più versioni: si preferisce quella semplice.
    const versions = children.map((c) => c.texts).filter((t) => t.length > 0)
    return { texts: versions.find((t) => t.every((x) => !x.html)) ?? versions[0] ?? [], files }
  }
  const part = node.part ?? '1'
  const name = node.dispositionParameters?.['filename'] ?? node.parameters?.['name']
  const attached = node.disposition?.toLowerCase() === 'attachment'
  if (!attached && !name && (type === 'text/plain' || type === 'text/html'))
    return { texts: [{ part, html: type === 'text/html' }], files: [] }
  // Loghi e decorazioni dentro il testo, non documenti.
  if (!attached && parent === 'multipart/related' && type.startsWith('image/')) return { texts: [], files: [] }
  if (!attached && !name && type !== 'message/rfc822') return { texts: [], files: [] }
  const bytes = (node.size ?? 0) * (node.encoding?.toLowerCase() === 'base64' ? 0.73 : 1)
  return {
    texts: [],
    files: [{ name: name ?? (type === 'message/rfc822' ? 'Mail allegata.eml' : 'Documento'), size: fileSize(bytes), part }]
  }
}

function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toLocaleString('it-IT', { maximumFractionDigits: 1 })} MB`
}

function toMail(folder: Folder, m: FetchMessageObject): Mail {
  const from = m.envelope?.from?.[0]
  const date = new Date(m.internalDate ?? m.envelope?.date ?? 0)
  // I risultati della ricerca arrivano da "Tutti i messaggi": la cartella vera è nelle etichette.
  const shown = folder !== 'archive' ? folder : m.labels?.has('\\Inbox') ? 'inbox' : m.labels?.has('\\Sent') ? 'sent' : 'archive'
  return {
    id: `${folder}:${m.uid}`,
    folder: shown,
    categoryId: null,
    from: from?.name || from?.address || 'Mittente sconosciuto',
    address: from?.address ?? '',
    replyTo: m.envelope?.replyTo?.map((a) => a.address).filter(Boolean).join(', ') || undefined,
    to: (m.envelope?.to ?? []).map((a) => a.address ?? a.name ?? '').join(', '),
    subject: m.envelope?.subject || '(senza oggetto)',
    body: '',
    loaded: false,
    date: Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString(),
    unread: shown !== 'sent' && !m.flags?.has('\\Seen'),
    attachments: contents(m.bodyStructure).files
  }
}

async function matching(c: ImapFlow, folder: Folder, gmraw: string): Promise<Mail[]> {
  const uids = await c.search({ gmraw }, { uid: true })
  if (!uids) throw new Error('La ricerca non è riuscita.')
  if (uids.length === 0) return []
  const last = uids.sort((a, b) => a - b).slice(-LIMIT)
  return (await c.fetchAll(last, FIELDS, { uid: true })).map((m) => toMail(folder, m))
}

export function list(folder: Folder): Promise<Mail[]> {
  return inFolder(folder, async (c) => {
    if (folder === 'archive') return matching(c, folder, '-in:inbox -in:sent -in:drafts')
    await c.noop()
    const total = c.mailbox ? c.mailbox.exists : 0
    if (total === 0) return []
    return (await c.fetchAll(`${Math.max(1, total - LIMIT + 1)}:*`, FIELDS)).map((m) => toMail(folder, m))
  })
}

/** Cerca Gmail stesso: anche nel testo delle mail vecchie, senza scaricarle. */
export function search(query: string): Promise<Mail[]> {
  return inFolder('archive', (c) => matching(c, 'archive', `${query} -in:drafts`))
}

export function read(folder: Folder, uid: number): Promise<string> {
  return inFolder(folder, async (c) => {
    const m = await c.fetchOne(String(uid), { uid: true, bodyStructure: true }, { uid: true })
    if (!m) throw new Error('Questa mail non c’è più.')
    const pieces: string[] = []
    for (const { part, html } of contents(m.bodyStructure).texts) {
      const { content } = await c.download(String(uid), part, { uid: true, maxBytes: MAX_TEXT })
      if (!content) continue
      const chunks: Buffer[] = []
      for await (const chunk of content) chunks.push(chunk as Buffer)
      const text = Buffer.concat(chunks).toString('utf8')
      pieces.push(html ? plain(text) : text)
    }
    return pieces.join('\n\n').replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim() || '(Questa mail non contiene testo.)'
  })
}

/** Solo testo: niente immagini remote, che avviserebbero il mittente, e niente codice. */
function plain(html: string): string {
  return convert(html, {
    wordwrap: false,
    selectors: [
      { selector: 'img', format: 'skip' },
      { selector: 'a', options: { hideLinkHrefIfSameAsText: true, ignoreHref: true } }
    ]
  })
}

export function download(folder: Folder, uid: number, part: string, save: (content: Readable) => Promise<void>): Promise<void> {
  return inFolder(folder, async (c) => {
    const { content } = await c.download(String(uid), part, { uid: true })
    if (!content) throw new Error('Questo documento non c’è più.')
    await save(content)
  })
}

/** Serve a chi riceve: la risposta compare sotto la mail originale. */
export function thread(folder: Folder, uid: number): Promise<{ messageId: string; references: string[] } | null> {
  return inFolder(folder, async (c) => {
    const m = await c.fetchOne(String(uid), { uid: true, envelope: true, headers: ['references'] }, { uid: true })
    const messageId = m ? m.envelope?.messageId : undefined
    if (!m || !messageId) return null
    return { messageId, references: m.headers?.toString('latin1').match(/<[^<>\s]+>/g) ?? [] }
  })
}

export function explain(error: unknown): string {
  const e = error as { message?: string; authenticationFailed?: boolean; code?: string; responseStatus?: string }
  if (e.authenticationFailed) return 'Gmail non accetta l’indirizzo o la password. Serve la password per le app, non quella solita.'
  if (/^(ENOTFOUND|EAI_AGAIN|ECONN\w+|ENET\w+|EHOST\w+|ETIMEDOUT|EPIPE|NoConnection|EConnectionClosed|\w*(TIMEOUT|Timeout))$/.test(e.code ?? ''))
    return 'Non riesco a collegarmi a Gmail. Controlla che internet funzioni.'
  // Con un codice è un errore tecnico in inglese; senza, è uno dei nostri.
  if (e.code || e.responseStatus || !e.message) return 'Qualcosa non ha funzionato. Riprova tra poco.'
  return e.message
}
