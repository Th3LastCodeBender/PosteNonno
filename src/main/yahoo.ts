import type { ImapFlow, ListResponse, SearchObject } from 'imapflow'
import type { Contact, Flag, Folder, Mail, Move, Place, Tab } from '../renderer/src/types'
import { GONE, LIMIT, Mailbox } from './mailbox'

// Su Yahoo un'etichetta è una cartella: ogni mail sta in un posto solo, quindi ha al massimo un'etichetta.

const SPECIAL: Record<Exclude<Folder, 'inbox'>, string> = {
  sent: '\\Sent',
  archive: '\\Archive',
  trash: '\\Trash',
  spam: '\\Junk'
}
const ARCHIVE = 'Archive'
/** L'archivio intero sono tante cartelle: per un po' si riusa quello appena letto. */
const KEEP = 5 * 60_000

export class Yahoo extends Mailbox {
  protected readonly host = 'imap.mail.yahoo.com'
  protected readonly testPort = 'POSTA_TEST_IMAP_YAHOO'
  /** Posizione dopo uno spostamento, se la ricerca col codice non la trova ancora. */
  private readonly moved = new Map<string, { path: string; uid: number }>()

  private readonly kept = new Map<string, { at: number; mails: Mail[] }>()
  private version = 0
  private searches = 0

  protected override changed(): void {
    this.kept.clear()
    this.version++
  }

  private async keptMails(path: string): Promise<Mail[]> {
    const old = this.kept.get(path)
    if (old && Date.now() - old.at < KEEP) return old.mails
    const { version } = this
    const mails = await this.mails(path)
    if (version === this.version) this.kept.set(path, { at: Date.now(), mails })
    return mails
  }

  protected sort(boxes: ListResponse[]) {
    const paths = new Map<Folder, string>([['inbox', 'INBOX']])
    const labels = new Set<string>()
    // Prima quello che dice Yahoo; il nome della cartella conta solo se Yahoo non dice niente.
    for (const source of ['extension', 'name'])
      for (const box of boxes)
        if (box.specialUse && (box.specialUseSource === 'extension') === (source === 'extension'))
          for (const [folder, use] of Object.entries(SPECIAL))
            if (box.specialUse === use && !paths.has(folder as Folder)) paths.set(folder as Folder, box.path)
    const used = new Set(paths.values())
    for (const box of boxes) {
      const special = box.specialUse && (box.specialUseSource === 'extension' || box.specialUse === '\\Drafts')
      if (!special && !used.has(box.path) && box.path !== ARCHIVE && !box.flags.has('\\Noselect')) labels.add(box.path)
    }
    return { paths, labels }
  }

  protected places(): string[] {
    return [...new Set([...this.paths.values(), ...this.labels])]
  }

  private folderOf(path: string): Folder {
    for (const [folder, p] of this.paths) if (p === path) return folder
    return 'archive'
  }

  private async mails(path: string, uids?: number[]): Promise<Mail[]> {
    const found = await this.inPath(path, true, async (c) =>
      !uids ? this.latest(c) : uids.length === 0 ? [] : this.heads(c, uids, true)
    )
    const folder = this.folderOf(path)
    const labels = this.labels.has(path) ? [path] : []
    // Senza codice la mail non si potrebbe più ritrovare.
    if (found.some((m) => !m.emailId)) throw new Error('Yahoo non dà il codice delle mail: non posso mostrarle.')
    return found.map((m) => ({ ...this.toMail(m, folder, labels, path), ...(folder === 'inbox' && { tab: 'primary' as const }) }))
  }

  private async severalPaths(paths: string[], one: (path: string) => Promise<Mail[]>): Promise<Mail[]> {
    const all: Mail[] = []
    for (const path of paths) all.push(...(await one(path)))
    return all.sort((a, b) => b.date.localeCompare(a.date)).slice(0, LIMIT)
  }

  async list(folder: Folder, view: string | null): Promise<Mail[]> {
    await this.connected()
    if (folder === 'inbox') return view && view !== 'primary' ? [] : this.mails('INBOX')
    if (folder !== 'archive') return this.mails(await this.pathOf(folder))
    if (view) return this.labels.has(view) ? this.mails(view) : []
    const archive = this.paths.get('archive')
    return this.severalPaths([...(archive ? [archive] : []), ...(view === null ? this.labels : [])], (p) => this.keptMails(p))
  }

  async unread(): Promise<Record<Tab, number>> {
    const primary = await this.inPath('INBOX', true, async (c) => {
      await c.noop()
      return ((await c.search({ seen: false }, { uid: true })) || []).length
    })
    return { primary, promotions: 0, social: 0, updates: 0 }
  }

  /** Yahoo cerca in una cartella alla volta; cestino e spam restano fuori. */
  async search(query: string): Promise<Mail[]> {
    await this.connected()
    const wanted: SearchObject[] =
      query === 'is:starred' ? [{ flagged: true }] : query.split(/\s+/).filter(Boolean).map((text) => ({ text }))
    if (wanted.length === 0) return []
    const mine = ++this.searches
    const out = new Set([this.paths.get('trash'), this.paths.get('spam')])
    return this.severalPaths(this.places().filter((p) => !out.has(p)), async (path) => {
      // Ha già scritto altro: inutile continuare a cercare le parole di prima.
      if (mine !== this.searches) return []
      const uids = await this.inPath(path, true, async (c) => {
        let found: number[] | null = null
        for (const one of wanted) {
          const some = await c.search(one, { uid: true })
          if (!some) throw new Error('La ricerca non è riuscita.')
          found = found ? found.filter((uid) => some.includes(uid)) : some
        }
        return (found ?? []).sort((a, b) => a - b).slice(-LIMIT)
      })
      return uids.length === 0 ? [] : this.mails(path, uids)
    })
  }

  protected override async find(c: ImapFlow, gid: string): Promise<number | null> {
    const uid = await super.find(c, gid)
    if (uid) return uid
    const last = this.moved.get(gid)
    const path = c.mailbox ? c.mailbox.path : ''
    if (last?.path !== path) return null
    return (await c.fetchOne(String(last.uid), { uid: true }, { uid: true })) ? last.uid : null
  }

  /** Prima dove si sa che sono, poi in tutte le cartelle. */
  private async onMails(gids: string[], work: (c: ImapFlow, uids: Map<string, number>, path: string) => Promise<void>): Promise<void> {
    await this.connected()
    let left = [...gids]
    const visit = async (path: string, some: string[]) => {
      if (some.length === 0) return
      await this.inPath(path, false, async (c) => {
        const uids = await this.findAll(c, some)
        if (uids.size === 0) return
        await work(c, uids, path)
        this.changed()
        left = left.filter((gid) => !uids.has(gid))
      })
    }
    for (const path of this.places()) await visit(path, left.filter((gid) => this.where.get(gid) === path))
    for (const path of left.length > 0 ? this.places() : []) await visit(path, left)
    if (left.length === gids.length) throw new Error(GONE)
  }

  mark(gids: string[], _folder: Folder, flag: Flag, on: boolean): Promise<void> {
    // Sul server si segna il contrario: "letta" invece di "da leggere".
    const [name, add] = flag === 'starred' ? ['\\Flagged', on] : ['\\Seen', !on]
    return this.inOrder(() =>
      this.onMails(gids, async (c, uids) => {
        const range = [...uids.values()].join(',')
        const done = add
          ? await c.messageFlagsAdd(range, [name], { uid: true })
          : await c.messageFlagsRemove(range, [name], { uid: true })
        if (!done) throw this.failed()
      })
    )
  }

  private async archivePath(): Promise<string> {
    const c = await this.connected()
    if (!this.paths.has('archive')) {
      await c.mailboxCreate(ARCHIVE)
      this.paths.set('archive', ARCHIVE)
    }
    return this.pathOf('archive')
  }

  private async target(to: Place): Promise<string> {
    if (to.folder !== 'archive') return this.pathOf(to.folder)
    const label = to.categoryIds.at(-1)
    return label ? this.ensureLabel(label) : this.archivePath()
  }

  move(moves: Move[]): Promise<void> {
    return this.inOrder(async () => {
      await this.connected()
      const groups = new Map<string, string[]>()
      for (const m of moves) {
        const path = await this.target(m.to)
        groups.set(path, [...(groups.get(path) ?? []), m.id])
      }
      for (const [destination, gids] of groups)
        await this.onMails(gids, async (c, uids, path) => {
          if (path === destination) return
          await this.shift(c, [...uids.values()].join(','), destination, uids)
        })
    })
  }

  private async shift(c: ImapFlow, range: string, destination: string, uids = new Map<string, number>()): Promise<void> {
    const done = await c.messageMove(range, destination, { uid: true })
    if (!done) throw this.failed()
    for (const [gid, uid] of uids) {
      this.where.set(gid, destination)
      const now = done.uidMap?.get(uid)
      if (now) this.moved.set(gid, { path: destination, uid: now })
    }
  }

  contacts(): Promise<Contact[]> {
    return this.contactsIn('inbox')
  }

  /** Qui l'etichetta è una cartella: prima si portano le mail in archivio, poi si toglie la cartella vuota. */
  protected async removeLabel(c: ImapFlow, id: string): Promise<unknown> {
    if ([...this.labels].some((l) => l.startsWith(`${id}/`))) throw new Error('Dentro questa etichetta ce ne sono altre: elimina prima quelle.')
    const archive = await this.archivePath()
    await this.inPath(id, false, async (box) => {
      await box.noop()
      if (box.mailbox && box.mailbox.exists > 0) await this.shift(box, '1:*', archive)
    })
    const left = await c.status(id, { messages: true })
    if (!left || left.messages !== 0) throw this.failed()
    return c.mailboxDelete(id)
  }

  async keepSent(messageId: string, raw: Buffer): Promise<void> {
    const path = await this.pathOf('sent')
    // Di solito ci pensa Yahoo; la copia si aggiunge solo se dopo qualche secondo non c'è.
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 1200))
      const there = await this.inPath(path, true, async (c) => {
        await c.noop()
        const total = c.mailbox ? c.mailbox.exists : 0
        if (total === 0) return false
        const last = await c.fetchAll(`${Math.max(1, total - 9)}:*`, { uid: true, envelope: true })
        return last.some((m) => m.envelope?.messageId === messageId)
      })
      if (there) return
    }
    if (!(await (await this.connected()).append(path, raw, ['\\Seen']))) throw this.failed()
  }
}
