import { LIPSYNC_TOLERANCE_SEC } from '../editor/lipSyncAnchor'
import { assertNoAtlasVideoBranding, findForbiddenAtlasVideoBranding } from '../editor/brandPolicy'
import { applyCinematicBookends, type CinematicTitleIdentity } from '../creativeEngine/cinematicBookends'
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
  textAssetId,
} from '../editor/timelineOps'
import { editorTransitionById } from '../editor/transitionsCatalog'
import { TRANSITION_INTENTS, transitionRepetitionNote } from '../editor/transitionVocabulary'
import { roundTime } from '../audio/time'
import type { TimelinePatchAction } from './contracts'
import { applyNativeEditOperation } from './timelineNativeEditOps'

export type TimelineEditAuthority = 'protected' | 'full'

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

function assertClipEditableByAgent(timeline: EditorTimeline, target: EditorClip, opName: string): void {
  const track = findTrack(timeline, target.trackId)
  if (track?.kind === 'audio' && (track.locked || target.locked)) {
    throw new Error(
      `MASTER_AUDIO_PROTECTED: O clipe de áudio master "${target.id}" na trilha "${track.name}" é protegido e não pode ser alterado por "${opName}".`,
    )
  }
  if (target.locked) {
    throw new Error(
      `LOCKED_CLIP_UNMODIFIABLE: O clipe "${target.id}" está bloqueado pelo usuário e não pode ser alterado por "${opName}".`,
    )
  }
  if (track?.locked) {
    throw new Error(
      `LOCKED_TRACK_UNMODIFIABLE: A trilha "${track.name}" está bloqueada e não pode ser alterada por "${opName}".`,
    )
  }
}

function isProtectedVocalLipsyncClip(clip: EditorClip): boolean {
  return Number.isFinite(clip.syncAnchorSec) || clip.aiSlot?.sceneKind === 'vocal' || clip.aiSlot?.mediaOrigin === 'lipsync_vocal'
}

/** Desvio da boca em relação à música quando passa da tolerância; `null` se continua em sincronia ou não é canto. */
function vocalLipsyncDrift(target: EditorClip, nextStart: number, nextInPoint: number): number | null {
  if (!isProtectedVocalLipsyncClip(target)) return null
  const anchor = Number.isFinite(target.syncAnchorSec)
    ? target.syncAnchorSec!
    : target.aiSlot!.plannedStartSec - target.aiSlot!.syncOffsetSec
  const drift = Math.abs(roundTime(nextStart - nextInPoint, 3) - anchor)
  return drift > LIPSYNC_TOLERANCE_SEC ? drift : null
}

function assertVocalLipsyncAnchorPreserved(
  target: EditorClip,
  nextStart: number,
  nextInPoint: number,
  opName: string,
): void {
  // O clipe vocal ancorado continua protegido mesmo sem `sourceDuration` (slots antigos).
  if (!isProtectedVocalLipsyncClip(target)) return
  const expectedAnchor = Number.isFinite(target.syncAnchorSec)
    ? target.syncAnchorSec!
    : target.aiSlot!.plannedStartSec - target.aiSlot!.syncOffsetSec
  const nextAnchor = roundTime(nextStart - nextInPoint, 3)
  if (Math.abs(nextAnchor - expectedAnchor) > LIPSYNC_TOLERANCE_SEC) {
    throw new Error(
      `LIPSYNC_SYNC_DRIFT_BLOCKED: Operação "${opName}" no clipe vocal "${target.id}" (${target.aiSlot?.sceneId ?? 'take sincronizado'}) deslocaria o sincronismo labial em ${Math.abs(nextAnchor - expectedAnchor).toFixed(3)}s (âncora esperada start-inPoint=${expectedAnchor.toFixed(3)}s, proposta=${nextAnchor.toFixed(3)}s). Para aparar a entrada, ajuste start e inPoint na mesma quantidade.`,
    )
  }
}

function ensureTextOverlayTrack(timeline: EditorTimeline): {
  timeline: EditorTimeline
  trackId: string
} {
  const existing = timeline.tracks.find((t) => t.kind === 'text' && !t.locked)
  if (existing) return { timeline, trackId: existing.id }
  const track = makeTrack('text', 'Títulos & Overlays')
  return {
    timeline: { ...timeline, tracks: [track, ...timeline.tracks] },
    trackId: track.id,
  }
}

/**
 * Aplica uma sequência de operações tipadas na timeline nativa de forma atômica (em memória):
 * - Com `authority: 'protected'` (padrão), protege áudio master (`MASTER_AUDIO_PROTECTED`), clipes/trilhas bloqueados (`LOCKED_CLIP_UNMODIFIABLE`)
 *   e âncora vocal `syncOffsetSec` (`LIPSYNC_SYNC_DRIFT_BLOCKED`).
 * - Aplica `inPoint = syncOffsetSec` e `outPoint = syncOffsetSec + (editEnd - editStart)` nas cenas vocais,
 *   removendo a margem de geração sem deslocar a boca.
 * - Suporta operações completas de edição NLE para o Editor agêntico (G3).
 */
export function applyTimelinePatchOperations(input: {
  timeline: EditorTimeline
  assetsById: ReadonlyMap<string, EditorAsset>
  operations: TimelinePatchAction[]
  titleIdentity?: CinematicTitleIdentity
  /**
   * `full`: a IA do Editor, a pedido do usuário, edita tudo (clipes e faixas travados, música e
   * tempo do LipSync). O padrão `protected` continua valendo para os demais agentes.
   */
  authority?: TimelineEditAuthority
}): { timeline: EditorTimeline; touchedClipIds: string[]; diffSummary: string[] } {
  let next: EditorTimeline = {
    ...input.timeline,
    tracks: input.timeline.tracks.map((t) => ({ ...t })),
    clips: input.timeline.clips.map((c) => ({ ...c })),
    watermarks: input.timeline.watermarks.map((w) => ({ ...w })),
  }
  const touchedClipIds: string[] = []
  const diffSummary: string[] = []
  const full = input.authority === 'full'
  const assertEditable: typeof assertClipEditableByAgent = full ? () => undefined : assertClipEditableByAgent
  const assertAnchor: typeof assertVocalLipsyncAnchorPreserved = (target, nextStart, nextInPoint, opName) => {
    if (!full) return assertVocalLipsyncAnchorPreserved(target, nextStart, nextInPoint, opName)
    const driftSec = vocalLipsyncDrift(target, nextStart, nextInPoint)
    if (driftSec !== null) {
      diffSummary.push(`AVISO: "${opName}" deixou o take de canto ${target.id} a ${driftSec.toFixed(3)}s da música. Aceito; use assim só se a boca não aparecer cantando ou se o desencontro for intencional.`)
    }
  }

  for (const op of input.operations) {
    if (op.op === 'apply_cinematic_bookends') {
      const compiled = applyCinematicBookends(next, op.plan, input.titleIdentity, { ignoreLocks: full })
      next = compiled.timeline
      touchedClipIds.push(...compiled.layerIds)
      diffSummary.push(`apply_cinematic_bookends(${compiled.layerIds.length} camadas)`)
      continue
    }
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
      if (!full && overlapping.some((c) => c.locked)) {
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
        syncAnchorSec: roundTime(op.editStart - inPoint, 3),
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
      if (!full && overlapping.some((c) => c.locked)) {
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
      const track = findTrack(next, target.trackId)
      if (!full && track?.kind === 'audio' && (track.locked || target.locked)) {
        throw new Error(
          `MASTER_AUDIO_PROTECTED: Não é permitido alterar o bloqueio do clipe de áudio master "${op.clipId}".`,
        )
      }
      // Guardião G3 / T44: o agente pode travar um clipe desbloqueado, mas JAMAIS destravar um clipe já travado.
      if (!full && target.locked && op.locked === false) {
        throw new Error(
          `LOCKED_CLIP_UNMODIFIABLE: O agente não pode destravar o clipe bloqueado "${op.clipId}".`,
        )
      }
      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === op.clipId ? { ...c, locked: op.locked ? true : undefined } : c,
        ),
      }
      touchedClipIds.push(op.clipId)
      diffSummary.push(`set_clip_lock(${op.clipId}, locked=${op.locked})`)
      continue
    }

    if (op.op === 'replace_clip_asset') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      assertEditable(next, target, 'replace_clip_asset')
      const newAsset = input.assetsById.get(op.newAssetId)
      if (!newAsset) throw new Error(`Novo asset "${op.newAssetId}" não encontrado.`)

      const targetDur = clipDuration(target)
      const fallbackIn = isProtectedVocalLipsyncClip(target) ? target.inPoint : 0
      const nextIn = roundTime(op.inPoint ?? fallbackIn, 3)
      assertAnchor(target, target.start, nextIn, 'replace_clip_asset')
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
      diffSummary.push(`replace_clip_asset(${op.clipId} -> ${newAsset.id})`)
      continue
    }

    if (op.op === 'insert_clip') {
      const asset = input.assetsById.get(op.assetId)
      if (!asset) throw new Error(`Asset "${op.assetId}" não encontrado no projeto do Editor.`)
      let targetTrackId = op.trackId
      if (targetTrackId) {
        const track = findTrack(next, targetTrackId)
        if (!track) throw new Error(`Trilha "${targetTrackId}" não encontrada.`)
        if (!full && track.locked) throw new Error(`LOCKED_TRACK_UNMODIFIABLE: A trilha "${track.name}" está bloqueada.`)
        if (track.kind === 'audio' && asset.kind !== 'audio') {
          throw new Error(`Trilha de áudio "${track.name}" não aceita asset do tipo "${asset.kind}".`)
        }
      } else if (asset.kind === 'audio') {
        const auxAudio = makeTrack('audio', 'Áudio Auxiliar')
        next = { ...next, tracks: [...next.tracks, auxAudio] }
        targetTrackId = auxAudio.id
      } else {
        const base = ensureVocalBaseTrack(next)
        const overlay = ensureBrollOverlayTrack(base.timeline, base.trackId)
        next = overlay.timeline
        targetTrackId = overlay.trackId
      }
      const inPoint = roundTime(Math.max(0, op.inPoint), 3)
      const outPoint = roundTime(op.outPoint, 3)
      if (outPoint <= inPoint + 0.04) {
        throw new Error(`insert_clip inválido: outPoint (${outPoint}s) deve ser maior que inPoint (${inPoint}s).`)
      }
      if (asset.kind === 'video' && asset.duration > 0 && outPoint > asset.duration + 0.08) {
        throw new Error(
          `insert_clip excede duração do vídeo "${asset.name}" (outPoint=${outPoint.toFixed(2)}s > ${asset.duration.toFixed(2)}s).`,
        )
      }
      const start = roundTime(Math.max(0, op.start), 3)
      const dur = roundTime(outPoint - inPoint, 3)
      const overlapping = clipsInTrack(next, targetTrackId).filter((c) =>
        rangesOverlap(start, start + dur, c.start, clipEnd(c)),
      )
      if (!full && overlapping.some((c) => c.locked)) {
        throw new Error(`LOCKED_CLIP_UNMODIFIABLE: Há clipe bloqueado no intervalo [${start.toFixed(2)}s..${(start + dur).toFixed(2)}s].`)
      }
      const newClip: EditorClip = {
        id: createEditorId(),
        assetId: asset.id,
        trackId: targetTrackId,
        start,
        inPoint,
        outPoint: asset.kind === 'video' && asset.duration > 0 ? Math.min(roundTime(asset.duration, 3), outPoint) : outPoint,
        sourceDuration: asset.kind === 'image' ? null : asset.duration || outPoint,
        volume: op.volume ?? (asset.kind === 'audio' ? 0.8 : 0),
        muted: op.muted ?? asset.kind !== 'audio',
        fit: op.fit ?? 'cover',
        scale: op.scale ?? 1,
        opacity: op.opacity ?? 1,
        fadeIn: op.fadeIn ?? 0,
        fadeOut: op.fadeOut ?? 0,
        effects: [],
        ...(op.colorGrade ? { colorGrade: { ...op.colorGrade } } : {}),
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
      }
      next = { ...next, clips: [...next.clips, newClip] }
      touchedClipIds.push(newClip.id)
      diffSummary.push(`insert_clip(${newClip.id} asset=${asset.id} at ${start.toFixed(2)}s [${inPoint.toFixed(2)}..${outPoint.toFixed(2)}])`)
      continue
    }

    if (op.op === 'move_clip') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      assertEditable(next, target, 'move_clip')
      const nextTrackId = op.trackId ?? target.trackId
      const destTrack = findTrack(next, nextTrackId)
      if (!destTrack) throw new Error(`Trilha de destino "${nextTrackId}" não encontrada.`)
      if (!full && destTrack.locked) throw new Error(`LOCKED_TRACK_UNMODIFIABLE: A trilha "${destTrack.name}" está bloqueada.`)
      const nextStart = roundTime(Math.max(0, op.start), 3)
      assertAnchor(target, nextStart, target.inPoint, 'move_clip')
      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === op.clipId ? { ...c, start: nextStart, trackId: nextTrackId } : c,
        ),
      }
      touchedClipIds.push(op.clipId)
      diffSummary.push(`move_clip(${op.clipId} -> start=${nextStart.toFixed(2)}s track=${nextTrackId})`)
      continue
    }

    if (op.op === 'trim_clip') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      assertEditable(next, target, 'trim_clip')
      const nextStart = op.start !== undefined ? roundTime(Math.max(0, op.start), 3) : target.start
      const nextIn = op.inPoint !== undefined ? roundTime(Math.max(0, op.inPoint), 3) : target.inPoint
      const nextOut = op.outPoint !== undefined ? roundTime(op.outPoint, 3) : target.outPoint
      if (nextOut <= nextIn + 0.05) {
        throw new Error(`trim_clip inválido: outPoint (${nextOut}s) deve ser maior que inPoint (${nextIn}s).`)
      }
      if (target.sourceDuration && target.sourceDuration > 0 && nextOut > target.sourceDuration + 0.08) {
        throw new Error(
          `trim_clip excede duração real da fonte (${nextOut.toFixed(2)}s > ${target.sourceDuration.toFixed(2)}s).`,
        )
      }
      assertAnchor(target, nextStart, nextIn, 'trim_clip')
      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === op.clipId
            ? {
              ...c,
              start: nextStart,
              inPoint: nextIn,
              outPoint:
                target.sourceDuration && target.sourceDuration > 0
                  ? Math.min(roundTime(target.sourceDuration, 3), nextOut)
                  : nextOut,
            }
            : c,
        ),
      }
      touchedClipIds.push(op.clipId)
      diffSummary.push(
        `trim_clip(${op.clipId} start=${nextStart.toFixed(2)}s in=${nextIn.toFixed(2)}s out=${nextOut.toFixed(2)}s)`,
      )
      continue
    }

    if (op.op === 'split_clip') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      assertEditable(next, target, 'split_clip')
      const cutAt = roundTime(op.atTimeSec, 3)
      const tEnd = clipEnd(target)
      if (cutAt <= target.start + 0.08 || cutAt >= tEnd - 0.08) {
        throw new Error(
          `split_clip fora dos limites do clipe "${op.clipId}" ([${target.start.toFixed(2)}s..${tEnd.toFixed(2)}s], corte=${cutAt.toFixed(2)}s).`,
        )
      }
      const delta = roundTime(cutAt - target.start, 3)
      const splitSourcePoint = roundTime(target.inPoint + delta, 3)
      const leftClip: EditorClip = {
        ...target,
        outPoint: splitSourcePoint,
        fadeOut: 0,
        transitionOut: null,
      }
      const rightClip: EditorClip = {
        ...structuredClone(target),
        id: createEditorId(),
        start: cutAt,
        inPoint: splitSourcePoint,
        fadeIn: 0,
      }
      next = {
        ...next,
        clips: next.clips.flatMap((c) => (c.id === op.clipId ? [leftClip, rightClip] : [c])),
      }
      touchedClipIds.push(leftClip.id, rightClip.id)
      diffSummary.push(`split_clip(${op.clipId} at ${cutAt.toFixed(2)}s -> ${rightClip.id})`)
      continue
    }

    if (op.op === 'delete_clip') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      assertEditable(next, target, 'delete_clip')
      next = {
        ...next,
        clips: next.clips.filter((c) => c.id !== op.clipId),
      }
      touchedClipIds.push(op.clipId)
      diffSummary.push(`delete_clip(${op.clipId})`)
      continue
    }

    if (op.op === 'set_color_grade') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      assertEditable(next, target, 'set_color_grade')
      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === op.clipId
            ? {
              ...c,
              colorGrade: op.colorGrade ? { ...(c.colorGrade ?? {}), ...op.colorGrade } : null,
            }
            : c,
        ),
      }
      touchedClipIds.push(op.clipId)
      diffSummary.push(`set_color_grade(${op.clipId}, ${op.colorGrade ? JSON.stringify(op.colorGrade) : 'clear'})`)
      continue
    }

    if (op.op === 'set_transition') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      assertEditable(next, target, 'set_transition')
      if (op.transitionId !== null) {
        const def = editorTransitionById(op.transitionId)
        if (!def) {
          throw new Error(
            `Transição "${op.transitionId}" não existe no catálogo suportado pelo renderizador do Editor. Use uma destas: ${TRANSITION_INTENTS.flatMap((group) => group.ids).join(', ')}.`,
          )
        }
        const dur = roundTime(op.durationSec ?? def.defaultDuration, 3)
        next = {
          ...next,
          clips: next.clips.map((c) =>
            c.id === op.clipId ? { ...c, transitionOut: { id: def.id, duration: dur } } : c,
          ),
        }
        diffSummary.push(`set_transition(${op.clipId}, id=${def.id}, dur=${dur.toFixed(2)}s)`)
      } else {
        next = {
          ...next,
          clips: next.clips.map((c) => (c.id === op.clipId ? { ...c, transitionOut: null } : c)),
        }
        diffSummary.push(`set_transition(${op.clipId}, clear)`)
      }
      touchedClipIds.push(op.clipId)
      continue
    }

    if (op.op === 'set_fades') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      assertEditable(next, target, 'set_fades')
      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === op.clipId
            ? {
              ...c,
              fadeIn: op.fadeIn !== undefined ? roundTime(op.fadeIn, 3) : c.fadeIn,
              fadeOut: op.fadeOut !== undefined ? roundTime(op.fadeOut, 3) : c.fadeOut,
            }
            : c,
        ),
      }
      touchedClipIds.push(op.clipId)
      diffSummary.push(`set_fades(${op.clipId}, in=${op.fadeIn ?? '-'}, out=${op.fadeOut ?? '-'})`)
      continue
    }

    if (op.op === 'set_clip_visual') {
      const target = findClip(next, op.clipId)
      if (!target) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      assertEditable(next, target, 'set_clip_visual')
      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === op.clipId
            ? {
              ...c,
              scale: op.scale !== undefined ? roundTime(op.scale, 3) : c.scale,
              opacity: op.opacity !== undefined ? roundTime(op.opacity, 3) : c.opacity,
              fit: op.fit ?? c.fit,
            }
            : c,
        ),
      }
      touchedClipIds.push(op.clipId)
      diffSummary.push(`set_clip_visual(${op.clipId})`)
      continue
    }

    if (op.op === 'add_track') {
      const newTrack = makeTrack(op.kind, op.name)
      if (op.muted !== undefined) newTrack.muted = op.muted
      const tracks = [...next.tracks]
      if (op.position === 'bottom') {
        tracks.push(newTrack)
      } else if (op.position === 'above_vocal') {
        const videoIndices = tracks
          .map((t, idx) => (t.kind === 'video' ? idx : -1))
          .filter((idx) => idx >= 0)
        const insertAt = videoIndices.length > 0 ? videoIndices[videoIndices.length - 1]! : 0
        tracks.splice(insertAt, 0, newTrack)
      } else {
        tracks.unshift(newTrack)
      }
      next = { ...next, tracks }
      diffSummary.push(`add_track(${newTrack.id} kind=${op.kind} name=${op.name})`)
      continue
    }

    if (op.op === 'update_track') {
      const track = findTrack(next, op.trackId)
      if (!track) throw new Error(`Trilha "${op.trackId}" não encontrada.`)
      if (!full && track.locked) throw new Error(`LOCKED_TRACK_UNMODIFIABLE: A trilha "${track.name}" está bloqueada.`)
      next = {
        ...next,
        tracks: next.tracks.map((t) =>
          t.id === op.trackId
            ? {
              ...t,
              name: op.name ?? t.name,
              muted: op.muted ?? t.muted,
              hidden: op.hidden ?? t.hidden,
              locked: op.locked ?? t.locked,
            }
            : t,
        ),
      }
      diffSummary.push(`update_track(${op.trackId})`)
      continue
    }

    if (op.op === 'add_text_overlay') {
      assertNoAtlasVideoBranding(op.title, 'title')
      assertNoAtlasVideoBranding(op.subtitle, 'subtitle')
      let trackId = op.trackId
      if (trackId) {
        const track = findTrack(next, trackId)
        if (!track || track.kind !== 'text') throw new Error(`Trilha de texto "${trackId}" inválida.`)
        if (!full && track.locked) throw new Error(`LOCKED_TRACK_UNMODIFIABLE: A trilha "${track.name}" está bloqueada.`)
      } else {
        const ensured = ensureTextOverlayTrack(next)
        next = ensured.timeline
        trackId = ensured.trackId
      }
      const start = roundTime(Math.max(0, op.start), 3)
      const dur = roundTime(op.durationSec, 3)
      const hasTitleStyle =
        op.colorHex !== undefined ||
        op.fontSizePercent !== undefined ||
        op.fontFamily !== undefined ||
        op.fontWeight !== undefined ||
        op.letterSpacing !== undefined ||
        op.textTransform !== undefined
      const textClip: EditorClip = {
        id: createEditorId(),
        assetId: textAssetId(op.templateId),
        trackId,
        start,
        inPoint: 0,
        outPoint: dur,
        sourceDuration: null,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: op.fadeIn ?? 0.25,
        fadeOut: op.fadeOut ?? 0.25,
        effects: [],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'text',
        effectId: null,
        text: {
          templateId: op.templateId,
          title: op.title,
          subtitle: op.subtitle ?? '',
          motionId: op.motionId ?? null,
          xPercent: op.xPercent ?? 50,
          yPercent: op.yPercent ?? 82,
          align: op.align ?? 'center',
          titleStyle: hasTitleStyle
            ? {
              ...(op.colorHex !== undefined ? { color: op.colorHex } : { color: '#FFFFFF' }),
              ...(op.fontSizePercent !== undefined ? { fontSizePercent: op.fontSizePercent } : {}),
              ...(op.fontFamily !== undefined ? { fontFamily: op.fontFamily } : {}),
              ...(op.fontWeight !== undefined ? { fontWeight: op.fontWeight } : {}),
              ...(op.letterSpacing !== undefined ? { letterSpacing: op.letterSpacing } : {}),
              ...(op.textTransform !== undefined ? { textTransform: op.textTransform } : {}),
            }
            : null,
          subtitleStyle: null,
          showPlate: op.showPlate ?? false,
        },
      }
      next = { ...next, clips: [...next.clips, textClip] }
      touchedClipIds.push(textClip.id)
      diffSummary.push(`add_text_overlay(${textClip.id} "${op.title}" at ${start.toFixed(2)}s)`)
      continue
    }

    if (op.op === 'update_text_clip') {
      assertNoAtlasVideoBranding(op.title, 'title')
      assertNoAtlasVideoBranding(op.subtitle, 'subtitle')
      const target = findClip(next, op.clipId)
      if (!target || !isTextClip(target) || !target.text) {
        throw new Error(`Clipe de texto "${op.clipId}" não encontrado na timeline.`)
      }
      assertEditable(next, target, 'update_text_clip')
      const hasStyleUpdate =
        op.colorHex !== undefined ||
        op.fontSizePercent !== undefined ||
        op.fontFamily !== undefined ||
        op.fontWeight !== undefined ||
        op.letterSpacing !== undefined ||
        op.textTransform !== undefined
      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === op.clipId && c.text
            ? {
              ...c,
              ...(op.templateId ? { assetId: textAssetId(op.templateId) } : {}),
              text: {
                ...c.text,
                templateId: op.templateId ?? c.text.templateId,
                motionId: op.motionId !== undefined ? op.motionId : c.text.motionId,
                title: op.title ?? c.text.title,
                subtitle: op.subtitle ?? c.text.subtitle,
                xPercent: op.xPercent !== undefined ? op.xPercent : c.text.xPercent,
                yPercent: op.yPercent !== undefined ? op.yPercent : c.text.yPercent,
                align: op.align ?? c.text.align,
                showPlate: op.showPlate !== undefined ? op.showPlate : c.text.showPlate,
                titleStyle: hasStyleUpdate
                  ? {
                    ...(c.text.titleStyle ?? {}),
                    ...(op.colorHex !== undefined ? { color: op.colorHex } : {}),
                    ...(op.fontSizePercent !== undefined ? { fontSizePercent: op.fontSizePercent } : {}),
                    ...(op.fontFamily !== undefined ? { fontFamily: op.fontFamily } : {}),
                    ...(op.fontWeight !== undefined ? { fontWeight: op.fontWeight } : {}),
                    ...(op.letterSpacing !== undefined ? { letterSpacing: op.letterSpacing } : {}),
                    ...(op.textTransform !== undefined ? { textTransform: op.textTransform } : {}),
                  }
                  : c.text.titleStyle,
              },
            }
            : c,
        ),
      }
      touchedClipIds.push(op.clipId)
      diffSummary.push(`update_text_clip(${op.clipId})`)
      continue
    }

    if (op.op === 'resolve_placeholder') {
      const target =
        (op.placeholderClipId ? findClip(next, op.placeholderClipId) : null) ??
        (op.reservationId
          ? next.clips.find(
            (c) =>
              isPlaceholderClip(c) &&
              (c.aiSlot?.editorialReservationId === op.reservationId ||
                c.aiSlot?.sceneId === op.reservationId),
          )
          : null)
      if (!target || !isPlaceholderClip(target)) {
        throw new Error(
          `Placeholder "${op.placeholderClipId ?? op.reservationId ?? ''}" não encontrado na timeline.`,
        )
      }
      assertEditable(next, target, 'resolve_placeholder')
      const asset = input.assetsById.get(op.assetId)
      if (!asset) throw new Error(`Asset "${op.assetId}" não encontrado no projeto do Editor.`)
      const targetDur = clipDuration(target)
      const inPoint = roundTime(Math.max(0, op.inPoint), 3)
      const desiredOut = op.outPoint !== undefined ? roundTime(op.outPoint, 3) : roundTime(inPoint + targetDur, 3)
      if (desiredOut <= inPoint + 0.05) {
        throw new Error(`resolve_placeholder inválido: outPoint (${desiredOut}s) <= inPoint (${inPoint}s).`)
      }
      if (asset.kind === 'video' && asset.duration > 0 && desiredOut > asset.duration + 0.08) {
        throw new Error(
          `Asset "${asset.name}" (${asset.duration.toFixed(2)}s) insuficiente para cobrir [${inPoint.toFixed(2)}s..${desiredOut.toFixed(2)}s].`,
        )
      }
      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === target.id
            ? {
              ...c,
              assetId: asset.id,
              inPoint,
              outPoint:
                asset.kind === 'video' && asset.duration > 0
                  ? Math.min(roundTime(asset.duration, 3), desiredOut)
                  : desiredOut,
              sourceDuration: asset.kind === 'image' ? null : asset.duration || desiredOut,
              fadeIn: op.fadeIn !== undefined ? roundTime(op.fadeIn, 3) : c.fadeIn,
              fadeOut: op.fadeOut !== undefined ? roundTime(op.fadeOut, 3) : c.fadeOut,
              ...(op.colorGrade ? { colorGrade: { ...op.colorGrade } } : {}),
              aiSlot: c.aiSlot
                ? {
                  ...c.aiSlot,
                  slotStatus: 'provisional',
                  mediaOrigin: 'broll_narrative',
                  qcNote: `Reserva ${c.aiSlot.editorialReservationId ?? c.aiSlot.sceneId} resolvida pelo agente`,
                }
                : null,
            }
            : c,
        ),
      }
      touchedClipIds.push(target.id)
      diffSummary.push(`resolve_placeholder(${target.id} -> asset=${asset.id} [${inPoint.toFixed(2)}..${desiredOut.toFixed(2)}])`)
      continue
    }

    const edited = applyNativeEditOperation({
      timeline: next, op, assetsById: input.assetsById, full,
      assertEditable: (clip) => assertEditable(next, clip, op.op),
      assertAnchor: (clip, start) => assertAnchor(clip, start, clip.inPoint, op.op),
    })
    next = edited.timeline
    touchedClipIds.push(...edited.touchedClipIds)
    diffSummary.push(edited.summary)
  }

  const repetition = diffSummary.some((line) => line.startsWith('set_transition(')) ? transitionRepetitionNote(next) : null
  if (repetition) diffSummary.push(repetition)

  return { timeline: next, touchedClipIds, diffSummary }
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
    if (isTextClip(clip) && clip.text) {
      const forbidden =
        findForbiddenAtlasVideoBranding(clip.text.title) ??
        findForbiddenAtlasVideoBranding(clip.text.subtitle) ??
        findForbiddenAtlasVideoBranding(clip.text.motion?.title) ??
        findForbiddenAtlasVideoBranding(clip.text.motion?.artist) ??
        findForbiddenAtlasVideoBranding(clip.text.motion?.credit)
      if (forbidden) {
        issues.push({
          severity: 'error',
          code: 'TIMELINE_FORBIDDEN_ATLAS_BRANDING',
          message: `Clipe de texto "${clip.id}" contém marca proibida do Atlas ("${forbidden}"). Remova qualquer referência a Atlas / Atlas IA / Atlas Studio do vídeo.`,
        })
      }
      continue
    }
    if (isEffectClip(clip)) continue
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
