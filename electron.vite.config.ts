import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; font-src 'self'; base-uri 'none'; form-action 'none'"

const PDFJS = join(import.meta.dirname, 'node_modules/pdfjs-dist')
const PDFJS_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs']

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    worker: { format: 'es' },
    plugins: [
      react(),
      {
        // Caratteri e decodificatori che pdf.js legge solo quando un documento li chiede.
        name: 'posta-pdfjs',
        generateBundle() {
          for (const dir of PDFJS_DIRS)
            for (const name of readdirSync(join(PDFJS, dir)))
              this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${name}`, source: readFileSync(join(PDFJS, dir, name)) })
        },
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const [, dir, name] = /^\/pdfjs\/(\w+)\/([\w.-]+)$/.exec(req.url ?? '') ?? []
            if (!dir || !name || !PDFJS_DIRS.includes(dir) || !existsSync(join(PDFJS, dir, name))) return next()
            createReadStream(join(PDFJS, dir, name)).pipe(res)
          })
        }
      },
      {
        // Solo nella versione finale: in sviluppo bloccherebbe l'aggiornamento a caldo.
        name: 'posta-csp',
        apply: 'build',
        transformIndexHtml: () => [
          {
            tag: 'meta',
            attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
            injectTo: 'head-prepend'
          }
        ]
      }
    ]
  }
})
