import { describe, expect, it } from 'vitest'
import {
  aiClipAccessGate,
  createAiClipAccessGate,
  hashAiClipPassword,
  hashTrustedMachineId,
} from './aiClipAccessGate'

describe('aiClipAccessGate', () => {
  const testSalt = '0123456789abcdef0123456789abcdef'
  const testSecret = 'senha-teste-unitaria-123'
  const testHashHex = hashAiClipPassword(testSecret, testSalt).toString('hex')

  it('inicia bloqueado por padrão e rejeita senha vazia ou incorreta com aviso de desenvolvimento', () => {
    const gate = createAiClipAccessGate({ salt: testSalt, hashHex: testHashHex })
    expect(gate.getState()).toEqual({ unlocked: false })

    const empty = gate.unlock('')
    expect(empty.unlocked).toBe(false)
    expect(empty.error).toContain('Informe a senha')

    const wrong = gate.unlock('outra-senha')
    expect(wrong.unlocked).toBe(false)
    expect(wrong.error).toContain('em desenvolvimento')
    expect(gate.getState()).toEqual({ unlocked: false })
  })

  it('desbloqueia na sessão com a senha correta e volta a bloquear ao chamar lock()', () => {
    const gate = createAiClipAccessGate({ salt: testSalt, hashHex: testHashHex })

    const ok = gate.unlock(testSecret)
    expect(ok).toEqual({ unlocked: true })
    expect(gate.getState()).toEqual({ unlocked: true })

    expect(gate.lock()).toEqual({ unlocked: false })
    expect(gate.getState()).toEqual({ unlocked: false })
  })

  it('aplica cooldown temporário após 5 tentativas incorretas seguidas e permite tentar depois', () => {
    let clock = 1_000_000
    const gate = createAiClipAccessGate({
      salt: testSalt,
      hashHex: testHashHex,
      maxFailedAttempts: 5,
      cooldownMs: 5_000,
      now: () => clock,
    })

    for (let i = 0; i < 4; i += 1) {
      const attempt = gate.unlock(`errada-${i}`)
      expect(attempt.unlocked).toBe(false)
      expect(attempt.retryAfterSeconds).toBeUndefined()
    }

    const fifth = gate.unlock('errada-4')
    expect(fifth.unlocked).toBe(false)
    expect(fifth.retryAfterSeconds).toBe(5)

    // Mesmo informando a senha correta durante o cooldown, permanece bloqueado.
    clock += 2_000
    const duringCooldown = gate.unlock(testSecret)
    expect(duringCooldown.unlocked).toBe(false)
    expect(duringCooldown.retryAfterSeconds).toBe(3)

    // Após o cooldown expirar, a senha correta libera normalmente.
    clock += 3_100
    expect(gate.unlock(testSecret)).toEqual({ unlocked: true })
    expect(gate.getState()).toEqual({ unlocked: true })
  })

  it('instância padrão começa bloqueada e recusa senhas incorretas', () => {
    aiClipAccessGate.lock()
    expect(aiClipAccessGate.getState()).toEqual({ unlocked: false })
    const res = aiClipAccessGate.unlock('tentativa-invalida')
    expect(res.unlocked).toBe(false)
    expect(res.error).toContain('em desenvolvimento')
    aiClipAccessGate.lock()
  })

  it('libera automaticamente em estação autorizada pelo hash da máquina e mantém liberado mesmo após lock()', async () => {
    const testMachineSalt = 'test-machine-salt'
    const trustedGuid = '11111111-2222-3333-4444-555555555555'
    const trustedHash = hashTrustedMachineId(trustedGuid, testMachineSalt).toString('hex')

    const gate = createAiClipAccessGate({
      salt: testSalt,
      hashHex: testHashHex,
      machineSalt: testMachineSalt,
      trustedMachineHashesHex: [trustedHash],
      resolveMachineId: async () => trustedGuid.toUpperCase(),
    })

    expect(await gate.resolveState()).toEqual({ unlocked: true })
    expect(gate.getState()).toEqual({ unlocked: true })
    // Login/logout na estação autorizada não volta a pedir senha.
    expect(gate.lock()).toEqual({ unlocked: true })
  })

  it('mantém bloqueado em outra máquina ou quando forceLock está ativo', async () => {
    const testMachineSalt = 'test-machine-salt'
    const trustedHash = hashTrustedMachineId('11111111-2222-3333-4444-555555555555', testMachineSalt).toString('hex')

    const otherPcGate = createAiClipAccessGate({
      salt: testSalt,
      hashHex: testHashHex,
      machineSalt: testMachineSalt,
      trustedMachineHashesHex: [trustedHash],
      resolveMachineId: async () => '99999999-8888-7777-6666-555555555555',
    })
    expect(await otherPcGate.resolveState()).toEqual({ unlocked: false })

    const forcedLockGate = createAiClipAccessGate({
      salt: testSalt,
      hashHex: testHashHex,
      machineSalt: testMachineSalt,
      trustedMachineHashesHex: [trustedHash],
      resolveMachineId: async () => '11111111-2222-3333-4444-555555555555',
      forceLock: true,
    })
    expect(await forcedLockGate.resolveState()).toEqual({ unlocked: false })
  })
})
