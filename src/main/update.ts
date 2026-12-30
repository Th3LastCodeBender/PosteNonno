import { app, net, shell } from 'electron'
import { autoUpdater } from 'electron-updater'

// Le versioni nuove sono quelle pubblicate su GitHub. Su Windows si scaricano da sole e si installano
// con un clic. Su Mac servirebbe la firma di Apple: lì si apre solo la pagina da cui scaricarle.

const PAGE = 'https://github.com/Th3LastCodeBender/PosteNonno/releases/latest'
const LATEST = 'https://api.github.com/repos/Th3LastCodeBender/PosteNonno/releases/latest'
const EVERY = 6 * 60 * 60_000
let ready = ''

export const readyVersion = (): string => ready

const newer = (a: string, b: string): boolean => a.localeCompare(b, 'en', { numeric: true }) > 0

export function watchUpdates(onReady: (version: string) => void): void {
  // Solo per la prova automatica, mai nell'app installata.
  const test = app.isPackaged ? '' : (process.env['POSTA_TEST_UPDATE'] ?? '')
  if (!app.isPackaged && !test) return
  const tell = (version: string) => {
    ready = version
    onReady(version)
  }
  let check: () => Promise<unknown>
  if (process.platform === 'win32') {
    autoUpdater.logger = null
    if (test) {
      autoUpdater.forceDevUpdateConfig = true
      autoUpdater.autoInstallOnAppQuit = false
      autoUpdater.updateConfigPath = test
    }
    autoUpdater.on('error', () => undefined)
    autoUpdater.on('update-downloaded', ({ version }) => tell(version))
    check = () => autoUpdater.checkForUpdates()
  } else {
    check = async () => {
      const answer = await net.fetch(LATEST, { credentials: 'omit' })
      if (!answer.ok) return
      const version = String(((await answer.json()) as { tag_name?: unknown }).tag_name).replace(/^v/, '')
      if (/^\d+\.\d+\.\d+$/.test(version) && newer(version, app.getVersion())) tell(version)
    }
  }
  const run = () => void check().catch(() => undefined)
  // Prima la posta, poi gli aggiornamenti.
  setTimeout(run, test ? 0 : 20_000)
  setInterval(run, EVERY)
}

export async function installUpdate(): Promise<void> {
  if (!ready) return
  if (process.platform === 'win32') autoUpdater.quitAndInstall(true, true)
  else await shell.openExternal(PAGE)
}
