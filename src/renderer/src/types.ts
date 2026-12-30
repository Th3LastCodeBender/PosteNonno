export type Folder = 'inbox' | 'sent' | 'archive' | 'trash' | 'spam'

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
  attachments: Attachment[]
}

/** Dove sta una mail. */
export type Place = Pick<Mail, 'folder' | 'categoryIds'>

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
  /** category: null tutto, '' senza categoria. */
  saved: (folder: Folder, category: string | null) => Promise<Result<Mail[]>>
  list: (folder: Folder, category: string | null) => Promise<Result<Mail[]>>
  move: (id: string, from: Place, to: Place) => Promise<Result<void>>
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
  google: () => Promise<Result<void>>
  openFile: (id: string, part: string, name: string) => Promise<Result<void>>
  saveFile: (id: string, part: string, name: string) => Promise<Result<boolean>>
}

export const FOLDER_NAMES: Record<Folder, string> = {
  inbox: 'Ricevute',
  sent: 'Inviate',
  archive: 'Archivio',
  trash: 'Cestino',
  spam: 'Spam'
}
