import fs from 'node:fs'
import path from 'node:path'
import type { EditorAsset, EditorClip, EditorProject, EditorTimeline } from '../../../shared/editor/types'
import { clipDuration, mediaTimelineDuration } from '../../../shared/editor/timelineOps'
import type { RichMusicalEditingMap } from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import { cleanMusicalSectionLabel, type DirectorProposedExpansionScene } from '../../../shared/creativeEngine/cinematicExpansion'
import { musicRepository } from '../../repositories/musicRepository'
import { MusicIntelligenceDirectorService } from '../creativeEngine/MusicIntelligenceDirectorService'

export interface EditorMusicalMap {
  map: RichMusicalEditingMap
  measuredAudio: boolean
  hasSectionMarkers: boolean
  captions: Array<{ start: number; end: number; text: string }>
}

const musicIntel = new MusicIntelligenceDirectorService()
const cache = new Map<string, { key: string; promise: Promise<EditorMusicalMap> }>()

export function groundEditorBrollProposals(
  proposals: DirectorProposedExpansionScene[],
  timing: EditorMusicalMap,
): DirectorProposedExpansionScene[] {
  if (!timing.hasSectionMarkers) return proposals
  const normalize = (label: string) => cleanMusicalSectionLabel(label).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

  return proposals.map((proposal) => {
    if (proposal.placeholderClipId || proposal.reservationId) return proposal
    const matches = timing.map.sections.filter((section) => normalize(section.label) === normalize(proposal.musicalSection))
    if (matches.length !== 1) return proposal
    const section = matches[0]!
    const timestamp = proposal.suggestedTimestampSec
    if (timestamp >= section.startSec - 0.2 && timestamp < section.endSec) return proposal
    return { ...proposal, suggestedTimestampSec: section.startSec }
  })
}

/** Escolhe o áudio que é a música: a faixa vinculada ao projeto, a faixa "master" ou, na falta delas, o clipe mais longo. */
export function pickMusicAudioClip(
  timeline: Pick<EditorTimeline, 'tracks' | 'clips'>,
  assets: EditorAsset[],
  musicPath?: string | null,
): { clip: EditorClip; asset: EditorAsset; sourcePath: string; priority: number } | undefined {
  const originalPath = musicPath ? path.resolve(musicPath) : null
  const audioTracks = new Map(timeline.tracks
    .filter((item) => item.kind === 'audio' && !item.muted)
    .map((item) => [item.id, item]))
  const audioAssets = new Map(assets.filter((item) => item.kind === 'audio').map((item) => [item.id, item]))
  return timeline.clips
    .flatMap((clip) => {
      const audioTrack = audioTracks.get(clip.trackId)
      const asset = audioAssets.get(clip.assetId)
      if (!audioTrack || !asset?.sourcePath || clip.muted || clip.volume === 0 || clipDuration(clip) <= 0) return []
      const sourcePath = path.resolve(asset.sourcePath)
      const priority = Number(sourcePath === originalPath) * 2 + Number(/\bmaster\b/i.test(audioTrack.name))
      return [{ clip, asset, sourcePath, priority }]
    })
    .sort((left, right) => right.priority - left.priority || clipDuration(right.clip) - clipDuration(left.clip))[0]
}

export function getEditorMusicalMap(project: EditorProject, assets: EditorAsset[]): Promise<EditorMusicalMap> {
  const track = project.musicTrackId ? musicRepository.get(project.musicTrackId) : null
  const originalPath = track?.originalPath ? path.resolve(track.originalPath) : null
  const master = pickMusicAudioClip(project.timeline, assets, originalPath)
  const audioPath = master?.sourcePath ?? originalPath
  const audioWindow = master ? {
    inPointSec: master.clip.inPoint,
    durationSec: clipDuration(master.clip),
    timelineStartSec: master.clip.start,
  } : undefined
  const durationSec = mediaTimelineDuration(project.timeline) || project.duration || track?.duration || 1
  const offsetSec = (audioWindow?.timelineStartSec ?? 0) - (audioWindow?.inPointSec ?? 0)
  const sourceStart = audioWindow?.inPointSec ?? 0
  const sourceEnd = sourceStart + (audioWindow?.durationSec ?? durationSec)
  const useTrackTiming = !master || master.priority > 0
  const captions = useTrackTiming ? (track?.captions ?? []).flatMap((cue) => {
    const start = Math.max(sourceStart, cue.start) + offsetSec
    const end = Math.min(sourceEnd, cue.end) + offsetSec
    return start < end ? [{ start, end, text: cue.text }] : []
  }) : []

  const timelineMarkers = (project.timeline.musicalCuts ?? []).filter((marker) =>
    (marker.kind === 'section' || marker.kind === 'instrumental') && marker.timeSec >= 0 && marker.timeSec < durationSec,
  )
  const trackMarkers = useTrackTiming ? (track?.cuts ?? []).flatMap((cut, index, cuts) => {
    const timeSec = Math.max(sourceStart, cut.start) + offsetSec
    const label = cut.section?.trim()
    const instrumental = cut.kind === 'banda' && !cut.requiresReview
    if (cut.end <= sourceStart || timeSec >= durationSec || (!label && !instrumental)) return []
    if (label && label === cuts[index - 1]?.section?.trim() && cut.start >= sourceStart && !instrumental) return []
    return [{ timeSec, label: instrumental ? (cut.probableInstrument || 'Instrumental') : label!, kind: instrumental ? 'instrumental' : 'section' }]
  }) : []
  const markers = [...(timelineMarkers.length ? timelineMarkers : trackMarkers)]
    .sort((left, right) => left.timeSec - right.timeSec)
  if (markers.length && markers[0]!.timeSec > 0.5) markers.unshift({ timeSec: 0, label: 'Abertura', kind: 'section' })

  const stat = audioPath ? fs.statSync(audioPath, { throwIfNoEntry: false }) : null
  const key = JSON.stringify([audioPath, stat?.size, stat?.mtimeMs, durationSec, audioWindow, markers, captions, project.name])
  const cached = cache.get(project.id)
  if (cached?.key === key) return cached.promise

  const promise = musicIntel.analyzeAudioForDirection({
    audioPath: stat?.isFile() ? audioPath : null,
    audioWindow,
    durationSec,
    musicalCuts: markers,
    captions,
    genreHint: project.name,
  }).then(({ map, acoustic }) => ({ map, measuredAudio: Boolean(acoustic), hasSectionMarkers: markers.length >= 2, captions }))
  cache.delete(project.id)
  cache.set(project.id, { key, promise })
  if (cache.size > 8) cache.delete(cache.keys().next().value!)
  void promise.then(({ measuredAudio }) => {
    if (!measuredAudio && stat?.isFile() && cache.get(project.id)?.promise === promise) cache.delete(project.id)
  }, () => {
    if (cache.get(project.id)?.promise === promise) cache.delete(project.id)
  })
  return promise
}
