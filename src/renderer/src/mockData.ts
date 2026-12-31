import type { Mail } from './types'

// Mail inventate per la tappa 1. Verranno sostituite dalla posta vera nella tappa 2.
const ME = 'nonno@posta.example'

type Seed = Partial<Mail> & Pick<Mail, 'from' | 'address' | 'subject' | 'body' | 'date'>

const seeds: Seed[] = [
  {
    from: 'Ufficio Tributi',
    address: 'tributi@comune.example',
    subject: 'Richiesta documenti per la pratica 1182',
    body: 'Gentile contribuente,\n\nper completare la pratica le chiediamo di inviarci il modulo allegato, compilato e firmato, insieme a una copia del documento di identità.\n\nPuò rispondere direttamente a questa mail.\n\nCordiali saluti\nUfficio Tributi',
    date: '2026-12-30T09:12:00',
    unread: true,
    attachments: [
      { name: 'Modulo pratica 1182.pdf', size: '240 KB' },
      { name: 'Istruzioni.pdf', size: '96 KB' }
    ]
  },
  {
    from: 'Giulia',
    address: 'giulia@famiglia.example',
    subject: 'Pranzo di Capodanno',
    body: 'Ciao nonno!\n\nCi vediamo da noi alle 12:30. Porto io il dolce, tu pensa solo a venire.\n\nUn abbraccio\nGiulia',
    date: '2026-12-30T08:03:00',
    unread: true
  },
  {
    from: 'Banca Esempio',
    address: 'avvisi@banca.example',
    subject: 'Il suo estratto conto è disponibile',
    body: 'Gentile cliente,\n\nin allegato trova l’estratto conto del quarto trimestre.\n\nSi trova anche su https://www.banca.example/area-clienti/documenti/2026/t4?codice=8f3a91c7d2&origine=mail.\n\nCordiali saluti',
    date: '2026-12-28T16:40:00',
    attachments: [{ name: 'Estratto conto T4 2026.pdf', size: '310 KB' }]
  },
  {
    from: 'Studio Medico',
    address: 'segreteria@studiomedico.example',
    subject: 'Conferma appuntamento del 14 gennaio',
    body: 'Buongiorno,\n\nconfermiamo la visita di giovedì 14 gennaio alle ore 10:00.\nPorti con sé la tessera sanitaria e gli ultimi esami.\n\nLa segreteria',
    date: '2026-12-22T11:25:00'
  },
  {
    from: 'Luce e Gas',
    address: 'bollette@energia.example',
    subject: 'Bolletta di novembre',
    body: 'Gentile cliente,\n\nin allegato la bolletta di novembre. L’importo sarà addebitato sul conto corrente.',
    date: '2026-12-10T07:30:00',
    folder: 'archive',
    attachments: [{ name: 'Bolletta novembre.pdf', size: '180 KB' }]
  },
  {
    from: 'Amministratore Condominio',
    address: 'studio@condominio.example',
    subject: 'Verbale dell’assemblea',
    body: 'Buongiorno a tutti,\n\ninvio in allegato il verbale dell’ultima assemblea.\n\nCordiali saluti',
    date: '2026-11-19T18:05:00',
    folder: 'archive',
    attachments: [{ name: 'Verbale assemblea.pdf', size: '420 KB' }]
  },
  {
    from: 'Io',
    address: ME,
    to: 'segreteria@studiomedico.example',
    subject: 'Invio esami del sangue',
    body: 'Buongiorno,\n\ninvio in allegato gli esami richiesti.\n\nCordiali saluti',
    date: '2026-12-21T10:15:00',
    folder: 'sent',
    attachments: [{ name: 'Esami.pdf', size: '1,2 MB' }]
  },
  {
    from: 'Super Premio',
    address: 'vinci@premio.example',
    subject: 'HAI VINTO!!! Rispondi subito',
    body: 'Congratulazioni, hai vinto un premio. Invia subito i tuoi dati.',
    date: '2026-12-27T03:11:00',
    folder: 'spam'
  }
]

seeds.push({
  from: 'Negozio Esempio',
  address: 'offerte@negozio.example',
  subject: 'Saldi di fine anno',
  body: 'Tutto scontato fino al 6 gennaio.',
  date: '2026-12-29T10:00:00',
  tab: 'promotions'
})

export const mockMails: Mail[] = seeds.map((seed, i) => ({
  id: `finta-${i}`,
  folder: 'inbox',
  categoryIds: [],
  to: ME,
  unread: false,
  attachments: [],
  ...seed
}))

export const MY_ADDRESS = ME
