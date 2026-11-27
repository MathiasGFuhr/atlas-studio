import { afterEach, describe, expect, it } from 'vitest'
import {
  acquireFlowSessionLease,
  assertFlowSessionAvailableFor,
  inspectFlowSessionArbitration,
  registerFlowSessionProbes,
  resetFlowSessionProbesForTest,
} from './flowSessionArbitrator'

describe('flowSessionArbitrator (R02 — mutual exclusion + atomic lease between Chrome Extension and FlowPilot)', () => {
  afterEach(() => {
    resetFlowSessionProbesForTest()
  })

  it('permite ambos quando nenhum está rodando lote ativo', () => {
    registerFlowSessionProbes({
      getExtensionStatus: () => ({ extensionConnected: true, queueState: 'idle', inFlightCount: 0 }),
      hasRunningRealVideoBatch: () => false,
    })
    expect(inspectFlowSessionArbitration().owner).toBe('none')
    expect(() => assertFlowSessionAvailableFor('extension_bridge')).not.toThrow()
    expect(() => assertFlowSessionAvailableFor('video_queue')).not.toThrow()
  })

  it('bloqueia FlowPilot/MCP quando a extensão Chrome está processando a fila', () => {
    registerFlowSessionProbes({
      getExtensionStatus: () => ({
        extensionConnected: true,
        queueState: 'running',
        inFlightCount: 1,
      }),
      hasRunningRealVideoBatch: () => false,
    })
    expect(inspectFlowSessionArbitration().owner).toBe('extension_bridge')
    expect(() => assertFlowSessionAvailableFor('extension_bridge')).not.toThrow()
    expect(() => assertFlowSessionAvailableFor('video_queue')).toThrow(/extensão Chrome/i)
  })

  it('bloqueia disparo da extensão Chrome quando lote real de vídeos está ativo', () => {
    registerFlowSessionProbes({
      getExtensionStatus: () => ({ extensionConnected: true, queueState: 'idle', inFlightCount: 0 }),
      hasRunningRealVideoBatch: () => true,
    })
    expect(inspectFlowSessionArbitration().owner).toBe('video_queue')
    expect(() => assertFlowSessionAvailableFor('video_queue')).not.toThrow()
    expect(() => assertFlowSessionAvailableFor('extension_bridge')).toThrow(/lote de vídeos/i)
  })

  it('elimina janela TOCTOU via acquireFlowSessionLease atômico antes da gravação assíncrona de status', () => {
    registerFlowSessionProbes({
      getExtensionStatus: () => ({ extensionConnected: true, queueState: 'idle', inFlightCount: 0 }),
      hasRunningRealVideoBatch: () => false,
    })
    const lease = acquireFlowSessionLease('video_queue', 10_000)
    expect(inspectFlowSessionArbitration().owner).toBe('video_queue')
    expect(inspectFlowSessionArbitration().activeLeaseId).toBe(lease.leaseId)

    // Chamada concorrente imediata do outro módulo falha antes mesmo do banco marcar status='running'
    expect(() => acquireFlowSessionLease('extension_bridge', 10_000)).toThrow(/lease ativo/i)

    lease.release()
    expect(inspectFlowSessionArbitration().owner).toBe('none')
    expect(() => acquireFlowSessionLease('extension_bridge', 10_000)).not.toThrow()
  })
})
