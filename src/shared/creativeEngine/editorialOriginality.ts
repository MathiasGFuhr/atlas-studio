import { clipEnd, isPlaceholderClip, isTextClip } from '../editor/timelineOps'
import type { EditorTimeline } from '../editor/types'
import type { TimelineStructuralSignature } from './types'

type ShotRole = 'performance' | 'instrumental' | 'narrative'
type Ending = 'opening' | 'ending'

interface BoundaryWindow {
  shots: Array<{ role: ShotRole; durationShare: number; camera: 'static' | 'motion' | 'punch' }>
  graphics: Array<{ phase: number; animated: boolean; layout?: [number, number, number, number] }>
  concept?: string
  edge: 'cut' | 'fade'
}

export interface EditorialBoundarySignature {
  opening: BoundaryWindow
  ending: BoundaryWindow
}

export interface EditorialOriginalityAudit {
  comparedProductions: number
  legacyProductionsWithoutSequences: number
  similarities: Array<{
    productionId: string
    productionName: string
    section: Ending
    evidence: string[]
  }>
}

function takeBoundary(timeline: EditorTimeline, start: number, end: number, section: Ending): BoundaryWindow {
  const span = end - start
  const tracks = timeline.tracks.filter((track) => !track.hidden)
  const trackOrder = new Map(tracks.map((track, index) => [track.id, index]))
  const videoTracks = new Set(tracks.filter((track) => track.kind === 'video').map((track) => track.id))
  const narrativeTracks = new Set(tracks.filter((track) => track.kind === 'video' && /b-?roll|encena|stock/i.test(track.name)).map((track) => track.id))
  const overlays = new Set(tracks.filter((track) => track.kind === 'text' && !/caption|legenda/i.test(track.name)).map((track) => track.id))
  const touchesWindow = (clip: EditorTimeline['clips'][number]) => clip.start < end && clipEnd(clip) > start && clip.opacity !== 0
  const visual = timeline.clips
    .filter((clip) => videoTracks.has(clip.trackId) && clip.role === 'media' &&
      !isPlaceholderClip(clip) && !clip.creativeMeta?.hasAlpha && touchesWindow(clip))
    .sort((a, b) => trackOrder.get(a.trackId)! - trackOrder.get(b.trackId)! || b.start - a.start)
  const edges = [...new Set(visual.flatMap((clip) => [Math.max(start, clip.start), Math.min(end, clipEnd(clip))]))].sort((a, b) => a - b)
  const shots: Array<BoundaryWindow['shots'][number] & { id: string }> = []
  for (let index = 1; index < edges.length; index += 1) {
    const left = edges[index - 1]!
    const right = edges[index]!
    const shot = visual.find((clip) => clip.start <= left + 0.001 && clipEnd(clip) >= right - 0.001)
    if (!shot) continue
    const share = (right - left) / span
    const last = shots.at(-1)
    if (last?.id === shot.id) {
      last.durationShare += share
      continue
    }
    const role = shot.aiSlot?.sceneKind === 'instrumental' ? 'instrumental'
      : shot.aiSlot?.sceneKind === 'broll' || shot.creativeMeta?.origin === 'stock_licensed' ||
        (!shot.aiSlot?.sceneKind && narrativeTracks.has(shot.trackId)) ? 'narrative'
      : 'performance'
    shots.push({ id: shot.id, role, durationShare: share,
      camera: shot.animation?.comboId ? 'motion' : shot.scale >= 1.08 ? 'punch' : 'static' })
  }
  const graphics = timeline.clips.filter((clip) => touchesWindow(clip) &&
    ((overlays.has(clip.trackId) && isTextClip(clip)) || (videoTracks.has(clip.trackId) && clip.creativeMeta?.hasAlpha)))
    .map((clip) => ({
      phase: Math.round((Math.max(clip.start, start) - start) / span * 6),
      animated: Boolean(clip.text?.motionId || clip.animation?.inId || clip.fadeIn > 0.1 || clip.creativeMeta?.hasAlpha || clip.text?.cinematicMotion?.travelPercent),
      ...(clip.text?.cinematicMotion ? { layout: [Math.round((clip.text.xPercent ?? 50) / 15),
        Math.round((clip.text.yPercent ?? 50) / 15), Math.round((Math.min(clipEnd(clip), end) - Math.max(clip.start, start)) / span * 6),
        Math.sign(clip.text.cinematicMotion.travelPercent)] as [number, number, number, number] } : {}),
    }))
    .sort((a, b) => a.phase - b.phase || Number(a.animated) - Number(b.animated))
  const edgeClip = visual.find((clip) => section === 'opening' ? clip.start <= start + 0.05 : clipEnd(clip) >= end - 0.05)
  const fade = edgeClip ? (section === 'opening' ? edgeClip.fadeIn : edgeClip.fadeOut) : 0
  return { shots: shots.map(({ role, durationShare, camera }) => ({ role, durationShare, camera })),
    graphics, edge: fade > 0.15 ? 'fade' : 'cut',
    ...(timeline.cinematicBookends?.plan[section].concept ? { concept: timeline.cinematicBookends.plan[section].concept } : {}) }
}

export function extractEditorialBoundarySignature(timeline: EditorTimeline, durationSec: number): EditorialBoundarySignature {
  const span = Math.max(0.01, Math.min(durationSec / 3, 12))
  const plan = timeline.cinematicBookends?.plan
  if (plan && plan.opening.endSec <= durationSec && plan.ending.endSec <= durationSec + 0.05) {
    return { opening: takeBoundary(timeline, 0, plan.opening.endSec, 'opening'),
      ending: takeBoundary(timeline, plan.ending.startSec, plan.ending.endSec, 'ending') }
  }
  return {
    opening: takeBoundary(timeline, 0, span, 'opening'),
    ending: takeBoundary(timeline, Math.max(0, durationSec - span), Math.max(span, durationSec), 'ending'),
  }
}

export function auditEditorialOriginality(
  current: TimelineStructuralSignature,
  previous: readonly TimelineStructuralSignature[],
): EditorialOriginalityAudit {
  const history = previous.filter((item) => item.projectId !== current.projectId)
  const similarities: EditorialOriginalityAudit['similarities'] = []
  for (const past of history) {
    if (!current.editorialBoundaries || !past.editorialBoundaries) continue
    for (const section of ['opening', 'ending'] as const) {
      const a = current.editorialBoundaries[section]
      const b = past.editorialBoundaries[section]
      const roles = new Set(a.shots.map((shot) => shot.role))
      const graphicMatch = a.graphics.length > 0 && a.graphics.length === b.graphics.length &&
        a.graphics.every((graphic, index) => Math.abs(graphic.phase - b.graphics[index]!.phase) <= 1 &&
          graphic.animated === b.graphics[index]!.animated &&
          (!graphic.layout || !b.graphics[index]!.layout || graphic.layout.every((value, component) => Math.abs(value - b.graphics[index]!.layout![component]!) <= (component === 3 ? 0 : 1))))
      const sameShots = a.shots.length >= 3 && a.shots.length === b.shots.length && a.shots.every((shot, index) =>
        shot.role === b.shots[index]!.role && shot.camera === b.shots[index]!.camera &&
        Math.abs(shot.durationShare - b.shots[index]!.durationShare) <= 0.09)
      const normalizedConcept = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
      const sameConcept = Boolean(a.concept && b.concept && normalizedConcept(a.concept) === normalizedConcept(b.concept))
      const repeatsLayeredComposition = graphicMatch && (sameConcept || (a.graphics.length >= 2 && a.graphics.every((graphic) => Boolean(graphic.layout)) &&
        a.shots.length === b.shots.length && a.shots.every((shot, index) => shot.role === b.shots[index]!.role && Math.abs(shot.durationShare - b.shots[index]!.durationShare) <= 0.12)))
      if (a.edge !== b.edge || (!repeatsLayeredComposition && (!sameShots || (roles.size < 2 && !graphicMatch) ||
          ((a.graphics.length > 0 || b.graphics.length > 0) && !graphicMatch)))) continue
      similarities.push({
        productionId: past.projectId,
        productionName: past.projectName,
        section,
        evidence: ['Ordem e duração relativa dos planos', 'Movimentos e entrada ou saída equivalentes',
          ...(graphicMatch ? ['Revelação gráfica no mesmo trecho'] : []),
          ...(sameConcept ? ['Conceito declarado equivalente'] : [])],
      })
    }
  }
  return {
    comparedProductions: history.filter((item) => Boolean(item.editorialBoundaries)).length,
    legacyProductionsWithoutSequences: history.filter((item) => !item.editorialBoundaries).length,
    similarities,
  }
}
