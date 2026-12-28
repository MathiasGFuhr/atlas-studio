import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildEditorExportPlan } from './exportPlan'
import { createEmptyTimeline } from './timelineOps'
import type { EditorClip, EditorTimeline } from './types'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static') as string
let dir = ''
let source = ''

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-quadro-'))
  source = path.join(dir, 'take.mp4')
  // Preto, com clarão de 3 quadros exatamente aos 2,0 s do take.
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=160x90:r=30:d=4', '-vf', "drawbox=w=iw:h=ih:color=white:t=fill:enable='between(n,60,62)'", '-pix_fmt', 'yuv420p', source])
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

/** Exporta só o vídeo e devolve o primeiro quadro claro. */
function firstFlashFrame(clips: Array<Partial<EditorClip> & { start: number; inPoint: number; outPoint: number }>): number {
  const base = createEmptyTimeline('16:9')
  const track = base.tracks.find((item) => item.kind === 'video')!
  const timeline: EditorTimeline = {
    ...base,
    clips: clips.map((clip, index) => ({ id: `c${index}`, assetId: 'a', trackId: track.id, sourceDuration: 4, volume: 0, muted: true, fit: 'cover', scale: 1, opacity: 1, fadeIn: 0, fadeOut: 0, effects: [], animation: {}, role: 'media', effectId: null, text: null, ...clip }) as unknown as EditorClip),
  }
  const output = path.join(dir, 'saida.mp4')
  const plan = buildEditorExportPlan({ timeline, assets: { a: { path: source, kind: 'video', hasAudio: false } as never }, width: 160, height: 90, outputPath: output, videoOnly: true })
  execFileSync(ffmpeg, ['-y', '-v', 'error', ...plan.inputArgs, '-filter_complex', plan.filterGraph, '-map', '[vout]', '-r', '30', '-pix_fmt', 'yuv420p', output])
  const raw = execFileSync(ffmpeg, ['-v', 'error', '-i', output, '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', '-'])
  return raw.findIndex((value) => value > 128)
}

describe('exportação mantém o quadro certo em clipes fora da grade', () => {
  it('clipe alinhado ao quadro: o clarão sai no instante certo', () => {
    expect(firstFlashFrame([{ start: 1, inPoint: 1, outPoint: 4 }])).toBe(60)
  })

  it('metade direita de um corte entre dois quadros não adianta a imagem', () => {
    expect(firstFlashFrame([{ start: 0, inPoint: 0, outPoint: 1.16 }, { start: 1.16, inPoint: 1.16, outPoint: 4 }])).toBe(60)
  })
})
