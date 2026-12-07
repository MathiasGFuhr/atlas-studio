/**
 * Atlas Studio — Design Lab Vite Preview Server
 * Serve o renderer com as fixtures isoladas do Design Lab (porta 5195, somente leitura).
 * Zero chamadas externas, zero acesso ao banco do piloto.
 */
import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const root = path.resolve(__dirname, '../..')
const defaultMediaRoot = 'D:\\Projetos\\AtlasStudio-Design-Data\\fixtures\\media'
const mediaRoots = (process.env.DESIGN_LAB_MEDIA_ROOTS ?? defaultMediaRoot)
  .split(';')
  .map((p) => p.trim())
  .filter(Boolean)
  .map((p) => path.resolve(p).toLowerCase())

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
}

const REWRITE_SNIPPET = `<script>(function(){
  var re=/^atlas-media:\\/\\/local\\/?\\?/i;
  function fix(v){return typeof v==='string'&&re.test(v)?v.replace(re,'/__design_lab_media?'):v}
  var sa=Element.prototype.setAttribute;
  Element.prototype.setAttribute=function(n,v){if(n==='src'||n==='poster'||n==='href')v=fix(v);return sa.call(this,n,v)};
  [HTMLImageElement,HTMLMediaElement,HTMLSourceElement].forEach(function(C){
    var d=Object.getOwnPropertyDescriptor(C.prototype,'src');if(!d||!d.set)return;
    Object.defineProperty(C.prototype,'src',{get:d.get,set:function(v){d.set.call(this,fix(v))},configurable:true});
  });
  var f=window.fetch;window.fetch=function(u,o){return f.call(this,fix(u),o)};
})();</script>`

const designLabPlugin = (): Plugin => ({
  name: 'atlas-design-lab-preview',
  transformIndexHtml: (html) =>
    html
      .replace(/<title>.*?<\/title>/i, '<title>ATLAS STUDIO — DESIGN LAB</title>')
      .replace(/<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>/i, '')
      .replace('<head>', `<head>${REWRITE_SNIPPET}`),
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url ?? '/', 'http://design-lab.local')
      if (url.pathname !== '/__design_lab_media') return next()
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405
        res.end()
        return
      }
      const target = path.resolve(url.searchParams.get('p') ?? '')
      const lower = target.toLowerCase()
      const allowed = mediaRoots.some((r) => lower.startsWith(r + path.sep) || lower === r)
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
  cacheDir: path.resolve('D:\\Projetos\\AtlasStudio-Design-Data\\cache\\vite-design-lab'),
  plugins: [designLabPlugin(), react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^@mocks\/mockApi$/, replacement: path.resolve(__dirname, 'designLabMockApi.ts') },
      { find: '@shared', replacement: path.resolve(root, 'src/shared') },
      { find: '@mocks', replacement: path.resolve(root, 'mocks') },
      { find: '@', replacement: path.resolve(root, 'src/renderer') },
    ],
  },
  server: {
    port: 5195,
    host: '127.0.0.1',
    strictPort: true,
    open: false,
    watch: { ignored: ['**/dist/**', '**/dist-electron/**', '**/release*/**', '**/docs/**', '**/resources/**'] },
  },
  optimizeDeps: { entries: ['index.html'] },
})
