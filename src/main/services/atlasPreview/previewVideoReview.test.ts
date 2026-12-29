import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'

const m = vi.hoisted(() => ({ root: '', state: null as unknown, ai: vi.fn(), frozen: new Set<string>(), seeks: [] as string[] }))
vi.mock('./AtlasPreviewService', () => ({ getPreviewProjectDir: () => m.root, readPreviewPlan: () => ({ id: 'a', aiProvider: 'codex', scenes: [] }) }))
vi.mock('./durableJson', async (original) => ({ ...(await original<object>()) }))
vi.mock('../production/releaseAi', () => ({ runReleaseAi: m.ai }))
vi.mock('../audio/ffmpeg', () => ({ runFfmpegResult: async (args: string[]) => {
  // Três quadros pequenos em cinza: iguais no vídeo parado, diferentes nos outros.
  const input = args[args.indexOf('-i') + 1]!, out = args.at(-1)!
  if (args.includes('-ss')) m.seeks.push(args[args.indexOf('-ss') + 1]!)
  fs.writeFileSync(out, out.endsWith('.gray') ? Buffer.alloc(64 * 36, m.frozen.has(input) ? 90 : 40 + m.seeks.length * 9) : 'jpg')
  return { code: 0, stdout: '', stderr: '' }
} }))
import { acceptVideo, readVideoFlags, reviewShowVideos, unreviewedVideos } from './previewVideoReview'

const state = (n: number): PreviewVideoProduction => ({ previewId: 'a', revision: 1, status: 'complete', deliveryNumber: 1, scenes: Array.from({ length: n }, (_, i) => ({
  sceneId: `c${i + 1}`, number: i + 1, title: `Cena ${i + 1}`, track: 'singer', engine: 'comfy', start: 10, end: 20, framePath: `/c${i + 1}.png`, prompt: 'p', fingerprint: '', status: 'ready',
  video: { path: `/c${i + 1}.mp4`, url: '', duration: 11, width: 1920, height: 1080, fps: 25 },
})) })
const save = (s: PreviewVideoProduction) => { m.state = s; fs.mkdirSync(path.join(m.root, 'video-production'), { recursive: true }); fs.writeFileSync(path.join(m.root, 'video-production', 'state.json'), JSON.stringify(s)) }
const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${i + 1}`)

beforeEach(() => { vi.resetAllMocks(); m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-revisao-')); m.frozen.clear(); m.seeks = []; m.ai.mockResolvedValue({ provider: 'codex', data: { flags: [] } }) })
afterEach(() => fs.rmSync(m.root, { recursive: true, force: true }))

describe('conferência dos vídeos do show', () => {
  it('olha o começo, o meio e o fim do trecho usado, com a imagem aprovada, 4 cenas por pedido', async () => {
    save(state(9)); await reviewShowVideos('a', ids(9), {})
    expect(m.ai).toHaveBeenCalledTimes(3)
    expect(m.ai.mock.calls[0]![1]).toMatchObject({ provider: 'codex', images: expect.arrayContaining(['/c1.png', '/c4.png']) })
    expect(new Set(m.seeks.map(Number))).toEqual(new Set([1, 5, 9]))
  })
  it('guarda o defeito da cena certa e não confere o mesmo vídeo duas vezes', async () => {
    save(state(2)); m.ai.mockResolvedValue({ provider: 'codex', data: { flags: [{ n: 2, problem: 'hands', note: 'Seis dedos no violão.' }, { n: 9, problem: 'hands', note: 'x' }, { n: 1, problem: 'inventado', note: 'x' }] } })
    expect(unreviewedVideos('a')).toEqual(['c1', 'c2']); expect(readVideoFlags('a').pending).toBe(2)
    expect(await reviewShowVideos('a', ids(2), {})).toEqual([{ sceneId: 'c2', problem: 'hands', note: 'Seis dedos no violão.' }])
    expect(readVideoFlags('a').flags).toHaveLength(1); expect(unreviewedVideos('a')).toEqual([])
  })
  it('vídeo parado é apontado sem gastar IA', async () => {
    save(state(1)); m.frozen.add('/c1.mp4')
    expect(await reviewShowVideos('a', ['c1'], {})).toMatchObject([{ sceneId: 'c1', problem: 'frozen' }])
    expect(m.ai).not.toHaveBeenCalled()
  })
  it('vídeo trocado perde o apontamento e volta para a fila; "está bom assim" tira só aquele', async () => {
    save(state(2)); m.ai.mockResolvedValue({ provider: 'codex', data: { flags: [{ n: 1, problem: 'face', note: 'Outro rosto.' }, { n: 2, problem: 'face', note: 'Outro rosto.' }] } })
    await reviewShowVideos('a', ids(2), {})
    acceptVideo('a', 'c1'); expect(readVideoFlags('a').flags.map((f) => f.sceneId)).toEqual(['c2']); expect(unreviewedVideos('a')).toEqual([])
    const s = state(2); s.scenes[1]!.video!.path = '/novo.mp4'; save(s)
    expect(readVideoFlags('a').flags).toEqual([]); expect(unreviewedVideos('a')).toEqual(['c2'])
  })
  it('sem IA, avisa que não foi conferido e não fica tentando', async () => {
    save(state(2)); m.ai.mockRejectedValue(new Error('Conecte uma IA.'))
    expect(await reviewShowVideos('a', ids(2), {})).toEqual([])
    expect(readVideoFlags('a')).toEqual({ flags: [], unchecked: 2, pending: 0 }); expect(unreviewedVideos('a')).toEqual([])
  })
})
