import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runFfmpegResult } from '../audio/ffmpeg'
import { analyzeTitleAlphaFrames, inspectRenderedTitleAlpha, resolveCompositionRole, TITLE_ALPHA_GRID } from './titleOverlayQuality'
import { CreativeCodeLabRuntimeService } from './CreativeCodeLabRuntimeService'
import type { MotionCompositionEngine } from './MotionCompositionEngine'
import type { RenderedCompositionArtifact } from '../../../shared/creativeRuntime/motionAndComposition'

const { width, height } = TITLE_ALPHA_GRID
const area = width * height
const clean = (x: number, y: number) => (y >= 20 && y < 27 && x >= 5 && x < 45 && (x % 4 < 2 || y === 23)) ? 255 : (y === 30 && x >= 5 && x < 26 ? 220 : 0)
const stained = (x: number, y: number) => Math.max(clean(x, y), ((x - 18) / 48) ** 2 + ((y - 28) / 22) ** 2 <= 1 ? 25 : 0)
function plane(fn: (x: number, y: number) => number): Buffer {
  return Buffer.from(Array.from({ length: area }, (_, i) => fn(i % width, Math.floor(i / width))))
}
function rgba(alpha: Buffer): Buffer {
  const pixels = Buffer.alloc(area * 4)
  for (let i = 0; i < area; i++) {
    pixels[i * 4] = alpha[i] === 255 ? 240 : 15
    pixels[i * 4 + 1] = alpha[i] === 255 ? 220 : 24
    pixels[i * 4 + 2] = alpha[i] === 255 ? 170 : 40
    pixels[i * 4 + 3] = alpha[i]!
  }
  return pixels
}

let dir: string
let cleanArtifact: RenderedCompositionArtifact
let stainedArtifact: RenderedCompositionArtifact
let opaqueArtifact: RenderedCompositionArtifact
async function encode(name: string, frames: Buffer[], alpha = true): Promise<RenderedCompositionArtifact> {
  const raw = path.join(dir, `${name}.rgba`)
  const outputPath = path.join(dir, `${name}.${alpha ? 'webm' : 'mp4'}`)
  await fs.writeFile(raw, Buffer.concat(frames.map(rgba)))
  await runFfmpegResult(['-y', '-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', '4', '-i', raw,
    ...(alpha ? ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '0', '-crf', '24'] : ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']), outputPath], { timeoutMs: 10_000 })
  return { outputPath, outputFormat: alpha ? 'webm_vp9_alpha' : 'mp4_h264', fps: 4, width, height, frameCount: frames.length } as RenderedCompositionArtifact
}

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-title-qc-test-'))
  cleanArtifact = await encode('clean', [Buffer.alloc(area), plane(clean), plane(clean)])
  // Middle frame clean; the last frame contains the blue translucent spot.
  stainedArtifact = await encode('stained', [plane(clean), plane(clean), plane(stained)])
  opaqueArtifact = await encode('opaque', [plane(clean)], false)
}, 30_000)
afterAll(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })

describe('Controle alfa de títulos do Atlas', () => {
  it('distingue título/lettering de efeitos e cartelas intencionais', () => {
    expect(resolveCompositionRole({ title: 'Título Meu Coração', transparentBackground: true })).toBe('title_overlay')
    expect(resolveCompositionRole({ compositionId: 'opening_marcio' })).toBe('title_overlay')
    expect(resolveCompositionRole({ title: 'Abertura', transparentBackground: false })).toBe('full_frame')
    expect(resolveCompositionRole({ role: 'full_frame', title: 'Título com fundo' })).toBe('full_frame')
    expect(resolveCompositionRole({ title: 'Partículas douradas', transparentBackground: true })).toBe('effect_overlay')
  })
  it('aceita lettering, linha e fade para transparência; barra pequena e partículas não viram mancha', () => {
    const smallBadge = plane((x, y) => x >= 5 && x <= 24 && y >= 22 && y <= 27 ? 230 : (x % 17 === 0 && y % 11 === 0 ? 100 : 0))
    expect(analyzeTitleAlphaFrames(Buffer.concat([Buffer.alloc(area), plane(clean), smallBadge]), 3)).toMatchObject({ verified: true, clean: true, visible: true, framesInspected: 3 })
  })
  it('reprova a mancha elíptica semitransparente em um único quadro e placas opacas', () => {
    expect(analyzeTitleAlphaFrames(Buffer.concat([plane(clean), plane(stained), plane(clean)]), 3)).toMatchObject({ verified: true, clean: false, visible: true, worstFrame: 1 })
    expect(analyzeTitleAlphaFrames(Buffer.alloc(area, 255))).toMatchObject({ verified: true, clean: false })
  })
  it('não aprova arquivo vazio/incompleto', () => {
    expect(analyzeTitleAlphaFrames(Buffer.alloc(area))).toMatchObject({ verified: true, clean: false, visible: false })
    expect(analyzeTitleAlphaFrames(Buffer.alloc(area), 2)).toMatchObject({ verified: false, clean: false })
  })
  it('decodifica WebM VP9 real, incluindo todos os quadros e a mancha após compressão', async () => {
    expect(await inspectRenderedTitleAlpha(cleanArtifact)).toMatchObject({ verified: true, clean: true, framesInspected: 3 })
    expect(await inspectRenderedTitleAlpha(stainedArtifact)).toMatchObject({ verified: true, clean: false, worstFrame: 2, framesInspected: 3 })
    expect(await inspectRenderedTitleAlpha(opaqueArtifact)).toMatchObject({ verified: false, clean: false })
  }, 30_000)
  it('impede importação do título reprovado mesmo com inspeção genérica desabilitada, mantém artefato para revisão e respeita efeitos', async () => {
    const renderComposition = vi.fn().mockResolvedValue(stainedArtifact)
    const svc = new CreativeCodeLabRuntimeService(undefined, { renderComposition } as unknown as MotionCompositionEngine)
    const req = { compositionId: 'title_marcio', title: 'Título', projectId: 'test', engine: 'hyperframes_html' as const, width: 320, height: 180, fps: 4, durationSec: 0.75, transparentBackground: true, outputFormat: 'webm_vp9_alpha' as const, htmlSource: '<div>Meu coração</div>', parameters: {}, version: 1, inspectAfterRender: false }
    const rejected = await svc.executeAndInspect(req)
    expect(rejected.ok).toBe(false)
    expect(rejected.artifact).toBe(stainedArtifact)
    expect(rejected.error).toContain('TITLE_ALPHA_QUALITY_FAILED')
    expect((await svc.executeAndInspect({ ...req, compositionRole: 'effect_overlay' })).ok).toBe(true)
    renderComposition.mockResolvedValue(cleanArtifact)
    expect((await svc.executeAndInspect(req)).ok).toBe(true)
    const opaque = await svc.executeAndInspect({ ...req, compositionRole: 'title_overlay', transparentBackground: false, outputFormat: 'mp4_h264' })
    expect(opaque.error).toContain('TITLE_ALPHA_REQUIRED')
  }, 30_000)
})
