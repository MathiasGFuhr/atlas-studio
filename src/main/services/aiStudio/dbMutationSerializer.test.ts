import { afterEach, describe, expect, it, vi } from 'vitest'

const disk = vi.hoisted(() => ({ full: false }))

vi.mock('../../db/database', () => ({
  flushDatabasePersist: () => {
    if (disk.full) throw new Error('ENOSPC: no space left on device')
  },
  requestDatabasePersistSoon: () => true,
}))

import { withSerializedDbMutation } from './dbMutationSerializer'

describe('withSerializedDbMutation — gravação exigida antes de gasto externo', () => {
  afterEach(() => {
    disk.full = false
  })

  it("'required' rejeita quando o disco falha, desfaz a mudança e não trava a fila", async () => {
    let reserved = false
    disk.full = true
    await expect(
      withSerializedDbMutation(() => { reserved = true }, {
        flush: 'required',
        onFlushFailed: () => { reserved = false },
      }),
    ).rejects.toThrow('ENOSPC')
    expect(reserved).toBe(false)

    disk.full = false
    await expect(withSerializedDbMutation(() => 'seguinte', { flush: 'required' })).resolves.toBe('seguinte')
  })

  it("'immediate' não rejeita: depois do aceite remoto a falha de disco não pode virar falha do job", async () => {
    disk.full = true
    await expect(withSerializedDbMutation(() => 'job-remoto-1', { flush: 'immediate' })).resolves.toBe('job-remoto-1')
  })
})
