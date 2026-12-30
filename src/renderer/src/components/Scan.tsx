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

export function Scan({ onDone, onClose }: { onDone: (file: File) => void; onClose: () => void }) {
  const [scanners, setScanners] = useState<Scanner[] | null>(null)
  const [chosen, setChosen] = useState('')
  const [pages, setPages] = useState<Page[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const urls = useRef<string[]>([])

  const look = () => {
    setScanners(null)
    setError('')
    call(window.posta.scanners())
      .then((list) => {
        setScanners(list)
        setChosen(list[0]?.id ?? '')
      })
      .catch((e: Error) => {
        setScanners([])
        setError(e.message)
      })
  }

  useEffect(() => {
    look()
    const made = urls.current
    return () => {
      void window.posta.stopScan()
      made.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  const scan = async () => {
    setBusy(true)
    setError('')
    try {
      const bytes = new Uint8Array(await call(window.posta.scan(chosen)))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
      urls.current.push(url)
      setPages((all) => [...all, { bytes, url }])
    } catch (e) {
      setError((e as Error).message)
    }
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
      <Modal key="leaving" title="Vuoi buttare la scansione?" onClose={() => setLeaving(false)}>
        <p>{pages.length === 1 ? 'La pagina scansionata andrà persa.' : `Le ${pages.length} pagine scansionate andranno perse.`}</p>
        <div className="modal-buttons">
          <button className="btn primary" onClick={() => setLeaving(false)}>
            No, tienila
          </button>
          <button className="btn danger" onClick={onClose}>
            Butta la scansione
          </button>
        </div>
      </Modal>
    )

  const ready = scanners !== null && scanners.length > 0
  return (
    <Modal key="scan" title="Scansiona documento" onClose={close}>
      {scanners === null && <p role="status">Cerco lo scanner…</p>}
      {ready && !busy && (
        <p>
          {pages.length === 0
            ? 'Metti il foglio sul vetro, con la parte scritta in giù, e chiudi il coperchio.'
            : 'Se ci sono altre pagine, metti la prossima sul vetro.'}
        </p>
      )}
      {busy && <p role="status">Scansione in corso… Non aprire il coperchio.</p>}
      {ready && scanners.length > 1 && (
        <label>
          Scanner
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
              <img src={page.url} alt={`Pagina ${i + 1}`} />
              <button
                className="btn"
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
        {ready && !busy && (
          <button className={pages.length > 0 ? 'btn' : 'btn primary'} onClick={() => void scan()}>
            <Icon name="scan" /> {pages.length > 0 ? 'Aggiungi una pagina' : 'Scansiona'}
          </button>
        )}
        {scanners?.length === 0 && (
          <button className="btn primary" onClick={look}>
            Cerca di nuovo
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
