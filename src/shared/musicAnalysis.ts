import { formatTimecode as formatTimecodeMs, roundTime as roundTimeMs } from './audio/time'

export type MusicCutMode = 'automatico' | 'manual'
export type MusicSegmentSource = 'auto' | 'manual' | 'codex' | 'antigravity'

/** O que o trecho é: cantor cantando, fala, banda/instrumental ou região incerta para revisão humana. */
export type MusicCutKind = 'canto' | 'fala' | 'banda' | 'incerto'

export const MUSIC_STRUCTURE_CHOICES = ['canto', 'instrumental', 'plateia', 'banda_instrumental'] as const
export type MusicStructureChoice = typeof MUSIC_STRUCTURE_CHOICES[number]

export const MUSIC_STRUCTURE_CHOICE_LABELS: Record<MusicStructureChoice, string> = {
  canto: 'Canto',
  instrumental: 'Instrumental',
  plateia: 'Plateia',
  banda_instrumental: 'Banda + instrumental',
}

export interface MusicStructureEdit {
  cutId: string
  choice: MusicStructureChoice
}

export interface MusicStructureReview {
  basis: string
  confirmedAt: string
  edits: MusicStructureEdit[]
}

export interface MusicSegmentSubEvent {
  start: number
  end: number
  classification: string
  label: string
  evidence: string
}

export interface MusicSegmentTimingSpec {
  /** 1. Intervalo musical identificado no master. */
  editStartSec: number
  editEndSec: number
  editDurationSec: number
  /** 2. Duração do áudio preparado para geração (com handles acústicos). */
  genStartSec: number
  genEndSec: number
  genDurationSec: number
  syncOffsetSec: number
  /** 3. Duração/frames do vídeo gerado pelo workflow LTX selecionado (quando aplicável). */
  workflowInjectedDurationSec?: number | null
  workflowFps?: number | null
  workflowComputedFrames?: number | null
  workflowSatisfies8nPlus1?: boolean | null
  workflowRawVideoDurationSec?: number | null
  workflowCatalogMaxSec?: number | null
  withinWorkflowCatalogLimit?: boolean
  /** 4. Nota sobre uso na timeline (um take longo pode gerar múltiplos planos na edição). */
  timelineUsageNote?: string
}

export interface MusicSegment {
  id: string
  start: number
  end: number
  label: string
  source: MusicSegmentSource
  reason?: string
  confidence?: number
  /** Canto, fala, banda/instrumental ou incerto. Definido pelo planejamento temporal. */
  kind?: MusicCutKind
  /** Classificação ou cobertura visual confirmada para esta produção. */
  reviewedChoice?: MusicStructureChoice
  /** Índices exatos em samples (quando produzidos pelo Motor de Inteligência Musical). */
  startSample?: number
  endSample?: number
  /** Subclassificação musical detalhada (ex.: lead_vocal, spoken, choir, vocalization, instrumental, transition, pause, uncertain). */
  subtype?: string
  /** Seção musical identificada (INTRO, FALA, VERSO 1, REFRÃO, INTERLÚDIO, PONTE, OUTRO...). */
  section?: string
  /** Sinalização de revisão humana (ambiguidade DSP, coral isolado, corte forçado, divergência). */
  requiresReview?: boolean
  forcedBoundary?: boolean
  lipSyncEligible?: boolean
  lipSyncTarget?: string | null
  probableInstrument?: string | null
  /** Evidência resumida que justificou a classificação temporal deste trecho. */
  classificationEvidence?: string
  /** Marca explícita de que o intervalo é preliminar na P03 (decisão cinematográfica de geração ocorre em P05). */
  preliminaryPendingP05?: boolean
  /** Sub-eventos internos preservados quando um take contínuo contém mais de um tipo de atuação/transição. */
  subEvents?: MusicSegmentSubEvent[]
  /** Separação explícita entre intervalo musical, áudio de geração, vídeo do workflow e uso na timeline. */
  timingSpec?: MusicSegmentTimingSpec
}

/** Fala com tempo, gerada a partir do áudio da faixa. */
export interface MusicCaption {
  start: number
  end: number
  text: string
}

/** Idiomas que o usuário pode escolher para a legenda da música. */
export type MusicCaptionLanguage = 'pt' | 'en' | 'es' | 'de'

export const MUSIC_CAPTION_LANGUAGES: Array<{ value: MusicCaptionLanguage; label: string }> = [
  { value: 'pt', label: 'Português (Brasil)' },
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'de', label: 'Deutsch' },
]

export function parseMusicCaptionLanguage(value: string | null | undefined): MusicCaptionLanguage {
  return MUSIC_CAPTION_LANGUAGES.find((item) => item.value === value)?.value ?? 'pt'
}

/**
 * Modelos do Whisper (via faster-whisper) que o usuário pode escolher.
 * Quanto maior, mais precisa a letra — e mais lenta a geração no CPU.
 */
export type MusicCaptionModel = 'tiny' | 'base' | 'small' | 'medium' | 'turbo' | 'large-v3'

export const MUSIC_CAPTION_MODELS: Array<{
  value: MusicCaptionModel
  label: string
  hint: string
}> = [
  { value: 'tiny', label: 'Tiny · mais rápido', hint: 'Rascunho rápido. Pode errar mais a letra.' },
  { value: 'base', label: 'Base · rápido', hint: 'Bom para ouvir a letra sem esperar muito.' },
  { value: 'small', label: 'Small · equilibrado', hint: 'Equilíbrio entre velocidade e precisão.' },
  { value: 'medium', label: 'Medium · preciso', hint: 'Recomendado para música em português.' },
  { value: 'turbo', label: 'Turbo · preciso e mais ágil', hint: 'Quase a qualidade do Large, bem mais rápido.' },
  { value: 'large-v3', label: 'Large · máxima precisão', hint: 'Mais preciso. Em CPU pode demorar bastante.' },
]

export function parseMusicCaptionModel(value: string | null | undefined): MusicCaptionModel {
  switch (value) {
    case 'tiny':
    case 'base':
    case 'small':
    case 'medium':
    case 'turbo':
    case 'large-v3':
      return value
    default:
      return 'medium'
  }
}

/** Nome que o faster-whisper baixa. Em inglês, usa a variante .en quando existir. */
export function resolveWhisperModelName(
  model: MusicCaptionModel,
  language: MusicCaptionLanguage,
): string {
  if (language === 'en' && (model === 'tiny' || model === 'base' || model === 'small' || model === 'medium')) {
    return `${model}.en`
  }
  return model
}

export interface MusicSilenceRegion {
  start: number
  end: number
}

export interface MusicAnalysis {
  duration: number
  sampleRate: number
  energy: number[]
  frameDuration: number
  silence: MusicSilenceRegion[]
  onsets: number[]
}

export interface MusicTrack {
  id: string
  /** Projeto de Música dono desta faixa. */
  projectId?: string | null
  /** Cantor/Canal vinculado a esta faixa. */
  channelId?: string | null
  channelName?: string | null
  name: string
  originalPath: string
  previewPath: string
  duration: number
  cutMode: MusicCutMode
  cuts: MusicSegment[]
  captions: MusicCaption[]
  captionsLanguage?: string | null
  selectedId?: string | null
  appliedPreset?: AutoCutPreset | null
  createdAt: string
  updatedAt: string
}

export type AutoCutPreset = 'completo' | 'silencio' | 'gancho15' | 'gancho30' | 'estrutura'

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function roundTime(value: number) {
  return roundTimeMs(value)
}

function percentile(sorted: number[], p: number) {
  if (sorted.length === 0) return 0
  const idx = clamp(Math.floor((sorted.length - 1) * p), 0, sorted.length - 1)
  return sorted[idx]
}

export function computePeaks(samples: Float32Array, buckets: number): number[] {
  const count = Math.max(1, buckets)
  const peaks = new Array<number>(count).fill(0)
  const bucketSize = samples.length / count
  for (let i = 0; i < samples.length; i += 1) {
    const bucket = Math.min(count - 1, Math.floor(i / bucketSize))
    const amp = Math.abs(samples[i] ?? 0)
    if (amp > peaks[bucket]) peaks[bucket] = amp
  }
  return peaks
}

export function mixToMono(buffer: { numberOfChannels: number; length: number; getChannelData: (ch: number) => Float32Array }) {
  const channels = buffer.numberOfChannels
  const length = buffer.length
  if (channels <= 1) return buffer.getChannelData(0)
  const mixed = new Float32Array(length)
  for (let ch = 0; ch < channels; ch += 1) {
    const data = buffer.getChannelData(ch)
    for (let i = 0; i < length; i += 1) mixed[i] += data[i] / channels
  }
  return mixed
}

export function analyzeMusic(samples: Float32Array, sampleRate: number): MusicAnalysis {
  const frameMs = 46
  const frameSize = Math.max(64, Math.round((sampleRate * frameMs) / 1000))
  const energy: number[] = []
  for (let i = 0; i < samples.length; i += frameSize) {
    const end = Math.min(samples.length, i + frameSize)
    let sum = 0
    for (let j = i; j < end; j += 1) sum += samples[j] * samples[j]
    energy.push(Math.sqrt(sum / Math.max(1, end - i)))
  }

  const smoothed = energy.map((_, idx) => {
    let acc = 0
    let n = 0
    for (let k = idx - 2; k <= idx + 2; k += 1) {
      if (k < 0 || k >= energy.length) continue
      acc += energy[k]
      n += 1
    }
    return acc / Math.max(1, n)
  })

  const sorted = [...smoothed].sort((a, b) => a - b)
  const p10 = percentile(sorted, 0.1)
  const p90 = percentile(sorted, 0.9)
  // Silêncio real nunca ultrapassa ~-31 dBFS (0.026 RMS) em masters musicais;
  // evita classificar uma introdução ou verso inteiro de banda cheia (~0.08–0.11 RMS) como "silêncio".
  const maxTrueSilenceRms = Math.min(0.026, Math.max(0.01, p90 * 0.12))
  const silenceThreshold = Math.max(0.006, Math.min(maxTrueSilenceRms, p10 * 1.45))
  const frameDuration = frameSize / sampleRate
  const duration = samples.length / sampleRate

  const silence: MusicSilenceRegion[] = []
  let silenceStart: number | null = null
  for (let i = 0; i < smoothed.length; i += 1) {
    const isSilent = smoothed[i] <= silenceThreshold
    if (isSilent && silenceStart == null) silenceStart = i
    if (!isSilent && silenceStart != null) {
      const start = silenceStart * frameDuration
      const end = i * frameDuration
      if (end - start >= 0.18) silence.push({ start: roundTime(start), end: roundTime(end) })
      silenceStart = null
    }
  }
  if (silenceStart != null) {
    const start = silenceStart * frameDuration
    if (duration - start >= 0.18) silence.push({ start: roundTime(start), end: roundTime(duration) })
  }

  const mean = smoothed.reduce((a, b) => a + b, 0) / Math.max(1, smoothed.length)
  const variance =
    smoothed.reduce((acc, value) => acc + (value - mean) ** 2, 0) / Math.max(1, smoothed.length)
  const std = Math.sqrt(variance)
  const onsetThreshold = mean + std * 0.85
  const onsets: number[] = []
  for (let i = 1; i < smoothed.length; i += 1) {
    const delta = smoothed[i] - smoothed[i - 1]
    if (smoothed[i] > onsetThreshold && delta > std * 0.35) {
      const time = i * frameDuration
      const last = onsets[onsets.length - 1]
      if (last == null || time - last >= 0.09) onsets.push(roundTime(time))
    }
  }

  return {
    duration: roundTime(duration),
    sampleRate,
    energy: smoothed,
    frameDuration,
    silence,
    onsets,
  }
}

function snapToOnset(time: number, onsets: number[], window = 0.08) {
  let best = time
  let bestDist = window
  for (const onset of onsets) {
    const dist = Math.abs(onset - time)
    if (dist < bestDist) {
      best = onset
      bestDist = dist
    }
  }
  return roundTime(best)
}

function invertSilence(duration: number, silence: MusicSilenceRegion[]): Array<{ start: number; end: number }> {
  const regions: Array<{ start: number; end: number }> = []
  let cursor = 0
  for (const gap of silence) {
    if (gap.start - cursor >= 0.28) regions.push({ start: cursor, end: gap.start })
    cursor = Math.max(cursor, gap.end)
  }
  if (duration - cursor >= 0.28) regions.push({ start: cursor, end: duration })
  return regions
}

function mergeShortGaps(
  regions: Array<{ start: number; end: number }>,
  maxGap = 0.22,
  minKeep = 1.6,
) {
  if (regions.length === 0) return regions
  const merged: Array<{ start: number; end: number }> = [{ ...regions[0] }]
  for (let i = 1; i < regions.length; i += 1) {
    const prev = merged[merged.length - 1]
    const next = regions[i]
    const gap = next.start - prev.end
    if (gap <= maxGap || prev.end - prev.start < minKeep) {
      prev.end = next.end
    } else {
      merged.push({ ...next })
    }
  }
  return merged.filter((region) => region.end - region.start >= 0.45)
}

function makeSegment(
  start: number,
  end: number,
  index: number,
  source: MusicSegmentSource,
  extra?: Partial<Pick<MusicSegment, 'label' | 'reason' | 'confidence'>>,
): MusicSegment {
  return {
    id: `cut-${index}-${Math.round(start * 1000)}`,
    start: roundTime(Math.max(0, start)),
    end: roundTime(Math.max(start + 0.05, end)),
    label: extra?.label ?? `Corte ${index}`,
    source,
    reason: extra?.reason,
    confidence: extra?.confidence,
  }
}

export function detectEdgeTrim(analysis: MusicAnalysis): { start: number; end: number } {
  const energy = analysis.energy
  if (energy.length === 0) return { start: 0, end: analysis.duration }
  const sorted = [...energy].sort((a, b) => a - b)
  const median = percentile(sorted, 0.5)
  const floor = percentile(sorted, 0.06)
  const threshold = Math.max(0.01, Math.min(median * 0.14, floor * 2.2 + 0.01))
  const minRun = Math.max(2, Math.round(0.12 / analysis.frameDuration))

  let startIdx = 0
  while (startIdx < energy.length && (energy[startIdx] ?? 0) <= threshold) startIdx += 1
  let audibleRun = 0
  let confirmedStart = startIdx
  for (let i = startIdx; i < energy.length; i += 1) {
    if ((energy[i] ?? 0) > threshold) {
      audibleRun += 1
      if (audibleRun >= minRun) {
        confirmedStart = i - audibleRun + 1
        break
      }
    } else {
      audibleRun = 0
    }
  }

  let endIdx = energy.length - 1
  while (endIdx > confirmedStart && (energy[endIdx] ?? 0) <= threshold) endIdx -= 1
  audibleRun = 0
  let confirmedEnd = endIdx
  for (let i = endIdx; i >= confirmedStart; i -= 1) {
    if ((energy[i] ?? 0) > threshold) {
      audibleRun += 1
      if (audibleRun >= minRun) {
        confirmedEnd = i + audibleRun - 1
        break
      }
    } else {
      audibleRun = 0
    }
  }

  return {
    start: roundTime(Math.max(0, confirmedStart * analysis.frameDuration)),
    end: roundTime(Math.min(analysis.duration, (confirmedEnd + 1) * analysis.frameDuration)),
  }
}

export function detectMusicEnd(analysis: MusicAnalysis): number {
  const energy = analysis.energy
  if (energy.length === 0) return analysis.duration
  const sorted = [...energy].sort((a, b) => a - b)
  const median = percentile(sorted, 0.5)
  const p75 = percentile(sorted, 0.75)
  const loud = Math.max(0.03, Math.min(median * 0.5, p75 * 0.42))
  const minRun = Math.max(3, Math.round(0.22 / analysis.frameDuration))
  let run = 0
  let lastLoud = -1
  for (let i = 0; i < energy.length; i += 1) {
    if ((energy[i] ?? 0) >= loud) {
      run += 1
      if (run >= minRun) lastLoud = i
    } else {
      run = 0
    }
  }
  const trimEnd = detectEdgeTrim(analysis).end
  if (lastLoud < 0) return trimEnd
  const decay = Math.round(0.35 / analysis.frameDuration)
  const fromLoud = roundTime(Math.min(analysis.duration, (lastLoud + 1 + decay) * analysis.frameDuration))
  return roundTime(Math.min(trimEnd, fromLoud))
}

export function clipAnalysisToAudible(analysis: MusicAnalysis, endTime?: number): MusicAnalysis {
  const end = Math.max(0.05, Math.min(analysis.duration, endTime ?? detectMusicEnd(analysis)))
  if (end >= analysis.duration - 0.08) return { ...analysis, duration: roundTime(Math.min(analysis.duration, end)) }
  const frames = Math.max(1, Math.ceil(end / analysis.frameDuration))
  return {
    ...analysis,
    duration: roundTime(end),
    energy: analysis.energy.slice(0, frames),
    silence: analysis.silence
      .filter((gap) => gap.start < end)
      .map((gap) => ({ start: gap.start, end: Math.min(gap.end, end) })),
    onsets: analysis.onsets.filter((time) => time < end - 0.02),
  }
}

export function sliceSamplesToDuration(samples: Float32Array, sampleRate: number, duration: number): Float32Array {
  const end = Math.max(1, Math.min(samples.length, Math.round(duration * sampleRate)))
  return end < samples.length ? samples.subarray(0, end) : samples
}

export function tailIsAudible(analysis: MusicAnalysis, fromTime: number): boolean {
  const start = Math.max(0, Math.min(analysis.energy.length, Math.floor(fromTime / analysis.frameDuration)))
  const slice = analysis.energy.slice(start)
  if (slice.length === 0) return false
  const sorted = [...analysis.energy].sort((a, b) => a - b)
  const loud = Math.max(0.03, percentile(sorted, 0.5) * 0.45)
  const loudFrames = slice.filter((value) => value >= loud).length
  return loudFrames >= Math.max(3, Math.round(0.35 / analysis.frameDuration))
}

function highestEnergyWindow(analysis: MusicAnalysis, windowSec: number): MusicSegment {
  const windowFrames = Math.max(1, Math.round(windowSec / analysis.frameDuration))
  let bestStart = 0
  let bestScore = -1
  for (let i = 0; i + windowFrames <= analysis.energy.length; i += 1) {
    let score = 0
    for (let j = 0; j < windowFrames; j += 1) score += analysis.energy[i + j]
    if (score > bestScore) {
      bestScore = score
      bestStart = i
    }
  }
  const start = snapToOnset(bestStart * analysis.frameDuration, analysis.onsets)
  const end = Math.min(analysis.duration, start + windowSec)
  return makeSegment(start, end, 1, 'auto')
}

function structureCuts(analysis: MusicAnalysis): MusicSegment[] {
  const energy = analysis.energy
  if (energy.length === 0) return [makeSegment(0, analysis.duration, 1, 'auto')]
  const avg = energy.reduce((a, b) => a + b, 0) / energy.length
  const variance = energy.reduce((acc, value) => acc + (value - avg) ** 2, 0) / energy.length
  const std = Math.sqrt(variance)
  const times: number[] = []
  const minGap = Math.max(5, Math.min(12, analysis.duration / 8))
  for (let i = 4; i < energy.length - 4; i += 1) {
    const before = energy.slice(i - 4, i).reduce((a, b) => a + b, 0) / 4
    const after = energy.slice(i, i + 4).reduce((a, b) => a + b, 0) / 4
    const time = i * analysis.frameDuration
    if (Math.abs(after - before) < std * 0.55) continue
    const last = times[times.length - 1]
    if (last != null && time - last < minGap) continue
    const snapped = snapToOnset(time, analysis.onsets, 0.18)
    times.push(snapped)
  }
  const points = [0, ...times.filter((time) => time > 0.05 && time < analysis.duration - 0.05), analysis.duration]
  const segments: MusicSegment[] = []
  for (let i = 0; i < points.length - 1; i += 1) {
    segments.push(
      makeSegment(points[i], points[i + 1], segments.length + 1, 'auto', {
        label: `Bloco ${segments.length + 1}`,
        reason: 'Mudança local de dinâmica/seção',
      }),
    )
  }
  if (segments.length > 0) {
    segments[0].start = 0
    segments[segments.length - 1].end = roundTime(Math.min(analysis.duration, segments[segments.length - 1].end))
  }
  return segments.length > 0 ? segments : [makeSegment(0, analysis.duration, 1, 'auto')]
}

export function autoCutMusic(analysis: MusicAnalysis, preset: AutoCutPreset = 'completo'): MusicSegment[] {
  if (analysis.duration <= 0) return []

  if (preset === 'gancho15') return [highestEnergyWindow(analysis, Math.min(15, analysis.duration))]
  if (preset === 'gancho30') return [highestEnergyWindow(analysis, Math.min(30, analysis.duration))]
  if (preset === 'estrutura') return structureCuts(analysis)

  const longTrack = analysis.duration > 45
  const audible = mergeShortGaps(
    invertSilence(analysis.duration, analysis.silence),
    longTrack ? 0.95 : 0.22,
    longTrack ? 6 : 1.6,
  )
  if (audible.length === 0) {
    return [makeSegment(0, analysis.duration, 1, 'auto')]
  }

  if (preset === 'silencio') {
    const edges = detectEdgeTrim(analysis)
    const start = snapToOnset(edges.start, analysis.onsets)
    return [
      makeSegment(start, Math.min(analysis.duration, Math.max(start + 0.05, edges.end)), 1, 'auto', {
        label: 'Faixa (sem pontas)',
        reason: 'Remove silêncio/fade das extremidades',
      }),
    ]
  }

  const cuts = audible.map((region, index) => {
    const start = snapToOnset(region.start, analysis.onsets)
    const end = Math.min(analysis.duration, region.end)
    return makeSegment(start, end, index + 1, 'auto')
  })
  return cuts
}

export function formatTimecode(seconds: number) {
  return formatTimecodeMs(seconds)
}
