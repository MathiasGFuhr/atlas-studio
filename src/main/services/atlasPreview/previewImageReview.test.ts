import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const m = vi.hoisted(() => ({ ai: vi.fn() }))
vi.mock('../production/releaseAi', () => ({ runReleaseAi: m.ai }))
import { resolveFfmpegPath } from '../audio/ffmpeg'
import { reviewFramesWithAi, findLookalikeFrames, type ReviewFrame } from './previewImageReview'

let dir = ''
/** Imagens reais geradas pelo FFmpeg: cena A, a mesma A recomprimida e levemente clareada, e duas diferentes. */
function image(name: string, source: string, filter = 'null') {
  const file = path.join(dir, name)
  execFileSync(resolveFfmpegPath(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', source, '-vf', filter, '-frames:v', '1', file])
  return file
}
let frames: ReviewFrame[] = []
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas revisão '))
  const a = image('a.png', 'testsrc2=size=320x180')
  frames = [
    { sceneId: 's1', title: 'Verso', path: a },
    { sceneId: 's2', title: 'Refrão', path: image('a2.jpg', 'testsrc2=size=320x180', 'lutrgb=r=val+8:g=val+8:b=val+8,scale=640:360') },
    { sceneId: 's3', title: 'Ponte', path: image('b.png', 'mandelbrot=size=320x180') },
    { sceneId: 's4', title: 'Final', path: image('c.png', 'smptehdbars=size=320x180') },
  ]
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('imagens parecidas demais', () => {
  it('aponta a mesma imagem recomprimida e clareada, e não confunde imagens diferentes', async () => {
    const report = await findLookalikeFrames(frames)
    expect(report.pairs.map((p) => p.sceneIds)).toEqual([['s1', 's2']])
    expect(report.unreadable).toEqual([])
  })
  it('informa a cena cujo arquivo sumiu e continua conferindo as outras', async () => {
    const report = await findLookalikeFrames([...frames, { sceneId: 's5', title: 'Sumiu', path: path.join(dir, 'não existe.png') }])
    expect(report.unreadable).toEqual(['s5'])
    expect(report.pairs).toHaveLength(1)
  })
})

describe('revisão visual pela IA conectada', () => {
  it('manda a referência primeiro, em lotes, e devolve só apontamentos de cenas que existem', async () => {
    m.ai.mockReset().mockResolvedValue({ provider: 'Codex', data: { flags: [
      { n: 1, problem: 'face', note: 'Rosto diferente da referência' },
      { n: 99, problem: 'pose', note: 'fora da lista' },
      { n: 2, problem: 'inventado', note: 'tipo desconhecido' },
      { n: 2, problem: 'mouth', note: '' },
    ] } })
    const many = Array.from({ length: 11 }, (_, i) => ({ ...frames[0]!, sceneId: `c${i}`, title: `Cena ${i}` }))
    const result = await reviewFramesWithAi(many, frames[2]!.path, {})
    expect(m.ai).toHaveBeenCalledTimes(2)
    const [, request] = m.ai.mock.calls[0]!
    expect(request.images[0]).toBe(frames[2]!.path)
    expect(request.images).toHaveLength(9)
    expect(result.provider).toBe('Codex')
    expect(result.flags.map((f) => [f.sceneId, f.problem])).toEqual([['c0', 'face'], ['c8', 'face']])
  })
  it('sem nenhuma imagem não chama a IA', async () => {
    m.ai.mockReset()
    expect(await reviewFramesWithAi([], null, {})).toEqual({ provider: '', flags: [] })
    expect(m.ai).not.toHaveBeenCalled()
  })
})
