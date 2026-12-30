/** Misure e colori scritti nell'intestazione del JPEG. */
function jpegInfo(b: Uint8Array): { width: number; height: number; gray: boolean } {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let at = 2
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) throw new Error('Pagina non leggibile.')
    const marker = b[at + 1]!
    if (marker === 0xff) {
      at++
      continue
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7), gray: b[at + 9] === 1 }
    at += 2 + view.getUint16(at + 2)
  }
  throw new Error('Pagina non leggibile.')
}

/** Un PDF A4 con una scansione per pagina. I JPEG entrano così come sono, senza perdere qualità. */
export function pdfOf(pages: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const add = (...items: (string | Uint8Array)[]) => {
    for (const item of items) {
      const bytes = typeof item === 'string' ? text.encode(item) : item
      parts.push(bytes)
      length += bytes.length
    }
  }
  const object = (id: number, ...items: (string | Uint8Array)[]) => {
    offsets[id] = length
    add(`${id} 0 obj\n`, ...items, '\nendobj\n')
  }

  add('%PDF-1.4\n', new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  object(1, '<</Type/Catalog/Pages 2 0 R>>')
  object(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`)
  pages.forEach((jpeg, i) => {
    const id = 3 + i * 3
    const { width, height, gray } = jpegInfo(jpeg)
    const [w, h] = [595.28, 841.89]
    const scale = Math.min(w / width, h / height)
    const size = [width * scale, height * scale].map((n) => n.toFixed(2))
    const place = [(w - width * scale) / 2, (h - height * scale) / 2].map((n) => n.toFixed(2))
    const draw = `q ${size[0]} 0 0 ${size[1]} ${place[0]} ${place[1]} cm /P Do Q`
    object(id, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Resources<</XObject<</P ${id + 1} 0 R>>>>/Contents ${id + 2} 0 R>>`)
    object(
      id + 1,
      `<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/${gray ? 'DeviceGray' : 'DeviceRGB'}/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>\nstream\n`,
      jpeg,
      '\nendstream'
    )
    object(id + 2, `<</Length ${draw.length}>>\nstream\n${draw}\nendstream`)
  })
  const start = length
  const rows = offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)
  add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`, ...rows)
  add(`trailer\n<</Size ${offsets.length}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF\n`)

  const out = new Uint8Array(length)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
