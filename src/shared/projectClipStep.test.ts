import { describe, expect, it } from 'vitest'
import { clipStep, clipStepRank, describeClipStep } from './projectClipStep'

const scene = (images = 0, status?: string) => ({ images: Array(images).fill({}), generation: status ? { status } : undefined })
const auto = (status: string, extra: Record<string, unknown> = {}) => ({ status, phase: status, references: [], ...extra })

describe('etapa do clipe', () => {
  it('conta as imagens prontas durante a criação', () => {
    const step = clipStep({ scenes: [scene(1), scene(), scene(2)], automation: auto('frames') })
    expect(step).toEqual({ stage: 'images', done: 2, total: 3 })
    expect(describeClipStep(step)).toEqual({ text: 'Criando imagens · 2 de 3', alert: false })
  })

  it('mostra as referências prontas', () => {
    const step = clipStep({ scenes: [scene()], automation: auto('references', { references: [{ status: 'ready' }, { status: 'queued' }] }) })
    expect(step).toEqual({ stage: 'references', done: 1, total: 2 })
    expect(describeClipStep(step).text).toBe('Preparando referências · 1 de 2')
  })

  it('mostra o roteiro sendo escrito', () => {
    const step = clipStep({ scenes: [], automation: auto('analyzing', { direction: { total: 40, written: 12 } }) })
    expect(describeClipStep(step).text).toBe('Escrevendo as cenas · 12 de 40')
  })

  it('pede a revisão quando as imagens terminaram', () => {
    const step = clipStep({ scenes: [scene(1)], automation: auto('review', { phase: 'frames' }) })
    expect(describeClipStep(step)).toEqual({ text: 'Precisa de você: revisar as imagens', alert: true })
  })

  it('avisa criação pausada, interrompida ou com erro na etapa em que parou', () => {
    const paused = clipStep({ scenes: [scene(1), scene()], automation: auto('paused', { phase: 'frames' }) })
    expect(describeClipStep(paused)).toEqual({ text: 'Pausado nas imagens · 1 de 2', alert: true })
    const interrupted = clipStep({ scenes: [scene()], automation: auto('frames', { interrupted: true }) })
    expect(interrupted.halt).toBe('paused')
    const failed = clipStep({ scenes: [], automation: auto('failed', { phase: 'analyzing', error: 'Sem saldo' }) })
    expect(describeClipStep(failed)).toEqual({ text: 'Erro nas cenas', alert: true })
    expect(failed.error).toBe('Sem saldo')
  })

  it('acompanha os vídeos da revisão aprovada, sem contar cenas cobertas', () => {
    const plan = { scenes: [scene(1)], approvedRevision: 3, automation: auto('review', { phase: 'frames' }) }
    const video = { revision: 3, status: 'running', scenes: [{ status: 'ready' }, { status: 'queued' }, { status: 'skipped' }] }
    expect(describeClipStep(clipStep(plan, video)).text).toBe('Criando vídeos · 1 de 2')
    expect(describeClipStep(clipStep(plan, { ...video, status: 'paused' }))).toEqual({ text: 'Pausado nos vídeos · 1 de 2', alert: true })
    expect(describeClipStep(clipStep(plan, { ...video, status: 'complete', scenes: [{ status: 'ready' }] })).text).toBe('Vídeos prontos: falta editar e exportar')
  })

  it('ignora vídeos de uma revisão antiga e reconhece a aprovação sem vídeos', () => {
    const plan = { scenes: [scene(1)], approvedRevision: 4 }
    const step = clipStep(plan, { revision: 3, status: 'complete', scenes: [{ status: 'ready' }] })
    expect(describeClipStep(step)).toEqual({ text: 'Precisa de você: produzir os vídeos', alert: true })
  })

  it('descreve a montagem manual e o projeto sem clipe', () => {
    expect(describeClipStep(clipStep({ scenes: [] })).text).toBe('Clipe criado, sem cenas')
    expect(describeClipStep(clipStep({ scenes: [scene(1), scene()] })).text).toBe('Montagem manual · 1 de 2 imagens')
    expect(describeClipStep(undefined)).toEqual({ text: 'Sem clipe começado', alert: false })
  })

  it('ordena: precisa de você, andando, sem clipe', () => {
    const waiting = clipStep({ scenes: [scene(1)], automation: auto('review', { phase: 'frames' }) })
    const running = clipStep({ scenes: [scene()], automation: auto('frames') })
    expect(clipStepRank(waiting)).toBeLessThan(clipStepRank(running))
    expect(clipStepRank(running)).toBeLessThan(clipStepRank(undefined))
  })

  it('mostra quando a IA está conferindo as imagens já criadas', () => {
    const scenes = [
      { id: 's1', images: [{ id: 'i1', inputRevision: 1 }], inputRevision: 1, generation: { status: 'ready' } },
      { id: 's2', images: [{ id: 'i2', inputRevision: 1 }], inputRevision: 1, generation: { status: 'ready' } },
      { id: 's3', images: [{ id: 'i3', inputRevision: 1 }], inputRevision: 1, generation: { status: 'ready' } },
    ]
    const step = clipStep({
      scenes,
      automation: auto('frames', {
        sceneReferences: { s1: [], s2: [], s3: [] },
        imageReview: {
          checking: { kind: 'scenes', done: 2, total: 3 },
          scenes: { s1: { imageId: 'i1', state: 'ok' }, s2: { imageId: 'i2', state: 'redo' } },
        },
      }),
    })
    expect(step).toEqual({ stage: 'images', activity: 'checking', done: 2, total: 3 })
    expect(describeClipStep(step)).toEqual({ text: 'Conferindo imagens · 2 de 3', alert: false })

    // Entre um lote de conferência e outro (checking momentaneamente vazio), não volta para "Criando imagens · 3 de 3".
    const betweenBatches = clipStep({
      scenes,
      automation: auto('frames', {
        sceneReferences: { s1: [], s2: [], s3: [] },
        imageReview: {
          scenes: { s1: { imageId: 'i1', state: 'ok' }, s2: { imageId: 'i2', state: 'redo' } },
        },
      }),
    })
    expect(betweenBatches).toEqual({ stage: 'images', activity: 'checking', done: 2, total: 3 })
    expect(describeClipStep(betweenBatches)).toEqual({ text: 'Conferindo imagens · 2 de 3', alert: false })
  })

  it('mostra quando a IA está refazendo imagens com defeito e reconferindo as novas', () => {
    const baseScenes = [
      { id: 's1', images: [{ id: 'i1', inputRevision: 1 }], inputRevision: 1, generation: { status: 'ready' } },
      { id: 's2', images: [{ id: 'i2', inputRevision: 1 }], inputRevision: 2, generation: { status: 'running' } },
      { id: 's3', images: [{ id: 'i3', inputRevision: 1 }], inputRevision: 1, generation: { status: 'ready' } },
    ]
    const redoing = clipStep({
      scenes: baseScenes,
      automation: auto('frames', {
        sceneReferences: { s1: [], s2: [], s3: [] },
        imageReview: {
          scenes: {
            s1: { imageId: 'i1', state: 'ok' },
            s2: { imageId: 'i2', state: 'sent' },
            s3: { imageId: 'i3', state: 'redo' },
          },
        },
      }),
    })
    expect(redoing).toEqual({ stage: 'images', activity: 'redoing', redoing: 2, done: 1, total: 3 })
    expect(describeClipStep(redoing)).toEqual({ text: 'Refazendo 2 imagens com defeito', alert: false })

    // Na 2ª tentativa de uma cena (já possui imagem v1 e v2), continua refazendo até chegar a v3 com inputRevision 3.
    const secondRetry = clipStep({
      scenes: [
        baseScenes[0],
        { id: 's2', images: [{ id: 'i2', inputRevision: 1 }, { id: 'i2-v2', inputRevision: 2 }], inputRevision: 3, generation: { status: 'queued' } },
        baseScenes[2],
      ],
      automation: auto('frames', {
        sceneReferences: { s1: [], s2: [], s3: [] },
        imageReview: {
          scenes: {
            s1: { imageId: 'i1', state: 'ok' },
            s2: { imageId: 'i2-v2', state: 'sent' },
            s3: { imageId: 'i3', state: 'ok' },
          },
        },
      }),
    })
    expect(secondRetry).toEqual({ stage: 'images', activity: 'redoing', redoing: 1, done: 2, total: 3 })
    expect(describeClipStep(secondRetry)).toEqual({ text: 'Refazendo 1 imagem com defeito', alert: false })

    // Quando a nova imagem da cena refeita chega, volta para conferência da imagem nova.
    const arrived = clipStep({
      scenes: [
        baseScenes[0],
        { id: 's2', images: [{ id: 'i2', inputRevision: 1 }, { id: 'i2-new', inputRevision: 2 }], inputRevision: 2, generation: { status: 'ready' } },
        baseScenes[2],
      ],
      automation: auto('frames', {
        sceneReferences: { s1: [], s2: [], s3: [] },
        imageReview: {
          scenes: {
            s1: { imageId: 'i1', state: 'ok' },
            s2: { imageId: 'i2', state: 'sent' },
            s3: { imageId: 'i3', state: 'ok' },
          },
        },
      }),
    })
    expect(arrived).toEqual({ stage: 'images', activity: 'checking', done: 2, total: 3 })
    expect(describeClipStep(arrived)).toEqual({ text: 'Conferindo imagens · 2 de 3', alert: false })
  })

  it('mostra conferência, refação e revisão humana nas referências e pausas nessas atividades', () => {
    const checkingRefs = clipStep({
      scenes: [],
      automation: auto('references', {
        references: [{ key: 'singer', status: 'ready' }, { key: 'stage', status: 'ready' }],
        imageReview: { checking: { kind: 'references', done: 0, total: 2 }, references: {} },
      }),
    })
    expect(describeClipStep(checkingRefs)).toEqual({ text: 'Conferindo referências', alert: false })

    const redoingRefs = clipStep({
      scenes: [],
      automation: auto('references', {
        references: [{ key: 'singer', status: 'ready' }, { key: 'stage', status: 'running' }],
        imageReview: { references: { singer: { state: 'ok' }, stage: { state: 'sent' } } },
      }),
    })
    expect(redoingRefs).toEqual({ stage: 'references', activity: 'redoing', redoing: 1, done: 1, total: 2 })
    expect(describeClipStep(redoingRefs)).toEqual({ text: 'Refazendo 1 referência com defeito', alert: false })

    const reviewRefs = clipStep({
      scenes: [],
      automation: auto('paused', {
        phase: 'references',
        references: [{ key: 'singer', status: 'ready', referenceId: 'r1' }],
        imageReview: { references: { singer: { imageId: 'r1', state: 'person' } } },
      }),
    })
    expect(describeClipStep(reviewRefs)).toEqual({ text: 'Precisa de você: revisar as referências', alert: true })

    const pausedChecking = clipStep({
      scenes: [{ id: 's1', images: [{ id: 'i1', inputRevision: 1 }], inputRevision: 1 }],
      automation: auto('frames', {
        interrupted: true,
        imageReview: { checking: { kind: 'scenes', done: 24, total: 33 }, scenes: {} },
      }),
    })
    expect(describeClipStep(pausedChecking)).toEqual({ text: 'Pausado ao conferir imagens · 24 de 33', alert: true })

    const pausedRedoing = clipStep({
      scenes: [{ id: 's1', images: [{ id: 'i1', inputRevision: 1 }], inputRevision: 1 }],
      automation: auto('paused', {
        phase: 'frames',
        imageReview: { scenes: { s1: { imageId: 'i1', state: 'redo' } } },
      }),
    })
    expect(describeClipStep(pausedRedoing)).toEqual({ text: 'Pausado ao refazer 1 imagem', alert: true })
  })
})
