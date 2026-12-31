import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

interface Step {
  /** Il pulsante da indicare. */
  target: string
  text: string
  /** Dove si deve essere: uscendo da lì il tutorial finisce. */
  within?: string
}

export interface Lesson {
  question: string
  steps: Step[]
}

const WRITE: Step = { target: '.write', text: 'Premi qui per scrivere una nuova email' }

export const LESSONS: Lesson[] = [
  { question: 'Come scrivo un’email?', steps: [WRITE] },
  {
    question: 'Come allego un documento?',
    steps: [WRITE, { target: '[data-guide=attach]', text: 'Premi qui per allegare un documento', within: '.compose' }]
  },
  {
    question: 'Come tolgo una pagina?',
    steps: [
      WRITE,
      { target: '[data-guide=scan]', text: 'Premi qui per scansionare un foglio', within: '.compose' },
      { target: '[data-guide=start-scan]', text: 'Metti il foglio nella stampante, poi premi qui', within: 'dialog' },
      { target: '[data-guide=remove-page]', text: 'Premi qui per togliere questa pagina', within: 'dialog' }
    ]
  },
  {
    question: 'Come vedo un allegato?',
    steps: [
      { target: '.row:has(.docs .icon)', text: 'Questa email ha un allegato: premi qui' },
      { target: '.reader .file .btn', text: 'Premi qui per vedere il documento', within: '.reader' }
    ]
  }
]

interface Spot {
  left: number
  top: number
  width: number
  height: number
}

/** Quanto può mancare il pulsante prima di lasciar perdere. */
const PATIENCE = 1500

/** Una freccia gigante verso il pulsante da premere. Qualsiasi altro clic o tasto la toglie. */
export function Guide({ steps, onEnd }: { steps: Step[]; onEnd: () => void }) {
  const [at, setAt] = useState(0)
  const [spot, setSpot] = useState<Spot | null>(null)
  const layer = useRef<HTMLDivElement>(null)
  const end = useRef(onEnd)
  end.current = onEnd
  const step = steps[at]!
  const visible = spot !== null

  useEffect(() => {
    let target: HTMLElement | null = null
    let lost = Date.now()
    const look = () => {
      const found = document.querySelector<HTMLElement>(step.target)
      if (!found || found.matches(':disabled') || found.getClientRects().length === 0) {
        target = null
        setSpot(null)
        const inside = step.within && document.querySelector(step.within)
        if (inside) lost = Date.now()
        else if (Date.now() - lost > PATIENCE) end.current()
        return
      }
      lost = Date.now()
      if (found !== target) found.scrollIntoView({ block: 'nearest' })
      target = found
      const { left, top, width, height } = found.getBoundingClientRect()
      setSpot((s) => (s && s.left === left && s.top === top && s.width === width && s.height === height ? s : { left, top, width, height }))
    }
    look()
    const timer = setInterval(look, 100)

    const onTarget = (e: Event) => target !== null && e.target instanceof Node && target.contains(e.target)
    const next = () => (at + 1 < steps.length ? (setSpot(null), setAt(at + 1)) : end.current())
    const down = (e: PointerEvent) => {
      if (!target || onTarget(e)) return
      // Il clic serve solo a togliere la freccia: non deve premere altro per sbaglio.
      // Vale per questo clic, anche se il computer è lento; dal prossimo tasto o clic non più.
      const done = new AbortController()
      const once = { once: true, capture: true, signal: done.signal }
      const swallow = (click: Event) => {
        click.preventDefault()
        click.stopImmediatePropagation()
        done.abort()
      }
      window.addEventListener('click', swallow, once)
      window.addEventListener('pointerdown', () => done.abort(), once)
      window.addEventListener('keydown', () => done.abort(), once)
      end.current()
    }
    const click = (e: MouseEvent) => {
      if (onTarget(e)) next()
    }
    const key = (e: KeyboardEvent) => {
      // Invio sul pulsante indicato vale come un clic.
      if (target && !(onTarget(e) && (e.key === 'Enter' || e.key === ' '))) end.current()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('click', click, true)
    window.addEventListener('keydown', key, true)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('click', click, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [at, step, steps])

  // Sopra a tutto, anche alla finestra della scansione.
  useLayoutEffect(() => {
    const el = layer.current
    if (!visible || !el) return
    el.showPopover()
    return () => {
      if (el.isConnected && el.matches(':popover-open')) el.hidePopover()
    }
  }, [visible, at])

  if (!spot) return null
  const below = spot.top + spot.height / 2 < innerHeight / 2
  const center = Math.min(innerWidth - 16, Math.max(16, spot.left + spot.width / 2))
  const place = below ? { top: spot.top + spot.height + 10, bottom: 0 } : { top: 0, bottom: innerHeight - spot.top + 10 }
  return (
    <div ref={layer} className="guide" popover="manual">
      <div className="guide-spot" style={{ left: spot.left - 6, top: spot.top - 6, width: spot.width + 12, height: spot.height + 12 }} />
      <div className={below ? 'guide-side' : 'guide-side above'} style={place}>
        <svg className="guide-arrow" viewBox="0 0 100 120" style={{ left: center }} aria-hidden="true">
          <path d="M50 5L95 55H68V115H32V55H5z" />
        </svg>
        <p className="guide-text" role="status" style={{ '--center': `${center}px` } as CSSProperties}>
          {step.text}
        </p>
      </div>
    </div>
  )
}
