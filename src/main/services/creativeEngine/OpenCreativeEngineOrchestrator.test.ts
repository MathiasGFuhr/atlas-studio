import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorTimeline } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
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
