import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { build } from 'vite'

const ROOT = path.resolve('extensions/atlas-flow-lipsync')
const SRC = path.join(ROOT, 'src')
const DIST = path.join(ROOT, 'dist')

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

/** Gera ícone PNG nítido do Atlas Flow (fundo escuro + anel esmeralda) sem dependências externas. */
function generateIconPng(size) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rows = []
  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  const outerR = size * 0.46
  const ringR = size * 0.32
  const innerR = size * 0.16

  for (let y = 0; y < size; y += 1) {
    const row = Buffer.alloc(1 + size * 4)
    row[0] = 0 // filter none
    for (let x = 0; x < size; x += 1) {
      const dx = x - cx
      const dy = y - cy
      const dist = Math.hypot(dx, dy)
      const offset = 1 + x * 4

      if (dist > outerR) {
        row[offset] = 0
        row[offset + 1] = 0
        row[offset + 2] = 0
        row[offset + 3] = 0
      } else if (dist <= ringR && dist >= innerR) {
        // Esmeralda Atlas (#35e58b)
        row[offset] = 53
        row[offset + 1] = 229
        row[offset + 2] = 139
        row[offset + 3] = 255
      } else {
        // Fundo escuro (#0e141c)
        row[offset] = 14
        row[offset + 1] = 20
        row[offset + 2] = 28
        row[offset + 3] = 255
      }
    }
    rows.push(row)
  }

  const compressed = zlib.deflateSync(Buffer.concat(rows))
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

async function bundleEntry(entryFile, outName, format) {
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: DIST,
      emptyOutDir: false,
      target: 'chrome120',
      minify: true,
      lib: {
        entry: entryFile,
        formats: [format],
        name: outName.replace(/\.js$/, ''),
        fileName: () => outName,
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  })
}

async function main() {
  fs.rmSync(DIST, { recursive: true, force: true })
  fs.mkdirSync(path.join(DIST, 'icons'), { recursive: true })

  await bundleEntry(path.join(SRC, 'background', 'serviceWorker.ts'), 'background.js', 'es')
  await bundleEntry(path.join(SRC, 'content', 'flowDomAdapter.ts'), 'content.js', 'iife')
  await bundleEntry(path.join(SRC, 'sidepanel', 'sidepanel.ts'), 'sidepanel.js', 'es')

  fs.copyFileSync(path.join(ROOT, 'manifest.json'), path.join(DIST, 'manifest.json'))
  fs.copyFileSync(path.join(SRC, 'sidepanel', 'sidepanel.html'), path.join(DIST, 'sidepanel.html'))
  fs.copyFileSync(path.join(SRC, 'sidepanel', 'sidepanel.css'), path.join(DIST, 'sidepanel.css'))

  for (const size of [16, 48, 128]) {
    fs.writeFileSync(path.join(DIST, 'icons', `icon${size}.png`), generateIconPng(size))
  }

  console.log('[atlas-flow-extension] Build concluído em:', DIST)
}

main().catch((error) => {
  console.error('[atlas-flow-extension] Erro no build:', error)
  process.exit(1)
})
