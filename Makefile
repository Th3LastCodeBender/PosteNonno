# make            avvia l'app
# make installer  crea il file da installare (Windows o Mac, secondo il computer)
# make test       prova automatica dell'interfaccia
# make pubblica   pubblica una versione nuova: chi ha già Posta la riceve da sola

ifeq ($(OS),Windows_NT)
  # Trova Node installato con scoop anche nei terminali aperti prima di installarlo.
  export PATH := $(USERPROFILE)\scoop\apps\nodejs-lts\current;$(PATH)
  # npm.cmd e non npm: da Git Bash make avvierebbe lo script per Linux, che non parte.
  NPM := npm.cmd
  ELECTRON := node_modules/electron/dist/electron.exe
  INSTALLER := installer
else
  NPM := npm
  ELECTRON := node_modules/electron/dist/Electron.app/Contents/MacOS/Electron
  INSTALLER := installer:mac
endif

DEPS := node_modules/.package-lock.json

.DEFAULT_GOAL := run
.PHONY: run installer test pubblica

run: $(DEPS)
	$(NPM) run dev

installer: $(DEPS)
	$(NPM) run $(INSTALLER)

test: $(DEPS)
	$(NPM) run build
	$(NPM) run test:ui -- $(ELECTRON) .
	$(NPM) run test:gmail -- $(ELECTRON) .
	$(NPM) run test:yahoo -- $(ELECTRON) .
	$(NPM) run test:scanner -- $(ELECTRON) .
	$(NPM) run test:avvisi -- $(ELECTRON) .

pubblica:
	$(NPM) version patch -m "Versione %s"
	git push --follow-tags

# Scarica le dipendenze solo la prima volta o quando cambiano.
$(DEPS): package-lock.json
	$(NPM) ci --no-audit --no-fund
	node node_modules/electron/install.js
