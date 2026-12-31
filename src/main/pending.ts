import type { Folder, Move } from '../renderer/src/types'
import type { Mailbox } from './mailbox'
import { readSecret, removeSecret, writeSecret } from './secret'

// Quello che si fa sulle mail si scrive prima qui e poi si dice al servizio. Se manca internet, se il
// servizio chiede una pausa o se Posta viene chiusa subito, si riprende da dove si era rimasti.

type Work = { kind: 'move'; moves: Move[] } | { kind: 'mark'; gids: string[]; folder: Folder; unread: boolean }
type Step = Work & { tries: number }

const FILE = 'sospesi.bin'
const RETRY = 60_000
/** Se ogni volta cade la linea, prima o poi si lascia perdere: bloccherebbe tutto il resto. */
const MAX_TRIES = 5

let steps: Record<string, Step[]> | null = null
const running = new WeakMap<Mailbox, Promise<void>>()
const refused = new WeakMap<Step, unknown>()

function all(): Record<string, Step[]> {
  if (steps) return steps
  try {
    steps = JSON.parse(readSecret(FILE) ?? '{}') as Record<string, Step[]>
    // Nella 0.1.3 "letta" e "stella" si scrivevano in un altro modo: la prima si traduce, la seconda non c'è più.
    for (const [email, list] of Object.entries(steps))
      steps[email] = (list as (Step & { flag?: string; on?: boolean })[]).flatMap(({ flag, on, ...step }) =>
        flag === undefined ? [step as Step] : flag === 'unread' ? [{ ...step, unread: on === true } as Step] : []
      )
  } catch {
    steps = {}
  }
  return steps
}

function save(): void {
  for (const [email, list] of Object.entries(all())) if (list.length === 0) delete all()[email]
  if (Object.keys(all()).length === 0) removeSecret(FILE)
  else writeSecret(FILE, JSON.stringify(all()))
}

async function run(box: Mailbox): Promise<void> {
  const { email } = box.account
  for (;;) {
    const step = all()[email]?.[0]
    if (!step) return
    // Finché non ci si collega non è colpa dell'operazione.
    await box.check()
    try {
      if (step.kind === 'move') await box.move(step.moves)
      else await box.mark(step.gids, step.folder, step.unread)
    } catch (error) {
      if (!box.online && ++step.tries < MAX_TRIES) {
        save()
        throw Object.assign(new Error(), { code: 'NoConnection' })
      }
      refused.set(step, error)
    }
    const list = all()[email]
    if (list) all()[email] = list.filter((s) => s !== step)
    save()
  }
}

/** Manda al servizio quello che è rimasto indietro. Dà errore se per ora non si può. */
export function drain(box: Mailbox): Promise<void> {
  const now = running.get(box)
  if (now) return now
  if (!all()[box.account.email]?.length) return Promise.resolve()
  const work = run(box).finally(() => running.delete(box))
  running.set(box, work)
  return work
}

/** Torna quando è fatto, o quando si sa che si farà più tardi. Dà errore solo se il servizio rifiuta. */
export async function perform(box: Mailbox, work: Work): Promise<void> {
  const step: Step = { ...work, tries: 0 }
  ;(all()[box.account.email] ??= []).push(step)
  save()
  await drain(box).catch(() => undefined)
  if (refused.has(step)) throw refused.get(step)
}

export function forgetPending(email: string): void {
  delete all()[email]
  save()
}

/** Riprova da sola, anche se nessuno guarda l'elenco. */
export function watchPending(boxes: () => Mailbox[]): void {
  setInterval(() => boxes().forEach((b) => void drain(b).catch(() => undefined)), RETRY)
}
