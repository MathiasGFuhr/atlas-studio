import { describe, expect, it } from 'vitest'
import { PREVIEW_LANES, type PreviewProject, type PreviewReference, type PreviewReferenceJob } from './contracts'
import {
  defaultReferencesForLane,
  listSelectableReferences,
  normalizeSelectedReferences,
  sameReferenceSelection,
} from './sceneReferences'

const lane = (id: (typeof PREVIEW_LANES)[number]['id']) => PREVIEW_LANES.find((l) => l.id === id)!

function makeProject(over: Partial<PreviewProject> = {}): PreviewProject {
  const references: PreviewReference[] = [
    { id: 'official-singer', name: 'CharacterSheet · Maggie', role: 'singer', path: 'official.png', url: 'atlas-media://local/?p=official.png' },
    { id: 'look-v1', name: 'Look v1', role: 'singer', path: 'look1.png', url: 'atlas-media://local/?p=look1.png' },
    { id: 'look-v2', name: 'Look v2', role: 'singer', path: 'look2.png', url: 'atlas-media://local/?p=look2.png' },
    { id: 'band-v1', name: 'BandSheet', role: 'band', path: 'band.png', url: 'atlas-media://local/?p=band.png' },
    { id: 'mic-v1', name: 'Microfone', role: 'object', path: 'mic.png', url: 'atlas-media://local/?p=mic.png' },
    { id: 'stage-v1', name: 'Estúdio madeira', role: 'stage', path: 'stage.png', url: 'atlas-media://local/?p=stage.png' },
    { id: 'audience-v1', name: 'Plateia', role: 'stage', path: 'crowd.png', url: 'atlas-media://local/?p=crowd.png' },
    { id: 'front-v1', name: 'Palco completo · frontal', role: 'camera', path: 'front.png', url: 'atlas-media://local/?p=front.png' },
    { id: 'manual-prop', name: 'Violão antigo', role: 'object', path: 'guitar.png', url: 'atlas-media://local/?p=guitar.png' },
  ]
  const autoRefs: PreviewReferenceJob[] = [
    { key: 'singer', title: 'Look · Maggie', role: 'singer', prompt: '', dependencies: [], sourceIds: ['official-singer'], historyReferenceIds: ['look-v1', 'look-v2'], referenceId: 'look-v2', status: 'ready' },
    { key: 'band', title: 'Banda', role: 'band', prompt: '', dependencies: [], sourceIds: [], historyReferenceIds: ['band-v1'], referenceId: 'band-v1', status: 'ready' },
    { key: 'microphone', title: 'Microfone', role: 'object', prompt: '', dependencies: [], sourceIds: [], historyReferenceIds: ['mic-v1'], referenceId: 'mic-v1', status: 'ready' },
    { key: 'stage', title: 'Palco / cenário vazio', role: 'stage', prompt: '', dependencies: [], sourceIds: [], historyReferenceIds: ['stage-v1'], referenceId: 'stage-v1', status: 'ready' },
    { key: 'audience', title: 'Plateia', role: 'stage', prompt: '', dependencies: ['stage'], sourceIds: [], historyReferenceIds: ['audience-v1'], referenceId: 'audience-v1', status: 'ready', versionParents: { 'audience-v1': { stage: 'stage-v1' } } },
    { key: 'front', title: 'Palco completo · frontal', role: 'camera', prompt: '', dependencies: ['singer', 'band', 'stage'], sourceIds: [], historyReferenceIds: ['front-v1'], referenceId: 'front-v1', status: 'ready', versionParents: { 'front-v1': { singer: 'look-v2', band: 'band-v1', stage: 'stage-v1' } } },
  ]
  return {
    id: 'p1',
    layoutId: 'l1',
    layouts: [{ id: 'l1', name: 'Palco', width: 12, depth: 8, entities: [], cameras: [], backdropRefId: 'stage-v1' }],
    references,
    automation: {
      config: { formation: 'solo', secondaryChannelId: null, withBand: true, presentation: 'show', audience: true, brief: '', engine: 'flow' },
      status: 'review',
      phase: 'frames',
      references: autoRefs,
      sceneReferences: {},
    },
    ...over,
  } as unknown as PreviewProject
}

describe('catálogo e padrões de referências por faixa no Atlas Preview', () => {
  it('lista referências ativas na ordem do Visual sem duplicar versões antigas nem fichas substituídas', () => {
    const items = listSelectableReferences(makeProject())
    expect(items.map((r) => r.id)).toEqual(['look-v2', 'band-v1', 'mic-v1', 'stage-v1', 'audience-v1', 'front-v1', 'manual-prop'])
    expect(items[0]).toMatchObject({ id: 'look-v2', name: 'Look · Maggie', kindLabel: 'Cantor', stale: false })
    expect(items[1]).toMatchObject({ id: 'band-v1', name: 'Banda', kindLabel: 'Banda', stale: false })
    expect(items[4]).toMatchObject({ id: 'audience-v1', kindLabel: 'Plateia', stale: false })
    expect(items[5]).toMatchObject({ id: 'front-v1', kindLabel: 'Ângulo', stale: false })
  })

  it('marca dependentes desatualizadas e não as pré-seleciona', () => {
    const p = makeProject()
    // Palco completo foi gerado com look-v1, mas look-v2 é o ativo agora.
    p.automation!.references.find((r) => r.key === 'front')!.versionParents = { 'front-v1': { singer: 'look-v1', band: 'band-v1', stage: 'stage-v1' } }
    const items = listSelectableReferences(p)
    expect(items.find((r) => r.id === 'front-v1')?.stale).toBe(true)
    expect(defaultReferencesForLane(p, lane('singer'))).toEqual(['look-v2', 'band-v1', 'stage-v1', 'mic-v1'])
    expect(defaultReferencesForLane(p, lane('stage-far'))).toEqual(['stage-v1', 'band-v1', 'audience-v1'])
  })

  it('pré-seleciona as referências corretas para cada uma das 6 faixas', () => {
    const p = makeProject()
    expect(defaultReferencesForLane(p, lane('stage-far'))).toEqual(['front-v1', 'band-v1', 'audience-v1'])
    expect(defaultReferencesForLane(p, lane('broll'))).toEqual(['stage-v1'])
    expect(defaultReferencesForLane(p, lane('audience-lipsync'))).toEqual(['audience-v1'])
    expect(defaultReferencesForLane(p, lane('audience-flow'))).toEqual(['audience-v1'])
    expect(defaultReferencesForLane(p, lane('band'))).toEqual(['band-v1', 'stage-v1'])
    expect(defaultReferencesForLane(p, lane('singer'))).toEqual(['look-v2', 'band-v1', 'front-v1', 'mic-v1'])
  })

  it('inclui o cantor no B-roll de clipe com história e funciona em projetos manuais sem automação', () => {
    const story = makeProject()
    story.automation!.config.presentation = 'clip'
    expect(defaultReferencesForLane(story, lane('broll'))).toEqual(['stage-v1', 'look-v2'])
    expect(defaultReferencesForLane(story, lane('singer'))).toEqual(['look-v2', 'stage-v1'])

    const manual = makeProject({ automation: undefined })
    expect(defaultReferencesForLane(manual, lane('band'))).toEqual(['band-v1', 'stage-v1'])
    expect(normalizeSelectedReferences(makeProject(), ['official-singer', 'look-v1', 'band-v1'])).toEqual(['look-v2', 'band-v1'])
    expect(sameReferenceSelection(['a', 'b'], ['b', 'a'])).toBe(true)
    expect(sameReferenceSelection(['a'], ['a', 'b'])).toBe(false)
  })
})
