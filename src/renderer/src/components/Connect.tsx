import { useState } from 'react'
import { call } from '../api'
import { Modal } from './Modal'

export function Connect({ onDone, onClose }: { onDone: (email: string) => void; onClose: () => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const connect = async () => {
    setBusy(true)
    setError('')
    try {
      onDone(await call(window.posta.connect(email, password)))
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
