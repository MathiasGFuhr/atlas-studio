import { describe, expect, it, vi } from 'vitest'
import { RunpodApiError } from './RunpodClientV2'
import { isDefiniteRunpodCreateRejection, isRunpodNotFound, runpodHardDeadlineMs, runpodLeaseStopAt, terminateRunpodVerified } from './runpodLifecycleSafety'
import { runpodAutomaticSlotLimit } from '../../../../shared/comfy'

describe('proteção de custos RunPod', () => {
  it('limita a renovação remota ao menor prazo entre orçamento e tempo', () => {
    const now = 1_800_000_000_000
    const hard = runpodHardDeadlineMs({ startedAtMs: now, maxMinutes: 120, maxUsd: 1, costPerHr: 2 })
    expect(hard).toBe(now + 26.4 * 60_000)
    expect(Date.parse(runpodLeaseStopAt(now, hard))).toBe(hard)
    expect(Date.parse(runpodLeaseStopAt(now, now + 90 * 60_000))).toBe(now + 30 * 60_000)
    expect(() => runpodLeaseStopAt(hard, hard)).toThrow()
  })
  it('só permite outro POST após rejeição inequívoca da criação', () => {
    expect(isDefiniteRunpodCreateRejection(new RunpodApiError('no capacity', 400))).toBe(true)
    for (const error of [new RunpodApiError('bad gateway', 502), new Error('timeout'), new Error('fetch failed')]) {
      expect(isDefiniteRunpodCreateRejection(error)).toBe(false)
      expect(isRunpodNotFound(error)).toBe(false)
    }
  })
  it('não confunde falha de consulta com Pod encerrado', async () => {
    const client = {
      terminatePod: vi.fn(async () => { throw new Error('timeout') }),
      getPod: vi.fn(async () => { throw new RunpodApiError('bad gateway', 503) }),
    }
    expect(await terminateRunpodVerified(client, 'pod', { attempts: 2, delayMs: 1 })).toBe(false)
    client.getPod.mockRejectedValue(new RunpodApiError('not found', 404))
    expect(await terminateRunpodVerified(client, 'pod', { attempts: 2, delayMs: 1 })).toBe(true)
  })
  it('reserva o preço máximo por GPU, respeitando o limite financeiro da fila', () => {
    expect(runpodAutomaticSlotLimit({ runpodMaxConcurrentPods: 3, runpodMaxAggregateUsdPerHour: 2.22, runpodMaxUsdPerHour: 1.11 })).toBe(2)
    expect(runpodAutomaticSlotLimit({ runpodMaxConcurrentPods: 3, runpodMaxAggregateUsdPerHour: 0.1, runpodMaxUsdPerHour: 1.11 })).toBe(0)
  })
})
