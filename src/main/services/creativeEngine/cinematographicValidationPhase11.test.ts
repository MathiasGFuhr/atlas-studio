import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  analyzeCrossProductionRepetition,
  extractTimelineStructuralSignature,
} from '../../../shared/creativeEngine/editingAudit'
import {
  applyEditorAiDirectorPlan,
  buildLocalDeterministicAiPlan,
  type EditorAiDirectorMusicContext,
} from '../../../shared/editor/aiDirector'
import { buildEditorExportPlan, type EditorExportAssetInput } from '../../../shared/editor/exportPlan'
import { isEffectClip, isPlaceholderClip, isTextClip } from '../../../shared/editor/timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorTimeline } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'
import { MediaIntelligenceService } from './MediaIntelligenceService'
import { OpenCreativeEngineOrchestrator } from './OpenCreativeEngineOrchestrator'

interface RepresentativeProjectFixture {
  id: string
  name: string
  artistId: string
  artistName: string
  genre: string
  bpm: number
  concept: string
  timeline: EditorTimeline
  assets: EditorAsset[]
  musicContext: EditorAiDirectorMusicContext
  audioMasterPath: string
}

async function createSyntheticProductionFixture(input: {
  rootDir: string
  id: string
  name: string
  artistId: string
  artistName: string
  genre: string
  bpm: number
  concept: string
  videoFilterExpr: string
  audioExpr: string
}): Promise<RepresentativeProjectFixture> {
  const dir = path.join(input.rootDir, input.id)
  fs.mkdirSync(dir, { recursive: true })
  const audioPath = path.join(dir, 'master.wav')
  const vocalVid = path.join(dir, 'V01_vocal.mp4')
  const brollVid = path.join(dir, 'B01_broll.mp4')

  await runFfmpegResult([
    '-y',
    '-hide_banner',
    '-f',
    'lavfi',
    '-i',
    input.audioExpr,
    '-c:a',
    'pcm_s16le',
    audioPath,
  ])

  await runFfmpegResult([
    '-y',
    '-hide_banner',
    '-f',
    'lavfi',
    '-i',
    input.videoFilterExpr,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    vocalVid,
  ])

  await runFfmpegResult([
    '-y',
    '-hide_banner',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=480x270:r=15:d=8',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    brollVid,
  ])

  const assets: EditorAsset[] = [
    {
      id: `${input.id}-master-audio`,
      projectId: input.id,
      kind: 'audio',
      origin: 'file',
      name: 'master.wav',
      sourcePath: audioPath,
      duration: 18,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      createdAt: '2026-12-03T00:00:00Z',
    },
    {
      id: `${input.id}-v01`,
      projectId: input.id,
      kind: 'video',
      origin: 'lipsync',
      name: 'V01_vocal.mp4',
      sourcePath: vocalVid,
      duration: 8,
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
      id: `${input.id}-b01`,
      projectId: input.id,
      kind: 'video',
      origin: 'file',
      name: 'B01_broll.mp4',
      sourcePath: brollVid,
      duration: 8,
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
  ]

  const timeline: EditorTimeline = {
    aspect: '16:9',
    fps: 15,
    tracks: [
      { id: `${input.id}-tr-broll`, kind: 'video', name: 'B-roll Veo (Mudo)', muted: true, locked: false, hidden: false },
      { id: `${input.id}-tr-vocal`, kind: 'video', name: 'Cenas Principais / LipSync (Mudo)', muted: true, locked: false, hidden: false },
      { id: `${input.id}-tr-audio`, kind: 'audio', name: 'Master WAV Original (Travada)', muted: false, locked: true, hidden: false },
    ],
    clips: [
      {
        id: `${input.id}-master`,
        assetId: `${input.id}-master-audio`,
        trackId: `${input.id}-tr-audio`,
        start: 0,
        inPoint: 0,
        outPoint: 18,
        sourceDuration: 18,
        volume: 1,
        muted: false,
        locked: true,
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
        id: `${input.id}-clip-1`,
        assetId: `${input.id}-b01`,
        trackId: `${input.id}-tr-broll`,
        start: 0,
        inPoint: 0,
        outPoint: 6,
        sourceDuration: 8,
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
        aiSlot: {
          runId: `run-${input.id}`,
          sceneNumber: 1,
          sceneId: 'B01',
          sceneKind: 'broll',
          slotStatus: 'qc_approved',
          mediaOrigin: 'broll_narrative',
          sceneAssetId: `${input.id}-b01`,
          sceneAssetVersion: 1,
          aiBaselineFingerprint: null,
          plannedStartSec: 0,
          plannedEndSec: 6,
          syncOffsetSec: 0,
          musicalSection: 'Intro',
        },
      },
      {
        id: `${input.id}-clip-2`,
        assetId: `${input.id}-v01`,
        trackId: `${input.id}-tr-vocal`,
        start: 6,
        inPoint: 0.35,
        outPoint: 6.35,
        sourceDuration: 8,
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
        aiSlot: {
          runId: `run-${input.id}`,
          sceneNumber: 2,
          sceneId: 'V01',
          sceneKind: 'vocal',
          slotStatus: 'qc_approved',
          mediaOrigin: 'lipsync_vocal',
          sceneAssetId: `${input.id}-v01`,
          sceneAssetVersion: 1,
          aiBaselineFingerprint: null,
          plannedStartSec: 6,
          plannedEndSec: 12,
          syncOffsetSec: 0.35,
          musicalSection: 'Ponte',
        },
      },
      {
        id: `${input.id}-clip-3`,
        assetId: `${input.id}-b01`,
        trackId: `${input.id}-tr-broll`,
        start: 12,
        inPoint: 0,
        outPoint: 6,
        sourceDuration: 8,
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
        aiSlot: {
          runId: `run-${input.id}`,
          sceneNumber: 3,
          sceneId: 'B02',
          sceneKind: 'broll',
          slotStatus: 'qc_approved',
          mediaOrigin: 'broll_narrative',
          sceneAssetId: `${input.id}-b01`,
          sceneAssetVersion: 1,
          aiBaselineFingerprint: null,
          plannedStartSec: 12,
          plannedEndSec: 18,
          syncOffsetSec: 0,
          musicalSection: 'Clímax',
        },
      },
    ],
    watermarks: [],
    musicalCuts: [
      { timeSec: 0, label: 'Intro', kind: 'section' },
      { timeSec: 6, label: 'Ponte', kind: 'section' },
      { timeSec: 12, label: 'Clímax', kind: 'section' },
    ],
  }

  return {
    id: input.id,
    name: input.name,
    artistId: input.artistId,
    artistName: input.artistName,
    genre: input.genre,
    bpm: input.bpm,
    concept: input.concept,
    timeline,
    assets,
    audioMasterPath: audioPath,
    musicContext: {
      musicName: input.name,
      artistName: input.artistName,
      genreOrStyle: input.genre,
      estimatedBpm: input.bpm,
      conceptTitle: input.concept,
      conceptSummary: input.concept,
    },
  }
}

async function renderFinalExportSample(input: {
  timeline: EditorTimeline
  assets: EditorAsset[]
  outputPath: string
}): Promise<{ path: string; duration: number; meanLuma: number | null; colorTemp: string }> {
  fs.mkdirSync(path.dirname(input.outputPath), { recursive: true })
  const assetsMap: Record<string, EditorExportAssetInput> = {}
  for (const clip of input.timeline.clips) {
    if (isEffectClip(clip) || isTextClip(clip) || isPlaceholderClip(clip)) continue
    const a = input.assets.find((item) => item.id === clip.assetId)
    if (a && fs.existsSync(a.sourcePath)) {
      assetsMap[a.id] = { path: a.sourcePath, kind: a.kind, hasAudio: a.hasAudio }
    }
  }
  const plan = buildEditorExportPlan({
    timeline: input.timeline,
    assets: assetsMap,
    width: 480,
    height: 270,
    outputPath: input.outputPath,
    videoOnly: false,
  })
  await runFfmpegResult([
    '-y',
    '-hide_banner',
    ...plan.inputArgs,
    '-filter_complex',
    plan.filterGraph,
    ...plan.outputArgs,
  ])
  const probed = await probeVideo(input.outputPath)
  const mediaIntel = new MediaIntelligenceService()
  const insp = await mediaIntel.inspectVideoFile({
    assetId: path.basename(input.outputPath),
    videoPath: input.outputPath,
    outputDir: path.dirname(input.outputPath),
    generateContactSheet: false,
    extractFramesCount: 1,
  })
  return {
    path: input.outputPath,
    duration: probed.duration,
    meanLuma: insp.meanLuma,
    colorTemp: insp.colorTemperatureTendency,
  }
}

describe('Fase 11 — Validação Cinematográfica Comparativa (3 Propostas Opostas: Atual vs Open Creative Engine)', () => {
  let tempRoot = ''

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-val-phase11-'))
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

  it('comprova diversidade real nas timelines e nos vídeos renderizados entre Gospel Intimista, Show Intenso e Narrativo Emocional (custo US$ 0)', async () => {
    const startedMs = Date.now()
    const [gospel, show, narrative] = await Promise.all([
      createSyntheticProductionFixture({
        rootDir: tempRoot,
        id: 'proj-A-gospel',
        name: 'Silêncio no Altar',
        artistId: 'art-clara',
        artistName: 'Clara Luz',
        genre: 'gospel reverente intimista acústico piano',
        bpm: 68,
        concept: 'Sessão intimista em luz natural quente e planos contemplativos',
        videoFilterExpr:
          'testsrc2=s=480x270:r=15:d=8,eq=brightness=-0.16:contrast=0.9:saturation=0.65,colorbalance=rs=0.14:gs=0.04:bs=-0.12',
        audioExpr: "aevalsrc='0.14*sin(2*PI*220*t)':s=16000:d=18",
      }),
      createSyntheticProductionFixture({
        rootDir: tempRoot,
        id: 'proj-B-show',
        name: 'Fogo no Palco',
        artistId: 'art-horizonte',
        artistName: 'Banda Horizonte',
        genre: 'show musical grande intensidade arena rock gospel ao vivo',
        bpm: 134,
        concept: 'Espetáculo ao vivo multicâmera com energia de palco e público',
        videoFilterExpr:
          'testsrc2=s=480x270:r=15:d=8,eq=brightness=0.14:contrast=1.22:saturation=1.35',
        audioExpr: "aevalsrc='0.68*sin(2*PI*440*t)*(0.5+0.5*sin(2*PI*2.2*t))':s=16000:d=18",
      }),
      createSyntheticProductionFixture({
        rootDir: tempRoot,
        id: 'proj-C-narrative',
        name: 'Cartas da Estrada',
        artistId: 'art-tomas',
        artistName: 'Tomás Braga',
        genre: 'videoclipe narrativo emocional folk estrada memória',
        bpm: 94,
        concept: 'Curta-metragem emocional com paisagens documentais e metáforas visuais',
        videoFilterExpr:
          'testsrc=s=480x270:r=15:d=8,eq=brightness=-0.04:contrast=1.02:saturation=0.82,colorbalance=rs=-0.06:bs=0.10',
        audioExpr: "aevalsrc='if(lt(t,12),0.22*sin(2*PI*260*t),0.55*sin(2*PI*390*t))':s=16000:d=18",
      }),
    ])

    // Biblioteca pessoal licenciada para o projeto narrativo C
    const personalStockDir = path.join(tempRoot, 'personal-stock')
    fs.mkdirSync(personalStockDir, { recursive: true })
    fs.copyFileSync(narrative.assets[2]!.sourcePath, path.join(personalStockDir, 'estrada_rural_amanhecer.mp4'))

    // 1. BASELINE ATUAL DO ATLAS (antes do Open Creative Engine)
    const legacyTimelines = [gospel, show, narrative].map((fix) => {
      const plan = buildLocalDeterministicAiPlan({
        projectName: fix.name,
        timeline: fix.timeline,
        assets: fix.assets,
        preset: 'auto_polish',
        instruction: '',
        musicContext: fix.musicContext,
      })
      const applied = applyEditorAiDirectorPlan(fix.timeline, fix.assets, plan)
      return { projectId: fix.id, projectName: fix.name, timeline: applied.timeline }
    })
    const legacyCross = analyzeCrossProductionRepetition(
      legacyTimelines.map((t) => extractTimelineStructuralSignature(t)),
    )

    // 2. NOVO OPEN CREATIVE ENGINE (autônomo, com mídia real, Code Lab, stock e prévias)
    const orchestrator = new OpenCreativeEngineOrchestrator({
      memoryRootDir: path.join(tempRoot, 'oce-memory'),
    })

    const formatBriefs = [
      'Formato: sessão acústica intimista',
      'Formato: show ao vivo',
      'Formato: clipe narrativo cinematográfico',
    ]
    const sessions = await Promise.all(
      [gospel, show, narrative].map((fix, index) =>
        orchestrator.directProduction({
          projectId: fix.id,
          runId: `run-${fix.id}`,
          projectName: fix.name,
          artistId: fix.artistId,
          artistName: fix.artistName,
          genreOrStyle: fix.genre,
          estimatedBpm: fix.bpm,
          conceptSummary: fix.concept,
          userInstruction: formatBriefs[index],
          audioMasterPath: fix.audioMasterPath,
          timeline: fix.timeline,
          assets: fix.assets,
          provider: 'manual',
          autonomyMode: 'full_creative_director',
          workRootDir: path.join(tempRoot, 'oce-work'),
          memoryRootDir: path.join(tempRoot, 'oce-memory'),
          personalStockLibraries:
            fix.id === 'proj-C-narrative'
              ? [
                  {
                    id: 'lib-doc',
                    name: 'Acervo Documental',
                    rootDir: personalStockDir,
                    defaultAuthor: 'Acervo Próprio',
                    defaultLicense: 'Personal Commercial Owned',
                  },
                ]
              : [],
        }),
      ),
    )

    const oceSignatures = sessions.map((s) =>
      extractTimelineStructuralSignature({
        projectId: s.projectId,
        projectName: s.projectName,
        timeline: s.finalTimeline,
      }),
    )
    const oceCross = analyzeCrossProductionRepetition(oceSignatures)

    // PROVA 1: Salto expressivo de diversidade nas timelines (antes vs depois!)
    expect(legacyCross.diversityIndex).toBeLessThanOrEqual(60) // o fallback local já varia as transições por música
    expect(oceCross.diversityIndex).toBeGreaterThanOrEqual(75)
    expect(oceCross.diversityIndex).toBeGreaterThan(legacyCross.diversityIndex + 20)

    // PROVA 2: Coerência artística específica por obra (sem receitas idênticas!)
    const [sessGospel, sessShow, sessNarrative] = sessions as [
      (typeof sessions)[0],
      (typeof sessions)[0],
      (typeof sessions)[0],
    ]
    expect(oceSignatures[0]!.transitionIds).toEqual([]) // Gospel intimista: corte seco limpo!
    expect(oceSignatures[0]!.punchInSplitCount).toBe(0) // Gospel intimista: planos longos sem cortes ansiosos!
    expect(oceSignatures[1]!.punchInSplitCount).toBeGreaterThanOrEqual(1) // Show intenso: cortes multicâmera!
    expect(sessShow.customCompositions.length).toBeGreaterThanOrEqual(1) // Show: composição sob demanda!
    expect(sessNarrative.stockProvenance.length).toBeGreaterThanOrEqual(1) // Narrativo: stock licenciado com proveniência!
    expect(sessNarrative.customCompositions.length).toBeGreaterThanOrEqual(1) // Narrativo: composição Code Lab!

    // Todas as 3 sessões passaram no QC Profissional de 17 critérios com inspeção real
    for (const s of sessions) {
      expect(s.qcScorecard.realInspectionPerformed).toBe(true)
      expect(s.qcScorecard.approved).toBe(true)
      // SyncOffsetSec (0.35s) e master audio preservados integralmente
      const vocalClip = s.finalTimeline.clips.find((c) => c.id === `${s.projectId}-clip-2`)!
      expect(vocalClip.inPoint).toBe(0.35)
      const masterAudio = s.finalTimeline.clips.find((c) => c.id === `${s.projectId}-master`)!
      expect(masterAudio.locked).toBe(true)
      expect(masterAudio.muted).toBe(false)
    }

    // PROVA 3: Renderização real dos vídeos exportados finais (MP4 com áudio master) comprovando diferenças nos pixels/cor!
    const exportedRenders = await Promise.all(
      sessions.map((s, idx) => {
        const fix = [gospel, show, narrative][idx]!
        const allAssets: EditorAsset[] = [
          ...fix.assets,
          ...s.addedEditorAssets.map((a) => ({
            id: a.assetId,
            projectId: s.projectId,
            kind: a.kind,
            origin: 'file' as const,
            name: a.name,
            sourcePath: a.sourcePath,
            duration: a.duration,
            width: a.width,
            height: a.height,
            fps: a.fps,
            hasAudio: false,
            proxyStatus: 'none' as const,
            proxyPath: null,
            thumbsPath: null,
            thumbsCount: 0,
            thumbsTileWidth: 0,
            waveformPath: null,
            createdAt: '2026-12-03T00:00:00Z',
          })),
        ]
        return renderFinalExportSample({
          timeline: s.finalTimeline,
          assets: allAssets,
          outputPath: path.join(tempRoot, 'exports', `${s.projectId}_final.mp4`),
        })
      }),
    )

    for (const rendered of exportedRenders) {
      expect(fs.existsSync(rendered.path)).toBe(true)
      expect(rendered.duration).toBeGreaterThanOrEqual(17.5)
      expect(rendered.meanLuma).not.toBeNull()
    }
    // Comprova diferença visual real nos vídeos finais renderizados (luminância/tratamento fotográfico distintos)
    const distinctLumas = new Set(exportedRenders.map((r) => Math.round((r.meanLuma ?? 0) / 8)))
    expect(distinctLumas.size).toBeGreaterThanOrEqual(2)

    const elapsedSec = Number(((Date.now() - startedMs) / 1000).toFixed(2))
    console.info(
      '[PHASE11_VALIDATION_METRICS]',
      JSON.stringify(
        {
          elapsedSec,
          externalCostUsd: 0,
          legacy: {
            diversityIndex: legacyCross.diversityIndex,
            effectOverlapRatio: legacyCross.effectOverlapRatio,
            transitionOverlapRatio: legacyCross.transitionOverlapRatio,
            titleTemplateOverlapRatio: legacyCross.titleTemplateOverlapRatio,
            openingOverlapRatio: legacyCross.openingOverlapRatio,
          },
          openCreativeEngine: {
            diversityIndex: oceCross.diversityIndex,
            effectOverlapRatio: oceCross.effectOverlapRatio,
            transitionOverlapRatio: oceCross.transitionOverlapRatio,
            titleTemplateOverlapRatio: oceCross.titleTemplateOverlapRatio,
            openingOverlapRatio: oceCross.openingOverlapRatio,
          },
          productions: sessions.map((s, idx) => ({
            id: s.projectId,
            name: s.projectName,
            visualLanguage: s.brief.visualLanguage,
            opening: s.brief.openingStrategy.kind,
            climax: s.brief.climaxConstruction.kind,
            lookName: s.brief.photographicTreatment.baseColorGrade.lookName,
            restraintPreferred: s.brief.editingRhythm.restraintPreferred,
            transitionsCount: oceSignatures[idx]!.transitionIds.length,
            punchInSplits: oceSignatures[idx]!.punchInSplitCount,
            stockCount: s.stockProvenance.length,
            customCompositionsCount: s.customCompositions.length,
            montageWinner: s.montageExperiment.winnerVariantId,
            qcScore: s.qcScorecard.overallScore,
            qcApproved: s.qcScorecard.approved,
            exportedDurationSec: Number(exportedRenders[idx]!.duration.toFixed(2)),
            exportedMeanLuma: exportedRenders[idx]!.meanLuma,
            exportedColorTemp: exportedRenders[idx]!.colorTemp,
          })),
        },
        null,
        2,
      ),
    )
    expect(elapsedSec).toBeLessThan(120)
  }, 120_000)
})
