import type { MusicAnalysis, MusicCaption, MusicSegment } from '../musicAnalysis'
import { enrichAudioAnalysis } from '../shorts/audioFeatures'
import { makeSegment } from './audioCutService'
import { clampTime, roundTime } from './time'

export type VocalRegionKind = 'vocal' | 'spoken' | 'instrumental' | 'uncertain'

export interface VocalRegion {
  start: number
  end: number
  kind: VocalRegionKind
  sectionName?: string
  hasAmbiguousDspOverlap?: boolean
}

export interface AcousticVocalEvidenceRegion {
  startSec: number
  endSec: number
  vocalScore: number
  bandScore?: number
  choirScore?: number
  subtype?: string
  hasWordlessVocal?: boolean
  /** Quando true (ex.: heurística DSP estéreo sem Demucs neural), NUNCA promover automaticamente para canto confirmado. */
  ambiguous?: boolean
  /** Origem da separação ('demucs_stems' | 'stereo_spectral_dsp' | 'mono_spectral_dsp'). */
  stemSeparationMode?: string
  probableInstrument?: string | null
}

export interface VocalStructuralHint {
  startSec: number
  endSec: number
  kind: 'spoken' | 'sung' | 'instrumental' | 'transition' | 'outro' | 'intro'
  sectionName?: string
  vocalRole?: string
}

export interface VocalAutoCutOptions {
  minSec: number
  maxSec: number
  /** Duração-alvo opcional definida pelo usuário no modo personalizado (em segundos). */
  targetSec?: number | null
  captions?: MusicCaption[] | null
  samples?: Float32Array | null
  /** Atividade vocal acústica independente (Demucs/DSP). Regiões ambíguas DSP nunca viram canto confirmado. */
  acousticVocalRegions?: AcousticVocalEvidenceRegion[] | null
  /** Dicas estruturais (marcadores de letra oficial e/ou seções da interpretação da IA) para distinguir fala, canto e transições. */
  structuralHints?: VocalStructuralHint[] | null
}

const DEFAULT_MIN = 12
const DEFAULT_MAX = 25
const CAPTION_MERGE_GAP = 0.55
const HEURISTIC_MERGE_GAP = 0.35

export function normalizeVocalCutBounds(minSec: number, maxSec: number): { minSec: number; maxSec: number } {
  const min = clampTime(Number(minSec) || DEFAULT_MIN, 3, 180)
  const max = clampTime(Number(maxSec) || DEFAULT_MAX, min + 1, 240)
  return { minSec: roundTime(min, 1), maxSec: roundTime(max, 1) }
}

/** Une cues consecutivos da legenda em blocos de canto. */
export function vocalRegionsFromCaptions(
  captions: MusicCaption[],
  duration: number,
  mergeGap = CAPTION_MERGE_GAP,
): VocalRegion[] {
  const cues = [...captions]
    .filter((cue) => cue.text.trim() && cue.end > cue.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)
  if (cues.length === 0) return []

  const vocals: Array<{ start: number; end: number }> = [{ start: cues[0].start, end: cues[0].end }]
  for (let i = 1; i < cues.length; i += 1) {
    const cue = cues[i]
    const prev = vocals[vocals.length - 1]
    if (cue.start - prev.end <= mergeGap) {
      prev.end = Math.max(prev.end, cue.end)
    } else {
      vocals.push({ start: cue.start, end: cue.end })
    }
  }

  return interleaveKinds(
    vocals.map((region) => ({
      start: roundTime(clampTime(region.start, 0, duration)),
      end: roundTime(clampTime(region.end, 0, duration)),
    })),
    duration,
  )
}

/**
 * Estima canto vs instrumental por energia + taxa de cruzamento zero.
 * Vocais tendem a ter ZCR mais alto com energia audível; trechos só instrumentais
 * costumam ter energia com ZCR mais baixo/estável.
 */
export function vocalRegionsFromAnalysis(
  analysis: MusicAnalysis,
  samples?: Float32Array | null,
): VocalRegion[] {
  const enriched = enrichAudioAnalysis(analysis, samples)
  const energy = enriched.energy
  const zcr = enriched.zeroCrossing
  if (energy.length === 0) {
    return [{ start: 0, end: roundTime(analysis.duration), kind: 'instrumental' }]
  }

  const sortedE = [...energy].sort((a, b) => a - b)
  const sortedZ = [...zcr].sort((a, b) => a - b)
  const silenceFloor = Math.max(0.008, percentile(sortedE, 0.12) * 1.7)
  const eMid = percentile(sortedE, 0.45)
  const zVocal = percentile(sortedZ, 0.58)
  const frame = analysis.frameDuration || 0.046

  const flags: boolean[] = energy.map((e, i) => {
    if (e <= silenceFloor) return false
    const z = zcr[i] ?? 0
    const prev = energy[i - 1] ?? e
    const rising = e > prev
    // Canto: energia audível + ZCR elevado, ou entrada após trecho mais quieto.
    return z >= zVocal * 0.92 && e >= eMid * 0.72 && (z >= zVocal || rising)
  })

  // Suaviza flutuações curtas.
  const smoothed = flags.map((value, i) => {
    let votes = 0
    for (let k = i - 2; k <= i + 2; k += 1) {
      if (k >= 0 && k < flags.length && flags[k]) votes += 1
    }
    return votes >= 3 ? true : votes <= 1 ? false : value
  })

  const raw: Array<{ start: number; end: number; vocal: boolean }> = []
  let cursor = 0
  let current = smoothed[0] ?? false
  for (let i = 1; i <= smoothed.length; i += 1) {
    const next = i < smoothed.length ? smoothed[i] : null
    if (next === current) continue
    raw.push({
      start: roundTime(cursor * frame),
      end: roundTime(Math.min(analysis.duration, i * frame)),
      vocal: current,
    })
    cursor = i
    current = next ?? current
  }

  const merged = mergeAdjacentSameKind(
    raw
      .filter((region) => region.end - region.start >= 0.12)
      .map((region) => ({
        start: region.start,
        end: region.end,
        kind: (region.vocal ? 'vocal' : 'instrumental') as VocalRegionKind,
      })),
    HEURISTIC_MERGE_GAP,
  )

  if (merged.length === 0) {
    return [{ start: 0, end: roundTime(analysis.duration), kind: 'instrumental' }]
  }
  return fillCoverage(merged, analysis.duration)
}

function interleaveKinds(
  vocals: Array<{ start: number; end: number }>,
  duration: number,
): VocalRegion[] {
  const regions: VocalRegion[] = []
  let cursor = 0
  for (const vocal of vocals) {
    if (vocal.start - cursor >= 0.18) {
      regions.push({ start: roundTime(cursor), end: roundTime(vocal.start), kind: 'instrumental' })
    }
    if (vocal.end - vocal.start >= 0.12) {
      regions.push({ start: roundTime(vocal.start), end: roundTime(vocal.end), kind: 'vocal' })
    }
    cursor = Math.max(cursor, vocal.end)
  }
  if (duration - cursor >= 0.18) {
    regions.push({ start: roundTime(cursor), end: roundTime(duration), kind: 'instrumental' })
  }
  return fillCoverage(regions, duration)
}

function fillCoverage(regions: VocalRegion[], duration: number): VocalRegion[] {
  if (regions.length === 0) return [{ start: 0, end: roundTime(duration), kind: 'instrumental' }]
  const next = sortRegions(regions).map((region) => ({ ...region }))
  if (next[0].start > 0.05) {
    next.unshift({ start: 0, end: next[0].start, kind: oppositeKind(next[0].kind) })
  } else {
    next[0].start = 0
  }
  for (let i = 1; i < next.length; i += 1) {
    if (next[i].start > next[i - 1].end + 0.05) {
      next.splice(i, 0, {
        start: next[i - 1].end,
        end: next[i].start,
        kind: oppositeKind(next[i - 1].kind),
      })
      i += 1
    } else {
      next[i].start = next[i - 1].end
    }
  }
  next[next.length - 1].end = roundTime(duration)
  return mergeAdjacentSameKind(next, 0.08)
}

function oppositeKind(kind: VocalRegionKind): VocalRegionKind {
  return kind === 'vocal' || kind === 'spoken' ? 'instrumental' : 'vocal'
}

function sortRegions(regions: VocalRegion[]): VocalRegion[] {
  return [...regions].sort((a, b) => a.start - b.start || a.end - b.end)
}

function mergeAdjacentSameKind(regions: VocalRegion[], maxGap: number): VocalRegion[] {
  if (regions.length === 0) return []
  const sorted = sortRegions(regions)
  const out: VocalRegion[] = [{ ...sorted[0] }]
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = out[out.length - 1]
    const curr = sorted[i]
    if (curr.kind === prev.kind && curr.start - prev.end <= maxGap) {
      prev.end = Math.max(prev.end, curr.end)
    } else {
      out.push({ ...curr })
    }
  }
  return out
}

function percentile(sorted: number[], p: number) {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))
  return sorted[idx]
}

/** Alvos irregulares dentro de [min, max] — evita fatias iguais em sequência. */
export function irregularTargetLength(index: number, minSec: number, maxSec: number): number {
  const span = Math.max(0.5, maxSec - minSec)
  // Fases distintas: ~42%, ~68%, ~85% do intervalo, depois repete.
  const phases = [0.42, 0.68, 0.85, 0.55, 0.78]
  const phase = phases[index % phases.length]
  // Pequena variação por índice para não repetir o mesmo tamanho relativo.
  const wobble = ((index * 17) % 9) / 100
  return roundTime(minSec + span * Math.min(0.95, phase + wobble), 2)
}

function collectBoundaries(analysis: MusicAnalysis, captions: MusicCaption[] | null | undefined): number[] {
  const points = new Set<number>()
  for (const onset of analysis.onsets) points.add(roundTime(onset))
  for (const gap of analysis.silence) {
    points.add(roundTime(gap.start))
    points.add(roundTime(gap.end))
  }
  for (const cue of captions ?? []) {
    if (cue.text.trim()) {
      points.add(roundTime(cue.start))
      points.add(roundTime(cue.end))
    }
  }
  return [...points].sort((a, b) => a - b)
}

function bestBoundary(
  ideal: number,
  lo: number,
  hi: number,
  boundaries: number[],
  captions?: MusicCaption[] | null,
): number {
  const isInsideSungCue = (pt: number): boolean => {
    if (!captions || captions.length === 0) return false
    for (const c of captions) {
      if (pt > c.start + 0.15 && pt < c.end - 0.15) return true
    }
    return false
  }

  let bestClean = ideal
  let bestCleanDist = Number.POSITIVE_INFINITY
  let bestAny = ideal
  let bestAnyDist = Number.POSITIVE_INFINITY
  for (const point of boundaries) {
    if (point < lo || point > hi) continue
    const dist = Math.abs(point - ideal)
    if (dist < bestAnyDist) {
      bestAny = point
      bestAnyDist = dist
    }
    if (!isInsideSungCue(point) && dist < bestCleanDist) {
      bestClean = point
      bestCleanDist = dist
    }
  }
  if (bestCleanDist < Number.POSITIVE_INFINITY) return roundTime(bestClean)
  if (bestAnyDist < Number.POSITIVE_INFINITY) return roundTime(bestAny)
  return roundTime(clampTime(ideal, lo, hi))
}

function regionMeta(kind: VocalRegionKind, split: boolean) {
  if (kind === 'spoken') {
    return {
      kindLabel: 'Fala' as const,
      reason: split
        ? 'Parte de um bloco falado (duração ajustada às fronteiras naturais)'
        : 'Trecho falado identificado na estrutura da letra e no áudio',
      confidence: split ? 0.84 : 0.88,
    }
  }
  if (kind === 'vocal') {
    return {
      kindLabel: 'Canto' as const,
      reason: split
        ? 'Parte de um bloco de canto (duração ajustada às frases musicais)'
        : 'Trecho com canto detectado',
      confidence: split ? 0.82 : 0.86,
    }
  }
  if (kind === 'uncertain') {
    return {
      kindLabel: 'Incerto' as const,
      reason: 'Região acústica ambígua sem letra alinhada — requer revisão auditiva humana',
      confidence: 0.45,
    }
  }
  return {
    kindLabel: 'Instrumental' as const,
    reason: split
      ? 'Parte de um bloco instrumental (duração ajustada à música)'
      : 'Trecho sem canto confirmado (instrumental/transição/pausa)',
    confidence: split ? 0.8 : 0.78,
  }
}

type PackedKindLabel = 'Canto' | 'Fala' | 'Instrumental' | 'Incerto'

function packRegion(
  region: VocalRegion,
  minSec: number,
  maxSec: number,
  boundaries: number[],
  startIndex: number,
  captions?: MusicCaption[] | null,
  targetSec?: number | null,
): Array<MusicSegment & { kindLabel: PackedKindLabel; sectionName?: string }> {
  const duration = region.end - region.start
  if (duration <= 0.05) return []

  if (duration <= maxSec) {
    const meta = regionMeta(region.kind, false)
    return [
      {
        ...makeSegment(region.start, region.end, startIndex + 1, 'auto', {
          label: meta.kindLabel,
          reason: meta.reason,
          confidence: meta.confidence,
        }),
        kindLabel: meta.kindLabel,
        sectionName: region.sectionName,
      },
    ]
  }

  const cuts: Array<MusicSegment & { kindLabel: PackedKindLabel; sectionName?: string }> = []
  let cursor = region.start
  let piece = 0
  const hasExplicitTarget = typeof targetSec === 'number' && Number.isFinite(targetSec) && targetSec > 0
  while (region.end - cursor > maxSec + 0.05) {
    const remaining = region.end - cursor
    // Quando restam exatamente 2 peças confortáveis (<= 2 * maxSec), busca ponto próximo da metade
    // natural (ou da duração-alvo explícita do modo personalizado) para evitar caudas desequilibradas.
    const naturalTwoPieceTarget =
      !hasExplicitTarget && remaining <= maxSec * 1.95
        ? clampTime(remaining * 0.5, minSec, maxSec)
        : irregularTargetLength(startIndex + piece, minSec, maxSec)
    const targetLen = hasExplicitTarget
      ? clampTime(targetSec!, minSec, maxSec)
      : naturalTwoPieceTarget
    // Garante que o resto ainda possa fechar >= min (quando possível), respeitando maxSec como teto rígido.
    const maxCut = Math.min(maxSec, Math.max(minSec, remaining - minSec))
    const lo = cursor + minSec
    const hi = cursor + Math.max(minSec, maxCut)
    if (hi <= lo + 0.05) break
    const ideal = cursor + Math.min(maxCut, Math.max(minSec, targetLen))
    const split = bestBoundary(ideal, lo, hi, boundaries, captions)
    const meta = regionMeta(region.kind, true)
    cuts.push({
      ...makeSegment(cursor, split, startIndex + piece + 1, 'auto', {
        label: meta.kindLabel,
        reason: meta.reason,
        confidence: meta.confidence,
      }),
      kindLabel: meta.kindLabel,
      sectionName: region.sectionName,
    })
    cursor = split
    piece += 1
    if (piece > 200) break
  }

  if (region.end - cursor >= 0.05) {
    const lastLen = region.end - cursor
    const prev = cuts[cuts.length - 1]
    const canAbsorbWithoutExceedingMax =
      prev != null && lastLen < minSec && region.end - prev.start <= maxSec + 0.02
    if (canAbsorbWithoutExceedingMax && prev) {
      cuts[cuts.length - 1] = {
        ...prev,
        end: roundTime(region.end),
      }
    } else {
      const meta = regionMeta(region.kind, cuts.length > 0)
      cuts.push({
        ...makeSegment(cursor, region.end, startIndex + piece + 1, 'auto', {
          label: meta.kindLabel,
          reason: meta.reason,
          confidence: meta.confidence,
        }),
        kindLabel: meta.kindLabel,
        sectionName: region.sectionName,
      })
    }
  }

  return cuts
}

function mergeUndersizedRegions(
  regions: VocalRegion[],
  minSec: number,
  preserveDistinctKinds = false,
): VocalRegion[] {
  if (regions.length <= 1) return regions
  const next = sortRegions(regions).map((region) => ({ ...region }))
  let i = 0
  while (i < next.length) {
    const current = next[i]!
    const len = current.end - current.start
    if (len >= minSec || next.length === 1) {
      i += 1
      continue
    }
    // Quando há estrutura explícita (fala / canto / instrumental), preserva fronteiras de seções
    // reais >= 1.8s (ex.: intro 3.3s, transição 2.9s, outro vocal 2.8s) para não misturar tipos distintos.
    if (preserveDistinctKinds && len >= 1.8) {
      i += 1
      continue
    }
    const prev = i > 0 ? next[i - 1] : null
    const following = i < next.length - 1 ? next[i + 1] : null
    if (preserveDistinctKinds) {
      const samePrev = prev != null && prev.kind === current.kind
      const sameNext = following != null && following.kind === current.kind
      if (samePrev) {
        prev!.end = current.end
        next.splice(i, 1)
        continue
      }
      if (sameNext) {
        following!.start = current.start
        next.splice(i, 1)
        continue
      }
      // Só absorve micro-lacunas instrumentais muito curtas (< 1.8s) no vizinho adjacente
      if (current.kind === 'instrumental' && len < 1.8) {
        if (prev && following) {
          if (prev.end - prev.start <= following.end - following.start) {
            prev.end = current.end
          } else {
            following.start = current.start
          }
          next.splice(i, 1)
          continue
        }
        if (prev) {
          prev.end = current.end
          next.splice(i, 1)
          continue
        }
        if (following) {
          following.start = current.start
          next.splice(i, 1)
          continue
        }
      }
      i += 1
      continue
    }

    // Modo legado sem estrutura explícita: preferir fundir com vizinho do mesmo tipo; senão com o menor vizinho.
    if (prev && following) {
      const samePrev = prev.kind === current.kind
      const sameNext = following.kind === current.kind
      if (samePrev && !sameNext) {
        prev.end = current.end
        next.splice(i, 1)
        continue
      }
      if (sameNext && !samePrev) {
        following.start = current.start
        next.splice(i, 1)
        continue
      }
      if (prev.end - prev.start <= following.end - following.start) {
        prev.end = current.end
        next.splice(i, 1)
        continue
      }
      following.start = current.start
      next.splice(i, 1)
      continue
    }
    if (prev) {
      prev.end = current.end
      next.splice(i, 1)
      continue
    }
    if (following) {
      following.start = current.start
      next.splice(i, 1)
      continue
    }
    i += 1
  }
  return mergeAdjacentSameKind(next, 0.05)
}

function resolveSpanKindFromHints(
  start: number,
  end: number,
  hints: VocalStructuralHint[] | null | undefined,
): { kind: 'vocal' | 'spoken'; sectionName?: string } {
  if (!hints || hints.length === 0) return { kind: 'vocal' }
  let bestOverlap = 0
  let bestHint: VocalStructuralHint | null = null
  for (const h of hints) {
    const ov = Math.max(0, Math.min(end, h.endSec) - Math.max(start, h.startSec))
    if (ov > bestOverlap) {
      bestOverlap = ov
      bestHint = h
    }
  }
  if (!bestHint || bestOverlap <= 0.1) return { kind: 'vocal' }
  const isSpoken =
    bestHint.kind === 'spoken' ||
    /\b(spoken|falad[oa]|fala|narra[çc][ãa]o|declama)\b/i.test(
      `${bestHint.sectionName ?? ''} ${bestHint.vocalRole ?? ''}`,
    )
  return {
    kind: isSpoken ? 'spoken' : 'vocal',
    sectionName: bestHint.sectionName,
  }
}

export function isConfirmedIndependentVocalRegion(r: AcousticVocalEvidenceRegion): boolean {
  if (r.endSec - r.startSec < 1.8) return false
  // BUG-P03-01: NUNCA promover região marcada como ambígua ou heurística DSP estéreo/mono sem Demucs
  // para canto principal confirmado quando não há legenda alinhada!
  if (r.ambiguous === true) return false
  if (r.stemSeparationMode === 'stereo_spectral_dsp' || r.stemSeparationMode === 'mono_spectral_dsp') {
    return false
  }
  if (r.subtype === 'VOCALIZATION' && r.stemSeparationMode !== 'demucs_stems') {
    return false
  }
  return r.vocalScore >= 0.68
}

export function detectVocalRegions(
  analysis: MusicAnalysis,
  options: Pick<VocalAutoCutOptions, 'captions' | 'samples' | 'acousticVocalRegions' | 'structuralHints'>,
): VocalRegion[] {
  const hints = options.structuralHints ?? null
  const captionSpans = [...(options.captions ?? [])]
    .filter((cue) => cue.text.trim() && cue.end > cue.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map((cue) => {
      const resolved = resolveSpanKindFromHints(cue.start, cue.end, hints)
      return {
        start: cue.start,
        end: cue.end,
        kind: resolved.kind as VocalRegionKind,
        sectionName: resolved.sectionName,
      }
    })

  // Combina legendas com atividade vocal acústica CONFIRMADA (somente não ambígua / Demucs neural).
  // Regiões ambíguas do DSP NÃO viram canto confirmado (BUG-P03-01); permanecem fora daqui e são
  // sinalizadas para revisão humana no cutPlanner.
  const acousticSpans = (options.acousticVocalRegions ?? [])
    .filter((r) => isConfirmedIndependentVocalRegion(r))
    .map((r) => ({
      start: r.startSec,
      end: r.endSec,
      kind: 'vocal' as VocalRegionKind,
      sectionName: undefined as string | undefined,
    }))

  const combined = [...captionSpans, ...acousticSpans].sort((a, b) => a.start - b.start || a.end - b.end)
  if (combined.length > 0) {
    const merged: VocalRegion[] = [{ ...combined[0]! }]
    for (let i = 1; i < combined.length; i += 1) {
      const span = combined[i]!
      const prev = merged[merged.length - 1]!
      const gap = span.start - prev.end
      const sameKind = span.kind === prev.kind
      const sameSection =
        Boolean(span.sectionName && prev.sectionName) && span.sectionName === prev.sectionName
      const crossesDifferentSections =
        Boolean(span.sectionName && prev.sectionName) && span.sectionName !== prev.sectionName

      // Nunca fundir fala com canto, nem atravessar fronteira entre seções distintas!
      // Dentro da mesma seção (ex.: Spoken Word com pausas dramáticas de até 2.6s ou Ponte),
      // mantém a coesão do bloco sem fragmentar versos em pedaços minúsculos.
      const allowedGap = sameSection
        ? 2.8
        : crossesDifferentSections
          ? -1
          : captionSpans.length > 0
            ? 1.15
            : CAPTION_MERGE_GAP

      if (sameKind && gap <= allowedGap) {
        prev.end = Math.max(prev.end, span.end)
      } else {
        merged.push({ ...span })
      }
    }

    // Intercala intervalos instrumentais entre blocos vocais/falados mantendo seus tipos exatos
    const interleaved: VocalRegion[] = []
    let cursor = 0
    for (const region of merged) {
      const s = roundTime(clampTime(region.start, 0, analysis.duration))
      const e = roundTime(clampTime(region.end, 0, analysis.duration))
      if (s - cursor >= 0.18) {
        interleaved.push({ start: roundTime(cursor), end: s, kind: 'instrumental' })
      }
      if (e - s >= 0.12) {
        interleaved.push({ start: s, end: e, kind: region.kind, sectionName: region.sectionName })
      }
      cursor = Math.max(cursor, e)
    }
    if (analysis.duration - cursor >= 0.18) {
      interleaved.push({ start: roundTime(cursor), end: roundTime(analysis.duration), kind: 'instrumental' })
    }
    return fillCoverage(interleaved, analysis.duration)
  }
  return vocalRegionsFromAnalysis(analysis, options.samples)
}

/**
 * Cria cortes automáticos em trechos com canto, fala e instrumental.
 * Durações respeitam min/max (com max como teto rígido) e variam conforme a música.
 */
export function autoCutByVocals(analysis: MusicAnalysis, options: VocalAutoCutOptions): MusicSegment[] {
  if (analysis.duration <= 0) return []
  const { minSec, maxSec } = normalizeVocalCutBounds(options.minSec, options.maxSec)
  const hasStructuredContext = Boolean(options.structuralHints && options.structuralHints.length > 0)
  const regions = mergeUndersizedRegions(
    detectVocalRegions(analysis, options),
    Math.min(minSec, Math.max(4, minSec * 0.55)),
    hasStructuredContext,
  )
  const boundaries = collectBoundaries(analysis, options.captions)
  const packed: Array<MusicSegment & { kindLabel: PackedKindLabel; sectionName?: string }> = []
  for (const region of regions) {
    packed.push(
      ...packRegion(
        region,
        minSec,
        maxSec,
        boundaries,
        packed.length,
        options.captions,
        options.targetSec ?? null,
      ),
    )
  }

  return [...packed]
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map((cut, index) => {
      const { kindLabel, sectionName, ...segment } = cut
      return {
        ...segment,
        ...(sectionName ? { section: sectionName } : {}),
        id: `cut-${index + 1}-${Math.round(segment.start * 1000)}`,
        label: `Trecho ${index + 1} · ${kindLabel}`,
      }
    })
}
