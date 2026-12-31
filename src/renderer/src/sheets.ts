import { read, SSF, utils, type CellObject, type WorkSheet } from 'xlsx'

// Lavora a parte (worker): un foglio enorme o rovinato non blocca Posta, e chiudendo si butta via tutto.

export interface Cell {
  text: string
  number: boolean
  cols: number
  rows: number
}

export interface Sheet {
  name: string
  /** null: posto coperto da una casella unita. */
  rows: (Cell | null)[][]
  /** Ce n'erano altre, non mostrate. */
  cut: boolean
}

export type Answer = { sheets: Sheet[] } | { error: 'locked' | 'broken' }

const MAX_ROWS = 2000
const MAX_COLS = 100
const MAX_CELLS = 60_000

const WORDS: Record<string, string> = {
  January: 'gennaio', February: 'febbraio', March: 'marzo', April: 'aprile', May: 'maggio', June: 'giugno',
  July: 'luglio', August: 'agosto', September: 'settembre', October: 'ottobre', November: 'novembre', December: 'dicembre',
  Jan: 'gen', Feb: 'feb', Mar: 'mar', Apr: 'apr', Jun: 'giu', Jul: 'lug', Aug: 'ago', Sep: 'set', Oct: 'ott', Nov: 'nov', Dec: 'dic',
  Monday: 'lunedì', Tuesday: 'martedì', Wednesday: 'mercoledì', Thursday: 'giovedì', Friday: 'venerdì', Saturday: 'sabato', Sunday: 'domenica',
  Mon: 'lun', Tue: 'mar', Wed: 'mer', Thu: 'gio', Fri: 'ven', Sat: 'sab', Sun: 'dom'
}

/** Come lo mostrerebbe Excel in italiano: 1.234,50 e 30/12/2026. */
function textOf(cell: CellObject): string {
  if (cell.t === 'z') return ''
  if (cell.t === 'b') return cell.v ? 'VERO' : 'FALSO'
  const text = cell.w ?? String(cell.v ?? '')
  if (cell.t !== 'n') return text
  const format = String(cell.z ?? '')
  if (!SSF.is_date(format)) return text.replace(/[.,]/g, (c) => (c === '.' ? ',' : '.'))
  // Prima il mese: è l'ordine americano.
  if (/^m{1,2}[^a-z]+d{1,2}[^a-z]+y+$/i.test(format.replace(/["\\]/g, ''))) return SSF.format('dd/mm/yyyy', cell.v)
  return text.replace(/[A-Z][a-z]+/g, (word) => WORDS[word] ?? word)
}

function sheetOf(name: string, ws: WorkSheet): Sheet {
  // La misura dichiarata può essere enorme: conta dove c'è scritto qualcosa.
  let lastRow = -1
  let lastCol = -1
  for (const key of Object.keys(ws)) {
    if (key.startsWith('!') || !textOf(ws[key] as CellObject)) continue
    const { r, c } = utils.decode_cell(key)
    lastRow = Math.max(lastRow, r)
    lastCol = Math.max(lastCol, c)
  }
  const cols = Math.min(lastCol + 1, MAX_COLS)
  const rows = Math.min(lastRow + 1, MAX_ROWS, Math.floor(MAX_CELLS / Math.max(cols, 1)))
  const seenRow = (r: number) => !ws['!rows']?.[r]?.hidden
  const seenCol = (c: number) => !ws['!cols']?.[c]?.hidden
  const count = (from: number, to: number, seen: (n: number) => boolean) => {
    let n = 0
    for (let i = from; i <= to; i++) if (seen(i)) n++
    return n
  }
  const spans = new Map<string, { cols: number; rows: number }>()
  const covered = new Set<string>()
  for (const { s, e } of ws['!merges'] ?? []) {
    if (s.r >= rows || s.c >= cols) continue
    const end = { r: Math.min(e.r, rows - 1), c: Math.min(e.c, cols - 1) }
    for (let r = s.r; r <= end.r; r++) for (let c = s.c; c <= end.c; c++) if (r !== s.r || c !== s.c) covered.add(`${r},${c}`)
    spans.set(`${s.r},${s.c}`, { rows: count(s.r, end.r, seenRow), cols: count(s.c, end.c, seenCol) })
  }
  const out: Sheet['rows'] = []
  for (let r = 0; r < rows; r++) {
    if (!seenRow(r)) continue
    const line: (Cell | null)[] = []
    for (let c = 0; c < cols; c++) {
      if (!seenCol(c)) continue
      const at = `${r},${c}`
      const cell = ws[utils.encode_cell({ r, c })] as CellObject | undefined
      line.push(covered.has(at) ? null : { text: cell ? textOf(cell) : '', number: cell?.t === 'n', ...(spans.get(at) ?? { rows: 1, cols: 1 }) })
    }
    out.push(line)
  }
  return { name, rows: out, cut: rows < lastRow + 1 || cols < lastCol + 1 || Boolean(ws['!fullref']) }
}

function sheetsOf(data: Uint8Array | string): Sheet[] {
  const options = { sheetRows: MAX_ROWS + 1, cellNF: true, cellStyles: true, cellHTML: false, dateNF: 'dd/mm/yyyy' }
  // Nei CSV resta tutto com'è scritto: "1,5" non deve diventare 15.
  const book = typeof data === 'string' ? read(data, { ...options, type: 'string', raw: true }) : read(data, { ...options, type: 'array' })
  return book.SheetNames.flatMap((name, i) => {
    const ws = book.Sheets[name]
    return !ws || book.Workbook?.Sheets?.[i]?.Hidden ? [] : [sheetOf(name, ws)]
  })
}

self.onmessage = (event: MessageEvent<Uint8Array | string>) => {
  let answer: Answer
  try {
    const sheets = sheetsOf(event.data)
    answer = sheets.length > 0 ? { sheets } : { error: 'broken' }
  } catch (e) {
    answer = { error: /password/i.test((e as Error).message) ? 'locked' : 'broken' }
  }
  self.postMessage(answer)
}
