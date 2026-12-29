import type { PreviewAiProvider, PreviewAiSendResult } from '../../../shared/atlasPreview/chat'
import { formatPreviewError } from '../../../shared/atlasPreview/contracts'
import type { VoiceAudioMeta } from '../../../shared/voice/voiceInput'

export interface PreviewChatRequest {
  text: string
  /** null: pedido sobre o clipe inteiro ou todo o visual. */
  sceneId: string | null
  /** Chave da referência selecionada no Visual, quando houver. */
  referenceKey?: string | null
  surface?: 'visual' | 'scenes'
  playheadSec: number
  provider: PreviewAiProvider
  voiceAudio?: VoiceAudioMeta
}
export interface PreviewChatJob extends PreviewChatRequest {
  id: string
  status: 'waiting' | 'running' | 'failed'
  error?: string
}
type Waiter = { resolve: (result: PreviewAiSendResult) => void; reject: (error: unknown) => void }
type SettledListener = (job: PreviewChatJob, result: PreviewAiSendResult | null) => void

export const MAX_PARALLEL_REQUESTS = 3
const targetKey = (job: PreviewChatJob) => job.sceneId ? `scene:${job.sceneId}` : job.referenceKey ? `ref:${job.referenceKey}` : null
/** O clipe inteiro ou todo o visual pode mexer em qualquer item, então disputa com todos. */
const overlaps = (a: PreviewChatJob, b: PreviewChatJob) => {
  const ka = targetKey(a), kb = targetKey(b)
  return !ka || !kb || ka === kb
}

function startable(jobs: readonly PreviewChatJob[]): PreviewChatJob[] {
  const ahead = jobs.filter((j) => j.status === 'running')
  let free = MAX_PARALLEL_REQUESTS - ahead.length
  const next: PreviewChatJob[] = []
  for (const job of jobs) {
    if (free <= 0) break
    if (job.status !== 'waiting') continue
    if (!ahead.some((other) => overlaps(other, job))) { next.push(job); free -= 1 }
    // Quem espera também conta: um pedido novo não passa na frente de um antigo da mesma cena.
    ahead.push(job)
  }
  return next
}

/** Pedidos à IA de uma montagem. Vive fora da tela: sair do Atlas Preview não perde a fila. */
export class PreviewChatQueue {
  private jobs: readonly PreviewChatJob[] = []
  private readonly views = new Set<() => void>()
  private readonly settled = new Set<SettledListener>()
  private readonly waiters = new Map<string, Waiter>()

  constructor(private readonly send: (job: PreviewChatJob) => Promise<PreviewAiSendResult>) {}

  getSnapshot = (): readonly PreviewChatJob[] => this.jobs
  subscribe = (view: () => void): (() => void) => {
    this.views.add(view)
    return () => { this.views.delete(view) }
  }
  onSettled(listener: SettledListener): () => void {
    this.settled.add(listener)
    return () => { this.settled.delete(listener) }
  }

  add(request: PreviewChatRequest): Promise<PreviewAiSendResult> {
    const job: PreviewChatJob = { ...request, id: crypto.randomUUID(), status: 'waiting' }
    const answer = new Promise<PreviewAiSendResult>((resolve, reject) => { this.waiters.set(job.id, { resolve, reject }) })
    this.update([...this.jobs, job])
    return answer
  }

  retry(id: string, provider?: PreviewAiProvider): void {
    const job = this.jobs.find((j) => j.id === id && j.status === 'failed')
    if (job) this.update([...this.jobs.filter((j) => j !== job), { ...job, ...(provider ? { provider } : {}), status: 'waiting', error: undefined }])
  }

  /** Pedidos ainda na fila acompanham a troca de IA antes de começarem. */
  retargetWaiting(provider: PreviewAiProvider): void {
    if (!this.jobs.some((j) => j.status === 'waiting' && j.provider !== provider)) return
    this.jobs = this.jobs.map((j) => (j.status === 'waiting' ? { ...j, provider } : j))
    for (const view of this.views) view()
  }

  /** Um pedido que já está com a IA não pode ser desfeito por aqui. */
  remove(id: string): PreviewChatJob | undefined {
    const job = this.jobs.find((j) => j.id === id && j.status !== 'running')
    if (!job) return undefined
    this.waiters.get(id)?.reject(new Error('Pedido retirado da fila.'))
    this.waiters.delete(id)
    this.update(this.jobs.filter((j) => j !== job))
    return job
  }

  private update(jobs: readonly PreviewChatJob[]): void {
    const starting = new Set(startable(jobs).map((j) => j.id))
    this.jobs = jobs.map((j) => (starting.has(j.id) ? { ...j, status: 'running' } : j))
    for (const view of this.views) view()
    for (const job of this.jobs) if (starting.has(job.id)) void this.run(job)
  }

  private async run(job: PreviewChatJob): Promise<void> {
    const waiter = this.waiters.get(job.id)
    this.waiters.delete(job.id)
    try {
      const result = await this.send(job)
      for (const listener of this.settled) listener(job, result)
      this.update(this.jobs.filter((j) => j.id !== job.id))
      waiter?.resolve(result)
    } catch (err) {
      for (const listener of this.settled) listener(job, null)
      this.update(this.jobs.map((j) => (j.id === job.id ? { ...j, status: 'failed', error: formatPreviewError(err) } : j)))
      waiter?.reject(err)
    }
  }
}
