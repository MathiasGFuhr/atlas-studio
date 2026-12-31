import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreviewAutomaticConfig, PreviewConceptIdea, StageLayout } from '../../../shared/atlasPreview/contracts'

const m = vi.hoisted(() => ({ dir: '', project: {} as Record<string, unknown>, ai: vi.fn(), analyze: vi.fn(), plan: null as unknown, band: [] as unknown[] }))
vi.mock('./AtlasPreviewService', () => ({ getPreviewProjectDir: () => m.dir, readPreviewPlan: () => m.project, syncPreview: () => m.project, ideasFromOtherPreviews: () => ['Porteira | fazenda ao entardecer'], openingsFromOtherPreviews: () => [{ track: 'band', title: 'Corda estoura', shot: 'A guitar string snaps' }] }))
vi.mock('./previewChatContext', () => ({
  collectFullPreviewSystemContext: async () => ({
    songLyrics: 'Na estrada de terra eu voltei', artistCast: { stageName: 'Marcos', bandMembers: m.band }, audioIntelligence: null, audioCachePath: '', flowMusicPlan: { bpm: 92 }, sourceProjectName: 'Volta',
  }),
}))
vi.mock('./previewAudioIntelligence', () => ({ formatAudioIntelligenceForPrompt: () => 'violino aos 40s' }))
vi.mock('../flow/FlowMusicPlanService', () => ({ getFlowMusicSnapshot: () => ({ plan: m.plan }), analyzeFlowMusic: m.analyze }))
vi.mock('../liveDirector/LiveDirectorService', () => ({ readArtistCastForChannel: () => null }))
vi.mock('../production/releaseAi', () => ({ runReleaseAi: m.ai }))
vi.mock('./previewNeuralMemories', () => ({ previewNeuralMemories: async () => ({ block: 'prefere luz quente', count: 1 }) }))
vi.mock('../audio/VoiceTranscriptionService', () => ({ isVoiceNotePath: () => true }))

import { referencePlan } from './automaticDirection'
import { askPreviewConcept, assertPreviewConceptIdle, getPreviewConcept, savePreviewConcept } from './previewConceptService'
import { writePreviewVoices } from './previewVoiceStore'

const config: PreviewAutomaticConfig = { formation: 'solo', secondaryChannelId: null, withBand: false, presentation: 'show', audience: true, brief: 'algo rural', engine: 'flow' }
const idea: PreviewConceptIdea = {
  title: 'Volta', story: 'Ele volta para casa', mood: 'saudade', wardrobeSinger: 'camisa de linho crua', wardrobeSecond: '', wardrobeBand: '', scenery: 'varanda de madeira ao entardecer',
  props: 'microfone vintage', lighting: 'luz dourada', palette: 'âmbar', camera: 'lenta', audience: 'vizinhos sentados', moments: [{ start: 0, end: 12, title: 'Chegada', idea: 'porteira abre' }],
}
const answer = (over: object = {}, settings: object = { presentation: 'show', withBand: false, audience: true }) => ({ data: { reply: 'Ouvi saudade.', idea: { ...idea, ...over }, settings }, provider: 'Codex' })

beforeEach(() => {
  // Pasta própria acima: os outros clipes são as pastas vizinhas.
  m.dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-concept-')), 'p')
  fs.mkdirSync(m.dir)
  m.project = { id: 'p', name: 'Volta', sourceProjectId: 's', trackId: 't', duration: 60, captions: [{ start: 5, end: 9, text: 'Na estrada' }] }
  m.ai.mockReset(); m.analyze.mockReset().mockResolvedValue(undefined); m.plan = null; m.band = []
})

describe('ideia do clipe', () => {
  it('pede uma abertura própria e mostra as que já foram usadas', async () => {
    m.ai.mockResolvedValue(answer())
    await askPreviewConcept({ previewId: 'p', config, idea: null })
    expect(m.ai.mock.calls[0][1].prompt).toContain('ABERTURA DO VÍDEO')
    expect(m.ai.mock.calls[0][1].prompt).toContain('Corda estoura')
    expect(m.ai.mock.calls[0][1].prompt).toContain('Porteira | fazenda ao entardecer')
    expect(m.ai.mock.calls[0][1].prompt).toContain('Super-realista')
  })

  it('alinha a regra de B-roll do prompt da ideia com o tipo de apresentação', async () => {
    m.ai.mockResolvedValue(answer())
    await askPreviewConcept({ previewId: 'p', config, idea: null })
    const showPrompt = m.ai.mock.calls[0][1].prompt as string
    expect(showPrompt).toContain('As imagens de respiro (B-roll) mostram o lugar do show e a luz dele')
    expect(showPrompt).not.toContain('o mundo da letra')
    expect(showPrompt).not.toContain('microfone ou palco vazio')

    m.ai.mockResolvedValue(answer({}, { presentation: 'clip', withBand: false, audience: false }))
    await askPreviewConcept({ previewId: 'p', config: { ...config, presentation: 'clip', audience: false }, idea: null })
    const clipPrompt = m.ai.mock.calls[1][1].prompt as string
    expect(clipPrompt).toContain('o mundo da letra')
  })
  it('na dupla, a IA recebe quem canta cada trecho', async () => {
    m.ai.mockResolvedValue(answer())
    const duo: PreviewAutomaticConfig = { ...config, formation: 'duo', secondaryChannelId: 'c2' }
    await askPreviewConcept({ previewId: 'p', config: duo, idea: null })
    expect(m.ai.mock.calls[0][1].prompt).not.toContain('QUEM CANTA CADA TRECHO')
    writePreviewVoices(m.dir, { previewId: 'p', secondaryChannelId: 'c2', status: 'confirmed', source: 'antigravity', pitchChecked: true, error: null, turns: [{ id: 'a', start: 29.6, end: 43.3, voice: 'primary', spoken: false, text: '', doubt: null }] })
    await askPreviewConcept({ previewId: 'p', config: duo, idea: null })
    expect(m.ai.mock.calls[1][1].prompt).toContain('QUEM CANTA CADA TRECHO')
    expect(m.ai.mock.calls[1][1].prompt).toContain('29.6-43.3s Marcos')
    await askPreviewConcept({ previewId: 'p', config: { ...duo, secondaryChannelId: 'c3' }, idea: null })
    expect(m.ai.mock.calls[2][1].prompt).not.toContain('QUEM CANTA CADA TRECHO')
  })

  it('analisa a música, apresenta a ideia e guarda tudo sem gerar nada', async () => {
    m.ai.mockResolvedValue(answer({ moments: [{ start: 50, end: 90, title: 'Fim', idea: 'ele senta' }, { start: 3, end: 3, title: 'x', idea: 'x' }, { start: 0, end: 12, title: 'Chegada', idea: 'porteira' }] }))
    const snap = await askPreviewConcept({ previewId: 'p', config, idea: null })
    expect(m.analyze).toHaveBeenCalledOnce()
    const prompt = m.ai.mock.calls[0][1].prompt as string
    for (const part of ['Na estrada de terra', '5.0-9.0s Na estrada', 'violino aos 40s', 'algo rural', 'prefere luz quente', '92 BPM']) expect(prompt).toContain(part)
    // O buraco de 12 a 50 fica com o momento anterior: toda cena precisa achar a sua direção.
    expect(snap.idea?.moments.map((x) => [x.start, x.end])).toEqual([[0, 50], [50, 60]])
    expect(snap.messages.map((x) => x.role)).toEqual(['assistant'])
    expect(getPreviewConcept('p')).toEqual(snap)
  })

  it('a conversa parte do que o usuário editou, muda as escolhas pedidas e permite voltar', async () => {
    m.plan = {}
    m.ai.mockResolvedValue(answer({ wardrobeSinger: 'jaqueta jeans', scenery: '' }, { presentation: 'acoustic', withBand: true, audience: false }))
    const edited = { ...idea, scenery: 'galpão antigo' }
    const snap = await askPreviewConcept({ previewId: 'p', config, idea: edited, text: 'jaqueta, sem plateia e com banda' })
    expect(m.analyze).not.toHaveBeenCalled()
    expect(m.ai.mock.calls[0][1].prompt).toContain('galpão antigo')
    expect(snap.idea).toMatchObject({ wardrobeSinger: 'jaqueta jeans', scenery: 'galpão antigo' })
    // Sem banda cadastrada a IA não consegue ligar a banda.
    expect(snap.config).toMatchObject({ presentation: 'acoustic', audience: false, withBand: false })
    expect(snap.previous).toEqual(edited)
    expect(snap.messages.map((x) => x.role)).toEqual(['user', 'assistant'])
  })

  it('falha da IA preserva a ideia salva e libera nova tentativa', async () => {
    savePreviewConcept({ previewId: 'p', config, idea })
    m.ai.mockImplementation(async () => { expect(() => assertPreviewConceptIdle('p')).toThrow(/ainda está trabalhando/); throw new Error('sem conexão') })
    await expect(askPreviewConcept({ previewId: 'p', config, idea, text: 'muda' })).rejects.toThrow('sem conexão')
    expect(getPreviewConcept('p')).toMatchObject({ idea, messages: [], stage: null, error: 'sem conexão' })
    expect(() => assertPreviewConceptIdle('p')).not.toThrow()
  })

  it('recusa ideia incompleta e mudança depois de iniciada a produção', async () => {
    m.ai.mockResolvedValue(answer({ wardrobeSinger: ' ' }))
    await expect(askPreviewConcept({ previewId: 'p', config, idea: null })).rejects.toThrow(/incompleta/)
    m.project.automation = {}
    expect(() => savePreviewConcept({ previewId: 'p', config, idea })).toThrow(/já começou/)
  })

  it('a ideia aprovada chega a cada referência; sem ideia os prompts ficam como antes', () => {
    const layout = { entities: [{ kind: 'singer', name: 'Marcos' }], cameras: [{ id: 'c' }] } as unknown as StageLayout
    const jobs = (c: PreviewAutomaticConfig) => Object.fromEntries(referencePlan(c, layout, null, null, { main: 'r' }).map((j) => [j.key, j.prompt]))
    const withIdea = jobs({ ...config, concept: idea })
    expect(withIdea.singer).toContain('camisa de linho crua')
    expect(withIdea.stage).toContain('varanda de madeira ao entardecer')
    expect(withIdea.stage).toContain('microfone vintage')
    expect(withIdea.stage).not.toContain('camisa de linho')
    expect(withIdea.audience).toContain('vizinhos sentados')
    expect(jobs(config).stage).not.toMatch(/APPROVED|undefined/)
  })

  it('a ideia lista os objetos que se repetem, e a conversa mantém a lista que a IA não devolveu', async () => {
    const car = { name: 'Carro antigo', english: 'vintage car', look: 'sedã bege fosco' }
    m.ai.mockResolvedValue(answer({ objects: [car, { name: ' ', look: 'x' }, { ...car, look: 'repetido' }] }))
    const snap = await askPreviewConcept({ previewId: 'p', config, idea: null })
    expect(snap.idea?.objects).toEqual([car])
    expect(m.ai.mock.calls[0][1].prompt).toContain('objects: todo objeto')
    m.ai.mockResolvedValue(answer())
    expect((await askPreviewConcept({ previewId: 'p', config, idea: snap.idea, text: 'muda a luz' })).idea?.objects).toEqual([car])
  })

  it('avisa quando a banda ficou sem figurino ou sem algum integrante', async () => {
    m.band = [{ name: 'Ana', instrument: 'violino' }, { name: 'Léo', instrument: 'bateria' }]
    const comBanda: PreviewAutomaticConfig = { ...config, withBand: true }
    m.ai.mockResolvedValue(answer({ wardrobeBand: '' }))
    expect((await askPreviewConcept({ previewId: 'p', config: comBanda, idea: null })).messages[0].text).toContain('falta o figurino da banda')
    // A ideia não é refeita por isso: a pessoa vê o buraco e decide.
    expect(m.ai).toHaveBeenCalledOnce()
    m.ai.mockClear()
    m.ai.mockResolvedValue(answer({ wardrobeBand: 'Ana usa túnica de linho crua; Léo veste jaqueta de sarja' }))
    expect((await askPreviewConcept({ previewId: 'p', config: comBanda, idea: null })).messages.at(-1)?.text).not.toContain('figurino da banda')
  })

  describe('figurino único em cada clipe', () => {
    const suede = 'Jaqueta de camurça vinho envelhecida, camiseta preta de algodão, jeans reto grafite e botas marrons de couro'
    const wool = 'Casaco de lã azul-marinho, camisa cinza-claro de algodão, calça de sarja bege e sapatos pretos de couro'
    const fresh = 'Camisa de veludo verde-oliva, calça de linho branca e chapéu de feltro caramelo'
    const clip = (id: string, plan: object, concept?: object) => {
      const dir = path.join(path.dirname(m.dir), id)
      fs.mkdirSync(dir)
      fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ id, name: id, channelName: 'Marcos', sourceChannelId: 'c1', updatedAt: '2026-12-28', references: [], ...plan }))
      if (concept) fs.writeFileSync(path.join(dir, 'concept.json'), JSON.stringify(concept))
    }
    const prompt = (call: number) => m.ai.mock.calls[call][1].prompt as string
    beforeEach(() => { m.project.sourceChannelId = 'c1' })

    it('a IA recebe os looks dos outros clipes, inclusive ideias ainda não aprovadas, e não copia a foto oficial', async () => {
      clip('Aprovado', { automation: { config: { concept: { ...idea, wardrobeSinger: suede } }, references: [] } })
      clip('Rascunho', {}, { idea: { ...idea, wardrobeSinger: wool } })
      m.ai.mockResolvedValue(answer({ wardrobeSinger: fresh }))
      const snap = await askPreviewConcept({ previewId: 'p', config, idea: null })
      expect(prompt(0)).toContain(suede)
      expect(prompt(0)).toContain(wool)
      expect(prompt(0)).toContain('não copie a roupa das fotos oficiais')
      expect(m.ai).toHaveBeenCalledOnce()
      expect(snap.idea?.wardrobeSinger).toBe(fresh)
    })

    it('look repetido de outro clipe ou da foto oficial volta para a IA refazer', async () => {
      clip('Aprovado', { automation: { config: { concept: { ...idea, wardrobeSinger: suede } }, references: [] } })
      m.ai.mockResolvedValueOnce(answer({ wardrobeSinger: 'Jaqueta vinho de camurça fosca, camiseta preta, jeans carvão e botas de couro marrom-escuro' }))
      const official = answer({ wardrobeSinger: wool })
      m.ai.mockResolvedValueOnce({ ...official, data: { ...official.data, official: { singer: 'casaco azul de lã, camisa cinza', second: '', band: '' } } })
      m.ai.mockResolvedValueOnce(answer({ wardrobeSinger: fresh }))
      const snap = await askPreviewConcept({ previewId: 'p', config, idea: null })
      expect(m.ai).toHaveBeenCalledTimes(3)
      expect(prompt(1)).toContain('"Aprovado"')
      expect(prompt(2)).toContain('foto oficial')
      expect(snap.idea?.wardrobeSinger).toBe(fresh)
      expect(snap.messages).toHaveLength(1)
    })

    it('a banda também não repete, e se a IA insistir a pessoa é avisada', async () => {
      const band = 'Guitarrista de jaqueta jeans grafite, baterista de camisa preta de sarja, botas marrons'
      clip('Aprovado', { automation: { config: { concept: { ...idea, wardrobeSinger: wool, wardrobeBand: band } }, references: [] } })
      m.ai.mockResolvedValue(answer({ wardrobeSinger: fresh, wardrobeBand: band }))
      const snap = await askPreviewConcept({ previewId: 'p', config: { ...config, withBand: true }, idea: null })
      expect(m.ai).toHaveBeenCalledTimes(3)
      expect(snap.messages[0].text).toMatch(/roupa da banda ainda ficou parecida com a do clipe "Aprovado"/)
    })

    it('se a IA cair ao refazer a roupa, a ideia pronta fica, com o aviso', async () => {
      clip('Aprovado', { automation: { config: { concept: { ...idea, wardrobeSinger: suede } }, references: [] } })
      m.ai.mockResolvedValueOnce(answer({ wardrobeSinger: suede })).mockRejectedValueOnce(new Error('sem conexão'))
      const snap = await askPreviewConcept({ previewId: 'p', config, idea: null })
      expect(snap).toMatchObject({ idea: { title: 'Volta' }, error: null })
      expect(snap.messages[0].text).toContain('a roupa do cantor ainda ficou parecida')
    })

    it('duas ideias criadas ao mesmo tempo não saem com o mesmo look', async () => {
      m.ai.mockImplementationOnce(async () => {
        clip('Paralelo', {}, { idea: { ...idea, wardrobeSinger: suede } })
        return answer({ wardrobeSinger: suede })
      })
      m.ai.mockResolvedValueOnce(answer({ wardrobeSinger: fresh }))
      expect((await askPreviewConcept({ previewId: 'p', config, idea: null })).idea?.wardrobeSinger).toBe(fresh)
    })

    it('a roupa que a pessoa pediu prevalece, na conversa e no que ela já tem em mente', async () => {
      clip('Aprovado', { automation: { config: { concept: { ...idea, wardrobeSinger: suede } }, references: [] } })
      m.ai.mockResolvedValue(answer({ wardrobeSinger: suede }))
      await askPreviewConcept({ previewId: 'p', config, idea, text: 'quero a jaqueta vinho' })
      await askPreviewConcept({ previewId: 'p', config: { ...config, brief: 'cantor de jaqueta vinho' }, idea: null })
      expect(m.ai).toHaveBeenCalledTimes(2)
    })

    it('clipe sem figurino escrito mostra a foto do look à IA', async () => {
      const file = path.join(path.dirname(m.dir), 'look.png')
      fs.writeFileSync(file, 'x')
      clip('Antigo', { references: [{ id: 'r', path: file }], automation: { config: {}, references: [{ key: 'singer', referenceId: 'r' }] } })
      m.ai.mockResolvedValue(answer({ wardrobeSinger: fresh }))
      await askPreviewConcept({ previewId: 'p', config, idea: null })
      expect(m.ai.mock.calls[0][1].images).toEqual([file])
      expect(prompt(0)).toContain('1 última imagem')
    })

    it('na imagem do look, a foto oficial vale para a pessoa e não para a roupa, sem vazar paleta de refletor de palco', () => {
      const layout = { entities: [{ kind: 'singer', name: 'Marcos' }], cameras: [{ id: 'c' }] } as unknown as StageLayout
      const jobs = referencePlan({ ...config, withBand: true, concept: { ...idea, palette: 'Azul-cobalto e laranja de sinalização' } }, layout, { bandMembers: [], wardrobeNotes: 'sempre de couro' } as never, null, { main: 'r', band: 'b' })
      for (const key of ['singer', 'band']) {
        const prompt = jobs.find((j) => j.key === key)!.prompt
        expect(prompt).toContain('Do NOT copy the clothing')
        expect(prompt).not.toContain('Azul-cobalto e laranja')
        expect(prompt).not.toContain('varanda de madeira')
      }
      // O figurino aprovado não concorre com o gosto do cadastro.
      expect(jobs[0].prompt).not.toContain('sempre de couro')
    })

    it('reprova automaticamente figurino ridículo/caricato ou genérico e força look autoral fiel ao artista', async () => {
      m.ai
        .mockResolvedValueOnce(
          answer({
            wardrobeSinger: 'Blusa estruturada de faille de seda amarelo-açafrão, calça azul-cobalto e alfinete de esmalte azul-água',
          }),
        )
        .mockResolvedValueOnce(answer({ wardrobeSinger: 'Camiseta preta básica e calça jeans' }))
        .mockResolvedValueOnce(answer({ wardrobeSinger: fresh }))
      const snap = await askPreviewConcept({ previewId: 'p', config, idea: null })
      expect(m.ai).toHaveBeenCalledTimes(3)
      expect(prompt(1)).toContain('FIGURINO RECUSADO')
      expect(prompt(2)).toContain('genérico')
      expect(snap.idea?.wardrobeSinger).toBe(fresh)
    })

    it('looks de outros artistas não entram no prompt e looks antigos quebrados não contaminam o novo clipe', async () => {
      clip('OutroArtista', { sourceChannelId: 'c-outro', channelName: 'Outro', automation: { config: { concept: { ...idea, wardrobeSinger: suede } }, references: [] } })
      clip('AntigoRidiculo', { automation: { config: { concept: { ...idea, wardrobeSinger: 'Saia lápis de neoprene fosco lilás-pálido e sapatilhas de verniz' } }, references: [] } })
      m.ai.mockResolvedValueOnce(answer({ wardrobeSinger: suede }))
      const snap = await askPreviewConcept({ previewId: 'p', config, idea: null })
      expect(prompt(0)).not.toContain(suede)
      expect(prompt(0)).not.toContain('AntigoRidiculo')
      expect(prompt(0)).not.toContain('LOOKS RECENTES DESTE ARTISTA')
      expect(m.ai).toHaveBeenCalledOnce()
      expect(snap.idea?.wardrobeSinger).toBe(suede)
    })

    it('preserva figurinos completos de bandas com 6 integrantes sem cortar no meio da frase', async () => {
      const sixMembers =
        'Eirik veste colete pesado de couro preto envelhecido com ferragens de bronze sobre túnica sem mangas de linho carvão e coturnos gastos. ' +
        'Liv usa manto curto de veludo vinho escuro com costura artesanal sobre vestido longo de linho grafite e botas de amarração. ' +
        'Harald veste sobretudo aberto de lã feltro cinza-ardósia com lapelas rústicas sobre camisa de linho cru e calça de sarja preta. ' +
        'Astrid usa jaqueta cropped de camurça ferrugem com mangas arregaçadas exibindo a tatuagem, regata preta pesada e calça jeans selvedge escura. ' +
        'Torvald veste colete longo de sarja encerada grafite sobre camisa de flanela escura com mangas dobradas, cinto largo e botas pretas. ' +
        'Ingrid usa túnica sem mangas de lã grossa musgo-escuro com cinto de couro trançado, calça cargo de lona preta e coturnos de couro fosco.'
      expect(sixMembers.length).toBeGreaterThan(750)
      m.ai.mockResolvedValueOnce(answer({ wardrobeSinger: fresh, wardrobeBand: sixMembers }))
      const snap = await askPreviewConcept({ previewId: 'p', config: { ...config, withBand: true }, idea: null })
      expect(snap.idea?.wardrobeBand).toBe(sixMembers)
      expect(snap.idea?.wardrobeBand).toContain('Ingrid usa túnica')
    })
  })
})

describe('IA escolhe cria um formato livre', () => {
  const auto: PreviewAutomaticConfig = { ...config, presentation: 'free', autoPresentation: true }
  const places = [{ name: 'Penhasco', look: 'falésia ao amanhecer' }, { name: 'Vila', look: 'ruas de pedra à noite' }]
  const freeAnswer = (over: object = {}, settings: object = { presentation: 'free', withBand: true, audience: false }) => answer({ format: 'Vigília no penhasco', places, ...over }, settings)
  it('não oferece a lista de tipos: pede ideias diferentes, formato próprio e lugares', async () => {
    m.ai.mockResolvedValue(freeAnswer())
    const snap = await askPreviewConcept({ previewId: 'p', config: auto, idea: null })
    const { prompt, schema } = m.ai.mock.calls[0][1]
    expect(prompt).toContain('FORMATO LIVRE')
    expect(prompt).toContain('CINEMA SEM LIMITE DE ORÇAMENTO')
    expect(prompt).not.toContain('sessão de estúdio')
    expect(prompt).not.toContain('um único cenário')
    expect(Object.keys(schema.properties)[0]).toBe('drafts')
    expect(schema.properties.idea.required).toEqual(expect.arrayContaining(['format', 'places']))
    expect(snap.config).toMatchObject({ presentation: 'free', autoPresentation: true, audience: false })
    expect(snap.idea).toMatchObject({ format: 'Vigília no penhasco', places })
  })
  it('é livre mesmo se a IA apontar um tipo da tela, também na dupla', async () => {
    m.ai.mockResolvedValue(freeAnswer({}, { presentation: 'solo', withBand: false, audience: false }))
    const snap = await askPreviewConcept({ previewId: 'p', config: { ...auto, formation: 'duo', secondaryChannelId: 'c2' }, idea: null })
    expect(snap.config).toMatchObject({ presentation: 'free', formation: 'duo', secondaryChannelId: 'c2' })
  })
  it('escolha salva antes do formato livre também vira livre', async () => {
    m.ai.mockResolvedValue(freeAnswer())
    expect((await askPreviewConcept({ previewId: 'p', config: { ...config, autoPresentation: true }, idea: null })).config?.presentation).toBe('free')
  })
  it('a IA decide a banda, que só entra se houver cadastro', async () => {
    m.ai.mockResolvedValue(freeAnswer())
    expect((await askPreviewConcept({ previewId: 'p', config: auto, idea: null })).config?.withBand).toBe(false)
    m.band = [{ name: 'Ana', instrument: 'violino' }]
    expect((await askPreviewConcept({ previewId: 'p', config: auto, idea: null })).config?.withBand).toBe(true)
    expect(m.ai.mock.calls[1][1].prompt).toContain('Ana (violino)')
  })
  it('banda desmarcada à mão não volta em outra ideia', async () => {
    m.band = [{ name: 'Ana', instrument: 'violino' }]
    m.ai.mockResolvedValue(freeAnswer())
    const snap = await askPreviewConcept({ previewId: 'p', config: { ...config, presentation: 'free', withBand: false, audience: false }, idea })
    expect(m.ai.mock.calls[0][1].prompt).toContain('sem banda')
    expect(snap.config).toMatchObject({ presentation: 'free', withBand: false, audience: false })
  })
  it('na conversa, tirar a banda vira escolha da pessoa; o resto segue com a IA', async () => {
    m.band = [{ name: 'Ana', instrument: 'violino' }]
    const now = { ...auto, withBand: true, audience: false }
    m.ai.mockResolvedValue(freeAnswer({}, { presentation: 'free', withBand: false, audience: false }))
    expect((await askPreviewConcept({ previewId: 'p', config: now, idea, text: 'tira a banda' })).config?.autoPresentation).toBeUndefined()
    m.ai.mockResolvedValue(freeAnswer())
    expect((await askPreviewConcept({ previewId: 'p', config: now, idea, text: 'mais frio' })).config?.autoPresentation).toBe(true)
  })
  it('sem lugares na resposta, mantém os que havia ou segue só com o cenário', async () => {
    m.ai.mockResolvedValue(freeAnswer({ places: [] }))
    expect((await askPreviewConcept({ previewId: 'p', config: auto, idea: null })).idea?.places).toBeUndefined()
    expect((await askPreviewConcept({ previewId: 'p', config: auto, idea: { ...idea, places }, text: 'mais frio' })).idea?.places).toEqual(places)
  })
  it('guarda no máximo quatro lugares, sem nomes repetidos', async () => {
    m.ai.mockResolvedValue(freeAnswer({ places: ['A', 'a', 'B', 'C', 'D', 'E'].map((name) => ({ name, look: 'x' })) }))
    expect((await askPreviewConcept({ previewId: 'p', config: auto, idea: null })).idea?.places?.map((x) => x.name)).toEqual(['A', 'B', 'C', 'D'])
  })
  it('envia o provedor de IA escolhido no projeto ao pedir a ideia', async () => {
    m.project.aiProvider = 'antigravity'
    m.ai.mockResolvedValue({ ...answer(), provider: 'Antigravity' })
    const snap = await askPreviewConcept({ previewId: 'p', config, idea: null })
    expect(m.ai.mock.calls[0][1].provider).toBe('antigravity')
    expect(snap.provider).toBe('Antigravity')
  })
})
