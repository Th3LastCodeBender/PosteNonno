# make            avvia l'app
# make installer  crea il file da installare (Windows o Mac, secondo il computer)
# make test       prova automatica dell'interfaccia

ifeq ($(OS),Windows_NT)
  # Trova Node installato con scoop anche nei terminali aperti prima di installarlo.
  export PATH := $(USERPROFILE)\scoop\apps\nodejs-lts\current;$(PATH)
  ELECTRON := node_modules/electron/dist/electron.exe
  INSTALLER := installer
else
  ELECTRON := node_modules/electron/dist/Electron.app/Contents/MacOS/Electron
  INSTALLER := installer:mac
endif

DEPS := node_modules/.package-lock.json

.DEFAULT_GOAL := run
.PHONY: run installer test

run: $(DEPS)
	npm run dev

installer: $(DEPS)
	npm run $(INSTALLER)

test: $(DEPS)
	npm run build
	npm run test:ui -- $(ELECTRON) .
	npm run test:gmail -- $(ELECTRON) .

# Scarica le dipendenze solo la prima volta o quando cambiano.
$(DEPS): package-lock.json
	npm ci --no-audit --no-fund
	node node_modules/electron/install.js
