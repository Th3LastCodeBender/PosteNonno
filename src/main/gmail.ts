import type { FetchMessageObject, ImapFlow, ListResponse } from 'imapflow'
import type { Contact, Flag, Folder, Mail, Move, Place, Tab } from '../renderer/src/types'
import { FIELDS, GONE, LIMIT, Mailbox } from './mailbox'

// Su Gmail una mail è una sola e ha delle etichette: archiviare vuol dire togliere "Posta in arrivo".
// Le etichette sono le stesse che si vedono nell'app.

const SPECIAL: Record<Exclude<Folder, 'inbox'>, string> = {
  sent: '\\Sent',
  archive: '\\All',
  trash: '\\Trash',
  spam: '\\Junk'
}
const TABS: Exclude<Tab, 'primary'>[] = ['promotions', 'social', 'updates']
const away = (folder: Folder) => folder === 'trash' || folder === 'spam'

export class Gmail extends Mailbox {
  protected readonly host = 'imap.gmail.com'
  protected readonly testPort = 'POSTA_TEST_IMAP'

  protected sort(boxes: ListResponse[]) {
    const paths = new Map<Folder, string>([['inbox', 'INBOX']])
    const labels = new Set<string>()
    for (const box of boxes) {
      // La libreria indovina anche dal nome: un'etichetta "Archivio" non è una cartella di Gmail.
      if (box.specialUse && box.specialUseSource === 'extension') {
        for (const [folder, use] of Object.entries(SPECIAL)) if (box.specialUse === use) paths.set(folder as Folder, box.path)
      } else if (box.path !== 'INBOX' && !/^\[(Gmail|Google Mail)\]/i.test(box.path) && !box.flags.has('\\Noselect')) labels.add(box.path)
    }
    return { paths, labels }
  }

  protected override missing(): string {
    return 'Gmail non mostra questa cartella. Nelle impostazioni di Gmail, in Etichette, attiva "Mostra in IMAP".'
  }

  // "Inviate" e "Archivio" sono viste di "Tutti i messaggi".
  protected places(): string[] {
    return (['archive', 'inbox', 'trash', 'spam'] as const).flatMap((f) => this.paths.get(f) ?? [])
  }

  /** view: la cartella mostrata; null per la ricerca, dove si ricava dalle etichette. */
  private mail(view: Folder | null, m: FetchMessageObject, category?: string): Mail {
    const labels = m.labels ?? new Set<string>()
    const categoryIds = [...this.labels].filter((p) => labels.has(p) || p === category)
    const folder: Folder =
      view ?? (labels.has('\\Inbox') ? 'inbox' : labels.has('\\Sent') && categoryIds.length === 0 ? 'sent' : 'archive')
    const path = this.paths.get(away(folder) || folder === 'inbox' ? folder : 'archive') ?? 'INBOX'
    return this.toMail(m, folder, categoryIds, path, folder === 'sent' || labels.has('\\Sent'))
  }

  private async matching(c: ImapFlow, view: Folder | null, ...queries: string[]): Promise<Mail[]> {
    const all = new Set<number>()
    for (const gmraw of queries) {
      const uids = await c.search({ gmraw }, { uid: true })
      if (!uids) throw new Error('La ricerca non è riuscita.')
      for (const uid of uids) all.add(uid)
    }
    if (all.size === 0) return []
    const last = [...all].sort((a, b) => a - b).slice(-LIMIT)
    return (await c.fetchAll(last, FIELDS, { uid: true })).map((m) => this.mail(view, m))
  }

  /** Chi non è in una scheda speciale sta in "Principale": così nessuna mail resta nascosta. */
  private async tabs(c: ImapFlow): Promise<Map<number, Tab>> {
    const found = new Map<number, Tab>()
    for (const tab of TABS)
      for (const uid of (await c.search({ gmraw: `category:${tab}` }, { uid: true })) || []) if (!found.has(uid)) found.set(uid, tab)
    return found
  }

  protected override async quiet(c: ImapFlow): Promise<Set<number>> {
    const special = await this.tabs(c)
    return new Set([...special].filter(([, tab]) => tab !== 'updates').map(([uid]) => uid))
  }

  private inbox(view: string | null): Promise<Mail[]> {
    return this.inPath('INBOX', true, async (c) => {
      await c.noop()
      const special = await this.tabs(c)
      const tabOf = (uid: number): Tab => special.get(uid) ?? 'primary'
      const all = (await c.search({ all: true }, { uid: true })) || []
      const last = all.filter((uid) => !view || tabOf(uid) === view).sort((a, b) => a - b).slice(-LIMIT)
      if (last.length === 0) return []
      return (await c.fetchAll(last, FIELDS, { uid: true })).map((m) => ({ ...this.mail('inbox', m), tab: tabOf(m.uid) }))
    })
  }

  async unread(): Promise<Record<Tab, number>> {
    const count: Record<Tab, number> = { primary: 0, promotions: 0, social: 0, updates: 0 }
    await this.inPath('INBOX', true, async (c) => {
      await c.noop()
      const special = await this.tabs(c)
      for (const uid of (await c.search({ seen: false }, { uid: true })) || []) count[special.get(uid) ?? 'primary']++
    })
    return count
  }

  async list(folder: Folder, category: string | null): Promise<Mail[]> {
    if (folder === 'inbox') return this.inbox(category)
    if (folder === 'archive' && category) {
      await this.connected()
      // Può esistere solo in un'altra casella.
      if (!this.labels.has(category)) return []
      const found = await this.inPath(category, true, (c) => this.latest(c))
      // Come in Gmail, anche quelle ancora in Ricevute.
      return found.map((m) => this.mail(null, m, category))
    }
    return this.inPath(await this.pathOf(folder), true, async (c) => {
      if (folder !== 'archive') return (await this.latest(c)).map((m) => this.mail(folder, m))
      const plain = '-in:inbox -in:sent -in:drafts'
      if (category === '') return this.matching(c, folder, `${plain} has:nouserlabels`)
      // Anche le mail inviate, se messe in un'etichetta.
      return this.matching(c, folder, plain, 'in:sent -in:inbox has:userlabels')
    })
  }

  /** Cerca Gmail stesso: anche nel testo delle mail vecchie, senza scaricarle. */
  async search(query: string): Promise<Mail[]> {
    return this.inPath(await this.pathOf('archive'), true, (c) => this.matching(c, null, `${query} -in:drafts`))
  }

  move(moves: Move[]): Promise<void> {
    return this.inOrder(async () => {
      // Le mail che fanno lo stesso percorso vanno insieme.
      const groups = new Map<string, Move[]>()
      for (const m of moves) {
        const key = JSON.stringify([m.from.folder, m.to.folder, [...m.from.categoryIds].sort(), [...m.to.categoryIds].sort()])
        groups.set(key, [...(groups.get(key) ?? []), m])
      }
      for (const group of groups.values()) await this.change(group.map((m) => m.id), group[0]!.from, group[0]!.to)
    })
  }

  mark(gids: string[], folder: Folder, flag: Flag, on: boolean): Promise<void> {
    // Sul server si segna il contrario: "letta" invece di "da leggere".
    const [name, add] = flag === 'starred' ? ['\\Flagged', on] : ['\\Seen', !on]
    return this.inOrder(async () =>
      this.inPath(await this.pathOf(away(folder) ? folder : 'archive'), false, async (c) => {
        const uids = [...(await this.findAll(c, gids)).values()]
        if (uids.length === 0) throw new Error(GONE)
        const range = uids.join(',')
        const done = add
          ? await c.messageFlagsAdd(range, [name], { uid: true })
          : await c.messageFlagsRemove(range, [name], { uid: true })
        if (!done) throw this.failed()
      })
    )
  }

  private async change(gids: string[], from: Place, to: Place): Promise<void> {
    if (from.folder === to.folder && away(to.folder)) return
    if (!away(from.folder) && !away(to.folder)) {
      // Una mail spedita a sé stessi sta anche in "Posta in arrivo": lì non si tocca.
      const keepInbox = from.folder === 'sent' && to.folder === 'sent'
      await this.label(gids, to, from.categoryIds.filter((id) => !to.categoryIds.includes(id)), 1, keepInbox)
      return
    }
    const source = await this.pathOf(away(from.folder) ? from.folder : 'archive')
    // Dal cestino si passa sempre da "Posta in arrivo": è il modo sicuro per farla uscire.
    const destination = await this.pathOf(away(to.folder) ? to.folder : 'inbox')
    await this.inPath(source, false, async (c) => {
      const uids = [...(await this.findAll(c, gids)).values()]
      if (uids.length === 0) throw new Error(GONE)
      if (!(await c.messageMove(uids.join(','), destination, { uid: true }))) throw this.failed()
    })
    for (const gid of gids) this.where.set(gid, destination)
    if (!away(to.folder)) await this.label(gids, to, [], 6)
  }

  private async label(gids: string[], to: Place, remove: string[], attempts: number, keepInbox = false): Promise<void> {
    const inbox = to.folder === 'inbox'
    const add = inbox ? ['\\Inbox'] : []
    for (const id of to.categoryIds) add.push(await this.ensureLabel(id))
    const drop = [...remove, ...(inbox || keepInbox ? [] : ['\\Inbox'])]
    const all = await this.pathOf('archive')
    for (let i = 1; ; i++) {
      const done = await this.inPath(all, false, async (c) => {
        const uids = [...(await this.findAll(c, gids)).values()]
        // Appena uscite dal cestino possono metterci un attimo a ricomparire: si aspettano tutte.
        if (uids.length === 0 || (uids.length < gids.length && i < attempts)) return false
        const range = uids.join(',')
        const options = { uid: true, useLabels: true }
        // Prima si aggiunge, poi si toglie: se cade la linea la mail non resta senza posto.
        if (add.length > 0 && !(await c.messageFlagsAdd(range, add, options))) throw this.failed()
        if (drop.length > 0 && !(await c.messageFlagsRemove(range, drop, options))) throw this.failed()
        return true
      })
      if (done) break
      if (i >= attempts) throw new Error(GONE)
      await new Promise((r) => setTimeout(r, 500))
    }
    for (const gid of gids) this.where.set(gid, all)
  }

  contacts(): Promise<Contact[]> {
    return this.contactsIn('archive')
  }

  /** Su Gmail si cancella solo l'etichetta: le mail restano in "Tutti i messaggi". */
  protected removeLabel(c: ImapFlow, id: string): Promise<unknown> {
    return c.mailboxDelete(id)
  }

  /** Gmail mette da solo la copia in "Inviate". */
  async keepSent(): Promise<void> {}
}
