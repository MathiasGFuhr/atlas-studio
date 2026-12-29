import { describe, expect, it, vi } from 'vitest'
import type { PreviewAiSendResult } from '../../../shared/atlasPreview/chat'
import { PreviewChatQueue, type PreviewChatJob } from './previewChatQueue'

const result = {} as PreviewAiSendResult
const ask = (text: string, sceneId: string | null) => ({ text, sceneId, playheadSec: 0, provider: 'codex' as const })

function setup() {
  const open = new Map<string, { resolve: () => void; reject: (e: Error) => void }>()
  const send = vi.fn((job: PreviewChatJob) => new Promise<PreviewAiSendResult>((resolve, reject) => {
    open.set(job.text, { resolve: () => resolve(result), reject })
  }))
  const queue = new PreviewChatQueue(send)
  const add = (text: string, sceneId: string | null) => { void queue.add(ask(text, sceneId)).catch(() => undefined) }
  const running = () => queue.getSnapshot().filter((j) => j.status === 'running').map((j) => j.text)
  const settle = async (text: string, error?: string) => {
    if (error) open.get(text)!.reject(new Error(error))
    else open.get(text)!.resolve()
    await new Promise((r) => setTimeout(r, 0))
  }
  return { queue, add, running, settle, send }
}

describe('fila de pedidos à IA do Atlas Preview', () => {
  it('roda 3 pedidos juntos e chama o próximo quando um termina', async () => {
    const { add, running, settle, queue } = setup()
    for (const id of ['a', 'b', 'c', 'd', 'e']) add(id, id)
    expect(running()).toEqual(['a', 'b', 'c'])
    await settle('b')
    expect(running()).toEqual(['a', 'c', 'd'])
    expect(queue.getSnapshot().map((j) => j.text)).toEqual(['a', 'c', 'd', 'e'])
  })

  it('pedidos da mesma cena seguem a ordem, sem segurar as outras', async () => {
    const { add, running, settle } = setup()
    add('a1', 'a'); add('a2', 'a'); add('b', 'b')
    expect(running()).toEqual(['a1', 'b'])
    await settle('a1')
    expect(running()).toEqual(['a2', 'b'])
  })

  it('pedido do clipe inteiro roda sozinho e não é ultrapassado', async () => {
    const { add, running, settle } = setup()
    add('a', 'a'); add('clipe', null); add('b', 'b')
    expect(running()).toEqual(['a'])
    await settle('a')
    expect(running()).toEqual(['clipe'])
    await settle('clipe')
    expect(running()).toEqual(['b'])
  })

  it('falha fica guardada com o texto, não trava a fila e pode ser repetida', async () => {
    const { queue, add, running, settle, send } = setup()
    add('a', 'a'); add('a2', 'a')
    await settle('a', 'sem internet')
    expect(running()).toEqual(['a2'])
    const failed = queue.getSnapshot().find((j) => j.status === 'failed')!
    expect(failed).toMatchObject({ text: 'a', sceneId: 'a', error: 'sem internet' })
    await settle('a2')
    queue.retry(failed.id)
    expect(running()).toEqual(['a'])
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('tira da fila só o que ainda não começou', async () => {
    const { queue, add } = setup()
    add('a', 'a'); add('a2', 'a')
    for (const job of queue.getSnapshot()) queue.remove(job.id)
    expect(queue.getSnapshot().map((j) => j.text)).toEqual(['a'])
  })

  it('continua depois que a tela fecha e avisa quem estiver ouvindo', async () => {
    const { queue, add, running, settle } = setup()
    const heard = vi.fn(), stop = queue.onSettled(heard)
    for (const id of ['a', 'b', 'c', 'd']) add(id, id)
    await settle('a')
    expect(heard).toHaveBeenCalledTimes(1)
    stop()
    await settle('b')
    expect(heard).toHaveBeenCalledTimes(1)
    expect(running()).toEqual(['c', 'd'])
  })

  it('trocar a IA atualiza pedidos na fila e permite tentar de novo com o novo provedor', async () => {
    const { queue, add, settle, send } = setup()
    add('cena-1', 'a'); add('cena-2', 'a')
    await settle('cena-1', 'Claude usage limit')
    const failed = queue.getSnapshot().find((j) => j.status === 'failed')!
    add('cena-3', 'a')
    queue.retargetWaiting('antigravity')
    expect(queue.getSnapshot().find((j) => j.text === 'cena-3')?.provider).toBe('antigravity')
    await settle('cena-2')
    expect(send.mock.calls.at(-1)?.[0]).toMatchObject({ text: 'cena-3', provider: 'antigravity' })
    await settle('cena-3')
    queue.retry(failed.id, 'antigravity')
    expect(send.mock.calls.at(-1)?.[0]).toMatchObject({ text: 'cena-1', provider: 'antigravity' })
  })

  it('pedidos de referências diferentes do Visual rodam em paralelo e a mesma referência segue em ordem', async () => {
    const { queue, running, settle } = setup()
    void queue.add({ text: 'r1', sceneId: null, referenceKey: 'singer', surface: 'visual', playheadSec: 0, provider: 'codex' }).catch(() => undefined)
    void queue.add({ text: 'r2', sceneId: null, referenceKey: 'singer', surface: 'visual', playheadSec: 0, provider: 'codex' }).catch(() => undefined)
    void queue.add({ text: 'r3', sceneId: null, referenceKey: 'stage', surface: 'visual', playheadSec: 0, provider: 'codex' }).catch(() => undefined)
    expect(running()).toEqual(['r1', 'r3'])
    await settle('r1')
    expect(running()).toEqual(['r2', 'r3'])
  })
})
