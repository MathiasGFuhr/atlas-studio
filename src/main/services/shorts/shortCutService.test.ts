import { describe, expect, it } from 'vitest'
import { createEmptyTimeline, insertAssetClip } from '../../../shared/editor/timelineOps'
import type { ShortDirection } from '../../../shared/editor/shortDirection'
import type { EditorAsset } from '../../../shared/editor/types'
import { buildShortCutPrompt, defaultLyrics, pickShortScenes } from './shortCutService'

const asset = (id: string, extra: Partial<EditorAsset> = {}) =>
  ({ id, projectId: 'p', kind: 'video', origin: 'file', name: id, sourcePath: __filename, duration: 4, width: 1280, height: 720, fps: 24, hasAudio: false, ...extra }) as EditorAsset
const direction = { idea: 'Luz', hook: 'Ele ficou', look: 'warm', shots: {}, outro: null } as unknown as ShortDirection

function clipOf(count: number) {
  let timeline = createEmptyTimeline('16:9', 24)
  const assets = Array.from({ length: count }, (_, i) => asset(`a${i}`))
  assets.forEach((item, i) => { timeline = insertAssetClip(timeline, item, { start: i * 4 }).timeline })
  return { timeline, assets }
}

describe('cenas oferecidas à IA', () => {
  it('leva todo o trecho e uma amostra do clipe inteiro, sem passar do limite', () => {
    const { timeline, assets } = clipOf(90)
    const scenes = pickShortScenes(timeline, assets, { start: 100, end: 130 })
    expect(scenes.length).toBeLessThanOrEqual(54)
    const starts = scenes.map((scene) => scene.clip!.start)
    for (const start of [100, 104, 108, 112, 116, 120, 124, 128]) expect(starts).toContain(start)
    expect(Math.min(...starts)).toBeLessThan(20)
    expect(Math.max(...starts)).toBeGreaterThan(330)
  })

  it('soma vídeos do projeto fora da montagem, menos canto, transparência e arquivo ausente', () => {
    const { timeline, assets } = clipOf(3)
    const scenes = pickShortScenes(timeline, [
      ...assets, asset('livre'), asset('canto', { origin: 'lipsync' as never }), asset('alfa', { hasAlpha: true } as never), asset('sumiu', { sourcePath: '/nao/existe.mp4' }), asset('foto', { kind: 'image' }),
    ], { start: 0, end: 12 })
    expect(scenes.filter((scene) => !scene.clip).map((scene) => scene.assetId)).toEqual(['livre'])
  })
})

it('o pedido traz batidas só do trecho, letra com tempo, energia e o pedido do usuário', () => {
  const { timeline, assets } = clipOf(4)
  const range = { start: 4, end: 12 }
  const prompt = buildShortCutPrompt({
    title: 'Vale', artist: 'Daniel de Jesus', range, direction, scenes: pickShortScenes(timeline, assets, range), notes: 'mais closes',
    cues: [{ start: 0, end: 2, text: 'fora' }, { start: 5, end: 7, text: 'Ele não te soltou' }] as never,
    beats: [3, 4, 5, 6, 13], downbeats: [4], bpm: 60, sections: [{ start: 4, end: 12, label: 'Refrão', energy: 0.82 }],
  })
  expect(prompt).toContain('4.00* 5.00 6.00\n')
  expect(prompt).toContain('5.00-7.00s Ele não te soltou')
  expect(prompt).not.toContain('fora\n')
  expect(prompt).toContain('Refrão, energia 82%')
  expect(prompt).toContain('mais closes')
})

it('sem escolha da IA, a letra acompanha a fonte do encerramento', () => {
  expect(defaultLyrics({ ...direction, outro: { font: 'serif' } } as never).style).toBe('elegant')
  expect(defaultLyrics(direction).style).toBe('clean')
})
