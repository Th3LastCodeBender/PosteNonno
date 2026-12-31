import { app } from 'electron'
import { convert, type DomNode, type FormatCallback } from 'html-to-text'
import { ImapFlow, type FetchMessageObject, type ListResponse, type MessageStructureObject } from 'imapflow'
import type { Readable } from 'node:stream'
import { KIND_NAMES, type Attachment, type Contact, type Folder, type Mail, type Move, type Tab } from '../renderer/src/types'
import { clean, closeLink, openLink, safeLink, tidy } from '../renderer/src/links'
import type { Account } from './account'
import type { Box, Head, Pause } from './copy'

// Quello che Gmail e Yahoo hanno in comune: collegamento, lettura, documenti, indirizzi.
// Ogni modifica tocca solo le mail scelte, trovate col loro codice fisso, e niente viene mai
// cancellato per sempre: "Elimina" sposta nel cestino.

export const LIMIT = 100
const MAX_TEXT = 2 * 1024 * 1024
export const FIELDS = { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true, labels: true } as const
/** Quello che può cambiare: basta questo per le mail già conosciute. */
const LIGHT = { uid: true, flags: true, labels: true } as const
const HEAD = { uid: true, envelope: true, bodyStructure: true, internalDate: true } as const
const MAX_HEADS = 400
const MINUTE = 60_000
/** Quanti minuti lasciare in pace il servizio, sempre di più a ogni rifiuto di fila. */
const PAUSES: Record<Pause['kind'], number[]> = { net: [1, 2, 5, 15, 30], refused: [15, 30, 60], limit: [30, 60, 120] }
const FOLDERS_EVERY = 30 * MINUTE

/** Dove la casella tiene quello che sa già. */
export interface Memory {
  get: () => Pick<Box, 'heads' | 'pause'>
  change: (work: (box: Pick<Box, 'heads' | 'pause'>) => void) => void
}

function volatile(): Memory {
  const box: Pick<Box, 'heads' | 'pause'> = {}
  return { get: () => box, change: (work) => work(box) }
}

/** Il servizio dice che gli si chiede troppo. */
function limited(error: unknown): boolean {
  const e = error as { code?: string; serverResponseCode?: string; response?: unknown; responseText?: string }
  return (
    e.code === 'ETHROTTLE' ||
    /^(LIMIT|UNAVAILABLE|INUSE)$/i.test(e.serverResponseCode ?? '') ||
    /rate limit|too many|try again later/i.test(`${typeof e.response === 'string' ? e.response : ''} ${e.responseText ?? ''}`)
  )
}

/** Manca internet: il servizio non ha nemmeno sentito la richiesta. */
const offline = (error: unknown) => /^(ENOTFOUND|EAI_AGAIN|ENET\w+|EHOST\w+)$/.test((error as { code?: string }).code ?? '')

export const GONE = 'Questa mail non c’è più.'
const UNKNOWN = 'Qualcosa non ha funzionato. Riprova tra poco.'

interface Text {
  part: string
  html: boolean
  /** Lo stesso testo con la grafica, se c'è. */
  rich?: Text[]
}

interface Contents {
  texts: Text[]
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
    const simple = versions.find((t) => t.every((x) => !x.html))
    const rich = versions.find((t) => t.some((x) => x.html))
    if (simple?.length === 1 && rich) return { texts: [{ ...simple[0]!, rich }], files }
    return { texts: simple ?? versions[0] ?? [], files }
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

const wordsIn = (nodes: DomNode[] = []): string => nodes.map((n) => (n.type === 'text' ? (n.data ?? '') : wordsIn(n.children))).join('')

/** Spesso un pulsante è solo un'immagine: vale la sua descrizione. */
function altIn(nodes: DomNode[] = []): string {
  for (const n of nodes) {
    const alt = n.name === 'img' ? n.attribs?.['alt']?.trim() : altIn(n.children)
    if (alt) return alt
  }
  return ''
}

const link: FormatCallback = (elem, walk, builder) => {
  const url = safeLink(elem.attribs?.['href'] ?? '')
  const words = wordsIn(elem.children).trim()
  const alt = words ? '' : altIn(elem.children)
  if (!words && !alt) return
  if (url) builder.addInline(openLink(url), { noWordTransform: true })
  if (words) walk(elem.children, builder)
  else builder.addInline(alt)
  if (url) builder.addInline(closeLink, { noWordTransform: true })
}

/** Solo testo e link: niente immagini remote, che avviserebbero il mittente, e niente codice. */
function plain(html: string): string {
  const text = convert(clean(html), {
    wordwrap: false,
    formatters: { link },
    selectors: [
      { selector: 'img', format: 'skip' },
      // Testo nascosto, che le altre app non mostrano.
      { selector: '[style*="display:none"]', format: 'skip' },
      { selector: '[style*="display: none"]', format: 'skip' },
      { selector: 'a', format: 'link' }
    ]
  })
  return tidy(text)
}

const ROBOT = /no-?_?reply|do-?not-?reply|non-?rispondere|mailer-daemon|notification|bounce/i

export function explain(error: unknown, name = 'la casella'): string {
  const e = error as { message?: string; authenticationFailed?: boolean; code?: string; responseStatus?: string }
  if (limited(error)) return `${name} ha ricevuto troppe richieste e chiede una pausa.`
  if (e.authenticationFailed) return `${name} non accetta l’indirizzo o la password. Serve la password per le app, non quella solita.`
  if (/^(ENOTFOUND|EAI_AGAIN|ECONN\w+|ENET\w+|EHOST\w+|ETIMEDOUT|EPIPE|NoConnection|EConnectionClosed|ClosedAfterConnect\w+|\w*(TIMEOUT|Timeout))$/.test(e.code ?? ''))
    return `Non riesco a collegarmi a ${name}. Controlla che internet funzioni.`
  // Con un codice è un errore tecnico in inglese; senza, è uno dei nostri.
  if (e.code || e.responseStatus || !e.message) return UNKNOWN
  return e.message
}

export abstract class Mailbox {
  readonly name: string
  protected client: ImapFlow | null = null
  private connecting: Promise<ImapFlow> | null = null
  private closed = false
  private queue: Promise<unknown> = Promise.resolve()
  protected paths = new Map<Folder, string>()
  protected labels = new Set<string>()
  /** In quale cartella del server si trova ogni mail, per non cercarla ogni volta. */
  protected readonly where = new Map<string, string>()
  /** Finché la casella non è fra quelle collegate, ricorda solo finché è accesa. */
  memory: Memory = volatile()
  private foldersAt = 0

  constructor(readonly account: Account) {
    this.name = KIND_NAMES[account.kind]
  }

  protected abstract readonly host: string
  /** Variabile che, solo nella prova automatica, porta al server finto. */
  protected abstract readonly testPort: string
  protected abstract sort(boxes: ListResponse[]): { paths: Map<Folder, string>; labels: Set<string> }
  /** Le cartelle in cui può stare una mail. */
  protected abstract places(): string[]

  /** view: in archivio null (tutto), '' (senza etichetta) o il nome dell'etichetta; in Ricevute la scheda. */
  abstract list(folder: Folder, view: string | null): Promise<Mail[]>
  abstract unread(): Promise<Record<Tab, number>>
  abstract search(query: string): Promise<Mail[]>
  abstract move(moves: Move[]): Promise<void>
  abstract mark(gids: string[], folder: Folder, unread: boolean): Promise<void>
  protected abstract removeLabel(c: ImapFlow, id: string): Promise<unknown>
  /** Mette in "Inviate" la copia di una mail spedita, se il servizio non lo fa da solo. */
  abstract keepSent(messageId: string, raw: Buffer): Promise<void>

  private async open(): Promise<ImapFlow> {
    const port = app.isPackaged ? 0 : Number(process.env[this.testPort] ?? 0)
    const c = new ImapFlow({
      ...(port ? { host: '127.0.0.1', port, secure: false, doSTARTTLS: false } : { host: this.host, port: 993, secure: true }),
      auth: { user: this.account.email, pass: this.account.password },
      logger: false,
      connectionTimeout: 20_000,
      greetingTimeout: 20_000
    })
    // Senza questo, una caduta di rete chiuderebbe l'app.
    c.on('error', () => undefined)
    const born = Date.now()
    c.on('close', () => {
      if (this.client !== c) return
      this.client = null
      // Chiuso appena aperto: riaprirlo subito, all'infinito, è quello che fa arrabbiare il servizio.
      if (Date.now() - born < 2 * MINUTE) this.rest(Object.assign(new Error(), { code: 'EConnectionClosed' }))
    })
    try {
      await c.connect()
      await this.readFolders(c)
    } catch (error) {
      c.close()
      this.rest(error)
      throw error
    }
    return c
  }

  /** Dopo un rifiuto si aspetta, anche se nel frattempo l'app viene chiusa e riaperta. */
  private rest(error: unknown): void {
    if (this.closed || offline(error)) return
    const kind = limited(error) ? 'limit' : (error as { authenticationFailed?: boolean }).authenticationFailed ? 'refused' : 'net'
    const last = this.memory.get().pause
    const count = last && Date.now() - last.until < 60 * MINUTE ? last.count + 1 : 1
    const steps = PAUSES[kind]
    const until = Date.now() + steps[Math.min(count, steps.length) - 1]! * MINUTE
    this.memory.change((box) => (box.pause = { until, count, kind, message: explain(error, this.name) }))
  }

  private checkPause(): void {
    const pause = this.memory.get().pause
    if (!pause || pause.until <= Date.now()) return
    const at = new Date(pause.until).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
    throw new Error(`${pause.message} Riprovo da solo alle ${at}.`)
  }

  /** "Aggiorna": rilegge tutto. Se è stato il servizio a chiedere una pausa, la pausa resta. */
  refresh(): void {
    this.foldersAt = 0
    this.changed()
    if (this.memory.get().pause?.kind === 'net') this.memory.change((box) => (box.pause = undefined))
  }

  /** Qualcosa è cambiato nella casella: quello che si teneva da parte non vale più. */
  protected changed(): void {}

  protected async readFolders(c: ImapFlow): Promise<void> {
    const { paths, labels } = this.sort(await c.list())
    this.paths = paths
    this.labels = labels
    this.foldersAt = Date.now()
  }

  protected async connected(): Promise<ImapFlow> {
    if (this.closed) throw new Error('Questa casella non è più collegata.')
    if (this.client?.usable) return this.client
    if (!this.connecting) this.checkPause()
    this.connecting ??= this.open().finally(() => {
      this.connecting = null
    })
    const c = await this.connecting
    if (this.closed) {
      c.close()
      throw new Error('Questa casella non è più collegata.')
    }
    this.client = c
    return c
  }

  /** Prova indirizzo e password. */
  async check(): Promise<void> {
    await this.connected()
  }

  get online(): boolean {
    return this.client?.usable === true
  }

  /** Dopo la sospensione del computer la vecchia connessione è morta: se ne apre un'altra. */
  drop(): void {
    const old = this.client
    this.client = null
    old?.close()
  }

  close(): void {
    this.closed = true
    this.drop()
  }

  protected async inPath<T>(path: string, readOnly: boolean, work: (c: ImapFlow) => Promise<T>): Promise<T> {
    const c = await this.connected()
    const lock = await c.getMailboxLock(path, { readOnly })
    try {
      return await work(c)
    } catch (error) {
      if (limited(error)) {
        this.rest(error)
        this.drop()
      }
      throw error
    } finally {
      lock.release()
    }
  }

  protected async pathOf(folder: Folder): Promise<string> {
    await this.connected()
    const path = this.paths.get(folder)
    if (!path) throw new Error(this.missing())
    return path
  }

  protected missing(): string {
    return `${this.name} non mostra questa cartella.`
  }

  protected failed(): Error {
    return new Error(`${this.name} non ha accettato la modifica. Riprova tra poco.`)
  }

  /** Una modifica alla volta: "Annulla" parte solo quando la precedente è finita. */
  protected inOrder(work: () => Promise<void>): Promise<void> {
    const result = this.queue.then(work)
    this.queue = result.catch(() => undefined)
    return result
  }

  protected async find(c: ImapFlow, gid: string): Promise<number | null> {
    // Senza codice la ricerca prenderebbe tutte le mail.
    if (!/^[\w-]{1,255}$/.test(gid)) throw new Error('Mail sconosciuta.')
    const uids = await c.search({ emailId: gid }, { uid: true })
    return uids && uids.length === 1 ? (uids[0] ?? null) : null
  }

  /** Più mail insieme. Il server cerca a gruppi, poi si ricontrolla codice per codice. */
  protected async findAll(c: ImapFlow, gids: string[]): Promise<Map<string, number>> {
    if (!gids.every((gid) => /^[\w-]{1,255}$/.test(gid))) throw new Error('Mail sconosciuta.')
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
      const uid = await this.find(c, gid)
      if (uid) uids.set(gid, uid)
    }
    return uids
  }

  /** Lavora su una mail ovunque sia. */
  private async onMail<T>(gid: string, readOnly: boolean, work: (c: ImapFlow, uid: number) => Promise<T>): Promise<T> {
    await this.connected()
    const known = this.where.get(gid)
    for (const path of new Set([...(known ? [known] : []), ...this.places()])) {
      const result = await this.inPath(path, readOnly, async (c) => {
        const uid = await this.find(c, gid)
        return uid ? { value: await work(c, uid) } : null
      })
      if (result) {
        this.where.set(gid, path)
        return result.value
      }
    }
    throw new Error(GONE)
  }

  protected toMail(m: FetchMessageObject, folder: Folder, categoryIds: string[], path: string, mine = folder === 'sent'): Mail {
    const from = m.envelope?.from?.[0]
    const date = new Date(m.internalDate ?? m.envelope?.date ?? 0)
    const gid = m.emailId ?? ''
    this.where.set(gid, path)
    return {
      id: `${folder}:${this.account.email}/${gid}`,
      account: this.account.email,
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
      unread: !mine && !m.flags?.has('\\Seen'),
      attachments: contents(m.bodyStructure).files
    }
  }

  /** Delle mail già viste si chiede solo se sono lette; il resto è nella copia. */
  protected async heads(c: ImapFlow, range: string | number[], uid: boolean): Promise<FetchMessageObject[]> {
    const light = await c.fetchAll(range, LIGHT, { uid })
    if (!c.mailbox || light.length === 0) return light
    const { path } = c.mailbox
    const validity = String(c.mailbox.uidValidity)
    const saved = this.memory.get().heads?.[path]
    const mails: Record<string, Head> = saved?.validity === validity ? { ...saved.mails } : {}
    const missing = light.filter((m) => !mails[m.uid]).map((m) => m.uid)
    if (missing.length > 0) {
      for (const { uid: n, envelope, bodyStructure, internalDate, emailId } of await c.fetchAll(missing, HEAD, { uid: true }))
        mails[n] = { envelope, bodyStructure, internalDate, emailId } as Head
      // Le chiavi numeriche sono in ordine: escono le mail più vecchie.
      for (const old of Object.keys(mails).slice(0, -MAX_HEADS)) if (!light.some((m) => String(m.uid) === old)) delete mails[old]
      this.memory.change((box) => ((box.heads ??= {})[path] = { validity, mails }))
    }
    // Una mail può sparire fra una domanda e l'altra.
    return light.filter((m) => mails[m.uid]).map((m) => ({ ...m, ...mails[m.uid] }))
  }

  protected async latest(c: ImapFlow): Promise<FetchMessageObject[]> {
    await c.noop()
    const total = c.mailbox ? c.mailbox.exists : 0
    return total === 0 ? [] : this.heads(c, `${Math.max(1, total - LIMIT + 1)}:*`, false)
  }

  /** Mail di Ricevute da non annunciare, come le promozioni. */
  protected async quiet(_c: ImapFlow): Promise<Set<number>> {
    return new Set()
  }

  private seen: { validity: string; uid: number } | null = null

  /** Mail non lette arrivate dall'ultimo controllo; la prima volta nessuna. */
  news(): Promise<Mail[]> {
    return this.inPath('INBOX', true, async (c) => {
      await c.noop()
      if (!c.mailbox) return []
      const validity = String(c.mailbox.uidValidity)
      if (this.seen?.validity !== validity) {
        this.seen = { validity, uid: c.mailbox.uidNext - 1 }
        return []
      }
      const last = this.seen.uid
      const some = (await c.search({ uid: `${last + 1}:*`, seen: false }, { uid: true })) || []
      // "n:*" comprende sempre l'ultima mail, anche se è vecchia.
      const uids = some.filter((uid) => uid > last)
      if (uids.length === 0) return []
      const quiet = await this.quiet(c)
      const found = await c.fetchAll(uids, FIELDS, { uid: true })
      this.seen = { validity, uid: Math.max(...uids) }
      // Una mail vecchia rimessa in Ricevute prende un numero nuovo, ma non è una novità.
      const recent = Date.now() - 24 * 60 * 60_000
      return found
        .filter((m) => m.emailId && !quiet.has(m.uid) && new Date(m.internalDate ?? 0).getTime() > recent)
        .map((m) => this.toMail(m, 'inbox', [], 'INBOX'))
        .filter((m) => m.address.toLowerCase() !== this.account.email)
    })
  }

  /** Aprire una mail la segna come letta anche sul server. */
  read(gid: string): Promise<string> {
    return this.onMail(gid, false, async (c, uid) => {
      const m = await c.fetchOne(String(uid), { uid: true, flags: true, bodyStructure: true }, { uid: true })
      if (!m) throw new Error(GONE)
      const load = async ({ part, html }: Text): Promise<string> => {
        const { content } = await c.download(String(uid), part, { uid: true, maxBytes: MAX_TEXT })
        if (!content) return ''
        const chunks: Buffer[] = []
        for await (const chunk of content) chunks.push(chunk as Buffer)
        const text = Buffer.concat(chunks).toString('utf8')
        return html ? plain(text) : clean(text)
      }
      const pieces: string[] = []
      for (const item of contents(m.bodyStructure).texts) {
        let text = await load(item)
        // Con degli indirizzi in mezzo è meglio la versione con la grafica: lì i link hanno le loro parole.
        if (item.rich && (!text.trim() || /https?:\/\//i.test(text))) {
          const better: string[] = []
          for (const other of item.rich) better.push(await load(other))
          if (better.join('').trim()) text = better.join('\n\n')
        }
        pieces.push(text)
      }
      if (!m.flags?.has('\\Seen')) await c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }).catch(() => false)
      this.changed()
      return pieces.join('\n\n').replace(/\r\n/g, '\n').replace(/\n[ \t]*\n\s*\n/g, '\n\n').trim() || '(Questa mail non contiene testo.)'
    })
  }

  download(gid: string, part: string, save: (content: Readable) => Promise<void>): Promise<void> {
    return this.onMail(gid, true, async (c, uid) => {
      const { content } = await c.download(String(uid), part, { uid: true })
      if (!content) throw new Error('Questo documento non c’è più.')
      await save(content)
    })
  }

  /** Serve a chi riceve: la risposta compare sotto la mail originale. */
  thread(gid: string): Promise<{ messageId: string; references: string[] } | null> {
    return this.onMail(gid, true, async (c, uid) => {
      const m = await c.fetchOne(String(uid), { uid: true, envelope: true, headers: ['references'] }, { uid: true })
      const messageId = m ? m.envelope?.messageId : undefined
      if (!m || !messageId) return null
      return { messageId, references: m.headers?.toString('latin1').match(/<[^<>\s]+>/g) ?? [] }
    })
  }

  /** Indirizzi delle ultime mille mail inviate e ricevute; chi riceve le nostre mail conta di più. */
  protected async contactsIn(received: Folder): Promise<Contact[]> {
    const found = new Map<string, Contact>()
    const add = (people: { name?: string | undefined; address?: string | undefined }[] | undefined, score: number) => {
      for (const { name = '', address = '' } of people ?? []) {
        const key = address.toLowerCase()
        if (!key.includes('@')) continue
        const old = found.get(key)
        const clean = name.replace(/^['"]+|['"]+$/g, '').trim()
        const best = clean && clean.toLowerCase() !== key ? clean : (old?.name ?? '')
        found.set(key, { name: best, address: key, score: (old?.score ?? 0) + score })
      }
    }
    const envelopes = async (folder: Folder) =>
      this.inPath(await this.pathOf(folder), true, async (c) => {
        const total = c.mailbox ? c.mailbox.exists : 0
        return total === 0 ? [] : c.fetchAll(`${Math.max(1, total - 999)}:*`, { uid: true, envelope: true })
      })
    for (const m of await envelopes(received)) if (!ROBOT.test(m.envelope?.from?.[0]?.address ?? '')) add(m.envelope?.from, 1)
    for (const m of await envelopes('sent')) {
      add(m.envelope?.to, 5)
      add(m.envelope?.cc, 5)
    }
    return [...found.values()]
  }

  abstract contacts(): Promise<Contact[]>

  async categories(): Promise<string[]> {
    const c = await this.connected()
    if (Date.now() - this.foldersAt > FOLDERS_EVERY) await this.readFolders(c)
    return [...this.labels].sort((a, b) => a.localeCompare(b, 'it'))
  }

  private async editCategories(work: (c: ImapFlow) => Promise<unknown>): Promise<string[]> {
    const c = await this.connected()
    try {
      await work(c)
    } catch (error) {
      const known = explain(error, this.name)
      throw new Error(known === UNKNOWN ? `${this.name} non accetta questo nome. Provane un altro.` : known)
    }
    this.foldersAt = 0
    this.changed()
    return this.categories()
  }

  createCategory(name: string): Promise<string[]> {
    checkName(name, '')
    return this.editCategories(() => this.ensureLabel(name))
  }

  renameCategory(id: string, name: string): Promise<string[]> {
    checkName(name, id.slice(0, id.lastIndexOf('/') + 1))
    // Può esistere solo in un'altra casella: qui non c'è niente da cambiare.
    return this.editCategories(async (c) => this.labels.has(id) && c.mailboxRename(id, name))
  }

  /** Toglie solo l'etichetta: le mail restano in archivio. */
  deleteCategory(id: string): Promise<string[]> {
    return this.editCategories(async (c) => this.labels.has(id) && this.removeLabel(c, id))
  }

  /** Le etichette valgono per tutte le caselle: se in questa manca, si crea. */
  protected async ensureLabel(id: string): Promise<string> {
    const c = await this.connected()
    const same = [...this.labels].find((l) => l === id) ?? [...this.labels].find((l) => l.toLowerCase() === id.toLowerCase())
    if (same) return same
    await c.mailboxCreate(id)
    this.labels.add(id)
    return id
  }
}

function checkName(name: string, parent: string): void {
  const own = name.startsWith(parent) ? name.slice(parent.length) : name
  if (!own.trim() || /[/\\"*%[\]\u0000-\u001f]/.test(own)) throw new Error('Questo nome non va bene: usa solo lettere, numeri e spazi.')
}
