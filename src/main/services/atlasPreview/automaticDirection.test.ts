import { describe, expect, it } from 'vitest'
import { defaultStage, spatialPrompt, stageForScene } from '../../../shared/atlasPreview/stageGeometry'
import type { PreviewAutomaticConfig, PreviewProject } from '../../../shared/atlasPreview/contracts'
import type { FlowMusicPlan } from '../../../shared/flowMusic'
import { addDetailCameras, automaticScenes } from './automaticDirection'

const config: PreviewAutomaticConfig = { formation: 'solo', secondaryChannelId: null, withBand: true, presentation: 'show', audience: true, brief: '', engine: 'flow' }

/** `sections`: partes da música, cada uma com quatro cortes cantados de 5 s. */
function scenes(sections: string[], patch: Partial<PreviewAutomaticConfig> = {}) {
  const parts = sections.flatMap((section) => Array.from({ length: 4 }, () => section))
  const duration = parts.length * 5
  const captions = parts.map((section, i) => ({ start: i * 5 + 0.3, end: i * 5 + 4.7, text: `${section} linha cantada número ${i}` }))
  const plan = {
    durationSec: duration, bpm: 100, captions,
    cuts: parts.map((section, i) => ({ sceneNumber: i + 1, editStartSec: i * 5, editEndSec: (i + 1) * 5, intervalClass: 'lead_vocal', requiresLipSync: true, section, label: section, editorialLyricExcerpt: captions[i].text })),
  } as unknown as FlowMusicPlan
  let n = 0
  const layout = defaultStage(() => `id${++n}`, ['Marcos'], [{ name: 'Zé', instrument: 'Violão' }])
  addDetailCameras(layout, true)
  return automaticScenes({ id: 'preview', duration, captions } as unknown as PreviewProject, plan, { ...config, ...patch }, layout).map((s) => s.draft)
}

describe('LipSync só onde o cantor aparece', () => {
  const song = ['Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão']
  it('nenhuma tomada do cantor fica atrás de plateia, banda ou B-roll, e a música segue coberta', () => {
    const all = scenes(song), singer = all.filter((s) => s.track === 'singer'), covers = all.filter((s) => s.track !== 'singer')
    // Só a tomada mínima de 3 s pode guardar mais que a sobra da troca.
    for (const s of singer.filter((x) => x.end - x.start > 3.001)) for (const c of covers) expect(Math.min(s.end, c.end) - Math.max(s.start, c.start)).toBeLessThanOrEqual(0.1001)
    expect(singer.some((s) => s.end - s.start > 3.001)).toBe(true)
    let cursor = 0
    for (const s of [...all].sort((a, b) => a.start - b.start)) { expect(s.start).toBeLessThanOrEqual(cursor + 0.001); cursor = Math.max(cursor, s.end) }
    expect(cursor).toBeCloseTo(120, 3)
  })

  it('sem cobertura, as falas seguidas viram uma tomada mais longa, dentro do limite', () => {
    const singer = scenes(song).filter((s) => s.track === 'singer')
    expect(singer.length).toBeLessThan(24)
    expect(Math.max(...singer.map((s) => s.end - s.start))).toBeGreaterThan(7)
    for (const s of singer) {
      expect(s.end - s.start).toBeLessThanOrEqual(12.001)
      expect(s.motion.at(-1)!.end).toBeCloseTo(s.end - s.start, 6)
    }
  })
})

describe('plateia cantando na direção automática', () => {
  it('aparece uma vez por refrão, a partir do segundo, no máximo três vezes na música', () => {
    const song = ['Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão']
    const all = scenes(song)
    const singing = all.filter((s) => s.singing)
    expect(singing.length).toBeGreaterThan(0)
    expect(singing.length).toBeLessThanOrEqual(3)
    expect(singing.every((s) => s.track === 'audience' && s.engine === 'comfy')).toBe(true)
    // Nunca no primeiro refrão nem duas vezes no mesmo.
    expect(singing.every((s) => s.start >= 60)).toBe(true)
    expect(new Set(singing.map((s) => Math.floor(s.start / 40))).size).toBe(singing.length)
    expect(singing.every((s) => /open mouths/.test(s.imagePrompt) && !/no singing/i.test(s.imagePrompt + s.videoPrompt))).toBe(true)
  })

  it('cada tipo de cena usa o motor certo e a escolha antiga da tela não interfere', () => {
    const all = scenes(['Verso', 'Refrão', 'Verso', 'Refrão'], { engine: 'comfy' })
    for (const s of all) expect([s.track, Boolean(s.singing), s.engine]).toEqual([s.track, Boolean(s.singing), s.track === 'singer' || s.track === 'band' || s.singing ? 'comfy' : 'flow'])
    expect(all.some((s) => s.engine === 'flow')).toBe(true)
  })

  it('B-roll mostra o show e o lugar, sem ninguém e sem repetir o plano seguido', () => {
    const broll = scenes(['Verso', 'Refrão', 'Verso', 'Refrão', 'Verso']).filter((s) => s.track === 'broll')
    expect(broll.length).toBeGreaterThan(2)
    for (const s of broll) {
      expect(s.imagePrompt).toMatch(/EMPTY FRAME: absolutely no people/)
      expect(s.imagePrompt).not.toMatch(/identities|audience faces/)
      expect(s.videoPrompt).toContain('Nobody enters the frame')
    }
    broll.slice(1).forEach((s, i) => expect(s.title).not.toBe(broll[i]!.title))
  })

  it('o guia do B-roll não leva silhueta de quem não tem foto anexada', () => {
    let n = 0
    const layout = defaultStage(() => `id${++n}`, ['Marcos'], [{ name: 'Zé', instrument: 'Violão' }])
    const people = (l: typeof layout) => l.entities.filter((e) => e.kind === 'singer' || e.kind === 'musician').map((e) => e.kind)
    const empty = stageForScene(layout, { track: 'broll' }, [{ id: 'r', role: 'stage' }])
    expect(people(empty.layout)).toEqual([])
    expect(empty.note).toContain('do not add any singer')
    expect(spatialPrompt(empty.layout, layout.cameras[0]!)).not.toContain('Marcos')
    expect(people(stageForScene(layout, { track: 'broll' }, [{ id: 'r', role: 'singer' }]).layout)).toEqual(['singer'])
    expect(stageForScene(layout, { track: 'band' }, []).layout).toBe(layout)
  })

  it('sem refrão ou sem plateia ninguém canta junto', () => {
    expect(scenes(['Verso', 'Verso']).filter((s) => s.singing)).toEqual([])
    expect(scenes(['Verso', 'Refrão', 'Refrão'], { audience: false }).filter((s) => s.track === 'audience')).toEqual([])
  })
})
