import { app } from 'electron'
import { createTransport } from 'nodemailer'
import { randomUUID } from 'node:crypto'
import { KIND_NAMES, type Kind, type Outgoing } from '../renderer/src/types'
import type { Account } from './account'

export interface Letter {
  to: string[]
  subject: string
  text: string
  files: { filename: string; content: Buffer }[]
  /** Per restare nella stessa conversazione quando si risponde. */
  thread: { messageId: string; references: string[] } | null
}

// Gmail accetta 25 MB già codificati: i documenti crescono di circa un terzo.
export const MAX_FILES = 18 * 1024 * 1024
export const TOO_BIG = 'I documenti sono troppo pesanti: insieme non devono superare 18 MB.'

function server(kind: Kind) {
  // Solo per la prova automatica, mai nell'app installata.
  const port = app.isPackaged ? 0 : Number(process.env['POSTA_TEST_SMTP'] ?? 0)
  return port
    ? { host: '127.0.0.1', port, secure: false, ignoreTLS: true }
    : { host: kind === 'yahoo' ? 'smtp.mail.yahoo.com' : 'smtp.gmail.com', port: 465, secure: true }
}

export function recipients(to: Outgoing['to']): string[] {
  const list = String(to).split(/[,;]/).map((a) => a.trim()).filter(Boolean)
  if (list.length === 0 || !list.every((a) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a)))
    throw new Error('Controlla l’indirizzo: deve essere come nome@esempio.it')
  return list
}

/** keepSent mette la copia in "Inviate" dove il servizio non lo fa da solo. Torna un avviso, di solito vuoto. */
export async function send(account: Account, letter: Letter, keepSent: (messageId: string, raw: Buffer) => Promise<void>): Promise<string> {
  const name = KIND_NAMES[account.kind]
  const messageId = `<${randomUUID()}@${account.email.split('@')[1]}>`
  const mail = {
    messageId,
    date: new Date(),
    from: account.name ? { name: account.name, address: account.email } : account.email,
    to: letter.to,
    subject: letter.subject,
    text: letter.text,
    attachments: letter.files,
    ...(letter.thread && {
      inReplyTo: letter.thread.messageId,
      references: [...letter.thread.references, letter.thread.messageId]
    })
  }
  let note = ''
  const transport = createTransport({
    ...server(account.kind),
    auth: { user: account.email, pass: account.password },
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 120_000
  })
  try {
    try {
      await transport.verify()
    } catch (error) {
      if ((error as { code?: string }).code === 'EAUTH')
        throw new Error(`La mail non è partita: ${name} non accetta più la password. In Impostazioni togli la casella e aggiungila di nuovo.`)
      throw new Error('La mail non è partita. Controlla che internet funzioni e riprova.')
    }
    let rejected: unknown[]
    try {
      const info = await transport.sendMail(mail)
      rejected = info.rejected ?? []
    } catch (error) {
      const e = error as { code?: string; responseCode?: number; command?: string }
      if (e.code === 'EENVELOPE' && e.command === 'RCPT TO')
        throw new Error(`La mail non è partita: ${name} dice che l’indirizzo non va bene.`)
      if (e.responseCode) throw new Error(`La mail non è partita: ${name} l’ha rifiutata. Riprova più tardi.`)
      // Linea caduta a metà: potrebbe essere arrivata. Meglio controllare che spedirla due volte.
      throw new Error('Non so se la mail è partita. Prima di riprovare guarda in Inviate.')
    }
    try {
      const copy = await createTransport({ streamTransport: true, buffer: true }).sendMail(mail)
      await keepSent(messageId, copy.message as Buffer)
    } catch {
      note = 'Mail inviata, ma la copia in Inviate non è riuscita.'
    }
    if (rejected.length > 0)
      throw new Error(`La mail è partita, ma non per: ${rejected.map(String).join(', ')}. Non rimandarla agli altri.`)
  } finally {
    transport.close()
  }
  return note
}
