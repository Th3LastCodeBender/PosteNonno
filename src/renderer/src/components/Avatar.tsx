import { createContext, useContext, useEffect, useState } from 'react'
import { call } from '../api'

/** Le immagini si chiedono in rete solo con la posta vera e se non sono state spente. */
export const Images = createContext(false)

const COLORS = ['#2f6fa8', '#b4552d', '#3d8159', '#8a5aa3', '#8a6b12', '#b23a5e', '#2c7479', '#5c6067']
const known = new Map<string, string>()

export function Avatar({ name, address, safe = true }: { name: string; address: string; safe?: boolean }) {
  const on = useContext(Images) && safe && address !== ''
  const [image, setImage] = useState(known.get(address) ?? '')

  useEffect(() => {
    setImage(known.get(address) ?? '')
    if (!on || known.has(address)) return
    let gone = false
    call(window.posta.avatar(address))
      .then((found) => {
        known.set(address, found)
        if (!gone) setImage(found)
      })
      .catch(() => undefined)
    return () => {
      gone = true
    }
  }, [address, on])

  const letter = /[\p{L}\p{N}]/u.exec(name || address)?.[0]?.toUpperCase() ?? '?'
  const sum = [...(address || name)].reduce((n, ch) => (n * 31 + ch.codePointAt(0)!) % 9973, 7)
  return (
    <span className="avatar" aria-hidden="true" style={on && image ? undefined : { background: COLORS[sum % COLORS.length] }}>
      {on && image ? <img src={image} alt="" onError={() => setImage('')} /> : letter}
    </span>
  )
}
