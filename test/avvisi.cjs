// uso: npm run test:avvisi -- <electron> <cartella app>
// Avvisi per le mail nuove, app sempre pronta e aggiornamenti, tutto con server finti.
const { _electron } = require('playwright-core')
const assert = require('node:assert')
const { createHash } = require('node:crypto')
const fs = require('node:fs'), http = require('node:http'), net = require('node:net'), path = require('node:path'), os = require('node:os')
const { MAILS, serve, env, text } = require('./finto-gmail.cjs')

;(async () => {
  const [bin, appDir] = process.argv.slice(2)
  const socks = new Set()
  const server = net.createServer((x) => { socks.add(x); serve(x) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  // Finto installer: non viene mai avviato, si controlla solo che sia proposto quando è integro.
  const setup = Buffer.from('finto installer'), sha = createHash('sha512').update(setup).digest('base64')
  let hash = 'sbagliata', asked = 0, latest = '99.0.0'
  const site = http.createServer((q, r) => {
    if (q.url.startsWith('/latest.yml')) return r.end(`version: ${latest}\nfiles:\n  - url: Posta-99.exe\n    sha512: ${hash}\n    size: ${setup.length}\npath: Posta-99.exe\nsha512: ${hash}\nreleaseDate: '2026-12-30T10:00:00.000Z'\n`)
    if (q.url.startsWith('/Posta-99.exe') && !q.url.includes('blockmap')) { asked++; return r.end(setup) }
    r.writeHead(404); r.end()
  })
  await new Promise((r) => site.listen(0, '127.0.0.1', r))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'posta-test-'))
  fs.writeFileSync(path.join(dir, 'aggiornamenti.yml'), `provider: generic\nurl: http://127.0.0.1:${site.address().port}\nupdaterCacheDirName: posta-prova\n`)
  const start = async () => {
    const app = await _electron.launch({ executablePath: bin, args: [appDir, `--user-data-dir=${dir}`], env: { ...process.env, LOCALAPPDATA: path.join(dir, 'locale'),
      POSTA_TEST_IMAP: String(server.address().port), POSTA_TEST_IMAGES: 'http://127.0.0.1:9', POSTA_TEST_EVERY: '400', POSTA_TEST_UPDATE: path.join(dir, 'aggiornamenti.yml') } })
    const p = await app.firstWindow()
    p.setDefaultTimeout(8000)
    // Niente avvisi veri sullo schermo di chi lancia la prova.
    await app.evaluate(({ Notification }) => { globalThis.avvisi = []; Notification.prototype.show = function () { globalThis.avvisi.push(this) } })
    return [app, p]
  }
  const shots = path.join(__dirname, 'schermate')
  fs.mkdirSync(shots, { recursive: true })
  let [app, p] = await start()
  const ok = (t) => console.log('ok', t)
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const notes = () => app.evaluate(() => globalThis.avvisi.map((n) => [n.title, n.body]))
  const until = async (test, what) => { for (let i = 0; i < 80; i++) { if (await test()) return; await new Promise((r) => setTimeout(r, 100)) } assert.fail(what) }
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
  const now = () => { const [, d, m, y, t] = new Date().toUTCString().match(/, (\d+) (\w+) (\d+) ([\d:]+)/); return `${d}-${m}-${y} ${t} +0000` }
  const arrive = (id, subject, name, more = {}) => { MAILS[id] = { gid: '180000000000000000' + id, place: 'all', labels: new Set(['\\Inbox']), seen: false, date: now(), env: env(subject, name, name.toLowerCase()), body: text('PLAIN', 10), parts: { 1: 'Testo di ' + subject }, ...more } }
  try {
    await btn('Impostazioni').click(); await btn('Collega la posta').click(); await p.getByLabel('Indirizzo Gmail').fill('io@gmail.example'); await p.getByLabel('Password per le app').fill('abcdefghijklmnop'); await btn('Collega').click()
    await p.getByText('Perché no').waitFor(); await p.waitForTimeout(1500); assert.deepEqual(await notes(), []); ok('niente avvisi per le mail che c’erano già')
    arrive(10, 'Torta', 'Marta'); await until(async () => (await notes()).length === 1, 'avviso'); assert.deepEqual(await notes(), [['Mail da Marta', 'Torta']])
    await p.locator('.list .row', { hasText: 'Torta' }).waitFor(); ok('avviso e mail subito in elenco')
    arrive(11, 'Sconti', 'Negozio', { tab: 'promotions' }); arrive(12, 'Vecchia', 'Zio', { date: '01-Jan-2020 09:00:00 +0000' }); await p.waitForTimeout(1500); assert.equal((await notes()).length, 1); ok('promozioni e mail vecchie rimesse in Ricevute non avvisano')
    await app.evaluate(() => globalThis.avvisi[0].emit('click')); await p.getByText('Testo di Torta').waitFor(); ok('clic sull’avviso apre la mail')
    await btn('Rispondi').click(); await p.getByLabel('Messaggio').fill('Grazie'); arrive(13, 'Caffè'.replace('è', 'e'), 'Paolo'); await until(async () => (await notes()).length === 2, 'secondo avviso')
    await app.evaluate(() => globalThis.avvisi[1].emit('click')); await p.waitForTimeout(300); assert.equal(await p.getByLabel('Messaggio').inputValue(), 'Grazie'); ok('se sta scrivendo il testo resta')
    await btn('Indietro').click(); await btn('Butta via').click(); await btn('Indietro').click()
    for (const id of [14, 15, 16, 17]) arrive(id, 'Gruppo ' + id, 'Coro'); await until(async () => (await notes()).length >= 3, 'gruppo'); await p.waitForTimeout(800)
    const group = (await notes()).slice(2); assert(group.length === 1 ? /^4 mail nuove$/.test(group[0][0]) : group.length <= 4); ok('tante mail, pochi avvisi')

    await btn('Impostazioni').click(); await p.getByRole('switch', { name: 'Avvisa delle mail nuove', exact: true }).uncheck(); await p.getByRole('switch', { name: 'Posta sempre accesa', exact: true }).check(); await p.screenshot({ path: path.join(shots, 'avvisi-1-impostazioni.png') }); await btn('Chiudi').click(); await p.waitForFunction(() => !document.querySelector('dialog'))
    const before = (await notes()).length; arrive(18, 'Silenziosa', 'Ada'); await p.locator('.list .row', { hasText: 'Silenziosa' }).waitFor(); assert.equal((await notes()).length, before); ok('avvisi spenti: la mail arriva lo stesso')
    if (process.platform === 'win32') {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await until(async () => !(await visible()), 'nascosta'); ok('chiusa la finestra, Posta resta accesa')
      await app.evaluate(({ app }) => app.emit('second-instance')); await until(visible, 'riaperta'); ok('l’icona la riporta')
      assert.equal(await app.evaluate(({ app }) => app.getLoginItemSettings().openAtLogin), false); ok('in prova non si registra all’avvio')
      assert(asked > 0, 'non scaricato'); assert.equal(await p.getByText('versione nuova').count(), 0); ok('aggiornamento rovinato: non proposto')
      await btn('Impostazioni').click(); await btn('Aggiorna Posta').click(); await p.getByText('Non riesco ad aggiornare').waitFor(); await btn('Chiudi').click(); ok('aggiorna Posta: errore spiegato')
      hash = sha; asked = 0; await app.close(); [app, p] = await start()
      await app.evaluate(({ app }) => { globalThis.installata = 0; process.getBuiltinModule('module').createRequire(app.getAppPath() + '/package.json')('electron-updater').autoUpdater.quitAndInstall = () => { globalThis.installata++ } })
      const installed = () => app.evaluate(() => globalThis.installata), close = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()), reopen = () => app.evaluate(({ app }) => app.emit('second-instance'))
      await until(() => asked > 0, 'non scaricato'); await p.waitForTimeout(1200); assert.equal(await p.getByText('versione nuova').count(), 0); assert.equal(await installed(), 0); ok('aggiornamento scaricato subito, senza disturbare')
      const now = btn('Aggiorna Posta')
      latest = '0.0.1'; await btn('Impostazioni').click(); await now.click(); await p.getByText('Hai già l’ultima versione').waitFor(); assert.equal(await installed(), 0); ok('aggiorna Posta: è già l’ultima')
      latest = '99.0.0'; await now.click(); await p.getByText('Posta si chiude e si riapre').waitFor(); await p.screenshot({ path: path.join(shots, 'avvisi-3-aggiorna.png') }); assert.equal(await installed(), 0); await until(async () => (await installed()) === 1, 'non installato'); ok('aggiorna Posta: installa subito e riapre')
      await btn('Chiudi').click(); await btn('Impostazioni').click(); await now.click(); await p.getByText('Posta si chiude e si riapre').waitFor(); await btn('Chiudi').click(); await btn('Scrivi nuova email').click(); await p.waitForTimeout(2600); assert.equal(await installed(), 1)
      await btn('Impostazioni').click(); assert(await now.isDisabled()); await btn('Chiudi').click(); await btn('Indietro').click(); await app.evaluate(() => { globalThis.installata = 0 }); ok('aggiorna Posta: mai con una mail iniziata')
      await btn('Scrivi nuova email').click(); await p.getByLabel('Messaggio').fill('Bozza'); await close(); await p.waitForTimeout(1200); assert.equal(await installed(), 0); await reopen(); assert.equal(await p.getByLabel('Messaggio').inputValue(), 'Bozza'); await btn('Indietro').click(); await btn('Butta via').click(); ok('non si aggiorna con una mail iniziata')
      await close(); await until(async () => (await installed()) === 1, 'non installato'); ok('si aggiorna a finestra chiusa')
      await app.close(); [app, p] = await start(); await p.waitForTimeout(1000); assert.equal(await visible(), false); ok('riparte senza mostrarsi, e non ritenta da sola'); await app.evaluate(({ app }) => app.emit('second-instance')); await until(visible, 'riaperta')
      await btn('Impostazioni').click(); await p.getByRole('switch', { name: 'Posta sempre accesa', exact: true }).waitFor(); assert(await p.getByRole('switch', { name: 'Posta sempre accesa', exact: true }).isChecked()); assert(!(await p.getByRole('switch', { name: 'Avvisa delle mail nuove', exact: true }).isChecked())); ok('impostazioni ricordate')
    }
    console.log('TUTTO OK')
  } catch (e) {
    await p.screenshot({ path: path.join(shots, 'avvisi-errore.png') }).catch(() => {})
    console.log('FALLITO', e.message, await notes().catch(() => '')); process.exitCode = 1
  } finally { await app.close().catch(() => {}); for (const x of socks) x.destroy(); server.close(); site.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
})()
