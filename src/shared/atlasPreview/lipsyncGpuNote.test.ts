import { describe, expect, it } from 'vitest'
import { lipsyncDoneText, type PreviewVideoProduction, type PreviewVideoScene } from './videoProduction'

const scene = (engine: 'comfy' | 'flow', status: PreviewVideoScene['status']) => ({ engine, status }) as PreviewVideoScene
const production = (scenes: PreviewVideoScene[], extra: Partial<PreviewVideoProduction> = {}): PreviewVideoProduction =>
  ({ previewId: 'p', revision: 1, status: 'running', deliveryNumber: 1, scenes, ...extra })

describe('frase da GPU depois dos lipsyncs', () => {
  const waitingFlow = [scene('comfy', 'ready'), scene('comfy', 'skipped'), scene('flow', 'running'), scene('flow', 'queued')]

  it('diz que a GPU foi desligada quando a RunPod confirmou e ainda há cenas do Flow', () => {
    expect(lipsyncDoneText(production(waitingFlow, { comfyGpu: { off: true } })))
      .toBe('Lipsyncs prontos, GPU desligada. Faltam só as cenas do Flow.')
  })

  it('não afirma que desligou sem confirmação e mostra o aviso do encerramento', () => {
    expect(lipsyncDoneText(production(waitingFlow))).toBe('Lipsyncs prontos. Faltam só as cenas do Flow.')
    expect(lipsyncDoneText(production(waitingFlow, { comfyGpu: { off: false, message: 'O Pod continua ligado e cobrando.' } })))
      .toBe('Lipsyncs prontos. O Pod continua ligado e cobrando. Faltam só as cenas do Flow.')
  })

  it('usa o singular e não cita o Flow quando nada falta', () => {
    expect(lipsyncDoneText(production([scene('comfy', 'ready'), scene('flow', 'running')], { comfyGpu: { off: true } })))
      .toBe('Lipsyncs prontos, GPU desligada. Falta só uma cena do Flow.')
    expect(lipsyncDoneText(production([scene('comfy', 'ready'), scene('flow', 'ready')], { comfyGpu: { off: true } })))
      .toBe('Lipsyncs prontos, GPU desligada.')
  })

  it('não aparece enquanto há lipsync por fazer, lote do ComfyUI aberto ou clipe sem lipsync', () => {
    expect(lipsyncDoneText(null)).toBeNull()
    expect(lipsyncDoneText(production([scene('comfy', 'running'), scene('flow', 'waiting')]))).toBeNull()
    expect(lipsyncDoneText(production([scene('comfy', 'failed'), scene('flow', 'ready')], { comfyGpu: { off: true } }))).toBeNull()
    expect(lipsyncDoneText(production(waitingFlow, { batch: { engine: 'comfy', token: 't', sceneIds: [] } }))).toBeNull()
    expect(lipsyncDoneText(production([scene('flow', 'running')]))).toBeNull()
  })
})
