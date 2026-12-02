import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorAsset,
  type EditorClip,
  type EditorTimeline,
} from '../editor/types'
import {
  clipDuration,
  clipEnd,
  clipsInTrack,
  createEditorId,
  findClip,
  findTrack,
  isEffectClip,
  isPlaceholderClip,
  isTextClip,
  makeTrack,
  rangesOverlap,
} from '../editor/timelineOps'
import { roundTime } from '../audio/time'
import type { TimelinePatchAction } from './contracts'

export interface TimelineValidationIssue {
  severity: 'error' | 'warning'
  code: string
  message: string
}

export interface TimelineValidationReport {
  valid: boolean
  masterDuration: number
  visualCoverageSec: number
  uncoveredRanges: Array<{ start: number; end: number }>
  missingAssetIds: string[]
  issues: TimelineValidationIssue[]
}

function ensureVocalBaseTrack(timeline: EditorTimeline): {
  timeline: EditorTimeline
  trackId: string
} {
  const videoTracks = timeline.tracks.filter((t) => t.kind === 'video' && !t.locked)
  // No modelo EditorTimeline, a primeira faixa de vídeo da lista fica POR CIMA na composição;
  // logo a faixa vocal base é a última faixa de vídeo editável.
  if (videoTracks.length > 0) {
    return { timeline, trackId: videoTracks[videoTracks.length - 1]!.id }
  }
  const track = makeTrack('video', 'Vídeo Principal (LipSync)')
  return {
    timeline: { ...timeline, tracks: [track, ...timeline.tracks] },
    trackId: track.id,
  }
}

function ensureBrollOverlayTrack(
  timeline: EditorTimeline,
  vocalTrackId: string,
): { timeline: EditorTimeline; trackId: string } {
  const vocalIdx = timeline.tracks.findIndex((t) => t.id === vocalTrackId)
  // Procura faixa de vídeo ACIMA (índice menor) da faixa vocal base
  for (let i = 0; i < (vocalIdx >= 0 ? vocalIdx : timeline.tracks.length); i += 1) {
    const candidate = timeline.tracks[i]!
    if (candidate.kind === 'video' && !candidate.locked) {
      return { timeline, trackId: candidate.id }
    }
  }
  const brollTrack = makeTrack('video', 'B-roll Overlay')
  const tracks = [...timeline.tracks]
  const insertAt = vocalIdx >= 0 ? vocalIdx : 0
  tracks.splice(insertAt, 0, brollTrack)
  return {
    timeline: { ...timeline, tracks },
    trackId: brollTrack.id,
  }
}

/**
 * Aplica uma sequência de operações tipadas na timeline nativa de forma atômica (em memória):
 * - Respeita `clip.locked === true` (recusa sobrescrever ou substituir clipes protegidos).
 * - Aplica `inPoint = syncOffsetSec` e `outPoint = syncOffsetSec + (editEnd - editStart)` nas cenas vocais,
 *   removendo a margem de geração sem deslocar a boca.
 * - Coloca B-rolls em trilha de vídeo superior (overlay) com áudio mutado, preservando o master e o lipsync base.
 */
export function applyTimelinePatchOperations(input: {
  timeline: EditorTimeline
  assetsById: ReadonlyMap<string, EditorAsset>
  operations: TimelinePatchAction[]
}): { timeline: EditorTimeline; touchedClipIds: string[] } {
  let next: EditorTimeline = {
    ...input.timeline,
    tracks: input.timeline.tracks.map((t) => ({ ...t })),
    clips: input.timeline.clips.map((c) => ({ ...c })),
    watermarks: input.timeline.watermarks.map((w) => ({ ...w })),
  }
  const touchedClipIds: string[] = []

  for (const op of input.operations) {
    if (op.op === 'place_synced_vocal_clip') {
      const asset = input.assetsById.get(op.assetId)
      if (!asset) {
        throw new Error(`Asset "${op.assetId}" não encontrado no projeto do Editor.`)
      }
      if (op.editEnd <= op.editStart) {
        throw new Error('editEnd deve ser maior que editStart.')
      }
      const editDuration = roundTime(op.editEnd - op.editStart, 3)
      const inPoint = roundTime(Math.max(0, op.syncOffsetSec), 3)
      const outPoint = roundTime(inPoint + editDuration, 3)
      if (asset.kind === 'video' && asset.duration > 0 && outPoint > asset.duration + 0.08) {
        throw new Error(
          `Duração do vídeo (${asset.duration.toFixed(2)}s) insuficiente para cobrir offset ${inPoint.toFixed(2)}s + edição ${editDuration.toFixed(2)}s.`,
        )
      }

      const base = ensureVocalBaseTrack(next)
      next = base.timeline
      const existingInTrack = clipsInTrack(next, base.trackId)
      const overlapping = existingInTrack.filter((c) =>
        rangesOverlap(op.editStart, op.editEnd, c.start, clipEnd(c)),
      )
      if (overlapping.some((c) => c.locked)) {
        throw new Error(
          `Conflito em [${op.editStart.toFixed(2)}s..${op.editEnd.toFixed(2)}s]: há um clipe bloqueado pelo usuário nesta posição.`,
        )
      }

      const overIds = new Set(overlapping.map((c) => c.id))
      const newClip: EditorClip = {
        id: createEditorId(),
        assetId: asset.id,
        trackId: base.trackId,
        start: roundTime(op.editStart, 3),
        inPoint,
        outPoint: asset.duration > 0 ? Math.min(roundTime(asset.duration, 3), outPoint) : outPoint,
        sourceDuration: asset.kind === 'image' ? null : asset.duration || outPoint,
        volume: 1,
        muted: true, // Áudio do clipe de vídeo fica mutado; o áudio master comanda a música
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: 0,
        fadeOut: 0,
        effects: [],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
        locked: op.lockClip ? true : undefined,
      }

      next = {
        ...next,
        clips: [...next.clips.filter((c) => !overIds.has(c.id)), newClip],
      }
      touchedClipIds.push(newClip.id)
      continue
    }

    if (op.op === 'place_broll_overlay') {
      const asset = input.assetsById.get(op.assetId)
      if (!asset) {
        throw new Error(`Asset de B-roll "${op.assetId}" não encontrado no projeto do Editor.`)
      }
      const base = ensureVocalBaseTrack(next)
      const overlay = ensureBrollOverlayTrack(base.timeline, base.trackId)
      next = overlay.timeline

      const end = roundTime(op.start + op.duration, 3)
      const existingOverlay = clipsInTrack(next, overlay.trackId)
      const overlapping = existingOverlay.filter((c) =>
        rangesOverlap(op.start, end, c.start, clipEnd(c)),
      )
      if (overlapping.some((c) => c.locked)) {
        throw new Error(
          `Conflito de B-roll em [${op.start.toFixed(2)}s..${end.toFixed(2)}s]: há um clipe bloqueado na trilha de overlay.`,
        )
      }

      const inPoint = roundTime(Math.max(0, op.inPoint), 3)
      const outPoint = roundTime(inPoint + op.duration, 3)
      const overIds = new Set(overlapping.map((c) => c.id))
      const brollClip: EditorClip = {
        id: createEditorId(),
        assetId: asset.id,
        trackId: overlay.trackId,
        start: roundTime(op.start, 3),
        inPoint,
        outPoint: asset.kind === 'video' && asset.duration > 0 ? Math.min(roundTime(asset.duration, 3), outPoint) : outPoint,
        sourceDuration: asset.kind === 'image' ? null : asset.duration || outPoint,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: op.fadeIn,
        fadeOut: op.fadeOut,
        effects: [],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
      }

      next = {
        ...next,
        clips: [...next.clips.filter((c) => !overIds.has(c.id)), brollClip],
      }
      touchedClipIds.push(brollClip.id)
      continue
    }

    if (op.op === 'set_clip_lock') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === op.clipId ? { ...c, locked: op.locked ? true : undefined } : c,
        ),
      }
      touchedClipIds.push(op.clipId)
      continue
    }

    if (op.op === 'replace_clip_asset') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      if (target.locked) {
        throw new Error(`O clipe "${op.clipId}" está bloqueado pelo usuário e não pode ser substituído pela IA.`)
      }
      const track = findTrack(next, target.trackId)
      if (track?.locked) {
        throw new Error(`A trilha "${track.name}" está bloqueada.`)
      }
      const newAsset = input.assetsById.get(op.newAssetId)
      if (!newAsset) throw new Error(`Novo asset "${op.newAssetId}" não encontrado.`)

      const targetDur = clipDuration(target)
      const nextIn = roundTime(op.inPoint ?? 0, 3)
      const nextOut = roundTime(nextIn + targetDur, 3)
      if (newAsset.kind === 'video' && newAsset.duration > 0 && nextOut > newAsset.duration + 0.08) {
        throw new Error(
          `Novo asset "${newAsset.name}" (${newAsset.duration.toFixed(2)}s) é mais curto que o espaço do clipe (${targetDur.toFixed(2)}s).`,
        )
      }

      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === op.clipId
            ? {
                ...c,
                assetId: newAsset.id,
                inPoint: nextIn,
                outPoint:
                  newAsset.kind === 'video' && newAsset.duration > 0
                    ? Math.min(roundTime(newAsset.duration, 3), nextOut)
                    : nextOut,
                sourceDuration: newAsset.kind === 'image' ? null : newAsset.duration || nextOut,
              }
            : c,
        ),
      }
      touchedClipIds.push(op.clipId)
    }
  }

  return { timeline: next, touchedClipIds }
}

/**
 * Valida os critérios de aceite da Seção 05 e Seção 13:
 * - Todos os assets referenciados existem e estão disponíveis.
 * - O áudio master está presente e não mutado.
 * - As trilhas visíveis de vídeo cobrem 100% da duração do master sem lacunas acidentais (> 80ms).
 * - Clipes de vídeo sobrepostos à música estão mutados para não duplicar/deslocar o vocal.
 */
export function validateTimelineAgainstMaster(input: {
  timeline: EditorTimeline
  assetsById: ReadonlyMap<string, EditorAsset>
  expectedMasterDuration?: number | null
}): TimelineValidationReport {
  const issues: TimelineValidationIssue[] = []
  const missingAssetIds: string[] = []
  let placeholderClipsCount = 0
  let provisionalMediaCount = 0
  let needsCorrectionCount = 0

  for (const clip of input.timeline.clips) {
    if (isEffectClip(clip) || isTextClip(clip)) continue
    if (isPlaceholderClip(clip)) {
      placeholderClipsCount += 1
      continue
    }
    if (clip.aiSlot?.slotStatus === 'provisional') {
      provisionalMediaCount += 1
    } else if (clip.aiSlot?.slotStatus === 'needs_correction') {
      needsCorrectionCount += 1
    }
    const asset = input.assetsById.get(clip.assetId)
    if (!asset || asset.available === false) {
      missingAssetIds.push(clip.assetId)
    }
  }
  if (placeholderClipsCount > 0) {
    issues.push({
      severity: 'error',
      code: 'TIMELINE_PENDING_PLACEHOLDERS',
      message: `${placeholderClipsCount} cena(s) ainda aguardam geração de mídia na timeline progressiva.`,
    })
  }
  if (needsCorrectionCount > 0) {
    issues.push({
      severity: 'warning',
      code: 'TIMELINE_NEEDS_CORRECTION',
      message: `${needsCorrectionCount} cena(s) reprovada(s) no QC necessitam de revisão ou correção.`,
    })
  }
  if (provisionalMediaCount > 0) {
    issues.push({
      severity: 'warning',
      code: 'TIMELINE_PROVISIONAL_MEDIA',
      message: `${provisionalMediaCount} cena(s) ainda estão com mídia provisória (QC pendente ou frame estático).`,
    })
  }
  if (missingAssetIds.length > 0) {
    issues.push({
      severity: 'error',
      code: 'TIMELINE_MISSING_ASSETS',
      message: `${missingAssetIds.length} clipe(s) apontam para arquivos inexistentes ou indisponíveis.`,
    })
  }

  const audioTrackIds = new Set(
    input.timeline.tracks.filter((t) => t.kind === 'audio' && !t.muted && !t.hidden).map((t) => t.id),
  )
  const audioClips = input.timeline.clips.filter((c) => audioTrackIds.has(c.trackId) && !c.muted)
  if (audioClips.length === 0) {
    issues.push({
      severity: 'error',
      code: 'TIMELINE_NO_MASTER_AUDIO',
      message: 'Nenhum áudio master ativo encontrado nas trilhas de áudio da timeline.',
    })
  }

  const inferredMasterDuration = audioClips.reduce((max, c) => Math.max(max, clipEnd(c)), 0)
  const masterDuration = roundTime(
    input.expectedMasterDuration && input.expectedMasterDuration > 0
      ? input.expectedMasterDuration
      : inferredMasterDuration,
    3,
  )

  const visibleVideoTrackIds = new Set(
    input.timeline.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id),
  )
  const visualClips = input.timeline.clips
    .filter((c) => visibleVideoTrackIds.has(c.trackId) && c.role === 'media' && !isPlaceholderClip(c))
    .sort((a, b) => a.start - b.start || clipEnd(a) - clipEnd(b))

  for (const vClip of visualClips) {
    const asset = input.assetsById.get(vClip.assetId)
    if (asset?.kind === 'video' && asset.hasAudio && !vClip.muted && audioClips.length > 0) {
      issues.push({
        severity: 'warning',
        code: 'VIDEO_CLIP_AUDIO_UNMUTED',
        message: `O clipe de vídeo "${asset.name}" está com áudio aberto sobre o master (risco de eco/desfase vocal).`,
      })
    }
  }

  // Merge visual intervals across all visible video tracks (base + B-roll overlays)
  const intervals: Array<{ start: number; end: number }> = []
  for (const c of visualClips) {
    const s = Math.max(0, c.start)
    const e = Math.min(masterDuration > 0 ? masterDuration : clipEnd(c), clipEnd(c))
    if (e <= s) continue
    if (intervals.length === 0) {
      intervals.push({ start: s, end: e })
      continue
    }
    const prev = intervals[intervals.length - 1]!
    if (s <= prev.end + 0.08) {
      prev.end = Math.max(prev.end, e)
    } else {
      intervals.push({ start: s, end: e })
    }
  }

  const uncoveredRanges: Array<{ start: number; end: number }> = []
  if (masterDuration > 0) {
    let cursor = 0
    for (const iv of intervals) {
      if (iv.start - cursor > 0.08) {
        uncoveredRanges.push({ start: roundTime(cursor, 3), end: roundTime(iv.start, 3) })
      }
      cursor = Math.max(cursor, iv.end)
    }
    if (masterDuration - cursor > 0.08) {
      uncoveredRanges.push({ start: roundTime(cursor, 3), end: masterDuration })
    }
  }

  if (uncoveredRanges.length > 0) {
    issues.push({
      severity: 'error',
      code: 'TIMELINE_VISUAL_GAPS',
      message: `A timeline visual possui ${uncoveredRanges.length} lacuna(s) descoberta(s) ao longo do áudio master.`,
    })
  }

  const visualCoverageSec = roundTime(
    intervals.reduce((acc, iv) => acc + (iv.end - iv.start), 0),
    3,
  )

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    masterDuration,
    visualCoverageSec,
    uncoveredRanges,
    missingAssetIds,
    issues,
  }
}
