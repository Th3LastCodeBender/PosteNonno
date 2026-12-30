import { app } from 'electron'
import { convert } from 'html-to-text'
import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from 'imapflow'
import type { Readable } from 'node:stream'
import type { Attachment, Contact, Flag, Folder, Mail, Move, Place, Tab } from '../renderer/src/types'
import type { Account } from './account'

// Su Gmail una mail è una sola e ha delle etichette: archiviare vuol dire togliere "Posta in arrivo",
// le etichette sono le stesse che si vedono nell'app. Ogni modifica tocca solo le mail scelte, trovate col loro codice Gmail,
// e niente viene mai cancellato per sempre: "Elimina" sposta nel cestino.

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
let categoryPaths = new Set<string>()
/** Dove si trova ogni mail, per non cercarla ogni volta. */
const where = new Map<string, Folder>()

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
  await readFolders(c)
  return c
}

async function readFolders(c: ImapFlow): Promise<void> {
  const found = new Map<Folder, string>([['inbox', 'INBOX']])
  const names = new Set<string>()
  for (const box of await c.list()) {
    // La libreria indovina anche dal nome: un'etichetta "Archivio" non è una cartella di Gmail.
    if (box.specialUse && box.specialUseSource === 'extension') {
      for (const [folder, use] of Object.entries(SPECIAL)) if (box.specialUse === use) found.set(folder as Folder, box.path)
    } else if (box.path !== 'INBOX' && !/^\[(Gmail|Google Mail)\]/i.test(box.path) && !box.flags.has('\\Noselect')) names.add(box.path)
  }
  paths = found
  categoryPaths = names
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
  where.clear()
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

async function inPath<T>(path: string, readOnly: boolean, work: (c: ImapFlow) => Promise<T>): Promise<T> {
  const c = await connected()
  const lock = await c.getMailboxLock(path, { readOnly })
  try {
    return await work(c)
  } finally {
    lock.release()
  }
}

async function pathOf(folder: Folder): Promise<string> {
  await connected()
  // "Inviate" e "Archivio" sono viste di "Tutti i messaggi".
  const path = paths.get(folder)
  if (!path)
    throw new Error('Gmail non mostra questa cartella. Nelle impostazioni di Gmail, in Etichette, attiva "Mostra in IMAP".')
  return path
}

async function find(c: ImapFlow, gid: string): Promise<number | null> {
  // Senza codice la ricerca prenderebbe tutte le mail.
  if (!/^\d{1,20}$/.test(gid)) throw new Error('Mail sconosciuta.')
  const uids = await c.search({ emailId: gid }, { uid: true })
  return uids && uids.length === 1 ? (uids[0] ?? null) : null
}

/** Più mail insieme. Il server cerca a gruppi, poi si ricontrolla codice per codice. */
async function findAll(c: ImapFlow, gids: string[]): Promise<number[]> {
  if (!gids.every((gid) => /^\d{1,20}$/.test(gid))) throw new Error('Mail sconosciuta.')
  const uids = new Map<string, number>()
  for (let i = 0; gids.length > 1 && i < gids.length; i += 20) {
    const wanted = new Set(gids.slice(i, i + 20))
    const some = await c.search({ or: [...wanted].map((emailId) => ({ emailId })) }, { uid: true })
    if (!some || some.length === 0) continue
    for (const m of await c.fetchAll(some, { uid: true }, { uid: true }))
      if (m.emailId && wanted.has(m.emailId)) uids.set(m.emailId, m.uid)
  }
  for (const gid of gids) {
    if (uids.has(gid)) continue
    const uid = await find(c, gid)
    if (uid) uids.set(gid, uid)
  }
  return [...uids.values()]
}

const GONE = 'Questa mail non c’è più.'

/** Lavora su una mail ovunque sia: archivio, cestino o spam. */
async function onMail<T>(gid: string, readOnly: boolean, work: (c: ImapFlow, uid: number) => Promise<T>): Promise<T> {
  await connected()
  for (const folder of new Set<Folder>([where.get(gid) ?? 'archive', 'archive', 'inbox', 'trash', 'spam'])) {
    const path = paths.get(folder)
    if (!path) continue
    const result = await inPath(path, readOnly, async (c) => {
      const uid = await find(c, gid)
      return uid ? { value: await work(c, uid) } : null
    })
    if (result) {
      where.set(gid, folder)
      return result.value
    }
  }
  throw new Error(GONE)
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

/** view: la cartella mostrata; null per la ricerca, dove si ricava dalle etichette. */
function toMail(view: Folder | null, m: FetchMessageObject, category?: string): Mail {
  const from = m.envelope?.from?.[0]
  const date = new Date(m.internalDate ?? m.envelope?.date ?? 0)
  const labels = m.labels ?? new Set<string>()
  const categoryIds = [...categoryPaths].filter((p) => labels.has(p) || p === category)
  const folder: Folder =
    view ?? (labels.has('\\Inbox') ? 'inbox' : labels.has('\\Sent') && categoryIds.length === 0 ? 'sent' : 'archive')
  const gid = m.emailId ?? ''
  where.set(gid, folder === 'trash' || folder === 'spam' || folder === 'inbox' ? folder : 'archive')
  return {
    id: `${folder}:${gid}`,
    folder,
    categoryIds,
    from: from?.name || from?.address || 'Mittente sconosciuto',
    address: from?.address ?? '',
    replyTo: m.envelope?.replyTo?.map((a) => a.address).filter(Boolean).join(', ') || undefined,
    to: (m.envelope?.to ?? []).map((a) => a.address ?? a.name ?? '').join(', '),
    subject: m.envelope?.subject || '(senza oggetto)',
    body: '',
    loaded: false,
    date: Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString(),
    unread: folder !== 'sent' && !labels.has('\\Sent') && !m.flags?.has('\\Seen'),
    starred: m.flags?.has('\\Flagged') ?? false,
    attachments: contents(m.bodyStructure).files
  }
}

async function matching(c: ImapFlow, view: Folder | null, ...queries: string[]): Promise<Mail[]> {
  const all = new Set<number>()
  for (const gmraw of queries) {
    const uids = await c.search({ gmraw }, { uid: true })
    if (!uids) throw new Error('La ricerca non è riuscita.')
    for (const uid of uids) all.add(uid)
  }
  if (all.size === 0) return []
  const last = [...all].sort((a, b) => a - b).slice(-LIMIT)
  return (await c.fetchAll(last, FIELDS, { uid: true })).map((m) => toMail(view, m))
}

async function latest(c: ImapFlow): Promise<FetchMessageObject[]> {
  await c.noop()
  const total = c.mailbox ? c.mailbox.exists : 0
  return total === 0 ? [] : c.fetchAll(`${Math.max(1, total - LIMIT + 1)}:*`, FIELDS)
}

const TABS: Exclude<Tab, 'primary'>[] = ['promotions', 'social', 'updates']

/** Chi non è in una scheda speciale sta in "Principale": così nessuna mail resta nascosta. */
async function tabs(c: ImapFlow): Promise<Map<number, Tab>> {
  const found = new Map<number, Tab>()
  for (const tab of TABS)
    for (const uid of (await c.search({ gmraw: `category:${tab}` }, { uid: true })) || []) if (!found.has(uid)) found.set(uid, tab)
  return found
}

async function inbox(view: string | null): Promise<Mail[]> {
  return inPath('INBOX', true, async (c) => {
    await c.noop()
    const special = await tabs(c)
    const tabOf = (uid: number): Tab => special.get(uid) ?? 'primary'
    const all = (await c.search({ all: true }, { uid: true })) || []
    const last = all.filter((uid) => !view || tabOf(uid) === view).sort((a, b) => a - b).slice(-LIMIT)
    if (last.length === 0) return []
    return (await c.fetchAll(last, FIELDS, { uid: true })).map((m) => ({ ...toMail('inbox', m), tab: tabOf(m.uid) }))
  })
}

export async function unread(): Promise<Record<Tab, number>> {
  const count: Record<Tab, number> = { primary: 0, promotions: 0, social: 0, updates: 0 }
  await inPath('INBOX', true, async (c) => {
    await c.noop()
    const special = await tabs(c)
    for (const uid of (await c.search({ seen: false }, { uid: true })) || []) count[special.get(uid) ?? 'primary']++
  })
  return count
}

/** In archivio view è null (tutto), '' (senza etichetta) o il nome dell'etichetta; in Ricevute la scheda. */
export async function list(folder: Folder, category: string | null): Promise<Mail[]> {
  if (folder === 'inbox') return inbox(category)
  if (folder === 'archive' && category) {
    await connected()
    if (!categoryPaths.has(category)) throw new Error('Questa etichetta non c’è più.')
    const found = await inPath(category, true, latest)
    // Come in Gmail, anche quelle ancora in Ricevute.
    return found.map((m) => toMail(null, m, category))
  }
  return inPath(await pathOf(folder), true, async (c) => {
    if (folder !== 'archive') return (await latest(c)).map((m) => toMail(folder, m))
    const plain = '-in:inbox -in:sent -in:drafts'
    if (category === '') return matching(c, folder, `${plain} has:nouserlabels`)
    // Anche le mail inviate, se messe in un'etichetta.
    return matching(c, folder, plain, 'in:sent -in:inbox has:userlabels')
  })
}

/** Cerca Gmail stesso: anche nel testo delle mail vecchie, senza scaricarle. */
export async function search(query: string): Promise<Mail[]> {
  return inPath(await pathOf('archive'), true, (c) => matching(c, null, `${query} -in:drafts`))
}

/** Aprire una mail la segna come letta anche su Gmail. */
export function read(gid: string): Promise<string> {
  return onMail(gid, false, async (c, uid) => {
    const m = await c.fetchOne(String(uid), { uid: true, flags: true, bodyStructure: true }, { uid: true })
    if (!m) throw new Error(GONE)
    const pieces: string[] = []
    for (const { part, html } of contents(m.bodyStructure).texts) {
      const { content } = await c.download(String(uid), part, { uid: true, maxBytes: MAX_TEXT })
      if (!content) continue
      const chunks: Buffer[] = []
      for await (const chunk of content) chunks.push(chunk as Buffer)
      const text = Buffer.concat(chunks).toString('utf8')
      pieces.push(html ? plain(text) : text)
    }
    if (!m.flags?.has('\\Seen')) await c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }).catch(() => false)
    return pieces.join('\n\n').replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim() || '(Questa mail non contiene testo.)'
  })
}

const FAILED = 'Gmail non ha accettato la modifica. Riprova tra poco.'
let queue: Promise<unknown> = Promise.resolve()

function inOrder(work: () => Promise<void>): Promise<void> {
  const result = queue.then(work)
  queue = result.catch(() => undefined)
  return result
}

/** Una modifica alla volta: "Annulla" parte solo quando la precedente è finita. */
export function move(moves: Move[]): Promise<void> {
  return inOrder(async () => {
    // Le mail che fanno lo stesso percorso vanno insieme.
    const groups = new Map<string, Move[]>()
    for (const m of moves) {
      const key = JSON.stringify([m.from.folder, m.to.folder, [...m.from.categoryIds].sort(), [...m.to.categoryIds].sort()])
      groups.set(key, [...(groups.get(key) ?? []), m])
    }
    for (const group of groups.values()) await change(group.map((m) => m.id), group[0]!.from, group[0]!.to)
  })
}

const away = (folder: Folder) => folder === 'trash' || folder === 'spam'

export function mark(gids: string[], folder: Folder, flag: Flag, on: boolean): Promise<void> {
  // Su Gmail si segna il contrario: "letta" invece di "da leggere".
  const [name, add] = flag === 'starred' ? ['\\Flagged', on] : ['\\Seen', !on]
  return inOrder(async () =>
    inPath(await pathOf(away(folder) ? folder : 'archive'), false, async (c) => {
      const uids = await findAll(c, gids)
      if (uids.length === 0) throw new Error(GONE)
      const range = uids.join(',')
      const done = add
        ? await c.messageFlagsAdd(range, [name], { uid: true })
        : await c.messageFlagsRemove(range, [name], { uid: true })
      if (!done) throw new Error(FAILED)
    })
  )
}

async function change(gids: string[], from: Place, to: Place): Promise<void> {
  if (from.folder === to.folder && away(to.folder)) return
  if (!away(from.folder) && !away(to.folder)) {
    // Una mail spedita a sé stessi sta anche in "Posta in arrivo": lì non si tocca.
    const keepInbox = from.folder === 'sent' && to.folder === 'sent'
    await label(gids, to, from.categoryIds.filter((id) => !to.categoryIds.includes(id)), 1, keepInbox)
    return
  }
  const source = await pathOf(away(from.folder) ? from.folder : 'archive')
  // Dal cestino si passa sempre da "Posta in arrivo": è il modo sicuro per farla uscire.
  const target = away(to.folder) ? to.folder : 'inbox'
  const destination = await pathOf(target)
  await inPath(source, false, async (c) => {
    const uids = await findAll(c, gids)
    if (uids.length === 0) throw new Error(GONE)
    if (!(await c.messageMove(uids.join(','), destination, { uid: true }))) throw new Error(FAILED)
  })
  for (const gid of gids) where.set(gid, target)
  if (!away(to.folder)) await label(gids, to, [], 6)
}

async function label(gids: string[], to: Place, remove: string[], attempts: number, keepInbox = false): Promise<void> {
  const inbox = to.folder === 'inbox'
  // Un'etichetta che non esiste più verrebbe ricreata da Gmail.
  const add = [...to.categoryIds.filter((id) => categoryPaths.has(id)), ...(inbox ? ['\\Inbox'] : [])]
  const drop = [...remove, ...(inbox || keepInbox ? [] : ['\\Inbox'])]
  const all = await pathOf('archive')
  for (let i = 1; ; i++) {
    const done = await inPath(all, false, async (c) => {
      const uids = await findAll(c, gids)
      // Appena uscite dal cestino possono metterci un attimo a ricomparire: si aspettano tutte.
      if (uids.length === 0 || (uids.length < gids.length && i < attempts)) return false
      const range = uids.join(',')
      const options = { uid: true, useLabels: true }
      // Prima si aggiunge, poi si toglie: se cade la linea la mail non resta senza posto.
      if (add.length > 0 && !(await c.messageFlagsAdd(range, add, options))) throw new Error(FAILED)
      if (drop.length > 0 && !(await c.messageFlagsRemove(range, drop, options))) throw new Error(FAILED)
      return true
    })
    if (done) break
    if (i >= attempts) throw new Error(GONE)
    await new Promise((r) => setTimeout(r, 500))
  }
  for (const gid of gids) where.set(gid, 'archive')
}

const ROBOT = /no-?_?reply|do-?not-?reply|non-?rispondere|mailer-daemon|notification|bounce/i

/** Indirizzi delle ultime mille mail inviate e ricevute; chi riceve le nostre mail conta di più. */
export async function contacts(): Promise<Contact[]> {
  const found = new Map<string, Contact>()
  const add = (people: { name?: string | undefined; address?: string | undefined }[] | undefined, score: number) => {
    for (const { name = '', address = '' } of people ?? []) {
      const key = address.toLowerCase()
      if (!key.includes('@') || key === account?.email.toLowerCase()) continue
      const old = found.get(key)
      const clean = name.replace(/^['"]+|['"]+$/g, '').trim()
      const best = clean && clean.toLowerCase() !== key ? clean : (old?.name ?? '')
      found.set(key, { name: best, address: key, score: (old?.score ?? 0) + score })
    }
  }
  const envelopes = async (folder: Folder) =>
    inPath(await pathOf(folder), true, async (c) => {
      const total = c.mailbox ? c.mailbox.exists : 0
      return total === 0 ? [] : c.fetchAll(`${Math.max(1, total - 999)}:*`, { uid: true, envelope: true })
    })
  for (const m of await envelopes('archive')) if (!ROBOT.test(m.envelope?.from?.[0]?.address ?? '')) add(m.envelope?.from, 1)
  for (const m of await envelopes('sent')) {
    add(m.envelope?.to, 5)
    add(m.envelope?.cc, 5)
  }
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, 2000)
}

export async function categories(): Promise<string[]> {
  await readFolders(await connected())
  return [...categoryPaths].sort((a, b) => a.localeCompare(b, 'it'))
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

function checkName(name: string, parent: string): void {
  const own = name.startsWith(parent) ? name.slice(parent.length) : name
  if (!own.trim() || /[/\\"*%[\]\u0000-\u001f]/.test(own)) throw new Error('Questo nome non va bene: usa solo lettere, numeri e spazi.')
}

async function editCategories(work: (c: ImapFlow) => Promise<unknown>): Promise<string[]> {
  const c = await connected()
  try {
    await work(c)
  } catch (error) {
    const known = explain(error)
    throw new Error(known === UNKNOWN ? 'Gmail non accetta questo nome. Provane un altro.' : known)
  }
  return categories()
}

export function createCategory(name: string): Promise<string[]> {
  checkName(name, '')
  return editCategories((c) => c.mailboxCreate(name))
}

export function renameCategory(id: string, name: string): Promise<string[]> {
  checkName(name, parentOf(id))
  return editCategories((c) => {
    if (!categoryPaths.has(id)) throw new Error('Questa etichetta non c’è più.')
    return c.mailboxRename(id, name)
  })
}

/** Toglie solo l'etichetta: le mail restano in "Tutti i messaggi". */
export function deleteCategory(id: string): Promise<string[]> {
  return editCategories((c) => {
    if (!categoryPaths.has(id)) throw new Error('Questa etichetta non c’è più.')
    return c.mailboxDelete(id)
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

export function download(gid: string, part: string, save: (content: Readable) => Promise<void>): Promise<void> {
  return onMail(gid, true, async (c, uid) => {
    const { content } = await c.download(String(uid), part, { uid: true })
    if (!content) throw new Error('Questo documento non c’è più.')
    await save(content)
  })
}

/** Serve a chi riceve: la risposta compare sotto la mail originale. */
export function thread(gid: string): Promise<{ messageId: string; references: string[] } | null> {
  return onMail(gid, true, async (c, uid) => {
    const m = await c.fetchOne(String(uid), { uid: true, envelope: true, headers: ['references'] }, { uid: true })
    const messageId = m ? m.envelope?.messageId : undefined
    if (!m || !messageId) return null
    return { messageId, references: m.headers?.toString('latin1').match(/<[^<>\s]+>/g) ?? [] }
  })
}

const UNKNOWN = 'Qualcosa non ha funzionato. Riprova tra poco.'

export function explain(error: unknown): string {
  const e = error as { message?: string; authenticationFailed?: boolean; code?: string; responseStatus?: string }
  if (e.authenticationFailed) return 'Gmail non accetta l’indirizzo o la password. Serve la password per le app, non quella solita.'
  if (/^(ENOTFOUND|EAI_AGAIN|ECONN\w+|ENET\w+|EHOST\w+|ETIMEDOUT|EPIPE|NoConnection|EConnectionClosed|\w*(TIMEOUT|Timeout))$/.test(e.code ?? ''))
    return 'Non riesco a collegarmi a Gmail. Controlla che internet funzioni.'
  // Con un codice è un errore tecnico in inglese; senza, è uno dei nostri.
  if (e.code || e.responseStatus || !e.message) return UNKNOWN
  return e.message
}
