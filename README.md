# Posta

App di posta semplice per Windows 10/11 e Mac.

    make                 avvia l'app (la prima volta scarica le dipendenze)
    make installer       crea l'installer
    make test            prova automatica

Senza make:

    npm install          una volta sola
    npm run dev          apre l'app in sviluppo
    npm run installer    crea l'installer Windows in dist/ (da Windows)
    npm run installer:mac    crea i due .dmg in dist/ (solo da un Mac)
    npm run test:ui -- <eseguibile>    prova automatica dell'interfaccia

Senza un Mac: su GitHub, Actions > "Installer Mac" > Run workflow.
I file .dmg: arm64 per i Mac con chip Apple (M1 e successivi), x64 per quelli Intel.

## Collegare le caselle

Si possono collegare più caselle, Gmail e Yahoo: la prima da Impostazioni > "Collega la posta", le altre da
Impostazioni > "Aggiungi casella". Le mail stanno tutte insieme; da Impostazioni se ne può mostrare una sola.

### Gmail

1. Attiva la verifica in due passaggi sull'account Google.
2. Nell'app: Impostazioni > "Collega la posta" > "Gmail" > "Apri la pagina di Google", crea una password per le app.
3. Inserisci indirizzo e password per le app (non quella solita).

### Yahoo

1. Nell'app scegli "Yahoo" > "Apri la pagina di Yahoo" e crea una password per le app (in Sicurezza).
2. Inserisci indirizzo e password per le app.

Su Yahoo le etichette sono cartelle, quindi ogni mail ne ha al massimo una. Eliminando un'etichetta le
sue mail passano prima in archivio. Reclam, Social e Aggiornamenti sono solo di Gmail:
le mail di Yahoo stanno in Principale.

### Cosa cambia nelle caselle

Quello che si fa nell'app succede anche su Gmail: le mail aperte risultano lette, "Archivia" le toglie
da Posta in arrivo, le etichette sono quelle di Gmail, "Elimina" sposta nel cestino. Niente viene cancellato
per sempre dall'app; Gmail svuota da solo il cestino dopo 30 giorni.
La password e la copia locale delle mail restano sul computer, cifrate dal sistema.

### Richieste e pause

Le mail già viste, i testi letti e gli indirizzi restano nella copia locale: a Gmail e Yahoo si chiede solo
quello che manca. Se un servizio rifiuta il collegamento, Posta aspetta prima di riprovare (fino a due ore),
anche se viene chiusa e riaperta; intanto si leggono le mail già scaricate.

### Cosa resta alla chiusura

La mail iniziata, con i suoi documenti, si ritrova riaprendo Posta. Se si archivia o si elimina senza internet,
o si chiude subito dopo, l'operazione resta in coda e riparte da sola. Bozza e coda sono in file cifrati.

## Lavorare con le mail

Ogni riga ha i pulsanti rapidi (letta o da leggere, archivia, elimina),
che compaiono passandoci sopra con il mouse. Con le caselle a sinistra si
selezionano più mail e i pulsanti sopra l'elenco valgono per tutte. In Ricevute ci sono le schede di
Gmail: Principale e Reclam (le Promozioni). Social e Aggiornamenti stanno in Principale; da Impostazioni si
può dar loro un filtro a parte.

I link nelle mail sono blu e si aprono nel browser; gli indirizzi lunghi si accorciano al nome del sito. Se le parole
di un link sono un indirizzo, si mostra quello dove porta davvero. Nello spam i link sono spenti.

Le etichette di Gmail sono nel menu a sinistra. "Archivia" archivia subito, senza domande, e si può annullare;
"Aggiungi a etichetta" fa scegliere l'etichetta e toglie la mail da Ricevute. Scrivendo il destinatario, l'app propone gli indirizzi delle ultime mille mail.

Le immagini dei mittenti arrivano da Gravatar (che riceve l'impronta dell'indirizzo) e da DuckDuckGo
(che riceve il dominio). Si spengono da Impostazioni.

## Tutorial

Sopra la ricerca ci sono delle domande ("Come scrivo un'email?"): una freccia gigante indica il pulsante da premere, un
passo alla volta. Un clic altrove o un tasto qualsiasi la toglie. I passi sono in `Guide.tsx`.

## Allegati

"Apri" mostra il documento dentro Posta, con "Più grande", "Più piccolo" e "Stampa": PDF (anche con password), foto
(anche HEIC degli iPhone), Word .docx, Excel (.xlsx, .xls), OpenDocument .ods, .csv e testi .txt. Non passa da nessun altro programma e non lascia copie sul disco.
Dei fogli di calcolo si vedono i valori, non colori e grafici; si stampa il foglio mostrato.
Gli altri (PowerPoint, .doc, .rtf, .odt, TIFF) si aprono ancora con il programma del computer.

## Aiuto a distanza

"Fatti aiutare" compare se sul computer è installato AnyDesk, e mostra il numero da dire a chi aiuta. Se AnyDesk non è
collegato, Posta lo apre. Posta legge solo numero e stato: non salva password e non dà permessi.

Da fare una volta, sul computer da aiutare: installare AnyDesk (non solo aprirlo), non impostare una password per
l'accesso non sorvegliato, e nelle impostazioni di sicurezza permettere solo il numero di chi aiuta.

## Aspetto

I caratteri si adattano all'altezza dello schermo: su un 1080p sono più piccoli che su un 1440p, in proporzione.
In fondo alle Impostazioni si legge la versione, con "Aggiorna Posta".

Da Impostazioni, l'ingranaggio in alto a destra, si scelgono la grandezza dei caratteri e il tema scuro, e si possono
nascondere i filtri sotto Ricevute (le mail compaiono tutte insieme) e le etichette (restano sulle mail),
"Seleziona tutte" e i titoli delle colonne. "Tutorial" toglie le domande sopra la ricerca. "Scrivi nuova email sopra Ricevute" sposta il pulsante dalla ricerca al menu a
sinistra. La finestra si sposta trascinando il titolo.

## Avvisi e aggiornamenti

Quando arriva una mail compare un avviso; un clic la apre. Reclam e Social non avvisano. Da
Impostazioni si può spegnere, oppure scegliere "Posta sempre accesa": si apre con il computer e
resta accesa vicino all'orologio anche a finestra chiusa.

Per pubblicare una versione nuova, con tutto già salvato in un commit:

    make pubblica

Aumenta il numero di versione e manda il tag a GitHub, che prepara gli installer e li mette in Releases.
Su Windows chi ha già Posta installata la scarica da sola appena la apre e la installa quando la chiude; con
"Posta sempre accesa" si aggiorna a finestra chiusa. Per non aspettare: Impostazioni > "Aggiorna Posta", e Posta si
chiude, si aggiorna e si riapre da sola (non mentre si scrive una mail). Su Mac un pulsante apre la pagina da cui scaricarla, perché l'app non ha la firma di Apple.

Gli installer non sono firmati: la prima volta Windows chiede conferma ("Ulteriori informazioni" >
"Esegui comunque"). Chi controlla l'account GitHub controlla gli aggiornamenti: tieni attiva la verifica in
due passaggi.

## Tappe

1. Basi: finestra, layout, mail finte, installer
2. Lettura: Gmail e Yahoo insieme (fatto: IMAP, allegati, ricerca)
3. Scrittura: invio (SMTP), risposte, controlli (fatto)
4. Archivio: categorie salvate come etichette su Gmail, copia locale (fatto)
5. Scanner di rete eSCL/AirScan, provato con Epson ET-2550: PDF (fatto), poi OCR
6. Consegna: notifiche e aggiornamenti (fatto), poi prova dal vivo
