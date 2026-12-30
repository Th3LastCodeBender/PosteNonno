import { app } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Options } from '../renderer/src/types'

const file = () => join(app.getPath('userData'), 'impostazioni.json')
let options: Options | null = null

export function loadOptions(): Options {
  if (options) return options
  let saved: Partial<Options> = {}
  try {
    saved = JSON.parse(readFileSync(file(), 'utf8')) as Partial<Options>
  } catch {
    // Prima volta, o file rovinato: valgono quelle di partenza.
  }
  options = { notify: saved.notify !== false, stay: saved.stay === true }
  return options
}

/** Parola con cui il sistema apre Posta all'accensione: parte senza mostrare la finestra. */
export const HIDDEN = '--nascosta'

export function saveOptions(next: Options): Options {
  options = { notify: next.notify === true, stay: next.stay === true }
  writeFileSync(file(), JSON.stringify(options))
  // In sviluppo registrerebbe Electron, non Posta.
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: options.stay, args: [HIDDEN] })
  return options
}
