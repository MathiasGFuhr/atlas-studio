import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveAudiovisualFormat } from '../../../shared/creativeEngine/audiovisualFormat'
import { insertTextClip } from '../../../shared/editor/timelineOps'
import { craftOriginalCinematicDirection, diagnoseArtistRepetition } from '../../../shared/creativeEngine/cinematicMemory'
import { auditEditingDirectorPromptBias } from '../../../shared/creativeEngine/editingAudit'
import { buildRichMusicalEditingMap, packageMediaIntelligenceForProvider } from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import {
  buildOpenCreativeDirectorPrompt,
  evaluateProfessionalQcScorecard,
} from '../../../shared/creativeEngine/montageLabAndDirector'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorTimeline } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { CreativeToolkitService } from './CreativeToolkitService'
import { MontageLabService } from './MontageLabService'

describe('Fase 9 — Laboratório de Montagem, Prévias Reais A/B, Refinamento Limitado e QC de 17 Critérios', () => {
  let tempRoot = ''

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-montagelab-phase9-'))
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

  it('gera prompt aberto com biasScore=0, renderiza prévias curtas reais A/B/C, escolhe vencedor e corrige defeitos em ciclo limitado', async () => {
    const vid1 = path.join(tempRoot, 'v1.mp4')
    const vid2 = path.join(tempRoot, 'v2.mp4')
    await runFfmpegResult([
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=480x270:r=15:d=3',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      vid1,
    ])
    await runFfmpegResult([
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'smptebars=s=480x270:r=15:d=3',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      vid2,
    ])

    const timeline: EditorTimeline = {
      aspect: '16:9',
      fps: 15,
      tracks: [
        { id: 'tr-broll', kind: 'video', name: 'B-roll', muted: true, locked: false, hidden: false },
        { id: 'tr-vocal', kind: 'video', name: 'Vocal', muted: true, locked: false, hidden: false },
      ],
      clips: [
        {
          id: 'c-v1',
          assetId: 'a-v1',
          trackId: 'tr-vocal',
          start: 0,
          inPoint: 0,
          outPoint: 2.5,
          sourceDuration: 3,
          volume: 0.8,
          muted: false, // Defeito intencional para validar autocorreção no ciclo de refinamento!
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
          id: 'c-b1',
          assetId: 'a-v2',
          trackId: 'tr-broll',
          start: 2.5,
          inPoint: 0,
          outPoint: 2.5,
          sourceDuration: 3,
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
    }

    const assets: EditorAsset[] = [
      {
        id: 'a-v1',
        projectId: 'p1',
        kind: 'video',
        origin: 'lipsync',
        name: 'v1.mp4',
        sourcePath: vid1,
        duration: 3,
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
        id: 'a-v2',
        projectId: 'p1',
        kind: 'video',
        origin: 'file',
        name: 'v2.mp4',
        sourcePath: vid2,
        duration: 3,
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

    const musicalMap = buildRichMusicalEditingMap({
      durationSec: 5,
      estimatedBpm: 68,
      genreHint: 'gospel acústico intimista',
    })
    const memoryDiagnosis = diagnoseArtistRepetition({ artistId: 'clara', history: [] })
    const brief = craftOriginalCinematicDirection({
      musicName: 'Silêncio no Altar',
      artistName: 'Clara Luz',
      genreOrStyle: 'gospel acústico intimista',
      musicalMap,
      memoryDiagnosis,
    })

    const continuity = {
      analyzedClipsCount: 2,
      realMediaInspectedCount: 2,
      continuityScore: 92,
      issues: [],
      visualRepetitionRate: 0,
    }
    const documentaryFormat = resolveAudiovisualFormat({ instruction: 'Formato: Documentário observacional' })
    const documentaryQc = {
      timeline, assets, brief, continuity, memoryDiagnosis, realInspectionPerformed: true,
      audiovisualFormat: documentaryFormat,
    }
    expect(evaluateProfessionalQcScorecard(documentaryQc).defects).toContainEqual(expect.objectContaining({
      code: 'QC_DOCUMENTARY_MISSING_DISCLOSURE', clipId: 'c-v1', severity: 'error',
    }))
    const labeled = insertTextClip(timeline, 'title-chapter', {
      title: 'Reconstituição gerada com IA', start: 0, exactStart: true, duration: 2.5,
    }).timeline
    expect(evaluateProfessionalQcScorecard({ ...documentaryQc, timeline: labeled }).defects.map((defect) => defect.code))
      .not.toContain('QC_DOCUMENTARY_MISSING_DISCLOSURE')

    const mediaPkg = packageMediaIntelligenceForProvider({ provider: 'claude', clips: [] })
    const toolkitSnap = new CreativeToolkitService({ skipBinaryProbes: true }).getSnapshot()

    // 1. Prompt do Open Creative Director tem biasScore = 0 (zero receita fixa!)
    const prompt = buildOpenCreativeDirectorPrompt({
      projectName: 'Silêncio no Altar',
      provider: 'claude',
      brief,
      musicalMap,
      mediaPackage: mediaPkg,
      continuity,
      memoryDiagnosis,
      toolkitSnapshot: toolkitSnap,
      timeline,
    })
    const bias = auditEditingDirectorPromptBias(prompt)
    expect(bias.hasMandatoryOpFloor).toBe(false)
    expect(bias.hasHardcodedPillarRecipe).toBe(false)
    expect(bias.hasVisualMediaInspectionContext).toBe(true)
    expect(bias.hasArtistCinematicMemoryContext).toBe(true)
    expect(bias.hasToolDiscoveryContext).toBe(true)
    expect(bias.biasScore).toBe(0)

    // 2. Laboratório de Montagem renderiza 3 prévias curtas reais e escolhe a variante coerente com intimismo
    const lab = new MontageLabService()
    const exp = await lab.runMontageExperiment({
      baseTimeline: timeline,
      assets,
      brief,
      musicalMap,
      continuity,
      memoryDiagnosis,
      workDir: tempRoot,
      renderRealPreviews: true,
      previewDurationSec: 1.5,
    })
    expect(exp.comparedVariants).toHaveLength(3)
    expect(exp.comparedVariants.every((v) => v.previewInspected && v.renderedPreviewPath && fs.existsSync(v.renderedPreviewPath))).toBe(true)
    expect(exp.winnerVariantId).toBe('variant-restrained')

    // 3. QC bloqueia aprovação quando realInspectionPerformed === false
    const uninspectedQc = evaluateProfessionalQcScorecard({
      timeline,
      assets,
      brief,
      continuity,
      memoryDiagnosis,
      realInspectionPerformed: false,
    })
    expect(uninspectedQc.approved).toBe(false)
    expect(uninspectedQc.defects.some((d) => d.code === 'QC_UNINSPECTED_NO_APPROVAL')).toBe(true)

    // 4. Ciclo limitado de refinamento corrige automaticamente o vídeo desmutado e encerra com QC aprovado
    const winner = exp.comparedVariants.find((v) => v.variantId === exp.winnerVariantId)!
    const refined = lab.runBoundedRefinementCycle({
      timeline: winner.timeline,
      assets,
      brief,
      continuity,
      memoryDiagnosis,
      realInspectionPerformed: true,
      maxCycles: 2,
    })
    expect(refined.cycles.length).toBeLessThanOrEqual(2)
    expect(refined.finalQc.approved).toBe(true)
    expect(refined.finalTimeline.clips.find((c) => c.id === 'c-v1')?.muted).toBe(true)
  }, 60_000)
})
