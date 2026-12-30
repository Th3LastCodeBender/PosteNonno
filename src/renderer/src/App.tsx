import { useEffect, useRef, useState } from 'react'
import { NameCategory, PickCategory } from './components/CategoryDialogs'
import { Compose } from './components/Compose'
import { Icon } from './components/Icon'
import { MailList } from './components/MailList'
import { FileRow, MailView } from './components/MailView'
import { Modal } from './components/Modal'
import { Sidebar, TEXT_SIZES } from './components/Sidebar'
import { longDate, normalize, shortDate } from './format'
import { mockMails, MY_ADDRESS } from './mockData'
import { FOLDER_NAMES, type Category, type Draft, type Folder, type Mail } from './types'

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

interface Toast {
  text: string
  undo?: () => void
}

const NO_CATEGORY = 'nessuna'

export function App() {
  const [mails, setMails] = useState<Mail[]>(mockMails)
  const [categories, setCategories] = useStored<Category[]>('categorie', [], Array.isArray)
  const [textSize, setTextSize] = useStored('testo', TEXT_SIZES[0], (v) => TEXT_SIZES.includes(v as number))
  const [folder, setFolder] = useState<Folder>('inbox')
  const [openId, setOpenId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<string | null>(null)
  const [showFiles, setShowFiles] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  // Dove tornare dopo "Rimetti a posto": dall'archivio e, a parte, dal cestino.
  const origin = useRef(new Map<string, Folder>())
  const trashedFrom = useRef(new Map<string, Pick<Mail, 'folder' | 'categoryId'>>())

  useEffect(() => {
    document.documentElement.style.fontSize = `${textSize}px`
  }, [textSize])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 10_000)
    return () => clearTimeout(timer)
  }, [toast])

  const patch = (id: string, change: Partial<Mail>) =>
    setMails((all) => all.map((m) => (m.id === id ? { ...m, ...change } : m)))

  const open = mails.find((m) => m.id === openId)
  const searching = query.trim() !== ''

  const words = normalize(query).split(/\s+/).filter(Boolean)
  const visible = mails
    .filter((m) => {
      if (searching) {
        if (m.folder === 'spam' || m.folder === 'trash') return false
        const text = normalize(
          [m.from, m.address, m.to, m.subject, m.body, ...m.attachments.map((a) => a.name)].join(' ')
        )
        return words.every((w) => text.includes(w))
      }
      if (m.folder !== folder) return false
      if (folder !== 'archive' || filter === null) return true
      return filter === NO_CATEGORY ? m.categoryId === null : m.categoryId === filter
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
  }

  const move = (mail: Mail, to: Folder, categoryId: string | null, text: string) => {
    const before = { folder: mail.folder, categoryId: mail.categoryId }
    if (mail.folder === 'inbox' || mail.folder === 'sent') origin.current.set(mail.id, mail.folder)
    if (to === 'trash') trashedFrom.current.set(mail.id, before)
    patch(mail.id, { folder: to, categoryId })
    setOpenId(null)
    setToast({
      text,
      undo: () => {
        patch(mail.id, before)
        setToast(null)
      }
    })
  }

  const archiveIn = (mailId: string, category: Category | null) => {
    const mail = mails.find((m) => m.id === mailId)
    setDialog(null)
    if (mail)
      move(mail, 'archive', category?.id ?? null, category ? `Archiviata in ${category.name}` : 'Archiviata')
  }

  const saveCategory = (name: string) => {
    if (dialog?.kind !== 'name') return
    if (dialog.category) {
      const { id } = dialog.category
      setCategories((all) => all.map((c) => (c.id === id ? { ...c, name } : c)))
      setDialog(null)
      return
    }
    const color = COLORS.find((c) => !categories.some((x) => x.color === c)) ?? COLORS[categories.length % COLORS.length]
    const created: Category = { id: crypto.randomUUID(), name, color }
    setCategories((all) => [...all, created])
    if (dialog.mailId) archiveIn(dialog.mailId, created)
    else setDialog(null)
  }

  const deleteCategory = (category: Category) => {
    setCategories((all) => all.filter((c) => c.id !== category.id))
    setMails((all) => all.map((m) => (m.categoryId === category.id ? { ...m, categoryId: null } : m)))
    setFilter(null)
    setDialog(null)
  }

  const quoteOf = (m: Mail) => `${longDate(m.date)}, ${m.from} ha scritto:\n\n${m.body}`
  const withPrefix = (prefix: string, subject: string) =>
    subject.toLowerCase().startsWith(prefix.toLowerCase()) ? subject : `${prefix} ${subject}`

  const send = (d: Draft) => {
    setMails((all) => [
      {
        id: crypto.randomUUID(),
        folder: 'sent',
        categoryId: null,
        from: 'Io',
        address: MY_ADDRESS,
        to: d.to.trim(),
        subject: d.subject.trim() || '(senza oggetto)',
        body: d.quote ? `${d.body}\n\n${d.quote}` : d.body,
        date: new Date().toISOString(),
        unread: false,
        attachments: d.attachments
      },
      ...all
    ])
    setDraft(null)
    setToast({ text: 'Prova riuscita. La mail non è stata spedita davvero.' })
  }

  const fileNotReady = () => setToast({ text: 'Questo è un documento finto: si aprirà quando colleghiamo la posta vera.' })
  const activeCategory = categories.find((c) => c.id === filter)

  let content
  if (draft) {
    content = <Compose initial={draft} onClose={() => setDraft(null)} onSend={send} />
  } else if (open) {
    content = (
      <MailView
        mail={open}
        category={categories.find((c) => c.id === open.categoryId)}
        onBack={() => setOpenId(null)}
        onReply={() =>
          setDraft({
            ...EMPTY_DRAFT,
            to: open.address === MY_ADDRESS ? open.to : open.address,
            subject: withPrefix('Re:', open.subject),
            quote: quoteOf(open)
          })
        }
        onForward={() =>
          setDraft({
            ...EMPTY_DRAFT,
            subject: withPrefix('I:', open.subject),
            quote: quoteOf(open),
            attachments: open.attachments
          })
        }
        onArchive={() => archiveIn(open.id, null)}
        onPickCategory={() => setDialog({ kind: 'pick', mailId: open.id })}
        onTrash={() => move(open, 'trash', open.categoryId, 'Spostata nel cestino')}
        onRestore={() => {
          const before = open.folder === 'trash' ? trashedFrom.current.get(open.id) : undefined
          const to = before?.folder ?? origin.current.get(open.id) ?? 'inbox'
          // La categoria può essere stata eliminata nel frattempo.
          const category = categories.find((c) => c.id === before?.categoryId)
          move(open, to, category?.id ?? null, `Rimessa in ${FOLDER_NAMES[to]}`)
        }}
        onFile={fileNotReady}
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
        {folder === 'archive' && showFiles && !searching ? (
          files.length > 0 ? (
            <ul className="files">
              {files.map(({ file, m, key }) => (
                <FileRow
                  key={key}
                  name={file.name}
                  detail={`${m.from} · ${shortDate(m.date)} · ${file.size}`}
                  onFile={fileNotReady}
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
        <p className="demo">Versione di prova: le mail sono finte e niente viene spedito.</p>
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

      {dialog?.kind === 'pick' && (
        <PickCategory
          categories={categories}
          current={mails.find((m) => m.id === dialog.mailId)?.categoryId ?? null}
          onPick={(id) => archiveIn(dialog.mailId, categories.find((c) => c.id === id) ?? null)}
          onNew={() => setDialog({ kind: 'name', category: null, mailId: dialog.mailId })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'name' && (
        <NameCategory
          category={dialog.category}
          categories={categories}
          onSave={saveCategory}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'delete' && (
        <Modal title={`Eliminare la categoria ${dialog.category.name}?`} onClose={() => setDialog(null)}>
          <p>Le mail non si perdono: restano in Archivio, senza categoria.</p>
          <div className="modal-buttons">
            <button className="btn primary" onClick={() => setDialog(null)}>
              No, tienila
            </button>
            <button className="btn danger" onClick={() => deleteCategory(dialog.category)}>
              Elimina categoria
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
