import { useEffect, useRef, useState } from 'react'
import { call } from '../api'
import { pdfOf } from '../pdf'
import type { Scanner } from '../types'
import { Icon } from './Icon'
import { Modal } from './Modal'

interface Page {
  bytes: Uint8Array
  url: string
}

/** Tre pallini che si accendono uno dopo l'altro: sta lavorando. */
const Dots = () => (
  <span className="dots" aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
)

/** Il cartello di pericolo: giallo con il bordo nero. */
const Warning = () => (
  <svg className="warning" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3L22.5 21H1.5z" fill="#ffd21f" stroke="#111" strokeWidth="2" strokeLinejoin="round" />
    <path d="M12 9.5v5.5M12 18v.1" fill="none" stroke="#111" strokeWidth="2.4" strokeLinecap="round" />
  </svg>
)

/** Finché la stampante non c'è si cerca di continuo; poi si controlla che ci sia ancora. */
const SEARCH = 2000
const CHECK = 10_000

export function Scan({ onDone, onClose }: { onDone: (file: File) => void; onClose: () => void }) {
  const [scanners, setScanners] = useState<Scanner[]>([])
  const [printer, setPrinter] = useState<'searching' | 'ready' | 'missing'>('searching')
  const [round, setRound] = useState(0)
  const [chosen, setChosen] = useState('')
  const [pages, setPages] = useState<Page[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [big, setBig] = useState<Page | null>(null)
  const working = useRef(false)
  const urls = useRef<string[]>([])

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    // Una risposta mancata può capitare; dopo un errore di scansione invece ne basta una.
    let misses = round > 0 ? 1 : 0
    let found = round > 0
    const look = async () => {
      // Mentre scansiona, la stampante può non rispondere.
      if (!working.current) {
        const list = await call(window.posta.scanners()).catch(() => [])
        if (stopped) return
        if (list.length > 0) {
          misses = 0
          found = true
          setScanners(list)
          setChosen((id) => (list.some((s) => s.id === id) ? id : list[0]!.id))
          setPrinter('ready')
        } else if (!working.current && (++misses > 1 || !found)) {
          found = false
          setPrinter('missing')
        }
      }
      timer = setTimeout(() => void look(), found && misses === 0 ? CHECK : SEARCH)
    }
    void look()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [round])

  useEffect(() => {
    const made = urls.current
    return () => {
      void window.posta.stopScan()
      made.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  const scan = async () => {
    setBusy(true)
    working.current = true
    setError('')
    try {
      const bytes = new Uint8Array(await call(window.posta.scan(chosen)))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
      urls.current.push(url)
      setPages((all) => [...all, { bytes, url }])
    } catch (e) {
      setError((e as Error).message)
      setRound((n) => n + 1)
    }
    working.current = false
    setBusy(false)
  }

  const finish = () => {
    try {
      const day = new Date().toLocaleDateString('it-IT').replaceAll('/', '-')
      onDone(new File([pdfOf(pages.map((p) => p.bytes))], `Scansione ${day}.pdf`, { type: 'application/pdf' }))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const close = () => {
    if (busy) return
    if (pages.length > 0) setLeaving(true)
    else onClose()
  }

  if (leaving)
    return (
      <Modal key="leaving" title="Buttare la scansione?" onClose={() => setLeaving(false)}>
        <div className="modal-buttons">
          <button className="btn primary" onClick={() => setLeaving(false)}>
            No, tienila
          </button>
          <button className="btn danger" onClick={onClose}>
            Butta via
          </button>
        </div>
      </Modal>
    )

  if (big)
    return (
      <Modal key="big" wide title={`Pagina ${pages.indexOf(big) + 1}`} onClose={() => setBig(null)}>
        <div className="sheet-buttons">
          <button className="btn primary" onClick={() => setBig(null)}>
            <Icon name="back" /> Indietro
          </button>
        </div>
        <img className="sheet" src={big.url} alt="Foglio in grande" />
      </Modal>
    )

  const ready = printer === 'ready'
  return (
    <Modal key="scan" wide title="Allega un documento da scansionare" onClose={close}>
      {busy ? (
        <p className="printer working" role="status">
          <Dots /> Scansione in corso
        </p>
      ) : ready ? (
        <p className="printer ready" role="status">
          <Icon name="check" /> Stampante collegata
        </p>
      ) : printer === 'searching' ? (
        <p className="printer working" role="status">
          <Dots /> Cerco la stampante
        </p>
      ) : (
        <p className="printer missing" role="alert">
          <Warning /> Stampante non trovata
        </p>
      )}
      {printer === 'missing' && !busy && (
        <ol className="steps">
          <li>Accendi la stampante.</li>
          <li>Collegala a internet.</li>
          <li>Aspetta 3 minuti.</li>
        </ol>
      )}
      {ready && scanners.length > 1 && (
        <label>
          Stampante
          <select value={chosen} disabled={busy} onChange={(e) => setChosen(e.target.value)}>
            {scanners.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {pages.length > 0 && (
        <ul className="pages" aria-label="Pagine scansionate">
          {pages.map((page, i) => (
            <li key={page.url}>
              <button className="page" title="Apri in grande" aria-label={`Apri pagina ${i + 1} in grande`} onClick={() => setBig(page)}>
                <img src={page.url} alt={`Pagina ${i + 1}`} />
              </button>
              <button
                className="btn"
                data-guide="remove-page"
                disabled={busy}
                aria-label={`Togli pagina ${i + 1}`}
                onClick={() => setPages((all) => all.filter((p) => p !== page))}
              >
                Togli
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="error failure" role="alert">
          {error}
        </p>
      )}
      <div className="modal-buttons">
        {pages.length > 0 && !busy && (
          <button className="btn primary" onClick={finish}>
            <Icon name="clip" /> Allega alla mail
          </button>
        )}
        {!busy && (
          <button data-guide="start-scan" className={pages.length > 0 ? 'btn' : 'btn primary'} disabled={!ready} onClick={() => void scan()}>
            <Icon name="scan" /> {pages.length > 0 ? 'Aggiungi una pagina' : 'Scansiona'}
          </button>
        )}
        {busy ? (
          <button className="btn" onClick={() => void window.posta.stopScan()}>
            Ferma
          </button>
        ) : (
          <button className="btn" onClick={close}>
            Annulla
          </button>
        )}
      </div>
    </Modal>
  )
}
