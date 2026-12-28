import { describe, expect, it } from 'vitest'
import { applyShortCut, markSungScenes, planLocalShortCut, resolveShortCut, shortCutToRaw, shortScenes, type ShortCutShot } from './shortCut'
import { shortVisualClips } from './shortDirection'
import { transitionPairs } from './transitionLooks'
import { clipDuration, createEmptyTimeline, extractShortTimelineByRange, insertAssetClip, timelineDuration } from './timelineOps'
import type { EditorAsset, EditorTimeline } from './types'

const asset = (id: string, extra: Partial<EditorAsset> = {}) => ({ id, projectId: 'p', kind: 'video', origin: 'file', name: id, sourcePath: id, duration: 8, width: 1920, height: 1080, fps: 24, hasAudio: false, ...extra }) as unknown as EditorAsset
// 12 cenas de 8 s; as pares são de canto.
const assets = Array.from({ length: 12 }, (_, i) => asset(`a${i}`))
let timeline: EditorTimeline = createEmptyTimeline('16:9', 24)
assets.forEach((item, i) => { timeline = insertAssetClip(timeline, item, { start: i * 8 }).timeline })
timeline = { ...timeline, clips: timeline.clips.map((clip) => (Number(clip.assetId.slice(1)) % 2 ? clip : { ...clip, syncAnchorSec: clip.start })) }
const clips = shortVisualClips(timeline)
const scenes = shortScenes(timeline, clips, assets)
const beats = Array.from({ length: 240 }, (_, i) => i * 0.5)
const range = { start: 16, end: 40 }
const input = { scenes, range, fps: 24, beats }
const resolve = (raw: unknown) => resolveShortCut(raw, input)

/** O que nenhuma resposta pode quebrar: sem buraco, sem sobra na fonte e com a boca no ponto da música. */
function expectSound(shots: ShortCutShot[], list = scenes, span = range) {
  expect(shots[0]!.start).toBe(0)
  expect(shots.at(-1)!.end).toBeCloseTo(span.end - span.start, 3)
  shots.forEach((shot, i) => {
    if (i) expect(shot.start).toBeCloseTo(shots[i - 1]!.end, 3)
    expect(shot.end).toBeGreaterThan(shot.start)
    for (const part of [shot, shot.second].filter(Boolean) as Array<{ scene: number; from: number }>) {
      const scene = list[part.scene]!
      if (scene.out != null) {
        expect(part.from).toBeGreaterThanOrEqual(scene.in - 0.05)
        expect(part.from + shot.end - shot.start).toBeLessThanOrEqual(scene.out + 0.05)
      }
      if (scene.sung) expect(span.start + shot.start - part.from).toBeCloseTo(scene.clip!.start - scene.clip!.inPoint, 2)
    }
  })
}

describe('montagem do Short', () => {
  it('usa cenas do clipe inteiro, corta na batida e mantém a boca sincronizada', () => {
    const shots = resolve([
      { at: 16, scene: 10, from: 2, framing: 'close', focusX: 0.7, focusY: 0.4, move: 'push' },
      { at: 17.4, scene: 3, framing: 'medium', move: 'still' },
      { at: 20.1, scene: 6, from: 1, framing: 'wide', hit: 'flash' },
      { at: 22, scene: 3, framing: 'close' },
      { at: 24, scene: 4, framing: 'wide' },
      { at: 32, scene: 5, framing: 'medium' },
    ])
    expectSound(shots)
    expect(shots[0]).toMatchObject({ scene: 9, from: 2, framing: 'close', focusX: 0.7 })
    expect(shots.map((s) => s.start).slice(0, 4)).toEqual([0, 1.5, 4, 6])
    expect(shots[1]!.from).toBeCloseTo(1.5)
    expect(shots[2]!.hit).toBe('flash')
  })

  it('canto fora do lugar dá lugar à cena que estava naquele ponto da música', () => {
    const shots = resolve([{ at: 16, scene: 9, framing: 'close' }, { at: 20, scene: 99 }, { at: 'x', scene: 2 }])
    expectSound(shots)
    expect(shots[0]!.scene).toBe(2)
    expect(shots.some((s) => s.scene === 8)).toBe(false)
  })

  it.each([null, [], [{}], 'texto', [{ at: 500, scene: 1 }], [{ at: 16, scene: 1 }, { at: 16.1, scene: 2 }, { at: 16.2, scene: 4 }]])('resposta inútil (%j) ainda cobre o trecho inteiro', (raw) => {
    expectSound(resolve(raw))
  })

  it('cena curta demais para o plano é completada sem repetir nem congelar', () => {
    const shots = resolve([{ at: 16, scene: 4, from: 5, framing: 'wide' }])
    expectSound(shots)
    expect(shots.length).toBeGreaterThan(1)
  })

  it('impactos e transições são exceção', () => {
    const many = Array.from({ length: 24 }, (_, i) => ({ at: 16 + i, scene: i % 2 ? 4 : 6, from: i % 7, hit: 'flash', join: i % 2 ? 'whip' : 'cut' }))
    const shots = resolve(many)
    expectSound(shots)
    const flashes = shots.filter((s) => s.hit === 'flash')
    expect(flashes.length).toBeLessThanOrEqual(3)
    flashes.forEach((s, i) => i && expect(s.start - flashes[i - 1]!.start).toBeGreaterThanOrEqual(2.5))
    expect(shots.filter((s) => s.join !== 'cut').length).toBeLessThanOrEqual(Math.max(2, Math.floor(shots.length / 3)))
    expect(shots.every((s) => s.join === 'cut' || s.hit === 'none')).toBe(true)
  })

  it('sem marcação de canto na montagem, só a IA pode soltar uma cena', () => {
    const plain = { ...timeline, clips: timeline.clips.map((clip) => ({ ...clip, syncAnchorSec: undefined })) }
    const unknown = shortScenes(plain, shortVisualClips(plain), assets)
    expect(unknown.every((scene) => scene.sung && !scene.sure)).toBe(true)
    const seen = markSungScenes(unknown, [1, 3])
    expect(seen.map((scene) => scene.sung).slice(0, 4)).toEqual([true, false, true, false])
    expect(markSungScenes(unknown, undefined)).toEqual(unknown)
    // O que a montagem marcou como canto continua preso mesmo que a IA não aponte.
    expect(markSungScenes(scenes, [])[0]!.sung).toBe(true)
  })

  it('tela dividida só com duas imagens que cobrem o plano', () => {
    const shots = resolve([{ at: 16, scene: 3, second: 4, secondFrom: 1, secondX: 0.3 }, { at: 19, scene: 3, second: 9 }, { at: 21, scene: 3 }])
    expectSound(shots)
    expect(shots[0]!.second).toMatchObject({ scene: 3, focusX: 0.3 })
    expect(shots.slice(1).every((s) => s.second == null)).toBe(true)
  })

  it('sem IA, corta na batida com e sem música medida, e acelera no refrão', () => {
    const sections = [{ start: 16, end: 28, label: 'Verso', energy: 0.4 }, { start: 28, end: 40, label: 'Refrão', energy: 0.8 }]
    const shots = planLocalShortCut({ ...input, sections })
    expectSound(shots)
    const chorus = shots.filter((s) => s.start >= 12)
    expect(chorus.length).toBeGreaterThan(shots.length - chorus.length)
    expect(new Set(shots.map((s) => s.framing)).size).toBe(3)
    expectSound(planLocalShortCut({ ...input, beats: [], sections: [] }))
  })

  it('a revisão muda um plano sem desmanchar o resto', () => {
    const shots = resolve([{ at: 16, scene: 10, from: 2, framing: 'close' }, { at: 18, scene: 3 }, { at: 21, scene: 6, second: 4 }, { at: 24, scene: 4 }])
    expect(resolveShortCut(shortCutToRaw(shots, input), input, { snap: false })).toEqual(shots)
  })

  it('troca só a imagem: áudio, títulos e montagem original ficam intactos', () => {
    const music = asset('musica', { kind: 'audio', duration: 96, hasAudio: true })
    let source = insertAssetClip(timeline, music, { start: 0 }).timeline
    const loud = source.clips.find((clip) => clip.assetId === 'a2')!
    source = { ...source, clips: source.clips.map((clip) => (clip === loud ? { ...clip, volume: 1, muted: false } : clip.assetId === 'musica' ? clip : { ...clip, muted: true })) }
    const before = structuredClone(source)
    const base = extractShortTimelineByRange(source, range.start, range.end)!
    const shots = resolve([{ at: 16, scene: 10, hit: 'punch' }, { at: 18, scene: 3, join: 'whip', framing: 'close' }, { at: 21, scene: 6, second: 4 }])
    const next = applyShortCut(base, shots, scenes, 'warm')
    expect(source).toEqual(before)
    expect(timelineDuration(next)).toBeCloseTo(24, 3)
    const audio = (t: EditorTimeline) => t.clips.filter((clip) => clip.assetId === 'musica')
    expect(audio(next)).toEqual(audio(base))
    // A cena com som próprio continua sendo ouvida, mas não aparece.
    const heard = next.clips.filter((clip) => !clip.muted && clip.assetId === 'a2')
    expect(heard).toHaveLength(1)
    expect(next.tracks.find((track) => track.id === heard[0]!.trackId)!.hidden).toBe(true)
    const visible = shortVisualClips(next)
    expect(visible.filter((clip) => clip.reframe?.panel !== 'bottom').reduce((sum, clip) => sum + clipDuration(clip), 0)).toBeCloseTo(24, 2)
    expect(visible.every((clip) => clip.muted && clip.fit === 'cover' && clip.colorGrade)).toBe(true)
    expect(transitionPairs(next)).toHaveLength(1)
  })
})
