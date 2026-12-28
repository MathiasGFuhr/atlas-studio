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
})
