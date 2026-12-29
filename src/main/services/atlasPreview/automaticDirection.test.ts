import { describe, expect, it } from 'vitest'
import { defaultStage, spatialPrompt, stageForScene } from '../../../shared/atlasPreview/stageGeometry'
import type { PreviewAutomaticConfig, PreviewProject } from '../../../shared/atlasPreview/contracts'
import type { FlowMusicPlan } from '../../../shared/flowMusic'
import { SHOT_ANGLES } from '../../../shared/atlasPreview/shotAngles'
import { voiceTakes, type PreviewVoice, type PreviewVoiceTurn } from '../../../shared/atlasPreview/voices'
import { addDetailCameras, automaticScenes, directAutomaticScene, referencePlan, splitCutsByVoice } from './automaticDirection'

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

describe('ângulos de câmera da montagem', () => {
  const song = ['Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão']
  it('cantor e banda mudam de ângulo a cada cena, e plateia e B-roll não têm ângulo', () => {
    const all = scenes(song, { audience: false }).sort((a, b) => a.start - b.start)
    for (const track of ['singer', 'band'] as const) {
      const list = all.filter((s) => s.track === track).map((s) => s.angle)
      expect(list.length).toBeGreaterThan(2)
      expect(list.every(Boolean)).toBe(true)
      list.slice(1).forEach((a, i) => expect(a).not.toBe(list[i]))
    }
    expect(all.filter((s) => s.track !== 'singer' && s.track !== 'band').every((s) => s.angle === undefined)).toBe(true)
  })
  it('o texto da cena começa pela câmera do ângulo dela', () => {
    for (const s of scenes(song).filter((x) => x.track === 'singer' || x.track === 'band')) expect(s.imagePrompt).toContain(SHOT_ANGLES[s.angle!].shot)
  })
})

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
    for (const s of all) expect([s.track, Boolean(s.singing), s.engine]).toEqual([s.track, Boolean(s.singing), s.track === 'singer' || s.track === 'band' || s.singing || s.stageLights ? 'comfy' : 'flow'])
    expect(all.some((s) => s.engine === 'flow')).toBe(true)
  })

  it('B-roll mostra o show e o lugar, sem ninguém e sem repetir o plano seguido', () => {
    const broll = scenes(['Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão', 'Verso'], { concept: { title: '', story: '', mood: '', wardrobeSinger: '', wardrobeSecond: '', wardrobeBand: '', scenery: 'Varanda aprovada', props: '', lighting: 'luz dourada', palette: '', camera: '', audience: '', moments: [] } }).filter((s) => s.track === 'broll' && !s.stageLights)
    expect(broll.length).toBeGreaterThan(2)
    for (const s of broll) {
      expect(s.imagePrompt).toMatch(/EMPTY FRAME: absolutely no people/)
      expect(s.imagePrompt).not.toMatch(/identities|audience faces/)
      expect(s.videoPrompt).toContain('Nobody enters the frame')
      expect(s.imagePrompt).toContain('No musical instruments, no microphones')
      expect(s.imagePrompt).not.toMatch(/live concert|Varanda aprovada/)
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

describe('só a plateia canta', () => {
  const turn = (start: number, end: number, voice: PreviewVoiceTurn['voice'], withCrowd = false): PreviewVoiceTurn => ({ id: `t${start}`, start, end, voice, withCrowd, spoken: false, text: '', doubt: null })
  function show(turns: PreviewVoiceTurn[], patch: Partial<PreviewAutomaticConfig> = {}, section = 'Verso') {
    const captions = Array.from({ length: 8 }, (_, i) => ({ start: i * 5 + 0.3, end: i * 5 + 4.7, text: `verso ${i}` }))
    const plan = { durationSec: 40, bpm: 100, captions, cuts: captions.map((c, i) => ({ sceneNumber: i + 1, editStartSec: i * 5, editEndSec: i * 5 + 5, intervalClass: 'lead_vocal', requiresLipSync: true, section, label: '', editorialLyricExcerpt: c.text })) } as unknown as FlowMusicPlan
    let n = 0
    const layout = defaultStage(() => `id${++n}`, ['Marcos'], [{ name: 'Zé', instrument: 'Violão' }])
    addDetailCameras(layout, true)
    return automaticScenes({ id: 'preview', duration: 40, captions } as unknown as PreviewProject, plan, { ...config, ...patch }, layout, captions, turns)
  }
  const turns = [turn(0, 12, 'primary'), turn(12, 23, 'crowd'), turn(23, 40, 'primary')]

  it('o trecho vira LipSync da plateia, sem cantor junto, e a música segue coberta', () => {
    const all = show(turns)
    const crowd = all.filter((s) => s.spec.crowdOnly)
    expect(crowd[0].draft.start).toBe(12)
    expect(crowd.at(-1)!.draft.end).toBe(23)
    for (const s of crowd) {
      expect(s.draft).toMatchObject({ track: 'audience', singing: true, engine: 'comfy' })
      expect(s.draft.imagePrompt).toContain('the audience alone is singing')
      expect(s.spec.choices).toEqual(['audience'])
      expect(s.spec.lyric).toContain('verso')
    }
    for (const s of all.filter((x) => x.draft.track === 'singer')) expect(Math.min(s.draft.end, 23) - Math.max(s.draft.start, 12)).toBeLessThanOrEqual(0.001)
    let cursor = 0
    for (const { draft } of [...all].sort((a, b) => a.draft.start - b.draft.start)) { expect(draft.start).toBeLessThanOrEqual(cursor + 0.001); cursor = Math.max(cursor, draft.end) }
    expect(cursor).toBeCloseTo(40, 3)
    const audience = all.filter((s) => s.draft.track === 'audience').map((s) => s.draft).sort((a, b) => a.start - b.start)
    audience.slice(1).forEach((s, i) => expect(s.start).toBeGreaterThanOrEqual(audience[i].end - 0.001))
  })
  it('sem plateia no clipe, ou sem trecho dela, nada muda', () => {
    const strip = (list: ReturnType<typeof show>) => list.map((s) => ({ ...s.draft, cameraId: '' }))
    expect(strip(show(turns, { audience: false }))).toEqual(strip(show([], { audience: false })))
    expect(strip(show([turn(0, 40, 'primary')]))).toEqual(strip(show([])))
  })
  it('onde o público canta com o cantor, a plateia também aparece cantando', () => {
    const singing = (list: ReturnType<typeof show>) => list.filter((s) => s.draft.singing && !s.spec.crowdOnly)
    expect(singing(show([turn(0, 40, 'primary')]))).toEqual([])
    const all = show([turn(0, 40, 'primary', true)])
    expect(singing(all).length).toBeGreaterThan(0)
    expect(all.filter((s) => s.draft.track === 'singer').length).toBeGreaterThan(0)
  })
})

describe('dupla: cada cena mostra quem canta', () => {
  const turn = (start: number, end: number, voice: PreviewVoice): PreviewVoiceTurn => ({ id: `t${start}`, start, end, voice, spoken: false, text: '', doubt: null })
  /** Daniel, Livia, Daniel de novo no meio de um corte, e o refrão juntos. */
  const turns = [turn(0.3, 9.7, 'primary'), turn(10.3, 16.8, 'secondary'), turn(16.8, 19.7, 'primary'), turn(20.3, 39.7, 'both')]
  const duoConfig: PreviewAutomaticConfig = { ...config, formation: 'duo', secondaryChannelId: 'c2' }
  function duo(list?: PreviewVoiceTurn[], cuts = 8) {
    const captions = Array.from({ length: cuts }, (_, i) => ({ start: i * 5 + 0.3, end: i * 5 + 4.7, text: `verso ${i}` }))
    const duration = cuts * 5
    const plan = { durationSec: duration, bpm: 100, captions, cuts: captions.map((c, i) => ({ sceneNumber: i + 1, editStartSec: i * 5, editEndSec: i * 5 + 5, intervalClass: 'lead_vocal', requiresLipSync: true, section: i < 4 ? 'Verso' : 'Refrão', label: '', editorialLyricExcerpt: c.text })) } as unknown as FlowMusicPlan
    let n = 0
    const layout = defaultStage(() => `id${++n}`, ['Daniel', 'Livia'], [{ name: 'Zé', instrument: 'Violão' }])
    addDetailCameras(layout, true)
    return { layout, all: automaticScenes({ id: 'preview', duration, captions } as unknown as PreviewProject, plan, duoConfig, layout, captions, list) }
  }
  const singing = (list?: PreviewVoiceTurn[], cuts?: number) => duo(list, cuts).all.filter((s) => s.draft.track === 'singer')

  it('sem lista, a dupla continua junta em todas as cenas', () => {
    for (const list of [undefined, []]) for (const s of singing(list)) {
      expect(s.keys[0]).toBe('duo')
      expect(s.draft).not.toHaveProperty('voice')
      expect(s.draft.title).toContain('Dupla')
    }
  })
  it('usa a foto, a câmera e o texto de quem canta', () => {
    const { layout, all } = duo(turns)
    const of = (voice: PreviewVoice) => all.filter((s) => s.draft.voice === voice)
    expect(all.filter((s) => s.draft.track !== 'singer').every((s) => s.draft.voice === undefined)).toBe(true)
    const camera = (id: string) => layout.cameras.find((c) => c.id === id)!.name
    for (const [voice, key, name, other] of [['primary', 'singer', 'Daniel', 'Livia'], ['secondary', 'singer2', 'Livia', 'Daniel']] as const) {
      expect(of(voice).length).toBeGreaterThan(0)
      for (const s of of(voice)) {
        expect(s.keys[0]).toBe(key)
        expect(s.draft.title).toContain(name)
        expect(s.draft.imagePrompt).toContain(`Only ${name} sings`)
        expect(s.draft.imagePrompt).toContain(`${other} is out of frame or softly out of focus with mouth closed`)
        expect(s.draft.videoPrompt).toContain(`Only ${name} sings`)
        expect(camera(s.draft.cameraId)).toContain(name)
      }
    }
    expect(of('both').every((s) => s.keys[0] === 'duo')).toBe(true)
  })
  it('nenhuma cena do cantor passa da troca de voz e a música segue coberta', () => {
    const { all } = duo(turns), takes = voiceTakes(turns)
    for (const s of all.filter((x) => x.draft.track === 'singer')) for (const take of takes.filter((x) => x.voice !== s.draft.voice)) {
      expect(Math.min(s.draft.end, take.end) - Math.max(s.draft.start, take.start)).toBeLessThanOrEqual(0.001)
    }
    let cursor = 0
    for (const { draft } of [...all].sort((a, b) => a.draft.start - b.draft.start)) { expect(draft.start).toBeLessThanOrEqual(cursor + 0.001); cursor = Math.max(cursor, draft.end) }
    expect(cursor).toBeCloseTo(40, 3)
  })
  it('na troca de cantor o corte é seco; plateia, banda e B-roll só entram de tempos em tempos', () => {
    const trade = Array.from({ length: 12 }, (_, i) => turn(i * 5 + 0.3, i * 5 + 4.7, i % 2 ? 'secondary' : 'primary'))
    const { all } = duo(trade, 12)
    const covers = all.filter((s) => s.spec.overlay)
    expect(covers.length).toBeGreaterThan(0)
    expect(covers.length).toBeLessThan(8)
    expect(new Set(all.filter((s) => s.draft.track === 'singer').map((s) => s.draft.voice))).toEqual(new Set(['primary', 'secondary']))
  })
  it('o plano escrito pela IA mantém quem canta', () => {
    const { layout, all } = duo(turns)
    const livia = all.find((s) => s.draft.voice === 'secondary')!
    const written = directAutomaticScene(livia, { track: 'singer', title: 'Olhar', shot: 'Tight 85mm portrait', motion: 'Slow push', musician: '' }, duoConfig, layout)
    expect(written.draft.voice).toBe('secondary')
    expect(written.draft.imagePrompt).toContain('Only Livia sings')
    expect(written.draft.imagePrompt).not.toContain('both at their assigned microphones')
  })
})

describe('corte dividido onde a voz muda', () => {
  it('resposta do segundo cantor sem legenda continua sendo cena dele', () => {
    const captions = [{ start: 0.3, end: 7.7, text: 'verso inteiro' }, { start: 8.3, end: 10.5, text: 'só a primeira parte' }]
    const plan = { durationSec: 16, bpm: 100, captions, cuts: [[0, 8], [8, 16]].map(([a, b], i) => ({ sceneNumber: i + 1, editStartSec: a, editEndSec: b, intervalClass: 'lead_vocal', requiresLipSync: true, section: 'Verso', label: '', editorialLyricExcerpt: '' })) } as unknown as FlowMusicPlan
    let n = 0
    const layout = defaultStage(() => `id${++n}`, ['Daniel', 'Livia'], [{ name: 'Zé', instrument: 'Violão' }])
    addDetailCameras(layout, true)
    const turn = (start: number, end: number, voice: PreviewVoice): PreviewVoiceTurn => ({ id: `t${start}`, start, end, voice, spoken: false, text: '', doubt: null })
    const all = automaticScenes({ id: 'preview', duration: 16, captions } as unknown as PreviewProject, plan, { ...config, formation: 'duo', secondaryChannelId: 'c2' }, layout, captions, [turn(0.3, 10.8, 'primary'), turn(12, 15.8, 'secondary')])
    const livia = all.find((s) => s.draft.voice === 'secondary')
    expect(livia?.draft).toMatchObject({ track: 'singer', end: 16 })
    // O começo pode ficar sob a cena de cobertura da troca.
    expect(livia!.draft.start).toBeGreaterThanOrEqual(11.39)
    expect(livia!.draft.start).toBeLessThan(13.5)
  })
  const cut = (editStartSec: number, editEndSec: number) => ({ editStartSec, editEndSec })
  const spans = (cuts: ReturnType<typeof cut>[]) => cuts.map((c) => [c.editStartSec, c.editEndSec])
  const takes = (at: number) => [{ start: 0, end: at, voice: 'primary' as const }, { start: at + 0.4, end: 20, voice: 'secondary' as const }]
  it('divide no meio da pausa entre os dois', () => {
    expect(spans(splitCutsByVoice([cut(0, 6), cut(6, 12)], takes(8), () => true))).toEqual([[0, 6], [6, 8.2], [8.2, 12]])
  })
  it('não cria pedaço menor que 1 s nem mexe em corte instrumental', () => {
    expect(spans(splitCutsByVoice([cut(0, 6), cut(6, 12)], takes(6.5), () => true))).toEqual([[0, 6], [6, 12]])
    expect(spans(splitCutsByVoice([cut(0, 6), cut(6, 12)], takes(8), () => false))).toEqual([[0, 6], [6, 12]])
  })
})

describe('o que foi escolhido no editor de música decide a cena', () => {
  type Cut = { choice?: 'canto' | 'instrumental' | 'plateia' | 'banda_instrumental'; subtype?: string; sung?: boolean; caption?: boolean }
  function direct(list: Cut[], patch: Partial<PreviewAutomaticConfig> = {}) {
    const duration = list.length * 6
    const captions = list.flatMap((c, i) => c.caption ? [{ start: i * 6 + 0.3, end: i * 6 + 5.7, text: `linha cantada número ${i}` }] : [])
    const plan = {
      durationSec: duration, bpm: 100, captions,
      cuts: list.map((c, i) => ({ sceneNumber: i + 1, editStartSec: i * 6, editEndSec: (i + 1) * 6, intervalClass: c.sung ? 'lead_vocal' : 'instrumental', requiresLipSync: !!c.sung, section: 'Verso', label: 'Verso', editorialLyricExcerpt: '', editorChoice: c.choice, editorSubtype: c.subtype })),
    } as unknown as FlowMusicPlan
    let n = 0
    const layout = defaultStage(() => `id${++n}`, ['Marcos'], [{ name: 'Zé', instrument: 'Violão' }, { name: 'Bia', instrument: 'Bateria' }])
    addDetailCameras(layout, true)
    const drafts = automaticScenes({ id: 'preview', duration, captions } as unknown as PreviewProject, plan, { ...config, ...patch }, layout).map((s) => s.draft)
    /** Faixa que cobre a maior parte do trecho `i`. */
    const at = (i: number) => drafts.filter((s) => s.start <= i * 6 + 3 && s.end > i * 6 + 3)
    return { drafts, at }
  }

  it('canto marcado vai para o cantor mesmo sem legenda da análise', () => {
    const { at } = direct([{ choice: 'canto', sung: true }, { choice: 'canto', sung: true, caption: true }])
    expect(at(0).map((s) => s.track)).toContain('singer')
  })

  it('banda + instrumental mostra músico, inclusive na abertura', () => {
    const { at } = direct([{ choice: 'banda_instrumental' }, { choice: 'canto', sung: true, caption: true }])
    expect(at(0).map((s) => s.track)).toEqual(['band'])
  })

  it('instrumental não põe músico nem cantor: mostra o lugar', () => {
    const { at } = direct([{ choice: 'canto', sung: true, caption: true }, { choice: 'instrumental' }, { choice: 'instrumental' }], { audience: false })
    expect(at(1).map((s) => s.track)).toEqual(['broll'])
    expect(at(2).map((s) => s.track)).toEqual(['broll'])
  })

  it('plateia marcada vai para a plateia, cantando só quando há canto no trecho', () => {
    const { at } = direct([{ choice: 'canto', sung: true, caption: true }, { choice: 'plateia', caption: true }, { choice: 'plateia' }])
    expect(at(1)).toMatchObject([{ track: 'audience', singing: true }])
    expect(at(2)).toMatchObject([{ track: 'audience', singing: false }])
  })

  it('plateia em clipe sem público vira B-roll, nunca plateia inventada', () => {
    const { drafts } = direct([{ choice: 'plateia' }], { audience: false })
    expect(drafts.map((s) => s.track)).toEqual(['broll'])
  })

  it('solo marcado chama o instrumento certo', () => {
    const { at } = direct([{ choice: 'canto', sung: true, caption: true }, { choice: 'banda_instrumental', subtype: 'DRUM_SOLO' }, { choice: 'banda_instrumental', subtype: 'ACOUSTIC_GUITAR_SOLO' }])
    expect(at(1)[0]!.title).toContain('Bia')
    expect(at(2)[0]!.title).toContain('Zé')
  })
})

describe('tipos de clipe na direção automática', () => {
  const song = ['Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão']
  it('clipe musical: o cantor canta fora do palco e aparece vivendo a história sem cantar', () => {
    const all = scenes(song, { presentation: 'clip', withBand: false, audience: false })
    const sung = all.filter((s) => s.track === 'singer'), living = all.filter((s) => s.imagePrompt.includes('ACTING SHOT'))
    expect(sung.length).toBeGreaterThan(0)
    for (const s of sung) {
      expect(s.imagePrompt).toContain('singing with real emotion inside the story')
      expect(s.imagePrompt).not.toContain('exact microphone')
    }
    expect(living.length).toBeGreaterThan(0)
    for (const s of living) {
      expect([s.track, s.engine]).toEqual(['broll', 'flow'])
      expect(s.imagePrompt).not.toContain('EMPTY FRAME')
      expect(s.videoPrompt).not.toContain('Nobody enters')
    }
    expect(all.some((s) => s.imagePrompt.includes('EMPTY FRAME'))).toBe(true)
  })
  it('DVD e Solo mantêm o B-roll sem ninguém e levam o próprio visual', () => {
    const dvd = scenes(song, { presentation: 'dvd' }), solo = scenes(song, { presentation: 'solo', withBand: false, audience: false })
    expect(dvd.some((s) => s.imagePrompt.includes('filmed for a DVD release'))).toBe(true)
    expect(solo.every((s) => s.track === 'singer' || s.track === 'broll')).toBe(true)
    expect(solo.some((s) => s.imagePrompt.includes('completely alone'))).toBe(true)
    for (const s of [...dvd, ...solo].filter((x) => x.track === 'broll' && !x.stageLights)) expect(s.imagePrompt).toContain('EMPTY FRAME')
  })
  it('clipe musical não gera microfone nem vistas de palco', () => {
    let n = 0
    const layout = defaultStage(() => `r${++n}`, ['Marcos'], [])
    const keys = (presentation: PreviewAutomaticConfig['presentation']) => referencePlan({ ...config, presentation, withBand: false, audience: false }, layout, null, null, { main: 'ref' }).map((r) => r.key)
    expect(keys('clip')).toEqual(['singer', 'stage'])
    expect(keys('dvd')).toEqual(['singer', 'microphone', 'stage', 'front', 'rear', 'left', 'right'])
  })
  describe('objetos que se repetem', () => {
    const concept = { title: 't', story: 's', mood: '', wardrobeSinger: 'w', wardrobeSecond: '', wardrobeBand: '', scenery: 'trapiche', props: 'carro bege e cadeira', lighting: '', palette: '', camera: '', audience: '', moments: [] }
    const objects = [{ name: 'Carro antigo', english: 'vintage car', look: 'sedã bege fosco' }, { name: 'Cadeira dobrável', english: 'folding chair', look: 'lona crua' }]
    const plan = (patch: Partial<PreviewAutomaticConfig>) => {
      let n = 0
      return referencePlan({ ...config, withBand: false, audience: false, ...patch }, defaultStage(() => `r${++n}`, ['Marcos'], []), null, null, { main: 'ref' })
    }
    it('cada um ganha imagem própria e sai da foto do cenário da história', () => {
      const jobs = plan({ presentation: 'clip', concept: { ...concept, objects } })
      expect(jobs.map((j) => [j.key, j.title])).toEqual([['singer', 'Look · Marcos'], ['object-1', 'Carro antigo'], ['object-2', 'Cadeira dobrável'], ['stage', 'Cenário principal da história']])
      expect(jobs[1]).toMatchObject({ role: 'object', dependencies: [] })
      expect(jobs[1]!.prompt).toContain('sedã bege fosco')
      expect(jobs[3]!.prompt).toContain('Leave these story objects out')
      expect(jobs[3]!.prompt).not.toContain('carro bege')
    })
    it('no show, a foto do palco parte das imagens dos objetos', () => {
      expect(plan({ presentation: 'show', concept: { ...concept, objects } }).find((j) => j.key === 'stage')!.dependencies).toEqual(['microphone', 'object-1', 'object-2'])
    })
    it('ideia escrita antes da lista usa os objetos de cena numa prancha só', () => {
      expect(plan({ presentation: 'clip', concept }).map((j) => [j.key, j.title])).toContainEqual(['object-1', 'Objetos da história'])
      expect(plan({ presentation: 'clip', concept: { ...concept, props: '' } }).map((j) => j.key)).toEqual(['singer', 'stage'])
    })
  })
})

describe('palco de longe com as luzes na batida', () => {
  const song = ['Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão']
  const far = (patch: Partial<PreviewAutomaticConfig>) => scenes(song, patch).filter((s) => s.stageLights)
  it('show e DVD ganham poucos planos, espaçados, nunca na abertura, no ComfyUI', () => {
    for (const presentation of ['show', 'dvd'] as const) {
      const list = far({ presentation }).sort((a, b) => a.start - b.start)
      expect(list.length).toBeGreaterThanOrEqual(2)
      expect(list.length).toBeLessThanOrEqual(5)
      for (const s of list) {
        expect([s.track, s.engine]).toEqual(['broll', 'comfy'])
        expect(s.start).toBeGreaterThan(0)
        expect(s.imagePrompt).toContain('STAGE FROM AFAR')
        expect(s.imagePrompt).not.toMatch(/EMPTY FRAME|No audience in frame/)
        expect(s.videoPrompt).toContain('about 100 pulses per minute')
      }
      list.slice(1).forEach((s, i) => expect(s.start - list[i]!.end).toBeGreaterThanOrEqual(12))
    }
  })
  it('estúdio, clipe musical, solo e acústico não têm', () => {
    for (const presentation of ['studio', 'clip', 'solo', 'acoustic'] as const) expect(far({ presentation, audience: false })).toEqual([])
  })
})

describe('escolha do editor junto da escuta e do tipo de clipe', () => {
  function direct(choice: string | undefined, patch: Partial<PreviewAutomaticConfig> = {}) {
    const plan = {
      durationSec: 24, bpm: 100, captions: [{ start: 0.3, end: 5.7, text: 'primeira linha cantada' }],
      cuts: [0, 1, 2, 3].map((i) => ({ sceneNumber: i + 1, editStartSec: i * 6, editEndSec: (i + 1) * 6, intervalClass: i ? 'instrumental' : 'lead_vocal', requiresLipSync: !i, section: 'Verso', label: 'Verso', editorialLyricExcerpt: '', editorChoice: i ? choice : 'canto' })),
    } as unknown as FlowMusicPlan
    let n = 0
    const layout = defaultStage(() => `x${++n}`, ['Marcos'], [{ name: 'Zé', instrument: 'Violão' }])
    addDetailCameras(layout, true)
    return automaticScenes({ id: 'preview', duration: 24, captions: plan.captions } as unknown as PreviewProject, plan, { ...config, ...patch }, layout, undefined, [{ start: 6.1, end: 11.9, voice: 'crowd' }] as never)
  }
  const at = (list: ReturnType<typeof direct>, sec: number) => list.filter((s) => s.draft.start <= sec && s.draft.end > sec).map((s) => s.draft.track)

  it('banda marcada no editor vence a escuta de plateia; sem marca, a plateia canta', () => {
    expect(at(direct('banda_instrumental'), 9)).toEqual(['band'])
    expect(at(direct(undefined), 9)).toContain('audience')
  })

  it('trecho marcado não vira palco de longe', () => {
    expect(direct('banda_instrumental').some((s) => s.spec.stageLights && !s.spec.overlay)).toBe(false)
  })

  it('no clipe com história o cantor não herda microfone nem banda dos planos de show', () => {
    const sung = direct(undefined, { presentation: 'clip', withBand: false, audience: false }).filter((s) => s.draft.track === 'singer')
    expect(sung.length).toBeGreaterThan(0)
    for (const s of sung) {
      expect(s.spec.shot).not.toMatch(/microphone|band/i)
      expect(s.spec.role).toBeUndefined()
    }
  })
})

describe('ângulos novos na montagem', () => {
  const song = ['Verso', 'Verso', 'Refrão', 'Refrão', 'Verso', 'Refrão', 'Verso', 'Refrão', 'Refrão']
  const sungAngles = (patch: Partial<PreviewAutomaticConfig>) => scenes(song, patch).filter((s) => s.track === 'singer').sort((a, b) => a.start - b.start)
  it('show e DVD com plateia usam as câmeras de show sem colocar cantor/banda de costas para a plateia', () => {
    for (const presentation of ['show', 'dvd'] as const) {
      const list = sungAngles({ presentation, audience: true })
      expect(list.at(-1)!.angle).toBe('crowd')
      expect(list.map((s) => s.angle)).not.toContain('turned')
      expect(['backlight', 'crowd', 'through']).toContain(list[0]!.angle)
      for (const s of list) {
        expect(s.imagePrompt).toContain('NEVER')
        expect(s.imagePrompt).not.toContain('Any stands behind the stage')
      }
    }
    let rIdx = 0
    const showLayout = defaultStage(() => `ref-${++rIdx}`, ['Marcos'], [{ name: 'Zé', instrument: 'Violão' }])
    const refs = referencePlan({ ...config, presentation: 'show', audience: true }, showLayout, null, null, { main: 'ref' })
    expect(refs.find((r) => r.key === 'stage')!.prompt).toContain('SINGLE-FRONT STAGE ORIENTATION')
    for (const key of ['front', 'left', 'right']) {
      expect(refs.find((r) => r.key === key)!.prompt).toContain('PERFORMER ORIENTATION LOCK')
    }
    expect(refs.find((r) => r.key === 'rear')!.prompt).toContain('NEVER turn the singer or any band member to face the camera with their backs to the audience')
    for (const patch of [{ presentation: 'clip' }, { presentation: 'studio', audience: false }, { presentation: 'show', audience: false }] as const) {
      const list = sungAngles(patch).map((s) => s.angle)
      expect(list.some((a) => a && SHOT_ANGLES[a].special)).toBe(true); expect(list).not.toContain('crowd'); expect(list).not.toContain('edge')
    }
  })
})
