import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Account {
  email: string
  password: string
  /** Nome che vede chi riceve. */
  name?: string
}

const file = () => join(app.getPath('userData'), 'casella.bin')

/** La password è cifrata dal sistema: la legge solo questo utente su questo computer. */
export function saveAccount(account: Account): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Questo computer non riesce a proteggere la password.')
  writeFileSync(file(), safeStorage.encryptString(JSON.stringify(account)))
}

export function loadAccount(): Account | null {
  if (!existsSync(file())) return null
  try {
    return JSON.parse(safeStorage.decryptString(readFileSync(file()))) as Account
  } catch {
    return null
  }
}

export function forgetAccount(): void {
  rmSync(file(), { force: true })
}
