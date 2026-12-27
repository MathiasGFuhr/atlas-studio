import { describe, expect, it, vi } from 'vitest'
import { MANUAL_POD_GRACE_MS, ManualPodCleanup, type ManualPodCleanupEntry } from './ManualPodCleanup'
import { RunpodApiError } from './RunpodClientV2'

function setup(overrides: Partial<ConstructorParameters<typeof ManualPodCleanup>[0]> = {}) {
  let entries: ManualPodCleanupEntry[] = []
  let now = 1_000_000
  const messages: Array<string | null> = []
  const pods = new Set(['pod1'])
  const getPod = vi.fn(async (id: string) => {
    if (!pods.has(id)) throw new RunpodApiError('A API do RunPod respondeu 404', 404)
    return { id, name: id, status: 'RUNNING' } as never
  })
  const terminatePod = vi.fn(async (id: string) => { pods.delete(id); return null as never })
  const onDeleted = vi.fn()
  const deps = {
    getApiKey: () => 'chave', createClient: () => ({ getPod, terminatePod }),
    isPodInUse: () => false, isComfyReachable: async () => false,
    read: () => entries, write: (next: ManualPodCleanupEntry[]) => { entries = next },
    notify: (_: ManualPodCleanupEntry, message: string | null) => { messages.push(message) },
    onDeleted, log: () => {}, now: () => now, verify: { attempts: 2, delayMs: 0 }, ...overrides,
  }
  const service = new ManualPodCleanup(deps)
  return {
    service, pods, messages, getPod, terminatePod, onDeleted,
    entries: () => entries, advance: (ms: number) => { now += ms },
    schedule: () => service.schedule({ podId: 'pod1', batchId: 'lote', baseUrl: 'https://pod1-8188.proxy.runpod.net' }),
  }
}

describe('ManualPodCleanup', () => {
  it('agenda o encerramento para 1 minuto depois do fim do lote', () => {
    const t = setup(); t.schedule()
    expect(t.entries()[0].dueAt - t.entries()[0].createdAt).toBe(60_000)
    expect(t.messages.at(-1)).toBe('GPU: clipe concluído. O Pod será desligado e apagado em 1 minuto.')
    t.service.stop()
  })

  it('espera a folga e depois apaga o Pod com confirmação', async () => {
    const t = setup(); t.schedule()
    await t.service.sweep()
    expect(t.terminatePod).not.toHaveBeenCalled()
    t.advance(MANUAL_POD_GRACE_MS)
    await t.service.sweep()
    expect(t.terminatePod).toHaveBeenCalledWith('pod1')
    expect(t.pods.size).toBe(0)
    expect(t.onDeleted).toHaveBeenCalledOnce()
    expect(t.entries()).toEqual([])
    expect(t.messages.at(-1)).toBe('GPU desligada e apagada na RunPod.')
    t.service.stop()
  })

  it('não apaga quando outro lote já usa o Pod', async () => {
    const t = setup({ isPodInUse: () => true }); t.schedule(); t.advance(MANUAL_POD_GRACE_MS)
    await t.service.sweep()
    expect(t.terminatePod).not.toHaveBeenCalled()
    expect(t.entries()).toEqual([])
  })

  it('não diz que apagou quando a chave é de outra conta e o ComfyUI ainda responde', async () => {
    const t = setup({ isComfyReachable: async () => true }); t.pods.clear(); t.schedule(); t.advance(MANUAL_POD_GRACE_MS)
    await t.service.sweep()
    expect(t.onDeleted).not.toHaveBeenCalled()
    expect(t.entries()).toHaveLength(1)
    expect(t.messages.at(-1)).toContain('outra conta')
    t.service.stop()
  })

  it('insiste até a RunPod confirmar', async () => {
    const t = setup(); t.terminatePod.mockImplementationOnce(async () => null as never)
    t.schedule(); t.advance(MANUAL_POD_GRACE_MS)
    await t.service.sweep()
    expect(t.onDeleted).not.toHaveBeenCalled()
    expect(t.entries()[0]!.attempts).toBe(1)
    t.advance(10 * 60_000)
    await t.service.sweep()
    expect(t.onDeleted).toHaveBeenCalledOnce()
  })

  it('Atlas reaberto depois de 12 h sem rede não desiste do Pod: apaga quando a rede volta', async () => {
    const t = setup(); t.schedule()
    t.advance(13 * 60 * 60_000)
    t.getPod.mockRejectedValueOnce(new Error('fetch failed'))
    await t.service.sweep()
    expect(t.pods.size).toBe(1)
    expect(t.entries()).toHaveLength(1)
    t.advance(10 * 60_000)
    await t.service.sweep()
    expect(t.pods.size).toBe(0)
    expect(t.onDeleted).toHaveBeenCalledOnce()
    expect(t.entries()).toEqual([])
    t.service.stop()
  })

  it('avisa que falta a chave e continua pendente', async () => {
    const t = setup({ getApiKey: () => '' }); t.schedule(); t.advance(MANUAL_POD_GRACE_MS)
    await t.service.sweep()
    expect(t.messages.at(-1)).toContain('Salve a chave')
    expect(t.entries()).toHaveLength(1)
    t.service.stop()
  })
})
