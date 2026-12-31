import { useEffect, useRef, useState } from 'react'
import { call } from '../api'
import { KIND_NAMES, type AccountInfo, type Options } from '../types'
import { Dots } from './Dots'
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
  /** Le domande sopra la ricerca, con la freccia. */
  lessons: boolean
  /** "Scrivi nuova email" sopra Ricevute invece che accanto alla ricerca. */
  writeInMenu: boolean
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
  /** AnyDesk è installato. */
  helper: boolean
  look: Look
  onLook: (change: Partial<Look>) => void
  name: string
  images: boolean
  onName: (name: string) => void
  onImages: (on: boolean) => void
  onClose: () => void
}

/** Senza aspettare la chiusura: Posta si aggiorna e si riapre da sola. */
function Update({ writing }: { writing: boolean }) {
  const [state, setState] = useState<'idle' | 'working' | 'closing' | 'latest'>('idle')
  const [percent, setPercent] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => window.posta.onProgress(setPercent), [])

  const start = async () => {
    setState('working')
    setPercent(0)
    setError('')
    try {
      setState((await call(window.posta.updateNow())) ? 'closing' : 'latest')
    } catch (e) {
      setError((e as Error).message)
      setState('idle')
    }
  }

  if (state === 'working' || state === 'closing')
    return (
      <p className="printer working" role="status">
        <Dots /> {state === 'closing' ? 'Posta si chiude e si riapre da sola' : percent > 0 ? `Scarico: ${percent}%` : 'Cerco aggiornamenti'}
      </p>
    )
  return (
    <>
      <button className="btn" disabled={writing} onClick={() => void start()}>
        Aggiorna Posta
      </button>
      {state === 'latest' && (
        <p className="latest" role="status">
          Hai già l’ultima versione.
        </p>
      )}
      {error && (
        <p className="error failure" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

interface ToggleProps {
  on: boolean
  onChange: (on: boolean) => void
  children: string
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
  const [value, setValue] = useState(p.name)
  const [options, setOptions] = useState<Options | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState('')
  useEffect(() => {
    call(window.posta.options()).then(setOptions).catch(() => undefined)
    call(window.posta.version()).then(setVersion).catch(() => undefined)
  }, [])

  // Ogni scelta vale subito, senza "Salva".
  const choose = (change: Partial<Options>) => {
    if (!options) return
    const next = { ...options, ...change }
    setOptions(next)
    setError('')
    call(window.posta.setOptions(next)).catch((e: Error) => {
      setOptions(options)
      setError(e.message)
    })
  }

  const savedName = useRef(p.name)
  const saveName = async () => {
    if (!real || value === savedName.current) return
    const before = savedName.current
    savedName.current = value
    try {
      p.onName(await call(window.posta.setName(value)))
    } catch (e) {
      savedName.current = before
      throw e
    }
  }
  const failed = (e: Error) => setError(e.message)
  const close = () => void saveName().then(p.onClose, failed)

  return (
    <Modal title="Impostazioni" movable onClose={close}>
      <div className="settings">
        <section>
          <h3>Caselle</h3>
          {real ? (
            <>
              {accounts.length > 1 && (
                <div className="switch" role="group" aria-label="Caselle">
                  <button aria-pressed={p.only === null} disabled={p.writing} onClick={() => p.onOnly(null)}>
                    Tutte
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
              <p>Versione di prova: mail finte.</p>
              <button className="btn primary" disabled={p.writing} onClick={p.onAdd}>
                Collega la posta
              </button>
            </>
          )}
          {real && (
            <>
              <h3>Il tuo nome</h3>
              <input
                className="name"
                aria-label="Il tuo nome"
                maxLength={80}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onBlur={() => void saveName().catch(failed)}
              />
              {options && (
                <>
                  <h3>Avvisi</h3>
                  <Toggle on={options.notify} onChange={(notify) => choose({ notify })}>
                    Avvisa delle mail nuove
                  </Toggle>
                  <Toggle on={options.stay} onChange={(stay) => choose({ stay })}>
                    Posta sempre accesa
                  </Toggle>
                </>
              )}
            </>
          )}
        </section>
        <section>
          <h3>Aspetto</h3>
          <p className="setting-name">Caratteri</p>
          <div className="switch" role="group" aria-label="Caratteri">
            {TEXT_NAMES.map(([size, name]) => (
              <button key={size} aria-pressed={look.textSize === size} onClick={() => onLook({ textSize: size })}>
                {name}
              </button>
            ))}
          </div>
          <div className="toggles">
            <Toggle on={look.dark} onChange={(dark) => onLook({ dark })}>
              Tema scuro
            </Toggle>
            <Toggle on={look.tabs} onChange={(tabs) => onLook({ tabs })}>
              Filtri
            </Toggle>
            {look.tabs && (
              <Toggle on={look.moreTabs} onChange={(moreTabs) => onLook({ moreTabs })}>
                Social e Aggiornamenti
              </Toggle>
            )}
            <Toggle on={look.labels} onChange={(labels) => onLook({ labels })}>
              Etichette
            </Toggle>
            <Toggle on={look.selectAll} onChange={(selectAll) => onLook({ selectAll })}>
              Seleziona tutte
            </Toggle>
            <Toggle on={look.titles} onChange={(titles) => onLook({ titles })}>
              Titoli delle colonne
            </Toggle>
            <Toggle on={look.lessons} onChange={(lessons) => onLook({ lessons })}>
              Tutorial
            </Toggle>
            <Toggle on={look.writeInMenu} onChange={(writeInMenu) => onLook({ writeInMenu })}>
              Scrivi nuova email sopra Ricevute
            </Toggle>
            {real && (
              <Toggle on={p.images} onChange={p.onImages}>
                Foto dei mittenti
              </Toggle>
            )}
          </div>
          {!p.helper && (
            <>
              <h3>Aiuto a distanza</h3>
              <button className="btn" onClick={() => void window.posta.openAnyDeskPage()}>
                Scarica AnyDesk
              </button>
            </>
          )}
          {version && <h3>Versione {version}</h3>}
          <Update writing={p.writing} />
        </section>
      </div>
      {error && (
        <p className="error failure" role="alert">
          {error}
        </p>
      )}
      <div className="modal-buttons">
        <button className="btn primary" onClick={close}>
          Chiudi
        </button>
      </div>
    </Modal>
  )
}
