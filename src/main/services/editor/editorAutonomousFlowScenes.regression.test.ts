import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

/**
 * Regressão ponta a ponta — Geração autônoma de novas cenas no Editor com IA via MCP.
 *
 * Usa SQLite real, FFmpeg real, repositórios reais e Broker MCP Central real, simulando:
 * 1) Projetos SEM vínculo remoto (`remote: null`, `flowProjectId: null`) -> provisiona UM único projeto remoto;
 * 2) Projetos COM vínculo remoto existente (Atlas Preview, AI Studio, projeto remoto livre por título);
 * 3) Referências existentes (Atlas Preview, Visual Dependency Graph, Artist Profile) e ausentes (`references: []`):
 *    captura de frame da timeline (`atlas_flow_ref`) e geração de cenário 0-créditos (`registerAsReference`);
 * 4) Diversidade de cenas (`performance`, `audience`, `venue`, `independent`) em lote único no MESMO projeto remoto;
 * 5) Falhas de geração, retomada de filas (`resume_batch`/`retry`) sem regerar cenas concluídas;
 * 6) Importação, posicionamento preservando LipSync/áudio/legendas, validação (`timeline_validate`) e políticas de custo.
 */

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
    requestDatabasePersistSoon: () => false,
    getUserDataPath: () => tempRoot,
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
  getWorkspaceRoot: () => tempRoot,
  getDatabasePath: () => path.join(tempRoot, 'atlas-studio.db'),
  getEditorRoot: () => path.join(tempRoot, 'editor'),
}))

import { createEmptyTimeline, makeTrack } from '../../../shared/editor/timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorProject } from '../../../shared/editor/types'
import { CAPTION_TRACK } from '../../../shared/atlasPreview/showTimeline'
import type { FlowProviderCapabilities, FlowProviderModelOption } from '../../../shared/flowVideo'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { productionCenterRepository } from '../../repositories/productionCenterRepository'
import { persistentProductionQueueStore } from '../aiStudio/PersistentProductionQueueStore'
import { AtlasToolsExecutor } from '../aiStudio/AtlasToolsExecutor'
import {
  forwardRpcToCentralBroker,
  startAtlasCentralBroker,
  type RunningCentralBroker,
} from '../aiStudio/mcp/atlasCentralBroker'
import { runFfmpegResult } from '../audio/ffmpeg'
import { createCreativeRuntimeMcpExtension } from '../creativeRuntime/CreativeRuntimeMcpExtension'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { buildEditorMcpSessionToolPolicy } from './editorMcpSession'
import { confirmPendingEditorAtlasFlowPlan, executeEditorAtlasFlowTool, reconcileEditorAtlasFlow } from './EditorAtlasFlowService'

const IMAGE_MODEL: FlowProviderModelOption = {
  id: 'Nano Banana 3',
  label: 'Nano Banana 3',
  credits: 0,
  discoveredFromProvider: true,
  aspectRatios: ['16:9'],
  supportsReferenceImages: true,
}
const VIDEO_MODEL: FlowProviderModelOption = {
  id: 'Veo 3.1 - Lite [Lower Priority]',
  label: 'Veo 3.1 - Lite [Lower Priority]',
  credits: { '720p-4s': 0, '720p-6s': 0, '720p-8s': 0 },
  discoveredFromProvider: true,
  durations: [4, 6, 8],
  resolutions: ['720p'],
  aspectRatios: ['16:9'],
  supportsReferenceImages: true,
}

function makeCaps(overrides: Partial<FlowProviderCapabilities> = {}): FlowProviderCapabilities {
  return {
    providerId: 'flowpilot',
    providerKind: 'flowpilot_http',
    providerLabel: 'FlowPilot HTTP',
    isMock: false,
    connected: true,
    authenticated: true,
    authHint: null,
    supportsCancelJob: true,
    requiresFlowProjectSelection: true,
    requiresUploadRightsConsent: true,
    maxConcurrency: 2,
    maxReferenceImages: 4,
    maxReferenceSizeBytes: 25 * 1024 * 1024,
    supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    supportsPriority: false,
    priorities: [],
    image: { supported: true, supportsReferenceImages: true, models: [IMAGE_MODEL], discoveredModels: [IMAGE_MODEL], aspectRatios: ['16:9'], resolutions: ['1024x576'], durations: [] },
    directVideo: { supported: true, supportsReferenceImages: true, models: [VIDEO_MODEL], discoveredModels: [VIDEO_MODEL], aspectRatios: ['16:9'], resolutions: ['720p'], durations: [4, 6, 8] },
    imageToVideo: { supported: true, supportsReferenceImages: true, models: [VIDEO_MODEL], discoveredModels: [VIDEO_MODEL], aspectRatios: ['16:9'], resolutions: ['720p'], durations: [4, 6, 8] },
    ...overrides,
  } as FlowProviderCapabilities
}

async function makePng(dest: string, color = '0x2d4a6f') {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const res = await runFfmpegResult(
    ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:d=0.1`, '-frames:v', '1', dest],
    { timeoutMs: 30_000 },
  )
  if (res.code !== 0) throw new Error(`ffmpeg png failed: ${res.stderr}`)
}

async function makeMp4(dest: string, durationSec = 4, color = '0x8b4513') {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const res = await runFfmpegResult(
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:d=${durationSec}:r=24`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', dest,
    ],
    { timeoutMs: 30_000 },
  )
  if (res.code !== 0) throw new Error(`ffmpeg mp4 failed: ${res.stderr}`)
}

async function makeWav(dest: string, durationSec = 60) {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const res = await runFfmpegResult(
    ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${durationSec}`, '-ar', '48000', '-ac', '2', dest],
    { timeoutMs: 30_000 },
  )
  if (res.code !== 0) throw new Error(`ffmpeg wav failed: ${res.stderr}`)
}

async function seedMusicVideoInEditor(opts: {
  name?: string
  withMusicProject?: boolean
  withChannel?: boolean
  durationSec?: number
} = {}) {
  const durationSec = opts.durationSec ?? 60
  const channel = opts.withChannel !== false
    ? channelRepository.create({ name: 'Daniel Teste', description: '', channelType: 'music', color: '#d97706' })
    : null
  const folder = path.join(tempRoot, 'proj-' + Math.random().toString(36).slice(2, 8))
  fs.mkdirSync(folder, { recursive: true })
  const musicProject = opts.withMusicProject !== false
    ? projectRepository.create({
        name: opts.name ?? 'Meu Videoclipe',
        projectType: 'music',
        channelId: channel?.id ?? null,
        projectFolderPath: folder,
      })
    : null

  const masterWav = path.join(folder, 'master.wav')
  const lipsyncMp4 = path.join(folder, 'lipsync-v01.mp4')
  await makeWav(masterWav, durationSec)
  await makeMp4(lipsyncMp4, 8, '0x1e3a5f')

  const baseTl = createEmptyTimeline('16:9')
  const lipsyncTrack = makeTrack('video', 'LipSync · Cantor')
  const audioTrack = makeTrack('audio', 'Música Master')
  baseTl.tracks = [{ ...CAPTION_TRACK }, lipsyncTrack, audioTrack]

  const editor = editorRepository.createProject({
    name: opts.name ?? 'Meu Videoclipe',
    aspect: '16:9',
    channelId: channel?.id ?? null,
    musicProjectId: musicProject?.id ?? null,
  })

  const masterAsset = editorRepository.createAsset({
    projectId: editor.id,
    name: 'master.wav',
    kind: 'audio',
    origin: 'music',
    sourcePath: masterWav,
    duration: durationSec,
    width: 0,
    height: 0,
    fps: 0,
    hasAudio: true,
  })
  const lipsyncAsset = editorRepository.createAsset({
    projectId: editor.id,
    name: 'Cena 01 · LipSync',
    kind: 'video',
    origin: 'lipsync',
    sourcePath: lipsyncMp4,
    duration: 8,
    width: 320,
    height: 180,
    fps: 24,
    hasAudio: false,
  })

  const tl = structuredClone(baseTl)
  tl.clips.push(
    {
      id: 'clip-master-audio',
      assetId: masterAsset.id,
      trackId: audioTrack.id,
      start: 0,
      inPoint: 0,
      outPoint: durationSec,
      sourceDuration: durationSec,
      volume: 1,
      muted: false,
      fit: 'contain',
      scale: 1,
      opacity: 1,
      fadeIn: 0,
      fadeOut: 0,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      role: 'media',
      effectId: null,
      text: null,
    },
    {
      id: 'clip-lipsync-v01',
      assetId: lipsyncAsset.id,
      trackId: lipsyncTrack.id,
      start: 4,
      inPoint: 0.5,
      outPoint: 7.5,
      sourceDuration: 8,
      syncAnchorSec: 3.5,
      volume: 0,
      muted: true,
      fit: 'cover',
      scale: 1,
      opacity: 1,
      fadeIn: 0,
      fadeOut: 0,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      role: 'media',
      effectId: null,
      text: null,
    },
    {
      id: 'clip-caption-01',
      assetId: '',
      trackId: CAPTION_TRACK.id,
      start: 4,
      inPoint: 0,
      outPoint: 5,
      sourceDuration: null,
      volume: 0,
      muted: true,
      fit: 'contain',
      scale: 1,
      opacity: 1,
      fadeIn: 0,
      fadeOut: 0,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      role: 'text',
      effectId: null,
      text: { title: 'Verso principal da canção', subtitle: '', templateId: 'classic-bold' },
    },
  )

  const updated = editorRepository.updateProject(editor.id, { timeline: tl })!
  return { editor: updated, musicProject, channel, folder, masterAsset, lipsyncAsset, lipsyncTrack, audioTrack }
}

describe('Editor com IA — Geração autônoma de novas cenas (regressão ponta a ponta)', () => {
  let broker: RunningCentralBroker | null = null

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-auto-scenes-'))
    activeDb = await createIsolatedTestDb()
    vi.restoreAllMocks()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    if (broker) {
      await broker.close()
      broker = null
    }
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 })
  })

  it('estabelece UM único projeto remoto quando remote=null e flowProjectId=null, captura referência da timeline, gera 7 cenas diversas no mesmo projeto remoto e preserva LipSync/áudio/legendas via Broker MCP real', async () => {
    const { editor, lipsyncAsset } = await seedMusicVideoInEditor({ name: 'Clipe Sem Vínculo' })

    // Simula FlowPilot real conectado, sem projeto remoto pré-existente: cria 1 projeto remoto e enfileira sem gastar créditos.
    const createdRemoteProjects: Array<{ requestId: string; title: string; id: string }> = []
    vi.spyOn(flowVideoQueueService, 'getCapabilities').mockResolvedValue(makeCaps())
    vi.spyOn(flowVideoQueueService, 'getActiveProviderId').mockReturnValue('flowpilot')
    vi.spyOn(flowVideoQueueService, 'getActiveProvider').mockReturnValue({
      id: 'flowpilot',
      kind: 'flowpilot_http',
      isMock: false,
      label: 'FlowPilot HTTP',
    } as never)
    const fp = (flowVideoQueueService as unknown as {
      flowpilotProvider: { listFlowProjects: () => Promise<unknown[]>; createEmptyFlowProject: (reqId: string, title: string) => Promise<unknown> }
      refreshIdleFlowPilotHook: () => Promise<void>
    })
    vi.spyOn(fp, 'refreshIdleFlowPilotHook').mockResolvedValue(undefined)
    vi.spyOn(fp.flowpilotProvider, 'listFlowProjects').mockResolvedValue([])
    const createEmptySpy = vi.spyOn(fp.flowpilotProvider, 'createEmptyFlowProject').mockImplementation(async (requestId: string, title: string) => {
      const id = '11111111-aaaa-4bbb-8ccc-000000000001'
      createdRemoteProjects.push({ requestId, title, id })
      return { status: 'linked', id, title }
    })
    const startBatchSpy = vi.spyOn(flowVideoQueueService, 'startBatch').mockImplementation(async (batchId) => {
      const b = flowVideoRepository.getBatch(batchId)!
      for (const s of b.scenes) {
        if (['draft', 'paused', 'failed'].includes(s.status)) flowVideoRepository.updateScene(s.id, { status: 'queued' })
      }
      return flowVideoRepository.updateBatch(batchId, { status: 'running' })!
    })

    // Sobe Broker MCP Central real com a política do Editor em modo autônomo.
    const executor = new AtlasToolsExecutor()
    const extension = createCreativeRuntimeMcpExtension()
    broker = await startAtlasCentralBroker({ executor, extensions: [extension] })
    const policy = buildEditorMcpSessionToolPolicy({
      autonomyMode: 'autonomous_direction',
      interactiveChat: true,
      permissions: { allowFlowExpansion: true, allowFlowNewImages: true },
    })
    const { token } = broker.issueSessionToken('local_default', 'autonomous-e2e', {
      ...policy,
      editorDirectionContext: { editorProjectId: editor.id, getAudiovisualFormat: () => undefined },
    })
    const rpc = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await forwardRpcToCentralBroker({
        brokerUrl: broker!.url,
        brokerToken: token,
        request: { jsonrpc: '2.0', id: `${name}-${Date.now()}-${Math.random()}`, method: 'tools/call', params: { name, arguments: args } },
      })
      return (res.result as { isError?: boolean; structuredContent?: { status: string; data?: any; error?: any; mcpImages?: any[] } }).structuredContent!
    }

    // 0) Política de custos intacta: ferramentas pagas seguem bloqueadas no Broker real.
    const paidBlocked = await rpc('flow_generate_broll', { projectId: editor.id, confirmedPaidRun: true })
    expect(paidBlocked.error?.code).toBe('SESSION_TOOL_POLICY_BLOCKED')

    // 1) Contexto inicial: sem vínculo local nem remoto, mas já expõe ativos da timeline para captura.
    const ctxBefore = await rpc('atlas_flow_context')
    expect(ctxBefore.status).toBe('ok')
    expect(ctxBefore.data.linked).toBeNull()
    expect(ctxBefore.data.remote).toBeNull()
    expect(ctxBefore.data.timelineReferenceCandidates).toEqual(
      expect.arrayContaining([expect.objectContaining({ assetId: lipsyncAsset.id, kind: 'video' })]),
    )

    // 2) atlas_flow_link(create=true) cria o projeto local, provisiona UM único projeto remoto e persiste em todas as camadas.
    const linked = await rpc('atlas_flow_link', { create: true })
    expect(linked.status).toBe('ok')
    expect(linked.data.flowProjectId).toBe('11111111-aaaa-4bbb-8ccc-000000000001')
    expect(linked.data.remoteStatus).toBe('linked')
    expect(linked.data.remoteCreated).toBe(true)
    expect(createEmptySpy).toHaveBeenCalledTimes(1)

    // Persistência canônica verificada: segunda chamada a atlas_flow_link reutiliza o mesmo vínculo sem criar novo projeto.
    const linkedAgain = await rpc('atlas_flow_link', {})
    expect(linkedAgain.status).toBe('ok')
    expect(linkedAgain.data.reused).toBe(true)
    expect(linkedAgain.data.flowProjectId).toBe('11111111-aaaa-4bbb-8ccc-000000000001')
    expect(createEmptySpy).toHaveBeenCalledTimes(1)
    expect(persistentProductionQueueStore.getFlowProjectBinding(editor.musicProjectId!)?.flowProjectId).toBe('11111111-aaaa-4bbb-8ccc-000000000001')

    // 3) Contexto agora retorna remote e flowProjectId preenchidos; references=[] inicialmente.
    const ctxAfterLink = await rpc('atlas_flow_context')
    expect(ctxAfterLink.data.remote?.id).toBe('11111111-aaaa-4bbb-8ccc-000000000001')
    expect(ctxAfterLink.data.linked?.flowProjectId).toBe('11111111-aaaa-4bbb-8ccc-000000000001')
    expect(ctxAfterLink.data.referenceSummary.hasScenario).toBe(false)

    // 4) Referências ausentes -> captura frame limpo do vídeo existente da timeline via FFmpeg real (0 créditos).
    const captured = await rpc('atlas_flow_ref', {
      action: 'from_timeline',
      assetId: lipsyncAsset.id,
      timeSec: 1.0,
      role: 'cenario',
      name: 'Palco capturado do clipe',
    })
    expect(captured.status).toBe('ok')
    expect(captured.data.reference).toMatchObject({ kind: 'cenario', tag: 'cenario', approval: 'approved', uploadAuthorized: true })
    expect(captured.data.referenceSummary.hasScenario).toBe(true)

    // Captura também referência da banda/performance a partir da timeline para cenas com pessoas.
    const capturedPerformer = await rpc('atlas_flow_ref', {
      action: 'from_timeline',
      assetId: lipsyncAsset.id,
      timeSec: 2.0,
      role: 'banda',
      name: 'Músicos capturados do clipe',
    })
    expect(capturedPerformer.status).toBe('ok')

    // 5) Gera 7 novas cenas (variadas: performance, audience, venue e independent) em UM único lote no MESMO projeto remoto.
    const sevenGaps = [
      { mode: 'direct_video', sceneContext: 'performance', videoPrompt: 'Close nos dedos do guitarrista [banda] no palco', startSec: 0, timelineDurationSec: 4 },
      { mode: 'direct_video', sceneContext: 'audience', videoPrompt: 'Plateia emocionada erguendo as mãos no refrão', startSec: 12, timelineDurationSec: 4 },
      { mode: 'direct_video', sceneContext: 'performance', videoPrompt: 'Baterista entrando com virada forte [banda]', startSec: 16, timelineDurationSec: 4 },
      { mode: 'direct_video', sceneContext: 'venue', videoPrompt: 'Feixes de luz quente atravessando o palco de madeira', startSec: 22, timelineDurationSec: 4 },
      { mode: 'direct_video', sceneContext: 'audience', videoPrompt: 'Jovens sorrindo e aplaudindo juntos na pista', startSec: 28, timelineDurationSec: 4 },
      { mode: 'direct_video', sceneContext: 'independent', videoPrompt: 'Mãos abrindo uma janela ao amanhecer fora do teatro', startSec: 36, timelineDurationSec: 4 },
      { mode: 'direct_video', sceneContext: 'performance', videoPrompt: 'Plano lateral dos músicos interagindo no palco [banda]', startSec: 44, timelineDurationSec: 4 },
    ]
    const createdBatch = await rpc('atlas_flow_create', { scenes: sevenGaps })
    expect(createdBatch.status, JSON.stringify(createdBatch.error)).toBe('ok')
    expect(createdBatch.data.flowProjectId).toBe('11111111-aaaa-4bbb-8ccc-000000000001')
    expect(createdBatch.data.scenes).toHaveLength(7)
    expect(createEmptySpy).toHaveBeenCalledTimes(1)
    expect(startBatchSpy).toHaveBeenCalledTimes(1)

    // Verifica que todas as 7 cenas preservam o teto 0 créditos e o mesmo projeto remoto (nunca 1 projeto por cena).
    const persistedBatch = flowVideoRepository.getBatch(createdBatch.data.id)!
    expect(persistedBatch.flowProjectMode).toBe('existing')
    expect(persistedBatch.flowProjectId).toBe('11111111-aaaa-4bbb-8ccc-000000000001')
    expect(persistedBatch.scenes.every(s => s.settings.maxCreditsPerJob === 0)).toBe(true)
    // Plateia e ambiente NÃO receberam referência da banda automaticamente; performance recebeu banda + cenário; independent recebeu [].
    expect(persistedBatch.scenes[0]!.refOverrides.includeIds).toHaveLength(2)
    expect(persistedBatch.scenes[1]!.refOverrides.includeIds).toEqual([captured.data.reference.id])
    expect(persistedBatch.scenes[5]!.refOverrides.includeIds).toEqual([])

    // 6) Simula conclusão dos 7 vídeos MP4 reais em disco e verifica importação + posicionamento via atlas_flow_status.
    for (let i = 0; i < persistedBatch.scenes.length; i++) {
      const s = persistedBatch.scenes[i]!
      const mp4 = path.join(tempRoot, `flow-scene-${i + 1}.mp4`)
      await makeMp4(mp4, 8, '0x3a6b4c')
      const asset = flowVideoRepository.createAsset({
        sceneId: s.id,
        batchId: persistedBatch.id,
        projectId: persistedBatch.projectId,
        jobId: null,
        kind: 'direct_video',
        filePath: mp4,
        mimeType: 'video/mp4',
        fileSize: fs.statSync(mp4).size,
        isMock: false,
        approvalStatus: 'approved',
      })
      flowVideoRepository.updateScene(s.id, { status: 'completed', selectedVideoAssetId: asset.id })
    }

    const statusRes = await rpc('atlas_flow_status', { batchId: persistedBatch.id })
    expect(statusRes.status).toBe('ok')
    expect(statusRes.data.completedCount).toBe(7)
    expect(Object.keys(statusRes.data.editorImports)).toHaveLength(7)

    // 7) Valida a timeline final: 7 novos clipes mudos inseridos, LipSync + Áudio Master + Legendas 100% preservados!
    const finalEditor = editorRepository.getProject(editor.id)!
    const brollClips = finalEditor.timeline.clips.filter(c => c.creativeMeta?.origin === 'flow_expansion')
    expect(brollClips).toHaveLength(7)
    expect(brollClips.every(c => c.muted && c.volume === 0)).toBe(true)
    expect(brollClips.map(c => c.start).sort((a, b) => a - b)).toEqual([0, 12, 16, 22, 28, 36, 44])

    // Ordem de faixas: Legenda (text) acima de B-roll · Atlas Flow, que fica acima de LipSync · Cantor.
    const captionIdx = finalEditor.timeline.tracks.findIndex(t => t.id === CAPTION_TRACK.id)
    const brollIdx = finalEditor.timeline.tracks.findIndex(t => t.name === 'B-roll · Atlas Flow')
    const lipsyncIdx = finalEditor.timeline.tracks.findIndex(t => t.name === 'LipSync · Cantor')
    expect(captionIdx).toBeGreaterThanOrEqual(0)
    expect(brollIdx).toBeGreaterThan(captionIdx)
    expect(lipsyncIdx).toBeGreaterThan(brollIdx)

    // LipSync intacto (start, inPoint, outPoint, syncAnchorSec)!
    const lipsyncClip = finalEditor.timeline.clips.find(c => c.id === 'clip-lipsync-v01')!
    expect(lipsyncClip).toMatchObject({ start: 4, inPoint: 0.5, outPoint: 7.5, syncAnchorSec: 3.5 })
    // Master audio intacto!
    const masterClip = finalEditor.timeline.clips.find(c => c.id === 'clip-master-audio')!
    expect(masterClip).toMatchObject({ start: 0, inPoint: 0, outPoint: 60, muted: false, volume: 1 })
    // Legenda intacta!
    const captionClip = finalEditor.timeline.clips.find(c => c.id === 'clip-caption-01')!
    expect(captionClip.text?.title).toBe('Verso principal da canção')

    // Validação oficial pela ferramenta MCP timeline_validate!
    const validated = await rpc('timeline_validate', { projectId: editor.musicProjectId, editorProjectId: editor.id })
    expect(validated.status).toBe('ok')
  })

  it('recupera automaticamente projeto remoto e referências de origem do Atlas Preview (mesmo com musicProjectId=null)', async () => {
    const { editor, folder } = await seedMusicVideoInEditor({ name: 'Atlas Preview · Minha Música · ab12 R1 V1', withMusicProject: false })

    // Cria o projeto Flow do Preview com vínculo remoto e referências em plan.json + video-production/state.json.
    const previewId = 'prev-001'
    const previewDir = path.join(tempRoot, 'atlas-preview', previewId)
    fs.mkdirSync(path.join(previewDir, 'video-production'), { recursive: true })
    const previewFlow = projectRepository.create({ name: 'Atlas Preview · Minha Música', projectType: 'music', workspace: 'flow', projectFolderPath: path.join(previewDir, 'flow-output') })
    const previewBatch = flowVideoRepository.createBatch({
      projectId: previewFlow.id,
      title: 'Atlas Preview · Frames',
      flowProjectMode: 'existing',
      flowProjectId: '22222222-bbbb-4ccc-8ddd-000000000002',
      flowProjectTitle: 'Atlas Preview · Minha Música',
    })

    const stageImg = path.join(folder, 'stage-approved.png')
    const singerImg = path.join(folder, 'singer-look-v2.png')
    const oldSingerImg = path.join(folder, 'singer-look-v1-old.png')
    await makePng(stageImg, '0x4a3b2c')
    await makePng(singerImg, '0x2c4a3b')
    await makePng(oldSingerImg, '0x999999')

    fs.writeFileSync(path.join(previewDir, 'plan.json'), JSON.stringify({
      schemaVersion: 1,
      id: previewId,
      name: 'Minha Música',
      sourceProjectId: null,
      sourceChannelId: editor.channelId,
      flowProjectId: previewFlow.id,
      flowBatchId: previewBatch.id,
      references: [
        { id: 'ref-stage', name: 'Palco principal', role: 'stage', path: stageImg, url: '' },
        { id: 'ref-singer-v2', name: 'Cantor Look v2', role: 'singer', path: singerImg, url: '' },
        { id: 'ref-singer-v1', name: 'Cantor Look v1 antigo', role: 'singer', path: oldSingerImg, url: '' },
      ],
      automation: {
        references: [
          { key: 'singer', referenceId: 'ref-singer-v2', historyReferenceIds: ['ref-singer-v1'], sourceIds: [] },
        ],
      },
    }), 'utf8')
    fs.writeFileSync(path.join(previewDir, 'video-production', 'state.json'), JSON.stringify({
      previewId,
      revision: 1,
      editorProjectId: editor.id,
      scenes: [],
    }), 'utf8')

    vi.spyOn(flowVideoQueueService, 'getCapabilities').mockResolvedValue(makeCaps())
    const auth = { authVerified: true, authenticatedUserId: 'local_default', editorDirectionContext: { editorProjectId: editor.id, getAudiovisualFormat: () => undefined } }

    // atlas_flow_context encontra automaticamente o Flow do Preview, o flowProjectId remoto e recupera apenas referências ativas!
    const ctx = await executeEditorAtlasFlowTool('atlas_flow_context', {}, auth)
    expect(ctx.status).toBe('ok')
    const data = ctx.data as any
    expect(data.linked.id).toBe(previewFlow.id)
    expect(data.linked.flowProjectId).toBe('22222222-bbbb-4ccc-8ddd-000000000002')
    expect(data.remote.id).toBe('22222222-bbbb-4ccc-8ddd-000000000002')
    expect(data.origin.kind).toBe('atlas_preview')
    expect(data.referenceSummary).toMatchObject({ hasScenario: true, hasSinger: true })
    // Referência antiga superada (historyReferenceIds) NÃO foi importada!
    expect(data.references.map((r: any) => r.name)).toContain('Palco principal')
    expect(data.references.map((r: any) => r.name)).toContain('Cantor Look v2')
    expect(data.references.map((r: any) => r.name)).not.toContain('Cantor Look v1 antigo')
  })

  it('recupera referências da Bíblia Visual (AI Studio) e do perfil oficial do artista respeitando rejeições existentes', async () => {
    const { editor, musicProject, channel, folder } = await seedMusicVideoInEditor({ name: 'Clipe AI Studio' })
    const run = aiStudioRepository.createRun({ projectId: musicProject!.id, channelId: channel!.id })
    aiStudioRepository.updateRunStatus(run.id, { editorProjectId: editor.id })

    const stagePath = path.join(folder, 'bible-stage.png')
    const rejectedPath = path.join(folder, 'rejected-stage.png')
    const bandSheetPath = path.join(folder, 'official-band-sheet.png')
    await makePng(stagePath, '0x334455')
    await makePng(rejectedPath, '0x554433')
    await makePng(bandSheetPath, '0x445533')

    aiStudioRepository.upsertArtistProfile({
      channelId: channel!.id,
      ownerUserId: 'local_default',
      stageName: 'Daniel Teste',
      permanentBandSheetPath: bandSheetPath,
    })

    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: 'local_default',
      projectId: musicProject!.id,
      runId: run.id,
      flowProjectId: '33333333-cccc-4ddd-8eee-000000000003',
      flowProjectTitle: 'Clipe AI Studio Remote',
      graph: {
        projectId: musicProject!.id,
        runId: run.id,
        schemaVersion: '1.0.0',
        updatedAt: new Date().toISOString(),
        scenes: {},
        nodes: {
          'ref-stage': {
            refId: 'ref-stage',
            bracketTag: '[cenario]',
            label: 'Teatro Iluminado',
            chainKind: 'scenario_chain',
            nodeKind: 'stage_master_composition',
            entityKey: 'stage:1',
            upstreamRefIds: [],
            dependentRefIds: [],
            dependentSceneIds: [],
            status: 'approved',
            visuallyApprovedByHuman: true,
            lockedByHuman: true,
            lockedForProduction: true,
            approvalSource: 'human',
            currentVersion: 1,
            currentLocalPath: stagePath,
            currentRelativePath: null,
            currentSha256: null,
            currentFileSize: null,
            currentMimeType: 'image/png',
            flowImageMetaId: null,
            externalJobId: null,
            sourceOrigins: [],
            versionHistory: [],
            staleUpstream: false,
            staleNotices: [],
            updatedAt: new Date().toISOString(),
          },
          'ref-rejected': {
            refId: 'ref-rejected',
            bracketTag: '[cenario]',
            label: 'Cenário Rejeitado',
            chainKind: 'scenario_chain',
            nodeKind: 'stage_master_composition',
            entityKey: 'stage:2',
            upstreamRefIds: [],
            dependentRefIds: [],
            dependentSceneIds: [],
            status: 'rejected',
            visuallyApprovedByHuman: false,
            lockedByHuman: false,
            lockedForProduction: false,
            approvalSource: 'human',
            currentVersion: 1,
            currentLocalPath: rejectedPath,
            currentRelativePath: null,
            currentSha256: null,
            currentFileSize: null,
            currentMimeType: 'image/png',
            flowImageMetaId: null,
            externalJobId: null,
            sourceOrigins: [],
            versionHistory: [],
            staleUpstream: false,
            staleNotices: [],
            updatedAt: new Date().toISOString(),
          },
        },
      } as any,
    })

    vi.spyOn(flowVideoQueueService, 'getCapabilities').mockResolvedValue(makeCaps())
    const auth = { authVerified: true, authenticatedUserId: 'local_default', editorDirectionContext: { editorProjectId: editor.id, getAudiovisualFormat: () => undefined } }

    const linked = await executeEditorAtlasFlowTool('atlas_flow_link', { create: true }, auth)
    expect(linked.status).toBe('ok')
    const data = linked.data as any
    // Reutilizou o projeto remoto existente da Bíblia Visual (nunca criou um novo)!
    expect(data.flowProjectId).toBe('33333333-cccc-4ddd-8eee-000000000003')
    expect(data.remoteCreated).toBe(false)
    // Recuperou cenário do grafo + BandSheet oficial do artista, ignorando o nó rejeitado!
    expect(data.referenceSummary).toMatchObject({ hasScenario: true, hasBand: true })
    expect(data.references.map((r: any) => r.name)).toContain('Teatro Iluminado')
    expect(data.references.map((r: any) => r.name)).not.toContain('Cenário Rejeitado')
  })

  it('reutiliza projeto remoto existente no Google Flow quando há correspondência única por título livre, e cria com título desambiguado se o nome colidir com outra produção', async () => {
    const { editor: ed1 } = await seedMusicVideoInEditor({ name: 'Canção Única' })
    const { editor: ed2 } = await seedMusicVideoInEditor({ name: 'Canção Repetida' })

    vi.spyOn(flowVideoQueueService, 'getCapabilities').mockResolvedValue(makeCaps())
    vi.spyOn(flowVideoQueueService, 'getActiveProviderId').mockReturnValue('flowpilot')
    vi.spyOn(flowVideoQueueService, 'getActiveProvider').mockReturnValue({ id: 'flowpilot', kind: 'flowpilot_http', isMock: false, label: 'FlowPilot' } as never)
    const fp = (flowVideoQueueService as unknown as {
      flowpilotProvider: { listFlowProjects: () => Promise<any[]>; createEmptyFlowProject: (reqId: string, title: string) => Promise<any> }
      refreshIdleFlowPilotHook: () => Promise<void>
    })
    vi.spyOn(fp, 'refreshIdleFlowPilotHook').mockResolvedValue(undefined)

    // Outra produção já usa o projeto remoto "Canção Repetida".
    const otherFlow = projectRepository.create({ name: 'Outro', projectType: 'music', workspace: 'flow' })
    flowVideoRepository.createBatch({ projectId: otherFlow.id, flowProjectMode: 'existing', flowProjectId: 'remote-owned-by-other', flowProjectTitle: 'Canção Repetida' })

    vi.spyOn(fp.flowpilotProvider, 'listFlowProjects').mockResolvedValue([
      { id: 'remote-free-match', title: 'Canção Única', url: 'https://labs.google/fx/tools/flow/project/remote-free-match' },
      { id: 'remote-owned-by-other', title: 'Canção Repetida', url: 'https://labs.google/fx/tools/flow/project/remote-owned-by-other' },
    ])
    const createEmptySpy = vi.spyOn(fp.flowpilotProvider, 'createEmptyFlowProject').mockImplementation(async (_reqId, title) => ({
      status: 'linked',
      id: 'remote-created-disambiguated',
      title,
    }))

    const auth1 = { authVerified: true, authenticatedUserId: 'local_default', editorDirectionContext: { editorProjectId: ed1.id, getAudiovisualFormat: () => undefined } }
    const res1 = await executeEditorAtlasFlowTool('atlas_flow_link', { create: true }, auth1)
    expect(res1.status).toBe('ok')
    expect((res1.data as any).flowProjectId).toBe('remote-free-match')
    expect((res1.data as any).remoteCreated).toBe(false)
    expect(createEmptySpy).not.toHaveBeenCalled()

    const auth2 = { authVerified: true, authenticatedUserId: 'local_default', editorDirectionContext: { editorProjectId: ed2.id, getAudiovisualFormat: () => undefined } }
    const res2 = await executeEditorAtlasFlowTool('atlas_flow_link', { create: true }, auth2)
    expect(res2.status).toBe('ok')
    expect((res2.data as any).flowProjectId).toBe('remote-created-disambiguated')
    expect((res2.data as any).remoteCreated).toBe(true)
    // Criou com título desambiguado porque "Canção Repetida" pertencia a outra produção!
    expect(createEmptySpy).toHaveBeenCalledTimes(1)
    expect(createEmptySpy.mock.calls[0]![1]).toContain('Canção Repetida · ')
  })

  it('permite gerar referência de cenário ausente em 0 créditos via registerAsReference e registra-a automaticamente ao concluir', async () => {
    const { editor } = await seedMusicVideoInEditor({ name: 'Clipe Sem Cenário' })
    const flowProj = projectRepository.create({ name: 'Flow Sem Cenário', projectType: 'music', workspace: 'flow' })
    flowVideoRepository.createBatch({ projectId: flowProj.id, flowProjectMode: 'existing', flowProjectId: '44444444-dddd-4eee-8fff-000000000004', flowProjectTitle: 'Flow Sem Cenário' })

    vi.spyOn(flowVideoQueueService, 'getCapabilities').mockResolvedValue(makeCaps())
    vi.spyOn(flowVideoQueueService, 'startBatch').mockImplementation(async (batchId) => {
      const b = flowVideoRepository.getBatch(batchId)!
      for (const s of b.scenes) flowVideoRepository.updateScene(s.id, { status: 'queued' })
      return flowVideoRepository.updateBatch(batchId, { status: 'running' })!
    })
    vi.spyOn(flowVideoQueueService, 'approveSceneImage').mockImplementation(async (sceneId, assetId) => {
      flowVideoRepository.updateAssetApproval(assetId, 'approved')
      flowVideoRepository.updateScene(sceneId, { selectedImageAssetId: assetId })
      return flowVideoRepository.getBatch(flowVideoRepository.getScene(sceneId)!.batchId)
    })

    const auth = { authVerified: true, authenticatedUserId: 'local_default', editorDirectionContext: { editorProjectId: editor.id, getAudiovisualFormat: () => undefined } }
    await executeEditorAtlasFlowTool('atlas_flow_link', { projectId: flowProj.id }, auth)

    // Vídeo sem cenário continua bloqueado fail-closed!
    const blocked = await executeEditorAtlasFlowTool('atlas_flow_create', {
      scenes: [{ mode: 'direct_video', sceneContext: 'audience', videoPrompt: 'Plateia aplaudindo' }],
    }, auth)
    expect(blocked.status).toBe('fatal_error')

    // Bootstrap de referência de cenário (image_only + registerAsReference) passa em 0 créditos!
    const bootstrap = await executeEditorAtlasFlowTool('atlas_flow_create', {
      scenes: [{
        mode: 'image_only',
        sceneContext: 'venue',
        imagePrompt: 'Wide photorealistic view of warm wooden theatre stage with tungsten lights, no people',
        registerAsReference: { role: 'cenario', name: 'Palco Gerado', tagKey: 'cenario' },
      }],
    }, auth)
    expect(bootstrap.status).toBe('ok')
    const batch = flowVideoRepository.getBatch((bootstrap.data as any).id)!
    const scene = batch.scenes[0]!
    expect(scene.settings.maxCreditsPerJob).toBe(0)

    // Simula conclusão da imagem gerada em disco e reconciliação automática.
    const generatedPng = path.join(tempRoot, 'generated-stage.png')
    await makePng(generatedPng, '0x7c5a32')
    const asset = flowVideoRepository.createAsset({
      sceneId: scene.id,
      batchId: batch.id,
      projectId: flowProj.id,
      jobId: null,
      kind: 'generated_image',
      filePath: generatedPng,
      mimeType: 'image/png',
      fileSize: fs.statSync(generatedPng).size,
      isMock: false,
      approvalStatus: 'pending',
    })
    flowVideoRepository.updateScene(scene.id, { status: 'completed', selectedImageAssetId: asset.id })

    await reconcileEditorAtlasFlow()

    const refsAfter = flowImagesRegistry.listProjectImages(flowProj.id)
    expect(refsAfter).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Palco Gerado', type: 'cenario', tagKey: 'cenario', approvalStatus: 'approved', uploadRightsConsented: true })]),
    )

    // Agora gerar cenas do mesmo local funciona imediatamente usando o cenário recém-registrado!
    const nextVideo = await executeEditorAtlasFlowTool('atlas_flow_create', {
      scenes: [{ mode: 'direct_video', sceneContext: 'audience', videoPrompt: 'Plateia emocionada sob luz quente' }],
    }, auth)
    expect(nextVideo.status).toBe('ok')
    expect((nextVideo.data as any).flowProjectId).toBe('44444444-dddd-4eee-8fff-000000000004')
  })

  it('retoma fila com falhas/pausas via resume_batch e retry sem jamais regerar cenas concluídas ou duplicar jobs em reconciliação', async () => {
    const { editor, folder } = await seedMusicVideoInEditor({ name: 'Clipe Retomada' })
    const flowProj = projectRepository.create({ name: 'Flow Retomada', projectType: 'music', workspace: 'flow' })
    flowVideoRepository.createBatch({ projectId: flowProj.id, flowProjectMode: 'existing', flowProjectId: '55555555-eeee-4fff-8aaa-000000000005', flowProjectTitle: 'Flow Retomada' })
    const stagePng = path.join(folder, 'stage.png')
    await makePng(stagePng)
    flowImagesRegistry.registerImage({
      projectId: flowProj.id,
      localPath: stagePng,
      name: 'Palco',
      tagKey: 'cenario',
      type: 'cenario',
      origin: 'flow_tag',
      approvalStatus: 'approved',
      reusable: true,
      uploadRightsConsented: true,
    })

    vi.spyOn(flowVideoQueueService, 'getCapabilities').mockResolvedValue(makeCaps())
    const startBatchSpy = vi.spyOn(flowVideoQueueService, 'startBatch').mockImplementation(async (batchId, opts) => {
      const b = flowVideoRepository.getBatch(batchId)!
      const targets = opts?.onlySceneIds ? new Set(opts.onlySceneIds) : null
      for (const s of b.scenes) {
        if ((!targets || targets.has(s.id)) && ['draft', 'paused', 'failed', 'cancelled'].includes(s.status)) {
          flowVideoRepository.updateScene(s.id, { status: 'queued', errorMessage: null })
        }
      }
      return flowVideoRepository.updateBatch(batchId, { status: 'running' })!
    })

    const auth = { authVerified: true, authenticatedUserId: 'local_default', editorDirectionContext: { editorProjectId: editor.id, getAudiovisualFormat: () => undefined } }
    await executeEditorAtlasFlowTool('atlas_flow_link', { projectId: flowProj.id }, auth)
    const created = await executeEditorAtlasFlowTool('atlas_flow_create', {
      scenes: [
        { mode: 'direct_video', sceneContext: 'audience', videoPrompt: 'Cena 1 plateia', startSec: 10, timelineDurationSec: 4 },
        { mode: 'direct_video', sceneContext: 'venue', videoPrompt: 'Cena 2 luzes', startSec: 16, timelineDurationSec: 4 },
        { mode: 'direct_video', sceneContext: 'audience', videoPrompt: 'Cena 3 mãos erguidas', startSec: 22, timelineDurationSec: 4 },
        { mode: 'direct_video', sceneContext: 'venue', videoPrompt: 'Cena 4 detalhe palco', startSec: 28, timelineDurationSec: 4 },
      ],
    }, auth)
    expect(created.status, JSON.stringify(created.error)).toBe('ok')
    const batchId = (created.data as any).id as string
    const batch = flowVideoRepository.getBatch(batchId)!
    const [s1, s2, s3, s4] = batch.scenes

    // Simula: s1 concluída, s2 falhou, s3 pausada, s4 aguardando reconciliação pós-timeout!
    const doneMp4 = path.join(folder, 'done-s1.mp4')
    await makeMp4(doneMp4, 6)
    const s1Asset = flowVideoRepository.createAsset({
      sceneId: s1!.id, batchId, projectId: flowProj.id, jobId: null, kind: 'direct_video',
      filePath: doneMp4, mimeType: 'video/mp4', fileSize: fs.statSync(doneMp4).size, isMock: false, approvalStatus: 'approved',
    })
    flowVideoRepository.updateScene(s1!.id, { status: 'completed', selectedVideoAssetId: s1Asset.id })
    flowVideoRepository.updateScene(s2!.id, { status: 'failed', errorMessage: 'timeout temporário' })
    flowVideoRepository.updateScene(s3!.id, { status: 'paused' })
    flowVideoRepository.updateScene(s4!.id, { status: 'paused' })
    const uncertainJob = flowVideoRepository.createJob({
      batchId, sceneId: s4!.id, projectId: flowProj.id, step: 'video',
      idempotencyKey: 'key-s4', providerId: 'flowpilot', isMock: false,
      requestPayload: {}, refsSnapshot: [],
    })
    flowVideoRepository.updateJob(uncertainJob.id, { status: 'reconciliation_required', reconciliationRequired: true })
    flowVideoRepository.updateBatch(batchId, { status: 'paused' })

    startBatchSpy.mockClear()

    // resume_batch retoma SOMENTE s2 e s3; pula s1 (concluída) e s4 (reconciliationRequired)!
    const resumed = await executeEditorAtlasFlowTool('atlas_flow_review', { action: 'resume_batch', batchId }, auth)
    expect(resumed.status).toBe('ok')
    expect((resumed.data as any).resumed).toBe(2)
    expect((resumed.data as any).skippedCompleted).toBe(1)
    expect((resumed.data as any).pendingReconciliation).toEqual([s4!.id])
    expect(startBatchSpy).toHaveBeenCalledWith(batchId, expect.objectContaining({
      onlySceneIds: [s2!.id, s3!.id],
      editorZeroCreditOnly: true,
    }))

    // Tentar retry em s1 (concluída) ou s4 (reconciliação pendente) falha fechado!
    expect((await executeEditorAtlasFlowTool('atlas_flow_review', { action: 'retry', sceneId: s1!.id }, auth)).status).toBe('fatal_error')
    expect((await executeEditorAtlasFlowTool('atlas_flow_review', { action: 'retry', sceneId: s4!.id }, auth)).status).toBe('fatal_error')
  })

  it('isola captura de referência da timeline ao projeto da sessão e respeita política do modo assistido', async () => {
    const { editor: ed1 } = await seedMusicVideoInEditor({ name: 'Projeto A' })
    const { lipsyncAsset: foreignAsset } = await seedMusicVideoInEditor({ name: 'Projeto B' })
    const flowProj = projectRepository.create({ name: 'Flow A', projectType: 'music', workspace: 'flow' })
    flowVideoRepository.createBatch({ projectId: flowProj.id, flowProjectMode: 'existing', flowProjectId: '66666666-ffff-4aaa-8bbb-000000000006' })

    const auth1 = { authVerified: true, authenticatedUserId: 'local_default', editorDirectionContext: { editorProjectId: ed1.id, getAudiovisualFormat: () => undefined } }
    await executeEditorAtlasFlowTool('atlas_flow_link', { projectId: flowProj.id }, auth1)

    // Não permite capturar frame de ativo pertencente a outro projeto do Editor!
    const crossCapture = await executeEditorAtlasFlowTool('atlas_flow_ref', {
      action: 'from_timeline',
      assetId: foreignAsset.id,
      timeSec: 1,
      role: 'cenario',
    }, auth1)
    expect(crossCapture.status).toBe('fatal_error')

    // Modo assistido permite atlas_flow_link, atlas_flow_ref e atlas_flow_plan (no planejamento), mas bloqueia atlas_flow_create!
    const assistedPolicy = buildEditorMcpSessionToolPolicy({
      autonomyMode: 'assisted',
      interactiveChat: true,
      allowBrollPlanning: true,
      permissions: { allowFlowExpansion: true, allowFlowNewImages: true },
    })
    expect(assistedPolicy.allowedTools).toContain('atlas_flow_link')
    expect(assistedPolicy.allowedTools).toContain('atlas_flow_ref')
    expect(assistedPolicy.allowedTools).toContain('atlas_flow_plan')
    expect(assistedPolicy.deniedTools).toContain('atlas_flow_create')
    expect(assistedPolicy.deniedTools).toContain('atlas_flow_review')
    expect(assistedPolicy.allowPaidExternal).toBe(false)
  })

  it('estabelece vínculo remoto quando o projeto local já estava vinculado com flowProjectId=null e remote=null (e recupera origem Live Director)', async () => {
    const { editor, musicProject, folder } = await seedMusicVideoInEditor({ name: 'Show Live Director' })
    const liveDir = path.join(tempRoot, 'live-director')
    fs.mkdirSync(liveDir, { recursive: true })
    const stagePhoto = path.join(folder, 'palco-com-todos.png')
    const singerPhoto = path.join(folder, 'singer-look.png')
    await makePng(stagePhoto, '0x553311')
    await makePng(singerPhoto, '0x113355')

    // Simula plano do Live Director com referências aprovadas + lote local pré-vinculado sem flowProjectId remoto.
    fs.writeFileSync(path.join(liveDir, `${musicProject!.id}.json`), JSON.stringify({
      projectId: musicProject!.id,
      references: [
        { id: 'ld-stage', role: 'stage', label: 'Palco com Todos', filePath: stagePhoto, approved: true },
        { id: 'ld-singer', role: 'singer', label: 'Cantor Look Live', filePath: singerPhoto, approved: true },
      ],
    }), 'utf8')

    const existingFlow = projectRepository.create({ name: 'Flow Local Sem Remoto', projectType: 'music', workspace: 'flow' })
    flowVideoRepository.createBatch({
      projectId: existingFlow.id,
      title: 'Lote Principal',
      flowProjectMode: 'create_new',
      flowProjectId: null,
      flowProjectTitle: 'Show Live Director',
    })

    vi.spyOn(flowVideoQueueService, 'getCapabilities').mockResolvedValue(makeCaps())
    vi.spyOn(flowVideoQueueService, 'getActiveProviderId').mockReturnValue('flowpilot')
    vi.spyOn(flowVideoQueueService, 'getActiveProvider').mockReturnValue({ id: 'flowpilot', kind: 'flowpilot_http', isMock: false, label: 'FlowPilot' } as never)
    const fp = (flowVideoQueueService as unknown as {
      flowpilotProvider: { listFlowProjects: () => Promise<any[]>; createEmptyFlowProject: (reqId: string, title: string) => Promise<any> }
      refreshIdleFlowPilotHook: () => Promise<void>
    })
    vi.spyOn(fp, 'refreshIdleFlowPilotHook').mockResolvedValue(undefined)
    vi.spyOn(fp.flowpilotProvider, 'listFlowProjects').mockResolvedValue([])
    const createEmptySpy = vi.spyOn(fp.flowpilotProvider, 'createEmptyFlowProject').mockResolvedValue({
      status: 'linked',
      id: '77777777-1111-4222-8333-000000000007',
      title: 'Flow Local Sem Remoto',
    })

    const auth = { authVerified: true, authenticatedUserId: 'local_default', editorDirectionContext: { editorProjectId: editor.id, getAudiovisualFormat: () => undefined } }

    // 1) Vincula inicialmente sem provisionar remoto (simula estado legado com flowProjectId=null).
    const firstLink = await executeEditorAtlasFlowTool('atlas_flow_link', { projectId: existingFlow.id, ensureRemote: false }, auth)
    expect(firstLink.status).toBe('ok')
    expect((firstLink.data as any).flowProjectId).toBeNull()
    expect((firstLink.data as any).remote).toBeNull()
    // Mesmo sem remoto ainda, as referências do Live Director já foram recuperadas!
    expect((firstLink.data as any).referenceSummary).toMatchObject({ hasScenario: true, hasSinger: true })

    // 2) Chama atlas_flow_link novamente no projeto já vinculado -> agora estabelece e persiste o vínculo remoto único!
    const established = await executeEditorAtlasFlowTool('atlas_flow_link', {}, auth)
    expect(established.status).toBe('ok')
    expect((established.data as any).reused).toBe(true)
    expect((established.data as any).flowProjectId).toBe('77777777-1111-4222-8333-000000000007')
    expect((established.data as any).remote?.id).toBe('77777777-1111-4222-8333-000000000007')
    expect(createEmptySpy).toHaveBeenCalledTimes(1)

    // Lote principal foi atualizado para mode='existing' + flowProjectId preenchido!
    const updatedBatches = flowVideoRepository.listBatches(existingFlow.id)
    expect(updatedBatches[0]!.flowProjectMode).toBe('existing')
    expect(updatedBatches[0]!.flowProjectId).toBe('77777777-1111-4222-8333-000000000007')
  })

  it('promove imagem gerada via use_ref tipado (role="cenario") e bloqueia atlas_flow_ref(tag) em referência sem consentimento', async () => {
    const { editor, folder } = await seedMusicVideoInEditor({ name: 'Clipe Tipagem Ref' })
    const flowProj = projectRepository.create({ name: 'Flow Tipagem', projectType: 'music', workspace: 'flow' })
    const batch = flowVideoRepository.createBatch({
      projectId: flowProj.id,
      flowProjectMode: 'existing',
      flowProjectId: '88888888-2222-4333-8444-000000000008',
    })

    // Registra uma imagem SEM consentimento de upload -> atlas_flow_ref(tag) deve recusar!
    const unconsentedPng = path.join(folder, 'unconsented.png')
    await makePng(unconsentedPng)
    const unconsented = flowImagesRegistry.registerImage({
      projectId: flowProj.id,
      localPath: unconsentedPng,
      name: 'Sem autorização',
      type: 'outro',
      origin: 'project_folder',
      approvalStatus: 'approved',
      reusable: true,
      uploadRightsConsented: false,
    })

    // Cria uma imagem gerada aprovada em uma cena do lote -> use_ref com role='cenario' deve promovê-la para cenário!
    const imported = flowVideoRepository.importScenes(batch.id, [{ sceneNumber: 1, mode: 'image_only', imagePrompt: 'Stage wide' }])!
    const genPng = path.join(folder, 'gen-stage.png')
    await makePng(genPng, '0x664422')
    const genAsset = flowVideoRepository.createAsset({
      projectId: flowProj.id,
      batchId: batch.id,
      sceneId: imported.scenes[0]!.id,
      jobId: null,
      kind: 'generated_image',
      filePath: genPng,
      mimeType: 'image/png',
      fileSize: fs.statSync(genPng).size,
      isMock: false,
      approvalStatus: 'approved',
    })

    const auth = { authVerified: true, authenticatedUserId: 'local_default', editorDirectionContext: { editorProjectId: editor.id, getAudiovisualFormat: () => undefined } }
    await executeEditorAtlasFlowTool('atlas_flow_link', { projectId: flowProj.id }, auth)

    const deniedTag = await executeEditorAtlasFlowTool('atlas_flow_ref', { action: 'tag', referenceId: unconsented.id, role: 'cenario' }, auth)
    expect(deniedTag.status).toBe('fatal_error')

    const promoted = await executeEditorAtlasFlowTool('atlas_flow_review', {
      action: 'use_ref',
      sceneId: imported.scenes[0]!.id,
      assetId: genAsset.id,
      role: 'cenario',
      tagKey: 'cenario',
      name: 'Cenário Promovido',
    }, auth)
    expect(promoted.status).toBe('ok')
    expect((promoted.data as any)).toMatchObject({ kind: 'cenario', tag: 'cenario', name: 'Cenário Promovido', approval: 'approved', uploadAuthorized: true })
  })

  it('reutiliza o projeto remoto do Atlas Preview quando o Editor/música está vinculado a outro projeto local do Flow da mesma produção e dispara plano salvo', async () => {
    const { editor, musicProject, folder } = await seedMusicVideoInEditor({ name: 'Não Foi Por Merecer' })

    // 1) Atlas Preview criou seu próprio projeto Flow local com o remoto da produção.
    const previewId = 'prev-nao-foi-por-merecer'
    const remoteId = '1572638a-0e7a-4fc2-9175-1619b525c00d'
    const previewDir = path.join(tempRoot, 'atlas-preview', previewId)
    fs.mkdirSync(path.join(previewDir, 'video-production'), { recursive: true })
    const previewFlow = projectRepository.create({
      name: 'Atlas Preview · Não Foi Por Merecer',
      projectType: 'music',
      workspace: 'flow',
      projectFolderPath: path.join(previewDir, 'flow-output'),
    })
    const previewBatch = flowVideoRepository.createBatch({
      projectId: previewFlow.id,
      title: 'Atlas Preview · Frames',
      flowProjectMode: 'existing',
      flowProjectId: remoteId,
      flowProjectTitle: 'Atlas Preview · Não Foi Por Merecer',
    })

    const stageImg = path.join(folder, 'cenario-lagoa.png')
    await makePng(stageImg, '0x2d5a7b')
    fs.writeFileSync(path.join(previewDir, 'plan.json'), JSON.stringify({
      schemaVersion: 1,
      id: previewId,
      name: 'Não Foi Por Merecer',
      sourceProjectId: musicProject!.id,
      sourceChannelId: editor.channelId,
      flowProjectId: previewFlow.id,
      flowBatchId: previewBatch.id,
      references: [
        { id: 'ref-stage', name: 'Cenário principal da história', role: 'stage', path: stageImg, url: '' },
      ],
    }), 'utf8')
    fs.writeFileSync(path.join(previewDir, 'video-production', 'state.json'), JSON.stringify({
      previewId,
      revision: 1,
      editorProjectId: editor.id,
      scenes: [],
    }), 'utf8')

    // 2) A música/Editor já tem OUTRO projeto Flow local vinculado (sem remoto próprio nos lotes).
    const editorFlow = projectRepository.create({
      name: 'Não Foi Por Merecer · Flow',
      projectType: 'music',
      workspace: 'flow',
      channelId: editor.channelId,
    })
    productionCenterRepository.mutate(musicProject!.id, { kind: 'link_flow', flowProjectId: editorFlow.id })

    // 3) Também existe um binding canônico prévio em ai_studio_flow_project_bindings sob outra chave da MESMA música.
    persistentProductionQueueStore.upsertFlowProjectBinding({
      runId: 'previous-editor-of-same-song',
      ownerUserId: 'local_default',
      projectId: musicProject!.id,
      flowProjectId: remoteId,
      flowProjectUrl: `https://labs.google/fx/tools/flow/project/${remoteId}`,
      flowProjectTitle: 'Atlas Preview · Não Foi Por Merecer',
    })

    vi.spyOn(flowVideoQueueService, 'getCapabilities').mockResolvedValue(makeCaps())
    const startBatchSpy = vi.spyOn(flowVideoQueueService, 'startBatch').mockImplementation(async (batchId) => {
      const b = flowVideoRepository.getBatch(batchId)!
      for (const s of b.scenes) flowVideoRepository.updateScene(s.id, { status: 'queued' })
      return flowVideoRepository.updateBatch(batchId, { status: 'running' })!
    })

    const auth = {
      authVerified: true,
      authenticatedUserId: 'local_default',
      editorDirectionContext: { editorProjectId: editor.id, getAudiovisualFormat: () => undefined },
    }

    // Contexto recupera referências e enxerga o projeto remoto do Preview.
    const ctx = await executeEditorAtlasFlowTool('atlas_flow_context', {}, auth)
    expect(ctx.status).toBe('ok')
    expect((ctx.data as any).linked.id).toBe(editorFlow.id)
    expect((ctx.data as any).remote.id).toBe(remoteId)
    expect((ctx.data as any).referenceSummary).toMatchObject({ hasScenario: true })

    // Salva plano antes de vincular remoto e depois chama atlas_flow_link + confirmação do plano.
    const planned = await executeEditorAtlasFlowTool('atlas_flow_plan', {
      scenes: [{ mode: 'direct_video', sceneContext: 'venue', videoPrompt: 'Barco azul e branco vazio no píer ao amanhecer', startSec: 0, timelineDurationSec: 7 }],
    }, auth)
    expect(planned.status).toBe('ok')
    const planId = (planned.data as any).id as string

    const linked = await executeEditorAtlasFlowTool('atlas_flow_link', {}, auth)
    expect(linked.status, JSON.stringify(linked.error)).toBe('ok')
    expect((linked.data as any).flowProjectId).toBe(remoteId)
    expect((linked.data as any).remoteCreated).toBe(false)

    const confirmed = await confirmPendingEditorAtlasFlowPlan(editor.id, planId)
    expect(confirmed.status, JSON.stringify(confirmed.error)).toBe('ok')
    expect((confirmed.data as any).flowProjectId).toBe(remoteId)
    expect(startBatchSpy).toHaveBeenCalledTimes(1)
  })

  it('mantém bloqueio fail-closed quando o projeto remoto pertence de fato a outra produção/música', async () => {
    const { editor: editorA } = await seedMusicVideoInEditor({ name: 'Música A' })
    const { musicProject: musicB } = await seedMusicVideoInEditor({ name: 'Música B' })

    const flowA = projectRepository.create({ name: 'Flow A', projectType: 'music', workspace: 'flow', channelId: editorA.channelId })
    const flowB = projectRepository.create({ name: 'Flow B', projectType: 'music', workspace: 'flow', channelId: musicB!.channelId })
    const remoteFromOtherBatch = '99999999-aaaa-4bbb-8ccc-000000000099'
    const remoteFromOtherBinding = '88888888-aaaa-4bbb-8ccc-000000000088'
    const remoteSharedWithOtherBinding = '77777777-aaaa-4bbb-8ccc-000000000077'

    flowVideoRepository.createBatch({
      projectId: flowB.id,
      title: 'Lote de outra produção',
      flowProjectMode: 'existing',
      flowProjectId: remoteFromOtherBatch,
      flowProjectTitle: 'Música B',
    })
    persistentProductionQueueStore.upsertFlowProjectBinding({
      runId: 'run-of-music-b',
      ownerUserId: 'local_default',
      projectId: musicB!.id,
      flowProjectId: remoteFromOtherBinding,
      flowProjectUrl: `https://labs.google/fx/tools/flow/project/${remoteFromOtherBinding}`,
      flowProjectTitle: 'Música B',
    })
    const authA = {
      authVerified: true,
      authenticatedUserId: 'local_default',
      editorDirectionContext: { editorProjectId: editorA.id, getAudiovisualFormat: () => undefined },
    }
    await executeEditorAtlasFlowTool('atlas_flow_link', { projectId: flowA.id, ensureRemote: false }, authA)

    const blockedByBatch = await executeEditorAtlasFlowTool('atlas_flow_link', { flowProjectId: remoteFromOtherBatch }, authA)
    expect(blockedByBatch.status).toBe('fatal_error')
    expect(blockedByBatch.error?.message).toContain('já pertence a outra produção')

    const blockedByBinding = await executeEditorAtlasFlowTool('atlas_flow_link', { flowProjectId: remoteFromOtherBinding }, authA)
    expect(blockedByBinding.status).toBe('fatal_error')
    expect(blockedByBinding.error?.message).toContain('já pertence a outra produção')

    // Mesmo que exista uma linha da própria música A, uma segunda linha pertencente à música B deve manter o bloqueio.
    persistentProductionQueueStore.upsertFlowProjectBinding({
      runId: editorA.musicProjectId!,
      ownerUserId: 'local_default',
      projectId: editorA.musicProjectId!,
      flowProjectId: remoteSharedWithOtherBinding,
      flowProjectUrl: `https://labs.google/fx/tools/flow/project/${remoteSharedWithOtherBinding}`,
      flowProjectTitle: 'Música A',
    })
    persistentProductionQueueStore.upsertFlowProjectBinding({
      runId: 'run-of-music-b-shared',
      ownerUserId: 'local_default',
      projectId: musicB!.id,
      flowProjectId: remoteSharedWithOtherBinding,
      flowProjectUrl: `https://labs.google/fx/tools/flow/project/${remoteSharedWithOtherBinding}`,
      flowProjectTitle: 'Música B',
    })

    const blockedByMixedBinding = await executeEditorAtlasFlowTool('atlas_flow_link', { flowProjectId: remoteSharedWithOtherBinding }, authA)
    expect(blockedByMixedBinding.status).toBe('fatal_error')
    expect(blockedByMixedBinding.error?.message).toContain('já pertence a outra produção')
  })
})
