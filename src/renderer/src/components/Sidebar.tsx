import { FOLDER_NAMES, type Folder } from '../types'
import { Icon } from './Icon'

const MAIN: Folder[] = ['sent', 'archive', 'trash']
export const TEXT_SIZES = [18, 21, 24]

interface Props {
  folder: Folder
  unread: number
  /** Si stanno guardando le mail con la stella. */
  starred: boolean
  textSize: number
  locked: boolean
  onOpen: (folder: Folder) => void
  onStarred: () => void
  onWrite: () => void
  onTextSize: (size: number) => void
}

export function Sidebar({ folder, unread, starred, textSize, locked, onOpen, onStarred, onWrite, onTextSize }: Props) {
  const item = (f: Folder) => (
    <button
      key={f}
      className={f === 'spam' ? 'nav nav-small' : 'nav'}
      aria-current={folder === f && !starred ? 'page' : undefined}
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
      <div className="sidebar-end">
        {item('spam')}
        <div className="text-size" role="group" aria-label="Grandezza del testo">
          <span>Testo</span>
          {TEXT_SIZES.map((size, i) => (
            <button
              key={size}
              style={{ fontSize: `${0.8 + i * 0.25}rem` }}
              aria-label={['Testo normale', 'Testo grande', 'Testo molto grande'][i]}
              aria-pressed={textSize === size}
              onClick={() => onTextSize(size)}
            >
              A
            </button>
          ))}
        </div>
      </div>
    </aside>
  )
}
