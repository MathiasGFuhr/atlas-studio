/** Logotipos do próprio artista, achados na pasta dele, e quais servem de marca d'água. */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { runFfmpegResult } from '../audio/ffmpeg'
import { WATERMARK_INK } from '../../../shared/editor/watermarkDesign'

const SAMPLE_WIDTH = 480
const plain = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const isLogoFolder = (name: string) => /marcas?[\s_'’-]*d?[\s_'’-]*agua|water ?mark|^logos?\b|logotipo/.test(plain(name))

export function logoFiles(folder: string | null): string[] {
  if (!folder || !path.isAbsolute(folder)) return []
  try {
    return fs.readdirSync(folder, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.(png|webp)$/i.test(e.name))
      .map((e) => path.join(folder, e.name))
      .filter((file) => { const { size } = fs.statSync(file); return size > 0 && size <= 50 * 1024 * 1024 })
      .sort()
  } catch {
    return []
  }
}

/** A subpasta de marcas dentro da pasta do artista ("marca d'agua", "Logos"), sem o usuário precisar cadastrar. */
export function findArtistLogoFolder(artistFolder: string | null | undefined): string | null {
  if (!artistFolder || !path.isAbsolute(artistFolder)) return null
  try {
    return fs.readdirSync(artistFolder, { withFileTypes: true })
      .filter((e) => e.isDirectory() && isLogoFolder(e.name))
      .map((e) => path.join(artistFolder, e.name))
      .find((folder) => logoFiles(folder).length > 0) ?? null
  } catch {
    return null
  }
}

export interface LogoShape {
  /** Recorte rente ao desenho, em fração da imagem. */
  box: { x: number; y: number; width: number; height: number }
  aspect: number
  /** Desenho de uma cor só: pode virar a silhueta clara da marca. */
  flat: boolean
  /** Opacidade cheia do desenho, de 0 a 255. */
  alpha: number
}

/** `null` quando a imagem não tem fundo transparente ou está vazia. */
export function readLogoShape(rgba: Uint8Array, width: number, height: number, aspect = width / height): LogoShape | null {
  let left = width, right = -1, top = height, bottom = -1, solid = 0
  const sum = [0, 0, 0], squares = [0, 0, 0], alphas: number[] = new Array(256).fill(0)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4, a = rgba[i + 3]!
      if (a < 24) continue
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
      alphas[a]! += 1
      if (a < 150) continue
      solid += 1
      for (let c = 0; c < 3; c += 1) { const v = rgba[i + c]!; sum[c]! += v; squares[c]! += v * v }
    }
  }
  if (right < 0 || solid < width * height * 0.004) return null
  const boxW = right - left + 1, boxH = bottom - top + 1
  if (solid > boxW * boxH * 0.86) return null
  const spread = Math.max(...sum.map((s, c) => Math.sqrt(Math.max(0, squares[c]! / solid - (s / solid) ** 2))))
  const visible = alphas.reduce((n, v) => n + v, 0)
  let alpha = 255
  for (let seen = alphas[255]!; seen < visible * 0.3 && alpha > 1; alpha -= 1) seen += alphas[alpha - 1]!
  return {
    box: { x: left / width, y: top / height, width: boxW / width, height: boxH / height },
    aspect: aspect * (boxW / width) / (boxH / height), flat: spread < 30, alpha,
  }
}

const shapes = new Map<string, LogoShape | null>()

async function inspectLogo(file: string): Promise<LogoShape | null> {
  const { mtimeMs, size } = fs.statSync(file)
  const key = `${file}|${mtimeMs}|${size}`
  if (shapes.has(key)) return shapes.get(key)!
  const raw = path.join(tmpdir(), `atlas-logo-${randomUUID()}.rgba`)
  try {
    const result = await runFfmpegResult(
      ['-y', '-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-vf', `scale=${SAMPLE_WIDTH}:-1,format=rgba`, '-f', 'rawvideo', raw],
      { timeoutMs: 20_000 },
    )
    if (result.code !== 0 || !fs.existsSync(raw)) return null
    const pixels = fs.readFileSync(raw), height = Math.floor(pixels.length / 4 / SAMPLE_WIDTH)
    const shape = height > 0 ? readLogoShape(pixels, SAMPLE_WIDTH, height) : null
    shapes.set(key, shape)
    return shape
  } finally {
    fs.rmSync(raw, { force: true })
  }
}

export interface ArtistLogo { file: string; shape: LogoShape }

/** Desenhos de uma cor só e largos: são os que continuam legíveis pequenos, no canto do vídeo. */
export async function usableArtistLogos(folder: string | null): Promise<ArtistLogo[]> {
  const found: ArtistLogo[] = []
  for (const file of logoFiles(folder)) {
    const shape = await inspectLogo(file).catch(() => null)
    if (shape?.flat) found.push({ file, shape })
  }
  const wide = found.filter(({ shape }) => shape.aspect >= 1.8 && shape.aspect <= 7)
  return wide.length ? wide : found
}

/** Recorta rente, deixa no tom único da marca e devolve um PNG pequeno em `data:`. */
export async function renderLogoDataUrl({ file, shape }: ArtistLogo): Promise<string> {
  const out = path.join(tmpdir(), `atlas-logo-${randomUUID()}.png`), { box } = shape
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(WATERMARK_INK.slice(i, i + 2), 16))
  try {
    const result = await runFfmpegResult([
      '-y', '-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-vf',
      `format=rgba,crop=iw*${box.width.toFixed(5)}:ih*${box.height.toFixed(5)}:iw*${box.x.toFixed(5)}:ih*${box.y.toFixed(5)},` +
      `scale=1000:1000:force_original_aspect_ratio=decrease:flags=lanczos,lutrgb=r=${r}:g=${g}:b=${b}:a='min(255,val*255/${shape.alpha})'`,
      out,
    ], { timeoutMs: 20_000 })
    if (result.code !== 0 || !fs.existsSync(out)) throw new Error(`Não foi possível preparar o logotipo: ${result.stderr.slice(-200)}`)
    return `data:image/png;base64,${fs.readFileSync(out).toString('base64')}`
  } finally {
    fs.rmSync(out, { force: true })
  }
}
