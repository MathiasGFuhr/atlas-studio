import type { MusicAnalysis, MusicCaption } from '../musicAnalysis'
import { autoCutByVocals, type AcousticVocalEvidenceRegion } from '../audio/vocalAutoCut'
import { clampTime, roundTime } from '../audio/time'
import type { AiStudioIntervalClass } from './types'

export type PlannedCutRecommendedVideoEngine =
  | 'comfy_ltx_lipsync'
  | 'comfy_ltx_band'
  | 'google_flow_veo'

export interface PlannedMusicCut {
  sceneNumber: number
  label: string
  intervalClass: AiStudioIntervalClass
  requiresLipSync: boolean
  /** Motor de vídeo recomendado conforme a classificação musical (Canto -> LTX LipSync, Instrumental -> LTX Banda, Pausa/B-roll -> Flow/Veo). */
  recommendedVideoEngine?: PlannedCutRecommendedVideoEngine
  /** Evidência acústica vocal independente medida neste intervalo (0..1). */
  acousticVocalScore?: number
  /** Fronteira exata na timeline principal (soma cobre [0, masterDurationSec] sem lacunas). */
  editStart: number
  editEnd: number
  editDuration: number
  editStartSec: number
  editEndSec: number
  editDurationSec: number
  /** Fronteira expandida para geração no ComfyUI LTX (limitada aos limites acústicos reais de cada trecho). */
  genStart: number
  genEnd: number
  genDuration: number
  genStartSec: number
  genEndSec: number
  genDurationSec: number
  /** Margens acústicas reais disponíveis antes/depois do trecho sem invadir frases alheias nem ultrapassar [0, masterDuration]. */
  availablePreMarginSec: number
  availablePostMarginSec: number
  appliedPreMarginSec: number
  appliedPostMarginSec: number
  /** Offset exato calculado por trecho (editStartSec - genStartSec) para inPoint na montagem, sem assumir 1.0s fixo. */
  syncOffsetSec: number
  /** Letra contida estritamente dentro da janela editorial [editStartSec, editEndSec]. */
  editorialLyricExcerpt: string
  /** Vazamento/contexto vocal contido apenas nas margens de geração [genStartSec, editStartSec) e (editEndSec, genEndSec], descartado pelo trim no Editor. */
  generationMarginLyrics: {
    preMarginWindowSec: [number, number]
    preMarginLyricBleed: string
    postMarginWindowSec: [number, number]
    postMarginLyricBleed: string
  }
  /** Mantido igual a editorialLyricExcerpt por compatibilidade retroativa. */
  lyricExcerpt: string
  confidence: number
  needsHumanReview?: boolean
  reason: string
}

export interface PlannedCutSummary {
  totalDuration: number
  masterDurationSec: number
  cuts: PlannedMusicCut[]
  vocalCutCount: number
  instrumentalOrSupportCutCount: number
  coverageGapSec: number
}

function cuesOverlapping(
  captions: MusicCaption[],
  start: number,
  end: number,
  minOverlapSec = 0.18,
): MusicCaption[] {
  if (end <= start) return []
  return captions.filter((cue) => {
    const overlap = Math.min(end, cue.end) - Math.max(start, cue.start)
    return overlap >= minOverlapSec && cue.text.trim().length > 0
  })
}

function cuesStrictlyEditorial(captions: MusicCaption[], editStart: number, editEnd: number): MusicCaption[] {
  if (editEnd <= editStart) return []
  return captions.filter((cue) => {
    const text = cue.text.trim()
    if (!text) return false
    const cueDur = Math.max(0.05, cue.end - cue.start)
    const overlap = Math.min(editEnd, cue.end) - Math.max(editStart, cue.start)
    if (overlap <= 0) return false
    const midpoint = (cue.start + cue.end) / 2
    // Inclui na letra editorial quando o centro temporal do verso pertence ao corte ou quando cobre >= 35% do verso (>= 0.45s)
    return (midpoint >= editStart && midpoint < editEnd) || overlap / cueDur >= 0.35 || overlap >= 1.25
  })
}

function cuesInGenerationMarginOnly(
  captions: MusicCaption[],
  marginStart: number,
  marginEnd: number,
  editorialCueSet: Set<MusicCaption>,
): string {
  if (marginEnd - marginStart < 0.04) return ''
  const marginCues = captions.filter((cue) => {
    if (!cue.text.trim()) return false
    const overlap = Math.min(marginEnd, cue.end) - Math.max(marginStart, cue.start)
    if (overlap < 0.06) return false
    // Sinaliza tanques vocais da margem: tanto versos vizinhos que invadem apenas a margem quanto versos fronteiriços que cruzam a borda
    return !editorialCueSet.has(cue) || cue.start < marginEnd && cue.end > marginStart && (cue.start < marginStart || cue.end > marginEnd)
  })
  return marginCues.map((c) => c.text.trim()).join(' / ')
}

/**
 * Calcula a margem inicial (lead-in) e final (tail-out) REAL disponível para um corte em [editStart, editEnd]:
 * - Respeita estritamente os limites físicos [0, masterDuration].
 * - Procura janelas de silêncio/respiração reais ou o fim da frase vocal anterior (`captions`) para não engolir
 *   ataques vocais fortes de outra frase quando há respiro curto, mas aproveitando respiro acústico real (0.25s..maxMarginSec)
 *   para estabilizar o condicionamento de áudio do LTX-2.3.
 * - Dessa forma, `syncOffsetSec = roundTime(editStart - genStart, 3)` reflete a física real de cada trecho,
 *   jamais um valor arbitrário fixo de 1.0s!
 */
function computeDynamicCutMargins(input: {
  editStart: number
  editEnd: number
  masterDuration: number
  maxMarginSec: number
  requiresLipSync: boolean
  captions: MusicCaption[]
  silences: Array<{ start: number; end: number }>
  onsets: number[]
}): {
  availablePreMarginSec: number
  availablePostMarginSec: number
  appliedPreMarginSec: number
  appliedPostMarginSec: number
} {
  const { editStart, editEnd, masterDuration, maxMarginSec, requiresLipSync, captions, silences, onsets } =
    input

  // Distância física até o início e o fim do arquivo master
  const physicalPre = Math.max(0, editStart)
  const physicalPost = Math.max(0, masterDuration - editEnd)

  // Localiza fim do último cue vocal estritamente anterior a editStart (com tolerância de 0.04s)
  let prevVocalEnd = 0
  for (const c of captions) {
    if (c.end <= editStart + 0.04 && c.end > prevVocalEnd) {
      prevVocalEnd = c.end
    }
  }

  // Localiza início do próximo cue vocal estritamente posterior a editEnd
  let nextVocalStart = masterDuration
  for (const c of captions) {
    if (c.start >= editEnd - 0.04 && c.start < nextVocalStart) {
      nextVocalStart = c.start
    }
  }

  // Verifica se existe janela de silêncio/respiro tocando ou antecedendo editStart
  const nearPreSilence = silences.find(
    (s) => s.start < editStart && s.end >= editStart - 0.35,
  )
  const nearPostSilence = silences.find(
    (s) => s.end > editEnd && s.start <= editEnd + 0.35,
  )

  // Margem limpa disponível antes de invadir outra frase vocal (mínimo de 0.32s de contexto acústico quando editStart > 0.32s para continuidade de sala no LTX)
  const cleanGapBefore = editStart - prevVocalEnd
  let availablePre = physicalPre
  if (nearPreSilence) {
    availablePre = Math.min(physicalPre, Math.max(0.28, editStart - nearPreSilence.start))
  } else if (prevVocalEnd > 0 && cleanGapBefore >= 0.18) {
    availablePre = Math.min(physicalPre, cleanGapBefore + 0.18)
  } else if (prevVocalEnd > 0 && cleanGapBefore < 0.18) {
    // Frase colada (legato): recua apenas até o onset local mais próximo (0.35s..0.65s) sem atravessar 1s inteiro da frase anterior
    const priorOnset = [...onsets].reverse().find((o) => o <= editStart - 0.25 && o >= editStart - 0.75)
    availablePre = Math.min(physicalPre, priorOnset != null ? editStart - priorOnset : 0.45)
  }

  const cleanGapAfter = nextVocalStart - editEnd
  let availablePost = physicalPost
  if (nearPostSilence) {
    availablePost = Math.min(physicalPost, Math.max(0.28, nearPostSilence.end - editEnd))
  } else if (nextVocalStart < masterDuration && cleanGapAfter >= 0.18) {
    availablePost = Math.min(physicalPost, cleanGapAfter + 0.18)
  } else if (nextVocalStart < masterDuration && cleanGapAfter < 0.18) {
    const nextOnset = onsets.find((o) => o >= editEnd + 0.25 && o <= editEnd + 0.75)
    availablePost = Math.min(physicalPost, nextOnset != null ? nextOnset - editEnd : 0.45)
  }

  availablePre = roundTime(clampTime(availablePre, 0, physicalPre), 3)
  availablePost = roundTime(clampTime(availablePost, 0, physicalPost), 3)

  if (!requiresLipSync) {
    // Em cortes puramente instrumentais, preserva margem curta real (até 0.35s se disponível) para transições suaves sem deslocar sync vocal
    const instPre = roundTime(Math.min(0.3, availablePre, maxMarginSec), 3)
    const instPost = roundTime(Math.min(0.3, availablePost, maxMarginSec), 3)
    return {
      availablePreMarginSec: availablePre,
      availablePostMarginSec: availablePost,
      appliedPreMarginSec: maxMarginSec === 0 ? 0 : instPre,
      appliedPostMarginSec: maxMarginSec === 0 ? 0 : instPost,
    }
  }

  const appliedPre = roundTime(Math.min(maxMarginSec, availablePre), 3)
  const appliedPost = roundTime(Math.min(maxMarginSec, availablePost), 3)

  return {
    availablePreMarginSec: availablePre,
    availablePostMarginSec: availablePost,
    appliedPreMarginSec: appliedPre,
    appliedPostMarginSec: appliedPost,
  }
}

/**
 * Planeja cortes musicais naturais (Seção 05 do Documento Mestre):
 * - Usa `masterDurationSec` (quando fornecido) como referência temporal soberana, impedindo truncamento por preview.
 * - Cobre [0, masterDurationSec] sem lacunas nem sobreposições na janela editorial.
 * - Calcula individualmente `editStartSec`, `editEndSec`, `genStartSec`, `genEndSec`, `syncOffsetSec` e margens disponíveis
 *   conforme os limites acústicos reais de cada trecho (sem assumir `syncOffsetSec` fixo de 1.0s).
 */
export function planNaturalMusicCuts(input: {
  analysis: MusicAnalysis
  masterDurationSec?: number
  captions?: MusicCaption[]
  acousticVocalRegions?: AcousticVocalEvidenceRegion[] | null
  samples?: Float32Array | null
  minCutSec?: number
  targetCutSec?: number | null
  maxCutSec?: number
  generationMarginSec?: number
}): PlannedCutSummary {
  const duration = roundTime(
    Math.max(0, input.masterDurationSec ?? 0, input.analysis.duration),
    3,
  )
  if (duration <= 0) {
    return {
      totalDuration: 0,
      masterDurationSec: 0,
      cuts: [],
      vocalCutCount: 0,
      instrumentalOrSupportCutCount: 0,
      coverageGapSec: 0,
    }
  }

  const minSec = Math.max(3, input.minCutSec ?? 5)
  const maxSec = Math.max(minSec + 1, input.maxCutSec ?? 12)
  const maxMargin = clampTime(input.generationMarginSec ?? 1.15, 0, 3)
  const captions = input.captions ?? []
  const acousticVocalRegions = input.acousticVocalRegions ?? []

  const effectiveAnalysis: MusicAnalysis =
    input.analysis.duration === duration
      ? input.analysis
      : { ...input.analysis, duration }

  const rawSegments = autoCutByVocals(effectiveAnalysis, {
    minSec,
    maxSec,
    targetSec: input.targetCutSec ?? null,
    captions,
    acousticVocalRegions,
    samples: input.samples ?? null,
  })

  const normalized =
    rawSegments.length > 0
      ? rawSegments.map((seg) => ({ ...seg }))
      : [{ id: 'cut-1', start: 0, end: duration, label: 'Trecho 1', source: 'auto' as const }]

  normalized[0]!.start = 0
  for (let i = 1; i < normalized.length; i += 1) {
    normalized[i]!.start = roundTime(normalized[i - 1]!.end, 3)
  }
  normalized[normalized.length - 1]!.end = duration

  const cuts: PlannedMusicCut[] = []
  let vocalCutCount = 0
  let instrumentalCount = 0

  for (let i = 0; i < normalized.length; i += 1) {
    const seg = normalized[i]!
    const editStart = roundTime(seg.start, 3)
    const editEnd = roundTime(Math.max(editStart + 0.05, seg.end), 3)
    const editDuration = roundTime(editEnd - editStart, 3)

    const overlappingCues = cuesOverlapping(captions, editStart, editEnd)
    const editorialCues = cuesStrictlyEditorial(captions, editStart, editEnd)
    const effectiveEditorialCues = editorialCues.length > 0 ? editorialCues : overlappingCues
    const editorialSet = new Set(effectiveEditorialCues)
    const editorialLyricExcerpt = effectiveEditorialCues.map((c) => c.text.trim()).join('\n')
    const lyricExcerpt = editorialLyricExcerpt

    // Avalia atividade vocal acústica independente neste corte — ausência de legenda não implica ausência de canto!
    let weightedAcousticVocal = 0
    let strongAcousticVocalSec = 0
    for (const vr of acousticVocalRegions) {
      const ov = Math.max(0, Math.min(editEnd, vr.endSec) - Math.max(editStart, vr.startSec))
      if (ov > 0) {
        weightedAcousticVocal += ov * vr.vocalScore
        if (vr.vocalScore >= 0.64) strongAcousticVocalSec += ov
      }
    }
    const acousticVocalScore = roundTime(
      Math.min(1, weightedAcousticVocal / Math.max(0.05, editDuration)),
      3,
    )
    const strongAcousticVocal = strongAcousticVocalSec / Math.max(0.05, editDuration) >= 0.42
    const markedVocal = /\bcanto\b/i.test(seg.label) || overlappingCues.length > 0 || strongAcousticVocal

    const silenceSec = effectiveAnalysis.silence.reduce((acc, s) => {
      return acc + Math.max(0, Math.min(editEnd, s.end) - Math.max(editStart, s.start))
    }, 0)
    const silenceRatio = silenceSec / Math.max(0.05, editDuration)

    let intervalClass: AiStudioIntervalClass = 'instrumental'
    if (markedVocal) {
      intervalClass = 'lead_vocal'
    } else if (silenceRatio >= 0.75) {
      intervalClass = 'silence_ambience'
    }

    const requiresLipSync = intervalClass === 'lead_vocal'
    const recommendedVideoEngine: PlannedCutRecommendedVideoEngine = requiresLipSync
      ? 'comfy_ltx_lipsync'
      : intervalClass === 'silence_ambience'
        ? 'google_flow_veo'
        : 'comfy_ltx_band'
    if (requiresLipSync) vocalCutCount += 1
    else instrumentalCount += 1

    const margins = computeDynamicCutMargins({
      editStart,
      editEnd,
      masterDuration: duration,
      maxMarginSec: maxMargin,
      requiresLipSync,
      captions,
      silences: effectiveAnalysis.silence,
      onsets: effectiveAnalysis.onsets,
    })

    const genStart = roundTime(Math.max(0, editStart - margins.appliedPreMarginSec), 3)
    const genEnd = roundTime(Math.min(duration, editEnd + margins.appliedPostMarginSec), 3)
    const genDuration = roundTime(genEnd - genStart, 3)
    const syncOffsetSec = roundTime(editStart - genStart, 3)
    const preMarginLyricBleed = cuesInGenerationMarginOnly(captions, genStart, editStart, editorialSet)
    const postMarginLyricBleed = cuesInGenerationMarginOnly(captions, editEnd, genEnd, editorialSet)
    const conf = seg.confidence ?? (overlappingCues.length > 0 ? 0.88 : 0.78)

    cuts.push({
      sceneNumber: i + 1,
      label:
        requiresLipSync && !/\bcanto\b/i.test(seg.label || '')
          ? `Trecho ${i + 1} · Canto`
          : seg.label || `Corte ${i + 1}`,
      intervalClass,
      requiresLipSync,
      recommendedVideoEngine,
      acousticVocalScore,
      editStart,
      editEnd,
      editDuration,
      editStartSec: editStart,
      editEndSec: editEnd,
      editDurationSec: editDuration,
      genStart,
      genEnd,
      genDuration,
      genStartSec: genStart,
      genEndSec: genEnd,
      genDurationSec: genDuration,
      availablePreMarginSec: margins.availablePreMarginSec,
      availablePostMarginSec: margins.availablePostMarginSec,
      appliedPreMarginSec: margins.appliedPreMarginSec,
      appliedPostMarginSec: margins.appliedPostMarginSec,
      syncOffsetSec,
      editorialLyricExcerpt,
      generationMarginLyrics: {
        preMarginWindowSec: [genStart, editStart],
        preMarginLyricBleed,
        postMarginWindowSec: [editEnd, genEnd],
        postMarginLyricBleed,
      },
      lyricExcerpt,
      confidence: conf,
      needsHumanReview: conf < 0.6,
      reason:
        seg.reason ??
        (requiresLipSync
          ? `Frase vocal com fronteira acústica natural (margem pre=${margins.appliedPreMarginSec}s, post=${margins.appliedPostMarginSec}s)`
          : `Intervalo instrumental / respiração apto para performance ou B-roll (margem pre=${margins.appliedPreMarginSec}s, post=${margins.appliedPostMarginSec}s)`),
    })
  }

  let covered = 0
  for (const c of cuts) covered += c.editDuration
  const coverageGapSec = roundTime(Math.abs(duration - covered), 3)

  return {
    totalDuration: duration,
    masterDurationSec: duration,
    cuts,
    vocalCutCount,
    instrumentalOrSupportCutCount: instrumentalCount,
    coverageGapSec,
  }
}
