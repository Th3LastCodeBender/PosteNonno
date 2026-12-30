import { useState } from 'react'
import { call } from '../api'
import type { AccountInfo } from '../types'
import { Modal } from './Modal'

export function Connect({ onDone, onClose }: { onDone: (account: AccountInfo) => void; onClose: () => void }) {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const connect = async () => {
    setBusy(true)
    setError('')
    try {
      onDone(await call(window.posta.connect(email, password, name)))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title="Collega Gmail" onClose={() => !busy && onClose()}>
      <p>
        Serve una <strong>password per le app</strong>: 16 lettere create da Google solo per Posta. Prima va attivata la
        verifica in due passaggi.
      </p>
      <button className="btn" onClick={() => void window.posta.google()}>
        Apri la pagina di Google
      </button>
      <form
        className="connect"
        onSubmit={(e) => {
          e.preventDefault()
          void connect()
        }}
      >
        <label>
          Indirizzo Gmail
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Password per le app
          <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label>
          Nome e cognome (lo vede chi riceve)
          <input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-buttons">
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Mi collego…' : 'Collega'}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Annulla
          </button>
        </div>
      </form>
    </Modal>
  )
}

interface SettingsProps {
  name: string
  images: boolean
  onDone: (name: string, images: boolean) => void
  onClose: () => void
}

export function Settings({ name, images, onDone, onClose }: SettingsProps) {
  const [show, setShow] = useState(images)
  const [value, setValue] = useState(name)
  const [error, setError] = useState('')
  return (
    <Modal title="Impostazioni" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          call(window.posta.setName(value))
            .then((saved) => onDone(saved, show))
            .catch((e: Error) => setError(e.message))
        }}
      >
        <label>
          Nome e cognome (lo vede chi riceve)
          <input autoFocus maxLength={80} value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          <span>
            Mostra le immagini dei mittenti
            <small>Per trovarle, Posta chiede a Gravatar (persone) e DuckDuckGo (aziende).</small>
          </span>
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-buttons">
          <button type="submit" className="btn primary">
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
