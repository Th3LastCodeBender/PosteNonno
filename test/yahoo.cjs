// uso: npm run test:yahoo -- <electron> <cartella app>
// Due caselle insieme: il finto Gmail e un finto Yahoo, dove le etichette sono cartelle.
const { _electron } = require('playwright-core')
const assert = require('node:assert')
const fs = require('node:fs'), net = require('node:net'), path = require('node:path'), os = require('node:os')
const gmail = require('./finto-gmail.cjs')
const { env, text, words, unq, sent, serveSmtp } = gmail

const BOXES = { Inbox: '', Sent: '\\Sent', Trash: '\\Trash', Bulk: '\\Junk', Archive: '\\Archive', Draft: '\\Drafts', Bollette: '' }
const real = (p) => (p.toUpperCase() === 'INBOX' ? 'Inbox' : p)
let nextUid = 1
const mail = (gid, box, subject, name, address, day, body) => ({ gid, box, uid: nextUid++, env: env(subject, name, address), day, body, seen: false, star: false })
const MAILS = [
  mail('AMyvYahoo_1-a', 'Inbox', 'Saluti dal mare', 'Leonarda', 'leonarda', 29, 'Qui si sta bene'),
  mail('AMyvYahoo_2-b', 'Inbox', 'Assemblea', 'Condominio', 'condominio', 21, 'Verbale'),
  mail('AMyvYahoo_3-c', 'Bollette', 'Acqua dicembre', 'Acquedotto', 'acqua', 20, 'Importo'),
  mail('AMyvYahoo_4-d', 'Sent', 'Vecchia inviata', 'Nonno', 'nonno', 10, 'Testo')
]
const commands = []
let down = false, limit = false

function serve(sock) {
  let buf = Buffer.alloc(0), line = '', box = []
  let path = ''
  const send = (s) => sock.write(s + '\r\n')
  const caps = 'IMAP4rev1 SASL-IR ID MOVE NAMESPACE UIDPLUS LITERAL+ CHILDREN UNSELECT OBJECTID LIST-STATUS SPECIAL-USE'
  sock.on('error', () => {})
  if (down) return sock.destroy()
  send(`* OK [CAPABILITY ${caps}] finto Yahoo`)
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
  const load = () => { box = MAILS.filter((m) => m.box === path).sort((a, b) => a.uid - b.uid) }
  function reply(full) {
    const [, tag, rest] = full.match(/^(\S+) (.*)$/) ?? [, '*', full]
    commands.push(rest.slice(0, 300))
    const up = rest.toUpperCase(), done = (s = 'OK fatto') => send(`${tag} ${s}`)
    if (/^(LOGIN|AUTHENTICATE)/.test(up)) {
      if (limit) return done('NO [LIMIT] LOGIN Rate limit hit')
      const all = up.startsWith('AUTH') ? Buffer.from(rest.split(' ')[2] ?? '', 'base64').toString() : rest
      return all.includes('yahooyahooyahoo1') ? done() : done('NO [AUTHENTICATIONFAILED] Invalid credentials')
    }
    if (up.startsWith('CAPABILITY')) send('* CAPABILITY ' + caps)
    if (up.startsWith('NAMESPACE')) send('* NAMESPACE (("" "/")) NIL NIL')
    if (up === 'LIST "" ""') send('* LIST (\\Noselect) "/" ""')
    else if (/^LIST/.test(up)) for (const [p, u] of Object.entries(BOXES)) send(`* LIST (${u || '\\HasNoChildren'}) "/" "${p}"`)
    if (up.startsWith('LSUB')) for (const p of Object.keys(BOXES)) send(`* LSUB () "/" "${p}"`)
    if (up.startsWith('EXAMINE') || up.startsWith('SELECT')) {
      path = real(unq(words(rest)[1]))
      if (!(path in BOXES)) return done('NO non esiste')
      load(); send(`* ${box.length} EXISTS`); send('* FLAGS (\\Seen \\Flagged)'); send('* OK [UIDVALIDITY 1] ok'); send(`* OK [UIDNEXT ${nextUid}] ok`)
    }
    if (up.startsWith('NOOP') && path) { load(); send(`* ${box.length} EXISTS`) }
    if (up.startsWith('STATUS')) { const p = real(unq(words(rest)[1])); send(`* STATUS "${p}" (MESSAGES ${MAILS.filter((m) => m.box === p).length})`) }
    if (up.startsWith('CREATE')) BOXES[unq(words(rest)[1])] = ''
    if (up.startsWith('DELETE')) { const p = unq(words(rest)[1]); if (p === path) return done('NO aperta'); delete BOXES[p]; for (let i = MAILS.length; i--;) if (MAILS[i].box === p) MAILS.splice(i, 1) }
    if (up.startsWith('RENAME')) { const [, a, b] = words(rest).map(unq); delete BOXES[a]; BOXES[b] = ''; for (const m of MAILS) if (m.box === a) m.box = b }
    if (up.startsWith('APPEND')) MAILS.push({ ...mail('AMyvCopia_' + nextUid, real(unq(words(rest)[1])), 'Copia', 'Nonno', 'nonno', 30, 'copia'), seen: true, raw: rest })
    if (up.startsWith('UID STORE') || up.startsWith('UID MOVE')) {
      const [, verb, set, what, ...flags] = words(rest)
      const some = box.filter((m, i) => inSet(set, m.uid, box.at(-1)?.uid))
      if (verb.toUpperCase() === 'STORE') for (const m of some) m[flags.includes('\\Flagged') ? 'star' : 'seen'] = what[0] === '+'
      else {
        const to = real(unq(what))
        if (!(to in BOXES)) return done('NO [TRYCREATE] non esiste')
        const old = some.map((m) => m.uid)
        for (const m of some) { m.box = to; m.uid = nextUid++ }
        send(`* OK [COPYUID 1 ${old.join(',')} ${some.map((m) => m.uid).join(',')}] spostate`)
        for (const m of some) { send(`* ${box.indexOf(m) + 1} EXPUNGE`); box = box.filter((x) => x !== m) }
      }
    }
    if (/^(UID )?SEARCH/.test(up)) {
      const gids = [...rest.matchAll(/EMAILID "?([\w-]+)/g)].map((x) => x[1])
      const word = rest.match(/TEXT "?([^" ]+)/)?.[1].toLowerCase()
      const found = box.filter((m) => gids.length ? gids.includes(m.gid) : word ? (m.env + m.body).toLowerCase().includes(word)
        : up.includes('UNSEEN') ? !m.seen : up.includes('FLAGGED') ? m.star : true)
      send(`* SEARCH ${found.map((m) => m.uid).join(' ')}`)
    }
    if (/^(UID )?FETCH/.test(up)) {
      const set = rest.match(/FETCH (\S+)/)[1], uid = up.startsWith('UID')
      box.forEach((m, i) => {
        if (!inSet(set, uid ? m.uid : i + 1, uid ? box.at(-1).uid : box.length)) return
        const out = [`UID ${m.uid}`, `EMAILID (${m.gid})`]
        if (up.includes('FLAGS')) out.push(`FLAGS (${[m.seen && '\\Seen', m.star && '\\Flagged'].filter(Boolean).join(' ')})`)
        if (up.includes('INTERNALDATE')) out.push(`INTERNALDATE "${m.day}-Dec-2026 09:00:00 +0100"`)
        if (up.includes('ENVELOPE')) out.push(`ENVELOPE ${m.env}`)
        if (up.includes('BODYSTRUCTURE')) out.push(`BODYSTRUCTURE ${text('PLAIN', m.body.length)}`)
        if (up.includes('RFC822.SIZE')) out.push('RFC822.SIZE 500')
        for (const [, sec, from, len] of up.matchAll(/BODY\.PEEK\[([\d.]*(?:MIME|HEADER|TEXT)?)(?: ?\.?FIELDS \([^)]*\))?\](?:<(\d+)\.(\d+)>)?/g)) {
          let data = Buffer.from(/MIME|HEADER/.test(sec) ? 'Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n' : m.body)
          if (from !== undefined) data = data.subarray(Number(from), Number(from) + Number(len))
          out.push(`BODY[${sec}]${from !== undefined ? `<${from}>` : ''} {${data.length}}\r\n${data.toString('latin1')}`)
        }
        sock.write(Buffer.from(`* ${i + 1} FETCH (${out.join(' ')})\r\n`, 'latin1'))
      })
    }
    if (/^(CLOSE|UNSELECT)/.test(up)) path = ''
    if (up === 'IDLE') return send('+ attendo')
    if (up.startsWith('LOGOUT')) send('* BYE ciao')
    done()
  }
}
const inSet = (set, n, last) => set.split(',').some((r) => { const [a, b = a] = r.split(':').map((x) => (x === '*' ? last : Number(x))); return n >= Math.min(a, b) && n <= Math.max(a, b) })

;(async () => {
  const [bin, appDir] = process.argv.slice(2)
  const socks = new Set()
  const listen = async (f) => { const s = net.createServer((x) => { socks.add(x); f(x) }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); return s }
  const servers = [await listen(gmail.serve), await listen(serve), await listen((x) => serveSmtp(x))]
  const images = require('node:http').createServer((q, r) => { r.writeHead(404); r.end() })
  await new Promise((r) => images.listen(0, '127.0.0.1', r))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'posta-test-'))
  const start = async () => {
    const app = await _electron.launch({ executablePath: bin, args: [appDir, `--user-data-dir=${dir}`], env: { ...process.env,
      POSTA_TEST_IMAGES: `http://127.0.0.1:${images.address().port}`, POSTA_TEST_IMAP: String(servers[0].address().port),
      POSTA_TEST_IMAP_YAHOO: String(servers[1].address().port), POSTA_TEST_SMTP: String(servers[2].address().port) } })
    const p = await app.firstWindow()
    p.setDefaultTimeout(8000)
    return [app, p]
  }
  const shots = path.join(__dirname, 'schermate')
  fs.mkdirSync(shots, { recursive: true })
  let [app, p] = await start()
  const ok = (t) => console.log('ok', t)
  const shot = (n) => p.screenshot({ path: path.join(shots, `yahoo-${n}.png`) })
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const dlg = (name) => p.locator('dialog').getByRole('button', { name, exact: true })
  const nav = (t) => p.locator('.nav', { hasText: t }).click()
  const row = (t) => p.locator('.list .line', { hasText: t })
  const rows = (n) => p.waitForFunction((k) => document.querySelectorAll('.list .row').length === k, n)
  const until = async (test) => { for (let i = 0; i < 80; i++) { if (test()) return; await new Promise((r) => setTimeout(r, 100)) } assert.fail('stato di Yahoo: ' + test) }
  const only = async (name) => { await btn('Impostazioni').click(); await btn(name).click() }
  const [mare, casa, acqua] = MAILS
  try {
    await btn('Impostazioni').click(); await btn('Collega la posta').click()
    await p.getByLabel('Indirizzo Gmail').fill('io@gmail.example'); await p.getByLabel('Password per le app').fill('abcd efgh ijkl mnop')
    await p.getByLabel('Nome e cognome').fill('Nonno'); await btn('Collega').click(); await p.getByText('Perché no').waitFor()
    await btn('Impostazioni').click(); await btn('Aggiungi casella').click(); await btn('Yahoo').click(); await shot('1-collega')
    assert.equal(await p.getByLabel('Nome e cognome').inputValue(), 'Nonno')
    await p.getByLabel('Indirizzo Yahoo').fill('Nonno@Yahoo.example'); await p.getByLabel('Password per le app').fill('sbagliata'); await btn('Collega').click()
    await p.getByText('Yahoo non accetta').waitFor(); await p.getByLabel('Password per le app').fill('yahoo yahoo yahoo1'); await btn('Collega').click()
    await rows(4); await p.getByText('Saluti dal mare').waitFor(); await p.getByText('Perché no').waitFor(); ok('mail di Gmail e Yahoo nello stesso elenco')
    assert.deepEqual(await p.locator('.list .box').allInnerTexts(), ['Yahoo', 'Gmail', 'Gmail', 'Yahoo']); await p.locator('.nav .count', { hasText: '3' }).waitFor(); await shot('2-insieme')
    const skew = await p.evaluate(() => { const x = (r, s) => r.querySelector(s).getBoundingClientRect().left; const h = document.querySelector('.head .row'); return Math.max(...[...document.querySelectorAll('.list .row')].flatMap((r) => ['.who', '.box', '.content', '.docs'].map((s) => Math.abs(x(r, s) - x(h, s))))) })
    assert(skew < 1); ok('ordine per data, colonna Casella allineata, da leggere sommate')
    await only('Yahoo'); await p.getByRole('heading', { name: 'Ricevute · Yahoo' }).waitFor(); await rows(2); await only('Gmail'); await rows(2); await p.getByText('Perché no').waitFor(); await only('Tutte le caselle'); await rows(4)
    await btn('Promozioni').click(); await p.getByText('Nessuna mail in Promozioni').waitFor(); await btn('Principale, 3 da leggere').click(); ok('una casella alla volta')
    await row('Saluti dal mare').locator('.row').click(); await p.getByText('Qui si sta bene').waitFor(); await p.getByText('Casella: nonno@yahoo.example').waitFor(); await until(() => mare.seen); ok('mail di Yahoo aperta e segnata letta')
    await btn('Rispondi').click(); assert.equal(await p.getByLabel('Da', { exact: true }).inputValue(), 'nonno@yahoo.example')
    await p.getByLabel('Messaggio').fill('Divertiti'); await btn('Invia').click(); await p.getByText('Mail inviata').waitFor({ timeout: 15000 })
    assert.match(sent[0].raw, /^From: Nonno <nonno@yahoo\.example>/m); assert.equal(MAILS.filter((m) => m.box === 'Sent').length, 2); ok('risposta da Yahoo, copia in Inviate')
    await btn('Indietro').click()
    // Se la copia la mette già Yahoo, non se ne aggiunge un'altra.
    const push = sent.push.bind(sent)
    sent.push = (m) => { const id = m.raw.match(/^Message-ID: <(.*)>/mi)[1]; const copia = mail('AMyvSola', 'Sent', 'Sola', 'Nonno', 'nonno', 30, 'x'); copia.env = copia.env.replace('nonno@prova>', id + '>'); MAILS.push(copia); return push(m) }
    await only('Yahoo'); await btn('Scrivi').click(); await p.getByLabel('A chi').fill('zio@prova.example'); await btn('Invia').click(); await p.getByText('Mail inviata').waitFor({ timeout: 15000 })
    assert.match(sent[1].raw, /nonno@yahoo/); assert.equal(MAILS.filter((m) => m.box === 'Sent').length, 3); await only('Tutte le caselle'); await rows(4); ok('nessuna copia doppia in Inviate')
    await btn('Stella: Assemblea').click(); await until(() => casa.star); await nav('Con stella'); await rows(1); await btn('Stella: Assemblea').click(); await until(() => !casa.star); await nav('Ricevute'); await rows(4); ok('stella su Yahoo')
    await btn('Archivia: Assemblea').click(); await dlg('Aggiungi ad archivio').click(); await until(() => casa.box === 'Archive'); await rows(3)
    await btn('Annulla').click(); await until(() => casa.box === 'Inbox'); await rows(4); ok('archivia e annulla su Yahoo')
    await btn('Bollette').click(); await p.getByText('Acqua dicembre').waitFor(); await rows(1); await btn('Vacanze').click(); await p.getByText('Qui non c’è ancora niente').waitFor(); ok('cartelle di Yahoo ed etichette di Gmail nello stesso menu')
    await nav('Ricevute'); await rows(4); await p.getByLabel('Seleziona tutte').check(); await btn('Archivia').click(); await dlg('Vacanze').click()
    await until(() => mare.box === 'Vacanze' && casa.box === 'Vacanze' && [2, 3].every((i) => gmail.MAILS[i].labels.has('Vacanze') && !gmail.MAILS[i].labels.has('\\Inbox'))); ok('stessa etichetta a mail di caselle diverse, creata dove mancava')
    await btn('Vacanze').click(); await rows(4); await shot('3-etichetta'); await p.getByLabel('Seleziona tutte').check(); await btn('Elimina').click()
    await until(() => mare.box === 'Trash' && casa.box === 'Trash' && gmail.MAILS[2].place === 'trash' && gmail.MAILS[3].place === 'trash')
    await nav('Cestino'); await rows(4); await p.getByLabel('Seleziona tutte').check(); await btn('Rimetti a posto').click(); await until(() => mare.box === 'Vacanze' && gmail.MAILS[3].labels.has('Vacanze')); ok('cestino e ritorno, tutte insieme')
    await btn('Vacanze').click(); await rows(4); await btn('Cambia nome').click(); await p.getByRole('textbox', { name: 'Nome' }).fill('Mare'); await btn('Salva').click(); await btn('Mare').waitFor()
    await until(() => mare.box === 'Mare' && gmail.LABELS.has('Mare') && !gmail.LABELS.has('Vacanze') && !('Vacanze' in BOXES)); await rows(4); ok('etichetta rinominata in tutte e due')
    await btn('Elimina etichetta').click(); await dlg('Elimina etichetta').click(); await until(() => !('Mare' in BOXES) && !gmail.LABELS.has('Mare'))
    assert.equal(mare.box, 'Archive'); assert.equal(casa.box, 'Archive'); assert.equal(MAILS.length, 6); ok('etichetta eliminata: su Yahoo le mail passano prima in archivio')
    await nav('Archivio'); await p.getByText('Saluti dal mare').waitFor(); await p.getByText('Acqua dicembre').waitFor()
    await p.getByLabel('Cerca').fill('acqua dicembre'); await rows(1); await row('Acqua dicembre').locator('.row').click(); await p.getByText('Importo').waitFor(); ok('ricerca su Yahoo'); await btn('Indietro').click(); await btn('Cancella').click()
    await btn('Scrivi').click(); await p.getByLabel('Da', { exact: true }).selectOption('nonno@yahoo.example'); await p.getByLabel('A chi').pressSequentially('leon'); await p.getByRole('option', { name: 'Leonarda' }).click(); await btn('Indietro').click(); await btn('Butta via').click(); ok('indirizzi da tutte le caselle')
    await app.close(); down = true; for (const x of socks) x.destroy(); [app, p] = await start()
    await p.getByText('nonno@yahoo.example: Non riesco a collegarmi a Yahoo').waitFor(); await nav('Archivio'); await p.getByText('Vecchia bolletta').waitFor(); await p.getByText('Saluti dal mare').waitFor(); await shot('4-yahoo-fermo'); ok('Yahoo fermo: Gmail funziona e di Yahoo resta la copia')
    down = false; await btn('Impostazioni').click(); await btn('Aggiorna').click(); await p.waitForFunction(() => !document.querySelector('.problem')); ok('Yahoo torna')
    const since = (n, what) => commands.slice(n).filter((c) => what.test(c)).length
    const refresh = async () => { await btn('Impostazioni').click(); await btn('Aggiorna').click(); await p.waitForTimeout(700) }
    await nav('Ricevute'); await p.waitForTimeout(500); await nav('Archivio'); await p.getByText('Saluti dal mare').waitFor(); await p.waitForTimeout(500)
    let from = commands.length; await refresh(); assert(since(from, /FETCH/) > 0); assert.equal(since(from, /ENVELOPE|BODYSTRUCTURE/), 0); ok('le mail già viste non si riscaricano')
    from = commands.length; await nav('Ricevute'); await nav('Archivio'); await p.waitForTimeout(700); assert.equal(since(from, /(EXAMINE|SELECT).*Bollette/), 0); ok('l’archivio appena letto non si rilegge')
    from = commands.length; await row('Saluti dal mare').locator('.row').click(); await p.getByText('Qui si sta bene').waitFor(); await btn('Indietro').click(); await p.waitForTimeout(300); assert.equal(since(from, /BODY\.PEEK/), 0); ok('il testo già letto non si riscarica')
    limit = true; for (const x of socks) x.destroy(); from = commands.length
    for (let i = 0; i < 4; i++) await refresh()
    await p.getByText('Yahoo ha ricevuto troppe richieste').waitFor(); await p.getByText('Saluti dal mare').waitFor(); assert.equal(since(from, /^(LOGIN|AUTH)/), 1); ok('Yahoo chiede una pausa: un tentativo solo, le mail restano')
    await app.close(); [app, p] = await start(); await p.getByText('Riprovo da solo alle').waitFor(); await refresh(); assert.equal(since(from, /^(LOGIN|AUTH)/), 1); await shot('6-pausa'); ok('la pausa vale anche dopo aver riaperto Posta')
    await nav('Archivio'); await row('Saluti dal mare').waitFor(); await btn('Elimina: Saluti dal mare').click(); await row('Saluti dal mare').waitFor({ state: 'detached' }); await p.waitForTimeout(300); assert.equal(mare.box, 'Archive'); assert(fs.existsSync(path.join(dir, 'sospesi.bin')))
    await app.close(); [app, p] = await start(); await nav('Archivio'); await row('Acqua dicembre').waitFor(); assert.equal(await row('Saluti dal mare').count(), 0); assert.equal(since(from, /^(LOGIN|AUTH)/), 1); ok('eliminata durante la pausa: ricordata alla riapertura')
    limit = false; await btn('Impostazioni').click(); await btn('Aggiungi casella').click(); await btn('Yahoo').click(); await p.getByLabel('Indirizzo Yahoo').fill('nonno@yahoo.example'); await p.getByLabel('Password per le app').fill('yahooyahooyahoo1'); await btn('Collega').click()
    await p.waitForFunction(() => !document.querySelector('.problem') && !document.querySelector('dialog')); ok('ricollegata, la pausa finisce')
    await until(() => mare.box === 'Trash'); await until(() => !fs.existsSync(path.join(dir, 'sospesi.bin'))); await nav('Cestino'); await row('Saluti dal mare').waitFor(); ok('l’operazione in sospeso arriva a Yahoo')
    await btn('Impostazioni').click(); await shot('5-impostazioni'); await btn('Scollega nonno@yahoo.example').click(); await btn('Scollega casella').click(); await btn('Impostazioni').click(); await btn('Scollega io@gmail.example').waitFor(); assert.equal(await btn('Scollega nonno@yahoo.example').count(), 0); await btn('Chiudi senza salvare').click()
    await nav('Archivio'); await p.getByText('Vecchia bolletta').waitFor(); assert.equal(await p.getByText('Acqua dicembre').count(), 0)
    const left = await app.evaluate(({ safeStorage }, d) => ['casella.bin', 'copia.bin'].map((f) => safeStorage.decryptString(process.getBuiltinModule('fs').readFileSync(d + '/' + f))).join(''), dir)
    assert(left.includes('io@gmail.example') && !/nonno@yahoo|yahooyahoo|Acqua dicembre/.test(left)); ok('Yahoo scollegato senza lasciare password o mail')
    const bad = commands.filter((c) => /^(UID )?EXPUNGE|^CLOSE\b|\\Deleted/i.test(c)); assert.deepEqual(bad, []); ok('niente cancellato per sempre')
    console.log('TUTTO OK')
  } catch (e) {
    await shot('errore').catch(() => {})
    console.log('FALLITO', e.message, '\n', commands.map((c) => c.replace(/^(LOGIN|AUTH).*/i, '$1 …')).slice(-25).join('\n ')); process.exitCode = 1
  } finally { await app.close().catch(() => {}); for (const x of socks) x.destroy(); servers.forEach((s) => s.close()); images.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
})()
