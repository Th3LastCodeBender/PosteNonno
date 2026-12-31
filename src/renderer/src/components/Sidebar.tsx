import type { ReactNode } from 'react'
import { FOLDER_NAMES, type Category, type Folder } from '../types'
import { Icon } from './Icon'

const MAIN: Folder[] = ['sent', 'archive', 'trash']

interface Props {
  folder: Folder
  unread: number
  locked: boolean
  onOpen: (folder: Folder) => void
  /** null: etichette nascoste. */
  labels: Category[] | null
  /** Etichetta aperta. */
  label: string | null
  onLabel: (id: string) => void
  onNewLabel: () => void
  /** "Scrivi nuova email", se lo si vuole qui. */
  write: ReactNode
  /** C'è una mail aperta: il pulsante sparisce, ma il menu non si sposta. */
  reading: boolean
  /** Assente se manca il programma per farsi aiutare. */
  onHelp?: (() => void) | undefined
}

export function Sidebar({ folder, unread, locked, labels, label, onLabel, onNewLabel, onOpen, write, reading, onHelp }: Props) {
  const item = (f: Folder) => (
    <button
      key={f}
      className={f === 'spam' ? 'nav nav-small' : 'nav'}
      aria-current={folder === f && !label ? 'page' : undefined}
      disabled={locked}
      onClick={() => onOpen(f)}
    >
      <Icon name={f} />
      <span>{FOLDER_NAMES[f]}</span>
      {f === 'inbox' && unread > 0 && <span className="count">{unread}</span>}
    </button>
  )

  return (
    <aside className={reading ? 'sidebar reading' : 'sidebar'}>
      {write}
      <nav>
        {item('inbox')}
        {MAIN.map(item)}
      </nav>
      {labels && <nav className="labels" aria-label="Etichette">
        <h2>Etichette</h2>
        {labels.map((l) => (
          <button
            key={l.id}
            className="nav nav-small"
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
        {/* Attivo anche mentre scrive: è lì che serve più spesso. */}
        {onHelp && (
          <button className="ask-help" onClick={onHelp}>
            <Icon name="help" /> Fatti aiutare
          </button>
        )}
      </div>
    </aside>
  )
}
