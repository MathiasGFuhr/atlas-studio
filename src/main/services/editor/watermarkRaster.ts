/** Fontes do Atlas e recorte do PNG da marca d'água. */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { app } from 'electron'
import { runFfmpegResult } from '../audio/ffmpeg'
import { defaultCreativeRuntimeService } from '../creativeRuntime/CreativeRuntimeService'

const FONTS = [
  { family: 'Mark Archivo', file: 'archivo/Archivo-Variable.ttf', weight: '100 900' },
  { family: 'Mark Instrument', file: 'instrument-serif/InstrumentSerif-Regular.ttf', weight: '400' },
] as const

/**
 * Fontes do Atlas na pasta compartilhada que o motor de desenho tem permissão de ler.
 * No instalador elas ficam em `resources/fonts`; no desenvolvimento, na pasta da interface.
 */
export function watermarkFonts(runtimeHomeOverride?: string | null): Array<{ family: string; filePath: string; weight: string }> {
  const { fontsDir } = defaultCreativeRuntimeService.getPaths(runtimeHomeOverride)
  const root = typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  fs.mkdirSync(fontsDir, { recursive: true })
  return FONTS.map(({ family, file, weight }) => {
    const packaged = path.join(process.resourcesPath ?? '', 'fonts', file)
    const source = fs.existsSync(packaged) ? packaged : path.join(root, 'src', 'renderer', 'assets', 'fonts', file)
    const filePath = path.join(fontsDir, `atlas-${path.basename(file)}`)
    if (!fs.existsSync(filePath) || fs.statSync(filePath).size !== fs.statSync(source).size) {
      const temp = `${filePath}.${randomUUID()}.tmp`
      fs.copyFileSync(source, temp)
      fs.renameSync(temp, filePath)
    }
    return { family, filePath, weight }
  })
}

export function readPngSize(file: string): { width: number; height: number } | null {
  const head = Buffer.alloc(24), fd = fs.openSync(file, 'r')
  try { fs.readSync(fd, head, 0, 24, 0) } finally { fs.closeSync(fd) }
  if (head.toString('latin1', 1, 4) !== 'PNG') return null
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) }
}

/** Recorta a sobra transparente: a margem do canto passa a valer a partir da marca, e não da tela de desenho. */
export async function trimTransparentPng(source: string, target: string): Promise<void> {
  const size = readPngSize(source)
  if (!size) throw new Error('A marca d’água não saiu em PNG.')
  const raw = path.join(tmpdir(), `atlas-mark-${randomUUID()}.gray`)
  try {
    const alpha = await runFfmpegResult(
      ['-y', '-hide_banner', '-loglevel', 'error', '-i', source, '-frames:v', '1', '-vf', 'format=rgba,alphaextract,format=gray', '-f', 'rawvideo', raw],
      { timeoutMs: 20_000 },
    )
    if (alpha.code !== 0) throw new Error(`Falha ao medir a marca d’água: ${alpha.stderr.slice(-200)}`)
    const pixels = fs.readFileSync(raw), { width, height } = size
    let left = width, right = -1, top = height, bottom = -1
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (pixels[y * width + x]! < 48) continue
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
    }
    if (right < 0) throw new Error('A marca d’água saiu vazia.')
    // Folga para a sombra suave não ser cortada.
    const pad = 20
    left = Math.max(0, left - pad); top = Math.max(0, top - pad)
    right = Math.min(width - 1, right + pad); bottom = Math.min(height - 1, bottom + pad)
    const cut = await runFfmpegResult(
      ['-y', '-hide_banner', '-loglevel', 'error', '-i', source, '-frames:v', '1', '-vf',
        `format=rgba,crop=${right - left + 1}:${bottom - top + 1}:${left}:${top}`, '-c:v', 'png', '-f', 'image2', target],
      { timeoutMs: 20_000 },
    )
    if (cut.code !== 0 || !fs.existsSync(target)) throw new Error(`Falha ao recortar a marca d’água: ${cut.stderr.slice(-200)}`)
  } finally {
    fs.rmSync(raw, { force: true })
  }
}
