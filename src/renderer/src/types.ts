export type Folder = 'inbox' | 'sent' | 'archive' | 'trash' | 'spam'

export interface Attachment {
  name: string
  size: string
  /** Posizione dentro la mail vera; le mail finte non ce l'hanno. */
  part?: string
}

export interface Mail {
  id: string
  folder: Folder
  categoryId: string | null
  from: string
  address: string
  to: string
  subject: string
  body: string
  /** false: il testo va ancora scaricato. */
  loaded?: boolean
  date: string
  unread: boolean
  attachments: Attachment[]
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
  attachments: Attachment[]
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

export interface PostaApi {
  account: () => Promise<Result<string | null>>
  connect: (email: string, password: string) => Promise<Result<string>>
  disconnect: () => Promise<Result<void>>
  list: (folder: Folder) => Promise<Result<Mail[]>>
  search: (query: string) => Promise<Result<Mail[]>>
  read: (id: string) => Promise<Result<string>>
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
