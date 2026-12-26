import { expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ snapshot: vi.fn(), analyze: vi.fn(async () => undefined) }))
vi.mock('../flow/FlowMusicPlanService', () => ({ getFlowMusicSnapshot: m.snapshot, analyzeFlowMusic: m.analyze }))
import { ensurePreviewMusicPlan } from './previewMusicPlan'

it('espera a análise que já está em andamento em vez de seguir sem ela', async () => {
  vi.useFakeTimers()
  m.snapshot.mockReturnValueOnce({ plan: null, running: true }).mockReturnValueOnce({ plan: null, running: true }).mockReturnValue({ plan: {}, running: false })
  const wait = ensurePreviewMusicPlan('s', 't')
  await vi.advanceTimersByTimeAsync(2500)
  await wait
  expect(m.analyze).not.toHaveBeenCalled()
  vi.useRealTimers()
})
it('analisa quando ainda não há análise', async () => {
  m.snapshot.mockReturnValue({ plan: null, running: false })
  await ensurePreviewMusicPlan('s', 't')
  expect(m.analyze).toHaveBeenCalledWith({ projectId: 's', trackId: 't', language: 'auto', maxCutSec: 8 })
})
