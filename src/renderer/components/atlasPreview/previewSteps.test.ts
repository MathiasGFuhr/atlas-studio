import { describe, expect, it } from 'vitest'
import type { PreviewProject, PreviewScene } from '../../../shared/atlasPreview/contracts'
import { inspectPreviewMontage, planShortGapRepairs } from '../../../shared/atlasPreview/timeline'
import type { PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'
import { finishedSteps, gapFill, hasManualDirection, nextSceneFix, scenesToGenerate, suggestedStep } from './previewSteps'

const scene = (over: Partial<PreviewScene> = {}): PreviewScene => ({
  id: 's1', title: 'Corte 1', track: 'broll', start: 0, end: 10, imagePrompt: '', videoPrompt: '', engine: 'flow', layoutId: 'l', cameraId: 'c',
  referenceIds: [], motion: [], locked: false, inputRevision: 1, images: [], chosenImageId: null, generation: null, ...over,
} as PreviewScene)
const image = (id = 'i1', inputRevision = 1) => ({ id, inputRevision, url: id, path: id }) as PreviewScene['images'][number]
const project = (over: Partial<PreviewProject> = {}): PreviewProject => ({ id: 'p', mode: 'automatic', duration: 10, revision: 3, approvedRevision: null, scenes: [], references: [], ...over }) as PreviewProject
const automation = (status: string, phase: string, refs: string[] = ['ready']) => ({ status, phase, references: refs.map((s, i) => ({ key: String(i), status: s })) }) as unknown as PreviewProject['automation']
const fix = (p: PreviewProject) => nextSceneFix(p, inspectPreviewMontage(p), planShortGapRepairs(p))

describe('etapa ao abrir a montagem', () => {
  it('começa na ideia quando nada foi feito, mesmo com cortes musicais ainda em branco', () => {
    expect(suggestedStep(project())).toBe('idea')
    expect(suggestedStep(project({ scenes: [scene()] }))).toBe('idea')
  })
  it('abre nas cenas quando a montagem é manual ou já tem direção', () => {
    expect(suggestedStep(project({ mode: 'manual' }))).toBe('scenes')
    expect(suggestedStep(project({ scenes: [scene({ imagePrompt: 'palco' })] }))).toBe('scenes')
  })
  it('acompanha a produção automática', () => {
    expect(suggestedStep(project({ automation: automation('references', 'references') }))).toBe('visual')
    expect(suggestedStep(project({ automation: automation('paused', 'references') }))).toBe('visual')
    expect(suggestedStep(project({ automation: automation('frames', 'frames') }))).toBe('scenes')
    expect(suggestedStep(project({ automation: automation('review', 'review') }))).toBe('scenes')
  })
  it('vai aos vídeos só com a revisão atual aprovada', () => {
    expect(suggestedStep(project({ approvedRevision: 3 }))).toBe('videos')
    expect(suggestedStep(project({ approvedRevision: 2, scenes: [scene({ locked: true })] }))).toBe('scenes')
  })
})

describe('etapas concluídas', () => {
  it('não marca o visual sem referências ou com alguma pendente', () => {
    expect([...finishedSteps(project({ automation: automation('analyzing', 'analyzing', []) }), null)]).toEqual(['idea'])
    expect([...finishedSteps(project({ automation: automation('references', 'references', ['ready', 'running']) }), null)]).toEqual(['idea'])
  })
  it('ignora vídeos de uma revisão antiga', () => {
    const p = project({ approvedRevision: 3 })
    expect(finishedSteps(p, { revision: 2, status: 'complete' } as PreviewVideoProduction).has('videos')).toBe(false)
    expect(finishedSteps(p, { revision: 3, status: 'complete' } as PreviewVideoProduction).has('videos')).toBe(true)
  })
})

describe('resolver o que falta', () => {
  it('cria primeiro as imagens com texto pronto e pula travadas e em andamento', () => {
    const p = project({ scenes: [scene({ id: 'a', imagePrompt: 'x', end: 4 }), scene({ id: 'b', imagePrompt: 'x', locked: true, start: 4, end: 6 }), scene({ id: 'c', imagePrompt: 'x', start: 6, generation: { status: 'running' } as PreviewScene['generation'] })] })
    expect(scenesToGenerate(p).map((s) => s.id)).toEqual(['a'])
    expect(fix(p)).toMatchObject({ kind: 'images', sceneIds: ['a'], text: 'Próximo: criar 1 imagem que falta.' })
  })
  it('fecha espaços curtos antes de criar cenas novas', () => {
    const done = { images: [image()], chosenImageId: 'i1' }
    expect(fix(project({ scenes: [scene({ id: 'a', end: 5, ...done }), scene({ id: 'b', start: 5.2, ...done })] }))?.kind).toBe('close-gaps')
    expect(fix(project({ scenes: [scene({ id: 'a', end: 5, ...done })] }))).toMatchObject({ kind: 'fill-gap', gap: { start: 5, end: 10 } })
  })
  it('pede para descrever a cena sem texto', () => {
    expect(fix(project({ scenes: [scene()] }))).toMatchObject({ kind: 'review', text: 'Próximo: descrever a imagem de "Corte 1".' })
  })
  it('não aponta nada quando só falta a aprovação', () => {
    expect(fix(project({ scenes: [scene({ images: [image()] })] }))).toBeNull()
  })
  it('preenche trechos longos por partes', () => {
    expect(gapFill({ start: 1.234, end: 8 })).toEqual({ start: 1.234, end: 8 })
    expect(gapFill({ start: 10, end: 40 })).toEqual({ start: 10, end: 15 })
  })
})

describe('direção manual', () => {
  it('cortes em branco não contam', () => {
    expect(hasManualDirection(project({ scenes: [scene()] }))).toBe(false)
    expect(hasManualDirection(project({ scenes: [scene({ title: 'Abertura' })] }))).toBe(true)
  })
})
