import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Contact, Mail } from '../renderer/src/types'

// Copia locale: elenchi e testi già letti, cifrati come la password. Serve ad aprire subito e senza internet.

interface Box {
  lists: Record<string, Mail[]>
  bodies: Record<string, string>
  categories: string[]
}

interface Copy {
  boxes: Record<string, Box>
  contacts: Contact[]
  avatars: Record<string, { image: string; at: number }>
}

const MAX_BODIES = 300
const MAX_LENGTH = 200_000
const file = () => join(app.getPath('userData'), 'copia.bin')
const empty = (): Copy => ({ boxes: {}, contacts: [], avatars: {} })

let copy: Copy | null = null
let timer: NodeJS.Timeout | null = null

export function local(): Copy {
  if (copy) return copy
  try {
    const saved = existsSync(file()) ? (JSON.parse(safeStorage.decryptString(readFileSync(file()))) as Partial<Copy>) : {}
    const { boxes, contacts, avatars } = { ...empty(), ...saved }
    copy = { boxes, contacts, avatars }
  } catch {
    copy = empty()
  }
  return copy
}

export function flush(): void {
  if (!timer) return
  clearTimeout(timer)
  timer = null
  try {
    // Prima un file a parte: se il computer si spegne a metà, la copia buona resta.
    writeFileSync(`${file()}.nuova`, safeStorage.encryptString(JSON.stringify(local())))
    renameSync(`${file()}.nuova`, file())
  } catch {
    // È solo una copia: la posta vera è su Gmail.
  }
}

export function keep(change: (copy: Copy) => void): void {
  change(local())
  timer ??= setTimeout(flush, 3000)
}

export function box(email: string): Box {
  return local().boxes[email] ?? { lists: {}, bodies: {}, categories: [] }
}

export function keepBox(email: string, change: (box: Box) => void): void {
  keep((c) => change((c.boxes[email] ??= { lists: {}, bodies: {}, categories: [] })))
}

export function keepBody(email: string, gid: string, body: string): void {
  if (body.length > MAX_LENGTH) return
  keepBox(email, (c) => {
    c.bodies[gid] = body
    // Le chiavi numeriche lunghe restano in ordine di inserimento: escono le più vecchie.
    for (const old of Object.keys(c.bodies).slice(0, -MAX_BODIES)) delete c.bodies[old]
  })
}

/** Casella scollegata: via le sue mail, e gli indirizzi si rileggono dalle altre. */
export function forgetBox(email: string): void {
  keep((c) => {
    delete c.boxes[email]
    c.contacts = []
  })
  flush()
}

export function forget(): void {
  if (timer) clearTimeout(timer)
  timer = null
  copy = empty()
  rmSync(file(), { force: true })
}
