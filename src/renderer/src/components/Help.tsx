import { useEffect, useState } from 'react'
import { call } from '../api'
import type { Remote } from '../types'
import { Modal } from './Modal'

const EVERY = 3000

export function Help({ onClose }: { onClose: () => void }) {
  const [remote, setRemote] = useState<Remote | null>(null)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async (start: boolean) => {
      const next = await call(window.posta.remote(start)).catch(() => ({ id: '', online: false }))
      if (stopped) return
      setRemote(next)
      timer = setTimeout(() => void look(false), EVERY)
    }
    void look(true)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])

  return (
    <Modal title="Fatti aiutare" onClose={onClose}>
      <ol className="steps">
        <li>Telefona a chi ti aiuta.</li>
        <li>Quando compare AnyDesk, premi Accetta.</li>
      </ol>
      {remote?.id && (
        <p className="helper-id">
          Il tuo numero <strong>{remote.id.replace(/\B(?=(\d{3})+$)/g, ' ')}</strong>
        </p>
      )}
      {remote && !remote.online && (
        <p className="error failure" role="alert">
          AnyDesk non è collegato. Controlla internet.
        </p>
      )}
      <p className="helper-warning">Accetta solo chi conosci. La banca non lo chiede mai.</p>
      <div className="modal-buttons">
        <button className="btn primary" onClick={onClose}>
          Chiudi
        </button>
      </div>
    </Modal>
  )
}
