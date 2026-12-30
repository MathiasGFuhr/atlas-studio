import { describe, expect, it } from 'vitest'
import { TimelinePatchActionSchema } from './contracts'
import { applyTimelinePatchOperations } from './timelinePatchOps'
import { createEmptyTimeline, makeTrack } from '../editor/timelineOps'
import { EDITOR_ANIMATIONS } from '../editor/animationsCatalog'
import { EDITOR_EFFECTS } from '../editor/effectsCatalog'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorClip, type EditorTimeline } from '../editor/types'

const asset = (id: string, kind: EditorAsset['kind']): EditorAsset => ({
  id, projectId: 'p', kind, origin: 'file', name: id, sourcePath: `C:\\m\\${id}`, duration: 60, width: 1920, height: 1080, fps: 24,
  hasAudio: kind === 'audio', proxyStatus: 'none', proxyPath: null, thumbsPath: null, thumbsCount: 0, thumbsTileWidth: 0, waveformPath: null, createdAt: '',
})
const clip = (id: string, trackId: string, start: number, seconds: number, extra: Partial<EditorClip> = {}): EditorClip => ({
  id, assetId: extra.assetId ?? 'v', trackId, role: 'media', start, inPoint: 0, outPoint: seconds, sourceDuration: 60, effectId: null, text: null,
  volume: 1, muted: false, fadeIn: 0, fadeOut: 0, opacity: 1, fit: 'cover', scale: 1, effects: [], animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION }, ...extra,
})
const assetsById = new Map([asset('v', 'video'), asset('m', 'audio'), asset('logo', 'image')].map((a) => [a.id, a]))

function montage(): EditorTimeline {
  const video = { ...makeTrack('video', 'Vídeo'), id: 'tv', locked: true }
  const audio = { ...makeTrack('audio', 'Música'), id: 'ta', locked: true }
  return {
    ...createEmptyTimeline('16:9', 24), tracks: [video, audio],
    clips: [clip('v1', 'tv', 0, 10, { locked: true }), clip('v2', 'tv', 10, 10), clip('music', 'ta', 0, 20, { assetId: 'm', locked: true })],
  }
}
const apply = (operations: unknown[], authority?: 'full' | 'protected') => applyTimelinePatchOperations({
  timeline: montage(), assetsById, operations: operations.map((op) => TimelinePatchActionSchema.parse(op)), authority,
})

describe('IA do Editor com autonomia total', () => {
  it('edita clipe travado, faixa travada e a música', () => {
    const { timeline } = apply([
      { op: 'trim_clip', clipId: 'v1', outPoint: 6 },
      { op: 'set_clip_audio', clipId: 'music', volume: 0.4 },
      { op: 'split_clip', clipId: 'music', atTimeSec: 12 },
      { op: 'delete_clip', clipId: 'v2' },
    ], 'full')
    expect(timeline.clips.find((c) => c.id === 'v1')!.outPoint).toBeCloseTo(6)
    expect(timeline.clips.filter((c) => c.trackId === 'ta')).toHaveLength(2)
    expect(timeline.clips.filter((c) => c.trackId === 'ta').every((c) => c.volume === 0.4)).toBe(true)
    expect(timeline.clips.some((c) => c.id === 'v2')).toBe(false)
  })

  it('para os outros agentes as proteções continuam', () => {
    for (const op of [
      { op: 'set_clip_audio', clipId: 'music', volume: 0 },
      { op: 'delete_clip', clipId: 'v1' },
      { op: 'set_clip_effects', clipId: 'v1', effects: [] },
      { op: 'remove_track', trackId: 'ta' },
    ]) expect(() => apply([op])).toThrow(/PROTECTED|UNMODIFIABLE/)
  })

  it('aplica efeitos, animações, faixas, marca d’água e formato nativos', () => {
    const effect = EDITOR_EFFECTS[0]!.id
    const entrance = EDITOR_ANIMATIONS.find((a) => a.kind === 'in')!.id
    const { timeline } = apply([
      { op: 'set_clip_effects', clipId: 'v1', effects: [{ id: effect, intensity: 0.7 }] },
      { op: 'set_clip_animation', clipId: 'v2', inId: entrance, inDuration: 0.4 },
      { op: 'insert_effect', effectId: effect, start: 3, durationSec: 2 },
      { op: 'duplicate_clip', clipId: 'v2', start: 20 },
      { op: 'set_watermark', assetId: 'logo', corner: 'bottom-left' },
      { op: 'set_aspect', aspect: '9:16' },
    ], 'full')
    expect(timeline.clips.find((c) => c.id === 'v1')!.effects).toEqual([{ id: effect, intensity: 0.7 }])
    expect(timeline.clips.find((c) => c.id === 'v2')!.animation).toMatchObject({ inId: entrance, inDuration: 0.4 })
    expect(timeline.clips.some((c) => c.role === 'effect' && c.effectId === effect && c.start === 3)).toBe(true)
    expect(timeline.clips.filter((c) => c.assetId === 'v')).toHaveLength(3)
    expect(timeline.watermarks).toMatchObject([{ assetId: 'logo', corner: 'bottom-left' }])
    expect(timeline.aspect).toBe('9:16')
  })

  it('recusa efeito e animação que não existem em vez de gravar algo que não aparece', () => {
    expect(() => apply([{ op: 'set_clip_effects', clipId: 'v2', effects: [{ id: 'nao-existe' }] }], 'full')).toThrow()
    expect(() => apply([{ op: 'set_clip_animation', clipId: 'v2', inId: 'nao-existe' }], 'full')).toThrow()
  })
})
