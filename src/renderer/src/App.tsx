import { useEffect, useRef, useState } from 'react'
import { call, outgoing, textOf } from './api'
import { NameCategory, PickCategory } from './components/CategoryDialogs'
import { Compose } from './components/Compose'
import { Connect, NameDialog } from './components/Connect'
import { Icon } from './components/Icon'
import { MailList } from './components/MailList'
import { FileRow, MailView, type FileAction } from './components/MailView'
import { Modal } from './components/Modal'
import { Sidebar, TEXT_SIZES } from './components/Sidebar'
import { longDate, normalize, shortDate } from './format'
import { mockMails, MY_ADDRESS } from './mockData'
import { FOLDER_NAMES, type AccountInfo, type Attachment, type Category, type Draft, type Folder, type Mail, type Place } from './types'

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
  | { kind: 'pick'; mailId: string }
  | { kind: 'name'; category: Category | null; mailId?: string }
  | { kind: 'delete'; category: Category }
  | { kind: 'connect' }
  | { kind: 'disconnect' }
  | { kind: 'my-name' }

interface Toast {
  text: string
  undo?: () => void
}

const NO_CATEGORY = ''
// Per un minuto dopo uno spostamento vale quello che si vede qui: Gmail può metterci un po' ad aggiornarsi.
const SETTLE = 60_000
const REFRESH = 2 * 60_000

/** Categorie di Gmail: il colore dipende dal nome, così resta sempre lo stesso. */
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
    return known?.loaded ? { ...m, body: known.body, loaded: true, unread: false } : m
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
  const [showFiles, setShowFiles] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  // Posta vera: undefined finché non si sa se c'è una casella collegata, null con le mail finte.
  const [account, setAccount] = useState<string | null | undefined>(undefined)
  const categories = account ? gmailCategories : demoCategories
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
    if (writing) setToast(null)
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
  const search = query.trim()
  const searching = search !== ''

  const enter = ({ email, name }: AccountInfo) => {
    setMyName(name)
    recent.current.clear()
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

  const inView = (m: Mail) =>
    m.folder === folder &&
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
            const saved = await call(window.posta.saved(folder, filter))
            if (!stale) setMails((old) => merge(old, saved))
          }
          const list = await call(window.posta.list(folder, filter))
          if (!stale) setMails((old) => merge(old, list))
        }
      } catch (e) {
        if (!stale) setProblem((e as Error).message)
      }
      if (!stale) setLoading(false)
    }
    // Nella ricerca aspetta che abbia finito di scrivere.
    const timer = setTimeout(() => void load(), search ? 600 : 0)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [account, folder, filter, search, tick])

  const words = normalize(query).split(/\s+/).filter(Boolean)
  const visible = (account && searching ? found : mails)
    .filter((m) => {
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
    setOpenId(null)
    setQuery('')
    setFilter(null)
    setShowFiles(false)
  }

  const openMail = (mail: Mail) => {
    patch(mail.id, { unread: false })
    setOpenId(mail.id)
    if (mail.loaded !== false) return
    call(window.posta.read(mail.id))
      .then((body) => patch(mail.id, { body, loaded: true }))
      .catch((e: Error) => {
        setOpenId(null)
        setProblem(e.message)
      })
  }

  /** Sposta subito qui e poi su Gmail; se Gmail rifiuta, tutto torna com'era. */
  const place = async (mail: Mail, to: Place): Promise<Mail | null> => {
    const from: Place = { folder: mail.folder, categoryIds: mail.categoryIds }
    const code = codeOf(mail.id)
    const moved: Mail = { ...mail, ...to, id: account ? `${to.folder}:${code}` : mail.id }
    const swap = (before: Mail, after: Mail) => (all: Mail[]) =>
      all
        .filter((m) => m.id === before.id || (m.id !== after.id && !(account && to.folder === 'trash' && codeOf(m.id) === code)))
        .map((m) => (m.id === before.id ? { ...m, ...to, id: after.id } : m))
    setMails(swap(mail, moved))
    setFound(swap(mail, moved))
    if (!account) return moved
    recent.current.set(code, Date.now())
    try {
      await call(window.posta.move(mail.id, from, to))
      recent.current.set(code, Date.now())
      return moved
    } catch (e) {
      const back = (all: Mail[]) => all.map((m) => (m.id === moved.id ? { ...m, ...from, id: mail.id } : m))
      setMails(back)
      setFound(back)
      recent.current.delete(code)
      setToast(null)
      setProblem((e as Error).message)
      return null
    }
  }

  const move = (mail: Mail, to: Folder, categoryIds: string[], text: string) => {
    const before: Place = { folder: mail.folder, categoryIds: mail.categoryIds }
    const code = codeOf(mail.id)
    if (mail.folder === 'inbox' || mail.folder === 'sent') origin.current.set(code, mail.folder)
    if (to === 'trash') setTrashedFrom((all) => [...all.filter(([id]) => id !== code), [code, before] as [string, Place]].slice(-500))
    setOpenId(null)
    setProblem('')
    const done = place(mail, { folder: to, categoryIds })
    setToast({
      text,
      undo: () => {
        setToast(null)
        void done.then((moved) => moved && place(moved, before))
      }
    })
  }

  const mailOf = (id: string) => mails.find((m) => m.id === id) ?? found.find((m) => m.id === id)
  const mine = (mail: Mail) => mail.address === (account ?? MY_ADDRESS)

  /** category null: "Senza categoria". */
  const archiveIn = (mailId: string, category: Category | null) => {
    const mail = mailOf(mailId)
    setDialog(null)
    if (!mail) return
    // Dall'archivio si cambia categoria; altrove si aggiunge a quelle che ha già.
    const ids = !category ? [] : mail.folder === 'archive' ? [category.id] : [...new Set([...mail.categoryIds, category.id])]
    // Su Gmail una mail inviata resta sempre in Inviate, anche con una categoria.
    const to = account && mail.folder === 'sent' ? 'sent' : 'archive'
    move(mail, to, ids, category ? `Archiviata in ${category.name}` : to === 'sent' ? 'Tolta dalle categorie' : 'Archiviata')
  }

  const restore = (mail: Mail) => {
    const code = codeOf(mail.id)
    const before = mail.folder === 'trash' ? trashedFrom.find(([id]) => id === code)?.[1] : undefined
    const known = before?.folder ?? (mail.folder === 'archive' ? origin.current.get(code) : undefined)
    const target = known ?? (mine(mail) ? 'sent' : 'inbox')
    // Una categoria può essere stata eliminata nel frattempo.
    const ids = (before ?? mail).categoryIds.filter((id) => categories.some((c) => c.id === id))
    move(mail, target, target === 'sent' && mail.folder === 'archive' ? [] : ids, `Rimessa in ${FOLDER_NAMES[target]}`)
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
    const { category, mailId } = dialog
    if (account) {
      setDialog(null)
      setProblem('')
      try {
        const names = await call(category ? window.posta.renameCategory(category.id, name) : window.posta.createCategory(name))
        const list = fromGmail(names)
        setGmailCategories(list)
        if (category) {
          renameIn(category.id, name)
          setFilter((f) => (f === category.id ? name : f))
        } else if (mailId) archiveIn(mailId, list.find((c) => c.id === name) ?? null)
      } catch (e) {
        setProblem((e as Error).message)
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
    if (mailId) archiveIn(mailId, created)
    else setDialog(null)
  }

  const deleteCategory = async (category: Category) => {
    setDialog(null)
    if (account) {
      setProblem('')
      try {
        setGmailCategories(fromGmail(await call(window.posta.deleteCategory(category.id))))
      } catch (e) {
        setProblem((e as Error).message)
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
  const activeCategory = categories.find((c) => c.id === filter)

  let content
  if (draft) {
    content = <Compose initial={draft} onClose={() => setDraft(null)} onSend={send} />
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
        onArchive={() => move(open, 'archive', open.categoryIds, 'Archiviata')}
        onPickCategory={() => setDialog({ kind: 'pick', mailId: open.id })}
        onTrash={() => move(open, 'trash', open.categoryIds, 'Spostata nel cestino')}
        onRestore={() => restore(open)}
        onFile={(file, action) => void onFile(open, file, action)}
        canArchive={!account || open.folder !== 'sent'}
      />
    )
  } else {
    const files = visible.flatMap((m) => m.attachments.map((file, i) => ({ file, m, key: `${m.id}-${i}` })))
    content = (
      <>
        <h1>{searching ? 'Risultati della ricerca' : FOLDER_NAMES[folder]}</h1>
        {folder === 'archive' && !searching && (
          <>
            <div className="chips" role="group" aria-label="Categorie">
              <button className="chip" aria-pressed={filter === null} onClick={() => setFilter(null)}>
                Tutto
              </button>
              {categories.map((c) => (
                <button key={c.id} className="chip" aria-pressed={filter === c.id} onClick={() => setFilter(c.id)}>
                  <i className="dot" style={{ background: c.color }} /> {c.name}
                </button>
              ))}
              {categories.length > 0 && (
                <button
                  className="chip"
                  aria-pressed={filter === NO_CATEGORY}
                  onClick={() => setFilter(NO_CATEGORY)}
                >
                  Senza categoria
                </button>
              )}
              <button className="chip add" onClick={() => setDialog({ kind: 'name', category: null })}>
                <Icon name="plus" /> Nuova categoria
              </button>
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
                    <Icon name="trash" /> Elimina categoria
                  </button>
                </>
              )}
            </div>
          </>
        )}
        {loading && (searching || visible.length === 0) ? (
          <p className="empty">{searching ? 'Cerco…' : 'Carico la posta…'}</p>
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
            emptyText={searching ? 'Non ho trovato niente. Prova con un’altra parola.' : EMPTY_TEXT[folder]}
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
    <div className="app">
      <Sidebar
        folder={folder}
        unread={mails.filter((m) => m.folder === 'inbox' && m.unread).length}
        textSize={textSize}
        // Mentre scrive il menu è disattivato: si esce solo con "Indietro", così non perde il testo.
        locked={draft !== null}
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
            <button className="btn" onClick={() => setDialog({ kind: 'my-name' })}>
              Il tuo nome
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
              onChange={(e) => setQuery(e.target.value)}
            />
            {searching && (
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
      {dialog?.kind === 'my-name' && (
        <NameDialog
          name={myName}
          onDone={(name) => {
            setMyName(name)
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
          current={mailOf(dialog.mailId)?.categoryIds ?? []}
          onPick={(id) => archiveIn(dialog.mailId, categories.find((c) => c.id === id) ?? null)}
          onNew={() => setDialog({ kind: 'name', category: null, mailId: dialog.mailId })}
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
        <Modal title={`Eliminare la categoria ${dialog.category.name}?`} onClose={() => setDialog(null)}>
          <p>
            Le mail non si perdono: restano in Archivio, senza categoria.
            {account && ' La categoria sparisce anche da Gmail.'}
          </p>
          <div className="modal-buttons">
            <button className="btn primary" onClick={() => setDialog(null)}>
              No, tienila
            </button>
            <button className="btn danger" onClick={() => void deleteCategory(dialog.category)}>
              Elimina categoria
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
