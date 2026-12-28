import fs from 'node:fs'
import path from 'node:path'
import type {
  LiveDirectorBrollKind,
  LiveDirectorLayerAScene,
  LiveDirectorProjectPlan,
} from '../../../shared/liveDirector/contracts'
import type { EditorAsset, EditorClip, EditorTimeline, EditorTrack } from '../../../shared/editor/types'
import {
  findClip,
  insertAssetClip,
  isClipEditable,
  makeTrack,
} from '../../../shared/editor/timelineOps'
import { getUserDataPath } from '../../paths'

export type LiveDirectorEditorTrackSlot = 'singer' | 'band' | 'audience' | 'broll'

/**
 * Ordem visual no Editor (índice 0 = topo, maior z-index, cobre as faixas abaixo):
 * 1) B-Roll · Palco e Luzes (topo)
 * 2) Plateia · Fãs
 * 3) Banda · Instrumentos
 * 4) LipSync · Cantor (base contínua)
 */
export const LIVE_DIRECTOR_EDITOR_TRACK_ORDER: readonly LiveDirectorEditorTrackSlot[] = [
  'broll',
  'audience',
  'band',
  'singer',
] as const

export const LIVE_DIRECTOR_EDITOR_TRACK_NAMES: Record<LiveDirectorEditorTrackSlot, string> = {
  broll: 'B-Roll · Palco e Luzes',
  audience: 'Plateia · Fãs',
  band: 'Banda · Instrumentos',
  singer: 'LipSync · Cantor',
}

function roundTime(v: number): number {
  return Math.round(Math.max(0, v) * 1000) / 1000
}

export function classifyLiveDirectorLayerATrack(
  scene: Pick<LiveDirectorLayerAScene, 'requiresLipSync'>,
): LiveDirectorEditorTrackSlot {
  return scene.requiresLipSync ? 'singer' : 'band'
}

export function classifyLiveDirectorLayerBTrack(kind: LiveDirectorBrollKind): LiveDirectorEditorTrackSlot {
  if (kind === 'guitar_solo' || kind === 'band_interaction' || kind === 'instrument_close') return 'band'
  if (kind === 'audience_singing' || kind === 'fan_reaction') return 'audience'
  return 'broll'
}

function matchesSlotName(trackName: string, slot: LiveDirectorEditorTrackSlot): boolean {
  const norm = trackName.trim().toLowerCase()
  if (norm === LIVE_DIRECTOR_EDITOR_TRACK_NAMES[slot].toLowerCase()) return true
  if (slot === 'singer') return norm.startsWith('lipsync') && norm.includes('cantor')
  if (slot === 'band') return norm.startsWith('banda')
  if (slot === 'audience') return norm.startsWith('plateia')
  if (slot === 'broll') return norm.startsWith('b-roll') || norm.startsWith('broll')
  return false
}

function isTopOverlayVideoTrack(track: EditorTrack): boolean {
  if (track.kind !== 'video') return false
  return /overlay\s+gr[aá]fico|code\s+lab/i.test(track.name)
}

/**
 * Garante as 4 faixas de vídeo dedicadas do Live Director na ordem de empilhamento correta
 * (B-Roll > Plateia > Banda > LipSync Cantor na base), preservando faixas de texto, efeito,
 * overlay gráfico e áudio já existentes.
 */
export function ensureLiveDirectorEditorTracks(timeline: EditorTimeline): {
  timeline: EditorTimeline
  trackIds: Record<LiveDirectorEditorTrackSlot, string>
} {
  const existingTracks = timeline.tracks.map((t) => ({ ...t }))
  const found: Partial<Record<LiveDirectorEditorTrackSlot, EditorTrack>> = {}

  for (const slot of LIVE_DIRECTOR_EDITOR_TRACK_ORDER) {
    const match = existingTracks.find((t) => t.kind === 'video' && matchesSlotName(t.name, slot))
    if (match) found[slot] = match
  }

  // Reaproveita a faixa padrão `Vídeo 1` como `LipSync · Cantor` para não duplicar faixa vazia.
  if (!found.singer) {
    const defaultVideo = existingTracks.find(
      (t) =>
        t.kind === 'video' &&
        !t.locked &&
        /^(v[ií]deo\s*1|video\s*1)$/i.test(t.name.trim()) &&
        !Object.values(found).some((f) => f?.id === t.id),
    )
    if (defaultVideo) {
      defaultVideo.name = LIVE_DIRECTOR_EDITOR_TRACK_NAMES.singer
      found.singer = defaultVideo
    }
  }

  const slotTracks: Record<LiveDirectorEditorTrackSlot, EditorTrack> = {
    broll: found.broll ?? makeTrack('video', LIVE_DIRECTOR_EDITOR_TRACK_NAMES.broll),
    audience: found.audience ?? makeTrack('video', LIVE_DIRECTOR_EDITOR_TRACK_NAMES.audience),
    band: found.band ?? makeTrack('video', LIVE_DIRECTOR_EDITOR_TRACK_NAMES.band),
    singer: found.singer ?? makeTrack('video', LIVE_DIRECTOR_EDITOR_TRACK_NAMES.singer),
  }
  const slotTrackIds = new Set(Object.values(slotTracks).map((t) => t.id))

  const topTracks: EditorTrack[] = []
  const otherVideoTracks: EditorTrack[] = []
  const audioTracks: EditorTrack[] = []
  for (const track of existingTracks) {
    if (slotTrackIds.has(track.id)) continue
    if (track.kind === 'audio') {
      audioTracks.push(track)
    } else if (track.kind === 'text' || track.kind === 'effect' || isTopOverlayVideoTrack(track)) {
      topTracks.push(track)
    } else {
      otherVideoTracks.push(track)
    }
  }

  const orderedTracks: EditorTrack[] = [
    ...topTracks,
    slotTracks.broll,
    slotTracks.audience,
    slotTracks.band,
    slotTracks.singer,
    ...otherVideoTracks,
    ...audioTracks,
  ]

  return {
    timeline: { ...timeline, tracks: orderedTracks },
    trackIds: {
      broll: slotTracks.broll.id,
      audience: slotTracks.audience.id,
      band: slotTracks.band.id,
      singer: slotTracks.singer.id,
    },
  }
}

/**
 * Insere ou atualiza um clipe de vídeo em uma das 4 faixas do Live Director, sempre com áudio
 * mutado (`muted: true, volume: 0`) para preservar o áudio master limpo.
 * Se `preserveExistingStart` for true e o ativo já estiver posicionado (ex.: alinhado por PCM),
 * preserva seu tempo exato e apenas garante a faixa correta.
 */
export function upsertLiveDirectorEditorClip(
  timeline: EditorTimeline,
  input: {
    asset: Pick<EditorAsset, 'id' | 'kind' | 'duration'>
    trackId: string
    start: number
    duration: number
    preserveExistingStart?: boolean
  },
): { timeline: EditorTimeline; clipId: string; start: number } | null {
  if (input.asset.kind !== 'video') return null
  const safeStart = roundTime(input.start)
  const assetDur = Math.max(0.1, Number(input.asset.duration) || input.duration || 0.1)
  const targetDur = roundTime(Math.max(0.1, Math.min(assetDur, Math.max(0.1, input.duration))))

  const existing = timeline.clips.filter((c) => c.assetId === input.asset.id)
  if (existing.length > 1) return null

  if (existing.length === 1) {
    const curr = existing[0]!
    if (!isClipEditable(timeline, curr) || curr.aiSlot?.manuallyLockedVersion) return null
    const nextStart = input.preserveExistingStart ? curr.start : safeStart
    const nextIn = input.preserveExistingStart ? curr.inPoint : 0
    const nextOut = input.preserveExistingStart ? curr.outPoint : targetDur
    const nextClips: EditorClip[] = timeline.clips.map((c) =>
      c.id === curr.id
        ? {
            ...c,
            trackId: input.trackId,
            start: nextStart,
            inPoint: nextIn,
            outPoint: nextOut,
            muted: true,
            volume: 0,
            fit: 'cover',
          }
        : c,
    )
    return { timeline: { ...timeline, clips: nextClips }, clipId: curr.id, start: nextStart }
  }

  const inserted = insertAssetClip(timeline, input.asset, {
    trackId: input.trackId,
    start: safeStart,
    exactStart: true,
  })
  const created = findClip(inserted.timeline, inserted.clipId)
  if (!created) return null
  const nextClips: EditorClip[] = inserted.timeline.clips.map((c) =>
    c.id === inserted.clipId
      ? {
          ...c,
          trackId: input.trackId,
          start: safeStart,
          inPoint: 0,
          outPoint: targetDur,
          muted: true,
          volume: 0,
          fit: 'cover',
        }
      : c,
  )
  return {
    timeline: { ...inserted.timeline, clips: nextClips },
    clipId: inserted.clipId,
    start: safeStart,
  }
}

export interface LiveDirectorComfyIngestTarget {
  layer: 'A' | 'B'
  slot: LiveDirectorEditorTrackSlot
  startSec: number
  durationSec: number
  /** Na Camada B (Áudio 2 sem vocal), usa diretamente o timestamp do roteiro sem exigir match PCM vocal. */
  usePlanTimingDirectly: boolean
  /** Take escolhido pela pessoa para a cena; um take novo não o substitui. */
  chosenTakePath?: string | null
}

function readLiveDirectorPlanFast(musicProjectId: string, userDataDir?: string): LiveDirectorProjectPlan | null {
  try {
    const safeId = musicProjectId.replace(/[^a-zA-Z0-9_-]/g, '_')
    const root = userDataDir ?? getUserDataPath()
    const file = path.join(root, 'live-director', `${safeId}.json`)
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as LiveDirectorProjectPlan
    if (!parsed || parsed.schemaVersion !== 1 || !parsed.direction) return null
    return parsed
  } catch {
    return null
  }
}

/**
 * Resolve em qual das 4 faixas do Live Director um vídeo recém-baixado do ComfyUI/RunPod
 * deve entrar no Editor. Retorna `null` imediatamente para projetos que não são do Live Director
 * (preservando 100% o comportamento legado do Editor).
 */
export function resolveLiveDirectorComfyIngestTarget(input: {
  musicProjectId: string
  videoPath: string
  audioPath?: string | null
  sceneNumber: number
  userDataDir?: string
}): LiveDirectorComfyIngestTarget | null {
  const plan = readLiveDirectorPlanFast(input.musicProjectId, input.userDataDir)
  if (!plan?.direction) return null

  const normVideo = path.resolve(input.videoPath).replace(/\\/g, '/').toLowerCase()
  const normAudio = String(input.audioPath ?? '').replace(/\\/g, '/').toLowerCase()
  const isLayerB =
    normVideo.includes('/lipsync-broll/') ||
    normAudio.includes('/camada-b-audio-2-sem-vocal/') ||
    normAudio.includes('/live-director-audio/layer-b/')

  if (isLayerB) {
    const runpodBrolls = plan.direction.layerB.filter((s) => s.audioSource === 'instrumental_no_vocals')
    const matched =
      runpodBrolls[input.sceneNumber - 1] ??
      plan.direction.layerB.find((s) => s.index === input.sceneNumber)
    if (!matched) return null
    return {
      layer: 'B',
      slot: classifyLiveDirectorLayerBTrack(matched.kind),
      startSec: matched.startSec,
      durationSec: Math.max(0.1, matched.durationSec || matched.endSec - matched.startSec),
      usePlanTimingDirectly: true,
      chosenTakePath: matched.videoPath ?? null,
    }
  }

  // Em lote unificado A+B na pasta `lipsync/`, cenas da Camada B levam `runpodSceneNumber` (ex.: 25..34).
  const matchedCombinedB = plan.direction.layerB.find(
    (s) => s.audioSource === 'instrumental_no_vocals' && s.runpodSceneNumber === input.sceneNumber,
  )
  if (matchedCombinedB) {
    return {
      layer: 'B',
      slot: classifyLiveDirectorLayerBTrack(matchedCombinedB.kind),
      startSec: matchedCombinedB.startSec,
      durationSec: Math.max(0.1, matchedCombinedB.durationSec || matchedCombinedB.endSec - matchedCombinedB.startSec),
      usePlanTimingDirectly: true,
    }
  }

  const matchedA =
    plan.direction.layerA.find((s) => s.runpodSceneNumber === input.sceneNumber) ??
    plan.direction.layerA.find((s) => s.cutNumber === input.sceneNumber) ??
    plan.direction.layerA[input.sceneNumber - 1]
  if (!matchedA) return null
  return {
    layer: 'A',
    slot: classifyLiveDirectorLayerATrack(matchedA),
    startSec: matchedA.startSec,
    durationSec: Math.max(0.1, matchedA.durationSec || matchedA.endSec - matchedA.startSec),
    usePlanTimingDirectly: false,
    chosenTakePath: matchedA.videoPath ?? null,
  }
}
