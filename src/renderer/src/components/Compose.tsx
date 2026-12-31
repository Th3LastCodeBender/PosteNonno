import { useEffect, useRef, useState } from 'react'
import { call, saveDraft, saveDraftNow } from '../api'
import { fileSize } from '../format'
import type { AccountInfo, Contact, Draft } from '../types'
import { Icon } from './Icon'
import { Modal } from './Modal'
import { Recipients } from './Recipients'
import { Scan } from './Scan'

interface Props {
  initial: Draft
  /** Ritrovata riaprendo Posta. */
  restored: boolean
  contacts: Contact[]
  accounts: AccountInfo[]
  onClose: () => void
  onSend: (draft: Draft) => Promise<void>
}

export function Compose({ initial, restored, contacts, accounts, onClose, onSend }: Props) {
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState('')
  const [scanning, setScanning] = useState(false)
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState('')
  const [ask, setAsk] = useState<'discard' | 'no-file' | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }))

  const changed = restored || JSON.stringify(draft) !== JSON.stringify(initial)
  // Il numero cambia a ogni modifica: un salvataggio rimasto indietro si ferma.
  const turn = useRef(0)
  useEffect(() => {
    const mine = ++turn.current
    const timer = setTimeout(() => {
      const saving = changed ? saveDraft(draft, () => mine === turn.current) : call(window.posta.saveDraft(null))
      saving.catch(() => undefined)
    }, 300)
    return () => clearTimeout(timer)
  }, [draft, changed])
  // Spedita o buttata: non c'è più niente da ricordare.
  useEffect(
    () => () => {
      turn.current++
      void window.posta.saveDraft(null)
    },
    []
  )
  // Solo a metà di un invio o di una scansione, o se non si riesce a salvare, si chiede conferma (will-prevent-unload).
  useEffect(() => {
    if (!changed && !sending && !scanning) return
    const guard = (e: BeforeUnloadEvent) => {
      const saved = !changed || saveDraftNow(draft)
      if (!saved || sending || scanning) e.preventDefault()
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [draft, changed, sending, scanning])

  const close = () => (changed ? setAsk('discard') : onClose())

  const attach = (files: File[]) =>
    setDraft((d) => ({
      ...d,
      attachments: [...d.attachments, ...files.map((f) => ({ name: f.name, size: fileSize(f.size), file: f }))]
    }))

  const deliver = async () => {
    setAsk(null)
    setFailure('')
    setSending(true)
    try {
      await onSend(draft)
    } catch (e) {
      setFailure((e as Error).message)
      setSending(false)
    }
  }

  const send = () => {
    const people = draft.to.split(/[,;]/).map((a) => a.trim()).filter(Boolean)
    if (people.length === 0 || !people.every((a) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a))) {
      setError('Controlla l’indirizzo: deve essere come nome@esempio.it')
      return
    }
    if (/allegat|allego/i.test(draft.body) && draft.attachments.length === 0) setAsk('no-file')
    else void deliver()
  }

  return (
    <fieldset className="compose" disabled={sending}>
      <div className="toolbar">
        <button className="btn" onClick={close}>
          <Icon name="back" /> Indietro
        </button>
      </div>
      {accounts.length > 1 && (
        <label>
          Da
          <select aria-label="Da" value={draft.from} onChange={(e) => set({ from: e.target.value })}>
            {accounts.map((a) => (
              <option key={a.email}>{a.email}</option>
            ))}
          </select>
        </label>
      )}
      <Recipients
        value={draft.to}
        contacts={contacts}
        invalid={error !== ''}
        autoFocus={!initial.to}
        onChange={(to) => {
          set({ to })
          setError('')
        }}
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <label>
        Oggetto
        <input value={draft.subject} onChange={(e) => set({ subject: e.target.value })} />
      </label>
      <label>
        Messaggio
        <textarea
          autoFocus={initial.to !== ''}
          rows={9}
          value={draft.body}
          onChange={(e) => set({ body: e.target.value })}
        />
      </label>

      {draft.attachments.length > 0 && (
        <ul className="files" aria-label="Documenti allegati">
          {draft.attachments.map((file, i) => (
            <li className="file" key={i}>
              <Icon name="file" />
              <span className="file-name">
                <strong>{file.name}</strong>
                <small>{file.size}</small>
              </span>
              <button
                className="btn"
                aria-label={`Togli ${file.name}`}
                onClick={() => set({ attachments: draft.attachments.filter((_, n) => n !== i) })}
              >
                Togli
              </button>
            </li>
          ))}
        </ul>
      )}

      {failure && (
        <p className="error failure" role="alert">
          {failure}
        </p>
      )}
      <div className="answer">
        <button className="btn primary" onClick={send}>
          <Icon name="sent" /> {sending ? 'Invio in corso…' : 'Invia'}
        </button>
        <button className="btn" onClick={() => picker.current?.click()}>
          <Icon name="clip" /> Allega documento
        </button>
        <button className="btn" onClick={() => setScanning(true)}>
          <Icon name="scan" /> Scansiona documento
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            attach([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
      </div>

      {draft.quote && <blockquote>{draft.quote}</blockquote>}

      {scanning && (
        <Scan
          onClose={() => setScanning(false)}
          onDone={(file) => {
            attach([file])
            setScanning(false)
          }}
        />
      )}
      {ask === 'discard' && (
        <Modal title="Vuoi buttare questa mail?" onClose={() => setAsk(null)}>
          <p>Quello che hai scritto andrà perso.</p>
          <div className="modal-buttons">
            <button className="btn primary" onClick={() => setAsk(null)}>
              Continua a scrivere
            </button>
            <button className="btn danger" onClick={onClose}>
              Butta via
            </button>
          </div>
        </Modal>
      )}
      {ask === 'no-file' && (
        <Modal title="Manca il documento?" onClose={() => setAsk(null)}>
          <p>Nel messaggio parli di un allegato, ma non hai aggiunto nessun documento.</p>
          <div className="modal-buttons">
            <button className="btn primary" onClick={() => setAsk(null)}>
              Torna alla mail
            </button>
            <button className="btn" onClick={() => void deliver()}>
              Invia lo stesso
            </button>
          </div>
        </Modal>
      )}
    </fieldset>
  )
}
