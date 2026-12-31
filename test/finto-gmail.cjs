// Finto Gmail per le prove: IMAP con le sue estensioni e SMTP.
const PDF = Buffer.from('%PDF-1.4 documento di prova')
const PATHS = { INBOX: 'INBOX', '[Gmail]/Tutti i messaggi': '\\All', '[Gmail]/Posta inviata': '\\Sent', '[Gmail]/Cestino': '\\Trash', '[Gmail]/Spam': '\\Junk' }
const env = (subject, name, box) => `("Wed, 30 Dec 2026 09:00:00 +0100" "${subject}" (("${name}" NIL "${box}" "prova.example")) NIL NIL ((NIL NIL "io" "gmail.example")) NIL NIL NIL "<${box}@prova>")`
const pdf = '("APPLICATION" "PDF" ("NAME" "Modulo.pdf") NIL NIL "BASE64" 40 NIL ("ATTACHMENT" ("FILENAME" "Modulo.pdf")) NIL)'
const exe = '("APPLICATION" "OCTET-STREAM" ("NAME" "gioco.exe") NIL NIL "BASE64" 40 NIL ("ATTACHMENT" ("FILENAME" "gioco.exe")) NIL)'
const text = (sub, n) => `("TEXT" "${sub}" ("CHARSET" "UTF-8") NIL NIL "8BIT" ${n} 1 NIL NIL NIL)`
const LINKS = '<div style="display:none">Testo nascosto</div><p>Testo della bolletta</p><table><tr><td><a href="https://clic.example/' + 'a1b2'.repeat(60) + '"><p>Paga ora</p></a></td></tr></table>' +
  '<p>Sito: <a href="http://altrove.example/x">www.banca.example</a></p><a href="https://foto.example/"><img src="http://spia.example/y.png" alt="Vedi le foto"></a><a href="https://vuoto.example/"><img src="http://spia.example/z.png"></a>' +
  '<p><a href="mailto:luce@prova.example?subject=Aiuto">Scrivici</a> <a href="javascript:x()">Trucco</a></p>'
const MAILS = {
  1: { labels: '', flags: '\\Seen', env: env('Vecchia bolletta', 'Luce', 'luce'), body: `((${text('PLAIN', 20)}${text('HTML', 20)} "ALTERNATIVE" NIL NIL NIL)${pdf} "MIXED" NIL NIL NIL)`, parts: { 1.1: 'Testo della bolletta https://clic.example/' + 'a1b2'.repeat(60), 1.2: LINKS, 2: PDF.toString('base64') } },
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
const state = { refuse: false }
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
      else if (up.startsWith('AUTH')) send(Buffer.from(line.split(' ')[2], 'base64').toString().match(/(abcdefghijklmnop|yahooyahooyahoo1)$/) ? '235 ok' : '535 no')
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
      if (state.refuse) return done('NO rifiutato')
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
        : /\bUID \d+:\*/.test(up.slice(4)) ? !MAILS[id].seen && id >= Number(up.slice(4).match(/UID (\d+):/)[1])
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
        if (up.includes('INTERNALDATE')) out.push(`INTERNALDATE "${m.date ?? `2${id}-Dec-2026 09:00:00 +0100`}"`)
        if (up.includes('X-GM-LABELS')) out.push(`X-GM-LABELS (${[...m.labels].map((l) => JSON.stringify(enc(l))).join(' ')})`)
        if (up.includes('ENVELOPE')) out.push(`ENVELOPE ${m.env}`)
        if (up.includes('BODYSTRUCTURE')) out.push(`BODYSTRUCTURE ${m.body}`)
        if (up.includes('RFC822.SIZE')) out.push(`RFC822.SIZE ${500 + Object.values(m.parts).reduce((n, x) => n + x.length, 0)}`)
        for (const [, sec, from, len] of up.matchAll(/BODY\.PEEK\[([\d.]*(?:MIME|HEADER|TEXT)?)\](?:<(\d+)\.(\d+)>)?/g)) {
          const base = sec.replace(/\.?(MIME|HEADER)$/, '')
          let data = Buffer.from(/MIME|HEADER/.test(sec)
            ? `Content-Type: ${/^\d$/.test(base) && base !== '1' ? 'application/pdf' : 'text/plain; charset=utf-8'}\r\nContent-Transfer-Encoding: ${base === '2' || base === '3' || (m.files && Number(base) > 1) ? 'base64' : '8bit'}\r\n\r\n`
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

module.exports = { PDF, MAILS, LABELS, commands, sent, state, serve, serveSmtp, env, text, words, unq }
