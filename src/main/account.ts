import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Kind } from '../renderer/src/types'

export interface Account {
  kind: Kind
  email: string
  password: string
  /** Nome che vede chi riceve. */
  name: string
}

const file = () => join(app.getPath('userData'), 'casella.bin')

/** Le password sono cifrate dal sistema: le legge solo questo utente su questo computer. */
export function saveAccounts(accounts: Account[]): void {
  if (accounts.length === 0) {
    rmSync(file(), { force: true })
    return
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Questo computer non riesce a proteggere la password.')
  writeFileSync(file(), safeStorage.encryptString(JSON.stringify(accounts)))
}

export function loadAccounts(): Account[] {
  if (!existsSync(file())) return []
  try {
    const saved = JSON.parse(safeStorage.decryptString(readFileSync(file()))) as Partial<Account> | Partial<Account>[]
    // Fino alla versione con una casella sola c'era un solo account, sempre Gmail.
    return (Array.isArray(saved) ? saved : [saved]).map((a) => ({
      kind: a.kind ?? 'gmail',
      email: (a.email ?? '').toLowerCase(),
      password: a.password ?? '',
      name: a.name ?? ''
    }))
  } catch {
    return []
  }
}
