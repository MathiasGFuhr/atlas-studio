import { sceneNumberFromFileName, sceneNumberFromVersionedLipSyncVideo } from '../lipSyncRefs'
import type { MusicSegment, MusicTrack } from '../musicAnalysis'
import type { EditorAsset, EditorClip, EditorTimeline } from './types'
import { addTrack, clipEnd, clipsInTrack, findClip, insertAssetClip, isClipEditable, MIN_CLIP_DURATION, placeClipAt } from './timelineOps'
import { autoUpgradeImageClipsToVideos } from './autoVideoUpgrade'

/** Número da cena a partir do nome do asset (`2.mp4` → 2). */
export function sceneNumberFromAsset(asset: Pick<EditorAsset, 'name' | 'sourcePath'>): number | null {
  const base = asset.sourcePath.replace(/^.*[/\\]/, '')
  const normal = sceneNumberFromFileName(asset.name) ?? sceneNumberFromFileName(base)
  if (normal != null) return normal
  return sceneNumberFromVersionedLipSyncVideo(base) ?? sceneNumberFromVersionedLipSyncVideo(asset.name)
}

/** Resolve o corte do trecho N — prefere label `Trecho N` / `N`, senão a posição N na lista. */
export function cutForScene(cuts: MusicSegment[], sceneNumber: number): MusicSegment | null {
  if (!Number.isInteger(sceneNumber) || sceneNumber < 1) return null
  const labelNumber = (cut: MusicSegment): number | null => {
    const label = String(cut.label ?? '').trim()
    const trecho = /(?:trecho|corte|cena)\s*(\d+)/i.exec(label)
    return trecho ? Number(trecho[1]) : /^\d+$/.test(label) ? Number(label) : null
  }
  const valid = (cut: MusicSegment) => Number.isFinite(cut.start) && Number.isFinite(cut.end) && cut.start >= 0 && cut.end > cut.start
  const named = cuts.filter((cut) => labelNumber(cut) === sceneNumber)
  if (named.length) return named.length === 1 && valid(named[0]) ? named[0] : null
  const byIndex = cuts[sceneNumber - 1]
  // Cortes numerados fora de ordem ou faltando: nunca use um corte com outro número.
  if (!byIndex || labelNumber(byIndex) != null || !valid(byIndex)) return null
  return byIndex
}

/** Tempo na música onde o trecho N deve começar. */
export function cutStartForScene(cuts: MusicSegment[], sceneNumber: number): number | null {
  const cut = cutForScene(cuts, sceneNumber)
  if (!cut) return null
  return Math.max(0, cut.start)
}

function fileBase(filePath: string): string {
  return filePath.replace(/^.*[/\\]/, '').toLowerCase()
}

function stem(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').toLowerCase()
}

function trackNameMatches(trackName: string, candidate: string): boolean {
  const name = trackName.trim().toLowerCase()
  const other = candidate.trim().toLowerCase()
  if (!name || !other) return false
  return name === other || name.includes(other) || other.includes(name)
}

function newestTrack(tracks: MusicTrack[]): MusicTrack | null {
  if (tracks.length === 0) return null
  if (tracks.length === 1) return tracks[0]
  return [...tracks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null
}

/** Escolhe a faixa de música cujos cortes guiam a sincronização. */
export function pickMusicTrackForSync(input: {
  tracks: MusicTrack[]
  audioAssets: Array<Pick<EditorAsset, 'name' | 'sourcePath'>>
  lipsyncProjectId?: string | null
  preferredTrackId?: string | null
  projectName?: string | null
}): MusicTrack | null {
  const withCuts = input.tracks.filter((track) => track.cuts.length > 0)
  if (withCuts.length === 0) return null

  if (input.preferredTrackId) {
    const preferred = withCuts.find((track) => track.id === input.preferredTrackId)
    if (preferred) return preferred
  }

  for (const asset of input.audioAssets) {
    const assetPath = asset.sourcePath.toLowerCase()
    const assetBase = fileBase(asset.sourcePath)
    const assetStem = stem(asset.name)
    const match = withCuts.find((track) => {
      const original = track.originalPath.toLowerCase()
      const preview = track.previewPath.toLowerCase()
      const name = track.name.trim().toLowerCase()
      return (
        assetPath === original ||
        assetPath === preview ||
        assetBase === fileBase(track.originalPath) ||
        assetBase === fileBase(track.previewPath) ||
        trackNameMatches(name, assetStem)
      )
    })
    if (match) return match
  }

  const projectName = input.projectName?.trim() || ''
  if (projectName) {
    const byProjectName = withCuts.filter((track) => trackNameMatches(track.name, projectName))
    const named = newestTrack(byProjectName)
    if (named) return named
  }

  if (input.lipsyncProjectId) {
    const inProject = withCuts.filter((track) => track.projectId === input.lipsyncProjectId)
    const linked = newestTrack(inProject)
    if (linked) return linked
  }

  if (withCuts.length === 1) return withCuts[0]
  return null
}

export type SyncClipResult =
  | { ok: true; start: number; sceneNumber: number; trackName: string }
  | { ok: false; reason: string }

/** Onde a música começa na timeline (clip.start do áudio correspondente). */
export function musicClipStartOnTimeline(input: {
  timeline: EditorTimeline
  assets: Map<string, Pick<EditorAsset, 'name' | 'sourcePath' | 'kind'>>
  track: MusicTrack
}): number {
  const original = input.track.originalPath.toLowerCase()
  const preview = input.track.previewPath.toLowerCase()
  const name = input.track.name.trim().toLowerCase()
  for (const clip of input.timeline.clips) {
    const asset = input.assets.get(clip.assetId)
    if (!asset || asset.kind !== 'audio') continue
    const path = asset.sourcePath.toLowerCase()
    const base = fileBase(asset.sourcePath)
    const assetStem = stem(asset.name)
    if (
      path === original ||
      path === preview ||
      base === fileBase(input.track.originalPath) ||
      base === fileBase(input.track.previewPath) ||
      assetStem === name ||
      assetStem.includes(name) ||
      name.includes(assetStem)
    ) {
      return Math.max(0, clip.start)
    }
  }
  return 0
}

export function planClipMusicSync(input: {
  clip: EditorClip
  asset: EditorAsset
  track: MusicTrack
  /** Deslocamento da música na timeline (em geral o start do clipe de áudio). */
  musicOffset?: number
}): SyncClipResult {
  const sceneNumber = sceneNumberFromAsset(input.asset)
  if (sceneNumber == null) {
    return {
      ok: false,
      reason: 'Não deu para identificar o número do trecho (use nomes como 1.mp4, 2.mp4).',
    }
  }
  const cutStart = cutStartForScene(input.track.cuts, sceneNumber)
  if (cutStart == null) {
    return {
      ok: false,
      reason: `Não há corte ${sceneNumber} na música "${input.track.name}".`,
    }
  }
  const offset = Number.isFinite(input.musicOffset) ? Math.max(0, input.musicOffset ?? 0) : 0
  return {
    ok: true,
    start: cutStart + offset,
    sceneNumber,
    trackName: input.track.name,
  }
}

/** Move o clipe para o tempo exato do corte na música (permite buracos na faixa). */
export function syncClipToMusicStart(timeline: EditorTimeline, clipId: string, start: number): EditorTimeline {
  return placeClipAt(timeline, clipId, start)
}

/** Identidade da faixa pelo caminho completo, não pelo número/nome de outro projeto. */
export function musicAssetMatchesTrack(asset: Pick<EditorAsset, 'sourcePath' | 'kind'>, track: Pick<MusicTrack, 'originalPath' | 'previewPath'>): boolean {
  const normalize = (value: string) => value.trim().replace(/\\/g, '/').toLowerCase()
  const source = normalize(asset.sourcePath)
  return asset.kind === 'audio' && !!source && [track.originalPath, track.previewPath].some(p => !!p && normalize(p) === source)
}

export type MusicSyncPlacement = { start: number; inPoint: number; outPoint: number }

/** Projeta o intervalo na MÚSICA ORIGINAL para a janela efetiva do áudio na timeline.
 * Se a música foi aparada, corta também o início do vídeo. Nunca alonga a fonte.
 * Uma mesma passagem repetida/fragmentada em diferentes clipes é ambígua. */
export function mapMusicPlacementToTimeline(input: {
  musicClips: Array<Pick<EditorClip, 'start' | 'inPoint' | 'outPoint'>>
  sourceStart: number
  duration: number
  videoDuration: number
  /** Pré-roll no início do vídeo antes de `sourceStart` (aparado no `inPoint`). */
  sourceTrimStart?: number
}): MusicSyncPlacement | null {
  const { sourceStart, duration, videoDuration } = input
  const trimStart = Number.isFinite(input.sourceTrimStart) ? Math.max(0, input.sourceTrimStart ?? 0) : 0
  const usableVideoDuration = videoDuration - trimStart
  if (![sourceStart, duration, videoDuration].every(Number.isFinite) || sourceStart < 0 || duration <= 0 || usableVideoDuration <= 0) return null
  const sourceEnd = sourceStart + Math.min(duration, usableVideoDuration)
  const ranges = input.musicClips.flatMap(clip => {
    if (![clip.start, clip.inPoint, clip.outPoint].every(Number.isFinite)) return []
    const from = Math.max(sourceStart, clip.inPoint)
    const to = Math.min(sourceEnd, clip.outPoint)
    if (to - from < MIN_CLIP_DURATION - 1e-6) return []
    const round = (value: number) => Math.round(value * 1000) / 1000
    return [{
      start: round(Math.max(0, clip.start + from - clip.inPoint)),
      inPoint: round(trimStart + (from - sourceStart)),
      outPoint: round(trimStart + (to - sourceStart)),
    }]
  })
  if (ranges.length <= 1) return ranges[0] ?? null
  // Dividir o master em dois clipes consecutivos não muda a sincronia.
  // Só unifica janelas realmente contíguas na fonte E na timeline.
  ranges.sort((a, b) => a.inPoint - b.inPoint)
  const merged = { ...ranges[0] }
  for (const next of ranges.slice(1)) {
    if (Math.abs(next.inPoint - merged.outPoint) > 0.0011 ||
        Math.abs(next.start - (merged.start + merged.outPoint - merged.inPoint)) > 0.0011) return null
    merged.outPoint = next.outPoint
  }
  return merged
}

/** Reposiciona apenas o clipe solicitado; respeita travas e permite escolher se mantém ou silencia o áudio do vídeo. */
export function applyMusicSyncPlacement(
  timeline: EditorTimeline,
  clipId: string,
  placement: MusicSyncPlacement,
  options?: { muteVideo?: boolean },
): EditorTimeline {
  const clip = findClip(timeline, clipId)
  if (!clip || !isClipEditable(timeline, clip) || clip.aiSlot?.manuallyLockedVersion) return timeline
  const muteVideo = options?.muteVideo ?? true
  return {
    ...timeline,
    clips: timeline.clips.map(item =>
      item.id === clipId
        ? {
            ...item,
            ...placement,
            syncAnchorSec: Math.round((placement.start - placement.inPoint) * 1000) / 1000,
            muted: muteVideo,
            ...(!muteVideo && item.volume <= 0 ? { volume: 1 } : {}),
          }
        : item,
    ),
  }
}

/** Escolhe a faixa de vídeo mais baixa sem sobreposição no intervalo `[start, end]`, ou cria nova acima. */
function resolveNonOverlappingVideoTrack(
  timeline: EditorTimeline,
  start: number,
  duration: number,
): { timeline: EditorTimeline; trackId: string } {
  const end = start + Math.max(MIN_CLIP_DURATION, duration)
  const tolerance = 0.02
  // Faixas de vídeo ficam empilhadas do topo para a base; percorre da base (Vídeo 1) para cima.
  const unlockedVideoTracks = [...timeline.tracks]
    .reverse()
    .filter((track) => track.kind === 'video' && !track.locked)
  for (const track of unlockedVideoTracks) {
    const existing = clipsInTrack(timeline, track.id)
    const collides = existing.some((clip) => clip.start < end - tolerance && clipEnd(clip) > start + tolerance)
    if (!collides) return { timeline, trackId: track.id }
  }
  return addTrack(timeline, 'video')
}

/** Único caminho de aplicação usado pelo download e pelo botão Sincronizar.
 * Preserva a edição atual e só altera um take quando seu intervalo foi confirmado. */
export function applyAlignedVideoToTimeline(input: {
  timeline: EditorTimeline
  asset: EditorAsset
  assets: EditorAsset[]
  musicClips: Array<Pick<EditorClip, 'start' | 'inPoint' | 'outPoint'>>
  sourceStart: number
  duration: number
  /** Pré-roll no início do vídeo antes de `sourceStart` (aparado no `inPoint`). */
  sourceTrimStart?: number
  /** Quando `false`, preserva o áudio original do vídeo (`muted: false`, `volume >= 1`). Padrão `true` no ingest automático. */
  muteVideo?: boolean
  /** Faixa de destino explícita (opcional; usado pelo Live Director para separar Cantor / Banda / Plateia / B-Roll). */
  trackId?: string | null
}): { timeline: EditorTimeline; clipId: string; start: number; action: 'moved' | 'inserted' | 'replaced' } | null {
  if (input.asset.kind !== 'video' || input.asset.available === false) return null
  const placement = mapMusicPlacementToTimeline({
    musicClips: input.musicClips,
    sourceStart: input.sourceStart,
    duration: input.duration,
    videoDuration: input.asset.duration,
    sourceTrimStart: input.sourceTrimStart,
  })
  if (!placement) return null
  let timeline = input.timeline
  const existing = timeline.clips.filter(clip => clip.assetId === input.asset.id)
  if (existing.length > 1) return null // preserva takes divididos/repetidos intencionalmente
  let clipId = existing[0]?.id
  let action: 'moved' | 'inserted' | 'replaced' = 'moved'
  if (!clipId) {
    const upgraded = autoUpgradeImageClipsToVideos(timeline, input.assets, { candidateVideos: [input.asset] })
    if (upgraded.upgradedCount > 1) return null
    if (upgraded.upgradedCount === 1 && upgraded.upgraded[0]) {
      timeline = upgraded.timeline
      clipId = upgraded.upgraded[0].clipId
      action = 'replaced'
    } else {
      let targetTrackId = input.trackId ?? null
      if (!targetTrackId) {
        const picked = resolveNonOverlappingVideoTrack(timeline, placement.start, placement.outPoint - placement.inPoint)
        timeline = picked.timeline
        targetTrackId = picked.trackId
      }
      const inserted = insertAssetClip(timeline, input.asset, {
        ...(targetTrackId ? { trackId: targetTrackId } : {}),
        start: placement.start,
        exactStart: true,
      })
      timeline = inserted.timeline
      clipId = inserted.clipId
      action = 'inserted'
    }
  }
  const clip = findClip(timeline, clipId)
  if (!clip || !isClipEditable(timeline, clip) || clip.aiSlot?.manuallyLockedVersion) return null
  let synced = applyMusicSyncPlacement(timeline, clipId, placement, { muteVideo: input.muteVideo })
  if (input.trackId && clip.trackId !== input.trackId) {
    synced = {
      ...synced,
      clips: synced.clips.map((c) => (c.id === clipId ? { ...c, trackId: input.trackId! } : c)),
    }
  }
  return { timeline: synced, clipId, start: placement.start, action }
}
