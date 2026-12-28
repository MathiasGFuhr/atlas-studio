import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import type { PreviewVideoScene } from '../../../shared/atlasPreview/videoProduction'

const m = vi.hoisted(() => ({ root: '', start: vi.fn(), view: vi.fn(), plan: null as unknown }))
vi.mock('../comfy', () => ({ comfyQueueService: { startBatch: m.start, view: m.view, refreshServer: async () => {} } }))
vi.mock('../comfy/comfyStore', () => ({ sqliteComfyStore: { getConfig: () => ({ durationPadding: 1 }) } }))
vi.mock('../audio/ffmpeg', () => ({ runFfmpeg: vi.fn() }))
vi.mock('../editor/editorMedia', () => ({ probeEditorMedia: async () => ({ kind: 'video', duration: 6, width: 1600, height: 896, fps: 25 }) }))
vi.mock('../media/localImageUrl', () => ({ toAtlasMediaUrl: (f: string) => f }))
vi.mock('../flow/FlowMusicPlanService', () => ({ getFlowMusicSnapshot: () => ({ plan: m.plan }) }))
vi.mock('./AtlasPreviewService', () => ({ getPreviewProjectDir: () => m.root }))
import { proofScenes, readComparison, songRefrain, startComparison } from './showProof'

const scene = (sceneId: string, track: PreviewVideoScene['track'], start: number, over: Partial<PreviewVideoScene> = {}): PreviewVideoScene => ({ sceneId, number: 1, title: '', track, engine: track === 'audience' ? 'flow' : 'comfy', start, end: start + 5, framePath: 'quadro.png', prompt: 'p', fingerprint: '', status: 'waiting', ...over })

it('a prova tem um cantor, uma banda e uma plateia do refrão', () => {
  const all = [scene('c1', 'singer', 0), scene('b1', 'band', 5), scene('c2', 'singer', 30), scene('b2', 'band', 35), scene('p2', 'audience', 33), scene('p1', 'audience', 10), scene('x', 'singer', 31, { status: 'skipped' })]
  expect(proofScenes(all, { start: 30, end: 40 })).toEqual(['c2', 'b2', 'p2'])
  // Sem refrão conhecido, o meio da música.
  expect(proofScenes([scene('a', 'singer', 0), scene('b', 'singer', 20), scene('c', 'singer', 40)], null)).toEqual(['b'])
})
it('acha o refrão pela análise da música', () => {
  const cut = (section: string, editStartSec: number) => ({ section, editStartSec, editEndSec: editStartSec + 5 })
  m.plan = { cuts: [cut('Verso 1', 0), cut('Refrão 1', 5), cut('Refrão 1', 10), cut('Verso 2', 15), cut('Refrão 2', 20)] }
  expect(songRefrain({ sourceProjectId: 's', trackId: 't' })).toEqual({ start: 5, end: 15 })
  m.plan = null
  expect(songRefrain({ sourceProjectId: 's', trackId: 't' })).toBeNull()
})
it('a comparação sai no modo comum e o vídeo vai para a pasta da música', async () => {
  m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-prova-'))
  try {
    const render = path.join(m.root, 'r.mp4'); fs.writeFileSync(render, 'v')
    m.start.mockReturnValue({ batch: { id: 'lote' } })
    const project = { id: 'a', masterPath: 'som.wav', layouts: [], scenes: [{ id: 'c', track: 'singer', start: 0, end: 5, motion: [], videoPrompt: 'Slow', imagePrompt: '', title: '', referenceIds: [] }] } as never
    expect(await startComparison(project, scene('c', 'singer', 0))).toBe('lote')
    expect(m.start).toHaveBeenCalledWith(expect.objectContaining({ preset: 'ltx-2.3-hq-a', projectId: null, scenes: [expect.objectContaining({ refId: 'c', imagePath: 'quadro.png' })] }))
    m.view.mockReturnValue({ batch: { status: 'running' }, jobs: [{ status: 'queued' }] })
    expect(await readComparison('a', 'lote')).toBeNull()
    m.view.mockReturnValue({ batch: { status: 'paused', lastError: 'Sem placa livre' }, jobs: [{ status: 'pending' }] })
    await expect(readComparison('a', 'lote')).rejects.toThrow('Sem placa livre')
    m.view.mockReturnValue({ batch: { status: 'running' }, jobs: [{ status: 'done', outputPath: render }] })
    const file = await readComparison('a', 'lote')
    expect(file).toMatchObject({ width: 1600, height: 896 }); expect(file!.path.startsWith(path.join(m.root, 'video-production'))).toBe(true)
    m.view.mockReturnValue({ batch: { status: 'running' }, jobs: [{ status: 'error', error: 'sem memória' }] })
    await expect(readComparison('a', 'lote')).rejects.toThrow('sem memória')
  } finally { fs.rmSync(m.root, { recursive: true, force: true }) }
})
