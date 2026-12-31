import { app } from 'electron'
import { createSocket } from 'node:dgram'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import type { Scanner } from '../renderer/src/types'

// Scanner di rete con eSCL (AirScan): lo standard dei modelli recenti, senza driver, uguale su Windows e Mac.

interface Device {
  host: string
  port: number
  root: string
  name: string
}

const SERVICE = '_uscan._tcp.local'
const MAX_PAGE = 60 * 1024 * 1024
const DPI = 300
// A4 in trecentesimi di pollice, l'unità di eSCL.
const A4 = { width: 2480, height: 3508 }

const OFF = 'Stampante non trovata.'
const file = () => join(app.getPath('userData'), 'scanner.json')
let devices: Device[] = []
let current: AbortController | null = null

interface Answer {
  status: number
  location: string
  body: Buffer
}

function http(device: Device, method: string, path: string, body = '', signal?: AbortSignal, timeout = 10_000): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const headers = body ? { 'Content-Type': 'text/xml', 'Content-Length': Buffer.byteLength(body) } : {}
    const req = request({ host: device.host, port: device.port, method, path, headers, signal, agent: false }, (res) => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_PAGE) req.destroy(new Error('Pagina troppo grande.'))
        else chunks.push(chunk)
      })
      res.on('error', reject)
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, location: res.headers.location ?? '', body: Buffer.concat(chunks) })
      )
    })
    req.setTimeout(timeout, () => req.destroy(new Error('La stampante non risponde.')))
    req.on('error', reject)
    req.end(body)
  })
}

const valueOf = (xml: string, tag: string) => new RegExp(`<(?:\\w+:)?${tag}[^>]*>([^<]*)<`).exec(xml)?.[1]?.trim() ?? ''

async function alive(device: Device): Promise<Device | null> {
  try {
    const { status, body } = await http(device, 'GET', `${device.root}/ScannerCapabilities`, '', undefined, 4000)
    const name = valueOf(body.toString('utf8'), 'MakeAndModel')
    return status === 200 && name ? { ...device, name } : null
  } catch {
    return null
  }
}

function readName(b: Buffer, start: number): [string, number] {
  const parts: string[] = []
  let at = start
  let end = -1
  for (let i = 0; i < 64; i++) {
    const length = b.readUInt8(at)
    if (length === 0) return [parts.join('.'), end < 0 ? at + 1 : end]
    if ((length & 0xc0) === 0xc0) {
      if (end < 0) end = at + 2
      at = b.readUInt16BE(at) & 0x3fff
      continue
    }
    parts.push(b.toString('utf8', at + 1, at + 1 + length))
    at += length + 1
  }
  throw new Error('nome non valido')
}

function readAnswer(b: Buffer, host: string): Device | null {
  let at = 12
  for (let i = 0; i < b.readUInt16BE(4); i++) at = readName(b, at)[1] + 4
  const count = b.readUInt16BE(6) + b.readUInt16BE(8) + b.readUInt16BE(10)
  let port = 0
  let root = 'eSCL'
  for (let i = 0; i < count; i++) {
    const [name, end] = readName(b, at)
    const type = b.readUInt16BE(end)
    const data = end + 10
    const next = data + b.readUInt16BE(end + 8)
    if (name.endsWith(SERVICE) && type === 33) port = b.readUInt16BE(data + 4)
    if (name.endsWith(SERVICE) && type === 16)
      for (let p = data; p < next; p += b.readUInt8(p) + 1) {
        const text = b.toString('utf8', p + 1, p + 1 + b.readUInt8(p))
        if (/^rs=/i.test(text)) root = text.slice(3)
      }
    at = next
  }
  return port ? { host, port, root: `/${root.replace(/^\/+|\/+$/g, '')}`, name: '' } : null
}

/** Chiede in rete locale chi sa scansionare (mDNS), su ogni scheda di rete. */
function discover(): Promise<Device[]> {
  const labels = SERVICE.split('.').flatMap((l) => [Buffer.from([l.length]), Buffer.from(l)])
  const query = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, 12, 0x80, 1])])
  const found = new Map<string, Device>()
  const addresses = Object.values(networkInterfaces()).flatMap((list) =>
    (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address)
  )
  const sockets = addresses.map((address) => {
    const socket = createSocket('udp4')
    const ask = () => socket.send(query, 5353, '224.0.0.251', () => undefined)
    let timer: NodeJS.Timeout | undefined
    socket.on('error', () => undefined)
    socket.on('message', (message, from) => {
      try {
        const device = readAnswer(message, from.address)
        if (device) found.set(`${device.host}:${device.port}`, device)
      } catch {
        // Risposta illeggibile di un altro apparecchio.
      }
    })
    socket.bind(0, address, () => {
      try {
        socket.setMulticastInterface(address)
      } catch {
        // Scheda senza multicast.
      }
      ask()
      timer = setInterval(ask, 1000)
    })
    return () => {
      clearInterval(timer)
      socket.close()
    }
  })
  return new Promise((resolve) =>
    setTimeout(() => {
      sockets.forEach((close) => close())
      resolve([...found.values()])
    }, 4000)
  )
}

/** Solo per la prova automatica, mai nell'app installata. */
const testPort = () => (app.isPackaged ? 0 : Number(process.env['POSTA_TEST_SCANNER'] ?? 0))

function remembered(): Device | null {
  const port = testPort()
  if (port) return { host: '127.0.0.1', port, root: '/eSCL', name: '' }
  try {
    return existsSync(file()) ? (JSON.parse(readFileSync(file(), 'utf8')) as Device) : null
  } catch {
    return null
  }
}

/** Prima l'ultimo usato, che risponde subito; se non c'è, si cerca in rete. */
export async function scanners(): Promise<Scanner[]> {
  const last = remembered()
  const known = last && (await alive(last))
  // Nella prova non si cerca in rete: potrebbe rispondere una stampante vera.
  const near = known || testPort() ? [] : await discover()
  const list = known ? [known] : (await Promise.all(near.map(alive))).filter((d) => d !== null)
  // Quelle di prima restano valide: durante una scansione la stampante può non rispondere.
  if (list.length === 0) throw new Error(OFF)
  devices = list
  return devices.map((d) => ({ id: `${d.host}:${d.port}`, name: d.name }))
}

const settings = `<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm">
<pwg:Version>2.0</pwg:Version><scan:Intent>Document</scan:Intent>
<pwg:ScanRegions><pwg:ScanRegion><pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>
<pwg:XOffset>0</pwg:XOffset><pwg:YOffset>0</pwg:YOffset><pwg:Width>${A4.width}</pwg:Width><pwg:Height>${A4.height}</pwg:Height></pwg:ScanRegion></pwg:ScanRegions>
<pwg:InputSource>Platen</pwg:InputSource><scan:ColorMode>RGB24</scan:ColorMode>
<scan:XResolution>${DPI}</scan:XResolution><scan:YResolution>${DPI}</scan:YResolution>
<pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat><scan:DocumentFormatExt>image/jpeg</scan:DocumentFormatExt>
</scan:ScanSettings>`

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Dopo una pagina il carrello torna indietro: per qualche secondo lo scanner risulta occupato. */
async function free(device: Device, signal: AbortSignal): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const status = await http(device, 'GET', `${device.root}/ScannerStatus`, '', signal)
    if (valueOf(status.body.toString('utf8'), 'State') === 'Idle') return
    await wait(1000)
    signal.throwIfAborted()
  }
  throw new Error('La stampante è occupata. Aspetta che finisca e riprova.')
}

/** Una pagina dal vetro, in JPEG. */
export async function scan(id: string): Promise<Uint8Array> {
  const device = devices.find((d) => `${d.host}:${d.port}` === id)
  if (!device) throw new Error(OFF)
  if (current) throw new Error('La stampante sta già lavorando.')
  const stop = new AbortController()
  current = stop
  let job = ''
  try {
    await free(device, stop.signal)
    const created = await http(device, 'POST', `${device.root}/ScanJobs`, settings, stop.signal, 30_000)
    if (created.status !== 201 || !created.location) throw new Error('La stampante non è partita. Spegnila, riaccendila e riprova.')
    // Conta solo il percorso: l'indirizzo resta quello dello scanner scelto.
    job = new URL(created.location, `http://${device.host}`).pathname.replace(/\/$/, '')
    for (let i = 0; i < 60; i++) {
      const page = await http(device, 'GET', `${job}/NextDocument`, '', stop.signal, 120_000)
      if (page.status === 200) {
        if (page.body.readUInt16BE(0) !== 0xffd8) throw new Error('La scansione è arrivata rovinata. Riprova.')
        // Con la pagina consegnata il lavoro è chiuso: non c'è più niente da annullare.
        // L'Epson resta occupato finché non gli si chiede se c'è altro (e risponde 404).
        await http(device, 'GET', `${job}/NextDocument`, '', undefined, 5000).catch(() => undefined)
        job = ''
        writeFileSync(file(), JSON.stringify(device))
        return new Uint8Array(page.body)
      }
      // 503: si sta ancora scaldando.
      if (page.status !== 503) throw new Error('La scansione non è riuscita. Riprova.')
      await wait(1000)
      stop.signal.throwIfAborted()
    }
    throw new Error('La stampante ci mette troppo. Riprova.')
  } catch (error) {
    if (job) await http(device, 'DELETE', job).catch(() => undefined)
    if (stop.signal.aborted) throw new Error('Scansione fermata.')
    if ((error as { code?: string }).code) throw new Error('La stampante non risponde più.')
    throw error
  } finally {
    current = null
  }
}

export function stopScan(): void {
  current?.abort()
}
