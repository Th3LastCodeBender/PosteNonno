import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import { Icon } from './Icon'

interface Props {
  title: string
  children: ReactNode
  /** Si sposta trascinando il titolo, come una finestra. */
  movable?: boolean
  /** Quasi a tutta finestra, per i fogli scansionati. */
  wide?: boolean
  /** Sta lavorando: per ora non si chiude. */
  busy?: boolean
  onClose: () => void
}

export function Modal({ title, children, movable = false, wide = false, busy = false, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const handle = useRef<HTMLHeadingElement>(null)
  /** Quanto è spostata dal centro. */
  const moved = useRef({ x: 0, y: 0 })
  const grip = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    // La x viene prima di tutto, ma la tastiera deve partire dal contenuto.
    if (document.activeElement?.matches('.cross'))
      dialog.querySelector<HTMLElement>(':is(button, input, select, textarea):not(.cross, :disabled)')?.focus()
  }, [])

  /** Il titolo resta sempre raggiungibile, altrimenti non si potrebbe più riportarla indietro. */
  const moveTo = (x: number, y: number) => {
    const dialog = ref.current
    const title = handle.current
    if (!dialog || !title) return
    const box = dialog.getBoundingClientRect()
    const left = box.left - moved.current.x
    const top = box.top - moved.current.y
    const inside = Math.min(160, box.width)
    const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
    moved.current = {
      x: clamp(x, inside - box.width - left, innerWidth - inside - left),
      y: clamp(y, -top, Math.max(-top, innerHeight - title.offsetHeight - top))
    }
    dialog.style.translate = `${moved.current.x}px ${moved.current.y}px`
  }

  // Cambiando la finestra o la grandezza dei caratteri non deve finire fuori.
  useEffect(() => {
    if (!movable || !ref.current) return
    const keep = () => moveTo(moved.current.x, moved.current.y)
    const watch = new ResizeObserver(keep)
    watch.observe(ref.current)
    window.addEventListener('resize', keep)
    return () => {
      watch.disconnect()
      window.removeEventListener('resize', keep)
    }
  }, [movable])

  const drop = () => {
    grip.current = null
  }
  const drag = movable && {
    onPointerDown: (e: PointerEvent<HTMLHeadingElement>) => {
      if (e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      grip.current = { x: e.clientX - moved.current.x, y: e.clientY - moved.current.y }
    },
    onPointerMove: (e: PointerEvent<HTMLHeadingElement>) => {
      if (grip.current) moveTo(e.clientX - grip.current.x, e.clientY - grip.current.y)
    },
    onPointerUp: drop,
    onLostPointerCapture: drop
  }

  return (
    <dialog
      ref={ref}
      className={`modal${movable ? ' movable' : ''}${wide ? ' wide' : ''}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <h2 ref={handle} {...drag}>
        {title}
        {/* Premendo la x non si deve trascinare la finestra. */}
        <button className="cross" title="Chiudi" aria-label="Chiudi la finestra" disabled={busy} onPointerDown={(e) => e.stopPropagation()} onClick={onClose}>
          <Icon name="close" />
        </button>
      </h2>
      {children}
    </dialog>
  )
}
