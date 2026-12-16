/**
 * Gera os bitmaps oficiais do instalador Windows (NSIS) com a identidade visual
 * Luz ambiente do Atlas Studio:
 *   - build/installerSidebar.bmp  (164x314, 24-bit BMP — Boas-vindas e Conclusão)
 *   - build/installerHeader.bmp   (150x57,  24-bit BMP — Cabeçalho das páginas internas)
 *
 * Renderiza HTML+CSS+fontes reais em 2x (supersampling) via Chrome/Edge headless e converte
 * para BMP 24-bit descomprimido (`bgr24`) via ffmpeg-static com downscale Lanczos.
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ffmpegPath from 'ffmpeg-static'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const buildDir = path.join(root, 'build')

function findChromium() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  throw new Error('Chrome ou Edge não encontrado para renderizar as artes do instalador.')
}

function toDataUri(relPath, mime) {
  const buf = fs.readFileSync(path.join(root, relPath))
  return `data:${mime};base64,${buf.toString('base64')}`
}

const logoMarkUri = toDataUri('src/renderer/assets/brand/logo-mark.png', 'image/png')
const archivoFontUri = toDataUri('src/renderer/assets/fonts/archivo/Archivo-Variable.ttf', 'font/ttf')
const serifItalicFontUri = toDataUri('src/renderer/assets/fonts/instrument-serif/InstrumentSerif-Italic.ttf', 'font/ttf')

const sidebarHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<style>
  @font-face {
    font-family: 'Archivo';
    src: url('${archivoFontUri}') format('truetype');
    font-weight: 100 900;
  }
  @font-face {
    font-family: 'Instrument Serif';
    src: url('${serifItalicFontUri}') format('truetype');
    font-style: italic;
    font-weight: 400;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 164px;
    height: 314px;
    overflow: hidden;
    background: #0f0d0d;
    color: #fffaf7;
    font-family: 'Archivo', 'Segoe UI', sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: 164px;
    height: 314px;
    background:
      radial-gradient(155px 150px at 50% 42%, rgba(255, 90, 54, 0.24) 0%, rgba(255, 115, 82, 0.08) 42%, rgba(15, 13, 13, 0) 74%),
      radial-gradient(120px 100px at 50% 88%, rgba(255, 177, 153, 0.10) 0%, rgba(5, 4, 4, 0) 70%),
      linear-gradient(180deg, #070505 0%, #0d0a0a 48%, #0f0d0d 100%);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    padding: 20px 14px 18px 14px;
    border-right: 1px solid #272121;
  }
  .top-accent {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 2px;
    background: linear-gradient(90deg, rgba(255,90,54,0) 0%, #ff5a36 50%, rgba(255,177,153,0.4) 100%);
  }
  .eyebrow {
    font-size: 7.5px;
    font-weight: 600;
    letter-spacing: 0.22em;
    text-transform: uppercase;
    color: #ffb199;
    opacity: 0.9;
    text-align: center;
  }
  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    margin-top: -6px;
  }
  .emblem-wrap {
    position: relative;
    width: 98px;
    height: 98px;
    border-radius: 22px;
    overflow: hidden;
    box-shadow:
      0 0 0 1px rgba(255, 177, 153, 0.18),
      0 12px 30px rgba(0, 0, 0, 0.72),
      0 0 28px rgba(255, 90, 54, 0.22);
  }
  .emblem-wrap img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .wordmark {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
  }
  .brand-title {
    font-size: 16px;
    font-weight: 800;
    letter-spacing: 0.24em;
    text-indent: 0.24em;
    color: #fffaf7;
    line-height: 1;
  }
  .brand-sub {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 7.5px;
    font-weight: 600;
    letter-spacing: 0.34em;
    text-indent: 0.34em;
    color: #ffb199;
    line-height: 1;
  }
  .brand-sub::before,
  .brand-sub::after {
    content: '';
    width: 12px;
    height: 1px;
    background: linear-gradient(90deg, transparent, rgba(255, 177, 153, 0.55));
  }
  .brand-sub::after {
    background: linear-gradient(90deg, rgba(255, 177, 153, 0.55), transparent);
  }
  .wave {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    height: 18px;
    margin-top: 2px;
  }
  .bar {
    width: 2px;
    border-radius: 2px;
    background: linear-gradient(180deg, #ffd9cc 0%, #ff5a36 100%);
    opacity: 0.82;
  }
  .footer {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: 100%;
  }
  .rule {
    width: 48px;
    height: 1px;
    background: linear-gradient(90deg, transparent, #ff5a36, transparent);
    opacity: 0.75;
  }
  .tagline {
    font-family: 'Instrument Serif', Georgia, serif;
    font-style: italic;
    font-size: 13px;
    line-height: 1.2;
    color: #faf6f4;
    text-align: center;
    opacity: 0.94;
  }
  .subnote {
    font-size: 7px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #a0948f;
    text-align: center;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="top-accent"></div>
    <div class="eyebrow">DIREÇÃO AUDIOVISUAL</div>
    <div class="hero">
      <div class="emblem-wrap">
        <img src="${logoMarkUri}" alt="Atlas Studio" />
      </div>
      <div class="wordmark">
        <div class="brand-title">ATLAS</div>
        <div class="brand-sub">STUDIO</div>
      </div>
      <div class="wave">
        <div class="bar" style="height:4px;opacity:.35"></div>
        <div class="bar" style="height:8px;opacity:.55"></div>
        <div class="bar" style="height:13px;opacity:.85"></div>
        <div class="bar" style="height:18px;opacity:1"></div>
        <div class="bar" style="height:12px;opacity:.8"></div>
        <div class="bar" style="height:16px;opacity:.92"></div>
        <div class="bar" style="height:9px;opacity:.6"></div>
        <div class="bar" style="height:5px;opacity:.4"></div>
      </div>
    </div>
    <div class="footer">
      <div class="rule"></div>
      <div class="tagline">Toda música merece<br/>um filme.</div>
      <div class="subnote">CLIPE IA · FLOW · EDITOR</div>
    </div>
  </div>
</body>
</html>`

const headerHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<style>
  @font-face {
    font-family: 'Archivo';
    src: url('${archivoFontUri}') format('truetype');
    font-weight: 100 900;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 150px;
    height: 57px;
    overflow: hidden;
    background: #0f0d0d;
    color: #fffaf7;
    font-family: 'Archivo', 'Segoe UI', sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: 150px;
    height: 57px;
    background:
      radial-gradient(64px 54px at 84% 50%, rgba(255, 90, 54, 0.22) 0%, rgba(15, 13, 13, 0) 72%),
      #0f0d0d;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 9px;
    padding: 0 12px;
  }
  .bottom-line {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 1px;
    background: linear-gradient(90deg, rgba(255,90,54,0) 0%, rgba(255,90,54,0.45) 65%, rgba(255,177,153,0.7) 100%);
  }
  .text {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
  }
  .t1 {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.2em;
    color: #fffaf7;
    line-height: 1;
  }
  .t2 {
    font-size: 6.5px;
    font-weight: 600;
    letter-spacing: 0.28em;
    color: #ffb199;
    line-height: 1;
  }
  .icon {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    overflow: hidden;
    flex-shrink: 0;
    box-shadow: 0 0 0 1px rgba(255, 177, 153, 0.22), 0 4px 12px rgba(0, 0, 0, 0.65);
  }
  .icon img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="text">
      <div class="t1">ATLAS</div>
      <div class="t2">STUDIO</div>
    </div>
    <div class="icon">
      <img src="${logoMarkUri}" alt="Atlas Studio" />
    </div>
    <div class="bottom-line"></div>
  </div>
</body>
</html>`

const chrome = findChromium()
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-installer-art-'))

function renderBitmap({ name, html, width, height, outBmp, previewPng }) {
  const htmlPath = path.join(tmpDir, `${name}.html`)
  const rawPng = path.join(tmpDir, `${name}_2x.png`)
  fs.writeFileSync(htmlPath, html, 'utf8')

  execFileSync(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-sandbox',
      '--force-device-scale-factor=2',
      `--window-size=${width},${height}`,
      `--screenshot=${rawPng}`,
      `file:///${htmlPath.replace(/\\/g, '/')}`,
    ],
    { stdio: 'pipe', timeout: 30_000 },
  )

  // Converte para BMP 24-bit descomprimido (bgr24) compatível com NSIS Win32 LoadImage
  execFileSync(
    ffmpegPath,
    [
      '-y',
      '-v', 'error',
      '-i', rawPng,
      '-vf', `scale=${width}:${height}:flags=lanczos`,
      '-pix_fmt', 'bgr24',
      outBmp,
    ],
    { stdio: 'pipe', timeout: 20_000 },
  )

  if (previewPng) {
    fs.copyFileSync(rawPng, previewPng)
  }

  const buf = fs.readFileSync(outBmp)
  const magic = buf.subarray(0, 2).toString('ascii')
  const bmpW = buf.readInt32LE(18)
  const bmpH = Math.abs(buf.readInt32LE(22))
  const bpp = buf.readUInt16LE(28)
  if (magic !== 'BM' || bmpW !== width || bmpH !== height || bpp !== 24) {
    throw new Error(`BMP inválido em ${outBmp}: magic=${magic} ${bmpW}x${bmpH} ${bpp}bpp`)
  }
  console.log(`[installer-art] Gerado ${path.relative(root, outBmp)} (${bmpW}x${bmpH}, ${bpp}-bit BMP, ${buf.length} bytes)`)
}

try {
  fs.mkdirSync(buildDir, { recursive: true })
  const previewDir = process.env.ATLAS_INSTALLER_PREVIEW_DIR || null
  if (previewDir) fs.mkdirSync(previewDir, { recursive: true })

  renderBitmap({
    name: 'sidebar',
    html: sidebarHtml,
    width: 164,
    height: 314,
    outBmp: path.join(buildDir, 'installerSidebar.bmp'),
    previewPng: previewDir ? path.join(previewDir, 'installerSidebar_preview.png') : null,
  })
  renderBitmap({
    name: 'header',
    html: headerHtml,
    width: 150,
    height: 57,
    outBmp: path.join(buildDir, 'installerHeader.bmp'),
    previewPng: previewDir ? path.join(previewDir, 'installerHeader_preview.png') : null,
  })
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
