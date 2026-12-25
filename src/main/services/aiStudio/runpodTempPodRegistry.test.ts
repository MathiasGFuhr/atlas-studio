import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'
import type { RunpodV2Pod } from '../comfy/runpod/RunpodClientV2'

let activeDb: AppDatabase | null = null

let diskError: Error | null = null

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => {
    if (diskError) throw diskError
  },
}))

import { RunpodTempPodRegistry, type RunpodTempPodClient } from './RunpodTempPodRegistry'

/** RunPod simulado: Pods em memória, terminate marca TERMINATED. */
function fakeRunpod(initial: RunpodV2Pod[]) {
  const pods = new Map(initial.map((p) => [p.id, { ...p }]))
  const terminated: string[] = []
  const client: RunpodTempPodClient = {
    async getPod(id) {
      const p = pods.get(id)
      if (!p) throw new Error('404 pod not found')
      return p
    },
    async listPods() {
      return [...pods.values()]
    },
    async terminatePod(id) {
      terminated.push(id)
      const p = pods.get(id)
      if (p) p.status = 'TERMINATED'
      return p
    },
  }
  return { client, pods, terminated }
}

const TEMP = 'atlas-pilot-temp-ltx25-'

describe('Registro persistente de Pods temporários (proteção contra órfãos)', () => {
  let nowMs = Date.parse('2026-11-30T12:00:00Z')
  let registry: RunpodTempPodRegistry

  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    nowMs = Date.parse('2026-11-30T12:00:00Z')
    registry = new RunpodTempPodRegistry(() => nowMs)
  })
  afterEach(() => {
    diskError = null
    activeDb = null
  })

  const base = { ownerUserId: 'u1', projectId: 'p1', runId: 'r1', batchRequestId: 'b1', maxLifetimeMinutes: 180 }

  it('na abertura do Atlas encerra o Pod órfão registrado e nunca toca em Pods manuais ou sem registro', async () => {
    registry.recordCreating({ ...base, podName: `${TEMP}V01-ab12` })
    registry.markRunning(`${TEMP}V01-ab12`, { podId: 'pod-orphan', gpuType: 'RTX PRO 4500', costPerHr: 0.64 })
    const rp = fakeRunpod([
      { id: 'pod-orphan', name: `${TEMP}V01-ab12`, status: 'RUNNING' } as RunpodV2Pod,
      { id: 'pod-manual', name: 'meu-pod-comfy-manual', status: 'RUNNING' } as RunpodV2Pod,
      // Mesmo prefixo, mas sem registro neste perfil: propriedade não comprovada.
      { id: 'pod-unrecorded', name: `${TEMP}V09-ffff`, status: 'RUNNING' } as RunpodV2Pod,
    ])

    const res = await registry.recoverOrphans({ client: rp.client, reason: 'boot', verifyDelayMs: 1 })

    expect(rp.terminated).toEqual(['pod-orphan'])
    expect(res).toEqual([{ podName: `${TEMP}V01-ab12`, podId: 'pod-orphan', outcome: 'orphan_terminated' }])
    expect(registry.get(`${TEMP}V01-ab12`)?.state).toBe('orphan_terminated')
    expect(rp.pods.get('pod-manual')?.status).toBe('RUNNING')
    expect(rp.pods.get('pod-unrecorded')?.status).toBe('RUNNING')
  })

  it('recupera o Pod quando o Atlas caiu entre a criação remota e o recebimento do ID (busca pelo nome único)', async () => {
    registry.recordCreating({ ...base, podName: `${TEMP}V02-cd34` })
    const rp = fakeRunpod([{ id: 'pod-created-no-id', name: `${TEMP}V02-cd34`, status: 'RUNNING' } as RunpodV2Pod])

    await registry.recoverOrphans({ client: rp.client, reason: 'boot', verifyDelayMs: 1 })

    expect(rp.terminated).toEqual(['pod-created-no-id'])
    const rec = registry.get(`${TEMP}V02-cd34`)
    expect(rec?.podId).toBe('pod-created-no-id')
    expect(rec?.state).toBe('orphan_terminated')
  })

  it('disco falhou ao gravar a intenção: recusa a contratação e não deixa registro aberto', () => {
    diskError = new Error('ENOSPC: disco cheio')
    expect(() => registry.recordCreating({ ...base, podName: `${TEMP}V04-gh78` })).toThrow(/LOCAL_PERSIST_FAILED/)
    expect(registry.get(`${TEMP}V04-gh78`)?.state).toBe('never_created')
    expect(registry.listOpen()).toEqual([])
  })

  it('disco falhou ao repetir um nome já registrado: preserva o registro anterior, que pode ter Pod real', () => {
    registry.recordCreating({ ...base, podName: `${TEMP}V05-ij90` })
    diskError = new Error('ENOSPC: disco cheio')
    expect(() => registry.recordCreating({ ...base, podName: `${TEMP}V05-ij90` })).toThrow(/LOCAL_PERSIST_FAILED/)
    expect(registry.get(`${TEMP}V05-ij90`)?.state).toBe('creating')
  })

  it('criação que nunca chegou à RunPod é encerrada no registro sem chamar terminate', async () => {
    registry.recordCreating({ ...base, podName: `${TEMP}V03-ef56` })
    const rp = fakeRunpod([])
    const res = await registry.recoverOrphans({ client: rp.client, reason: 'boot', verifyDelayMs: 1 })
    expect(rp.terminated).toEqual([])
    expect(res[0]?.outcome).toBe('already_gone')
    expect(registry.get(`${TEMP}V03-ef56`)?.state).toBe('never_created')
    expect(registry.listOpen()).toEqual([])
  })

  it('nome remoto diferente do registrado ou nome duplicado: não encerra (propriedade não comprovada)', async () => {
    registry.recordCreating({ ...base, podName: `${TEMP}V04-aaaa` })
    registry.markRunning(`${TEMP}V04-aaaa`, { podId: 'pod-renamed' })
    registry.recordCreating({ ...base, podName: `${TEMP}V05-bbbb` })
    const rp = fakeRunpod([
      { id: 'pod-renamed', name: 'renomeado-pelo-usuario', status: 'RUNNING' } as RunpodV2Pod,
      { id: 'dup-1', name: `${TEMP}V05-bbbb`, status: 'RUNNING' } as RunpodV2Pod,
      { id: 'dup-2', name: `${TEMP}V05-bbbb`, status: 'RUNNING' } as RunpodV2Pod,
    ])
    const res = await registry.recoverOrphans({ client: rp.client, reason: 'boot', verifyDelayMs: 1 })
    expect(rp.terminated).toEqual([])
    expect(res.map((r) => r.outcome).sort()).toEqual(['skipped_ambiguous_name', 'skipped_name_mismatch'])
  })

  it('verificação periódica: só encerra Pod com prazo vencido e nunca o Pod em uso por um lote ativo', async () => {
    registry.recordCreating({ ...base, podName: `${TEMP}V06-0001` })
    registry.markRunning(`${TEMP}V06-0001`, { podId: 'pod-active' })
    registry.recordCreating({ ...base, podName: `${TEMP}V07-0002` })
    registry.markRunning(`${TEMP}V07-0002`, { podId: 'pod-abandoned' })
    const rp = fakeRunpod([
      { id: 'pod-active', name: `${TEMP}V06-0001`, status: 'RUNNING' } as RunpodV2Pod,
      { id: 'pod-abandoned', name: `${TEMP}V07-0002`, status: 'RUNNING' } as RunpodV2Pod,
    ])

    // Dentro do prazo: nada é encerrado.
    nowMs += 60 * 60_000
    await registry.recoverOrphans({ client: rp.client, reason: 'expired', verifyDelayMs: 1 })
    expect(rp.terminated).toEqual([])

    // Prazo vencido: o abandonado é encerrado; o que está em uso pelo lote ativo é preservado.
    nowMs += 3 * 60 * 60_000
    await registry.recoverOrphans({
      client: rp.client,
      reason: 'expired',
      isPodInUse: (id) => id === 'pod-active',
      verifyDelayMs: 1,
    })
    expect(rp.terminated).toEqual(['pod-abandoned'])
    expect(registry.get(`${TEMP}V06-0001`)?.state).toBe('running')
  })

  it('heartbeat registra cenas e custo estimado; encerramento verificado fecha o registro', () => {
    registry.recordCreating({ ...base, podName: `${TEMP}V08-0003`, costPerHr: 0.8 })
    registry.markRunning(`${TEMP}V08-0003`, { podId: 'pod-batch' })
    nowMs += 30 * 60_000
    registry.heartbeat('pod-batch', 'req-scene-1')
    registry.heartbeat('pod-batch', 'req-scene-2')
    const mid = registry.getByPodId('pod-batch')!
    expect(mid.jobs).toEqual(['req-scene-1', 'req-scene-2'])
    expect(mid.estimatedUsd).toBeCloseTo(0.4, 3)
    registry.markFinished('pod-batch', { verified: true, detail: 'ok' })
    expect(registry.getByPodId('pod-batch')?.state).toBe('terminated')
    expect(registry.listOpen()).toEqual([])
  })

  it('recusa registrar nome fora do prefixo temporário do Atlas', () => {
    expect(() => registry.recordCreating({ ...base, podName: 'pod-qualquer' })).toThrow(/inválido/)
  })

  it('extendLifetimeForReuse renova expires_at respeitando teto absoluto e registra o próximo lote da fila multiprojeto', () => {
    registry.recordCreating({ ...base, podName: `${TEMP}MP-0001`, costPerHr: 0.64, maxLifetimeMinutes: 180 })
    registry.markRunning(`${TEMP}MP-0001`, { podId: 'pod-mp-1' })
    const initial = registry.getByPodId('pod-mp-1')!
    const createdMs = Date.parse(initial.createdAt)
    nowMs += 150 * 60_000
    const extended = registry.extendLifetimeForReuse('pod-mp-1', {
      nextBatchRequestId: 'batch-proj-2',
      extraMinutes: 120,
      maxTotalLifetimeMinutes: 360,
    })!
    expect(extended.jobs).toContain('batch-proj-2')
    expect(Date.parse(extended.expiresAt)).toBe(createdMs + 270 * 60_000)

    // Mesmo tentando estender além de 360 min, o teto absoluto de proteção contra órfãos é respeitado
    nowMs += 200 * 60_000
    const capped = registry.extendLifetimeForReuse('pod-mp-1', {
      nextBatchRequestId: 'batch-proj-3',
      extraMinutes: 200,
      maxTotalLifetimeMinutes: 360,
    })!
    expect(capped.jobs).toEqual(['batch-proj-2', 'batch-proj-3'])
    expect(Date.parse(capped.expiresAt)).toBe(createdMs + 360 * 60_000)
  })
})
