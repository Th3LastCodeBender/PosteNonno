// uso: npm run test:scanner -- <electron> <cartella app>
// Un finto scanner eSCL: quello vero non si muove.
const { _electron } = require('playwright-core')
const assert = require('node:assert')
const fs = require('node:fs'), http = require('node:http'), path = require('node:path'), os = require('node:os')

let jpeg = Buffer.alloc(0), jobs = 0, asked = 0, state = 'Idle', slow = false, open = false
const deleted = [], orders = []
const server = http.createServer((req, res) => {
  const xml = (s) => { res.setHeader('Content-Type', 'text/xml'); res.end(`<?xml version="1.0"?><scan:X xmlns:scan="a" xmlns:pwg="b">${s}</scan:X>`) }
  if (req.url === '/eSCL/ScannerCapabilities') return xml('<pwg:MakeAndModel>EPSON Finto</pwg:MakeAndModel>')
  if (req.url === '/eSCL/ScannerStatus') return xml(`<pwg:State>${open ? 'Processing' : state}</pwg:State>`)
  if (req.url === '/eSCL/ScanJobs' && req.method === 'POST') {
    let body = ''
    req.on('data', (d) => (body += d)); req.on('end', () => {
      orders.push(body); asked = 0
      // Un indirizzo diverso dal suo: l'app deve restare sullo scanner scelto.
      res.writeHead(201, { Location: `http://altrove.example/eSCL/ScanJobs/${++jobs}` }); res.end()
    })
    return
  }
  if (req.method === 'DELETE') { deleted.push(req.url); return res.end() }
  if (/NextDocument$/.test(req.url)) {
    if (asked > 1) { open = false; res.writeHead(404); return res.end() }
    if (slow || asked++ === 0) { res.writeHead(503); return res.end() }
    asked = 2; open = true
    res.setHeader('Content-Type', 'image/jpeg'); return res.end(jpeg)
  }
  res.writeHead(404); res.end()
})

;(async () => {
  const [bin, appDir] = process.argv.slice(2)
  const listen = (port) => new Promise((r) => server.listen(port, '127.0.0.1', r))
  const off = async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)) }
  await listen(0); const port = server.address().port; await off()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'posta-test-'))
  const app = await _electron.launch({ executablePath: bin, args: [appDir, `--user-data-dir=${dir}`], env: { ...process.env, POSTA_TEST_SCANNER: String(port) } })
  const p = await app.firstWindow()
  p.setDefaultTimeout(8000)
  const errors = []
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  p.on('pageerror', (e) => errors.push(String(e)))
  const shots = path.join(__dirname, 'schermate')
  fs.mkdirSync(shots, { recursive: true })
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const ok = (t) => console.log('ok', t)
  try {
    await btn('Come tolgo una pagina?').click(); await p.getByText('Premi qui per scrivere').waitFor(); await btn('Scrivi nuova email').click(); await p.getByText('Premi qui per scansionare').waitFor(); await p.getByLabel('Messaggio').fill('testo mio')
    jpeg = Buffer.from(await p.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 620; c.height = 877
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 620, 877); g.fillStyle = '#000'; g.font = '40px sans-serif'; g.fillText('Foglio di prova', 60, 100)
      return c.toDataURL('image/jpeg').split(',')[1]
    }), 'base64')
    await btn('Allega un documento da scansionare').click(); await p.getByText('Stampante non trovata').waitFor(); assert(await btn('Scansiona').isDisabled())
    await p.getByText('Aspetta 3 minuti').waitFor(); await p.screenshot({ path: path.join(shots, 'scanner-0-non-trovata.png') }); ok('stampante spenta: lo dice e non lascia scansionare')
    await listen(port); await p.getByText('Stampante collegata').waitFor(); assert.equal(await p.getByText('Stampante non trovata').count(), 0); ok('stampante accesa: la trova da sola')
    await p.getByText('Metti il foglio nella stampante').waitFor(); await btn('Scansiona').click()
    await p.getByAltText('Pagina 1').waitFor(); await p.getByText('Premi qui per togliere questa pagina').waitFor(); await p.screenshot({ path: path.join(shots, 'scanner-4-tutorial.png') }); await p.keyboard.press('Shift'); await p.locator('.guide').waitFor({ state: 'detached' }); ok('tutorial fino a togliere una pagina'); ok('scanner trovato, prima pagina')
    assert.match(orders[0], /<scan:XResolution>300</); assert.match(orders[0], /<pwg:InputSource>Platen</)
    await btn('Aggiungi una pagina').click(); await p.getByAltText('Pagina 2').waitFor()
    assert.equal(await p.evaluate(() => document.querySelector('.pages img').naturalWidth), 620)
    await p.screenshot({ path: path.join(shots, 'scanner-1-pagine.png') }); ok('seconda pagina con anteprima')
    const width = (s) => p.locator(s).first().evaluate((e) => e.getBoundingClientRect().width), small = await width('.pages img')
    await btn('Apri pagina 2 in grande').click(); await p.getByAltText('Foglio in grande').waitFor(); assert(small > 200 && await width('.sheet') > small * 1.5)
    await p.screenshot({ path: path.join(shots, 'scanner-2-grande.png') }); await p.locator('dialog').getByRole('button', { name: 'Indietro' }).click(); assert.equal(await p.locator('.pages li').count(), 2); ok('il foglio si apre in grande')
    await btn('Aggiungi una pagina').click(); await p.getByAltText('Pagina 3').waitFor(); await btn('Togli pagina 3').click()
    state = 'Processing'; await btn('Aggiungi una pagina').click(); await p.getByText('La stampante è occupata').waitFor({ timeout: 30000 }); ok('scanner occupato')
    await btn('Aggiungi una pagina').click(); await p.waitForTimeout(1500); state = 'Idle'; await p.getByAltText('Pagina 3').waitFor(); await btn('Togli pagina 3').click(); ok('aspetta che si liberi')
    slow = true; await btn('Aggiungi una pagina').click(); await p.getByText('Scansione in corso').waitFor(); await p.waitForTimeout(450); await p.screenshot({ path: path.join(shots, 'scanner-3-in-corso.png') }); await btn('Ferma').click(); await p.getByText('Scansione fermata').waitFor(); slow = false
    assert.equal(deleted.length, 1); assert.equal(await p.locator('.pages li').count(), 2); ok('fermata senza perdere le pagine')
    await btn('Annulla').click(); await btn('No, tienila').click(); assert.equal(await p.locator('.pages li').count(), 2); ok('chiede prima di buttare')
    await off(); await p.getByText('Stampante non trovata').waitFor({ timeout: 25000 }); assert(await btn('Aggiungi una pagina').isDisabled()); assert.equal(await p.locator('.pages li').count(), 2)
    await listen(port); await p.getByText('Stampante collegata').waitFor(); ok('stampante spenta a metà: se ne accorge, tiene le pagine e la ritrova')
    // Il PDF che finisce nella mail, letto dal file scelto dall'app.
    await p.evaluate(() => { const F = window.File; window.File = class extends F { constructor(...a) { super(...a); window.creato = this } } })
    await btn('Allega alla mail').click(); await p.getByText(/^Scansione .*\.pdf$/).waitFor()
    assert.equal(await p.getByLabel('Messaggio').inputValue(), 'testo mio')
    const pdf = Buffer.from(await p.evaluate(async () => { let s = ''; for (const b of new Uint8Array(await window.creato.arrayBuffer())) s += String.fromCharCode(b); return btoa(s) }), 'base64')
    fs.writeFileSync(path.join(shots, 'scanner.pdf'), pdf)
    const raw = pdf.toString('latin1'), start = Number(raw.match(/startxref\n(\d+)/)[1])
    assert(raw.startsWith('%PDF-1.4') && raw.slice(start).startsWith('xref')); assert.match(raw, /\/Count 2\//)
    raw.slice(start).split('\n').slice(3).filter((l) => l.endsWith(' n ')).forEach((l, i) => assert(raw.slice(Number(l.slice(0, 10))).startsWith(`${i + 1} 0 obj`)))
    assert.equal(raw.split(jpeg.toString('latin1')).length, 3); ok('PDF di due pagine allegato')
    await off()
    await btn('Allega un documento da scansionare').click(); await p.waitForTimeout(500); await btn('Annulla').click(); ok('chiusura durante la ricerca')
    assert.deepEqual(errors, []); console.log('TUTTO OK')
  } catch (e) {
    await p.screenshot({ path: path.join(shots, 'scanner-errore.png') }).catch(() => {})
    console.log('FALLITO', e.message, errors); process.exitCode = 1
  } finally { await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1 }).catch(() => {}); await app.close().catch(() => {}); server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
})()
