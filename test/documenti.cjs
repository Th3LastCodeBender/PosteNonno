// uso: npm run test:documenti -- <electron> <cartella app>
// Gli allegati si aprono dentro Posta. Come quarto argomento, una cartella di documenti veri da aprire tutti.
const { _electron } = require('playwright-core')
const JSZip = require('jszip'), XLSX = require('xlsx')
const assert = require('node:assert'), crypto = require('node:crypto')
const fs = require('node:fs'), net = require('node:net'), os = require('node:os'), path = require('node:path')
const { MAILS, serve } = require('./finto-gmail.cjs')

function rc4(key, data) {
  const s = [...Array(256).keys()], out = Buffer.alloc(data.length)
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]] }
  for (let n = 0, i = 0, j = 0; n < data.length; n++) { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; out[n] = data[n] ^ s[(s[i] + s[j]) & 255] }
  return out
}

/** Una pagina per colore, con una scritta; con la password è cifrato a 40 bit. */
function pdf(colors, password) {
  const id = Buffer.alloc(16, 7), md5 = (...b) => crypto.createHash('md5').update(Buffer.concat(b)).digest()
  const PAD = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex')
  let key = null, extra = ''
  if (password) {
    const padded = Buffer.concat([Buffer.from(password), PAD]).subarray(0, 32), O = rc4(md5(padded).subarray(0, 5), padded)
    key = md5(padded, O, Buffer.from([0xfc, 0xff, 0xff, 0xff]), id).subarray(0, 5)
    extra = `/Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <${O.toString('hex')}> /U <${rc4(key, PAD).toString('hex')}> >>`
  }
  const stream = (n, text) => {
    const data = key ? rc4(md5(key, Buffer.from([n & 255, n >> 8, 0, 0, 0])).subarray(0, 10), Buffer.from(text)) : Buffer.from(text)
    return Buffer.concat([Buffer.from(`<< /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream')])
  }
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${colors.length} /Kids [${colors.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  colors.forEach((c, i) => objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, stream(5 + i * 2, `${c} rg 0 0 595 421 re f 0 g BT /F 40 Tf 60 700 Td (Pagina ${i + 1}) Tj ET`)))
  let out = Buffer.from('%PDF-1.4\n')
  const at = objects.map((o, i) => { const start = out.length; out = Buffer.concat([out, Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(o), Buffer.from('\nendobj\n')]); return start })
  return Buffer.concat([out, Buffer.from(`xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${at.length + 1} /Root 1 0 R /ID [<${id.toString('hex')}> <${id.toString('hex')}>] ${extra} >>\nstartxref\n${out.length}\n%%EOF`)])
}

function docx() {
  const zip = new JSZip(), W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', R = 'http://schemas.openxmlformats.org'
  zip.file('[Content_Types].xml', `<Types xmlns="${R}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`)
  zip.file('_rels/.rels', `<Relationships xmlns="${R}/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`)
  zip.file('word/_rels/document.xml.rels', `<Relationships xmlns="${R}/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument/2006/relationships/hyperlink" Target="https://trappola.example/" TargetMode="External"/></Relationships>`)
  zip.file('word/document.xml', `<w:document ${W} xmlns:r="${R}/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>Lettera del Comune</w:t></w:r></w:p><w:p><w:hyperlink r:id="rId1"><w:r><w:t>Premi il link</w:t></w:r></w:hyperlink></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}

/** Due fogli in vista e uno nascosto, con soldi, date, caselle unite e una riga nascosta. */
function excel(bookType) {
  const a = XLSX.utils.aoa_to_sheet([['Spese di casa'], ['Luce', 1234.5, 46386], ['Segreta'], ['<b>Gas</b>', 0.25, 46386]])
  a['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }]; a['!rows'] = [{}, {}, { hidden: true }]
  a.B2.z = '#,##0.00'; a.C2.z = 'm/d/yy'; a.B4.z = '0%'; a.C4.z = 'd mmmm yyyy'
  return XLSX.write({ SheetNames: ['Casa', 'Auto', 'Nascosto'], Sheets: { Casa: a, Auto: XLSX.utils.aoa_to_sheet([['Bollo', true]]), Nascosto: XLSX.utils.aoa_to_sheet([['x']]) }, Workbook: { Sheets: [{}, {}, { Hidden: 1 }] } }, { type: 'buffer', bookType })
}

;(async () => {
  const [bin, appDir, realDir] = process.argv.slice(2)
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const files = {
    'Modulo.pdf': pdf(['1 0 0', '0 0 1']), 'Segreto.pdf': pdf(['0 1 0'], 'gatto'), 'Rotto.pdf': Buffer.from('%PDF-1.4 niente'), 'Foto.PNG': PNG,
    'Lettera.docx': await docx(), 'Vecchio.txt': Buffer.from('Perch\xe9 no <b>x</b>', 'latin1'), 'Conti.xlsx': excel('xlsx'), 'Vecchi conti.XLS': excel('biff8'), 'Lista.csv': Buffer.from('Perch\xe9;1,5\nx;=1+1\n', 'latin1'), 'Rotto.xlsx': Buffer.from('PK\x03\x04 niente'), 'Grande.xlsx': XLSX.write({ SheetNames: ['G'], Sheets: { G: XLSX.utils.aoa_to_sheet(Array.from({ length: 5000 }, (_, i) => [i, 'riga'])) } }, { type: 'buffer', bookType: 'xlsx' }), 'Mostra.pptx': Buffer.from('PK'), 'gioco.exe': Buffer.from('MZ')
  }
  const real = realDir ? fs.readdirSync(realDir) : []
  for (const name of real) files[name] = fs.readFileSync(path.join(realDir, name))
  const names = Object.keys(files), mail = MAILS[3]
  mail.body = `(("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "8BIT" 30 1 NIL NIL NIL)${names.map((n) => `("APPLICATION" "OCTET-STREAM" ("NAME" "${n}") NIL NIL "BASE64" ${files[n].toString('base64').length} NIL ("ATTACHMENT" ("FILENAME" "${n}")) NIL)`).join('')} "MIXED" NIL NIL NIL)`
  mail.parts = { 1: 'Ecco i documenti' }
  mail.files = true
  names.forEach((n, i) => (mail.parts[i + 2] = files[n].toString('base64')))
  const socks = new Set(), server = net.createServer((x) => { socks.add(x); serve(x) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'posta-test-')), shots = path.join(__dirname, 'schermate')
  fs.mkdirSync(shots, { recursive: true })
  const app = await _electron.launch({ executablePath: bin, args: [appDir, `--user-data-dir=${dir}`], env: { ...process.env, POSTA_TEST_IMAGES: 'http://127.0.0.1:9', POSTA_TEST_IMAP: String(server.address().port) } })
  const p = await app.firstWindow(), errors = []
  p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/ERR_CONNECTION/.test(m.text()) && errors.push(m.text()))
  const ok = (t) => console.log('ok', t), btn = (name) => p.getByRole('button', { name, exact: true })
  const shot = (n) => p.screenshot({ path: path.join(shots, `documenti-${n}.png`) })
  const back = async () => { await p.locator('dialog').getByRole('button', { name: 'Indietro', exact: true }).click(); assert.equal(await p.locator('dialog').count(), 0) }
  /** Il colore di un punto della pagina, in proporzione. */
  const color = (n, x, y) => p.locator('.viewer canvas').nth(n).evaluate((c, [x, y]) => [...c.getContext('2d').getImageData(c.width * x, c.height * y, 1, 1).data].slice(0, 3).join(), [x, y])
  const outside = () => app.evaluate(() => globalThis.aperti)
  try {
    await btn('Impostazioni').click(); await btn('Collega la posta').click(); await p.getByLabel('Indirizzo Gmail').fill('io@gmail.example'); await p.getByLabel('Password per le app').fill('abcdefghijklmnop'); await btn('Collega').click()
    await p.locator('.list .row').first().click(); await p.getByText('Ecco i documenti').waitFor()
    await app.evaluate(({ shell }) => { globalThis.aperti = []; shell.openPath = async (f) => { globalThis.aperti.push(f); return '' }; shell.openExternal = async (u) => { globalThis.aperti.push(u) } })
    await p.evaluate(() => { window.stampe = 0; window.print = () => { window.stampe++ } })

    await btn('Apri Modulo.pdf').click(); await p.locator('.viewer canvas').nth(1).waitFor(); await shot('1-pdf')
    assert.equal(await color(0, 0.5, 0.9), '255,0,0'); assert.equal(await color(1, 0.5, 0.9), '0,0,255'); assert.equal(await color(0, 0.5, 0.4), '255,255,255')
    const dark = await p.locator('.viewer canvas').first().evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height / 2).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 90) n++; return n })
    assert(dark > 300, 'la scritta non si vede'); ok('pdf dentro Posta, due pagine con il testo')
    const width = () => p.locator('.viewer .sheet').first().evaluate((e) => e.clientWidth), normal = await width()
    await btn('Più grande').click(); await p.waitForFunction((w) => document.querySelector('.viewer canvas')?.width > w * 1.4, normal); assert((await width()) > normal * 1.4)
    assert(await btn('Stampa').isVisible()); await shot('2-ingrandito'); await btn('Più piccolo').click(); assert.equal(await width(), normal); ok('si ingrandisce e si rimpicciolisce')
    await btn('Stampa').click(); await p.waitForFunction(() => window.stampe === 1); await btn('Stampa').waitFor()
    const printed = Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.printToPDF({ pageSize: 'A4', preferCSSPageSize: true, printBackground: true })).toString('base64')), 'base64').toString('latin1')
    assert.equal(printed.match(/\/Type\s*\/Page\b/g).length, 2); await back(); assert.equal(await p.locator('.paper').count(), 0); ok('stampa: un foglio per pagina, senza i pulsanti')

    await btn('Apri Segreto.pdf').click(); const word = p.getByLabel('Password del documento'); await word.fill('cane'); await btn('Apri').click(); await p.getByText('Password sbagliata').waitFor(); await shot('3-password')
    await word.fill('gatto'); await p.keyboard.press('Enter'); await p.locator('.viewer canvas').waitFor(); assert.equal(await color(0, 0.5, 0.9), '0,255,0'); await back(); ok('pdf con la password')
    await btn('Apri Rotto.pdf').click(); await p.getByText('Non riesco ad aprirlo').waitFor(); await back(); ok('documento rovinato spiegato')
    await btn('Apri Foto.PNG').click(); await p.waitForFunction(() => document.querySelector('.viewer img')?.naturalWidth === 1); await p.keyboard.press('Escape'); assert.equal(await p.locator('dialog').count(), 0); ok('foto')
    await btn('Apri Vecchio.txt').click(); assert.equal(await p.locator('.viewer pre').textContent(), 'Perché no <b>x</b>'); await back(); ok('testo vecchio di Windows')

    await btn('Apri Modulo.pdf').click(); await p.locator('.viewer canvas').first().waitFor(); await btn('Chiudi la finestra').click(); assert.equal(await p.locator('dialog').count(), 0)
    await btn('Apri Lettera.docx').click(); const inside = p.frameLocator('iframe.viewer'); await inside.getByText('Lettera del Comune').waitFor()
    await p.waitForFunction(() => { const d = document.querySelector('iframe.viewer').contentDocument, r = d.querySelector('section.docx').getBoundingClientRect(); return d.documentElement.style.zoom && r.width > 0 }); await shot('4-word'); assert(await p.evaluate(() => { const e = document.querySelector('iframe.viewer').contentDocument.documentElement; return e.scrollWidth <= e.clientWidth + 1 }))
    await inside.getByText('Premi il link').click(); await p.waitForTimeout(300); assert(await inside.getByText('Lettera del Comune').isVisible())
    await p.evaluate(() => { document.querySelector('iframe.viewer').contentWindow.print = () => { window.stampe = 'word' } }); await btn('Stampa').click(); await p.waitForFunction(() => window.stampe === 'word'); await back(); ok('word dentro Posta, i link restano fermi')

    const cells = () => p.locator('.viewer tr').evaluateAll((all) => all.map((r) => [...r.cells].map((c) => c.textContent)))
    for (const name of ['Conti.xlsx', 'Vecchi conti.XLS']) {
      await btn(`Apri ${name}`).click(); await p.locator('.viewer table').waitFor(); if (name === 'Conti.xlsx') await shot('5-excel')
      const rows = await cells(); assert.deepEqual(rows.at(0), ['Spese di casa']); assert.deepEqual(rows.at(1), ['Luce', '1.234,50', '30/12/2026']); assert.deepEqual(rows.at(-1), ['<b>Gas</b>', '25%', '30 dicembre 2026'])
      if (name === 'Conti.xlsx') {
        assert.equal(rows.length, 3); assert.equal(await p.locator('.viewer td').first().evaluate((c) => c.colSpan), 3)
        await p.evaluate(() => { window.stampe = 0 }); await btn('Stampa').click(); await p.waitForFunction(() => window.stampe === 1); assert.equal(await p.locator('.paper td').count(), 7)
        const paper = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.printToPDF({ preferCSSPageSize: true })).toString('latin1')); assert.equal(paper.match(/\/Type\s*\/Page\b/g).length, 1); const [, w, h] = paper.match(/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/); assert(Number(w) > Number(h), 'non per il lungo')
      }
      assert.deepEqual(await p.getByRole('group', { name: 'Fogli' }).getByRole('button').allTextContents(), ['Casa', 'Auto']); await btn('Auto').click(); assert.deepEqual(await cells(), [['Bollo', 'VERO']]); await back()
    }
    ok('excel nuovo e vecchio: numeri e date all’italiana, fogli, stampa')
    await btn('Apri Lista.csv').click(); await p.locator('.viewer table').waitFor(); assert.deepEqual(await cells(), [['Perché', '1,5'], ['x', '=1+1']]); await back()
    await btn('Apri Rotto.xlsx').click(); await p.getByText('Non riesco ad aprirlo').waitFor(); await back()
    await btn('Apri Grande.xlsx').click(); await p.getByText('qui si vede solo l’inizio').waitFor(); assert.equal(await p.locator('.viewer tr').count(), 2000); await back(); ok('csv, excel rovinato ed excel enorme')
    assert.deepEqual(await outside(), []); ok('nessun programma esterno')
    await btn('Apri gioco.exe').click(); await p.getByText('Per sicurezza').waitFor(); assert.deepEqual(await outside(), [])
    await btn('Apri Mostra.pptx').click(); await p.waitForFunction(() => !document.querySelector('.toast')); assert.equal((await outside()).length, 1); ok('powerpoint ancora con il suo programma, i programmi mai')
    for (const [i, name] of real.entries()) {
      await btn(`Apri ${name}`).click()
      const result = await Promise.race([p.locator('.viewer canvas, .viewer img, iframe.viewer').first().waitFor({ timeout: 30000 }).then(() => 'aperto'), p.locator('dialog .error').waitFor({ timeout: 30000 }).then(() => 'ERRORE'), p.getByLabel('Password del documento').waitFor({ timeout: 30000 }).then(() => 'password')])
      await p.waitForTimeout(700); await shot(`vero-${i}`); console.log(result, name, errors.splice(0)); await back()
    }
    assert.deepEqual(errors, []); console.log('TUTTO OK')
  } catch (e) { await shot('errore').catch(() => {}); console.log('FALLITO', e.message, errors); process.exitCode = 1 }
  await app.close().catch(() => {}); socks.forEach((s) => s.destroy()); server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})()
