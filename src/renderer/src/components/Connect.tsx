import { useEffect, useState } from 'react'
import { call } from '../api'
import { KIND_NAMES, type AccountInfo, type Kind, type Options } from '../types'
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

interface SettingsProps {
  accounts: AccountInfo[]
  onAdd: () => void
  onRemove: (account: AccountInfo) => void
  name: string
  images: boolean
  onDone: (name: string, images: boolean) => void
  onClose: () => void
}

export function Settings({ accounts, onAdd, onRemove, name, images, onDone, onClose }: SettingsProps) {
  const [show, setShow] = useState(images)
  const [value, setValue] = useState(name)
  const [options, setOptions] = useState<Options | null>(null)
  useEffect(() => {
    call(window.posta.options()).then(setOptions).catch(() => undefined)
  }, [])
  const [error, setError] = useState('')
  return (
    <Modal title="Impostazioni" onClose={onClose}>
      <h2>Caselle</h2>
      <ul className="accounts">
        {accounts.map((a) => (
          <li key={a.email}>
            <span>
              {a.email}
              <small>{KIND_NAMES[a.kind]}</small>
            </span>
            <button className="btn danger" aria-label={`Scollega ${a.email}`} onClick={() => onRemove(a)}>
              Scollega
            </button>
          </li>
        ))}
      </ul>
      <button className="btn settings-end" onClick={onAdd}>
        Aggiungi casella
      </button>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const saving = options ? call(window.posta.setOptions(options)) : Promise.resolve(null)
          saving
            .then(() => call(window.posta.setName(value)))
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
        {options && (
          <>
            <label className="check">
              <input type="checkbox" checked={options.notify} onChange={(e) => setOptions({ ...options, notify: e.target.checked })} />
              <span>
                Avvisami quando arriva una mail
                <small>Non per Promozioni e Social.</small>
              </span>
            </label>
            <label className="check">
              <input type="checkbox" checked={options.stay} onChange={(e) => setOptions({ ...options, stay: e.target.checked })} />
              <span>
                Tieni Posta sempre pronta
                <small>Si apre con il computer e gli avvisi arrivano anche a finestra chiusa.</small>
              </span>
            </label>
          </>
        )}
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
