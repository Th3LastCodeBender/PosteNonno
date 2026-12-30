import { longDate } from '../format'
import type { Attachment, Category, Mail } from '../types'
import { Icon } from './Icon'

interface Props {
  mail: Mail
  category: Category | undefined
  onBack: () => void
  onReply: () => void
  onForward: () => void
  onArchive: () => void
  onPickCategory: () => void
  onTrash: () => void
  onRestore: () => void
  onFile: (file: Attachment, action: FileAction) => void
  /** Posta vera: per ora si legge soltanto. */
  readOnly: boolean
}

export type FileAction = 'open' | 'save'

export function MailView(p: Props) {
  const { mail, category } = p
  const removed = mail.folder === 'trash' || mail.folder === 'spam'

  return (
    <article className="reader">
      <div className="toolbar">
        <button className="btn" onClick={p.onBack}>
          <Icon name="back" /> Indietro
        </button>
        <span className="spacer" />
        {!p.readOnly && (removed || mail.folder === 'archive') && (
          <button className="btn" onClick={p.onRestore}>
            <Icon name="inbox" /> Rimetti a posto
          </button>
        )}
        {!p.readOnly && !removed && mail.folder !== 'archive' && (
          <button className="btn" onClick={p.onArchive}>
            <Icon name="archive" /> Archivia
          </button>
        )}
        {!p.readOnly && !removed && (
          <button className="btn" onClick={p.onPickCategory}>
            <Icon name="folder" /> {mail.folder === 'archive' ? 'Categoria' : 'Archivia in…'}
          </button>
        )}
        {!p.readOnly && mail.folder !== 'trash' && (
          <button className="btn danger" onClick={p.onTrash}>
            <Icon name="trash" /> Elimina
          </button>
        )}
      </div>

      <h1>{mail.subject}</h1>
      <p className="meta">
        <strong>{mail.from}</strong> <span>{mail.address}</span>
        <br />
        {mail.folder === 'sent' && <>A: {mail.to} · </>}
        {longDate(mail.date)}
        {category && (
          <>
            {' · '}
            <i className="dot" style={{ background: category.color }} /> {category.name}
          </>
        )}
      </p>

      {mail.attachments.length > 0 && (
        <ul className="files" aria-label="Documenti allegati">
          {mail.attachments.map((file, i) => (
            <FileRow key={i} name={file.name} detail={file.size} onFile={(action) => p.onFile(file, action)} />
          ))}
        </ul>
      )}

      <div className="body">{mail.loaded === false ? 'Carico la mail…' : mail.body}</div>

      {!p.readOnly && mail.folder !== 'spam' && (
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
