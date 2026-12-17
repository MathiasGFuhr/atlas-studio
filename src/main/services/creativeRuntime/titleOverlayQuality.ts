import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { RenderedCompositionArtifact } from '../../../shared/creativeRuntime/motionAndComposition'
import { runFfmpegResult } from '../audio/ffmpeg'

export type CompositionRole = 'title_overlay' | 'effect_overlay' | 'full_frame'

/** Preserve explicitly artistic full-frame cards and effects; title overlays default to clean alpha. */
export function resolveCompositionRole(input: {
  role?: unknown; title?: string; compositionId?: string; transparentBackground?: boolean
}): CompositionRole {
  if (input.role === 'title_overlay' || input.role === 'effect_overlay' || input.role === 'full_frame') return input.role
  if (input.transparentBackground === false) return 'full_frame'
  const name = `${input.title ?? ''} ${input.compositionId ?? ''}`
    .normalize('NFD').replace(/\p{M}/gu, '').replace(/[_-]/g, ' ').toLowerCase()
  return /\b(titulos?|titles?|titlecard|abertura|opening|intro|lower\s*third|lettering|tipografia|typography|creditos?|credits?|encerramento|outro|legendas?|captions?)\b/.test(name)
    ? 'title_overlay' : 'effect_overlay'
}

// Downsample actual alpha, NOT RGB/luma (dark foreground pixels may be fully opaque).
// An oversized filled region persists after erosion, while individual glyphs, rules,
// small badges, thin strokes and sparse particles do not. All frames are inspected.
export const TITLE_ALPHA_GRID = { width: 64, height: 36, threshold: 8, minCoverage: 0.30, minDenseComponent: 0.18 } as const
export type TitleAlphaQuality = {
  verified: boolean
  clean: boolean
  visible: boolean
  framesInspected: number
  worstFrame: number | null
  alphaCoverage: number
  denseCoverage: number
  reason: string | null
}

export function analyzeTitleAlphaFrames(data: Uint8Array, expectedFrames?: number): TitleAlphaQuality {
  const { width: w, height: h, threshold, minCoverage, minDenseComponent } = TITLE_ALPHA_GRID
  const area = w * h
  const frames = data.length / area
  if (!Number.isInteger(frames) || frames < 1 || (expectedFrames !== undefined && frames !== expectedFrames)) {
    return { verified: false, clean: false, visible: false, framesInspected: 0, worstFrame: null, alphaCoverage: 0, denseCoverage: 0, reason: 'Canal alfa ausente, incompleto ou inválido.' }
  }
  let visible = false, maxCoverage = 0, maxDense = 0, worstFrame: number | null = null
  let blocked = false
  for (let f = 0; f < frames; f += 1) {
    const mask = new Uint8Array(area)
    let count = 0
    for (let i = 0; i < area; i += 1) {
      if (data[f * area + i]! >= threshold) { mask[i] = 1; count += 1 }
    }
    visible ||= count > 0
    const coverage = count / area
    maxCoverage = Math.max(maxCoverage, coverage)
    if (coverage < minCoverage) continue
    const dense = new Uint8Array(area)
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x
        if (!mask[i]) continue
        let neighbours = 0
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) neighbours += mask[i + dy * w + dx]!
        if (neighbours >= 8) dense[i] = 1
      }
    }
    let largest = 0
    for (let i = 0; i < area; i += 1) {
      if (!dense[i]) continue
      dense[i] = 0
      const queue = [i]
      for (let head = 0; head < queue.length; head += 1) {
        const at = queue[head]!
        for (const next of [at - w, at + w, at - 1, at + 1]) {
          if (next < 0 || next >= area || !dense[next]) continue
          if (Math.abs(next - at) === 1 && Math.floor(next / w) !== Math.floor(at / w)) continue
          dense[next] = 0
          queue.push(next)
        }
      }
      largest = Math.max(largest, queue.length)
    }
    const density = largest / area
    if (density > maxDense) { maxDense = density; worstFrame = f }
    if (density >= minDenseComponent) blocked = true
  }
  return {
    verified: true, clean: visible && !blocked, visible, framesInspected: frames, worstFrame,
    alphaCoverage: maxCoverage, denseCoverage: maxDense,
    reason: blocked ? 'Grande área de fundo contínua (mancha, painel ou gradiente) no título.' : !visible ? 'Título completamente invisível.' : null,
  }
}

/** Decode the actual encoded media with its alpha and inspect every frame, in a temporary bounded grid. */
export async function inspectRenderedTitleAlpha(artifact: RenderedCompositionArtifact): Promise<TitleAlphaQuality> {
  let tempDir: string | null = null
  try {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-title-alpha-'))
    const gridPath = path.join(tempDir, 'alpha.raw')
    const input = artifact.outputFormat === 'png_sequence'
      ? ['-framerate', String(artifact.fps), '-start_number', '0', '-i', path.join(artifact.outputPath, 'frame_%05d.png')]
      : [...(artifact.outputFormat === 'webm_vp9_alpha' ? ['-c:v', 'libvpx-vp9'] : []), '-i', artifact.outputPath]
    await runFfmpegResult([
      '-hide_banner', '-loglevel', 'error', '-y', ...input, '-map', '0:v:0', '-an',
      '-vf', `alphaextract,scale=${TITLE_ALPHA_GRID.width}:${TITLE_ALPHA_GRID.height}:flags=area,format=gray`,
      '-vsync', '0', '-frames:v', '1801', '-pix_fmt', 'gray', '-f', 'rawvideo', gridPath,
    ], { timeoutMs: 45_000, label: 'FFmpeg · Qualidade do título transparente' })
    return analyzeTitleAlphaFrames(await fs.readFile(gridPath), artifact.frameCount)
  } catch {
    return { verified: false, clean: false, visible: false, framesInspected: 0, worstFrame: null, alphaCoverage: 0, denseCoverage: 0, reason: 'Não foi possível verificar o canal alfa do arquivo renderizado.' }
  } finally {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
