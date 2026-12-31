import { app, BrowserWindow, dialog, Menu, nativeImage, Tray } from 'electron'
import { join } from 'node:path'
import { setupIpc } from './ipc'
import { setupMenu } from './menu'
import { HIDDEN, loadOptions } from './settings'
import { justUpdated, readyVersion, updateHidden } from './update'
import icon from '../../build/icon.png?asset'

let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let writing = false
let updating: NodeJS.Timeout | null = null
/** Appena ripartita da un aggiornamento: se non è riuscito, non si riprova finché non la apre qualcuno. */
let tried = false
// Il tempo di finire quello che si stava facendo, o di riaprire la finestra chiusa per sbaglio.
const CALM = app.isPackaged ? 30_000 : 500

/** Versione nuova pronta e finestra nascosta: è il momento buono, se non c'è una mail iniziata. */
function updateIfHidden(): void {
  if (updating) clearTimeout(updating)
  updating = setTimeout(() => {
    updating = null
    if (!tried && tray && win && !win.isVisible() && !writing && readyVersion()) updateHidden()
  }, CALM)
}

/** "Sempre pronta": un'icona vicino all'orologio, perché la finestra può essere chiusa. Su Mac c'è il Dock. */
function updateTray(): void {
  const wanted = loadOptions().stay && process.platform !== 'darwin'
  if (!wanted) {
    tray?.destroy()
    tray = null
  } else if (!tray) {
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 32, height: 32, quality: 'best' }))
    tray.setToolTip('Posta')
    tray.on('click', show)
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Apri Posta', click: show },
        { label: 'Spegni Posta', click: () => app.quit() }
      ])
    )
  }
}

function show(): void {
  tried = false
  if (!win) return createWindow()
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.maximize()
  win.show()
  win.focus()
}

function createWindow(hidden = false): void {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: 'Posta',
    backgroundColor: '#f6f4ee',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  win.once('ready-to-show', () => {
    if (hidden) return
    win?.maximize()
    win?.show()
  })
  // La finestra sparisce ma Posta resta accesa: anche una mail iniziata resta dov'è.
  win.on('close', (event) => {
    if (quitting || !tray) return
    event.preventDefault()
    win?.hide()
    updateIfHidden()
  })
  win.on('query-session-end', () => {
    quitting = true
  })
  win.on('closed', () => {
    win = null
  })

  // La mail iniziata si ritrova riaprendo. Si chiede solo a metà di un invio o di una scansione.
  win.webContents.on('will-prevent-unload', (event) => {
    if (!win) return
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      title: 'Posta',
      message: 'Vuoi chiudere Posta?',
      detail: 'Non ha ancora finito.',
      buttons: ['Aspetta', 'Chiudi lo stesso'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    if (choice === 1) event.preventDefault()
    else quitting = false
  })

  // Le mail non devono mai poter aprire finestre o portare l'app su un altro sito.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

// Un doppio clic di troppo sull'icona riporta avanti la finestra già aperta.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    show()
  })

  app.on('before-quit', () => {
    quitting = true
  })

  void app.whenReady().then(() => {
    // Windows mostra gli avvisi solo a nome di un programma che conosce.
    app.setAppUserModelId(app.isPackaged ? 'it.posta.app' : process.execPath)
    setupMenu(app.isPackaged)
    setupIpc({
      show,
      tell: (event, value) => win?.webContents.send(event, value),
      options: updateTray,
      writing: (on) => (writing = on),
      updateReady: updateIfHidden
    })
    updateTray()
    tried = justUpdated()
    const alone = tried || process.argv.includes(HIDDEN)
    createWindow(tray !== null && alone)
    // Mac: clic sull'icona nel Dock dopo aver chiuso la finestra.
    app.on('activate', () => {
      if (!win) createWindow()
    })
  })

  // Su Mac l'app resta aperta anche senza finestre, come tutte le altre.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
