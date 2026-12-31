import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { call, loadDraft, outgoing, textOf } from './api'
import { NameCategory, PickCategory } from './components/CategoryDialogs'
import { Compose } from './components/Compose'
import { Images } from './components/Avatar'
import { Connect } from './components/Connect'
import { Guide, LESSONS, type Lesson } from './components/Guide'
import { Help } from './components/Help'
import { Icon } from './components/Icon'
import { MailList, type Action } from './components/MailList'
import { FileRow, MailView, type FileAction } from './components/MailView'
import { Modal } from './components/Modal'
import { DEFAULT_TEXT, Settings, TEXT_SIZES, type Look } from './components/Settings'
import { Sidebar } from './components/Sidebar'
import { canView, Viewer } from './components/Viewer'
import { longDate, normalize, shortDate } from './format'
import { decode, safeLink, wordsOf } from './links'
import { mockMails, MY_ADDRESS } from './mockData'
import { FOLDER_NAMES, KIND_NAMES, MAIN, TAB_NAMES, type AccountInfo, type Attachment, type Category, type Contact, type Draft, type Folder, type Mail, type Place, type Result, type Tab } from './types'

const COLORS = ['#2f6fa8', '#b4552d', '#3d8159', '#8a5aa3', '#b08a1e', '#b23a5e', '#3b8a8f', '#6b6f76']
const EMPTY_DRAFT: Draft = { to: '', subject: '', body: '', quote: '', attachments: [] }

const EMPTY_TEXT: Record<Folder, string> = {
  inbox: 'Nessuna mail.',
  sent: 'Nessuna mail inviata.',
  archive: 'Qui non c’è niente.',
  trash: 'Il cestino è vuoto.',
  spam: 'Niente spam.'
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
  | { kind: 'disconnect'; account: AccountInfo }
  | { kind: 'settings' }
  | { kind: 'help' }
  | { kind: 'file'; mailId: string; part: string; name: string }

interface Toast {
  text: string
  undo?: () => void
}

const isBool = (value: unknown) => typeof value === 'boolean'

// Le grandezze sono pensate per uno schermo alto 1440: su uno più basso i caratteri si stringono in proporzione.
const screenScale = () => Math.min(1.5, Math.max(0.75, screen.height / 1440))

const NO_CATEGORY = ''
// Per un minuto dopo uno spostamento vale quello che si vede qui: Gmail può metterci un po' ad aggiornarsi.
const SETTLE = 60_000
// Le mail nuove le annuncia il controllo di ogni minuto; questo serve a chi usa anche il telefono.
const REFRESH = 10 * 60_000
const RETRY = 60_000

/** Etichette vere: il colore dipende dal nome, così resta sempre lo stesso. */
const fromNames = (names: string[]): Category[] =>
  names.map((name) => {
    const sum = [...name].reduce((n, ch) => (n * 31 + ch.codePointAt(0)!) % 9973, 7)
    return { id: name, name, color: COLORS[sum % COLORS.length]! }
  })

/** Nella posta vera l'id è "cartella:casella/codice"; la parte dopo i due punti resta lo stesso quando la mail si sposta. */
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
  /** Nomi delle etichette di ogni casella: nel menu compaiono unite. */
  const [labels, setLabels] = useState<Record<string, string[]>>({})
  const [textSize, setTextSize] = useStored('testo', DEFAULT_TEXT, (v) => TEXT_SIZES.includes(v as number))
  const [dark, setDark] = useStored('scuro', false, isBool)
  const [showTabs, setShowTabs] = useStored('mostra-schede', true, isBool)
  const [moreTabs, setMoreTabs] = useStored('mostra-social', false, isBool)
  const [showLabels, setShowLabels] = useStored('mostra-etichette', true, isBool)
  const [showSelectAll, setShowSelectAll] = useStored('mostra-seleziona', true, isBool)
  const [showTitles, setShowTitles] = useStored('mostra-titoli', true, isBool)
  const [showLessons, setShowLessons] = useStored('mostra-tutorial', true, isBool)
  const [writeInMenu, setWriteInMenu] = useStored('scrivi-nel-menu', false, isBool)
  const [folder, setFolder] = useState<Folder>('inbox')
  const [openId, setOpenId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [restored, setRestored] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<string | null>(null)
  // null: tutte le schede insieme.
  const [pickedTab, setTab] = useState<Tab | null>('primary')
  // Con i filtri nascosti si vedono tutte, altrimenti le Reclam sarebbero introvabili.
  const tab = showTabs ? pickedTab : null
  const TABS = (Object.keys(TAB_NAMES) as Tab[]).filter((t) => moreTabs || t === 'primary' || t === 'promotions')
  /** Il filtro in cui si vede una mail: senza il loro, Social e Aggiornamenti stanno in Principale. */
  const tabOf = (m: Mail): Tab => (m.tab && TABS.includes(m.tab) ? m.tab : 'primary')
  const [selected, setSelected] = useState(new Set<string>())
  const [counts, setCounts] = useState<Record<string, Record<Tab, number>>>({})
  const [failure, setFailure] = useState('')
  const [showFiles, setShowFiles] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  // undefined finché non si sa quali caselle sono collegate; nessuna: mail finte.
  const [known, setAccounts] = useState<AccountInfo[] | undefined>(undefined)
  const accounts = known ?? []
  const real = accounts.length > 0
  const many = accounts.length > 1
  /** Casella mostrata da sola; null: tutte insieme. */
  const [only, setOnly] = useStored<string | null>('solo', null, (v) => v === null || typeof v === 'string')
  const names = [...new Set(accounts.flatMap((a) => labels[a.email] ?? []))].sort((a, b) => a.localeCompare(b, 'it'))
  const categories = real ? fromNames(names) : demoCategories
  const [helper, setHelper] = useState(false)
  useEffect(() => {
    const look = () => void call(window.posta.canHelp()).then(setHelper).catch(() => undefined)
    look()
    // Può essere stato installato nel frattempo.
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [])
  const [lesson, setLesson] = useState<Lesson | null>(null)
  const [images, setImages] = useStored('immagini', true, isBool)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [myName, setMyName] = useState('')
  const [found, setFound] = useState<Mail[]>([])
  const [loading, setLoading] = useState(false)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const troubled = Object.keys(problems).length > 0
  const [tick, setTick] = useState(0)
  const [version, setVersion] = useState('')
  // Dove tornare dopo "Rimetti a posto": dall'archivio e, a parte, dal cestino.
  const origin = useRef(new Map<string, Folder>())
  const [trashedFrom, setTrashedFrom] = useStored<[string, Place][]>('dal-cestino', [], Array.isArray)
  const recent = useRef(new Map<string, number>())
  const settling = (m: Mail) => Date.now() - (recent.current.get(codeOf(m.id)) ?? 0) < SETTLE

  useEffect(() => {
    const fit = () => (document.documentElement.style.fontSize = `${textSize * screenScale()}px`)
    fit()
    // La finestra può passare su un altro schermo.
    window.addEventListener('resize', fit)
    window.addEventListener('focus', fit)
    return () => {
      window.removeEventListener('resize', fit)
      window.removeEventListener('focus', fit)
    }
  }, [textSize])

  // Prima che la pagina si disegni, così non lampeggia chiara.
  useLayoutEffect(() => {
    document.documentElement.dataset['theme'] = dark ? 'dark' : 'light'
    void window.posta.setDark(dark)
  }, [dark])

  const changeLook = (change: Partial<Look>) => {
    if (change.textSize !== undefined) setTextSize(change.textSize)
    if (change.dark !== undefined) setDark(change.dark)
    if (change.tabs !== undefined) setShowTabs(change.tabs)
    if (change.moreTabs !== undefined) {
      setMoreTabs(change.moreTabs)
      setTab('primary')
    }
    if (change.selectAll !== undefined) setShowSelectAll(change.selectAll)
    if (change.titles !== undefined) setShowTitles(change.titles)
    if (change.lessons !== undefined) setShowLessons(change.lessons)
    if (change.writeInMenu !== undefined) setWriteInMenu(change.writeInMenu)
    if (change.labels !== undefined) {
      setShowLabels(change.labels)
      // Senza etichette non si saprebbe come uscire da quella aperta.
      if (!change.labels) setFilter(null)
    }
  }

  // Un vecchio "Mail inviata" non deve restare accanto a una mail nuova.
  const writing = draft !== null
  useEffect(() => {
    void window.posta.writing(writing)
    if (!writing) return
    setToast(null)
    if (real) call(window.posta.contacts()).then(setContacts).catch(() => undefined)
    else {
      const known = mails.filter((m) => m.folder !== 'spam' && m.address !== MY_ADDRESS)
      setContacts([...new Map(known.map((m) => [m.address, { name: m.from, address: m.address, score: 1 }])).values()])
    }
  }, [writing])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), toast.undo ? 20_000 : 10_000)
    return () => clearTimeout(timer)
  }, [toast])

  const patch = (id: string, change: Partial<Mail>) => {
    const apply = (all: Mail[]) => all.map((m) => (m.id === id ? { ...m, ...change } : m))
    setMails(apply)
    setFound(apply)
  }

  const open = mails.find((m) => m.id === openId) ?? found.find((m) => m.id === openId)
  const search = query.trim()
  const searching = search !== ''

  const drop = (all: Mail[], email: string) => all.filter((m) => m.account !== email)

  const enter = (list: AccountInfo[]) => {
    setMyName(list.find((a) => a.name)?.name ?? '')
    if (!real) {
      recent.current.clear()
      setMails([])
      setFound([])
    }
    goTo('inbox')
    setDialog(null)
    setToast(null)
    setAccounts(list)
  }

  useEffect(() => {
    const begin = async () => {
      const list = await call(window.posta.accounts()).catch(() => [])
      const draft = await loadDraft().catch(() => null)
      setOnly((email) => (list.some((a) => a.email === email) ? email : null))
      if (draft) {
        // La casella può essere stata scollegata.
        const from = list.some((a) => a.email === draft.from) ? draft.from : list[0]?.email
        setDraft({ ...draft, from })
        setRestored(true)
      }
      if (list.length > 0) enter(list)
      else setAccounts([])
    }
    void begin()
  }, [])

  useEffect(() => {
    if (!real) return
    // Durante una pausa la domanda si ferma nell'app, senza arrivare al servizio.
    const timer = setInterval(() => setTick((n) => n + 1), troubled ? RETRY : REFRESH)
    return () => clearInterval(timer)
  }, [real, troubled])

  useEffect(() => {
    for (const { email } of accounts)
      call(window.posta.categories(email))
        .then((list) => setLabels((all) => ({ ...all, [email]: list })))
        .catch(() => undefined)
  }, [known, tick])

  const countUnread = (some = accounts.map((a) => a.email)) => {
    for (const email of some)
      call(window.posta.unread(email))
        .then((count) => setCounts((all) => ({ ...all, [email]: count })))
        .catch(() => undefined)
  }

  const view = folder === 'inbox' ? (tab === 'primary' && !moreTabs ? MAIN : tab) : folder === 'archive' ? filter : null
  useEffect(() => setSelected(new Set()), [folder, view, search, only])

  const inView = (m: Mail) =>
    // Un'etichetta mostra anche le mail ancora in Ricevute.
    (m.folder === folder || (folder === 'archive' && !!filter && m.folder === 'inbox')) &&
    (folder !== 'inbox' || tab === null || tabOf(m) === tab) &&
    (folder !== 'archive' ||
      filter === null ||
      (filter === NO_CATEGORY ? m.categoryIds.length === 0 : m.categoryIds.includes(filter)))

  const merge = (old: Mail[], list: Mail[], email: string) => {
    const fresh = refreshed(old, list).filter((m) => !settling(m))
    const ids = new Set(fresh.map((m) => m.id))
    return [...old.filter((m) => !ids.has(m.id) && (m.account !== email || !inView(m) || settling(m))), ...fresh]
  }

  useEffect(() => {
    if (!real) return
    let stale = false
    setLoading(true)
    const solved = (email: string) =>
      setProblems((all) => (email in all ? Object.fromEntries(Object.entries(all).filter(([key]) => key !== email)) : all))
    // Ogni casella per conto suo: se una è lenta o non risponde, l'altra si vede lo stesso.
    const loadOne = async (email: string) => {
      try {
        if (search) {
          const list = await call(window.posta.search(email, search))
          if (stale) return
          setFound((old) => [...drop(old, email), ...refreshed(old, list)])
          solved(email)
          return
        }
        if (!mails.some((m) => m.account === email && inView(m))) {
          const saved = await call(window.posta.saved(email, folder, view))
          if (!stale) setMails((old) => merge(old, saved, email))
        }
        const list = await call(window.posta.list(email, folder, view))
        if (!stale) {
          setMails((old) => merge(old, list, email))
          solved(email)
        }
        if (folder === 'inbox') countUnread([email])
      } catch (e) {
        if (stale) return
        setProblems((all) => ({ ...all, [email]: (e as Error).message }))
        // I risultati della ricerca di prima non c'entrano più.
        if (search) setFound((old) => drop(old, email))
      }
    }
    const load = async () => {
      await Promise.all(accounts.map((a) => loadOne(a.email)))
      if (!stale) setLoading(false)
    }
    // Nella ricerca aspetta che abbia finito di scrivere.
    const timer = setTimeout(() => void load(), search ? 1000 : 0)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [known, folder, view, search, tick])

  const words = normalize(query).split(/\s+/).filter(Boolean)
  const source = real && searching ? found : mails
  const visible = source
    .filter((m) => {
      if (only && m.account !== only) return false
      if (searching) {
        if (real) return m.folder !== 'trash' && m.folder !== 'spam'
        if (m.folder === 'spam' || m.folder === 'trash') return false
        const text = normalize(
          [m.from, m.address, m.to, m.subject, wordsOf(m.body), ...m.attachments.map((a) => a.name)].join(' ')
        )
        return words.every((w) => text.includes(w))
      }
      return inView(m)
    })
    .sort((a, b) => b.date.localeCompare(a.date))

  const goTo = (f: Folder) => {
    setFolder(f)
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
    call(window.posta.read(mail.id, mail.unread))
      .then((body) => {
        patch(mail.id, { body, loaded: true })
        if (mail.unread && mail.account) countUnread([mail.account])
      })
      .catch((e: Error) => {
        setOpenId(null)
        setFailure(e.message)
      })
  }

  // Clic su un avviso. Se sta scrivendo si resta sulla sua mail.
  const openNews = useRef((_mail: Mail) => {})
  openNews.current = (mail) => {
    if (writing) return
    goTo('inbox')
    setOnly(null)
    setTab(null)
    setDialog(null)
    setMails((all) => (all.some((m) => m.id === mail.id) ? all : [mail, ...all]))
    openMail(mail)
  }
  useEffect(() => {
    const stop = [
      window.posta.onNews(() => setTick((n) => n + 1)),
      window.posta.onOpen((mail) => openNews.current(mail)),
      window.posta.onUpdate(setVersion)
    ]
    call(window.posta.readyVersion()).then((v) => v && setVersion(v)).catch(() => undefined)
    return () => stop.forEach((off) => off())
  }, [])

  /** Sposta subito qui e poi sul server; se rifiuta, tutto torna com'era. */
  const place = async (moves: { mail: Mail; to: Place }[]): Promise<Mail[]> => {
    const now = new Map(
      moves.map(({ mail, to }) => [mail.id, { ...mail, ...to, id: real ? `${to.folder}:${codeOf(mail.id)}` : mail.id }])
    )
    const after = new Map([...now.values()].map((m) => [m.id, m]))
    // Una mail spedita a sé stessi compare due volte: nel cestino ci va una volta sola.
    const trashed = new Set(real ? [...after.values()].filter((m) => m.folder === 'trash').map((m) => codeOf(m.id)) : [])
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
    if (!real) return moved
    settle(moved)
    try {
      await call(
        window.posta.move(
          moves.map(({ mail, to }) => ({ id: mail.id, from: { folder: mail.folder, categoryIds: mail.categoryIds }, to }))
        )
      )
      settle(moved)
      countUnread([...new Set(moved.flatMap((m) => m.account ?? []))])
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

  /** Con più mail il server potrebbe averne accettata una parte: si rilegge la situazione vera. */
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

  const setUnread = async (list: Mail[], unread: boolean) => {
    const ids = new Set(list.map((m) => m.id))
    const set = (all: Mail[]) => all.map((m) => (ids.has(m.id) ? { ...m, unread } : m))
    setMails(set)
    setFound(set)
    setFailure('')
    if (!real) return
    settle(list)
    try {
      for (const f of new Set(list.map((m) => m.folder)))
        await call(window.posta.mark(list.filter((m) => m.folder === f).map((m) => m.id), f, unread))
      countUnread()
    } catch (e) {
      const old = new Map(list.map((m) => [m.id, m.unread]))
      const back = (all: Mail[]) => all.map((m) => ({ ...m, unread: old.get(m.id) ?? m.unread }))
      setMails(back)
      setFound(back)
      failed(list, e as Error)
    }
  }

  const mark = (list: Mail[], read: boolean) => {
    setSelected(new Set())
    void setUnread(list, !read)
  }

  const mailOf = (id: string) => mails.find((m) => m.id === id) ?? found.find((m) => m.id === id)
  const mine = (mail: Mail) => (real ? accounts.some((a) => a.email === mail.address.toLowerCase()) : mail.address === MY_ADDRESS)
  // Su Gmail una mail inviata resta sempre in Inviate, anche con un'etichetta.
  const onGmail = (mail: Mail) => accounts.some((a) => a.kind === 'gmail' && a.email === mail.account)
  const canArchive = (mail: Mail) => mail.folder === 'inbox' || (mail.folder === 'sent' && !onGmail(mail))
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
      folder: onGmail(mail) && mail.folder === 'sent' ? 'sent' : 'archive',
      // Dall'archivio si cambia etichetta; altrove si aggiunge a quelle che ha già.
      categoryIds: !category ? [] : mail.folder === 'archive' || (real && !onGmail(mail)) ? [category.id] : [...new Set([...mail.categoryIds, category.id])]
    })
    const text = category ? `${say(list, 'Aggiunta', 'aggiunte')} a ${category.name}` : say(list, 'Etichetta tolta', 'senza etichetta')
    move(list.map((mail) => ({ mail, to: place(mail) })), text)
  }

  const homeOf = (mail: Mail): Place => {
    const code = codeOf(mail.id)
    const before = mail.folder === 'trash' ? trashedFrom.find(([id]) => id === code || code.endsWith(`/${id}`))?.[1] : undefined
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
    if (list.every(canArchive)) actions.push({ icon: 'archive', label: 'Archivia', run: () => archive(list) })
    // Sulla singola riga no: lì i pulsanti sono pochi, l'etichetta si mette aprendo la mail.
    if (bulk && every('inbox', 'sent', 'archive'))
      actions.push({ icon: 'folder', label: 'Aggiungi a etichetta', run: () => setDialog({ kind: 'pick', mailIds: list.map((m) => m.id) }) })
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

  /** Le etichette sono comuni: la modifica si fa in ogni casella. */
  const everywhere = async (work: (email: string) => Promise<Result<string[]>>) => {
    const results = await Promise.allSettled(
      accounts.map(async ({ email }) => {
        const list = await call(work(email))
        setLabels((all) => ({ ...all, [email]: list }))
      })
    )
    const bad = results.find((r) => r.status === 'rejected')
    if (bad) throw bad.reason
  }

  const saveCategory = async (name: string) => {
    if (dialog?.kind !== 'name') return
    const { category, mailIds } = dialog
    if (real) {
      setDialog(null)
      setFailure('')
      try {
        if (category) {
          await everywhere((email) => window.posta.renameCategory(email, category.id, name))
          renameIn(category.id, name)
          setFilter((f) => (f === category.id ? name : f))
          return
        }
        await everywhere((email) => window.posta.createCategory(email, name))
        if (mailIds) archiveIn(mailIds, fromNames([name])[0]!)
        else setToast({ text: `Etichetta ${name} creata` })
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
      setToast({ text: `Etichetta ${name} creata` })
    }
  }

  const deleteCategory = async (category: Category) => {
    setDialog(null)
    if (real) {
      setFailure('')
      try {
        await everywhere((email) => window.posta.deleteCategory(email, category.id))
      } catch (e) {
        setFailure((e as Error).message)
        return
      }
    } else setDemoCategories((all) => all.filter((c) => c.id !== category.id))
    renameIn(category.id, null)
    setFilter(null)
  }

  const openLink = (mail: Mail, href: string) => {
    const url = safeLink(href)
    // Un indirizzo di posta si scrive da qui, non da un altro programma.
    if (url?.protocol === 'mailto:')
      setDraft({ ...EMPTY_DRAFT, from: mail.account, to: decode(url.pathname), subject: url.searchParams.get('subject') ?? '' })
    else {
      setFailure('')
      call(window.posta.openLink(href)).catch((e: Error) => setFailure(e.message))
    }
  }

  const quoteOf = (m: Mail) => `${longDate(m.date)}, ${m.from} ha scritto:\n\n${wordsOf(m.body)}`
  const withPrefix = (prefix: string, subject: string) =>
    subject.toLowerCase().startsWith(prefix.toLowerCase()) ? subject : `${prefix} ${subject}`

  const closeDraft = () => {
    setDraft(null)
    setRestored(false)
  }

  const send = async (d: Draft) => {
    if (real) {
      const note = await call(window.posta.send(await outgoing(d)))
      closeDraft()
      setToast({ text: note || 'Mail inviata' })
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
        attachments: d.attachments
      },
      ...all
    ])
    closeDraft()
    setToast({ text: 'Prova: mail non spedita davvero' })
  }

  const onFile = async (mail: Mail, file: Attachment, action: FileAction) => {
    if (!file.part) {
      setToast({ text: 'Documento finto: collega la posta' })
      return
    }
    if (action === 'open' && canView(file.name)) {
      setToast(null)
      setDialog({ kind: 'file', mailId: mail.id, part: file.part, name: file.name })
      return
    }
    setToast({ text: 'Scarico…' })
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

  const disconnect = async ({ email }: AccountInfo) => {
    setDialog(null)
    setFailure('')
    try {
      const left = await call(window.posta.disconnect(email))
      setMails((all) => (left.length > 0 ? drop(all, email) : mockMails))
      setFound((all) => drop(all, email))
      setProblems({})
      setLoading(false)
      goTo('inbox')
      setOnly(null)
      setAccounts(left)
    } catch (e) {
      setFailure((e as Error).message)
    }
  }

  if (known === undefined) return null
  const newIn = (t: Tab, email?: string) =>
    mails.filter((m) => m.account === email && m.folder === 'inbox' && m.unread && tabOf(m) === t).length
  const unreadOf = (t: Tab, emails: string[]) =>
    real
      ? emails.reduce((sum, email) => {
          const count = counts[email]
          // Il servizio conta sempre tutti e quattro: chi non ha un filtro suo va in Principale.
          const mine = (Object.keys(TAB_NAMES) as Tab[]).filter((x) => x === t || (t === 'primary' && !TABS.includes(x)))
          return sum + (count ? mine.reduce((n, x) => n + count[x], 0) : newIn(t, email))
        }, 0)
      : newIn(t)
  const everyone = accounts.map((a) => a.email)
  const shown = only ? [only] : everyone
  const unreadIn = Object.fromEntries(TABS.map((t) => [t, unreadOf(t, shown)])) as Record<Tab, number>
  /** "Gmail" o "Yahoo"; con due caselle dello stesso servizio, l'indirizzo. */
  const boxName = (a: AccountInfo) => (accounts.filter((b) => b.kind === a.kind).length > 1 ? a.email : KIND_NAMES[a.kind])
  const boxOf = (mail: Mail) => {
    const a = accounts.find((x) => x.email === mail.account)
    return a ? boxName(a) : ''
  }
  /** La casella scelta nelle Impostazioni: il titolo lo ricorda, perché da qui non si vedrebbe. */
  const onlyBox = accounts.find((a) => a.email === only)
  const activeCategory = categories.find((c) => c.id === filter)

  let content
  if (draft) {
    content = <Compose initial={draft} restored={restored} contacts={contacts} accounts={accounts} onClose={closeDraft} onSend={send} />
  } else if (open) {
    content = (
      <MailView
        box={many ? (open.account ?? '') : ''}
        mail={open}
        categories={showLabels ? categories.filter((c) => open.categoryIds.includes(c.id)) : []}
        onBack={() => setOpenId(null)}
        onReply={() =>
          setDraft({
            ...EMPTY_DRAFT,
            from: open.account,
            to: mine(open) ? open.to : (open.replyTo ?? open.address),
            subject: withPrefix('Re:', open.subject),
            quote: quoteOf(open),
            replyId: open.id
          })
        }
        onForward={() =>
          setDraft({
            ...EMPTY_DRAFT,
            from: open.account,
            subject: withPrefix('I:', open.subject),
            quote: quoteOf(open),
            attachments: open.attachments.map((a) => ({ ...a, mailId: open.id }))
          })
        }
        onArchive={canArchive(open) ? () => archive([open]) : undefined}
        onLabel={() => setDialog({ kind: 'pick', mailIds: [open.id] })}
        onUnread={() => {
          setOpenId(null)
          mark([open], false)
        }}
        onLink={(href) => openLink(open, href)}
        onTrash={() => trash([open])}
        onRestore={() => restore([open])}
        onFile={(file, action) => void onFile(open, file, action)}
      />
    )
  } else {
    const files = visible.flatMap((m) => m.attachments.map((file, i) => ({ file, m, key: `${m.id}-${i}` })))
    content = (
      <>
        <h1>{searching ? 'Risultati della ricerca' : (activeCategory?.name ?? FOLDER_NAMES[folder])}{onlyBox && ` · ${boxName(onlyBox)}`}</h1>
        {folder === 'inbox' && !searching && showTabs && (
          <div className="chips" role="group" aria-label="Schede">
            {TABS.map((t) => (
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
            {showLabels && <div className="chips" role="group" aria-label="Etichette">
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
            </div>}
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
        {loading && (searching || visible.length === 0) ? (
          <p className="empty">{searching ? 'Cerco…' : 'Carico la posta…'}</p>
        ) : visible.length === 0 && shown.some((email) => problems[email]) ? null : folder === 'archive' && showFiles && !searching ? (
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
            boxOf={many && !only ? boxOf : undefined}
            categories={showLabels ? categories : []}
            emptyText={
              searching
                ? 'Non trovato. Prova un’altra parola.'
                : folder === 'inbox' && tab
                  ? `Nessuna mail in ${TAB_NAMES[tab]}.`
                  : EMPTY_TEXT[folder]
            }
            selected={selected}
            selectAll={showSelectAll}
            titles={showTitles}
            actionsFor={actionsFor}
            onSelect={(ids, on) =>
              setSelected((old) => new Set(on ? [...old, ...ids] : [...old].filter((id) => !ids.includes(id))))
            }
            onOpen={openMail}
          />
        )}
        {real && visible.length >= 100 && (
          <p className="empty">Solo le ultime 100. Per le altre usa Cerca.</p>
        )}
      </>
    )
  }

  const writeButton = (
    <button className="write" disabled={writing} onClick={() => setDraft({ ...EMPTY_DRAFT, from: only ?? accounts[0]?.email })}>
      <Icon name="write" /> Scrivi nuova email
    </button>
  )

  return (
    <Images.Provider value={real && images}>
    <div className="app">
      <Sidebar
        write={writeInMenu ? writeButton : null}
        reading={!draft && Boolean(open)}
        folder={folder}
        unread={TABS.reduce((sum, t) => sum + unreadOf(t, everyone), 0)}
        // Mentre scrive il menu è disattivato: si esce solo con "Indietro", così non perde il testo.
        locked={draft !== null}
        labels={showLabels ? categories : null}
        label={folder === 'archive' && filter ? filter : null}
        onLabel={(id) => {
          goTo('archive')
          setFilter(id)
        }}
        onNewLabel={() => setDialog({ kind: 'name', category: null })}
        onOpen={goTo}
        onHelp={helper ? () => setDialog({ kind: 'help' }) : undefined}
      />
      <main>
        {showLessons && !draft && !open && (
          <div className="lessons" role="group" aria-label="Aiuto">
            {LESSONS.map((l) => (
              <button
                key={l.question}
                onClick={() => {
                  if (document.querySelector(l.steps[0]!.target)) setLesson(l)
                  else setToast({ text: 'Qui non ci sono email con allegati' })
                }}
              >
                {l.question}
              </button>
            ))}
          </div>
        )}
        <div className="top">
          {/* Con una mail aperta non serve: lì si risponde. */}
          {!draft && !open && !writeInMenu && writeButton}
          {!draft && !open && (
            <div className="search">
              <Icon name="search" />
              <input
                type="text"
                aria-label="Cerca"
                placeholder="Cerca"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query !== '' && (
                <button className="btn" onClick={() => setQuery('')}>
                  <Icon name="close" /> Cancella
                </button>
              )}
            </div>
          )}
          {(draft || open) && <span className="spacer" />}
          <button className="gear" onClick={() => setDialog({ kind: 'settings' })}>
            <Icon name="settings" /> Impostazioni
          </button>
        </div>
        {version && !draft && (
          <div className="notice" role="status">
            <span>C’è una versione nuova.</span>
            <button
              className="btn primary"
              onClick={() => void call(window.posta.openUpdatePage()).catch((e: Error) => setFailure(e.message))}
            >
              Scarica
            </button>
          </div>
        )}
        {failure && (
          <p className="error problem" role="alert">
            {failure}
          </p>
        )}
        {accounts.map(
          ({ email }) =>
            problems[email] && (
              <p key={email} className="error problem" role="alert">
                {many && `${email}: `}
                {problems[email]}
              </p>
            )
        )}
        {content}
      </main>

      {lesson && <Guide key={lesson.question} steps={lesson.steps} onEnd={() => setLesson(null)} />}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button onClick={toast.undo}>Annulla</button>}
        </div>
      )}

      {dialog?.kind === 'connect' && <Connect name={myName} onDone={(list) => {
        setOnly(null)
        enter(list)
      }} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'file' && <Viewer mailId={dialog.mailId} part={dialog.part} name={dialog.name} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'help' && <Help onClose={() => setDialog(null)} />}
      {dialog?.kind === 'settings' && (
        <Settings
          helper={helper}
          accounts={accounts}
          boxName={boxName}
          only={only}
          onOnly={(email) => {
            setOpenId(null)
            setOnly(email)
            setDialog(null)
          }}
          loading={loading}
          onRefresh={() => {
            void window.posta.refresh().then(() => setTick((n) => n + 1))
            setDialog(null)
          }}
          writing={draft !== null}
          look={{ textSize, dark, tabs: showTabs, moreTabs, labels: showLabels, selectAll: showSelectAll, titles: showTitles, lessons: showLessons, writeInMenu }}
          onLook={changeLook}
          onAdd={() => setDialog({ kind: 'connect' })}
          onRemove={(account) => setDialog({ kind: 'disconnect', account })}
          name={myName}
          images={images}
          onName={setMyName}
          onImages={setImages}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'disconnect' && (
        <Modal title={`Scollegare ${dialog.account.email}?`} onClose={() => setDialog(null)}>
          <p>Le mail restano su {KIND_NAMES[dialog.account.kind]}. Per ricollegarla serve la password per le app.</p>
          <div className="modal-buttons">
            <button className="btn primary" onClick={() => setDialog(null)}>
              No, lasciala
            </button>
            <button className="btn danger" onClick={() => void disconnect(dialog.account)}>
              Scollega casella
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'pick' && (
        <PickCategory
          categories={categories}
          current={dialog.mailIds.length === 1 ? (mailOf(dialog.mailIds[0]!)?.categoryIds ?? []) : null}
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
            Le mail restano in Archivio.
            {real && ` L’etichetta sparisce anche da ${[...new Set(accounts.map((a) => KIND_NAMES[a.kind]))].join(' e ')}.`}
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
