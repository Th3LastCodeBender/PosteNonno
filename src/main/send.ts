import { app } from 'electron'
import { createTransport } from 'nodemailer'
import type { Outgoing } from '../renderer/src/types'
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

function server() {
  // Solo per la prova automatica, mai nell'app installata.
  const port = app.isPackaged ? 0 : Number(process.env['POSTA_TEST_SMTP'] ?? 0)
  return port
    ? { host: '127.0.0.1', port, secure: false, ignoreTLS: true }
    : { host: 'smtp.gmail.com', port: 465, secure: true }
}

export function recipients(to: Outgoing['to']): string[] {
  const list = String(to).split(/[,;]/).map((a) => a.trim()).filter(Boolean)
  if (list.length === 0 || !list.every((a) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a)))
    throw new Error('Controlla l’indirizzo: deve essere come nome@esempio.it')
  return list
}

/** Gmail mette da solo la copia in "Inviate". */
export async function send(account: Account, letter: Letter): Promise<void> {
  const transport = createTransport({
    ...server(),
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
        throw new Error('La mail non è partita: Gmail non accetta più la password. Scollega la casella e ricollegala.')
      throw new Error('La mail non è partita. Controlla che internet funzioni e riprova.')
    }
    let rejected: unknown[]
    try {
      const info = await transport.sendMail({
        from: account.name ? { name: account.name, address: account.email } : account.email,
        to: letter.to,
        subject: letter.subject,
        text: letter.text,
        attachments: letter.files,
        ...(letter.thread && {
          inReplyTo: letter.thread.messageId,
          references: [...letter.thread.references, letter.thread.messageId]
        })
      })
      rejected = info.rejected ?? []
    } catch (error) {
      const e = error as { code?: string; responseCode?: number; command?: string }
      if (e.code === 'EENVELOPE' && e.command === 'RCPT TO')
        throw new Error('La mail non è partita: Gmail dice che l’indirizzo non va bene.')
      if (e.responseCode) throw new Error('La mail non è partita: Gmail l’ha rifiutata. Riprova più tardi.')
      // Linea caduta a metà: potrebbe essere arrivata. Meglio controllare che spedirla due volte.
      throw new Error('Non so se la mail è partita. Prima di riprovare guarda in Inviate.')
    }
    if (rejected.length > 0)
      throw new Error(`La mail è partita, ma non per: ${rejected.map(String).join(', ')}. Non rimandarla agli altri.`)
  } finally {
    transport.close()
  }
}
