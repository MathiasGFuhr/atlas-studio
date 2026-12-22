import {
  MIN_CLIP_DURATION,
  clipEnd,
  snapCandidates,
  snapTime,
  timelineDuration,
} from './timelineOps'
import type { EditorTimeline } from './types'

export const SHORT_DURATION_PRESETS = [15, 30, 45, 60, 90, 180] as const
export type ShortDurationPreset = (typeof SHORT_DURATION_PRESETS)[number]

export type TimelineRangeExportFormat = '9:16' | '16:9'

export type ShortSelectionRange = {
  start: number
  end: number
}

export type ShortDragResult = {
  range: ShortSelectionRange
  snappedTime: number | null
}

const EPS = 1e-6

function safeFps(fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return 30
  return Math.max(12, Math.min(60, Math.round(fps)))
}

/**
 * Precisão sub-microssegundo (9 casas decimais): elimina ruído de ponto flutuante
 * preservando compatibilidade exata com `formatTimecode` em 24, 25, 30 e 60 fps.
 */
function roundMs(value: number): number {
  return Math.round(value * 1_000_000_000) / 1_000_000_000
}

/**
 * Arredonda um instante em segundos para a grade exata de quadros do projeto (`fps`),
 * mantendo precisão determinística (em ms) compatível com a timeline e o FFmpeg.
 */
export function quantizeTimeToFrame(seconds: number, fps: number): number {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const rate = safeFps(fps)
  const frames = Math.round(safe * rate)
  return roundMs(frames / rate)
}

/** Duração mínima permitida para uma seleção de Short (pelo menos 1 frame e MIN_CLIP_DURATION). */
export function minShortSelectionDuration(fps: number, totalDuration: number): number {
  const rate = safeFps(fps)
  const floor = Math.max(MIN_CLIP_DURATION, quantizeTimeToFrame(1 / rate, rate))
  if (!Number.isFinite(totalDuration) || totalDuration <= 0) return floor
  return Math.min(floor, roundMs(totalDuration))
}

/** Garante 0 <= start < end <= totalDuration respeitando frame rate e duração mínima. */
export function clampShortRange(
  range: ShortSelectionRange,
  totalDuration: number,
  fps: number,
): ShortSelectionRange {
  const maxDur = Number.isFinite(totalDuration) && totalDuration > 0 ? roundMs(totalDuration) : 0
  if (maxDur <= EPS) return { start: 0, end: 0 }

  const minDur = minShortSelectionDuration(fps, maxDur)
  const rawStart = Number.isFinite(range.start) ? range.start : 0
  const rawEnd = Number.isFinite(range.end) ? range.end : maxDur

  let start = quantizeTimeToFrame(Math.max(0, Math.min(rawStart, maxDur)), fps)
  let end = quantizeTimeToFrame(Math.max(0, Math.min(rawEnd, maxDur)), fps)

  if (end > maxDur) end = maxDur
  if (start > maxDur) start = maxDur

  if (end - start < minDur - EPS) {
    if (start + minDur <= maxDur + EPS) {
      end = Math.min(maxDur, quantizeTimeToFrame(start + minDur, fps))
      if (end - start < minDur - EPS) end = Math.min(maxDur, roundMs(start + minDur))
    } else {
      end = maxDur
      start = Math.max(0, quantizeTimeToFrame(end - minDur, fps))
      if (end - start < minDur - EPS) start = Math.max(0, roundMs(end - minDur))
    }
  }

  return { start: roundMs(Math.max(0, start)), end: roundMs(Math.min(maxDur, end)) }
}

/**
 * Calcula a seleção inicial ao ativar "Fazer Shorts":
 * - Se houver clipes selecionados na timeline, aproveita o intervalo deles como ponto de partida;
 * - Caso contrário, inicia no playhead atual com janela padrão de até 30s.
 */
export function resolveDefaultShortRange(
  timeline: EditorTimeline,
  selectedClipIds: readonly string[],
  playheadSec: number,
  defaultWindowSec = 30,
): ShortSelectionRange | null {
  const total = timelineDuration(timeline)
  if (total < MIN_CLIP_DURATION - EPS) return null

  const fps = safeFps(timeline.fps)
  if (selectedClipIds.length > 0) {
    const idSet = new Set(selectedClipIds)
    const picked = timeline.clips.filter((clip) => idSet.has(clip.id))
    if (picked.length > 0) {
      const start = Math.min(...picked.map((clip) => clip.start))
      const end = Math.max(...picked.map((clip) => clipEnd(clip)))
      if (end - start >= MIN_CLIP_DURATION - EPS) {
        return clampShortRange({ start, end }, total, fps)
      }
    }
  }

  return resetShortRange(total, playheadSec, fps, defaultWindowSec)
}

/** Redefine a seleção de Shorts a partir do playhead (ou do início da timeline se curta). */
export function resetShortRange(
  totalDuration: number,
  playheadSec: number,
  fps: number,
  defaultWindowSec = 30,
): ShortSelectionRange {
  const maxDur = Number.isFinite(totalDuration) && totalDuration > 0 ? roundMs(totalDuration) : 0
  if (maxDur <= EPS) return { start: 0, end: 0 }

  const windowSec = Math.min(Math.max(minShortSelectionDuration(fps, maxDur), defaultWindowSec), maxDur)
  const safePlayhead = Number.isFinite(playheadSec) ? Math.max(0, Math.min(playheadSec, maxDur)) : 0

  let start = quantizeTimeToFrame(safePlayhead, fps)
  let end = quantizeTimeToFrame(start + windowSec, fps)
  if (end > maxDur) {
    end = maxDur
    start = Math.max(0, quantizeTimeToFrame(end - windowSec, fps))
  }
  return clampShortRange({ start, end }, maxDur, fps)
}

/**
 * Coleta todos os pontos de encaixe da timeline para a régua de Shorts:
 * início/fim de todos os clipes (vídeo, áudio, efeitos, títulos e legendas),
 * marcadores musicais (`musicalCuts`), 0s, duração total e playhead.
 */
export function collectShortSnapCandidates(
  timeline: EditorTimeline,
  playheadSec?: number,
): number[] {
  const extra: number[] = [timelineDuration(timeline)]
  if (typeof playheadSec === 'number' && Number.isFinite(playheadSec) && playheadSec >= 0) {
    extra.push(playheadSec)
  }
  return snapCandidates(timeline, null, extra)
}

/** Arrasta o marcador inicial, mantendo o marcador final fixo, com snap e precisão por frame. */
export function dragShortStartHandle(input: {
  range: ShortSelectionRange
  rawStartSec: number
  totalDuration: number
  fps: number
  snapping: boolean
  candidates: number[]
  thresholdSec: number
}): ShortDragResult {
  const { range, totalDuration, fps, snapping, candidates, thresholdSec } = input
  const maxDur = Math.max(0, roundMs(totalDuration))
  const minDur = minShortSelectionDuration(fps, maxDur)
  const maxStart = Math.max(0, roundMs(range.end - minDur))

  let target = Math.max(0, Math.min(input.rawStartSec, maxStart))
  let snappedTime: number | null = null

  if (snapping && thresholdSec > 0 && candidates.length > 0) {
    const snapped = snapTime(target, candidates, thresholdSec)
    if (Math.abs(snapped - target) > EPS && snapped >= -EPS && snapped <= maxStart + EPS) {
      target = Math.max(0, Math.min(snapped, maxStart))
      snappedTime = roundMs(target)
    }
  }

  const quantizedStart = Math.min(maxStart, quantizeTimeToFrame(target, fps))

  const next = clampShortRange({ start: quantizedStart, end: range.end }, maxDur, fps)
  // Preserva o fim original rigorosamente.
  return {
    range: { start: Math.min(next.start, maxStart), end: roundMs(Math.min(maxDur, range.end)) },
    snappedTime,
  }
}

/** Arrasta o marcador final, mantendo o marcador inicial fixo, com snap e precisão por frame. */
export function dragShortEndHandle(input: {
  range: ShortSelectionRange
  rawEndSec: number
  totalDuration: number
  fps: number
  snapping: boolean
  candidates: number[]
  thresholdSec: number
}): ShortDragResult {
  const { range, totalDuration, fps, snapping, candidates, thresholdSec } = input
  const maxDur = Math.max(0, roundMs(totalDuration))
  const minDur = minShortSelectionDuration(fps, maxDur)
  const minEnd = Math.min(maxDur, roundMs(range.start + minDur))

  let target = Math.max(minEnd, Math.min(input.rawEndSec, maxDur))
  let snappedTime: number | null = null

  if (snapping && thresholdSec > 0 && candidates.length > 0) {
    const snapped = snapTime(target, candidates, thresholdSec)
    if (Math.abs(snapped - target) > EPS && snapped >= minEnd - EPS && snapped <= maxDur + EPS) {
      target = Math.max(minEnd, Math.min(snapped, maxDur))
      snappedTime = roundMs(target)
    }
  }

  const quantizedEnd = Math.max(minEnd, Math.min(maxDur, quantizeTimeToFrame(target, fps)))
  return {
    range: { start: roundMs(Math.max(0, range.start)), end: roundMs(quantizedEnd) },
    snappedTime,
  }
}

/**
 * Arrasta toda a região selecionada preservando estritamente sua duração,
 * com encaixe inteligente em ambas as bordas (início ou fim) e respeito aos limites da timeline.
 */
export function dragShortRegion(input: {
  originRange: ShortSelectionRange
  deltaSec: number
  totalDuration: number
  fps: number
  snapping: boolean
  candidates: number[]
  thresholdSec: number
}): ShortDragResult {
  const { originRange, deltaSec, totalDuration, fps, snapping, candidates, thresholdSec } = input
  const maxDur = Math.max(0, roundMs(totalDuration))
  const span = roundMs(Math.max(0, Math.min(maxDur, originRange.end - originRange.start)))
  if (span <= EPS || maxDur <= EPS) {
    return { range: { start: 0, end: 0 }, snappedTime: null }
  }

  const maxStart = roundMs(Math.max(0, maxDur - span))
  const rawStart = Math.max(0, Math.min(originRange.start + deltaSec, maxStart))
  let targetStart = rawStart
  let snappedTime: number | null = null

  if (snapping && thresholdSec > 0 && candidates.length > 0) {
    const rawEnd = rawStart + span
    const snapStartCandidate = snapTime(rawStart, candidates, thresholdSec)
    const snapEndCandidate = snapTime(rawEnd, candidates, thresholdSec)

    const startDist =
      Math.abs(snapStartCandidate - rawStart) > EPS &&
      snapStartCandidate >= -EPS &&
      snapStartCandidate <= maxStart + EPS
        ? Math.abs(snapStartCandidate - rawStart)
        : Number.POSITIVE_INFINITY

    const endDerivedStart = roundMs(snapEndCandidate - span)
    const endDist =
      Math.abs(snapEndCandidate - rawEnd) > EPS &&
      endDerivedStart >= -EPS &&
      endDerivedStart <= maxStart + EPS
        ? Math.abs(snapEndCandidate - rawEnd)
        : Number.POSITIVE_INFINITY

    if (Number.isFinite(startDist) || Number.isFinite(endDist)) {
      if (startDist <= endDist) {
        targetStart = Math.max(0, Math.min(snapStartCandidate, maxStart))
        snappedTime = roundMs(targetStart)
      } else {
        targetStart = Math.max(0, Math.min(endDerivedStart, maxStart))
        snappedTime = roundMs(snapEndCandidate)
      }
    }
  }

  const start = roundMs(Math.max(0, Math.min(quantizeTimeToFrame(targetStart, fps), maxStart)))
  const end = roundMs(Math.min(maxDur, start + span))
  // Se o arredondamento empurrou end para maxDur, ajusta start para preservar exatamente `span`.
  const finalStart = end >= maxDur - EPS ? roundMs(Math.max(0, maxDur - span)) : start

  return {
    range: { start: finalStart, end: roundMs(Math.min(maxDur, finalStart + span)) },
    snappedTime,
  }
}

/**
 * Aplica um preset de duração (15, 30, 45, 60, 90 ou 180s) a partir do início atual.
 * Se ultrapassar o fim da timeline, desloca o início para trás mantendo a duração solicitada
 * (ou toda a timeline se o projeto for menor que o preset).
 */
export function applyShortDurationPreset(
  range: ShortSelectionRange,
  presetSec: number,
  totalDuration: number,
  fps: number,
): ShortSelectionRange {
  const maxDur = Math.max(0, roundMs(totalDuration))
  if (maxDur <= EPS) return { start: 0, end: 0 }

  const desired = Math.min(
    maxDur,
    Math.max(minShortSelectionDuration(fps, maxDur), quantizeTimeToFrame(presetSec, fps)),
  )
  let start = quantizeTimeToFrame(Math.max(0, Math.min(range.start, maxDur)), fps)
  let end = roundMs(start + desired)
  if (end > maxDur) {
    end = maxDur
    start = Math.max(0, quantizeTimeToFrame(end - desired, fps))
    if (end - start > desired + EPS) {
      start = roundMs(Math.max(0, end - desired))
    }
  }
  return clampShortRange({ start, end }, maxDur, fps)
}

/**
 * Converte texto digitado pelo usuário em segundos com suporte a:
 * - `MM:SS:FF` (ex.: `01:15:12`)
 * - `HH:MM:SS:FF` (ex.: `1:02:15:00`)
 * - `MM:SS` ou `MM:SS.ms` (ex.: `0:45`, `1:15.5`)
 * - segundos diretos `SS` ou `SS.ms` (ex.: `30`, `42.5`, `30s`)
 */
export function parseShortTimecode(raw: string, fps: number): number | null {
  const cleaned = raw.trim().replace(/,/g, '.').replace(/s$/i, '').trim()
  if (!cleaned) return null
  const rate = safeFps(fps)

  if (!cleaned.includes(':')) {
    if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null
    const secs = Number(cleaned)
    return Number.isFinite(secs) && secs >= 0 ? quantizeTimeToFrame(secs, rate) : null
  }

  const parts = cleaned.split(':').map((p) => p.trim())
  if (parts.some((p) => p.length === 0)) return null

  if (parts.length === 2) {
    if (!/^\d+$/.test(parts[0]!) || !/^\d+(?:\.\d+)?$/.test(parts[1]!)) return null
    const m = Number(parts[0])
    const s = Number(parts[1])
    if (!Number.isFinite(m) || !Number.isFinite(s) || m < 0 || s < 0) return null
    return quantizeTimeToFrame(m * 60 + s, rate)
  }

  if (parts.length === 3) {
    if (!parts.every((p) => /^\d+$/.test(p))) return null
    const m = Number(parts[0])
    const s = Number(parts[1])
    const f = Number(parts[2])
    if (m < 0 || s < 0 || f < 0) return null
    return quantizeTimeToFrame(m * 60 + s + f / rate, rate)
  }

  if (parts.length === 4) {
    if (!parts.every((p) => /^\d+$/.test(p))) return null
    const h = Number(parts[0])
    const m = Number(parts[1])
    const s = Number(parts[2])
    const f = Number(parts[3])
    if (h < 0 || m < 0 || s < 0 || f < 0) return null
    return quantizeTimeToFrame(h * 3600 + m * 60 + s + f / rate, rate)
  }

  return null
}

/** Aplica edição manual de timecode inicial respeitando limites e duração mínima. */
export function applyManualStartTimecode(
  range: ShortSelectionRange,
  input: string,
  totalDuration: number,
  fps: number,
): ShortSelectionRange | null {
  const parsed = parseShortTimecode(input, fps)
  if (parsed === null) return null
  const maxDur = Math.max(0, roundMs(totalDuration))
  const minDur = minShortSelectionDuration(fps, maxDur)
  const clampedStart = Math.max(0, Math.min(parsed, Math.max(0, maxDur - minDur)))
  let nextEnd = range.end
  if (nextEnd - clampedStart < minDur - EPS) {
    nextEnd = Math.min(maxDur, quantizeTimeToFrame(clampedStart + minDur, fps))
  }
  return clampShortRange({ start: clampedStart, end: nextEnd }, maxDur, fps)
}

/** Aplica edição manual de timecode final respeitando limites e duração mínima. */
export function applyManualEndTimecode(
  range: ShortSelectionRange,
  input: string,
  totalDuration: number,
  fps: number,
): ShortSelectionRange | null {
  const parsed = parseShortTimecode(input, fps)
  if (parsed === null) return null
  const maxDur = Math.max(0, roundMs(totalDuration))
  const minDur = minShortSelectionDuration(fps, maxDur)
  const clampedEnd = Math.max(minDur, Math.min(parsed, maxDur))
  let nextStart = range.start
  if (clampedEnd - nextStart < minDur - EPS) {
    nextStart = Math.max(0, quantizeTimeToFrame(clampedEnd - minDur, fps))
  }
  return clampShortRange({ start: nextStart, end: clampedEnd }, maxDur, fps)
}

/** Aplica edição manual de duração preservando o início (ou deslocando para caber na timeline). */
export function applyManualDurationTimecode(
  range: ShortSelectionRange,
  input: string,
  totalDuration: number,
  fps: number,
): ShortSelectionRange | null {
  const parsed = parseShortTimecode(input, fps)
  if (parsed === null || parsed <= EPS) return null
  return applyShortDurationPreset(range, parsed, totalDuration, fps)
}

/** Converte tempo (s) para coordenada X (px) na faixa de tempo com o zoom atual. */
export function timeToTimelineX(timeSec: number, zoom: number): number {
  const safeZoom = Math.max(0.001, Number.isFinite(zoom) ? zoom : 1)
  return Math.max(0, Number.isFinite(timeSec) ? timeSec : 0) * safeZoom
}

/** Converte clientX em tempo (s) respeitando deslocamento de scroll (`contentRect.left`) e header. */
export function clientXToTimelineTime(
  clientX: number,
  contentRectLeft: number,
  headerWidth: number,
  zoom: number,
): number {
  const safeZoom = Math.max(0.001, Number.isFinite(zoom) ? zoom : 1)
  return Math.max(0, (clientX - contentRectLeft - headerWidth) / safeZoom)
}

/** Calcula geometria em pixels da região selecionada para renderização responsiva ao zoom. */
export function timelineRangePixelBox(
  range: ShortSelectionRange,
  zoom: number,
): { leftPx: number; rightPx: number; widthPx: number } {
  const leftPx = timeToTimelineX(range.start, zoom)
  const rightPx = timeToTimelineX(range.end, zoom)
  return {
    leftPx,
    rightPx,
    widthPx: Math.max(2, rightPx - leftPx),
  }
}

/** Identifica se a duração selecionada coincide com algum dos presets oficiais (tolerância de 1 frame). */
export function matchingShortPreset(
  range: ShortSelectionRange,
  fps: number,
): ShortDurationPreset | null {
  const dur = Math.max(0, range.end - range.start)
  const tolerance = Math.max(0.05, 1 / safeFps(fps))
  for (const preset of SHORT_DURATION_PRESETS) {
    if (Math.abs(dur - preset) <= tolerance) return preset
  }
  return null
}

/** Formata um intervalo [startSec, endSec] em sufixo seguro para nome de arquivo (ex.: `00m15s-01m33s`). */
export function formatExportRangeTag(startSec: number, endSec: number): string {
  const formatPoint = (seconds: number): string => {
    const safe = Math.max(0, Math.floor((Number.isFinite(seconds) ? seconds : 0) + 1e-6))
    const h = Math.floor(safe / 3600)
    const m = Math.floor((safe % 3600) / 60)
    const s = safe % 60
    const pad = (value: number) => String(value).padStart(2, '0')
    return h > 0 ? `${h}h${pad(m)}m${pad(s)}s` : `${pad(m)}m${pad(s)}s`
  }
  return `${formatPoint(startSec)}-${formatPoint(endSec)}`
}
