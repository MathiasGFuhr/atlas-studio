import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreviewAutomaticConfig, PreviewProject } from '../../../shared/atlasPreview/contracts'
import type { FlowMusicPlan } from '../../../shared/flowMusic'
import { defaultStage } from '../../../shared/atlasPreview/stageGeometry'

const m = vi.hoisted(() => ({ ai: vi.fn(), ready: vi.fn(), elsewhere: [] as { track: string; title: string; shot: string }[] }))
vi.mock('../production/releaseAi', () => ({ runReleaseAi: m.ai, assertReleaseAiReady: m.ready }))
vi.mock('./AtlasPreviewService', () => ({ getPreviewProjectDir: () => '/tmp', shotsFromOtherPreviews: () => m.elsewhere }))
vi.mock('./previewChatContext', () => ({ collectFullPreviewSystemContext: async () => ({ songLyrics: 'a letra inteira', artistCast: null, audioIntelligence: null, audioCachePath: '' }) }))
vi.mock('./previewAudioIntelligence', () => ({ formatAudioIntelligenceForPrompt: () => 'violino aos 40s' }))
vi.mock('./previewNeuralMemories', () => ({ previewNeuralMemories: async () => ({ block: 'nunca usar luz verde', count: 2 }) }))
vi.mock('../flow/FlowMusicPlanService', () => ({ getFlowMusicSnapshot: () => ({ plan: { bpm: 90 } }) }))
vi.mock('../liveDirector/LiveDirectorService', () => ({ readArtistCastForChannel: () => null }))

import { addDetailCameras, automaticScenes, type AutomaticScene, type WrittenScene } from './automaticDirection'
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
const good = (s: AutomaticScene, i: number) => ({ n: i + 1, track: s.spec.track, title: `Cena ${i + 1}`, shot: `Tight 85mm frame ${s.spec.opening ? 'of Marcos ' : ''}with ${unique(i)}`, motion: 'Slow push-in', musician: s.spec.track === 'band' ? musicians[i % musicians.length] : '' })
const asked = (prompt: string) => (/somente as cenas ([\d, ]+),/.exec(prompt)![1].split(', ')).map((v) => Number(v) - 1)

const answer = (reply: (r: { prompt: string }) => unknown) => m.ai.mockImplementation((_d: unknown, r: { prompt: string }) => Promise.resolve(reply(r)))
beforeEach(() => { m.ai.mockReset(); m.ready.mockReset(); m.elsewhere = [] })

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
      if (s.draft.track === 'broll' && !s.spec.opening) expect(s.draft.imagePrompt).toContain('EMPTY FRAME: absolutely no people')
      if (s.draft.track === 'singer') expect(s.draft.imagePrompt).toContain('Close-up LipSync framing')
    })
    const prompt = m.ai.mock.calls[0][1].prompt as string
    expect(prompt).toContain('nunca usar luz verde')
    expect(prompt).toContain('a letra inteira')
    expect(prompt).toContain('nunca ponha plateia atrás deles')
    expect(prompt).toContain('canta: "linha cantada número 1')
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
    const broll = scenes.findIndex((s) => s.spec.track === 'broll' && !s.spec.opening)
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => (i === broll ? { ...good(scenes[i], i), shot: `Hands of a musician tuning strings, ${unique(i)}` } : good(scenes[i], i))) } }))
    const out = await writePreviewScenes({ project, scenes, config, layout })
    expect(m.ai).toHaveBeenCalledTimes(2)
    expect(asked(m.ai.mock.calls[1][1].prompt)).toEqual([broll])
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

describe('proteções do texto da IA', () => {
  const scenes = skeleton()
  const of = (track: string, singing = false) => scenes.find((s) => s.spec.track === track && s.spec.singing === singing && !s.spec.opening)!
  const text = (track: WrittenScene['track'], shot: string, musician = ''): WrittenScene => ({ track, title: 'Título', shot, motion: 'Slow drift', musician })
  const check = (s: AutomaticScene, w: WrittenScene, used: string[] = []) => rejectWrittenScene(s, w, used, ['Marcos'], musicians)

  it('recusa o que quebraria a regra de cada faixa', () => {
    expect(check(of('broll'), text('broll', 'Warm light over the empty wooden floor while the crowd waits outside'))).toMatch(/B-roll/)
    expect(check(of('broll'), text('broll', 'Warm light over the empty wooden floor beside the stool of Marcos'))).toMatch(/B-roll/)
    expect(check(of('singer'), text('singer', 'Wide shot of the whole stage with a tiny performer at the microphone'))).toMatch(/de perto/)
    expect(check(of('singer'), text('broll', 'Warm light sliding over an empty wooden floor at dusk'))).toMatch(/faixa/)
    expect(check(of('band'), text('band', 'Tight 85mm on strings vibrating under amber light, eyes down', 'Fulano'))).toMatch(/musician/)
    expect(check(of('audience'), text('audience', 'A couple in the second row singing along under amber light'))).toMatch(/sem cantar/)
  })

  it('aceita textos bons, nome do músico sem instrumento e recusa cópia', () => {
    const shot = 'Hand-painted wooden panel catching a narrow blade of amber light while haze drifts across'
    expect(check(of('broll'), text('broll', shot))).toBeNull()
    expect(check(of('broll'), text('broll', shot), [shot])).toMatch(/quase igual/)
    expect(check(of('band'), text('band', 'Tight 85mm on strings vibrating under amber light, eyes down', musicians[0].split('·')[0]))).toBeNull()
  })
})

describe('a abertura é a cena que prende o espectador', () => {
  const scenes = skeleton(), opening = scenes[0]
  const check = (shot: string, motion = 'Slow push-in') => rejectWrittenScene(opening, { track: 'broll', title: 'Título', shot, motion, musician: '' }, [], ['Marcos'], musicians)

  it('leva o cantor e o palco completo, nunca só o cenário vazio', () => {
    expect(opening.spec).toMatchObject({ opening: true, start: 0, track: 'broll', keys: ['singer', 'front', 'stage'] })
    expect(opening.draft.imagePrompt).toContain('Marcos')
    expect(opening.draft.imagePrompt).toContain('OPENING HOOK')
    expect(opening.draft.imagePrompt).not.toMatch(/EMPTY FRAME|do not show the full stage|No audience in frame/)
    expect(opening.draft.videoPrompt).not.toContain('Nobody enters the frame')
    expect(scenes.filter((s) => s.spec.opening)).toHaveLength(1)
  })

  it('recusa palco vazio e canto na abertura e aceita o artista em cena', () => {
    expect(check('Wide view of the empty stage with guitars resting on stands under a single amber light')).toMatch(/abertura/)
    expect(check('Marcos walks onto the empty stage, guitars resting on stands under a single amber light')).toMatch(/vazias/)
    expect(check('Marcos singing the first line at the microphone under a single hard amber backlight')).toMatch(/ninguém canta/)
    expect(check('Low 35mm frame, Marcos lifts his eyes to the lens as the band ignites behind him in amber light')).toBeNull()
  })

  it('o texto da IA mantém as fotos do elenco e o pedido explica o gancho', async () => {
    answer((r) => ({ provider: 'Codex', data: { scenes: asked(r.prompt).map((i) => ({ ...good(scenes[i], i), ...(i === 0 ? { shot: `Low 35mm frame of Marcos lifting his eyes, ${unique(0)}` } : {}) })) } }))
    const out = await writePreviewScenes({ project, scenes, config, layout })
    expect(out.scenes[0].keys).toEqual(['singer', 'front', 'stage'])
    expect(out.scenes[0].draft.imagePrompt).toContain('OPENING HOOK')
    const prompt = m.ai.mock.calls[0][1].prompt as string
    expect(prompt).toMatch(/1\. 0\.00-.*CENA DE ABERTURA/)
    expect(prompt).toContain('a cena mais forte do clipe')
  })
})
