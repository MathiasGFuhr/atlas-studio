import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { MusicCaption } from '../../../shared/musicAnalysis'
import type {
  AiStudioMusicAnalysisProgress,
  AiStudioMusicAnalysisStage,
} from '../../../shared/aiStudio/ipcTypes'
import {
  alignLyricsToAudioCues,
  parseSunoLyrics,
  stripInlineLyricTags,
  type LyricAlignmentReport,
  type RecognizedAudioWord,
} from '../../../shared/aiStudio/lyricAlignment'
import {
  auditMusicAnalysisQuality,
  type IndependentVocalRegion,
  type MusicQualityControlReport,
} from '../../../shared/aiStudio/musicQualityControl'
import { runAcousticAnalysis } from '../../../shared/musicIntelligence/acousticEngine'
import { buildVocalAlignment } from '../../../shared/musicIntelligence/lyricAlignmentEngine'
import { buildSrt } from '../../../shared/shortsExport'
import { getUserDataPath } from '../../paths'
import { logger } from '../logging/logger'
import {
  selectBestMusicWhisperModels,
  transcribeLocalAudio,
  type LocalAudioTranscribeOptions,
  type LocalAudioTranscribeResult,
  type VocalEnhancementMode,
  type WhisperWordTimestamp,
} from '../shorts/transcribeLocal'
import { decodeWavPcmStereoAndMono, ingestAudioFile } from '../musicIntelligence/AudioIngestionService'
import {
  separateAudioSources,
  type SeparatedStemsResult,
} from '../musicIntelligence/SourceSeparationService'
import { writeAtomicJsonArtifact } from './projectWorkspaceLayout'

export const MUSIC_ANALYSIS_STAGE_LABELS: Record<AiStudioMusicAnalysisStage, string> = {
  analyzing_audio: 'Analisando áudio',
  detecting_vocal_activity: 'Identificando atividade vocal',
  separating_vocals: 'Separando voz e instrumental',
  transcribing_music: 'Transcrevendo música',
  aligning_lyrics: 'Alinhando letra',
  verifying_sync: 'Verificando sincronização',
  repairing_inconsistent_segments: 'Corrigindo trechos inconsistentes',
  planning_cuts: 'Planejando cortes',
  completed: 'Análise concluída',
  failed: 'Falha na análise musical',
}

const STAGE_ORDER: AiStudioMusicAnalysisStage[] = [
  'analyzing_audio',
  'detecting_vocal_activity',
  'separating_vocals',
  'transcribing_music',
  'aligning_lyrics',
  'verifying_sync',
  'repairing_inconsistent_segments',
  'planning_cuts',
  'completed',
]

export type MusicTranscriberFn = (
  audioPath: string,
  outputDir: string,
  options?: LocalAudioTranscribeOptions,
) => Promise<LocalAudioTranscribeResult>

export type MusicSourceSeparatorFn = typeof separateAudioSources

export interface RobustMusicAnalysisInput {
  projectId: string
  trackId: string
  audioPath: string
  masterDurationSec: number
  officialLyrics: string
  language: string
  captionsDir: string
  workspaceRootDir: string
  transcribeAudio?: MusicTranscriberFn
  separateSources?: MusicSourceSeparatorFn
  /** Sobrescrita opcional para testes (evita inspecionar cache global de modelos). */
  cachedModelsOverride?: string[]
  /** Máximo de rodadas controladas de correção automática pelo QC musical (padrão: 2). */
  maxQcRepairRounds?: number
  onProgress?: (progress: AiStudioMusicAnalysisProgress) => void
}

export interface RobustMusicAnalysisResult {
  cues: MusicCaption[]
  words: WhisperWordTimestamp[]
  language: string
  alignment: LyricAlignmentReport
  qualityReport: MusicQualityControlReport
  acousticVocalRegions: IndependentVocalRegion[]
  estimatedBpm: number | null
  vocalSeparationMode:
    | VocalEnhancementMode
    | 'demucs_stems'
    | 'onnx_vocal_stems'
    | 'stereo_spectral_dsp'
    | 'mono_spectral_dsp'
  modelUsed: string
  retryAttemptsExecuted: number
  srtContent: string
  srtPath: string | null
  detail: string | null
}

function quickAudioHash(filePath: string, durationSec: number): string {
  const hash = crypto.createHash('sha256')
  try {
    const stat = fs.statSync(filePath)
    hash.update(`${stat.size}:${durationSec.toFixed(3)}`)
    const fd = fs.openSync(filePath, 'r')
    try {
      const sampleBytes = Math.min(stat.size, 512 * 1024)
      const buf = Buffer.alloc(sampleBytes)
      fs.readSync(fd, buf, 0, sampleBytes, 0)
      hash.update(buf)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    hash.update(`${filePath}:${durationSec}`)
  }
  return hash.digest('hex').slice(0, 24)
}

function mergeWordsInWindow(
  existing: WhisperWordTimestamp[],
  incoming: WhisperWordTimestamp[],
  windowStart: number,
  windowEnd: number,
): WhisperWordTimestamp[] {
  const kept = existing.filter((w) => {
    const mid = (w.start + w.end) / 2
    return mid < windowStart + 0.05 || mid > windowEnd - 0.05
  })
  const filteredIncoming = incoming.filter((w) => {
    const mid = (w.start + w.end) / 2
    return mid >= windowStart - 0.25 && mid <= windowEnd + 0.25
  })
  return [...kept, ...filteredIncoming].sort((a, b) => a.start - b.start || a.end - b.end)
}

function mergeCuesInWindow(
  existing: MusicCaption[],
  incoming: MusicCaption[],
  windowStart: number,
  windowEnd: number,
): MusicCaption[] {
  const kept = existing.filter((c) => {
    const mid = (c.start + c.end) / 2
    return mid < windowStart + 0.05 || mid > windowEnd - 0.05
  })
  const filteredIncoming = incoming.filter((c) => {
    const mid = (c.start + c.end) / 2
    return mid >= windowStart - 0.25 && mid <= windowEnd + 0.25
  })
  return [...kept, ...filteredIncoming].sort((a, b) => a.start - b.start || a.end - b.end)
}

function alignmentQualityKey(report: LyricAlignmentReport, qc: MusicQualityControlReport): number {
  return (
    (qc.passed ? 1000 : 0) +
    qc.matchedLinesCount * 15 -
    qc.unmatchedLinesCount * 12 -
    qc.lowConfidenceLinesCount * 3 +
    report.averageConfidence * 25 +
    qc.score * 0.5
  )
}

function writeAtomicTextFile(dir: string, fileName: string, content: string): string {
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, fileName)
  const tmp = `${target}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  fs.writeFileSync(tmp, content, 'utf8')
  fs.renameSync(tmp, target)
  return target
}

/**
 * Executa o pipeline robusto completo de análise musical (Seções 2, 3, 4 e 5):
 * 1. Inspeção acústica do master + detecção independente de atividade vocal (PCM estéreo/mono).
 * 2. Separação temporária de voz e instrumental (Demucs quando disponível; DSP centro-vocal STFT como fallback transparente).
 * 3. Transcrição musical especializada com Faster Whisper + timestamps por palavra.
 * 4. Alinhamento forçado monotônico por palavra com a letra oficial (sem inventar tempos).
 * 5. Controle de qualidade musical automático (cobertura, VAD vs legendas, intro, final, sobreposições).
 * 6. Segunda análise automática direcionada dos segmentos ausentes ou de baixa confiança.
 * 7. Geração e persistência completa de SRT e JSON sem alterar o áudio master original.
 */
export async function runRobustMusicTranscriptionAndAlignment(
  input: RobustMusicAnalysisInput,
): Promise<RobustMusicAnalysisResult> {
  const transcribe = input.transcribeAudio ?? transcribeLocalAudio
  const separate = input.separateSources ?? separateAudioSources
  const startedAt = new Date().toISOString()
  const completedStages: AiStudioMusicAnalysisStage[] = ['analyzing_audio']
  let usedVocalSeparation = false
  let usedRetryRepair = false

  const emitStage = (stage: AiStudioMusicAnalysisStage, detail: string, percent: number) => {
    const idx = Math.max(0, STAGE_ORDER.indexOf(stage))
    input.onProgress?.({
      stage,
      label: MUSIC_ANALYSIS_STAGE_LABELS[stage],
      detail,
      stepIndex: idx + 1,
      stepCount: STAGE_ORDER.length,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      startedAt,
      updatedAt: new Date().toISOString(),
      completedStages: [...completedStages],
      usedVocalSeparation,
      usedRetryRepair,
    })
  }

  const markStageDone = (stage: AiStudioMusicAnalysisStage) => {
    if (!completedStages.includes(stage)) completedStages.push(stage)
  }

  const officialLyrics = (input.officialLyrics ?? '').trim()
  const parsedOfficial = parseSunoLyrics(officialLyrics)
  const vocalLinesCount = parsedOfficial.filter((l) => !l.isInstrumentalMarker).length
  const durationSec = Math.max(0.1, Number(input.masterDurationSec) || 0.1)

  // ── Etapa 2: Decodificação PCM estéreo + Separação temporária de voz/instrumental + Atividade vocal independente ──
  emitStage(
    'detecting_vocal_activity',
    'Extraindo envelope estéreo, energia vocal e periodicidade harmônica do áudio master...',
    14,
  )

  let pcmMono: Float32Array | null = null
  let pcmLeft: Float32Array | null = null
  let pcmRight: Float32Array | null = null
  let pcmChannels = 2
  let pcmSampleRate = 48000
  let analysisSampleRate = 16000
  let totalSamplesPerChannel = Math.max(1, Math.round(durationSec * 48000))

  try {
    if (fs.existsSync(input.audioPath)) {
      const ext = path.extname(input.audioPath).toLowerCase()
      if (ext === '.wav') {
        const decoded = decodeWavPcmStereoAndMono(fs.readFileSync(input.audioPath), 16000)
        pcmMono = decoded.mono
        pcmLeft = decoded.left
        pcmRight = decoded.right
        pcmChannels = decoded.channels
        pcmSampleRate = decoded.sampleRate
        analysisSampleRate = decoded.analysisSampleRate
        totalSamplesPerChannel = decoded.totalSamplesPerChannel
      } else {
        const ingested = await ingestAudioFile({
          sourcePath: input.audioPath,
          keepCanonicalWav: false,
        })
        pcmMono = ingested.monoAnalysis
        pcmLeft = ingested.leftAnalysis
        pcmRight = ingested.rightAnalysis
        pcmChannels = ingested.metadata.channels
        pcmSampleRate = ingested.metadata.sampleRate
        analysisSampleRate = ingested.analysisSampleRate
        totalSamplesPerChannel = ingested.metadata.totalSamplesPerChannel
      }
    }
  } catch (err) {
    logger.warn('ai_studio.music_pipeline.pcm_decode_fallback', {
      trackId: input.trackId,
      error: err instanceof Error ? err.message : String(err),
    })
  }

  // Separação temporária de voz/instrumental (Demucs quando disponível; nunca modifica o master!)
  emitStage(
    'separating_vocals',
    'Preparando isolamento temporário de voz e acompanhamento (Demucs ou DSP estéreo)...',
    24,
  )
  const audioHash = quickAudioHash(input.audioPath, durationSec)
  let stems: SeparatedStemsResult | null = null
  let demucsVocalWavPath: string | null = null
  try {
    stems = await separate({
      sourcePath: input.audioPath,
      audioHash,
      channels: pcmChannels,
      analysisSampleRate,
    })
    if (stems.mode === 'demucs_stems') {
      const candidatePath = path.join(getUserDataPath(), 'music-intelligence', 'stems', audioHash, 'vocals.wav')
      if (fs.existsSync(candidatePath)) {
        demucsVocalWavPath = candidatePath
        usedVocalSeparation = true
      }
    }
  } catch (err) {
    logger.warn('ai_studio.music_pipeline.source_separation_fallback', {
      trackId: input.trackId,
      error: err instanceof Error ? err.message : String(err),
    })
  }

  let acousticVocalRegions: IndependentVocalRegion[] = []
  let estimatedBpm: number | null = null

  if (pcmMono && pcmMono.length >= 2048) {
    try {
      const acoustic = runAcousticAnalysis({
        pcm: {
          sampleRate: pcmSampleRate,
          channels: pcmChannels,
          totalSamplesPerChannel,
          mono: pcmMono,
          left: pcmLeft,
          right: pcmRight,
          analysisSampleRate,
          vocalStem: stems?.vocalStem ?? null,
          accompanimentStem: stems?.accompanimentStem ?? null,
          stemSeparationMode: stems?.mode ?? (pcmChannels >= 2 ? 'stereo_spectral_dsp' : 'mono_spectral_dsp'),
        },
        // Detecção vocal ACÚSTICA independente: alinhamento neutro (sem legendas/letra), para que a
        // ausência de legenda do Whisper nunca seja interpretada como ausência de canto.
        alignment: buildVocalAlignment({
          durationSec,
          sampleRate: pcmSampleRate,
          totalSamples: totalSamplesPerChannel,
          captions: [],
        }),
      })
      estimatedBpm = acoustic.estimatedBpm
      acousticVocalRegions = acoustic.regions
        .filter((r) => r.type === 'VOCAL' && r.endSec > r.startSec)
        .map((r) => ({
          startSec: r.startSec,
          endSec: r.endSec,
          vocalScore: r.vocalScore,
          bandScore: r.bandScore,
          subtype: r.subtype,
          hasWordlessVocal: r.hasWordlessVocal,
        }))
    } catch (err) {
      logger.warn('ai_studio.music_pipeline.acoustic_vad_fallback', {
        trackId: input.trackId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  markStageDone('detecting_vocal_activity')
  markStageDone('separating_vocals')

  // ── Etapa 3: Transcrição musical especializada com Faster Whisper ──
  const modelPlan = selectBestMusicWhisperModels({
    cachedModels: input.cachedModelsOverride,
  })
  const transcriptionAudioPath = demucsVocalWavPath ?? input.audioPath
  const useDspVocalEnhance = !demucsVocalWavPath
  if (useDspVocalEnhance) usedVocalSeparation = true

  emitStage(
    'transcribing_music',
    `Transcrevendo faixa vocal com Faster Whisper (${modelPlan.primaryModel}${demucsVocalWavPath ? ' · Demucs' : ' · isolamento vocal DSP'})...`,
    40,
  )

  let currentResult = await transcribe(transcriptionAudioPath, input.captionsDir, {
    language: input.language,
    model: modelPlan.primaryModel,
    mode: 'music',
    vocalEnhance: useDspVocalEnhance,
    outputFilePrefix: 'faster-whisper',
  })

  let usedModel = currentResult.modelUsed || modelPlan.primaryModel
  let currentCues: MusicCaption[] = currentResult.cues ?? []
  let currentWords: WhisperWordTimestamp[] = currentResult.words ?? []
  let detectedLanguage = currentResult.language || input.language
  let lastDetail = currentResult.detail ?? null

  // Fallback imediato se a primeira passada vier totalmente vazia
  if (currentCues.length === 0 && currentWords.length === 0) {
    const fallbackModel = modelPlan.refinementModel
    emitStage(
      'transcribing_music',
      `Repetindo transcrição da música com modelo ${fallbackModel} sem filtro de silêncio...`,
      48,
    )
    const retryEmpty = await transcribe(input.audioPath, input.captionsDir, {
      language: input.language,
      model: fallbackModel,
      mode: 'music',
      vocalEnhance: false,
      outputFilePrefix: 'faster-whisper-fallback',
    })
    if (retryEmpty.cues.length > 0 || (retryEmpty.words?.length ?? 0) > 0) {
      currentResult = retryEmpty
      currentCues = retryEmpty.cues ?? []
      currentWords = retryEmpty.words ?? []
      usedModel = retryEmpty.modelUsed || fallbackModel
      detectedLanguage = retryEmpty.language || detectedLanguage
      lastDetail = null
    } else if (retryEmpty.detail) {
      lastDetail = retryEmpty.detail
    }
  }
  markStageDone('transcribing_music')

  // ── Etapa 4 & 5: Alinhamento por palavra + Controle de Qualidade Musical ──
  emitStage('aligning_lyrics', 'Alinhando versos, refrões e timestamps por palavra com a letra oficial...', 60)
  let alignment = alignLyricsToAudioCues({
    officialLyrics,
    recognizedCues: currentCues,
    recognizedWords: currentWords.length > 0 ? (currentWords as RecognizedAudioWord[]) : undefined,
  })
  markStageDone('aligning_lyrics')

  emitStage('verifying_sync', 'Auditando cobertura da letra, entrada vocal real, silêncios e continuidade...', 70)
  const sepModeLabel: RobustMusicAnalysisResult['vocalSeparationMode'] = demucsVocalWavPath
    ? 'demucs'
    : currentResult.vocalEnhancementUsed && currentResult.vocalEnhancementUsed !== 'none'
      ? currentResult.vocalEnhancementUsed
      : stems?.mode ?? 'none'

  let qualityReport = auditMusicAnalysisQuality({
    masterDurationSec: durationSec,
    officialLyrics,
    alignment,
    captions: alignment.captions.length > 0 ? alignment.captions : currentCues,
    acousticVocalRegions,
    retryAttemptsExecuted: 0,
    modelUsed: usedModel,
    vocalSeparationMode: sepModeLabel,
  })

  // ── Etapa 6: Segunda análise automática controlada dos trechos ausentes ou com baixa confiança ──
  const maxRepairRounds = Math.max(0, Math.min(2, input.maxQcRepairRounds ?? 2))
  let retryAttemptsExecuted = 0

  const needsAutomaticRepair = (qc: MusicQualityControlReport): boolean => {
    if (vocalLinesCount === 0) return false
    if (!qc.passed) return true
    if (qc.unmatchedLinesCount > 0) return true
    if (qc.uncaptionedVocalWindows.length > 0) return true
    if (qc.lowConfidenceLinesCount > Math.max(1, Math.floor(vocalLinesCount * 0.12))) return true
    return false
  }

  for (let round = 1; round <= maxRepairRounds; round += 1) {
    if (!needsAutomaticRepair(qualityReport)) break
    if (qualityReport.recommendedRetryWindows.length === 0) break

    usedRetryRepair = true
    retryAttemptsExecuted = round
    const repairModel = modelPlan.refinementModel
    const prevKey = alignmentQualityKey(alignment, qualityReport)

    const totalRetrySpan = qualityReport.recommendedRetryWindows.reduce(
      (acc, w) => acc + Math.max(0, w.endSec - w.startSec),
      0,
    )
    const shouldEscalateFullTrack =
      qualityReport.recommendedRetryWindows.some((w) => w.fullTrackEscalation) ||
      qualityReport.lyricsCoverageRatio < 0.65 ||
      totalRetrySpan >= durationSec * 0.55

    if (shouldEscalateFullTrack) {
      const tryRawOnSecondRound = round >= 2 && usedModel === repairModel && useDspVocalEnhance
      emitStage(
        'repairing_inconsistent_segments',
        `Rodada ${round}/${maxRepairRounds}: reanalisando faixa completa com ${repairModel} (${tryRawOnSecondRound ? 'mix original sem máscara estéreo' : demucsVocalWavPath ? 'faixa vocal Demucs' : 'isolamento vocal DSP'})...`,
        75 + round * 5,
      )
      const fullRetry = await transcribe(
        tryRawOnSecondRound ? input.audioPath : transcriptionAudioPath,
        input.captionsDir,
        {
          language: input.language,
          model: repairModel,
          mode: 'music',
          vocalEnhance: !tryRawOnSecondRound && useDspVocalEnhance,
          outputFilePrefix: `faster-whisper-full-r${round}`,
        },
      )
      const candWords = fullRetry.words ?? []
      const candCues = fullRetry.cues ?? []
      if (candWords.length > 0 || candCues.length > 0) {
        const candAlign = alignLyricsToAudioCues({
          officialLyrics,
          recognizedCues: candCues,
          recognizedWords: candWords.length > 0 ? (candWords as RecognizedAudioWord[]) : undefined,
        })
        const candQc = auditMusicAnalysisQuality({
          masterDurationSec: durationSec,
          officialLyrics,
          alignment: candAlign,
          captions: candAlign.captions.length > 0 ? candAlign.captions : candCues,
          acousticVocalRegions,
          retryAttemptsExecuted: round,
          modelUsed: fullRetry.modelUsed || repairModel,
          vocalSeparationMode: tryRawOnSecondRound ? 'none' : sepModeLabel,
        })
        if (alignmentQualityKey(candAlign, candQc) > prevKey) {
          currentWords = candWords
          currentCues = candCues
          alignment = candAlign
          qualityReport = candQc
          usedModel = fullRetry.modelUsed || repairModel
          detectedLanguage = fullRetry.language || detectedLanguage
        } else {
          // Sem melhoria objetiva: encerra retentativas para não repetir trabalho idêntico
          qualityReport = { ...qualityReport, retryAttemptsExecuted: round }
          break
        }
      } else {
        qualityReport = { ...qualityReport, retryAttemptsExecuted: round }
        break
      }
    } else {
      // Retranscrição cirúrgica apenas nas janelas problemáticas (preservando todo o resto já alinhado!)
      const windowsToRepair = qualityReport.recommendedRetryWindows.slice(0, 4)
      let improvedAnyWindow = false

      for (let wIdx = 0; wIdx < windowsToRepair.length; wIdx += 1) {
        const win = windowsToRepair[wIdx]!
        emitStage(
          'repairing_inconsistent_segments',
          `Rodada ${round}/${maxRepairRounds}: reanalisando trecho ${win.startSec.toFixed(1)}s–${win.endSec.toFixed(1)}s com ${repairModel} (${wIdx + 1}/${windowsToRepair.length})...`,
          74 + Math.round(((wIdx + 1) / Math.max(1, windowsToRepair.length)) * 10),
        )
        const cleanExpected = win.expectedLines
          .map((line) => stripInlineLyricTags(line))
          .filter(Boolean)
        const vocabHint =
          round >= 2 && cleanExpected.length > 0
            ? cleanExpected.slice(0, 4).join('. ').slice(0, 220)
            : null
        const wantVocalEnhance =
          !demucsVocalWavPath &&
          (win.preferRawMixFirst
            ? false
            : round === 1
              ? win.useVocalIsolation
              : false)
        const segRetry = await transcribe(transcriptionAudioPath, input.captionsDir, {
          language: input.language,
          model: repairModel,
          mode: 'music',
          vocalEnhance: wantVocalEnhance,
          startSec: win.startSec,
          endSec: win.endSec,
          vocabHint,
          outputFilePrefix: `faster-whisper-seg-r${round}-w${wIdx + 1}`,
        })
        const segWords = segRetry.words ?? []
        const segCues = segRetry.cues ?? []
        if (segWords.length === 0 && segCues.length === 0) continue

        const mergedWords =
          currentWords.length > 0 || segWords.length > 0
            ? mergeWordsInWindow(currentWords, segWords, win.startSec, win.endSec)
            : []
        const mergedCues = mergeCuesInWindow(currentCues, segCues, win.startSec, win.endSec)

        const candAlign = alignLyricsToAudioCues({
          officialLyrics,
          recognizedCues: mergedCues,
          recognizedWords: mergedWords.length > 0 ? (mergedWords as RecognizedAudioWord[]) : undefined,
        })
        const candQc = auditMusicAnalysisQuality({
          masterDurationSec: durationSec,
          officialLyrics,
          alignment: candAlign,
          captions: candAlign.captions.length > 0 ? candAlign.captions : mergedCues,
          acousticVocalRegions,
          retryAttemptsExecuted: round,
          modelUsed: `${usedModel}+${segRetry.modelUsed || repairModel}`,
          vocalSeparationMode: sepModeLabel,
        })

        if (alignmentQualityKey(candAlign, candQc) > alignmentQualityKey(alignment, qualityReport)) {
          currentWords = mergedWords
          currentCues = mergedCues
          alignment = candAlign
          qualityReport = candQc
          usedModel = `${usedModel}+${segRetry.modelUsed || repairModel}`
          improvedAnyWindow = true
        }
      }

      if (!improvedAnyWindow) {
        qualityReport = { ...qualityReport, retryAttemptsExecuted: round }
        // Na rodada 1, permite avançar para a rodada 2 que alterna estratégia (mix bruto + vocabHint limpo).
        if (round >= 2) break
      }
    }
  }

  markStageDone('verifying_sync')
  if (usedRetryRepair) markStageDone('repairing_inconsistent_segments')

  const finalCaptions = alignment.captions.length > 0 ? alignment.captions : currentCues
  const srtContent = finalCaptions.length > 0 ? buildSrt(finalCaptions) : ''
  let srtPath: string | null = null

  try {
    writeAtomicJsonArtifact(input.workspaceRootDir, '02_Legendas', 'whisper-raw.json', {
      projectId: input.projectId,
      trackId: input.trackId,
      language: detectedLanguage,
      source: currentResult.source,
      modelUsed: usedModel,
      vocalSeparationMode: sepModeLabel,
      transcribedAt: new Date().toISOString(),
      cues: currentCues,
      words: currentWords,
    })
    writeAtomicJsonArtifact(input.workspaceRootDir, '02_Legendas', 'subtitles-aligned.json', {
      projectId: input.projectId,
      trackId: input.trackId,
      alignedAt: new Date().toISOString(),
      alignmentMode: alignment.alignmentMode ?? 'word_level',
      averageConfidence: alignment.averageConfidence,
      lowConfidenceCount: alignment.lowConfidenceCount,
      unmatchedLineCount: alignment.unmatchedLineCount,
      qualityControl: qualityReport,
      captions: finalCaptions,
      lines: alignment.lines,
    })
    if (srtContent.trim().length > 0) {
      srtPath = writeAtomicTextFile(
        path.join(input.workspaceRootDir, '02_Legendas'),
        'subtitles.srt',
        srtContent,
      )
    }
  } catch (err) {
    logger.warn('ai_studio.music_pipeline.artifact_write_warning', {
      trackId: input.trackId,
      error: err instanceof Error ? err.message : String(err),
    })
  }

  return {
    cues: finalCaptions,
    words: currentWords,
    language: detectedLanguage,
    alignment,
    qualityReport,
    acousticVocalRegions,
    estimatedBpm,
    vocalSeparationMode: sepModeLabel,
    modelUsed: usedModel,
    retryAttemptsExecuted,
    srtContent,
    srtPath,
    detail: lastDetail,
  }
}
