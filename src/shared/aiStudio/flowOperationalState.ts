/**
 * Máquina de estados operacionais canônica da fila global do Google Flow.
 *
 * Fonte única da verdade (main + renderer) para os 16 estados operacionais exigidos:
 * garante que "Gerando no Flow" SOMENTE seja exibido quando houver evidência real de que
 * a geração foi aceita E está efetivamente em processamento pelo provedor (nunca enquanto
 * apenas na fila local, preparando solicitação, criando projeto ou reconectando).
 */

import type { AiStudioIpcAsyncJob, FlowMediaPipelineStage } from './ipcTypes'

export type FlowOperationalStateId =
  | 'waiting_dependencies'
  | 'waiting_queue_slot'
  | 'creating_flow_project'
  | 'preparing_request'
  | 'submitting_to_flow'
  | 'accepted_by_flow'
  | 'generating_in_flow'
  | 'awaiting_result'
  | 'downloading_media'
  | 'inspecting_quality'
  | 'recovering_connection'
  | 'recovering_interrupted_generation'
  | 'completed'
  | 'paused_by_user'
  | 'cancelled_by_user'
  | 'needs_intervention'

export type FlowOperationalTone = 'neutral' | 'active' | 'info' | 'success' | 'warning' | 'danger'

export interface FlowOperationalStateDescriptor {
  state: FlowOperationalStateId
  label: string
  shortLabel: string
  tone: FlowOperationalTone
  pulsing: boolean
  isActive: boolean
  isConfirmedRemoteGeneration: boolean
  isTerminal: boolean
  allowsNumericProgress: boolean
}

export const FLOW_OPERATIONAL_STATE_CATALOG: Record<
  FlowOperationalStateId,
  FlowOperationalStateDescriptor
> = {
  waiting_dependencies: {
    state: 'waiting_dependencies',
    label: 'Aguardando dependências',
    shortLabel: 'Aguardando dependências',
    tone: 'neutral',
    pulsing: false,
    isActive: false,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  waiting_queue_slot: {
    state: 'waiting_queue_slot',
    label: 'Aguardando vaga na fila',
    shortLabel: 'Aguardando vaga na fila',
    tone: 'neutral',
    pulsing: false,
    isActive: true,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  creating_flow_project: {
    state: 'creating_flow_project',
    label: 'Criando projeto no Flow',
    shortLabel: 'Criando projeto no Flow',
    tone: 'info',
    pulsing: true,
    isActive: true,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  preparing_request: {
    state: 'preparing_request',
    label: 'Preparando solicitação',
    shortLabel: 'Preparando solicitação',
    tone: 'info',
    pulsing: true,
    isActive: true,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  submitting_to_flow: {
    state: 'submitting_to_flow',
    label: 'Enviando ao Flow',
    shortLabel: 'Enviando ao Flow',
    tone: 'info',
    pulsing: true,
    isActive: true,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  accepted_by_flow: {
    state: 'accepted_by_flow',
    label: 'Solicitação aceita pelo Flow',
    shortLabel: 'Solicitação aceita pelo Flow',
    tone: 'info',
    pulsing: false,
    isActive: true,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  generating_in_flow: {
    state: 'generating_in_flow',
    label: 'Gerando no Flow',
    shortLabel: 'Gerando no Flow',
    tone: 'active',
    pulsing: true,
    isActive: true,
    isConfirmedRemoteGeneration: true,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  awaiting_result: {
    state: 'awaiting_result',
    label: 'Aguardando resultado',
    shortLabel: 'Aguardando resultado',
    tone: 'active',
    pulsing: true,
    isActive: true,
    isConfirmedRemoteGeneration: true,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  downloading_media: {
    state: 'downloading_media',
    label: 'Baixando mídia',
    shortLabel: 'Baixando mídia',
    tone: 'active',
    pulsing: true,
    isActive: true,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  inspecting_quality: {
    state: 'inspecting_quality',
    label: 'Inspecionando qualidade',
    shortLabel: 'Inspecionando qualidade',
    tone: 'active',
    pulsing: true,
    isActive: true,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  recovering_connection: {
    state: 'recovering_connection',
    label: 'Recuperando conexão',
    shortLabel: 'Recuperando conexão',
    tone: 'warning',
    pulsing: true,
    isActive: true,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  recovering_interrupted_generation: {
    state: 'recovering_interrupted_generation',
    label: 'Recuperando geração interrompida',
    shortLabel: 'Recuperando geração interrompida',
    tone: 'warning',
    pulsing: true,
    isActive: true,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  completed: {
    state: 'completed',
    label: 'Concluído',
    shortLabel: 'Concluído',
    tone: 'success',
    pulsing: false,
    isActive: false,
    isConfirmedRemoteGeneration: false,
    isTerminal: true,
    allowsNumericProgress: false,
  },
  paused_by_user: {
    state: 'paused_by_user',
    label: 'Pausado pelo usuário',
    shortLabel: 'Pausado pelo usuário',
    tone: 'warning',
    pulsing: false,
    isActive: false,
    isConfirmedRemoteGeneration: false,
    isTerminal: false,
    allowsNumericProgress: false,
  },
  cancelled_by_user: {
    state: 'cancelled_by_user',
    label: 'Cancelado pelo usuário',
    shortLabel: 'Cancelado pelo usuário',
    tone: 'neutral',
    pulsing: false,
    isActive: false,
    isConfirmedRemoteGeneration: false,
    isTerminal: true,
    allowsNumericProgress: false,
  },
  needs_intervention: {
    state: 'needs_intervention',
    label: 'Intervenção realmente necessária',
    shortLabel: 'Intervenção realmente necessária',
    tone: 'danger',
    pulsing: false,
    isActive: false,
    isConfirmedRemoteGeneration: false,
    isTerminal: true,
    allowsNumericProgress: false,
  },
}

export function mapCheckpointToFlowPipelineStage(
  checkpoint: string | null | undefined,
  jobStatus?: string | null,
): FlowMediaPipelineStage | null {
  const cp = (checkpoint ?? '').trim().toLowerCase()
  const st = (jobStatus ?? '').trim().toLowerCase()

  if (cp === 'saved_in_atlas') return 'saved_in_atlas'
  if (st === 'downloading' || cp === 'downloading_and_verifying' || cp === 'downloading_media') {
    return 'downloading'
  }
  if (cp === 'completed_in_flow') return 'completed_in_flow'
  if (cp === 'evaluating_quality' || cp === 'inspecting_quality') return 'evaluating_quality'
  if (cp === 'recovering_connection' || cp === 'provider_poll_reconnecting') {
    return 'recovering_connection'
  }
  if (st === 'reconciling' || cp === 'reconciling_provider_job' || cp === 'recovering_interrupted_generation') {
    return 'reconciling'
  }
  if (cp === 'awaiting_result') return 'awaiting_result'
  if (
    cp === 'provider_stage:running' ||
    cp === 'generating_in_flow_confirmed' ||
    cp === 'provider_running'
  ) {
    return 'generating_in_flow'
  }
  if (cp === 'provider_stage:queued' || cp === 'accepted_by_flow') {
    return 'accepted_by_flow'
  }
  if (cp === 'creating_flow_project' || cp === 'provider_stage:creating_project') {
    return 'creating_flow_project'
  }
  if (cp === 'submitting_to_flow' || cp === 'submitting_provider_job') {
    return 'submitting_to_flow'
  }
  if (cp === 'preparing_request' || cp === 'preflight_flowpilot' || cp === 'validating_ingredients') {
    return 'preparing_request'
  }
  if (cp === 'waiting_dependencies') return 'waiting_dependencies'
  if (cp === 'waiting_queue_slot' || st === 'queued') return 'queued'
  if (st === 'paused') return 'paused'
  if (st === 'cancelled') return 'cancelled'
  if (st === 'failed') return 'failed'
  if (st === 'completed') return 'approved'
  return null
}

/**
 * Determina se um job assíncrono tem evidência REAL de geração ativa no provedor Google Flow
 * (não apenas enfileirado no FlowPilot local ou ainda em preflight/submissão).
 */
export function hasConfirmedRemoteFlowProcessing(
  job?: Pick<AiStudioIpcAsyncJob, 'status' | 'providerJobId' | 'lastCheckpoint'> | null,
  pipelineStage?: FlowMediaPipelineStage | null,
): boolean {
  const cp = (job?.lastCheckpoint ?? '').trim().toLowerCase()
  if (
    cp === 'provider_stage:queued' ||
    cp === 'accepted_by_flow' ||
    cp === 'submitting_to_flow' ||
    cp === 'preparing_request' ||
    cp === 'creating_flow_project' ||
    cp === 'preflight_flowpilot' ||
    cp === 'waiting_queue_slot' ||
    cp === 'waiting_dependencies' ||
    cp === 'recovering_connection'
  ) {
    return false
  }
  if (
    cp === 'provider_stage:running' ||
    cp === 'generating_in_flow_confirmed' ||
    cp === 'awaiting_result'
  ) {
    return Boolean(job?.providerJobId)
  }
  if (pipelineStage === 'generating_in_flow' || pipelineStage === 'awaiting_result') {
    return true
  }
  return false
}

export interface ResolveFlowOperationalStateInput {
  pipelineStage?: FlowMediaPipelineStage | null
  itemStatus?: string | null
  asyncJob?: Pick<
    AiStudioIpcAsyncJob,
    'status' | 'providerJobId' | 'lastCheckpoint' | 'stageLabel' | 'errorCode'
  > | null
  pauseReason?: string | null
  hasPendingReconciliation?: boolean
  hasRemoteProjectId?: boolean | null
}

/**
 * Resolve o estado operacional canônico (1 dos 16 estados reais) para qualquer item da fila Flow
 * (referência visual, frame de cena, B-roll, expansão criativa do Editor ou geração manual).
 */
export function resolveCanonicalFlowOperationalState(
  input: ResolveFlowOperationalStateInput,
): FlowOperationalStateDescriptor {
  const job = input.asyncJob ?? null
  const jobStage = job ? mapCheckpointToFlowPipelineStage(job.lastCheckpoint, job.status) : null
  const stage = jobStage ?? input.pipelineStage ?? null
  const itemStatus = (input.itemStatus ?? '').trim().toLowerCase()

  // 1. Estados explícitos do usuário têm precedência absoluta
  if (itemStatus === 'cancelled' || stage === 'cancelled' || job?.status === 'cancelled') {
    return FLOW_OPERATIONAL_STATE_CATALOG.cancelled_by_user
  }
  if (
    stage === 'paused' ||
    itemStatus === 'paused' ||
    input.pauseReason === 'user' ||
    input.pauseReason === 'paused_by_user'
  ) {
    if (input.pauseReason === 'needs_attention' || input.pauseReason === 'auth_required') {
      return FLOW_OPERATIONAL_STATE_CATALOG.needs_intervention
    }
    return FLOW_OPERATIONAL_STATE_CATALOG.paused_by_user
  }

  // 2. Estados de recuperação / qualidade / download
  if (stage === 'recovering_connection') {
    return FLOW_OPERATIONAL_STATE_CATALOG.recovering_connection
  }
  if (stage === 'reconciling' || input.hasPendingReconciliation) {
    return FLOW_OPERATIONAL_STATE_CATALOG.recovering_interrupted_generation
  }
  if (stage === 'evaluating_quality' || itemStatus === 'qc_reviewing') {
    return FLOW_OPERATIONAL_STATE_CATALOG.inspecting_quality
  }
  if (stage === 'downloading' || stage === 'completed_in_flow' || job?.status === 'downloading') {
    return FLOW_OPERATIONAL_STATE_CATALOG.downloading_media
  }

  // 3. Estados concluídos / rejeitados / intervenção
  if (
    stage === 'approved' ||
    stage === 'saved_in_atlas' ||
    itemStatus === 'approved' ||
    itemStatus === 'completed' ||
    itemStatus === 'skipped_already_approved'
  ) {
    return FLOW_OPERATIONAL_STATE_CATALOG.completed
  }
  if (
    stage === 'needs_intervention' ||
    stage === 'failed' ||
    stage === 'rejected' ||
    itemStatus === 'failed' ||
    itemStatus === 'error' ||
    itemStatus === 'paused_needs_intervention'
  ) {
    return FLOW_OPERATIONAL_STATE_CATALOG.needs_intervention
  }

  // 4. Dependências não satisfeitas
  if (stage === 'waiting_dependencies' || itemStatus === 'waiting_dependencies') {
    return FLOW_OPERATIONAL_STATE_CATALOG.waiting_dependencies
  }

  // 5. Ciclo granular de criação/envio/aceite/geração no Google Flow
  if (stage === 'creating_flow_project') {
    return FLOW_OPERATIONAL_STATE_CATALOG.creating_flow_project
  }
  if (stage === 'preparing_request') {
    return FLOW_OPERATIONAL_STATE_CATALOG.preparing_request
  }
  if (stage === 'submitting_to_flow') {
    return FLOW_OPERATIONAL_STATE_CATALOG.submitting_to_flow
  }
  if (stage === 'accepted_by_flow') {
    return FLOW_OPERATIONAL_STATE_CATALOG.accepted_by_flow
  }
  if (stage === 'awaiting_result') {
    return FLOW_OPERATIONAL_STATE_CATALOG.awaiting_result
  }
  if (stage === 'generating_in_flow') {
    if (job && !hasConfirmedRemoteFlowProcessing(job, stage)) {
      return job.providerJobId
        ? FLOW_OPERATIONAL_STATE_CATALOG.accepted_by_flow
        : input.hasRemoteProjectId === false
          ? FLOW_OPERATIONAL_STATE_CATALOG.creating_flow_project
          : FLOW_OPERATIONAL_STATE_CATALOG.preparing_request
    }
    return FLOW_OPERATIONAL_STATE_CATALOG.generating_in_flow
  }

  // 6. Fallback seguro para item 'generating' sem confirmação explícita do provedor
  if (itemStatus === 'generating') {
    if (job && hasConfirmedRemoteFlowProcessing(job, input.pipelineStage)) {
      return FLOW_OPERATIONAL_STATE_CATALOG.generating_in_flow
    }
    if (job?.providerJobId) {
      return FLOW_OPERATIONAL_STATE_CATALOG.accepted_by_flow
    }
    return input.hasRemoteProjectId === false
      ? FLOW_OPERATIONAL_STATE_CATALOG.creating_flow_project
      : FLOW_OPERATIONAL_STATE_CATALOG.preparing_request
  }

  return FLOW_OPERATIONAL_STATE_CATALOG.waiting_queue_slot
}
