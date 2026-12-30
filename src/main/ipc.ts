import { app, BrowserWindow, dialog, ipcMain, powerMonitor, shell } from 'electron'
import { createWriteStream, mkdtempSync, rmSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { FOLDER_NAMES, type Contact, type Folder, type Move, type Outgoing, type Place } from '../renderer/src/types'
import { forgetAccount, loadAccount, saveAccount } from './account'
import { avatar } from './avatars'
import * as copy from './copy'
import * as gmail from './gmail'
import { scan, scanners, stopScan } from './scanner'
import { MAX_FILES, recipients, send, TOO_BIG, type Letter } from './send'

// Gli altri tipi (programmi, script) si possono solo salvare.
const CAN_OPEN = new Set(
  '.pdf .jpg .jpeg .png .gif .webp .heic .tif .tiff .txt .rtf .doc .docx .xls .xlsx .ppt .pptx .odt .ods .odp'.split(' ')
)
let temp = ''

function handle(name: string, work: (...args: unknown[]) => unknown): void {
  ipcMain.handle(name, async (_event, ...args: unknown[]) => {
    try {
      return { ok: true, value: await work(...args) }
    } catch (error) {
      return { ok: false, error: gmail.explain(error) }
    }
  })
}

function folderOf(value: unknown): Folder {
  if (typeof value !== 'string' || !Object.hasOwn(FOLDER_NAMES, value)) throw new Error('Cartella sconosciuta.')
  return value as Folder
}

/** L'id è "cartella:codice Gmail"; conta solo il codice, perché la mail può spostarsi. */
function gidOf(value: unknown): string {
  const gid = String(value).split(':')[1] ?? ''
  if (!/^\d{1,20}$/.test(gid)) throw new Error('Mail sconosciuta.')
  return gid
}

function placeOf(value: unknown): Place {
  const { folder, categoryIds } = value as Place
  if (!Array.isArray(categoryIds)) throw new Error('Etichetta sconosciuta.')
  return { folder: folderOf(folder), categoryIds: categoryIds.map(String) }
}

function several<T>(value: T[]): T[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 500) throw new Error('Troppe mail insieme.')
  return value
}

async function read(gid: string): Promise<string> {
  const saved = copy.local().bodies[gid]
  try {
    const body = await gmail.read(gid)
    copy.keepBody(gid, body)
    return body
  } catch (error) {
    if (saved !== undefined) return saved
    throw error
  }
}

async function categories(work: Promise<string[]>): Promise<string[]> {
  const list = await work
  copy.keep((c) => (c.categories = list))
  return list
}

const nameOf = (value: unknown) => String(value ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80)

function parsePart(value: unknown): string {
  if (typeof value !== 'string' || !/^\d+(\.\d+)*$/.test(value)) throw new Error('Documento sconosciuto.')
  return value
}

/** Il nome lo sceglie chi scrive la mail: via percorsi e caratteri vietati. */
function safeName(value: unknown): string {
  const name = String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '_')
    .slice(-120)
    .replace(/^[. ]+|[. ]+$/g, '')
  return name || 'Documento'
}

async function store(id: unknown, part: unknown, path: string): Promise<void> {
  try {
    await gmail.download(gidOf(id), parsePart(part), (content: Readable) => pipeline(content, createWriteStream(path)))
  } catch (error) {
    await rm(path, { force: true })
    throw error
  }
  // Come fanno i browser: Windows sa che il file viene da internet e lo apre con prudenza.
  if (process.platform === 'win32')
    await writeFile(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => undefined)
}

async function fileContent(file: Outgoing['files'][number]): Promise<Buffer> {
  if ('data' in file) return Buffer.from(file.data)
  // Mail inoltrata: il documento si riprende da Gmail.
  const chunks: Buffer[] = []
  await gmail.download(gidOf(file.mailId), parsePart(file.part), async (content) => {
    for await (const chunk of content) chunks.push(chunk as Buffer)
  })
  return Buffer.concat(chunks)
}

let reading: Promise<Contact[]> | null = null

/** Subito quelli già noti; una volta per avvio si rileggono da Gmail. */
async function contacts(): Promise<Contact[]> {
  const email = loadAccount()?.email
  reading ??= gmail
    .contacts()
    .then((list) => {
      // Nel frattempo la casella può essere stata scollegata.
      if (loadAccount()?.email === email) copy.keep((c) => (c.contacts = list))
      return list
    })
    .catch(() => {
      reading = null
      return copy.local().contacts
    })
  const saved = copy.local().contacts
  return saved.length > 0 ? saved : reading
}

async function sendMail(mail: Outgoing): Promise<void> {
  const account = loadAccount()
  if (!account) throw new Error('Nessuna casella collegata.')
  const to = recipients(mail.to)
  const files: Letter['files'] = []
  let total = 0
  for (const file of mail.files) {
    const content = await fileContent(file)
    total += content.length
    if (total > MAX_FILES) throw new Error(TOO_BIG)
    files.push({ filename: safeName(file.name), content })
  }
  // Se la mail originale non c'è più, la risposta parte lo stesso.
  const thread = mail.replyId ? await gmail.thread(gidOf(mail.replyId)).catch(() => null) : null
  await send(account, { to, subject: String(mail.subject), text: String(mail.text), files, thread })
  copy.keep((c) => {
    for (const address of to.map((a) => a.toLowerCase())) {
      const known = c.contacts.find((x) => x.address === address)
      if (known) known.score += 5
      else c.contacts.push({ name: '', address, score: 5 })
    }
  })
}

export function setupIpc(): void {
  gmail.use(loadAccount())
  powerMonitor.on('resume', gmail.drop)
  app.on('quit', () => {
    copy.flush()
    try {
      if (temp) rmSync(temp, { recursive: true, force: true })
    } catch {
      // Un documento ancora aperto resta nella cartella temporanea.
    }
  })

  handle('account', () => {
    const account = loadAccount()
    return account && { email: account.email, name: account.name ?? '' }
  })
  handle('setName', (name) => {
    const account = loadAccount()
    if (!account) throw new Error('Nessuna casella collegata.')
    saveAccount({ ...account, name: nameOf(name) })
    return nameOf(name)
  })
  handle('connect', async (email, password, name) => {
    const login = { email: String(email).trim(), password: String(password).replace(/\s/g, ''), name: nameOf(name) }
    await gmail.check(login)
    copy.forget()
    reading = null
    saveAccount(login)
    gmail.use(login)
    return { email: login.email, name: login.name }
  })
  handle('disconnect', () => {
    forgetAccount()
    copy.forget()
    reading = null
    gmail.use(null)
  })
  handle('saved', (folder, category) => copy.local().lists[`${folderOf(folder)}|${String(category)}`] ?? [])
  handle('list', async (folder, category) => {
    const list = await gmail.list(folderOf(folder), category === null ? null : String(category))
    copy.keep((c) => (c.lists[`${folderOf(folder)}|${String(category)}`] = list))
    return list
  })
  handle('move', (moves) =>
    gmail.move(several(moves as Move[]).map((m) => ({ id: gidOf(m.id), from: placeOf(m.from), to: placeOf(m.to) })))
  )
  handle('mark', (ids, folder, flag, on) =>
    gmail.mark(several(ids as string[]).map(gidOf), folderOf(folder), flag === 'starred' ? 'starred' : 'unread', on === true)
  )
  handle('unread', gmail.unread)
  handle('categories', () => categories(gmail.categories()).catch(() => copy.local().categories))
  handle('createCategory', (name) => categories(gmail.createCategory(String(name))))
  handle('renameCategory', (id, name) => categories(gmail.renameCategory(String(id), String(name))))
  handle('deleteCategory', (id) => categories(gmail.deleteCategory(String(id))))
  handle('search', (query) => gmail.search(String(query).slice(0, 200)))
  handle('read', (id) => read(gidOf(id)))
  handle('send', (mail) => sendMail(mail as Outgoing))
  handle('scanners', scanners)
  handle('scan', (id) => scan(String(id)))
  handle('stopScan', stopScan)
  handle('contacts', contacts)
  handle('avatar', (address) => avatar(String(address)))
  handle('google', () => shell.openExternal('https://myaccount.google.com/apppasswords'))

  handle('openFile', async (id, part, fileName) => {
    const name = safeName(fileName)
    if (!CAN_OPEN.has(extname(name).toLowerCase()))
      throw new Error('Per sicurezza questo tipo di documento non si apre da qui.')
    temp ||= mkdtempSync(join(app.getPath('temp'), 'posta-'))
    const path = join(mkdtempSync(join(temp, 'd-')), name)
    await store(id, part, path)
    const problem = await shell.openPath(path)
    if (problem) throw new Error('Su questo computer manca un programma per aprire il documento.')
  })
  handle('saveFile', async (id, part, fileName) => {
    const options = { defaultPath: join(app.getPath('downloads'), safeName(fileName)) }
    const win = BrowserWindow.getAllWindows()[0]
    const { canceled, filePath } = await (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options))
    if (canceled || !filePath) return false
    await store(id, part, filePath)
    return true
  })
}
