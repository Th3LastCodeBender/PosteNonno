import { useState } from 'react'
import { normalize } from '../format'
import type { Category } from '../types'
import { Icon } from './Icon'
import { Modal } from './Modal'

interface PickProps {
  categories: Category[]
  /** null: più mail insieme. */
  current: string[] | null
  /** Assente se le mail sono già archiviate. */
  onArchive?: (() => void) | undefined
  /** Presente se si possono togliere le etichette. */
  onClear?: (() => void) | undefined
  onPick: (id: string) => void
  onNew: () => void
  onClose: () => void
}

export function PickCategory({ categories, current, onArchive, onClear, onPick, onNew, onClose }: PickProps) {
  return (
    <Modal title={onArchive ? 'Archivia' : 'Etichetta'} onClose={onClose}>
      <div className="choices">
        {onArchive && (
          <button className="btn" onClick={onArchive}>
            <Icon name="archive" /> Aggiungi ad archivio
          </button>
        )}
        <h3>{onArchive ? 'Oppure aggiungi a etichetta' : 'Aggiungi a etichetta'}</h3>
        {categories.map((c) => (
          <button key={c.id} className="btn" aria-pressed={current?.includes(c.id) ?? false} onClick={() => onPick(c.id)}>
            <i className="dot" style={{ background: c.color }} /> {c.name}
          </button>
        ))}
        <button className="btn" onClick={onNew}>
          <Icon name="plus" /> Nuova etichetta
        </button>
        {onClear && (
          <button className="btn" aria-pressed={current?.length === 0} onClick={onClear}>
            Senza etichetta
          </button>
        )}
      </div>
      <div className="modal-buttons">
        <button className="btn" onClick={onClose}>
          Annulla
        </button>
      </div>
    </Modal>
  )
}

interface NameProps {
  category: Category | null
  categories: Category[]
  onSave: (name: string) => void
  onClose: () => void
}

export function NameCategory({ category, categories, onSave, onClose }: NameProps) {
  const [name, setName] = useState(category?.name ?? '')
  const clean = name.trim()
  const taken = categories.some((c) => c.id !== category?.id && normalize(c.name) === normalize(clean))

  return (
    <Modal title={category ? 'Cambia nome' : 'Nuova etichetta'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (clean && !taken) onSave(clean)
        }}
      >
        <label>
          Nome
          <input autoFocus maxLength={30} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {taken && (
          <p className="error" role="alert">
            C’è già un’etichetta con questo nome.
          </p>
        )}
        <div className="modal-buttons">
          <button type="submit" className="btn primary" disabled={!clean || taken}>
            Salva
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Annulla
          </button>
        </div>
      </form>
    </Modal>
  )
}
