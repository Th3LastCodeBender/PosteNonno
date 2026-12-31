import { app } from 'electron'
import { readdirSync } from 'node:fs'
import type { SavedDraft } from '../renderer/src/types'
import { readSecret, removeSecret, writeSecret } from './secret'

// La mail che si sta scrivendo: chiudendo Posta, o se si spegne il computer, si ritrova dov'era.
// I documenti stanno in file a parte, così non si riscrivono a ogni lettera.

const FILE = 'bozza.bin'
const MAX_FILE = 18 * 1024 * 1024
const nameOf = (id: string): string => {
  if (!/^[\da-f-]{36}$/.test(id)) throw new Error('Documento sconosciuto.')
  return `bozza-${id}.bin`
}

export function keepFile(id: string, data: ArrayBuffer): void {
  // Troppo grande per essere spedito: inutile tenerlo.
  if (data.byteLength <= MAX_FILE) writeSecret(nameOf(id), Buffer.from(data).toString('base64'))
}

export function saveDraft(draft: SavedDraft | null): void {
  if (draft) writeSecret(FILE, JSON.stringify(draft))
  else removeSecret(FILE)
  const used = new Set(draft?.attachments.flatMap((a) => (a.kept ? [nameOf(a.kept)] : [])))
  for (const name of readdirSync(app.getPath('userData')))
    if (/^bozza-[\da-f-]{36}\.bin(\.nuova)?$/.test(name) && !used.has(name)) removeSecret(name)
}

export function loadDraft(): { draft: SavedDraft; files: Record<string, Uint8Array> } | null {
  try {
    const draft = JSON.parse(readSecret(FILE) ?? 'null') as SavedDraft | null
    if (!draft || !Array.isArray(draft.attachments)) return null
    const files: Record<string, Uint8Array> = {}
    for (const { kept } of draft.attachments) {
      const data = kept ? readSecret(nameOf(kept)) : null
      if (kept && data !== null) files[kept] = Buffer.from(data, 'base64')
    }
    return { draft, files }
  } catch {
    return null
  }
}
