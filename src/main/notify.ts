import { app, Notification } from 'electron'
import type { Mail } from '../renderer/src/types'
import type { Mailbox } from './mailbox'
import { loadOptions } from './settings'

// Il controllo sta qui e non nella finestra: funziona da ogni schermata e anche a finestra chiusa.

const EVERY = 60_000
const MANY = 3
// Senza un riferimento, il clic su un avviso vecchio andrebbe perso.
const shown = new Set<Notification>()

function show(title: string, body: string, onClick: () => void): void {
  const note = new Notification({ title, body })
  shown.add(note)
  const [oldest] = shown
  if (shown.size > 20 && oldest) shown.delete(oldest)
  note.on('click', () => {
    shown.delete(note)
    onClick()
  })
  note.show()
}

/** onNews: è arrivato qualcosa; onOpen: clic su un avviso, con la mail se era una sola. */
export function watch(boxes: () => Mailbox[], onNews: () => void, onOpen: (mail: Mail | null) => void): void {
  const check = async () => {
    // Una casella che non risponde non ferma le altre; ci pensa già l'elenco a dirlo.
    const results = await Promise.allSettled(boxes().map((b) => b.news()))
    const mails = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    if (mails.length === 0) return
    onNews()
    if (!loadOptions().notify || !Notification.isSupported()) return
    if (mails.length > MANY) show(`${mails.length} mail nuove`, [...new Set(mails.map((m) => m.from))].join(', '), () => onOpen(null))
    else for (const mail of mails) show(`Mail da ${mail.from}`, mail.subject, () => onOpen(mail))
  }
  // Solo per la prova automatica, mai nell'app installata.
  const every = (app.isPackaged ? 0 : Number(process.env['POSTA_TEST_EVERY'] ?? 0)) || EVERY
  const next = () => setTimeout(() => void check().catch(() => undefined).finally(next), every)
  void check().catch(() => undefined).finally(next)
}
