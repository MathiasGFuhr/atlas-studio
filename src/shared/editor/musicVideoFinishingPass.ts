import type { EditorClip, EditorClipColorGrade, EditorTimeline } from './types'

/**
 * Acabamento de videoclipe aplicado depois da direção da IA. Ele não reescreve as escolhas autorais (cor, legendas,
 * overlays, clipes travados). Faz o que a IA costuma deixar sem fazer e que separa um clipe de uma colagem de cenas:
 * 1. nenhum buraco de tela preta na faixa principal;
 * 2. planos longos divididos nos tempos fortes da música, alternando o enquadramento (punch-in) sem tocar na
 *    sincronia labial: cada pedaço continua exatamente do ponto da fonte onde o anterior parou;
 * 3. vídeos externos encaixados nos trechos sem voz (intro, pontes, final) e como inserts curtos nas respirações;
 * 4. movimento sutil de câmera e fades de abertura/encerramento.
 */

export type FinishingSection = {
  role: string
  startSec: number
  endSec: number
  vocalPresenceRatio: number
  meanEnergy01: number
  recommendedShotDurationSec: { min: number; max: number }
}

export type FinishingMusicalMap = {
  durationSec: number
  downbeatTimesSec: number[]
  breathPauseTimesSec: number[]
  sections: FinishingSection[]
}

export type FinishingStockInsert = {
  assetId: string
  /** Duração útil da mídia externa (s). */
  durationSec: number
  /** Duração real da fonte; null para imagens. */
  sourceDurationSec: number | null
  colorGrade?: EditorClipColorGrade | null
  provenanceId?: string | null
}

export type MusicVideoFinishingStats = {
  gapsFilled: number
  shotsBefore: number
  shotsAfter: number
  stockPlaced: number
  motionApplied: number
}

export type MusicVideoFinishingResult = {
  timeline: EditorTimeline
  notes: string[]
  stats: MusicVideoFinishingStats
}

/** Efeito de câmera na mão bem sutil (catálogo de efeitos). */
export const FINISHING_DRIFT_EFFECT_ID = 'cinema-drift'
/** Enquadramentos alternados nos cortes de um mesmo plano: aproxima e volta, como câmeras diferentes. */
const PUNCH_IN_SCALES = [1, 1.12, 1.04, 1.18] as const
const MIN_GAP_SEC = 0.12
const EPS = 1e-3

const round3 = (n: number) => Math.round(n * 1000) / 1000
const dur = (c: Pick<EditorClip, 'inPoint' | 'outPoint'>) => Math.max(0, c.outPoint - c.inPoint)
const endOf = (c: Pick<EditorClip, 'start' | 'inPoint' | 'outPoint'>) => c.start + dur(c)

let idCounter = 0
function newClipId(base: string): string {
  idCounter += 1
  return `${base.slice(0, 40)}-mv${Date.now().toString(36)}${idCounter.toString(36)}`
}

function sectionAt(map: FinishingMusicalMap | null, t: number): FinishingSection | null {
  if (!map) return null
  return map.sections.find((s) => t >= s.startSec - EPS && t < s.endSec + EPS) ?? null
}

/** Faixa de vídeo principal: a faixa de vídeo com mais clipes de mídia. */
function mainVideoTrackId(timeline: EditorTimeline): string | null {
  let best: { id: string; count: number } | null = null
  for (const track of timeline.tracks) {
    if (track.kind !== 'video' || track.locked) continue
    const count = timeline.clips.filter((c) => c.trackId === track.id && c.role === 'media').length
    if (!best || count > best.count) best = { id: track.id, count }
  }
  return best && best.count > 0 ? best.id : null
}

function isTouchable(clip: EditorClip): boolean {
  return clip.role === 'media' && !clip.locked && !clip.aiSlot?.manuallyLockedVersion
}

/** Pedaço [from, to) (tempo de timeline) de um clipe, mantendo a fonte alinhada. */
function sliceClip(clip: EditorClip, from: number, to: number, keepId: boolean): EditorClip {
  const offset = from - clip.start
  const isFirst = Math.abs(from - clip.start) < EPS
  const isLast = Math.abs(to - endOf(clip)) < EPS
  return {
    ...clip,
    id: keepId ? clip.id : newClipId(clip.id),
    start: round3(from),
    inPoint: round3(clip.inPoint + offset),
    outPoint: round3(clip.inPoint + offset + (to - from)),
    fadeIn: isFirst ? clip.fadeIn : 0,
    fadeOut: isLast ? clip.fadeOut : 0,
    transitionOut: isLast ? clip.transitionOut ?? null : null,
    animation: {
      ...clip.animation,
      inId: isFirst ? clip.animation.inId : null,
      outId: isLast ? clip.animation.outId : null,
      comboId: clip.animation.comboId,
    },
  }
}

function stockClip(
  insert: FinishingStockInsert,
  trackId: string,
  start: number,
  length: number,
  template: EditorClip | null,
): EditorClip {
  const source = insert.sourceDurationSec
  const usable = source && source > 0 ? Math.min(length, source) : length
  const inPoint = source && source > usable + 0.5 ? round3(Math.min(0.4, source - usable)) : 0
  return {
    id: newClipId(`stock-${insert.assetId}`),
    assetId: insert.assetId,
    trackId,
    start: round3(start),
    inPoint,
    outPoint: round3(inPoint + usable),
    sourceDuration: source,
    volume: 0,
    muted: true,
    fit: 'cover',
    scale: 1,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
    effects: [],
    colorGrade: insert.colorGrade ?? template?.colorGrade ?? null,
    creativeMeta: { origin: 'stock_licensed', provenanceId: insert.provenanceId ?? null },
    animation: { inId: null, outId: null, comboId: null, inDuration: 0.6, outDuration: 0.6 },
    transitionOut: null,
    role: 'media',
    effectId: null,
    text: null,
  }
}

/** Pontos de corte dentro de [start, end): tempos fortes respeitando a duração mínima/máxima de plano. */
export function planShotCuts(input: {
  start: number
  end: number
  downbeats: number[]
  breathPauses: number[]
  minShot: number
  maxShot: number
}): number[] {
  const { start, end } = input
  const minShot = Math.max(1.2, input.minShot)
  const maxShot = Math.max(minShot + 0.5, input.maxShot)
  if (end - start <= maxShot * 1.15) return []
  const candidates = [...new Set([...input.downbeats, ...input.breathPauses])]
    .filter((t) => t > start + minShot - EPS && t < end - minShot + EPS)
    .sort((a, b) => a - b)
  const breaths = new Set(input.breathPauses)
  const cuts: number[] = []
  let last = start
  while (end - last > maxShot * 1.15) {
    // Prefere uma respiração dentro da janela ideal; senão o tempo forte mais perto do meio da janela.
    const window = candidates.filter((t) => t >= last + minShot - EPS && t <= last + maxShot + EPS && end - t >= minShot - EPS)
    if (window.length === 0) break
    const ideal = last + (minShot + maxShot) / 2
    const breath = window.filter((t) => breaths.has(t))
    const pool = breath.length > 0 ? breath : window
    const pick = pool.reduce((a, b) => (Math.abs(b - ideal) < Math.abs(a - ideal) ? b : a))
    cuts.push(pick)
    last = pick
  }
  return cuts
}

export function applyMusicVideoFinishingPass(input: {
  timeline: EditorTimeline
  musicalMap: FinishingMusicalMap | null
  stockInserts?: FinishingStockInsert[]
  /** Direção contida (clipe intimista): menos cortes e sem movimento extra nos trechos calmos. */
  restraint?: boolean
}): MusicVideoFinishingResult {
  const notes: string[] = []
  const stats: MusicVideoFinishingStats = { gapsFilled: 0, shotsBefore: 0, shotsAfter: 0, stockPlaced: 0, motionApplied: 0 }
  const trackId = mainVideoTrackId(input.timeline)
  if (!trackId) return { timeline: input.timeline, notes, stats }

  const map = input.musicalMap
  const others = input.timeline.clips.filter((c) => c.trackId !== trackId)
  let main = input.timeline.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.start - b.start)
  stats.shotsBefore = main.filter((c) => c.role === 'media').length
  const stock = [...(input.stockInserts ?? [])]
  const songEnd = Math.max(map?.durationSec ?? 0, ...main.map(endOf))

  // 1) Buracos: vídeo externo, senão estica o vizinho, senão um insert do próprio material (sem voz, aproximado).
  const filled: EditorClip[] = []
  const gapAt = (from: number, to: number, prev: EditorClip | null) => {
    let cursor = from
    while (to - cursor > MIN_GAP_SEC && stock.length > 0) {
      const insert = stock.shift()!
      const clip = stockClip(insert, trackId, cursor, to - cursor, prev)
      filled.push(clip)
      stats.stockPlaced += 1
      cursor = endOf(clip)
    }
    if (to - cursor <= MIN_GAP_SEC) return to - from > MIN_GAP_SEC
    if (prev && isTouchable(prev) && prev.sourceDuration != null && prev.outPoint + (to - cursor) <= prev.sourceDuration + EPS) {
      prev.outPoint = round3(prev.outPoint + (to - cursor))
      return true
    }
    const donor =
      [...main]
        .filter((c) => c.role === 'media' && dur(c) >= Math.min(2, to - cursor))
        .sort((a, b) => (sectionAt(map, a.start)?.vocalPresenceRatio ?? 1) - (sectionAt(map, b.start)?.vocalPresenceRatio ?? 1))[0] ?? null
    if (!donor) return false
    let t = cursor
    while (to - t > MIN_GAP_SEC) {
      const piece = Math.min(dur(donor), to - t)
      filled.push({
        ...donor,
        id: newClipId(donor.id),
        start: round3(t),
        inPoint: donor.inPoint,
        outPoint: round3(donor.inPoint + piece),
        muted: true,
        volume: 0,
        scale: Math.max(donor.scale, 1.15),
        fadeIn: 0,
        fadeOut: 0,
        transitionOut: null,
        animation: { ...donor.animation, inId: null, outId: null },
        locked: false,
      })
      t += piece
    }
    return true
  }
  let cursor = 0
  for (const clip of main) {
    if (clip.start - cursor > MIN_GAP_SEC) {
      if (gapAt(cursor, clip.start, filled[filled.length - 1] ?? null)) stats.gapsFilled += 1
    }
    filled.push({ ...clip })
    cursor = Math.max(cursor, endOf(filled[filled.length - 1]!))
  }
  if (songEnd - cursor > MIN_GAP_SEC && gapAt(cursor, songEnd, filled[filled.length - 1] ?? null)) stats.gapsFilled += 1
  main = filled.sort((a, b) => a.start - b.start)
  if (stats.gapsFilled > 0) notes.push(`${stats.gapsFilled} buraco(s) de tela preta preenchido(s) na faixa principal.`)

  // 2) Vídeos externos nos trechos sem voz e como inserts curtos nas respirações (1 por seção).
  if (map && stock.length > 0) {
    const windows: Array<{ start: number; length: number }> = []
    for (const section of map.sections) {
      if (stock.length <= windows.length) break
      const quiet = section.vocalPresenceRatio < 0.5
      const span = section.endSec - section.startSec
      if (quiet && span >= 4) {
        const beats = map.downbeatTimesSec.filter((t) => t > section.startSec + 1 && t < section.endSec - 3)
        const at = beats[Math.floor(beats.length / 2)] ?? section.startSec + span / 3
        windows.push({ start: at, length: Math.min(5.5, span / 3) })
      } else {
        const breath = map.breathPauseTimesSec.find((t) => t > section.startSec + 2 && t < section.endSec - 3)
        if (breath != null) windows.push({ start: Math.max(section.startSec, breath - 0.15), length: 2.4 })
      }
    }
    for (const w of windows) {
      const insert = stock.shift()
      if (!insert) break
      const length = Math.min(w.length, insert.sourceDurationSec ?? w.length)
      const wEnd = w.start + length
      const touched = main.filter((c) => c.start < wEnd - EPS && endOf(c) > w.start + EPS)
      if (touched.length === 0 || touched.some((c) => !isTouchable(c))) {
        stock.unshift(insert)
        continue
      }
      // Vão do insert: a janela, ou o clipe inteiro quando sobraria um pedaço menor que 0,4 s.
      const firstT = touched[0]!
      const lastT = touched[touched.length - 1]!
      const keepLeft = w.start - firstT.start > 0.4
      const keepRight = endOf(lastT) - wEnd > 0.4
      const holeStart = keepLeft ? w.start : firstT.start
      const holeEnd = keepRight ? wEnd : endOf(lastT)
      if (insert.sourceDurationSec != null && insert.sourceDurationSec + EPS < holeEnd - holeStart) {
        stock.unshift(insert)
        continue
      }
      const next: EditorClip[] = main.filter((c) => !touched.includes(c))
      if (keepLeft) next.push(sliceClip(firstT, firstT.start, w.start, true))
      if (keepRight) next.push(sliceClip(lastT, wEnd, endOf(lastT), !keepLeft || lastT !== firstT))
      next.push(stockClip(insert, trackId, holeStart, holeEnd - holeStart, firstT))
      stats.stockPlaced += 1
      main = next.sort((a, b) => a.start - b.start)
    }
  }
  if (stats.stockPlaced > 0) notes.push(`${stats.stockPlaced} vídeo(s) externo(s) licenciado(s) encaixado(s) nos trechos sem voz e respirações.`)

  // 3) Cortes no ritmo: divide planos longos nos tempos fortes, alternando o enquadramento.
  const cut: EditorClip[] = []
  for (const clip of main) {
    if (!isTouchable(clip) || clip.creativeMeta?.origin === 'stock_licensed') {
      cut.push(clip)
      continue
    }
    const section = sectionAt(map, clip.start + dur(clip) / 2)
    const rec = section?.recommendedShotDurationSec ?? { min: 4, max: 9 }
    const energetic = (section?.meanEnergy01 ?? 0.5) >= 0.75
    const minShot = input.restraint && !energetic ? Math.max(rec.min, 5) : rec.min
    const maxShot = input.restraint && !energetic ? Math.max(rec.max, 8) : rec.max
    const cuts = planShotCuts({
      start: clip.start,
      end: endOf(clip),
      downbeats: map?.downbeatTimesSec ?? [],
      breathPauses: map?.breathPauseTimesSec ?? [],
      minShot,
      maxShot,
    })
    if (cuts.length === 0) {
      cut.push(clip)
      continue
    }
    const bounds = [clip.start, ...cuts, endOf(clip)]
    const baseScale = clip.scale > 0 ? clip.scale : 1
    for (let i = 0; i < bounds.length - 1; i += 1) {
      const piece = sliceClip(clip, bounds[i]!, bounds[i + 1]!, i === 0)
      piece.scale = round3(baseScale * PUNCH_IN_SCALES[i % PUNCH_IN_SCALES.length]!)
      cut.push(piece)
    }
  }
  main = cut.sort((a, b) => a.start - b.start)

  // 4) Movimento sutil de câmera nos planos de mídia da faixa principal que ainda não têm efeito de câmera.
  for (const clip of main) {
    if (!isTouchable(clip)) continue
    if (clip.effects.some((e) => e.id === FINISHING_DRIFT_EFFECT_ID || /shake|earthquake|zoom/.test(e.id))) continue
    clip.effects = [...clip.effects, { id: FINISHING_DRIFT_EFFECT_ID, intensity: 1 }]
    stats.motionApplied += 1
  }
  const first = main.find((c) => c.role === 'media')
  if (first && isTouchable(first) && first.start < 0.05 && !first.fadeIn && !first.animation.inId) first.fadeIn = 0.8
  const last = [...main].reverse().find((c) => c.role === 'media')
  if (last && isTouchable(last) && !last.fadeOut && !last.animation.outId && !last.transitionOut) last.fadeOut = 1.4

  stats.shotsAfter = main.filter((c) => c.role === 'media').length
  if (stats.shotsAfter > stats.shotsBefore + stats.stockPlaced) {
    notes.push(
      `Montagem no ritmo: ${stats.shotsBefore} plano(s) viraram ${stats.shotsAfter}, cortados nos tempos fortes com enquadramentos alternados (sincronia labial preservada).`,
    )
  }
  if (stats.motionApplied > 0) notes.push(`Movimento sutil de câmera em ${stats.motionApplied} plano(s).`)

  return { timeline: { ...input.timeline, clips: [...others, ...main] }, notes, stats }
}
