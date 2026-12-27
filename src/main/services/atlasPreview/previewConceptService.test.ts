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
  m.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-concept-'))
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
    expect(snap.idea?.moments.map((x) => [x.start, x.end])).toEqual([[0, 12], [50, 60]])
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
})

describe('IA escolhe o tipo de clipe', () => {
  const auto: PreviewAutomaticConfig = { ...config, autoPresentation: true }
  it('pede a escolha e guarda o tipo que a IA devolveu', async () => {
    m.ai.mockResolvedValue(answer({}, { presentation: 'studio', withBand: false, audience: false }))
    const snap = await askPreviewConcept({ previewId: 'p', config: auto, idea: null })
    expect(m.ai.mock.calls[0][1].prompt).toContain('pediu que VOCÊ escolha')
    expect(snap.config).toMatchObject({ presentation: 'studio', audience: false })
    expect(snap.config?.autoPresentation).toBeUndefined()
  })
  it('com banda cadastrada o tipo escolhido vem com ela; sem cadastro, não', async () => {
    m.ai.mockResolvedValue(answer({}, { presentation: 'show', withBand: false, audience: true }))
    expect((await askPreviewConcept({ previewId: 'p', config: auto, idea: null })).config?.withBand).toBe(false)
    m.band = [{ name: 'Ana', instrument: 'violino' }]
    expect((await askPreviewConcept({ previewId: 'p', config: auto, idea: null })).config?.withBand).toBe(true)
  })
  it('na dupla não aceita Solo', async () => {
    m.ai.mockResolvedValue(answer({}, { presentation: 'solo', withBand: false, audience: false }))
    const snap = await askPreviewConcept({ previewId: 'p', config: { ...auto, formation: 'duo', secondaryChannelId: 'c2' }, idea: null })
    expect(snap.config).toMatchObject({ presentation: 'show', formation: 'duo', secondaryChannelId: 'c2' })
  })
})
