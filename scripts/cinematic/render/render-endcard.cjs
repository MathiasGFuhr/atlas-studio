/**
 * Renderiza a composição do ato final (endCardComposition.ts) quadro a quadro, com tempo determinístico.
 *
 * Roda dentro do Electron (offscreen): carrega uma página que importa o bundle da composição, desenha o quadro
 * `u = i / fps` num canvas e devolve o PNG. Nenhum relógio real participa, então o master é reproduzível.
 *
 * Uso (o electron do checkout principal serve só como runtime, nada nele é alterado):
 *   esbuild src/renderer/components/cinematic/endCardComposition.ts --bundle --format=esm --outfile=<build>/endCard.js
 *   electron scripts/cinematic/render/render-endcard.cjs --bundle <build>/endCard.js --lockup <png> --out <dir>
 *            [--plate <png>] [--w 1920 --h 1080 --fps 24 --from 0 --to 4.5] [--stills 0.25,1.2,3.5]
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : def
}
const W = Number(opt('w', 1920))
const H = Number(opt('h', 1080))
const FPS = Number(opt('fps', 24))
const FROM = Number(opt('from', 0))
const TO = Number(opt('to', 4.5))
const OUT = path.resolve(opt('out', 'endcard-frames'))
const BUNDLE = path.resolve(opt('bundle'))
const LOCKUP = path.resolve(opt('lockup'))
const PLATE = opt('plate') ? path.resolve(opt('plate')) : null
const STILLS = opt('stills') ? opt('stills').split(',').map(Number) : null
const PREFIX = opt('prefix', 'f')
const AMBIENT = args.includes('--ambient')
// Fonte local (OFL) empacotada no repositório: a renderização não depende da internet.
const FONT_DIR = path.resolve(__dirname, '../../../src/renderer/assets/fonts/instrument-serif')
const FONT_ITALIC = path.join(FONT_DIR, 'InstrumentSerif-Italic.ttf')
const FONT_REGULAR = path.join(FONT_DIR, 'InstrumentSerif-Regular.ttf')

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const html = `<!doctype html><html><head><meta charset="utf-8">
<style>
@font-face{font-family:"Instrument Serif";font-style:italic;src:url(${JSON.stringify(pathToFileURL(FONT_ITALIC).href)}) format("truetype")}
@font-face{font-family:"Instrument Serif";font-style:normal;src:url(${JSON.stringify(pathToFileURL(FONT_REGULAR).href)}) format("truetype")}
html,body{margin:0;background:#030809}</style></head><body>
<canvas id="c" width="${W}" height="${H}"></canvas>
<script type="module">
import { createEndCard } from ${JSON.stringify(pathToFileURL(BUNDLE).href)};
const load = (src) => new Promise((ok, err) => { const i = new Image(); i.onload = () => ok(i); i.onerror = err; i.src = src; });
const lockup = await load(${JSON.stringify(pathToFileURL(LOCKUP).href)});
const plate = ${PLATE ? `await load(${JSON.stringify(pathToFileURL(PLATE).href)})` : 'null'};
try { await document.fonts.load('italic 48px "Instrument Serif"'); } catch {}
const fontOk = document.fonts.check('italic 48px "Instrument Serif"');
const card = createEndCard({ lockup, plate }, { ambientOnly: ${AMBIENT ? 'true' : 'false'} });
const ctx = document.getElementById('c').getContext('2d');
window.renderAt = (u) => { card.render(ctx, u); return document.getElementById('c').toDataURL('image/png'); };
window.ready = { fontOk };
</script></body></html>`
  const pagePath = path.join(OUT, '_page.html')
  fs.writeFileSync(pagePath, html)
  const win = new BrowserWindow({
    show: false,
    width: W,
    height: H,
    webPreferences: { offscreen: true, webSecurity: false, contextIsolation: true },
  })
  await win.loadFile(pagePath)
  let ready = null
  for (let i = 0; i < 200 && !ready; i++) {
    ready = await win.webContents.executeJavaScript('window.ready || null')
    if (!ready) await new Promise((r) => setTimeout(r, 100))
  }
  if (!ready) throw new Error('página da composição não ficou pronta')
  console.log('fonte Instrument Serif carregada:', ready.fontOk)
  const times = STILLS ?? Array.from({ length: Math.round((TO - FROM) * FPS) }, (_, i) => FROM + i / FPS)
  for (let i = 0; i < times.length; i++) {
    const url = await win.webContents.executeJavaScript(`window.renderAt(${times[i]})`)
    const name = STILLS ? `${PREFIX}_${String(times[i]).replace('.', '_')}.png` : `${PREFIX}_${String(i).padStart(4, '0')}.png`
    fs.writeFileSync(path.join(OUT, name), Buffer.from(url.split(',')[1], 'base64'))
  }
  fs.rmSync(pagePath, { force: true })
  console.log(`ok ${times.length} quadro(s) em ${OUT}`)
  app.quit()
}).catch((e) => {
  console.error(e)
  app.exit(1)
})
