import { logger } from '../logging/logger'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { AiStudioApproval } from '../../../shared/aiStudio/types'
import type { ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import { evaluateSceneFrameLtx25Eligibility } from '../../../shared/aiStudio/sceneFrameQcGate'
import {
  buildComfySceneWorkflow,
  comfyOutputPrefix,
  comfyRunpodProxyUrl,
  comfyUploadName,
  isComfyBuiltInPreset,
  pickComfyVideoOutput,
  randomComfySeed,
} from '../../../shared/comfy'
import { comfyDurationSeconds } from '../../../shared/lipSyncRefs'
import {
  DEFAULT_AI_STUDIO_LIPSYNC_WORKFLOW_SELECTION,
  resolveLipsyncWorkflowProfile,
  resolveWorkflowFrameMath,
  verifyWorkflowCompilationPreservesFixedParameters,
  type LipsyncWorkflowSelection,
} from '../../../shared/aiStudio/lipsyncWorkflowProfiles'
import { getLtxVersionSpec, resolveProductionLtxPreset } from '../../../shared/aiStudio/ltxVersionCatalog'
import {
  assertBoundLtxFiles,
  getRunMasterTrack,
  isFrameBoundToScene,
  ltxFileSha256,
  type LtxSceneInputBinding,
} from './ltxSceneInputBinding'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { ComfyClient, ComfyUnreachableError, comfyExecutionError } from '../comfy/ComfyClient'
import { sqliteComfyStore } from '../comfy/comfyStore'
import { RunpodClientV2, type RunpodPodBillingResponse } from '../comfy/runpod/RunpodClientV2'
import { isDefiniteRunpodCreateRejection, runpodHardDeadlineMs, runpodLeaseStopAt, terminateRunpodVerified } from '../comfy/runpod/runpodLifecycleSafety'
import { summarizeGlobalVolume, summarizeGpuType, summarizeNetworkVolume, summarizeV2Pod } from '../comfy/runpod/mapRunpodV2'
import {
  LTX_2_3_COMFY_PASSWORD_MIN_LENGTH,
  LTX_2_3_GLOBAL_VOLUME_CONTAINER_DISK_GB,
  LTX_2_3_GLOBAL_VOLUME_MOUNT_PATH,
  LTX_2_3_GLOBAL_VOLUME_NAME,
  LTX_2_3_PERSISTENT_VOLUME_NAME,
  LTX_2_3_TEMPORARY_POD_NAME_PREFIX,
  LTX_2_3_VERIFIED_MODEL_MANIFEST,
  buildLtx25NetworkVolumePlan,
  buildLtx25TempCleanupCommand,
  detectFatalComfyContainerLogError,
  generateSecureComfyPassword,
  getOfficialLtxDockerImage,
  isTemporaryPilotPodName,
  rankCompatibleRunpodPodsForLipsync,
  sanitizeSecretsFromText,
  type Ltx25NetworkVolumePlan,
  type LtxPresetRuntimeId,
  type RankedRunpodPodCandidate,
} from '../../../shared/aiStudio/ltx23Provisioning'
import { normalizeHfToken } from '../comfy/ltx25AutoProvisioner'
import {
  validateRunpodCredentials,
} from '../comfy/credentialValidator'
import {
  inspectAndProvisionLtxPod,
  podInventoryCacheKey,
  readPodLtx23InventoryCache,
  writePodLtx23InventoryCacheEntry,
  type Ltx23ProvisioningResult,
} from './Ltx23PodProvisioningService'
import { runFfmpegResult } from '../audio/ffmpeg'
import { cropVideo1920x1088To1080p, probeVideo } from '../media/ffmpegVideo'
import {
  AiStudioAsyncJobManager,
  defaultAiStudioAsyncJobManager,
} from './AiStudioAsyncJobManager'
import { withSerializedDbMutation } from './dbMutationSerializer'
import { defaultRunpodTempPodRegistry, type RunpodTempPodRegistry } from './RunpodTempPodRegistry'
import {
  PERFORMANCE_QC_RULE_VERSION,
  inspectPerformanceVideo,
  isPerformanceQcApproved,
  type PerformanceVideoQcResult,
} from './performanceVideoQc'
import { planIntelligentVideoRecovery } from '../../../shared/aiStudio/autonomousRecovery'
import { enqueueLipSyncQc, type LipSyncQcJobInput } from '../lipsyncQc'
import {
  createAgyPerformanceMultimodalReviewer,
  createRoutedPerformanceMultimodalReviewer,
  type PerformanceMultimodalReviewer,
  type PerformanceSceneKind,
} from './performanceMultimodalReview'
import type { AiStudioStructuredStepRunner } from './AiStudioStructuredAiRouter'
import {
  resolveSafeProjectPath,
  toProjectRelativePath,
  writeAtomicJsonArtifact,
} from './projectWorkspaceLayout'
import {
  defaultRunpodPilotWatchdog,
  type RunpodPilotWatchdog,
} from './RunpodPilotWatchdog'
import {
  defaultRunpodGpuTelemetryStore,
  type RunpodGpuTelemetryStore,
} from './RunpodGpuTelemetryStore'
import {
  defaultRunpodProductionBindingStore,
  type RunpodProductionBindingStore,
} from './RunpodProductionBindingStore'
import {
  DEFAULT_COMFY_SCENE_CONCURRENCY,
  clampComfySceneConcurrency,
  type ComfySceneBatchItemState,
  type ComfySceneBatchRecord,
} from '../../../shared/aiStudio/comfySceneBatch'
import { ComfySceneBatchDispatcher } from './ComfySceneBatchDispatcher'
import {
  DEFAULT_RUNPOD_SELECTION_STRATEGY,
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  buildRunpodGpuSelectionLiveStateFromPlan,
  calculateRequiredPodDiskPlan,
  clampRunpodMaxUsdPerHour,
  getRuntimeMinimumVramGib,
  getWorkflowMinimumVramGb,
  isLegacyLtx25VolumeName,
  planIntelligentRunpodGpuSelection,
  resolveGpuHardwareProfile,
  revalidateExistingPodPrice,
  revalidateGpuPriceBeforeProvisioning,
  isDedicatedLipsyncPodName,
  type RunpodGpuSelectionLiveState,
  type RunpodSelectionDecisionCandidate,
  type RunpodSelectionPlan,
  type RunpodSelectionStrategy,
} from '../../../shared/runpodGpuSelection'

export interface ComfyLipsyncDeps {
  getRunpodApiKey?: () => string
  getComfyAuthToken?: () => string
  getHfToken?: () => string
  createRunpodClient?: (apiKey: string) => RunpodClientV2
  createComfyClient?: (baseUrl: string, authToken?: string) => ComfyClient
  watchdog?: RunpodPilotWatchdog
  asyncJobManager?: AiStudioAsyncJobManager
  bootPollIntervalMs?: number
  bootTimeoutMs?: number
  pollIntervalMs?: number
  provisionPollIntervalMs?: number
  provisionTimeoutMs?: number
  provisionStallTimeoutMs?: number
  /** Limite máximo em execução ativa (status `running` na fila) por cena antes de interromper por travamento (padrão 25 min). */
  renderActiveTimeoutMs?: number
  /** Tempo contínuo com GPU em ≤ 1% durante execução ativa para declarar deadlock/I/O travado (padrão 6 min). */
  renderGpuIdleStallTimeoutMs?: number
  /** Atraso inicial em `running` antes de começar a sondar `nvidia-smi` por GPU ociosa (padrão 3 min). */
  renderGpuIdleProbeDelayMs?: number
  /** Intervalo entre sondagens de ociosidade da GPU via `execPod` (padrão 60 s). */
  renderGpuIdleProbeIntervalMs?: number
  /** Quando `false`, impede dois Pods simultâneos montando o mesmo Network Volume em `/workspace`. */
  allowConcurrentSharedNetworkVolumeMount?: boolean
  /** Quando `true`, impede troca silenciosa de Network Volume para disco efêmero. */
  preventSilentStorageFallback?: boolean
  /** Intervalo entre reconsultas automáticas quando nenhuma GPU elegível está disponível. */
  availabilityRetryIntervalMs?: number
  /** Máximo de rodadas de espera automática por disponibilidade de GPU (padrão 12). */
  maxAvailabilityRetries?: number
  /** Esperas entre tentativas quando a API da RunPod some por pouco tempo (padrão `RUNPOD_TRANSIENT_RETRY_DELAYS_MS`). */
  runpodTransientRetryDelaysMs?: number[]
  /** Esperas quando o ComfyUI do link do usuário oscila (padrão `COMFY_DIRECT_TRANSIENT_RETRY_DELAYS_MS`). */
  comfyDirectTransientRetryDelaysMs?: number[]
  fetchFn?: typeof fetch
  skipProvisioning?: boolean
  /** Registro persistente dos Pods temporários (proteção contra órfãos). */
  tempPodRegistry?: RunpodTempPodRegistry
  /** Repositório de métricas reais e estado live de seleção de GPU RunPod. */
  telemetryStore?: RunpodGpuTelemetryStore
  /** Associação persistente Produção ↔ Pod/Endpoint ComfyUI (multi-GPU isolado por produção). */
  bindingStore?: RunpodProductionBindingStore
  /** Override de preferências de seleção (útil em testes). */
  getSelectionPreferences?: () => {
    maxUsdPerHour: number
    strategy: RunpodSelectionStrategy
    useNetworkVolume: boolean
    volumeName: string
    volumeId?: string | null
    useGlobalVolume?: boolean
    globalVolumeName?: string
    globalVolumeId?: string | null
  }
}

/** Prazo máximo de vida de um Pod temporário do Atlas; passado esse prazo ele é tratado como órfão. */
export const TEMP_POD_MAX_LIFETIME_MINUTES = 180

export type PodAttemptRecord = {
  podId: string
  podName: string
  gpuType: string | null
  vramGb: number | null
  costPerHr: number | null
  outcome: 'succeeded' | 'host_unavailable' | 'comfy_boot_timeout' | 'provisioning_failed' | 'error'
  detail: string
  accruedUsd: number
  stopVerified: boolean | null
}

export type RunpodDatacenterPlanSnapshot = {
  available: boolean
  volumePlan: Ltx25NetworkVolumePlan
  existingAtlasVolume: {
    id: string
    name: string | null
    sizeGb: number | null
    dataCenter: string | null
  } | null
  existingNetworkVolumes: Array<{
    id: string
    name: string | null
    sizeGb: number | null
    dataCenter: string | null
  }>
  recommendedDataCenters: Array<{
    id: string
    name: string | null
    region: string | null
    supportsNetworkVolume: boolean
    blackwellAvailability: string | null
    blackwellServerAvailability: string | null
    ada6000Availability: string | null
    hasBothAuthorizedGpus: boolean
  }>
  error?: string
}

export type ComfyLipsyncBatchSceneInput = {
  requestId: string
  sceneNumber: number
  sceneId: string
  prompt: string
  imagePath: string
  audioPath: string
  audioDurationSec: number
  ltxInputBinding?: LtxSceneInputBinding
  estimatedUsd?: number
  /** Origem do prompt enviado (motor especializado no despacho, armazenado ou edição manual); gravada no asset. */
  promptProvenance?: Record<string, unknown> | null
  /** Seed fixa para comparação controlada; ausente = aleatória. */
  seedOverride?: number | null
  /** Janelas da cena para o QC audiovisual automático após o download (ausente = sem QC no lote). */
  qc?: {
    editStartSec: number
    editEndSec: number
    genStartSec: number
    genEndSec: number
    syncOffsetSec: number
    framesOutputDir: string
    /** Vocal (lipsync) ou instrumental: muda os critérios da revisão visual. */
    sceneKind?: PerformanceSceneKind
    /** Frame inicial aprovado e referências oficiais usadas na revisão visual em movimento. */
    referenceImagePaths?: string[]
  }
}

export type ExecuteLipsyncBatchInput = {
  batchRequestId: string
  ownerUserId: string
  projectId: string
  runId: string
  /** Opcional/legado: apenas para telemetria; execução sem tetos financeiros manuais. */
  approval?: AiStudioApproval | null
  scenes: ComfyLipsyncBatchSceneInput[]
  requireBoundInputs?: boolean
  workflowSelection?: LipsyncWorkflowSelection
  preferredPodId?: string
  authorizedPodIds?: string[]
  allowTemporaryPodCreation?: boolean
  temporaryPodGpuAllowlist?: string[]
  terminateTemporaryPodOnFinish?: boolean
  useNetworkVolume?: boolean
  networkVolumeId?: string
  dataCenterIds?: string[]
  comfyBaseUrlOverride?: string
  /** Teto horário opcional (sempre limitado ao teto absoluto US$ 1,11/h). */
  maxUsdPerHour?: number
  /** Teto financeiro explícito da produção em USD (opcional; quando definido, interrompe boot/provisionamento ao atingir). */
  maxRunpodBudgetUsd?: number | null
  /** Quando `false`, impede montagem simultânea do mesmo Network Volume em `/workspace` por outro Pod ativo. */
  allowConcurrentSharedNetworkVolumeMount?: boolean
  /** Quando `true`, impede troca silenciosa de Network Volume para disco temporário. */
  preventSilentStorageFallback?: boolean
  /** Limite máximo de duração customizado da produção (opcional). */
  maxDurationSec?: number | null
  /** Estratégia de classificação inteligente de GPUs RunPod. */
  selectionStrategy?: RunpodSelectionStrategy
  /** Sinal opcional para cancelar espera automática por GPU elegível. */
  abortSignal?: AbortSignal
  /** Regenerações por cena reprovada no QC técnico, na mesma sessão de GPU (padrão 1). */
  maxQcRegenerationsPerScene?: number
  /** Modo Autônomo: cena aprovada no QC técnico vira `approved` (com limitações registradas). */
  autonomousApproval?: boolean
  /** Injeção para testes (padrão: motor real de inspeção). */
  performanceQc?: typeof inspectPerformanceVideo
  /**
   * Revisão visual multimodal em movimento (padrão: agente Antigravity já integrado, ~1 quadro/s).
   * `null` desativa explicitamente (aprovação apenas técnica).
   */
  performanceMultimodalReviewer?: PerformanceMultimodalReviewer | null
  /**
   * Enfileira o Atlas LipSync QC (fila local independente, CPU) para cada versão vocal baixada.
   * Padrão: fila real fora de testes; `null` desativa. Nunca segura a sessão de GPU.
   */
  lipSyncQcEnqueue?: ((job: LipSyncQcJobInput) => boolean) | null
  /**
   * Sessão GPU já provisionada e compatível vinda da fila global multiprojeto (reaproveitamento
   * de Pod/GPU/Network Volume entre produções consecutivas sem recriar Pod nem redownload de modelos).
   */
  initialSession?: ActiveLipsyncGpuSession | null
  /**
   * Avaliado ao final do lote, antes do `finally`: se devolver `true` (há outra produção compatível
   * e autorizada pronta na fila agora), mantém o Pod vivo e devolve `retainedSession` ao coordenador
   * multiprojeto, que assume a obrigação de encerramento em `finally`. Quando `false` ou ausente, o
   * Pod temporário é encerrado imediatamente (nunca fica ocioso).
   */
  shouldKeepSessionAlive?: (session: ActiveLipsyncGpuSession) => boolean
  /** Identificador persistido do lote de cenas ComfyUI (padrão = `batchRequestId`). */
  batchId?: string
  /** Limite configurável de gerações simultâneas no ComfyUI para esta produção (padrão = 3). */
  maxConcurrency?: number
  /** Quando `true` (padrão), cenas que já possuem vídeo final salvo em disco são marcadas concluídas sem regerar. */
  skipAlreadyCompletedOnDisk?: boolean
  /** Callback de verificação de pausa da produção (bloqueia apenas novos disparos, preserva em andamento). */
  isPaused?: () => boolean
  /** Callback de verificação de cancelamento da produção. */
  isCancelled?: () => boolean
  /** Callback disparado a cada transição de estado persistida do lote ComfyUI. */
  onBatchProgress?: (batch: ComfySceneBatchRecord, changedItem?: ComfySceneBatchItemState) => void
  /** Expõe o despachante ativo ao coordenador global (suporta pause/resume/append dinâmico). */
  onDispatcherCreated?: (dispatcher: ComfySceneBatchDispatcher<ComfyLipsyncBatchSceneInput>) => void
}

export type ComfyLipsyncBatchResult = {
  status: 'ok' | 'partial_error' | 'fatal_error' | 'needs_approval' | 'paused' | 'cancelled'
  batchRequestId: string
  workflowProfileId: string
  totalRequested: number
  completedCount: number
  failedCount: number
  skippedCount: number
  reusedSingleGpuSession: boolean
  podId: string | null
  podName: string | null
  gpuType: string | null
  stopVerified: boolean | null
  tempPodTerminated: boolean | null
  totalEstimatedUsd: number
  sceneResults: Array<{
    sceneNumber: number
    sceneId: string
    requestId: string
    status: ToolResultEnvelope['status'] | 'skipped'
    assetId?: string
    localPath?: string
    confirmedUsd?: number | null
    errorCode?: string
    errorMessage?: string
  }>
  stopReport?: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null
  tempPodCleanup?: {
    podId: string
    podName: string
    terminated: boolean
    verified: boolean
    detail: string
  } | null
  runpodBillingSnapshot?: RunpodPodBillingResponse | null
  /** Presente apenas quando `shouldKeepSessionAlive` retornou `true` para handoff ao próximo projeto compatível. */
  retainedSession?: ActiveLipsyncGpuSession | null
  /** Snapshot persistido final do lote de concorrência controlada das cenas ComfyUI. */
  sceneBatch?: ComfySceneBatchRecord | null
  /** Pico observado de gerações simultâneas (`preparing` + `generating`). */
  peakConcurrentGenerations?: number
  /** Pico observado de cenas em `importing` em paralelo. */
  peakConcurrentImporting?: number
}

export type ActiveLipsyncGpuSession = {
  comfyUrl: string
  /** Token mantido exclusivamente em RAM durante a sessão multi-cena; jamais serializado. */
  authToken: string
  selectedPod: {
    id: string
    name: string
    status: string
    gpuType: string | null
    vramGb?: number | null
    costPerHr: number | null
    dataCenterId?: string | null
    comfyUrl: string | null
    selectionReasons?: string[]
  } | null
  runpodClient: RunpodClientV2 | null
  startedPodId: string | null
  createdTempPodId: string | null
  createdTempPodName: string | null
  provisioningReport: Ltx23ProvisioningResult | null
  leaseAccruedUsdAtStart: number
  /** Modo de armazenamento efetivo da sessão ativa (usado em telemetria e reaproveitamento). */
  storageMode?: 'reuse_active_pod' | 'network_volume' | 'global_volume' | 'ephemeral_other_dc'
  /** ID do Network Volume montado nesta sessão (se houver). */
  networkVolumeId?: string | null
  /** Nome do Network Volume montado nesta sessão (se houver). */
  networkVolumeName?: string | null
  /** ID do Global Volume montado nesta sessão (se houver). */
  globalVolumeId?: string | null
  /** Nome do Global Volume montado nesta sessão (se houver). */
  globalVolumeName?: string | null
  /** Produção atualmente proprietária exclusiva deste Pod (isolamento multi-GPU). */
  ownerRunId?: string | null
  /** True quando esta sessão reaproveitou um Pod ativo gerenciado por outro fluxo (não deve terminá-lo ao sair). */
  borrowedFromActiveAtlasPod?: boolean
}

const COMFY_IMAGE_TRANSPORT_THRESHOLD_BYTES = 8 * 1024 * 1024

/** Prazo máximo de uma consulta de leitura à RunPod durante a escolha de GPU (a do cliente pode não disparar). */
const RUNPOD_READ_DEADLINE_MS = 45_000

/**
 * Garante que uma chamada à RunPod nunca deixe o provisionamento esperando para sempre: passado o prazo, rejeita com
 * `RUNPOD_API_STALLED` e o fluxo segue para o próximo candidato / nova consulta, onde o cancelamento também é observado.
 */
export function withRunpodDeadline<T>(promise: Promise<T>, label: string, ms = RUNPOD_READ_DEADLINE_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`RUNPOD_API_STALLED: ${label} sem resposta da RunPod em ${Math.round(ms / 1000)}s.`)),
      ms,
    )
  })
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer))
}

/**
 * Falha passageira da API da RunPod (sem resposta, timeout, rede, 5xx ou limite de taxa): vale esperar e tentar de
 * novo. Chave inválida, sem permissão ou não configurada nunca é passageira — falha na hora.
 */
export function isTransientRunpodApiFailure(message: string): boolean {
  if (/RUNPOD_(INVALID_TOKEN|INSUFFICIENT_PERMISSIONS|NOT_CONFIGURED)|\b(401|403)\b/i.test(message)) return false
  return /RUNPOD_API_STALLED|RUNPOD_SERVICE_UNAVAILABLE|aborted due to timeout|timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|network|\b(429|500|502|503|504)\b/i.test(
    message,
  )
}

/** Esperas entre tentativas quando a API da RunPod some por pouco tempo (~5 min no total antes de desistir). */
export const RUNPOD_TRANSIENT_RETRY_DELAYS_MS = [15_000, 30_000, 60_000, 60_000, 60_000, 60_000]

/**
 * Esperas quando o ComfyUI do link do usuário oscila (túneis como localtunnel/ngrok devolvem 502/503 por instantes
 * ao reconectar): ~65 s no total antes de desistir.
 */
export const COMFY_DIRECT_TRANSIENT_RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 30_000]

/**
 * Repete `call` enquanto a falha for passageira (`isTransientRunpodApiFailure`), esperando entre as tentativas.
 * Uma queda curta da RunPod deixa de derrubar o lote inteiro: ele espera e segue sozinho. Para na hora se o usuário
 * cancelar/pausar (`shouldStop`) ou se a falha não for passageira; depois de todas as esperas, devolve o último erro.
 */
export async function retryTransientRunpodCall<T>(
  call: () => Promise<T>,
  opts: {
    delaysMs?: number[]
    shouldStop?: () => string | null
    onRetry?: (info: { attempt: number; totalAttempts: number; waitMs: number; error: string }) => void
  } = {},
): Promise<T> {
  const delays = opts.delaysMs ?? RUNPOD_TRANSIENT_RETRY_DELAYS_MS
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await call()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (attempt >= delays.length || !isTransientRunpodApiFailure(message)) throw err
      const stop = opts.shouldStop?.()
      if (stop) throw new Error(`RUNPOD_WAIT_ABORTED: ${stop}; espera pela API da RunPod interrompida.`)
      const waitMs = delays[attempt]!
      opts.onRetry?.({ attempt: attempt + 1, totalAttempts: delays.length + 1, waitMs, error: message })
      await new Promise((r) => setTimeout(r, waitMs))
      const stopAfterWait = opts.shouldStop?.()
      if (stopAfterWait) throw new Error(`RUNPOD_WAIT_ABORTED: ${stopAfterWait}; espera pela API da RunPod interrompida.`)
    }
  }
}

/** Teto de espera pela cópia dos modelos para o Global Volume antes de desligar o Pod (GPU segue cobrando). */
const GLOBAL_VOLUME_WRITE_BACK_MAX_WAIT_MS = 12 * 60_000
const GLOBAL_VOLUME_WRITE_BACK_POLL_MS = 15_000

export type GlobalVolumeWriteBackCounts = {
  /** Modelos copiados do Global Volume para o SSD do Pod (cache aproveitado). */
  copiedFromGlobal: number
  /** Modelos baixados do Hugging Face nesta sessão. */
  downloaded: number
  /** Modelos que já estavam no SSD do Pod. */
  reusedLocal: number
  cachingStarted: number
  cached: number
  cacheFailed: number
  copyActive: boolean
}

/** Lê os marcadores do log de bootstrap do Pod (formato `KEY=n` e `ACTIVE=0|1`). */
export function parseGlobalVolumeWriteBackProbe(stdout: string): GlobalVolumeWriteBackCounts | null {
  const n = (key: string): number | null => {
    const m = stdout.match(new RegExp(`^${key}=(\\d+)`, 'm'))
    return m ? Number(m[1]) : null
  }
  const started = n('CACHING_TO_GLOBAL')
  if (started == null) return null
  return {
    copiedFromGlobal: n('COPIED_FROM_GLOBAL') ?? 0,
    downloaded: n('VERIFIED_LOCAL') ?? 0,
    reusedLocal: n('REUSED_LOCAL') ?? 0,
    cachingStarted: started,
    cached: n('CACHED_TO_GLOBAL') ?? 0,
    cacheFailed: n('CACHE_GLOBAL_FAILED') ?? 0,
    copyActive: /^ACTIVE=1/m.test(stdout),
  }
}

/**
 * Antes de desligar um Pod que montou o Global Volume, espera terminarem as cópias dos modelos recém-baixados para o
 * volume (o script do Pod as faz em segundo plano). Sem isso o Pod era encerrado no meio da cópia e o volume ficava
 * vazio, obrigando toda sessão a baixar ~43 GB do Hugging Face. Best-effort e com teto: nunca impede o desligamento.
 */
export async function awaitGlobalVolumeWriteBack(input: {
  client: Pick<RunpodClientV2, 'execPod'> | null | undefined
  podId: string
  globalMountPath?: string | null
  runId?: string | null
  maxWaitMs?: number
  pollMs?: number
}): Promise<GlobalVolumeWriteBackCounts | null> {
  const client = input.client
  if (!client || typeof client.execPod !== 'function' || !input.podId) return null
  const mount = (input.globalMountPath?.trim() || LTX_2_3_GLOBAL_VOLUME_MOUNT_PATH).replace(/\/+$/, '')
  if (!/^\/[a-zA-Z0-9/_-]+$/.test(mount)) return null
  const podTag = input.podId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)
  const logPath = `/tmp/atlas-ltx23-bootstrap-${podTag}.log`
  // `[x]` no padrão impede que o pgrep encontre o próprio comando de sondagem.
  const cpPattern = `cp -f .*/[${mount.charAt(1)}]${mount.slice(2)}/models`
  const probe =
    `L=${logPath}; for k in COPIED_FROM_GLOBAL VERIFIED_LOCAL REUSED_LOCAL CACHING_TO_GLOBAL CACHED_TO_GLOBAL CACHE_GLOBAL_FAILED; ` +
    `do echo "$k=$(grep -c "$k" "$L" 2>/dev/null || echo 0)"; done; ` +
    `if pgrep -f '${cpPattern}' >/dev/null 2>&1; then echo ACTIVE=1; else echo ACTIVE=0; fi`
  const maxWaitMs = input.maxWaitMs ?? GLOBAL_VOLUME_WRITE_BACK_MAX_WAIT_MS
  const pollMs = input.pollMs ?? GLOBAL_VOLUME_WRITE_BACK_POLL_MS
  const startedAt = Date.now()
  let last: GlobalVolumeWriteBackCounts | null = null
  let probeFailures = 0
  for (;;) {
    try {
      const res = await withRunpodDeadline(
        client.execPod(input.podId, { command: ['sh', '-c', probe], timeoutSeconds: 20 }),
        'sondagem da cópia para o Global Volume',
      )
      const parsed = parseGlobalVolumeWriteBackProbe(String((res as { stdout?: unknown } | null)?.stdout ?? ''))
      if (parsed) { last = parsed; probeFailures = 0 } else probeFailures += 1
    } catch {
      probeFailures += 1 // sondagem best-effort: segue até o teto
    }
    const pending = last ? last.cachingStarted - last.cached - last.cacheFailed : 0
    const done = last != null && pending <= 0 && !last.copyActive
    const waitedMs = Date.now() - startedAt
    if (done || (last == null && probeFailures >= 3) || waitedMs >= maxWaitMs) {
      logger.info('ai_studio.runpod_global_volume.write_back', {
        runId: input.runId ?? null,
        podId: input.podId,
        copiedFromGlobal: last?.copiedFromGlobal ?? null,
        downloadedFromHuggingFace: last?.downloaded ?? null,
        reusedLocal: last?.reusedLocal ?? null,
        cachedToGlobal: last?.cached ?? null,
        cacheFailed: last?.cacheFailed ?? null,
        stillCopying: last ? Math.max(0, pending) : null,
        waitedMs,
        timedOut: !done && last != null,
      })
      return last
    }
    await new Promise((r) => setTimeout(r, pollMs))
  }
}

/**
 * Reduz apenas uma cópia temporária de transporte para 1920px (PNG lossless Lanczos) quando o frame
 * 4K/5K excede 8 MB, evitando HTTP 413 no proxy RunPod sem alterar o master em disco.
 * O próprio workflow LTX-2.3 redimensiona internamente para 1280×720 (`ResizeImageMaskNode`).
 */
async function prepareComfyUploadImage(imagePath: string): Promise<{ uploadPath: string; cleanupPath: string | null }> {
  try {
    const stat = fs.statSync(imagePath)
    if (stat.size <= COMFY_IMAGE_TRANSPORT_THRESHOLD_BYTES) {
      return { uploadPath: imagePath, cleanupPath: null }
    }
    const tmpPng = path.join(os.tmpdir(), `atlas-comfy-upload-${crypto.randomUUID().slice(0, 8)}.png`)
    const res = await runFfmpegResult(
      ['-y', '-i', imagePath, '-vf', "scale='min(1920,iw)':-2:flags=lanczos", '-frames:v', '1', tmpPng],
      { timeoutMs: 45_000 },
    )
    if (res.code === 0 && fs.existsSync(tmpPng)) {
      const tmpStat = fs.statSync(tmpPng)
      if (tmpStat.size > 0 && tmpStat.size < stat.size) {
        return { uploadPath: tmpPng, cleanupPath: tmpPng }
      }
      fs.rmSync(tmpPng, { force: true })
    } else if (fs.existsSync(tmpPng)) {
      fs.rmSync(tmpPng, { force: true })
    }
  } catch {
    /* fallback seguro para o arquivo original */
  }
  return { uploadPath: imagePath, cleanupPath: null }
}

async function trimVideoToDuration(videoPath: string, targetDurationSec: number): Promise<boolean> {
  if (!Number.isFinite(targetDurationSec) || targetDurationSec <= 0.2) return false
  const tmpOut = `${videoPath}.trimmed.mp4`
  const res = await runFfmpegResult(
    ['-y', '-i', videoPath, '-t', targetDurationSec.toFixed(3), '-c', 'copy', tmpOut],
    { timeoutMs: 60_000 },
  )
  if (res.code === 0 && fs.existsSync(tmpOut)) {
    fs.renameSync(tmpOut, videoPath)
    return true
  } else if (fs.existsSync(tmpOut)) {
    fs.unlinkSync(tmpOut)
  }
  return false
}

export class ComfyLipsyncExecutionService {
  private defaultMultimodalReviewer: PerformanceMultimodalReviewer | null = null
  private structuredAiRouter: Pick<AiStudioStructuredStepRunner, 'runStructuredStep'> | null = null
  private readonly deps: ComfyLipsyncDeps

  setStructuredAiRouter(router: Pick<AiStudioStructuredStepRunner, 'runStructuredStep'> | null) {
    this.structuredAiRouter = router
  }
  /** Sessões ativas de Pods gerenciados pelo Atlas em RAM (indexadas por podId). */
  private readonly activeManagedSessions = new Map<string, ActiveLipsyncGpuSession>()
  /** Mapa de propriedade exclusiva Pod → runId em execução ativa (impede que outra produção sequestre o Pod ocupado). */
  private readonly podOwnerRunByPodId = new Map<string, string>()
  /** Pods já descartados/encerrados nesta instância — impede que importações tardias ressuscitem sessão morta. */
  private readonly terminatedPodIds = new Set<string>()
  /** Sessão ativa por runId (para deduplicação transacional em chamadas simultâneas da mesma produção). */
  private readonly activeSessionByRunId = new Map<string, ActiveLipsyncGpuSession>()
  /** Cadeia de mutex de provisionamento por runId (impede criação duplicada de Pods para a mesma produção). */
  private readonly provisioningMutexByRunId = new Map<string, Promise<void>>()
  /** Contagem de execuções simultâneas da mesma produção compartilhando um Pod recém-provisionado. */
  private readonly activePodUsageCountByPodId = new Map<string, number>()
  /** Barreira de reconciliação de órfãos no boot para serializar antes de `restorePersistedQueuesOnBoot`. */
  private bootOrphanRecoveryPromise: Promise<unknown> | null = null
  /** Produções em espera por GPU que podem receber handoff imediato quando outra produção concluir um Pod compatível. */
  private readonly waitingForGpuRunners = new Map<
    string,
    {
      runId: string
      projectId: string
      batchRequestId: string
      workflowPreset: LtxPresetRuntimeId
      maxUsdPerHour: number
      gpuAllowlist?: string[]
      resolveHandoff: (session: ActiveLipsyncGpuSession) => void
    }
  >()
  /** High-water mark de custo e tempo faturado por Pod (evita dupla contagem em `maxConcurrency >= 2`, BUG-P10-LEDGER-01). */
  private readonly billedUsdHighWaterByPodId = new Map<string, number>()
  private readonly billedGpuSecHighWaterByPodId = new Map<string, number>()

  constructor(deps: ComfyLipsyncDeps = {}) {
    this.deps = deps
  }

  private get tempPodRegistry(): RunpodTempPodRegistry {
    return this.deps.tempPodRegistry ?? defaultRunpodTempPodRegistry
  }

  private get telemetryStore(): RunpodGpuTelemetryStore {
    return this.deps.telemetryStore ?? defaultRunpodGpuTelemetryStore
  }

  private get bindingStore(): RunpodProductionBindingStore {
    return this.deps.bindingStore ?? defaultRunpodProductionBindingStore
  }

  getProductionBindingStore(): RunpodProductionBindingStore {
    return this.bindingStore
  }

  getLiveSelectionState(): RunpodGpuSelectionLiveState {
    return this.telemetryStore.getLiveState()
  }

  /** Serializa exclusivamente o provisionamento da MESMA produção (produções distintas rodam 100% em paralelo). */
  private async withRunProvisioningMutex<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.provisioningMutexByRunId.get(runId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const chained = prev.then(() => gate)
    this.provisioningMutexByRunId.set(runId, chained)
    await prev
    try {
      return await fn()
    } finally {
      release()
      if (this.provisioningMutexByRunId.get(runId) === chained) {
        this.provisioningMutexByRunId.delete(runId)
      }
    }
  }

  /** Libera a propriedade exclusiva de um Pod (ex.: ao entregá-lo ao pool ocioso para reaproveitamento imediato). */
  releasePodOwnership(podId: string | null | undefined, fromRunId?: string | null): void {
    if (!podId) return
    const current = this.podOwnerRunByPodId.get(podId)
    if (!fromRunId || current === fromRunId) {
      this.podOwnerRunByPodId.delete(podId)
    }
    if (fromRunId && this.activeSessionByRunId.get(fromRunId)?.selectedPod?.id === podId) {
      this.activeSessionByRunId.delete(fromRunId)
    }
  }

  private acquirePodUsage(podId: string | null | undefined): number {
    if (!podId) return 0
    const next = (this.activePodUsageCountByPodId.get(podId) ?? 0) + 1
    this.activePodUsageCountByPodId.set(podId, next)
    return next
  }

  private releasePodUsage(podId: string | null | undefined): number {
    if (!podId) return 0
    const next = Math.max(0, (this.activePodUsageCountByPodId.get(podId) ?? 1) - 1)
    if (next === 0) {
      this.activePodUsageCountByPodId.delete(podId)
    } else {
      this.activePodUsageCountByPodId.set(podId, next)
    }
    return next
  }

  /** Atribui propriedade exclusiva de um Pod ocioso a uma produção específica. */
  assignPodOwnership(podId: string | null | undefined, runId: string, session?: ActiveLipsyncGpuSession | null): void {
    if (!podId) return
    this.podOwnerRunByPodId.set(podId, runId)
    if (session) {
      session.ownerRunId = runId
      this.activeManagedSessions.set(podId, session)
      this.activeSessionByRunId.set(runId, session)
    }
  }

  /**
   * Se alguma outra produção estiver aguardando uma GPU compatível agora (`waiting_gpu_availability`),
   * transfere imediatamente o Pod já aquecido (respeitando VRAM mínima e teto US$ 1,11/h) sem encerrar nem recriar.
   */
  private tryHandoffSessionToWaitingRun(sess: ActiveLipsyncGpuSession): boolean {
    if (!sess.comfyUrl || !sess.selectedPod || sess.borrowedFromActiveAtlasPod) return false
    const podCost = sess.selectedPod.costPerHr
    if (podCost != null && (!Number.isFinite(podCost) || podCost > RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR)) {
      return false
    }
    const podVram = sess.selectedPod.vramGb ?? null
    const podGpuLower = (sess.selectedPod.gpuType ?? '').toLowerCase()
    const podHw = resolveGpuHardwareProfile(sess.selectedPod.gpuType, sess.selectedPod.gpuType, podVram)
    for (const [waitingRunId, waiter] of this.waitingForGpuRunners.entries()) {
      if (waitingRunId === sess.ownerRunId) continue
      if (podCost != null && podCost > waiter.maxUsdPerHour) continue
      const minVramGib = getRuntimeMinimumVramGib(waiter.workflowPreset, podHw)
      if (podVram != null && podVram > 0 && podVram < minVramGib) continue
      if (waiter.gpuAllowlist && waiter.gpuAllowlist.length > 0 && podGpuLower) {
        const matches = waiter.gpuAllowlist.some((g) => {
          const gl = g.toLowerCase()
          return podGpuLower.includes(gl) || gl.includes(podGpuLower)
        })
        if (!matches) continue
      }
      this.waitingForGpuRunners.delete(waitingRunId)
      const podId = sess.selectedPod.id
      this.releasePodOwnership(podId, sess.ownerRunId)
      this.assignPodOwnership(podId, waitingRunId, sess)
      if (sess.createdTempPodId) {
        this.tempPodRegistry.extendLifetimeForReuse(sess.createdTempPodId, {
          nextBatchRequestId: waiter.batchRequestId,
          nextProjectId: waiter.projectId,
          nextRunId: waitingRunId,
          extraMinutes: 30,
        })
      }
      waiter.resolveHandoff(sess)
      return true
    }
    return false
  }

  /** Lista IDs de Pods em uso ativo por OUTRAS produções (excluídos da Prioridade 1 para evitar colisão). */
  collectBusyPodIds(excludeRunId?: string | null): string[] {
    const busy = new Set<string>()
    for (const [podId, ownerRunId] of this.podOwnerRunByPodId.entries()) {
      if (!excludeRunId || ownerRunId !== excludeRunId) {
        busy.add(podId)
      }
    }
    try {
      for (const podId of this.bindingStore.listBusyPodIds(excludeRunId)) {
        busy.add(podId)
      }
    } catch {
      /* DB isolado */
    }
    try {
      for (const openRec of this.tempPodRegistry.listOpen()) {
        if (openRec.podId && (!excludeRunId || openRec.runId !== excludeRunId)) {
          busy.add(openRec.podId)
        }
      }
    } catch {
      /* DB isolado */
    }
    return [...busy]
  }

  /** Lista Network Volumes atualmente montados por OUTRAS produções ativas (`volumeId -> ownerRunId`). */
  collectBusyNetworkVolumeIds(excludeRunId?: string | null): Map<string, string> {
    const busy = new Map<string, string>()
    for (const sess of this.activeManagedSessions.values()) {
      const volId = sess.networkVolumeId?.trim()
      const owner = sess.ownerRunId?.trim()
      if (volId && (!excludeRunId || owner !== excludeRunId)) {
        busy.set(volId, owner || 'active_session')
      }
    }
    for (const [runId, sess] of this.activeSessionByRunId.entries()) {
      const volId = sess.networkVolumeId?.trim()
      if (volId && (!excludeRunId || runId !== excludeRunId)) {
        busy.set(volId, runId)
      }
    }
    try {
      for (const b of this.bindingStore.listActiveBindings()) {
        if (excludeRunId && b.runId === excludeRunId) continue
        const volId = b.storageVolumeId?.trim()
        if (
          volId &&
          b.storageMode === 'network_volume' &&
          (b.environmentState === 'provisioning' ||
            b.environmentState === 'preparing' ||
            b.environmentState === 'ready' ||
            b.environmentState === 'rendering')
        ) {
          busy.set(volId, b.runId)
        }
      }
    } catch {
      /* DB isolado */
    }
    return busy
  }

  /** Aguarda a conclusão da reconciliação de órfãos iniciada no boot (evita race com restore de filas). */
  async waitForBootOrphanRecovery(): Promise<void> {
    if (!this.bootOrphanRecoveryPromise) return
    await this.bootOrphanRecoveryPromise.catch(() => undefined)
  }

  private resolveSelectionPreferences(): {
    maxUsdPerHour: number
    strategy: RunpodSelectionStrategy
    useNetworkVolume: boolean
    volumeName: string
    volumeId: string | null
    useGlobalVolume: boolean
    globalVolumeName: string
    globalVolumeId: string | null
  } {
    if (this.deps.getSelectionPreferences) {
      const custom = this.deps.getSelectionPreferences()
      const customVolId = custom.volumeId?.trim() || null
      const customGlobalVolId = custom.globalVolumeId?.trim() || null
      return {
        maxUsdPerHour: clampRunpodMaxUsdPerHour(custom.maxUsdPerHour),
        strategy: custom.strategy,
        useNetworkVolume: custom.useNetworkVolume,
        volumeName:
          !custom.volumeName?.trim() || isLegacyLtx25VolumeName(custom.volumeName)
            ? LTX_2_3_PERSISTENT_VOLUME_NAME
            : custom.volumeName.trim(),
        volumeId: customVolId && customVolId.toLowerCase() !== 'fjs5vmf8c2' ? customVolId : null,
        useGlobalVolume: false,
        globalVolumeName:
          !custom.globalVolumeName?.trim() || isLegacyLtx25VolumeName(custom.globalVolumeName)
            ? LTX_2_3_GLOBAL_VOLUME_NAME
            : custom.globalVolumeName.trim(),
        globalVolumeId: customGlobalVolId,
      }
    }
    try {
      const cfg = sqliteComfyStore.getConfig()
      const savedName = cfg.runpodNetworkVolumeName?.trim() || ''
      const safeName =
        !savedName || isLegacyLtx25VolumeName(savedName) ? LTX_2_3_PERSISTENT_VOLUME_NAME : savedName
      const savedId = cfg.runpodNetworkVolumeId?.trim() || null
      const savedGlobalName = cfg.runpodGlobalVolumeName?.trim() || ''
      const safeGlobalName =
        !savedGlobalName || isLegacyLtx25VolumeName(savedGlobalName)
          ? LTX_2_3_GLOBAL_VOLUME_NAME
          : savedGlobalName
      const savedGlobalId = cfg.runpodGlobalVolumeId?.trim() || null
      return {
        maxUsdPerHour: clampRunpodMaxUsdPerHour(cfg.runpodMaxUsdPerHour),
        strategy: cfg.runpodSelectionStrategy ?? DEFAULT_RUNPOD_SELECTION_STRATEGY,
        useNetworkVolume: cfg.runpodUseNetworkVolume === true,
        volumeName: safeName,
        volumeId: savedId && savedId.toLowerCase() !== 'fjs5vmf8c2' ? savedId : null,
        useGlobalVolume: false,
        globalVolumeName: safeGlobalName,
        globalVolumeId: savedGlobalId,
      }
    } catch {
      return {
        maxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
        strategy: DEFAULT_RUNPOD_SELECTION_STRATEGY,
        useNetworkVolume: false,
        volumeName: LTX_2_3_PERSISTENT_VOLUME_NAME,
        volumeId: null,
        useGlobalVolume: false,
        globalVolumeName: LTX_2_3_GLOBAL_VOLUME_NAME,
        globalVolumeId: null,
      }
    }
  }

  /**
   * Encerra Pods temporários órfãos cuja propriedade está comprovada pelo registro persistente.
   * `boot`: chamado na abertura do Atlas (nenhum lote deste perfil está ativo). `expired`: periódico,
   * só Pods com prazo de vida vencido e sem lote ativo neste processo. Sem chave RunPod, não faz nada.
   */
  async recoverOrphanTemporaryPods(reason: 'boot' | 'expired') {
    const work = (async () => {
      if (
        process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1' ||
        process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === 'true' ||
        process.env.ATLAS_ISOLATED_TEST_INSTANCE === '1' ||
        process.env.ATLAS_ISOLATED_TEST_INSTANCE === 'true'
      ) {
        return []
      }
      if (this.tempPodRegistry.listOpen().length === 0) return []
      const apiKey = this.resolveApiKey()
      if (!apiKey) return []
      const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
      const watchdog = this.deps.watchdog ?? defaultRunpodPilotWatchdog
      const results = await this.tempPodRegistry.recoverOrphans({
        client: rp,
        reason,
        isPodInUse: (podId) => {
          if (
            this.podOwnerRunByPodId.has(podId) ||
            this.activeManagedSessions.has(podId) ||
            watchdog.listLeases().some((l) => l.podId === podId && !l.stopVerified)
          ) {
            return true
          }
          // No `boot`, `bindingStore` contém justamente o estado residual de um crash anterior:
          // não pode proteger o próprio Pod órfão contra encerramento!
          if (reason === 'boot') return false
          return this.bindingStore.listBusyPodIds().includes(podId)
        },
      })
      // Sincroniza `bindingStore` para Pods encerrados/órfãos (impede bindings fantasmas ocupando Pod/volume)
      for (const item of results) {
        if (!item.podId) continue
        if (
          item.outcome === 'terminated_orphan' ||
          item.outcome === 'already_gone' ||
          item.outcome === 'orphan_terminated'
        ) {
          try {
            const binding = this.bindingStore.getByPodId(item.podId)
            if (binding && binding.environmentState !== 'completed' && binding.environmentState !== 'terminated') {
              this.bindingStore.markTerminated(binding.runId, {
                finalState: 'terminated',
                detail: `Pod órfão ${item.podName} (${item.podId}) encerrado na reconciliação (${reason}).`,
              })
            }
          } catch {
            /* DB isolado */
          }
        }
      }
      return results
    })()
    if (reason === 'boot') {
      this.bootOrphanRecoveryPromise = work
    }
    return work
  }

  private resolveApiKey(): string {
    if (this.deps.getRunpodApiKey) return this.deps.getRunpodApiKey().trim()
    try {
      const fromStore = sqliteComfyStore.getRunpodApiKey().trim()
      if (fromStore) return fromStore
    } catch {
      /* fora do Electron ou DB sem chave */
    }
    return (process.env.RUNPOD_API_KEY ?? '').trim()
  }

  private resolveComfyAuthToken(): string {
    if (this.deps.getComfyAuthToken) return this.deps.getComfyAuthToken().trim()
    try {
      return sqliteComfyStore.getComfyAuthTokenSafe().trim()
    } catch {
      return ''
    }
  }

  private resolveHfToken(): string {
    if (this.deps.getHfToken) return normalizeHfToken(this.deps.getHfToken())
    try {
      return normalizeHfToken(sqliteComfyStore.getHfTokenSafe())
    } catch {
      return normalizeHfToken(process.env.HF_TOKEN ?? '')
    }
  }

  private resolveNetworkVolumePreference(): { useNetworkVolume: boolean; volumeName: string } {
    const prefs = this.resolveSelectionPreferences()
    return {
      useNetworkVolume: prefs.useNetworkVolume,
      volumeName: prefs.volumeName,
    }
  }

  private collectAtlasManagedPodIds(): string[] {
    const ids = new Set<string>(this.activeManagedSessions.keys())
    try {
      for (const entry of this.tempPodRegistry.listOpen()) {
        if (entry.podId) ids.add(entry.podId)
      }
    } catch {
      /* ignore */
    }
    return [...ids]
  }

  /**
   * Consulta somente leitura do billing oficial RunPod (`GET /v2/billing/pods`) separando
   * explicitamente custos de Pods temporários automatizados do AI Studio vs Pods manuais/outros.
   */
  async getRunpodBillingSnapshot(options?: {
    lastN?: number
    bucketSize?: 'hour' | 'day' | 'month'
    automatedPodIds?: Iterable<string>
  }): Promise<{
    available: boolean
    records: Array<{
      podId: string
      startTime?: string
      endTime?: string
      gpuAmount: number
      cpuAmount: number
      diskAmount: number
      totalAmount: number
    }>
    totalsByPod: Record<string, { gpuAmount: number; cpuAmount: number; diskAmount: number; totalAmount: number }>
    grandTotalUsd: number
    aiStudioAutomatedTotalUsd: number
    manualPodsTotalUsd: number
    podsClassification: Record<string, 'ai_studio_automated' | 'manual_or_other'>
    metadata?: Record<string, unknown>
    error?: string
  }> {
    const apiKey = this.resolveApiKey()
    if (!apiKey) {
      return {
        available: false,
        records: [],
        totalsByPod: {},
        grandTotalUsd: 0,
        aiStudioAutomatedTotalUsd: 0,
        manualPodsTotalUsd: 0,
        podsClassification: {},
        error: 'Chave API RunPod indisponível neste processo.',
      }
    }
    try {
      const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
      const [raw, livePods] = await Promise.all([
        rp.listPodBilling({
          lastN: options?.lastN ?? 48,
          bucketSize: options?.bucketSize ?? 'hour',
        }),
        typeof rp.listPods === 'function' ? rp.listPods().catch(() => []) : Promise.resolve([]),
      ])
      const automatedSet = new Set<string>(options?.automatedPodIds ?? [])
      for (const p of livePods) {
        if (isTemporaryPilotPodName(p.name)) automatedSet.add(p.id)
      }
      const totalsByPod: Record<
        string,
        { gpuAmount: number; cpuAmount: number; diskAmount: number; totalAmount: number }
      > = {}
      const records = (raw.records ?? []).map((r) => {
        const gpuAmount = Number(r.gpuAmount ?? r.gpu ?? 0) || 0
        const cpuAmount = Number(r.cpuAmount ?? r.cpu ?? 0) || 0
        const diskAmount = Number(r.diskAmount ?? r.disk ?? 0) || 0
        const totalAmount = Number(r.totalAmount ?? r.total ?? gpuAmount + cpuAmount + diskAmount) || 0
        const cur = totalsByPod[r.podId] ?? { gpuAmount: 0, cpuAmount: 0, diskAmount: 0, totalAmount: 0 }
        cur.gpuAmount = Number((cur.gpuAmount + gpuAmount).toFixed(6))
        cur.cpuAmount = Number((cur.cpuAmount + cpuAmount).toFixed(6))
        cur.diskAmount = Number((cur.diskAmount + diskAmount).toFixed(6))
        cur.totalAmount = Number((cur.totalAmount + totalAmount).toFixed(6))
        totalsByPod[r.podId] = cur
        return {
          podId: r.podId,
          startTime: r.startTime,
          endTime: r.endTime,
          gpuAmount,
          cpuAmount,
          diskAmount,
          totalAmount,
        }
      })
      const podsClassification: Record<string, 'ai_studio_automated' | 'manual_or_other'> = {}
      let aiStudioAutomatedTotalUsd = 0
      let manualPodsTotalUsd = 0
      for (const [podId, totals] of Object.entries(totalsByPod)) {
        const isAuto = automatedSet.has(podId)
        podsClassification[podId] = isAuto ? 'ai_studio_automated' : 'manual_or_other'
        if (isAuto) aiStudioAutomatedTotalUsd += totals.totalAmount
        else manualPodsTotalUsd += totals.totalAmount
      }
      const grandTotalUsd = Number(
        Object.values(totalsByPod)
          .reduce((sum, item) => sum + item.totalAmount, 0)
          .toFixed(6),
      )
      return {
        available: true,
        records,
        totalsByPod,
        grandTotalUsd,
        aiStudioAutomatedTotalUsd: Number(aiStudioAutomatedTotalUsd.toFixed(6)),
        manualPodsTotalUsd: Number(manualPodsTotalUsd.toFixed(6)),
        podsClassification,
        metadata: raw.metadata,
      }
    } catch (err) {
      return {
        available: false,
        records: [],
        totalsByPod: {},
        grandTotalUsd: 0,
        aiStudioAutomatedTotalUsd: 0,
        manualPodsTotalUsd: 0,
        podsClassification: {},
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  /**
   * Consulta somente leitura dos datacenters RunPod e Network Volumes existentes para planejar
   * armazenamento persistente `AtlasStudio-LTX25` considerando AMBAS as GPUs autorizadas
   * (`RTX PRO 4500 Blackwell 32 GB` e `RTX 6000 Ada 48 GB`) sem criar volumes nem gastar créditos.
   */
  async getRunpodDatacenterPlanSnapshot(): Promise<RunpodDatacenterPlanSnapshot> {
    const volumePlan = buildLtx25NetworkVolumePlan()
    const apiKey = this.resolveApiKey()
    if (!apiKey) {
      return {
        available: false,
        volumePlan,
        existingAtlasVolume: null,
        existingNetworkVolumes: [],
        recommendedDataCenters: [],
        error: 'Chave API RunPod indisponível neste processo.',
      }
    }
    try {
      const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
      const [volumesRaw, dataCentersRaw] = await Promise.all([
        typeof rp.listNetworkVolumes === 'function' ? rp.listNetworkVolumes().catch(() => []) : Promise.resolve([]),
        typeof rp.listDataCenters === 'function'
          ? rp.listDataCenters({ includeGpuAvailability: true }).catch(() => [])
          : Promise.resolve([]),
      ])
      const availScore = (raw: string | null | undefined): number => {
        const up = String(raw ?? '').toUpperCase()
        if (up === 'HIGH') return 3
        if (up === 'MEDIUM') return 2
        if (up === 'LOW') return 1
        return 0
      }
      const recommendedDataCenters = dataCentersRaw
        .map((dc) => {
          const gpus = Array.isArray(dc.gpuAvailability) ? dc.gpuAvailability : []
          const bw = gpus.find(
            (g) => /rtx\s*pro\s*4500/i.test(`${g.id} ${g.name ?? ''}`) && !/server/i.test(`${g.id} ${g.name ?? ''}`),
          )
          const bwSe = gpus.find((g) => /rtx\s*pro\s*4500.*server/i.test(`${g.id} ${g.name ?? ''}`))
          const ada = gpus.find((g) => /rtx\s*6000\s*ada/i.test(`${g.id} ${g.name ?? ''}`))
          const supportsNetworkVolume = Array.isArray(dc.networkVolumeTypes) && dc.networkVolumeTypes.length > 0
          const hasBlackwellHardware = Boolean(bw || bwSe)
          const hasAdaHardware = Boolean(ada)
          const bwScore = Math.max(availScore(bw?.availability), availScore(bwSe?.availability))
          const adaScore = availScore(ada?.availability)
          return {
            id: dc.id,
            name: dc.name ?? null,
            region: dc.region ?? null,
            supportsNetworkVolume,
            blackwellAvailability: bw?.availability ?? null,
            blackwellServerAvailability: bwSe?.availability ?? null,
            ada6000Availability: ada?.availability ?? null,
            hasBothAuthorizedGpus: hasBlackwellHardware && hasAdaHardware,
            _liveBoth: bwScore > 0 && adaScore > 0 ? 1 : 0,
            _totalScore: bwScore * 2 + adaScore * 2 + (hasBlackwellHardware && hasAdaHardware ? 5 : 0),
          }
        })
        .filter(
          (dc) =>
            dc.supportsNetworkVolume &&
            (dc.blackwellAvailability || dc.blackwellServerAvailability || dc.ada6000Availability),
        )
        .sort((a, b) => {
          if (b._liveBoth !== a._liveBoth) return b._liveBoth - a._liveBoth
          if (Number(b.hasBothAuthorizedGpus) !== Number(a.hasBothAuthorizedGpus)) {
            return Number(b.hasBothAuthorizedGpus) - Number(a.hasBothAuthorizedGpus)
          }
          if (b._totalScore !== a._totalScore) return b._totalScore - a._totalScore
          return a.id.localeCompare(b.id)
        })
        .slice(0, 30)
        .map(({ _liveBoth: _lb, _totalScore: _ts, ...clean }) => clean)

      const existingNetworkVolumes = volumesRaw.map((v) => ({
        id: v.id,
        name: v.name ?? null,
        sizeGb: v.size ?? null,
        dataCenter: v.dataCenter ?? null,
      }))
      const existingAtlasVolume =
        existingNetworkVolumes.find(
          (v) => String(v.name ?? '').trim().toLowerCase() === LTX_2_3_PERSISTENT_VOLUME_NAME.toLowerCase(),
        ) ?? null

      return {
        available: true,
        volumePlan,
        existingAtlasVolume,
        existingNetworkVolumes,
        recommendedDataCenters,
      }
    } catch (err) {
      return {
        available: false,
        volumePlan,
        existingAtlasVolume: null,
        existingNetworkVolumes: [],
        recommendedDataCenters: [],
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  /**
   * Cria ou reutiliza o Network Volume persistente `AtlasStudio-LTX25` EXCLUSIVAMENTE mediante
   * autorização explícita do usuário (`userAuthorizedExplicitly === true`), respeitando teto mensal
   * de armazenamento e selecionando o datacenter com melhor cobertura para RTX PRO 4500 Blackwell
   * e RTX 6000 Ada. Jamais expande ou exclui volumes automaticamente.
   */
  async ensurePersistentLtx25NetworkVolume(input: {
    projectRootDir?: string
    name?: string
    sizeGb: number
    maxMonthlyUsd: number
    dataCenter?: string
    userAuthorizedExplicitly: true
  }): Promise<{
    created: boolean
    volume: { id: string; name: string; sizeGb: number; dataCenter: string }
    estimatedMonthlyUsd: number
    selectionReason: string
  }> {
    if (input.userAuthorizedExplicitly !== true) {
      throw new Error('NETWORK_VOLUME_AUTHORIZATION_REQUIRED: criação de Network Volume exige autorização explícita.')
    }
    const name = (input.name?.trim() || LTX_2_3_PERSISTENT_VOLUME_NAME).trim()
    const sizeGb = Math.floor(Number(input.sizeGb))
    const estimatedMonthlyUsd = Number((sizeGb * 0.07).toFixed(2))
    if (sizeGb < 70 || estimatedMonthlyUsd > input.maxMonthlyUsd + 0.001) {
      throw new Error(
        `STORAGE_BUDGET_CAP_EXCEEDED: ${sizeGb} GB (US$ ${estimatedMonthlyUsd.toFixed(2)}/mês) viola o limite autorizado (US$ ${input.maxMonthlyUsd.toFixed(2)}/mês; mínimo operacional 70 GB).`,
      )
    }

    const apiKey = this.resolveApiKey()
    if (!apiKey) throw new Error('Chave API RunPod indisponível neste processo.')
    const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })

    // Idempotência absoluta: se `AtlasStudio-LTX25` já existir, reutiliza sem recriar nem expandir
    const snapshot = await this.getRunpodDatacenterPlanSnapshot()
    const existing = snapshot.existingNetworkVolumes.find(
      (v) => String(v.name ?? '').trim().toLowerCase() === name.toLowerCase(),
    )
    if (existing && existing.id && existing.dataCenter) {
      const existingSize = existing.sizeGb ?? sizeGb
      return {
        created: false,
        volume: {
          id: existing.id,
          name: existing.name ?? name,
          sizeGb: existingSize,
          dataCenter: existing.dataCenter,
        },
        estimatedMonthlyUsd: Number((existingSize * 0.07).toFixed(2)),
        selectionReason: `Network Volume permanente "${existing.name ?? name}" já existente em ${existing.dataCenter} (${existingSize} GB) — reutilizado sem recriação nem expansão.`,
      }
    }

    const chosenDc = input.dataCenter?.trim()
      ? snapshot.recommendedDataCenters.find((d) => d.id.toLowerCase() === input.dataCenter!.trim().toLowerCase()) ?? {
        id: input.dataCenter.trim(),
        name: input.dataCenter.trim(),
        region: null,
        supportsNetworkVolume: true,
        blackwellAvailability: null,
        blackwellServerAvailability: null,
        ada6000Availability: null,
        hasBothAuthorizedGpus: false,
      }
      : snapshot.recommendedDataCenters[0]

    if (!chosenDc?.id) {
      throw new Error(
        'Nenhum datacenter RunPod com suporte a Network Volume + RTX PRO 4500 Blackwell / RTX 6000 Ada disponível no momento.',
      )
    }

    if (
      process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1' ||
      process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === 'true'
    ) {
      throw new Error(
        'RUNPOD_PAID_PROVISIONING_FORBIDDEN: ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1 bloqueou a criação de Network Volume pago na RunPod.',
      )
    }

    const createdRaw = await rp.createNetworkVolume({
      name,
      size: sizeGb,
      dataCenter: chosenDc.id,
    })
    const volume = {
      id: createdRaw.id,
      name: createdRaw.name?.trim() || name,
      sizeGb: createdRaw.size ?? sizeGb,
      dataCenter: createdRaw.dataCenter?.trim() || chosenDc.id,
    }
    const selectionReason = chosenDc.hasBothAuthorizedGpus
      ? `Datacenter ${volume.dataCenter} selecionado com cobertura das duas GPUs autorizadas (Blackwell=${chosenDc.blackwellAvailability ?? chosenDc.blackwellServerAvailability ?? 'n/d'}, RTX 6000 Ada=${chosenDc.ada6000Availability ?? 'n/d'}).`
      : `Datacenter ${volume.dataCenter} selecionado pela melhor disponibilidade atual (Blackwell=${chosenDc.blackwellAvailability ?? chosenDc.blackwellServerAvailability ?? 'n/d'}, RTX 6000 Ada=${chosenDc.ada6000Availability ?? 'n/d'}).`

    if (input.projectRootDir) {
      writeAtomicJsonArtifact(input.projectRootDir, '10_Controle', 'network-volume-atlasstudio-ltx25.json', {
        createdAt: new Date().toISOString(),
        volume,
        estimatedMonthlyUsd: Number((volume.sizeGb * 0.07).toFixed(2)),
        maxMonthlyUsdAuthorized: input.maxMonthlyUsd,
        neverAutoDeleteVolume: true,
        neverAutoExpandVolume: true,
        selectionReason,
        evaluatedDataCenters: snapshot.recommendedDataCenters.slice(0, 10),
      })
    }

    return {
      created: true,
      volume,
      estimatedMonthlyUsd: Number((volume.sizeGb * 0.07).toFixed(2)),
      selectionReason,
    }
  }

  /**
   * Consulta SOMENTE LEITURA de seleção inteligente de GPU RunPod (jamais cria, inicia ou modifica Pods/volumes).
   * Avalia Prioridade 1 (Pod Atlas ativo), Prioridade 2 (Storage compatível LTX-2.3) e Prioridade 3 (outros datacenters),
   * aplicando teto absoluto US$ 1,11/h, requisitos de VRAM/CUDA do workflow e histórico real do Atlas.
   */
  async previewIntelligentGpuSelection(input?: {
    targetPreset?: LtxPresetRuntimeId
    useNetworkVolume?: boolean
    preferredStorageName?: string
    useGlobalVolume?: boolean
    preferredGlobalVolumeName?: string
    maxUsdPerHour?: number
    strategy?: RunpodSelectionStrategy
    sceneCountEstimate?: number
    explicitDataCenterFilter?: string[]
  }): Promise<{
    runpodApiKeyAvailable: boolean
    plan: RunpodSelectionPlan | null
    liveState: RunpodGpuSelectionLiveState
    error?: string
  }> {
    const prefs = this.resolveSelectionPreferences()
    const targetPreset: LtxPresetRuntimeId = input?.targetPreset ?? 'ltx-2.3-hq-a'
    const effectiveMaxUsdPerHour = clampRunpodMaxUsdPerHour(input?.maxUsdPerHour ?? prefs.maxUsdPerHour)
    const effectiveStrategy = input?.strategy ?? prefs.strategy
    const effectiveUseNetworkVolume = input?.useNetworkVolume ?? prefs.useNetworkVolume
    const preferredStorageName =
      input?.preferredStorageName?.trim() && !isLegacyLtx25VolumeName(input.preferredStorageName)
        ? input.preferredStorageName.trim()
        : prefs.volumeName
    // Ignora preferências e pedidos legados ao planejar novas contratações.
    const effectiveUseGlobalVolume = false
    const preferredGlobalVolumeName =
      input?.preferredGlobalVolumeName?.trim() && !isLegacyLtx25VolumeName(input.preferredGlobalVolumeName)
        ? input.preferredGlobalVolumeName.trim()
        : prefs.globalVolumeName

    const apiKey = this.resolveApiKey()
    if (!apiKey) {
      const current = this.telemetryStore.getLiveState()
      const fallbackState: RunpodGpuSelectionLiveState = {
        ...current,
        updatedAt: new Date().toISOString(),
        source: current.source === 'active_execution' ? 'active_execution' : 'read_only_preview',
        maxUsdPerHour: effectiveMaxUsdPerHour,
        absoluteMaxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
        strategy: effectiveStrategy,
        useNetworkVolume: effectiveUseNetworkVolume,
        preferredStorageName,
        workflowPreset: targetPreset,
        minVramGb: getWorkflowMinimumVramGb(targetPreset),
        error: 'Chave API RunPod indisponível neste processo.',
      }
      if (current.source !== 'active_execution') {
        this.telemetryStore.updateLiveState(fallbackState)
      }
      return {
        runpodApiKeyAvailable: false,
        plan: null,
        liveState: fallbackState,
        error: 'Chave API RunPod indisponível neste processo.',
      }
    }

    try {
      const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
      const [podsRaw, catalogRaw, volumesRaw, globalVolumesRaw, dataCentersRaw] = await Promise.all([
        typeof rp.listPods === 'function' ? rp.listPods().catch(() => []) : Promise.resolve([]),
        typeof rp.listGpuTypes === 'function' ? rp.listGpuTypes({ includeAvailability: true }) : Promise.resolve([]),
        effectiveUseNetworkVolume && typeof rp.listNetworkVolumes === 'function'
          ? rp.listNetworkVolumes().catch(() => [])
          : Promise.resolve([]),
        effectiveUseGlobalVolume && typeof rp.listGlobalVolumes === 'function'
          ? rp.listGlobalVolumes().catch(() => [])
          : Promise.resolve([]),
        typeof rp.listDataCenters === 'function'
          ? rp.listDataCenters({ includeGpuAvailability: true }).catch(() => [])
          : Promise.resolve([]),
      ])

      const telemetryByGpu = this.telemetryStore.getAggregatedMetrics(targetPreset)
      const plan = planIntelligentRunpodGpuSelection({
        workflowPreset: targetPreset,
        maxUsdPerHour: effectiveMaxUsdPerHour,
        strategy: effectiveStrategy,
        useNetworkVolume: effectiveUseNetworkVolume,
        preferredStorageName,
        explicitNetworkVolumeId: prefs.volumeId ?? undefined,
        useGlobalVolume: effectiveUseGlobalVolume,
        preferredGlobalVolumeName,
        explicitGlobalVolumeId: prefs.globalVolumeId ?? undefined,
        explicitDataCenterFilter: input?.explicitDataCenterFilter,
        pods: podsRaw.map((p) => summarizeV2Pod(p)),
        gpuCatalog: catalogRaw.map((g) => summarizeGpuType(g)),
        networkVolumes: volumesRaw.map((v) => summarizeNetworkVolume(v)),
        globalVolumes: globalVolumesRaw.map((v) => summarizeGlobalVolume(v)),
        dataCenters: dataCentersRaw,
        atlasManagedPodIds: this.collectAtlasManagedPodIds(),
        busyPodIds: this.collectBusyPodIds(),
        isAtlasManagedPodName: isTemporaryPilotPodName,
        telemetryByGpu,
        requiredModels: LTX_2_3_VERIFIED_MODEL_MANIFEST,
        sceneCountEstimate: input?.sceneCountEstimate ?? 4,
      })

      const liveState = buildRunpodGpuSelectionLiveStateFromPlan(plan, {
        source: 'read_only_preview',
      })
      const currentLive = this.telemetryStore.getLiveState()
      if (currentLive.source !== 'active_execution') {
        this.telemetryStore.updateLiveState(liveState)
      }
      const mergedLiveState: RunpodGpuSelectionLiveState =
        currentLive.source === 'active_execution' && (currentLive.activeEnvironments?.length ?? 0) > 0
          ? {
              ...liveState,
              source: 'active_execution',
              activeEnvironments: currentLive.activeEnvironments,
              activeGpuCount: currentLive.activeGpuCount,
              aggregateHourlyCostUsd: currentLive.aggregateHourlyCostUsd,
            }
          : liveState
      return {
        runpodApiKeyAvailable: true,
        plan,
        liveState: mergedLiveState,
      }
    } catch (err) {
      const safeErr = sanitizeSecretsFromText(err instanceof Error ? err.message : String(err), [apiKey])
      const current = this.telemetryStore.getLiveState()
      const errState: RunpodGpuSelectionLiveState = {
        ...current,
        updatedAt: new Date().toISOString(),
        maxUsdPerHour: effectiveMaxUsdPerHour,
        strategy: effectiveStrategy,
        useNetworkVolume: effectiveUseNetworkVolume,
        preferredStorageName,
        workflowPreset: targetPreset,
        minVramGb: getWorkflowMinimumVramGb(targetPreset),
        error: safeErr,
      }
      if (current.source !== 'active_execution') {
        this.telemetryStore.updateLiveState(errState)
      }
      return {
        runpodApiKeyAvailable: true,
        plan: null,
        liveState: errState,
        error: safeErr,
      }
    }
  }

  /**
   * Cotação SOMENTE LEITURA da sessão temporária LTX-2.3 (nada é criado): catálogo dinâmico de GPUs
   * elegíveis (≤ US$ 1,11/h, VRAM e arquitetura compatíveis, sem lista fixa de modelos), na ordem
   * inteligente de escolha, e o Network Volume compatível (jamais `AtlasStudio-LTX25` sem autorização).
   */
  async quoteLtx25TemporaryGpuSession(input?: {
    useNetworkVolume?: boolean
    targetPreset?: LtxPresetRuntimeId
    maxUsdPerHour?: number
    strategy?: RunpodSelectionStrategy
  }): Promise<{
    runpodApiKeyAvailable: boolean
    gpuOptions: Array<{
      gpuId: string
      memoryGb: number | null
      costPerHr: number
      availability: string
      dataCenterId?: string | null
      priorityTier?: 1 | 2 | 3
      validationStatus?: string
      summaryReason?: string
    }>
    networkVolume: { id: string; name: string; sizeGb: number | null; dataCenter: string | null } | null
    useNetworkVolume: boolean
    selectionPlan?: RunpodSelectionPlan | null
    error?: string
  }> {
    const prefs = this.resolveSelectionPreferences()
    const useNetworkVolume = input?.useNetworkVolume ?? prefs.useNetworkVolume
    const targetPreset: LtxPresetRuntimeId = input?.targetPreset ?? 'ltx-2.3-hq-a'
    const effectiveMaxUsdPerHour = clampRunpodMaxUsdPerHour(input?.maxUsdPerHour ?? prefs.maxUsdPerHour)
    const effectiveStrategy = input?.strategy ?? prefs.strategy
    const apiKey = this.resolveApiKey()
    if (!apiKey) {
      return {
        runpodApiKeyAvailable: false,
        gpuOptions: [],
        networkVolume: null,
        useNetworkVolume,
        selectionPlan: null,
        error: 'Chave API RunPod indisponível.',
      }
    }
    try {
      const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
      const [catalogRaw, vols, globalVols, dataCentersRaw] = await Promise.all([
        typeof rp.listGpuTypes === 'function' ? rp.listGpuTypes({ includeAvailability: true }) : Promise.resolve([]),
        useNetworkVolume && typeof rp.listNetworkVolumes === 'function'
          ? rp.listNetworkVolumes().catch(() => [])
          : Promise.resolve([]),
        prefs.useGlobalVolume && typeof rp.listGlobalVolumes === 'function'
          ? rp.listGlobalVolumes().catch(() => [])
          : Promise.resolve([]),
        typeof rp.listDataCenters === 'function'
          ? rp.listDataCenters({ includeGpuAvailability: true }).catch(() => [])
          : Promise.resolve([]),
      ])
      const plan = planIntelligentRunpodGpuSelection({
        workflowPreset: targetPreset,
        maxUsdPerHour: effectiveMaxUsdPerHour,
        strategy: effectiveStrategy,
        useNetworkVolume,
        preferredStorageName: prefs.volumeName,
        explicitNetworkVolumeId: prefs.volumeId ?? undefined,
        useGlobalVolume: prefs.useGlobalVolume,
        preferredGlobalVolumeName: prefs.globalVolumeName,
        explicitGlobalVolumeId: prefs.globalVolumeId ?? undefined,
        pods: [],
        gpuCatalog: catalogRaw.map((g) => summarizeGpuType(g)),
        networkVolumes: vols.map((v) => summarizeNetworkVolume(v)),
        globalVolumes: globalVols.map((v) => summarizeGlobalVolume(v)),
        dataCenters: dataCentersRaw,
        telemetryByGpu: this.telemetryStore.getAggregatedMetrics(targetPreset),
        requiredModels: LTX_2_3_VERIFIED_MODEL_MANIFEST,
      })

      // Deduplica por gpuId mantendo o candidato de maior pontuação para a visualização de cotação
      const seenGpu = new Set<string>()
      const gpuOptions: Array<{
        gpuId: string
        memoryGb: number | null
        costPerHr: number
        availability: string
        dataCenterId?: string | null
        priorityTier?: 1 | 2 | 3
        validationStatus?: string
        summaryReason?: string
      }> = []
      for (const c of plan.candidates) {
        const key = c.gpuId.toLowerCase()
        if (seenGpu.has(key)) continue
        seenGpu.add(key)
        gpuOptions.push({
          gpuId: c.gpuId,
          memoryGb: c.vramGb,
          costPerHr: c.confirmedHourlyPriceUsd,
          availability: c.availability,
          dataCenterId: c.dataCenterId,
          priorityTier: c.priorityTier,
          validationStatus: c.validationStatus,
          summaryReason: c.summaryReason,
        })
      }

      const compatVol = plan.compatibleStorage
      return {
        runpodApiKeyAvailable: true,
        gpuOptions,
        networkVolume: compatVol
          ? {
              id: compatVol.volumeId,
              name: compatVol.volumeName,
              sizeGb: compatVol.sizeGb,
              dataCenter: compatVol.dataCenterId,
            }
          : null,
        useNetworkVolume,
        selectionPlan: plan,
      }
    } catch (err) {
      return {
        runpodApiKeyAvailable: true,
        gpuOptions: [],
        networkVolume: null,
        useNetworkVolume,
        selectionPlan: null,
        error: sanitizeSecretsFromText(err instanceof Error ? err.message : String(err), [apiKey]),
      }
    }
  }

  async preflightRunpodAndComfy(input?: {
    targetPreset?: LtxPresetRuntimeId
    preferredPodId?: string
    authorizedPodIds?: string[]
    knownLtx23ReadyPodIds?: string[]
    comfyBaseUrlOverride?: string
  }): Promise<{
    runpodApiKeyAvailable: boolean
    comfyDirectUrlAvailable: boolean
    pod: {
      id: string
      name: string
      status: string
      gpuType: string | null
      vramGb?: number | null
      costPerHr: number | null
      comfyUrl: string | null
      selectionReasons?: string[]
    } | null
    fallbackPods?: Array<{
      id: string
      name: string
      status: string
      gpuType: string | null
      vramGb?: number | null
      costPerHr: number | null
      comfyUrl: string | null
      selectionReasons?: string[]
    }>
    rankedCandidates?: RankedRunpodPodCandidate[]
    comfyReachable: boolean
    error?: string
  }> {
    const directUrl = input?.comfyBaseUrlOverride?.trim() || ''
    if (directUrl) {
      try {
        const client =
          this.deps.createComfyClient?.(directUrl, this.resolveComfyAuthToken()) ??
          new ComfyClient(directUrl, { authToken: this.resolveComfyAuthToken() })
        // Link do usuário ("Meu ComfyUI"): um 502 passageiro do túnel não derruba mais o lote inteiro.
        await retryTransientRunpodCall(() => client.systemStatsRaw(), {
          delaysMs: this.deps.comfyDirectTransientRetryDelaysMs ?? COMFY_DIRECT_TRANSIENT_RETRY_DELAYS_MS,
          onRetry: ({ attempt, totalAttempts, waitMs, error }) =>
            logger.warn('ai_studio.comfy_direct.unreachable_retry', {
              step: 'system_stats',
              attempt,
              totalAttempts,
              waitMs,
              error: error.slice(0, 300),
            }),
        })
        return {
          runpodApiKeyAvailable: Boolean(this.resolveApiKey()),
          comfyDirectUrlAvailable: true,
          pod: null,
          comfyReachable: true,
        }
      } catch (err) {
        return {
          runpodApiKeyAvailable: Boolean(this.resolveApiKey()),
          comfyDirectUrlAvailable: false,
          pod: null,
          comfyReachable: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    }

    const apiKey = this.resolveApiKey()
    if (!apiKey) {
      return {
        runpodApiKeyAvailable: false,
        comfyDirectUrlAvailable: false,
        pod: null,
        comfyReachable: false,
        error:
          'Chave API RunPod indisponível neste processo (chave do modo manual protegida por DPAPI/Electron).',
      }
    }

    try {
      const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
      const [pods, gpuCatalogRaw] = await Promise.all([
        rp.listPods(),
        typeof rp.listGpuTypes === 'function'
          ? rp.listGpuTypes({ includeAvailability: false }).catch(() => [])
          : Promise.resolve([]),
      ])
      const summarized = pods.map((p) => summarizeV2Pod(p))
      const catalog = gpuCatalogRaw.map((g) => summarizeGpuType(g))
      let configuredPodId: string | null = null
      try {
        const cfg = sqliteComfyStore.getConfig()
        configuredPodId =
          cfg.runpodPreferredPodId?.trim() ||
          cfg.baseUrl?.match(/https?:\/\/([a-z0-9]+)-8188\.proxy\.runpod\.net/i)?.[1] ||
          null
      } catch {
        configuredPodId = null
      }
      const preferredId = input?.preferredPodId?.trim() || configuredPodId
      const targetPreset: LtxPresetRuntimeId = input?.targetPreset ?? 'ltx-2.3-hq-a'
      const effectiveMaxUsdPerHour = this.resolveSelectionPreferences().maxUsdPerHour
      const minVramGb = getWorkflowMinimumVramGb(targetPreset)
      const ranked = rankCompatibleRunpodPodsForLipsync(summarized, {
        catalog,
        preferredPodId: preferredId,
        authorizedPodIds: input?.authorizedPodIds,
        knownLtx23ReadyPodIds: input?.knownLtx23ReadyPodIds,
        targetPreset,
        maxCostPerHr: effectiveMaxUsdPerHour,
      })

      const preferred = ranked[0] ?? null
      if (!preferred) {
        return {
          runpodApiKeyAvailable: true,
          comfyDirectUrlAvailable: false,
          pod: null,
          fallbackPods: [],
          rankedCandidates: [],
          comfyReachable: false,
          error: `Nenhum Pod RunPod compatível com ${targetPreset.toUpperCase()} (porta 8188, VRAM ≥ ${minVramGb} GB${targetPreset === 'ltx-2.3-hq-a' ? ' ou RTX PRO 4500 SE' : ''} e ≤ US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h) encontrado na conta.`,
        }
      }

      const comfyUrl = preferred.comfyUrl || comfyRunpodProxyUrl(preferred.id)
      const isRunning = String(preferred.status ?? '').toUpperCase() === 'RUNNING'
      let comfyReachable = false
      if (isRunning) {
        try {
          const client =
            this.deps.createComfyClient?.(comfyUrl, this.resolveComfyAuthToken()) ??
            new ComfyClient(comfyUrl, { authToken: this.resolveComfyAuthToken() })
          await client.systemStatsRaw()
          comfyReachable = true
        } catch {
          comfyReachable = false
        }
      }

      const fallbackPods = ranked.slice(1).map((p) => ({
        id: p.id,
        name: p.name,
        status: p.status,
        gpuType: p.gpuType,
        vramGb: p.vramGb,
        costPerHr: p.costPerHr,
        comfyUrl: p.comfyUrl,
        selectionReasons: p.selectionReasons,
      }))

      return {
        runpodApiKeyAvailable: true,
        comfyDirectUrlAvailable: comfyReachable,
        pod: {
          id: preferred.id,
          name: preferred.name,
          status: preferred.status,
          gpuType: preferred.gpuType,
          vramGb: preferred.vramGb,
          costPerHr: preferred.costPerHr,
          comfyUrl,
          selectionReasons: preferred.selectionReasons,
        },
        fallbackPods,
        rankedCandidates: ranked,
        comfyReachable,
      }
    } catch (err) {
      return {
        runpodApiKeyAvailable: true,
        comfyDirectUrlAvailable: false,
        pod: null,
        comfyReachable: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async executeLipsyncGeneration(input: {
    requestId: string
    ownerUserId: string
    projectId: string
    runId: string
    /** Opcional/legado: apenas para telemetria; execução sem tetos financeiros manuais. */
    approval?: AiStudioApproval | null
    sceneNumber: number
    sceneId: string
    prompt: string
    /** Origem do prompt enviado; gravada em `qcReport.promptProvenance` do asset. */
    promptProvenance?: Record<string, unknown> | null
    /** Seed fixa (experimento controlado: mesmo frame, áudio e seed entre variantes). Ausente = seed aleatória. */
    seedOverride?: number | null
    imagePath: string
    audioPath: string
    audioDurationSec: number
    ltxInputBinding?: LtxSceneInputBinding
    workflowSelection?: LipsyncWorkflowSelection
    preferredPodId?: string
    authorizedPodIds?: string[]
    allowTemporaryPodCreation?: boolean
    temporaryPodGpuAllowlist?: string[]
    terminateTemporaryPodOnFinish?: boolean
    useNetworkVolume?: boolean
    networkVolumeId?: string
    useGlobalVolume?: boolean
    globalVolumeId?: string
    dataCenterIds?: string[]
    /**
     * Quando `true` (padrão no LTX-2.5 com Pod temporário autorizado e sem `authorizedPodIds` explícito),
     * protege integralmente todos os Pods manuais/pré-existentes do usuário (ex.: RTX 6000 Ada manual)
     * operando exclusivamente em 1 Pod temporário isolado gerenciado pela automação + `AtlasStudio-LTX25`.
     */
    isolatedAutomatedPodOnly?: boolean
    comfyBaseUrlOverride?: string
    keepPodAliveForBatch?: boolean
    estimatedUsd?: number
    /** Teto horário opcional (sempre limitado ao teto absoluto US$ 1,11/h). */
    maxUsdPerHour?: number
    /** Teto financeiro explícito da produção em USD (opcional). */
    maxRunpodBudgetUsd?: number | null
    /** Quando `false`, impede montagem concorrente do mesmo Network Volume em `/workspace`. */
    allowConcurrentSharedNetworkVolumeMount?: boolean
    /** Quando `true`, impede troca silenciosa de Network Volume para disco efêmero. */
    preventSilentStorageFallback?: boolean
    /** Limite máximo de duração customizado da produção (opcional). */
    maxDurationSec?: number | null
    /** Estratégia de classificação inteligente de GPUs RunPod. */
    selectionStrategy?: RunpodSelectionStrategy
    /** Sinal opcional para cancelar espera automática por disponibilidade de GPU. */
    abortSignal?: AbortSignal
    /** Estimativa de cenas do lote para cálculo de custo total e prioridade de download. */
    sceneCountEstimate?: number
    /** Uso interno de `executeLipsyncBatch`: reaproveita sessão de GPU já provisionada sem novo download. */
    reuseSession?: ActiveLipsyncGpuSession
    /** Uso interno de `executeLipsyncBatch`: delega desligamento/exclusão do Pod ao encerramento do lote. */
    deferLifecycleCleanupToCaller?: boolean
    /** Uso interno de `executeLipsyncBatch`: reporta imediatamente o vínculo do Pod recém-criado (antes do boot concluir). */
    onPodBound?: (info: {
      podId: string
      podName: string
      gpuType: string | null
      costPerHr: number | null
      dataCenterId: string | null
      storageMode: string
      storageVolumeId: string | null
    }) => void
    /** Uso interno de `executeLipsyncBatch`: reporta estado da sessão ativa em RAM (sem persistir segredos). */
    onSessionState?: (session: ActiveLipsyncGpuSession) => void
    /** Uso interno de `executeLipsyncBatch`: reporta transições explícitas de fase (`preparing` → `generating` → `importing`). */
    onPhaseChange?: (
      phase: 'preparing' | 'generating' | 'importing',
      info: { stageLabel: string; progressPercent: number | null; providerJobId?: string | null },
    ) => void
    /** Uso interno de `executeLipsyncBatch`: libera o slot de geração assim que o ComfyUI termina (antes do download/importação). */
    onGenerationSlotReleased?: () => void
    /** ID remoto de execução ComfyUI pré-existente para recuperar download interrompido sem regerar na GPU. */
    resumeProviderJobId?: string | null
  }): Promise<ToolResultEnvelope> {
    if (!fs.existsSync(input.imagePath)) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'SCENE_IMAGE_MISSING', message: `Frame inicial não encontrado: ${input.imagePath}` },
      }
    }
    if (!fs.existsSync(input.audioPath)) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'SCENE_AUDIO_MISSING', message: `Áudio WAV da cena não encontrado: ${input.audioPath}` },
      }
    }

    // Bloqueio preventivo LTX-2.5 na camada de execução:
    // um frame rejeitado (ex.: descaracterização do artista no QC multimodal) JAMAIS sobe para GPU/RunPod.
    const registeredFrames = aiStudioRepository
      .listSceneAssetsByRun(input.runId, input.ownerUserId)
      .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'frame_image')
      .sort((a, b) => b.version - a.version)
    if (registeredFrames.length > 0) {
      const normInputImage = path.resolve(input.imagePath).toLowerCase()
      const matchedFrame =
        registeredFrames.find((a) => path.resolve(a.localPath).toLowerCase() === normInputImage) ??
        registeredFrames[0]
      const ltxEligibility = evaluateSceneFrameLtx25Eligibility(matchedFrame)
      if (!ltxEligibility.allowed) {
        return {
          status: 'conflict',
          requestId: input.requestId,
          error: {
            code: ltxEligibility.code ?? 'SCENE_FRAME_REJECTED_FOR_LTX25',
            message:
              ltxEligibility.reason ||
              `Frame da cena ${input.sceneId} foi rejeitado no QC visual e está bloqueado para o LTX-2.5.`,
          },
          data: {
            ltxEligibility,
            blockedFrameAssetId: matchedFrame?.id ?? null,
          },
        }
      }
    }

    const binding = input.ltxInputBinding
    const assertCurrentBinding = () => {
      if (!binding) return
      const run = aiStudioRepository.getRun(input.runId)
      const currentScene = aiStudioRepository.listStoryboardScenes(input.runId, input.ownerUserId)
        .find((s) => s.sceneNumber === binding.sceneNumber)
      const currentFrame = aiStudioRepository.getSceneAsset(binding.frameAssetId)
      const track = run ? getRunMasterTrack(run) : null
      if (!run || run.ownerUserId !== input.ownerUserId || run.projectId !== input.projectId ||
          binding.runId !== input.runId || binding.projectId !== input.projectId ||
          binding.sceneId !== input.sceneId || binding.sceneNumber !== input.sceneNumber ||
          !currentScene || String(currentScene.attributes?.sceneId || `S${String(currentScene.sceneNumber).padStart(2, '0')}`) !== binding.sceneId ||
          currentScene.genStartSec !== binding.genStartSec || currentScene.genEndSec !== binding.genEndSec ||
          currentScene.editStartSec !== binding.editStartSec || currentScene.editEndSec !== binding.editEndSec ||
          currentScene.syncOffsetSec !== binding.syncOffsetSec ||
          !currentFrame || !isFrameBoundToScene(currentFrame, run, currentScene, binding.sceneId) ||
          currentFrame.version !== binding.frameVersion ||
          currentFrame.sha256 !== binding.frameSha256 ||
          path.resolve(currentFrame.localPath) !== path.resolve(input.imagePath) ||
          !evaluateSceneFrameLtx25Eligibility(currentFrame).allowed ||
          !track || track.id !== binding.trackId || ltxFileSha256(track.originalPath) !== binding.masterSha256 ||
          resolveProductionLtxPreset(run.lipsyncWorkflowPreset) !== resolveProductionLtxPreset(input.workflowSelection?.preset)) {
        throw new Error('LTX_INPUT_CHANGED: a versão do run, frame, janela, preset ou master mudou. Prepare a cena novamente.')
      }
      assertBoundLtxFiles(binding, input.imagePath, input.audioPath)
    }
    try {
      assertCurrentBinding()
    } catch (err) {
      return { status: 'conflict', requestId: input.requestId, error: { code: 'LTX_INPUT_CHANGED', message: String(err) } }
    }

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }

    // Presets suportados: LTX-2.3 HQ-A (1600×896 padrão), HQ-B (1920×1088), HQ-C DEV (Experimental) e Original (1280×704).
    const profile = resolveLipsyncWorkflowProfile(
      input.workflowSelection ?? DEFAULT_AI_STUDIO_LIPSYNC_WORKFLOW_SELECTION,
    )
    const targetPreset: LtxPresetRuntimeId = isComfyBuiltInPreset(profile.selection.preset)
      ? profile.selection.preset
      : 'ltx-2.3-hq-a'
    const targetPresetLabel = targetPreset.toUpperCase()
    const officialDockerImage = getOfficialLtxDockerImage(targetPreset)
    const tempPodPrefix = LTX_2_3_TEMPORARY_POD_NAME_PREFIX
    const measuredAudioDuration = binding?.audioDurationSec ?? input.audioDurationSec
    const durationSec = comfyDurationSeconds(measuredAudioDuration, 1) ?? Math.max(2, Math.ceil(measuredAudioDuration))
    const frameMath = resolveWorkflowFrameMath(profile, durationSec)
    if (binding && (!frameMath.resolved || frameMath.satisfies8nPlus1Rule !== true)) {
      return { status: 'fatal_error', requestId: input.requestId, error: { code: 'LTX_FRAME_PLAN_INVALID', message: 'O workflow não satisfez a regra 8n+1.' } }
    }
    // 2ª guarda determinística de duração (BUG-P03-05 / T11 / T12): valida teto do catálogo e limite customizado no despacho.
    if (profile.selection.preset !== 'custom') {
      const bounds = getLtxVersionSpec(targetPreset).cutDurationBounds
      const catalogMaxSec = bounds.catalogMaxSec ?? bounds.maxValidatedSec
      const customMaxSec =
        typeof input.maxDurationSec === 'number' && Number.isFinite(input.maxDurationSec) && input.maxDurationSec > 0
          ? input.maxDurationSec
          : null
      const effectiveMaxSec = customMaxSec != null ? Math.min(catalogMaxSec, customMaxSec) : catalogMaxSec
      if (durationSec > effectiveMaxSec) {
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'LTX_DURATION_EXCEEDS_WORKFLOW_LIMIT',
            message: `Duração da cena ${input.sceneId} (${durationSec}s; áudio ${measuredAudioDuration.toFixed(2)}s) excede o limite de ${effectiveMaxSec}s do workflow ${targetPresetLabel}.`,
          },
        }
      }
      if (binding && durationSec < bounds.minSec) {
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'LTX_DURATION_BELOW_WORKFLOW_MIN',
            message: `Duração da cena ${input.sceneId} (${durationSec}s; áudio ${measuredAudioDuration.toFixed(2)}s) está abaixo do mínimo de ${bounds.minSec}s do workflow ${targetPresetLabel}.`,
          },
        }
      }
    }
    const seed =
      typeof input.seedOverride === 'number' && Number.isInteger(input.seedOverride) && input.seedOverride >= 0
        ? input.seedOverride
        : randomComfySeed()
    const batchKey = crypto
      .createHash('sha256')
      .update(`${input.runId}:${input.requestId}`)
      .digest('hex')
      .slice(0, 8)
    const uploadImgName = comfyUploadName(batchKey, input.sceneNumber, path.extname(input.imagePath) || '.png')
    const uploadAudName = comfyUploadName(batchKey, input.sceneNumber, path.extname(input.audioPath) || '.wav')
    const sceneInput = {
      imageName: uploadImgName,
      audioName: uploadAudName,
      prompt: input.prompt,
      duration: durationSec,
      seed,
      outputPrefix: comfyOutputPrefix(batchKey, input.sceneNumber),
      enhancePrompt: false,
    }
    const fixedCheck = verifyWorkflowCompilationPreservesFixedParameters(profile, sceneInput)
    if (!fixedCheck.fixedParametersPreserved) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'WORKFLOW_FIXED_PARAMETERS_ALTERED',
          message: `Compilação alterou campos não permitidos: ${fixedCheck.unexpectedChangedFieldPaths.join(', ')}`,
        },
      }
    }

    const jobManager = this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager
    const watchdog = this.deps.watchdog ?? defaultRunpodPilotWatchdog
    const asyncJob = await jobManager.createOrResumeJob({
      requestId: input.requestId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      toolName: 'comfy_generate_lipsync',
      targetRefId: input.sceneId,
      sceneNumber: input.sceneNumber,
      initialStageLabel: input.reuseSession
        ? `Reutilizando sessão GPU ${targetPresetLabel} (${input.reuseSession.selectedPod?.name ?? 'ativa'})`
        : `Preflight ComfyUI (${profile.profileId})`,
    })

    const projectRootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)
    const podInventoryCache = readPodLtx23InventoryCache(projectRootDir)
    const knownReadyPodIds = Object.values(podInventoryCache)
      .filter(
        (entry) =>
          entry.nodesOk &&
          entry.allModelsReady &&
          (entry.preset === targetPreset || (!entry.preset && targetPreset === 'ltx-2.3')),
      )
      .map((entry) => entry.podId)

    const reusedSession = input.reuseSession ?? null
    // Proteção absoluta de Pods manuais em uso simultâneo: no LTX-2.5 com criação de Pod temporário
    // autorizada (e sem lista explícita de Pods pré-existentes), NUNCA inspeciona nem envia workflows
    // para Pods manuais do usuário (ex.: RTX 6000 Ada manual ligada).
    const isolatedAutomatedMode =
      input.isolatedAutomatedPodOnly ??
      (Boolean(input.allowTemporaryPodCreation) &&
        !(input.authorizedPodIds && input.authorizedPodIds.length > 0))
    const preflight = reusedSession
      ? {
        runpodApiKeyAvailable: true,
        comfyDirectUrlAvailable: true,
        pod: reusedSession.selectedPod,
        fallbackPods: [],
        rankedCandidates: [],
        comfyReachable: true,
      }
      : isolatedAutomatedMode && !input.comfyBaseUrlOverride
        ? {
          runpodApiKeyAvailable: Boolean(this.resolveApiKey()),
          comfyDirectUrlAvailable: false,
          pod: null,
          fallbackPods: [],
          rankedCandidates: [],
          comfyReachable: false,
        }
        : await this.preflightRunpodAndComfy({
          targetPreset,
          preferredPodId: input.preferredPodId,
          authorizedPodIds: input.authorizedPodIds,
          knownLtx23ReadyPodIds: knownReadyPodIds,
          comfyBaseUrlOverride: input.comfyBaseUrlOverride,
        })
    if (!preflight.comfyDirectUrlAvailable && !preflight.pod && !(input.allowTemporaryPodCreation && preflight.runpodApiKeyAvailable)) {
      const msg = preflight.error || `Nenhum Pod RunPod ou endpoint ComfyUI acessível para Lipsync ${targetPresetLabel}.`
      await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'COMFY_RUNPOD_UNAVAILABLE', errorMessage: msg })
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        error: { code: 'COMFY_RUNPOD_UNAVAILABLE', message: msg },
      }
    }

    const estimatedUsd =
      input.estimatedUsd ??
      Math.max(
        reusedSession ? 0.08 : 0.25,
        Number(((preflight.pod?.costPerHr ?? 0.72) * (reusedSession ? 0.1 : 0.25)).toFixed(4)),
      )

    const ledgerAnchor =
      input.approval ??
      aiStudioRepository.ensureRunExecutionLedgerAnchor({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
      })

    const reservedLedger = await withSerializedDbMutation(() =>
      aiStudioRepository.reserveCostLedgerEntry({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        approvalId: ledgerAnchor.id,
        requestId: input.requestId,
        toolName: 'comfy_generate_lipsync',
        sceneNumber: input.sceneNumber,
        referenceId: input.sceneId,
        comfyJobsCount: 1,
        isMock: false,
        reservedCredits: 0,
        reservedUsd: estimatedUsd,
        initialStatus: 'reserved',
        metadata: {
          profileId: profile.profileId,
          podId: preflight.pod?.id ?? null,
          candidateCount: 1 + (preflight.fallbackPods?.length ?? 0),
          durationSec,
        },
      }),
    )
    const ledgerRequestId = reservedLedger.requestId

    const baseSelectionPrefs = this.resolveSelectionPreferences()
    const effectiveMaxUsdPerHour = clampRunpodMaxUsdPerHour(input.maxUsdPerHour ?? baseSelectionPrefs.maxUsdPerHour)
    const effectiveStrategy = input.selectionStrategy ?? baseSelectionPrefs.strategy
    const effectiveUseNetworkVolume =
      input.useNetworkVolume !== undefined ? Boolean(input.useNetworkVolume) : baseSelectionPrefs.useNetworkVolume
    const preferredStorageName = baseSelectionPrefs.volumeName || LTX_2_3_PERSISTENT_VOLUME_NAME
    // Global Volume desativado para toda nova contratação automática do ComfyUI.
    const effectiveUseGlobalVolume = false
    const preferredGlobalVolumeName = baseSelectionPrefs.globalVolumeName || LTX_2_3_GLOBAL_VOLUME_NAME

    const jobStartedAtMs = Date.now()
    let provisioningStartedAtMs: number | null = null
    let provisioningFinishedAtMs: number | null = null
    let renderStartedAtMs: number | null = null
    let renderFinishedAtMs: number | null = null
    let downloadDurationSec: number | null = null
    let startedPodId: string | null = reusedSession?.startedPodId ?? null
    let createdTempPodId: string | null = reusedSession?.createdTempPodId ?? null
    let createdTempPodName: string | null = reusedSession?.createdTempPodName ?? null
    let activeRunpodClient: RunpodClientV2 | null = reusedSession?.runpodClient ?? null
    let selectedDataCenterId: string | null = reusedSession?.selectedPod?.dataCenterId ?? null
    let selectedStorageMode: 'reuse_active_pod' | 'network_volume' | 'global_volume' | 'ephemeral_other_dc' =
      reusedSession?.storageMode ?? 'ephemeral_other_dc'
    let storageModeConfirmed = Boolean(reusedSession?.storageMode)
    let selectedNetworkVolumeId: string | null = reusedSession?.networkVolumeId ?? null
    let selectedGlobalVolumeId: string | null = reusedSession?.globalVolumeId ?? null
    let activePodCostPerHr: number | null = reusedSession?.selectedPod?.costPerHr ?? null
    let activePodStartedAtMs: number | null = null
    let lastStorageFallbackReason: string | null = null
    let borrowedFromActiveAtlasPod = Boolean(reusedSession?.borrowedFromActiveAtlasPod)
    let activeSelectionPlan: RunpodSelectionPlan | null = null
    let activeSelectionCandidate: RunpodSelectionDecisionCandidate | null = null
    type TempPodCleanupReport = {
      podId: string
      podName: string
      terminated: boolean
      verified: boolean
      detail: string
    }
    let tempPodCleanup: TempPodCleanupReport | null = null as TempPodCleanupReport | null
    let podUsageAcquiredForId: string | null = null
    let releasedSharedPodUsage = false
    let runpodBillingSnapshot: RunpodPodBillingResponse | null = null
    let attachedPersistentVolumeInfo: {
      mode: 'network_volume' | 'global_volume' | 'ephemeral_local_disk'
      id: string | null
      name: string | null
      sizeGb: number | null
      dataCenter: string | null
    } = {
      mode: selectedNetworkVolumeId
        ? 'network_volume'
        : selectedGlobalVolumeId
          ? 'global_volume'
          : 'ephemeral_local_disk',
      id: selectedNetworkVolumeId ?? selectedGlobalVolumeId,
      name: reusedSession?.networkVolumeName ?? reusedSession?.globalVolumeName ?? null,
      sizeGb: null,
      dataCenter: selectedDataCenterId,
    }
    let dispatchedPromptId: string | null = null
    let comfyUrl = reusedSession?.comfyUrl || input.comfyBaseUrlOverride?.trim() || preflight.pod?.comfyUrl || ''
    const activeHfToken = this.resolveHfToken()
    let tempComfyPassword: string | null = null
    let activeJobComfyAuthToken = reusedSession?.authToken ?? this.resolveComfyAuthToken()
    const sanitizeText = (raw: string): string =>
      sanitizeSecretsFromText(raw, [tempComfyPassword, activeHfToken])
    let cleanupUploadPath: string | null = null
    let accruedUsdAcrossAttempts = 0
    const attemptHistory: PodAttemptRecord[] = []
    let selectedPod: NonNullable<ActiveLipsyncGpuSession['selectedPod']> | null =
      reusedSession?.selectedPod ??
      (preflight.pod
        ? {
            ...preflight.pod,
            dataCenterId: null,
          }
        : null)
    let provisioningReport: Ltx23ProvisioningResult | null = reusedSession?.provisioningReport ?? null
    const sessionLeaseBaselineUsd = reusedSession?.leaseAccruedUsdAtStart ?? 0
    let generationSlotReleased = false
    const releaseGenerationSlotOnce = () => {
      if (generationSlotReleased) return
      generationSlotReleased = true
      try {
        input.onGenerationSlotReleased?.()
      } catch {
        /* listener isolado */
      }
    }
    const emitSessionState = () => {
      const candidatePodIds = [selectedPod?.id, startedPodId, createdTempPodId].filter(
        (id): id is string => Boolean(id),
      )
      if (candidatePodIds.some((id) => this.terminatedPodIds.has(id))) {
        return
      }
      const activeLease = startedPodId ? watchdog.listLeases().find((l) => l.podId === startedPodId) ?? null : null
      const sessionSnapshot: ActiveLipsyncGpuSession = {
        comfyUrl,
        authToken: activeJobComfyAuthToken,
        selectedPod,
        runpodClient: activeRunpodClient,
        startedPodId,
        createdTempPodId,
        createdTempPodName,
        provisioningReport,
        leaseAccruedUsdAtStart: activeLease?.estimatedUsdAccrued ?? 0,
        storageMode: selectedStorageMode,
        networkVolumeId: selectedNetworkVolumeId,
        networkVolumeName:
          attachedPersistentVolumeInfo.mode === 'network_volume' ? attachedPersistentVolumeInfo.name : null,
        globalVolumeId: selectedGlobalVolumeId,
        globalVolumeName:
          attachedPersistentVolumeInfo.mode === 'global_volume' ? attachedPersistentVolumeInfo.name : null,
        ownerRunId: input.runId,
        borrowedFromActiveAtlasPod,
      }
      if (selectedPod?.id && comfyUrl && (createdTempPodId || startedPodId) && !borrowedFromActiveAtlasPod) {
        this.activeManagedSessions.set(selectedPod.id, sessionSnapshot)
        this.podOwnerRunByPodId.set(selectedPod.id, input.runId)
        this.activeSessionByRunId.set(input.runId, sessionSnapshot)
      } else if (comfyUrl && selectedPod?.id) {
        this.podOwnerRunByPodId.set(selectedPod.id, input.runId)
        this.activeSessionByRunId.set(input.runId, sessionSnapshot)
      }
      if (selectedPod?.id || comfyUrl) {
        this.bindingStore.upsertBinding({
          runId: input.runId,
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          projectName: project.name,
          batchRequestId: input.requestId,
          workflowPreset: targetPreset,
          podId: selectedPod?.id ?? createdTempPodId ?? startedPodId ?? null,
          podName: selectedPod?.name ?? createdTempPodName ?? null,
          gpuType: selectedPod?.gpuType ?? null,
          vramGb: selectedPod?.vramGb ?? null,
          dataCenterId: selectedDataCenterId ?? selectedPod?.dataCenterId ?? null,
          storageMode: selectedStorageMode,
          storageVolumeId: selectedNetworkVolumeId ?? selectedGlobalVolumeId,
          storageVolumeName: attachedPersistentVolumeInfo.name,
          costPerHr: selectedPod?.costPerHr ?? null,
          comfyEndpoint: comfyUrl || null,
          environmentState: 'ready',
          preparationPhase: 'ready',
          preparationMessage: `Ambiente pronto em ${selectedPod?.gpuType ?? selectedPod?.name ?? 'GPU RunPod'}.`,
          terminatedAt: null,
        })
      }
      input.onSessionState?.(sessionSnapshot)
    }

    const computeLiveAccruedCostUsd = (): number | null => {
      const currentPodId = selectedPod?.id ?? createdTempPodId ?? startedPodId ?? null
      const activeLease = currentPodId ? watchdog.listLeases().find((l) => l.podId === currentPodId) ?? null : null
      let currentPodUsd = activeLease?.estimatedUsdAccrued ?? 0
      const rate = selectedPod?.costPerHr ?? activePodCostPerHr
      if (currentPodUsd <= 0 && rate != null && rate > 0 && activePodStartedAtMs != null) {
        const elapsedHours = Math.max(0, Date.now() - activePodStartedAtMs) / 3_600_000
        currentPodUsd = elapsedHours * rate
      }
      const total = accruedUsdAcrossAttempts + currentPodUsd
      if (total > 0) return Number(total.toFixed(4))
      return currentPodId && rate != null && rate > 0 ? 0 : null
    }

    const upsertRunEnv = (
      patch: Parameters<RunpodGpuTelemetryStore['upsertRunEnvironment']>[1],
      extraLiveState?: Partial<RunpodGpuSelectionLiveState>,
    ) => {
      if (extraLiveState) {
        this.telemetryStore.updateLiveState({
          ...extraLiveState,
          source: 'active_execution',
        })
      }
      const confirmedRate = selectedPod?.costPerHr ?? activePodCostPerHr
      const liveAccrued = computeLiveAccruedCostUsd()
      this.telemetryStore.upsertRunEnvironment(input.runId, {
        projectId: input.projectId,
        projectName: project.name,
        workflowPreset: targetPreset,
        ...(selectedPod?.id ?? createdTempPodId ?? startedPodId
          ? { podId: selectedPod?.id ?? createdTempPodId ?? startedPodId }
          : {}),
        ...(selectedPod?.name ?? createdTempPodName
          ? { podName: selectedPod?.name ?? createdTempPodName }
          : {}),
        ...(selectedPod?.gpuType ? { gpuId: selectedPod.gpuType, gpuDisplayName: selectedPod.gpuType } : {}),
        ...(selectedPod?.vramGb != null ? { vramGb: selectedPod.vramGb } : {}),
        ...(selectedDataCenterId ?? selectedPod?.dataCenterId
          ? { dataCenterId: selectedDataCenterId ?? selectedPod?.dataCenterId }
          : {}),
        ...(storageModeConfirmed ? { storageMode: selectedStorageMode } : {}),
        ...(selectedNetworkVolumeId ? { storageId: selectedNetworkVolumeId } : {}),
        ...(attachedPersistentVolumeInfo.name ? { storageName: attachedPersistentVolumeInfo.name } : {}),
        ...(attachedPersistentVolumeInfo.sizeGb != null
          ? { storageCapacityGb: attachedPersistentVolumeInfo.sizeGb }
          : {}),
        ...(lastStorageFallbackReason != null ? { storageFallbackReason: lastStorageFallbackReason } : {}),
        ...(confirmedRate != null && confirmedRate > 0
          ? { hourlyPriceUsd: confirmedRate, priceConfirmed: true }
          : {}),
        ...(liveAccrued != null ? { accruedCostUsd: liveAccrued } : {}),
        ...(comfyUrl ? { comfyEndpoint: comfyUrl } : {}),
        ...patch,
      })
    }

    const cleanupTemporaryPodIfCreated = async (
      reason: string,
      opts?: { forceTerminateOnFailure?: boolean },
    ) => {
      if (
        borrowedFromActiveAtlasPod ||
        !createdTempPodId ||
        !createdTempPodName ||
        !isTemporaryPilotPodName(createdTempPodName) ||
        (input.terminateTemporaryPodOnFinish === false && !opts?.forceTerminateOnFailure) ||
        !activeRunpodClient ||
        tempPodCleanup?.terminated
      ) {
        return
      }
      const podId = createdTempPodId
      const podName = createdTempPodName
      if (releasedSharedPodUsage) {
        return
      }
      if (podUsageAcquiredForId === podId) {
        const remainingUsers = this.releasePodUsage(podId)
        podUsageAcquiredForId = null
        if (remainingUsers > 0) {
          releasedSharedPodUsage = true
          return
        }
      }
      this.activeManagedSessions.delete(podId)
      this.releasePodOwnership(podId, input.runId)
      if (selectedGlobalVolumeId && !input.abortSignal?.aborted) {
        await awaitGlobalVolumeWriteBack({ client: activeRunpodClient, podId, runId: input.runId }).catch(() => null)
      }
      try {
        const verified = await terminateRunpodVerified(activeRunpodClient, podId)
        tempPodCleanup = {
          podId,
          podName,
          terminated: verified,
          verified,
          detail: verified
            ? `Pod temporário ${podName} (${podId}) excluído e confirmado (${reason}); recursos pré-existentes intactos.`
            : `Exclusão do Pod temporário ${podName} (${podId}) solicitada (${reason}).`,
        }
        this.tempPodRegistry.markFinished(podId, { verified, detail: tempPodCleanup.detail })
      } catch (termErr) {
        tempPodCleanup = {
          podId,
          podName,
          terminated: false,
          verified: false,
          detail: `Falha ao excluir Pod temporário ${podId}: ${termErr instanceof Error ? termErr.message : String(termErr)}`,
        }
        this.tempPodRegistry.markFinished(podId, { verified: false, detail: tempPodCleanup.detail })
      }
    }

    try {
        const isRunFinalized = (): boolean => {
          try {
            const run = aiStudioRepository.getRun(input.runId)
            const seen = [run?.status, run?.productionState, run?.lastCheckpointStep].map((v) => String(v ?? '').trim().toLowerCase())
            return seen.some((v) => ['cancelled', 'cancelled_by_user', 'completed', 'exported', 'manually_finalized'].includes(v))
          } catch {
            return false
          }
        }
        const isRunPausedOrFinalized = (): string | null => {
          try {
            const liveRun = aiStudioRepository.getRun(input.runId)
            const st = String(liveRun?.status ?? '').trim().toLowerCase()
            const prodState = String(liveRun?.productionState ?? '').trim().toLowerCase()
            const checkpoint = String(liveRun?.lastCheckpointStep ?? '').trim().toLowerCase()
            if (
              st === 'paused' ||
              st === 'paused_by_user' ||
              st === 'cancelled' ||
              st === 'completed' ||
              st === 'exported' ||
              st === 'manually_finalized'
            ) {
              return st
            }
            if (prodState === 'paused' || prodState === 'exported') {
              return prodState
            }
            if (
              checkpoint === 'paused_by_user' ||
              checkpoint === 'manually_finalized' ||
              checkpoint === 'cancelled_by_user'
            ) {
              return checkpoint
            }
          } catch {
            /* banco pode não ter o run em mocks isolados */
          }
          return null
        }

        const effectiveRunpodBudgetCapUsd =
          typeof input.maxRunpodBudgetUsd === 'number' &&
          Number.isFinite(input.maxRunpodBudgetUsd) &&
          input.maxRunpodBudgetUsd > 0
            ? input.maxRunpodBudgetUsd
            : null

        const checkRunpodBudgetCap = (): { ok: boolean; message?: string } => {
          if (effectiveRunpodBudgetCapUsd == null) return { ok: true }
          const accrued = computeLiveAccruedCostUsd() ?? 0
          const registryAccrued = this.tempPodRegistry.sumEstimatedUsdByRunId(input.runId).totalEstimatedUsd
          const effectiveAccrued = Math.max(accrued, registryAccrued)
          if (effectiveAccrued >= effectiveRunpodBudgetCapUsd) {
            return {
              ok: false,
              message: `BUDGET_LIMIT_DURING_PROVISIONING: custo acumulado RunPod (US$ ${effectiveAccrued.toFixed(4)}) atingiu o teto autorizado da produção (US$ ${effectiveRunpodBudgetCapUsd.toFixed(2)}).`,
            }
          }
          return { ok: true }
        }

        const remainingRunpodBudgetUsd = () => {
          if (effectiveRunpodBudgetCapUsd == null) return 250
          const accrued = Math.max(computeLiveAccruedCostUsd() ?? 0, this.tempPodRegistry.sumEstimatedUsdByRunId(input.runId).totalEstimatedUsd)
          return Math.max(0, effectiveRunpodBudgetCapUsd - accrued)
        }
        const initialRemoteStopAt = (remainingUsd: number, price: number) => {
          if (remainingUsd <= 0 || price <= 0) throw new Error('BUDGET_LIMIT_DURING_PROVISIONING: orçamento ou preço inválido antes de contratar GPU.')
          const now = Date.now()
          const hard = runpodHardDeadlineMs({ startedAtMs: now, maxMinutes: TEMP_POD_MAX_LIFETIME_MINUTES, maxUsd: remainingUsd, costPerHr: price })
          return runpodLeaseStopAt(now, hard)
        }

        const waitForComfyReady = async (
          targetUrl: string,
          podLabel: string,
          rpRef?: RunpodClientV2 | null,
          podIdToWatch?: string | null,
          authTokenOverride?: string,
        ): Promise<Awaited<ReturnType<ComfyClient['systemStatsRaw']>>> => {
          const effectiveAuth = authTokenOverride ?? this.resolveComfyAuthToken()
          const probeClient =
            this.deps.createComfyClient?.(targetUrl, effectiveAuth) ??
            new ComfyClient(targetUrl, { authToken: effectiveAuth })
          const bootStartedAt = Date.now()
          const bootTimeout = AbortSignal.timeout(this.deps.bootTimeoutMs ?? 8 * 60_000)
          const bootSignal = input.abortSignal
            ? AbortSignal.any([bootTimeout, input.abortSignal])
            : bootTimeout
          const bootError = (): Error => input.abortSignal?.aborted
            ? new Error('RUNPOD_WAIT_ABORTED: inicialização do ComfyUI cancelada pelo usuário.')
            : new Error(`ComfyUI em ${podLabel} não ficou pronto dentro do prazo limite.`)

          function awaitBootStep<T>(operation: () => Promise<T>, signal = bootSignal): Promise<T> {
            return new Promise<T>((resolve, reject) => {
              if (signal.aborted) {
                reject(bootSignal.aborted ? bootError() : signal.reason)
                return
              }
              const onAbort = () => reject(bootSignal.aborted ? bootError() : signal.reason)
              signal.addEventListener('abort', onAbort, { once: true })
              Promise.resolve().then(operation).then(resolve, reject).finally(() => {
                signal.removeEventListener('abort', onAbort)
              })
            })
          }

          let waitTick = 0
          while (!bootSignal.aborted) {
            const terminalRunStatus = isRunPausedOrFinalized()
            if (terminalRunStatus) {
              throw new Error(
                `RUNPOD_WAIT_ABORTED: produção em estado "${terminalRunStatus}"; inicialização do Pod abortada para evitar gastos.`,
              )
            }
            const bootBudgetCheck = checkRunpodBudgetCap()
            if (!bootBudgetCheck.ok) {
              throw new Error(bootBudgetCheck.message || 'BUDGET_LIMIT_DURING_PROVISIONING')
            }
          waitTick += 1
          try {
            const stats = await awaitBootStep(() =>
              probeClient.systemStatsRaw({
                signal: bootSignal,
                treatAuthErrorAsBootUnreachable: waitTick <= 4,
              }),
            )
            if (stats && (stats.system || (Array.isArray(stats.devices) && stats.devices.length > 0))) {
              return stats
            }
            throw new ComfyUnreachableError('Resposta /system_stats ainda incompleta durante boot do ComfyUI.')
          } catch (probeErr) {
            if (bootSignal.aborted) {
              throw bootError()
            }
            if (!(probeErr instanceof ComfyUnreachableError)) {
              const safeReason = sanitizeText(probeErr instanceof Error ? probeErr.message : String(probeErr))
              throw new Error(safeReason)
            }
            // Atualiza telemetria/custo de uptime no registro persistente durante o boot (evita $0 após falha)
            if (podIdToWatch && waitTick % 3 === 0) {
              try {
                this.tempPodRegistry.heartbeat(podIdToWatch, input.requestId)
              } catch {
                /* telemetria best-effort */
              }
            }
            // Diagnóstico imediato a cada ~12s: detecta encerramento do Pod OU erro fatal nos logs do container
            // (ex.: COMFYUI_PASSWORD ausente/curta, ComfyUI was not started, database is locked, CUDA incompatível, sem disco)
            if (rpRef && podIdToWatch && waitTick >= 2 && waitTick % 3 === 0) {
              const diagnosticsSignal = AbortSignal.any([bootSignal, AbortSignal.timeout(5_000)])
              try {
                const livePod = await awaitBootStep(() => rpRef.getPod(podIdToWatch), diagnosticsSignal)
                const st = String(livePod?.status ?? '').toUpperCase()
                if (st === 'TERMINATED' || st === 'EXITED' || st === 'STOPPED') {
                  throw new Error(`Pod ${podLabel} mudou para estado ${st} durante a inicialização.`)
                }
              } catch (podErr) {
                if (bootSignal.aborted) {
                  throw bootError()
                }
                const pmsg = sanitizeText(podErr instanceof Error ? podErr.message : String(podErr))
                if (/404|not found|TERMINATED|EXITED|STOPPED/i.test(pmsg)) {
                  throw new Error(`Pod ${podLabel} não está mais ativo no RunPod (${pmsg}).`)
                }
              }
              if (bootSignal.aborted) {
                throw bootError()
              }
              if (typeof rpRef.getPodLogs === 'function') {
                const logEntries = await awaitBootStep(
                  () => rpRef.getPodLogs(podIdToWatch, { source: 'container', tail: 80, maxWaitMs: 1_800 }),
                  diagnosticsSignal,
                ).catch(() => [])
                if (bootSignal.aborted) {
                  throw bootError()
                }
                const fatalContainerErr = detectFatalComfyContainerLogError(
                  logEntries.map((e) => e.line),
                  [tempComfyPassword, activeHfToken],
                )
                if (fatalContainerErr) {
                  throw new Error(
                    `Erro fatal de inicialização do ComfyUI em ${podLabel} (abortado imediatamente para preservar GPU/créditos): ${fatalContainerErr}`,
                  )
                }
              }
            }
            if (waitTick % 3 === 1) {
              await awaitBootStep(() => jobManager.recordCheckpoint({
                jobId: asyncJob.jobId,
                status: 'running',
                progressPercent: Math.min(25, 16 + Math.floor(waitTick / 2)),
                stageLabel: `Aguardando ComfyUI autenticado na porta 8188 em ${podLabel} (${Math.floor((Date.now() - bootStartedAt) / 1_000)}s)`,
                checkpoint: 'waiting_comfy_ready',
              }))
            }
            await sleep(this.deps.bootPollIntervalMs ?? 4_000, undefined, { signal: bootSignal }).catch(() => {
              throw bootError()
            })
          }
        }
        throw bootError()
      }

      const sleepOrClaimHandoff = async (ms: number): Promise<ActiveLipsyncGpuSession | null> => {
        if (input.abortSignal?.aborted) {
          throw new Error('RUNPOD_WAIT_ABORTED: espera por disponibilidade de GPU cancelada.')
        }
        return new Promise<ActiveLipsyncGpuSession | null>((resolve, reject) => {
          const cleanup = () => {
            clearTimeout(timer)
            this.waitingForGpuRunners.delete(input.runId)
            input.abortSignal?.removeEventListener('abort', onAbort)
          }
          const timer = setTimeout(() => {
            cleanup()
            resolve(null)
          }, ms)
          const onAbort = () => {
            cleanup()
            reject(new Error('RUNPOD_WAIT_ABORTED: espera por disponibilidade de GPU cancelada.'))
          }
          this.waitingForGpuRunners.set(input.runId, {
            runId: input.runId,
            projectId: input.projectId,
            batchRequestId: input.requestId,
            workflowPreset: targetPreset,
            maxUsdPerHour: effectiveMaxUsdPerHour,
            gpuAllowlist: input.temporaryPodGpuAllowlist,
            resolveHandoff: (handed) => {
              cleanup()
              resolve(handed)
            },
          })
          input.abortSignal?.addEventListener('abort', onAbort, { once: true })
        })
      }

      const applyReusedSession = (sessToUse: ActiveLipsyncGpuSession) => {
        if (sessToUse.selectedPod?.costPerHr != null) {
          const reusedPriceCheck = revalidateExistingPodPrice({
            podId: sessToUse.selectedPod.id,
            podName: sessToUse.selectedPod.name,
            costPerHr: sessToUse.selectedPod.costPerHr,
            maxUsdPerHour: effectiveMaxUsdPerHour,
          })
          if (!reusedPriceCheck.ok) {
            throw new Error(`[${reusedPriceCheck.reasonCode ?? 'OVER_MAX_PRICE'}] ${reusedPriceCheck.message}`)
          }
        }
        comfyUrl = sessToUse.comfyUrl
        activeJobComfyAuthToken = sessToUse.authToken
        selectedPod = sessToUse.selectedPod
        activeRunpodClient = sessToUse.runpodClient ?? activeRunpodClient
        startedPodId = sessToUse.startedPodId ?? startedPodId
        createdTempPodId = sessToUse.createdTempPodId ?? createdTempPodId
        createdTempPodName = sessToUse.createdTempPodName ?? createdTempPodName
        provisioningReport = sessToUse.provisioningReport
        selectedDataCenterId = sessToUse.selectedPod?.dataCenterId ?? selectedDataCenterId
        selectedStorageMode = sessToUse.storageMode ?? 'reuse_active_pod'
        selectedNetworkVolumeId = sessToUse.networkVolumeId ?? selectedNetworkVolumeId
        selectedGlobalVolumeId = sessToUse.globalVolumeId ?? selectedGlobalVolumeId
        borrowedFromActiveAtlasPod = Boolean(sessToUse.borrowedFromActiveAtlasPod)
        if (sessToUse.networkVolumeName) {
          attachedPersistentVolumeInfo = {
            ...attachedPersistentVolumeInfo,
            mode: selectedNetworkVolumeId ? 'network_volume' : 'ephemeral_local_disk',
            id: selectedNetworkVolumeId,
            name: sessToUse.networkVolumeName,
            dataCenter: selectedDataCenterId,
          }
        } else if (sessToUse.globalVolumeName || selectedGlobalVolumeId) {
          attachedPersistentVolumeInfo = {
            ...attachedPersistentVolumeInfo,
            mode: 'global_volume',
            id: selectedGlobalVolumeId,
            name: sessToUse.globalVolumeName ?? preferredGlobalVolumeName,
            dataCenter: selectedDataCenterId,
          }
        }
        if (selectedPod?.id) {
          this.assignPodOwnership(selectedPod.id, input.runId, sessToUse)
        }
        upsertRunEnv(
          {
            podId: selectedPod?.id ?? null,
            podName: selectedPod?.name ?? null,
            gpuId: selectedPod?.gpuType ?? 'GPU',
            gpuDisplayName: selectedPod?.gpuType ?? selectedPod?.name ?? 'GPU',
            vramGb: selectedPod?.vramGb ?? null,
            validationStatus: 'validated',
            dataCenterId: selectedDataCenterId,
            storageMode: selectedStorageMode,
            storageId: selectedNetworkVolumeId ?? selectedGlobalVolumeId,
            storageName: attachedPersistentVolumeInfo.name,
            hourlyPriceUsd: selectedPod?.costPerHr ?? null,
            priceConfirmed: selectedPod?.costPerHr != null && selectedPod.costPerHr > 0,
            comfyEndpoint: comfyUrl,
            preparationPhase: 'ready',
            preparationMessage: `Sessão GPU reutilizada (${selectedPod?.gpuType ?? selectedPod?.name ?? 'ativa'}).`,
            waitingRetryAttempt: 0,
            nextRetryAtIso: null,
            recovering: false,
            error: null,
          },
          {
            maxUsdPerHour: effectiveMaxUsdPerHour,
            strategy: effectiveStrategy,
            useNetworkVolume: effectiveUseNetworkVolume,
            preferredStorageName,
            workflowPreset: targetPreset,
            minVramGb: getWorkflowMinimumVramGb(targetPreset),
            selectionPriorityTier: 1,
            selectionReason: `Prioridade 1 — Reutilizando sessão GPU ativa (${selectedPod?.name ?? 'Pod Atlas'}) sem novo provisionamento ou download.`,
            selectionReasons: selectedPod?.selectionReasons ?? [
              'Prioridade 1 — Reaproveitamento de Pod gerenciado pelo Atlas já ativo e validado',
            ],
          },
        )
        emitSessionState()
      }

      if (reusedSession) {
        // Sessão GPU já provisionada e autenticada no mesmo lote/multiprojeto — revalida teto de preço, zero novo download/boot.
        applyReusedSession(reusedSession)
      } else if (!input.comfyBaseUrlOverride && (preflight.pod || input.allowTemporaryPodCreation)) {
        await this.withRunProvisioningMutex(input.runId, async () => {
        const concurrentExisting = this.activeSessionByRunId.get(input.runId) ?? null
        if (concurrentExisting?.comfyUrl) {
          applyReusedSession(concurrentExisting)
          if (createdTempPodId && podUsageAcquiredForId !== createdTempPodId) {
            this.acquirePodUsage(createdTempPodId)
            podUsageAcquiredForId = createdTempPodId
          }
          return
        }
        const provLock = this.bindingStore.tryAcquireProvisioningLock({
          runId: input.runId,
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          projectName: project.name,
          batchRequestId: input.requestId,
          workflowPreset: targetPreset,
        })
        const provLockToken = provLock.token
        logger.info('ai_studio.runpod_provision.start', {
          runId: input.runId,
          sceneId: input.sceneId,
          lockAcquired: provLock.acquired,
          reusablePods: preflight.pod ? 1 + (preflight.fallbackPods?.length ?? 0) : 0,
        })
        try {
        const apiKey = this.resolveApiKey()
        const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
        activeRunpodClient = rp
        const gpuFilter = input.temporaryPodGpuAllowlist?.map((g) => g.toLowerCase()) ?? null
        const rawCandidates = (preflight.pod ? [preflight.pod, ...(preflight.fallbackPods ?? [])] : []).filter(pod => !isDedicatedLipsyncPodName(pod.name))
        const candidates = gpuFilter?.length
          ? rawCandidates.filter((c) => {
            const gt = (c.gpuType ?? '').toLowerCase()
            return !gt || gpuFilter.some((allowed) => gt.includes(allowed) || allowed.includes(gt))
          })
          : rawCandidates
        let readyCandidate: NonNullable<ActiveLipsyncGpuSession['selectedPod']> | null = null
        let lastFailureMessage = `Nenhum Pod compatível disponível para executar o workflow ${targetPresetLabel} (teto US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h, VRAM ≥ ${getWorkflowMinimumVramGb(targetPreset)} GB).`

        for (let idx = 0; idx < candidates.length; idx += 1) {
          const candidate = candidates[idx]!
          // Revalidação obrigatória de teto de preço antes de iniciar/usar qualquer Pod pré-existente
          const existingPriceCheck = revalidateExistingPodPrice({
            podId: candidate.id,
            podName: candidate.name,
            costPerHr: candidate.costPerHr,
            maxUsdPerHour: effectiveMaxUsdPerHour,
          })
          if (!existingPriceCheck.ok) {
            lastFailureMessage = existingPriceCheck.message
            attemptHistory.push({
              podId: candidate.id,
              podName: candidate.name,
              gpuType: candidate.gpuType,
              vramGb: candidate.vramGb ?? null,
              costPerHr: candidate.costPerHr,
              outcome: 'provisioning_failed',
              detail: existingPriceCheck.message,
              accruedUsd: 0,
              stopVerified: null,
            })
            continue
          }

          // Quando a criação de Pod temporário está autorizada e este Pod pré-existente acabou de ser auditado
          // (< 30 min) sem modelos do preset ativo instalados, pula para não gastar GPU religando um ambiente vazio.
          const cachedInv =
            podInventoryCache[podInventoryCacheKey(candidate.id, targetPreset)] ??
            (targetPreset === 'ltx-2.3' ? podInventoryCache[candidate.id] : undefined)
          if (
            input.allowTemporaryPodCreation &&
            cachedInv &&
            !cachedInv.allModelsReady &&
            cachedInv.modelsPresentCount === 0 &&
            Date.now() - Date.parse(cachedInv.checkedAtIso) < 30 * 60_000
          ) {
            attemptHistory.push({
              podId: candidate.id,
              podName: candidate.name,
              gpuType: candidate.gpuType,
              vramGb: candidate.vramGb ?? null,
              costPerHr: candidate.costPerHr,
              outcome: 'provisioning_failed',
              detail: `Pulado: auditoria recente confirmou 0/${cachedInv.modelsRequiredCount || 5} modelos ${targetPresetLabel} instalados neste Pod pré-existente.`,
              accruedUsd: 0,
              stopVerified: null,
            })
            continue
          }
          const candStatusUpper = String(candidate.status ?? '').toUpperCase()
          const candNeedsStart = candStatusUpper !== 'RUNNING'
          let startedThisCandidate = false

          if (candNeedsStart) {
            if (
              process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1' ||
              process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === 'true'
            ) {
              throw new Error(
                'RUNPOD_PAID_PROVISIONING_FORBIDDEN: ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1 bloqueou a inicialização de Pod pago na RunPod.',
              )
            }
            await jobManager.recordCheckpoint({
              jobId: asyncJob.jobId,
              status: 'running',
              progressPercent: 15,
              stageLabel: `Iniciando Pod ${idx + 1}/${candidates.length}: ${candidate.name} (${candidate.gpuType ?? 'GPU'})`,
              checkpoint: 'starting_runpod_pod',
            })
            try {
              const remainingUsd = remainingRunpodBudgetUsd()
              const remoteStopAt = initialRemoteStopAt(remainingUsd, existingPriceCheck.confirmedPriceUsd ?? effectiveMaxUsdPerHour)
              await rp.startPod(candidate.id, { stopAt: remoteStopAt })
              this.terminatedPodIds.delete(candidate.id)
              startedThisCandidate = true
              startedPodId = candidate.id
              watchdog.registerPod({
                podId: candidate.id,
                podName: candidate.name,
                startedByPilot: true,
                costPerHr: existingPriceCheck.confirmedPriceUsd ?? effectiveMaxUsdPerHour,
                maxUsd: remainingUsd,
                maxMinutes: TEMP_POD_MAX_LIFETIME_MINUTES,
                client: rp,
                remoteStopAt,
              })
            } catch (startErr) {
              const msg = startErr instanceof Error ? startErr.message : String(startErr)
              lastFailureMessage = msg
              const isHostCapacity = /sem capacidade|free gpu|400|indisponível/i.test(msg)
              attemptHistory.push({
                podId: candidate.id,
                podName: candidate.name,
                gpuType: candidate.gpuType,
                vramGb: candidate.vramGb ?? null,
                costPerHr: candidate.costPerHr,
                outcome: isHostCapacity ? 'host_unavailable' : 'error',
                detail: msg,
                accruedUsd: 0,
                stopVerified: null,
              })
              if (!isHostCapacity) throw startErr
              const nextCand = candidates[idx + 1]
              if (nextCand) {
                await jobManager.recordCheckpoint({
                  jobId: asyncJob.jobId,
                  status: 'running',
                  progressPercent: 15,
                  stageLabel: `Host indisponível em ${candidate.name}; tentando alternativa ${nextCand.name} (${nextCand.gpuType ?? 'GPU'})`,
                  checkpoint: 'runpod_host_failover',
                })
              }
              continue
            }
          }

          // URL efêmera exclusiva deste job — NUNCA sobrescreve `sqliteComfyStore` (modo manual preservado!)
          const candidateUrl = candidate.comfyUrl || comfyRunpodProxyUrl(candidate.id)
          try {
            provisioningStartedAtMs = Date.now()
            await waitForComfyReady(
              candidateUrl,
              `${candidate.name} (${candidate.gpuType ?? candidate.id})`,
              rp,
              candidate.id,
            )

            const candidateClient =
              this.deps.createComfyClient?.(candidateUrl, this.resolveComfyAuthToken()) ??
              new ComfyClient(candidateUrl, { authToken: this.resolveComfyAuthToken() })

            if (profile.selection.preset !== 'custom' && !this.deps.skipProvisioning) {
              await jobManager.recordCheckpoint({
                jobId: asyncJob.jobId,
                status: 'running',
                progressPercent: 26,
                stageLabel: `Auditando CUDA, modelos, espaço e nós ${targetPresetLabel} em ${candidate.name}`,
                checkpoint: 'inspecting_ltx_pod',
              })
              const prov = await inspectAndProvisionLtxPod({
                preset: targetPreset,
                podId: candidate.id,
                expectedGpuType: candidate.gpuType,
                baseUrl: candidateUrl,
                workflow: profile.template,
                client: candidateClient,
                hfToken: this.resolveHfToken(),
                fetchFn: this.deps.fetchFn,
                pollIntervalMs: this.deps.provisionPollIntervalMs,
                timeoutMs: this.deps.provisionTimeoutMs,
                execInPod:
                  typeof rp.execPod === 'function'
                    ? (command, env) =>
                      rp.execPod(candidate.id, { command, timeoutSeconds: 20, ...(env ? { env } : {}) }).catch(() => null)
                    : undefined,
                onPreparationPhase: (phase, message) => {
                  upsertRunEnv({
                    preparationPhase: phase,
                    preparationMessage: message,
                  })
                },
                onDownloadProgress: (snapshot) => {
                  upsertRunEnv({
                    preparationPhase: snapshot.active ? 'downloading_models' : 'ready',
                    downloadProgress: snapshot,
                  })
                },
                onProgress: async (u) => {
                  await jobManager.recordCheckpoint({
                    jobId: asyncJob.jobId,
                    status: 'running',
                    progressPercent: u.progressPercent,
                    stageLabel: `${u.stageLabel} [${candidate.name}]`,
                    checkpoint: 'provisioning_ltx_models',
                  })
                },
              })

              writePodLtx23InventoryCacheEntry(projectRootDir, {
                podId: candidate.id,
                preset: targetPreset,
                checkedAtIso: new Date().toISOString(),
                gpuName: prov.inventory.system.gpuName ?? candidate.gpuType,
                vramTotalGb: prov.inventory.system.vramTotalGb ?? candidate.vramGb ?? null,
                comfyuiVersion: prov.inventory.system.comfyuiVersion,
                nodesOk: prov.missingClassTypes.length === 0,
                missingClassTypes: prov.missingClassTypes,
                modelsPresentCount: prov.reusedModels.length + prov.downloadedModels.length,
                modelsRequiredCount: prov.inventory.models.length,
                allModelsReady: prov.ok && prov.missingModelsAfter.length === 0,
              })

              if (!prov.ok) {
                if (prov.failureCode === 'INCOMPATIBLE_GPU_ENVIRONMENT' && candidate.gpuType) {
                  this.telemetryStore.recordObservation({
                    gpuId: candidate.gpuType,
                    workflowPreset: targetPreset,
                    storageMode: 'reuse_active_pod',
                    vramTotalGb: prov.runtimeValidation?.vramTotalGb ?? candidate.vramGb ?? null,
                    cudaVersion: prov.runtimeValidation?.cudaVersion ?? null,
                    driverVersion: prov.runtimeValidation?.driverVersion ?? null,
                    computeCapability:
                      prov.runtimeValidation?.computeCapability != null
                        ? String(prov.runtimeValidation.computeCapability)
                        : null,
                    comfyuiVersion: prov.runtimeValidation?.comfyuiVersion ?? null,
                    pytorchVersion: prov.runtimeValidation?.pytorchVersion ?? null,
                    costPerHr: candidate.costPerHr,
                    outcome: 'failed_compat',
                    detail: prov.message,
                  })
                }
                throw new Error(`[${prov.failureCode ?? 'PROVISION_FAILED'}] ${prov.message}`)
              }
              downloadDurationSec = prov.downloadDurationSec ?? null
              provisioningReport = prov
            }

            provisioningFinishedAtMs = Date.now()
            readyCandidate = {
              ...candidate,
              dataCenterId: null,
            }
            selectedPod = readyCandidate
            selectedStorageMode = 'reuse_active_pod'
            comfyUrl = candidateUrl
            emitSessionState()
            break
          } catch (candErr) {
            const msg = candErr instanceof Error ? candErr.message : String(candErr)
            lastFailureMessage = msg
            let stoppedAccrued = 0
            let stopVerified: boolean | null = null
            if (startedThisCandidate && startedPodId) {
              const stopLease = await watchdog
                .stopPilotPod(startedPodId, `lipsync_${input.sceneId}_fallback_stop`)
                .catch(() => null)
              stoppedAccrued = stopLease?.estimatedUsdAccrued ?? 0
              stopVerified = stopLease?.stopVerified ?? false
              accruedUsdAcrossAttempts = Number((accruedUsdAcrossAttempts + stoppedAccrued).toFixed(4))
              this.activeManagedSessions.delete(startedPodId)
              startedPodId = null
            }
            attemptHistory.push({
              podId: candidate.id,
              podName: candidate.name,
              gpuType: candidate.gpuType,
              vramGb: candidate.vramGb ?? null,
              costPerHr: candidate.costPerHr,
              outcome: msg.includes('não ficou pronto') ? 'comfy_boot_timeout' : 'provisioning_failed',
              detail: msg,
              accruedUsd: stoppedAccrued,
              stopVerified,
            })
            if (msg.includes('BUDGET_LIMIT_DURING_PROVISIONING')) {
              throw new Error(msg)
            }
            const nextCand = candidates[idx + 1]
            if (nextCand) {
              await jobManager.recordCheckpoint({
                jobId: asyncJob.jobId,
                status: 'running',
                progressPercent: 18,
                stageLabel: `Pod ${candidate.name} indisponível para ${targetPresetLabel} (desligado); tentando ${nextCand.name}`,
                checkpoint: 'runpod_pod_failover',
              })
            }
          }
        }

        // =====================================================================
        // MOTOR DE SELEÇÃO INTELIGENTE DE GPU RUNPOD (PRIORIDADES 1 → 2 → 3)
        // - Prioridade 1: Reaproveitamento de Pod gerenciado pelo Atlas ativo e compatível (≤ US$ 1,11/h)
        // - Prioridade 2: Melhor GPU elegível no datacenter de Network Volume compatível com LTX-2.3
        // - Prioridade 3: Busca imediata em outros datacenters + disco temporário calculado + preparo automático
        // - Espera e reconsulta automática quando 0 GPUs elegíveis estiverem disponíveis temporariamente
        // =====================================================================
        if (!readyCandidate && input.allowTemporaryPodCreation) {
          const hfToken = activeHfToken

          // Pre-flight gratuito (sem criar Pod nem gastar créditos): valida credenciais RunPod
          if (!this.deps.skipProvisioning && !this.deps.createRunpodClient) {
            await jobManager.recordCheckpoint({
              jobId: asyncJob.jobId,
              status: 'running',
              progressPercent: 16,
              stageLabel: `Validando credenciais RunPod e requisitos ${targetPresetLabel} (custo zero)`,
              checkpoint: 'validating_credentials_preflight',
            })
            logger.info('ai_studio.runpod_provision.validating_credentials', { runId: input.runId, sceneId: input.sceneId })
            // Queda curta da API da RunPod: espera e tenta de novo (~5 min) em vez de derrubar o lote inteiro.
            await retryTransientRunpodCall(
              async () => {
                const rpCred = await withRunpodDeadline(
                  validateRunpodCredentials(apiKey, {
                    networkVolumeName: preferredStorageName,
                    fetchFn: this.deps.fetchFn ?? fetch,
                  }),
                  'validação das credenciais',
                )
                if (!rpCred.ok) {
                  throw new Error(`[RUNPOD_${rpCred.status.toUpperCase()}] ${rpCred.statusLabel}: ${rpCred.message}`)
                }
                return rpCred
              },
              {
                delaysMs: this.deps.runpodTransientRetryDelaysMs,
                shouldStop: () =>
                  input.abortSignal?.aborted ? 'seleção de GPU cancelada' : isRunPausedOrFinalized(),
                onRetry: ({ attempt, totalAttempts, waitMs, error }) => {
                  logger.warn('ai_studio.runpod_provision.api_unavailable_retry', {
                    runId: input.runId,
                    sceneId: input.sceneId,
                    attempt,
                    totalAttempts,
                    waitMs,
                    error: sanitizeText(error),
                  })
                  const msg = `RunPod sem resposta; nova tentativa em ${Math.round(waitMs / 1000)} s (${attempt}/${totalAttempts - 1})`
                  upsertRunEnv({ preparationPhase: 'evaluating_catalog', preparationMessage: `${msg}…`, recovering: true })
                  void jobManager
                    .recordCheckpoint({
                      jobId: asyncJob.jobId,
                      status: 'running',
                      progressPercent: 16,
                      stageLabel: msg,
                      checkpoint: 'runpod_api_unavailable_retry',
                    })
                    .catch(() => undefined)
                },
              },
            )
          }

          // Higiene preventiva: remove exclusivamente eventuais Pods temporários órfãos registrados por este perfil
          // (`atlas-pilot-temp-*` em `EXITED` sem lease ativa no watchdog). JAMAIS toca em Pods manuais ou em uso.
          try {
            const existingAll =
              typeof rp.listPods === 'function' ? await withRunpodDeadline(rp.listPods(), 'listagem de Pods') : []
            for (const orphan of existingAll) {
              if (
                isTemporaryPilotPodName(orphan.name) &&
                String(orphan.status ?? '').toUpperCase() === 'EXITED' &&
                !this.activeManagedSessions.has(orphan.id) &&
                !watchdog.listLeases().some((l) => l.podId === orphan.id && !l.stoppedAtIso) &&
                Boolean(this.tempPodRegistry.get(orphan.name) || this.tempPodRegistry.getByPodId(orphan.id))
              ) {
                await withRunpodDeadline(rp.terminatePod(orphan.id), 'encerramento de Pod órfão').catch(() => undefined)
              }
            }
          } catch {
            /* best-effort */
          }

          const maxAvailabilityRetries = Math.max(0, this.deps.maxAvailabilityRetries ?? 12)
          const availabilityRetryIntervalMs = Math.max(5, this.deps.availabilityRetryIntervalMs ?? 30_000)
          const permanentlyFailedCandidateKeys = new Set<string>()
          const candidateKey = (c: RunpodSelectionDecisionCandidate) =>
            c.mode === 'reuse_active_pod'
              ? `reuse:${c.podId ?? ''}`
              : `${c.mode}:${c.gpuId.toLowerCase()}:${(c.dataCenterId ?? 'ANY').toUpperCase()}`

          let fatalAbortedError: Error | null = null
          // Circuit breakers anti-loop: impedem contratação repetitiva quando Pods encerram em série
          // durante a inicialização (EXITED/404) ou falham no provisionamento.
          const MAX_CONSECUTIVE_BOOT_EXIT_PODS = 2
          const MAX_CREATED_PODS_PER_PROVISIONING = 3
          let consecutiveBootExitPods = 0
          let totalCreatedTempPods = 0

          for (let availabilityAttempt = 0; availabilityAttempt <= maxAvailabilityRetries; availabilityAttempt += 1) {
            if (process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1') {
              throw new Error(
                'RUNPOD_PAID_PROVISIONING_FORBIDDEN: ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1 bloqueou o provisionamento pago na RunPod.',
              )
            }
            if (input.abortSignal?.aborted) {
              throw new Error('RUNPOD_WAIT_ABORTED: seleção automática de GPU cancelada.')
            }
            const pausedOrDoneStatus = isRunPausedOrFinalized()
            if (pausedOrDoneStatus) {
              throw new Error(
                `RUNPOD_WAIT_ABORTED: produção em estado "${pausedOrDoneStatus}"; provisionamento RunPod interrompido.`,
              )
            }

            upsertRunEnv(
              {
                preparationPhase: 'evaluating_catalog',
                preparationMessage: `Consultando Pods ativos, Network Volumes e disponibilidade real RunPod (≤ US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h)…`,
                waitingRetryAttempt: availabilityAttempt,
                nextRetryAtIso: null,
                recovering: false,
                error: null,
              },
              {
                maxUsdPerHour: effectiveMaxUsdPerHour,
                strategy: effectiveStrategy,
                useNetworkVolume: effectiveUseNetworkVolume,
                preferredStorageName,
                workflowPreset: targetPreset,
                minVramGb: getWorkflowMinimumVramGb(targetPreset),
              },
            )

            await jobManager.recordCheckpoint({
              jobId: asyncJob.jobId,
              status: 'running',
              progressPercent: 16,
              stageLabel: `Consultando catálogo RunPod (Prioridades 1→2→3 · ≤ US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h · ≥ ${getWorkflowMinimumVramGb(targetPreset)} GB VRAM)`,
              checkpoint: 'selecting_temp_pod_gpu',
            })

            const catalogStartedAt = Date.now()
            const catalogErrors: string[] = []
            const readOrEmpty = <T,>(p: Promise<T[]>, label: string): Promise<T[]> =>
              withRunpodDeadline(p, label).catch((err) => {
                catalogErrors.push(`${label}: ${sanitizeText(err instanceof Error ? err.message : String(err))}`)
                return [] as T[]
              })
            const [livePodsRaw, liveCatalogRaw, liveVolumesRaw, liveGlobalVolumesRaw, liveDataCentersRaw] =
              await Promise.all([
                typeof rp.listPods === 'function' ? readOrEmpty(rp.listPods(), 'Pods') : Promise.resolve([]),
                typeof rp.listGpuTypes === 'function'
                  ? readOrEmpty(rp.listGpuTypes({ includeAvailability: true }), 'catálogo de GPUs')
                  : Promise.resolve([]),
                effectiveUseNetworkVolume && typeof rp.listNetworkVolumes === 'function'
                  ? readOrEmpty(rp.listNetworkVolumes(), 'Network Volumes')
                  : Promise.resolve([]),
                effectiveUseGlobalVolume && typeof rp.listGlobalVolumes === 'function'
                  ? readOrEmpty(rp.listGlobalVolumes(), 'Global Volumes')
                  : Promise.resolve([]),
                typeof rp.listDataCenters === 'function'
                  ? readOrEmpty(rp.listDataCenters({ includeGpuAvailability: true }), 'datacenters')
                  : Promise.resolve([]),
              ])
            logger.info('ai_studio.runpod_provision.catalog', {
              runId: input.runId,
              sceneId: input.sceneId,
              attempt: availabilityAttempt,
              durationMs: Date.now() - catalogStartedAt,
              pods: livePodsRaw.length,
              gpus: liveCatalogRaw.length,
              globalVolumes: liveGlobalVolumesRaw.length,
              dataCenters: liveDataCentersRaw.length,
              errors: catalogErrors,
            })

            // Nunca confundir listagem que falhou ou POST sem resposta com inexistência do Pod.
            for (const openRec of this.tempPodRegistry.listOpen()) {
              // Uma GPU possivelmente ainda cobrada ocupa orçamento até o provedor confirmar.
              if (openRec.state === 'termination_failed' ||
                  (openRec.runId !== input.runId && !openRec.podId && openRec.detail.startsWith('Criação incerta:'))) {
                fatalAbortedError = new Error('RUNPOD_CREATE_UNCERTAIN: há uma contratação ou encerramento anterior sem confirmação; aguarde a reconciliação antes de contratar outra GPU.')
                break
              }
              if (openRec.runId !== input.runId || openRec.podId) continue
              if (catalogErrors.some(error => error.startsWith('Pods:')) || typeof rp.listPods !== 'function') {
                fatalAbortedError = new Error('RUNPOD_CREATE_UNCERTAIN: não foi possível reconciliar o Pod anterior; contratação bloqueada.')
                break
              }
              const matches = livePodsRaw.filter(p => String(p.name ?? '').trim() === openRec.podName)
              if (matches.length > 1) {
                fatalAbortedError = new Error('RUNPOD_CREATE_UNCERTAIN: mais de um Pod com o nome registrado; revise o inventário.')
                break
              }
              if (matches.length === 1) {
                const matched = matches[0]!
                this.tempPodRegistry.markRunning(openRec.podName, { podId: matched.id })
                const verified = String(matched.status ?? '').toUpperCase() === 'TERMINATED' || await terminateRunpodVerified(rp, matched.id)
                this.tempPodRegistry.markFinished(matched.id, { verified, detail: 'Reconciliação de criação anterior sem resposta.' })
                if (!verified) {
                  fatalAbortedError = new Error('RUNPOD_CREATE_UNCERTAIN: encerramento do Pod anterior ainda não confirmado.')
                  break
                }
              } else if (openRec.detail.startsWith('Criação incerta:') && Date.now() - Date.parse(openRec.lastActivityAt) < 2 * 60_000) {
                fatalAbortedError = new Error('RUNPOD_CREATE_UNCERTAIN: aguardando confirmação da criação anterior na RunPod.')
                break
              } else {
                this.tempPodRegistry.markNeverCreated(openRec.podName, 'Listagem do provedor confirmou que o Pod anterior não existe.')
              }
            }
            if (fatalAbortedError) break

            const telemetryByGpu = this.telemetryStore.getAggregatedMetrics(targetPreset)
            const plan = planIntelligentRunpodGpuSelection({
              workflowPreset: targetPreset,
              maxUsdPerHour: effectiveMaxUsdPerHour,
              strategy: effectiveStrategy,
              useNetworkVolume: effectiveUseNetworkVolume,
              preferredStorageName,
              explicitNetworkVolumeId: input.networkVolumeId?.trim() || baseSelectionPrefs.volumeId || undefined,
              useGlobalVolume: effectiveUseGlobalVolume,
              preferredGlobalVolumeName,
              explicitGlobalVolumeId: input.globalVolumeId?.trim() || baseSelectionPrefs.globalVolumeId || undefined,
              explicitDataCenterFilter: input.dataCenterIds,
              explicitGpuFilter:
                input.temporaryPodGpuAllowlist && input.temporaryPodGpuAllowlist.length > 0
                  ? input.temporaryPodGpuAllowlist
                  : undefined,
              pods: livePodsRaw.map((p) => summarizeV2Pod(p)),
              gpuCatalog: liveCatalogRaw.map((g) => summarizeGpuType(g)),
              networkVolumes: liveVolumesRaw.map((v) => summarizeNetworkVolume(v)),
              globalVolumes: liveGlobalVolumesRaw.map((v) => summarizeGlobalVolume(v)),
              dataCenters: liveDataCentersRaw,
              atlasManagedPodIds: this.collectAtlasManagedPodIds(),
              busyPodIds: this.collectBusyPodIds(input.runId),
              isAtlasManagedPodName: isTemporaryPilotPodName,
              authorizedPodIds: input.authorizedPodIds,
              knownReadyPodIds,
              telemetryByGpu,
              requiredModels: LTX_2_3_VERIFIED_MODEL_MANIFEST,
              sceneCountEstimate: input.sceneCountEstimate ?? 4,
            })
            activeSelectionPlan = plan

            const actionableCandidates = plan.candidates.filter(
              (c) => !permanentlyFailedCandidateKeys.has(candidateKey(c)),
            )
            logger.info('ai_studio.runpod_provision.plan', {
              runId: input.runId,
              sceneId: input.sceneId,
              attempt: availabilityAttempt,
              candidates: plan.candidates.length,
              actionable: actionableCandidates.length,
              discarded: plan.discarded.length,
              top: actionableCandidates
                .slice(0, 5)
                .map((c) => `P${c.priorityTier} ${c.mode} ${c.gpuId} ${c.dataCenterId ?? 'ANY'} ${c.cloud} US$${c.confirmedHourlyPriceUsd}`),
            })

            if (actionableCandidates.length === 0) {
              const nextRetryIso =
                availabilityAttempt < maxAvailabilityRetries
                  ? new Date(Date.now() + availabilityRetryIntervalMs).toISOString()
                  : null
              const waitMsg =
                availabilityAttempt < maxAvailabilityRetries
                  ? `Nenhuma GPU elegível disponível agora (≤ US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h · ≥ ${plan.minVramGb} GB VRAM). Nova consulta automática em ${Math.ceil(availabilityRetryIntervalMs / 1000)}s (tentativa ${availabilityAttempt + 1}/${maxAvailabilityRetries}).`
                  : `Nenhuma GPU elegível disponível após ${availabilityAttempt + 1} consulta(s) automática(s).`
              this.bindingStore.upsertBinding({
                runId: input.runId,
                ownerUserId: input.ownerUserId,
                projectId: input.projectId,
                projectName: project.name,
                workflowPreset: targetPreset,
                environmentState: 'waiting_gpu',
                preparationPhase: 'waiting_gpu_availability',
                preparationMessage: waitMsg,
              })
              upsertRunEnv(
                {
                  preparationPhase: 'waiting_gpu_availability',
                  preparationMessage: waitMsg,
                  waitingRetryAttempt: availabilityAttempt + 1,
                  nextRetryAtIso: nextRetryIso,
                  recovering: availabilityAttempt < maxAvailabilityRetries,
                  error: null,
                },
                buildRunpodGpuSelectionLiveStateFromPlan(plan, {
                  source: 'active_execution',
                  preparationPhase: 'waiting_gpu_availability',
                  preparationMessage: waitMsg,
                  waitingRetryAttempt: availabilityAttempt + 1,
                  nextRetryAtIso: nextRetryIso,
                  activeRunId: input.runId,
                  activeProjectName: project.name,
                }),
              )

              if (availabilityAttempt < maxAvailabilityRetries) {
                await jobManager.recordCheckpoint({
                  jobId: asyncJob.jobId,
                  status: 'running',
                  progressPercent: 16,
                  stageLabel: `Aguardando GPU elegível (≤ US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h · ≥ ${plan.minVramGb} GB VRAM) — reconsulta ${availabilityAttempt + 1}/${maxAvailabilityRetries}`,
                  checkpoint: 'waiting_gpu_availability',
                })
                const handed = await sleepOrClaimHandoff(availabilityRetryIntervalMs)
                if (handed?.comfyUrl) {
                  applyReusedSession(handed)
                  readyCandidate = handed.selectedPod
                  break
                }
                continue
              }

              const discardedSummary = plan.discarded
                .slice(0, 5)
                .map((d) => `${d.displayName} [${d.reasonCode}]`)
                .join('; ')
              throw new Error(
                `Nenhuma GPU RunPod elegível disponível para ${targetPresetLabel} (teto US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h, VRAM ≥ ${plan.minVramGb} GB)${discardedSummary ? `. Descartadas: ${discardedSummary}` : ''}.`,
              )
            }

            let hadOnlyHostCapacityFailures = true

            for (const cand of actionableCandidates) {
              if (input.abortSignal?.aborted) {
                fatalAbortedError = new Error('RUNPOD_WAIT_ABORTED: seleção automática de GPU cancelada pelo usuário.')
                break
              }
              activeSelectionCandidate = cand
              upsertRunEnv(
                {
                  podId: cand.podId,
                  podName: cand.podName,
                  gpuId: cand.gpuId,
                  gpuDisplayName: cand.gpuDisplayName,
                  vramGb: cand.vramGb,
                  architecture: cand.hardware.architecture,
                  validationStatus: cand.validationStatus,
                  dataCenterId: cand.dataCenterId,
                  storageMode:
                    cand.mode === 'reuse_active_pod'
                      ? 'reuse_active_pod'
                      : cand.mode === 'provision_with_storage'
                        ? 'network_volume'
                        : cand.globalVolumeId
                          ? 'global_volume'
                          : 'ephemeral_other_dc',
                  storageId: cand.networkVolumeId ?? cand.globalVolumeId ?? null,
                  storageName: cand.networkVolumeName ?? cand.globalVolumeName ?? null,
                  hourlyPriceUsd: cand.confirmedHourlyPriceUsd,
                  priceConfirmed: cand.confirmedHourlyPriceUsd > 0,
                  preparationPhase: 'revalidating_price',
                  preparationMessage: `Revalidando preço e preparando ${cand.gpuDisplayName}${cand.dataCenterId ? ` em ${cand.dataCenterId}` : ''} (Prioridade ${cand.priorityTier})…`,
                  waitingRetryAttempt: availabilityAttempt,
                  nextRetryAtIso: null,
                  recovering: false,
                  error: null,
                },
                buildRunpodGpuSelectionLiveStateFromPlan(
                  { ...plan, selected: cand },
                  {
                    source: 'active_execution',
                    preparationPhase: 'revalidating_price',
                    preparationMessage: `Revalidando preço e preparando ${cand.gpuDisplayName}${cand.dataCenterId ? ` em ${cand.dataCenterId}` : ''} (Prioridade ${cand.priorityTier})…`,
                    waitingRetryAttempt: availabilityAttempt,
                    nextRetryAtIso: null,
                    activeRunId: input.runId,
                    activeProjectName: project.name,
                  },
                ),
              )

              // ---------------------------------------------------------------
              // PRIORIDADE 1 — REAPROVEITAMENTO DE POD ATLAS ATIVO E COMPATÍVEL
              // ---------------------------------------------------------------
              if (cand.mode === 'reuse_active_pod' && cand.podId) {
                const existingOwner = this.podOwnerRunByPodId.get(cand.podId)
                if (existingOwner && existingOwner !== input.runId) {
                  continue
                }
                this.assignPodOwnership(cand.podId, input.runId)
                let liveCostPerHr: number | null | undefined = cand.confirmedHourlyPriceUsd
                if (typeof rp.getPod === 'function') {
                  try {
                    const freshPodRaw = await withRunpodDeadline(rp.getPod(cand.podId), 'consulta do Pod ativo')
                    const freshPod = summarizeV2Pod(freshPodRaw)
                    const freshStatus = String(freshPod.status ?? '').toUpperCase()
                    if (freshStatus === 'TERMINATED' || freshStatus === 'EXITED' || freshStatus === 'STOPPED') {
                      this.releasePodOwnership(cand.podId, input.runId)
                      permanentlyFailedCandidateKeys.add(candidateKey(cand))
                      attemptHistory.push({
                        podId: cand.podId,
                        podName: cand.podName ?? cand.podId,
                        gpuType: cand.gpuId,
                        vramGb: cand.vramGb,
                        costPerHr: freshPod.costPerHr,
                        outcome: 'host_unavailable',
                        detail: `Pod Atlas ${cand.podName ?? cand.podId} mudou para estado ${freshStatus} antes do reaproveitamento.`,
                        accruedUsd: 0,
                        stopVerified: null,
                      })
                      continue
                    }
                    if (freshPod.costPerHr != null && freshPod.costPerHr > 0) liveCostPerHr = freshPod.costPerHr
                  } catch {
                    /* segue com preço já validado na listagem se getPod indisponível no mock */
                  }
                }
                const podPriceCheck = revalidateExistingPodPrice({
                  podId: cand.podId,
                  podName: cand.podName ?? cand.podId,
                  costPerHr: liveCostPerHr,
                  maxUsdPerHour: effectiveMaxUsdPerHour,
                })
                if (!podPriceCheck.ok) {
                  this.releasePodOwnership(cand.podId, input.runId)
                  permanentlyFailedCandidateKeys.add(candidateKey(cand))
                  lastFailureMessage = podPriceCheck.message
                  attemptHistory.push({
                    podId: cand.podId,
                    podName: cand.podName ?? cand.podId,
                    gpuType: cand.gpuId,
                    vramGb: cand.vramGb,
                    costPerHr: podPriceCheck.confirmedPriceUsd,
                    outcome: 'provisioning_failed',
                    detail: podPriceCheck.message,
                    accruedUsd: 0,
                    stopVerified: null,
                  })
                  continue
                }

                const existingManaged = this.activeManagedSessions.get(cand.podId) ?? null
                const reuseUrl = existingManaged?.comfyUrl || cand.podComfyUrl || comfyRunpodProxyUrl(cand.podId)
                const reuseAuthToken = existingManaged?.authToken ?? this.resolveComfyAuthToken()

                selectedStorageMode = cand.networkVolumeId
                  ? 'network_volume'
                  : cand.globalVolumeId
                    ? 'global_volume'
                    : 'reuse_active_pod'
                storageModeConfirmed = true
                selectedNetworkVolumeId = cand.networkVolumeId
                selectedGlobalVolumeId = cand.globalVolumeId ?? null
                selectedDataCenterId = cand.dataCenterId
                activePodCostPerHr = podPriceCheck.confirmedPriceUsd!
                activePodStartedAtMs = Date.now()
                attachedPersistentVolumeInfo = {
                  mode: cand.networkVolumeId
                    ? 'network_volume'
                    : cand.globalVolumeId
                      ? 'global_volume'
                      : 'ephemeral_local_disk',
                  id: cand.networkVolumeId ?? cand.globalVolumeId ?? null,
                  name: cand.networkVolumeName ?? cand.globalVolumeName ?? null,
                  sizeGb: cand.networkVolumeSizeGb,
                  dataCenter: cand.dataCenterId,
                }
                lastStorageFallbackReason = null

                try {
                  provisioningStartedAtMs = Date.now()
                  await jobManager.recordCheckpoint({
                    jobId: asyncJob.jobId,
                    status: 'running',
                    progressPercent: 20,
                    stageLabel: `Prioridade 1 — Reaproveitando Pod Atlas ativo ${cand.podName ?? cand.podId} (${cand.gpuDisplayName} · US$ ${podPriceCheck.confirmedPriceUsd!.toFixed(2)}/h)`,
                    checkpoint: 'reusing_active_atlas_pod',
                  })
                  await waitForComfyReady(
                    reuseUrl,
                    `${cand.podName ?? cand.podId} (${cand.gpuDisplayName})`,
                    rp,
                    cand.podId,
                    reuseAuthToken,
                  )

                  const reuseClient =
                    this.deps.createComfyClient?.(reuseUrl, reuseAuthToken) ??
                    new ComfyClient(reuseUrl, { authToken: reuseAuthToken })

                  if (profile.selection.preset !== 'custom' && !this.deps.skipProvisioning) {
                    const prov = await inspectAndProvisionLtxPod({
                      preset: targetPreset,
                      podId: cand.podId,
                      expectedGpuType: cand.gpuId || cand.gpuDisplayName,
                      networkVolumeId: cand.networkVolumeId,
                      networkVolumeSizeGb: cand.networkVolumeSizeGb,
                      globalVolumeId: cand.globalVolumeId ?? null,
                      globalVolumeMountPath: cand.globalVolumeMountPath ?? null,
                      baseUrl: reuseUrl,
                      workflow: profile.template,
                      client: reuseClient,
                      hfToken,
                      fetchFn: this.deps.fetchFn,
                      pollIntervalMs: this.deps.provisionPollIntervalMs,
                      timeoutMs: this.deps.provisionTimeoutMs,
                      allowAutoDependencyInstall: false,
                      execInPod:
                        typeof rp.execPod === 'function'
                          ? (command, env, timeoutSeconds) =>
                            rp
                              .execPod(cand.podId!, {
                                command,
                                timeoutSeconds: Math.max(5, Math.min(25, Math.floor(timeoutSeconds ?? 20))),
                                ...(env ? { env } : {}),
                              })
                              .catch(() => null)
                          : undefined,
                      onPreparationPhase: (phase, message) => {
                        upsertRunEnv({
                          preparationPhase: phase,
                          preparationMessage: message,
                        })
                      },
                      onDownloadProgress: (snapshot) => {
                        upsertRunEnv({
                          preparationPhase: snapshot.active ? 'downloading_models' : 'ready',
                          downloadProgress: snapshot,
                        })
                      },
                      onStorageTelemetry: ({ storageUsage, presentModels, missingModels }) => {
                        upsertRunEnv({
                          storageUsage,
                          presentModels,
                          missingModels,
                        })
                      },
                      onProgress: async (u) => {
                        await jobManager.recordCheckpoint({
                          jobId: asyncJob.jobId,
                          status: 'running',
                          progressPercent: u.progressPercent,
                          stageLabel: `${u.stageLabel} [${cand.podName ?? cand.podId}]`,
                          checkpoint: 'provisioning_ltx_models',
                        })
                      },
                    })
                    if (!prov.ok) {
                      if (prov.failureCode === 'INCOMPATIBLE_GPU_ENVIRONMENT') {
                        this.telemetryStore.recordObservation({
                          gpuId: cand.gpuId,
                          gpuName: cand.gpuDisplayName,
                          workflowPreset: targetPreset,
                          dataCenterId: cand.dataCenterId,
                          storageMode: 'reuse_active_pod',
                          vramTotalGb: prov.runtimeValidation?.vramTotalGb ?? cand.vramGb,
                          cudaVersion: prov.runtimeValidation?.cudaVersion ?? null,
                          driverVersion: prov.runtimeValidation?.driverVersion ?? null,
                          computeCapability:
                            prov.runtimeValidation?.computeCapability != null
                              ? String(prov.runtimeValidation.computeCapability)
                              : null,
                          comfyuiVersion: prov.runtimeValidation?.comfyuiVersion ?? null,
                          pytorchVersion: prov.runtimeValidation?.pytorchVersion ?? null,
                          costPerHr: podPriceCheck.confirmedPriceUsd,
                          outcome: 'failed_compat',
                          detail: prov.message,
                        })
                      }
                      throw new Error(`[${prov.failureCode ?? 'PROVISION_FAILED'}] ${prov.message}`)
                    }
                    downloadDurationSec = prov.downloadDurationSec ?? null
                    provisioningReport = prov
                  }

                  provisioningFinishedAtMs = Date.now()
                  borrowedFromActiveAtlasPod = true
                  selectedDataCenterId = cand.dataCenterId
                  selectedStorageMode = 'reuse_active_pod'
                  selectedNetworkVolumeId = cand.networkVolumeId
                  attachedPersistentVolumeInfo = {
                    mode: cand.networkVolumeId ? 'network_volume' : 'ephemeral_local_disk',
                    id: cand.networkVolumeId,
                    name: cand.networkVolumeName,
                    sizeGb: cand.networkVolumeSizeGb,
                    dataCenter: cand.dataCenterId,
                  }
                  activeJobComfyAuthToken = reuseAuthToken
                  readyCandidate = {
                    id: cand.podId,
                    name: cand.podName ?? cand.podId,
                    status: 'RUNNING',
                    gpuType: cand.gpuId,
                    vramGb: cand.vramGb,
                    costPerHr: podPriceCheck.confirmedPriceUsd!,
                    dataCenterId: cand.dataCenterId,
                    comfyUrl: reuseUrl,
                    selectionReasons: cand.selectionReasons,
                  }
                  selectedPod = readyCandidate
                  comfyUrl = reuseUrl
                  upsertRunEnv({
                    podId: cand.podId,
                    podName: cand.podName ?? cand.podId,
                    gpuId: cand.gpuId,
                    gpuDisplayName: cand.gpuDisplayName,
                    vramGb: cand.vramGb,
                    dataCenterId: cand.dataCenterId,
                    storageMode: 'reuse_active_pod',
                    storageId: cand.networkVolumeId,
                    storageName: cand.networkVolumeName,
                    hourlyPriceUsd: podPriceCheck.confirmedPriceUsd!,
                    priceConfirmed: true,
                    comfyEndpoint: reuseUrl,
                    preparationPhase: 'ready',
                    preparationMessage: `Pod Atlas ativo reutilizado (${cand.podName ?? cand.podId} · ${cand.gpuDisplayName}).`,
                    downloadProgress: provisioningReport?.downloadProgress ?? null,
                    recovering: false,
                    error: null,
                  })
                  emitSessionState()
                  break
                } catch (reuseErr) {
                  // Falha ao reaproveitar Pod ativo (ex.: senha de sessão anterior ou CUDA incompatível):
                  // NUNCA encerra o Pod ativo de outro fluxo — libera posse e segue para Prioridade 2/3.
                  this.releasePodOwnership(cand.podId, input.runId)
                  const msg = sanitizeText(reuseErr instanceof Error ? reuseErr.message : String(reuseErr))
                  lastFailureMessage = msg
                  permanentlyFailedCandidateKeys.add(candidateKey(cand))
                  attemptHistory.push({
                    podId: cand.podId,
                    podName: cand.podName ?? cand.podId,
                    gpuType: cand.gpuId,
                    vramGb: cand.vramGb,
                    costPerHr: podPriceCheck.confirmedPriceUsd,
                    outcome: 'provisioning_failed',
                    detail: `Reaproveitamento falhou (seguindo para próximo candidato sem interromper Pod ativo): ${msg}`,
                    accruedUsd: 0,
                    stopVerified: null,
                  })
                  continue
                }
              }

              // ---------------------------------------------------------------
              // PRIORIDADES 2 & 3 — PROVISIONAMENTO AUTOMÁTICO COM REVALIDAÇÃO
              // DE PREÇO IMEDIATAMENTE ANTES DA CONTRATAÇÃO (≤ US$ 1,11/h)
              // ---------------------------------------------------------------
              let freshCatalog = liveCatalogRaw.map((g) => summarizeGpuType(g))
              if (typeof rp.listGpuTypes === 'function') {
                try {
                  const recheckStartedAt = Date.now()
                  const recheckRaw = await withRunpodDeadline(
                    rp.listGpuTypes({ includeAvailability: true }),
                    'revalidação de preço',
                  )
                  freshCatalog = recheckRaw.map((g) => summarizeGpuType(g))
                  logger.info('ai_studio.runpod_provision.price_recheck', {
                    runId: input.runId,
                    sceneId: input.sceneId,
                    gpuId: cand.gpuId,
                    dataCenterId: cand.dataCenterId,
                    durationMs: Date.now() - recheckStartedAt,
                    gpus: freshCatalog.length,
                  })
                } catch (priceFetchErr) {
                  // Se o preço efetivo não puder ser confirmado imediatamente antes da contratação, NÃO contrata.
                  const pMsg = sanitizeText(priceFetchErr instanceof Error ? priceFetchErr.message : String(priceFetchErr))
                  lastFailureMessage = `Revalidação pré-provisionamento bloqueada (preço não confirmado): ${pMsg}`
                  attemptHistory.push({
                    podId: `price-unconfirmed:${cand.gpuId}`,
                    podName: cand.gpuDisplayName,
                    gpuType: cand.gpuId,
                    vramGb: cand.vramGb,
                    costPerHr: null,
                    outcome: 'provisioning_failed',
                    detail: lastFailureMessage,
                    accruedUsd: 0,
                    stopVerified: null,
                  })
                  continue
                }
              }

              // Network Volume SEMPRE usa Secure Cloud na criação: revalidar o preço REAL da nuvem efetiva!
              const effectiveCloudForHire: 'SECURE' | 'COMMUNITY' = cand.networkVolumeId
                ? 'SECURE'
                : cand.cloud
              const preHirePrice = revalidateGpuPriceBeforeProvisioning({
                gpuId: cand.gpuId,
                cloud: effectiveCloudForHire,
                liveCatalog: freshCatalog,
                maxUsdPerHour: effectiveMaxUsdPerHour,
              })
              if (!preHirePrice.ok || preHirePrice.confirmedPriceUsd == null) {
                logger.warn('ai_studio.runpod_provision.price_blocked', {
                  runId: input.runId,
                  gpuId: cand.gpuId,
                  cloud: effectiveCloudForHire,
                  reasonCode: preHirePrice.reasonCode ?? null,
                  message: preHirePrice.message,
                })
                lastFailureMessage = preHirePrice.message
                if (preHirePrice.reasonCode === 'OVER_MAX_PRICE' || preHirePrice.reasonCode === 'UNCONFIRMED_PRICE') {
                  permanentlyFailedCandidateKeys.add(candidateKey(cand))
                }
                attemptHistory.push({
                  podId: `price-blocked:${cand.gpuId}`,
                  podName: cand.gpuDisplayName,
                  gpuType: cand.gpuId,
                  vramGb: cand.vramGb,
                  costPerHr: preHirePrice.confirmedPriceUsd,
                  outcome: 'provisioning_failed',
                  detail: preHirePrice.message,
                  accruedUsd: 0,
                  stopVerified: null,
                })
                continue
              }

              if (totalCreatedTempPods >= MAX_CREATED_PODS_PER_PROVISIONING) {
                fatalAbortedError = new Error(
                  `RUNPOD_REPEATED_POD_EXIT_CIRCUIT_BREAKER: limite de ${MAX_CREATED_PODS_PER_PROVISIONING} Pods criados por tentativa atingido (último erro: ${lastFailureMessage || 'falha de provisionamento'}). Novas contratações bloqueadas para evitar loop de gastos.`,
                )
                break
              }
              const preCreateRunStatus = isRunPausedOrFinalized()
              if (preCreateRunStatus) {
                fatalAbortedError = new Error(
                  `RUNPOD_WAIT_ABORTED: produção em estado "${preCreateRunStatus}" — criação de novo Pod bloqueada.`,
                )
                break
              }

              const generatedPassword = generateSecureComfyPassword(28)
              if (generatedPassword.length < LTX_2_3_COMFY_PASSWORD_MIN_LENGTH) {
                throw new Error('Falha ao gerar COMFYUI_PASSWORD com comprimento mínimo seguro (>= 12 caracteres).')
              }
              tempComfyPassword = generatedPassword
              const tempComfyAuthToken = `Bearer ${generatedPassword}`
              const runTag = input.runId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6) || 'run'
              const tempPodName = `${tempPodPrefix}${runTag}-${input.sceneId}-${crypto.randomBytes(3).toString('hex')}`

              const preCreateBudgetCheck = checkRunpodBudgetCap()
              if (!preCreateBudgetCheck.ok) {
                fatalAbortedError = new Error(preCreateBudgetCheck.message || 'BUDGET_LIMIT_DURING_PROVISIONING')
                break
              }
              const usingStorageVolume = cand.mode === 'provision_with_storage' && Boolean(cand.networkVolumeId)
              const usingGlobalVolume = effectiveUseGlobalVolume && !usingStorageVolume && Boolean(cand.globalVolumeId)
              const globalMountPath = cand.globalVolumeMountPath || LTX_2_3_GLOBAL_VOLUME_MOUNT_PATH
              const plannedStorageMode: 'network_volume' | 'global_volume' | 'ephemeral_other_dc' =
                usingStorageVolume ? 'network_volume' : usingGlobalVolume ? 'global_volume' : 'ephemeral_other_dc'
              const requirePersistent = (() => { try { return sqliteComfyStore.getConfig().runpodRequirePersistentModels === true } catch { return false } })()
              const preventSilentFallback =
                requirePersistent || input.preventSilentStorageFallback === true || this.deps.preventSilentStorageFallback === true
              if (requirePersistent && !usingStorageVolume && !usingGlobalVolume) {
                fatalAbortedError = new Error('STORAGE_FALLBACK_BLOCKED_WITHOUT_AUTHORIZATION: nenhum volume de modelos persistente disponível. Configure o armazenamento ou autorize disco temporário.')
                break
              }
              const allowConcurrentSharedVolume =
                input.allowConcurrentSharedNetworkVolumeMount ??
                this.deps.allowConcurrentSharedNetworkVolumeMount ??
                true
              if (!usingStorageVolume && effectiveUseNetworkVolume && preventSilentFallback) {
                fatalAbortedError = new Error(
                  `STORAGE_FALLBACK_BLOCKED_WITHOUT_AUTHORIZATION: Network Volume "${preferredStorageName}" indisponível para ${cand.gpuDisplayName}; fallback silencioso para disco efêmero está bloqueado.`,
                )
                break
              }
              if (usingStorageVolume && cand.networkVolumeId) {
                const busyVolumes = this.collectBusyNetworkVolumeIds(input.runId)
                const busyOwnerRunId = busyVolumes.get(cand.networkVolumeId)
                if (busyOwnerRunId) {
                  logger.warn('ai_studio.runpod.shared_network_volume_concurrent_mount', {
                    runId: input.runId,
                    volumeId: cand.networkVolumeId,
                    ownerRunId: busyOwnerRunId,
                    allowConcurrentSharedVolume,
                  })
                  if (!allowConcurrentSharedVolume) {
                    const contentionMsg = `SHARED_NETWORK_VOLUME_IN_USE_BY_ANOTHER_POD: o Network Volume ${cand.networkVolumeName ?? cand.networkVolumeId} (${cand.networkVolumeId}) já está montado em /workspace pela produção ${busyOwnerRunId}. Provisão concorrente bloqueada sem trocar armazenamento silenciosamente.`
                    lastFailureMessage = contentionMsg
                    if (preventSilentFallback) {
                      fatalAbortedError = new Error(contentionMsg)
                      break
                    }
                    permanentlyFailedCandidateKeys.add(candidateKey(cand))
                    attemptHistory.push({
                      podId: `shared-volume-busy:${cand.networkVolumeId}`,
                      podName: tempPodName,
                      gpuType: cand.gpuId,
                      vramGb: cand.vramGb,
                      costPerHr: preHirePrice.confirmedPriceUsd,
                      outcome: 'provisioning_failed',
                      detail: contentionMsg,
                      accruedUsd: 0,
                      stopVerified: null,
                    })
                    continue
                  }
                }
              }
              const diskPlan = calculateRequiredPodDiskPlan(LTX_2_3_VERIFIED_MODEL_MANIFEST)
              const candidateDataCenterIds = cand.dataCenterId ? [cand.dataCenterId] : undefined

              // Atualiza imediatamente o estado da sessão para que nenhum callback intermediário
              // (onPreparationPhase / onDownloadProgress) reverta para "Ambiente temporário" ou "US$ 0,00/h".
              selectedStorageMode = plannedStorageMode
              storageModeConfirmed = true
              selectedNetworkVolumeId = usingStorageVolume ? cand.networkVolumeId : null
              selectedGlobalVolumeId = usingGlobalVolume ? (cand.globalVolumeId ?? null) : null
              selectedDataCenterId = cand.dataCenterId
              activePodCostPerHr = preHirePrice.confirmedPriceUsd

              const tier2FailureNotes = attemptHistory
                .filter((a) => plan.compatibleStorage?.dataCenterId && a.outcome !== 'succeeded')
                .map((a) => `${a.gpuType ?? a.podName}: ${a.detail}`)
              const fallbackReasonForTemp =
                !usingStorageVolume && effectiveUseNetworkVolume
                  ? (tier2FailureNotes.length > 0 && plan.compatibleStorage
                      ? `Volume persistente "${plan.compatibleStorage.volumeName}" (${plan.compatibleStorage.volumeId} · ${plan.compatibleStorage.dataCenterId}) não pôde ser anexado nesta tentativa (${tier2FailureNotes[tier2FailureNotes.length - 1]}); recorrendo a ${usingGlobalVolume ? `Global Volume "${cand.globalVolumeName ?? preferredGlobalVolumeName}"` : 'ambiente temporário'} em ${cand.dataCenterId ?? 'outro datacenter'}.`
                      : plan.storageFallbackReason ||
                        `Volume persistente "${preferredStorageName}" indisponível neste datacenter; usando ${usingGlobalVolume ? `Global Volume "${cand.globalVolumeName ?? preferredGlobalVolumeName}"` : `disco temporário (${diskPlan.workspaceVolumeGb} GB)`} em ${cand.dataCenterId ?? 'datacenter automático'}.`)
                  : null
              lastStorageFallbackReason = fallbackReasonForTemp

              attachedPersistentVolumeInfo = usingStorageVolume
                ? {
                    mode: 'network_volume',
                    id: cand.networkVolumeId,
                    name: cand.networkVolumeName,
                    sizeGb: cand.networkVolumeSizeGb,
                    dataCenter: cand.dataCenterId,
                  }
                : usingGlobalVolume
                  ? {
                      mode: 'global_volume',
                      id: cand.globalVolumeId ?? null,
                      name: cand.globalVolumeName ?? preferredGlobalVolumeName,
                      sizeGb: null,
                      dataCenter: cand.dataCenterId,
                    }
                  : {
                      mode: 'ephemeral_local_disk',
                      id: null,
                      name: null,
                      sizeGb: diskPlan.workspaceVolumeGb,
                      dataCenter: cand.dataCenterId,
                    }

              const provMsg = usingStorageVolume
                ? `Provisionando ${cand.gpuDisplayName} em ${cand.dataCenterId ?? 'DC'} com volume persistente ${cand.networkVolumeName} (${cand.networkVolumeId} · ${cand.networkVolumeSizeGb ?? '?'} GB) a US$ ${preHirePrice.confirmedPriceUsd.toFixed(2)}/h…`
                : usingGlobalVolume
                  ? `Provisionando ${cand.gpuDisplayName} em ${cand.dataCenterId ?? 'datacenter automático'} com Global Volume ${cand.globalVolumeName ?? preferredGlobalVolumeName} (${cand.globalVolumeId} · ${globalMountPath}) + SSD local ${LTX_2_3_GLOBAL_VOLUME_CONTAINER_DISK_GB} GB a US$ ${preHirePrice.confirmedPriceUsd.toFixed(2)}/h…`
                  : `${fallbackReasonForTemp ? `${fallbackReasonForTemp} ` : ''}Provisionando ${cand.gpuDisplayName} em ${cand.dataCenterId ?? 'outro datacenter'} com disco temporário ${diskPlan.workspaceVolumeGb} GB (US$ ${preHirePrice.confirmedPriceUsd.toFixed(2)}/h)…`
              if (!usingStorageVolume && fallbackReasonForTemp) {
                logger.warn('ai_studio.runpod.storage_fallback_reason', {
                  runId: input.runId,
                  gpuId: cand.gpuId,
                  dataCenterId: cand.dataCenterId,
                  reason: fallbackReasonForTemp,
                })
              }
              upsertRunEnv({
                podName: tempPodName,
                gpuId: cand.gpuId,
                gpuDisplayName: cand.gpuDisplayName,
                vramGb: cand.vramGb,
                architecture: cand.hardware.architecture,
                validationStatus: cand.validationStatus,
                dataCenterId: cand.dataCenterId,
                storageMode: plannedStorageMode,
                storageId: usingStorageVolume ? cand.networkVolumeId : usingGlobalVolume ? (cand.globalVolumeId ?? null) : null,
                storageName: usingStorageVolume
                  ? cand.networkVolumeName
                  : usingGlobalVolume
                    ? (cand.globalVolumeName ?? preferredGlobalVolumeName)
                    : null,
                storageCapacityGb: usingStorageVolume
                  ? cand.networkVolumeSizeGb
                  : usingGlobalVolume
                    ? LTX_2_3_GLOBAL_VOLUME_CONTAINER_DISK_GB
                    : diskPlan.workspaceVolumeGb,
                storageSummary: usingStorageVolume
                  ? `Volume persistente ${cand.networkVolumeName ?? cand.networkVolumeId} (${cand.networkVolumeId ?? 'id n/d'} · ${cand.networkVolumeSizeGb ?? '?'} GB · ${cand.dataCenterId ?? 'DC'})`
                  : usingGlobalVolume
                    ? `Volume Global ${cand.globalVolumeName ?? preferredGlobalVolumeName} (${cand.globalVolumeId} · ${globalMountPath} · SSD local ${LTX_2_3_GLOBAL_VOLUME_CONTAINER_DISK_GB} GB)`
                    : `Ambiente temporário (${diskPlan.workspaceVolumeGb} GB · ${cand.dataCenterId ?? 'auto'})`,
                storageFallbackReason: fallbackReasonForTemp,
                hourlyPriceUsd: preHirePrice.confirmedPriceUsd,
                priceConfirmed: true,
                preparationPhase: 'provisioning_pod',
                preparationMessage: provMsg,
              })
              this.bindingStore.upsertBinding({
                runId: input.runId,
                ownerUserId: input.ownerUserId,
                projectId: input.projectId,
                projectName: project.name,
                batchRequestId: input.requestId,
                workflowPreset: targetPreset,
                podName: tempPodName,
                gpuType: cand.gpuId,
                vramGb: cand.vramGb,
                dataCenterId: cand.dataCenterId,
                storageMode: plannedStorageMode,
                storageVolumeId: usingStorageVolume
                  ? cand.networkVolumeId
                  : usingGlobalVolume
                    ? (cand.globalVolumeId ?? null)
                    : null,
                storageVolumeName: usingStorageVolume
                  ? cand.networkVolumeName
                  : usingGlobalVolume
                    ? (cand.globalVolumeName ?? preferredGlobalVolumeName)
                    : null,
                costPerHr: preHirePrice.confirmedPriceUsd,
                environmentState: 'provisioning',
                preparationPhase: 'provisioning_pod',
                preparationMessage: provMsg,
              })

              await jobManager.recordCheckpoint({
                jobId: asyncJob.jobId,
                status: 'running',
                progressPercent: 17,
                stageLabel: `Prioridade ${cand.priorityTier} — Criando Pod ${targetPresetLabel} (${cand.gpuDisplayName} · ${cand.dataCenterId ?? 'auto'} · US$ ${preHirePrice.confirmedPriceUsd.toFixed(2)}/h${usingStorageVolume ? ` · storage ${cand.networkVolumeName}` : usingGlobalVolume ? ` · global ${cand.globalVolumeName ?? preferredGlobalVolumeName}` : ` · disco ${diskPlan.workspaceVolumeGb} GB`})`,
                checkpoint: 'creating_temp_runpod_pod',
              })

              const remainingUsd = remainingRunpodBudgetUsd()
              const remoteStopAt = initialRemoteStopAt(remainingUsd, effectiveMaxUsdPerHour)

              // Registro persistente ANTES de criar: proteção garantida contra órfãos mesmo em crash
              try {
                this.tempPodRegistry.recordCreating({
                  podName: tempPodName,
                  ownerUserId: input.ownerUserId,
                  projectId: input.projectId ?? null,
                  runId: input.runId ?? null,
                  batchRequestId: input.requestId,
                  gpuType: cand.gpuId,
                  costPerHr: preHirePrice.confirmedPriceUsd,
                  maxLifetimeMinutes: TEMP_POD_MAX_LIFETIME_MINUTES,
                })
              } catch (recordErr) {
                fatalAbortedError = recordErr instanceof Error ? recordErr : new Error(String(recordErr))
                break
              }

              let createdPodSummary: ReturnType<typeof summarizeV2Pod> | null = null
              let usedGlobalMountInCreate = false
              try {
                const tempEnv: Record<string, string> = {
                  COMFYUI_PASSWORD: generatedPassword,
                  ...(hfToken ? { HF_TOKEN: hfToken } : {}),
                }
                const buildCreateBody = (withGlobalMount: boolean) => ({
                  name: tempPodName,
                  image: officialDockerImage,
                  gpu: { id: cand.gpuId, count: 1 },
                  stopAt: remoteStopAt,
                  restarts: { policy: 'ON_FAILURE' as const, max: 2 },
                  // API v2 RunPod: `mounts.persistent` é mutuamente exclusivo com `mounts.global` (HTTP 400 se combinados).
                  // Com Global Volume, usamos `disk: 75` GB (SSD local do container para ComfyUI, staging e MP4) + `mounts.global`.
                  disk: withGlobalMount ? LTX_2_3_GLOBAL_VOLUME_CONTAINER_DISK_GB : diskPlan.containerDiskGb,
                  mounts: usingStorageVolume
                    ? { network: [{ volumeId: cand.networkVolumeId!, path: '/workspace' }] }
                    : withGlobalMount
                      ? { global: [{ volumeId: cand.globalVolumeId!, path: globalMountPath }] }
                      : { persistent: { size: diskPlan.workspaceVolumeGb, path: '/workspace' } },
                  ports: ['8188/http'],
                  startJupyter: false,
                  startSsh: false,
                  env: tempEnv,
                })
                const createVariants: Array<{ cloud: 'SECURE' | 'COMMUNITY'; dcIds?: string[]; useGlobal: boolean }> =
                  usingStorageVolume
                    ? // Network Volumes do RunPod exigem Secure Cloud no datacenter do volume
                      [{ cloud: 'SECURE', ...(candidateDataCenterIds ? { dcIds: candidateDataCenterIds } : {}), useGlobal: false }]
                    : [
                        {
                          cloud: cand.cloud,
                          ...(candidateDataCenterIds ? { dcIds: candidateDataCenterIds } : {}),
                          useGlobal: usingGlobalVolume,
                        },
                      ]
                if (!usingStorageVolume) {
                  const altCloud: 'SECURE' | 'COMMUNITY' = cand.cloud === 'SECURE' ? 'COMMUNITY' : 'SECURE'
                  const altCloudPriceCheck = revalidateGpuPriceBeforeProvisioning({
                    gpuId: cand.gpuId,
                    cloud: altCloud,
                    liveCatalog: freshCatalog,
                    maxUsdPerHour: effectiveMaxUsdPerHour,
                  })
                  if (altCloudPriceCheck.ok) {
                    createVariants.push({
                      cloud: altCloud,
                      ...(candidateDataCenterIds ? { dcIds: candidateDataCenterIds } : {}),
                      useGlobal: usingGlobalVolume,
                    })
                  }
                  if (candidateDataCenterIds && candidateDataCenterIds.length > 0) {
                    createVariants.push({ cloud: cand.cloud, useGlobal: usingGlobalVolume })
                    if (altCloudPriceCheck.ok) {
                      createVariants.push({ cloud: altCloud, useGlobal: usingGlobalVolume })
                    }
                  }
                }
                let createdRaw: Awaited<ReturnType<RunpodClientV2['createPod']>> | null = null
                let lastCreateErr: unknown = null
                let appendedEphemeralFallbackForGlobal = false
                for (let vi = 0; vi < createVariants.length; vi += 1) {
                  if (process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1') {
                    throw new Error(
                      'RUNPOD_PAID_PROVISIONING_FORBIDDEN: ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1 bloqueou a criação de Pod pago na RunPod.',
                    )
                  }
                  if (input.abortSignal?.aborted) {
                    throw new Error('RUNPOD_WAIT_ABORTED: criação de Pod cancelada antes do despacho.')
                  }
                  const variant = createVariants[vi]!
                  logger.info('ai_studio.runpod_provision.create_attempt', {
                    runId: input.runId,
                    podName: tempPodName,
                    gpuId: cand.gpuId,
                    cloud: variant.cloud,
                    dataCenterIds: variant.dcIds ?? null,
                    globalVolume: variant.useGlobal,
                    priceUsd: preHirePrice.confirmedPriceUsd,
                  })
                  try {
                    createdRaw = await rp.createPod({
                      ...buildCreateBody(variant.useGlobal),
                      cloud: variant.cloud,
                      ...(variant.dcIds ? { dataCenterIds: variant.dcIds } : {}),
                    })
                    logger.info('ai_studio.runpod_provision.created', {
                      runId: input.runId,
                      podName: tempPodName,
                      podId: (createdRaw as { id?: string } | null)?.id ?? null,
                    })
                    usedGlobalMountInCreate = variant.useGlobal
                    lastCreateErr = null
                    break
                  } catch (variantErr) {
                    lastCreateErr = variantErr
                    const vMsg = sanitizeText(variantErr instanceof Error ? variantErr.message : String(variantErr))
                    logger.warn('ai_studio.runpod_provision.create_failed', {
                      runId: input.runId,
                      podName: tempPodName,
                      gpuId: cand.gpuId,
                      cloud: variant.cloud,
                      error: vMsg,
                    })
                    if (!isDefiniteRunpodCreateRejection(variantErr)) break
                    const isGlobalMountRejected =
                      variant.useGlobal &&
                      /global.*volume|mount.*global|global.*mount|unsupported.*global|cannot.*global|400/i.test(vMsg)
                    if (isGlobalMountRejected && !appendedEphemeralFallbackForGlobal && !preventSilentFallback) {
                      appendedEphemeralFallbackForGlobal = true
                      createVariants.push({
                        cloud: variant.cloud,
                        ...(variant.dcIds ? { dcIds: variant.dcIds } : {}),
                        useGlobal: false,
                      })
                    }
                    const isCap =
                      isGlobalMountRejected ||
                      /sem capacidade|free gpu|no instances|400|indisponível|available|supply/i.test(vMsg)
                    if (!isCap) break
                  }
                }
                if (!createdRaw?.id) throw lastCreateErr ?? new Error('A API não confirmou a identidade do Pod recém solicitado.')
                createdPodSummary = summarizeV2Pod(createdRaw)
                // Reivindica propriedade exclusiva do Pod em RAM imediatamente (antes de qualquer await)
                // para impedir que outra produção concorrente o sequestre via Prioridade 1 durante o boot (BUG-P09-07).
                this.podOwnerRunByPodId.set(createdPodSummary.id, input.runId)
                // Persiste `pod_id` imediatamente após criação para evitar registro fantasma em `creating` (INC-GPU-01 L3-B)
                this.tempPodRegistry.markRunning(tempPodName, {
                  podId: createdPodSummary.id,
                  gpuType: createdPodSummary.gpuType ?? cand.gpuId,
                  costPerHr: createdPodSummary.costPerHr ?? preHirePrice.confirmedPriceUsd,
                })
                if (input.abortSignal?.aborted || isRunPausedOrFinalized()) {
                  this.releasePodOwnership(createdPodSummary.id, input.runId)
                  const termVerified = await terminateRunpodVerified(rp, createdPodSummary.id)
                  this.tempPodRegistry.markFinishedByPodName(tempPodName, {
                    podId: createdPodSummary.id,
                    verified: termVerified,
                    detail: termVerified
                      ? 'Pod encerrado imediatamente: execução cancelada/pausada durante a criação.'
                      : 'Falha ao encerrar Pod recém-criado após cancelamento/pausa durante a criação.',
                  })
                  throw new Error('RUNPOD_WAIT_ABORTED: execução cancelada durante a criação do Pod; Pod encerrado.')
                }
              } catch (createErr) {
                const msg = sanitizeText(createErr instanceof Error ? createErr.message : String(createErr))
                lastFailureMessage = msg
                if (!createdPodSummary && !isDefiniteRunpodCreateRejection(createErr)) {
                  this.tempPodRegistry.markCreationUncertain(tempPodName, msg)
                  fatalAbortedError = new Error('RUNPOD_CREATE_UNCERTAIN: criação sem confirmação. Novas contratações bloqueadas até reconciliar o pedido no RunPod.')
                  break
                }
                if (!createdPodSummary) this.tempPodRegistry.markNeverCreated(tempPodName, msg)
                if (
                  input.abortSignal?.aborted ||
                  /RUNPOD_WAIT_ABORTED|RUNPOD_PAID_PROVISIONING_FORBIDDEN/i.test(msg)
                ) {
                  fatalAbortedError = createErr instanceof Error ? createErr : new Error(msg)
                  break
                }
                const isCapacity = /sem capacidade|free gpu|no instances|400|indisponível|available|supply/i.test(msg)
                if (!isCapacity) {
                  hadOnlyHostCapacityFailures = false
                  permanentlyFailedCandidateKeys.add(candidateKey(cand))
                }
                attemptHistory.push({
                  podId: `temp-create-failed:${cand.gpuId}`,
                  podName: tempPodName,
                  gpuType: cand.gpuId,
                  vramGb: cand.vramGb,
                  costPerHr: preHirePrice.confirmedPriceUsd,
                  outcome: isCapacity ? 'host_unavailable' : 'provisioning_failed',
                  detail: msg,
                  accruedUsd: 0,
                  stopVerified: null,
                })
                this.telemetryStore.recordObservation({
                  gpuId: cand.gpuId,
                  gpuName: cand.gpuDisplayName,
                  workflowPreset: targetPreset,
                  dataCenterId: cand.dataCenterId,
                  storageMode: plannedStorageMode,
                  vramTotalGb: cand.vramGb,
                  costPerHr: preHirePrice.confirmedPriceUsd,
                  outcome: 'failed_provisioning',
                  detail: msg,
                })
                continue
              }

              // Guarda pós-criação: se a API retornar preço real acima do teto, encerra imediatamente
              const reportedCost = createdPodSummary.costPerHr
              if (
                reportedCost != null &&
                (reportedCost > effectiveMaxUsdPerHour + 0.0001 ||
                  reportedCost > RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR + 0.0001)
              ) {
                const overMsg = `Pod recém-criado ${createdPodSummary.id} reportou US$ ${reportedCost.toFixed(2)}/h acima do limite absoluto US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h — encerrado imediatamente.`
                lastFailureMessage = overMsg
                permanentlyFailedCandidateKeys.add(candidateKey(cand))
                this.releasePodOwnership(createdPodSummary.id, input.runId)
                const overTermVerified = await terminateRunpodVerified(rp, createdPodSummary.id)
                this.tempPodRegistry.markFinishedByPodName(tempPodName, {
                  podId: createdPodSummary.id,
                  verified: overTermVerified,
                  detail: overMsg,
                })
                attemptHistory.push({
                  podId: createdPodSummary.id,
                  podName: tempPodName,
                  gpuType: cand.gpuId,
                  vramGb: cand.vramGb,
                  costPerHr: reportedCost,
                  outcome: 'provisioning_failed',
                  detail: overMsg,
                  accruedUsd: 0,
                  stopVerified: overTermVerified,
                })
                continue
              }

              createdTempPodId = createdPodSummary.id
              totalCreatedTempPods += 1
              this.terminatedPodIds.delete(createdPodSummary.id)
              createdTempPodName = tempPodName
              startedPodId = createdPodSummary.id
              tempPodCleanup = null
              provisioningStartedAtMs = Date.now()
              activePodStartedAtMs = provisioningStartedAtMs

              const tempCostPerHr = createdPodSummary.costPerHr ?? preHirePrice.confirmedPriceUsd
              activePodCostPerHr = tempCostPerHr
              const confirmedMountVolId = createdPodSummary.networkMounts?.[0]?.volumeId?.trim() || null
              const confirmedUsingVolume = usingStorageVolume || Boolean(confirmedMountVolId)
              const confirmedGlobalVolId = createdPodSummary.globalMounts?.[0]?.volumeId?.trim() || null
              const confirmedUsingGlobalVolume =
                !confirmedUsingVolume && (usedGlobalMountInCreate || Boolean(confirmedGlobalVolId))
              selectedStorageMode = confirmedUsingVolume
                ? 'network_volume'
                : confirmedUsingGlobalVolume
                  ? 'global_volume'
                  : 'ephemeral_other_dc'
              storageModeConfirmed = true
              selectedNetworkVolumeId = confirmedUsingVolume ? (confirmedMountVolId ?? cand.networkVolumeId) : null
              selectedGlobalVolumeId = confirmedUsingGlobalVolume
                ? (confirmedGlobalVolId ?? cand.globalVolumeId ?? null)
                : null
              selectedDataCenterId = createdPodSummary.dataCenterId ?? cand.dataCenterId
              if (confirmedUsingVolume) {
                attachedPersistentVolumeInfo = {
                  mode: 'network_volume',
                  id: selectedNetworkVolumeId,
                  name: cand.networkVolumeName ?? preferredStorageName,
                  sizeGb: cand.networkVolumeSizeGb,
                  dataCenter: selectedDataCenterId,
                }
                lastStorageFallbackReason = null
              } else if (confirmedUsingGlobalVolume) {
                attachedPersistentVolumeInfo = {
                  mode: 'global_volume',
                  id: selectedGlobalVolumeId,
                  name: cand.globalVolumeName ?? preferredGlobalVolumeName,
                  sizeGb: null,
                  dataCenter: selectedDataCenterId,
                }
              } else {
                attachedPersistentVolumeInfo = {
                  mode: 'ephemeral_local_disk',
                  id: null,
                  name: null,
                  sizeGb: diskPlan.workspaceVolumeGb,
                  dataCenter: selectedDataCenterId,
                }
              }
              this.tempPodRegistry.markRunning(tempPodName, {
                podId: createdPodSummary.id,
                gpuType: createdPodSummary.gpuType ?? cand.gpuId,
                costPerHr: tempCostPerHr,
              })
              watchdog.registerPod({
                podId: createdPodSummary.id,
                podName: tempPodName,
                startedByPilot: true,
                costPerHr: tempCostPerHr,
                maxUsd: remainingUsd,
                maxMinutes: TEMP_POD_MAX_LIFETIME_MINUTES,
                client: rp,
                remoteStopAt,
              })

              const tempComfyUrl = createdPodSummary.comfyProxyUrl || comfyRunpodProxyUrl(createdPodSummary.id)
              const activeStorageId = confirmedUsingVolume
                ? selectedNetworkVolumeId
                : confirmedUsingGlobalVolume
                  ? selectedGlobalVolumeId
                  : null
              const activeStorageName =
                confirmedUsingVolume || confirmedUsingGlobalVolume ? attachedPersistentVolumeInfo.name : null
              const activeStorageCapGb = confirmedUsingVolume
                ? attachedPersistentVolumeInfo.sizeGb
                : confirmedUsingGlobalVolume
                  ? LTX_2_3_GLOBAL_VOLUME_CONTAINER_DISK_GB
                  : diskPlan.workspaceVolumeGb
              const activeStorageSummary = confirmedUsingVolume
                ? `Volume persistente ${attachedPersistentVolumeInfo.name ?? selectedNetworkVolumeId} (${selectedNetworkVolumeId ?? 'id n/d'} · ${attachedPersistentVolumeInfo.sizeGb ?? '?'} GB · ${selectedDataCenterId ?? 'DC'})`
                : confirmedUsingGlobalVolume
                  ? `Volume Global ${attachedPersistentVolumeInfo.name ?? selectedGlobalVolumeId} (${selectedGlobalVolumeId ?? 'id n/d'} · ${globalMountPath} · SSD local ${LTX_2_3_GLOBAL_VOLUME_CONTAINER_DISK_GB} GB)`
                  : `Ambiente temporário (${diskPlan.workspaceVolumeGb} GB · ${selectedDataCenterId ?? 'auto'})`
              upsertRunEnv({
                podId: createdPodSummary.id,
                podName: tempPodName,
                gpuId: createdPodSummary.gpuType ?? cand.gpuId,
                gpuDisplayName: cand.gpuDisplayName,
                vramGb: cand.vramGb,
                dataCenterId: selectedDataCenterId,
                storageMode: selectedStorageMode,
                storageId: activeStorageId,
                storageName: activeStorageName,
                storageCapacityGb: activeStorageCapGb,
                storageSummary: activeStorageSummary,
                storageFallbackReason: lastStorageFallbackReason,
                hourlyPriceUsd: tempCostPerHr,
                priceConfirmed: true,
                comfyEndpoint: tempComfyUrl,
                preparationPhase: 'provisioning_pod',
                preparationMessage: confirmedUsingVolume
                  ? `Pod ${createdPodSummary.id} ativo em ${selectedDataCenterId ?? 'DC'} (${cand.gpuDisplayName} · US$ ${tempCostPerHr.toFixed(2)}/h · Volume ${attachedPersistentVolumeInfo.name}). Aguardando ComfyUI…`
                  : confirmedUsingGlobalVolume
                    ? `Pod ${createdPodSummary.id} ativo em ${selectedDataCenterId ?? 'DC'} (${cand.gpuDisplayName} · US$ ${tempCostPerHr.toFixed(2)}/h · Global Volume ${attachedPersistentVolumeInfo.name}). Aguardando ComfyUI…`
                    : `Pod ${createdPodSummary.id} ativo em ${selectedDataCenterId ?? 'DC'} (${cand.gpuDisplayName} · US$ ${tempCostPerHr.toFixed(2)}/h · Ambiente temporário). Aguardando ComfyUI…`,
              })
              this.bindingStore.upsertBinding({
                runId: input.runId,
                podId: createdPodSummary.id,
                podName: tempPodName,
                gpuType: createdPodSummary.gpuType ?? cand.gpuId,
                vramGb: cand.vramGb,
                dataCenterId: selectedDataCenterId,
                storageMode: selectedStorageMode,
                storageVolumeId: activeStorageId,
                storageVolumeName: activeStorageName,
                costPerHr: tempCostPerHr,
                comfyEndpoint: tempComfyUrl,
                environmentState: 'preparing',
                preparationPhase: 'provisioning_pod',
              })
              // Emite o vínculo inicial Pod ↔ Lote imediatamente após createPod (INC-GPU-01 L3-A)
              input.onPodBound?.({
                podId: createdPodSummary.id,
                podName: tempPodName,
                gpuType: createdPodSummary.gpuType ?? cand.gpuId,
                costPerHr: tempCostPerHr,
                dataCenterId: selectedDataCenterId,
                storageMode: selectedStorageMode,
                storageVolumeId: activeStorageId,
              })
              try {
                const authenticatedBootStats = await waitForComfyReady(
                  tempComfyUrl,
                  `${tempPodName} (${cand.gpuDisplayName})`,
                  rp,
                  createdPodSummary.id,
                  tempComfyAuthToken,
                )
                consecutiveBootExitPods = 0
                activeJobComfyAuthToken = tempComfyAuthToken

                await jobManager.recordCheckpoint({
                  jobId: asyncJob.jobId,
                  status: 'running',
                  progressPercent: 25,
                  stageLabel: `Porta 8188 autenticada no ComfyUI ${authenticatedBootStats.system?.comfyui_version ?? ''} em ${tempPodName}`,
                  checkpoint: 'comfy_port_8188_authenticated',
                })

                const tempClient =
                  this.deps.createComfyClient?.(tempComfyUrl, tempComfyAuthToken) ??
                  new ComfyClient(tempComfyUrl, { authToken: tempComfyAuthToken })

                if (profile.selection.preset !== 'custom' && !this.deps.skipProvisioning) {
                  await jobManager.recordCheckpoint({
                    jobId: asyncJob.jobId,
                    status: 'running',
                    progressPercent: 26,
                    stageLabel: `Validando CUDA, drivers, arquitetura, espaço, nós e modelos ${targetPresetLabel} em ${tempPodName}`,
                    checkpoint: 'inspecting_ltx_pod',
                  })
                  const prov = await inspectAndProvisionLtxPod({
                    preset: targetPreset,
                    podId: createdPodSummary.id,
                    expectedGpuType: createdPodSummary.gpuType ?? cand.gpuId,
                    networkVolumeId: selectedNetworkVolumeId,
                    networkVolumeSizeGb: confirmedUsingVolume ? attachedPersistentVolumeInfo.sizeGb : null,
                    globalVolumeId: selectedGlobalVolumeId,
                    globalVolumeMountPath: confirmedUsingGlobalVolume ? globalMountPath : null,
                    baseUrl: tempComfyUrl,
                    workflow: profile.template,
                    client: tempClient,
                    hfToken,
                    fetchFn: this.deps.fetchFn,
                    pollIntervalMs: this.deps.provisionPollIntervalMs,
                    timeoutMs: this.deps.provisionTimeoutMs,
                    stallTimeoutMs: this.deps.provisionStallTimeoutMs,
                    abortSignal: input.abortSignal,
                    checkBudgetOk: effectiveRunpodBudgetCapUsd != null ? checkRunpodBudgetCap : undefined,
                    bootstrapManagedByContainer: false,
                    allowAutoDependencyInstall: !confirmedUsingVolume,
                    execInPod:
                      typeof rp.execPod === 'function'
                        ? (command, env, timeoutSeconds) =>
                          rp
                            .execPod(createdPodSummary!.id, {
                              command,
                              timeoutSeconds: Math.max(5, Math.min(25, Math.floor(timeoutSeconds ?? 20))),
                              ...(env ? { env } : {}),
                            })
                            .catch(() => null)
                        : undefined,
                    onPreparationPhase: (phase, message) => {
                      upsertRunEnv({
                        podId: createdPodSummary!.id,
                        preparationPhase: phase,
                        preparationMessage: message,
                      })
                      this.bindingStore.upsertBinding({
                        runId: input.runId,
                        podId: createdPodSummary!.id,
                        comfyEndpoint: tempComfyUrl,
                        environmentState: phase === 'ready' ? 'ready' : 'preparing',
                        preparationPhase: phase,
                        preparationMessage: message,
                      })
                    },
                    onDownloadProgress: (snapshot) => {
                      upsertRunEnv({
                        podId: createdPodSummary!.id,
                        preparationPhase: snapshot.active ? 'downloading_models' : 'ready',
                        downloadProgress: snapshot,
                      })
                    },
                    onStorageTelemetry: ({ storageUsage, presentModels, missingModels }) => {
                      upsertRunEnv({
                        podId: createdPodSummary!.id,
                        storageUsage,
                        presentModels,
                        missingModels,
                      })
                    },
                    onProgress: async (u) => {
                      await jobManager.recordCheckpoint({
                        jobId: asyncJob.jobId,
                        status: 'running',
                        progressPercent: u.progressPercent,
                        stageLabel: `${u.stageLabel} [${tempPodName}]`,
                        checkpoint: 'provisioning_ltx_models',
                      })
                    },
                  })
                  if (!prov.ok) {
                    const failErr = new Error(`[${prov.failureCode ?? 'PROVISION_FAILED'}] ${prov.message}`) as Error & {
                      failureCode?: string
                      provisioningResult?: Ltx23ProvisioningResult
                    }
                    failErr.failureCode = prov.failureCode
                    failErr.provisioningResult = prov
                    throw failErr
                  }
                  downloadDurationSec = prov.downloadDurationSec ?? null
                  provisioningReport = prov

                  if (cand.requiresTechnicalValidation) {
                    this.telemetryStore.recordObservation({
                      gpuId: cand.gpuId,
                      gpuName: cand.gpuDisplayName,
                      workflowPreset: targetPreset,
                      dataCenterId: createdPodSummary.dataCenterId ?? cand.dataCenterId,
                      storageMode: selectedStorageMode,
                      vramTotalGb: prov.runtimeValidation?.vramTotalGb ?? cand.vramGb,
                      cudaVersion: prov.runtimeValidation?.cudaVersion ?? null,
                      driverVersion: prov.runtimeValidation?.driverVersion ?? null,
                      computeCapability:
                        prov.runtimeValidation?.computeCapability != null
                          ? String(prov.runtimeValidation.computeCapability)
                          : null,
                      comfyuiVersion: prov.runtimeValidation?.comfyuiVersion ?? prov.inventory.system.comfyuiVersion,
                      pytorchVersion: prov.runtimeValidation?.pytorchVersion ?? prov.inventory.system.pytorchVersion,
                      costPerHr: tempCostPerHr,
                      provisioningSec: Number(((Date.now() - provisioningStartedAtMs) / 1000).toFixed(1)),
                      downloadSec: prov.downloadDurationSec ?? null,
                      outcome: 'validated_only',
                      detail: 'GPU nova/não avaliada aprovada na validação técnica CUDA/VRAM/ComfyUI.',
                    })
                  }
                }

                provisioningFinishedAtMs = Date.now()
                selectedDataCenterId = createdPodSummary.dataCenterId ?? cand.dataCenterId
                selectedStorageMode = confirmedUsingVolume
                  ? 'network_volume'
                  : confirmedUsingGlobalVolume
                    ? 'global_volume'
                    : 'ephemeral_other_dc'
                selectedNetworkVolumeId = confirmedUsingVolume ? selectedNetworkVolumeId : null
                selectedGlobalVolumeId = confirmedUsingGlobalVolume ? selectedGlobalVolumeId : null
                readyCandidate = {
                  id: createdPodSummary.id,
                  name: tempPodName,
                  status: 'RUNNING',
                  gpuType: createdPodSummary.gpuType ?? cand.gpuId,
                  vramGb: provisioningReport?.inventory.system.vramTotalGb ?? cand.vramGb,
                  costPerHr: tempCostPerHr,
                  dataCenterId: selectedDataCenterId,
                  comfyUrl: tempComfyUrl,
                  selectionReasons: [
                    ...cand.selectionReasons,
                    `Imagem oficial ${officialDockerImage}`,
                    ...(confirmedUsingVolume
                      ? [`Network Volume compatível anexado (${cand.networkVolumeName ?? cand.networkVolumeId})`]
                      : confirmedUsingGlobalVolume
                        ? [`Global Volume compatível anexado (${attachedPersistentVolumeInfo.name ?? selectedGlobalVolumeId} · ${globalMountPath})`]
                        : [`Disco temporário de ${diskPlan.workspaceVolumeGb} GB com preparo automático validado`]),
                  ],
                }
                selectedPod = readyCandidate
                comfyUrl = tempComfyUrl
                upsertRunEnv({
                  podId: createdPodSummary.id,
                  podName: tempPodName,
                  gpuId: createdPodSummary.gpuType ?? cand.gpuId,
                  gpuDisplayName: cand.gpuDisplayName,
                  vramGb: provisioningReport?.inventory.system.vramTotalGb ?? cand.vramGb,
                  dataCenterId: selectedDataCenterId,
                  storageMode: selectedStorageMode,
                  storageId: activeStorageId,
                  storageName: activeStorageName,
                  storageCapacityGb: activeStorageCapGb,
                  storageUsage: provisioningReport?.storageUsage ?? null,
                  presentModels: [
                    ...(provisioningReport?.reusedModels ?? []),
                    ...(provisioningReport?.downloadedModels ?? []),
                  ],
                  missingModels: provisioningReport?.missingModelsAfter ?? [],
                  hourlyPriceUsd: tempCostPerHr,
                  priceConfirmed: true,
                  comfyEndpoint: tempComfyUrl,
                  preparationPhase: 'ready',
                  preparationMessage: `Ambiente pronto em ${cand.gpuDisplayName}${selectedDataCenterId ? ` (${selectedDataCenterId})` : ''} · US$ ${tempCostPerHr.toFixed(2)}/h.`,
                  downloadProgress: provisioningReport?.downloadProgress ?? null,
                  recovering: false,
                  error: null,
                })
                emitSessionState()
                if (createdTempPodId && podUsageAcquiredForId !== createdTempPodId) {
                  this.acquirePodUsage(createdTempPodId)
                  podUsageAcquiredForId = createdTempPodId
                }
                break
              } catch (bootOrProvErr) {
                // Recuperação automática de falha no provisionamento:
                // 1) desliga e exclui imediatamente o Pod temporário falho (zero órfãos),
                // 2) registra telemetria real (ex.: incompatibilidade CUDA/VRAM),
                // 3) segue automaticamente para o próximo candidato/datacenter.
                const errObj = bootOrProvErr as Error & {
                  failureCode?: string
                  provisioningResult?: Ltx23ProvisioningResult
                }
                const msg = sanitizeText(bootOrProvErr instanceof Error ? bootOrProvErr.message : String(bootOrProvErr))
                lastFailureMessage = msg
                hadOnlyHostCapacityFailures = false
                permanentlyFailedCandidateKeys.add(candidateKey(cand))

                let stoppedAccrued = 0
                let stopVerified: boolean | null = null
                if (startedPodId) {
                  const stopLease = await watchdog
                    .stopPilotPod(startedPodId, `lipsync_${input.sceneId}_temp_failover_stop`)
                    .catch(() => null)
                  stoppedAccrued = stopLease?.estimatedUsdAccrued ?? 0
                  stopVerified = stopLease?.stopVerified ?? false
                  accruedUsdAcrossAttempts = Number((accruedUsdAcrossAttempts + stoppedAccrued).toFixed(4))
                  startedPodId = null
                }
                await cleanupTemporaryPodIfCreated(`lipsync_${input.sceneId}_provision_failover`, {
                  forceTerminateOnFailure: true,
                })
                const failedPodId = createdTempPodId ?? createdPodSummary.id
                createdTempPodId = null
                createdTempPodName = null
                tempPodCleanup = null
                // Limpa vínculo de Pod morto no bindingStore (INC-GPU-01 L3-C)
                try {
                  this.bindingStore.upsertBinding({
                    runId: input.runId,
                    podId: null,
                    podName: null,
                    comfyEndpoint: null,
                    environmentState: 'recovering',
                    preparationPhase: 'evaluating_catalog',
                    preparationMessage: `Pod ${failedPodId} falhou na inicialização/provisionamento e foi encerrado.`,
                  })
                } catch {
                  /* DB isolado */
                }

                const isCompatFailure = errObj.failureCode === 'INCOMPATIBLE_GPU_ENVIRONMENT'
                this.telemetryStore.recordObservation({
                  gpuId: cand.gpuId,
                  gpuName: cand.gpuDisplayName,
                  workflowPreset: targetPreset,
                  dataCenterId: cand.dataCenterId,
                  storageMode: selectedStorageMode,
                  vramTotalGb: errObj.provisioningResult?.runtimeValidation?.vramTotalGb ?? cand.vramGb,
                  cudaVersion: errObj.provisioningResult?.runtimeValidation?.cudaVersion ?? null,
                  driverVersion: errObj.provisioningResult?.runtimeValidation?.driverVersion ?? null,
                  computeCapability:
                    errObj.provisioningResult?.runtimeValidation?.computeCapability != null
                      ? String(errObj.provisioningResult.runtimeValidation.computeCapability)
                      : null,
                  comfyuiVersion: errObj.provisioningResult?.runtimeValidation?.comfyuiVersion ?? null,
                  pytorchVersion: errObj.provisioningResult?.runtimeValidation?.pytorchVersion ?? null,
                  costPerHr: tempCostPerHr,
                  outcome: isCompatFailure ? 'failed_compat' : 'failed_provisioning',
                  detail: msg,
                })

                attemptHistory.push({
                  podId: failedPodId,
                  podName: tempPodName,
                  gpuType: cand.gpuId,
                  vramGb: cand.vramGb,
                  costPerHr: tempCostPerHr,
                  outcome: msg.includes('não ficou pronto') ? 'comfy_boot_timeout' : 'provisioning_failed',
                  detail: msg,
                  accruedUsd: stoppedAccrued,
                  stopVerified,
                })

                const isPodBootEarlyExit =
                  /mudou para estado (EXITED|TERMINATED|STOPPED)|não está mais ativo no RunPod|não ficou pronto dentro do prazo limite/i.test(
                    msg,
                  ) || errObj.failureCode === 'DOWNLOAD_STALLED'
                if (isPodBootEarlyExit) {
                  consecutiveBootExitPods += 1
                } else {
                  consecutiveBootExitPods = 0
                }
                if (errObj.failureCode === 'INSUFFICIENT_POD_DISK_SPACE' && usingStorageVolume && cand.networkVolumeId) {
                  for (const other of actionableCandidates) {
                    if (other.networkVolumeId === cand.networkVolumeId) {
                      permanentlyFailedCandidateKeys.add(candidateKey(other))
                    }
                  }
                  lastStorageFallbackReason = msg
                }

                if (
                  input.abortSignal?.aborted ||
                  isRunPausedOrFinalized() ||
                  errObj.failureCode === 'HF_TOKEN_REQUIRED_FOR_LTX25' ||
                  errObj.failureCode === 'UNVERIFIED_MODEL_SOURCE' ||
                  /Erro fatal de inicialização do ComfyUI|BUDGET_LIMIT_DURING_PROVISIONING|RUNPOD_WAIT_ABORTED|RUNPOD_PAID_PROVISIONING_FORBIDDEN/i.test(
                    msg,
                  )
                ) {
                  fatalAbortedError = new Error(msg)
                  break
                }

                if (consecutiveBootExitPods >= MAX_CONSECUTIVE_BOOT_EXIT_PODS) {
                  fatalAbortedError = new Error(
                    `RUNPOD_REPEATED_POD_EXIT_CIRCUIT_BREAKER: ${consecutiveBootExitPods} Pods consecutivos encerraram (EXITED/404) durante a inicialização na RunPod (${msg}). Contratações interrompidas para evitar loop e gastos indevidos.`,
                  )
                  break
                }
                if (totalCreatedTempPods >= MAX_CREATED_PODS_PER_PROVISIONING) {
                  fatalAbortedError = new Error(
                    `RUNPOD_REPEATED_POD_EXIT_CIRCUIT_BREAKER: limite de ${MAX_CREATED_PODS_PER_PROVISIONING} Pods criados por tentativa atingido (${msg}). Contratações interrompidas para evitar loop de gastos.`,
                  )
                  break
                }

                await jobManager.recordCheckpoint({
                  jobId: asyncJob.jobId,
                  status: 'running',
                  progressPercent: 18,
                  stageLabel: `Falha ao preparar ${cand.gpuDisplayName} (${cand.dataCenterId ?? 'DC'}); Pod encerrado — tentando próximo candidato`,
                  checkpoint: 'runpod_provision_failover',
                })
              }
            }

            if (readyCandidate || fatalAbortedError) {
              break
            }

            // Se todos os candidatos falharam apenas por capacidade temporária do host, aguarda e reconsulta automaticamente
            if (hadOnlyHostCapacityFailures && availabilityAttempt < maxAvailabilityRetries) {
              const retryIso = new Date(Date.now() + availabilityRetryIntervalMs).toISOString()
              const waitCapMsg = `Capacidade esgotada momentaneamente nos hosts RunPod. Reconsultando automaticamente em ${Math.ceil(availabilityRetryIntervalMs / 1000)}s…`
              logger.warn('ai_studio.runpod_provision.waiting_capacity', {
                runId: input.runId,
                attempt: availabilityAttempt + 1,
                lastFailure: lastFailureMessage || null,
              })
              this.bindingStore.upsertBinding({
                runId: input.runId,
                environmentState: 'waiting_gpu',
                preparationPhase: 'waiting_gpu_availability',
                preparationMessage: waitCapMsg,
              })
              upsertRunEnv({
                preparationPhase: 'waiting_gpu_availability',
                preparationMessage: waitCapMsg,
                waitingRetryAttempt: availabilityAttempt + 1,
                nextRetryAtIso: retryIso,
                recovering: true,
                error: null,
              })
              const handed = await sleepOrClaimHandoff(availabilityRetryIntervalMs)
              if (handed?.comfyUrl) {
                applyReusedSession(handed)
                readyCandidate = handed.selectedPod
                break
              }
              continue
            }
            break
          }

          if (fatalAbortedError) {
            throw fatalAbortedError
          }
        }

        if (!readyCandidate) {
          throw new Error(
            `Nenhum Pod RunPod autorizado conseguiu preparar o workflow ${targetPresetLabel} (${attemptHistory.length} tentativa(s)): ${lastFailureMessage}`,
          )
        }
        } finally {
          this.bindingStore.releaseProvisioningLock(input.runId, provLockToken)
        }
        })
      } else if (comfyUrl) {
        const directClient =
          this.deps.createComfyClient?.(comfyUrl, this.resolveComfyAuthToken()) ??
          new ComfyClient(comfyUrl, { authToken: this.resolveComfyAuthToken() })
        if (profile.selection.preset !== 'custom' && !this.deps.skipProvisioning) {
          const prov = await inspectAndProvisionLtxPod({
            preset: targetPreset,
            baseUrl: comfyUrl,
            workflow: profile.template,
            client: directClient,
            hfToken: this.resolveHfToken(),
            fetchFn: this.deps.fetchFn,
            pollIntervalMs: this.deps.provisionPollIntervalMs,
            timeoutMs: this.deps.provisionTimeoutMs,
          })
          if (!prov.ok) {
            throw new Error(`[${prov.failureCode ?? 'PROVISION_FAILED'}] ${prov.message}`)
          }
          provisioningReport = prov
        }
        emitSessionState()
      }

      const client =
        this.deps.createComfyClient?.(comfyUrl, activeJobComfyAuthToken) ??
        new ComfyClient(comfyUrl, { authToken: activeJobComfyAuthToken })

      const extractVramSample = (stats: Awaited<ReturnType<ComfyClient['systemStatsRaw']>> | null) => {
        const dev = stats?.devices?.[0]
        if (!dev) return { totalGb: null, freeGb: null, usedGb: null, torchTotalGb: null, torchFreeGb: null }
        const toGb = (n: unknown) =>
          typeof n === 'number' && Number.isFinite(n) && n > 0 ? Number((n / 1024 ** 3).toFixed(2)) : null
        const totalGb = toGb(dev.vram_total)
        const freeGb = toGb(dev.vram_free)
        const usedGb = totalGb != null && freeGb != null ? Number(Math.max(0, totalGb - freeGb).toFixed(2)) : null
        return {
          totalGb,
          freeGb,
          usedGb,
          torchTotalGb: toGb(dev.torch_vram_total),
          torchFreeGb: toGb(dev.torch_vram_free),
        }
      }

      // Recuperação prévia de download interrompido / job remoto concluído no ComfyUI (Seções 3 e 6):
      // antes de fazer upload e enfileirar nova geração paga, verifica se já existe `promptId` concluído neste Pod.
      // Só vale para o MESMO pedido (`requestId`): a regeneração pedida pelo QC (`…-qc1`) é um pedido novo e jamais
      // pode reaproveitar o vídeo reprovado da tentativa anterior — que, além disso, já foi apagado do Pod (404).
      const bindingSnapshot = this.bindingStore.getByRunId(input.runId)
      const persistedBindingJob = bindingSnapshot?.submittedJobs
        ?.slice()
        .reverse()
        .find(
          (j) => j.sceneNumber === input.sceneNumber && j.requestId === input.requestId && Boolean(j.providerJobId),
        )
      const openLedgerJob = aiStudioRepository
        .listCostLedgerByRun(input.runId)
        .filter(
          (e) =>
            e.toolName === 'comfy_generate_lipsync' &&
            e.sceneNumber === input.sceneNumber &&
            e.requestId === input.requestId &&
            (e.status === 'reserved' || e.status === 'uncertain_needs_reconciliation') &&
            Boolean(e.providerJobId?.trim()),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      const candidateResumePromptIds = [
        ...new Set(
          [
            input.resumeProviderJobId?.trim() || null,
            asyncJob.providerJobId?.trim() || null,
            persistedBindingJob?.providerJobId?.trim() || null,
            openLedgerJob?.providerJobId?.trim() || null,
          ].filter((v): v is string => Boolean(v)),
        ),
      ]

      let promptId = ''
      let outputFile = null as ReturnType<typeof pickComfyVideoOutput>
      let recoveredRemoteDownload = false
      let finalSceneInput = sceneInput
      let uploadedFrameSha256 = binding?.frameSha256 ?? ltxFileSha256(input.imagePath)
      let uploadedAudioSha256 = binding?.audioSha256 ?? ltxFileSha256(input.audioPath)
      let dispatchProof: Record<string, unknown> = {
        schemaVersion: 1,
        binding: binding ?? null,
        uploadedFrameSha256,
        uploadedAudioSha256,
        seed: sceneInput.seed,
        promptSha256: crypto.createHash('sha256').update(sceneInput.prompt).digest('hex'),
        workflowSha256: profile.templateSha256,
        dynamicFields: sceneInput,
        models: profile.fixedParameters,
        frameMath,
      }
      let vramBeforeRender = { totalGb: null as number | null, freeGb: null as number | null, usedGb: null as number | null, torchTotalGb: null as number | null, torchFreeGb: null as number | null }
      let peakVramUsedGb: number | null = null

      for (const existingPromptId of candidateResumePromptIds) {
        try {
          const histEntry = await client.history(existingPromptId)
          if (histEntry && histEntry.status?.status_str !== 'error') {
            const existingOut = pickComfyVideoOutput(histEntry.outputs, profile.mapping.saveNode)
            if (existingOut) {
              promptId = existingPromptId
              dispatchedPromptId = existingPromptId
              outputFile = existingOut
              recoveredRemoteDownload = true
              dispatchProof = {
                ...dispatchProof,
                remoteJobId: existingPromptId,
                recoveredFromInterruptedDownload: true,
              }
              logger.info('ai_studio.comfy_lipsync.recovered_remote_output_without_rerender', {
                runId: input.runId,
                sceneId: input.sceneId,
                sceneNumber: input.sceneNumber,
                promptId: existingPromptId,
                outputFile: existingOut.filename,
              })
              break
            }
          }
        } catch {
          /* best-effort remote recovery check; se indisponível, segue envio normal */
        }
      }

      if (!recoveredRemoteDownload) {
        input.onPhaseChange?.('preparing', {
          stageLabel: `Preparando e enviando insumos (${input.sceneId})`,
          progressPercent: null,
        })
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'running',
          progressPercent: 35,
          stageLabel: `Enviando imagem e áudio (${input.sceneId})`,
          checkpoint: 'uploading_inputs',
        })
        assertCurrentBinding()
        const preparedImg = await prepareComfyUploadImage(input.imagePath)
        cleanupUploadPath = preparedImg.cleanupPath
        uploadedFrameSha256 = ltxFileSha256(preparedImg.uploadPath)
        uploadedAudioSha256 = binding?.audioSha256 ?? ltxFileSha256(input.audioPath)
        // Envio de arquivo é idempotente (mesmo nome sobrescreve): tenta de novo se o ComfyUI oscilar por instantes.
        const uploadWithRetry = (localPath: string, remoteName: string) =>
          retryTransientRunpodCall(() => client.upload(localPath, remoteName), {
            delaysMs: this.deps.comfyDirectTransientRetryDelaysMs ?? COMFY_DIRECT_TRANSIENT_RETRY_DELAYS_MS,
            shouldStop: () => (input.abortSignal?.aborted ? 'cena cancelada' : null),
            onRetry: ({ attempt, totalAttempts, waitMs, error }) =>
              logger.warn('ai_studio.comfy_direct.unreachable_retry', {
                runId: input.runId,
                sceneId: input.sceneId,
                step: 'upload',
                attempt,
                totalAttempts,
                waitMs,
                error: sanitizeText(error),
              }),
          })
        const uploadedImgName = await uploadWithRetry(preparedImg.uploadPath, uploadImgName)
        const uploadedAudName = await uploadWithRetry(input.audioPath, uploadAudName)

        finalSceneInput = {
          ...sceneInput,
          imageName: uploadedImgName,
          audioName: uploadedAudName,
        }
        const finalFixedCheck = verifyWorkflowCompilationPreservesFixedParameters(profile, finalSceneInput)
        if (!finalFixedCheck.fixedParametersPreserved) {
          throw new Error(
            `Compilação alterou campos não permitidos: ${finalFixedCheck.unexpectedChangedFieldPaths.join(', ')}`,
          )
        }
        const finalCompiled = buildComfySceneWorkflow(profile.template, profile.mapping, finalSceneInput)

        vramBeforeRender = extractVramSample(
          typeof client.systemStatsRaw === 'function' ? await client.systemStatsRaw().catch(() => null) : null,
        )

        renderStartedAtMs = Date.now()
        upsertRunEnv({
          preparationPhase: 'rendering',
          preparationMessage: `Renderizando cena ${input.sceneId} em ${selectedPod?.gpuType ?? 'GPU RunPod'}…`,
          recovering: false,
          error: null,
        })
        if (
          process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1' ||
          process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === 'true'
        ) {
          throw new Error(
            'RUNPOD_PAID_EXECUTION_FORBIDDEN: ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1 bloqueou o envio de prompt ao ComfyUI/RunPod.',
          )
        }
        if (binding) assertBoundLtxFiles(binding, input.imagePath, input.audioPath)
        promptId = await client.queuePrompt(finalCompiled, `atlas-ai-studio-${input.runId}`)
        dispatchedPromptId = promptId
        this.bindingStore.recordSubmittedJob(input.runId, {
          sceneNumber: input.sceneNumber,
          sceneId: input.sceneId,
          requestId: input.requestId,
          providerJobId: promptId,
        })
        input.onPhaseChange?.('generating', {
          stageLabel: `Gerando no ComfyUI (${promptId.slice(0, 8)})`,
          progressPercent: null,
          providerJobId: promptId,
        })
        // O grafo contém nomes de arquivos e parâmetros; tokens e URLs do transporte ficam fora do registro.
        dispatchProof = {
          schemaVersion: 1,
          binding: binding ?? null,
          uploadedFrameSha256,
          uploadedAudioSha256,
          seed: finalSceneInput.seed,
          seedInputs: profile.mapping.seedNodes.map(({ node, field }) => ({ node, field, value: finalCompiled[node]?.inputs[field] })),
          promptSha256: crypto.createHash('sha256').update(finalSceneInput.prompt).digest('hex'),
          workflowSha256: profile.templateSha256,
          compiledWorkflowSha256: crypto.createHash('sha256').update(JSON.stringify(finalCompiled)).digest('hex'),
          dynamicFields: finalSceneInput,
          models: profile.fixedParameters,
          frameMath,
          remoteJobId: promptId,
        }
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'awaiting_provider',
          progressPercent: 50,
          stageLabel: `Gerando Lipsync no ComfyUI (${promptId.slice(0, 8)})`,
          checkpoint: 'polling_comfy',
          providerJobId: promptId,
        })
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: ledgerRequestId,
            status: 'reserved',
            providerJobId: promptId,
          })
        })

        const pollDeadline = Date.now() + 90 * 60_000
        const activeRenderTimeoutMs = Math.max(100, this.deps.renderActiveTimeoutMs ?? 25 * 60_000)
        const gpuIdleStallTimeoutMs = Math.max(100, this.deps.renderGpuIdleStallTimeoutMs ?? 6 * 60_000)
        const gpuIdleProbeDelayMs = Math.max(
          0,
          Math.min(gpuIdleStallTimeoutMs, this.deps.renderGpuIdleProbeDelayMs ?? 3 * 60_000),
        )
        const gpuIdleProbeIntervalMs = Math.max(20, this.deps.renderGpuIdleProbeIntervalMs ?? 60_000)
        const queueStateCheckIntervalMs = Math.min(30_000, Math.max(50, gpuIdleProbeIntervalMs))
        let pollTick = 0
        let consecutivePollErrors = 0
        let consecutiveMissingFromQueue = 0
        let promptRunningSinceMs: number | null = null
        let gpuZeroUtilSinceMs: number | null = null
        let lastGpuProbeAtMs = 0
        let lastQueueCheckAtMs = 0
        peakVramUsedGb = vramBeforeRender.usedGb
        while (Date.now() < pollDeadline) {
          if (input.abortSignal?.aborted) {
            throw new Error(`RUNPOD_WAIT_ABORTED: renderização de ${input.sceneId} cancelada pelo usuário.`)
          }
          // Pausar só impede novos disparos: a cena que já renderiza termina, para não pagar a GPU duas vezes.
          if (isRunFinalized()) {
            throw new Error(`RUNPOD_RUN_PAUSED_OR_FINALIZED: produção finalizada ou cancelada durante renderização de ${input.sceneId}.`)
          }
          pollTick += 1
          let entry = null as Awaited<ReturnType<ComfyClient['history']>>
          try {
            entry = await client.history(promptId)
            consecutivePollErrors = 0
          } catch (pollErr) {
            if (pollErr instanceof ComfyUnreachableError && consecutivePollErrors < 15) {
              consecutivePollErrors += 1
              await jobManager.recordCheckpoint({
                jobId: asyncJob.jobId,
                status: 'awaiting_provider',
                progressPercent: Math.min(82, 50 + Math.floor(pollTick / 2)),
                stageLabel: `Reconectando ao ComfyUI para ${input.sceneId} (tentativa ${consecutivePollErrors}/15)`,
                checkpoint: 'polling_comfy_retry',
                providerJobId: promptId,
              })
              await new Promise((r) => setTimeout(r, this.deps.pollIntervalMs ?? 3_000))
              continue
            }
            throw pollErr
          }
          if (entry) {
            if (entry.status?.status_str === 'error') {
              throw new Error(comfyExecutionError(entry))
            }
            outputFile = pickComfyVideoOutput(entry.outputs, profile.mapping.saveNode)
            if (outputFile) break
            if (entry.status?.status_str === 'success') {
              throw new Error(`COMFY_NO_VIDEO_OUTPUT: o ComfyUI concluiu ${input.sceneId} sem gerar vídeo. Confira o nó de saída do workflow.`)
            }
          } else if (typeof client.queue === 'function') {
            const isMissingCheckTick = pollTick >= 6 && pollTick % 10 === 0
            const shouldRefreshQueueState =
              isMissingCheckTick ||
              pollTick === 1 ||
              Date.now() - lastQueueCheckAtMs >= queueStateCheckIntervalMs
            if (shouldRefreshQueueState) {
              lastQueueCheckAtMs = Date.now()
              try {
                const qState = await client.queue()
                const inRunning = Array.isArray(qState?.running) && qState.running.includes(promptId)
                const inPending = Array.isArray(qState?.pending) && qState.pending.includes(promptId)
                if (inRunning) {
                  if (promptRunningSinceMs == null) promptRunningSinceMs = Date.now()
                  consecutiveMissingFromQueue = 0
                } else if (inPending) {
                  // Aguardando outro take na fila do ComfyUI: jamais contar como execução travada
                  promptRunningSinceMs = null
                  gpuZeroUtilSinceMs = null
                  consecutiveMissingFromQueue = 0
                } else if (isMissingCheckTick) {
                  // Re-verifica history antes de contar como perdido (pode ter concluído entre chamadas)
                  const postEntry = await client.history(promptId).catch(() => null)
                  if (postEntry) {
                    if (postEntry.status?.status_str === 'error') {
                      throw new Error(comfyExecutionError(postEntry))
                    }
                    outputFile = pickComfyVideoOutput(postEntry.outputs, profile.mapping.saveNode)
                    if (outputFile) break
                  }
                  consecutiveMissingFromQueue += 1
                  if (consecutiveMissingFromQueue >= 3) {
                    throw new Error(
                      `COMFY_PROMPT_LOST_FROM_QUEUE: prompt ${promptId} desapareceu da fila do ComfyUI sem gerar saída no histórico (possível reinício do servidor ComfyUI).`,
                    )
                  }
                }
              } catch (qErr) {
                if (qErr instanceof Error && qErr.message.includes('COMFY_PROMPT_LOST_FROM_QUEUE')) {
                  throw qErr
                }
              }
            }
          } else if (promptRunningSinceMs == null) {
            promptRunningSinceMs = renderStartedAtMs
          }

          // Guarda 1: tempo máximo de execução ativa por cena (protege contra render travado sem punir cenas na fila)
          if (promptRunningSinceMs != null && Date.now() - promptRunningSinceMs >= activeRenderTimeoutMs) {
            const lastChanceEntry = await client.history(promptId).catch(() => null)
            if (lastChanceEntry) {
              if (lastChanceEntry.status?.status_str === 'error') {
                throw new Error(comfyExecutionError(lastChanceEntry))
              }
              outputFile = pickComfyVideoOutput(lastChanceEntry.outputs, profile.mapping.saveNode)
              if (outputFile) break
            }
            if (typeof client.interrupt === 'function') {
              await client.interrupt().catch(() => undefined)
            }
            const activeMinutes = Math.max(1, Math.round((Date.now() - promptRunningSinceMs) / 60_000))
            logger.warn('ai_studio.comfy_lipsync.render_active_timeout', {
              runId: input.runId,
              sceneId: input.sceneId,
              podId: startedPodId,
              promptId,
              activeMinutes,
            })
            throw new Error(
              `COMFY_RENDER_GPU_STALLED: cena ${input.sceneId} excedeu ${activeMinutes} min em execução ativa no ComfyUI sem concluir (${promptId}). Prompt interrompido para evitar desperdício de GPU.`,
            )
          }

          // Guarda 2: detecção de deadlock / stall de I/O (GPU em ≤ 1% continuamente enquanto prompt está em `running`)
          if (
            activeRunpodClient &&
            startedPodId &&
            typeof activeRunpodClient.execPod === 'function' &&
            promptRunningSinceMs != null &&
            Date.now() - promptRunningSinceMs >= gpuIdleProbeDelayMs &&
            Date.now() - lastGpuProbeAtMs >= gpuIdleProbeIntervalMs
          ) {
            lastGpuProbeAtMs = Date.now()
            try {
              const gpuRes = await activeRunpodClient.execPod(startedPodId, {
                command: [
                  'sh',
                  '-c',
                  'nvidia-smi --query-gpu=utilization.gpu,memory.used --format=csv,noheader,nounits 2>/dev/null | head -n 1',
                ],
                timeoutSeconds: 10,
              })
              const rawLine = String(gpuRes?.stdout ?? '').trim().split(/\r?\n/)[0] ?? ''
              const utilStr = rawLine.split(',')[0]?.trim() ?? ''
              const gpuUtilPct = utilStr ? Number(utilStr) : NaN
              if (Number.isFinite(gpuUtilPct)) {
                if (gpuUtilPct <= 1) {
                  if (gpuZeroUtilSinceMs == null) {
                    gpuZeroUtilSinceMs = Date.now()
                  } else if (Date.now() - gpuZeroUtilSinceMs >= gpuIdleStallTimeoutMs) {
                    const postEntry = await client.history(promptId).catch(() => null)
                    if (postEntry) {
                      if (postEntry.status?.status_str === 'error') {
                        throw new Error(comfyExecutionError(postEntry))
                      }
                      outputFile = pickComfyVideoOutput(postEntry.outputs, profile.mapping.saveNode)
                      if (outputFile) break
                    }
                    const qConfirm =
                      typeof client.queue === 'function' ? await client.queue().catch(() => null) : null
                    const stillRunning =
                      qConfirm == null ||
                      (Array.isArray(qConfirm.running) && qConfirm.running.includes(promptId))
                    if (stillRunning) {
                      const idleSec = Math.round((Date.now() - gpuZeroUtilSinceMs) / 1000)
                      const runningSec = Math.round((Date.now() - promptRunningSinceMs) / 1000)
                      logger.warn('ai_studio.comfy_lipsync.render_gpu_stalled', {
                        runId: input.runId,
                        sceneId: input.sceneId,
                        podId: startedPodId,
                        promptId,
                        gpuUtilPct,
                        idleSec,
                        runningSec,
                      })
                      if (typeof client.interrupt === 'function') {
                        await client.interrupt().catch(() => undefined)
                      }
                      throw new Error(
                        `COMFY_RENDER_GPU_STALLED: GPU do Pod ${startedPodId} permaneceu em ${Math.round(gpuUtilPct)}% de utilização por ${idleSec}s durante execução ativa de ${input.sceneId} (${promptId}) — provável travamento de I/O ou deadlock de memória. Prompt interrompido para economizar créditos.`,
                      )
                    }
                    // Saiu de running enquanto sondávamos; reinicia contadores para próxima iteração checar history
                    promptRunningSinceMs = null
                    gpuZeroUtilSinceMs = null
                  }
                } else {
                  gpuZeroUtilSinceMs = null
                }
              }
            } catch (probeErr) {
              if (probeErr instanceof Error && probeErr.message.includes('COMFY_RENDER_GPU_STALLED')) {
                throw probeErr
              }
              /* falha transitória de execPod não interrompe renderização saudável */
            }
          }

          if (pollTick % 5 === 0) {
            if (typeof client.systemStatsRaw === 'function') {
              const sample = extractVramSample(await client.systemStatsRaw().catch(() => null))
              if (sample.usedGb != null && (peakVramUsedGb == null || sample.usedGb > peakVramUsedGb)) {
                peakVramUsedGb = sample.usedGb
              }
            }
            await jobManager.recordCheckpoint({
              jobId: asyncJob.jobId,
              status: 'awaiting_provider',
              progressPercent: Math.min(82, 50 + Math.floor(pollTick / 2)),
              stageLabel: `Renderizando Lipsync ${input.sceneId} no ComfyUI (${pollTick * 3}s)`,
              checkpoint: 'polling_comfy',
              providerJobId: promptId,
            })
          }
          await new Promise((r) => setTimeout(r, this.deps.pollIntervalMs ?? 3_000))
        }
      }

      if (!outputFile) {
        throw new Error(`Tempo limite aguardando renderização ComfyUI para ${input.sceneId} (${promptId}).`)
      }
      renderFinishedAtMs = Date.now()
      const vramAfterRender = extractVramSample(
        typeof client.systemStatsRaw === 'function' ? await client.systemStatsRaw().catch(() => null) : null,
      )
      if (vramAfterRender.usedGb != null && (peakVramUsedGb == null || vramAfterRender.usedGb > peakVramUsedGb)) {
        peakVramUsedGb = vramAfterRender.usedGb
      }

      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'downloading',
        progressPercent: 85,
        stageLabel: `Baixando MP4 Lipsync ${input.sceneId}`,
        checkpoint: 'downloading_mp4',
      })
      // Separação explícita Geração × Importação: a geração no ComfyUI concluiu; transita para `importing`
      // e libera IMEDIATAMENTE o slot de geração para que a próxima cena da fila já entre sem esperar download/importação!
      input.onPhaseChange?.('importing', {
        stageLabel: `Importando vídeo ${input.sceneId} para o Atlas`,
        progressPercent: null,
        providerJobId: promptId,
      })
      releaseGenerationSlotOnce()
      const existingAssets = aiStudioRepository
        .listSceneAssetsByRun(input.runId, input.ownerUserId)
        .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'lipsync_video')
      const nextVersion = existingAssets.reduce((m, a) => Math.max(m, a.version), 0) + 1
      const relPath = path.join('07_Videos', `${input.sceneId}_lipsync_v${nextVersion}.mp4`)
      const targetPath = resolveSafeProjectPath(projectRootDir, relPath)
      fs.mkdirSync(path.dirname(targetPath), { recursive: true })
      let absPath = targetPath
      for (let dlAttempt = 1; dlAttempt <= 3; dlAttempt += 1) {
        try {
          absPath = await client.download(outputFile, targetPath)
          break
        } catch (dlErr) {
          if (dlErr instanceof ComfyUnreachableError && dlAttempt < 3) {
            await new Promise((r) => setTimeout(r, 3_000))
            continue
          }
          throw dlErr
        }
      }

      const rawProbe = binding ? await probeVideo(absPath).catch(() => null) : null
      const trimApplied = await trimVideoToDuration(absPath, measuredAudioDuration).catch(() => false)
      if (targetPreset === 'ltx-2.3-hq-b' && sqliteComfyStore.getConfig().cropTo1080p) {
        await cropVideo1920x1088To1080p(absPath).catch(() => false)
      }

      const buf = fs.readFileSync(absPath)
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
      const probe = await probeVideo(absPath).catch(() => null)
      const requiredVideoSpan = binding ? binding.syncOffsetSec + binding.editEndSec - binding.editStartSec : null
      const mediaTiming = {
        rawDurationSec: rawProbe?.duration ?? null,
        savedDurationSec: probe?.duration ?? null,
        trimRequestedSec: measuredAudioDuration,
        trimApplied,
        requiredVideoSpanSec: requiredVideoSpan,
        coversEditorialWindow: requiredVideoSpan === null || !probe ? null : probe.duration + 0.001 >= requiredVideoSpan,
      }

      // Limpeza automática de arquivos temporários no Pod/Network Volume após download e SHA-256 confirmados
      // (remove apenas inputs/outputs temporários e .part; preserva 100% dos modelos .safetensors instalados)
      // + sondagem final de armazenamento utilizado em /workspace.
      let tempWorkspaceCleanupSummary: string | null = null
      const workspaceStorageTelemetry: {
        workspaceTotalBytes: number | null
        workspaceUsedBytes: number | null
        workspaceFreeBytes: number | null
        modelsDirUsedBytes: number | null
        verifiedModelsTotalGib: number
      } = {
        workspaceTotalBytes: null,
        workspaceUsedBytes: null,
        workspaceFreeBytes: provisioningReport?.diskSpace.freeBytes ?? null,
        modelsDirUsedBytes: null,
        verifiedModelsTotalGib: Number(
          (LTX_2_3_VERIFIED_MODEL_MANIFEST.reduce((s, m) => s + m.expectedSizeBytes, 0) / 1024 ** 3).toFixed(2),
        ),
      }
      const deferCleanup = Boolean(input.deferLifecycleCleanupToCaller || input.keepPodAliveForBatch || borrowedFromActiveAtlasPod)
      if (activeRunpodClient && startedPodId && typeof activeRunpodClient.execPod === 'function') {
        try {
          // Limpa APENAS o prefixo exclusivo desta produção/cena para jamais remover inputs/outputs
          // de cenas irmãs no mesmo Pod nem de outros Pods montando o mesmo Network Volume.
          const cleanupPrefix = deferCleanup || selectedNetworkVolumeId ? sceneInput.outputPrefix : 'atlas_'
          const cleanupCmd = buildLtx25TempCleanupCommand(cleanupPrefix, {
            sharedStorage: Boolean(selectedNetworkVolumeId) || deferCleanup,
            uploadPrefix: `atlas_${batchKey}_`,
            outputSubpath: sceneInput.outputPrefix,
          })
          const cleanRes = await activeRunpodClient.execPod(startedPodId, {
            command: [
              'bash',
              '-c',
              `${cleanupCmd} && df -B1 /workspace 2>/dev/null | tail -n 1 | awk '{print "DF_TOTAL:"$2" DF_USED:"$3" DF_FREE:"$4}' && du -sb /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models 2>/dev/null | head -n 1 | awk '{print "MODELS_BYTES:"$1}'`,
            ],
            timeoutSeconds: 20,
          })
          const out = String(cleanRes?.stdout ?? '').trim()
          tempWorkspaceCleanupSummary = out || 'temp_cleanup_executed'
          const dfTotal = Number(out.match(/DF_TOTAL:(\d+)/)?.[1] ?? NaN)
          const dfUsed = Number(out.match(/DF_USED:(\d+)/)?.[1] ?? NaN)
          const dfFree = Number(out.match(/DF_FREE:(\d+)/)?.[1] ?? NaN)
          const modelsBytes = Number(out.match(/MODELS_BYTES:(\d+)/)?.[1] ?? NaN)
          if (Number.isFinite(dfTotal) && dfTotal > 0) workspaceStorageTelemetry.workspaceTotalBytes = dfTotal
          if (Number.isFinite(dfUsed) && dfUsed >= 0) workspaceStorageTelemetry.workspaceUsedBytes = dfUsed
          if (Number.isFinite(dfFree) && dfFree >= 0) workspaceStorageTelemetry.workspaceFreeBytes = dfFree
          if (Number.isFinite(modelsBytes) && modelsBytes >= 0) workspaceStorageTelemetry.modelsDirUsedBytes = modelsBytes
        } catch {
          tempWorkspaceCleanupSummary = 'temp_cleanup_skipped_exec_unavailable'
        }
      }

      let podStopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null = null
      if (startedPodId && !deferCleanup) {
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'running',
          progressPercent: 94,
          stageLabel: `Desligando Pod RunPod (${startedPodId}) e confirmando parada`,
          checkpoint: 'stopping_runpod_pod',
        })
        podStopReport = await watchdog.stopPilotPod(startedPodId, `lipsync_${input.sceneId}_finished`)
        this.activeManagedSessions.delete(startedPodId)
        this.releasePodOwnership(startedPodId, input.runId)
        startedPodId = null
      }

      if (createdTempPodId && !deferCleanup && input.terminateTemporaryPodOnFinish !== false) {
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'running',
          progressPercent: 97,
          stageLabel: `Excluindo exclusivamente o Pod temporário ${createdTempPodName} para zerar armazenamento residual`,
          checkpoint: 'terminating_temp_runpod_pod',
        })
        await cleanupTemporaryPodIfCreated(`lipsync_${input.sceneId}_completed`)
      }
      const cleanupSnapshot: TempPodCleanupReport | null = tempPodCleanup

      if (!deferCleanup && activeRunpodClient && typeof activeRunpodClient.listPodBilling === 'function') {
        runpodBillingSnapshot = await activeRunpodClient
          .listPodBilling({ lastN: 24, bucketSize: 'hour' })
          .catch(() => null)
      }

      const timings = {
        provisioningDurationSec:
          provisioningStartedAtMs != null && provisioningFinishedAtMs != null
            ? Number(((provisioningFinishedAtMs - provisioningStartedAtMs) / 1000).toFixed(1))
            : null,
        renderDurationSec:
          renderStartedAtMs != null && renderFinishedAtMs != null
            ? Number(((renderFinishedAtMs - renderStartedAtMs) / 1000).toFixed(1))
            : null,
        totalDurationSec: Number(((Date.now() - jobStartedAtMs) / 1000).toFixed(1)),
      }

      const telemetry = {
        ...timings,
        vram: {
          totalGb: vramBeforeRender.totalGb ?? vramAfterRender.totalGb ?? provisioningReport?.inventory.system.vramTotalGb ?? selectedPod?.vramGb ?? null,
          freeBeforeRenderGb: vramBeforeRender.freeGb,
          usedBeforeRenderGb: vramBeforeRender.usedGb,
          freeAfterRenderGb: vramAfterRender.freeGb,
          usedAfterRenderGb: vramAfterRender.usedGb,
          peakUsedEstimateGb: peakVramUsedGb,
          torchTotalAfterRenderGb: vramAfterRender.torchTotalGb,
        },
        storage: {
          ...workspaceStorageTelemetry,
          volumeMode: attachedPersistentVolumeInfo.mode,
          networkVolumeId: attachedPersistentVolumeInfo.id,
          networkVolumeName: attachedPersistentVolumeInfo.name,
          networkVolumeSizeGb: attachedPersistentVolumeInfo.sizeGb,
          dataCenter: attachedPersistentVolumeInfo.dataCenter,
          modelsReusedCount: provisioningReport?.reusedModels.length ?? 0,
          modelsDownloadedCount: provisioningReport?.downloadedModels.length ?? 0,
        },
      }

      // Grava telemetria real da GPU no banco local do Atlas (sem benchmarks inventados) para aprimorar classificações futuras.
      if (selectedPod?.gpuType) {
        const realRenderCostUsd =
          selectedPod.costPerHr != null && selectedPod.costPerHr > 0 && timings.renderDurationSec != null && timings.renderDurationSec > 0
            ? Number(((timings.renderDurationSec / 3600) * selectedPod.costPerHr).toFixed(4))
            : null
        this.telemetryStore.recordObservation({
          gpuId: selectedPod.gpuType,
          gpuName: selectedPod.gpuType,
          workflowPreset: targetPreset,
          dataCenterId: selectedDataCenterId ?? selectedPod.dataCenterId ?? attachedPersistentVolumeInfo.dataCenter,
          storageMode: selectedStorageMode,
          vramTotalGb: telemetry.vram.totalGb,
          peakVramUsedGb: telemetry.vram.peakUsedEstimateGb,
          cudaVersion: provisioningReport?.runtimeValidation?.cudaVersion ?? null,
          driverVersion: provisioningReport?.runtimeValidation?.driverVersion ?? null,
          computeCapability:
            provisioningReport?.runtimeValidation?.computeCapability != null
              ? String(provisioningReport.runtimeValidation.computeCapability)
              : null,
          comfyuiVersion:
            provisioningReport?.runtimeValidation?.comfyuiVersion ??
            provisioningReport?.inventory.system.comfyuiVersion ??
            null,
          pytorchVersion:
            provisioningReport?.runtimeValidation?.pytorchVersion ??
            provisioningReport?.inventory.system.pytorchVersion ??
            null,
          costPerHr: selectedPod.costPerHr,
          provisioningSec: timings.provisioningDurationSec,
          downloadSec: downloadDurationSec,
          renderSec: timings.renderDurationSec,
          sceneDurationSec: probe?.duration ?? measuredAudioDuration,
          realSceneCostUsd: realRenderCostUsd,
          outcome: 'succeeded',
          detail: `Cena ${input.sceneId} concluída (${timings.renderDurationSec ?? '?'}s).`,
        })
      }
      if (deferCleanup) {
        upsertRunEnv({
          preparationPhase: 'ready',
          preparationMessage: `Cena ${input.sceneId} concluída (${timings.renderDurationSec ?? '?'}s) — sessão GPU ativa pronta para próxima cena.`,
          downloadProgress: null,
          recovering: false,
          error: null,
        })
      } else {
        this.bindingStore.markTerminated(input.runId, {
          finalState: 'completed',
          detail: `Cena ${input.sceneId} concluída e sessão RunPod encerrada com segurança.`,
        })
        this.telemetryStore.removeRunEnvironment(
          input.runId,
          `Cena ${input.sceneId} concluída e sessão RunPod encerrada com segurança.`,
        )
      }

      const leaseSnapshot =
        podStopReport ??
        (startedPodId ? watchdog.listLeases().find((l) => l.podId === startedPodId) ?? null : null)
      const activePodUsdTotal = leaseSnapshot ? leaseSnapshot.estimatedUsdAccrued : 0
      const podWallSecTotal =
        leaseSnapshot?.startedAtMs != null && Number.isFinite(leaseSnapshot.startedAtMs)
          ? Math.max(0, Math.round((Date.now() - leaseSnapshot.startedAtMs) / 1000))
          : null
      if (deferCleanup) {
        emitSessionState()
      }

      let actualUsd = 0
      let incrementalGpuSeconds = Math.max(0, Math.round((Date.now() - jobStartedAtMs) / 1000))

      const savedAsset = await withSerializedDbMutation(() => {
        // Deduplica custo e tempo faturável por Pod com high-water mark atômico (evita dupla contagem
        // quando múltiplas cenas rodam em pipeline `maxConcurrency >= 2` no mesmo Pod — BUG-P10-LEDGER-01).
        const billingPodKey = startedPodId ?? selectedPod?.id ?? null
        let activePodUsd: number
        if (billingPodKey && activePodUsdTotal > 0) {
          const prevHighWater = this.billedUsdHighWaterByPodId.get(billingPodKey) ?? 0
          activePodUsd = Number(Math.max(0, activePodUsdTotal - prevHighWater).toFixed(4))
          this.billedUsdHighWaterByPodId.set(billingPodKey, Math.max(prevHighWater, activePodUsdTotal))
        } else {
          activePodUsd = reusedSession
            ? Number(Math.max(0, activePodUsdTotal - sessionLeaseBaselineUsd).toFixed(4))
            : activePodUsdTotal
        }
        if (billingPodKey && podWallSecTotal != null) {
          const prevSecHighWater = this.billedGpuSecHighWaterByPodId.get(billingPodKey) ?? 0
          incrementalGpuSeconds = Math.max(0, podWallSecTotal - prevSecHighWater)
          this.billedGpuSecHighWaterByPodId.set(billingPodKey, Math.max(prevSecHighWater, podWallSecTotal))
        }
        actualUsd = Number(
          (
            accruedUsdAcrossAttempts +
            (activePodUsd > 0 ? activePodUsd : accruedUsdAcrossAttempts > 0 || billingPodKey ? 0 : estimatedUsd)
          ).toFixed(4),
        )

        if (selectedPod) {
          attemptHistory.push({
            podId: selectedPod.id,
            podName: selectedPod.name,
            gpuType: selectedPod.gpuType,
            vramGb: selectedPod.vramGb ?? null,
            costPerHr: selectedPod.costPerHr,
            outcome: 'succeeded',
            detail: reusedSession
              ? `Workflow ${targetPresetLabel} concluído na mesma sessão GPU sem novo download.`
              : provisioningReport?.message || `Workflow ${targetPresetLabel} concluído com sucesso.`,
            accruedUsd: activePodUsd,
            stopVerified: podStopReport?.stopVerified ?? null,
          })
        }

        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: ledgerRequestId,
          status: 'committed',
          actualCredits: 0,
          actualUsd,
          comfyJobsCount: 1,
          providerJobId: promptId,
          metadataPatch: {
            sha256,
            probe,
            profileId: profile.profileId,
            selectedPod,
            jobComfyUrl: comfyUrl,
            attemptHistory,
            provisioningReport: provisioningReport
              ? {
                reusedModels: provisioningReport.reusedModels,
                downloadedModels: provisioningReport.downloadedModels,
                diskSpace: provisioningReport.diskSpace,
                system: provisioningReport.inventory.system,
              }
              : null,
            podStopReport,
            tempPodCleanup: cleanupSnapshot,
            gpuSeconds: incrementalGpuSeconds,
            telemetry,
          },
        })
        return aiStudioRepository.saveSceneAsset({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          sceneNumber: input.sceneNumber,
          sceneId: input.sceneId,
          assetRole: 'lipsync_video',
          version: nextVersion,
          localPath: absPath,
          relativePath: toProjectRelativePath(projectRootDir, absPath),
          sha256,
          fileSize: buf.length,
          mimeType: 'video/mp4',
          width: probe?.width ?? null,
          height: probe?.height ?? null,
          durationSec: probe?.duration ?? measuredAudioDuration,
          fps: probe?.fps ?? 24,
          provider: 'comfyui_runpod',
          modelUsed: profile.profileId,
          externalJobId: promptId,
          promptUsed: input.prompt,
          creditsUsed: 0,
          usdUsed: actualUsd,
          sourceOrigins: [
            { role: 'initial_frame', localPath: input.imagePath, sha256: binding?.frameSha256, assetId: binding?.frameAssetId },
            { role: 'generation_audio_wav', localPath: input.audioPath, durationSec: measuredAudioDuration, sha256: uploadedAudioSha256 },
          ],
          qcReport: {
            technicalProbe: probe,
            lipSyncEvaluation: 'pending_human_and_multimodal_review',
            workflowProfileId: profile.profileId,
            workflowPreset: profile.selection.preset,
            workflowTemplateSha256: profile.templateSha256,
            fixedParametersDigest: profile.fixedParametersDigest,
            seed: finalSceneInput.seed,
            injectedDurationSec: finalSceneInput.duration,
            audioConditioningMode: 'master_mix',
            promptProvenance: input.promptProvenance ?? null,
            dispatchProof,
            mediaTiming,
            selectedPodId: selectedPod?.id ?? null,
            selectedGpuType: selectedPod?.gpuType ?? null,
            podStopVerified: podStopReport?.stopVerified ?? null,
            tempPodTerminated: cleanupSnapshot?.verified ?? null,
            telemetry,
          },
          approvalStatus: 'pending',
          pilotQcAccepted: false,
          lockedByHuman: false,
        })
      })

      this.bindingStore.recordGeneratedFile(input.runId, {
        sceneNumber: input.sceneNumber,
        sceneId: input.sceneId,
        assetId: savedAsset.id,
        localPath: savedAsset.localPath,
        sha256,
      })

      writeAtomicJsonArtifact(
        projectRootDir,
        '10_Controle',
        `lipsync-${input.sceneId}-v${nextVersion}-meta.json`,
        {
          asset: savedAsset,
          probe,
          workflowProfile: profile.profileId,
          selectedPod,
          jobComfyUrl: comfyUrl,
          timings,
          telemetry,
          attemptHistory,
          provisioningReport,
          podStopReport,
          tempPodCleanup,
          tempWorkspaceCleanupSummary,
          runpodBillingSnapshot,
          estimatedUsdAccrued: actualUsd,
        },
      )

      await jobManager.completeJob({
        jobId: asyncJob.jobId,
        providerJobId: promptId,
        result: {
          assetId: savedAsset.id,
          localPath: savedAsset.localPath,
          sha256,
          durationSec: savedAsset.durationSec,
          actualUsd,
          timings,
          telemetry,
          selectedPodId: selectedPod?.id ?? null,
          selectedGpuType: selectedPod?.gpuType ?? null,
          podStopVerified: podStopReport?.stopVerified ?? null,
          tempPodTerminated: cleanupSnapshot?.verified ?? null,
        },
      })

      return {
        status: 'ok',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        cost: { estimatedUsd, confirmedUsd: actualUsd, mock: false },
        data: {
          asset: savedAsset,
          probe,
          timings,
          telemetry,
          selectedPod,
          selectionPlan: activeSelectionPlan,
          selectionCandidate: activeSelectionCandidate,
          attemptHistory,
          provisioningReport,
          podStopReport,
          tempPodCleanup,
          runpodBillingSnapshot,
        },
      }
    } catch (error) {
      const msg = sanitizeText(error instanceof Error ? error.message : String(error))
      if (selectedPod?.gpuType && /out of memory|cuda.*memory|\boom\b/i.test(msg)) {
        this.telemetryStore.recordObservation({
          gpuId: selectedPod.gpuType,
          gpuName: selectedPod.gpuType,
          workflowPreset: targetPreset,
          dataCenterId: selectedDataCenterId ?? selectedPod.dataCenterId ?? null,
          storageMode: selectedStorageMode,
          vramTotalGb: selectedPod.vramGb ?? null,
          costPerHr: selectedPod.costPerHr,
          outcome: 'failed_oom',
          detail: msg,
        })
      }
      const deferCleanupOnErr = Boolean(
        input.deferLifecycleCleanupToCaller || input.keepPodAliveForBatch || borrowedFromActiveAtlasPod,
      )
      const isRecoverableTransportDrop =
        deferCleanupOnErr &&
        /respondeu\s+404|404\s+em\s+\/upload|\b502\b|\b503\b|\b504\b|econnrefused|econnreset|fetch\s+failed|socket\s+hang\s+up|não\s+ficou\s+pronto|mudou\s+para\s+estado\s+(?:terminated|exited|stopped)|não\s+está\s+mais\s+ativo|unreachable/i.test(
          msg,
        )
      if (isRecoverableTransportDrop) {
        this.bindingStore.upsertBinding({
          runId: input.runId,
          environmentState: 'recovering',
          preparationPhase: 'evaluating_catalog',
          preparationMessage: `Recuperando ambiente GPU automaticamente após queda na cena ${input.sceneId}…`,
        })
        upsertRunEnv({
          preparationPhase: 'evaluating_catalog',
          preparationMessage: `Recuperando ambiente GPU automaticamente após queda na cena ${input.sceneId}…`,
          downloadProgress: null,
          recovering: true,
          error: null,
        })
      } else if (deferCleanupOnErr) {
        upsertRunEnv({
          preparationPhase: 'error',
          preparationMessage: msg,
          downloadProgress: null,
          recovering: false,
          error: msg,
        })
      } else {
        this.bindingStore.markTerminated(input.runId, { finalState: 'failed', detail: msg })
        this.telemetryStore.removeRunEnvironment(input.runId)
        if (this.telemetryStore.listRunEnvironments().length === 0) {
          this.telemetryStore.updateLiveState({
            source: 'idle',
            preparationPhase: 'error',
            preparationMessage: msg,
            downloadProgress: null,
            activeRunId: null,
            activeProjectName: null,
            error: msg,
          })
        }
      }
      let activeStopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null = null
      if (startedPodId && !deferCleanupOnErr) {
        activeStopReport = await watchdog
          .stopPilotPod(startedPodId, `lipsync_${input.sceneId}_error_stop`)
          .catch(() => null)
        accruedUsdAcrossAttempts = Number(
          (accruedUsdAcrossAttempts + (activeStopReport?.estimatedUsdAccrued ?? 0)).toFixed(4),
        )
        this.activeManagedSessions.delete(startedPodId)
        this.releasePodOwnership(startedPodId, input.runId)
        startedPodId = null
      }
      if (createdTempPodId && !deferCleanupOnErr && input.terminateTemporaryPodOnFinish !== false) {
        await cleanupTemporaryPodIfCreated(`lipsync_${input.sceneId}_error_cleanup`)
      }
      if (!deferCleanupOnErr && activeRunpodClient && typeof activeRunpodClient.listPodBilling === 'function') {
        runpodBillingSnapshot = await activeRunpodClient
          .listPodBilling({ lastN: 24, bucketSize: 'hour' })
          .catch(() => null)
      }
      const noProviderBillableDispatch = accruedUsdAcrossAttempts === 0 && !dispatchedPromptId
      await withSerializedDbMutation(() => {
        if (noProviderBillableDispatch) {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: ledgerRequestId,
            status: 'released',
            actualCredits: 0,
            actualUsd: 0,
            comfyJobsCount: 0,
            errorCode: 'COMFY_LIPSYNC_FAILED',
            metadataPatch: { error: msg, releasedBeforeStart: true, attemptHistory },
          })
        } else if (!dispatchedPromptId) {
          // Pod chegou a iniciar/inspecionar, mas foi desligado antes de enviar geração ao ComfyUI:
          // registra o custo real honesto de inicialização/download sem consumir cota de job ComfyUI.
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: ledgerRequestId,
            status: 'committed',
            actualCredits: 0,
            actualUsd: accruedUsdAcrossAttempts,
            comfyJobsCount: 0,
            errorCode: 'COMFY_LIPSYNC_FAILED',
            metadataPatch: { error: msg, attemptHistory, activeStopReport },
          })
        } else {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: ledgerRequestId,
            status: 'uncertain_needs_reconciliation',
            actualUsd: accruedUsdAcrossAttempts,
            errorCode: 'COMFY_LIPSYNC_FAILED',
            metadataPatch: { error: msg, attemptHistory, activeStopReport },
          })
        }
      })
      await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'COMFY_LIPSYNC_FAILED', errorMessage: msg })
      return {
        status: 'retryable_error',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        error: { code: 'COMFY_LIPSYNC_FAILED', message: msg },
      }
    } finally {
      releaseGenerationSlotOnce()
      if (cleanupUploadPath) {
        try {
          fs.rmSync(cleanupUploadPath, { force: true })
        } catch {
          /* ignore */
        }
      }
      const deferCleanupFinally = Boolean(
        input.deferLifecycleCleanupToCaller ||
          input.keepPodAliveForBatch ||
          borrowedFromActiveAtlasPod ||
          releasedSharedPodUsage,
      )
      if (
        startedPodId &&
        !deferCleanupFinally &&
        (this.activePodUsageCountByPodId.get(startedPodId) ?? 0) <= 1
      ) {
        await watchdog.stopPilotPod(startedPodId, `lipsync_${input.sceneId}_finished`).catch(() => undefined)
        this.activeManagedSessions.delete(startedPodId)
        this.releasePodOwnership(startedPodId, input.runId)
      }
      const finalCleanupState: TempPodCleanupReport | null = tempPodCleanup
      if (
        createdTempPodId &&
        !deferCleanupFinally &&
        input.terminateTemporaryPodOnFinish !== false &&
        !finalCleanupState?.terminated
      ) {
        await cleanupTemporaryPodIfCreated(`lipsync_${input.sceneId}_finally_cleanup`)
      }
    }
  }

  /**
   * Processa múltiplas cenas LTX-2.3 na MESMA sessão de GPU com concorrência controlada (padrão = 3
   * gerações simultâneas por produção):
   * - Estabelece/reutiliza o Pod UMA única vez e libera imediatamente os demais slots (até `maxConcurrency`).
   * - Separa explicitamente Geração (`preparing` + `generating`, ocupa slot) de Importação (`importing`,
   *   NÃO bloqueia novos disparos quando há slot livre).
   * - Persiste o estado individual de cada cena (`queued`, `preparing`, `generating`, `importing`,
   *   `completed`, `failed`, `paused`, `cancelled`) em SQLite para sobreviver a troca de tela/reload.
   * - Cenas já concluídas em disco são consideradas `completed` e nunca são geradas novamente.
   * - Aguarda todas as importações em andamento antes de desligar/excluir o Pod temporário em `finally`.
   */
  async executeLipsyncBatch(input: ExecuteLipsyncBatchInput): Promise<ComfyLipsyncBatchResult> {
    const profile = resolveLipsyncWorkflowProfile(
      input.workflowSelection ?? DEFAULT_AI_STUDIO_LIPSYNC_WORKFLOW_SELECTION,
    )
    const targetPreset: LtxPresetRuntimeId = isComfyBuiltInPreset(profile.selection.preset)
      ? profile.selection.preset
      : 'ltx-2.3-hq-a'
    const maxConcurrency = clampComfySceneConcurrency(input.maxConcurrency ?? DEFAULT_COMFY_SCENE_CONCURRENCY)

    if (!input.scenes.length) {
      return {
        status: 'fatal_error',
        batchRequestId: input.batchRequestId,
        workflowProfileId: profile.profileId,
        totalRequested: 0,
        completedCount: 0,
        failedCount: 0,
        skippedCount: 0,
        reusedSingleGpuSession: false,
        podId: null,
        podName: null,
        gpuType: null,
        stopVerified: null,
        tempPodTerminated: null,
        totalEstimatedUsd: 0,
        sceneResults: [],
        sceneBatch: null,
        peakConcurrentGenerations: 0,
        peakConcurrentImporting: 0,
      }
    }

    const batchProjectName = projectRepository.get(input.projectId)?.name ?? input.projectId
    let activeSession: ActiveLipsyncGpuSession | null = input.initialSession ?? null
    const deadPodKeys = new Set<string>()
    if (activeSession?.selectedPod?.id) {
      this.assignPodOwnership(activeSession.selectedPod.id, input.runId, activeSession)
    }
    this.bindingStore.upsertBinding({
      runId: input.runId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      projectName: batchProjectName,
      batchId: input.batchId ?? input.batchRequestId,
      batchRequestId: input.batchRequestId,
      workflowPreset: targetPreset,
      pendingJobs: input.scenes.map((s) => ({
        sceneNumber: s.sceneNumber,
        sceneId: s.sceneId,
        requestId: s.requestId,
      })),
      ...(activeSession?.selectedPod
        ? {
            podId: activeSession.selectedPod.id,
            podName: activeSession.selectedPod.name,
            gpuType: activeSession.selectedPod.gpuType,
            vramGb: activeSession.selectedPod.vramGb ?? null,
            dataCenterId: activeSession.selectedPod.dataCenterId ?? null,
            costPerHr: activeSession.selectedPod.costPerHr,
            comfyEndpoint: activeSession.comfyUrl,
            storageMode: activeSession.storageMode ?? 'reuse_active_pod',
            storageVolumeId: activeSession.networkVolumeId ?? null,
            storageVolumeName: activeSession.networkVolumeName ?? null,
            environmentState: 'ready',
            preparationPhase: 'ready',
          }
        : {}),
    })
    let retainedSession: ActiveLipsyncGpuSession | null = null
    let sessionRecoveryInFlight: Promise<void> | null = null
    let hadRenderStall = false
    let stallRecoveryCount = 0
    let stopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null = null
    let tempPodCleanup: ComfyLipsyncBatchResult['tempPodCleanup'] = null
    let runpodBillingSnapshot: RunpodPodBillingResponse | null = null
    let totalEstimatedUsd = 0
    const maxRegen = Math.max(0, input.maxQcRegenerationsPerScene ?? 1)
    const runQc = input.performanceQc ?? inspectPerformanceVideo
    const runForQc =
      input.performanceMultimodalReviewer === undefined && !process.env.VITEST
        ? aiStudioRepository.getRun(input.runId)
        : null
    const multimodalReviewer =
      input.performanceMultimodalReviewer !== undefined
        ? input.performanceMultimodalReviewer
        : process.env.VITEST
          ? null
          : runForQc?.productionConfig
            ? createRoutedPerformanceMultimodalReviewer({
                productionConfig: runForQc.productionConfig,
                aiRouter: this.structuredAiRouter,
              })
            : (this.defaultMultimodalReviewer ??= createAgyPerformanceMultimodalReviewer())

    const batchId = input.batchId ?? input.batchRequestId
    let priorBatchRecord: ComfySceneBatchRecord | null = null
    try {
      priorBatchRecord = aiStudioRepository.getComfySceneBatch(batchId)
    } catch {
      priorBatchRecord = null
    }

    const findAlreadyCompletedAsset = (scene: ComfyLipsyncBatchSceneInput) => {
      if (input.skipAlreadyCompletedOnDisk === false) return null
      try {
        const assets = aiStudioRepository
          .listSceneAssetsByRun(input.runId, input.ownerUserId)
          .filter(
            (a) =>
              a.sceneNumber === scene.sceneNumber &&
              a.assetRole === 'lipsync_video' &&
              a.approvalStatus !== 'rejected' &&
              Boolean(a.localPath) &&
              fs.existsSync(a.localPath),
          )
          .sort(
            (a, b) =>
              Number(b.approvalStatus === 'approved') - Number(a.approvalStatus === 'approved') ||
              b.version - a.version,
          )
        const hit = assets[0]
        if (hit) return { assetId: hit.id, localPath: hit.localPath }
        if (priorBatchRecord && priorBatchRecord.runId === input.runId) {
          const prevItem = priorBatchRecord.items[String(scene.sceneNumber)]
          if (prevItem?.state === 'completed') {
            if (prevItem.assetId) {
              const existingAsset = aiStudioRepository.getSceneAsset(prevItem.assetId)
              if (existingAsset?.approvalStatus === 'rejected') return null
            }
            if (!prevItem.localPath || fs.existsSync(prevItem.localPath)) {
              return { assetId: prevItem.assetId ?? '', localPath: prevItem.localPath ?? '' }
            }
          }
        }
        return null
      } catch {
        return null
      }
    }

    const dispatcher = new ComfySceneBatchDispatcher<ComfyLipsyncBatchSceneInput>({
      batchId,
      batchRequestId: input.batchRequestId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      workflowPreset: targetPreset,
      scenes: input.scenes,
      maxConcurrency,
      waitForFirstSessionReady: !activeSession && !input.comfyBaseUrlOverride,
      findAlreadyCompletedAsset,
      isExternalPaused: input.isPaused,
      isExternalCancelled: input.isCancelled,
      persistBatch: (batchSnap) => {
        try {
          aiStudioRepository.saveComfySceneBatch(batchSnap)
        } catch {
          /* testes sem tabela ou DB desmontado */
        }
      },
      onBatchUpdated: (batchSnap, changedItem) => {
        try {
          const pending = batchSnap.orderedSceneNumbers
            .map((num) => batchSnap.items[String(num)])
            .filter(
              (item): item is ComfySceneBatchItemState =>
                Boolean(item && (item.state === 'queued' || item.state === 'preparing' || item.state === 'generating' || item.state === 'importing')),
            )
            .map((item) => ({
              sceneNumber: item.sceneNumber,
              sceneId: item.sceneId,
              requestId: item.requestId,
            }))
          this.bindingStore.setPendingJobs(input.runId, pending)
          if (this.telemetryStore.listRunEnvironments().some((e) => e.runId === input.runId) || batchSnap.inProgressCount > 0) {
            this.telemetryStore.upsertRunEnvironment(input.runId, {
              projectId: input.projectId,
              projectName: batchProjectName,
              batchId: batchSnap.batchId,
              workflowPreset: targetPreset,
              renderingScenesCount: batchSnap.renderingCount ?? batchSnap.activeGeneratingCount,
              queuedScenesCount: batchSnap.queuedCount,
              importingScenesCount: batchSnap.importingCount,
              completedScenesCount: batchSnap.completedCount,
              totalScenesCount: batchSnap.totalCount,
            })
          }
        } catch {
          /* telemetria isolada */
        }
        input.onBatchProgress?.(batchSnap, changedItem)
      },
      runScene: async (scene, controls) => {
        const generateScene = (requestId: string, promptOverride?: string | null) =>
          input.requireBoundInputs && !scene.ltxInputBinding
            ? Promise.resolve<ToolResultEnvelope>({
                status: 'conflict',
                requestId,
                error: {
                  code: 'LTX_INPUT_UNBOUND',
                  message: 'Lote legado sem vínculo de insumos. Prepare o lote novamente.',
                },
              })
            : this.executeLipsyncGeneration({
                requestId,
                ownerUserId: input.ownerUserId,
                projectId: input.projectId,
                runId: input.runId,
                approval: input.approval ?? null,
                sceneNumber: scene.sceneNumber,
                sceneId: scene.sceneId,
                prompt: promptOverride?.trim() || scene.prompt,
                promptProvenance: scene.promptProvenance ?? null,
                seedOverride: scene.seedOverride ?? null,
                imagePath: scene.imagePath,
                audioPath: scene.audioPath,
                audioDurationSec: scene.audioDurationSec,
                ltxInputBinding: scene.ltxInputBinding,
                workflowSelection: profile.selection,
                preferredPodId: input.preferredPodId,
                authorizedPodIds: input.authorizedPodIds,
                allowTemporaryPodCreation: input.allowTemporaryPodCreation,
                temporaryPodGpuAllowlist: input.temporaryPodGpuAllowlist,
                terminateTemporaryPodOnFinish: false,
                useNetworkVolume: input.useNetworkVolume,
                networkVolumeId: input.networkVolumeId,
                dataCenterIds: input.dataCenterIds,
                comfyBaseUrlOverride: input.comfyBaseUrlOverride,
                maxUsdPerHour: input.maxUsdPerHour,
                maxRunpodBudgetUsd: input.maxRunpodBudgetUsd,
                allowConcurrentSharedNetworkVolumeMount: input.allowConcurrentSharedNetworkVolumeMount,
                preventSilentStorageFallback: input.preventSilentStorageFallback,
                maxDurationSec: input.maxDurationSec,
                selectionStrategy: input.selectionStrategy,
                abortSignal: input.abortSignal,
                sceneCountEstimate: input.scenes.length,
                keepPodAliveForBatch: true,
                deferLifecycleCleanupToCaller: true,
                reuseSession: activeSession ?? undefined,
                estimatedUsd: scene.estimatedUsd,
                onPodBound: (boundInfo) => {
                  controls.notifyPodBound?.({
                    podId: boundInfo.podId,
                    gpuType: boundInfo.gpuType,
                  })
                },
                onSessionState: (sess) => {
                  const podIds = [sess.selectedPod?.id, sess.createdTempPodId, sess.startedPodId, sess.comfyUrl].filter(
                    (k): k is string => Boolean(k),
                  )
                  if (podIds.some((k) => deadPodKeys.has(k) || this.terminatedPodIds.has(k))) {
                    return
                  }
                  activeSession = sess
                  if (sess.comfyUrl) {
                    controls.notifySessionReady({
                      podId: sess.selectedPod?.id ?? sess.createdTempPodId,
                      gpuType: sess.selectedPod?.gpuType ?? null,
                    })
                  }
                },
                onPhaseChange: (phase, info) => {
                  controls.onPhaseChange(phase, info)
                },
                onGenerationSlotReleased: () => {
                  controls.releaseGenerationSlot()
                },
              })

        const sessionUsedBeforeRun = activeSession
        let res = await generateScene(scene.requestId)
        const errMessageAfterFirstTry = res.error?.message ?? ''
        const renderStalled =
          res.status !== 'ok' && errMessageAfterFirstTry.includes('COMFY_RENDER_GPU_STALLED')
        if (renderStalled) {
          hadRenderStall = true
        }
        const reusedSessionDied =
          res.status !== 'ok' &&
          Boolean(sessionUsedBeforeRun) &&
          /respondeu\s+404|404\s+em\s+\/upload|\b502\b|\b503\b|\b504\b|econnrefused|econnreset|fetch\s+failed|socket\s+hang\s+up|não\s+ficou\s+pronto|mudou\s+para\s+estado\s+(?:terminated|exited|stopped)|não\s+está\s+mais\s+ativo|unreachable/i.test(
            errMessageAfterFirstTry,
          )
        const shouldTeardownAndMaybeRetry = reusedSessionDied || renderStalled
        if (shouldTeardownAndMaybeRetry) {
          const staleSess = sessionUsedBeforeRun ?? activeSession
          const allowRetryAfterTeardown = reusedSessionDied || (renderStalled && stallRecoveryCount < 1)
          if (renderStalled && allowRetryAfterTeardown) {
            stallRecoveryCount += 1
          }
          // Antes de reprovisionar, verifica se o vídeo já foi concluído/salvo em disco (nunca duplica geração paga).
          const recoveredOnDisk = findAlreadyCompletedAsset(scene)
          if (recoveredOnDisk) {
            res = {
              status: 'ok',
              requestId: scene.requestId,
              cost: { estimatedUsd: 0, confirmedUsd: 0, mock: false },
              data: { asset: { id: recoveredOnDisk.assetId, localPath: recoveredOnDisk.localPath } },
            }
          } else {
            // Serializa o descarte do Pod falho/travado entre cenas simultâneas desta mesma produção
            // comparando por identidade do Pod/endpoint (não por referência de snapshot, pois
            // applyReusedSession emite novo snapshot do mesmo Pod) para evitar duplicação de Pods.
            const stalePodKey = staleSess?.selectedPod?.id ?? staleSess?.createdTempPodId ?? staleSess?.comfyUrl ?? null
            const activePodKey = activeSession?.selectedPod?.id ?? activeSession?.createdTempPodId ?? activeSession?.comfyUrl ?? null
            if (
              staleSess &&
              activeSession &&
              (activeSession === staleSess || (stalePodKey != null && activePodKey === stalePodKey))
            ) {
              const sessionToTeardown = activeSession
              activeSession = null
              for (const k of [
                sessionToTeardown.selectedPod?.id,
                sessionToTeardown.createdTempPodId,
                sessionToTeardown.startedPodId,
                sessionToTeardown.comfyUrl,
              ]) {
                if (k) {
                  deadPodKeys.add(k)
                  this.terminatedPodIds.add(k)
                }
              }
              const recoveryMsg = renderStalled
                ? allowRetryAfterTeardown
                  ? `Pod travou em 0% GPU na cena ${scene.sceneId} — encerrando Pod e recriando ambiente limpo…`
                  : `Pod travou em 0% GPU na cena ${scene.sceneId} — encerrando Pod para evitar cobrança contínua.`
                : `Pod falhou na cena ${scene.sceneId} — selecionando ambiente substituto automaticamente…`
              this.bindingStore.upsertBinding({
                runId: input.runId,
                environmentState: allowRetryAfterTeardown ? 'recovering' : 'failed',
                preparationPhase: allowRetryAfterTeardown ? 'evaluating_catalog' : 'error',
                preparationMessage: recoveryMsg,
              })
              this.telemetryStore.upsertRunEnvironment(input.runId, {
                projectId: input.projectId,
                projectName: batchProjectName,
                workflowPreset: targetPreset,
                preparationPhase: allowRetryAfterTeardown ? 'evaluating_catalog' : 'error',
                preparationMessage: recoveryMsg,
                recovering: allowRetryAfterTeardown,
                error: allowRetryAfterTeardown ? null : errMessageAfterFirstTry,
              })
              const teardownWork: Promise<void> = this.teardownRetainedSession(sessionToTeardown, {
                reason: renderStalled
                  ? `lipsync_render_gpu_stalled_${scene.sceneId}`
                  : `lipsync_stale_session_recovery_${scene.sceneId}`,
                terminateTemporaryPod: input.terminateTemporaryPodOnFinish !== false,
                preserveRunEnvironment: allowRetryAfterTeardown,
              })
                .then(() => undefined)
                .catch(() => undefined)
                .finally(() => {
                  if (sessionRecoveryInFlight === teardownWork) {
                    sessionRecoveryInFlight = null
                  }
                })
              sessionRecoveryInFlight = teardownWork
            }
            if (sessionRecoveryInFlight) {
              await sessionRecoveryInFlight
            }
            if (allowRetryAfterTeardown && !controls.isPaused() && !controls.isCancelled()) {
              const grantedRetry = await controls.reacquireGenerationSlot()
              if (grantedRetry) {
                controls.onPhaseChange('preparing', {
                  stageLabel: `Reconectando GPU RunPod e retomando cena ${scene.sceneId}...`,
                  progressPercent: null,
                })
                res = await generateScene(`${scene.requestId}-podretry1`)
              }
            }
          }
        }
        let qcResult: PerformanceVideoQcResult | null = null
        let activePromptForScene = scene.prompt
        const triedVideoStrategies: string[] = []
        let lastRecoveryStrategyId: string | null = null
        let lastRecoveryChanges: string[] = []
        let needsSourceFrameCorrection = false
        let lastEvaluatorErrorMsg: string | null = null

        for (let regen = 0; ; regen += 1) {
          const genAsset = (res.data as { asset?: { id?: string; localPath?: string } } | undefined)?.asset
          if (res.status !== 'ok' || !scene.qc || !genAsset?.id || !genAsset.localPath) break

          // Executa QC com recuperação do AVALIADOR (até 2 retentativas em caso de timeout/erro técnico do avaliador,
          // JAMAIS regenerando o vídeo na GPU por falha técnica do avaliador — Seção 4).
          lastEvaluatorErrorMsg = null
          qcResult = null
          const maxEvaluatorAttempts = 2
          for (let evalAttempt = 1; evalAttempt <= maxEvaluatorAttempts; evalAttempt += 1) {
            try {
              const candidateQc = await runQc({
                videoPath: genAsset.localPath,
                sceneId: scene.sceneId,
                sceneNumber: scene.sceneNumber,
                generationWavPath: scene.audioPath,
                framesOutputDir: scene.qc.framesOutputDir,
                editStartSec: scene.qc.editStartSec,
                editEndSec: scene.qc.editEndSec,
                genStartSec: scene.qc.genStartSec,
                genEndSec: scene.qc.genEndSec,
                syncOffsetSec: scene.qc.syncOffsetSec,
                sceneKind: scene.qc.sceneKind,
                referenceImagePaths: scene.qc.referenceImagePaths ?? [scene.imagePath],
                multimodalReviewer,
              })
              qcResult = candidateQc
              if (candidateQc.decision !== 'evaluator_technical_error' && candidateQc.canonicalQcState !== 'evaluator_technical_error') {
                lastEvaluatorErrorMsg = null
                break
              }
              lastEvaluatorErrorMsg = candidateQc.evaluatorErrorMessage || candidateQc.multimodalReview?.note || 'Falha técnica do avaliador de vídeo.'
            } catch (err) {
              lastEvaluatorErrorMsg = err instanceof Error ? err.message : String(err)
              logger.warn('ai_studio.performance_qc.failed_to_run', {
                sceneId: scene.sceneId,
                evalAttempt,
                error: lastEvaluatorErrorMsg,
              })
            }
            if (evalAttempt < maxEvaluatorAttempts) {
              await new Promise((r) => setTimeout(r, process.env.VITEST ? 5 : 1_500))
            }
          }

          // Falha técnica persistente do avaliador: preserva mídia em `pending`, NUNCA marca como reprovada nem regera na GPU!
          if (
            !qcResult ||
            qcResult.decision === 'evaluator_technical_error' ||
            qcResult.canonicalQcState === 'evaluator_technical_error'
          ) {
            const currentEvalErr = aiStudioRepository.getSceneAsset(genAsset.id)
            aiStudioRepository.updateSceneAssetReview({
              assetId: genAsset.id,
              approvalStatus: 'pending',
              qcReport: {
                ...((currentEvalErr?.qcReport as Record<string, unknown> | null) ?? {}),
                performanceQc: {
                  decision: 'evaluator_technical_error',
                  canonicalQcState: 'evaluator_technical_error',
                  evaluatorError: true,
                  evaluatorErrorMessage: lastEvaluatorErrorMsg ?? 'Falha técnica do avaliador de vídeo.',
                  approvalSource: null,
                  failingCodes: [],
                  notEvaluatedCriteria: qcResult?.notEvaluatedCriteria ?? [],
                  evaluatedCriteria: qcResult?.evaluatedCriteria ?? [],
                  multimodalReview: qcResult?.multimodalReview ?? {
                    ran: false,
                    inspector: null,
                    instrumentPerformance: null,
                    note: lastEvaluatorErrorMsg ?? 'Falha técnica do avaliador.',
                  },
                  limitations: qcResult?.limitations ?? [],
                  regenerationIndex: regen,
                  qcRuleVersion: PERFORMANCE_QC_RULE_VERSION,
                },
              },
            })
            break
          }

          const approved = isPerformanceQcApproved(qcResult.decision)
          const current = aiStudioRepository.getSceneAsset(genAsset.id)
          aiStudioRepository.updateSceneAssetReview({
            assetId: genAsset.id,
            approvalStatus: approved ? (input.autonomousApproval ? 'approved' : 'pending') : 'rejected',
            qcReport: {
              ...((current?.qcReport as Record<string, unknown> | null) ?? {}),
              performanceQc: {
                decision: qcResult.decision,
                canonicalQcState: qcResult.canonicalQcState ?? (approved ? 'approved' : 'rejected'),
                ...(qcResult.inconclusiveReason ? { inconclusiveReason: qcResult.inconclusiveReason } : {}),
                approvalSource:
                  approved && input.autonomousApproval
                    ? qcResult.decision === 'approved_technical_and_visual'
                      ? 'autonomous_technical_and_visual_qc'
                      : 'autonomous_technical_qc'
                    : null,
                failingCodes: qcResult.failingCodes,
                notEvaluatedCriteria: qcResult.notEvaluatedCriteria,
                evaluatedCriteria: qcResult.evaluatedCriteria,
                multimodalReview: qcResult.multimodalReview,
                subjectiveAiAssessment: qcResult.report.subjectiveAiAssessment,
                limitations: qcResult.limitations,
                overallGateStatus: qcResult.report.overallGateStatus,
                automatedMetrics: qcResult.report.automatedMetrics,
                regenerationIndex: regen,
                ...(lastRecoveryStrategyId
                  ? {
                      videoRecoveryStrategyId: lastRecoveryStrategyId,
                      videoRecoveryChanges: lastRecoveryChanges,
                    }
                  : {}),
                qcRuleVersion: PERFORMANCE_QC_RULE_VERSION,
              },
            },
          })
          // Lipsync: avaliado à parte (fila local), só em performance vocal com vídeo tecnicamente íntegro.
          if ((scene.qc.sceneKind ?? 'vocal') === 'vocal' && qcResult.decision !== 'rejected_technical') {
            const enqueueLipSync =
              input.lipSyncQcEnqueue !== undefined ? input.lipSyncQcEnqueue : process.env.VITEST ? null : enqueueLipSyncQc
            enqueueLipSync?.({
              projectId: input.projectId,
              runId: input.runId,
              sceneId: scene.sceneId,
              sceneNumber: scene.sceneNumber,
              assetId: genAsset.id,
              assetVersion: current?.version ?? 0,
              videoPath: genAsset.localPath,
              referenceAudioPath: scene.audioPath,
              referenceAudioOffsetSec: 0,
              videoModel: profile.selection.preset,
            })
          }
          if (approved || regen >= maxRegen) {
            if (!approved) {
              // Avalia se a persistência das falhas indica problema na imagem de origem (Seção 6)
              const multimodalObs: string[] = []
              const subj = qcResult.report?.subjectiveAiAssessment
              if (subj) {
                for (const key of ['tattooStability', 'architecturalContinuity', 'temporalIdentityDrift', 'facialIdentityStartMidEnd'] as const) {
                  if (subj[key]?.observation) multimodalObs.push(subj[key].observation)
                }
              }
              const priorRejectedCount = aiStudioRepository
                .listSceneAssetsByRun(input.runId, input.ownerUserId)
                .filter((a) => a.sceneNumber === scene.sceneNumber && a.assetRole === 'lipsync_video' && a.approvalStatus === 'rejected')
                .length
              const postLimitPlan = planIntelligentVideoRecovery({
                sceneId: scene.sceneId,
                sceneNumber: scene.sceneNumber,
                currentPrompt: activePromptForScene,
                failingCodes: qcResult.failingCodes,
                multimodalObservations: multimodalObs,
                triedVideoStrategyIds: triedVideoStrategies,
                priorRejectedVideoCount: priorRejectedCount,
              })
              if (postLimitPlan.requiresSourceFrameCorrection) {
                needsSourceFrameCorrection = true
              }
            }
            break
          }
          const sessNow = activeSession as ActiveLipsyncGpuSession | null
          if (!sessNow?.comfyUrl || controls.isPaused() || controls.isCancelled()) break

          // Recuperação inteligente de vídeo (Seção 6): desenvolve estratégia distinta ajustando o prompt LTX
          // conforme o diagnóstico real do QC (jamais repete cegamente o mesmo movimento que causou deriva/tatuagem).
          const multimodalObs: string[] = []
          const subj = qcResult.report?.subjectiveAiAssessment
          if (subj) {
            for (const key of ['tattooStability', 'architecturalContinuity', 'temporalIdentityDrift', 'facialIdentityStartMidEnd'] as const) {
              if (subj[key]?.observation) multimodalObs.push(subj[key].observation)
            }
          }
          const priorRejectedCount = aiStudioRepository
            .listSceneAssetsByRun(input.runId, input.ownerUserId)
            .filter((a) => a.sceneNumber === scene.sceneNumber && a.assetRole === 'lipsync_video' && a.approvalStatus === 'rejected')
            .length
          const recoveryPlan = planIntelligentVideoRecovery({
            sceneId: scene.sceneId,
            sceneNumber: scene.sceneNumber,
            currentPrompt: activePromptForScene,
            failingCodes: qcResult.failingCodes,
            multimodalObservations: multimodalObs,
            triedVideoStrategyIds: triedVideoStrategies,
            priorRejectedVideoCount: priorRejectedCount,
          })
          if (recoveryPlan.requiresSourceFrameCorrection) {
            needsSourceFrameCorrection = true
            break
          }
          if (recoveryPlan.adjustedPrompt) {
            activePromptForScene = recoveryPlan.adjustedPrompt
            triedVideoStrategies.push(recoveryPlan.strategyId)
            lastRecoveryStrategyId = recoveryPlan.strategyId
            lastRecoveryChanges = recoveryPlan.changesApplied
          }

          const granted = await controls.reacquireGenerationSlot()
          if (!granted) break
          controls.onPhaseChange('preparing', {
            stageLabel: `Recuperando vídeo ${scene.sceneId} (${recoveryPlan.strategyLabel} · ${regen + 1}/${maxRegen})`,
            progressPercent: null,
          })
          res = await generateScene(`${scene.requestId}-qc${regen + 1}`, activePromptForScene)
        }

        if (
          res.status === 'ok' &&
          qcResult &&
          qcResult.decision !== 'evaluator_technical_error' &&
          qcResult.canonicalQcState !== 'evaluator_technical_error' &&
          !isPerformanceQcApproved(qcResult.decision)
        ) {
          const qcKindLabel = qcResult.decision === 'rejected_visual' ? 'QC visual' : 'QC técnico'
          res = {
            ...res,
            status: 'retryable_error',
            error: {
              code: needsSourceFrameCorrection
                ? 'PERFORMANCE_QC_NEEDS_SOURCE_FRAME_CORRECTION'
                : 'PERFORMANCE_QC_REJECTED',
              message: `${qcKindLabel} reprovou ${scene.sceneId} após ${maxRegen + 1} geração(ões): ${qcResult.failingCodes.join(', ')}`,
            },
          }
        }

        const sessAfterScene = activeSession as ActiveLipsyncGpuSession | null
        if (sessAfterScene?.createdTempPodId) {
          this.tempPodRegistry.heartbeat(sessAfterScene.createdTempPodId, scene.requestId)
        }
        const dataObj = (res.data ?? {}) as { asset?: { id?: string; localPath?: string } }
        const confirmedUsd = res.cost?.confirmedUsd ?? 0
        totalEstimatedUsd = Number((totalEstimatedUsd + (confirmedUsd ?? 0)).toFixed(4))

        return {
          status: res.status,
          assetId: dataObj.asset?.id ?? null,
          localPath: dataObj.asset?.localPath ?? null,
          confirmedUsd,
          errorCode: res.error?.code ?? null,
          errorMessage: res.error?.message ?? null,
        }
      },
    })

    input.onDispatcherCreated?.(dispatcher)

    let dispatchRes: Awaited<ReturnType<typeof dispatcher.run>>
    try {
      dispatchRes = await dispatcher.run()
    } finally {
      const sess = activeSession as ActiveLipsyncGpuSession | null
      const isPausedStop = Boolean(input.isPaused?.())
      const isCancelledStop = Boolean(input.isCancelled?.() || input.abortSignal?.aborted)
      const isUserStop = isPausedStop || isCancelledStop
      const keepAliveForNextProject = Boolean(
        !isUserStop && !hadRenderStall && sess?.comfyUrl && input.shouldKeepSessionAlive?.(sess) === true,
      )
      if (keepAliveForNextProject && sess) {
        retainedSession = sess
        this.releasePodOwnership(sess.selectedPod?.id ?? sess.createdTempPodId, input.runId)
        this.bindingStore.markTerminated(input.runId, {
          finalState: 'completed',
          detail: 'Produção concluída; Pod mantido vivo para reaproveitamento imediato por outra produção.',
        })
        this.telemetryStore.removeRunEnvironment(
          input.runId,
          'Produção concluída; Pod transferido para outra produção aguardando GPU.',
        )
      } else if (!isUserStop && !hadRenderStall && sess && this.tryHandoffSessionToWaitingRun(sess)) {
        this.bindingStore.markTerminated(input.runId, {
          finalState: 'completed',
          detail: 'Produção concluída; Pod reaproveitado imediatamente por outra produção em espera de GPU.',
        })
        this.telemetryStore.removeRunEnvironment(
          input.runId,
          'Produção concluída; Pod transferido para outra produção aguardando GPU.',
        )
      } else if (sess) {
        const teardown = await this.teardownRetainedSession(sess, {
          reason: `lipsync_batch_${input.batchRequestId}_finished`,
          terminateTemporaryPod: input.terminateTemporaryPodOnFinish !== false,
        })
        stopReport = teardown.stopReport
        tempPodCleanup = teardown.tempPodCleanup
        runpodBillingSnapshot = teardown.runpodBillingSnapshot
        this.bindingStore.markTerminated(input.runId, {
          finalState: isCancelledStop ? 'terminated' : isPausedStop ? 'paused' : 'completed',
          detail: isCancelledStop
            ? 'Produção cancelada/finalizada pelo usuário; Pod temporário encerrado com segurança.'
            : isPausedStop
              ? 'Produção pausada pelo usuário; Pod temporário encerrado com segurança.'
              : 'Produção concluída e Pod temporário encerrado com segurança.',
        })
      } else {
        this.bindingStore.markTerminated(input.runId, {
          finalState: isCancelledStop ? 'terminated' : isPausedStop ? 'paused' : 'terminated',
          detail: isCancelledStop
            ? 'Produção cancelada/finalizada pelo usuário.'
            : isPausedStop
              ? 'Produção pausada pelo usuário.'
              : 'Lote encerrado sem Pod ativo.',
        })
        this.telemetryStore.removeRunEnvironment(input.runId)
      }
    }

    const finalBatch = dispatchRes.batch
    const sceneResults: ComfyLipsyncBatchResult['sceneResults'] = []
    let completedCount = 0
    let failedCount = 0
    let skippedCount = 0

    for (const num of finalBatch.orderedSceneNumbers) {
      const item = finalBatch.items[String(num)]
      if (!item) continue
      const out = dispatchRes.outcomesBySceneNumber.get(num)
      if (item.state === 'completed') {
        completedCount += 1
        sceneResults.push({
          sceneNumber: item.sceneNumber,
          sceneId: item.sceneId,
          requestId: item.requestId,
          status: 'ok',
          assetId: item.assetId ?? out?.assetId ?? undefined,
          localPath: item.localPath ?? out?.localPath ?? undefined,
          confirmedUsd: out?.confirmedUsd ?? 0,
        })
      } else if (item.state === 'paused' || item.state === 'cancelled' || out?.status === 'skipped') {
        skippedCount += 1
        sceneResults.push({
          sceneNumber: item.sceneNumber,
          sceneId: item.sceneId,
          requestId: item.requestId,
          status: 'skipped',
          confirmedUsd: out?.confirmedUsd ?? 0,
          errorCode: item.errorCode ?? out?.errorCode ?? (item.state === 'paused' ? 'BATCH_PAUSED' : 'BATCH_CANCELLED'),
          errorMessage: item.errorMessage ?? out?.errorMessage ?? item.stageLabel,
        })
      } else {
        failedCount += 1
        const mappedStatus: ToolResultEnvelope['status'] =
          out?.status === 'needs_approval' ||
          out?.status === 'conflict' ||
          out?.status === 'fatal_error' ||
          out?.status === 'retryable_error'
            ? out.status
            : 'retryable_error'
        sceneResults.push({
          sceneNumber: item.sceneNumber,
          sceneId: item.sceneId,
          requestId: item.requestId,
          status: mappedStatus,
          confirmedUsd: out?.confirmedUsd ?? 0,
          errorCode: item.errorCode ?? out?.errorCode ?? 'COMFY_SCENE_FAILED',
          errorMessage: item.errorMessage ?? out?.errorMessage ?? 'Falha na cena ComfyUI.',
        })
      }
    }

    const finalSess = activeSession as ActiveLipsyncGpuSession | null
    const finalStatus: ComfyLipsyncBatchResult['status'] =
      finalBatch.status === 'paused'
        ? 'paused'
        : finalBatch.status === 'cancelled'
          ? 'cancelled'
          : completedCount === finalBatch.totalCount
            ? 'ok'
            : completedCount > 0
              ? 'partial_error'
              : sceneResults.some(
                    (r) =>
                      r.status === 'needs_approval' ||
                      r.errorCode?.startsWith('BUDGET_') ||
                      r.errorCode?.startsWith('AUTHORIZATION_'),
                  )
                ? 'needs_approval'
                : 'fatal_error'

    return {
      status: finalStatus,
      batchRequestId: input.batchRequestId,
      workflowProfileId: profile.profileId,
      totalRequested: finalBatch.totalCount,
      completedCount,
      failedCount,
      skippedCount,
      reusedSingleGpuSession: (completedCount > 1 || Boolean(input.initialSession)) && Boolean(finalSess?.comfyUrl),
      podId: finalSess?.selectedPod?.id ?? null,
      podName: finalSess?.selectedPod?.name ?? null,
      gpuType: finalSess?.selectedPod?.gpuType ?? null,
      stopVerified: stopReport?.stopVerified ?? null,
      tempPodTerminated: tempPodCleanup?.verified ?? null,
      totalEstimatedUsd,
      sceneResults,
      stopReport,
      tempPodCleanup,
      runpodBillingSnapshot,
      retainedSession,
      sceneBatch: finalBatch,
      peakConcurrentGenerations: dispatchRes.peakConcurrentGenerations,
      peakConcurrentImporting: dispatchRes.peakConcurrentImporting,
    }
  }

  /**
   * Encerra com segurança uma sessão GPU retida (stop via watchdog + terminate verificado apenas para
   * Pods temporários `atlas-pilot-temp-*` de propriedade comprovada; Pods manuais nunca são terminados).
   */
  async teardownRetainedSession(
    sess: ActiveLipsyncGpuSession,
    opts: { reason: string; terminateTemporaryPod?: boolean; preserveRunEnvironment?: boolean },
  ): Promise<{
    stopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null
    tempPodCleanup: ComfyLipsyncBatchResult['tempPodCleanup']
    runpodBillingSnapshot: RunpodPodBillingResponse | null
  }> {
    const watchdog = this.deps.watchdog ?? defaultRunpodPilotWatchdog
    let stopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null = null
    let tempPodCleanup: ComfyLipsyncBatchResult['tempPodCleanup'] = null
    let runpodBillingSnapshot: RunpodPodBillingResponse | null = null

    if (sess.borrowedFromActiveAtlasPod) {
      if (sess.selectedPod?.id) {
        this.releasePodOwnership(sess.selectedPod.id, sess.ownerRunId)
      }
      if (sess.ownerRunId) {
        this.activeSessionByRunId.delete(sess.ownerRunId)
        if (!opts.preserveRunEnvironment) {
          this.telemetryStore.removeRunEnvironment(sess.ownerRunId)
        }
      }
      return { stopReport: null, tempPodCleanup: null, runpodBillingSnapshot: null }
    }

    if (sess.selectedPod?.id) {
      this.terminatedPodIds.add(sess.selectedPod.id)
      this.activeManagedSessions.delete(sess.selectedPod.id)
      this.activePodUsageCountByPodId.delete(sess.selectedPod.id)
      this.releasePodOwnership(sess.selectedPod.id, sess.ownerRunId)
    }
    if (sess.startedPodId) {
      this.terminatedPodIds.add(sess.startedPodId)
      this.activeManagedSessions.delete(sess.startedPodId)
      this.releasePodOwnership(sess.startedPodId, sess.ownerRunId)
      stopReport = await watchdog.stopPilotPod(sess.startedPodId, opts.reason).catch(() => null)
    }
    if (
      sess.createdTempPodId &&
      sess.createdTempPodName &&
      isTemporaryPilotPodName(sess.createdTempPodName) &&
      opts.terminateTemporaryPod !== false &&
      sess.runpodClient
    ) {
      const podId = sess.createdTempPodId
      this.terminatedPodIds.add(podId)
      const podName = sess.createdTempPodName
      this.activeManagedSessions.delete(podId)
      this.releasePodOwnership(podId, sess.ownerRunId)
      if (sess.globalVolumeId || sess.storageMode === 'global_volume') {
        await awaitGlobalVolumeWriteBack({ client: sess.runpodClient, podId, runId: sess.ownerRunId }).catch(() => null)
      }
      try {
        const verified = await terminateRunpodVerified(sess.runpodClient, podId)
        tempPodCleanup = {
          podId,
          podName,
          terminated: verified,
          verified,
          detail: verified
            ? `Pod temporário ${podName} (${podId}) excluído e confirmado (${opts.reason}).`
            : `Exclusão do Pod temporário ${podName} (${podId}) solicitada (${opts.reason}).`,
        }
        this.tempPodRegistry.markFinished(podId, { verified, detail: tempPodCleanup.detail })
      } catch (err) {
        tempPodCleanup = {
          podId,
          podName,
          terminated: false,
          verified: false,
          detail: `Falha ao excluir Pod temporário ${podId}: ${err instanceof Error ? err.message : String(err)}`,
        }
        this.tempPodRegistry.markFinished(podId, { verified: false, detail: tempPodCleanup.detail })
      }
    }
    if (sess.runpodClient && typeof sess.runpodClient.listPodBilling === 'function') {
      runpodBillingSnapshot = await sess.runpodClient
        .listPodBilling({ lastN: 24, bucketSize: 'hour' })
        .catch(() => null)
    }
    if (sess.ownerRunId) {
      this.activeSessionByRunId.delete(sess.ownerRunId)
      if (!opts.preserveRunEnvironment) {
        this.telemetryStore.removeRunEnvironment(sess.ownerRunId, 'Sessão RunPod encerrada com segurança.')
      }
    } else if (this.activeManagedSessions.size === 0 && !opts.preserveRunEnvironment) {
      this.telemetryStore.updateLiveState({
        source: 'idle',
        preparationPhase: 'idle',
        preparationMessage: 'Sessão RunPod encerrada com segurança.',
        downloadProgress: null,
        activeRunId: null,
        activeProjectName: null,
      })
    }
    return { stopReport, tempPodCleanup, runpodBillingSnapshot }
  }
}

export const defaultComfyLipsyncService = new ComfyLipsyncExecutionService()
