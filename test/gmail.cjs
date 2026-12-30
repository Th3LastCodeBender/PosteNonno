// uso: npm run test:gmail -- <electron> <cartella app>
// Un finto server IMAP con le estensioni di Gmail: nessuna casella vera viene toccata.
const { _electron } = require('playwright-core')
const assert = require('node:assert')
const fs = require('node:fs'), net = require('node:net'), path = require('node:path'), os = require('node:os')

const PDF = Buffer.from('%PDF-1.4 documento di prova')
const PATHS = { INBOX: 'INBOX', '[Gmail]/Tutti i messaggi': '\\All', '[Gmail]/Posta inviata': '\\Sent', '[Gmail]/Cestino': '\\Trash', '[Gmail]/Spam': '\\Junk' }
const env = (subject, name, box) => `("Wed, 30 Dec 2026 09:00:00 +0100" "${subject}" (("${name}" NIL "${box}" "prova.example")) NIL NIL ((NIL NIL "io" "gmail.example")) NIL NIL NIL "<${box}@prova>")`
const pdf = '("APPLICATION" "PDF" ("NAME" "Modulo.pdf") NIL NIL "BASE64" 40 NIL ("ATTACHMENT" ("FILENAME" "Modulo.pdf")) NIL)'
const exe = '("APPLICATION" "OCTET-STREAM" ("NAME" "gioco.exe") NIL NIL "BASE64" 40 NIL ("ATTACHMENT" ("FILENAME" "gioco.exe")) NIL)'
const text = (sub, n) => `("TEXT" "${sub}" ("CHARSET" "UTF-8") NIL NIL "8BIT" ${n} 1 NIL NIL NIL)`
const MAILS = {
  1: { labels: '', flags: '\\Seen', env: env('Vecchia bolletta', 'Luce', 'luce'), body: `(${text('PLAIN', 20)}${pdf} "MIXED" NIL NIL NIL)`, parts: { 1: 'Testo della bolletta', 2: PDF.toString('base64') } },
  2: { labels: '"\\\\Inbox"', flags: '\\Seen', env: env('=?UTF-8?Q?Perch=C3=A9_no?=', 'Giulia', 'giulia'), body: text('HTML', 90), parts: { 1: '<p>Ciao <b>nonno</b></p><img src="http://spia.example/x.png"><script>x()</script>' } },
  3: { labels: '"\\\\Inbox"', flags: '', env: env('Modulo da firmare', 'Comune', 'comune'), body: `((${text('PLAIN', 30)}${text('HTML', 30)} "ALTERNATIVE" NIL NIL NIL)${pdf}${exe} "MIXED" NIL NIL NIL)`, parts: { 1.1: 'Città: firmi il modulo', 1.2: '<p>no</p>', 2: PDF.toString('base64'), 3: 'TVo=' } }
}
const commands = []

function serve(sock) {
  let buf = Buffer.alloc(0), line = '', box = []
  const send = (s) => sock.write(s + '\r\n')
  sock.on('error', () => {})
  send('* OK [CAPABILITY IMAP4rev1 X-GM-EXT-1 SPECIAL-USE] finto Gmail')
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d])
    for (;;) {
      const end = buf.indexOf('\r\n')
      if (end < 0) return
      const chunk = buf.subarray(0, end).toString()
      const lit = chunk.match(/\{(\d+)(\+?)\}$/)
      if (lit) {
        const n = Number(lit[1])
        if (!lit[2] && buf.length === end + 2) send('+ ok')
        if (buf.length < end + 2 + n) return
        line += chunk.replace(/\{\d+\+?\}$/, '') + JSON.stringify(buf.subarray(end + 2, end + 2 + n).toString())
        buf = buf.subarray(end + 2 + n)
        continue
      }
      buf = buf.subarray(end + 2)
      const full = line + chunk
      line = ''
      reply(full)
    }
  })
  function reply(full) {
    const [, tag, rest] = full.match(/^(\S+) (.*)$/) ?? [, '*', full]
    commands.push(rest)
    const up = rest.toUpperCase(), done = (s = 'OK fatto') => send(`${tag} ${s}`)
    if (up.startsWith('LOGIN')) return rest.includes('abcdefghijklmnop') ? done() : done('NO [AUTHENTICATIONFAILED] Invalid credentials')
    if (up.startsWith('CAPABILITY')) send('* CAPABILITY IMAP4rev1 X-GM-EXT-1 SPECIAL-USE')
    if (up.startsWith('NAMESPACE')) send('* NAMESPACE (("" "/")) NIL NIL')
    if (up === 'LIST "" ""') send('* LIST (\\Noselect) "/" ""')
    else if (up.startsWith('LIST')) for (const [p, u] of Object.entries(PATHS)) send(`* LIST (${u === 'INBOX' ? '\\HasNoChildren' : u}) "/" "${p}"`)
    if (up.startsWith('LSUB')) for (const p of Object.keys(PATHS)) send(`* LSUB () "/" "${p}"`)
    if (up.startsWith('EXAMINE') || up.startsWith('SELECT')) {
      box = up.includes('INBOX') ? [2, 3] : rest.includes('Tutti') ? [1, 2, 3] : []
      send(`* ${box.length} EXISTS`); send('* FLAGS (\\Seen)'); send('* OK [UIDVALIDITY 1] ok'); send('* OK [UIDNEXT 9] ok')
      return done('OK [READ-ONLY] fatto')
    }
    if (/^(UID )?SEARCH/.test(up)) {
      const uids = up.includes('-IN:INBOX') ? [1] : up.includes('BOLLETTA') ? [1] : up.includes('FIRMARE') ? [3] : []
      send(`* SEARCH ${uids.join(' ')}`)
    }
    if (/^(UID )?FETCH/.test(up)) {
      const set = rest.match(/FETCH (\S+)/)[1], uid = up.startsWith('UID')
      box.forEach((id, i) => {
        const n = uid ? id : i + 1
        if (!set.split(',').some((r) => { const [a, b = a] = r.split(':'); return n >= Number(a) && (b === '*' || n <= Number(b)) })) return
        const m = MAILS[id], out = [`UID ${id}`]
        if (up.includes('FLAGS')) out.push(`FLAGS (${m.flags})`)
        if (up.includes('INTERNALDATE')) out.push(`INTERNALDATE "2${id}-Dec-2026 09:00:00 +0100"`)
        if (up.includes('X-GM-LABELS')) out.push(`X-GM-LABELS (${m.labels})`)
        if (up.includes('ENVELOPE')) out.push(`ENVELOPE ${m.env}`)
        if (up.includes('BODYSTRUCTURE')) out.push(`BODYSTRUCTURE ${m.body}`)
        if (up.includes('RFC822.SIZE')) out.push('RFC822.SIZE 500')
        for (const [, sec, from, len] of up.matchAll(/BODY\.PEEK\[([\d.]*(?:MIME|HEADER|TEXT)?)\](?:<(\d+)\.(\d+)>)?/g)) {
          const base = sec.replace(/\.?(MIME|HEADER)$/, '')
          let data = Buffer.from(/MIME|HEADER/.test(sec)
            ? `Content-Type: ${/^\d$/.test(base) && base !== '1' ? 'application/pdf' : 'text/plain; charset=utf-8'}\r\nContent-Transfer-Encoding: ${base === '2' || base === '3' ? 'base64' : '8bit'}\r\n\r\n`
            : m.parts[sec === 'TEXT' ? '1' : sec] ?? '')
          if (from !== undefined) data = data.subarray(Number(from), Number(from) + Number(len))
          out.push(`BODY[${sec}]${from !== undefined ? `<${from}>` : ''} {${data.length}}\r\n${data.toString('latin1')}`)
        }
        sock.write(Buffer.from(`* ${i + 1} FETCH (${out.join(' ')})\r\n`, 'latin1'))
      })
    }
    if (up === 'IDLE') return send('+ attendo')
    if (up === 'DONE') return send(`${tag} OK`)
    if (up.startsWith('LOGOUT')) send('* BYE ciao')
    done()
  }
}

;(async () => {
  const [bin, appDir] = process.argv.slice(2)
  const server = net.createServer(serve)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'posta-test-'))
  const start = async () => {
    const app = await _electron.launch({ executablePath: bin, args: [appDir, `--user-data-dir=${dir}`], env: { ...process.env, POSTA_TEST_IMAP: String(server.address().port) } })
    const p = await app.firstWindow()
    p.setDefaultTimeout(8000)
    return [app, p]
  }
  const shots = path.join(__dirname, 'schermate')
  fs.mkdirSync(shots, { recursive: true })
  const ok = (t) => console.log('ok', t)
  let [app, p] = await start()
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const nav = (t) => p.locator('.nav', { hasText: t }).click()
  try {
    await btn('Collega Gmail').click()
    await p.screenshot({ path: path.join(shots, 'gmail-1-collega.png') })
    await p.getByLabel('Indirizzo Gmail').fill('io@gmail.example')
    await p.getByLabel('Password per le app').fill('sbagliata'); await btn('Collega').click()
    await p.getByText('Gmail non accetta').waitFor(); ok('password sbagliata spiegata')
    await p.getByLabel('Password per le app').fill('abcd efgh ijkl mnop'); await btn('Collega').click()
    await p.locator('.row').nth(1).waitFor(); assert.equal(await p.locator('.row').count(), 2)
    assert.equal(await p.locator('.new').count(), 1); await p.getByText('Perché no').waitFor(); ok('ricevute vere')
    assert.equal(await btn('Scrivi').count(), 0)
    await p.locator('.row').first().click(); await p.getByText('Città: firmi il modulo').waitFor()
    await p.screenshot({ path: path.join(shots, 'gmail-2-mail.png') })
    assert.equal(await p.locator('.file').count(), 2); assert.equal(await btn('Elimina').count(), 0); ok('testo e allegati')
    const target = path.join(dir, 'salvato.pdf')
    await app.evaluate(({ dialog, shell }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
      shell.openPath = async (f) => { globalThis.aperto = f; return '' }
    }, target)
    await btn('Salva Modulo.pdf').click(); await p.getByText('Documento salvato').waitFor()
    assert.deepEqual(fs.readFileSync(target), PDF); ok('allegato salvato identico')
    await btn('Apri gioco.exe').click(); await p.getByText('Per sicurezza').waitFor()
    assert.equal(await app.evaluate(() => globalThis.aperto), undefined); ok('programma non aperto')
    await btn('Apri Modulo.pdf').click(); await p.waitForFunction(() => !document.querySelector('.toast'))
    assert.deepEqual(fs.readFileSync(await app.evaluate(() => globalThis.aperto)), PDF); ok('allegato aperto')
    await btn('Indietro').click(); await p.locator('.row').nth(1).click(); await p.getByText('Ciao nonno').waitFor()
    assert.equal(await p.locator('.body').innerText(), 'Ciao nonno'); ok('html ridotto a testo')
    await nav('Archivio'); await p.getByText('Vecchia bolletta').waitFor(); assert.equal(await p.locator('.row').count(), 1); ok('archivio')
    await nav('Cestino'); await p.getByText('Il cestino è vuoto.').waitFor()
    await p.getByLabel('Cerca').fill('bolletta'); await p.getByText('Vecchia bolletta').waitFor()
    await p.locator('.row').first().click(); await p.getByText('Testo della bolletta').waitFor(); ok('ricerca')
    assert(!fs.readFileSync(path.join(dir, 'casella.bin')).includes('abcdefgh')); ok('password cifrata su disco')
    await app.close(); [app, p] = await start()
    await p.locator('.row').nth(1).waitFor(); ok('casella ricordata al riavvio')
    await btn('Scollega').click(); await btn('Scollega casella').click(); await btn('Collega Gmail').waitFor()
    assert(!fs.existsSync(path.join(dir, 'casella.bin'))); ok('scollega cancella la password')
    const writes = commands.filter((c) => /^(UID )?(SELECT|STORE|COPY|MOVE|APPEND|EXPUNGE|CREATE|DELETE|RENAME)\b/i.test(c) || /BODY\[/i.test(c))
    assert.deepEqual(writes, []); ok('nessuna modifica chiesta al server')
    console.log('TUTTO OK')
  } catch (e) {
    await p.screenshot({ path: path.join(shots, 'gmail-errore.png') }).catch(() => {})
    console.log('FALLITO', e.message, '\n', commands.map((c) => c.replace(/^LOGIN.*/i, 'LOGIN …')).slice(-25).join('\n ')); process.exitCode = 1
  } finally { await app.close().catch(() => {}); server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
})()
