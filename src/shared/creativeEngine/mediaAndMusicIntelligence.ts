/**
 * Fase 7 — Media Intelligence Avançada & Music Intelligence Avançada.
 *
 * Princípios epistemológicos e musicais:
 * - Nunca declara que a IA assistiu ao vídeo quando recebeu apenas prompts ou metadados.
 * - Adapta o pacote visual às capacidades multimodais reais de Claude, Codex e Antigravity
 *   (frames extraídos, contact sheets e métricas temporais estruturadas quando vídeo direto não é suportado).
 * - Transforma análise acústica real (`acousticEngine.ts` + Whisper + FFmpeg) em intenções
 *   cinematográficas (frases, crescendos, pausas, atmosfera, clímax) — jamais em um algoritmo
 *   mecânico que corta em todas as batidas.
 */

import type { EditingDirectorProvider } from '../agents/claude'
import type { AcousticAnalysisSnapshot } from '../musicIntelligence/acousticEngine'

export type VisualInspectionModality =
  | 'direct_video'
  | 'frames_contact_sheet_and_metrics'
  | 'structured_metrics_only'
  | 'metadata_only_uninspected'

export interface ClipVisualAnalysisMetrics {
  assetId: string
  filePath: string
  inspectedRealMedia: boolean
  inspectionModality: VisualInspectionModality
  durationSec: number
  width: number
  height: number
  fps: number
  /** Média de luminância Y (0..255) via FFmpeg signalstats. */
  meanLuma: number | null
  /** Amplitude de contraste (YMAX - YMIN) via FFmpeg signalstats. */
  contrastSpread: number | null
  /** Saturação média (0..180+) via FFmpeg signalstats. */
  meanSaturation: number | null
  /** Tendência cromática estimada (`warm` | `neutral` | `cool`) via planos U/V. */
  colorTemperatureTendency: 'warm' | 'neutral' | 'cool' | 'unknown'
  /** Score de nitidez/blur (quanto maior em blurdetect, mais nítido/menos borrado). */
  sharpnessScore: number | null
  /** Trechos congelados detectados pelo FFmpeg freezedetect. */
  frozenIntervals: Array<{ startSec: number; endSec: number; durationSec: number }>
  /** Cortes internos de cena detectados via FFmpeg scdet/scene. */
  internalCutTimesSec: number[]
  /** Intensidade estimada de movimento (0..1) a partir de variação temporal real. */
  motionIntensity: number | null
  /** Classificação de iluminação real derivada de YAVG/contraste. */
  lightingProfile: 'low_key_dark' | 'balanced_cinematic' | 'high_key_bright' | 'unknown'
  /** Avaliação real de LipSync quando disponível (nunca presumida). */
  lipSyncStatus: 'approved' | 'rejected' | 'not_evaluated'
  extractedFramePaths: string[]
  contactSheetPath: string | null
  artifactsDetected: string[]
}

export interface ContinuityJumpIssue {
  fromAssetId: string
  toAssetId: string
  atTimeSec: number
  kind: 'exposure_jump' | 'color_temp_jump' | 'frozen_clip' | 'blur_artifact' | 'visual_repetition'
  severity: 'warning' | 'error'
  detail: string
  suggestedFix: string
}

export interface TimelineVisualContinuityReport {
  analyzedClipsCount: number
  realMediaInspectedCount: number
  continuityScore: number
  issues: ContinuityJumpIssue[]
  visualRepetitionRate: number
}

export interface SceneTakeComparisonResult {
  sceneId: string
  bestAssetId: string | null
  rankedTakes: Array<{
    assetId: string
    score: number
    sharpness: number | null
    hasFreeze: boolean
    lipSyncStatus: ClipVisualAnalysisMetrics['lipSyncStatus']
    notes: string
  }>
}

export interface ProviderAdaptiveMediaPackage {
  provider: EditingDirectorProvider
  supportsDirectVideoInput: boolean
  supportsImageFramesInput: boolean
  /** Declaração honesta de que a IA NÃO assistiu vídeo bruto quando só recebeu frames/métricas. */
  aiWatchedRawVideoDirectly: boolean
  deliveryMode: VisualInspectionModality
  epistemicDisclosure: string
  attachedImagePaths: string[]
  structuredClipSummaries: Array<Record<string, unknown>>
}

export function parseFfmpegSignalstatsOutput(output: string): {
  meanLuma: number | null
  contrastSpread: number | null
  meanSaturation: number | null
  uAvg: number | null
  vAvg: number | null
  colorTemperatureTendency: ClipVisualAnalysisMetrics['colorTemperatureTendency']
  lightingProfile: ClipVisualAnalysisMetrics['lightingProfile']
} {
  const extractAvg = (key: string): number | null => {
    const matches = Array.from(output.matchAll(new RegExp(`lavfi\\.signalstats\\.${key}=([0-9.-]+)`, 'g')))
    if (matches.length === 0) return null
    const sum = matches.reduce((acc, m) => acc + Number(m[1]), 0)
    return Number((sum / matches.length).toFixed(2))
  }

  const yAvg = extractAvg('YAVG')
  const yMin = extractAvg('YMIN')
  const yMax = extractAvg('YMAX')
  const satAvg = extractAvg('SATAVG')
  const uAvg = extractAvg('UAVG')
  const vAvg = extractAvg('VAVG')

  const contrastSpread = yMin != null && yMax != null ? Number(Math.max(0, yMax - yMin).toFixed(2)) : null

  let colorTemperatureTendency: ClipVisualAnalysisMetrics['colorTemperatureTendency'] = 'unknown'
  if (uAvg != null && vAvg != null) {
    // Em YUV, V > 128 tende ao quente (vermelho/âmbar) e U > 128 tende ao frio (azul)
    const warmth = vAvg - uAvg
    if (warmth > 5) colorTemperatureTendency = 'warm'
    else if (warmth < -5) colorTemperatureTendency = 'cool'
    else colorTemperatureTendency = 'neutral'
  }

  let lightingProfile: ClipVisualAnalysisMetrics['lightingProfile'] = 'unknown'
  if (yAvg != null) {
    if (yAvg < 72) lightingProfile = 'low_key_dark'
    else if (yAvg > 175) lightingProfile = 'high_key_bright'
    else lightingProfile = 'balanced_cinematic'
  }

  return {
    meanLuma: yAvg,
    contrastSpread,
    meanSaturation: satAvg,
    uAvg,
    vAvg,
    colorTemperatureTendency,
    lightingProfile,
  }
}

export function parseFfmpegFreezedetectOutput(
  output: string,
  totalDurationSec?: number,
): Array<{ startSec: number; endSec: number; durationSec: number }> {
  const out: Array<{ startSec: number; endSec: number; durationSec: number }> = []
  let currentStart: number | null = null
  let pendingDuration: number | null = null

  for (const line of output.split(/\r?\n/)) {
    const sMatch = /freeze_start[:=]\s*([0-9.]+)/i.exec(line)
    if (sMatch) {
      const parsedStart = Number(sMatch[1])
      if (currentStart == null || Math.abs(parsedStart - currentStart) > 0.05) {
        currentStart = parsedStart
        pendingDuration = null
      }
      continue
    }
    const dMatch = /freeze_duration[:=]\s*([0-9.]+)/i.exec(line)
    if (dMatch) {
      pendingDuration = Number(dMatch[1])
    }
    const eMatch = /freeze_end[:=]\s*([0-9.]+)/i.exec(line)
    if (eMatch) {
      const endSec = Number(eMatch[1])
      const dur =
        pendingDuration ?? (currentStart != null ? Math.max(0, endSec - currentStart) : 0)
      const startSec = currentStart ?? Math.max(0, endSec - dur)
      const duplicate = out.some(
        (prev) => Math.abs(prev.startSec - startSec) < 0.05 && Math.abs(prev.endSec - endSec) < 0.05,
      )
      if (!duplicate && dur > 0) {
        out.push({
          startSec: Number(startSec.toFixed(3)),
          endSec: Number(endSec.toFixed(3)),
          durationSec: Number(dur.toFixed(3)),
        })
      }
      currentStart = null
      pendingDuration = null
    }
  }

  // Quando o vídeo permanece congelado até o EOF, o FFmpeg emite freeze_start sem freeze_end.
  if (currentStart != null) {
    const endSec =
      totalDurationSec != null && totalDurationSec > currentStart
        ? totalDurationSec
        : currentStart + Math.max(0.5, pendingDuration ?? 0.5)
    const dur = Math.max(0, endSec - currentStart)
    if (dur > 0) {
      out.push({
        startSec: Number(currentStart.toFixed(3)),
        endSec: Number(endSec.toFixed(3)),
        durationSec: Number(dur.toFixed(3)),
      })
    }
  }

  return out
}

export function parseFfmpegBlurdetectOutput(output: string): number | null {
  const matches = Array.from(output.matchAll(/(?:blur\s*mean|lavfi\.blur|blur)[:=]\s*([0-9.]+)/gi))
  if (matches.length === 0) return null
  const avgBlur = matches.reduce((acc, m) => acc + Number(m[1]), 0) / matches.length
  // blurdetect retorna valores menores para imagens mais borradas e maiores para imagens nítidas;
  // normalizamos para escala legível 0..100
  return Number(Math.min(100, Math.max(0, avgBlur * 10)).toFixed(1))
}

export function analyzeTimelineVisualContinuity(
  orderedClips: Array<{ startSec: number; metrics: ClipVisualAnalysisMetrics }>,
): TimelineVisualContinuityReport {
  const issues: ContinuityJumpIssue[] = []
  let repeatedPairs = 0

  for (let i = 0; i < orderedClips.length; i += 1) {
    const cur = orderedClips[i]!
    if (cur.metrics.frozenIntervals.some((f) => f.durationSec >= 0.6)) {
      issues.push({
        fromAssetId: cur.metrics.assetId,
        toAssetId: cur.metrics.assetId,
        atTimeSec: cur.startSec,
        kind: 'frozen_clip',
        severity: 'error',
        detail: `Clipe ${cur.metrics.assetId} apresenta congelamento de ${cur.metrics.frozenIntervals[0]!.durationSec}s.`,
        suggestedFix: 'Aparar intervalo congelado, trocar take ou regenerar trecho.',
      })
    }
    if (cur.metrics.sharpnessScore != null && cur.metrics.sharpnessScore < 18) {
      issues.push({
        fromAssetId: cur.metrics.assetId,
        toAssetId: cur.metrics.assetId,
        atTimeSec: cur.startSec,
        kind: 'blur_artifact',
        severity: 'warning',
        detail: `Nitidez muito baixa (${cur.metrics.sharpnessScore}/100) em ${cur.metrics.assetId}.`,
        suggestedFix: 'Avaliar take alternativo ou aplicar restauração/upscaling ComfyUI.',
      })
    }

    if (i === 0) continue
    const prev = orderedClips[i - 1]!
    if (prev.metrics.assetId === cur.metrics.assetId) {
      repeatedPairs += 1
      issues.push({
        fromAssetId: prev.metrics.assetId,
        toAssetId: cur.metrics.assetId,
        atTimeSec: cur.startSec,
        kind: 'visual_repetition',
        severity: 'warning',
        detail: `Repetição imediata do mesmo arquivo (${cur.metrics.assetId}) em cortes adjacentes.`,
        suggestedFix: 'Intercalar B-roll narrativo, stock licenciado ou variação de ângulo.',
      })
    }
    if (prev.metrics.meanLuma != null && cur.metrics.meanLuma != null) {
      const deltaLuma = Math.abs(cur.metrics.meanLuma - prev.metrics.meanLuma)
      if (deltaLuma >= 58) {
        issues.push({
          fromAssetId: prev.metrics.assetId,
          toAssetId: cur.metrics.assetId,
          atTimeSec: cur.startSec,
          kind: 'exposure_jump',
          severity: 'warning',
          detail: `Salto brusco de exposição entre planos (ΔYAVG=${deltaLuma.toFixed(1)}).`,
          suggestedFix: 'Aplicar correção paramétrica `colorGrade.exposure` para suavizar continuidade.',
        })
      }
    }
    if (
      prev.metrics.colorTemperatureTendency !== 'unknown' &&
      cur.metrics.colorTemperatureTendency !== 'unknown' &&
      prev.metrics.colorTemperatureTendency !== cur.metrics.colorTemperatureTendency &&
      ((prev.metrics.colorTemperatureTendency === 'warm' && cur.metrics.colorTemperatureTendency === 'cool') ||
        (prev.metrics.colorTemperatureTendency === 'cool' && cur.metrics.colorTemperatureTendency === 'warm'))
    ) {
      issues.push({
        fromAssetId: prev.metrics.assetId,
        toAssetId: cur.metrics.assetId,
        atTimeSec: cur.startSec,
        kind: 'color_temp_jump',
        severity: 'warning',
        detail: `Mudança abrupta de temperatura de cor (${prev.metrics.colorTemperatureTendency} → ${cur.metrics.colorTemperatureTendency}).`,
        suggestedFix: 'Harmonizar balanço de cor (`colorGrade.temperature`) ou justificar com mudança de ato musical.',
      })
    }
  }

  const realMediaInspectedCount = orderedClips.filter((c) => c.metrics.inspectedRealMedia).length
  const errorPenalty = issues.filter((i) => i.severity === 'error').length * 18
  const warnPenalty = issues.filter((i) => i.severity === 'warning').length * 7
  const continuityScore = Math.max(0, Math.min(100, 100 - errorPenalty - warnPenalty))
  const visualRepetitionRate =
    orderedClips.length > 1 ? Number((repeatedPairs / (orderedClips.length - 1)).toFixed(3)) : 0

  return {
    analyzedClipsCount: orderedClips.length,
    realMediaInspectedCount,
    continuityScore,
    issues,
    visualRepetitionRate,
  }
}

export function compareSceneTakes(
  sceneId: string,
  takes: readonly ClipVisualAnalysisMetrics[],
): SceneTakeComparisonResult {
  const ranked = takes
    .map((take) => {
      let score = 60
      if (take.inspectedRealMedia) score += 10
      const hasFreeze = take.frozenIntervals.some((f) => f.durationSec >= 0.5)
      if (hasFreeze) score -= 30
      if (take.sharpnessScore != null) score += Math.min(20, take.sharpnessScore * 0.2)
      if (take.lightingProfile === 'balanced_cinematic') score += 8
      if (take.lipSyncStatus === 'approved') score += 15
      if (take.lipSyncStatus === 'rejected') score -= 45
      score -= take.artifactsDetected.length * 10
      return {
        assetId: take.assetId,
        score: Math.max(0, Math.min(100, Math.round(score))),
        sharpness: take.sharpnessScore,
        hasFreeze,
        lipSyncStatus: take.lipSyncStatus,
        notes: hasFreeze
          ? 'Penalizado por quadros congelados.'
          : take.lipSyncStatus === 'rejected'
            ? 'Reprovado no QC de LipSync.'
            : `Luminância=${take.meanLuma ?? 'n/a'}, nitidez=${take.sharpnessScore ?? 'n/a'}.`,
      }
    })
    .sort((a, b) => b.score - a.score)

  return {
    sceneId,
    bestAssetId: ranked[0]?.assetId ?? null,
    rankedTakes: ranked,
  }
}

/**
 * Empacota evidências de Media Intelligence respeitando as capacidades multimodais REAIS
 * de cada provedor — jamais alegando que a IA assistiu vídeo quando recebeu apenas frames/métricas.
 */
export function packageMediaIntelligenceForProvider(input: {
  provider: EditingDirectorProvider
  clips: readonly ClipVisualAnalysisMetrics[]
  maxAttachedImages?: number
}): ProviderAdaptiveMediaPackage {
  const supportsImageFramesInput = input.provider !== 'manual'
  // Claude, Codex e Antigravity CLI no Atlas operam de forma confiável sobre frames/contact sheets + métricas estruturadas
  const supportsDirectVideoInput = false
  const hasVisualArtifacts = input.clips.some((c) => Boolean(c.contactSheetPath || c.extractedFramePaths.length > 0))
  const hasRealMetrics = input.clips.some((c) => c.inspectedRealMedia)

  const deliveryMode: VisualInspectionModality =
    supportsImageFramesInput && hasVisualArtifacts
      ? 'frames_contact_sheet_and_metrics'
      : hasRealMetrics
        ? 'structured_metrics_only'
        : 'metadata_only_uninspected'

  const maxImages = Math.max(1, input.maxAttachedImages ?? 12)
  const attachedImagePaths: string[] = []
  if (supportsImageFramesInput) {
    for (const c of input.clips) {
      if (attachedImagePaths.length >= maxImages) break
      if (c.contactSheetPath) {
        attachedImagePaths.push(c.contactSheetPath)
      } else if (c.extractedFramePaths[0]) {
        attachedImagePaths.push(c.extractedFramePaths[0]!)
      }
    }
  }

  const epistemicDisclosure =
    deliveryMode === 'frames_contact_sheet_and_metrics'
      ? `Provedor "${input.provider}" recebeu contact sheets/frames reais extraídos + métricas FFmpeg (não vídeo bruto em stream).`
      : deliveryMode === 'structured_metrics_only'
        ? `Provedor "${input.provider}" recebeu métricas reais FFmpeg (signalstats/blur/freeze/cuts), sem vídeo bruto.`
        : `Atenção epistemológica: mídia ainda não inspecionada visualmente; apenas metadados disponíveis.`

  return {
    provider: input.provider,
    supportsDirectVideoInput,
    supportsImageFramesInput,
    aiWatchedRawVideoDirectly: false,
    deliveryMode,
    epistemicDisclosure,
    attachedImagePaths,
    structuredClipSummaries: input.clips.map((c) => ({
      assetId: c.assetId,
      inspectedRealMedia: c.inspectedRealMedia,
      durationSec: c.durationSec,
      resolution: `${c.width}x${c.height}`,
      luminance: c.meanLuma,
      contrastSpread: c.contrastSpread,
      colorTemp: c.colorTemperatureTendency,
      lighting: c.lightingProfile,
      blur_score: c.sharpnessScore,
      motionIntensity: c.motionIntensity,
      frozenCount: c.frozenIntervals.length,
      internalCuts: c.internalCutTimesSec.length,
      lipSync: c.lipSyncStatus,
      contact_sheet: c.contactSheetPath,
    })),
  }
}

// ───────────────────── MUSIC INTELLIGENCE AVANÇADA ─────────────────────

export type MusicalSectionRole =
  | 'intro'
  | 'verse'
  | 'pre_chorus'
  | 'chorus'
  | 'bridge'
  | 'solo'
  | 'climax'
  | 'outro'

export interface MusicalSectionEditingIntent {
  id: string
  role: MusicalSectionRole
  label: string
  startSec: number
  endSec: number
  meanEnergy01: number
  energySlope: 'rising' | 'steady' | 'falling'
  vocalPresenceRatio: number
  recommendedShotDurationSec: { min: number; max: number }
  editorialIntention: string
  allowEffectsOrTransitions: 'restrained' | 'expressive' | 'peak_impact'
}

export interface MusicalDynamicEvent {
  timeSec: number
  kind: 'downbeat_anchor' | 'buildup' | 'drop' | 'breath_pause' | 'climax_apex' | 'atmosphere_shift'
  intensity01: number
  note: string
}

export interface RichMusicalEditingMap {
  durationSec: number
  estimatedBpm: number | null
  overallEnergyProfile: 'intimate_contemplative' | 'narrative_dynamic' | 'high_energy_anthemic'
  beatCount: number
  downbeatTimesSec: number[]
  breathPauseTimesSec: number[]
  sections: MusicalSectionEditingIntent[]
  dynamicEvents: MusicalDynamicEvent[]
  antiMechanicalBeatCutPolicy: string
}

/**
 * Converte análise acústica real (`AcousticAnalysisSnapshot`) + cortes/legendas existentes
 * em um mapa cinematográfico de intenções musicais (sem jamais forçar corte mecânico em toda batida).
 */
export function buildRichMusicalEditingMap(input: {
  acoustic?: AcousticAnalysisSnapshot | null
  durationSec: number
  estimatedBpm?: number | null
  musicalCuts?: Array<{ timeSec: number; label: string; kind: string }>
  captions?: Array<{ start: number; end: number; text: string }>
  genreHint?: string
}): RichMusicalEditingMap {
  const durationSec = Math.max(1, Number((input.acoustic?.durationSec ?? input.durationSec).toFixed(3)))
  const bpm = input.acoustic?.estimatedBpm ?? input.estimatedBpm ?? null
  const energyCurve = input.acoustic?.energyPerSec0to9 ?? []
  const meanEnergy01 =
    energyCurve.length > 0
      ? energyCurve.reduce((a, b) => a + b, 0) / (energyCurve.length * 9)
      : /show|rock|explosiv|arena|dance|upbeat/i.test(input.genreHint ?? '')
        ? 0.78
        : /ac[uú]stic|intim|balada|reverent|piano|worship|suave/i.test(input.genreHint ?? '')
          ? 0.34
          : 0.56

  const overallEnergyProfile: RichMusicalEditingMap['overallEnergyProfile'] =
    meanEnergy01 <= 0.44 || (bpm != null && bpm < 82)
      ? 'intimate_contemplative'
      : meanEnergy01 >= 0.7 || (bpm != null && bpm >= 122)
        ? 'high_energy_anthemic'
        : 'narrative_dynamic'

  const downbeatTimesSec =
    input.acoustic?.downbeats?.map((d) => Number(d.timeSec.toFixed(3))) ??
    (bpm && bpm > 40
      ? Array.from({ length: Math.min(80, Math.floor((durationSec * bpm) / 240)) }, (_, i) =>
          Number(((i * 240) / bpm).toFixed(3)),
        )
      : [])

  const breathPauseTimesSec =
    input.acoustic?.breathPauses?.map((b) => Number(b.startSec.toFixed(3))) ?? []

  // Constrói seções a partir de `musicalCuts` ou segmentação energética real
  const sectionMarks = (input.musicalCuts ?? [])
    .filter((c) => c.kind === 'section' || c.kind === 'instrumental')
    .sort((a, b) => a.timeSec - b.timeSec)

  const cleanCutLabel = (raw: string): string => {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim()
    if (!text) return 'Seção musical'
    const stripped = text
      .replace(/\s*[·|]\s*PERF-\d+.*$/i, '')
      .replace(/^PERF-\d+\s*[—–-]\s*/i, '')
      .replace(/\s*[·|]\s*(canto|fala|instrumental)\s*[·|].*$/i, '')
      .replace(/\s*[·|]\s*edi[çc][ãa]o\s+\d.*$/i, '')
      .replace(/\s*[·|]\s*gera[çc][ãa]o\s+\d.*$/i, '')
      .replace(/\.{3,}$/, '')
      .trim()
    return (stripped || text).slice(0, 64)
  }

  const boundaries: Array<{ startSec: number; endSec: number; label: string }> = []
  if (sectionMarks.length >= 2) {
    for (let i = 0; i < sectionMarks.length; i += 1) {
      const startSec = i === 0 ? 0 : sectionMarks[i]!.timeSec
      const endSec = i + 1 < sectionMarks.length ? sectionMarks[i + 1]!.timeSec : durationSec
      if (endSec > startSec + 0.5) {
        boundaries.push({ startSec, endSec, label: cleanCutLabel(sectionMarks[i]!.label) })
      }
    }
  } else {
    const splits = [0, 0.14, 0.34, 0.54, 0.72, 0.88, 1.0]
    const labels = ['Intro', 'Verso 1', 'Refrão 1', 'Ponte', 'Clímax', 'Encerramento']
    for (let i = 0; i < labels.length; i += 1) {
      boundaries.push({
        startSec: Number((durationSec * splits[i]!).toFixed(2)),
        endSec: Number((durationSec * splits[i + 1]!).toFixed(2)),
        label: labels[i]!,
      })
    }
  }

  const inferRole = (label: string, idx: number, total: number): MusicalSectionRole => {
    const l = label.toLowerCase()
    if (/intro|abertura/.test(l)) return 'intro'
    if (/cl[ií]max|apice|final.*refr/.test(l)) return 'climax'
    if (/outro|encerramento|final/.test(l)) return 'outro'
    if (/pr[eé]-?refr/.test(l)) return 'pre_chorus'
    if (/refr[aã]o|chorus/.test(l)) return 'chorus'
    if (/ponte|bridge/.test(l)) return 'bridge'
    if (/solo|instrumental|interl/.test(l)) return 'solo'
    if (idx === 0) return 'intro'
    if (idx === total - 1) return 'outro'
    return 'verse'
  }

  const sections: MusicalSectionEditingIntent[] = boundaries.map((b, idx) => {
    const role = inferRole(b.label, idx, boundaries.length)
    const sIdx = Math.max(0, Math.floor(b.startSec))
    const eIdx = Math.min(energyCurve.length, Math.max(sIdx + 1, Math.ceil(b.endSec)))
    const slice = energyCurve.slice(sIdx, eIdx)
    const secEnergy =
      slice.length > 0
        ? Number((slice.reduce((a, v) => a + v, 0) / (slice.length * 9)).toFixed(3))
        : role === 'climax'
          ? Math.min(1, meanEnergy01 + 0.25)
          : role === 'chorus'
            ? Math.min(1, meanEnergy01 + 0.15)
            : role === 'intro' || role === 'outro' || role === 'bridge'
              ? Math.max(0.15, meanEnergy01 - 0.18)
              : meanEnergy01

    const firstHalf = slice.slice(0, Math.max(1, Math.floor(slice.length / 2)))
    const secondHalf = slice.slice(Math.max(1, Math.floor(slice.length / 2)))
    const delta =
      secondHalf.length > 0 && firstHalf.length > 0
        ? (secondHalf.reduce((a, v) => a + v, 0) / secondHalf.length -
            firstHalf.reduce((a, v) => a + v, 0) / firstHalf.length) /
          9
        : 0
    const energySlope: MusicalSectionEditingIntent['energySlope'] =
      delta > 0.08 ? 'rising' : delta < -0.08 ? 'falling' : 'steady'

    const capsInSec = (input.captions ?? []).filter((c) => c.end > b.startSec && c.start < b.endSec)
    const vocalSecs = capsInSec.reduce(
      (acc, c) => acc + Math.max(0, Math.min(b.endSec, c.end) - Math.max(b.startSec, c.start)),
      0,
    )
    const vocalPresenceRatio = Number(Math.min(1, vocalSecs / Math.max(0.5, b.endSec - b.startSec)).toFixed(2))

    const recommendedShotDurationSec =
      overallEnergyProfile === 'intimate_contemplative'
        ? role === 'climax'
          ? { min: 3.5, max: 6.5 }
          : { min: 5.0, max: 11.0 }
        : overallEnergyProfile === 'high_energy_anthemic'
          ? role === 'climax' || role === 'chorus'
            ? { min: 1.4, max: 3.2 }
            : { min: 2.5, max: 5.0 }
          : role === 'climax'
            ? { min: 2.4, max: 4.5 }
            : { min: 3.5, max: 7.5 }

    const allowEffectsOrTransitions: MusicalSectionEditingIntent['allowEffectsOrTransitions'] =
      overallEnergyProfile === 'intimate_contemplative'
        ? 'restrained'
        : role === 'climax' || role === 'chorus'
          ? 'peak_impact'
          : 'expressive'

    const editorialIntention =
      role === 'intro'
        ? 'Estabelecer atmosfera e universo visual sem entregar todo o clímax nos primeiros segundos.'
        : role === 'verse'
          ? 'Sustentar narrativa e presença vocal com respiro natural e cortes motivados pela frase.'
          : role === 'bridge'
            ? 'Criar contraste emocional/espacial, abrindo espaço para metáfora visual ou mudança luminosa.'
            : role === 'climax'
              ? 'Concentrar impacto emocional e clareza dramática no ápice da obra.'
              : role === 'outro'
                ? 'Resolver a tensão musical com desfecho autoral memorável.'
                : 'Acompanhar o crescimento musical preservando naturalidade e sincronia.'

    return {
      id: `sec-${idx + 1}`,
      role,
      label: b.label,
      startSec: b.startSec,
      endSec: b.endSec,
      meanEnergy01: secEnergy,
      energySlope,
      vocalPresenceRatio,
      recommendedShotDurationSec,
      editorialIntention,
      allowEffectsOrTransitions,
    }
  })

  const dynamicEvents: MusicalDynamicEvent[] = []
  for (const tr of input.acoustic?.transitions ?? []) {
    dynamicEvents.push({
      timeSec: Number(tr.timeSec.toFixed(3)),
      kind:
        tr.kind === 'drop'
          ? 'drop'
          : tr.kind === 'buildup'
            ? 'buildup'
            : 'atmosphere_shift',
      intensity01: Number(Math.min(1, Math.abs(tr.novelty)).toFixed(2)),
      note: tr.reason,
    })
  }
  const peakSection = [...sections].sort((a, b) => b.meanEnergy01 - a.meanEnergy01)[0]
  if (peakSection) {
    dynamicEvents.push({
      timeSec: peakSection.startSec,
      kind: 'climax_apex',
      intensity01: peakSection.meanEnergy01,
      note: `Ápice dinâmico detectado em "${peakSection.label}".`,
    })
  }
  for (const bp of breathPauseTimesSec.slice(0, 6)) {
    dynamicEvents.push({
      timeSec: bp,
      kind: 'breath_pause',
      intensity01: 0.25,
      note: 'Pausa respiratória natural ideal para transição limpa sem cortar sílaba cantada.',
    })
  }
  dynamicEvents.sort((a, b) => a.timeSec - b.timeSec)

  return {
    durationSec,
    estimatedBpm: bpm,
    overallEnergyProfile,
    beatCount: input.acoustic?.beats.length ?? 0,
    downbeatTimesSec,
    breathPauseTimesSec,
    sections,
    dynamicEvents,
    antiMechanicalBeatCutPolicy:
      'A música orienta a dramaturgia, respiração e cadência da montagem — nunca cortar mecanicamente em todas as batidas.',
  }
}
