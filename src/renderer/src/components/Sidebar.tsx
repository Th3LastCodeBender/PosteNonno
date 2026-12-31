import { FOLDER_NAMES, type Category, type Folder } from '../types'
import { Icon } from './Icon'

const MAIN: Folder[] = ['sent', 'archive', 'trash']

interface Props {
  folder: Folder
  unread: number
  /** Si stanno guardando le mail con la stella. */
  starred: boolean
  locked: boolean
  onOpen: (folder: Folder) => void
  /** null: etichette nascoste. */
  labels: Category[] | null
  /** Etichetta aperta. */
  label: string | null
  onLabel: (id: string) => void
  onNewLabel: () => void
  onStarred: () => void
  onWrite: () => void
}

export function Sidebar({ folder, unread, starred, locked, labels, label, onLabel, onNewLabel, onOpen, onStarred, onWrite }: Props) {
  const item = (f: Folder) => (
    <button
      key={f}
      className={f === 'spam' ? 'nav nav-small' : 'nav'}
      aria-current={folder === f && !starred && !label ? 'page' : undefined}
      disabled={locked}
      onClick={() => onOpen(f)}
    >
      <Icon name={f} />
      <span>{FOLDER_NAMES[f]}</span>
      {f === 'inbox' && unread > 0 && <span className="count">{unread}</span>}
    </button>
  )

  return (
    <aside className="sidebar">
      <button className="write" disabled={locked} onClick={onWrite}>
        <Icon name="write" />
        Scrivi
      </button>
      <nav>
        {item('inbox')}
        <button className="nav" aria-current={starred ? 'page' : undefined} disabled={locked} onClick={onStarred}>
          <Icon name="star" />
          <span>Con stella</span>
        </button>
        {MAIN.map(item)}
      </nav>
      {labels && <nav className="labels" aria-label="Etichette">
        <h2>Etichette</h2>
        {labels.map((l) => (
          <button
            key={l.id}
            className="nav nav-small"
            title={l.name}
            aria-current={label === l.id ? 'page' : undefined}
            disabled={locked}
            onClick={() => onLabel(l.id)}
          >
            <i className="dot" style={{ background: l.color }} />
            <span>{l.name}</span>
          </button>
        ))}
        <button className="nav nav-small" disabled={locked} onClick={onNewLabel}>
          <Icon name="plus" />
          <span>Nuova etichetta</span>
        </button>
      </nav>}
      <div className="sidebar-end">
        {item('spam')}
      </div>
    </aside>
  )
}
