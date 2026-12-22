import { describe, expect, it, vi } from 'vitest'
import {
  createOwnerStationGate,
  hashOwnerStationId,
  OWNER_STATION_DENIED_MESSAGE,
} from './ownerStationGate'

describe('ownerStationGate — restrição por estação autorizada (MachineGuid)', () => {
  it('libera acesso apenas quando o MachineGuid bate com o hash salted configurado', async () => {
    const salt = 'test-owner-salt'
    const allowedGuid = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
    const trustedHash = hashOwnerStationId(allowedGuid, salt).toString('hex')

    const gate = createOwnerStationGate({
      salt,
      trustedMachineHashesHex: [trustedHash],
      resolveMachineId: async () => allowedGuid.toUpperCase(),
      isPackaged: true,
    })

    expect(await gate.resolveState()).toEqual({ allowed: true })
    await expect(gate.assertAllowed()).resolves.toBeUndefined()
    expect(gate.getState()).toEqual({ allowed: true })
  })

  it('bloqueia acesso (fail-closed) para qualquer outro computador ou GUID ausente', async () => {
    const salt = 'test-owner-salt'
    const trustedHash = hashOwnerStationId('authorized-machine-guid-1', salt).toString('hex')

    const otherPc = createOwnerStationGate({
      salt,
      trustedMachineHashesHex: [trustedHash],
      resolveMachineId: async () => 'different-user-machine-guid-2',
      isPackaged: true,
    })
    expect(await otherPc.resolveState()).toEqual({ allowed: false })
    await expect(otherPc.assertAllowed()).rejects.toThrow(OWNER_STATION_DENIED_MESSAGE)

    const missingGuid = createOwnerStationGate({
      salt,
      trustedMachineHashesHex: [trustedHash],
      resolveMachineId: async () => null,
      isPackaged: true,
    })
    expect(await missingGuid.resolveState()).toEqual({ allowed: false })
    await expect(missingGuid.assertAllowed()).rejects.toThrow(OWNER_STATION_DENIED_MESSAGE)
  })

  it('nunca permite bypass em builds empacotados mesmo com VITEST=true', async () => {
    vi.stubEnv('VITEST', 'true')
    try {
      const gate = createOwnerStationGate({ trustedMachineHashesHex: [], isPackaged: true })
      expect(await gate.resolveState()).toEqual({ allowed: false })
      await expect(gate.assertAllowed()).rejects.toThrow(OWNER_STATION_DENIED_MESSAGE)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('não permite bypass em Electron mesmo se o detector de empacotamento falhar', async () => {
    const previous = Object.getOwnPropertyDescriptor(process.versions, 'electron')
    Object.defineProperty(process.versions, 'electron', { configurable: true, value: '45.7.0' })
    vi.stubEnv('VITEST', 'true')
    try {
      const gate = createOwnerStationGate({ trustedMachineHashesHex: [], isPackaged: false })
      expect(await gate.resolveState()).toEqual({ allowed: false })
      await expect(gate.assertAllowed()).rejects.toThrow(OWNER_STATION_DENIED_MESSAGE)
    } finally {
      if (previous) Object.defineProperty(process.versions, 'electron', previous)
      else delete process.versions.electron
      vi.unstubAllEnvs()
    }
  })
})
