import type {
  MusicAnalysis,
  MusicCaption,
  MusicSegmentSubEvent,
  MusicSegmentTimingSpec,
} from '../musicAnalysis'
import {
  autoCutByVocals,
  isConfirmedIndependentVocalRegion,
  type AcousticVocalEvidenceRegion,
  type VocalStructuralHint,
} from '../audio/vocalAutoCut'
import { clampTime, roundTime } from '../audio/time'
import type { AlignedLyricLine } from './lyricAlignment'
import type { MusicalAiInterpretationOutput } from './musicInterpretation'
import type { AiStudioIntervalClass } from './types'

export type PlannedCutRecommendedVideoEngine =
  | 'comfy_ltx_lipsync'
  | 'comfy_ltx_band'
  | 'google_flow_veo'

export interface PlannedMusicCut {
  sceneNumber: number
  label: string
  /** Nome da seção musical correspondente (ex.: "Fala de acolhimento", "Verso 1", "Interlúdio"). */
  section?: string
  intervalClass: AiStudioIntervalClass
  /** Indica elegibilidade potencial para LipSync (NÃO equivale a decisão definitiva de geração, que ocorre em P05). */
  requiresLipSync: boolean
  /** Motor de vídeo sugerido preliminarmente (decisão cinematográfica final de geração ocorre em P05). */
  recommendedVideoEngine?: PlannedCutRecommendedVideoEngine
  /** Evidência acústica vocal independente medida neste intervalo (0..1). */
  acousticVocalScore?: number
  /** Classificação escolhida no editor de música, quando houver: manda sobre a análise automática. */
  editorChoice?: import('../musicAnalysis').MusicStructureChoice
  editorSubtype?: string
  /** Fronteira exata na timeline principal (soma cobre [0, masterDurationSec] sem lacunas). */
  editStart: number
  editEnd: number
  editDuration: number
  editStartSec: number
  editEndSec: number
  editDurationSec: number
  /** Fronteira expandida para geração no ComfyUI LTX (limitada aos limites acústicos reais e ao teto do workflow). */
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
  /** Evidência objetiva que fundamentou a classificação temporal deste trecho. */
  classificationEvidence?: string
  /** Marca explícita de que os cortes da P03 são preliminares (P05 decide cobertura cinematográfica). */
  preliminaryPendingP05?: boolean
  /** Sub-eventos internos preservados quando um intervalo contínuo mistura atuação/pausa/região DSP ambígua. */
  subEvents?: MusicSegmentSubEvent[]
  /** Separação explícita dos 4 conceitos temporais (intervalo musical, áudio preparado, vídeo LTX, uso na timeline). */
  timingSpec?: MusicSegmentTimingSpec
  reason: string
}

export interface PlannedCutSummary {
  totalDuration: number
  masterDurationSec: number
  cuts: PlannedMusicCut[]
  vocalCutCount: number
  spokenCutCount?: number
  instrumentalOrSupportCutCount: number
  uncertainOrReviewCount?: number
  coverageGapSec: number
  preliminaryPendingP05?: boolean
  workflowCapacitySummary?: {
    fps: number
    paddingSec: number
    catalogMaxSec: number | null
    maxInjectedDurationSecObserved: number
    allWithinCatalogLimit: boolean
  }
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

function isSpokenTag(tag: string | null | undefined): boolean {
  if (!tag) return false
  return /\b(spoken|falad[oa]|fala|narra[çc][ãa]o|declama[çc][ãa]o|speech|monologue)\b/i.test(tag)
}

function buildStructuralHints(input: {
  alignedLines?: AlignedLyricLine[] | null
  interpretationSections?: MusicalAiInterpretationOutput['sections'] | null
}): VocalStructuralHint[] {
  const hints: VocalStructuralHint[] = []
  if (input.interpretationSections && input.interpretationSections.length > 0) {
    for (const sec of input.interpretationSections) {
      if (!Number.isFinite(sec.startSec) || !Number.isFinite(sec.endSec) || sec.endSec <= sec.startSec) {
        continue
      }
      let kind: VocalStructuralHint['kind'] = 'sung'
      if (sec.sectionType === 'spoken_word' || sec.vocalRole === 'fala' || isSpokenTag(sec.name)) {
        kind = 'spoken'
      } else if (sec.sectionType === 'intro') {
        kind = 'intro'
      } else if (sec.sectionType === 'transition') {
        kind = 'transition'
      } else if (sec.sectionType === 'instrumental_break') {
        kind = 'instrumental'
      } else if (sec.sectionType === 'outro' && (sec.vocalRole === 'banda' || sec.vocalRole === 'pausa')) {
        kind = 'outro'
      }
      hints.push({
        startSec: sec.startSec,
        endSec: sec.endSec,
        kind,
        sectionName: sec.name,
        vocalRole: sec.vocalRole,
      })
    }
    return hints
  }

  // Fallback estrutural direto da letra oficial alinhada (funciona mesmo sem interpretação IA)
  const matched = (input.alignedLines ?? [])
    .filter((l) => l.start != null && l.end != null && l.end > l.start)
    .sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
  for (const line of matched) {
    const spoken =
      isSpokenTag(line.sectionTag) || (line.deliveryTags ?? []).some((t) => isSpokenTag(t))
    const sectionName = line.sectionTag?.trim() || (spoken ? 'Fala' : 'Canto')
    const kind: VocalStructuralHint['kind'] = spoken ? 'spoken' : 'sung'
    const prev = hints[hints.length - 1]
    if (
      prev &&
      prev.kind === kind &&
      prev.sectionName === sectionName &&
      (line.start ?? 0) - prev.endSec <= 3.2
    ) {
      prev.endSec = Math.max(prev.endSec, line.end ?? prev.endSec)
    } else {
      hints.push({
        startSec: line.start!,
        endSec: line.end!,
        kind,
        sectionName,
        vocalRole: spoken ? 'fala' : 'cantor',
      })
    }
  }
  return hints
}

function findDominantHint(
  hints: VocalStructuralHint[],
  start: number,
  end: number,
): VocalStructuralHint | null {
  let bestOv = 0
  let best: VocalStructuralHint | null = null
  for (const h of hints) {
    const ov = Math.max(0, Math.min(end, h.endSec) - Math.max(start, h.startSec))
    if (ov > bestOv) {
      bestOv = ov
      best = h
    }
  }
  return bestOv >= Math.min(0.4, (end - start) * 0.25) ? best : null
}

function classLabelPt(cls: AiStudioIntervalClass): string {
  switch (cls) {
    case 'lead_vocal':
      return 'Canto'
    case 'spoken':
      return 'Fala'
    case 'choir':
      return 'Harmonia / Coral'
    case 'vocalization':
      return 'Vocalização'
    case 'mixed':
      return 'Fala + Canto'
    case 'transition':
      return 'Transição'
    case 'pause':
      return 'Pausa'
    case 'breath':
      return 'Respiração'
    case 'silence_ambience':
      return 'Silêncio'
    case 'uncertain':
      return 'Incerto · Revisar'
    case 'instrumental':
    default:
      return 'Instrumental'
  }
}

/**
 * Planeja cortes musicais naturais (Seção 05 do Documento Mestre + P03):
 * - Usa `masterDurationSec` (quando fornecido) como referência temporal soberana, impedindo truncamento por preview.
 * - Cobre [0, masterDurationSec] sem lacunas nem sobreposições na janela editorial.
 * - Distingue fala, canto, harmonias, vocalizações, instrumental, pausas, transições e regiões incertas (BUG-P03-01 / BUG-P03-02).
 * - Nunca promove regiões DSP ambíguas sem letra para canto confirmado; marca revisão humana quando inconclusivo.
 * - Respeita limites declarados de workflow LTX (incluindo handles + padding + regra `8n + 1`).
 */
export function planNaturalMusicCuts(input: {
  analysis: MusicAnalysis
  masterDurationSec?: number
  captions?: MusicCaption[]
  alignedLines?: AlignedLyricLine[] | null
  interpretationSections?: MusicalAiInterpretationOutput['sections'] | null
  acousticVocalRegions?: AcousticVocalEvidenceRegion[] | null
  samples?: Float32Array | null
  minCutSec?: number
  targetCutSec?: number | null
  maxCutSec?: number
  generationMarginSec?: number
  cutDurationMode?: 'intelligent' | 'custom'
  workflowFps?: number
  workflowPaddingSec?: number
  workflowCatalogMaxSec?: number | null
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
      spokenCutCount: 0,
      instrumentalOrSupportCutCount: 0,
      uncertainOrReviewCount: 0,
      coverageGapSec: 0,
      preliminaryPendingP05: true,
    }
  }

  const minSec = Math.max(3, input.minCutSec ?? 5)
  const requestedMaxSec = Math.max(minSec + 1, input.maxCutSec ?? 12)
  const maxMargin = clampTime(input.generationMarginSec ?? 1.15, 0, 3)
  const workflowFps = Math.max(12, Math.round(input.workflowFps ?? 24))
  const workflowPaddingSec = Math.max(0, Math.floor(input.workflowPaddingSec ?? 1))
  const catalogMaxSec =
    typeof input.workflowCatalogMaxSec === 'number' &&
    Number.isFinite(input.workflowCatalogMaxSec) &&
    input.workflowCatalogMaxSec > 0
      ? input.workflowCatalogMaxSec
      : null

  // No modo inteligente, reserva folga para os handles acústicos + padding (+1s) do LTX-2.3
  // para que `floor(genDuration) + padding <= catalogMaxSec` (ex.: <= 24s / 577 frames no HQ-A).
  const isCustomMode = input.cutDurationMode === 'custom'
  const packMaxSec =
    catalogMaxSec != null
      ? isCustomMode
        ? Math.min(requestedMaxSec, catalogMaxSec)
        : Math.min(requestedMaxSec, Math.max(minSec + 1, catalogMaxSec - Math.min(2, maxMargin * 2)))
      : requestedMaxSec

  const captions = input.captions ?? []
  const acousticVocalRegions = input.acousticVocalRegions ?? []
  const structuralHints = buildStructuralHints({
    alignedLines: input.alignedLines,
    interpretationSections: input.interpretationSections,
  })

  const effectiveAnalysis: MusicAnalysis =
    input.analysis.duration === duration
      ? input.analysis
      : { ...input.analysis, duration }

  const rawSegments = autoCutByVocals(effectiveAnalysis, {
    minSec,
    maxSec: packMaxSec,
    targetSec: input.targetCutSec ?? null,
    captions,
    acousticVocalRegions,
    structuralHints: structuralHints.length > 0 ? structuralHints : null,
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
  let spokenCutCount = 0
  let instrumentalCount = 0
  let uncertainOrReviewCount = 0
  let maxInjectedObserved = 0
  let allWithinCatalogLimit = true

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

    const dominantHint = findDominantHint(structuralHints, editStart, editEnd)
    const sectionName = seg.section || dominantHint?.sectionName || undefined

    // Separa explicitamente evidência vocal acústica CONFIRMADA (Demucs não ambíguo) vs AMBÍGUA (DSP estéreo).
    let weightedAcousticVocal = 0
    let confirmedAcousticVocalSec = 0
    let ambiguousDspVocalSec = 0
    let confirmedChoirSec = 0
    const ambiguousSpans: Array<{ start: number; end: number; score: number }> = []

    for (const vr of acousticVocalRegions) {
      const ovStart = Math.max(editStart, vr.startSec)
      const ovEnd = Math.min(editEnd, vr.endSec)
      const ov = Math.max(0, ovEnd - ovStart)
      if (ov <= 0) continue
      weightedAcousticVocal += ov * vr.vocalScore
      if (isConfirmedIndependentVocalRegion(vr)) {
        confirmedAcousticVocalSec += ov
        if ((vr.choirScore ?? 0) >= 0.6) confirmedChoirSec += ov
      } else if (vr.vocalScore >= 0.62) {
        ambiguousDspVocalSec += ov
        if (ov >= 1.2) {
          ambiguousSpans.push({
            start: roundTime(ovStart, 2),
            end: roundTime(ovEnd, 2),
            score: roundTime(vr.vocalScore, 2),
          })
        }
      }
    }

    const acousticVocalScore = roundTime(
      Math.min(1, weightedAcousticVocal / Math.max(0.05, editDuration)),
      3,
    )
    const hasConfirmedIndependentVocal =
      confirmedAcousticVocalSec / Math.max(0.05, editDuration) >= 0.42
    const ambiguousDspRatio = ambiguousDspVocalSec / Math.max(0.05, editDuration)

    // Detecta presença simultânea de fala e canto quando houver linhas alinhadas ou hints cobrindo este corte
    const spokenHintOverlapSec = structuralHints
      .filter((h) => h.kind === 'spoken')
      .reduce((acc, h) => acc + Math.max(0, Math.min(editEnd, h.endSec) - Math.max(editStart, h.startSec)), 0)
    const sungHintOverlapSec = structuralHints
      .filter((h) => h.kind === 'sung')
      .reduce((acc, h) => acc + Math.max(0, Math.min(editEnd, h.endSec) - Math.max(editStart, h.startSec)), 0)

    const hasAlignedSpeechOrSinging = overlappingCues.length > 0
    const hasSpoken =
      hasAlignedSpeechOrSinging &&
      (spokenHintOverlapSec >= 1.0 || /\bfala\b/i.test(seg.label || '') || dominantHint?.kind === 'spoken')
    const hasSung =
      (hasAlignedSpeechOrSinging &&
        (sungHintOverlapSec >= 1.0 || (!hasSpoken && !/\bfala\b/i.test(seg.label || '')))) ||
      hasConfirmedIndependentVocal

    const silenceSec = effectiveAnalysis.silence.reduce((acc, s) => {
      return acc + Math.max(0, Math.min(editEnd, s.end) - Math.max(editStart, s.start))
    }, 0)
    const silenceRatio = silenceSec / Math.max(0.05, editDuration)

    let intervalClass: AiStudioIntervalClass = 'instrumental'
    let needsHumanReview = false
    let classificationEvidence = ''
    let reason = ''
    const subEvents: MusicSegmentSubEvent[] = []

    if (hasSpoken && hasSung) {
      intervalClass = 'mixed'
      classificationEvidence = `Fala (${roundTime(spokenHintOverlapSec, 1)}s) e canto (${roundTime(sungHintOverlapSec, 1)}s) alinhados na mesma janela contínua.`
      reason = 'Performance contínua contendo fala e canto — sub-eventos preservados para direção e prompts.'
      for (const h of structuralHints) {
        const s = Math.max(editStart, h.startSec)
        const e = Math.min(editEnd, h.endSec)
        if (e - s >= 0.5) {
          subEvents.push({
            start: roundTime(s, 2),
            end: roundTime(e, 2),
            classification: h.kind === 'spoken' ? 'spoken' : h.kind === 'sung' ? 'lead_vocal' : h.kind,
            label: h.sectionName || (h.kind === 'spoken' ? 'Fala' : 'Canto'),
            evidence: 'Fronteira alinhada por letra e estrutura musical',
          })
        }
      }
    } else if (hasSpoken) {
      intervalClass = 'spoken'
      classificationEvidence = `${effectiveEditorialCues.length} frase(s) falada(s) alinhada(s) (${sectionName || 'Spoken Word'}).`
      reason = 'Trecho falado (Spoken Word) — distinto de canto para direção de atuação, câmera e LipSync.'
    } else if (hasAlignedSpeechOrSinging) {
      intervalClass = 'lead_vocal'
      classificationEvidence = `${effectiveEditorialCues.length} verso(s) cantado(s) alinhado(s)${sectionName ? ` (${sectionName})` : ''}.`
      reason =
        seg.reason && !/sem canto/i.test(seg.reason)
          ? seg.reason
          : 'Frase vocal cantada com fronteira acústica natural.'
    } else if (hasConfirmedIndependentVocal) {
      if (confirmedChoirSec / Math.max(0.05, editDuration) >= 0.45) {
        intervalClass = 'choir'
        classificationEvidence = 'Atividade coral/harmonia confirmada em stem neural sem letra principal.'
        reason = 'Harmonias vocais / coral sem texto principal — candidato a plano de conjunto/banda.'
      } else {
        intervalClass = 'vocalization'
        classificationEvidence = 'Vocalização sem letra confirmada em separação neural.'
        reason = 'Vocalização/melisma sem letra alinhada — verificar enquadramento na revisão.'
      }
      needsHumanReview = true
    } else if (silenceRatio >= 0.75) {
      intervalClass = 'silence_ambience'
      classificationEvidence = `${Math.round(silenceRatio * 100)}% do intervalo abaixo do limiar de silêncio.`
      reason = 'Silêncio / ambiência de sala.'
    } else if (ambiguousDspRatio >= 0.68 && !dominantHint) {
      // Região DSP ambígua sem confirmação estrutural instrumental -> classificada como incerta (jamais canto!)
      intervalClass = 'uncertain'
      needsHumanReview = true
      classificationEvidence = `Sem letra alinhada; DSP detectou energia vocal ambígua em ${Math.round(ambiguousDspRatio * 100)}% do trecho (score médio ${acousticVocalScore}) sem confirmação estrutural.`
      reason =
        'Região incerta (heurística DSP ambígua sem letra alinhada) — requer escuta humana antes de decidir LipSync ou banda.'
    } else if (dominantHint?.kind === 'transition') {
      intervalClass = 'transition'
      classificationEvidence = `Intervalo sem letra alinhada (${editDuration.toFixed(2)}s) identificado como transição (${dominantHint.sectionName || 'Transição'}).`
      reason = 'Transição instrumental entre blocos vocais/falados (P05 decide banda, plateia ou B-roll).'
    } else if (editDuration <= 1.4 && i > 0 && i < normalized.length - 1) {
      intervalClass = 'breath'
      classificationEvidence = `Respiro curto (${editDuration.toFixed(2)}s) entre frases.`
      reason = 'Respiração / pausa curta entre frases.'
    } else if (editDuration <= 2.5 && silenceRatio >= 0.25) {
      intervalClass = 'pause'
      classificationEvidence = `Pausa musical (${editDuration.toFixed(2)}s) sem letra alinhada.`
      reason = 'Pausa dramática / respiro musical.'
    } else {
      intervalClass = 'instrumental'
      // Só sinaliza revisão humana quando a energia DSP ambígua ocupa parcela relevante do trecho
      // (evita falso positivo em breves ataques de metais/cordas de 1–2s dentro de transições instrumentais).
      const hasAmbiguousSubSpan = ambiguousDspVocalSec >= 3.0 && ambiguousDspRatio >= 0.22
      if (hasAmbiguousSubSpan) {
        needsHumanReview = true
        for (const sp of ambiguousSpans) {
          subEvents.push({
            start: sp.start,
            end: sp.end,
            classification: 'uncertain',
            label: 'Energia vocal DSP ambígua (revisar)',
            evidence: `DSP estéreo sem Demucs reportou vocalScore=${sp.score} com ambiguous=true e 0 palavras transcritas`,
          })
        }
        classificationEvidence = `Sem letra alinhada${sectionName ? ` (${sectionName})` : ''}; porém o DSP estéreo sinalizou energia vocal ambígua em ${roundTime(ambiguousDspVocalSec, 1)}s (possível solo instrumental centralizado ou vocalização/backing).`
        reason =
          'Intervalo instrumental preliminar com subtrecho DSP ambíguo — requer escuta humana na P03 para confirmar ausência de vocalizações.'
      } else {
        classificationEvidence = `Sem letra alinhada (${editDuration.toFixed(2)}s${sectionName ? `, ${sectionName}` : ''}); sem atividade vocal confirmada.`
        reason =
          dominantHint?.kind === 'intro'
            ? 'Abertura instrumental (P05 decide imagem de palco, banda ou B-roll).'
            : dominantHint?.kind === 'outro'
              ? 'Coda / encerramento após última linha vocal (conferir energia final em escuta real).'
              : 'Performance instrumental / apoio musical (P05 decide cobertura).'
      }
      // Se é coda de encerramento após última fala/verso com duração longa (>= 8s), sinaliza revisão auditiva
      if (dominantHint?.kind === 'outro' && editDuration >= 8) {
        needsHumanReview = true
      }
    }

    const requiresLipSync =
      intervalClass === 'lead_vocal' ||
      intervalClass === 'spoken' ||
      intervalClass === 'mixed'

    const recommendedVideoEngine: PlannedCutRecommendedVideoEngine = requiresLipSync
      ? 'comfy_ltx_lipsync'
      : intervalClass === 'silence_ambience' || intervalClass === 'pause' || intervalClass === 'breath'
        ? 'google_flow_veo'
        : 'comfy_ltx_band'

    if (intervalClass === 'spoken') spokenCutCount += 1
    else if (requiresLipSync) vocalCutCount += 1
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

    // Proteção de limite de workflow (Seção 7): garante que handles não empurrem `floor(genDuration) + padding`
    // para além do teto declarado do workflow LTX (ex.: 24s / 577 frames no HQ-A, 30s / 721 frames no Original).
    let appliedPre = margins.appliedPreMarginSec
    let appliedPost = margins.appliedPostMarginSec
    if (catalogMaxSec != null) {
      // Maior genDuration que mantém `Math.floor(genDuration) + workflowPaddingSec <= catalogMaxSec`
      const maxGenAllowed = Math.max(0.1, catalogMaxSec - workflowPaddingSec + 0.95)
      const currentGen = editDuration + appliedPre + appliedPost
      if (currentGen > maxGenAllowed) {
        const allowedMarginsTotal = Math.max(0, roundTime(maxGenAllowed - editDuration, 3))
        const sumMargins = appliedPre + appliedPost
        if (sumMargins > 0) {
          const ratio = allowedMarginsTotal / sumMargins
          appliedPre = roundTime(appliedPre * ratio, 3)
          appliedPost = roundTime(Math.max(0, allowedMarginsTotal - appliedPre), 3)
        } else {
          appliedPre = 0
          appliedPost = 0
        }
      }
    }

    const genStart = roundTime(Math.max(0, editStart - appliedPre), 3)
    const genEnd = roundTime(Math.min(duration, editEnd + appliedPost), 3)
    const genDuration = roundTime(genEnd - genStart, 3)
    const syncOffsetSec = roundTime(editStart - genStart, 3)
    const preMarginLyricBleed = cuesInGenerationMarginOnly(captions, genStart, editStart, editorialSet)
    const postMarginLyricBleed = cuesInGenerationMarginOnly(captions, editEnd, genEnd, editorialSet)

    const workflowInjectedDurationSec = Math.max(1, Math.floor(genDuration) + workflowPaddingSec)
    const workflowComputedFrames = workflowInjectedDurationSec * workflowFps + 1
    const workflowSatisfies8nPlus1 = (workflowComputedFrames - 1) % 8 === 0
    const workflowRawVideoDurationSec = roundTime(workflowComputedFrames / workflowFps, 3)
    const withinWorkflowCatalogLimit =
      catalogMaxSec == null ? true : workflowInjectedDurationSec <= catalogMaxSec
    if (workflowInjectedDurationSec > maxInjectedObserved) {
      maxInjectedObserved = workflowInjectedDurationSec
    }
    if (!withinWorkflowCatalogLimit) {
      allWithinCatalogLimit = false
      needsHumanReview = true
    }

    const conf =
      intervalClass === 'uncertain'
        ? 0.45
        : needsHumanReview
          ? Math.min(seg.confidence ?? 0.68, 0.68)
          : (seg.confidence ?? (overlappingCues.length > 0 ? 0.88 : 0.78))
    if (needsHumanReview || conf < 0.6) {
      needsHumanReview = true
      uncertainOrReviewCount += 1
    }

    const classPt = classLabelPt(intervalClass)
    const label = sectionName
      ? `Trecho ${i + 1} · ${classPt} (${sectionName})`
      : `Trecho ${i + 1} · ${classPt}`

    const timingSpec: MusicSegmentTimingSpec = {
      editStartSec: editStart,
      editEndSec: editEnd,
      editDurationSec: editDuration,
      genStartSec: genStart,
      genEndSec: genEnd,
      genDurationSec: genDuration,
      syncOffsetSec,
      workflowInjectedDurationSec,
      workflowFps,
      workflowComputedFrames,
      workflowSatisfies8nPlus1,
      workflowRawVideoDurationSec,
      workflowCatalogMaxSec: catalogMaxSec,
      withinWorkflowCatalogLimit,
      timelineUsageNote:
        editDuration >= 12
          ? `Take de ${editDuration.toFixed(1)}s pode fornecer múltiplos planos menores na timeline usando syncOffsetSec=${syncOffsetSec.toFixed(2)}s sem perder sincronismo.`
          : 'Intervalo preliminar — P05 decide se gera LipSync, banda ou B-roll editorial.',
    }

    cuts.push({
      sceneNumber: i + 1,
      label,
      ...(sectionName ? { section: sectionName } : {}),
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
      appliedPreMarginSec: appliedPre,
      appliedPostMarginSec: appliedPost,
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
      needsHumanReview,
      classificationEvidence,
      preliminaryPendingP05: true,
      ...(subEvents.length > 0 ? { subEvents } : {}),
      timingSpec,
      reason,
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
    spokenCutCount,
    instrumentalOrSupportCutCount: instrumentalCount,
    uncertainOrReviewCount,
    coverageGapSec,
    preliminaryPendingP05: true,
    workflowCapacitySummary: {
      fps: workflowFps,
      paddingSec: workflowPaddingSec,
      catalogMaxSec,
      maxInjectedDurationSecObserved: maxInjectedObserved,
      allWithinCatalogLimit,
    },
  }
}
