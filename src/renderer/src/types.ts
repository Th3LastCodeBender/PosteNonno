export type Folder = 'inbox' | 'sent' | 'archive' | 'trash' | 'spam'

/** Schede di Gmail dentro Ricevute. */
export type Tab = 'primary' | 'promotions' | 'social' | 'updates'

export interface Attachment {
  name: string
  size: string
  /** Posizione dentro la mail vera; le mail finte non ce l'hanno. */
  part?: string
  /** Documento scelto dal computer. */
  file?: File
  /** Documento di una mail inoltrata. */
  mailId?: string
}

export interface Mail {
  id: string
  folder: Folder
  /** Solo in Ricevute; senza, vale "Principale". */
  tab?: Tab
  categoryIds: string[]
  from: string
  address: string
  /** Dove il mittente vuole le risposte, se diverso. */
  replyTo?: string
  to: string
  subject: string
  body: string
  /** false: il testo va ancora scaricato. */
  loaded?: boolean
  date: string
  unread: boolean
  starred: boolean
  attachments: Attachment[]
}

/** Dove sta una mail. */
export type Place = Pick<Mail, 'folder' | 'categoryIds'>

export type Flag = 'unread' | 'starred'

/** Uno spostamento: codice della mail, da dove, a dove. */
export interface Move {
  id: string
  from: Place
  to: Place
}

export interface AccountInfo {
  email: string
  name: string
}

export interface Category {
  id: string
  name: string
  color: string
}

export interface Draft {
  to: string
  subject: string
  body: string
  quote: string
  /** Mail a cui si risponde. */
  replyId?: string
  attachments: Attachment[]
}

export interface Outgoing {
  to: string
  subject: string
  text: string
  replyId?: string
  files: ({ name: string; data: ArrayBuffer } | { name: string; mailId: string; part: string })[]
}

/** Indirizzo già usato, da proporre mentre si scrive. */
export interface Contact {
  name: string
  address: string
  score: number
}

export interface Scanner {
  id: string
  name: string
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

export interface PostaApi {
  account: () => Promise<Result<AccountInfo | null>>
  connect: (email: string, password: string, name: string) => Promise<Result<AccountInfo>>
  setName: (name: string) => Promise<Result<string>>
  disconnect: () => Promise<Result<void>>
  /** view: in Archivio null tutto, '' senza etichetta, o un'etichetta; in Ricevute la scheda o null. */
  saved: (folder: Folder, view: string | null) => Promise<Result<Mail[]>>
  list: (folder: Folder, view: string | null) => Promise<Result<Mail[]>>
  move: (moves: Move[]) => Promise<Result<void>>
  mark: (ids: string[], folder: Folder, flag: Flag, on: boolean) => Promise<Result<void>>
  /** Quante da leggere in ogni scheda. */
  unread: () => Promise<Result<Record<Tab, number>>>
  categories: () => Promise<Result<string[]>>
  createCategory: (name: string) => Promise<Result<string[]>>
  renameCategory: (id: string, name: string) => Promise<Result<string[]>>
  deleteCategory: (id: string) => Promise<Result<string[]>>
  search: (query: string) => Promise<Result<Mail[]>>
  read: (id: string) => Promise<Result<string>>
  send: (mail: Outgoing) => Promise<Result<void>>
  scanners: () => Promise<Result<Scanner[]>>
  /** Una pagina in JPEG. */
  scan: (id: string) => Promise<Result<Uint8Array>>
  stopScan: () => Promise<Result<void>>
  contacts: () => Promise<Result<Contact[]>>
  /** Immagine del mittente, vuota se non c'è. */
  avatar: (address: string) => Promise<Result<string>>
  google: () => Promise<Result<void>>
  openFile: (id: string, part: string, name: string) => Promise<Result<void>>
  saveFile: (id: string, part: string, name: string) => Promise<Result<boolean>>
}

export const TAB_NAMES: Record<Tab, string> = {
  primary: 'Principale',
  promotions: 'Promozioni',
  social: 'Social',
  updates: 'Aggiornamenti'
}

export const FOLDER_NAMES: Record<Folder, string> = {
  inbox: 'Ricevute',
  sent: 'Inviate',
  archive: 'Archivio',
  trash: 'Cestino',
  spam: 'Spam'
}
