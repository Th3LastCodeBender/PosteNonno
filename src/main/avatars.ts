import { app, net } from 'electron'
import { createHash } from 'node:crypto'
import { keep, local } from './copy'

// Con la password per le app Google non dà le foto dei profili. Si chiedono a due servizi esterni:
// Gravatar per le persone (riceve solo l'impronta dell'indirizzo) e DuckDuckGo per i loghi (riceve il dominio).
// Mai al sito del mittente: saprebbe che la sua mail è stata vista.

const PERSONAL = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|libero|virgilio|tiscali|alice|tin|tim|fastwebnet|aruba|proton|protonmail|gmx|aol)\.[a-z.]+$/
const DAY = 24 * 60 * 60_000
const MAX_BYTES = 100_000
const MAX_SAVED = 400
const running = new Map<string, Promise<string>>()
let free = 6
const waiting: (() => void)[] = []

function kindOf(b: Buffer): string | null {
  if (b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png'
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg'
  if (b.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif'
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  if (b.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))) return 'image/x-icon'
  return null
}

async function get(url: string): Promise<string> {
  const answer = await net.fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(8000) })
  if (answer.status === 404) return ''
  if (!answer.ok) throw new Error('immagine non disponibile')
  const bytes = Buffer.from(await answer.arrayBuffer())
  const kind = kindOf(bytes)
  return kind && bytes.length <= MAX_BYTES ? `data:${kind};base64,${bytes.toString('base64')}` : ''
}

async function fetchImage(address: string, domain: string, personal: boolean): Promise<string> {
  // Solo per la prova automatica, mai nell'app installata.
  const fake = app.isPackaged ? '' : (process.env['POSTA_TEST_IMAGES'] ?? '')
  if (personal) {
    const hash = createHash('sha256').update(address).digest('hex')
    return get(`${fake || 'https://gravatar.com'}/avatar/${hash}?s=96&d=404`)
  }
  // Da "news.mail.negozio.it" si prova anche "negozio.it".
  const parts = domain.split('.')
  for (const name of new Set([domain, parts.slice(-3).join('.'), parts.slice(-2).join('.')])) {
    const image = await get(`${fake || 'https://icons.duckduckgo.com'}/ip3/${name}.ico`)
    if (image) return image
  }
  return ''
}

/** Immagine come indirizzo "data:", oppure vuoto se non c'è. */
export function avatar(value: string): Promise<string> {
  const address = value.trim().toLowerCase()
  const domain = /^[^\s@]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/.exec(address)?.[1]
  if (!domain) return Promise.resolve('')
  const personal = PERSONAL.test(domain)
  const key = personal ? address : domain
  const saved = local().avatars[key]
  if (saved && Date.now() - saved.at < (saved.image ? 30 : 7) * DAY) return Promise.resolve(saved.image)
  const already = running.get(key)
  if (already) return already

  const work = (async () => {
    // Poche richieste insieme, per non rallentare la posta.
    if (free > 0) free--
    else await new Promise<void>((next) => waiting.push(next))
    try {
      const image = await fetchImage(address, domain, personal)
      keep((c) => {
        c.avatars[key] = { image, at: Date.now() }
        for (const old of Object.keys(c.avatars).slice(0, -MAX_SAVED)) delete c.avatars[old]
      })
      return image
    } catch {
      return saved?.image ?? ''
    } finally {
      const next = waiting.shift()
      if (next) next()
      else free++
      running.delete(key)
    }
  })()
  running.set(key, work)
  return work
}
