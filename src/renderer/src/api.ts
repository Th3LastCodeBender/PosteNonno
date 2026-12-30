import type { Draft, Outgoing, PostaApi, Result } from './types'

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

export async function call<T>(request: Promise<Result<T>>): Promise<T> {
  const result = await request
  if (!result.ok) throw new Error(result.error)
  return result.value
}
