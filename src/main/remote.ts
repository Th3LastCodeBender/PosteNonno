import { app } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Remote } from '../renderer/src/types'

// Aiuto a distanza con AnyDesk, installato a parte. Posta legge solo numero e stato: chi si collega lo decide AnyDesk,
// e qui non si salvano né password né permessi.

export const ANYDESK_PAGE = 'https://anydesk.com/download'

interface Program {
  path: string
  before: string[]
  env: NodeJS.ProcessEnv
}

function program(): Program | null {
  // Solo per la prova automatica, mai nell'app installata.
  const fake = app.isPackaged ? undefined : process.env['POSTA_TEST_ANYDESK']
  if (fake !== undefined)
    return existsSync(fake) ? { path: process.execPath, before: [fake], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } } : null
  const places =
    process.platform === 'win32'
      ? [process.env['ProgramFiles(x86)'], process.env['ProgramFiles']].flatMap((dir) => (dir ? [join(dir, 'AnyDesk', 'AnyDesk.exe')] : []))
      : ['/Applications/AnyDesk.app/Contents/MacOS/AnyDesk']
  const path = places.find((p) => existsSync(p))
  return path ? { path, before: [], env: process.env } : null
}

function ask(p: Program, command: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(p.path, [...p.before, command], { env: p.env, timeout: 8000, windowsHide: true }, (error, out) =>
      resolve(error ? '' : out.replace(/\0/g, '').trim())
    )
  })
}

export const canHelp = (): boolean => program() !== null

/** start: se AnyDesk non è collegato lo si apre. */
export async function remote(start: boolean): Promise<Remote> {
  const p = program()
  if (!p) throw new Error('AnyDesk non è installato.')
  const [id, status] = await Promise.all([ask(p, '--get-id'), ask(p, '--get-status')])
  const online = status.toLowerCase() === 'online'
  if (start && !online) {
    const child = spawn(p.path, p.before, { env: p.env, detached: true, stdio: 'ignore' })
    child.on('error', () => undefined)
    child.unref()
  }
  return { id: /^\d{6,}$/.test(id) && Number(id) > 0 ? id : '', online }
}
