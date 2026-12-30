import { useState } from 'react'
import { normalize } from '../format'
import type { Contact } from '../types'
import { Avatar } from './Avatar'

interface Props {
  value: string
  contacts: Contact[]
  invalid: boolean
  autoFocus: boolean
  onChange: (value: string) => void
}

const MAX = 6

/** Propone gli indirizzi già usati mentre si scrive, anche dopo una virgola. */
function suggest(value: string, contacts: Contact[]): Contact[] {
  const parts = value.split(/[,;]/)
  const text = normalize(parts.pop()!.trim())
  if (!text) return []
  const used = new Set(parts.map((p) => p.trim().toLowerCase()))
  const rank = (c: Contact) => {
    const name = normalize(c.name)
    if (name.split(/\s+/).some((w) => w.startsWith(text)) || name.startsWith(text) || c.address.startsWith(text)) return 0
    return name.includes(text) || c.address.includes(text) ? 1 : 2
  }
  return contacts
    .filter((c) => !used.has(c.address) && c.address !== text)
    .map((c) => ({ c, r: rank(c) }))
    .filter(({ r }) => r < 2)
    .sort((a, b) => a.r - b.r || b.c.score - a.c.score)
    .slice(0, MAX)
    .map(({ c }) => c)
}

export function Recipients({ value, contacts, invalid, autoFocus, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const list = open ? suggest(value, contacts) : []

  const choose = (contact: Contact) => {
    const cut = Math.max(value.lastIndexOf(','), value.lastIndexOf(';')) + 1
    onChange(`${value.slice(0, cut)}${cut > 0 ? ' ' : ''}${contact.address}`)
    setOpen(false)
  }

  return (
    <div className="recipients">
      <label>
        A chi
        <input
          autoFocus={autoFocus}
          autoComplete="off"
          role="combobox"
          aria-expanded={list.length > 0}
          aria-controls="indirizzi"
          aria-autocomplete="list"
          aria-activedescendant={list.length > 0 ? `indirizzo-${active}` : undefined}
          value={value}
          aria-invalid={invalid}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            onChange(e.target.value)
            setActive(0)
            setOpen(true)
          }}
          onKeyDown={(e) => {
            if (list.length === 0) return
            if (e.key === 'ArrowDown') setActive((active + 1) % list.length)
            else if (e.key === 'ArrowUp') setActive((active + list.length - 1) % list.length)
            else if (e.key === 'Enter') choose(list[active] ?? list[0]!)
            else if (e.key === 'Escape') setOpen(false)
            else return
            e.preventDefault()
          }}
        />
      </label>
      {list.length > 0 && (
        <ul id="indirizzi" role="listbox" aria-label="Indirizzi proposti">
          {list.map((c, i) => (
            <li
              key={c.address}
              id={`indirizzo-${i}`}
              role="option"
              aria-selected={i === active}
              // Prima che il campo perda il cursore.
              onMouseDown={(e) => {
                e.preventDefault()
                choose(c)
              }}
              onMouseMove={() => setActive(i)}
            >
              <Avatar name={c.name} address={c.address} />
              <span>
                <strong>{c.name || c.address}</strong>
                {c.name && <small>{c.address}</small>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
