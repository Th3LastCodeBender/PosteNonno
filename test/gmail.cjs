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
// Stato del finto Gmail: ogni mail ha un posto, delle etichette e un codice.
const LABELS = new Set(['Vacanze'])
for (const [id, m] of Object.entries(MAILS)) Object.assign(m, { gid: '180000000000000000' + id, place: 'all', labels: new Set(m.labels ? ['\\Inbox'] : []), seen: m.flags !== '' })
const inBox = (path) => Object.keys(MAILS).map(Number).filter((id) => {
  const m = MAILS[id]
  if (path.includes('Cestino')) return m.place === 'trash'
  if (path.includes('Spam')) return m.place === 'spam'
  if (m.place !== 'all') return false
  if (path === 'INBOX') return m.labels.has('\\Inbox')
  return path.includes('Tutti') || (!path.startsWith('[Gmail]') && m.labels.has(path))
})
// I nomi viaggiano in UTF-7 modificato: qui basta la "è".
const unq = (t) => (t.startsWith('"') ? JSON.parse(t) : t).replace(/&AOg-/g, 'è')
const enc = (t) => t.replace(/è/g, '&AOg-')
const words = (t) => t.match(/"(?:[^"\\]|\\.)*"|[^\s()]+/g) ?? []
let refuse = false
const sent = []

function serveSmtp(sock) {
  let buf = '', data = false, mail = null
  const send = (s) => sock.write(s + '\r\n')
  sock.on('error', () => {})
  send('220 finto')
  sock.on('data', (d) => {
    buf += d.toString('latin1')
    for (;;) {
      if (data) {
        const end = buf.indexOf('\r\n.\r\n')
        if (end < 0) return
        mail.raw = buf.slice(0, end); buf = buf.slice(end + 5); data = false
        if (mail.to.includes('cade@prova.example')) return sock.destroy()
        sent.push(mail); setTimeout(() => send('250 ok'), 400)
        continue
      }
      const end = buf.indexOf('\r\n')
      if (end < 0) return
      const line = buf.slice(0, end); buf = buf.slice(end + 2)
      const up = line.toUpperCase()
      if (up.startsWith('EHLO')) send('250-finto\r\n250 AUTH PLAIN')
      else if (up.startsWith('AUTH')) send(Buffer.from(line.split(' ')[2], 'base64').toString().endsWith('abcdefghijklmnop') ? '235 ok' : '535 no')
      else if (up.startsWith('MAIL')) { mail = { to: [] }; send('250 ok') }
      else if (up.startsWith('RCPT')) { const a = line.match(/<(.*?)>/)[1]; if (a.startsWith('rifiuta')) send('550 no'); else { mail.to.push(a); send('250 ok') } }
      else if (up === 'DATA') { data = true; send('354 vai') }
      else if (up === 'QUIT') { send('221 ciao'); sock.end() }
      else send('250 ok')
    }
  })
}

function serve(sock) {
  let buf = Buffer.alloc(0), line = '', box = [], path = ''
  const send = (s) => sock.write(s + '\r\n')
  sock.on('error', () => {})
  send('* OK [CAPABILITY IMAP4rev1 X-GM-EXT-1 SPECIAL-USE MOVE UNSELECT] finto Gmail')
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
    if (up.startsWith('CAPABILITY')) send('* CAPABILITY IMAP4rev1 X-GM-EXT-1 SPECIAL-USE MOVE UNSELECT')
    if (up.startsWith('NAMESPACE')) send('* NAMESPACE (("" "/")) NIL NIL')
    if (up === 'LIST "" ""') send('* LIST (\\Noselect) "/" ""')
    else if (up.startsWith('LIST')) for (const [p, u] of Object.entries(PATHS)) send(`* LIST (${u === 'INBOX' ? '\\HasNoChildren' : u}) "/" "${p}"`)
    if (up.startsWith('LIST') && up !== 'LIST "" ""') for (const l of LABELS) send(`* LIST (\\HasNoChildren) "/" "${enc(l)}"`)
    if (up.startsWith('LSUB')) for (const p of Object.keys(PATHS)) send(`* LSUB () "/" "${p}"`)
    if (up.startsWith('EXAMINE') || up.startsWith('SELECT')) {
      path = unq(words(rest)[1]); box = inBox(path)
      send(`* ${box.length} EXISTS`); send('* FLAGS (\\Seen)'); send('* OK [UIDVALIDITY 1] ok'); send('* OK [UIDNEXT 9] ok')
      return done('OK fatto')
    }
    if (up.startsWith('NOOP')) { box = inBox(path); send(`* ${box.length} EXISTS`) }
    if (up.startsWith('CREATE')) LABELS.add(unq(words(rest)[1]))
    if (up.startsWith('DELETE')) { const l = unq(words(rest)[1]); LABELS.delete(l); for (const m of Object.values(MAILS)) m.labels.delete(l) }
    if (up.startsWith('RENAME')) { const [, a, b] = words(rest).map(unq); LABELS.delete(a); LABELS.add(b); for (const m of Object.values(MAILS)) if (m.labels.delete(a)) m.labels.add(b) }
    if (up.startsWith('UID STORE') || up.startsWith('UID MOVE')) {
      if (refuse) return done('NO rifiutato')
      const [, verb, uid, what, ...rest2] = words(rest)
      const ids = uid.split(',').map(Number)
      if (!ids.every((id) => box.includes(id))) return done('NO non trovata')
      for (const m of ids.map((id) => MAILS[id])) if (verb.toUpperCase() === 'STORE') {
        const list = rest2.map(unq)
        if (/FLAGS/i.test(what)) m[list.includes('\\Flagged') ? 'star' : 'seen'] = what[0] === '+'
        else for (const l of list) what[0] === '+' ? m.labels.add(l) : m.labels.delete(l)
      } else {
        const to = unq(what)
        // Caso peggiore: nel cestino si perdono tutte le etichette.
        if (to.includes('Cestino')) { m.place = 'trash'; m.labels.clear() } else if (to === 'INBOX') { m.place = 'all'; m.labels.add('\\Inbox') }
      }
      if (verb.toUpperCase() === 'MOVE') {
        for (const id of ids) { send(`* ${box.indexOf(id) + 1} EXPUNGE`); box = box.filter((x) => x !== id) }
      }
    }
    if (/^(UID )?SEARCH/.test(up)) {
      const gids = [...rest.matchAll(/X-GM-MSGID "?(\d+)/g)].map((x) => x[1])
      const user = (id) => [...MAILS[id].labels].some((l) => l[0] !== '\\')
      const uids = inBox(path).filter((id) => gids.length ? gids.includes(MAILS[id].gid)
        : up.includes('CATEGORY:') ? up.includes('CATEGORY:' + (MAILS[id].tab ?? 'nessuna').toUpperCase())
        : up.endsWith('SEARCH UNSEEN') ? !MAILS[id].seen
        : up.includes('IS:STARRED') ? !!MAILS[id].star
        : up.endsWith('SEARCH ALL') ? true
        : up.includes('IN:SENT -IN:INBOX') ? false
        : up.includes('-IN:INBOX') ? !MAILS[id].labels.has('\\Inbox') && !(up.includes('NOUSERLABELS') && user(id))
        : up.includes('BOLLETTA') && id === 1)
      send(`* SEARCH ${uids.join(' ')}`)
    }
    if (/^(UID )?FETCH/.test(up)) {
      const set = rest.match(/FETCH (\S+)/)[1], uid = up.startsWith('UID')
      box.forEach((id, i) => {
        const n = uid ? id : i + 1
        if (!set.split(',').some((r) => { const [a, b = a] = r.split(':'); return n >= Number(a) && (b === '*' || n <= Number(b)) })) return
        const m = MAILS[id], out = [`UID ${id}`, `X-GM-MSGID ${m.gid}`]
        if (up.includes('FLAGS')) out.push(`FLAGS (${[m.seen && '\\Seen', m.star && '\\Flagged'].filter(Boolean).join(' ')})`)
        if (up.includes('INTERNALDATE')) out.push(`INTERNALDATE "2${id}-Dec-2026 09:00:00 +0100"`)
        if (up.includes('X-GM-LABELS')) out.push(`X-GM-LABELS (${[...m.labels].map((l) => JSON.stringify(enc(l))).join(' ')})`)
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
  const socks = new Set()
  const server = net.createServer((x) => { socks.add(x); serve(x) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  // Immagini: una foto per Giulia (gmail) no, un logo per il dominio delle prove sì.
  const asked = []
  const images = require('node:http').createServer((q, r) => {
    asked.push(q.url)
    if (q.url === '/ip3/prova.example.ico') return r.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
    r.writeHead(404); r.end()
  })
  await new Promise((r) => images.listen(0, '127.0.0.1', r))
  const smtp = net.createServer(serveSmtp)
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'posta-test-'))
  const start = async (port = server.address().port) => {
    const app = await _electron.launch({ executablePath: bin, args: [appDir, `--user-data-dir=${dir}`], env: { ...process.env, POSTA_TEST_IMAGES: `http://127.0.0.1:${images.address().port}`, POSTA_TEST_IMAP: String(port), POSTA_TEST_SMTP: String(smtp.address().port) } })
    const p = await app.firstWindow()
    p.setDefaultTimeout(8000)
    return [app, p]
  }
  const shots = path.join(__dirname, 'schermate')
  fs.mkdirSync(shots, { recursive: true })
  const ok = (t) => console.log('ok', t)
  let [app, p] = await start()
  const dlg = (name) => p.locator('dialog').getByRole('button', { name, exact: true })
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const nav = (t) => p.locator('.nav', { hasText: t }).click()
  try {
    await btn('Collega Gmail').click()
    await p.screenshot({ path: path.join(shots, 'gmail-1-collega.png') })
    await p.getByLabel('Indirizzo Gmail').fill('io@gmail.example')
    await p.getByLabel('Password per le app').fill('sbagliata'); await btn('Collega').click()
    await p.getByText('Gmail non accetta').waitFor(); ok('password sbagliata spiegata')
    await p.getByLabel('Nome e cognome').fill('Nonno Niccolò'); await p.getByLabel('Password per le app').fill('abcd efgh ijkl mnop'); await btn('Collega').click()
    await p.getByText('Perché no').waitFor(); assert.equal(await p.locator('.list .row').count(), 2)
    assert.equal(await p.locator('.new').count(), 1); ok('ricevute vere')
    await p.locator('.list .row .avatar img').nth(1).waitFor(); assert(await p.locator('.list .row .avatar img').first().evaluate((i) => i.complete && i.naturalWidth > 0))
    assert.deepEqual(asked, ['/ip3/prova.example.ico']); ok('immagini dei mittenti, una richiesta per dominio')
    await p.locator('.list .row').first().click(); await p.getByText('Città: firmi il modulo').waitFor()
    await p.screenshot({ path: path.join(shots, 'gmail-2-mail.png') })
    assert.equal(await p.locator('.file').count(), 2); assert(MAILS[3].seen); ok('testo e allegati, segnata letta su Gmail')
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
    await btn('Rispondi').click(); assert.equal(await p.getByLabel('A chi').inputValue(), 'comune@prova.example')
    await p.getByLabel('Messaggio').fill('Ecco il modulo allegato')
    const extra = path.join(dir, 'firmato.pdf'); fs.writeFileSync(extra, PDF)
    await p.locator('input[type=file]').setInputFiles(extra)
    await btn('Invia').dblclick(); await p.getByText('Mail inviata').waitFor()
    assert.equal(sent.length, 1); assert.deepEqual(sent[0].to, ['comune@prova.example'])
    assert.match(sent[0].raw, /^In-Reply-To: <comune@prova>/m); assert.match(sent[0].raw, /^Subject: Re: Modulo da firmare/m)
    assert.match(sent[0].raw, /^From: =\?UTF-8\?.*<io@gmail\.example>/m); assert.match(sent[0].raw, /Ecco il modulo allegato/)
    assert(sent[0].raw.includes('firmato.pdf') && sent[0].raw.includes(PDF.toString('base64'))); ok('risposta spedita una volta sola, con allegato')
    await btn('Inoltra').click(); await btn('Togli gioco.exe').click(); await p.getByLabel('A chi').fill('giulia@prova.example, zio@prova.example')
    await btn('Invia').click(); await p.waitForFunction(() => !document.querySelector('.compose'))
    assert.deepEqual(sent[1].to, ['giulia@prova.example', 'zio@prova.example'])
    assert(sent[1].raw.includes('Modulo.pdf') && sent[1].raw.includes(PDF.toString('base64')) && !sent[1].raw.includes('gioco.exe')); ok('inoltro a due persone con il documento originale')
    await btn('Scrivi').click(); await p.getByLabel('A chi').pressSequentially('giu'); await p.getByRole('option', { name: 'Giulia' }).click()
    assert.equal(await p.getByLabel('A chi').inputValue(), 'giulia@prova.example'); ok('indirizzi proposti dalle mail vere')
    await p.getByLabel('A chi').fill('rifiuta@prova.example'); await p.getByLabel('Messaggio').fill('prova importante')
    await btn('Invia').click(); await p.getByText('l’indirizzo non va bene').waitFor()
    assert.equal(await p.getByLabel('Messaggio').inputValue(), 'prova importante'); assert.equal(await p.locator('.toast').count(), 0); ok('indirizzo rifiutato: il testo resta')
    await p.screenshot({ path: path.join(shots, 'gmail-3-rifiutata.png') })
    await p.getByLabel('A chi').fill('cade@prova.example'); await btn('Invia').click(); await p.getByText('Non so se la mail è partita').waitFor(); ok('linea caduta: non dice che è fallita')
    const big = path.join(dir, 'grande.pdf'); fs.writeFileSync(big, Buffer.alloc(19 * 1024 * 1024))
    await p.locator('input[type=file]').setInputFiles(big); await btn('Invia').click(); await p.getByText('troppo pesanti').waitFor(); ok('allegati troppo pesanti fermati')
    assert.equal(sent.length, 2); await btn('Indietro').click(); await btn('Butta via').click()
    await btn('Indietro').click(); await p.locator('.list .row').nth(1).click(); await p.getByText('Ciao nonno').waitFor()
    assert.equal(await p.locator('.body').innerText(), 'Ciao nonno'); ok('html ridotto a testo')
    const rows = (n) => p.waitForFunction((k) => document.querySelectorAll('.list .row').length === k, n)
    const until = async (test) => { for (let i = 0; i < 60; i++) { if (test()) return; await new Promise((r) => setTimeout(r, 100)) } assert.fail('stato di Gmail: ' + test) }
    const G = MAILS[3], has = (l) => G.labels.has(l)
    await btn('Archivia').click(); await dlg('Aggiungi ad archivio').click(); await rows(1); await until(() => !MAILS[2].labels.has('\\Inbox'))
    await btn('Annulla').click(); await rows(2); await until(() => MAILS[2].labels.has('\\Inbox')); ok('archivia e annulla, anche su Gmail')
    await p.locator('.nav .count').waitFor({ state: 'detached' })
    await p.getByLabel('Seleziona tutte').check(); await btn('Segna da leggere').click(); await until(() => !MAILS[2].seen && !MAILS[3].seen)
    await p.locator('.nav .count', { hasText: '2' }).waitFor(); await p.getByLabel('Seleziona tutte').check(); await btn('Segna come lette').click(); await until(() => MAILS[2].seen && MAILS[3].seen); ok('lette e da leggere in blocco')
    await btn('Stella: Perché no').click(); await until(() => MAILS[2].star); MAILS[1].star = true
    await nav('Con stella'); await rows(2); await p.getByText('Vecchia bolletta').waitFor(); await btn('Stella: Perché no').click(); await until(() => !MAILS[2].star); await rows(1); MAILS[1].star = false
    await nav('Ricevute'); await rows(2); ok('stella su Gmail, anche per le mail archiviate')
    await p.getByLabel('Seleziona tutte').check(); await p.screenshot({ path: path.join(shots, 'gmail-5-blocco.png') }); await btn('Elimina').click()
    await until(() => MAILS[2].place === 'trash' && MAILS[3].place === 'trash'); assert.equal(MAILS[1].place, 'all'); await btn('Annulla').click()
    await until(() => [2, 3].every((i) => MAILS[i].place === 'all' && MAILS[i].labels.has('\\Inbox'))); await rows(2); ok('eliminate in blocco e annullate')
    await p.locator('.list .row').first().click(); await btn('Archivia').click(); await dlg('Vacanze').waitFor(); await dlg('Nuova etichetta').click()
    await p.getByLabel('Nome').fill('Casa è mia'); await btn('Salva').click(); await p.getByText('Archiviata in Casa è mia').waitFor()
    await until(() => has('Casa è mia') && !has('\\Inbox')); assert(LABELS.has('Casa è mia')); ok('etichetta nuova creata su Gmail')
    await nav('Archivio'); await rows(2); await btn('Casa è mia').click(); await rows(1)
    await p.screenshot({ path: path.join(shots, 'gmail-4-archivio.png') })
    await btn('Vacanze').click(); await p.getByText('Qui non c’è ancora niente').waitFor(); await btn('Senza etichetta').click(); await rows(1); ok('filtri per etichetta')
    await btn('Casa è mia').click(); await btn('Cambia nome').click(); await p.getByRole('textbox', { name: 'Nome' }).fill('Casa'); await btn('Salva').click()
    await btn('Casa').waitFor(); await rows(1); assert(has('Casa') && !LABELS.has('Casa è mia')); ok('etichetta rinominata su Gmail')
    await p.locator('.list .row').first().click(); await btn('Elimina').click(); await until(() => G.place === 'trash')
    await nav('Cestino'); await rows(1); await p.locator('.list .row').first().click(); await btn('Rimetti a posto').click()
    await p.getByText('Rimessa in Archivio').waitFor(); await until(() => G.place === 'all' && has('Casa') && !has('\\Inbox')); ok('dal cestino torna in archivio con l’etichetta')
    refuse = true; await nav('Ricevute'); await rows(1); await p.locator('.list .row').first().click(); await btn('Elimina').click()
    await p.getByText('Gmail non ha accettato').waitFor(); await rows(1); assert.equal(MAILS[2].place, 'all'); assert.equal(await p.locator('.toast').count(), 0); refuse = false; ok('rifiuto di Gmail: la mail torna dov’era')
    await nav('Archivio'); await btn('Casa').click(); await btn('Elimina etichetta').click()
    await p.locator('dialog').getByRole('button', { name: 'Elimina etichetta' }).click(); await p.waitForFunction(() => !document.querySelector('dialog'))
    await until(() => !LABELS.has('Casa')); assert.equal(G.place, 'all'); await rows(2); ok('etichetta eliminata, mail salva')
    await nav('Cestino'); await p.getByText('Il cestino è vuoto.').waitFor()
    await p.getByLabel('Cerca').fill('bolletta'); await p.getByText('Vecchia bolletta').waitFor()
    await p.locator('.list .row').first().click(); await p.getByText('Testo della bolletta').waitFor(); ok('ricerca')
    assert(!fs.readFileSync(path.join(dir, 'casella.bin')).includes('abcdefgh')); ok('password cifrata su disco')
    await app.close(); [app, p] = await start()
    await p.locator('.list .row').first().waitFor(); ok('casella ricordata al riavvio')
    MAILS[2].tab = 'promotions'; await btn('Aggiorna').click(); await p.getByText('Nessuna mail in Principale').waitFor()
    await btn('Promozioni').click(); await p.getByText('Perché no').waitFor(); await btn('Tutte').click(); await p.locator('.list .row').first().waitFor()
    MAILS[2].tab = undefined; await btn('Principale').click(); await btn('Aggiorna').click(); await p.getByText('Perché no').waitFor(); ok('schede di Gmail')
    await app.close(); assert(!fs.readFileSync(path.join(dir, 'copia.bin')).includes('nonno'))
    const port = server.address().port; for (const x of socks) x.destroy(); await new Promise((r) => server.close(r))
    ;[app, p] = await start(port); await p.getByText('Non riesco a collegarmi').waitFor(); await p.locator('.list .row').first().click()
    await p.getByText('Ciao nonno').waitFor(); ok('senza internet si legge la copia locale, cifrata su disco')
    await btn('Indietro').click()
    await btn('Scollega').click(); await btn('Scollega casella').click(); await btn('Collega Gmail').waitFor()
    assert(!fs.existsSync(path.join(dir, 'casella.bin')) && !fs.existsSync(path.join(dir, 'copia.bin'))); ok('scollega cancella password e copia')
    const bad = commands.filter((c) => /^(UID )?(EXPUNGE|COPY|APPEND|CLOSE)\b/i.test(c) || /\\Deleted/i.test(c) || /BODY\[/i.test(c) || (/^(UID )?(STORE|MOVE)/i.test(c) && !/^UID (STORE|MOVE) \d+(,\d+)* /i.test(c)))
    assert.deepEqual(bad, []); ok('toccate solo le mail scelte, niente cancellato per sempre')
    console.log('TUTTO OK')
  } catch (e) {
    await p.screenshot({ path: path.join(shots, 'gmail-errore.png') }).catch(() => {})
    console.log('FALLITO', e.message, '\n', commands.map((c) => c.replace(/^LOGIN.*/i, 'LOGIN …')).slice(-25).join('\n ')); process.exitCode = 1
  } finally { await app.close().catch(() => {}); server.close(); smtp.close(); images.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
})()
