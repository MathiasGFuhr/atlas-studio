import { describe, expect, it } from 'vitest'
import type { PreviewProject, PreviewScene } from './contracts'
import type { PreviewVideoFile } from './videoProduction'
import { showTimeline } from './showTimeline'

const video = (id: string): PreviewVideoFile => ({ path: `${id}.mp4`, url: id, duration: 9, width: 1920, height: 1080, fps: 25 })
const scene = (id: string, track: PreviewScene['track'], start: number, end: number) => ({ id, track, start, end, title: id, engine: 'comfy', locked: false, layoutId: 'l', cameraId: 'c', imagePrompt: '', videoPrompt: '', referenceIds: [], motion: [], inputRevision: 1, generation: null, chosenImageId: 'i' + id, images: [{ id: 'i' + id, path: `${id}.png`, url: id, inputRevision: 1, createdAt: '' }] }) as PreviewScene
const song = (id: string, scenes: PreviewScene[]) => ({
  project: { id, name: 'Música ' + id, masterPath: `${id}.wav`, masterUrl: id, duration: 15, scenes, captions: [{ start: 2, end: 4, text: 'verso ' + id }], createdAt: '' } as unknown as PreviewProject,
  videos: new Map(scenes.map((s) => [s.id, video(s.id)])),
})
const a = song('a', [scene('a1', 'audience', 0, 6), scene('a2', 'singer', 5, 15), scene('a3', 'broll', 11, 14.5)])
const b = song('b', [scene('b1', 'singer', 0, 3), scene('b2', 'singer', 3, 15)])

describe('show montado em uma timeline', () => {
  const { timeline, assets } = showTimeline([{ ...a, gainDb: -6 }, b])
  const clip = (id: string) => timeline.clips.find((c) => c.id === id)!

  it('a segunda música começa onde a primeira termina, com a boca no lugar', () => {
    expect([clip('master-a').start, clip('master-b').start]).toEqual([0, 15])
    expect(clip('b2')).toMatchObject({ start: 18, syncAnchorSec: 18, trackId: 'singer', muted: true })
    expect(timeline.clips.filter((c) => c.text).map((c) => [c.start, c.text!.title])).toEqual([[2, 'verso a'], [17, 'verso b']])
  })
  it('usa uma faixa de cada tipo e nenhum clipe repetido', () => {
    expect(timeline.tracks.filter((t) => t.id === 'captions')).toHaveLength(1)
    expect(new Set(timeline.tracks.map((t) => t.id)).size).toBe(timeline.tracks.length)
    expect(new Set(timeline.clips.map((c) => c.id)).size).toBe(timeline.clips.length)
    expect(timeline.clips.every((c) => c.text || assets.has(c.assetId))).toBe(true)
  })
  it('apaga no fim e acende no começo de cada música; o meio fica em corte seco', () => {
    expect(clip('a1')).toMatchObject({ fadeIn: 1, fadeOut: 0 })
    expect(clip('a2')).toMatchObject({ fadeIn: 0, fadeOut: 1 })
    // Uma imagem que acaba dentro do fade some junto, para não aparecer por baixo.
    expect(clip('a3').fadeOut).toBeCloseTo(0.5)
    expect(clip('b1')).toMatchObject({ fadeIn: 1, fadeOut: 0 }); expect(clip('b2')).toMatchObject({ fadeIn: 0, fadeOut: 1 })
    for (const id of ['master-a', 'master-b']) expect(clip(id)).toMatchObject({ fadeIn: 0.5, fadeOut: 2 })
  })
  it('cena escondida, sem vídeo, fica de fora', () => {
    const { timeline: t } = showTimeline([{ ...a, videos: new Map([['a2', video('a2')]]) }])
    expect(t.clips.filter((c) => !c.text).map((c) => c.id)).toEqual(['master-a', 'a2'])
  })
  it('o volume de cada música segue o ganho calculado', () => {
    expect(clip('master-a').volume).toBeCloseTo(0.501, 3); expect(clip('master-b').volume).toBe(1)
  })
})
