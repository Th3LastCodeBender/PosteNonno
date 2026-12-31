import { useState } from 'react'
import { call } from '../api'
import { KIND_NAMES, type AccountInfo, type Kind } from '../types'
import { Modal } from './Modal'

interface ConnectProps {
  /** Già scelto collegando un'altra casella. */
  name: string
  onDone: (accounts: AccountInfo[]) => void
  onClose: () => void
}

export function Connect({ name: known, onDone, onClose }: ConnectProps) {
  const [kind, setKind] = useState<Kind>('gmail')
  const [email, setEmail] = useState('')
  const [name, setName] = useState(known)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const connect = async () => {
    setBusy(true)
    setError('')
    try {
      onDone(await call(window.posta.connect(kind, email, password, name)))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title="Collega una casella" onClose={() => !busy && onClose()}>
      <div className="chips" role="group" aria-label="Servizio">
        {(Object.keys(KIND_NAMES) as Kind[]).map((k) => (
          <button
            key={k}
            className="chip"
            disabled={busy}
            aria-pressed={kind === k}
            onClick={() => {
              setKind(k)
              setError('')
            }}
          >
            {KIND_NAMES[k]}
          </button>
        ))}
      </div>
      {kind === 'gmail' ? (
        <p>
          Serve una <strong>password per le app</strong>: 16 lettere create da Google solo per Posta. Prima va attivata la
          verifica in due passaggi.
        </p>
      ) : (
        <p>
          Serve una <strong>password per le app</strong>: 16 lettere create da Yahoo solo per Posta. Nella pagina di Yahoo
          si trova in Sicurezza, alla voce “password per le app”.
        </p>
      )}
      <button className="btn" onClick={() => void window.posta.passwordPage(kind)}>
        Apri la pagina di {kind === 'gmail' ? 'Google' : 'Yahoo'}
      </button>
      <form
        className="connect"
        onSubmit={(e) => {
          e.preventDefault()
          void connect()
        }}
      >
        <label>
          Indirizzo {KIND_NAMES[kind]}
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
