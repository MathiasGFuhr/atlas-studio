import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreviewProject, PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { PreviewShow } from '../../../shared/atlasPreview/show'
import { defaultStage } from '../../../shared/atlasPreview/stageGeometry'

/** Produção de vídeos de músicas de um show. O clipe comum continua em AtlasPreviewVideoProductionService.test.ts. */
const m = vi.hoisted(() => ({
  root: '', plans: {} as Record<string, PreviewProject>, show: null as unknown as PreviewShow, comfy: [] as any[], comfyStart: vi.fn(), create: vi.fn(),
}))
vi.mock('./AtlasPreviewService', () => ({ getPreviewProjectDir: (id: string) => path.join(m.root, id), readPreviewPlan: (id: string) => structuredClone(m.plans[id]), ensurePreviewVideoFlow: vi.fn() }))
vi.mock('./PreviewShowStore', () => ({ showOfPreview: () => m.show }))
vi.mock('../comfy', () => ({ comfyQueueService: {
  startBatch: m.comfyStart, view: (id: string) => m.comfy.find((v) => v.batch.id === id) ?? null, listViews: () => m.comfy, refreshServer: async () => {}, useCurrentServer: async () => {}, resume: vi.fn(),
  pause: (id: string) => { m.comfy.find((v) => v.batch.id === id).batch.status = 'paused' },
  cancel: async (id: string) => { const v = m.comfy.find((x) => x.batch.id === id); v.batch.status = 'canceled'; for (const j of v.jobs) j.status = 'canceled' },
} }))
vi.mock('../comfy/comfyStore', () => ({ sqliteComfyStore: { getConfig: () => ({ workflowPreset: 'custom', durationPadding: 1, queueSize: 7, workflowMapping: null, baseUrl: 'http://comfy' }), getWorkflow: () => null, getBatchSetup: () => null, readManualPodCleanup: () => [] } }))
vi.mock('../flow/video/FlowVideoQueueService', () => ({ flowVideoQueueService: { getActiveProviderId: () => 'flowpilot' } }))
vi.mock('../../repositories/flowVideoRepository', () => ({ flowVideoRepository: { getBatch: () => null } }))
vi.mock('../../repositories/flowImagesRegistry', () => ({ flowImagesRegistry: {} }))
vi.mock('../audio/ffmpeg', () => ({ runFfmpeg: async (args: string[]) => fs.writeFileSync(args.at(-1)!, 'wav') }))
vi.mock('../editor/editorMedia', () => ({ probeEditorMedia: async () => ({ kind: 'video', duration: 9, width: 1920, height: 1080, fps: 25 }), importEditorMedia: vi.fn() }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: { createProject: m.create, getProject: () => null, listProjects: () => [] } }))
vi.mock('../media/localImageUrl', () => ({ toAtlasMediaUrl: (f: string) => f }))

import { adoptShowPreset, controlPreviewVideos, getPreviewVideos, onShowVideosSettled, preparePreviewVideos } from './AtlasPreviewVideoProductionService'

const tick = () => vi.advanceTimersByTimeAsync(2000)
const finish = async () => {
  const view = m.comfy.at(-1); view.batch.status = 'done'
  for (const job of view.jobs) Object.assign(job, { status: 'done', outputPath: path.join(m.root, 'render.mp4') })
  await tick()
}
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks()
  m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-show-videos-')); m.comfy = []; m.plans = {}
  for (const f of ['som.wav', 'quadro.png', 'render.mp4']) fs.writeFileSync(path.join(m.root, f), f)
  let n = 0
  const layout = defaultStage(() => String(++n), ['Daniel'], [])
  const scene = (id: string, start: number): PreviewScene => ({
    id, track: 'singer', start, end: start + 5, engine: 'comfy', title: id, layoutId: layout.id, cameraId: layout.cameras[0]!.id, videoPrompt: 'Slow dolly', imagePrompt: 'Show', referenceIds: [], motion: [], locked: false,
    inputRevision: 1, images: [{ id: 'i' + id, path: path.join(m.root, 'quadro.png'), url: '', inputRevision: 1, createdAt: '' }], chosenImageId: 'i' + id, generation: null,
  })
  for (const id of ['a', 'b']) m.plans[id] = { schemaVersion: 1, id, showId: 'show', sourceProjectId: 's', trackId: 't', name: 'Música ' + id, channelName: 'Daniel', masterPath: path.join(m.root, 'som.wav'), masterUrl: '', duration: 10, mode: 'automatic', revision: 1, approvedRevision: 1, layoutId: layout.id, layouts: [layout], references: [], scenes: [scene('1', 0), scene('2', 5)], captions: [], flowProjectId: null, flowBatchId: null, createdAt: '', updatedAt: '' }
  m.show = { schemaVersion: 1, id: 'show', name: 'Ao vivo', channelId: 'c', secondaryChannelId: null, leadId: 'a', songs: ['a', 'b'], images: 'idle', videos: { status: 'idle', queue: [] }, preset: 'ltx-2.3-hq-b', proof: { previewId: 'a', revision: 1, sceneIds: ['2'], status: 'approved' }, notes: {}, deliveryNumber: 1, createdAt: '', updatedAt: '' }
  m.comfyStart.mockImplementation((input: { outputDir: string; scenes: { refId: string }[] }) => {
    const view = { batch: { id: 'lote-' + m.comfy.length, status: 'running', outputDir: input.outputDir }, jobs: input.scenes.map((s) => ({ refId: s.refId, status: 'pending' })) }
    m.comfy.push(view); return view
  })
})
// Toda produção termina dentro do teste: o relógio do serviço é um só.
afterEach(() => { vi.useRealTimers(); fs.rmSync(m.root, { recursive: true, force: true }) })

describe('vídeos de uma música do show', () => {
  it('gera na receita do show, mesmo com outra na configuração, e termina sem criar projeto no Editor', async () => {
    const settled = vi.fn(); onShowVideosSettled(settled)
    await preparePreviewVideos('a', 1)
    await controlPreviewVideos('a', 1, 'start', true); await tick()
    expect(m.comfyStart).toHaveBeenCalledWith(expect.objectContaining({ preset: 'ltx-2.3-hq-b' }))
    await finish(); await tick()
    expect(await getPreviewVideos('a')).toMatchObject({ status: 'complete', comfyPreset: 'ltx-2.3-hq-b' })
    expect(m.create).not.toHaveBeenCalled(); expect(settled).toHaveBeenCalledWith('a')
    await expect(controlPreviewVideos('a', 1, 'deliver', true)).rejects.toThrow('As músicas do show vão juntas para o Editor. Use "Montar o show".')
  })
  it('recusa começar enquanto outra música do show gera', async () => {
    for (const id of ['a', 'b']) await preparePreviewVideos(id, 1)
    await controlPreviewVideos('a', 1, 'start', true); await tick()
    await expect(controlPreviewVideos('b', 1, 'start', true)).rejects.toThrow('Espere os vídeos de "Música a" terminarem.')
    await finish(); await tick()
    await expect(controlPreviewVideos('b', 1, 'start', true)).resolves.toMatchObject({ status: 'running' })
    await tick(); await finish(); await tick()
  })
  it('na prova, gera só as cenas pedidas; o resto espera e a prova é reaproveitada', async () => {
    m.show.proof!.status = 'running'
    await preparePreviewVideos('a', 1)
    await expect(controlPreviewVideos('a', 1, 'start', true)).rejects.toThrow('Veja a prova antes de gerar o show.')
    await controlPreviewVideos('a', 1, 'start', true, undefined, ['2']); await tick()
    expect(m.comfyStart.mock.calls[0]![0].scenes.map((s: { refId: string }) => s.refId)).toEqual(['2'])
    await finish(); await tick()
    const proof = await getPreviewVideos('a')
    expect(proof).toMatchObject({ status: 'paused' }); expect(proof!.scenes.map((s) => s.status)).toEqual(['waiting', 'ready'])
    expect(m.comfyStart).toHaveBeenCalledTimes(1)
    // Refazer uma cena da prova não puxa as que esperam a aprovação.
    m.show.proof!.status = 'review'
    await controlPreviewVideos('a', 1, 'retry', true, '2'); await tick(); await finish(); await tick()
    expect((await getPreviewVideos('a'))!.scenes.map((s) => s.status)).toEqual(['waiting', 'ready'])
    m.show.proof!.status = 'approved'
    await controlPreviewVideos('a', 1, 'start', true); await tick()
    expect(m.comfyStart.mock.calls[2]![0].scenes.map((s: { refId: string }) => s.refId)).toEqual(['1'])
    await finish(); await tick()
  })
  it('refazer um vídeo com a prova já aprovada gera só ele, e pausar e continuar também', async () => {
    await preparePreviewVideos('a', 1)
    await controlPreviewVideos('a', 1, 'start', true, undefined, ['2']); await tick(); await finish(); await tick()
    m.show.proof!.status = 'approved'
    const sent = () => m.comfyStart.mock.calls.map((c) => c[0].scenes.map((s: { refId: string }) => s.refId))
    await controlPreviewVideos('a', 1, 'retry', true, '2')
    await controlPreviewVideos('a', 1, 'pause', false)
    await controlPreviewVideos('a', 1, 'start', true); await tick(); await finish(); await tick()
    expect(sent()).toEqual([['2'], ['2']])
    expect(await getPreviewVideos('a')).toMatchObject({ status: 'paused' })
    // A última que faltava termina a música.
    await controlPreviewVideos('a', 1, 'start', true, undefined, ['1']); await tick(); await finish(); await tick()
    expect(await getPreviewVideos('a')).toMatchObject({ status: 'complete' })
    await controlPreviewVideos('a', 1, 'retry', true, '1'); await tick(); await finish(); await tick()
    expect(sent()).toEqual([['2'], ['2'], ['1'], ['1']]); expect(await getPreviewVideos('a')).toMatchObject({ status: 'complete' })
  })
  it('sem placa para Full HD, encerrar o lote permite preparar a prova no modo comum', async () => {
    m.show.proof!.status = 'running'
    await preparePreviewVideos('a', 1)
    await controlPreviewVideos('a', 1, 'start', true, undefined, ['2']); await tick()
    Object.assign(m.comfy[0].batch, { status: 'paused', lastError: 'Nenhuma GPU de 48 GB livre' }); await tick()
    expect(await getPreviewVideos('a')).toMatchObject({ status: 'paused', error: 'Nenhuma GPU de 48 GB livre' })
    m.show.preset = 'ltx-2.3-hq-a'
    await expect(preparePreviewVideos('a', 1)).rejects.toThrow(/lote anterior/)
    await controlPreviewVideos('a', 1, 'cancel', false)
    expect(await preparePreviewVideos('a', 1)).toMatchObject({ comfyPreset: 'ltx-2.3-hq-a', scenes: [{ status: 'waiting' }, { status: 'waiting' }] })
    await controlPreviewVideos('a', 1, 'start', true, undefined, ['2']); await tick(); await finish(); await tick()
    expect((await getPreviewVideos('a'))!.scenes.map((s) => s.status)).toEqual(['waiting', 'ready'])
  })
  it('trocar para o modo comum depois da prova aproveita os vídeos já feitos', async () => {
    await preparePreviewVideos('a', 1)
    await controlPreviewVideos('a', 1, 'start', true, undefined, ['2']); await tick(); await finish(); await tick()
    m.show.preset = 'ltx-2.3-hq-a'
    const compare = { path: path.join(m.root, 'render.mp4'), url: 'comum', duration: 6, width: 1600, height: 896, fps: 25 }
    await adoptShowPreset('a', { sceneId: '2', video: compare })
    const state = await preparePreviewVideos('a', 1)
    expect(state.comfyPreset).toBe('ltx-2.3-hq-a')
    expect(state.scenes.map((s) => [s.status, s.video?.url])).toEqual([['waiting', undefined], ['ready', 'comum']])
  })
})
