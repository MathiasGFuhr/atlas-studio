/**
 * Visual Renaissance — Etapa 1. Prévia do renderer no navegador para a auditoria visual, SEM Electron, sem perfil
 * real e sem banco: API simulada (`auditMockApi.ts`) com fixtures extraídas de uma cópia do banco.
 *
 *   AUDIT_FIXTURE=<json> AUDIT_MEDIA_ROOTS="<pasta1>;<pasta2>" npx vite --config scripts/visual-audit/vite.audit.config.ts
 *
 * `atlas-media://local/?p=` é reescrito no navegador para `/__audit_media?p=`, servido SOMENTE LEITURA (GET/HEAD)
 * e somente dentro de AUDIT_MEDIA_ROOTS. Nenhum arquivo é escrito.
 */
import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const root = path.resolve(__dirname, '../..')
const fixturePath = process.env.AUDIT_FIXTURE ?? ''
const mediaRoots = (process.env.AUDIT_MEDIA_ROOTS ?? '')
  .split(';')
  .map((p) => p.trim())
  .filter(Boolean)
  .map((p) => path.resolve(p).toLowerCase())

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
}

/** Reescreve atlas-media:// no navegador (src/poster/fetch) — só na prévia de auditoria. */
const REWRITE_SNIPPET = `<script>(function(){
  var re=/^atlas-media:\\/\\/local\\/?\\?/i;
  function fix(v){return typeof v==='string'&&re.test(v)?v.replace(re,'/__audit_media?'):v}
  var sa=Element.prototype.setAttribute;
  Element.prototype.setAttribute=function(n,v){if(n==='src'||n==='poster'||n==='href')v=fix(v);return sa.call(this,n,v)};
  [HTMLImageElement,HTMLMediaElement,HTMLSourceElement].forEach(function(C){
    var d=Object.getOwnPropertyDescriptor(C.prototype,'src');if(!d||!d.set)return;
    Object.defineProperty(C.prototype,'src',{get:d.get,set:function(v){d.set.call(this,fix(v))},configurable:true});
  });
  var f=window.fetch;window.fetch=function(u,o){return f.call(this,fix(u),o)};
})();</script>`

const auditPreview = (): Plugin => ({
  name: 'atlas-visual-audit-preview',
  transformIndexHtml: (html) =>
    html
      .replace(/<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>/i, '')
      .replace('<head>', `<head>${REWRITE_SNIPPET}`),
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url ?? '/', 'http://audit.local')
      if (url.pathname === '/__audit_fixture.json') {
        if (!fixturePath || !fs.existsSync(fixturePath)) {
          res.statusCode = 404
          res.end('{}')
          return
        }
        res.setHeader('content-type', 'application/json')
        fs.createReadStream(fixturePath).pipe(res)
        return
      }
      if (url.pathname !== '/__audit_media') return next()
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405
        res.end()
        return
      }
      const target = path.resolve(url.searchParams.get('p') ?? '')
      const lower = target.toLowerCase()
      const allowed = mediaRoots.some((r) => lower.startsWith(r + path.sep))
      if (!allowed || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
        res.statusCode = 404
        res.end()
        return
      }
      const size = fs.statSync(target).size
      res.setHeader('content-type', MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream')
      res.setHeader('accept-ranges', 'bytes')
      const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '')
      if (range) {
        const start = range[1] ? Number(range[1]) : 0
        const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
        res.statusCode = 206
        res.setHeader('content-range', `bytes ${start}-${end}/${size}`)
        res.setHeader('content-length', String(end - start + 1))
        fs.createReadStream(target, { start, end }).pipe(res)
        return
      }
      res.setHeader('content-length', String(size))
      fs.createReadStream(target).pipe(res)
    })
  },
})

export default defineConfig({
  root,
  cacheDir: path.resolve(root, 'node_modules/.vite-visual-audit'),
  plugins: [auditPreview(), react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^@mocks\/mockApi$/, replacement: path.resolve(__dirname, 'auditMockApi.ts') },
      { find: '@shared', replacement: path.resolve(root, 'src/shared') },
      { find: '@mocks', replacement: path.resolve(root, 'mocks') },
      { find: '@', replacement: path.resolve(root, 'src/renderer') },
    ],
  },
  server: {
    port: 5192,
    host: '127.0.0.1',
    strictPort: true,
    open: false,
    // Mesmo cuidado da config principal: builds em paralelo travam arquivos dessas pastas (EBUSY no Windows).
    watch: { ignored: ['**/dist/**', '**/dist-electron/**', '**/release*/**', '**/docs/**', '**/resources/**'] },
  },
  optimizeDeps: { entries: ['index.html'] },
})
