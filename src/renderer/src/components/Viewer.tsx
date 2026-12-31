import { memo, useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { call } from '../api'
import type { Answer, Sheet } from '../sheets'
import { Dots } from './Dots'
import { Icon } from './Icon'
import { Modal } from './Modal'

type Kind = 'pdf' | 'photo' | 'heic' | 'word' | 'text' | 'sheet'

const KINDS: Record<string, Kind> = {
  pdf: 'pdf',
  jpg: 'photo',
  jpeg: 'photo',
  png: 'photo',
  gif: 'photo',
  webp: 'photo',
  bmp: 'photo',
  heic: 'heic',
  heif: 'heic',
  docx: 'word',
  xlsx: 'sheet',
  xlsm: 'sheet',
  xls: 'sheet',
  ods: 'sheet',
  csv: 'sheet',
  txt: 'text'
}

const kindOf = (name: string): Kind | undefined => {
  const ending = /\.([a-z]+)\s*$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  return Object.hasOwn(KINDS, ending) ? KINDS[ending] : undefined
}

/** Posta sa mostrarlo da sola? */
export const canView = (name: string): boolean => kindOf(name) !== undefined

type Content =
  | { kind: 'pdf'; pdf: PDFDocumentProxy }
  | { kind: 'photo'; url: string }
  | { kind: 'word'; blob: Blob }
  | { kind: 'text'; text: string }
  | { kind: 'sheet'; sheets: Sheet[] }

interface Lock {
  wrong: boolean
  open: (password: string) => void
}

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3]
const FULL = ZOOMS.indexOf(1)
const LOCKED = 'Ha una password. Torna indietro e premi Salva.'
const BROKEN = 'Non riesco ad aprirlo. Torna indietro e premi Salva.'

/** I testi vecchi di Windows non sono UTF-8. */
function textOf(bytes: Uint8Array): string {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
    return new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

export function Viewer({ mailId, part, name, onClose }: { mailId: string; part: string; name: string; onClose: () => void }) {
  const [content, setContent] = useState<Content | null>(null)
  const [error, setError] = useState('')
  const [lock, setLock] = useState<Lock | null>(null)
  const [password, setPassword] = useState('')
  const [zoom, setZoom] = useState(FULL)
  const [printing, setPrinting] = useState(false)
  const [shown, setShown] = useState(0)
  const table = useRef<HTMLTableElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const paper = useRef<(() => void) | null>(null)

  useEffect(() => {
    let stopped = false
    let clean = () => {}
    const open = async () => {
      const bytes = new Uint8Array(await call(window.posta.fileBytes(mailId, part)))
      if (stopped) return
      const kind = kindOf(name)
      try {
        if (kind === 'pdf') {
          const { openPdf } = await import('../document')
          if (stopped) return
          const task = openPdf(bytes)
          clean = () => void task.destroy()
          // 2: la password provata è sbagliata.
          task.onPassword = (use: (password: string) => void, reason: number) => setLock({ wrong: reason === 2, open: use })
          const pdf = await task.promise
          if (!stopped) setContent({ kind, pdf })
        } else if (kind === 'sheet') {
          const worker = new Worker(new URL('../sheets.ts', import.meta.url), { type: 'module' })
          clean = () => worker.terminate()
          const answer = await new Promise<Answer>((resolve) => {
            worker.onmessage = (e: MessageEvent<Answer>) => resolve(e.data)
            worker.onerror = () => resolve({ error: 'broken' })
            worker.postMessage(/\.csv\s*$/i.test(name) ? textOf(bytes) : bytes)
          })
          worker.terminate()
          if (stopped) return
          if ('sheets' in answer) setContent({ kind, sheets: answer.sheets })
          else setError(answer.error === 'locked' ? LOCKED : BROKEN)
        } else if (kind === 'text') setContent({ kind, text: textOf(bytes) })
        else if (kind === 'word') setContent({ kind, blob: new Blob([bytes]) })
        else {
          let blob = new Blob([bytes])
          if (kind === 'heic') blob = await (await import('heic-to/csp')).heicTo({ blob, type: 'image/jpeg', quality: 0.92 })
          if (stopped) return
          const url = URL.createObjectURL(blob)
          clean = () => URL.revokeObjectURL(url)
          setContent({ kind: 'photo', url })
        }
      } catch {
        throw new Error(BROKEN)
      }
    }
    open().catch((e: Error) => {
      if (!stopped) setError(e.message)
    })
    return () => {
      stopped = true
      clean()
      paper.current?.()
    }
  }, [mailId, part, name])

  const print = async () => {
    if (!content) return
    if (content.kind === 'word') return frame.current?.contentWindow?.print()
    setPrinting(true)
    paper.current?.()
    const sheet = document.createElement('div')
    const urls: string[] = []
    const remove = () => {
      sheet.remove()
      urls.forEach((url) => URL.revokeObjectURL(url))
      paper.current = null
    }
    paper.current = remove
    sheet.className = 'paper'
    try {
      const add = async (url: string) => {
        const img = new Image()
        img.src = url
        await img.decode()
        sheet.append(img)
      }
      if (content.kind === 'text') {
        const text = document.createElement('pre')
        text.textContent = content.text
        sheet.append(text)
      } else if (content.kind === 'sheet') {
        const copy = table.current!.cloneNode(true) as HTMLTableElement
        copy.style.fontSize = ''
        // Un A4 per il lungo, senza i margini: la tabella si stringe finché ci sta, ma deve restare leggibile.
        const wide = (table.current!.offsetWidth / parseFloat(getComputedStyle(table.current!).fontSize)) * 12
        copy.style.zoom = String(Math.max(0.4, Math.min(1, 1040 / wide)))
        sheet.append(copy)
      } else if (content.kind === 'photo') await add(content.url)
      else {
        const { draw } = await import('../document')
        for (let n = 1; n <= content.pdf.numPages; n++) {
          const page = await content.pdf.getPage(n)
          // 200 punti per pollice.
          const { canvas, done } = draw(page, (page.getViewport({ scale: 1 }).width / 72) * 200, true)
          await done
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
          canvas.width = 0
          if (!blob) throw new Error()
          const url = URL.createObjectURL(blob)
          urls.push(url)
          await add(url)
        }
      }
      // Chiuso mentre si preparava.
      if (paper.current !== remove) return remove()
      document.body.append(sheet)
      window.addEventListener('afterprint', remove, { once: true })
      window.print()
    } catch {
      remove()
      setError('Non riesco a stamparlo.')
    }
    setPrinting(false)
  }

  const scale = ZOOMS[zoom]!
  return (
    <Modal wide title={name} onClose={onClose}>
      <div className="viewer-buttons">
        <button className="btn primary" onClick={onClose}>
          <Icon name="back" /> Indietro
        </button>
        {content && (
          <>
            <span className="spacer" />
            <button className="btn" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}>
              Più piccolo
            </button>
            <button className="btn" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}>
              Più grande
            </button>
            <button className="btn" disabled={printing} onClick={() => void print()}>
              {printing ? 'Preparo…' : 'Stampa'}
            </button>
          </>
        )}
      </div>
      {content?.kind === 'sheet' && content.sheets.length > 1 && (
        <div className="switch" role="group" aria-label="Fogli">
          {content.sheets.map((s, i) => (
            <button key={i} aria-pressed={i === shown} onClick={() => setShown(i)}>
              {s.name}
            </button>
          ))}
        </div>
      )}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : content ? null : lock ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            lock.open(password)
            setLock(null)
            setPassword('')
          }}
        >
          <label>
            Password del documento
            <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {lock.wrong && (
            <p className="error" role="alert">
              Password sbagliata.
            </p>
          )}
          <button className="btn primary" disabled={!password}>
            Apri
          </button>
        </form>
      ) : (
        <p className="printer working" role="status">
          <Dots /> Apro il documento
        </p>
      )}
      {content?.kind === 'word' ? (
        <Word blob={content.blob} zoom={scale} frame={frame} onClose={onClose} onError={() => { setContent(null); setError(BROKEN) }} />
      ) : (
        content && (
          <div className="viewer" tabIndex={0} role="region" aria-label="Documento">
            {content.kind === 'pdf' &&
              Array.from({ length: content.pdf.numPages }, (_, i) => <Page key={i} pdf={content.pdf} number={i + 1} zoom={scale} />)}
            {content.kind === 'photo' && (
              <img className="sheet" style={{ width: `${scale * 100}%` }} src={content.url} alt={name} onError={() => { setContent(null); setError(BROKEN) }} />
            )}
            {content.kind === 'sheet' && <Table sheet={content.sheets[shown]!} zoom={scale} table={table} />}
            {content.kind === 'text' && <pre style={{ fontSize: `${scale * 1.15}rem` }}>{content.text}</pre>}
          </div>
        )
      )}
    </Modal>
  )
}

const Table = memo(function Table({ sheet, zoom, table }: { sheet: Sheet; zoom: number; table: React.RefObject<HTMLTableElement | null> }) {
  if (sheet.rows.length === 0) return <p className="empty-sheet">Questo foglio è vuoto.</p>
  return (
    <>
      {sheet.cut && <p className="empty-sheet">È molto grande: qui si vede solo l’inizio. Per averlo tutto premi Salva.</p>}
      <table ref={table} style={{ fontSize: `${zoom}rem` }}>
        <tbody>
          {sheet.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) =>
                cell && (
                  <td key={c} className={cell.number ? 'number' : undefined} colSpan={cell.cols} rowSpan={cell.rows}>
                    {cell.text}
                  </td>
                )
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
})

/** Si disegna solo quando sta per vedersi: i documenti lunghi riempirebbero la memoria. */
function Page({ pdf, number, zoom }: { pdf: PDFDocumentProxy; number: number; zoom: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [ratio, setRatio] = useState(210 / 297)
  const [bad, setBad] = useState(false)

  useEffect(() => {
    const el = ref.current!
    const watch = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { root: el.parentElement, rootMargin: '1000px' })
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    const el = ref.current!
    if (!near) return el.replaceChildren()
    let stop = () => {}
    let stopped = false
    const show = async () => {
      const page = await pdf.getPage(number)
      if (stopped) return
      const { width, height } = page.getViewport({ scale: 1 })
      setRatio(width / height)
      const { draw } = await import('../document')
      if (stopped) return
      const drawing = draw(page, el.clientWidth * devicePixelRatio)
      stop = drawing.stop
      await drawing.done
      if (!stopped) el.replaceChildren(drawing.canvas)
    }
    show().catch(() => {
      if (!stopped) setBad(true)
    })
    return () => {
      stopped = true
      stop()
    }
  }, [pdf, number, near, zoom])

  return (
    <>
      <div ref={ref} className="sheet" role="img" aria-label={`Pagina ${number}`} style={{ width: `${zoom * 100}%`, aspectRatio: ratio }} />
      {bad && <p className="error">Pagina {number}: non si legge.</p>}
    </>
  )
}

interface WordProps {
  blob: Blob
  zoom: number
  frame: React.RefObject<HTMLIFrameElement | null>
  onClose: () => void
  onError: () => void
}

/** Il documento Word sta in un riquadro isolato, senza script: non può toccare Posta. */
function Word({ blob, zoom, frame, onClose, onError }: WordProps) {
  const [fit, setFit] = useState(0)

  useEffect(() => {
    let stopped = false
    const show = async () => {
      const { renderAsync } = await import('docx-preview')
      const inside = frame.current?.contentDocument
      if (stopped || !inside) return
      const style = inside.createElement('style')
      style.textContent =
        'html{overflow-y:scroll}body{margin:0;background:#fff}.docx-wrapper{background:none!important;padding:0!important}.docx-wrapper>section.docx{box-shadow:none!important;margin:0 auto!important;border-bottom:1px solid #bbb}@media print{html{zoom:1!important}}'
      // I link non portano da nessuna parte: il riquadro deve restare sul documento.
      inside.addEventListener('click', (e) => e.preventDefault(), true)
      inside.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') onClose()
      })
      const styles = inside.createElement('div')
      inside.head.append(styles)
      await renderAsync(blob, inside.body, styles, { useBase64URL: true, renderAltChunks: false, hideWrapperOnPrint: true })
      if (stopped) return
      inside.head.append(style)
      const page = inside.querySelector<HTMLElement>('section.docx')
      if (!page) throw new Error()
      setFit(inside.documentElement.clientWidth / page.offsetWidth)
    }
    show().catch(() => {
      if (!stopped) onError()
    })
    return () => {
      stopped = true
    }
  }, [blob])

  useEffect(() => {
    const root = frame.current?.contentDocument?.documentElement
    if (root && fit) root.style.zoom = String(fit * zoom)
  }, [fit, zoom])

  return <iframe ref={frame} className="viewer" title="Documento" sandbox="allow-same-origin allow-modals" />
}
