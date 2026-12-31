import { useEffect, useState, type ReactNode } from 'react'
import { call } from '../api'
import { KIND_NAMES, type AccountInfo, type Options } from '../types'
import { Modal } from './Modal'

/** Pixel e nome di ogni grandezza dei caratteri. */
const TEXT_NAMES: [number, string][] = [
  [16, 'Piccolo'],
  [18, 'Normale'],
  [21, 'Grande'],
  [24, 'Molto grande']
]
export const TEXT_SIZES = TEXT_NAMES.map(([size]) => size)
export const DEFAULT_TEXT = 18

/** Come si presenta l'app: vale subito, senza "Salva". */
export interface Look {
  textSize: number
  dark: boolean
  tabs: boolean
  /** Filtri a parte per Social e Aggiornamenti. */
  moreTabs: boolean
  labels: boolean
  selectAll: boolean
  titles: boolean
}

interface Props {
  accounts: AccountInfo[]
  boxName: (account: AccountInfo) => string
  /** Casella mostrata da sola; null: tutte insieme. */
  only: string | null
  onOnly: (email: string | null) => void
  loading: boolean
  onRefresh: () => void
  /** Sta scrivendo una mail: le caselle non si toccano. */
  writing: boolean
  onAdd: () => void
  onRemove: (account: AccountInfo) => void
  look: Look
  onLook: (change: Partial<Look>) => void
  name: string
  images: boolean
  onDone: (name: string, images: boolean) => void
  onClose: () => void
}

interface ToggleProps {
  on: boolean
  onChange: (on: boolean) => void
  children: ReactNode
}

function Toggle({ on, onChange, children }: ToggleProps) {
  return (
    <label className="check">
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  )
}

export function Settings(p: Props) {
  const { accounts, look, onLook } = p
  const real = accounts.length > 0
  const [show, setShow] = useState(p.images)
  const [value, setValue] = useState(p.name)
  const [options, setOptions] = useState<Options | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    call(window.posta.options()).then(setOptions).catch(() => undefined)
  }, [])

  return (
    <Modal title="Impostazioni" movable onClose={p.onClose}>
      <h3>Caselle</h3>
      {real ? (
        <>
          {accounts.length > 1 && (
            <div className="switch" role="group" aria-label="Caselle">
              <button aria-pressed={p.only === null} disabled={p.writing} onClick={() => p.onOnly(null)}>
                Tutte le caselle
              </button>
              {accounts.map((a) => (
                <button
                  key={a.email}
                  title={a.email}
                  aria-pressed={p.only === a.email}
                  disabled={p.writing}
                  onClick={() => p.onOnly(a.email)}
                >
                  {p.boxName(a)}
                </button>
              ))}
            </div>
          )}
          <ul className="accounts">
            {accounts.map((a) => (
              <li key={a.email}>
                <span>
                  {a.email}
                  <small>{KIND_NAMES[a.kind]}</small>
                </span>
                <button className="btn danger" disabled={p.writing} aria-label={`Scollega ${a.email}`} onClick={() => p.onRemove(a)}>
                  Scollega
                </button>
              </li>
            ))}
          </ul>
          <div className="settings-row">
            <button className="btn" disabled={p.loading} onClick={p.onRefresh}>
              {p.loading ? 'Aggiorno…' : 'Aggiorna'}
            </button>
            <button className="btn" disabled={p.writing} onClick={p.onAdd}>
              Aggiungi casella
            </button>
          </div>
        </>
      ) : (
        <>
          <p>Versione di prova: le mail sono finte e niente viene spedito.</p>
          <button className="btn primary" disabled={p.writing} onClick={p.onAdd}>
            Collega la posta
          </button>
        </>
      )}

      <h3>Aspetto</h3>
      <p className="setting-name">Grandezza dei caratteri</p>
      <div className="switch" role="group" aria-label="Grandezza dei caratteri">
        {TEXT_NAMES.map(([size, name]) => (
          <button key={size} aria-pressed={look.textSize === size} onClick={() => onLook({ textSize: size })}>
            {name}
          </button>
        ))}
      </div>
      <Toggle on={look.dark} onChange={(dark) => onLook({ dark })}>
        Tema scuro
      </Toggle>
      <Toggle on={look.tabs} onChange={(tabs) => onLook({ tabs })}>
        Mostra i filtri sotto Ricevute
        <small>Principale, Reclame e Tutte.</small>
      </Toggle>
      {look.tabs && (
        <Toggle on={look.moreTabs} onChange={(moreTabs) => onLook({ moreTabs })}>
          Mostra anche Social e Aggiornamenti
          <small>Se no, stanno in Principale.</small>
        </Toggle>
      )}
      <Toggle on={look.labels} onChange={(labels) => onLook({ labels })}>
        Mostra le etichette
        <small>Nel menu a sinistra e accanto alle mail. Nasconderle non le elimina.</small>
      </Toggle>
      <Toggle on={look.selectAll} onChange={(selectAll) => onLook({ selectAll })}>
        Mostra “Seleziona tutte”
        <small>Sopra l’elenco. Senza, si possono comunque scegliere le mail una per una.</small>
      </Toggle>
      <Toggle on={look.titles} onChange={(titles) => onLook({ titles })}>
        Mostra i titoli delle colonne
        <small>Mittente, Contenuto, Documenti allegati e Data.</small>
      </Toggle>

      {real ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const saving = options ? call(window.posta.setOptions(options)) : Promise.resolve(null)
            saving
              .then(() => call(window.posta.setName(value)))
              .then((saved) => p.onDone(saved, show))
              .catch((e: Error) => setError(e.message))
          }}
        >
          <h3>Nome e avvisi</h3>
          <label>
            Nome e cognome (lo vede chi riceve)
            <input maxLength={80} value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
          <Toggle on={show} onChange={setShow}>
            Mostra le immagini dei mittenti
            <small>Per trovarle, Posta chiede a Gravatar (persone) e DuckDuckGo (aziende).</small>
          </Toggle>
          {options && (
            <>
              <Toggle on={options.notify} onChange={(notify) => setOptions({ ...options, notify })}>
                Avvisami quando arriva una mail
                <small>Non per Reclame e Social.</small>
              </Toggle>
              <Toggle on={options.stay} onChange={(stay) => setOptions({ ...options, stay })}>
                Tieni Posta sempre pronta
                <small>Si apre con il computer e gli avvisi arrivano anche a finestra chiusa.</small>
              </Toggle>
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
            <button type="button" className="btn" onClick={p.onClose}>
              Chiudi senza salvare
            </button>
          </div>
        </form>
      ) : (
        <div className="modal-buttons">
          <button className="btn" onClick={p.onClose}>
            Chiudi
          </button>
        </div>
      )}
    </Modal>
  )
}
