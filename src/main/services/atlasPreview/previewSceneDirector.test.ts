import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreviewAutomaticConfig, PreviewProject } from '../../../shared/atlasPreview/contracts'
import type { FlowMusicPlan } from '../../../shared/flowMusic'
import { defaultStage } from '../../../shared/atlasPreview/stageGeometry'

const m = vi.hoisted(() => ({ ai: vi.fn(), ready: vi.fn(), elsewhere: [] as { track: string; title: string; shot: string }[], openings: [] as { track: string; title: string; shot: string }[] }))
vi.mock('../production/releaseAi', () => ({ runReleaseAi: m.ai, assertReleaseAiReady: m.ready }))
vi.mock('./AtlasPreviewService', () => ({ getPreviewProjectDir: () => '/tmp', shotsFromOtherPreviews: () => m.elsewhere, openingsFromOtherPreviews: () => m.openings }))
vi.mock('./previewChatContext', () => ({ collectFullPreviewSystemContext: async () => ({ songLyrics: 'a letra inteira', artistCast: null, audioIntelligence: null, audioCachePath: '' }) }))
vi.mock('./previewAudioIntelligence', () => ({ formatAudioIntelligenceForPrompt: () => 'violino aos 40s' }))
vi.mock('./previewNeuralMemories', () => ({ previewNeuralMemories: async () => ({ block: 'nunca usar luz verde', count: 2 }) }))
vi.mock('../flow/FlowMusicPlanService', () => ({ getFlowMusicSnapshot: () => ({ plan: { bpm: 90 } }) }))
vi.mock('../liveDirector/LiveDirectorService', () => ({ readArtistCastForChannel: () => null }))

import { addDetailCameras, automaticScenes, type AutomaticScene, type WrittenScene } from './automaticDirection'
import { openingProblem } from './previewOpening'
import { rejectWrittenScene, writePreviewScenes } from './previewSceneDirector'

const config: PreviewAutomaticConfig = { formation: 'solo', secondaryChannelId: null, withBand: true, presentation: 'show', audience: true, brief: '', engine: 'flow' }
const parts = ['Intro', 'Verso', 'Verso', 'Verso', 'Refrão', 'Refrão', 'Solo', 'Solo', 'Verso', 'Verso', 'Refrão', 'Refrão', 'Refrão']
const sung = (s: string) => s !== 'Intro' && s !== 'Solo'
const captions = parts.flatMap((s, i) => (sung(s) ? [{ start: i * 5 + 0.3, end: i * 5 + 4.7, text: `linha cantada número ${i}` }] : []))
const project = { id: 'preview', name: 'Estrada', duration: parts.length * 5, captions, sourceProjectId: 'p', trackId: 't' } as unknown as PreviewProject
let n = 0
const layout = defaultStage(() => `id${++n}`, ['Marcos'], [{ name: 'Zé', instrument: 'Violão' }, { name: 'Bia', instrument: 'Bateria' }])
addDetailCameras(layout, true)
const musicians = layout.entities.filter((e) => e.kind === 'musician').map((e) => e.name)
const plan = {
  durationSec: project.duration, bpm: 90, captions,
  cuts: parts.map((section, i) => ({ sceneNumber: i + 1, editStartSec: i * 5, editEndSec: (i + 1) * 5, intervalClass: sung(section) ? 'lead_vocal' : 'instrumental', requiresLipSync: sung(section), section, label: section, editorialLyricExcerpt: '' })),
} as unknown as FlowMusicPlan
const skeleton = () => automaticScenes(project, plan, config, layout)

/** Palavras próprias de cada cena, para nenhuma parecer cópia. */
const unique = (i: number) => Array.from({ length: 9 }, (_, k) => `detail${String.fromCharCode(97 + (i % 26), 97 + k, 97 + ((i * 7 + k) % 26))}`).join(' ')
const good = (s: AutomaticScene, i: number) => ({ n: i + 1, track: s.spec.track, title: `Cena ${i + 1}`, shot: `${s.spec.stageLights ? 'Extreme wide view of the distant stage' : 'Tight 85mm frame'} with ${unique(i)}`, motion: 'Slow push-in', musician: s.spec.track === 'band' ? musicians[i % musicians.length] : '' })
const asked = (prompt: string) => (/somente as cenas ([\d, ]+),/.exec(prompt)![1].split(', ')).map((v) => Number(v) - 1)

const answer = (reply: (r: { prompt: string }) => unknown) => m.ai.mockImplementation((_d: unknown, r: { prompt: string }) => Promise.resolve(reply(r)))
beforeEach(() => { m.ai.mockReset(); m.ready.mockReset(); m.elsewhere = []; m.openings = [] })

describe('a IA escreve cada cena', () => {
  it('troca o texto de todas e mantém tempo, faixa, canto e proteções do Atlas', async () => {
    const scenes = skeleton()
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => good(scenes[i], i)) } }))
    const out = await writePreviewScenes({ project, scenes, config, layout })
    expect(out).toMatchObject({ written: scenes.length, provider: 'Codex', memories: 2 })
    out.scenes.forEach((s, i) => {
      expect([s.draft.start, s.draft.end, s.draft.track, s.draft.singing]).toEqual([scenes[i].draft.start, scenes[i].draft.end, scenes[i].draft.track, scenes[i].draft.singing])
      expect(s.draft.imagePrompt).toContain(unique(i))
      expect(s.draft.motion.at(-1)!.end).toBeCloseTo(s.draft.end - s.draft.start, 6)
      if (s.draft.track === 'broll' && !s.draft.stageLights) expect(s.draft.imagePrompt).toContain('EMPTY FRAME: absolutely no people')
      if (s.draft.track === 'singer') expect(s.draft.imagePrompt).toContain('LipSync framing (waist-up or closer')
    })
    const prompt = m.ai.mock.calls[0][1].prompt as string
    expect(prompt).toContain('nunca usar luz verde')
    expect(prompt).toContain('a letra inteira')
    expect(prompt).toContain('nunca ponha plateia atrás deles')
    expect(prompt).toContain('canta: "linha cantada número 1')
  })

  it('cada cena leva a imagem dos objetos que aparecem nela, mesmo quando a IA esquece de marcar', async () => {
    const story: PreviewAutomaticConfig = { ...config, presentation: 'clip', withBand: false, audience: false, concept: { title: 't', story: 's', mood: '', wardrobeSinger: 'w', wardrobeSecond: '', wardrobeBand: '', scenery: 'garagem', props: '', lighting: '', palette: '', camera: '', audience: '', moments: [], objects: [{ name: 'Carro antigo', english: 'vintage car', look: 'bege fosco' }, { name: 'Celular', english: 'phone', look: 'preto' }] } }
    const scenes = automaticScenes(project, plan, story, layout)
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => {
      const s = good(scenes[i], i)
      return i === 1 ? { ...s, objects: ['object-1', 'object-9'] } : i === 2 ? { ...s, shot: `${s.shot} beside the parked car`, objects: [] } : { ...s, objects: [] }
    }) } }))
    const out = await writePreviewScenes({ project, scenes, config: story, layout })
    expect(m.ai.mock.calls[0][1].prompt).toContain('object-1: Carro antigo (vintage car). bege fosco')
    for (const i of [1, 2]) expect(out.scenes[i].keys).toEqual([...scenes[i].keys.filter((k) => !k.startsWith('object')), 'object-1'])
    expect(out.scenes[3].keys.some((k) => k.startsWith('object'))).toBe(false)
  })

  it('só libera as imagens quando há IA conectada, antes de começar a escrever', async () => {
    const scenes = skeleton(), onStart = vi.fn()
    m.ready.mockImplementationOnce(() => { throw new Error('Conecte uma IA') })
    await expect(writePreviewScenes({ project, scenes, config, layout, onStart })).rejects.toThrow('Conecte uma IA')
    expect(onStart).not.toHaveBeenCalled()
    answer((r) => { expect(onStart).toHaveBeenCalledTimes(1); return { provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => good(scenes[i], i)) } } })
    await writePreviewScenes({ project, scenes, config, layout, onStart })
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('na dupla, a IA sabe quem canta em cada cena e não troca o cantor', async () => {
    let k = 0
    const stage = defaultStage(() => `d${++k}`, ['Daniel', 'Livia'], [{ name: 'Zé', instrument: 'Violão' }, { name: 'Bia', instrument: 'Bateria' }])
    addDetailCameras(stage, true)
    const duo: PreviewAutomaticConfig = { ...config, formation: 'duo', secondaryChannelId: 'c2' }
    const turn = (start: number, end: number, voice: 'primary' | 'secondary' | 'both') => ({ id: `t${start}`, start, end, voice, spoken: false, text: '', doubt: null })
    const scenes = automaticScenes(project, plan, duo, stage, captions, [turn(5.3, 14.7, 'primary'), turn(15.3, 19.7, 'secondary'), turn(20.3, 29.7, 'both'), turn(40.3, 64.7, 'secondary')])
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => good(scenes[i], i)) } }))
    const out = await writePreviewScenes({ project, scenes, config: duo, layout: stage })
    const prompt = m.ai.mock.calls[0][1].prompt as string
    for (const part of ['quem canta: Daniel', 'quem canta: Livia', 'quem canta: os dois juntos', 'mostra só quem a cena indica']) expect(prompt).toContain(part)
    expect(out.scenes.map((s) => s.draft.voice)).toEqual(scenes.map((s) => s.draft.voice))
    const livia = scenes.find((s) => s.spec.voice === 'secondary')!
    const written: WrittenScene = { ...good(livia, 3), track: 'singer', shot: 'Tight 85mm portrait of Daniel leaning into the microphone, warm rim light' }
    expect(rejectWrittenScene(livia, written, [], ['Daniel', 'Livia'], [])).toBe('nesta cena quem aparece cantando é só Livia')
    expect(rejectWrittenScene(livia, { ...written, shot: written.shot.replace('Daniel', 'Livia') }, [], ['Daniel', 'Livia'], [])).toBeNull()
    expect(rejectWrittenScene(livia, { ...written, shot: 'Focused 85mm portrait of Livia leaning into the microphone, warm light' }, [], ['Ed Lima', 'Livia'], [])).toBeNull()
    expect(rejectWrittenScene(livia, { ...written, shot: 'Tight 85mm portrait, MC Daniel singing beside her at the microphone' }, [], ['MC Daniel', 'MC Livia'], [])).toContain('só MC Livia')
  })

  it('não repete ideia de plateia ou B-roll que já está em outro clipe', async () => {
    const scenes = skeleton()
    const crowd = scenes.findIndex((s) => s.spec.track === 'audience')
    m.elsewhere = [{ track: 'audience', title: 'Fã enxugando lágrima', shot: 'A fan wipes a tear' }]
    let round = 0
    answer((r) => { round++; return { provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => ({ ...good(scenes[i], i), ...(i === crowd && round === 1 ? { title: 'Fã enxugando lágrima' } : {}) })) } } })
    const out = await writePreviewScenes({ project, scenes, config, layout })
    expect(m.ai.mock.calls[0][1].prompt).toContain('[audience] Fã enxugando lágrima')
    expect(asked(m.ai.mock.calls[1][1].prompt)).toEqual([crowd])
    expect(m.ai.mock.calls[1][1].prompt).toContain('já foi usada em outro clipe')
    expect(out.scenes[crowd].draft.title).toBe(`Cena ${crowd + 1}`)
  })

  it('pede de novo só as recusadas e usa o texto de proteção no que ainda não servir', async () => {
    const scenes = skeleton()
    const broll = scenes.findIndex((s) => s.spec.track === 'broll' && !s.spec.stageLights && s.spec.start > 0)
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => (i === broll ? { ...good(scenes[i], i), shot: `Hands of a musician tuning strings, ${unique(i)}` } : good(scenes[i], i))) } }))
    const out = await writePreviewScenes({ project, scenes, config, layout })
    expect(m.ai).toHaveBeenCalledTimes(3)
    expect(asked(m.ai.mock.calls[1][1].prompt)).toEqual([broll])
    expect(asked(m.ai.mock.calls[2][1].prompt)).toEqual([broll])
    expect(m.ai.mock.calls[1][1].prompt).toContain('B-roll não pode citar pessoas')
    expect(out.written).toBe(scenes.length - 1)
    expect(out.scenes[broll]).toEqual(scenes[broll])
  })

  it('a troca de faixa ajusta câmera, referências e motor', async () => {
    const scenes = skeleton()
    const at = scenes.findIndex((s) => s.spec.track !== 'broll' && s.spec.choices.includes('broll'))
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => ({ ...good(scenes[i], i), ...(i === at ? { track: 'broll', musician: '' } : {}) })) } }))
    const out = await writePreviewScenes({ project, scenes, config, layout })
    expect(out.scenes[at]).toMatchObject({ keys: ['stage'], draft: { track: 'broll', engine: 'flow' } })
    for (const track of ['singer', 'band', 'audience', 'broll']) {
      const line = out.scenes.filter((s) => s.draft.track === track).map((s) => s.draft).sort((a, b) => a.start - b.start)
      line.slice(1).forEach((s, i) => expect(s.start).toBeGreaterThanOrEqual(line[i].end - 0.001))
    }
  })

  it('sem nenhuma cena aproveitada, interrompe em vez de usar as fórmulas em silêncio', async () => {
    m.ai.mockResolvedValue({ provider: 'Codex', data: { scenes: [] } })
    await expect(writePreviewScenes({ project, scenes: skeleton(), config, layout })).rejects.toThrow('As imagens já criadas estão guardadas')
  })
})

describe('abertura do vídeo', () => {
  const emptyStage = { title: 'Palco vazio', shot: 'Wide view of the empty stage, amber glow resting on the wooden boards before the show' }

  it('começa podendo mostrar gente: banda e plateia entram como opção', () => {
    expect(skeleton()[0].spec).toMatchObject({ start: 0, choices: ['broll', 'band', 'audience'] })
    const alone = automaticScenes(project, plan, { ...config, withBand: false, audience: false }, layout)
    expect(alone[0].spec.choices).toEqual(['broll'])
  })

  it('palco vazio na abertura volta para a IA, com as aberturas dos outros clipes no pedido', async () => {
    const scenes = skeleton()
    m.openings = [{ track: 'band', title: 'Corda estoura', shot: 'A guitar string snaps' }]
    let round = 0
    answer((r) => { round++; return { provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => ({ ...good(scenes[i], i), ...(i === 0 && round === 1 ? emptyStage : {}) })) } } })
    const out = await writePreviewScenes({ project, scenes, config, layout })
    expect(m.ai.mock.calls[0][1].prompt).toContain('Corda estoura')
    expect(asked(m.ai.mock.calls[1][1].prompt)).toEqual([0])
    expect(out.scenes[0].draft.imagePrompt).toContain(unique(0))
    expect(out.scenes[0].draft.imagePrompt).toContain('OPENING FRAME OF THE VIDEO')
    expect(out.scenes[1].draft.imagePrompt).not.toContain('OPENING FRAME OF THE VIDEO')
  })

  it('sem abertura própria, para antes das cenas em vez de usar o texto fixo', async () => {
    const scenes = skeleton()
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => ({ ...good(scenes[i], i), ...(i === 0 ? emptyStage : {}) })) } }))
    await expect(writePreviewScenes({ project, scenes, config, layout })).rejects.toThrow(/abertura.*As imagens já criadas estão guardadas/)
    expect(m.ai).toHaveBeenCalledTimes(4)
  })

  it('recusa lugar vazio e abertura parecida com a de outro clipe, em qualquer faixa', () => {
    const w = (shot: string, title = 'Título') => ({ track: 'broll' as const, title, shot, motion: 'Slow drift', musician: '' })
    for (const shot of ['Rows of seats fading into darkness', 'A lone microphone under a spotlight', 'Deserted wooden dance hall at dusk', 'Venue facade glowing at night']) expect(openingProblem(w(shot), [])).toMatch(/lugar vazio/)
    const shot = 'Rain bursts on a rusted truck hood while a photograph slides across the wet metal'
    expect(openingProblem(w(shot), [])).toBeNull()
    expect(openingProblem(w('Rain bursts on a rusted truck hood while a letter slides over the wet metal'), [{ title: 'Outra', shot }])).toMatch(/outro clipe/)
    expect(openingProblem(w('Something else entirely'), [{ title: 'título ', shot }])).toMatch(/outro clipe/)
    expect(openingProblem({ ...w('Drummer strikes the snare on stage, sweat flying off the skin'), track: 'band' }, [])).toBeNull()
    expect(openingProblem({ ...w('Drummer walks across the empty stage'), track: 'band' }, [])).toMatch(/lugar vazio/)
  })
})

describe('proteções do texto da IA', () => {
  const scenes = skeleton()
  const of = (track: string, singing = false) => scenes.find((s) => s.spec.track === track && s.spec.singing === singing)!
  const text = (track: WrittenScene['track'], shot: string, musician = ''): WrittenScene => ({ track, title: 'Título', shot, motion: 'Slow drift', musician })
  const check = (s: AutomaticScene, w: WrittenScene, used: string[] = []) => rejectWrittenScene(s, w, used, ['Marcos'], musicians)

  it('recusa o que quebraria a regra de cada faixa', () => {
    expect(check(of('broll'), text('broll', 'Warm light over the empty wooden floor while the crowd waits outside'))).toMatch(/B-roll/)
    expect(check(of('broll'), text('broll', 'Warm light over the empty wooden floor beside the stool of Marcos'))).toMatch(/B-roll/)
    expect(check(of('singer'), text('singer', 'Wide shot of the whole stage with a tiny performer at the microphone'))).toMatch(/de perto/)
    expect(check(of('singer'), { ...text('singer', 'Tight 85mm chest-up shot of Marcos leaning slightly forward under warm side key light'), motion: 'Slow arc around the singer at constant distance' })).toMatch(/orbital|arco/)
    expect(check(of('singer'), text('broll', 'Warm light sliding over an empty wooden floor at dusk'))).toMatch(/faixa/)
    expect(check(of('band'), text('band', 'Tight 85mm on strings vibrating under amber light, eyes down', 'Fulano'))).toMatch(/musician/)
    expect(check(of('audience'), text('audience', 'A couple in the second row singing along under amber light'))).toMatch(/sem cantar/)
  })

  it('B-roll do show mostra o lugar e a luz, nunca instrumento, microfone ou gente', () => {
    for (const shot of ['Acoustic guitar resting against a wooden chair in warm window light', 'Close view of a vintage microphone glowing in amber light', 'Drum kit under slow drifting haze and warm light']) {
      expect(check(of('broll'), text('broll', shot))).toMatch(/nada da banda/)
      expect(rejectWrittenScene(of('broll'), text('broll', shot), [], ['Marcos'], musicians, true)).toBeNull()
    }
    // O lugar e a luz do show são o assunto do B-roll: cadeira, bota e carta deixaram de ser as únicas opções.
    expect(check(of('broll'), text('broll', 'Wooden stage boards catching a long evening shadow with haze drifting through the beams'))).toBeNull()
    expect(check(of('broll'), text('broll', 'Dirt road after rain, an old pickup parked by the fence as wind bends the tall grass'))).toBeNull()
  })

  it('a IA recebe a letra do trecho no B-roll e a regra de realismo', async () => {
    const list = skeleton()
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => good(list[i], i)) } }))
    await writePreviewScenes({ project, scenes: list, config, layout })
    const prompt = m.ai.mock.calls[0][1].prompt as string
    expect(prompt).toMatch(/faixa sugerida: broll.*letra ouvida aqui e ao redor: "linha cantada número 1/)
    expect(prompt).toContain('REALISMO em todas as faixas')
    expect(prompt).toContain('PROIBIDO instrumento musical')
    await writePreviewScenes({ project, scenes: list, config: { ...config, presentation: 'clip' }, layout })
    expect(m.ai.mock.calls.at(-1)![1].prompt).not.toContain('PROIBIDO instrumento musical')
  })

  it('aceita textos bons, nome do músico sem instrumento e recusa cópia', () => {
    const shot = 'Hand-painted wooden panel catching a narrow blade of amber light while haze drifts across'
    expect(check(of('broll'), text('broll', shot))).toBeNull()
    expect(check(of('broll'), text('broll', shot), [shot])).toMatch(/quase igual/)
    expect(check(of('band'), text('band', 'Tight 85mm on strings vibrating under amber light, eyes down', musicians[0].split('·')[0]))).toBeNull()
  })
})

describe('clipe musical com história', () => {
  it('a IA sabe onde o cantor vive a cena, e canto ou palco ali é recusado', async () => {
    const clip: PreviewAutomaticConfig = { ...config, presentation: 'clip', withBand: false, audience: false }
    const list = automaticScenes(project, plan, clip, layout)
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => good(list[i], i)) } }))
    const out = await writePreviewScenes({ project, scenes: list, config: clip, layout })
    const prompt = m.ai.mock.calls[0][1].prompt as string
    expect(prompt).toContain('VIVENDO A HISTÓRIA: o cantor aparece, sem cantar')
    expect(prompt).toContain('cantando dentro da história')
    expect(prompt).not.toContain('O lugar é um só')
    const at = list.findIndex((s) => s.spec.living), living = list[at]
    expect(out.scenes[at].draft.imagePrompt).toContain('ACTING SHOT')
    expect(out.scenes[at].keys).toEqual(['singer', 'stage'])
    const check = (s: AutomaticScene, shot: string) => rejectWrittenScene(s, { track: s.spec.track, title: 'x', shot, motion: 'Slow push-in', musician: '' }, [], ['Marcos'], [], true)
    expect(check(living, 'Medium 50mm shot of the singer folding an old letter at the kitchen table by the window')).toBeNull()
    expect(check(living, 'Medium 50mm shot of the singer singing softly at the kitchen table by the window')).toMatch(/sem cantar/)
    expect(check(list.find((s) => s.spec.track === 'singer')!, 'Tight 85mm portrait of the singer at the microphone, warm window light on the face')).toMatch(/dentro da história/)
    expect(check(list.find((s) => s.spec.track === 'broll' && !s.spec.living)!, 'Medium 50mm shot of a man folding an old letter at the kitchen table')).toMatch(/B-roll/)
  })
})

describe('formato livre', () => {
  const free: PreviewAutomaticConfig = { ...config, presentation: 'free', withBand: true, audience: false, concept: { title: 't', story: 's', mood: '', wardrobeSinger: 'w', wardrobeSecond: '', wardrobeBand: 'b', scenery: 'resumo de todos os lugares', props: '', lighting: '', palette: '', camera: '', audience: '', moments: [], format: 'Vigília no penhasco', places: [{ name: 'Penhasco', look: 'falésia ao amanhecer' }, { name: 'Vila', look: 'ruas de pedra à noite' }] } }
  it('cada cena leva a foto e o texto só do lugar dela, e a banda acompanha o cantor quando aparece', async () => {
    const list = automaticScenes(project, plan, free, layout), sungAt = list.findIndex((s) => s.spec.track === 'singer')
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => ({ ...good(list[i], i), place: 'place-2', ...(i === sungAt ? { shot: `Tight 85mm frame of the singer at the microphone with the band behind, ${unique(i)}` } : {}) })) } }))
    const out = await writePreviewScenes({ project, scenes: list, config: free, layout })
    expect(out.written).toBe(list.length)
    for (const s of out.scenes) {
      expect(s.keys).toContain('place-2')
      expect(s.keys).not.toContain('stage')
      expect(s.draft.imagePrompt).toContain('Place of this shot: Vila. ruas de pedra à noite')
      expect(s.draft.imagePrompt).not.toMatch(/falésia|resumo de todos|NO microphone|no stage/)
    }
    expect(out.scenes[sungAt].keys).toEqual(['singer', 'place-2', 'band'])
    const prompt = m.ai.mock.calls[0][1].prompt as string
    expect(prompt).toContain('place-2: Vila. ruas de pedra à noite')
    expect(prompt).toContain('CINEMA SEM LIMITE DE ORÇAMENTO')
    expect(prompt).not.toMatch(/sem microfone e sem palco|O lugar é um só|nunca outra locação/)
  })
  it('recusa lugar inventado e elenco sem foto; aceita palco, público em volta e figurantes', () => {
    const list = automaticScenes(project, plan, free, layout), places = { places: ['stage', 'place-2'] }
    const check = (s: AutomaticScene, shot: string, place = 'stage') => rejectWrittenScene(s, { track: s.spec.track, title: 'x', shot, motion: 'Slow push-in', musician: '', place }, [], ['Marcos'], [], true, places)
    const singer = list.find((s) => s.spec.track === 'singer')!, living = list.find((s) => s.spec.living)!
    const cutaway: AutomaticScene = { ...living, spec: { ...living.spec, living: undefined } }
    expect(check(singer, 'Tight 85mm portrait at the microphone on a stage built over the cliff edge', 'place-9')).toMatch(/place/)
    expect(check(singer, 'Tight 85mm portrait at the microphone on a stage built over the cliff edge')).toBeNull()
    expect(check(living, 'Wide 24mm view of the singer crossing the empty stage as hundreds of people wait below')).toBeNull()
    expect(check(living, 'Medium 50mm shot of the singer singing softly at the edge of the cliff')).toMatch(/sem cantar/)
    expect(check(cutaway, 'Extreme wide aerial of three hundred distant people carrying lanterns up the cliff path')).toBeNull()
    expect(check(cutaway, 'Extreme wide aerial of the singer alone on the cliff path at first light')).toMatch(/elenco/)
  })
})

describe('palco de longe', () => {
  it('a IA recebe a exceção e só plano bem aberto, sem estrobo, é aceito', async () => {
    const list = skeleton(), far = list.find((s) => s.spec.stageLights)!
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => good(list[i], i)) } }))
    const out = await writePreviewScenes({ project, scenes: list, config, layout })
    expect(m.ai.mock.calls[0][1].prompt).toContain('PALCO DE LONGE: o palco inteiro, com as luzes na batida')
    const scene = out.scenes[list.indexOf(far)]
    expect(scene.keys).toEqual(['front', 'stage'])
    expect(scene.draft).toMatchObject({ stageLights: true, engine: 'comfy' })
    const check = (shot: string) => rejectWrittenScene(far, { track: 'broll', title: 'x', shot, motion: 'Camera locked', musician: '' }, [], ['Marcos'], musicians)
    expect(check('Extreme wide shot over the crowd, the band tiny on the glowing stage under amber beams')).toBeNull()
    expect(check('Close-up of the singer at the microphone with a distant row of amber lights behind')).toMatch(/bem longe/)
    expect(check('Extreme wide shot over the crowd, strobe lights exploding over the tiny stage')).toMatch(/estrobo/)
  })

  it('usa o provedor de IA escolhido no projeto tanto na verificação quanto na escrita das cenas', async () => {
    const scenes = skeleton()
    const withProvider = { ...project, aiProvider: 'claude' as const }
    answer((r) => ({ provider: 'Claude', data: { scenes: asked(r.prompt).map((i) => good(scenes[i], i)) } }))
    const out = await writePreviewScenes({ project: withProvider, scenes, config, layout })
    expect(m.ready).toHaveBeenCalledWith({}, 'claude')
    expect(m.ai.mock.calls[0][1].provider).toBe('claude')
    expect(out.provider).toBe('Claude')
  })
})

describe('ângulos de show na escrita', () => {
  it('a IA sabe o que está em volta da câmera, bloqueia plateia atrás do cantor/banda e só aceita primeiro plano em crowd/edge', async () => {
    const scenes = skeleton()
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => good(scenes[i], i)) } }))
    await writePreviewScenes({ project, scenes, config, layout })
    const prompt = m.ai.mock.calls[0][1].prompt as string
    expect(prompt).toContain('down among the fans'); expect(prompt).toContain('CÂMERAS ESPECIAIS')
    expect(prompt).toContain('PROIBIDO colocar cantora, cantor ou banda de costas para a plateia')
    const singer = scenes.find((s) => s.spec.track === 'singer')!
    const band = scenes.find((s) => s.spec.track === 'band')!
    const check = (angle: 'left' | 'turned' | 'crowd' | 'backlight', shot: string) => rejectWrittenScene({ ...singer, spec: { ...singer.spec, angle } }, { track: 'singer', title: 'x', shot, motion: 'Slow lateral drift', musician: '' }, [], ['Marcos'], musicians)
    const behind = 'Chest-up shot from behind the shoulder, face turned back and singing, crowd glowing beyond'
    expect(check('turned', behind)).toBeNull(); expect(check('left', behind)).toContain('cantor cantando fica de perto')
    expect(check('left', 'Three-quarter 75mm close-up of the singer at the mic, massive stadium crowd cheering behind her')).toContain('nunca coloque plateia')
    expect(check('left', 'Three-quarter 75mm close-up of the singer at the mic as the audience waves')).toContain('não cite plateia')
    expect(check('crowd', 'Chest-up shot past fans seen from behind, silhouettes of raised hands along the bottom edge')).toBeNull()
    expect(check('crowd', 'Chest-up shot past raised hands, packed bleachers and crowd cheering behind the singer')).toContain('nunca coloque plateia')
    expect(rejectWrittenScene({ ...band, spec: { ...band.spec, angle: 'left' } }, { track: 'band', title: 'x', shot: 'Three-quarter 75mm shot of the guitarist on stage with packed crowd in the background behind him', motion: 'Slow drift', musician: musicians[0]! }, [], ['Marcos'], musicians)).toContain('nunca coloque plateia')
    expect(check('backlight', 'Chest-up shot, the singer is a dark silhouette against the lights')).toContain('cantor cantando fica de perto')
    expect(check('turned', 'Full-body shot from behind the shoulder, face turned back and singing to us')).toContain('cantor cantando fica de perto')
  })
})
