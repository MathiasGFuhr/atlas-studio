import { describe, expect, it, vi } from 'vitest'
import { FlowAssetDownloadQueue, type FlowDownloadQueueEntry } from './FlowAssetDownloadQueue'

function entry(id: string, projectId = 'p1', quality: FlowDownloadQueueEntry['quality'] = '4k'): FlowDownloadQueueEntry {
  return { key: projectId + ':' + id, projectId, assetId: id, sceneNumber: Number(id), kind: 'image', quality,
    approvePending: false, bulkImage4k: false, request: { assetIds: [id], imageQuality: quality, videoQuality: 'saved' } }
}

describe('Fila de downloads de mídia Flow', () => {
  it('aceita imediatamente, mantém uma raia e deduplica solicitações iguais', async () => {
    let release!: (path: string) => void
    const execute = vi.fn((item: FlowDownloadQueueEntry) => item.assetId === '1' ? new Promise<string>(resolve => { release = resolve }) : Promise.resolve('/2.png'))
    const queue = new FlowAssetDownloadQueue(execute)
    expect(queue.enqueue([entry('1')])).toEqual({ queued: 1, alreadyQueued: 0 })
    expect(execute).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(queue.list('p1')[0]?.status).toBe('running'))
    expect(queue.enqueue([entry('1'), entry('2')])).toEqual({ queued: 1, alreadyQueued: 1 })
    expect(queue.list('p1').map(x => x.status)).toEqual(['queued', 'running'])
    expect(execute).toHaveBeenCalledTimes(1)
    release('/1.png')
    await vi.waitFor(() => expect(queue.list('p1').every(x => x.status === 'completed')).toBe(true))
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('isola projetos e continua os demais downloads após falha', async () => {
    const queue = new FlowAssetDownloadQueue(async item => {
      if (item.projectId === 'p1') throw new Error('4K não disponível')
      return '/out.png'
    })
    queue.enqueue([entry('1'), entry('1', 'p2')])
    await vi.waitFor(() => expect(queue.list('p2')[0]?.status).toBe('completed'))
    expect(queue.list('p1')[0]).toMatchObject({ status: 'failed', error: '4K não disponível' })
    expect(queue.list('p2')).toHaveLength(1)
  })

  it('baixa somente restantes e ignora destino já na fila mesmo com qualidade ou versão diferente', async () => {
    const queue = new FlowAssetDownloadQueue(async () => '/out.png')
    const active = entry('1', 'p1', '2k')
    expect(queue.enqueue([active])).toEqual({ queued: 1, alreadyQueued: 0 })
    expect(queue.enqueue([{ ...entry('1'), assetId: 'new-version', remainingImagesOnly: true },
      { ...entry('2'), remainingImagesOnly: true }])).toEqual({ queued: 1, alreadyQueued: 1 })
    await vi.waitFor(() => expect(queue.list('p1').every(x => x.status === 'completed')).toBe(true))
    expect(queue.list('p1')).toHaveLength(2)
  })

  it('não confunde um pedido de 2K com outro de 4K no mesmo destino', async () => {
    const queue = new FlowAssetDownloadQueue(async () => '/out.png')
    expect(queue.enqueue([entry('1', 'p1', '2k'), entry('1', 'p1', '4k')])).toEqual({ queued: 2, alreadyQueued: 0 })
    await vi.waitFor(() => expect(queue.list('p1').every(x => x.status === 'completed')).toBe(true))
    expect(queue.list('p1').map(x => x.quality)).toEqual(['4k', '2k'])
  })
})
