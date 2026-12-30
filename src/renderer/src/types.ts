export type Folder = 'inbox' | 'sent' | 'archive' | 'trash' | 'spam'

export interface Attachment {
  name: string
  size: string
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

export const FOLDER_NAMES: Record<Folder, string> = {
  inbox: 'Ricevute',
  sent: 'Inviate',
  archive: 'Archivio',
  trash: 'Cestino',
  spam: 'Spam'
}
