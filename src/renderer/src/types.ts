/** Servizi di posta che l'app sa usare. */
export type Kind = 'gmail' | 'yahoo'

export const KIND_NAMES: Record<Kind, string> = { gmail: 'Gmail', yahoo: 'Yahoo' }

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
  /** Nella posta vera "cartella:casella/codice". */
  id: string
  /** Casella in cui si trova; le mail finte non ce l'hanno. */
  account?: string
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
  attachments: Attachment[]
}

/** Dove sta una mail. */
export type Place = Pick<Mail, 'folder' | 'categoryIds'>

/** Uno spostamento: codice della mail, da dove, a dove. */
export interface Move {
  id: string
  from: Place
  to: Place
}

export interface AccountInfo {
  kind: Kind
  email: string
  name: string
}

export interface Category {
  id: string
  name: string
  color: string
}

export interface Draft {
  /** Casella da cui parte. */
  from?: string | undefined
  to: string
  subject: string
  body: string
  quote: string
  /** Mail a cui si risponde. */
  replyId?: string
  attachments: Attachment[]
}

/** La mail iniziata, come resta sul computer: "kept" è il codice del documento messo da parte. */
export type SavedDraft = Omit<Draft, 'attachments'> & { attachments: (Omit<Attachment, 'file'> & { kept?: string | undefined })[] }

export interface Outgoing {
  from: string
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

/** Il programma per farsi aiutare a distanza. */
export interface Remote {
  /** Il numero da dire a chi aiuta; vuoto se non si riesce a leggere. */
  id: string
  online: boolean
}

export interface Scanner {
  id: string
  name: string
}

export interface Options {
  /** Avvisa quando arriva una mail. */
  notify: boolean
  /** Si apre con il computer e resta accesa a finestra chiusa. */
  stay: boolean
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

export interface PostaApi {
  accounts: () => Promise<Result<AccountInfo[]>>
  /** Aggiunge una casella, o ne cambia la password; torna tutte quelle collegate. */
  connect: (kind: Kind, email: string, password: string, name: string) => Promise<Result<AccountInfo[]>>
  options: () => Promise<Result<Options>>
  setOptions: (options: Options) => Promise<Result<Options>>
  /** Colora di scuro anche la cornice della finestra. */
  setDark: (dark: boolean) => Promise<Result<void>>
  /** Solo su Mac: versione nuova da scaricare a mano, o vuoto. */
  readyVersion: () => Promise<Result<string>>
  /** C'è AnyDesk? */
  canHelp: () => Promise<Result<boolean>>
  remote: (start: boolean) => Promise<Result<Remote>>
  openAnyDeskPage: () => Promise<Result<void>>
  /** La versione installata. */
  version: () => Promise<Result<string>>
  openUpdatePage: () => Promise<Result<void>>
  /** Aggiorna subito e riapre Posta (su Mac apre la pagina); false: è già l'ultima. */
  updateNow: () => Promise<Result<boolean>>
  /** Con una mail iniziata Posta non si aggiorna. */
  writing: (on: boolean) => Promise<Result<void>>
  /** Tornano la funzione per smettere di ascoltare. */
  onNews: (listen: () => void) => () => void
  onOpen: (listen: (mail: Mail) => void) => () => void
  onUpdate: (listen: (version: string) => void) => () => void
  /** Quanto si è scaricato della versione nuova, in percentuale. */
  onProgress: (listen: (percent: number) => void) => () => void
  setName: (name: string) => Promise<Result<string>>
  disconnect: (email: string) => Promise<Result<AccountInfo[]>>
  /** view: in Archivio null tutto, '' senza etichetta, o un'etichetta; in Ricevute la scheda o null. */
  /** Da chiamare prima di rileggere, quando lo chiede chi usa l'app. */
  refresh: () => Promise<Result<void>>
  saved: (email: string, folder: Folder, view: string | null) => Promise<Result<Mail[]>>
  list: (email: string, folder: Folder, view: string | null) => Promise<Result<Mail[]>>
  move: (moves: Move[]) => Promise<Result<void>>
  mark: (ids: string[], folder: Folder, unread: boolean) => Promise<Result<void>>
  /** Quante da leggere in ogni scheda. */
  unread: (email: string) => Promise<Result<Record<Tab, number>>>
  categories: (email: string) => Promise<Result<string[]>>
  createCategory: (email: string, name: string) => Promise<Result<string[]>>
  renameCategory: (email: string, id: string, name: string) => Promise<Result<string[]>>
  deleteCategory: (email: string, id: string) => Promise<Result<string[]>>
  search: (email: string, query: string) => Promise<Result<Mail[]>>
  /** unread: risultava da leggere, quindi va segnata letta. */
  read: (id: string, unread: boolean) => Promise<Result<string>>
  keepFile: (id: string, data: ArrayBuffer) => Promise<Result<void>>
  /** null: non c'è più niente da ricordare. */
  saveDraft: (draft: SavedDraft | null) => Promise<Result<void>>
  /** Come saveDraft, ma aspetta: serve mentre la finestra si chiude. */
  draftNow: (draft: SavedDraft) => boolean
  loadDraft: () => Promise<Result<{ draft: SavedDraft; files: Record<string, Uint8Array<ArrayBuffer>> } | null>>
  /** Torna un avviso, di solito vuoto. */
  send: (mail: Outgoing) => Promise<Result<string>>
  scanners: () => Promise<Result<Scanner[]>>
  /** Una pagina in JPEG. */
  scan: (id: string) => Promise<Result<Uint8Array>>
  stopScan: () => Promise<Result<void>>
  contacts: () => Promise<Result<Contact[]>>
  /** Immagine del mittente, vuota se non c'è. */
  avatar: (address: string) => Promise<Result<string>>
  /** Apre una pagina web nel browser. */
  openLink: (href: string) => Promise<Result<void>>
  /** Apre la pagina dove si crea la password per le app. */
  passwordPage: (kind: Kind) => Promise<Result<void>>
  /** Il contenuto di un allegato, per mostrarlo dentro Posta. */
  fileBytes: (id: string, part: string) => Promise<Result<Uint8Array<ArrayBuffer>>>
  /** Con il programma del computer: solo per i documenti che Posta non sa mostrare. */
  openFile: (id: string, part: string, name: string) => Promise<Result<void>>
  saveFile: (id: string, part: string, name: string) => Promise<Result<boolean>>
}

/** Ricevute senza le Reclam: Principale quando Social e Aggiornamenti non hanno un filtro loro. */
export const MAIN = 'main'

export const TAB_NAMES: Record<Tab, string> = {
  primary: 'Principale',
  promotions: 'Reclam',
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
