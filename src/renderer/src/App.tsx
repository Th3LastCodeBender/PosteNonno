import { useEffect, useRef, useState } from 'react'
import { call, outgoing, textOf } from './api'
import { NameCategory, PickCategory } from './components/CategoryDialogs'
import { Compose } from './components/Compose'
import { Images } from './components/Avatar'
import { Connect, Settings } from './components/Connect'
import { Icon } from './components/Icon'
import { MailList, type Action } from './components/MailList'
import { FileRow, MailView, type FileAction } from './components/MailView'
import { Modal } from './components/Modal'
import { Sidebar, TEXT_SIZES } from './components/Sidebar'
import { longDate, normalize, shortDate } from './format'
import { mockMails, MY_ADDRESS } from './mockData'
import { FOLDER_NAMES, TAB_NAMES, type AccountInfo, type Attachment, type Category, type Contact, type Draft, type Flag, type Folder, type Mail, type Place, type Tab } from './types'

const COLORS = ['#2f6fa8', '#b4552d', '#3d8159', '#8a5aa3', '#b08a1e', '#b23a5e', '#3b8a8f', '#6b6f76']
const EMPTY_DRAFT: Draft = { to: '', subject: '', body: '', quote: '', attachments: [] }

const EMPTY_TEXT: Record<Folder, string> = {
  inbox: 'Nessuna mail da leggere. Tutto in ordine.',
  sent: 'Non hai ancora inviato mail.',
  archive: 'Qui non c’è ancora niente.',
  trash: 'Il cestino è vuoto.',
  spam: 'Nessuna mail indesiderata.'
}

function useStored<T>(key: string, fallback: T, valid: (value: unknown) => boolean) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
      return valid(saved) ? (saved as T) : fallback
    } catch {
      return fallback
    }
  })
  useEffect(() => localStorage.setItem(key, JSON.stringify(value)), [key, value])
  return [value, setValue] as const
}

type Dialog =
  | { kind: 'pick'; mailIds: string[] }
  | { kind: 'name'; category: Category | null; mailIds?: string[] }
  | { kind: 'delete'; category: Category }
  | { kind: 'connect' }
  | { kind: 'disconnect' }
  | { kind: 'settings' }

interface Toast {
  text: string
  undo?: () => void
}

const NO_CATEGORY = ''
// Per un minuto dopo uno spostamento vale quello che si vede qui: Gmail può metterci un po' ad aggiornarsi.
const SETTLE = 60_000
const REFRESH = 2 * 60_000

/** Etichette di Gmail: il colore dipende dal nome, così resta sempre lo stesso. */
const fromGmail = (names: string[]): Category[] =>
  names.map((name) => {
    const sum = [...name].reduce((n, ch) => (n * 31 + ch.codePointAt(0)!) % 9973, 7)
    return { id: name, name, color: COLORS[sum % COLORS.length]! }
  })

/** Nella posta vera l'id è "cartella:codice"; il codice resta lo stesso quando la mail si sposta. */
const codeOf = (id: string) => id.slice(id.indexOf(':') + 1)

/** Aggiorna l'elenco senza riscaricare i testi già letti. */
const refreshed = (old: Mail[], fresh: Mail[]) =>
  fresh.map((m) => {
    const known = old.find((o) => o.id === m.id)
    // La scheda la sanno solo le Ricevute, non le etichette.
    const tab = m.tab ?? known?.tab
    return { ...m, ...(tab && { tab }), ...(known?.loaded && { body: known.body, loaded: true }) }
  })

export function App() {
  const [mails, setMails] = useState<Mail[]>(mockMails)
  const [demoCategories, setDemoCategories] = useStored<Category[]>('categorie', [], Array.isArray)
  const [gmailCategories, setGmailCategories] = useState<Category[]>([])
  const [textSize, setTextSize] = useStored('testo', TEXT_SIZES[0], (v) => TEXT_SIZES.includes(v as number))
  const [folder, setFolder] = useState<Folder>('inbox')
  const [openId, setOpenId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<string | null>(null)
  // null: tutte le schede insieme.
  const [tab, setTab] = useState<Tab | null>('primary')
  const [starView, setStarView] = useState(false)
  const [selected, setSelected] = useState(new Set<string>())
  const [counts, setCounts] = useState<Record<Tab, number> | null>(null)
  const [failure, setFailure] = useState('')
  const [showFiles, setShowFiles] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  // Posta vera: undefined finché non si sa se c'è una casella collegata, null con le mail finte.
  const [account, setAccount] = useState<string | null | undefined>(undefined)
  const categories = account ? gmailCategories : demoCategories
  const [images, setImages] = useStored('immagini', true, (v) => typeof v === 'boolean')
  const [contacts, setContacts] = useState<Contact[]>([])
  const [myName, setMyName] = useState('')
  const [found, setFound] = useState<Mail[]>([])
  const [loading, setLoading] = useState(false)
  const [problem, setProblem] = useState('')
  const [tick, setTick] = useState(0)
  // Dove tornare dopo "Rimetti a posto": dall'archivio e, a parte, dal cestino.
  const origin = useRef(new Map<string, Folder>())
  const [trashedFrom, setTrashedFrom] = useStored<[string, Place][]>('dal-cestino', [], Array.isArray)
  const recent = useRef(new Map<string, number>())
  const settling = (m: Mail) => Date.now() - (recent.current.get(codeOf(m.id)) ?? 0) < SETTLE

  useEffect(() => {
    document.documentElement.style.fontSize = `${textSize}px`
  }, [textSize])

  // Un vecchio "Mail inviata" non deve restare accanto a una mail nuova.
  const writing = draft !== null
  useEffect(() => {
    if (!writing) return
    setToast(null)
    if (account) call(window.posta.contacts()).then(setContacts).catch(() => undefined)
    else {
      const known = mails.filter((m) => m.folder !== 'spam' && m.address !== MY_ADDRESS)
      setContacts([...new Map(known.map((m) => [m.address, { name: m.from, address: m.address, score: 1 }])).values()])
    }
  }, [writing])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 10_000)
    return () => clearTimeout(timer)
  }, [toast])

  const patch = (id: string, change: Partial<Mail>) => {
    const apply = (all: Mail[]) => all.map((m) => (m.id === id ? { ...m, ...change } : m))
    setMails(apply)
    setFound(apply)
  }

  const open = mails.find((m) => m.id === openId) ?? found.find((m) => m.id === openId)
  const search = starView ? 'is:starred' : query.trim()
  const searching = search !== ''

  const enter = ({ email, name }: AccountInfo) => {
    setMyName(name)
    recent.current.clear()
    setCounts(null)
    setMails([])
    setFound([])
    goTo('inbox')
    setDialog(null)
    setToast(null)
    setAccount(email)
  }

  useEffect(() => {
    call(window.posta.account())
      .then((info) => (info ? enter(info) : setAccount(null)))
      .catch(() => setAccount(null))
  }, [])

  useEffect(() => {
    if (!account) return
    const timer = setInterval(() => setTick((n) => n + 1), REFRESH)
    return () => clearInterval(timer)
  }, [account])

  useEffect(() => {
    if (!account) return
    call(window.posta.categories())
      .then((names) => setGmailCategories(fromGmail(names)))
      .catch(() => undefined)
  }, [account, tick])

  const countUnread = () => {
    call(window.posta.unread()).then(setCounts).catch(() => undefined)
  }

  const view = folder === 'inbox' ? tab : folder === 'archive' ? filter : null
  useEffect(() => setSelected(new Set()), [folder, view, search])

  const inView = (m: Mail) =>
    // Un'etichetta mostra anche le mail ancora in Ricevute.
    (m.folder === folder || (folder === 'archive' && !!filter && m.folder === 'inbox')) &&
    (folder !== 'inbox' || tab === null || (m.tab ?? 'primary') === tab) &&
    (folder !== 'archive' ||
      filter === null ||
      (filter === NO_CATEGORY ? m.categoryIds.length === 0 : m.categoryIds.includes(filter)))

  const merge = (old: Mail[], list: Mail[]) => {
    const fresh = refreshed(old, list).filter((m) => !settling(m))
    const ids = new Set(fresh.map((m) => m.id))
    return [...old.filter((m) => !ids.has(m.id) && (!inView(m) || settling(m))), ...fresh]
  }

  useEffect(() => {
    if (!account) return
    let stale = false
    setLoading(true)
    setProblem('')
    const load = async () => {
      try {
        if (search) {
          const list = await call(window.posta.search(search))
          if (!stale) setFound((old) => refreshed(old, list))
        } else {
          if (!mails.some(inView)) {
            const saved = await call(window.posta.saved(folder, view))
            if (!stale) setMails((old) => merge(old, saved))
          }
          const list = await call(window.posta.list(folder, view))
          if (!stale) setMails((old) => merge(old, list))
          if (folder === 'inbox') countUnread()
        }
      } catch (e) {
        if (!stale) setProblem((e as Error).message)
      }
      if (!stale) setLoading(false)
    }
    // Nella ricerca aspetta che abbia finito di scrivere.
    const timer = setTimeout(() => void load(), search && !starView ? 600 : 0)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [account, folder, view, search, tick])

  const words = normalize(query).split(/\s+/).filter(Boolean)
  // Con stella: anche quelle appena segnate, che la ricerca di Gmail può non dare subito.
  const source = starView ? [...new Map([...mails, ...found].map((m) => [codeOf(m.id), m])).values()] : account && searching ? found : mails
  const visible = source
    .filter((m) => {
      if (starView) return m.starred && m.folder !== 'trash' && m.folder !== 'spam'
      if (searching) {
        if (account) return m.folder !== 'trash' && m.folder !== 'spam'
        if (m.folder === 'spam' || m.folder === 'trash') return false
        const text = normalize(
          [m.from, m.address, m.to, m.subject, m.body, ...m.attachments.map((a) => a.name)].join(' ')
        )
        return words.every((w) => text.includes(w))
      }
      return inView(m)
    })
    .sort((a, b) => b.date.localeCompare(a.date))

  const goTo = (f: Folder) => {
    setFolder(f)
    setStarView(false)
    setOpenId(null)
    setQuery('')
    setFilter(null)
    setTab('primary')
    setFailure('')
    setShowFiles(false)
  }

  const openMail = (mail: Mail) => {
    setOpenId(mail.id)
    if (mail.loaded !== false) {
      if (mail.unread) mark([mail], true)
      return
    }
    patch(mail.id, { unread: false })
    settle([mail])
    call(window.posta.read(mail.id))
      .then((body) => {
        patch(mail.id, { body, loaded: true })
        if (mail.unread) countUnread()
      })
      .catch((e: Error) => {
        setOpenId(null)
        setProblem(e.message)
      })
  }

  /** Sposta subito qui e poi su Gmail; se Gmail rifiuta, tutto torna com'era. */
  const place = async (moves: { mail: Mail; to: Place }[]): Promise<Mail[]> => {
    const now = new Map(
      moves.map(({ mail, to }) => [mail.id, { ...mail, ...to, id: account ? `${to.folder}:${codeOf(mail.id)}` : mail.id }])
    )
    const after = new Map([...now.values()].map((m) => [m.id, m]))
    // Una mail spedita a sé stessi compare due volte: nel cestino ci va una volta sola.
    const trashed = new Set(account ? [...after.values()].filter((m) => m.folder === 'trash').map((m) => codeOf(m.id)) : [])
    const swap = (all: Mail[]) =>
      all
        .filter((m) => now.has(m.id) || (!after.has(m.id) && !trashed.has(codeOf(m.id))))
        .map((m) => {
          const next = now.get(m.id)
          return next ? { ...m, folder: next.folder, categoryIds: next.categoryIds, id: next.id } : m
        })
    setMails(swap)
    setFound(swap)
    const moved = [...now.values()]
    if (!account) return moved
    settle(moved)
    try {
      await call(
        window.posta.move(
          moves.map(({ mail, to }) => ({ id: mail.id, from: { folder: mail.folder, categoryIds: mail.categoryIds }, to }))
        )
      )
      settle(moved)
      countUnread()
      return moved
    } catch (e) {
      const old = new Map(moves.map(({ mail }) => [now.get(mail.id)!.id, mail]))
      const back = (all: Mail[]) => all.map((m) => old.get(m.id) ?? m)
      setMails(back)
      setFound(back)
      failed(moved, e as Error)
      return []
    }
  }

  const settle = (list: Mail[]) => list.forEach((m) => recent.current.set(codeOf(m.id), Date.now()))

  /** Con più mail Gmail potrebbe averne accettata una parte: si rilegge la situazione vera. */
  const failed = (list: Mail[], error: Error) => {
    list.forEach((m) => recent.current.delete(codeOf(m.id)))
    setToast(null)
    setFailure(error.message)
    setTick((n) => n + 1)
  }

  const move = (moves: { mail: Mail; to: Place }[], text: string) => {
    if (moves.length === 0) return
    const before = new Map(moves.map(({ mail }) => [codeOf(mail.id), { folder: mail.folder, categoryIds: mail.categoryIds }]))
    for (const { mail } of moves)
      if (mail.folder === 'inbox' || mail.folder === 'sent') origin.current.set(codeOf(mail.id), mail.folder)
    const binned = moves.filter(({ to }) => to.folder === 'trash').map(({ mail }) => codeOf(mail.id))
    if (binned.length > 0)
      setTrashedFrom((all) =>
        [...all.filter(([id]) => !binned.includes(id)), ...binned.map((id): [string, Place] => [id, before.get(id)!])].slice(-500)
      )
    setOpenId(null)
    setSelected(new Set())
    setFailure('')
    const done = place(moves)
    setToast({
      text,
      undo: () => {
        setToast(null)
        void done.then((moved) => (moved.length > 0 ? place(moved.map((mail) => ({ mail, to: before.get(codeOf(mail.id))! }))) : moved))
      }
    })
  }

  const setFlag = async (list: Mail[], flag: Flag, on: boolean) => {
    const ids = new Set(list.map((m) => m.id))
    const set = (all: Mail[]) => all.map((m) => (ids.has(m.id) ? { ...m, [flag]: on } : m))
    setMails(set)
    setFound(set)
    setFailure('')
    if (!account) return
    settle(list)
    try {
      for (const f of new Set(list.map((m) => m.folder)))
        await call(window.posta.mark(list.filter((m) => m.folder === f).map((m) => m.id), f, flag, on))
      if (flag === 'unread') countUnread()
    } catch (e) {
      const old = new Map(list.map((m) => [m.id, m[flag]]))
      const back = (all: Mail[]) => all.map((m) => ({ ...m, [flag]: old.get(m.id) ?? m[flag] }))
      setMails(back)
      setFound(back)
      failed(list, e as Error)
    }
  }

  const mark = (list: Mail[], read: boolean) => {
    setSelected(new Set())
    void setFlag(list, 'unread', !read)
  }

  const mailOf = (id: string) => mails.find((m) => m.id === id) ?? found.find((m) => m.id === id)
  const mine = (mail: Mail) => mail.address === (account ?? MY_ADDRESS)
  const canArchive = (mail: Mail) => mail.folder === 'inbox' || (!account && mail.folder === 'sent')
  const say = (list: unknown[], one: string, many: string) => (list.length === 1 ? one : `${list.length} mail ${many}`)

  const archive = (list: Mail[]) =>
    move(list.map((mail) => ({ mail, to: { folder: 'archive', categoryIds: mail.categoryIds } })), say(list, 'Archiviata', 'archiviate'))

  const trash = (list: Mail[]) =>
    move(
      list.map((mail) => ({ mail, to: { folder: 'trash', categoryIds: mail.categoryIds } })),
      say(list, 'Spostata nel cestino', 'spostate nel cestino')
    )

  /** category null: "Senza etichetta". */
  const archiveIn = (mailIds: string[], category: Category | null) => {
    const list = mailIds.map(mailOf).filter((m) => m !== undefined)
    setDialog(null)
    const place = (mail: Mail): Place => ({
      // Su Gmail una mail inviata resta sempre in Inviate, anche con un'etichetta.
      folder: account && mail.folder === 'sent' ? 'sent' : 'archive',
      // Dall'archivio si cambia etichetta; altrove si aggiunge a quelle che ha già.
      categoryIds: !category ? [] : mail.folder === 'archive' ? [category.id] : [...new Set([...mail.categoryIds, category.id])]
    })
    const where = category ? ` in ${category.name}` : ''
    move(list.map((mail) => ({ mail, to: place(mail) })), say(list, 'Archiviata', 'archiviate') + where)
  }

  const homeOf = (mail: Mail): Place => {
    const code = codeOf(mail.id)
    const before = mail.folder === 'trash' ? trashedFrom.find(([id]) => id === code)?.[1] : undefined
    const known = before?.folder ?? (mail.folder === 'archive' ? origin.current.get(code) : undefined)
    const folder = known ?? (mine(mail) ? 'sent' : 'inbox')
    // Un'etichetta può essere stata eliminata nel frattempo.
    const ids = (before ?? mail).categoryIds.filter((id) => categories.some((c) => c.id === id))
    return { folder, categoryIds: folder === 'sent' && mail.folder === 'archive' ? [] : ids }
  }

  const restore = (list: Mail[]) => {
    const moves = list.map((mail) => ({ mail, to: homeOf(mail) }))
    move(moves, say(list, `Rimessa in ${FOLDER_NAMES[moves[0]!.to.folder]}`, 'rimesse a posto'))
  }

  const actionsFor = (list: Mail[], bulk: boolean): Action[] => {
    const every = (...folders: Folder[]) => list.every((m) => folders.includes(m.folder))
    const unread = list.some((m) => m.unread)
    const actions: Action[] = []
    if (every('inbox', 'archive', 'spam'))
      actions.push({
        icon: unread ? 'read' : 'unread',
        label: !unread ? 'Segna da leggere' : list.length === 1 ? 'Segna come letta' : 'Segna come lette',
        run: () => mark(list, unread)
      })
    const free = list.every(canArchive)
    if (free || (bulk && every('inbox', 'sent', 'archive')))
      actions.push({
        icon: free ? 'archive' : 'folder',
        label: free ? 'Archivia' : 'Etichetta',
        run: () => setDialog({ kind: 'pick', mailIds: list.map((m) => m.id) })
      })
    if (bulk && every('inbox', 'sent', 'archive')) {
      const on = list.some((m) => !m.starred)
      actions.push({ icon: 'star', label: on ? 'Metti la stella' : 'Togli la stella', run: () => void setFlag(list, 'starred', on) })
    }
    if (every('archive', 'trash', 'spam')) actions.push({ icon: 'inbox', label: 'Rimetti a posto', run: () => restore(list) })
    if (every('inbox', 'sent', 'archive', 'spam')) actions.push({ icon: 'trash', label: 'Elimina', danger: true, run: () => trash(list) })
    return actions
  }

  const renameIn = (id: string, name: string | null) =>
    setMails((all) =>
      all.map((m) =>
        m.categoryIds.includes(id)
          ? { ...m, categoryIds: m.categoryIds.flatMap((c) => (c !== id ? [c] : name === null ? [] : [name])) }
          : m
      )
    )

  const saveCategory = async (name: string) => {
    if (dialog?.kind !== 'name') return
    const { category, mailIds } = dialog
    if (account) {
      setDialog(null)
      setFailure('')
      try {
        const names = await call(category ? window.posta.renameCategory(category.id, name) : window.posta.createCategory(name))
        const list = fromGmail(names)
        setGmailCategories(list)
        if (category) {
          renameIn(category.id, name)
          setFilter((f) => (f === category.id ? name : f))
        } else if (mailIds) archiveIn(mailIds, list.find((c) => c.id === name) ?? null)
        else setToast({ text: `Etichetta ${name} creata. Per metterci una mail premi Archivia.` })
      } catch (e) {
        setFailure((e as Error).message)
      }
      return
    }
    if (category) {
      setDemoCategories((all) => all.map((c) => (c.id === category.id ? { ...c, name } : c)))
      setDialog(null)
      return
    }
    const color = COLORS.find((c) => !categories.some((x) => x.color === c)) ?? COLORS[categories.length % COLORS.length]!
    const created: Category = { id: crypto.randomUUID(), name, color }
    setDemoCategories((all) => [...all, created])
    if (mailIds) archiveIn(mailIds, created)
    else {
      setDialog(null)
      setToast({ text: `Etichetta ${name} creata. Per metterci una mail premi Archivia.` })
    }
  }

  const deleteCategory = async (category: Category) => {
    setDialog(null)
    if (account) {
      setFailure('')
      try {
        setGmailCategories(fromGmail(await call(window.posta.deleteCategory(category.id))))
      } catch (e) {
        setFailure((e as Error).message)
        return
      }
    } else setDemoCategories((all) => all.filter((c) => c.id !== category.id))
    renameIn(category.id, null)
    setFilter(null)
  }

  const quoteOf = (m: Mail) => `${longDate(m.date)}, ${m.from} ha scritto:\n\n${m.body}`
  const withPrefix = (prefix: string, subject: string) =>
    subject.toLowerCase().startsWith(prefix.toLowerCase()) ? subject : `${prefix} ${subject}`

  const send = async (d: Draft) => {
    if (account) {
      await call(window.posta.send(await outgoing(d)))
      setDraft(null)
      setToast({ text: 'Mail inviata' })
      setTick((n) => n + 1)
      return
    }
    setMails((all) => [
      {
        id: crypto.randomUUID(),
        folder: 'sent',
        categoryIds: [],
        from: 'Io',
        address: MY_ADDRESS,
        to: d.to.trim(),
        subject: d.subject.trim() || '(senza oggetto)',
        body: textOf(d),
        date: new Date().toISOString(),
        unread: false,
        starred: false,
        attachments: d.attachments
      },
      ...all
    ])
    setDraft(null)
    setToast({ text: 'Prova riuscita. La mail non è stata spedita davvero.' })
  }

  const onFile = async (mail: Mail, file: Attachment, action: FileAction) => {
    if (!file.part) {
      setToast({ text: 'Questo è un documento finto: per quelli veri collega Gmail.' })
      return
    }
    setToast({ text: 'Scarico il documento…' })
    try {
      if (action === 'open') {
        await call(window.posta.openFile(mail.id, file.part, file.name))
        setToast(null)
      } else {
        const saved = await call(window.posta.saveFile(mail.id, file.part, file.name))
        setToast(saved ? { text: 'Documento salvato' } : null)
      }
    } catch (e) {
      setToast({ text: (e as Error).message })
    }
  }

  const disconnect = async () => {
    await call(window.posta.disconnect()).catch(() => undefined)
    setMails(mockMails)
    setFound([])
    setProblem('')
    setLoading(false)
    goTo('inbox')
    setDialog(null)
    setAccount(null)
  }

  if (account === undefined) return null
  const newIn = (t: Tab) => mails.filter((m) => m.folder === 'inbox' && m.unread && (m.tab ?? 'primary') === t).length
  const unreadIn: Record<Tab, number> = (account ? counts : null) ?? {
    primary: newIn('primary'),
    promotions: newIn('promotions'),
    social: newIn('social'),
    updates: newIn('updates')
  }
  const activeCategory = categories.find((c) => c.id === filter)

  let content
  if (draft) {
    content = <Compose initial={draft} contacts={contacts} onClose={() => setDraft(null)} onSend={send} />
  } else if (open) {
    content = (
      <MailView
        mail={open}
        categories={categories.filter((c) => open.categoryIds.includes(c.id))}
        onBack={() => setOpenId(null)}
        onReply={() =>
          setDraft({
            ...EMPTY_DRAFT,
            to: open.address === (account ?? MY_ADDRESS) ? open.to : (open.replyTo ?? open.address),
            subject: withPrefix('Re:', open.subject),
            quote: quoteOf(open),
            replyId: open.id
          })
        }
        onForward={() =>
          setDraft({
            ...EMPTY_DRAFT,
            subject: withPrefix('I:', open.subject),
            quote: quoteOf(open),
            attachments: open.attachments.map((a) => ({ ...a, mailId: open.id }))
          })
        }
        onArchive={() => setDialog({ kind: 'pick', mailIds: [open.id] })}
        onUnread={() => {
          setOpenId(null)
          mark([open], false)
        }}
        onStar={() => void setFlag([open], 'starred', !open.starred)}
        onTrash={() => trash([open])}
        onRestore={() => restore([open])}
        onFile={(file, action) => void onFile(open, file, action)}
        canArchive={canArchive(open)}
      />
    )
  } else {
    const files = visible.flatMap((m) => m.attachments.map((file, i) => ({ file, m, key: `${m.id}-${i}` })))
    content = (
      <>
        <h1>{starView ? 'Con stella' : searching ? 'Risultati della ricerca' : (activeCategory?.name ?? FOLDER_NAMES[folder])}</h1>
        {folder === 'inbox' && !searching && (
          <div className="chips" role="group" aria-label="Schede">
            {(Object.keys(TAB_NAMES) as Tab[]).map((t) => (
              <button
                key={t}
                className="chip"
                aria-pressed={tab === t}
                aria-label={unreadIn[t] > 0 ? `${TAB_NAMES[t]}, ${unreadIn[t]} da leggere` : TAB_NAMES[t]}
                onClick={() => setTab(t)}
              >
                {TAB_NAMES[t]}
                {unreadIn[t] > 0 && <span className="count">{unreadIn[t]}</span>}
              </button>
            ))}
            <button className="chip" aria-pressed={tab === null} onClick={() => setTab(null)}>
              Tutte
            </button>
          </div>
        )}
        {folder === 'archive' && !searching && (
          <>
            <div className="chips" role="group" aria-label="Etichette">
              <button className="chip" aria-pressed={filter === null} onClick={() => setFilter(null)}>
                Tutto
              </button>
              {categories.length > 0 && (
                <button
                  className="chip"
                  aria-pressed={filter === NO_CATEGORY}
                  onClick={() => setFilter(NO_CATEGORY)}
                >
                  Senza etichetta
                </button>
              )}
            </div>
            <div className="toolbar">
              <div className="switch" role="group" aria-label="Cosa mostrare">
                <button aria-pressed={!showFiles} onClick={() => setShowFiles(false)}>
                  Mail
                </button>
                <button aria-pressed={showFiles} onClick={() => setShowFiles(true)}>
                  Documenti
                </button>
              </div>
              <span className="spacer" />
              {activeCategory && (
                <>
                  <button className="btn" onClick={() => setDialog({ kind: 'name', category: activeCategory })}>
                    <Icon name="write" /> Cambia nome
                  </button>
                  <button
                    className="btn danger"
                    onClick={() => setDialog({ kind: 'delete', category: activeCategory })}
                  >
                    <Icon name="trash" /> Elimina etichetta
                  </button>
                </>
              )}
            </div>
          </>
        )}
        {loading && ((searching && !starView) || visible.length === 0) ? (
          <p className="empty">{searching && !starView ? 'Cerco…' : 'Carico la posta…'}</p>
        ) : problem && visible.length === 0 ? null : folder === 'archive' && showFiles && !searching ? (
          files.length > 0 ? (
            <ul className="files">
              {files.map(({ file, m, key }) => (
                <FileRow
                  key={key}
                  name={file.name}
                  detail={`${m.from} · ${shortDate(m.date)} · ${file.size}`}
                  onFile={(action) => void onFile(m, file, action)}
                />
              ))}
            </ul>
          ) : (
            <p className="empty">Nessun documento qui.</p>
          )
        ) : (
          <MailList
            mails={visible}
            categories={categories}
            emptyText={
              starView
                ? 'Nessuna mail con la stella. Per metterla, premi la stella accanto alla mail.'
                : searching
                ? 'Non ho trovato niente. Prova con un’altra parola.'
                : folder === 'inbox' && tab
                  ? `Nessuna mail in ${TAB_NAMES[tab]}.`
                  : EMPTY_TEXT[folder]
            }
            selected={selected}
            actionsFor={actionsFor}
            onSelect={(ids, on) =>
              setSelected((old) => new Set(on ? [...old, ...ids] : [...old].filter((id) => !ids.includes(id))))
            }
            onStar={(mail) => void setFlag([mail], 'starred', !mail.starred)}
            onOpen={openMail}
          />
        )}
        {account && visible.length >= 100 && (
          <p className="empty">Qui ci sono le ultime 100. Per trovare le altre usa Cerca.</p>
        )}
      </>
    )
  }

  return (
    <Images.Provider value={!!account && images}>
    <div className="app">
      <Sidebar
        folder={folder}
        unread={Object.values(unreadIn).reduce((a, b) => a + b, 0)}
        textSize={textSize}
        // Mentre scrive il menu è disattivato: si esce solo con "Indietro", così non perde il testo.
        locked={draft !== null}
        starred={starView}
        labels={categories}
        label={folder === 'archive' && !starView && filter ? filter : null}
        onLabel={(id) => {
          goTo('archive')
          setFilter(id)
        }}
        onNewLabel={() => setDialog({ kind: 'name', category: null })}
        onStarred={() => {
          goTo('inbox')
          setFound([])
          setStarView(true)
        }}
        onOpen={goTo}
        onWrite={() => setDraft(EMPTY_DRAFT)}
        onTextSize={setTextSize}
      />
      <main>
        {account ? (
          <div className="demo">
            <span>
              Casella: <strong>{account}</strong>
            </span>
            <button className="btn" disabled={loading} onClick={() => setTick((n) => n + 1)}>
              {loading ? 'Aggiorno…' : 'Aggiorna'}
            </button>
            <button className="btn" onClick={() => setDialog({ kind: 'settings' })}>
              Impostazioni
            </button>
            <button className="btn" disabled={draft !== null} onClick={() => setDialog({ kind: 'disconnect' })}>
              Scollega
            </button>
          </div>
        ) : (
          <div className="demo">
            <span>Versione di prova: le mail sono finte e niente viene spedito.</span>
            {!draft && (
              <button className="btn" onClick={() => setDialog({ kind: 'connect' })}>
                Collega Gmail
              </button>
            )}
          </div>
        )}
        {failure && (
          <p className="error problem" role="alert">
            {failure}
          </p>
        )}
        {problem && (
          <p className="error problem" role="alert">
            {problem}
          </p>
        )}
        {!draft && !open && (
          <div className="search">
            <Icon name="search" />
            <input
              type="text"
              aria-label="Cerca"
              placeholder="Cerca una mail o un documento"
              value={query}
              onChange={(e) => {
                setStarView(false)
                setQuery(e.target.value)
              }}
            />
            {query !== '' && (
              <button className="btn" onClick={() => setQuery('')}>
                <Icon name="close" /> Cancella
              </button>
            )}
          </div>
        )}
        {content}
      </main>

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button onClick={toast.undo}>Annulla</button>}
        </div>
      )}

      {dialog?.kind === 'connect' && <Connect onDone={enter} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'settings' && (
        <Settings
          name={myName}
          images={images}
          onDone={(name, show) => {
            setMyName(name)
            setImages(show)
            setDialog(null)
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'disconnect' && (
        <Modal title="Scollegare la casella?" onClose={() => setDialog(null)}>
          <p>Le mail restano su Gmail. Per rileggerle qui servirà di nuovo la password per le app.</p>
          <div className="modal-buttons">
            <button className="btn primary" onClick={() => setDialog(null)}>
              No, lasciala
            </button>
            <button className="btn danger" onClick={() => void disconnect()}>
              Scollega casella
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'pick' && (
        <PickCategory
          categories={categories}
          current={dialog.mailIds.length === 1 ? (mailOf(dialog.mailIds[0]!)?.categoryIds ?? []) : null}
          onArchive={dialog.mailIds.map(mailOf).every((m) => m && canArchive(m)) ? () => {
            const list = dialog.mailIds.map(mailOf).filter((m) => m !== undefined)
            setDialog(null)
            archive(list)
          } : undefined}
          onClear={dialog.mailIds.every((id) => mailOf(id)?.folder === 'archive') ? () => archiveIn(dialog.mailIds, null) : undefined}
          onPick={(id) => archiveIn(dialog.mailIds, categories.find((c) => c.id === id) ?? null)}
          onNew={() => setDialog({ kind: 'name', category: null, mailIds: dialog.mailIds })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'name' && (
        <NameCategory
          category={dialog.category}
          categories={categories}
          onSave={(name) => void saveCategory(name)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'delete' && (
        <Modal title={`Eliminare l’etichetta ${dialog.category.name}?`} onClose={() => setDialog(null)}>
          <p>
            Le mail non si perdono: restano in Archivio, senza etichetta.
            {account && ' L’etichetta sparisce anche da Gmail.'}
          </p>
          <div className="modal-buttons">
            <button className="btn primary" onClick={() => setDialog(null)}>
              No, tienila
            </button>
            <button className="btn danger" onClick={() => void deleteCategory(dialog.category)}>
              Elimina etichetta
            </button>
          </div>
        </Modal>
      )}
    </div>
    </Images.Provider>
  )
}
