import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { MusicAnalysis, MusicCaption } from '../../../shared/musicAnalysis'
import { buildBpmAssessment } from '../../../shared/aiStudio/bpmAssessment'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'
import { alignLyricsToAudioCues, type RecognizedAudioWord } from '../../../shared/aiStudio/lyricAlignment'
import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import type { AiStudioMusicalInterpretationRecord } from '../../../shared/aiStudio/musicInterpretation'
import {
  resolveEffectiveCutPlannerBounds,
  validateLipsyncCutDurationConfig,
} from '../../../shared/aiStudio/productionDirectorConfig'
import {
  isConfirmedIndependentVocalRegion,
  type AcousticVocalEvidenceRegion,
} from '../../../shared/audio/vocalAutoCut'
import { runAcousticAnalysis } from '../../../shared/musicIntelligence/acousticEngine'
import { buildVocalAlignment } from '../../../shared/musicIntelligence/lyricAlignmentEngine'
import { decodeWavPcmStereoAndMono } from '../musicIntelligence/AudioIngestionService'
import { writeAtomicJsonArtifact } from './projectWorkspaceLayout'

function makeAnalysis(duration: number, silences: Array<{ start: number; end: number }> = []): MusicAnalysis {
  const frameDuration = 0.05
  const frameCount = Math.max(10, Math.round(duration / frameDuration))
  const energy = Array.from({ length: frameCount }, () => 0.35)
  const onsets: number[] = []
  for (let t = 0.5; t < duration; t += 1.0) onsets.push(Number(t.toFixed(2)))
  return {
    duration,
    sampleRate: 48000,
    energy,
    frameDuration,
    silence: silences,
    onsets,
  }
}

describe('P03 — Sincronização, classificação temporal e inteligência dos cortes LipSync', () => {
  it('BUG-P03-01: região DSP ambígua sem letra alinhada NUNCA vira canto principal confirmado e marca revisão humana', () => {
    const duration = 60
    const captions: MusicCaption[] = [
      { start: 2, end: 12, text: 'Refrão cantado com energia' },
      { start: 34, end: 42, text: 'Ponte cantada após interlúdio' },
      { start: 44, end: 52, text: 'Refrão final cantado' },
    ]
    const ambiguousInterludeRegion: AcousticVocalEvidenceRegion = {
      startSec: 16,
      endSec: 30,
      vocalScore: 0.67,
      bandScore: 0.33,
      subtype: 'VOCALIZATION',
      ambiguous: true,
      stemSeparationMode: 'stereo_spectral_dsp',
    }
    expect(isConfirmedIndependentVocalRegion(ambiguousInterludeRegion)).toBe(false)

    const plan = planNaturalMusicCuts({
      analysis: makeAnalysis(duration),
      masterDurationSec: duration,
      captions,
      acousticVocalRegions: [ambiguousInterludeRegion],
      interpretationSections: [
        {
          name: 'Intro',
          sectionType: 'intro',
          startSec: 0,
          endSec: 2,
          energyLevel: 'baixa',
          vocalRole: 'banda',
          emotionalIntent: 'Abertura',
          musicalNotes: 'Intro',
          p05CoverageHint: 'Plano geral',
        },
        {
          name: 'Refrão',
          sectionType: 'chorus',
          startSec: 2,
          endSec: 12,
          energyLevel: 'alta',
          vocalRole: 'cantor',
          emotionalIntent: 'Promessa',
          musicalNotes: 'Refrão',
          p05CoverageHint: 'Cantor',
        },
        {
          name: 'Interlúdio — Solo previsto',
          sectionType: 'instrumental_break',
          startSec: 12,
          endSec: 34,
          energyLevel: 'alta',
          vocalRole: 'banda',
          emotionalIntent: 'Solo',
          musicalNotes: 'Interlúdio',
          p05CoverageHint: 'Banda',
        },
        {
          name: 'Ponte',
          sectionType: 'bridge',
          startSec: 34,
          endSec: 42,
          energyLevel: 'alta',
          vocalRole: 'cantor',
          emotionalIntent: 'Declaração',
          musicalNotes: 'Ponte',
          p05CoverageHint: 'Close',
        },
        {
          name: 'Refrão final',
          sectionType: 'final_chorus',
          startSec: 44,
          endSec: 52,
          energyLevel: 'climax',
          vocalRole: 'cantor',
          emotionalIntent: 'Clímax',
          musicalNotes: 'Final',
          p05CoverageHint: 'Clímax',
        },
        {
          name: 'Outro',
          sectionType: 'outro',
          startSec: 52,
          endSec: 60,
          energyLevel: 'media',
          vocalRole: 'banda',
          emotionalIntent: 'Fecho',
          musicalNotes: 'Coda',
          p05CoverageHint: 'Palco',
        },
      ],
      minCutSec: 4,
      maxCutSec: 24,
      workflowCatalogMaxSec: 24,
      workflowFps: 24,
      workflowPaddingSec: 1,
    })

    // Nenhum corte no intervalo do interlúdio (12..34s) pode ser classificado como lead_vocal!
    const interludeCuts = plan.cuts.filter((c) => c.editStartSec >= 11.9 && c.editEndSec <= 34.1)
    expect(interludeCuts.length).toBeGreaterThanOrEqual(1)
    for (const c of interludeCuts) {
      expect(c.intervalClass).not.toBe('lead_vocal')
      expect(c.requiresLipSync).toBe(false)
      expect(c.reason).not.toMatch(/Trecho com canto/i)
    }
    expect(interludeCuts.some((c) => c.needsHumanReview === true)).toBe(true)

    // E sem confirmação estrutural instrumental, região DSP ambígua isolada vira 'uncertain' (jamais 'lead_vocal')
    const unconfirmedPlan = planNaturalMusicCuts({
      analysis: makeAnalysis(duration),
      masterDurationSec: duration,
      captions,
      acousticVocalRegions: [ambiguousInterludeRegion],
      minCutSec: 4,
      maxCutSec: 24,
    })
    const contested = unconfirmedPlan.cuts.find((c) => c.editStartSec >= 11.5 && c.editEndSec <= 34.5)
    expect(contested).toBeDefined()
    expect(contested!.intervalClass).not.toBe('lead_vocal')
    expect(contested!.needsHumanReview).toBe(true)
  })

  it('BUG-P03-02: distingue fala (Spoken Word), canto, transição, vocalização neural e preserva cobertura integral sem lacunas', () => {
    const duration = 70
    const captions: MusicCaption[] = [
      { start: 3, end: 9, text: 'Mãe, pai, ouve esta oração.' },
      { start: 10.5, end: 15, text: 'Essa canção é para o seu filho.' },
      { start: 18.5, end: 27, text: 'Verso cantado com melodia suave' },
      { start: 30, end: 36, text: 'Diz comigo agora em voz alta.' },
      { start: 39.5, end: 49, text: 'Refrão cantado com toda a banda' },
    ]
    const demucsVocalization: AcousticVocalEvidenceRegion = {
      startSec: 52,
      endSec: 58,
      vocalScore: 0.82,
      bandScore: 0.18,
      subtype: 'VOCALIZATION',
      ambiguous: false,
      stemSeparationMode: 'demucs_stems',
    }
    expect(isConfirmedIndependentVocalRegion(demucsVocalization)).toBe(true)

    const plan = planNaturalMusicCuts({
      analysis: makeAnalysis(duration, [{ start: 58.5, end: 70 }]),
      masterDurationSec: duration,
      captions,
      acousticVocalRegions: [demucsVocalization],
      alignedLines: [
        { lineNumber: 1, sectionTag: 'Spoken Word', officialText: captions[0]!.text, matchedRecognizedText: captions[0]!.text, start: 3, end: 9, confidence: 0.98, needsHumanReview: false },
        { lineNumber: 2, sectionTag: 'Spoken Word', officialText: captions[1]!.text, matchedRecognizedText: captions[1]!.text, start: 10.5, end: 15, confidence: 0.98, needsHumanReview: false },
        { lineNumber: 3, sectionTag: 'Verse 1', officialText: captions[2]!.text, matchedRecognizedText: captions[2]!.text, start: 18.5, end: 27, confidence: 0.97, needsHumanReview: false },
        { lineNumber: 4, sectionTag: 'Spoken Word - Firm Declaration', officialText: captions[3]!.text, matchedRecognizedText: captions[3]!.text, start: 30, end: 36, confidence: 0.98, needsHumanReview: false },
        { lineNumber: 5, sectionTag: 'Final Chorus', officialText: captions[4]!.text, matchedRecognizedText: captions[4]!.text, start: 39.5, end: 49, confidence: 0.99, needsHumanReview: false },
      ],
      minCutSec: 4,
      maxCutSec: 24,
      workflowCatalogMaxSec: 24,
      workflowFps: 24,
      workflowPaddingSec: 1,
    })

    expect(plan.coverageGapSec).toBe(0)
    expect(plan.cuts[0]!.editStartSec).toBe(0)
    expect(plan.cuts[plan.cuts.length - 1]!.editEndSec).toBe(duration)
    // Sem sobreposições nem lacunas
    for (let i = 1; i < plan.cuts.length; i += 1) {
      expect(plan.cuts[i]!.editStartSec).toBeCloseTo(plan.cuts[i - 1]!.editEndSec, 3)
    }

    const spokenCuts = plan.cuts.filter((c) => c.intervalClass === 'spoken')
    const sungCuts = plan.cuts.filter((c) => c.intervalClass === 'lead_vocal')
    const vocalizationCuts = plan.cuts.filter((c) => c.intervalClass === 'vocalization')
    const silenceCuts = plan.cuts.filter((c) => c.intervalClass === 'silence_ambience')

    expect(spokenCuts.length).toBe(2)
    expect(sungCuts.length).toBe(2)
    expect(vocalizationCuts.length).toBe(1)
    expect(silenceCuts.length).toBeGreaterThanOrEqual(1)
    expect(plan.preliminaryPendingP05).toBe(true)
    expect(plan.cuts.every((c) => c.preliminaryPendingP05 === true)).toBe(true)
  })

  it('Alinhamento recupera palavra inicial dividida em 2 tokens (Nem+um -> Nenhum) e corta estiramento DTW extremo', () => {
    const officialLyrics = [
      '[Verse 2]',
      'E vai atrás da ovelha que não volta mais',
      'E quando a encontra carrega com alegria',
      '[Chorus]',
      'Deus vai buscar onde você não pode alcançar',
      'Nenhum lugar é longe demais pro Senhor',
    ].join('\n')

    const words: RecognizedAudioWord[] = [
      { word: 'E', start: 10.0, end: 10.3, probability: 0.9 },
      { word: 'vai', start: 10.3, end: 10.7, probability: 0.95 },
      { word: 'atrás', start: 10.7, end: 11.2, probability: 0.95 },
      { word: 'da', start: 11.2, end: 11.4, probability: 0.95 },
      { word: 'ovelha', start: 11.4, end: 12.0, probability: 0.95 },
      { word: 'que', start: 12.0, end: 12.2, probability: 0.95 },
      { word: 'não', start: 12.2, end: 12.5, probability: 0.95 },
      { word: 'volta', start: 12.5, end: 13.0, probability: 0.95 },
      { word: 'mais', start: 13.0, end: 13.5, probability: 0.95 },
      // DTW esticou "E" por 2.5s logo após "mais"!
      { word: 'E', start: 13.5, end: 16.0, probability: 0.35 },
      { word: 'quando', start: 16.0, end: 16.4, probability: 0.95 },
      { word: 'a', start: 16.4, end: 16.6, probability: 0.95 },
      { word: 'encontra', start: 16.6, end: 17.3, probability: 0.95 },
      { word: 'carrega', start: 17.3, end: 18.0, probability: 0.95 },
      { word: 'com', start: 18.0, end: 18.3, probability: 0.95 },
      { word: 'alegria', start: 18.3, end: 19.2, probability: 0.95 },
      // Refrão
      { word: 'Deus', start: 22.0, end: 22.5, probability: 0.95 },
      { word: 'vai', start: 22.5, end: 22.9, probability: 0.95 },
      { word: 'buscar', start: 22.9, end: 23.4, probability: 0.95 },
      { word: 'onde', start: 23.4, end: 23.8, probability: 0.95 },
      { word: 'você', start: 23.8, end: 24.3, probability: 0.95 },
      { word: 'não', start: 24.3, end: 24.7, probability: 0.95 },
      { word: 'pode', start: 24.7, end: 25.1, probability: 0.95 },
      { word: 'alcançar', start: 25.1, end: 26.0, probability: 0.95 },
      // Whisper dividiu "Nenhum" em "Nem" + "um"!
      { word: 'Nem', start: 27.6, end: 28.0, probability: 0.85 },
      { word: 'um', start: 28.0, end: 28.4, probability: 0.92 },
      { word: 'lugar', start: 28.4, end: 29.0, probability: 0.98 },
      { word: 'é', start: 29.0, end: 29.3, probability: 0.95 },
      { word: 'longe', start: 29.3, end: 29.8, probability: 0.95 },
      { word: 'demais', start: 29.8, end: 30.4, probability: 0.95 },
      { word: 'pro', start: 30.4, end: 30.7, probability: 0.95 },
      { word: 'Senhor', start: 30.7, end: 31.6, probability: 0.95 },
    ]

    const report = alignLyricsToAudioCues({
      officialLyrics,
      recognizedCues: [],
      recognizedWords: words,
    })

    expect(report.unmatchedLineCount).toBe(0)
    // Linha 2 ("E quando a encontra..."): DTW esticado em "E" (13.5..16.0) é aparado para ~15.58s
    const lineEQuando = report.lines.find((l) => l.officialText.startsWith('E quando'))!
    expect(lineEQuando.start!).toBeGreaterThanOrEqual(15.4)
    expect(lineEQuando.start!).toBeLessThanOrEqual(16.0)

    // Linha 4 ("Nenhum lugar..."): recupera "Nem" + "um" começando em 27.6s (não 28.4s!)
    const lineNenhum = report.lines.find((l) => l.officialText.startsWith('Nenhum'))!
    expect(lineNenhum.start!).toBeCloseTo(27.6, 2)
  })

  it('Seções 6, 7 e 8: modo personalizado respeita alvo + teto rígido, rejeita valor fora do catálogo e garante LTX 8n+1 <= catalogMaxSec', () => {
    // Rejeita sem clamp silencioso valor acima do limite declarado de catálogo do LTX-2.3 HQ-A (24s)
    const invalidHq = validateLipsyncCutDurationConfig(
      { mode: 'custom', targetDurationSec: 18, maxDurationSec: 28 },
      'ltx-2.3-hq-a',
    )
    expect(invalidHq.ok).toBe(false)

    // Aceita modo personalizado válido (alvo 10s, teto rígido 14s) em LTX-2.3 HQ-A
    const validCustom = validateLipsyncCutDurationConfig(
      { mode: 'custom', targetDurationSec: 10, maxDurationSec: 14 },
      'ltx-2.3-hq-a',
    )
    expect(validCustom.ok).toBe(true)
    const bounds = resolveEffectiveCutPlannerBounds(validCustom.normalized, 'ltx-2.3-hq-a')
    expect(bounds.mode).toBe('custom')
    expect(bounds.targetCutSec).toBe(10)
    expect(bounds.maxCutSec).toBe(14)

    // Música sintética longa contínua (52s de canto contínuo) no modo personalizado (alvo 10s, máx rígido 14s)
    const longCaptions: MusicCaption[] = []
    for (let t = 0; t < 50; t += 5) {
      longCaptions.push({ start: t + 0.1, end: t + 4.7, text: `Frase cantada número ${t / 5 + 1}` })
    }
    const customPlan = planNaturalMusicCuts({
      analysis: makeAnalysis(52),
      masterDurationSec: 52,
      captions: longCaptions,
      minCutSec: bounds.minCutSec,
      targetCutSec: bounds.targetCutSec,
      maxCutSec: bounds.maxCutSec,
      cutDurationMode: 'custom',
      generationMarginSec: 1,
      workflowFps: 24,
      workflowPaddingSec: 1,
      workflowCatalogMaxSec: bounds.workflowLimitSec,
    })

    expect(customPlan.coverageGapSec).toBe(0)
    for (const c of customPlan.cuts) {
      expect(c.editDurationSec).toBeLessThanOrEqual(14.05)
      expect(c.timingSpec?.workflowSatisfies8nPlus1).toBe(true)
      expect(c.timingSpec?.withinWorkflowCatalogLimit).toBe(true)
      expect((c.timingSpec?.workflowInjectedDurationSec ?? 0)).toBeLessThanOrEqual(24)
    }

    // Modo inteligente em LTX-2.3 HQ-A (24s): garante que `floor(genDuration) + 1 <= 24s` (<= 577 frames!)
    const intelBounds = resolveEffectiveCutPlannerBounds({ mode: 'intelligent' }, 'ltx-2.3-hq-a')
    const intelPlan = planNaturalMusicCuts({
      analysis: makeAnalysis(52),
      masterDurationSec: 52,
      captions: longCaptions,
      minCutSec: intelBounds.minCutSec,
      targetCutSec: null,
      maxCutSec: intelBounds.maxCutSec,
      cutDurationMode: 'intelligent',
      generationMarginSec: 1,
      workflowFps: 24,
      workflowPaddingSec: 1,
      workflowCatalogMaxSec: intelBounds.workflowLimitSec,
    })
    expect(intelPlan.workflowCapacitySummary?.allWithinCatalogLimit).toBe(true)
    expect(intelPlan.workflowCapacitySummary?.maxInjectedDurationSecObserved).toBeLessThanOrEqual(24)
    for (const c of intelPlan.cuts) {
      expect(c.timingSpec?.workflowSatisfies8nPlus1).toBe(true)
      expect((c.timingSpec?.workflowComputedFrames ?? 0)).toBeLessThanOrEqual(24 * 24 + 1)
    }
  })

  it('Seção 9: avaliação de BPM representa honestamente ambiguidade 133,9 / ~67 / Style 72 sem sobrescrever silenciosamente', () => {
    const assessment = buildBpmAssessment({
      estimatedBpm: 133.9,
      sunoStyle: 'Country gospel ballad, slow 72 BPM 4/4 sway',
    })
    expect(assessment.status).toBe('ambiguous_half_double_time')
    expect(assessment.confidence).toBe('ambiguous_tempo')
    expect(assessment.estimatedBpm).toBe(133.9)
    expect(assessment.halfTimeCandidateBpm).toBe(67)
    expect(assessment.styleDeclaredBpm).toBe(72)
    expect(assessment.displayValue).toContain('67')
    expect(assessment.displayValue).toContain('133,9')
    expect(assessment.displayHint).toContain('72')
    expect(assessment.displayValue).not.toBe('72 BPM')
    expect(assessment.displayValue).not.toBe('133,9 BPM')
  })

  it.skipIf(process.env.ATLAS_RUN_P03_REAL_AUDIT !== '1')(
    'executa auditoria temporal P03 real sobre "Seu Filho Vai Voltar" reutilizando 100% os caches P02 (0 Whisper, 0 Codex)',
    { timeout: 60_000 },
    async () => {
      const t0 = Date.now()
      const pilotRoot = 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06'
      const projectId = '6f1b8af8-99a1-4232-8770-0601dd96bd5c'
      const runId = 'b94c31c7-4644-45c9-9343-06e90cc27883'
      const trackId = '35fdfc27-ab8a-4029-9caa-d52b96ce1727'
      const audioPath = path.join(pilotRoot, 'user-data', 'music', trackId, 'original.wav')
      const previewPath = path.join(pilotRoot, 'user-data', 'music', trackId, 'preview.wav')
      const wsDir = path.join(pilotRoot, 'workspace', 'insumos-musica', 'Seu Filho Vai Voltar')
      const interpPath = path.join(wsDir, '01_Audio', 'music-interpretation-ai.json')
      const cachePath = path.join(pilotRoot, 'user-data', 'music', trackId, 'captions', 'music-pipeline-cache-v2.json')

      const interpBeforeSha = crypto.createHash('sha256').update(fs.readFileSync(interpPath)).digest('hex')
      const officialLyrics = fs.readFileSync(path.join(wsDir, 'letra-oficial.txt'), 'utf8').trim()
      const sunoStyle = fs.readFileSync(path.join(wsDir, 'style.txt'), 'utf8').trim()
      const cachedWhisper = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as {
        cues: MusicCaption[]
        words: RecognizedAudioWord[]
      }
      const interpRecord = JSON.parse(
        fs.readFileSync(interpPath, 'utf8'),
      ) as AiStudioMusicalInterpretationRecord

      const tInspect0 = Date.now()
      const master = inspectTrackMasterFirst({
        originalPath: audioPath,
        previewPath,
        dbDurationSec: 283.96,
      })
      const inspectMs = Date.now() - tInspect0

      const tAc0 = Date.now()
      const decoded = decodeWavPcmStereoAndMono(fs.readFileSync(audioPath), 16000)
      const acoustic = runAcousticAnalysis({
        pcm: {
          sampleRate: decoded.sampleRate,
          channels: decoded.channels,
          totalSamplesPerChannel: decoded.totalSamplesPerChannel,
          mono: decoded.mono,
          left: decoded.left,
          right: decoded.right,
          analysisSampleRate: decoded.analysisSampleRate,
          vocalStem: null,
          accompanimentStem: null,
          stemSeparationMode: 'stereo_spectral_dsp',
        },
        alignment: buildVocalAlignment({
          durationSec: master.masterDurationSec,
          sampleRate: decoded.sampleRate,
          totalSamples: decoded.totalSamplesPerChannel,
          captions: [],
        }),
      })
      const acousticMs = Date.now() - tAc0

      const acousticVocalRegions: AcousticVocalEvidenceRegion[] = acoustic.regions
        .filter((r) => r.type === 'VOCAL' && r.endSec > r.startSec)
        .map((r) => ({
          startSec: r.startSec,
          endSec: r.endSec,
          vocalScore: r.vocalScore,
          bandScore: r.bandScore,
          choirScore: r.choirScore,
          subtype: r.subtype,
          hasWordlessVocal: r.hasWordlessVocal,
          ambiguous: r.ambiguous,
          stemSeparationMode: 'stereo_spectral_dsp',
          probableInstrument: r.probableInstrument,
        }))

      const tAlign0 = Date.now()
      const aligned = alignLyricsToAudioCues({
        officialLyrics,
        recognizedCues: cachedWhisper.cues,
        recognizedWords: cachedWhisper.words,
      })
      const alignMs = Date.now() - tAlign0

      const tPlan0 = Date.now()
      const bounds = resolveEffectiveCutPlannerBounds({ mode: 'intelligent' }, 'ltx-2.3-hq-a')
      const plan = planNaturalMusicCuts({
        analysis: master.analysis,
        masterDurationSec: master.masterDurationSec,
        captions: aligned.captions,
        alignedLines: aligned.lines,
        interpretationSections: interpRecord.interpretation.sections,
        acousticVocalRegions,
        minCutSec: bounds.minCutSec,
        targetCutSec: null,
        maxCutSec: bounds.maxCutSec,
        cutDurationMode: 'intelligent',
        generationMarginSec: 1,
        workflowFps: 24,
        workflowPaddingSec: 1,
        workflowCatalogMaxSec: bounds.workflowLimitSec,
      })
      const planMs = Date.now() - tPlan0

      const bpmAssessment = buildBpmAssessment({
        estimatedBpm: acoustic.estimatedBpm,
        sunoStyle,
      })

      // Validações rigorosas sobre a produção piloto real!
      expect(aligned.unmatchedLineCount).toBe(0)
      expect(aligned.lines.length).toBe(36)
      expect(plan.coverageGapSec).toBe(0)
      expect(plan.totalDuration).toBeCloseTo(283.96, 2)
      expect(plan.workflowCapacitySummary?.allWithinCatalogLimit).toBe(true)
      expect(plan.workflowCapacitySummary?.maxInjectedDurationSecObserved).toBeLessThanOrEqual(24)

      // 1. Interlúdio 189.66..210.34 NÃO contém nenhum corte classificado como lead_vocal e está sinalizado para revisão!
      const interludeCuts = plan.cuts.filter((c) => c.editStartSec >= 189.5 && c.editEndSec <= 210.5)
      expect(interludeCuts.length).toBeGreaterThanOrEqual(1)
      for (const c of interludeCuts) {
        expect(c.intervalClass).not.toBe('lead_vocal')
        expect(c.requiresLipSync).toBe(false)
      }
      expect(interludeCuts.some((c) => c.needsHumanReview === true)).toBe(true)

      // 2. Todos os 3 blocos Spoken Word são classificados como 'spoken' (Fala), nunca misturados em 'lead_vocal'!
      const spokenCuts = plan.cuts.filter((c) => c.intervalClass === 'spoken')
      expect(spokenCuts.length).toBe(3)
      expect(spokenCuts[0]!.editStartSec).toBeCloseTo(3.36, 1)
      expect(spokenCuts[0]!.editEndSec).toBeCloseTo(20.2, 1)
      expect(spokenCuts[1]!.editStartSec).toBeCloseTo(102.24, 1)
      expect(spokenCuts[1]!.editEndSec).toBeCloseTo(116.36, 1)
      expect(spokenCuts[2]!.editStartSec).toBeCloseTo(219.4, 1)
      expect(spokenCuts[2]!.editEndSec).toBeCloseTo(229.8, 1)

      // 3. Nenhum lugar nos 3 refrões recuperou a palavra "Nenhum" (~87.2s, ~177.9s, ~247.4s)!
      const nenhumLines = aligned.lines.filter((l) => l.officialText.startsWith('Nenhum lugar'))
      expect(nenhumLines).toHaveLength(3)
      expect(nenhumLines[0]!.start!).toBeCloseTo(87.2, 1)
      expect(nenhumLines[1]!.start!).toBeLessThan(178.1)
      expect(nenhumLines[2]!.start!).toBeCloseTo(247.4, 1)

      // 4. Artefato original xhigh do Codex preservado byte a byte!
      const interpAfterSha = crypto.createHash('sha256').update(fs.readFileSync(interpPath)).digest('hex')
      expect(interpAfterSha).toBe(interpBeforeSha)

      const evidencePath = path.join(pilotRoot, 'evidence', 'p03-temporal-audit.json')
      writeAtomicJsonArtifact(pilotRoot, 'evidence', 'p03-temporal-audit.json', {
        auditedAt: new Date().toISOString(),
        stage: 'P03_REAL_TEMPORAL_AUDIT',
        projectId,
        runId,
        trackId,
        timingsMs: {
          inspectMs,
          acousticMs,
          alignMs,
          planMs,
          totalReplanFromCachesMs: Date.now() - t0,
        },
        cachePreservation: {
          whisperReRun: false,
          codexReCalled: false,
          originalCodexXhighArtifactSha256Preserved: interpAfterSha,
        },
        bpmAssessment,
        alignmentSummary: {
          totalAlignedLines: aligned.lines.length,
          unmatchedLineCount: aligned.unmatchedLineCount,
          lowConfidenceCount: aligned.lowConfidenceCount,
          averageConfidence: aligned.averageConfidence,
          nenhumRecoveredStartsSec: nenhumLines.map((l) => ({ lineNumber: l.lineNumber, start: l.start, end: l.end })),
        },
        planSummary: {
          totalIntervals: plan.cuts.length,
          vocalCutCount: plan.vocalCutCount,
          spokenCutCount: plan.spokenCutCount,
          instrumentalOrSupportCutCount: plan.instrumentalOrSupportCutCount,
          uncertainOrReviewCount: plan.uncertainOrReviewCount,
          coverageGapSec: plan.coverageGapSec,
          workflowCapacitySummary: plan.workflowCapacitySummary,
          preliminaryPendingP05: plan.preliminaryPendingP05,
        },
        intervals: plan.cuts,
      })
      expect(fs.existsSync(evidencePath)).toBe(true)
    },
  )

  it('não marca revisão humana em trecho instrumental longo quando há apenas breve respingo DSP ambíguo (< 3s / < 22%)', () => {
    const duration = 60
    const captions: MusicCaption[] = [
      { start: 2, end: 18, text: 'Refrão cantado com energia' },
      { start: 35, end: 52, text: 'Refrão final cantado com força' },
    ]
    const briefStereoDspBleed: AcousticVocalEvidenceRegion = {
      startSec: 23.0,
      endSec: 24.5, // apenas 1.5s dentro de uma ponte instrumental de 17s (~9%)
      vocalScore: 0.73,
      bandScore: 0.27,
      subtype: 'VOCALIZATION',
      ambiguous: true,
      stemSeparationMode: 'stereo_spectral_dsp',
    }

    const plan = planNaturalMusicCuts({
      analysis: makeAnalysis(duration),
      masterDurationSec: duration,
      captions,
      acousticVocalRegions: [briefStereoDspBleed],
      minCutSec: 4,
      maxCutSec: 24,
      workflowCatalogMaxSec: 24,
      workflowFps: 24,
      workflowPaddingSec: 1,
    })

    const instrumentalBreak = plan.cuts.find((c) => c.editStartSec >= 17.5 && c.editEndSec <= 35.5)
    expect(instrumentalBreak).toBeDefined()
    expect(instrumentalBreak!.intervalClass).toBe('instrumental')
    expect(instrumentalBreak!.needsHumanReview).toBe(false)
    expect(plan.uncertainOrReviewCount).toBe(0)
  })
})
