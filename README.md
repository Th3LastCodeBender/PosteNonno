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

## Tappe

1. Basi: finestra, layout, mail finte, installer
2. Lettura: Yahoo e Gmail (IMAP), allegati, indice di ricerca
3. Scrittura: invio (SMTP), risposte, controlli
4. Archivio: categorie salvate come cartelle sul server, copia locale
5. Scanner: PDF, poi OCR
6. Consegna: notifiche, aggiornamenti, prova dal vivo
