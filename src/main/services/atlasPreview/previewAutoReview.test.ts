import { describe, expect, it } from 'vitest'
import type { PreviewProject, PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { FrameFlag } from '../../../shared/atlasPreview/imageReview'
import { acceptReference, prepareReferenceRedos, prepareSceneRedos, recordReferenceReview, recordSceneReview, referencesForPerson, referencesToReview, scenesToReview, settleSceneRedos } from './previewAutoReview'

const scene = (id: string, start: number, patch: Partial<PreviewScene> = {}) => ({
  id, start, end: start + 2, title: id, imagePrompt: 'Singer on the left.', inputRevision: 1, locked: false, chosenImageId: null, generation: null,
  images: [{ id: `${id}-1`, inputRevision: 1 }], ...patch,
}) as unknown as PreviewScene
const job = (key: string, dependencies: string[] = [], patch = {}) => ({ key, title: key, role: 'singer', prompt: 'Look.', dependencies, sourceIds: [], status: 'ready', referenceId: `${key}-1`, flowSceneId: `f-${key}`, ...patch })
const project = (scenes: PreviewScene[], references: ReturnType<typeof job>[] = [], limit = 10) => ({
  scenes, references: [],
  automation: { references, sceneReferences: Object.fromEntries(scenes.map((s) => [s.id, []])), imageReview: { limit, used: 0, references: {}, scenes: {} } },
}) as unknown as PreviewProject
const flag = (sceneId: string, fix = { replace: 'on the left', with: 'at center stage' }): FrameFlag => ({ sceneId, problem: 'position', note: 'Fora do lugar', fix })
const seen = (p: PreviewProject) => Object.fromEntries(scenesToReview(p).map((s) => [s.id, s.images.at(-1)!.id]))
const arrive = (s: PreviewScene) => { s.images.push({ id: `${s.id}-${s.images.length + 1}`, inputRevision: s.inputRevision } as never); s.generation = null }

describe('conferência das cenas', () => {
  it('confere só imagem atual da produção, sem cena travada, aprovada, em geração ou criada por fora', () => {
    const p = project([scene('b', 4), scene('a', 0), scene('locked', 6, { locked: true }), scene('chosen', 8, { chosenImageId: 'chosen-1' }), scene('old', 10, { inputRevision: 2 }), scene('busy', 12, { generation: { status: 'running' } as never }), scene('mine', 14)])
    delete p.automation!.sceneReferences.mine
    expect(scenesToReview(p).map((s) => s.id)).toEqual(['a', 'b'])
  })
  it('refaz com o trecho corrigido, confere de novo e para depois de 2 novas tentativas', () => {
    const p = project([scene('a', 0)]), s = p.scenes[0]!
    for (const attempt of [1, 2]) {
      recordSceneReview(p, seen(p), [flag('a')])
      expect(prepareSceneRedos(p, 3)).toEqual(['a'])
      expect(p.automation!.imageReview!.used).toBe(attempt)
      expect(scenesToReview(p)).toEqual([])
      arrive(s); settleSceneRedos(p)
    }
    expect(s.imagePrompt).toBe('Singer at center stage. at center stage')
    recordSceneReview(p, seen(p), [flag('a')])
    expect(p.automation!.imageReview!.scenes.a).toMatchObject({ state: 'person', imageId: 'a-3', notes: ['Fora do lugar'] })
    expect(prepareSceneRedos(p, 3)).toEqual([])
    expect(s.images).toHaveLength(3)
  })
  it('texto mudado por alguém é conferido, mas nunca refeito', () => {
    const p = project([scene('a', 0, { inputRevision: 2, images: [{ id: 'a-1', inputRevision: 2 }] as never })])
    recordSceneReview(p, seen(p), [flag('a')])
    expect(p.automation!.imageReview!.scenes.a!.state).toBe('person')
  })
  it('aprovar ou trocar a imagem antes da vez cancela a correção', () => {
    const p = project([scene('a', 0), scene('b', 2)])
    recordSceneReview(p, seen(p), [flag('a'), flag('b')])
    p.scenes[0]!.chosenImageId = 'a-1'; arrive(p.scenes[1]!)
    expect(prepareSceneRedos(p, 3)).toEqual([])
    expect(p.scenes.map((s) => s.imagePrompt)).toEqual(['Singer on the left.', 'Singer on the left.'])
  })
  it('imagem trocada enquanto a IA conferia não recebe o apontamento da antiga', () => {
    const p = project([scene('a', 0)]), images = seen(p)
    arrive(p.scenes[0]!)
    recordSceneReview(p, images, [flag('a')])
    expect(p.automation!.imageReview!.scenes.a).toBeUndefined()
  })
  it('o total de extras vale para a montagem inteira', () => {
    const p = project([scene('a', 0), scene('b', 2)], [], 1)
    recordSceneReview(p, seen(p), [flag('a'), flag('b')])
    expect(prepareSceneRedos(p, 3)).toEqual(['a'])
    expect(p.automation!.imageReview!.scenes.b!.state).toBe('person')
  })
  it('nova imagem que não saiu devolve texto e imagem, e tenta de novo dentro do limite', () => {
    const p = project([scene('a', 0)]), s = p.scenes[0]!
    recordSceneReview(p, seen(p), [flag('a')])
    for (const state of ['redo', 'person'] as const) {
      expect(prepareSceneRedos(p, 3)).toEqual(['a'])
      s.generation = { status: 'uncertain' } as never
      expect(settleSceneRedos(p)).toBe(false)
      s.generation = { status: 'failed' } as never
      expect(settleSceneRedos(p)).toBe(true)
      expect(s).toMatchObject({ imagePrompt: 'Singer on the left.', generation: null, images: [{ id: 'a-1', inputRevision: s.inputRevision }] })
      expect(p.automation!.imageReview!.scenes.a!.state).toBe(state)
    }
    expect(settleSceneRedos(p)).toBe(false)
  })
})

describe('conferência das referências', () => {
  const images = (p: PreviewProject) => Object.fromEntries(referencesToReview(p).map((j) => [j.key, j.referenceId!]))
  it('refaz a reprovada e as que dependem dela, uma vez cada, sem tocar nas outras', () => {
    const p = project([], [job('singer'), job('front', ['singer']), job('band')])
    recordReferenceReview(p, images(p), [flag('singer', { replace: '', with: 'Exact face.' }), flag('front', { replace: '', with: 'On stage.' })])
    expect(prepareReferenceRedos(p).map((j) => j.key)).toEqual(['singer', 'front'])
    expect(p.automation!.references.map((j) => j.prompt)).toEqual(['Look. Exact face.', 'Look. On stage.', 'Look.'])
    expect(p.automation!.imageReview).toMatchObject({ used: 2, references: { singer: { retries: 1 }, front: { retries: 1 }, band: { state: 'ok' } } })
  })
  it('para depois de 2 tentativas e deixa para a pessoa', () => {
    const p = project([], [job('singer')]), j = p.automation!.references[0]!
    for (const n of [2, 3]) {
      recordReferenceReview(p, images(p), [flag('singer')])
      expect(prepareReferenceRedos(p)).toHaveLength(1)
      j.referenceId = `singer-${n}`
    }
    recordReferenceReview(p, images(p), [flag('singer')])
    expect(prepareReferenceRedos(p)).toEqual([])
    expect(referencesForPerson(p)).toEqual([j])
    acceptReference(p, j)
    expect(referencesForPerson(p)).toEqual([])
  })
  it('foto da pessoa não é conferida nem refeita junto com a referência de base', () => {
    const p = project([], [job('singer'), job('front', ['singer'])])
    acceptReference(p, p.automation!.references[1]!)
    expect(referencesToReview(p).map((j) => j.key)).toEqual(['singer'])
    recordReferenceReview(p, images(p), [flag('singer')])
    expect(prepareReferenceRedos(p).map((j) => j.key)).toEqual(['singer'])
  })
})
