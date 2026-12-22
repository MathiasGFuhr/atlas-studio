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
import {
  runAcousticAnalysis,
  type AcousticAnalysisSnapshot,
} from '../../../shared/musicIntelligence/acousticEngine'
import { buildVocalAlignment } from '../../../shared/musicIntelligence/lyricAlignmentEngine'
import { buildSrt } from '../../../shared/shortsExport'
import { getUserDataPath } from '../../paths'
import { logger } from '../logging/logger'
import {
  selectBestMusicWhisperModels,
  transcribeLocalAudio,
  transcribeLocalAudioBatchWindows,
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

export const MUSIC_ANALYSIS_PIPELINE_CACHE_VERSION = '2.2.0'

export const MUSIC_ANALYSIS_STAGE_LABELS: Record<AiStudioMusicAnalysisStage, string> = {
  analyzing_audio: 'Preparando áudio',
  detecting_vocal_activity: 'Identificando atividade vocal',
  separating_vocals: 'Separando voz e instrumental',
  transcribing_music: 'Transcrevendo',
  aligning_lyrics: 'Alinhando letra',
  verifying_sync: 'Analisando estrutura musical',
  repairing_inconsistent_segments: 'Corrigindo trechos inconsistentes',
  interpreting_with_ai: 'Interpretando música com IA',
  planning_cuts: 'Preparando prévia temporal',
  persisting_results: 'Persistindo resultados',
  completed: 'Análise concluída',
  failed: 'Falha ou bloqueio',
}

const STAGE_ORDER: AiStudioMusicAnalysisStage[] = [
  'analyzing_audio',
  'detecting_vocal_activity',
  'separating_vocals',
  'transcribing_music',
  'aligning_lyrics',
  'verifying_sync',
  'repairing_inconsistent_segments',
  'interpreting_with_ai',
  'planning_cuts',
  'persisting_results',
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
  /** Quando true, ignora o cache versionado em disco e força nova transcrição/alinhamento. */
  bypassCache?: boolean
  onProgress?: (progress: AiStudioMusicAnalysisProgress) => void
}

export interface RobustMusicAnalysisResult {
  cues: MusicCaption[]
  words: WhisperWordTimestamp[]
  language: string
  alignment: LyricAlignmentReport
  qualityReport: MusicQualityControlReport
  acousticVocalRegions: IndependentVocalRegion[]
  acousticSnapshot: AcousticAnalysisSnapshot | null
  audioSha256: string
  sampleRate: number
  channels: number
  bitsPerSample: number
  estimatedBpm: number | null
  vocalSeparationMode:
    | VocalEnhancementMode
    | 'demucs_stems'
    | 'onnx_vocal_stems'
    | 'stereo_spectral_dsp'
    | 'mono_spectral_dsp'
  modelUsed: string
  retryAttemptsExecuted: number
  cacheHit: boolean
  cacheKey: string
  timingsMs: {
    pcmDecodeMs: number
    sourceSeparationMs: number
    acousticEngineMs: number
    transcriptionMs: number
    alignmentAndQcMs: number
    totalPipelineMs: number
  }
  srtContent: string
  srtPath: string | null
  detail: string | null
}

function computeFullAudioSha256(filePath: string, durationSec: number): string {
  const hash = crypto.createHash('sha256')
  try {
    hash.update(fs.readFileSync(filePath))
  } catch {
    hash.update(`${filePath}:${durationSec.toFixed(3)}`)
  }
  return hash.digest('hex')
}

function computePipelineCacheKey(params: {
  audioSha256: string
  officialLyrics: string
  language: string
  primaryModel: string
  refinementModel: string
  vocalSeparationMode: string
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        v: MUSIC_ANALYSIS_PIPELINE_CACHE_VERSION,
        audioSha256: params.audioSha256,
        lyricsSha256: crypto.createHash('sha256').update(params.officialLyrics.trim(), 'utf8').digest('hex'),
        language: params.language,
        primaryModel: params.primaryModel,
        refinementModel: params.refinementModel,
        vocalSeparationMode: params.vocalSeparationMode,
      }),
    )
    .digest('hex')
    .slice(0, 24)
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
    if (mid < windowStart - 0.25 || mid > windowEnd + 0.25) return false
    return !kept.some((k) => mid >= k.start - 0.04 && mid <= k.end + 0.04)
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
  const filteredIncoming: MusicCaption[] = []
  for (const raw of incoming) {
    const mid = (raw.start + raw.end) / 2
    if (mid < windowStart - 0.25 || mid > windowEnd + 0.25) continue
    let start = raw.start
    let end = raw.end
    let dropped = false
    for (const k of kept) {
      const ov = Math.min(end, k.end) - Math.max(start, k.start)
      if (ov <= 0) continue
      if (ov >= 0.35 || (start >= k.start - 0.05 && end <= k.end + 0.05)) {
        dropped = true
        break
      }
      if (start < k.start && end > k.start) {
        end = Math.min(end, k.start - 0.02)
      } else if (start < k.end && end > k.end) {
        start = Math.max(start, k.end + 0.02)
      }
    }
    if (!dropped && end - start >= 0.15) {
      filteredIncoming.push({ ...raw, start, end })
    }
  }
  return [...kept, ...filteredIncoming].sort((a, b) => a.start - b.start || a.end - b.end)
}

function normalizeLexicalToken(token: string): string {
  return token
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

/**
 * Remove alucinações isoladas do Whisper (ex.: "Amém." durante introdução puramente instrumental)
 * quando o stem neural Demucs confirma ausência de atividade vocal naquele trecho.
 * Nunca descarta versos que correspondem à letra oficial fornecida.
 */
function pruneDemucsSilentHallucinations(params: {
  cues: MusicCaption[]
  words: WhisperWordTimestamp[]
  snapshot: AcousticAnalysisSnapshot | null
  isDemucs: boolean
  officialLyrics: string
}): { cues: MusicCaption[]; words: WhisperWordTimestamp[]; droppedCount: number } {
  if (!params.isDemucs || !params.snapshot || params.snapshot.vocalProbCurve.length === 0) {
    return { cues: params.cues, words: params.words, droppedCount: 0 }
  }
  const curve = params.snapshot.vocalProbCurve
  const hop = params.snapshot.frameDurationSec
  if (!hop || hop <= 0 || params.cues.length === 0) {
    return { cues: params.cues, words: params.words, droppedCount: 0 }
  }

  const officialTokens = new Set(
    stripInlineLyricTags(params.officialLyrics)
      .split(/\s+/)
      .map(normalizeLexicalToken)
      .filter((t) => t.length >= 3),
  )
  const sorted = [...params.cues].sort((a, b) => a.start - b.start || a.end - b.end)
  const droppedSpans: Array<{ start: number; end: number }> = []
  const keptCues: MusicCaption[] = []

  for (let i = 0; i < sorted.length; i += 1) {
    const cue = sorted[i]!
    const prev = i > 0 ? sorted[i - 1]! : null
    const next = i + 1 < sorted.length ? sorted[i + 1]! : null
    const cueTokens = cue.text
      .split(/\s+/)
      .map(normalizeLexicalToken)
      .filter((t) => t.length >= 3)
    const matchesOfficial =
      officialTokens.size > 0 && cueTokens.some((tok) => officialTokens.has(tok))

    const i0 = Math.max(0, Math.floor(cue.start / hop))
    const i1 = Math.min(curve.length, Math.ceil(cue.end / hop))
    let sum = 0
    let max = 0
    for (let k = i0; k < i1; k += 1) {
      const v = curve[k] ?? 0
      sum += v
      if (v > max) max = v
    }
    const avg = i1 > i0 ? sum / (i1 - i0) : 0
    const dur = Math.max(0, cue.end - cue.start)
    const wordCount = cue.text.trim().split(/\s+/).filter(Boolean).length
    const gapBefore = prev ? cue.start - prev.end : Number.POSITIVE_INFINITY
    const gapAfter = next ? next.start - cue.end : Number.POSITIVE_INFINITY
    const isIsolated = Math.min(gapBefore, gapAfter) >= 4.0
    const isSilentInDemucs =
      !matchesOfficial &&
      avg < 0.30 &&
      max < 0.42 &&
      ((wordCount <= 4 && dur <= 4.5) || isIsolated)

    if (isSilentInDemucs) {
      droppedSpans.push({ start: cue.start, end: cue.end })
    } else {
      keptCues.push(cue)
    }
  }

  if (droppedSpans.length === 0) {
    return { cues: params.cues, words: params.words, droppedCount: 0 }
  }
  const keptWords = params.words.filter((w) => {
    const mid = (w.start + w.end) / 2
    return !droppedSpans.some((sp) => mid >= sp.start - 0.15 && mid <= sp.end + 0.15)
  })
  return { cues: keptCues, words: keptWords, droppedCount: droppedSpans.length }
}

function alignmentQualityKey(
  report: LyricAlignmentReport,
  qc: MusicQualityControlReport,
  captions?: MusicCaption[],
): number {
  const integrityPenalty = qc.issues.some(
    (i) => i.code === 'TIMESTAMP_OUT_OF_BOUNDS' || i.code === 'NON_MONOTONIC_TIMESTAMPS',
  )
    ? -5000
    : 0
  const overlapPenalty = qc.issues.filter((i) => i.code === 'TIMESTAMP_OVERLAP').length * 15
  const uncaptionedPenalty = qc.uncaptionedVocalWindows.length * 20
  const captionSecBonus =
    qc.totalOfficialLines === 0 && captions
      ? Math.min(240, captions.reduce((acc, c) => acc + Math.max(0, c.end - c.start), 0)) * 0.5
      : 0
  return (
    integrityPenalty +
    (qc.passed ? 1000 : 0) +
    qc.matchedLinesCount * 15 -
    qc.unmatchedLinesCount * 12 -
    qc.lowConfidenceLinesCount * 3 -
    uncaptionedPenalty -
    overlapPenalty +
    report.averageConfidence * 25 +
    qc.score * 0.5 +
    captionSecBonus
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

  const tPipeStart = Date.now()
  let pcmDecodeMs = 0
  let sourceSeparationMs = 0
  let acousticEngineMs = 0
  let transcriptionMs = 0
  let alignmentAndQcMs = 0

  let pcmMono: Float32Array | null = null
  let pcmLeft: Float32Array | null = null
  let pcmRight: Float32Array | null = null
  let pcmChannels = 2
  let pcmSampleRate = 48000
  let pcmBitsPerSample = 16
  let analysisSampleRate = 16000
  let totalSamplesPerChannel = Math.max(1, Math.round(durationSec * 48000))

  const tDecode0 = Date.now()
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
        pcmBitsPerSample = decoded.bitsPerSample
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
        pcmBitsPerSample = ingested.metadata.bitDepth ?? 16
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
  pcmDecodeMs = Date.now() - tDecode0

  // Separação temporária de voz/instrumental (Demucs quando disponível; nunca modifica o master!)
  emitStage(
    'separating_vocals',
    'Preparando isolamento temporário de voz e acompanhamento (Demucs ou DSP estéreo)...',
    24,
  )
  const audioSha256 = computeFullAudioSha256(input.audioPath, durationSec)
  const tSep0 = Date.now()
  let stems: SeparatedStemsResult | null = null
  let demucsVocalWavPath: string | null = null
  try {
    stems = await separate({
      sourcePath: input.audioPath,
      audioHash: audioSha256,
      channels: pcmChannels,
      analysisSampleRate,
    })
    if (stems.mode === 'demucs_stems') {
      const candidatePath = path.join(getUserDataPath(), 'music-intelligence', 'stems', audioSha256, 'vocals.wav')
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
  sourceSeparationMs = Date.now() - tSep0

  let acousticVocalRegions: IndependentVocalRegion[] = []
  let acousticSnapshot: AcousticAnalysisSnapshot | null = null
  let estimatedBpm: number | null = null

  const tAc0 = Date.now()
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
      acousticSnapshot = acoustic
      estimatedBpm = acoustic.estimatedBpm
      const resolvedSepMode = stems?.mode ?? (pcmChannels >= 2 ? 'stereo_spectral_dsp' : 'mono_spectral_dsp')
      acousticVocalRegions = acoustic.regions
        .filter((r) => r.type === 'VOCAL' && r.endSec > r.startSec)
        .map((r) => ({
          startSec: r.startSec,
          endSec: r.endSec,
          vocalScore: r.vocalScore,
          bandScore: r.bandScore,
          choirScore: r.choirScore,
          subtype: r.subtype,
          // A análise acústica acima roda propositalmente com `captions: []`, portanto `r.hasWordlessVocal`
          // viria sempre `true` mesmo para canto com letra ou refrão forte; o QC decide após cruzar legendas.
          hasWordlessVocal: false,
          ambiguous: r.ambiguous,
          stemSeparationMode: resolvedSepMode,
          probableInstrument: r.probableInstrument,
        }))
    } catch (err) {
      logger.warn('ai_studio.music_pipeline.acoustic_vad_fallback', {
        trackId: input.trackId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  acousticEngineMs = Date.now() - tAc0

  markStageDone('detecting_vocal_activity')
  markStageDone('separating_vocals')

  // ── Etapa 3: Cache versionado (T09) + Transcrição musical especializada com Faster Whisper ──
  const modelPlan = selectBestMusicWhisperModels({
    cachedModels: input.cachedModelsOverride,
  })
  const transcriptionAudioPath = demucsVocalWavPath ?? input.audioPath
  const useDspVocalEnhance = !demucsVocalWavPath
  if (useDspVocalEnhance) usedVocalSeparation = true

  const expectedSepMode = demucsVocalWavPath ? 'demucs' : useDspVocalEnhance ? 'dsp_center_vocal' : 'none'
  const cacheKey = computePipelineCacheKey({
    audioSha256,
    officialLyrics,
    language: input.language,
    primaryModel: modelPlan.primaryModel,
    refinementModel: modelPlan.refinementModel,
    vocalSeparationMode: expectedSepMode,
  })
  const cachePath = path.join(input.captionsDir, 'music-pipeline-cache-v2.json')

  const hasCustomTranscriberOverride =
    Boolean(input.transcribeAudio) && input.transcribeAudio !== transcribeLocalAudio

  if (!input.bypassCache && !hasCustomTranscriberOverride && fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as {
        cacheVersion?: string
        cacheKey?: string
        audioSha256?: string
        language?: string
        modelUsed?: string
        vocalSeparationMode?: RobustMusicAnalysisResult['vocalSeparationMode']
        retryAttemptsExecuted?: number
        cues?: MusicCaption[]
        words?: WhisperWordTimestamp[]
      }
      if (
        cached.cacheVersion === MUSIC_ANALYSIS_PIPELINE_CACHE_VERSION &&
        cached.cacheKey === cacheKey &&
        cached.audioSha256 === audioSha256 &&
        Array.isArray(cached.cues) &&
        Array.isArray(cached.words) &&
        (cached.cues.length > 0 || cached.words.length > 0)
      ) {
        const tAl0 = Date.now()
        emitStage('transcribing_music', 'Transcrição reaproveitada do cache versionado (hash SHA-256 validado).', 52)
        markStageDone('transcribing_music')
        emitStage('aligning_lyrics', 'Revalidando alinhamento da letra oficial sobre transcrição em cache...', 60)
        const cachedAlign = alignLyricsToAudioCues({
          officialLyrics,
          recognizedCues: cached.cues,
          recognizedWords: cached.words.length > 0 ? (cached.words as RecognizedAudioWord[]) : undefined,
        })
        markStageDone('aligning_lyrics')
        emitStage('verifying_sync', 'Auditando qualidade e coerência temporal do cache validado...', 68)
        const cachedQc = auditMusicAnalysisQuality({
          masterDurationSec: durationSec,
          officialLyrics,
          alignment: cachedAlign,
          captions: cachedAlign.captions.length > 0 ? cachedAlign.captions : cached.cues,
          acousticVocalRegions,
          acousticVocalProbCurve: acousticSnapshot?.vocalProbCurve ?? null,
          acousticFrameDurationSec: acousticSnapshot?.frameDurationSec ?? null,
          retryAttemptsExecuted: cached.retryAttemptsExecuted ?? 0,
          modelUsed: cached.modelUsed || modelPlan.primaryModel,
          vocalSeparationMode: cached.vocalSeparationMode ?? expectedSepMode,
        })
        alignmentAndQcMs = Date.now() - tAl0
        if (cachedQc.passed) {
          markStageDone('verifying_sync')
          const finalCaps = cachedAlign.captions.length > 0 ? cachedAlign.captions : cached.cues
          const srtContent = finalCaps.length > 0 ? buildSrt(finalCaps) : ''
          let srtPath: string | null = null
          if (srtContent.trim().length > 0) {
            try {
              srtPath = writeAtomicTextFile(
                path.join(input.workspaceRootDir, '02_Legendas'),
                'subtitles.srt',
                srtContent,
              )
            } catch {
              /* auxiliar */
            }
          }
          logger.info('ai_studio.music_pipeline.cache_hit', {
            trackId: input.trackId,
            cacheKey,
            audioSha256,
            cuesCount: finalCaps.length,
            wordsCount: cached.words.length,
            modelUsed: cached.modelUsed || modelPlan.primaryModel,
            qcScore: cachedQc.score,
          })
          return {
            cues: finalCaps,
            words: cached.words,
            language: cached.language || input.language,
            alignment: cachedAlign,
            qualityReport: cachedQc,
            acousticVocalRegions,
            acousticSnapshot,
            audioSha256,
            sampleRate: pcmSampleRate,
            channels: pcmChannels,
            bitsPerSample: pcmBitsPerSample,
            estimatedBpm,
            vocalSeparationMode: cached.vocalSeparationMode ?? expectedSepMode,
            modelUsed: cached.modelUsed || modelPlan.primaryModel,
            retryAttemptsExecuted: cached.retryAttemptsExecuted ?? 0,
            cacheHit: true,
            cacheKey,
            timingsMs: {
              pcmDecodeMs,
              sourceSeparationMs,
              acousticEngineMs,
              transcriptionMs: 0,
              alignmentAndQcMs,
              totalPipelineMs: Date.now() - tPipeStart,
            },
            srtContent,
            srtPath,
            detail: null,
          }
        }
      }
    } catch {
      /* cache corrompido: recalcula normalmente */
    }
  }

  emitStage(
    'transcribing_music',
    `Transcrevendo faixa vocal com Faster Whisper (${modelPlan.primaryModel}${demucsVocalWavPath ? ' · Demucs' : ' · isolamento vocal DSP'})...`,
    40,
  )

  const tTransStart = Date.now()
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
  transcriptionMs += Date.now() - tTransStart
  markStageDone('transcribing_music')

  // Remove alucinações isoladas do Whisper (ex.: "Amém." na intro instrumental) quando o stem Demucs confirma silêncio vocal
  const prunedInitial = pruneDemucsSilentHallucinations({
    cues: currentCues,
    words: currentWords,
    snapshot: acousticSnapshot,
    isDemucs: Boolean(demucsVocalWavPath) || stems?.mode === 'demucs_stems',
    officialLyrics,
  })
  if (prunedInitial.droppedCount > 0) {
    currentCues = prunedInitial.cues
    currentWords = prunedInitial.words
  }

  // ── Etapa 4 & 5: Alinhamento por palavra + Controle de Qualidade Musical ──
  const tAlign0 = Date.now()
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
    acousticVocalProbCurve: acousticSnapshot?.vocalProbCurve ?? null,
    acousticFrameDurationSec: acousticSnapshot?.frameDurationSec ?? null,
    retryAttemptsExecuted: 0,
    modelUsed: usedModel,
    vocalSeparationMode: sepModeLabel,
  })

  // ── Etapa 6: Segunda análise automática controlada dos trechos ausentes ou com baixa confiança ──
  const maxRepairRounds = Math.max(0, Math.min(2, input.maxQcRepairRounds ?? 2))
  let retryAttemptsExecuted = 0

  const needsAutomaticRepair = (qc: MusicQualityControlReport): boolean => {
    if (vocalLinesCount === 0) {
      return !qc.passed || qc.uncaptionedVocalWindows.length > 0
    }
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
    const repairLanguage =
      input.language && input.language !== 'auto'
        ? input.language
        : detectedLanguage && detectedLanguage !== 'auto'
          ? detectedLanguage
          : input.language
    const prevKey = alignmentQualityKey(
      alignment,
      qualityReport,
      alignment.captions.length > 0 ? alignment.captions : currentCues,
    )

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
          language: repairLanguage,
          model: repairModel,
          mode: 'music',
          vocalEnhance: !tryRawOnSecondRound && useDspVocalEnhance,
          outputFilePrefix: `faster-whisper-full-r${round}`,
        },
      )
      const prunedFull = pruneDemucsSilentHallucinations({
        cues: fullRetry.cues ?? [],
        words: fullRetry.words ?? [],
        snapshot: acousticSnapshot,
        isDemucs: Boolean(demucsVocalWavPath) || stems?.mode === 'demucs_stems',
        officialLyrics,
      })
      const candWords = prunedFull.words
      const candCues = prunedFull.cues
      if (candWords.length > 0 || candCues.length > 0) {
        const candAlign = alignLyricsToAudioCues({
          officialLyrics,
          recognizedCues: candCues,
          recognizedWords: candWords.length > 0 ? (candWords as RecognizedAudioWord[]) : undefined,
        })
        const candCaps = candAlign.captions.length > 0 ? candAlign.captions : candCues
        const candQc = auditMusicAnalysisQuality({
          masterDurationSec: durationSec,
          officialLyrics,
          alignment: candAlign,
          captions: candCaps,
          acousticVocalRegions,
          acousticVocalProbCurve: acousticSnapshot?.vocalProbCurve ?? null,
          acousticFrameDurationSec: acousticSnapshot?.frameDurationSec ?? null,
          retryAttemptsExecuted: round,
          modelUsed: fullRetry.modelUsed || repairModel,
          vocalSeparationMode: tryRawOnSecondRound ? 'none' : sepModeLabel,
        })
        if (alignmentQualityKey(candAlign, candQc, candCaps) > prevKey) {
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
      // Quando há 2+ janelas e usa o motor real, executa em lote único para carregar o modelo Whisper uma única vez.
      const windowsToRepair = qualityReport.recommendedRetryWindows.slice(0, 4)
      let improvedAnyWindow = false

      const windowPlans = windowsToRepair.map((win) => {
        const cleanExpected = win.expectedLines
          .map((line) => stripInlineLyricTags(line))
          .filter(Boolean)
        const vocabHint =
          round >= 2 && cleanExpected.length > 0
            ? cleanExpected.slice(0, 4).join('. ').slice(0, 220)
            : null
        // Em trechos de coro grave, sussurro ou fala (preferRawMixFirst) ou na rodada 2 após stem Demucs,
        // tenta também o mix original para recuperar vozes atenuadas pela separação de stems.
        const useRawAudioForWindow =
          Boolean(win.preferRawMixFirst) || (round >= 2 && Boolean(demucsVocalWavPath))
        const windowAudioPath = useRawAudioForWindow ? input.audioPath : transcriptionAudioPath
        const wantVocalEnhance =
          !useRawAudioForWindow &&
          !demucsVocalWavPath &&
          (round === 1 ? win.useVocalIsolation : false)
        return { win, vocabHint, wantVocalEnhance, windowAudioPath }
      })

      let batchWindowResults: Array<{ cues: MusicCaption[]; words: WhisperWordTimestamp[]; modelUsed: string }> | null = null
      const allBatchSameAudioPath =
        windowPlans.length >= 2 &&
        windowPlans.every((p) => p.windowAudioPath === windowPlans[0]!.windowAudioPath)
      if (!input.transcribeAudio && allBatchSameAudioPath) {
        emitStage(
          'repairing_inconsistent_segments',
          `Rodada ${round}/${maxRepairRounds}: reanalisando ${windowPlans.length} trechos em lote único com ${repairModel} (carregamento único do modelo)...`,
          78,
        )
        const tBatch0 = Date.now()
        const batchRes = await transcribeLocalAudioBatchWindows(
          windowPlans[0]!.windowAudioPath,
          input.captionsDir,
          windowPlans.map((p) => ({
            startSec: p.win.startSec,
            endSec: p.win.endSec,
            vocalEnhance: p.wantVocalEnhance,
            vocabHint: p.vocabHint,
          })),
          {
            language: repairLanguage,
            model: repairModel,
            mode: 'music',
            outputFilePrefix: `faster-whisper-batch-r${round}`,
          },
        )
        transcriptionMs += Date.now() - tBatch0
        if (batchRes.results.length === windowPlans.length) {
          batchWindowResults = batchRes.results.map((r) => ({
            cues: r.cues,
            words: r.words,
            modelUsed: batchRes.modelUsed || repairModel,
          }))
        }
      }

      for (let wIdx = 0; wIdx < windowPlans.length; wIdx += 1) {
        const { win, vocabHint, wantVocalEnhance, windowAudioPath } = windowPlans[wIdx]!
        let segWords: WhisperWordTimestamp[] = []
        let segCues: MusicCaption[] = []
        let segModelUsed = repairModel

        if (batchWindowResults) {
          segWords = batchWindowResults[wIdx]!.words
          segCues = batchWindowResults[wIdx]!.cues
          segModelUsed = batchWindowResults[wIdx]!.modelUsed
        } else {
          emitStage(
            'repairing_inconsistent_segments',
            `Rodada ${round}/${maxRepairRounds}: reanalisando trecho ${win.startSec.toFixed(1)}s–${win.endSec.toFixed(1)}s com ${repairModel} (${wIdx + 1}/${windowPlans.length})...`,
            74 + Math.round(((wIdx + 1) / Math.max(1, windowPlans.length)) * 10),
          )
          const tSeg0 = Date.now()
          const segRetry = await transcribe(windowAudioPath, input.captionsDir, {
            language: repairLanguage,
            model: repairModel,
            mode: 'music',
            vocalEnhance: wantVocalEnhance,
            startSec: win.startSec,
            endSec: win.endSec,
            vocabHint,
            outputFilePrefix: `faster-whisper-seg-r${round}-w${wIdx + 1}`,
          })
          transcriptionMs += Date.now() - tSeg0
          segWords = segRetry.words ?? []
          segCues = segRetry.cues ?? []
          segModelUsed = segRetry.modelUsed || repairModel
        }
        const prunedSeg = pruneDemucsSilentHallucinations({
          cues: segCues,
          words: segWords,
          snapshot: acousticSnapshot,
          isDemucs: Boolean(demucsVocalWavPath) || stems?.mode === 'demucs_stems',
          officialLyrics,
        })
        segCues = prunedSeg.cues
        segWords = prunedSeg.words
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
        const candCaps = candAlign.captions.length > 0 ? candAlign.captions : mergedCues
        const candQc = auditMusicAnalysisQuality({
          masterDurationSec: durationSec,
          officialLyrics,
          alignment: candAlign,
          captions: candCaps,
          acousticVocalRegions,
          acousticVocalProbCurve: acousticSnapshot?.vocalProbCurve ?? null,
          acousticFrameDurationSec: acousticSnapshot?.frameDurationSec ?? null,
          retryAttemptsExecuted: round,
          modelUsed: `${usedModel}+${segModelUsed}`,
          vocalSeparationMode: sepModeLabel,
        })

        const curCaps = alignment.captions.length > 0 ? alignment.captions : currentCues
        if (alignmentQualityKey(candAlign, candQc, candCaps) > alignmentQualityKey(alignment, qualityReport, curCaps)) {
          currentWords = mergedWords
          currentCues = mergedCues
          alignment = candAlign
          qualityReport = candQc
          usedModel = `${usedModel}+${segModelUsed}`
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

  alignmentAndQcMs = Math.max(0, Date.now() - tAlign0 - Math.max(0, transcriptionMs - (Date.now() - tTransStart)))
  markStageDone('verifying_sync')
  if (usedRetryRepair) markStageDone('repairing_inconsistent_segments')

  const finalCaptions = alignment.captions.length > 0 ? alignment.captions : currentCues
  const srtContent = finalCaptions.length > 0 ? buildSrt(finalCaptions) : ''
  let srtPath: string | null = null

  // Grava cache versionado T09 (chaveado por SHA-256 integral do áudio + letra + modelo + separação)
  if (qualityReport.passed && (currentCues.length > 0 || currentWords.length > 0)) {
    try {
      fs.mkdirSync(input.captionsDir, { recursive: true })
      writeAtomicTextFile(
        input.captionsDir,
        'music-pipeline-cache-v2.json',
        JSON.stringify({
          cacheVersion: MUSIC_ANALYSIS_PIPELINE_CACHE_VERSION,
          cacheKey,
          audioSha256,
          savedAt: new Date().toISOString(),
          language: detectedLanguage,
          modelUsed: usedModel,
          vocalSeparationMode: sepModeLabel,
          retryAttemptsExecuted,
          cues: currentCues,
          words: currentWords,
        }),
      )
    } catch {
      /* cache auxiliar */
    }
  }

  try {
    writeAtomicJsonArtifact(input.workspaceRootDir, '02_Legendas', 'whisper-raw.json', {
      projectId: input.projectId,
      trackId: input.trackId,
      audioSha256,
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
      audioSha256,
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
    acousticSnapshot,
    audioSha256,
    sampleRate: pcmSampleRate,
    channels: pcmChannels,
    bitsPerSample: pcmBitsPerSample,
    estimatedBpm,
    vocalSeparationMode: sepModeLabel,
    modelUsed: usedModel,
    retryAttemptsExecuted,
    cacheHit: false,
    cacheKey,
    timingsMs: {
      pcmDecodeMs,
      sourceSeparationMs,
      acousticEngineMs,
      transcriptionMs,
      alignmentAndQcMs,
      totalPipelineMs: Date.now() - tPipeStart,
    },
    srtContent,
    srtPath,
    detail: lastDetail,
  }
}
