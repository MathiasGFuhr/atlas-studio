import { randomUUID } from 'node:crypto'
import type { FlowDownloadTask, FlowDownloadEnqueueResult, FlowProjectDownloadRequest } from '../../../../shared/flowAssetDownload'

export type FlowDownloadQueueEntry = {
  key: string
  projectId: string
  assetId: string
  sceneNumber: number
  kind: FlowDownloadTask['kind']
  quality: FlowDownloadTask['quality']
  request: FlowProjectDownloadRequest
  approvePending: boolean
  bulkImage4k: boolean
  remainingImagesOnly?: boolean
}
type InternalTask = { entry: FlowDownloadQueueEntry; task: FlowDownloadTask }

/** Uma raia global de downloads: o FlowPilot controla o navegador compartilhado.
 * A aceitação não aguarda o upscale; erros individuais nunca descartam o restante do lote. */
export class FlowAssetDownloadQueue {
  private tasks: InternalTask[] = []
  private draining = false

  constructor(private readonly execute: (entry: FlowDownloadQueueEntry) => Promise<string>) {}

  enqueue(entries: FlowDownloadQueueEntry[]): FlowDownloadEnqueueResult {
    let queued = 0
    let alreadyQueued = 0
    // O mesmo destino pode receber depois uma qualidade diferente, em série; não
    // declare que um pedido de 4K já foi atendido por um download de 2K.
    const identity = (entry: FlowDownloadQueueEntry) => JSON.stringify([entry.key, entry.assetId, entry.quality])
    const busy = new Set(this.tasks.filter(({ task }) => task.status === 'queued' || task.status === 'running').map(({ entry }) => identity(entry)))
    const busyDestinations = new Set(this.tasks.filter(({ task }) => task.status === 'queued' || task.status === 'running').map(({ entry }) => entry.key))
    for (const entry of entries) {
      const key = identity(entry)
      if (busy.has(key) || (entry.remainingImagesOnly && busyDestinations.has(entry.key))) { alreadyQueued++; continue }
      busy.add(key)
      busyDestinations.add(entry.key)
      const { projectId, assetId, sceneNumber, kind, quality } = entry
      this.tasks.push({ entry, task: { id: randomUUID(), projectId, assetId, sceneNumber, kind, quality, status: 'queued', filePath: null, error: null } })
      queued++
    }
    if (queued && !this.draining) {
      this.draining = true
      // Entrega o ack de enfileiramento antes de iniciar leitura de disco ou IPC do provedor.
      setTimeout(() => { void this.drain() }, 0)
    }
    return { queued, alreadyQueued }
  }

  list(projectId: string): FlowDownloadTask[] {
    return this.tasks.filter(({ task }) => task.projectId === projectId).map(({ task }) => ({ ...task })).reverse()
  }

  private async drain(): Promise<void> {
    try {
      let next: InternalTask | undefined
      while ((next = this.tasks.find(({ task }) => task.status === 'queued'))) {
        next.task.status = 'running'
        try {
          next.task.filePath = await this.execute(next.entry)
          next.task.status = 'completed'
        } catch (error) {
          next.task.error = error instanceof Error ? error.message : String(error)
          next.task.status = 'failed'
        }
      }
    } finally {
      this.draining = false
      // Mantém todas as tarefas ativas e um histórico recente, sem crescimento ilimitado.
      const terminal = this.tasks.filter(({ task }) => task.status === 'completed' || task.status === 'failed')
      const discard = new Set(terminal.slice(0, Math.max(0, terminal.length - 1000)))
      this.tasks = this.tasks.filter(task => !discard.has(task))
    }
  }
}
