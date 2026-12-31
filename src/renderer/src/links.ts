// I link dentro il testo di una mail. Il testo resta una stringa: un link è OPEN indirizzo MIDDLE parole CLOSE,
// con caratteri riservati che nelle mail non si usano.
const OPEN = '\uE000'
const MIDDLE = '\uE001'
const CLOSE = '\uE002'
const MARKS = /[\uE000-\uE002]/g
const LINK = /\uE000([^\uE000-\uE002]*)\uE001([^\uE000-\uE002]*)\uE002/g
/** Indirizzi scritti nel testo, anche fra < > o [ ] come fanno le versioni senza grafica. */
const RAW = /<(https?:\/\/[^\s<>]+)>|\[(https?:\/\/[^\s[\]]+)\]|\b((?:https?:\/\/|www\.)[^\s<>"]+)/gi
const MAX_LABEL = 40

export interface Piece {
  text: string
  /** Presente se è un link. */
  href?: string
}

/** Solo pagine web e indirizzi di posta; il resto non si apre. */
export function safeLink(href: string): URL | null {
  try {
    const url = new URL(href.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:' ? url : null
  } catch {
    return null
  }
}

export const clean = (text: string) => text.replace(MARKS, '')
export const openLink = (url: URL) => OPEN + url.href + MIDDLE
export const closeLink = CLOSE

/** Gli a capo vanno fuori dai link; quelli vuoti spariscono. */
export const tidy = (text: string) =>
  text.replace(LINK, (_, href: string, words: string) => {
    const inner = words.trim()
    if (!inner) return words
    const at = words.indexOf(inner)
    return words.slice(0, at) + OPEN + href + MIDDLE + inner + CLOSE + words.slice(at + inner.length)
  })

/** Un indirizzo corto si legge intero, di uno lungo basta il sito. */
function short(url: URL): string {
  if (url.protocol === 'mailto:') return decode(url.pathname)
  const host = url.host.replace(/^www\./, '')
  const whole = `${host}${url.pathname}${url.search}`.replace(/\/$/, '')
  return whole.length <= MAX_LABEL ? whole : host
}

export function decode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

function raw(text: string): Piece[] {
  const pieces: Piece[] = []
  let from = 0
  for (const m of text.matchAll(RAW)) {
    let address = m[1] ?? m[2] ?? m[3]!
    let end = m.index + m[0].length
    if (m[3]) {
      // La punteggiatura che segue è della frase, non dell'indirizzo.
      const kept = address.replace(address.includes('(') ? /[.,;:!?'’»\]*]+$/ : /[.,;:!?'’»\])*]+$/, '')
      end -= address.length - kept.length
      address = kept
    }
    const url = safeLink(/^www\./i.test(address) ? `https://${address}` : address)
    if (!url) continue
    pieces.push({ text: text.slice(from, m.index) }, { text: short(url), href: url.href })
    from = end
  }
  return [...pieces, { text: text.slice(from) }]
}

/** Il testo diviso in parole e link, pronto da mostrare. */
export function piecesOf(body: string): Piece[] {
  const pieces: Piece[] = []
  let from = 0
  for (const m of body.matchAll(LINK)) {
    const url = safeLink(m[1]!)
    const words = m[2]!
    pieces.push(...raw(clean(body.slice(from, m.index))))
    // Se le parole sono un indirizzo si mostra dove porta davvero: potrebbero mentire.
    if (url) pieces.push({ text: /^\s*(https?:\/\/|www\.)\S+\s*$/i.test(words) ? short(url) : words, href: url.href })
    else pieces.push({ text: words })
    from = m.index + m[0].length
  }
  return [...pieces, ...raw(clean(body.slice(from)))].filter((p) => p.text)
}

/** Il testo senza i segni dei link: per cercare e per rispondere. */
export const wordsOf = (body: string) => clean(body.replace(LINK, '$2'))
