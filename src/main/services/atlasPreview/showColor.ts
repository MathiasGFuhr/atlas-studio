import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { EditorClipColorGrade } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'

/** Médias de 0 a 1. */
export type FrameColor = { luma: number; saturation: number; red: number; blue: number }

/** Diferença que ninguém percebe. */
const TOLERANCE = 0.03
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Ajuste discreto que aproxima o vídeo da imagem aprovada; `null` quando já estão iguais. */
export function colorFix(approved: FrameColor, video: FrameColor): EditorClipColorGrade | null {
  const ratio = (a: number, b: number) => (a > 0 && b > 0 ? a / b : 1)
  const light = ratio(approved.luma, video.luma), saturation = ratio(approved.saturation, video.saturation)
  // Quanto o vermelho pesa sobre o azul: a imagem mais quente pede menos Kelvin.
  const warmth = ratio(ratio(approved.red, approved.blue), ratio(video.red, video.blue))
  const differs = (r: number) => Math.abs(r - 1) >= TOLERANCE
  const fix: EditorClipColorGrade = {
    ...(differs(light) ? { exposure: Math.round(clamp(Math.log2(light), -0.35, 0.35) * 1000) / 1000 } : {}),
    ...(differs(saturation) ? { saturation: Math.round(clamp(saturation, 0.85, 1.15) * 1000) / 1000 } : {}),
    ...(differs(warmth) ? { temperature: Math.round(clamp(6500 * warmth ** -1.4, 5900, 7100)) } : {}),
  }
  return Object.keys(fix).length ? fix : null
}

async function measure(file: string, dir: string, seconds?: number): Promise<FrameColor> {
  const out = path.join(dir, seconds ? 'video' : 'imagem')
  const run = await runFfmpegResult(['-y', '-v', 'error', '-i', file, ...(seconds ? ['-t', String(seconds)] : ['-frames:v', '1']), '-vf', 'scale=64:36:flags=area,format=rgb24', '-f', 'rawvideo', out], { allowNonZero: true, timeoutMs: 30_000 })
  const pixels = run.code === 0 && fs.existsSync(out) ? fs.readFileSync(out) : Buffer.alloc(0)
  if (pixels.length < 3) throw new Error('Não foi possível medir a cor.')
  let red = 0, green = 0, blue = 0, saturation = 0
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!, max = Math.max(r, g, b)
    red += r; green += g; blue += b
    if (max) saturation += (max - Math.min(r, g, b)) / max
  }
  const count = Math.floor(pixels.length / 3), mean = (sum: number) => sum / count / 255
  return { luma: 0.2126 * mean(red) + 0.7152 * mean(green) + 0.0722 * mean(blue), saturation: saturation / count, red: mean(red), blue: mean(blue) }
}

/** Compara a imagem aprovada com o começo do vídeo, antes de a câmera e as luzes mudarem o quadro. */
export async function videoColorFix(image: string, video: string): Promise<EditorClipColorGrade | null> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-cor-'))
  try { return colorFix(await measure(image, dir), await measure(video, dir, 0.3)) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
