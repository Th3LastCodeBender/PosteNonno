import { GlobalWorkerOptions, getDocument, type PDFDocumentLoadingTask, type PDFPageProxy } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

// I PDF li disegna pdf.js, dentro Posta: il documento non esegue niente e non esce dall'app.

GlobalWorkerOptions.workerSrc = worker

/** Caratteri e decodificatori di pdf.js, copiati accanto alla pagina (vedi electron.vite.config.ts). */
const parts = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href

export const openPdf = (data: Uint8Array<ArrayBuffer>): PDFDocumentLoadingTask =>
  getDocument({
    data,
    cMapUrl: parts('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: parts('standard_fonts'),
    wasmUrl: parts('wasm'),
    iccUrl: parts('iccs'),
    // Li legge il worker: la pagina non ha il permesso di scaricare niente.
    useWorkerFetch: true
  })

/** Oltre, i canvas non si disegnano o riempiono la memoria. */
const MAX_PIXELS = 16_000_000

/** Disegna una pagina larga tanti pixel; per la stampa usa le parti "da stampare". */
export function draw(page: PDFPageProxy, width: number, print = false) {
  const normal = page.getViewport({ scale: 1 })
  const scale = Math.min(width / normal.width, Math.sqrt(MAX_PIXELS / (normal.width * normal.height)))
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  const task = page.render({ canvas, viewport, intent: print ? 'print' : 'display' })
  return { canvas, done: task.promise, stop: () => task.cancel() }
}
