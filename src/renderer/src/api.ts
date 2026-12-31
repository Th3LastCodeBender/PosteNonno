import type { Draft, Outgoing, PostaApi, Result, SavedDraft } from './types'

declare global {
  interface Window {
    posta: PostaApi
  }
}

const MAX_FILES = 18 * 1024 * 1024

export const textOf = (d: Draft) => (d.quote ? `${d.body}\n\n${d.quote}` : d.body)

export async function outgoing(d: Draft): Promise<Outgoing> {
  if (d.attachments.reduce((sum, a) => sum + (a.file?.size ?? 0), 0) > MAX_FILES)
    throw new Error('I documenti sono troppo pesanti: insieme non devono superare 18 MB.')
  const files: Outgoing['files'] = []
  for (const { name, file, mailId, part } of d.attachments) {
    if (file) {
      const data = await file.arrayBuffer().catch(() => {
        throw new Error(`Non riesco più a leggere ${name}. Toglilo e allegalo di nuovo.`)
      })
      files.push({ name, data })
    } else if (mailId && part) files.push({ name, mailId, part })
    // Mai spedire in silenzio una mail senza un suo documento.
    else throw new Error(`Non trovo il documento ${name}. Toglilo e allegalo di nuovo.`)
  }
  return { from: d.from ?? '', to: d.to, subject: d.subject.trim(), text: textOf(d), replyId: d.replyId, files }
}

const kept = new WeakMap<File, string>()

const savable = (d: Draft): SavedDraft => ({
  ...d,
  attachments: d.attachments.map(({ file, ...rest }) => ({ ...rest, kept: file && kept.get(file) }))
})

/** Prima i documenti nuovi, poi il testo. Si ferma se intanto la mail è cambiata ancora. */
export async function saveDraft(d: Draft, current: () => boolean): Promise<void> {
  for (const { file } of d.attachments) {
    if (!file || kept.has(file)) continue
    const id = crypto.randomUUID()
    const data = await file.arrayBuffer()
    if (!current()) return
    await call(window.posta.keepFile(id, data))
    if (!current()) return
    kept.set(file, id)
  }
  if (current()) await call(window.posta.saveDraft(savable(d)))
}

export const saveDraftNow = (d: Draft): boolean => window.posta.draftNow(savable(d))

export async function loadDraft(): Promise<Draft | null> {
  const saved = await call(window.posta.loadDraft())
  if (!saved) return null
  const attachments = saved.draft.attachments.map(({ kept: id, ...rest }) => {
    const data = id && saved.files[id]
    // Senza il documento resta il nome: all'invio si chiede di allegarlo di nuovo.
    if (!id || !data) return rest
    const file = new File([data], rest.name)
    kept.set(file, id)
    return { ...rest, file }
  })
  return { ...saved.draft, attachments }
}

export async function call<T>(request: Promise<Result<T>>): Promise<T> {
  const result = await request
  if (!result.ok) throw new Error(result.error)
  return result.value
}
