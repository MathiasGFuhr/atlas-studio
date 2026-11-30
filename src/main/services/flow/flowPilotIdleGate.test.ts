import { describe, expect, it } from 'vitest'
import {
  isFlowPilotProvablyIdle,
  isFlowPreDispatchTransientError,
  isFlowSelftestPassCached,
  markFlowSelftestPass,
  waitForFlowPilotIdle,
} from './flowPilotIdleGate'
import {
  acquireFlowSessionLease,
  inspectFlowSessionArbitration,
  resetFlowSessionProbesForTest,
} from './flowSessionArbitrator'

function fakeClock() {
  let t = 0
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms
    },
  }
}

describe('flowPilotIdleGate — sessão FlowPilot compartilhada entre produções e perfis', () => {
  it('aguarda jobs de outra produção terminarem e libera quando o FlowPilot fica ocioso', async () => {
    const clock = fakeClock()
    const states = [
      [{ externalJobId: 'outra-producao', status: 'running' }],
      [
        { externalJobId: 'outra-producao', status: 'running' },
        { externalJobId: 'outro-perfil', status: 'queued' },
      ],
      [{ externalJobId: 'outro-perfil', status: 'running' }],
      [{ externalJobId: 'outro-perfil', status: 'completed' }],
    ]
    let call = 0
    const waits: number[] = []
    const res = await waitForFlowPilotIdle({
      provider: { listJobs: async () => states[Math.min(call++, states.length - 1)]! },
      pollMs: 1_000,
      maxWaitMs: 60_000,
      onWaiting: (info) => {
        waits.push(info.runningJobs + info.queuedJobs)
      },
      ...clock,
    })
    expect(res.idle).toBe(true)
    expect(res.checks).toBe(4)
    expect(waits).toEqual([1, 2, 1])
  })

  it('ignora o próprio job do chamador e não presume ociosidade quando o FlowPilot não responde', async () => {
    const clock = fakeClock()
    const own = await waitForFlowPilotIdle({
      provider: { listJobs: async () => [{ externalJobId: 'meu-job', status: 'running' }] },
      ignoreJobIds: ['meu-job'],
      ...clock,
    })
    expect(own.idle).toBe(true)

    const down = await waitForFlowPilotIdle({
      provider: {
        listJobs: async () => {
          throw new Error('ECONNREFUSED')
        },
      },
      pollMs: 1_000,
      maxWaitMs: 5_000,
      ...clock,
    })
    expect(down.idle).toBe(false)
    expect(down.lastError).toMatch(/ECONNREFUSED/)
  })

  it('classifica apenas falhas anteriores ao envio como repetíveis sem consumir tentativa', () => {
    expect(isFlowPreDispatchTransientError('FLOW_SESSION_BUSY')).toBe(true)
    expect(isFlowPreDispatchTransientError('FLOWPILOT_SERVICE_UNAVAILABLE')).toBe(true)
    // Pós-envio: segue a reconciliação remota (nunca reenvio cego)
    expect(isFlowPreDispatchTransientError('FLOWPILOT_POLL_TIMEOUT')).toBe(false)
    expect(isFlowPreDispatchTransientError('TRANSPORT_TIMEOUT_RECONCILE_FIRST')).toBe(false)
    expect(isFlowPreDispatchTransientError(null)).toBe(false)
  })

  it('cacheia selftest aprovado por versão/revisão com validade limitada', () => {
    markFlowSelftestPass('0.1.5|selector-v5', 1_000)
    expect(isFlowSelftestPassCached('0.1.5|selector-v5', 1_000 + 60_000)).toBe(true)
    expect(isFlowSelftestPassCached('0.1.5|selector-v6', 1_000 + 60_000)).toBe(false)
    expect(isFlowSelftestPassCached('0.1.5|selector-v5', 1_000 + 31 * 60_000)).toBe(false)
  })
})

describe('flowSessionArbitrator — lease por portador', () => {
  it('liberar um portador não libera a sessão para outro módulo enquanto restarem portadores', () => {
    resetFlowSessionProbesForTest()
    const refJob = acquireFlowSessionLease('video_queue', 60_000)
    const brollPolling = acquireFlowSessionLease('video_queue', 60_000)
    refJob.release()
    expect(inspectFlowSessionArbitration().owner).toBe('video_queue')
    expect(() => acquireFlowSessionLease('extension_bridge')).toThrow()
    brollPolling.release()
    expect(inspectFlowSessionArbitration().owner).toBe('none')
    resetFlowSessionProbesForTest()
  })

  it('reinício automático do FlowPilot só com ociosidade comprovada (nunca derruba job de outra produção)', async () => {
    const lister = (jobs: Array<{ status: string }>) => ({
      listJobs: async () => jobs.map((j, i) => ({ externalJobId: `j${i}`, status: j.status })),
    })
    expect(await isFlowPilotProvablyIdle(lister([{ status: 'completed' }, { status: 'failed' }]))).toBe(true)
    expect(await isFlowPilotProvablyIdle(lister([{ status: 'running' }]))).toBe(false)
    expect(await isFlowPilotProvablyIdle(lister([{ status: 'queued' }]))).toBe(false)
    expect(await isFlowPilotProvablyIdle({ listJobs: async () => { throw new Error('ECONNREFUSED') } })).toBe(false)
    expect(await isFlowPilotProvablyIdle(null)).toBe(false)
  })
})
