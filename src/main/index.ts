import { app, BrowserWindow, dialog } from 'electron'
import { join } from 'node:path'
import { setupIpc } from './ipc'
import { setupMenu } from './menu'

let win: BrowserWindow | null = null

function createWindow(): void {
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
    win?.maximize()
    win?.show()
  })
  win.on('closed', () => {
    win = null
  })

  // C'è una mail iniziata: prima di chiudere si chiede.
  win.webContents.on('will-prevent-unload', (event) => {
    if (!win) return
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      title: 'Posta',
      message: 'Vuoi buttare questa mail?',
      detail: 'Quello che hai scritto andrà perso.',
      buttons: ['Continua a scrivere', 'Butta via e chiudi'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    if (choice === 1) event.preventDefault()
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
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  void app.whenReady().then(() => {
    app.setAppUserModelId('it.posta.app')
    setupMenu(app.isPackaged)
    setupIpc()
    createWindow()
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
