import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => process.env.ATLAS_USER_DATA_DIR } }))

import { isFlowAccountSnapshotUsableForGeneration } from './AiStudioProductionOrchestrator'
import type { FlowAccountCapabilitiesSnapshot } from '../../../shared/aiStudio/flowAccountCapabilities'

const NOW = Date.parse('2026-11-30T12:00:00Z')

function snap(partial: Partial<FlowAccountCapabilitiesSnapshot>): FlowAccountCapabilitiesSnapshot {
  return {
    connected: true,
    authenticated: true,
    discoveredLive: false,
    fromCache: true,
    lastVerifiedAt: '2026-11-30T10:00:00Z',
    imageModels: [{ id: 'Nano Banana 2.1' }],
    videoModels: [],
    validationDiagnostics: { stages: [{ stage: 'models', errorCode: 'FLOW_SESSION_BUSY' }] },
    ...partial,
  } as unknown as FlowAccountCapabilitiesSnapshot
}

describe('Validação da conta Flow com FlowPilot ocupado por outra produção', () => {
  it('aceita validação ao vivo recente da mesma conta quando a sessão está apenas ocupada', () => {
    expect(isFlowAccountSnapshotUsableForGeneration(snap({}), NOW)).toBe(true)
  })

  it('validação ao vivo atual sempre é aceita', () => {
    expect(
      isFlowAccountSnapshotUsableForGeneration(snap({ discoveredLive: true, fromCache: false, validationDiagnostics: undefined }), NOW),
    ).toBe(true)
  })

  it('recusa quando não está ocupada, quando a conta mudou, sem modelos ou validação antiga', () => {
    expect(isFlowAccountSnapshotUsableForGeneration(snap({ validationDiagnostics: { stages: [] } as never }), NOW)).toBe(false)
    expect(isFlowAccountSnapshotUsableForGeneration(snap({ accountChangedSinceLastCheck: true }), NOW)).toBe(false)
    expect(isFlowAccountSnapshotUsableForGeneration(snap({ imageModels: [] }), NOW)).toBe(false)
    expect(isFlowAccountSnapshotUsableForGeneration(snap({ lastVerifiedAt: '2026-11-29T12:00:00Z' }), NOW)).toBe(false)
    expect(isFlowAccountSnapshotUsableForGeneration(snap({ authenticated: false }), NOW)).toBe(false)
  })
})
