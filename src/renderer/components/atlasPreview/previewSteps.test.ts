import { describe, expect, it } from 'vitest'
import type { PreviewProject, PreviewScene } from '../../../shared/atlasPreview/contracts'
import { inspectPreviewMontage, planShortGapRepairs } from '../../../shared/atlasPreview/timeline'
import type { PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'
import { finishedSteps, gapFill, hasManualDirection, nextSceneFix, resumesAfterReconcile, scenesToGenerate, suggestedStep, uncertainImages, uncertainNames } from './previewSteps'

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

describe('imagem sem confirmação do Flow', () => {
  const stuck = scene({ title: 'Pré-refrão · Voz', start: 177.16, generation: { status: 'uncertain' } as PreviewScene['generation'] })
  it('diz qual imagem travou, com o tempo da cena, e resume quando são muitas', () => {
    expect(uncertainNames(uncertainImages(project({ scenes: [scene(), stuck] })))).toBe('Pré-refrão · Voz (2:57)')
    expect(uncertainNames(uncertainImages(project({ scenes: [stuck, stuck, stuck, stuck, stuck] })))).toMatch(/ e mais 2$/)
    expect(uncertainImages(project({ automation: automation('failed', 'references', ['ready', 'uncertain']) }))).toHaveLength(1)
  })
  it('só continua a criação quando nada mais está em dúvida', () => {
    expect(resumesAfterReconcile(project({ automation: automation('frames', 'frames'), scenes: [stuck] }))).toBe(false)
    // Ainda criando as outras: o ciclo pega a cena liberada sozinho.
    expect(resumesAfterReconcile(project({ automation: automation('frames', 'frames'), scenes: [scene()] }))).toBe(false)
    expect(resumesAfterReconcile(project({ automation: { ...automation('frames', 'frames')!, interrupted: true }, scenes: [scene()] }))).toBe(true)
    expect(resumesAfterReconcile(project({ automation: automation('failed', 'frames'), scenes: [scene()] }))).toBe(true)
  })
  it('respeita a pausa pedida e não religa uma produção encerrada ou manual', () => {
    expect(resumesAfterReconcile(project({ automation: automation('paused', 'frames') }))).toBe(false)
    expect(resumesAfterReconcile(project({ automation: automation('review', 'frames') }))).toBe(false)
    expect(resumesAfterReconcile(project())).toBe(false)
  })
})
