import {
  resolveVideoSceneReferences,
  flowSurfaceScenes,
  validateSceneBeforeSubmit,
  type FlowProjectImageItem,
  type FlowProviderCapabilities,
  type FlowVideoBatch,
} from '@shared/flowVideo'

export type FlowGenerationRequest =
  | { kind: 'start'; onlySceneIds?: string[]; bulk?: boolean }
  | { kind: 'regenerate'; sceneId: string; target: 'auto' | 'image' | 'video' }

type GenerationApi = {
  startBatch(input: { batchId: string; onlySceneIds?: string[]; confirmedPaidRun: boolean; bulk?: boolean }): Promise<FlowVideoBatch>
  regenerateScene(input: { sceneId: string; target: 'auto' | 'image' | 'video'; confirmedPaidRun: boolean }): Promise<FlowVideoBatch | null>
}

/** Seleciona todas as cenas elegíveis da aba, inclusive as fora do filtro ou da paginação. */
export function getFlowBulkSceneIds(batch: FlowVideoBatch | null, surfaceTab: 'images' | 'videos'): string[] {
  return flowSurfaceScenes(batch?.scenes ?? [], surfaceTab)
    .filter(scene => ['draft', 'paused', 'failed', 'cancelled'].includes(scene.status)
      && !scene.jobs.some(job => job.reconciliationRequired))
    .map(scene => scene.id)
}

/** Retorna somente impedimentos reais. O clique em Gerar é a autorização da execução. */
export function getFlowGenerationBlocker(
  batch: FlowVideoBatch,
  caps: FlowProviderCapabilities,
  projectImages: FlowProjectImageItem[],
  request: FlowGenerationRequest,
): string | null {
  if (!caps.connected) return caps.error || 'Conecte o provedor do Atlas Flow antes de gerar.'
  if (!caps.isMock && !caps.authenticated) return caps.authHint || 'Faça login no Google Flow.'
  if (caps.requiresFlowProjectSelection) {
    const mode = batch.flowProjectMode ?? 'unspecified'
    if (mode === 'automatic_review') return 'Confirme o projeto existente no Google Flow para evitar duplicação.'
    if ((mode === 'unspecified' && !['flowpilot', 'atlas_flow'].includes(caps.providerId)) || (mode === 'existing' && !batch.flowProjectId?.trim())) {
      return 'Selecione o destino no Google Flow em Configurações → Destino no Google Flow.'
    }
  }
  const targetIds = request.kind === 'regenerate'
    ? new Set([request.sceneId])
    : request.onlySceneIds ? new Set(request.onlySceneIds) : null
  const scenes = batch.scenes.filter((scene) => {
    if (targetIds && !targetIds.has(scene.id)) return false
    return request.kind === 'regenerate' || ['draft', 'paused', 'failed', 'cancelled'].includes(scene.status)
  })
  if (!scenes.length) return 'Nenhuma cena pendente ou pronta para iniciar neste lote.'

  const approvedImagesById = new Map(projectImages.map((item) => [item.id, item]))
  for (const scene of scenes) {
    const scoped = resolveVideoSceneReferences({
      projectImages,
      batchOverride: batch.batchRefOverrides,
      scene,
    })
    const issue = validateSceneBeforeSubmit({
      scene,
      effectiveRefs: scoped.effective,
      approvedImagesById,
      capabilities: caps,
    }).find((entry) => entry.severity === 'error')
    if (issue) {
      const hint = issue.code === 'upload_rights_consent_required' ? ' Use a aba Referências.' : ''
      return `Cena ${String(scene.sceneNumber).padStart(2, '0')}: ${issue.message}${hint}`
    }
  }
  return null
}

/**
 * Serializa somente o aceite IPC do mesmo lote, não as gerações no provedor.
 * Evita cliques duplicados durante o aceite e perda de solicitações de cenas
 * diferentes por causa do lock startingBatches do processo principal.
 */
export class DirectFlowGenerationQueue {
  private readonly tails = new Map<string, Promise<void>>()
  private readonly pending = new Set<string>()

  enqueue(batchId: string, request: FlowGenerationRequest, run: () => Promise<void>): Promise<void> {
    const key = JSON.stringify([batchId, request.kind,
      request.kind === 'regenerate'
        ? [request.sceneId, request.target]
        : [request.onlySceneIds ? [...new Set(request.onlySceneIds)].sort() : null, Boolean(request.bulk)],
    ])
    if (this.pending.has(key)) return Promise.resolve()
    this.pending.add(key)
    const previous = this.tails.get(batchId) ?? Promise.resolve()
    const next = previous.then(run).finally(() => this.pending.delete(key))
    const tail = next.catch(() => undefined)
    this.tails.set(batchId, tail)
    void tail.then(() => {
      if (this.tails.get(batchId) === tail) this.tails.delete(batchId)
    })
    return next
  }
}

/** Só é chamado a partir de uma ação explícita do usuário nos controles de geração. */
export function executeDirectFlowGeneration(
  api: GenerationApi,
  batchId: string,
  request: FlowGenerationRequest,
  caps: Pick<FlowProviderCapabilities, 'isMock'>,
): Promise<FlowVideoBatch | null> {
  // O backend continua validando conexão, direitos, destino, custo e reconciliação.
  const confirmedPaidRun = !caps.isMock
  return request.kind === 'regenerate'
    ? api.regenerateScene({ sceneId: request.sceneId, target: request.target, confirmedPaidRun })
    : api.startBatch({ batchId, onlySceneIds: request.onlySceneIds, confirmedPaidRun, ...(request.bulk ? { bulk: true } : {}) })
}
