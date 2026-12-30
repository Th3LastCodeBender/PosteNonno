import { app, BrowserWindow, dialog, ipcMain, powerMonitor, shell } from 'electron'
import { createWriteStream, mkdtempSync, rmSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { FOLDER_NAMES, type Folder } from '../renderer/src/types'
import { forgetAccount, loadAccount, saveAccount } from './account'
import * as gmail from './gmail'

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

function parseId(value: unknown): [Folder, number] {
  const [folder, uid] = String(value).split(':')
  if (!/^\d+$/.test(uid ?? '')) throw new Error('Mail sconosciuta.')
  return [folderOf(folder), Number(uid)]
}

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
  const [folder, uid] = parseId(id)
  try {
    await gmail.download(folder, uid, parsePart(part), (content: Readable) => pipeline(content, createWriteStream(path)))
  } catch (error) {
    await rm(path, { force: true })
    throw error
  }
  // Come fanno i browser: Windows sa che il file viene da internet e lo apre con prudenza.
  if (process.platform === 'win32')
    await writeFile(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => undefined)
}

export function setupIpc(): void {
  gmail.use(loadAccount())
  powerMonitor.on('resume', gmail.drop)
  app.on('quit', () => {
    try {
      if (temp) rmSync(temp, { recursive: true, force: true })
    } catch {
      // Un documento ancora aperto resta nella cartella temporanea.
    }
  })

  handle('account', () => loadAccount()?.email ?? null)
  handle('connect', async (email, password) => {
    const login = { email: String(email).trim(), password: String(password).replace(/\s/g, '') }
    await gmail.check(login)
    saveAccount(login)
    gmail.use(login)
    return login.email
  })
  handle('disconnect', () => {
    forgetAccount()
    gmail.use(null)
  })
  handle('list', (folder) => gmail.list(folderOf(folder)))
  handle('search', (query) => gmail.search(String(query).slice(0, 200)))
  handle('read', (id) => gmail.read(...parseId(id)))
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
