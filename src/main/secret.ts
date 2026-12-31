import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Piccoli file cifrati dal sistema, come la password: li legge solo questo utente su questo computer.

const path = (name: string) => join(app.getPath('userData'), name)

export function writeSecret(name: string, text: string): void {
  // Prima un file a parte: se il computer si spegne a metà, quello buono resta.
  writeFileSync(`${path(name)}.nuova`, safeStorage.encryptString(text))
  renameSync(`${path(name)}.nuova`, path(name))
}

/** null se non c'è o è rovinato. */
export function readSecret(name: string): string | null {
  try {
    return existsSync(path(name)) ? safeStorage.decryptString(readFileSync(path(name))) : null
  } catch {
    return null
  }
}

export const removeSecret = (name: string): void => rmSync(path(name), { force: true })
