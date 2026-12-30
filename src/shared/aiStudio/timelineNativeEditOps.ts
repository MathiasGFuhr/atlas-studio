/**
 * Operações nativas que a tela do Editor já oferecia ao usuário e a IA não tinha: volume, efeitos,
 * animações, duplicar, faixas, marca d'água e formato. Erros aqui são de dado inválido (id que não
 * existe), nunca de permissão; a permissão chega pronta em `assertEditable`.
 */
import { roundTime } from '../audio/time'
import { EDITOR_ANIMATIONS, editorAnimationById, type EditorAnimationKind } from '../editor/animationsCatalog'
import { EDITOR_EFFECTS, editorEffectById, type EditorEffectId } from '../editor/effectsCatalog'
import {
  clipDuration,
  createEditorId,
  findClip,
  findTrack,
  findWatermark,
  insertEffectClip,
  isEffectClip,
  makeWatermark,
  moveTrack,
  normalizeClipAnimation,
  normalizeWatermark,
  removeWatermark,
  upsertWatermark,
} from '../editor/timelineOps'
import { EDITOR_MAX_WATERMARKS, type EditorAsset, type EditorClip, type EditorTimeline } from '../editor/types'
import type { TimelinePatchAction } from './contracts'

type NativeOpName =
  | 'set_clip_audio' | 'set_clip_effects' | 'set_clip_animation' | 'insert_effect' | 'duplicate_clip'
  | 'remove_track' | 'reorder_track' | 'set_watermark' | 'remove_watermark' | 'set_aspect'
export type NativeEditOperation = Extract<TimelinePatchAction, { op: NativeOpName }>

export function applyNativeEditOperation(input: {
  timeline: EditorTimeline
  op: NativeEditOperation
  assetsById: ReadonlyMap<string, EditorAsset>
  full: boolean
  assertEditable: (clip: EditorClip) => void
  assertAnchor: (clip: EditorClip, nextStart: number) => void
}): { timeline: EditorTimeline; touchedClipIds: string[]; summary: string } {
  const { timeline, op } = input
  const editableClip = (clipId: string): EditorClip => {
    const clip = findClip(timeline, clipId)
    if (!clip) throw new Error(`Clipe "${clipId}" não encontrado na timeline.`)
    input.assertEditable(clip)
    return clip
  }
  const trackOf = (trackId: string) => {
    const track = findTrack(timeline, trackId)
    if (!track) throw new Error(`Trilha "${trackId}" não encontrada.`)
    if (!input.full && track.locked) throw new Error(`LOCKED_TRACK_UNMODIFIABLE: A trilha "${track.name}" está bloqueada.`)
    return track
  }
  const patchClip = (clip: EditorClip, patch: Partial<EditorClip>, summary: string) => ({
    timeline: { ...timeline, clips: timeline.clips.map((c) => (c.id === clip.id ? { ...c, ...patch } : c)) },
    touchedClipIds: [clip.id],
    summary,
  })
  const assertEffect = (id: string) => {
    if (!editorEffectById(id)) {
      throw new Error(`Efeito "${id}" não existe no Editor. Use um destes: ${EDITOR_EFFECTS.map((e) => e.id).join(', ')}.`)
    }
  }

  switch (op.op) {
    case 'set_clip_audio': {
      const clip = editableClip(op.clipId)
      const volume = op.volume ?? clip.volume
      const muted = op.muted ?? clip.muted
      return patchClip(clip, { volume, muted }, `set_clip_audio(${clip.id}, volume=${volume}, muted=${muted})`)
    }
    case 'set_clip_effects': {
      const clip = editableClip(op.clipId)
      op.effects.forEach((effect) => assertEffect(effect.id))
      if (isEffectClip(clip)) throw new Error('set_clip_effects vale para vídeo, imagem ou texto. Para um bloco de efeito, remova e use insert_effect.')
      // Um efeito por id: o último valor informado vence.
      const effects = [...new Map(op.effects.map((e) => [e.id, { id: e.id, intensity: e.intensity }])).values()]
      return patchClip(clip, { effects }, `set_clip_effects(${clip.id}, ${effects.map((e) => `${e.id}@${e.intensity}`).join(' + ') || 'clear'})`)
    }
    case 'set_clip_animation': {
      const clip = editableClip(op.clipId)
      const slots: Array<[EditorAnimationKind, string | null | undefined]> = [['in', op.inId], ['out', op.outId], ['combo', op.comboId]]
      for (const [kind, id] of slots) {
        if (id && editorAnimationById(id)?.kind !== kind) {
          throw new Error(`Animação "${id}" não existe para "${kind}". Use uma destas: ${EDITOR_ANIMATIONS.filter((a) => a.kind === kind).map((a) => a.id).join(', ')}.`)
        }
      }
      const { op: _op, clipId: _clipId, ...patch } = op
      const defined = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
      const animation = normalizeClipAnimation({ ...clip.animation, ...defined })
      return patchClip(clip, { animation }, `set_clip_animation(${clip.id}, in=${animation.inId ?? '-'}, out=${animation.outId ?? '-'}, combo=${animation.comboId ?? '-'})`)
    }
    case 'insert_effect': {
      assertEffect(op.effectId)
      if (op.trackId && trackOf(op.trackId).kind !== 'effect') throw new Error(`Trilha "${op.trackId}" não é de efeitos.`)
      const inserted = insertEffectClip(timeline, op.effectId as EditorEffectId, {
        start: op.start, duration: op.durationSec, trackId: op.trackId ?? null, exactStart: true,
      })
      return {
        timeline: {
          ...inserted.timeline,
          clips: inserted.timeline.clips.map((c) =>
            c.id === inserted.clipId ? { ...c, effects: [{ id: op.effectId, intensity: op.intensity }] } : c),
        },
        touchedClipIds: [inserted.clipId],
        summary: `insert_effect(${inserted.clipId} ${op.effectId} at ${op.start.toFixed(2)}s)`,
      }
    }
    case 'duplicate_clip': {
      const source = findClip(timeline, op.clipId)
      if (!source) throw new Error(`Clipe "${op.clipId}" não encontrado na timeline.`)
      const sourceTrack = findTrack(timeline, source.trackId)
      const track = trackOf(op.trackId ?? source.trackId)
      if (track.kind !== sourceTrack?.kind) throw new Error(`A trilha "${track.name}" não aceita este tipo de clipe.`)
      const start = roundTime(op.start, 3)
      input.assertAnchor(source, start)
      // A cópia não herda a trava nem a vaga da cena: ela é um clipe novo.
      const copy: EditorClip = {
        ...structuredClone(source), id: createEditorId(), trackId: track.id, start,
        locked: undefined, aiSlot: null, transitionOut: null,
      }
      return {
        timeline: { ...timeline, clips: [...timeline.clips, copy] },
        touchedClipIds: [copy.id],
        summary: `duplicate_clip(${source.id} -> ${copy.id} at ${start.toFixed(2)}s, ${clipDuration(copy).toFixed(2)}s)`,
      }
    }
    case 'remove_track': {
      const track = trackOf(op.trackId)
      const removed = timeline.clips.filter((c) => c.trackId === track.id)
      removed.forEach(input.assertEditable)
      return {
        timeline: {
          ...timeline,
          tracks: timeline.tracks.filter((t) => t.id !== track.id),
          clips: timeline.clips.filter((c) => c.trackId !== track.id),
        },
        touchedClipIds: removed.map((c) => c.id),
        summary: `remove_track(${track.id} "${track.name}", ${removed.length} clipe(s))`,
      }
    }
    case 'reorder_track': {
      const track = trackOf(op.trackId)
      if (track.kind === 'audio') throw new Error('A ordem das faixas de áudio não muda o resultado; reordene vídeo, efeito ou texto.')
      if (op.beforeTrackId && !findTrack(timeline, op.beforeTrackId)) throw new Error(`Trilha "${op.beforeTrackId}" não encontrada.`)
      return {
        timeline: moveTrack(timeline, track.id, op.beforeTrackId),
        touchedClipIds: [],
        summary: `reorder_track(${track.id} antes de ${op.beforeTrackId ?? 'música'})`,
      }
    }
    case 'set_watermark': {
      const current = op.watermarkId ? findWatermark(timeline, op.watermarkId) : undefined
      if (op.watermarkId && !current) throw new Error(`Marca d'água "${op.watermarkId}" não encontrada.`)
      const assetId = op.assetId ?? current?.assetId
      if (!assetId || (op.assetId && !input.assetsById.has(op.assetId))) {
        throw new Error('set_watermark precisa de um assetId existente no projeto ou de um watermarkId já aplicado.')
      }
      if (!current && timeline.watermarks.length >= EDITOR_MAX_WATERMARKS) {
        throw new Error(`O Editor aceita ${EDITOR_MAX_WATERMARKS} marcas d'água. Informe o watermarkId de uma delas para trocá-la: ${timeline.watermarks.map((w) => w.id).join(', ')}.`)
      }
      const watermark = normalizeWatermark({
        ...(current ?? makeWatermark(assetId)), assetId,
        ...(op.corner !== undefined ? { corner: op.corner } : {}),
        ...(op.scale !== undefined ? { scale: op.scale } : {}),
        ...(op.opacity !== undefined ? { opacity: op.opacity } : {}),
        ...(op.margin !== undefined ? { margin: op.margin } : {}),
      })!
      return { timeline: upsertWatermark(timeline, watermark), touchedClipIds: [], summary: `set_watermark(${watermark.id} ${watermark.corner})` }
    }
    case 'remove_watermark':
      if (!findWatermark(timeline, op.watermarkId)) throw new Error(`Marca d'água "${op.watermarkId}" não encontrada.`)
      return { timeline: removeWatermark(timeline, op.watermarkId), touchedClipIds: [], summary: `remove_watermark(${op.watermarkId})` }
    case 'set_aspect':
      return { timeline: { ...timeline, aspect: op.aspect }, touchedClipIds: [], summary: `set_aspect(${op.aspect})` }
  }
}
