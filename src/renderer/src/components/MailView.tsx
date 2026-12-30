import { longDate } from '../format'
import type { Attachment, Category, Mail } from '../types'
import { Avatar } from './Avatar'
import { Icon } from './Icon'

interface Props {
  /** Nome della casella, se ce n'è più di una. */
  box: string
  mail: Mail
  categories: Category[]
  onBack: () => void
  onReply: () => void
  onForward: () => void
  onArchive: () => void
  onTrash: () => void
  onUnread: () => void
  onStar: () => void
  onRestore: () => void
  onFile: (file: Attachment, action: FileAction) => void
  /** No per le mail già archiviate (le inviate di Gmail lo sono sempre): si sceglie solo l'etichetta. */
  canArchive: boolean
}

export type FileAction = 'open' | 'save'

export function MailView(p: Props) {
  const { mail, categories } = p
  const removed = mail.folder === 'trash' || mail.folder === 'spam'

  return (
    <article className="reader">
      <div className="toolbar">
        <button className="btn" onClick={p.onBack}>
          <Icon name="back" /> Indietro
        </button>
        <span className="spacer" />
        {!removed && (
          <button className="btn starred" aria-pressed={mail.starred} onClick={p.onStar}>
            <Icon name="star" /> {mail.starred ? 'Togli la stella' : 'Metti la stella'}
          </button>
        )}
        {!removed && mail.folder !== 'sent' && (
          <button className="btn" onClick={p.onUnread}>
            <Icon name="unread" /> Segna da leggere
          </button>
        )}
        {(removed || mail.folder === 'archive') && (
          <button className="btn" onClick={p.onRestore}>
            <Icon name="inbox" /> Rimetti a posto
          </button>
        )}
        {!removed && (
          <button className="btn" onClick={p.onArchive}>
            <Icon name={p.canArchive ? 'archive' : 'folder'} /> {p.canArchive ? 'Archivia' : 'Etichetta'}
          </button>
        )}
        {mail.folder !== 'trash' && (
          <button className="btn danger" onClick={p.onTrash}>
            <Icon name="trash" /> Elimina
          </button>
        )}
      </div>

      <h1>{mail.subject}</h1>
      <div className="sender">
      <Avatar name={mail.from} address={mail.address} safe={mail.folder !== 'spam'} />
      <p className="meta">
        <strong>{mail.from}</strong> <span>{mail.address}</span>
        <br />
        {mail.folder === 'sent' && <>A: {mail.to} · </>}
        {longDate(mail.date)}
        {p.box && <> · Casella: {p.box}</>}
        {categories.map((category) => (
          <span key={category.id}>
            {' · '}
            <i className="dot" style={{ background: category.color }} /> {category.name}
          </span>
        ))}
      </p>
      </div>

      {mail.attachments.length > 0 && (
        <ul className="files" aria-label="Documenti allegati">
          {mail.attachments.map((file, i) => (
            <FileRow key={i} name={file.name} detail={file.size} onFile={(action) => p.onFile(file, action)} />
          ))}
        </ul>
      )}

      <div className="body">{mail.loaded === false ? 'Carico la mail…' : mail.body}</div>

      {mail.loaded !== false && mail.folder !== 'spam' && (
        <div className="answer">
          <button className="btn primary" onClick={p.onReply}>
            <Icon name="reply" /> Rispondi
          </button>
          <button className="btn" onClick={p.onForward}>
            <Icon name="forward" /> Inoltra
          </button>
        </div>
      )}
    </article>
  )
}

interface FileRowProps {
  name: string
  detail: string
  onFile: (action: FileAction) => void
}

export function FileRow({ name, detail, onFile }: FileRowProps) {
  return (
    <li className="file">
      <Icon name="file" />
      <span className="file-name">
        <strong>{name}</strong>
        <small>{detail}</small>
      </span>
      <button className="btn" onClick={() => onFile('open')} aria-label={`Apri ${name}`}>
        Apri
      </button>
      <button className="btn" onClick={() => onFile('save')} aria-label={`Salva ${name}`}>
        Salva
      </button>
    </li>
  )
}
