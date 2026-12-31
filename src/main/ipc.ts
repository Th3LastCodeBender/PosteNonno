import { app, BrowserWindow, dialog, ipcMain, nativeTheme, powerMonitor, shell } from 'electron'
import { createWriteStream, mkdtempSync, rmSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { FOLDER_NAMES, type Options, type AccountInfo, type Contact, type Folder, type Kind, type Move, type Outgoing, type Place, type SavedDraft } from '../renderer/src/types'
import { loadAccounts, saveAccounts, type Account } from './account'
import { avatar } from './avatars'
import * as copy from './copy'
import { keepFile, loadDraft, saveDraft } from './draft'
import { Gmail } from './gmail'
import { explain, type Mailbox } from './mailbox'
import { watch } from './notify'
import { drain, forgetPending, perform, watchPending } from './pending'
import { safeLink } from '../renderer/src/links'
import { ANYDESK_PAGE, canHelp, remote } from './remote'
import { scan, scanners, stopScan } from './scanner'
import { MAX_FILES, recipients, send, TOO_BIG, type Letter } from './send'
import { loadOptions, saveOptions } from './settings'
import { openUpdatePage, readyVersion, updateNow, watchUpdates } from './update'
import { Yahoo } from './yahoo'

/** Quello che la finestra deve saper fare per il resto del programma. */
export interface Screen {
  show: () => void
  tell: (event: string, value?: unknown) => void
  /** Impostazioni cambiate. */
  options: () => void
  /** C'è una mail iniziata. */
  writing: (on: boolean) => void
  updateReady: () => void
}

// Gli altri tipi (programmi, script) si possono solo salvare.
const CAN_OPEN = new Set(
  '.pdf .jpg .jpeg .png .gif .webp .heic .tif .tiff .txt .rtf .doc .docx .xls .xlsx .ppt .pptx .odt .ods .odp'.split(' ')
)
const PASSWORD_PAGES: Record<Kind, string> = {
  gmail: 'https://myaccount.google.com/apppasswords',
  yahoo: 'https://login.yahoo.com/account/security'
}
const CONTACTS_EVERY = 24 * 60 * 60_000
let temp = ''
const boxes = new Map<string, Mailbox>()

const boxFor = (account: Account): Mailbox => (account.kind === 'yahoo' ? new Yahoo(account) : new Gmail(account))
/** Da qui in poi quello che la casella sa resta anche a computer spento. */
function remember(box: Mailbox): void {
  const { email } = box.account
  box.memory = {
    get: () => copy.box(email),
    change: (work) => {
      // Se nel frattempo è stata scollegata, non deve restarne traccia.
      if (boxes.get(email) === box) copy.keepBox(email, work)
    }
  }
}

const infos = (): AccountInfo[] => [...boxes.values()].map(({ account: { kind, email, name } }) => ({ kind, email, name }))
const kindOf = (value: unknown): Kind => (value === 'yahoo' ? 'yahoo' : 'gmail')

/** Gli errori tecnici diventano frasi che dicono di quale servizio si parla. */
async function ask<T>(box: Mailbox, work: (box: Mailbox) => Promise<T>): Promise<T> {
  try {
    return await work(box)
  } catch (error) {
    throw new Error(explain(error, box.name))
  }
}

function boxOf(email: unknown): Mailbox {
  const box = boxes.get(String(email))
  if (!box) throw new Error('Questa casella non è collegata.')
  return box
}

function handle(name: string, work: (...args: unknown[]) => unknown): void {
  ipcMain.handle(name, async (_event, ...args: unknown[]) => {
    try {
      return { ok: true, value: await work(...args) }
    } catch (error) {
      return { ok: false, error: explain(error) }
    }
  })
}

function folderOf(value: unknown): Folder {
  if (typeof value !== 'string' || !Object.hasOwn(FOLDER_NAMES, value)) throw new Error('Cartella sconosciuta.')
  return value as Folder
}

/** L'id è "cartella:casella/codice"; la cartella non conta, perché la mail può spostarsi. */
function mailOf(value: unknown): { box: Mailbox; gid: string } {
  const [, email, gid] = /^[a-z]+:(.+)\/([\w-]{1,255})$/.exec(String(value)) ?? []
  if (!gid) throw new Error('Mail sconosciuta.')
  return { box: boxOf(email), gid }
}

/** Le caselle lavorano insieme; ognuna riceve solo le sue mail. */
async function split<T>(list: T[], id: (item: T) => unknown, work: (box: Mailbox, items: { gid: string; item: T }[]) => Promise<void>) {
  const groups = new Map<Mailbox, { gid: string; item: T }[]>()
  for (const item of several(list)) {
    const { box, gid } = mailOf(id(item))
    groups.set(box, [...(groups.get(box) ?? []), { gid, item }])
  }
  const results = await Promise.allSettled([...groups].map(([box, items]) => ask(box, (b) => work(b, items))))
  const bad = results.find((r) => r.status === 'rejected')
  if (bad) throw bad.reason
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

async function read(id: unknown, unread: unknown): Promise<string> {
  const { box, gid } = mailOf(id)
  const { email } = box.account
  const saved = copy.bodyOf(email, gid)
  copy.markedInCopy(email, gid, { unread: false })
  // Il testo di una mail non cambia mai: se c'è già, al servizio si dice solo che è stata letta.
  // Quelli vecchi, senza link, si rileggono una volta se c'è collegamento.
  if (saved && !(saved.old && box.online)) {
    if (unread === true) void perform(box, { kind: 'mark', gids: [gid], folder: folderOf(String(id).split(':')[0]), unread: false }).catch(() => undefined)
    return saved.body
  }
  const body = await ask(box, (b) => b.read(gid)).catch((error: unknown) => {
    if (saved) return null
    throw error
  })
  if (body === null) return saved!.body
  copy.keepBody(email, gid, body)
  return body
}

async function categories(box: Mailbox, work: (box: Mailbox) => Promise<string[]>): Promise<string[]> {
  const list = await ask(box, work)
  copy.keepBox(box.account.email, (c) => (c.categories = list))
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
  const { box, gid } = mailOf(id)
  try {
    await ask(box, (b) => b.download(gid, parsePart(part), (content: Readable) => pipeline(content, createWriteStream(path))))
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
  // Mail inoltrata: il documento si riprende dalla sua casella.
  const { box, gid } = mailOf(file.mailId)
  const part = parsePart(file.part)
  const chunks: Buffer[] = []
  await ask(box, (b) =>
    b.download(gid, part, async (content) => {
      for await (const chunk of content) chunks.push(chunk as Buffer)
    })
  )
  return Buffer.concat(chunks)
}

let reading: Promise<Contact[]> | null = null

async function readContacts(): Promise<Contact[]> {
  const used = [...boxes.values()]
  const results = await Promise.allSettled(used.map((b) => b.contacts()))
  if (results.every((r) => r.status === 'rejected')) throw new Error('Indirizzi non disponibili.')
  const all = new Map<string, Contact>()
  for (const c of results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))) {
    if (boxes.has(c.address)) continue
    const old = all.get(c.address)
    all.set(c.address, old ? { ...old, name: old.name || c.name, score: old.score + c.score } : c)
  }
  const list = [...all.values()].sort((a, b) => b.score - a.score).slice(0, 2000)
  // Nel frattempo una casella può essere stata aggiunta o tolta.
  if (used.length === boxes.size && used.every((b) => boxes.get(b.account.email) === b)) copy.keep((c) => {
      c.contacts = list
      // Se una casella non ha risposto si riprova al prossimo avvio.
      c.contactsAt = results.every((r) => r.status === 'fulfilled') ? Date.now() : 0
    })
  return list
}

/** Subito quelli già noti; una volta al giorno si rileggono dalle caselle. */
async function contacts(): Promise<Contact[]> {
  if (Date.now() - copy.local().contactsAt < CONTACTS_EVERY) return copy.local().contacts
  reading ??= readContacts().catch(() => {
    reading = null
    return copy.local().contacts
  })
  const saved = copy.local().contacts
  return saved.length > 0 ? saved : reading
}

async function sendMail(mail: Outgoing): Promise<string> {
  const box = boxOf(mail.from)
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
  const original = mail.replyId ? mailOf(mail.replyId) : null
  const thread = original ? await original.box.thread(original.gid).catch(() => null) : null
  const letter = { to, subject: String(mail.subject), text: String(mail.text), files, thread }
  const note = await send(box.account, letter, (messageId, raw) => box.keepSent(messageId, raw))
  copy.keep((c) => {
    for (const address of to.map((a) => a.toLowerCase())) {
      const known = c.contacts.find((x) => x.address === address)
      if (known) known.score += 5
      else if (!boxes.has(address)) c.contacts.push({ name: '', address, score: 5 })
    }
  })
  return note
}

export function setupIpc(screen: Screen): void {
  for (const account of loadAccounts()) {
    const box = boxFor(account)
    boxes.set(account.email, box)
    remember(box)
  }
  powerMonitor.on('resume', () => boxes.forEach((b) => b.drop()))
  app.on('quit', () => {
    copy.flush()
    try {
      if (temp) rmSync(temp, { recursive: true, force: true })
    } catch {
      // Un documento ancora aperto resta nella cartella temporanea.
    }
  })

  watchPending(() => [...boxes.values()])
  watch(
    () => [...boxes.values()],
    () => screen.tell('news'),
    (mail) => {
      screen.show()
      if (mail) screen.tell('open', mail)
    }
  )
  // Su Windows fa tutto da sola: niente da leggere e niente da premere.
  const byHand = process.platform !== 'win32'
  watchUpdates(
    (version) => (byHand ? screen.tell('update', version) : screen.updateReady()),
    (percent) => screen.tell('progress', percent)
  )
  let writing = false
  handle('writing', (on) => {
    writing = on === true
    screen.writing(writing)
  })
  handle('updateNow', () => updateNow(() => !writing))
  handle('options', loadOptions)
  handle('setDark', (dark) => {
    nativeTheme.themeSource = dark === true ? 'dark' : 'light'
  })
  handle('setOptions', (next) => {
    const saved = saveOptions(next as Options)
    screen.options()
    return saved
  })
  handle('readyVersion', () => (byHand ? readyVersion() : ''))
  handle('canHelp', canHelp)
  handle('remote', (start) => remote(start === true))
  handle('openAnyDeskPage', () => shell.openExternal(ANYDESK_PAGE))
  handle('version', () => app.getVersion())
  handle('openUpdatePage', openUpdatePage)

  const save = () => saveAccounts([...boxes.values()].map((b) => b.account))
  handle('accounts', infos)
  handle('setName', (name) => {
    for (const { account } of boxes.values()) account.name = nameOf(name)
    save()
    return nameOf(name)
  })
  handle('connect', async (kind, address, password, name) => {
    const email = String(address).trim().toLowerCase()
    const box = boxFor({ kind: kindOf(kind), email, password: String(password).replace(/\s/g, ''), name: nameOf(name) })
    try {
      await ask(box, (b) => b.check())
      const old = boxes.get(email)
      boxes.set(email, box)
      try {
        save()
      } catch (error) {
        if (old) boxes.set(email, old)
        else boxes.delete(email)
        throw error
      }
      old?.close()
      remember(box)
      box.memory.change((b) => (b.pause = undefined))
      copy.keep((c) => (c.contactsAt = 0))
    } catch (error) {
      box.close()
      throw error
    }
    reading = null
    return infos()
  })
  handle('disconnect', (email) => {
    const box = boxOf(email)
    boxes.delete(box.account.email)
    box.close()
    forgetPending(box.account.email)
    save()
    reading = null
    if (boxes.size === 0) copy.forget()
    else copy.forgetBox(box.account.email)
    return infos()
  })
  handle('refresh', () => boxes.forEach((b) => b.refresh()))
  handle('saved', (email, folder, view) => copy.box(boxOf(email).account.email).lists[`${folderOf(folder)}|${String(view)}`] ?? [])
  handle('list', async (email, folder, view) => {
    const box = boxOf(email)
    const list = await ask(box, async (b) => {
      // Prima le operazioni rimaste indietro, se no le mail tornerebbero dov'erano.
      await drain(b)
      return b.list(folderOf(folder), view === null ? null : String(view))
    })
    // Se nel frattempo è stata scollegata, non deve restarne traccia.
    if (boxes.get(box.account.email) === box)
      copy.keepBox(box.account.email, (c) => (c.lists[`${folderOf(folder)}|${String(view)}`] = list))
    return list
  })
  handle('move', (moves) =>
    split(moves as Move[], (m) => m.id, async (box, items) => {
      const list = items.map(({ gid, item }) => ({ id: gid, from: placeOf(item.from), to: placeOf(item.to) }))
      for (const { id, to } of list) copy.movedInCopy(box.account.email, id, to)
      try {
        await perform(box, { kind: 'move', moves: list })
      } catch (error) {
        for (const { id, from } of list) copy.movedInCopy(box.account.email, id, from)
        throw error
      }
    })
  )
  handle('mark', (ids, folder, unread) =>
    split(ids as string[], (id) => id, async (box, items) => {
      const note = (value: boolean) => items.forEach(({ gid }) => copy.markedInCopy(box.account.email, gid, { unread: value }))
      note(unread === true)
      try {
        await perform(box, { kind: 'mark', gids: items.map((i) => i.gid), folder: folderOf(folder), unread: unread === true })
      } catch (error) {
        note(unread !== true)
        throw error
      }
    })
  )
  handle('unread', (email) => ask(boxOf(email), (b) => b.unread()))
  handle('categories', (email) => {
    const box = boxOf(email)
    return categories(box, (b) => b.categories()).catch(() => copy.box(box.account.email).categories)
  })
  handle('createCategory', (email, name) => categories(boxOf(email), (b) => b.createCategory(String(name))))
  handle('renameCategory', (email, id, name) => categories(boxOf(email), (b) => b.renameCategory(String(id), String(name))))
  handle('deleteCategory', (email, id) => categories(boxOf(email), (b) => b.deleteCategory(String(id))))
  handle('search', (email, query) => ask(boxOf(email), async (b) => {
      await drain(b)
      return b.search(String(query).slice(0, 200))
    }))
  handle('read', read)
  handle('keepFile', (id, data) => keepFile(String(id), data as ArrayBuffer))
  handle('saveDraft', (draft) => saveDraft(draft as SavedDraft | null))
  handle('loadDraft', loadDraft)
  // Mentre la finestra si chiude: la pagina aspetta che sia scritta.
  ipcMain.on('draftNow', (event, draft) => {
    try {
      saveDraft(draft as SavedDraft)
      event.returnValue = true
    } catch {
      event.returnValue = false
    }
  })
  handle('send', (mail) => sendMail(mail as Outgoing))
  handle('scanners', scanners)
  handle('scan', (id) => scan(String(id)))
  handle('stopScan', stopScan)
  handle('contacts', contacts)
  handle('avatar', (address) => avatar(String(address)))
  handle('openLink', async (href) => {
    const url = safeLink(String(href))
    if (!url || url.protocol === 'mailto:') throw new Error('Questo link non si può aprire.')
    await shell.openExternal(url.href)
  })
  handle('passwordPage', (kind) => shell.openExternal(PASSWORD_PAGES[kindOf(kind)]))

  handle('fileBytes', (id, part) => fileContent({ name: '', mailId: String(id), part: parsePart(part) }))
  handle('openFile', async (id, part, fileName) => {
    const name = safeName(fileName)
    if (!CAN_OPEN.has(extname(name).toLowerCase()))
      throw new Error('Per sicurezza non si apre da qui.')
    temp ||= mkdtempSync(join(app.getPath('temp'), 'posta-'))
    const path = join(mkdtempSync(join(temp, 'd-')), name)
    await store(id, part, path)
    const problem = await shell.openPath(path)
    if (problem) throw new Error('Manca un programma per aprirlo.')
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
