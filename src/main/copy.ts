import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FetchMessageObject } from 'imapflow'
import { MAIN, type Contact, type Mail, type Place } from '../renderer/src/types'

// Copia locale: elenchi e testi già letti, cifrati come la password. Serve ad aprire subito e senza internet.

/** La parte di una mail che non cambia mai: si scarica una volta sola. */
export type Head = Pick<FetchMessageObject, 'envelope' | 'bodyStructure' | 'internalDate' | 'emailId'>

/** Il servizio non va disturbato fino a "until". */
export interface Pause {
  until: number
  count: number
  kind: 'net' | 'refused' | 'limit'
  message: string
}

export interface Box {
  lists: Record<string, Mail[]>
  bodies: Record<string, string>
  categories: string[]
  /** Per cartella e numero della mail; se cambia validity i numeri non valgono più. */
  heads?: Record<string, { validity: string; mails: Record<string, Head> }>
  pause?: Pause | undefined
}

interface Copy {
  boxes: Record<string, Box>
  contacts: Contact[]
  /** Quando sono stati letti gli indirizzi. */
  contactsAt: number
  avatars: Record<string, { image: string; at: number }>
}

const MAX_BODIES = 300
const MAX_LENGTH = 200_000
/** Davanti ai testi letti da quando si tengono i link. */
const WITH_LINKS = '\uE003'
const file = () => join(app.getPath('userData'), 'copia.bin')
const empty = (): Copy => ({ boxes: {}, contacts: [], contactsAt: 0, avatars: {} })

let copy: Copy | null = null
let timer: NodeJS.Timeout | null = null

export function local(): Copy {
  if (copy) return copy
  try {
    const saved = existsSync(file()) ? (JSON.parse(safeStorage.decryptString(readFileSync(file()))) as Partial<Copy>) : {}
    const { boxes, contacts, contactsAt, avatars } = { ...empty(), ...saved }
    copy = { boxes, contacts, contactsAt, avatars }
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

/** old: letto da una versione che buttava via i link. */
export function bodyOf(email: string, gid: string): { body: string; old: boolean } | null {
  const saved = box(email).bodies[gid]
  if (saved === undefined) return null
  const old = !saved.startsWith(WITH_LINKS)
  return { body: old ? saved : saved.slice(1), old }
}

export function keepBody(email: string, gid: string, body: string): void {
  if (body.length > MAX_LENGTH) return
  keepBox(email, (c) => {
    c.bodies[gid] = WITH_LINKS + body
    // Le chiavi numeriche lunghe restano in ordine di inserimento: escono le più vecchie.
    for (const old of Object.keys(c.bodies).slice(0, -MAX_BODIES)) delete c.bodies[old]
  })
}

/** Uno spostamento riuscito vale anche nella copia: riaprendo l'app non si torna indietro. */
export function movedInCopy(email: string, gid: string, to: Place): void {
  keepBox(email, ({ lists }) => {
    let mail: Mail | undefined
    for (const [key, list] of Object.entries(lists)) {
      mail ??= list.find((m) => m.id.endsWith(`/${gid}`))
      lists[key] = list.filter((m) => !m.id.endsWith(`/${gid}`))
    }
    if (!mail) return
    const next: Mail = { ...mail, ...to, id: `${to.folder}:${email}/${gid}` }
    const keys = [`${to.folder}|null`]
    if (to.folder === 'inbox') keys.push(`inbox|${mail.tab ?? 'primary'}`)
    if (to.folder === 'inbox' && mail.tab !== 'promotions') keys.push(`inbox|${MAIN}`)
    if (to.folder === 'archive' && to.categoryIds.length === 0) keys.push('archive|')
    if (to.folder === 'inbox' || to.folder === 'archive') keys.push(...to.categoryIds.map((id) => `archive|${id}`))
    for (const key of keys) {
      const list = lists[key]
      if (list) lists[key] = [...list, next].sort((a, b) => b.date.localeCompare(a.date))
    }
  })
}

export function markedInCopy(email: string, gid: string, change: Partial<Mail>): void {
  keepBox(email, ({ lists }) => {
    for (const list of Object.values(lists)) for (const m of list) if (m.id.endsWith(`/${gid}`)) Object.assign(m, change)
  })
}

/** Casella scollegata: via le sue mail, e gli indirizzi si rileggono dalle altre. */
export function forgetBox(email: string): void {
  keep((c) => {
    delete c.boxes[email]
    c.contacts = []
    c.contactsAt = 0
  })
  flush()
}

export function forget(): void {
  if (timer) clearTimeout(timer)
  timer = null
  copy = empty()
  rmSync(file(), { force: true })
}
