import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DirectorSessionMcpTelemetry } from '../../../shared/creativeEngine/sessionContracts'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorTimeline } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { CreativeDirectorSessionStore } from './CreativeDirectorSessionStore'
import { OpenCreativeEngineOrchestrator } from './OpenCreativeEngineOrchestrator'

function makeTestTimeline(id: string, videoPath: string, withLockedManualClip = false): {
  timeline: EditorTimeline
  assets: EditorAsset[]
} {
  const assetId = `${id}-vid-1`
  const brollId = `${id}-vid-2`
  return {
    assets: [
      {
        id: assetId,
        projectId: id,
        kind: 'video',
        origin: 'lipsync',
        name: `${id}_V01.mp4`,
        sourcePath: videoPath,
        duration: 4,
        width: 480,
        height: 270,
        fps: 15,
        hasAudio: false,
        proxyStatus: 'none',
        proxyPath: null,
        thumbsPath: null,
        thumbsCount: 0,
        thumbsTileWidth: 0,
        waveformPath: null,
        createdAt: '2026-12-03T00:00:00Z',
      },
      {
        id: brollId,
        projectId: id,
        kind: 'video',
        origin: 'file',
        name: `${id}_B01.mp4`,
        sourcePath: videoPath,
        duration: 4,
        width: 480,
        height: 270,
        fps: 15,
        hasAudio: false,
        proxyStatus: 'none',
        proxyPath: null,
        thumbsPath: null,
        thumbsCount: 0,
        thumbsTileWidth: 0,
        waveformPath: null,
        createdAt: '2026-12-03T00:00:00Z',
      },
    ],
    timeline: {
      aspect: '16:9',
      fps: 15,
      tracks: [
        { id: `${id}-tr-broll`, kind: 'video', name: 'B-roll Veo (Mudo)', muted: true, locked: false, hidden: false },
        { id: `${id}-tr-vocal`, kind: 'video', name: 'Cenas Principais / LipSync (Mudo)', muted: true, locked: false, hidden: false },
      ],
      clips: [
        {
          id: `${id}-c-v1`,
          assetId,
          trackId: `${id}-tr-vocal`,
          start: 0,
          inPoint: 0.4,
          outPoint: 3.4,
          sourceDuration: 4,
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
          locked: withLockedManualClip,
          aiSlot: {
            runId: `run-${id}`,
            sceneNumber: 1,
            sceneId: 'V01',
            sceneKind: 'vocal',
            slotStatus: withLockedManualClip ? 'manually_edited' : 'qc_approved',
            mediaOrigin: 'lipsync_vocal',
            sceneAssetId: assetId,
            sceneAssetVersion: 1,
            aiBaselineFingerprint: null,
            plannedStartSec: 0,
            plannedEndSec: 3,
            syncOffsetSec: 0.4,
            ...(withLockedManualClip ? { manuallyLockedVersion: true } : {}),
          },
        },
        {
          id: `${id}-c-b1`,
          assetId: brollId,
          trackId: `${id}-tr-broll`,
          start: 3,
          inPoint: 0,
          outPoint: 3,
          sourceDuration: 4,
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
      ],
      watermarks: [],
      musicalCuts: [
        { timeSec: 0, label: 'Intro', kind: 'section' },
        { timeSec: 3, label: 'Clímax', kind: 'section' },
      ],
    },
  }
}

describe('Fase 10 — Open Creative Engine Orchestrator, Modo 100% IA, Self-Healing e Isolamento de 10 Produções Simultâneas', () => {
  let tempRoot = ''
  let sharedSampleVideo = ''

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-oce-phase10-'))
    sharedSampleVideo = path.join(tempRoot, 'sample.mp4')
    await runFfmpegResult([
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=480x270:r=15:d=4',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      sharedSampleVideo,
    ])
  })

  afterEach(() => {
    if (tempRoot && fs.existsSync(tempRoot)) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 })
      } catch {
        /* Windows handle release grace */
      }
    }
  })

  it.each([
    { label: 'montagem editável', locked: false, sameRevision: true },
    { label: 'montagem travada', locked: true, sameRevision: true },
    { label: 'recibo de outra revisão', locked: false, sameRevision: false },
  ])('preserva a timeline do agente e verifica a revisão: $label', async ({ locked, sameRevision }) => {
    const projectId = 'proj-revisao-acabamento'
    const revision = 4
    const durationSec = 3
    const { timeline, assets } = makeTestTimeline(projectId, sharedSampleVideo, locked)
    timeline.clips = timeline.clips.slice(0, 1)
    const preview = {
      editorProjectId: projectId,
      status: 'ok',
      outcome: 'ok',
      previewSha256: 'hash-previa',
      durationMs: 1,
      timestamp: '2026-12-03T00:00:00Z',
    } as const
    const mcpTelemetry: DirectorSessionMcpTelemetry = {
      attached: true,
      serverName: 'test-editor',
      exposedToolsCount: 2,
      exposedToolsSample: ['render_timeline_proxy', 'inspect_render'],
      invokedTools: [
        { ...preview, toolName: 'render_timeline_proxy', timelineRevision: sameRevision ? revision : revision - 1, previewRange: { startSec: 0, endSec: durationSec } },
        { ...preview, toolName: 'inspect_render', requestId: 'inspection-1', visualEvidence: true, previewDecodeOk: true,
          previewDurationSec: durationSec, previewSampleTimesSec: [0, 1.5, 2.9] },
      ],
    }
    const sessionStore = new CreativeDirectorSessionStore(path.join(tempRoot, 'sessions'))
    const orchestrator = new OpenCreativeEngineOrchestrator({ sessionStore, memoryRootDir: path.join(tempRoot, 'memory') })
    const session = await orchestrator.directProduction({
      projectId,
      projectName: 'Revisão temporal',
      artistId: 'artist-test',
      artistName: 'Artista teste',
      genreOrStyle: 'gospel acústico',
      timeline,
      assets,
      provider: 'codex',
      autonomyMode: 'full_creative_director',
      workRootDir: path.join(tempRoot, 'work'),
      editorBaseRevision: revision,
      agenticWorkspaceMode: true,
      skipMediaRenderInFastMode: true,
      permissions: { allowFlowExpansion: false, allowStockFootageSearch: false, allowWebResearch: false },
      invokeAiProvider: async () => ({ rawText: '{}', modelUsed: 'test-director', mcpTelemetry }),
    })

    expect(session.montageExperiment.comparedVariants[0]?.previewInspected).toBe(sameRevision)
    expect(session.timelineMutatedInMemory).toBe(false)
    expect(session.finalTimeline.clips).toMatchObject(timeline.clips.map(clip => ({
      ...clip,
      aiSlot: clip.aiSlot && {
        ...clip.aiSlot,
        aiBaselineFingerprint: clip.locked ? clip.aiSlot.aiBaselineFingerprint : expect.any(String),
      },
    })))
    expect(session.finalPreviewReviewed).toBe(sameRevision)
    expect(session.temporalReview).toMatchObject({
      revision,
      complete: sameRevision,
      uncoveredRanges: sameRevision ? [] : [{ startSec: 0, endSec: durationSec }],
    })
    expect(session.qcScorecard.realInspectionPerformed).toBe(sameRevision)
    if (!sameRevision) {
      expect(session.qcScorecard.approved).toBe(false)
      expect(session.qcScorecard.defects).toContainEqual(expect.objectContaining({ code: 'QC_UNINSPECTED_NO_APPROVAL' }))
      expect(session.operationalStage).toBe('completed_with_warnings')
    }
    expect(sessionStore.getLatestSessionForProject(projectId)).toMatchObject({
      finalPreviewReviewed: sameRevision,
      temporalReview: { revision, complete: sameRevision },
      qcScorecard: { realInspectionPerformed: sameRevision },
    })
  })

  it('executa ciclo autônomo completo (stock pessoal, Creative Code Lab alpha, prévias A/B, Self-Healing e preservação de clipes travados)', async () => {
    const personalStockDir = path.join(tempRoot, 'acervo-estrada')
    fs.mkdirSync(personalStockDir, { recursive: true })
    fs.copyFileSync(sharedSampleVideo, path.join(personalStockDir, 'estrada_rural_amanhecer.mp4'))

    const { timeline, assets } = makeTestTimeline('proj-narrativo', sharedSampleVideo, true)
    const orchestrator = new OpenCreativeEngineOrchestrator({
      memoryRootDir: path.join(tempRoot, 'memory'),
    })

    // Simula falha transitória do provedor IA para validar Self-Healing sem trocar de provedor
    const failingProvider = vi.fn(async () => {
      throw new Error('Transient timeout from provider CLI')
    })

    const session = await orchestrator.directProduction({
      projectId: 'proj-narrativo',
      runId: 'run-narrativo',
      projectName: 'Cartas da Estrada',
      artistId: 'artist-tomas',
      artistName: 'Tomás Braga',
      genreOrStyle: 'indie folk narrativo estrada memória',
      estimatedBpm: 94,
      conceptSummary: 'Curta-metragem emocional sobre memória e retorno',
      timeline,
      assets,
      provider: 'claude',
      autonomyMode: 'full_creative_director',
      workRootDir: path.join(tempRoot, 'work'),
      memoryRootDir: path.join(tempRoot, 'memory'),
      personalStockLibraries: [
        {
          id: 'lib-1',
          name: 'Acervo Autoral',
          rootDir: personalStockDir,
          defaultAuthor: 'Tomás Filmmaker',
          defaultLicense: 'Personal Commercial Owned',
        },
      ],
      invokeAiProvider: failingProvider,
    })

    expect(session.status).toBe('completed')
    expect(session.providerUsed).toBe('claude') // Nunca troca silenciosamente de provedor!
    expect(session.autonomousModeCleanUi).toBe(true)
    expect(session.selfHealingEvents.length).toBeGreaterThanOrEqual(1)
    expect(session.stockProvenance.length).toBeGreaterThanOrEqual(1)
    expect(session.customCompositions.length).toBeGreaterThanOrEqual(1)
    expect(session.montageExperiment.comparedVariants).toHaveLength(3)
    expect(session.qcScorecard.realInspectionPerformed).toBe(true)
    expect(session.qcScorecard.approved).toBe(true)

    // Clipe vocal travado pelo usuário permanece 100% intacto (offset 0.4s e sem colorGrade alterado!)
    const lockedVocal = session.finalTimeline.clips.find((c) => c.id === 'proj-narrativo-c-v1')!
    expect(lockedVocal.locked).toBe(true)
    expect(lockedVocal.inPoint).toBe(0.4)
    expect(lockedVocal.colorGrade).toBeUndefined()
  }, 90_000)

  it('executa 10 produções simultâneas com direções cinematográficas independentes sem misturar assets, contextos ou timelines', async () => {
    const orchestrator = new OpenCreativeEngineOrchestrator({
      memoryRootDir: path.join(tempRoot, 'multi-memory'),
    })

    const genres = [
      'gospel acústico intimista',
      'live show rock arena explosivo',
      'folk narrativo estrada memória',
      'balada piano reverente silêncio',
      'pop show festival palco',
      'indie cinema documentário viagem',
      'worship acústico violão suave',
      'rock alternativo show ao vivo',
      'curta narrativo carta família',
      'adoração intimista luz natural',
    ]

    const jobs = genres.map((genre, i) => {
      const id = `multi-proj-${i + 1}`
      const { timeline, assets } = makeTestTimeline(id, sharedSampleVideo, false)
      return orchestrator.directProduction({
        projectId: id,
        runId: `run-${id}`,
        projectName: `Música ${i + 1}`,
        artistId: `artist-${i + 1}`,
        artistName: `Artista ${i + 1}`,
        genreOrStyle: genre,
        estimatedBpm: i % 2 === 0 ? 70 : 132,
        timeline,
        assets,
        provider: 'manual',
        autonomyMode: 'full_creative_director',
        workRootDir: path.join(tempRoot, 'multi-work'),
        memoryRootDir: path.join(tempRoot, 'multi-memory'),
        skipMediaRenderInFastMode: true,
      })
    })

    const results = await Promise.all(jobs)
    expect(results).toHaveLength(10)
    expect(orchestrator.listActiveSessions()).toHaveLength(10)

    // Verifica isolamento total de projectId, artistId, assets e timelines
    const seenSessions = new Set(results.map((r) => r.sessionId))
    expect(seenSessions.size).toBe(10)

    for (let i = 0; i < 10; i += 1) {
      const res = results[i]!
      const expectedId = `multi-proj-${i + 1}`
      expect(res.projectId).toBe(expectedId)
      expect(res.artistId).toBe(`artist-${i + 1}`)
      // Nenhum clipe de outro projeto vazou para esta timeline
      const foreignClips = res.finalTimeline.clips.filter(
        (c) => c.role === 'media' && !c.assetId.startsWith(expectedId) && !c.assetId.startsWith('stock_') && !c.assetId.startsWith('codelab_'),
      )
      expect(foreignClips).toEqual([])
    }

    // Produções diferentes devem ter direções cinematográficas diferentes (não todas iguais!)
    const distinctOpeningKinds = new Set(results.map((r) => r.brief.openingStrategy.kind))
    const distinctLookNames = new Set(results.map((r) => r.brief.photographicTreatment.baseColorGrade.lookName))
    expect(distinctOpeningKinds.size).toBeGreaterThanOrEqual(2)
    expect(distinctLookNames.size).toBeGreaterThanOrEqual(2)
  }, 90_000)
})
