/**
 * Seleção inteligente e provisionamento automático de GPUs do RunPod para o Atlas Studio.
 *
 * Regras absolutas:
 * - Teto absoluto inegociável: US$ 1,11/h por Pod (nunca ultrapassar; preço não confirmado = não contratar).
 * - Sem lista fixa de GPUs: qualquer GPU NVIDIA tecnicamente elegível (inclusive modelos novos) pode ser
 *   avaliada; placas ainda não validadas passam por validação técnica antes de aprovação plena.
 * - Ordem estrita de prioridades:
 *     1. Reaproveitamento de Pod gerenciado pelo Atlas ativo, compatível e dentro do limite de preço.
 *     2. Quando Network Volume persistente está explicitamente ativado (`useNetworkVolume: true`), GPU elegível
 *        no datacenter do volume compatível com LTX-2.3 (jamais usar `AtlasStudio-LTX25` sem autorização explícita
 *        e jamais modificar/excluir volumes).
 *     3. Modo padrão sem Network Volume (`useNetworkVolume: false`) ou fallback imediato em outros datacenters:
 *        busca em todos os datacenters (Secure + Community Cloud) com disco local temporário calculado.
 *        A modelagem de Global Volume permanece apenas para compatibilidade legada explícita.
 * - Classificação inteligente baseada em especificações factuais de hardware + métricas reais gravadas pelo Atlas
 *   (sem inventar benchmarks).
 * - Preserva integralmente os presets `LTX-2.3 HQ-A` (estritamente ≥ 48 GB VRAM + FP8 nativo — nunca 32 GB ou Ampere
 *   sem FP8) e `LTX-2.3 Original` (mín. 24 GB VRAM), jamais reduzindo qualidade automaticamente para caber em GPU inferior.
 */

import type {
  RunpodGlobalVolumeSummary,
  RunpodGpuCatalogEntry,
  RunpodNetworkVolumeSummary,
  RunpodPodSummary,
} from './runpod'
import type { LtxPresetRuntimeId, LtxVerifiedModelAsset } from './aiStudio/ltx23Provisioning'
import { assessLtxPodCompatibility } from './runpodLtxCompat'

/** Teto máximo absoluto permitido pelo Atlas Studio por Pod (US$/hora). Jamais exceder. */
export const RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR = 1.11
/** A GPU de um lote LipSync automático nunca vira candidato de conexão global. */
export function isDedicatedLipsyncPodName(name: string | null | undefined) {
  return String(name ?? '').toLowerCase().startsWith('atlas-lipsync-auto-')
}
export const RUNPOD_MIN_CONFIGURABLE_USD_PER_HOUR = 0.1

export const RUNPOD_SELECTION_STRATEGIES = [
  'balanced_performance',
  'performance_first',
  'cost_efficiency',
] as const

export type RunpodSelectionStrategy = (typeof RUNPOD_SELECTION_STRATEGIES)[number]

export const DEFAULT_RUNPOD_SELECTION_STRATEGY: RunpodSelectionStrategy = 'balanced_performance'

export const RUNPOD_SELECTION_STRATEGY_LABELS: Record<RunpodSelectionStrategy, string> = {
  balanced_performance: 'Inteligente — Desempenho + Custo-benefício (prefere ≥ 48 GB)',
  performance_first: 'Máximo desempenho dentro do limite (≤ US$ 1,11/h)',
  cost_efficiency: 'Melhor custo por cena concluída (descarta GPUs lentas)',
}

export type GpuValidationStatus =
  | 'validated'
  | 'unvalidated'
  | 'degraded'
  | 'rejected_incompatible'

export type GpuArchitectureFamily =
  | 'blackwell'
  | 'hopper'
  | 'ada'
  | 'ampere'
  | 'turing'
  | 'volta'
  | 'pascal'
  | 'legacy'
  | 'unknown'

export type GpuComputeTier = 'flagship' | 'high' | 'mid' | 'low' | 'inadequate' | 'unknown'

/** Especificações factuais de hardware (datasheets NVIDIA — jamais benchmarks inventados). */
export type GpuHardwareSpec = {
  vendor: 'nvidia' | 'amd' | 'intel' | 'unknown'
  architecture: GpuArchitectureFamily
  computeCapability: number | null
  vramGb: number | null
  memoryBandwidthGbSec: number | null
  supportsFp8Native: boolean | null
  supportsBf16Native: boolean | null
  computeTier: GpuComputeTier
  knownInadequateForLtx: boolean
  isNewOrUnknownModel: boolean
  /**
   * Exceção explícita autorizada pelo estúdio para LTX-2.3 HQ-A em 32 GB:
   * verdadeira EXCLUSIVAMENTE para `RTX PRO 4500 Blackwell Server Edition` (`RTX PRO 4500 SE`).
   * A versão workstation sem `SE` (`NVIDIA RTX PRO 4500 Blackwell`) permanece bloqueada para HQ-A.
   */
  hqAAuthorized32GbException?: boolean
  hardwareSummary: string
}

/** Métricas reais agregadas pelo Atlas a partir de execuções concluídas/validadas em banco local. */
export type GpuTelemetrySummary = {
  gpuId: string
  workflowPreset: LtxPresetRuntimeId
  sampleCount: number
  successCount: number
  failureCount: number
  oomCount: number
  compatFailureCount: number
  successRate: number | null
  avgRenderSecPerScene: number | null
  avgProvisioningSecWithStorage: number | null
  avgProvisioningSecWithoutStorage: number | null
  avgRealCostPerSceneUsd: number | null
  avgPeakVramGb: number | null
  validationStatus: GpuValidationStatus
  lastValidatedAt: string | null
  lastDriverVersion: string | null
  lastCudaVersion: string | null
  lastComfyVersion: string | null
}

export type RunpodDatacenterGpuAvailability = {
  id: string
  name?: string | null
  availability: string | null
}

export type RunpodDatacenterCatalogEntry = {
  id: string
  name?: string | null
  region?: string | null
  networkVolumeTypes?: string[] | null
  globalNetwork?: boolean | null
  gpuAvailability?: RunpodDatacenterGpuAvailability[] | null
}

export type RunpodStorageCandidate = {
  volumeId: string
  volumeName: string
  sizeGb: number | null
  dataCenterId: string | null
  compatible: boolean
  isPreferredNameMatch: boolean
  isLegacyLtx25: boolean
  compatibilityReason: string
}

export type RunpodGlobalVolumeCandidate = {
  volumeId: string
  volumeName: string
  mountPath: string
  compatible: boolean
  isPreferredNameMatch: boolean
  isLegacyLtx25: boolean
  compatibilityReason: string
}

export type GpuCandidateScoreBreakdown = {
  computePerformance: number
  vramHeadroom: number
  memoryBandwidth: number
  workflowCompatibility: number
  provisioningSpeed: number
  modelDownloadImpact: number
  historicalPerformance: number
  costBenefit: number
  availabilityBonus: number
  total: number
}

export type RunpodSelectionPriorityTier = 1 | 2 | 3

export type RunpodSelectionMode =
  | 'reuse_active_pod'
  | 'provision_with_storage'
  | 'provision_other_datacenter'

export type RunpodSessionCostBreakdown = {
  /** Custo estimado de boot + download de modelos (US$). */
  prepAndDownloadUsd: number
  /** Custo estimado de renderização das cenas (US$). Null se não há estimativa confiável. */
  renderUsd: number | null
  /** Custo estimado de armazenamento (proporcional à sessão ou informativo do volume). */
  storageUsd: number
  /** Total estimado da sessão (US$). Null se renderUsd não pode ser estimado. */
  totalUsd: number | null
  /** Indica se a estimativa de render usou histórico real do Atlas ou média conservadora de tempo. */
  basis: 'atlas_real_history' | 'workflow_time_estimate_no_gpu_benchmark'
}

export type RunpodSelectionDecisionCandidate = {
  priorityTier: RunpodSelectionPriorityTier
  mode: RunpodSelectionMode
  gpuId: string
  gpuDisplayName: string
  vramGb: number | null
  dataCenterId: string | null
  cloud: 'SECURE' | 'COMMUNITY'
  confirmedHourlyPriceUsd: number
  priceSource: 'pod_live' | 'catalog_secure' | 'catalog_community'
  availability: string
  podId: string | null
  podName: string | null
  podStatus: string | null
  podComfyUrl: string | null
  networkVolumeId: string | null
  networkVolumeName: string | null
  networkVolumeSizeGb: number | null
  globalVolumeId?: string | null
  globalVolumeName?: string | null
  globalVolumeMountPath?: string | null
  needsModelDownload: boolean
  requiredDiskGb: number
  estimatedProvisioningSec: number
  /** Custo real por cena concluída, preenchido SOMENTE quando há histórico real do Atlas (nunca inventado). */
  measuredCostPerSceneUsd: number | null
  estimatedSessionCost: RunpodSessionCostBreakdown
  hardware: GpuHardwareSpec
  validationStatus: GpuValidationStatus
  requiresTechnicalValidation: boolean
  telemetry: GpuTelemetrySummary | null
  score: number
  scoreBreakdown: GpuCandidateScoreBreakdown
  selectionReasons: string[]
  summaryReason: string
}

export type RunpodDiscardReasonCode =
  | 'OVER_MAX_PRICE'
  | 'UNCONFIRMED_PRICE'
  | 'INSUFFICIENT_VRAM'
  | 'INCOMPATIBLE_ARCHITECTURE'
  | 'INADEQUATE_PERFORMANCE'
  | 'UNAVAILABLE'
  | 'REJECTED_BY_TELEMETRY'
  | 'NOT_ATLAS_MANAGED'
  | 'POD_NOT_ACTIVE_OR_UNSTARTABLE'
  | 'POD_BUSY_ANOTHER_PRODUCTION'
  | 'WORKFLOW_INCOMPATIBLE'
  | 'DISALLOWED_BY_EXPLICIT_FILTER'

export type RunpodDiscardedCandidate = {
  targetType: 'pod' | 'gpu'
  gpuId: string
  displayName: string
  dataCenterId: string | null
  podId: string | null
  vramGb: number | null
  priceUsd: number | null
  reasonCode: RunpodDiscardReasonCode
  reason: string
}

export type RunpodStorageUsageSnapshot = {
  mountPath: string
  totalBytes: number
  usedBytes: number
  freeBytes: number
  percentUsed: number
  source: 'volume_quota_du' | 'df_partition'
}

export type RunpodSelectionPlan = {
  evaluatedAt: string
  workflowPreset: LtxPresetRuntimeId
  minVramGb: number
  effectiveMaxUsdPerHour: number
  absoluteMaxUsdPerHour: number
  strategy: RunpodSelectionStrategy
  useNetworkVolume: boolean
  preferredStorageName: string
  compatibleStorage: RunpodStorageCandidate | null
  allVolumes: RunpodStorageCandidate[]
  useGlobalVolume?: boolean
  preferredGlobalVolumeName?: string
  compatibleGlobalVolume?: RunpodGlobalVolumeCandidate | null
  allGlobalVolumes?: RunpodGlobalVolumeCandidate[]
  /** Motivo factual quando o Network Volume persistente não pôde ser usado na seleção (ex.: sem GPU elegível no DC do volume). */
  storageFallbackReason: string | null
  selected: RunpodSelectionDecisionCandidate | null
  candidates: RunpodSelectionDecisionCandidate[]
  discarded: RunpodDiscardedCandidate[]
  priorityNotes: string[]
}

export type RunpodModelDownloadFileProgress = {
  id: string
  filename: string
  folder: string
  status: 'reused' | 'pending' | 'downloading' | 'verifying' | 'verified' | 'failed'
  expectedBytes: number
  downloadedBytes: number
  percent: number
}

export type RunpodDownloadProgressSnapshot = {
  active: boolean
  totalFiles: number
  completedFiles: number
  reusedFiles: number
  downloadedBytes: number
  totalBytes: number
  percent: number
  speedBytesPerSec: number | null
  etaSeconds: number | null
  /** True quando não há novos bytes há tempo suficiente para tornar o ETA anterior inválido (ex.: verificando integridade ou aguardando rede). */
  stalled?: boolean
  currentFile: string | null
  files: RunpodModelDownloadFileProgress[]
}

export type RunpodPreparationPhase =
  | 'idle'
  | 'evaluating_catalog'
  | 'waiting_gpu_availability'
  | 'revalidating_price'
  | 'provisioning_pod'
  | 'validating_environment'
  | 'installing_dependencies'
  | 'downloading_models'
  | 'ready'
  | 'rendering'
  | 'error'

export type RunpodActiveGpuEnvironment = {
  runId: string
  projectId: string
  projectName: string
  batchId: string | null
  podId: string | null
  podName: string | null
  gpuId: string | null
  gpuDisplayName: string | null
  vramGb: number | null
  architecture: GpuArchitectureFamily
  validationStatus: GpuValidationStatus
  dataCenterId: string | null
  storageMode: 'reuse_active_pod' | 'network_volume' | 'global_volume' | 'ephemeral_other_dc' | 'none'
  storageId: string | null
  storageName: string | null
  storageCapacityGb?: number | null
  storageUsage?: RunpodStorageUsageSnapshot | null
  storageSummary: string | null
  storageFallbackReason?: string | null
  presentModels?: string[]
  missingModels?: string[]
  hourlyPriceUsd: number | null
  accruedCostUsd?: number | null
  priceConfirmed: boolean
  comfyEndpoint: string | null
  workflowPreset: LtxPresetRuntimeId
  preparationPhase: RunpodPreparationPhase
  preparationMessage: string
  waitingRetryAttempt: number
  nextRetryAtIso: string | null
  downloadProgress: RunpodDownloadProgressSnapshot | null
  renderingScenesCount: number
  queuedScenesCount: number
  importingScenesCount: number
  completedScenesCount: number
  totalScenesCount: number
  recovering: boolean
  error: string | null
  startedAt: string
  updatedAt: string
}

export type RunpodGpuSelectionLiveState = {
  updatedAt: string
  source: 'idle' | 'read_only_preview' | 'active_execution'
  maxUsdPerHour: number
  absoluteMaxUsdPerHour: number
  strategy: RunpodSelectionStrategy
  useNetworkVolume: boolean
  preferredStorageName: string
  useGlobalVolume?: boolean
  preferredGlobalVolumeName?: string
  workflowPreset: LtxPresetRuntimeId
  minVramGb: number
  selectedGpu: {
    gpuId: string
    displayName: string
    vramGb: number | null
    architecture: GpuArchitectureFamily
    validationStatus: GpuValidationStatus
    podId: string | null
    podName: string | null
  } | null
  dataCenterId: string | null
  storageMode: 'reuse_active_pod' | 'network_volume' | 'global_volume' | 'ephemeral_other_dc' | 'none'
  storageId?: string | null
  storageName?: string | null
  storageCapacityGb?: number | null
  storageUsage?: RunpodStorageUsageSnapshot | null
  storageSummary: string | null
  storageFallbackReason?: string | null
  presentModels?: string[]
  missingModels?: string[]
  realHourlyPriceUsd: number | null
  accruedCostUsd?: number | null
  priceConfirmed: boolean
  selectionPriorityTier: RunpodSelectionPriorityTier | null
  selectionReason: string | null
  selectionReasons: string[]
  preparationPhase: RunpodPreparationPhase
  preparationMessage: string
  waitingRetryAttempt: number
  nextRetryAtIso: string | null
  downloadProgress: RunpodDownloadProgressSnapshot | null
  estimatedSessionCost: RunpodSessionCostBreakdown | null
  activeRunId: string | null
  activeProjectName: string | null
  eligibleCandidatesCount: number
  discardedCandidatesCount: number
  discardedHighlights: string[]
  error: string | null
  /** Ambientes GPU ativos simultâneos (1 por produção elegível; sem limite artificial). */
  activeEnvironments?: RunpodActiveGpuEnvironment[]
  /** Quantidade de ambientes/GPUs ativos ou em preparação simultâneos. */
  activeGpuCount?: number
  /** Soma informativa do custo horário dos Pods ativos (cada Pod respeita individualmente <= US$ 1,11/h). */
  aggregateHourlyCostUsd?: number
  /** Soma do custo real/estimado acumulado das sessões GPU ativas (US$). */
  aggregateAccruedCostUsd?: number
}

export type PodDiskPlan = {
  modelsBytes: number
  modelsGib: number
  comfyAndDepsGib: number
  renderWorkspaceGib: number
  safetyMarginGib: number
  containerDiskGb: number
  workspaceVolumeGb: number
  totalRecommendedGb: number
}

/** Garante que o limite configurado jamais ultrapasse US$ 1,11/h e seja positivo. */
export function clampRunpodMaxUsdPerHour(value: number | null | undefined): number {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR
  const clamped = Math.min(RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR, Math.max(RUNPOD_MIN_CONFIGURABLE_USD_PER_HOUR, num))
  return Number(clamped.toFixed(2))
}

export function normalizeRunpodSelectionStrategy(raw: unknown): RunpodSelectionStrategy {
  if (raw === 'balanced_performance' || raw === 'performance_first' || raw === 'cost_efficiency') {
    return raw
  }
  return DEFAULT_RUNPOD_SELECTION_STRATEGY
}

/** Presets de alta exigência de VRAM (≥ 48 GB + FP8 nativo). */
export function isHighVramLtxPreset(preset: LtxPresetRuntimeId): boolean {
  return preset === 'ltx-2.3-hq-a' || preset === 'ltx-2.3-hq-b' || preset === 'ltx-2.3-hq-c'
}

/** Requisito mínimo de VRAM por preset LTX-2.3 (jamais rebaixado automaticamente). */
export function getWorkflowMinimumVramGb(preset: LtxPresetRuntimeId): number {
  return isHighVramLtxPreset(preset) ? 48 : 24
}

/**
 * Identifica exclusivamente a variante Server Edition (`RTX PRO 4500 SE` / `RTX PRO 4500 Blackwell Server Edition`),
 * autorizada para LTX-2.3 HQ-A (32 GB GDDR7 ECC · Blackwell FP8 nativo).
 * Retorna `false` para a versão sem `SE` (`NVIDIA RTX PRO 4500 Blackwell` workstation).
 */
export function isRtxPro4500ServerEdition(gpuNameOrId: string | null | undefined): boolean {
  const text = String(gpuNameOrId ?? '').trim()
  if (!text) return false
  return /rtx\s*pro\s*4500(?:\s*blackwell)?(?:\s*server\s*edition|\s*\bse\b)/i.test(text)
}

/** Requisito mínimo nominal de VRAM (GB) para um preset + hardware específico. */
export function getEffectiveWorkflowMinimumVramGb(
  preset: LtxPresetRuntimeId,
  hardware?: Pick<GpuHardwareSpec, 'hqAAuthorized32GbException'> | null,
): number {
  if (preset === 'ltx-2.3-hq-a' && hardware?.hqAAuthorized32GbException) {
    return 32
  }
  return getWorkflowMinimumVramGb(preset)
}

/**
 * Limiar mínimo de VRAM física (GiB) em runtime:
 * - 48 GB nominais (HQ-A) equivalem a ~44,39 GiB reais em L40S/L40 (ECC + GiB): 0.90 => 43,2 GiB
 *   (aceita L40S/L40/RTX 6000 Ada/PRO 5000; rejeita rigorosamente 40 GB ~39,5 GiB, 32 GB não-SE ~31,4 GiB e 24 GB ~23,6 GiB).
 * - Exceção autorizada `RTX PRO 4500 SE` (32 GB ECC): 32 * 0.93 => 29,76 GiB (aceita ~31,37 GiB reais).
 * - 24 GB nominais (Original): 0.93 => 22,32 GiB.
 */
export function getRuntimeMinimumVramGib(
  preset: LtxPresetRuntimeId,
  hardware?: Pick<GpuHardwareSpec, 'hqAAuthorized32GbException'> | null,
): number {
  const minVramGb = getEffectiveWorkflowMinimumVramGb(preset, hardware)
  return Number((minVramGb >= 48 ? minVramGb * 0.9 : minVramGb * 0.93).toFixed(2))
}

/** Identifica o volume legado `AtlasStudio-LTX25` (proibido para LTX-2.3 sem autorização explícita). */
export function isLegacyLtx25VolumeName(name: string | null | undefined): boolean {
  const clean = String(name ?? '').trim().toLowerCase()
  if (!clean) return false
  return /atlasstudio[-_\s]?ltx[-_.]?2[._]?5\b|\bltx[-_.]?2[._]?5\b/.test(clean)
}

/** Avalia se um RunPod Global Volume (elástico, independente de datacenter) é compatível com LTX-2.3. */
export function evaluateGlobalVolumeCompatibility(
  volume: RunpodGlobalVolumeSummary,
  options: {
    preferredGlobalVolumeName?: string | null
    explicitGlobalVolumeId?: string | null
    allowLegacyLtx25Volume?: boolean
    mountPath?: string | null
  } = {},
): RunpodGlobalVolumeCandidate {
  const volumeName = String(volume.name ?? '').trim() || volume.id
  const mountPath = String(options.mountPath ?? '/workspace-global').trim() || '/workspace-global'
  const preferredClean = String(options.preferredGlobalVolumeName ?? 'AtlasStudio-LTX23-Global')
    .trim()
    .toLowerCase()
  const nameLower = volumeName.toLowerCase()
  const isLegacy = isLegacyLtx25VolumeName(volumeName)
  const isExplicitId = Boolean(options.explicitGlobalVolumeId && volume.id === options.explicitGlobalVolumeId.trim())
  const isPreferredNameMatch = Boolean(preferredClean && nameLower === preferredClean)

  if (isLegacy && options.allowLegacyLtx25Volume !== true) {
    return {
      volumeId: volume.id,
      volumeName,
      mountPath,
      compatible: false,
      isPreferredNameMatch: false,
      isLegacyLtx25: true,
      compatibilityReason:
        'Global Volume legado AtlasStudio-LTX25 protegido — proibido para LTX-2.3 sem autorização explícita.',
    }
  }

  const looksLtx23Compatible =
    isExplicitId ||
    isPreferredNameMatch ||
    /ltx[-_.\s]?2[._]?3|atlasstudio[-_\s]?ltx23/i.test(volumeName)

  if (!looksLtx23Compatible) {
    return {
      volumeId: volume.id,
      volumeName,
      mountPath,
      compatible: false,
      isPreferredNameMatch: false,
      isLegacyLtx25: isLegacy,
      compatibilityReason:
        'Global Volume não identificado como compatível com LTX-2.3 (o Atlas não apropria volumes pessoais genéricos).',
    }
  }

  return {
    volumeId: volume.id,
    volumeName,
    mountPath,
    compatible: true,
    isPreferredNameMatch: isPreferredNameMatch || isExplicitId,
    isLegacyLtx25: isLegacy,
    compatibilityReason: `Global Volume compatível com LTX-2.3 (${volumeName} · montado em ${mountPath} em qualquer datacenter).`,
  }
}

/** Avalia se um Network Volume da conta RunPod é tecnicamente compatível com LTX-2.3. */
export function evaluateStorageVolumeCompatibility(
  volume: RunpodNetworkVolumeSummary,
  options: {
    preferredStorageName?: string | null
    explicitVolumeId?: string | null
    minSizeGb?: number
    allowLegacyLtx25Volume?: boolean
  } = {},
): RunpodStorageCandidate {
  const volumeName = String(volume.name ?? '').trim() || volume.id
  const minSizeGb = options.minSizeGb ?? 60
  const preferredClean = String(options.preferredStorageName ?? 'AtlasStudio-LTX23').trim().toLowerCase()
  const nameLower = volumeName.toLowerCase()
  const isLegacy = isLegacyLtx25VolumeName(volumeName)
  const isExplicitId = Boolean(options.explicitVolumeId && volume.id === options.explicitVolumeId.trim())
  const isPreferredNameMatch = Boolean(preferredClean && nameLower === preferredClean)

  if (isLegacy && options.allowLegacyLtx25Volume !== true) {
    return {
      volumeId: volume.id,
      volumeName,
      sizeGb: volume.sizeGb,
      dataCenterId: volume.dataCenterId,
      compatible: false,
      isPreferredNameMatch: false,
      isLegacyLtx25: true,
      compatibilityReason:
        'Volume legado AtlasStudio-LTX25 protegido — proibido para LTX-2.3 sem autorização explícita.',
    }
  }

  if (!volume.dataCenterId?.trim()) {
    return {
      volumeId: volume.id,
      volumeName,
      sizeGb: volume.sizeGb,
      dataCenterId: null,
      compatible: false,
      isPreferredNameMatch,
      isLegacyLtx25: isLegacy,
      compatibilityReason: 'Volume sem datacenter confirmado pela API do RunPod.',
    }
  }

  if (volume.sizeGb != null && volume.sizeGb < minSizeGb) {
    return {
      volumeId: volume.id,
      volumeName,
      sizeGb: volume.sizeGb,
      dataCenterId: volume.dataCenterId,
      compatible: false,
      isPreferredNameMatch,
      isLegacyLtx25: isLegacy,
      compatibilityReason: `Capacidade insuficiente (${volume.sizeGb} GB < mínimo ${minSizeGb} GB para os modelos LTX-2.3 + ComfyUI).`,
    }
  }

  const looksLtx23Compatible =
    isExplicitId ||
    isPreferredNameMatch ||
    /ltx[-_.\s]?2[._]?3|atlasstudio[-_\s]?ltx23/i.test(volumeName)

  if (!looksLtx23Compatible) {
    return {
      volumeId: volume.id,
      volumeName,
      sizeGb: volume.sizeGb,
      dataCenterId: volume.dataCenterId,
      compatible: false,
      isPreferredNameMatch: false,
      isLegacyLtx25: isLegacy,
      compatibilityReason:
        'Volume não identificado como compatível com LTX-2.3 (o Atlas não presume compatibilidade de volumes genéricos).',
    }
  }

  return {
    volumeId: volume.id,
    volumeName,
    sizeGb: volume.sizeGb,
    dataCenterId: volume.dataCenterId,
    compatible: true,
    isPreferredNameMatch: isPreferredNameMatch || isExplicitId,
    isLegacyLtx25: isLegacy,
    compatibilityReason: `Storage compatível com LTX-2.3 em ${volume.dataCenterId} (${volume.sizeGb ?? '?'} GB).`,
  }
}

/**
 * Calcula dinamicamente o espaço necessário em disco para um Pod sem Network Volume
 * (modelos ausentes + ComfyUI/venv + espaço operacional de render + margem de segurança).
 */
export function calculateRequiredPodDiskPlan(
  missingAssets: readonly Pick<LtxVerifiedModelAsset, 'expectedSizeBytes'>[],
  options?: {
    comfyAndDepsGib?: number
    renderWorkspaceGib?: number
    safetyMarginGib?: number
    minWorkspaceVolumeGb?: number
  },
): PodDiskPlan {
  const modelsBytes = missingAssets.reduce((sum, a) => sum + Math.max(0, Number(a.expectedSizeBytes) || 0), 0)
  const modelsGib = Number((modelsBytes / 1024 ** 3).toFixed(2))
  const comfyAndDepsGib = options?.comfyAndDepsGib ?? 14
  const renderWorkspaceGib = options?.renderWorkspaceGib ?? 12
  const safetyMarginGib = options?.safetyMarginGib ?? 12
  const containerDiskGb = 40
  const rawNeededGb = Math.ceil(modelsGib + comfyAndDepsGib + renderWorkspaceGib + safetyMarginGib)
  const workspaceVolumeGb = Math.max(options?.minWorkspaceVolumeGb ?? 80, rawNeededGb)

  return {
    modelsBytes,
    modelsGib,
    comfyAndDepsGib,
    renderWorkspaceGib,
    safetyMarginGib,
    containerDiskGb,
    workspaceVolumeGb,
    totalRecommendedGb: containerDiskGb + workspaceVolumeGb,
  }
}

type KnownGpuPattern = {
  pattern: RegExp
  architecture: GpuArchitectureFamily
  computeCapability: number
  defaultVramGb: number
  memoryBandwidthGbSec: number
  supportsFp8Native: boolean
  supportsBf16Native: boolean
  computeTier: GpuComputeTier
  knownInadequateForLtx: boolean
  hqAAuthorized32GbException?: boolean
  label: string
}

/**
 * Tabela de especificações factuais de arquitetura/hardware NVIDIA (datasheets oficiais).
 * NÃO é uma allowlist — qualquer GPU NVIDIA nova fora desta tabela é aceita como modelo novo
 * (`isNewOrUnknownModel: true`, `validationStatus: 'unvalidated'`) desde que cumpra VRAM e preço.
 */
const KNOWN_NVIDIA_HARDWARE_SPECS: readonly KnownGpuPattern[] = [
  // Blackwell (sm_100 / sm_120)
  {
    pattern: /\bb200\b|\bb100\b|\bb300\b/i,
    architecture: 'blackwell',
    computeCapability: 10.0,
    defaultVramGb: 180,
    memoryBandwidthGbSec: 8000,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'flagship',
    knownInadequateForLtx: false,
    label: 'Blackwell Datacenter (FP8/FP4 nativo)',
  },
  {
    pattern: /rtx\s*pro\s*6000\s*blackwell.*mig\s*2g\.48gb/i,
    architecture: 'blackwell',
    computeCapability: 12.0,
    defaultVramGb: 48,
    memoryBandwidthGbSec: 896,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'mid',
    knownInadequateForLtx: false,
    label: 'Blackwell MIG 2g.48gb (partição 48 GB · FP8 nativo)',
  },
  {
    pattern: /rtx\s*pro\s*6000\s*blackwell.*mig\s*1g\.24gb/i,
    architecture: 'blackwell',
    computeCapability: 12.0,
    defaultVramGb: 24,
    memoryBandwidthGbSec: 448,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'low',
    knownInadequateForLtx: false,
    label: 'Blackwell MIG 1g.24gb (partição 24 GB)',
  },
  {
    pattern: /rtx\s*pro\s*6000\s*blackwell/i,
    architecture: 'blackwell',
    computeCapability: 12.0,
    defaultVramGb: 96,
    memoryBandwidthGbSec: 1792,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'flagship',
    knownInadequateForLtx: false,
    label: 'Blackwell Workstation 96 GB GDDR7',
  },
  {
    pattern: /rtx\s*pro\s*5000\s*blackwell/i,
    architecture: 'blackwell',
    computeCapability: 12.0,
    defaultVramGb: 48,
    memoryBandwidthGbSec: 1344,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'flagship',
    knownInadequateForLtx: false,
    label: 'Blackwell Workstation 48 GB GDDR7',
  },
  {
    pattern: /rtx\s*5090/i,
    architecture: 'blackwell',
    computeCapability: 12.0,
    defaultVramGb: 32,
    memoryBandwidthGbSec: 1792,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'flagship',
    knownInadequateForLtx: false,
    label: 'Blackwell 32 GB GDDR7 (1792 GB/s)',
  },
  {
    pattern: /rtx\s*pro\s*4500(?:\s*blackwell)?(?:\s*server\s*edition|\s*\bse\b)/i,
    architecture: 'blackwell',
    computeCapability: 12.0,
    defaultVramGb: 32,
    memoryBandwidthGbSec: 896,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'high',
    knownInadequateForLtx: false,
    hqAAuthorized32GbException: true,
    label: 'Blackwell RTX PRO 4500 SE 32 GB GDDR7 ECC (FP8 nativo · autorizada para LTX-2.3 HQ-A)',
  },
  {
    pattern: /rtx\s*pro\s*4500\s*blackwell|rtx\s*pro\s*4500/i,
    architecture: 'blackwell',
    computeCapability: 12.0,
    defaultVramGb: 32,
    memoryBandwidthGbSec: 896,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'high',
    knownInadequateForLtx: false,
    hqAAuthorized32GbException: false,
    label: 'Blackwell 32 GB GDDR7 (não-SE · bloqueada para LTX-2.3 HQ-A)',
  },
  {
    pattern: /rtx\s*pro\s*4000\s*blackwell|rtx\s*5080/i,
    architecture: 'blackwell',
    computeCapability: 12.0,
    defaultVramGb: 24,
    memoryBandwidthGbSec: 672,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'mid',
    knownInadequateForLtx: false,
    label: 'Blackwell 24 GB GDDR7',
  },

  // Hopper (sm_90)
  {
    pattern: /\bh200\b/i,
    architecture: 'hopper',
    computeCapability: 9.0,
    defaultVramGb: 141,
    memoryBandwidthGbSec: 4800,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'flagship',
    knownInadequateForLtx: false,
    label: 'Hopper H200 HBM3e (FP8 nativo)',
  },
  {
    pattern: /\bh100\b.*sxm|\bh100\s*nvl\b/i,
    architecture: 'hopper',
    computeCapability: 9.0,
    defaultVramGb: 80,
    memoryBandwidthGbSec: 3350,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'flagship',
    knownInadequateForLtx: false,
    label: 'Hopper H100 SXM/NVL HBM3 (FP8 nativo)',
  },
  {
    pattern: /\bh100\b/i,
    architecture: 'hopper',
    computeCapability: 9.0,
    defaultVramGb: 80,
    memoryBandwidthGbSec: 2000,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'flagship',
    knownInadequateForLtx: false,
    label: 'Hopper H100 PCIe HBM2e (FP8 nativo)',
  },

  // Ada Lovelace (sm_89)
  {
    pattern: /rtx\s*6000\s*ada/i,
    architecture: 'ada',
    computeCapability: 8.9,
    defaultVramGb: 48,
    memoryBandwidthGbSec: 960,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'high',
    knownInadequateForLtx: false,
    label: 'Ada Lovelace 48 GB GDDR6 (960 GB/s · FP8 nativo)',
  },
  {
    pattern: /\bl40s\b/i,
    architecture: 'ada',
    computeCapability: 8.9,
    defaultVramGb: 48,
    memoryBandwidthGbSec: 864,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'high',
    knownInadequateForLtx: false,
    label: 'Ada Lovelace L40S 48 GB (864 GB/s · FP8 nativo)',
  },
  {
    pattern: /\bl40\b/i,
    architecture: 'ada',
    computeCapability: 8.9,
    defaultVramGb: 48,
    memoryBandwidthGbSec: 864,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'mid',
    knownInadequateForLtx: false,
    label: 'Ada Lovelace L40 48 GB (864 GB/s · metade do throughput Tensor da L40S)',
  },
  {
    pattern: /rtx\s*5000\s*ada/i,
    architecture: 'ada',
    computeCapability: 8.9,
    defaultVramGb: 32,
    memoryBandwidthGbSec: 576,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'high',
    knownInadequateForLtx: false,
    label: 'Ada Lovelace RTX 5000 Ada 32 GB (FP8 nativo)',
  },
  {
    pattern: /rtx\s*4090/i,
    architecture: 'ada',
    computeCapability: 8.9,
    defaultVramGb: 24,
    memoryBandwidthGbSec: 1008,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'high',
    knownInadequateForLtx: false,
    label: 'Ada Lovelace RTX 4090 24 GB (1008 GB/s · FP8 nativo)',
  },
  {
    pattern: /rtx\s*4000\s*ada|rtx\s*2000\s*ada|\bl4\b/i,
    architecture: 'ada',
    computeCapability: 8.9,
    defaultVramGb: 24,
    memoryBandwidthGbSec: 300,
    supportsFp8Native: true,
    supportsBf16Native: true,
    computeTier: 'inadequate',
    knownInadequateForLtx: true,
    label: 'Ada baixa potência/banda inadequada para LTX-2.3 22B',
  },

  // Ampere (sm_80 / sm_86)
  {
    pattern: /\ba100\b.*sxm/i,
    architecture: 'ampere',
    computeCapability: 8.0,
    defaultVramGb: 80,
    memoryBandwidthGbSec: 2039,
    supportsFp8Native: false,
    supportsBf16Native: true,
    computeTier: 'high',
    knownInadequateForLtx: false,
    label: 'Ampere A100 SXM 80 GB HBM2e (2039 GB/s)',
  },
  {
    pattern: /\ba100\b/i,
    architecture: 'ampere',
    computeCapability: 8.0,
    defaultVramGb: 80,
    memoryBandwidthGbSec: 1935,
    supportsFp8Native: false,
    supportsBf16Native: true,
    computeTier: 'high',
    knownInadequateForLtx: false,
    label: 'Ampere A100 PCIe 80 GB HBM2e (1935 GB/s)',
  },
  {
    pattern: /rtx\s*a6000/i,
    architecture: 'ampere',
    computeCapability: 8.6,
    defaultVramGb: 48,
    memoryBandwidthGbSec: 768,
    supportsFp8Native: false,
    supportsBf16Native: true,
    computeTier: 'mid',
    knownInadequateForLtx: false,
    label: 'Ampere RTX A6000 48 GB GDDR6 (768 GB/s · sem FP8 nativo)',
  },
  {
    pattern: /\ba40\b/i,
    architecture: 'ampere',
    computeCapability: 8.6,
    defaultVramGb: 48,
    memoryBandwidthGbSec: 696,
    supportsFp8Native: false,
    supportsBf16Native: true,
    computeTier: 'mid',
    knownInadequateForLtx: false,
    label: 'Ampere A40 48 GB GDDR6 (696 GB/s · sem FP8 nativo)',
  },
  {
    pattern: /\ba30\b/i,
    architecture: 'ampere',
    computeCapability: 8.0,
    defaultVramGb: 24,
    memoryBandwidthGbSec: 933,
    supportsFp8Native: false,
    supportsBf16Native: true,
    computeTier: 'low',
    knownInadequateForLtx: true,
    label: 'Ampere A30 24 GB (desempenho reduzido para vídeo 22B)',
  },
  {
    pattern: /rtx\s*3090|rtx\s*a5000/i,
    architecture: 'ampere',
    computeCapability: 8.6,
    defaultVramGb: 24,
    memoryBandwidthGbSec: 768,
    supportsFp8Native: false,
    supportsBf16Native: true,
    computeTier: 'low',
    knownInadequateForLtx: false,
    label: 'Ampere 24 GB (sem FP8 nativo)',
  },
  {
    pattern: /\ba10g?\b|\ba16\b|\ba2\b|rtx\s*a4500|rtx\s*a4000|rtx\s*30[678]0|rtx\s*40[678]0/i,
    architecture: 'ampere',
    computeCapability: 8.6,
    defaultVramGb: 16,
    memoryBandwidthGbSec: 448,
    supportsFp8Native: false,
    supportsBf16Native: true,
    computeTier: 'inadequate',
    knownInadequateForLtx: true,
    label: 'GPU de entrada/baixa largura de banda inadequada para LTX-2.3 22B',
  },

  // Arquiteturas antigas incompatíveis com CUDA 12.8 + BF16/FP8 LTX-2.3 22B
  {
    pattern: /\bt4\b|rtx\s*20\d0|quadro\s*rtx\s*[4568]000|\brtx\s*8000\b/i,
    architecture: 'turing',
    computeCapability: 7.5,
    defaultVramGb: 16,
    memoryBandwidthGbSec: 448,
    supportsFp8Native: false,
    supportsBf16Native: false,
    computeTier: 'inadequate',
    knownInadequateForLtx: true,
    label: 'Arquitetura Turing (sm_75) sem BF16/FP8 nativo',
  },
  {
    pattern: /\bv100\b|titan\s*v/i,
    architecture: 'volta',
    computeCapability: 7.0,
    defaultVramGb: 16,
    memoryBandwidthGbSec: 900,
    supportsFp8Native: false,
    supportsBf16Native: false,
    computeTier: 'inadequate',
    knownInadequateForLtx: true,
    label: 'Arquitetura Volta (sm_70) incompatível com LTX-2.3 FP8/BF16',
  },
  {
    pattern: /\bp100\b|\bp40\b|\bp4\b|gtx\s*10\d0|\bk80\b|\bm40\b|\bm60\b/i,
    architecture: 'pascal',
    computeCapability: 6.0,
    defaultVramGb: 16,
    memoryBandwidthGbSec: 346,
    supportsFp8Native: false,
    supportsBf16Native: false,
    computeTier: 'inadequate',
    knownInadequateForLtx: true,
    label: 'Arquitetura legada incompatível com CUDA 12.8 / PyTorch 2.x',
  },
]

export function inferVramFromGpuIdentifier(raw: string | null | undefined): number | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const explicitMatch = text.match(/(\d{2,3})\s*gb\b/i)
  if (explicitMatch) {
    const parsed = Number(explicitMatch[1])
    if (Number.isFinite(parsed) && parsed >= 8 && parsed <= 512) return parsed
  }
  for (const spec of KNOWN_NVIDIA_HARDWARE_SPECS) {
    if (spec.pattern.test(text)) return spec.defaultVramGb
  }
  return null
}

/**
 * Resolve o perfil factual de hardware de qualquer GPU retornada pela API do RunPod.
 * Modelos NVIDIA novos não listados em `KNOWN_NVIDIA_HARDWARE_SPECS` recebem
 * `isNewOrUnknownModel: true` e são aceitos para avaliação/validação técnica.
 */
export function resolveGpuHardwareProfile(
  gpuId: string | null | undefined,
  gpuName?: string | null,
  catalogMemoryGb?: number | null,
): GpuHardwareSpec {
  const combined = `${gpuId ?? ''} ${gpuName ?? ''}`.trim()
  const lower = combined.toLowerCase()
  const vramGb =
    typeof catalogMemoryGb === 'number' && Number.isFinite(catalogMemoryGb) && catalogMemoryGb > 0
      ? catalogMemoryGb
      : inferVramFromGpuIdentifier(combined)

  if (/\bamd\b|radeon|instinct|\bmi100\b|\bmi200\b|\bmi210\b|\bmi250\b|\bmi300\b|\bmi325\b|\bmi350\b/i.test(lower)) {
    return {
      vendor: 'amd',
      architecture: 'legacy',
      computeCapability: null,
      vramGb,
      memoryBandwidthGbSec: null,
      supportsFp8Native: false,
      supportsBf16Native: false,
      computeTier: 'inadequate',
      knownInadequateForLtx: true,
      isNewOrUnknownModel: false,
      hardwareSummary: 'GPU AMD ROCm (incompatível com imagem CUDA NVIDIA do ComfyUI LTX-2.3)',
    }
  }

  if (/\bintel\b|gaudi|habana|\barc\b|apple\s*m\d|\bcpu\b/i.test(lower)) {
    return {
      vendor: 'intel',
      architecture: 'legacy',
      computeCapability: null,
      vramGb,
      memoryBandwidthGbSec: null,
      supportsFp8Native: false,
      supportsBf16Native: false,
      computeTier: 'inadequate',
      knownInadequateForLtx: true,
      isNewOrUnknownModel: false,
      hardwareSummary: 'Acelerador não-NVIDIA CUDA (incompatível com ComfyUI CUDA 12.8)',
    }
  }

  for (const spec of KNOWN_NVIDIA_HARDWARE_SPECS) {
    if (spec.pattern.test(combined)) {
      return {
        vendor: 'nvidia',
        architecture: spec.architecture,
        computeCapability: spec.computeCapability,
        vramGb: vramGb ?? spec.defaultVramGb,
        memoryBandwidthGbSec: spec.memoryBandwidthGbSec,
        supportsFp8Native: spec.supportsFp8Native,
        supportsBf16Native: spec.supportsBf16Native,
        computeTier: spec.computeTier,
        knownInadequateForLtx: spec.knownInadequateForLtx,
        isNewOrUnknownModel: false,
        hqAAuthorized32GbException: Boolean(spec.hqAAuthorized32GbException),
        hardwareSummary: spec.label,
      }
    }
  }

  // GPU NVIDIA nova/desconhecida: inferir arquitetura se o nome indicar família recente
  const isLikelyNvidia = /\bnvidia\b|\brtx\b|\bgeforce\b|\btesla\b|\bquadro\b|\bblackwell\b|\bhopper\b|\bada\b|\bpro\s*\d{4}\b|\bb[123]00\b|\bh[12]00\b|\bl\d{2}s?\b/i.test(
    lower,
  )
  const inferredArch: GpuArchitectureFamily = /blackwell|\bb[123]\d0\b|rubin|\br\d00\b/i.test(lower)
    ? 'blackwell'
    : /hopper/i.test(lower)
      ? 'hopper'
      : /\bada\b/i.test(lower)
        ? 'ada'
        : /ampere/i.test(lower)
          ? 'ampere'
          : 'unknown'

  const supportsFp8Native =
    inferredArch === 'blackwell' || inferredArch === 'hopper' || inferredArch === 'ada' ? true : null
  const supportsBf16Native = inferredArch !== 'unknown' ? true : null

  return {
    vendor: isLikelyNvidia ? 'nvidia' : 'unknown',
    architecture: inferredArch,
    computeCapability: null,
    vramGb,
    memoryBandwidthGbSec: null,
    supportsFp8Native,
    supportsBf16Native,
    computeTier: 'unknown',
    knownInadequateForLtx: false,
    isNewOrUnknownModel: true,
    hardwareSummary: isLikelyNvidia
      ? `GPU NVIDIA nova/não avaliada (${vramGb ? `${vramGb} GB VRAM` : 'VRAM via catálogo'}) — requer validação técnica`
      : 'GPU não catalogada — requer validação técnica de compatibilidade CUDA',
  }
}

export function normalizeAvailability(raw: string | null | undefined): 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE' | 'UNKNOWN' {
  const up = String(raw ?? '').trim().toUpperCase()
  if (up === 'HIGH') return 'HIGH'
  if (up === 'MEDIUM') return 'MEDIUM'
  if (up === 'LOW') return 'LOW'
  if (
    up === 'NONE' ||
    up === 'UNAVAILABLE' ||
    up === 'OUT_OF_STOCK' ||
    up === '0' ||
    up.includes('UNAVAIL')
  ) {
    return 'NONE'
  }
  return 'UNKNOWN'
}

function availabilityRank(avail: string | null | undefined): number {
  const norm = normalizeAvailability(avail)
  if (norm === 'HIGH') return 3
  if (norm === 'MEDIUM') return 2
  if (norm === 'LOW') return 1
  if (norm === 'NONE') return 0
  return 1
}

export function assessGpuTechnicalEligibility(
  hardware: GpuHardwareSpec,
  options: {
    workflowPreset: LtxPresetRuntimeId
    minVramGb?: number
    telemetry?: GpuTelemetrySummary | null
  },
): { eligible: boolean; reasonCode?: RunpodDiscardReasonCode; reason?: string } {
  const baseMinVramGb = options.minVramGb ?? getWorkflowMinimumVramGb(options.workflowPreset)
  const minVramGb =
    options.workflowPreset === 'ltx-2.3-hq-a' && hardware.hqAAuthorized32GbException
      ? Math.min(baseMinVramGb, 32)
      : baseMinVramGb

  if (hardware.vendor === 'amd' || hardware.vendor === 'intel') {
    return {
      eligible: false,
      reasonCode: 'INCOMPATIBLE_ARCHITECTURE',
      reason: `${hardware.hardwareSummary} — incompatível com CUDA/ComfyUI LTX-2.3.`,
    }
  }

  if (
    hardware.architecture === 'turing' ||
    hardware.architecture === 'volta' ||
    hardware.architecture === 'pascal' ||
    hardware.architecture === 'legacy' ||
    (hardware.computeCapability != null && hardware.computeCapability < 8.0)
  ) {
    return {
      eligible: false,
      reasonCode: 'INCOMPATIBLE_ARCHITECTURE',
      reason: `Arquitetura ${hardware.architecture} (CUDA cc ${hardware.computeCapability ?? '?'}) incompatível com ComfyUI CUDA 12.8 / LTX-2.3 FP8/BF16.`,
    }
  }

  if (hardware.knownInadequateForLtx || hardware.computeTier === 'inadequate') {
    return {
      eligible: false,
      reasonCode: 'INADEQUATE_PERFORMANCE',
      reason: `${hardware.hardwareSummary} — desempenho inadequado para renderização LTX-2.3.`,
    }
  }

  if (hardware.vramGb == null) {
    return {
      eligible: false,
      reasonCode: 'INSUFFICIENT_VRAM',
      reason: `VRAM não confirmada pelo catálogo RunPod (exigido mínimo de ${minVramGb} GB para ${options.workflowPreset.toUpperCase()}).`,
    }
  }

  if (hardware.vramGb < minVramGb) {
    return {
      eligible: false,
      reasonCode: 'INSUFFICIENT_VRAM',
      reason: `VRAM ${hardware.vramGb} GB abaixo do mínimo obrigatório (${minVramGb} GB para ${options.workflowPreset.toUpperCase()}; qualidade nunca é reduzida).`,
    }
  }

  if (isHighVramLtxPreset(options.workflowPreset) && hardware.supportsFp8Native === false) {
    const presetDesc =
      options.workflowPreset === 'ltx-2.3-hq-a'
        ? 'LTX-2.3 HQ-A 1600×896'
        : options.workflowPreset === 'ltx-2.3-hq-b'
          ? 'LTX-2.3 HQ-B 1920×1088'
          : 'LTX-2.3 HQ-C DEV 30-step'
    return {
      eligible: false,
      reasonCode: 'INADEQUATE_PERFORMANCE',
      reason: `${hardware.hardwareSummary} — sem suporte nativo a FP8 (exigido pelo ${presetDesc}; prefira Ada/Blackwell/Hopper ≥ 48 GB como L40S, RTX PRO 5000 Blackwell ou RTX 6000 Ada).`,
    }
  }

  const telemetry = options.telemetry
  if (telemetry) {
    if (telemetry.validationStatus === 'rejected_incompatible') {
      return {
        eligible: false,
        reasonCode: 'REJECTED_BY_TELEMETRY',
        reason: `GPU rejeitada em validação técnica anterior do Atlas para ${options.workflowPreset.toUpperCase()} (${telemetry.compatFailureCount} falha(s) de compatibilidade / ${telemetry.oomCount} OOM).`,
      }
    }
    if (telemetry.sampleCount >= 3 && telemetry.oomCount >= 2 && (telemetry.successRate ?? 1) < 0.35) {
      return {
        eligible: false,
        reasonCode: 'REJECTED_BY_TELEMETRY',
        reason: `Histórico real do Atlas indica instabilidade/OOM recorrente (${telemetry.oomCount} OOM em ${telemetry.sampleCount} execuções).`,
      }
    }
    if (
      telemetry.sampleCount >= 2 &&
      telemetry.avgRenderSecPerScene != null &&
      telemetry.avgRenderSecPerScene > 900
    ) {
      return {
        eligible: false,
        reasonCode: 'INADEQUATE_PERFORMANCE',
        reason: `Desempenho real medido pelo Atlas inadequado (${Math.round(telemetry.avgRenderSecPerScene)}s/cena > limite operacional).`,
      }
    }
  }

  return { eligible: true }
}

/**
 * Classificação inteligente de um candidato elegível (sem inventar benchmarks).
 * Pondera: desempenho computacional, VRAM (preferindo >= 48 GB quando melhor custo-benefício),
 * largura de banda, compatibilidade/validação, tempo de provisionamento, necessidade de download,
 * histórico real do Atlas e custo estimado por cena concluída.
 */
function scoreEligibleCandidate(params: {
  priorityTier: RunpodSelectionPriorityTier
  hardware: GpuHardwareSpec
  hourlyPriceUsd: number
  maxUsdPerHour: number
  availability: string
  needsModelDownload: boolean
  estimatedProvisioningSec: number
  workflowPreset: LtxPresetRuntimeId
  strategy: RunpodSelectionStrategy
  telemetry: GpuTelemetrySummary | null
  sceneCountEstimate: number
}): {
  score: number
  breakdown: GpuCandidateScoreBreakdown
  validationStatus: GpuValidationStatus
  measuredCostPerSceneUsd: number | null
  estimatedSessionCost: RunpodSessionCostBreakdown
} {
  const {
    priorityTier,
    hardware,
    hourlyPriceUsd,
    maxUsdPerHour,
    availability,
    needsModelDownload,
    estimatedProvisioningSec,
    workflowPreset,
    strategy,
    telemetry,
    sceneCountEstimate,
  } = params

  const validationStatus: GpuValidationStatus = telemetry
    ? telemetry.validationStatus
    : 'unvalidated'

  // 1. Desempenho computacional (especificação factual de arquitetura + FP8 nativo)
  let computePerformance = 0
  if (hardware.computeTier === 'flagship') computePerformance = 38
  else if (hardware.computeTier === 'high') computePerformance = 32
  else if (hardware.computeTier === 'mid') computePerformance = 18
  else if (hardware.computeTier === 'low') computePerformance = 10
  else computePerformance = 20 // GPU nova/não catalogada: neutro conservador até validação

  if (hardware.supportsFp8Native === true) computePerformance += 10
  else if (hardware.supportsFp8Native === false) computePerformance -= 6

  if (hardware.architecture === 'blackwell' || hardware.architecture === 'hopper') {
    computePerformance += 4
  } else if (hardware.architecture === 'ada') {
    computePerformance += 2
  }

  // 2. VRAM disponível (prioridade forte para >= 48 GB no LTX-2.3 HQ-A — picos reais de 42–47 GB sem offload/swap)
  const vram = hardware.vramGb ?? 0
  let vramHeadroom = 0
  if (vram >= 80) vramHeadroom = 44
  else if (vram >= 48) vramHeadroom = 40
  else if (vram >= 32) vramHeadroom = 12
  else if (vram >= 24) vramHeadroom = 8

  // 3. Largura de banda de memória (factual GB/s — modelos de difusão 22B são limitados por banda)
  let memoryBandwidth = 10 // neutro para GPU nova desconhecida
  if (hardware.memoryBandwidthGbSec != null) {
    if (hardware.memoryBandwidthGbSec >= 1500) memoryBandwidth = 24
    else if (hardware.memoryBandwidthGbSec >= 900) memoryBandwidth = 20
    else if (hardware.memoryBandwidthGbSec >= 800) memoryBandwidth = 17
    else if (hardware.memoryBandwidthGbSec >= 650) memoryBandwidth = 11
    else memoryBandwidth = 5
  }

  // 4. Compatibilidade com workflow e maturidade de validação técnica
  let workflowCompatibility = 0
  if (validationStatus === 'validated') {
    workflowCompatibility = 18
  } else if (validationStatus === 'unvalidated') {
    // GPUs novas / ainda não avaliadas são aceitas mas recebem cautela até validação técnica real
    workflowCompatibility = hardware.isNewOrUnknownModel ? 4 : 10
  } else if (validationStatus === 'degraded') {
    workflowCompatibility = -18
  }
  if (isHighVramLtxPreset(workflowPreset)) {
    if (vram >= 48 && hardware.supportsFp8Native) {
      workflowCompatibility += 14
    } else if (vram >= 48) {
      workflowCompatibility += 4
    } else if (vram < 48) {
      workflowCompatibility -= 8
    }
  }

  // 5. Tempo estimado de provisionamento
  let provisioningSpeed = 0
  if (priorityTier === 1) provisioningSpeed = 24 // Pod já rodando
  else if (estimatedProvisioningSec <= 120) provisioningSpeed = 14
  else if (estimatedProvisioningSec <= 300) provisioningSpeed = 6
  else provisioningSpeed = 0

  // 6. Impacto de download de modelos (~40 GiB no LTX-2.3)
  const modelDownloadImpact = priorityTier === 1 ? 20 : needsModelDownload ? -12 : 16

  // 7. Histórico real de renderizações do Atlas (aprimoramento progressivo real — nunca inventado)
  let historicalPerformance = 0
  let measuredCostPerSceneUsd: number | null = null
  if (telemetry && telemetry.sampleCount > 0) {
    const rate = telemetry.successRate ?? 0
    historicalPerformance += Math.round((rate - 0.5) * 30) // até +15 para 100% sucesso, negativo se instável
    if (telemetry.avgRenderSecPerScene != null && telemetry.avgRenderSecPerScene > 0) {
      // Quanto mais rápido no histórico real, maior o ganho
      const speedBonus = Math.max(-15, Math.min(25, Math.round((240 - telemetry.avgRenderSecPerScene) / 8)))
      historicalPerformance += speedBonus
      measuredCostPerSceneUsd = Number(((telemetry.avgRenderSecPerScene / 3600) * hourlyPriceUsd).toFixed(4))
    } else if (telemetry.avgRealCostPerSceneUsd != null && telemetry.avgRealCostPerSceneUsd > 0) {
      measuredCostPerSceneUsd = telemetry.avgRealCostPerSceneUsd
    }
  }

  // 8. Custo-benefício (NUNCA apenas a mais barata — avalia eficiência computacional por dólar!)
  const priceRatio = hourlyPriceUsd / Math.max(0.1, maxUsdPerHour)
  let costBenefit = 0
  if (measuredCostPerSceneUsd != null && measuredCostPerSceneUsd > 0) {
    // Custo real medido por cena concluída (ex.: US$ 0,02/cena = excelente; US$ 0,15/cena = ruim)
    costBenefit = Math.max(0, Math.min(28, Math.round((0.12 - measuredCostPerSceneUsd) * 260)))
  } else {
    // Sem histórico ainda: relação desempenho-arquitetural/banda × preço (evita escolher GPU lenta só por ser barata)
    const hardwarePowerIndex = (computePerformance + vramHeadroom * 0.8 + memoryBandwidth) / 85
    const powerPerDollar = hardwarePowerIndex / Math.max(0.3, hourlyPriceUsd)
    costBenefit = Math.max(0, Math.min(24, Math.round(powerPerDollar * 14) + Math.round((1 - priceRatio) * 6)))
  }

  const availabilityBonus = availabilityRank(availability) * 4

  // Pesos conforme estratégia selecionada pelo usuário
  const weights =
    strategy === 'performance_first'
      ? { compute: 1.35, vram: 1.3, bw: 1.25, compat: 1.0, prov: 1.0, dl: 1.0, hist: 1.2, cost: 0.55 }
      : strategy === 'cost_efficiency'
        ? { compute: 0.9, vram: 0.95, bw: 0.9, compat: 1.0, prov: 1.0, dl: 1.2, hist: 1.25, cost: 1.55 }
        : { compute: 1.15, vram: 1.2, bw: 1.1, compat: 1.0, prov: 1.0, dl: 1.0, hist: 1.25, cost: 1.05 }

  const weightedTotal =
    computePerformance * weights.compute +
    vramHeadroom * weights.vram +
    memoryBandwidth * weights.bw +
    workflowCompatibility * weights.compat +
    provisioningSpeed * weights.prov +
    modelDownloadImpact * weights.dl +
    historicalPerformance * weights.hist +
    costBenefit * weights.cost +
    availabilityBonus

  const total = Number(weightedTotal.toFixed(2))

  // Custo estimado da sessão (preparação + download + render + armazenamento)
  const prepAndDownloadUsd = Number(((estimatedProvisioningSec / 3600) * hourlyPriceUsd).toFixed(4))
  const scenes = Math.max(1, sceneCountEstimate)
  const fallbackRenderSec =
    workflowPreset === 'ltx-2.3-hq-c'
      ? 540
      : workflowPreset === 'ltx-2.3-hq-b'
        ? 260
        : workflowPreset === 'ltx-2.3-hq-a'
          ? 180
          : 120
  const renderSecPerScene = telemetry?.avgRenderSecPerScene ?? fallbackRenderSec
  const renderUsd = Number((((renderSecPerScene * scenes) / 3600) * hourlyPriceUsd).toFixed(4))
  // Armazenamento efêmero (~US$ 0,0002/GB-h na RunPod) ou share proporcional do volume
  const sessionHours = (estimatedProvisioningSec + renderSecPerScene * scenes) / 3600
  const storageUsd = Number((sessionHours * 80 * 0.0002).toFixed(4))
  const totalUsd = Number((prepAndDownloadUsd + renderUsd + storageUsd).toFixed(4))

  return {
    score: total,
    breakdown: {
      computePerformance: Number((computePerformance * weights.compute).toFixed(2)),
      vramHeadroom: Number((vramHeadroom * weights.vram).toFixed(2)),
      memoryBandwidth: Number((memoryBandwidth * weights.bw).toFixed(2)),
      workflowCompatibility: Number((workflowCompatibility * weights.compat).toFixed(2)),
      provisioningSpeed: Number((provisioningSpeed * weights.prov).toFixed(2)),
      modelDownloadImpact: Number((modelDownloadImpact * weights.dl).toFixed(2)),
      historicalPerformance: Number((historicalPerformance * weights.hist).toFixed(2)),
      costBenefit: Number((costBenefit * weights.cost).toFixed(2)),
      availabilityBonus,
      total,
    },
    validationStatus,
    measuredCostPerSceneUsd,
    estimatedSessionCost: {
      prepAndDownloadUsd,
      renderUsd,
      storageUsd,
      totalUsd,
      basis: telemetry?.avgRenderSecPerScene != null ? 'atlas_real_history' : 'workflow_time_estimate_no_gpu_benchmark',
    },
  }
}

export type PlanIntelligentGpuSelectionInput = {
  workflowPreset: LtxPresetRuntimeId
  pods: RunpodPodSummary[]
  gpuCatalog: RunpodGpuCatalogEntry[]
  networkVolumes: RunpodNetworkVolumeSummary[]
  /** Global Volumes elásticos da conta RunPod (independentes de datacenter; ex.: `AtlasStudio-LTX23-Global`). */
  globalVolumes?: RunpodGlobalVolumeSummary[]
  dataCenters: RunpodDatacenterCatalogEntry[]
  /** IDs de Pods comprovadamente gerenciados pelo Atlas (registro persistente / prefixo temporário). */
  atlasManagedPodIds?: Iterable<string>
  /** IDs de Pods gerenciados pelo Atlas que JÁ estão ocupados por outra produção ativa (não podem ser compartilhados). */
  busyPodIds?: Iterable<string>
  /** Função auxiliar para identificar nomes de Pods gerenciados pelo Atlas. */
  isAtlasManagedPodName?: (podName: string | null | undefined) => boolean
  /** IDs de Pods explicitamente autorizados pelo usuário (modo não-isolado). */
  authorizedPodIds?: string[] | null
  /** IDs de Pods com inventário LTX-2.3 confirmado recentemente. */
  knownReadyPodIds?: Iterable<string>
  /** Limite máximo de preço por hora configurado pelo usuário (será limitado a <= US$ 1,11/h). */
  maxUsdPerHour?: number | null
  strategy?: RunpodSelectionStrategy
  useNetworkVolume?: boolean
  preferredStorageName?: string | null
  explicitNetworkVolumeId?: string | null
  useGlobalVolume?: boolean
  preferredGlobalVolumeName?: string | null
  explicitGlobalVolumeId?: string | null
  allowLegacyLtx25Volume?: boolean
  preferredCloud?: 'SECURE' | 'COMMUNITY' | 'ANY'
  /** Filtro opcional explícito de GPUs (omitir/vazio = seleção dinâmica aberta em todo o catálogo). */
  explicitGpuFilter?: readonly string[] | null
  /** Filtro opcional de datacenters específicos (omitir/vazio = busca em todos os datacenters). */
  explicitDataCenterFilter?: readonly string[] | null
  /** Telemetria real registrada pelo Atlas por gpuId (chave normalizada em lowercase). */
  telemetryByGpu?: Record<string, GpuTelemetrySummary>
  /** Manifesto de modelos exigido pelo workflow para calcular espaço em disco. */
  requiredModels?: readonly Pick<LtxVerifiedModelAsset, 'expectedSizeBytes'>[]
  /** Quantidade estimada de cenas na sessão para cálculo do custo estimado total. */
  sceneCountEstimate?: number
  /** Permite reaproveitar Pods pré-existentes explicitamente autorizados mesmo em EXITED. */
  allowReuseAuthorizedStoppedPods?: boolean
}

function lookupTelemetry(
  map: Record<string, GpuTelemetrySummary> | undefined,
  gpuId: string | null | undefined,
  gpuName?: string | null,
): GpuTelemetrySummary | null {
  if (!map) return null
  const k1 = String(gpuId ?? '').trim().toLowerCase()
  const k2 = String(gpuName ?? '').trim().toLowerCase()
  return (k1 && map[k1]) || (k2 && map[k2]) || null
}

const RUNPOD_PRICE_EPSILON = 0.0001

function normalizeGpuMatchKey(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\bnvidia\b/g, '')
    .replace(/\bgeforce\b/g, '')
    .replace(/\bgeneration\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function resolveConfirmedCatalogPrice(
  entry: RunpodGpuCatalogEntry,
  preferredCloud: 'SECURE' | 'COMMUNITY' | 'ANY',
  maxUsdPerHour: number,
): { price: number; cloud: 'SECURE' | 'COMMUNITY'; priceSource: 'catalog_secure' | 'catalog_community' } | null {
  const secure =
    typeof entry.securePrice === 'number' && Number.isFinite(entry.securePrice) && entry.securePrice > 0
      ? entry.securePrice
      : null
  const community =
    typeof entry.communityPrice === 'number' && Number.isFinite(entry.communityPrice) && entry.communityPrice > 0
      ? entry.communityPrice
      : null

  if (preferredCloud === 'SECURE') {
    if (secure != null) return { price: secure, cloud: 'SECURE', priceSource: 'catalog_secure' }
    return null
  }
  if (preferredCloud === 'COMMUNITY') {
    if (community != null) return { price: community, cloud: 'COMMUNITY', priceSource: 'catalog_community' }
    return null
  }
  // ANY: prefere SECURE quando dentro do teto; caso contrário considera COMMUNITY se dentro do teto
  if (secure != null && secure <= maxUsdPerHour + RUNPOD_PRICE_EPSILON) {
    return { price: secure, cloud: 'SECURE', priceSource: 'catalog_secure' }
  }
  if (community != null && community <= maxUsdPerHour + RUNPOD_PRICE_EPSILON) {
    return { price: community, cloud: 'COMMUNITY', priceSource: 'catalog_community' }
  }
  if (secure != null) return { price: secure, cloud: 'SECURE', priceSource: 'catalog_secure' }
  if (community != null) return { price: community, cloud: 'COMMUNITY', priceSource: 'catalog_community' }
  return null
}

function matchesExplicitGpuFilter(
  gpuId: string,
  gpuName: string,
  filter: readonly string[] | null | undefined,
): boolean {
  if (!filter || filter.length === 0) return true
  const idLower = gpuId.toLowerCase()
  const nameLower = gpuName.toLowerCase()
  return filter.some((item) => {
    const f = item.trim().toLowerCase()
    return Boolean(f) && (idLower === f || nameLower === f || idLower.includes(f) || nameLower.includes(f))
  })
}

/**
 * Banda de prioridade de VRAM para `LTX-2.3 HQ-A` (1600×896, picos medidos de até ~47 GB VRAM):
 * - Banda 2: GPUs ≥ 48 GB com FP8 nativo de alto desempenho (`L40S`, `RTX PRO 5000 Blackwell`, `RTX 6000 Ada`,
 *   flagships datacenter ou modelos NVIDIA novos ≥ 48 GB ainda em validação).
 * - Banda 1: Outras GPUs ≥ 48 GB com FP8 nativo (`L40`, partições MIG 48 GB).
 * - Banda 0: GPUs < 48 GB (32 GB como `RTX PRO 4500` / `RTX 5090` — apenas fallback quando não há ≥ 48 GB),
 *   GPUs Ampere sem FP8 ou GPUs marcadas como `degraded`.
 */
function highVramPreferenceBand(
  candidate: Pick<RunpodSelectionDecisionCandidate, 'vramGb' | 'hardware' | 'validationStatus'>,
  workflowPreset: LtxPresetRuntimeId,
): number {
  if (!isHighVramLtxPreset(workflowPreset)) return 0
  if (candidate.validationStatus === 'degraded') return 0
  const vram = candidate.vramGb ?? candidate.hardware.vramGb ?? 0
  if (vram < 48) return 0
  if (
    candidate.hardware.supportsFp8Native !== false &&
    (candidate.hardware.computeTier === 'flagship' ||
      candidate.hardware.computeTier === 'high' ||
      candidate.hardware.isNewOrUnknownModel)
  ) {
    return 2
  }
  if (candidate.hardware.supportsFp8Native !== false) {
    return 1
  }
  return 0
}

/**
 * Executa o planejamento completo de seleção inteligente em 3 prioridades:
 * 1. Reaproveitamento de Pod gerenciado pelo Atlas ativo e compatível (<= US$ 1,11/h).
 * 2. Quando `useNetworkVolume: true`, GPU elegível disponível no datacenter do Network Volume compatível.
 * 3. Modo padrão sem storage (`useNetworkVolume: false`) ou outros datacenters do RunPod (priorizando GPUs ≥ 48 GB).
 */
export function planIntelligentRunpodGpuSelection(
  input: PlanIntelligentGpuSelectionInput,
): RunpodSelectionPlan {
  const evaluatedAt = new Date().toISOString()
  const effectiveMaxUsdPerHour = clampRunpodMaxUsdPerHour(input.maxUsdPerHour)
  const strategy = normalizeRunpodSelectionStrategy(input.strategy)
  const minVramGb = getWorkflowMinimumVramGb(input.workflowPreset)
  const useNetworkVolume = input.useNetworkVolume === true
  const preferredStorageName = String(input.preferredStorageName ?? '').trim() || 'AtlasStudio-LTX23'
  // Legado: somente seleção explícita permite modelar um Global Volume; o padrão é disco local.
  const useGlobalVolume = input.useGlobalVolume === true
  const preferredGlobalVolumeName =
    String(input.preferredGlobalVolumeName ?? '').trim() || 'AtlasStudio-LTX23-Global'
  const preferredCloud = input.preferredCloud ?? 'ANY'
  const sceneCountEstimate = Math.max(1, input.sceneCountEstimate ?? 4)
  const diskPlan = calculateRequiredPodDiskPlan(input.requiredModels ?? [])
  const managedIdSet = new Set(input.atlasManagedPodIds ?? [])
  const busyPodIdSet = new Set(input.busyPodIds ?? [])
  const authorizedIdSet =
    input.authorizedPodIds && input.authorizedPodIds.length > 0
      ? new Set(input.authorizedPodIds.map((id) => id.trim()).filter(Boolean))
      : null
  const readyPodSet = new Set(input.knownReadyPodIds ?? [])
  const explicitDcSet =
    input.explicitDataCenterFilter && input.explicitDataCenterFilter.length > 0
      ? new Set(input.explicitDataCenterFilter.map((d) => d.trim().toUpperCase()).filter(Boolean))
      : null

  const discarded: RunpodDiscardedCandidate[] = []
  const priorityNotes: string[] = []

  // Avalia todos os Network Volumes da conta sem presumir compatibilidade e protegendo AtlasStudio-LTX25
  const allVolumes = input.networkVolumes.map((vol) =>
    evaluateStorageVolumeCompatibility(vol, {
      preferredStorageName,
      explicitVolumeId: input.explicitNetworkVolumeId,
      minSizeGb: 60,
      allowLegacyLtx25Volume: input.allowLegacyLtx25Volume === true,
    }),
  )
  // Se o chamador informou explicitamente `explicitNetworkVolumeId` + datacenter, mas a listagem
  // de volumes não estava disponível ou não retornou o ID, preserva o vínculo explícito informado.
  const explicitVolTrim = input.explicitNetworkVolumeId?.trim() || ''
  if (
    useNetworkVolume &&
    explicitVolTrim &&
    !allVolumes.some((v) => v.volumeId === explicitVolTrim)
  ) {
    const explicitDc = input.explicitDataCenterFilter?.find((d) => d.trim())?.trim() ?? null
    if (explicitDc) {
      allVolumes.push({
        volumeId: explicitVolTrim,
        volumeName: preferredStorageName,
        sizeGb: null,
        dataCenterId: explicitDc,
        compatible: true,
        isPreferredNameMatch: true,
        isLegacyLtx25: false,
        compatibilityReason: `Network Volume explícito ${explicitVolTrim} informado para o datacenter ${explicitDc}.`,
      })
    }
  }
  const compatibleStorage = useNetworkVolume
    ? allVolumes.find((v) => v.compatible && v.isPreferredNameMatch) ??
      allVolumes.find((v) => v.compatible) ??
      null
    : null

  // Avalia Global Volumes da conta (independentes de datacenter; usados automaticamente quando compatíveis)
  const allGlobalVolumes = (input.globalVolumes ?? []).map((vol) =>
    evaluateGlobalVolumeCompatibility(vol, {
      preferredGlobalVolumeName,
      explicitGlobalVolumeId: input.explicitGlobalVolumeId,
      allowLegacyLtx25Volume: input.allowLegacyLtx25Volume === true,
    }),
  )
  const explicitGlobalVolTrim = input.explicitGlobalVolumeId?.trim() || ''
  if (
    useGlobalVolume &&
    explicitGlobalVolTrim &&
    !allGlobalVolumes.some((v) => v.volumeId === explicitGlobalVolTrim)
  ) {
    allGlobalVolumes.push({
      volumeId: explicitGlobalVolTrim,
      volumeName: preferredGlobalVolumeName,
      mountPath: '/workspace-global',
      compatible: true,
      isPreferredNameMatch: true,
      isLegacyLtx25: false,
      compatibilityReason: `Global Volume explícito ${explicitGlobalVolTrim} configurado para montagem em /workspace-global.`,
    })
  }
  const compatibleGlobalVolume = useGlobalVolume
    ? allGlobalVolumes.find((v) => v.compatible && v.isPreferredNameMatch) ??
      allGlobalVolumes.find((v) => v.compatible) ??
      null
    : null

  // Jamais apropriar volumes arbitrários/pessoais da conta do usuário sem compatibilidade Atlas LTX-2.3.
  const effectiveStorage = compatibleStorage
  const effectiveGlobalVolume = compatibleGlobalVolume

  if (!useNetworkVolume) {
    if (effectiveGlobalVolume) {
      priorityNotes.push(
        `Global Volume compatível identificado: ${effectiveGlobalVolume.volumeName} (${effectiveGlobalVolume.volumeId} · ${effectiveGlobalVolume.mountPath}) — cache frio dos modelos LTX-2.3 copiado 1× para SSD NVMe local em qualquer datacenter (100 GB grátis).`,
      )
    } else {
      priorityNotes.push(
        `Network Volume desativado (padrão) — provisionamento usará disco local temporário exigindo GPUs ≥ ${minVramGb} GB${isHighVramLtxPreset(input.workflowPreset) ? ' com FP8 nativo (L40S, RTX PRO 5000 Blackwell, RTX 6000 Ada)' : ''}.`,
      )
    }
  } else if (compatibleStorage) {
    priorityNotes.push(
      `Storage compatível identificado: ${compatibleStorage.volumeName} (${compatibleStorage.sizeGb ?? '?'} GB em ${compatibleStorage.dataCenterId}).`,
    )
  } else if (allVolumes.some((v) => v.isLegacyLtx25)) {
    priorityNotes.push(
      'Volume legado AtlasStudio-LTX25 ignorado (proibido para LTX-2.3 sem autorização). Buscando melhor GPU em datacenters disponíveis.',
    )
  } else {
    priorityNotes.push(
      `Nenhum Network Volume compatível com LTX-2.3 (${preferredStorageName}) encontrado na conta — fallback imediato para melhor GPU com preparo automático.`,
    )
  }

  // =========================================================================
  // PRIORIDADE 1 — REAPROVEITAMENTO DE POD ATIVO COMPATÍVEL (ATLAS → CONTA)
  // =========================================================================
  const tier1Candidates: RunpodSelectionDecisionCandidate[] = []
  const userRunningFallbackPods: RunpodPodSummary[] = []

  const evaluatePodForTier1 = (
    pod: RunpodPodSummary,
    ownership: 'atlas' | 'authorized' | 'user_running_fallback',
  ) => {
    const statusUpper = String(pod.status ?? '').toUpperCase()
    const isAtlasManaged = ownership === 'atlas'
    const isExplicitlyAuthorized = ownership === 'authorized'

    if (busyPodIdSet.has(pod.id)) {
      discarded.push({
        targetType: 'pod',
        gpuId: pod.gpuType ?? 'desconhecida',
        displayName: pod.name,
        dataCenterId: pod.dataCenterId,
        podId: pod.id,
        vramGb: pod.gpuMemoryGb,
        priceUsd: pod.costPerHr,
        reasonCode: 'POD_BUSY_ANOTHER_PRODUCTION',
        reason: `Pod ${pod.name} já está em uso ativo por outra produção (isolamento multi-GPU por produção).`,
      })
      return
    }
    const isActiveStatus =
      statusUpper === 'RUNNING' || statusUpper === 'STARTING' || statusUpper === 'PROVISIONING'
    const canReuseStopped = Boolean(input.allowReuseAuthorizedStoppedPods && isExplicitlyAuthorized && statusUpper === 'EXITED')
    if (!isActiveStatus && !canReuseStopped) {
      discarded.push({
        targetType: 'pod',
        gpuId: pod.gpuType ?? 'desconhecida',
        displayName: pod.name,
        dataCenterId: pod.dataCenterId,
        podId: pod.id,
        vramGb: pod.gpuMemoryGb,
        priceUsd: pod.costPerHr,
        reasonCode: 'POD_NOT_ACTIVE_OR_UNSTARTABLE',
        reason: `Pod ${pod.name} está em estado ${statusUpper || 'desconhecido'} (não ativo para reaproveitamento imediato).`,
      })
      return
    }

    const compat = assessLtxPodCompatibility(pod, input.gpuCatalog)
    if (!compat.canStart && !isActiveStatus) {
      discarded.push({
        targetType: 'pod',
        gpuId: pod.gpuType ?? 'desconhecida',
        displayName: pod.name,
        dataCenterId: pod.dataCenterId,
        podId: pod.id,
        vramGb: compat.vramGb,
        priceUsd: pod.costPerHr,
        reasonCode: 'WORKFLOW_INCOMPATIBLE',
        reason: compat.reasons[0] || `Pod ${pod.name} incompatível com ComfyUI/LTX-2.3.`,
      })
      return
    }

    if (!pod.hasComfyPort) {
      discarded.push({
        targetType: 'pod',
        gpuId: pod.gpuType ?? 'desconhecida',
        displayName: pod.name,
        dataCenterId: pod.dataCenterId,
        podId: pod.id,
        vramGb: compat.vramGb,
        priceUsd: pod.costPerHr,
        reasonCode: 'WORKFLOW_INCOMPATIBLE',
        reason: `Pod ${pod.name} não expõe porta 8188/http do ComfyUI.`,
      })
      return
    }

    const podGpuNorm = normalizeGpuMatchKey(pod.gpuType)
    const catalogHit = input.gpuCatalog.find(
      (g) =>
        g.id.toLowerCase() === (pod.gpuType ?? '').toLowerCase() ||
        g.name.toLowerCase() === (pod.gpuType ?? '').toLowerCase() ||
        (podGpuNorm && (normalizeGpuMatchKey(g.id) === podGpuNorm || normalizeGpuMatchKey(g.name) === podGpuNorm)),
    )

    // Validação estrita de preço confirmado <= US$ 1,11/h (com fallback para preço confirmado no catálogo se a API omitir `cost`)
    const livePodPrice =
      typeof pod.costPerHr === 'number' && Number.isFinite(pod.costPerHr) && pod.costPerHr > 0
        ? pod.costPerHr
        : null
    const catalogFallbackPrice =
      livePodPrice == null && catalogHit
        ? resolveConfirmedCatalogPrice(
            catalogHit,
            pod.cloud === 'COMMUNITY' ? 'COMMUNITY' : pod.cloud === 'SECURE' ? 'SECURE' : 'ANY',
            effectiveMaxUsdPerHour,
          )?.price ?? null
        : null
    const podPrice = livePodPrice ?? catalogFallbackPrice
    if (podPrice == null) {
      discarded.push({
        targetType: 'pod',
        gpuId: pod.gpuType ?? 'desconhecida',
        displayName: pod.name,
        dataCenterId: pod.dataCenterId,
        podId: pod.id,
        vramGb: compat.vramGb,
        priceUsd: null,
        reasonCode: 'UNCONFIRMED_PRICE',
        reason: `Preço real/hora do Pod ${pod.name} não confirmado pela API do RunPod.`,
      })
      return
    }
    if (podPrice > effectiveMaxUsdPerHour + RUNPOD_PRICE_EPSILON) {
      discarded.push({
        targetType: 'pod',
        gpuId: pod.gpuType ?? 'desconhecida',
        displayName: pod.name,
        dataCenterId: pod.dataCenterId,
        podId: pod.id,
        vramGb: compat.vramGb,
        priceUsd: podPrice,
        reasonCode: 'OVER_MAX_PRICE',
        reason: `Pod ${pod.name} custa US$ ${podPrice.toFixed(2)}/h, acima do limite de US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h.`,
      })
      return
    }

    const hardware = resolveGpuHardwareProfile(
      pod.gpuType ?? catalogHit?.id,
      catalogHit?.name ?? pod.gpuType,
      catalogHit?.memoryGb ?? compat.vramGb,
    )
    const telemetry = lookupTelemetry(input.telemetryByGpu, pod.gpuType, catalogHit?.name)
    const tech = assessGpuTechnicalEligibility(hardware, {
      workflowPreset: input.workflowPreset,
      minVramGb,
      telemetry,
    })
    if (!tech.eligible) {
      discarded.push({
        targetType: 'pod',
        gpuId: pod.gpuType ?? 'desconhecida',
        displayName: pod.name,
        dataCenterId: pod.dataCenterId,
        podId: pod.id,
        vramGb: hardware.vramGb,
        priceUsd: podPrice,
        reasonCode: tech.reasonCode ?? 'WORKFLOW_INCOMPATIBLE',
        reason: tech.reason ?? `Pod ${pod.name} tecnicamente incompatível.`,
      })
      return
    }

    const podReady =
      readyPodSet.has(pod.id) ||
      readyPodSet.has(`${pod.id}:${input.workflowPreset}`) ||
      readyPodSet.has(`${pod.id}:ltx-2.3`) ||
      readyPodSet.has(`${pod.id}:ltx-2.3-hq-a`) ||
      readyPodSet.has(`${pod.id}:ltx-2.3-hq-b`) ||
      readyPodSet.has(`${pod.id}:ltx-2.3-hq-c`)
    const mountedStorage =
      effectiveStorage && (pod.networkMounts ?? []).some((m) => m.volumeId === effectiveStorage.volumeId)
        ? effectiveStorage
        : null
    const mountedGlobal =
      effectiveGlobalVolume && (pod.globalMounts ?? []).some((m) => m.volumeId === effectiveGlobalVolume.volumeId)
        ? effectiveGlobalVolume
        : null
    const needsDownload = !podReady && !mountedStorage && !mountedGlobal && !isAtlasManaged
    const estProvSec = statusUpper === 'RUNNING' ? 10 : statusUpper === 'STARTING' || statusUpper === 'PROVISIONING' ? 45 : 90

    const scored = scoreEligibleCandidate({
      priorityTier: 1,
      hardware,
      hourlyPriceUsd: podPrice,
      maxUsdPerHour: effectiveMaxUsdPerHour,
      availability: statusUpper === 'RUNNING' ? 'HIGH' : 'MEDIUM',
      needsModelDownload: needsDownload,
      estimatedProvisioningSec: estProvSec,
      workflowPreset: input.workflowPreset,
      strategy,
      telemetry,
      sceneCountEstimate,
    })

    const ownershipLabel = isAtlasManaged
      ? 'gerenciado pelo Atlas'
      : isExplicitlyAuthorized
        ? 'autorizado'
        : 'ComfyUI ativo na conta RunPod (preservado sem encerrar)'
    const reasons = [
      `Prioridade 1 — Reaproveitamento de Pod ${ownershipLabel} (${pod.name} · ${statusUpper})`,
      `${pod.gpuType ?? 'GPU'} · ${hardware.vramGb ?? '?'} GB VRAM · US$ ${podPrice.toFixed(2)}/h (≤ US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h)`,
      ...(mountedStorage ? [`Storage ${mountedStorage.volumeName} já montado em ${mountedStorage.dataCenterId}`] : []),
      ...(mountedGlobal ? [`Global Volume ${mountedGlobal.volumeName} já montado em ${mountedGlobal.mountPath}`] : []),
      ...(podReady ? ['Modelos LTX-2.3 previamente verificados (sem novo download)'] : []),
      ...(scored.measuredCostPerSceneUsd != null
        ? [`Histórico Atlas: US$ ${scored.measuredCostPerSceneUsd.toFixed(3)}/cena concluída`]
        : []),
    ]

    tier1Candidates.push({
      priorityTier: 1,
      mode: 'reuse_active_pod',
      gpuId: pod.gpuType ?? catalogHit?.id ?? 'unknown-gpu',
      gpuDisplayName: catalogHit?.name ?? pod.gpuType ?? pod.name,
      vramGb: hardware.vramGb,
      dataCenterId: pod.dataCenterId,
      cloud: pod.cloud === 'COMMUNITY' ? 'COMMUNITY' : 'SECURE',
      confirmedHourlyPriceUsd: podPrice,
      priceSource: livePodPrice != null ? 'pod_live' : 'catalog_secure',
      availability: statusUpper,
      podId: pod.id,
      podName: pod.name,
      podStatus: pod.status,
      podComfyUrl: pod.comfyProxyUrl,
      networkVolumeId: mountedStorage?.volumeId ?? (pod.networkMounts ?? [])[0]?.volumeId ?? null,
      networkVolumeName: mountedStorage?.volumeName ?? null,
      networkVolumeSizeGb: mountedStorage?.sizeGb ?? null,
      globalVolumeId: mountedGlobal?.volumeId ?? (pod.globalMounts ?? [])[0]?.volumeId ?? null,
      globalVolumeName: mountedGlobal?.volumeName ?? null,
      globalVolumeMountPath: mountedGlobal?.mountPath ?? (pod.globalMounts ?? [])[0]?.path ?? null,
      needsModelDownload: needsDownload,
      requiredDiskGb: diskPlan.workspaceVolumeGb,
      estimatedProvisioningSec: estProvSec,
      measuredCostPerSceneUsd: scored.measuredCostPerSceneUsd,
      estimatedSessionCost: scored.estimatedSessionCost,
      hardware,
      validationStatus: scored.validationStatus,
      requiresTechnicalValidation: scored.validationStatus !== 'validated',
      telemetry,
      score: scored.score + (statusUpper === 'RUNNING' ? 50 : 0) + (podReady ? 20 : 0),
      scoreBreakdown: scored.breakdown,
      selectionReasons: reasons,
      summaryReason: reasons.slice(0, 2).join(' · '),
    })
  }

  for (const pod of input.pods) {
    if (isDedicatedLipsyncPodName(pod.name)) continue
    const statusUpper = String(pod.status ?? '').toUpperCase()
    const isAtlasManaged =
      managedIdSet.has(pod.id) || Boolean(input.isAtlasManagedPodName?.(pod.name))
    const isExplicitlyAuthorized = Boolean(authorizedIdSet?.has(pod.id))

    if (!isAtlasManaged && !isExplicitlyAuthorized) {
      if (
        (statusUpper === 'RUNNING' || statusUpper === 'STARTING' || statusUpper === 'PROVISIONING') &&
        pod.hasComfyPort
      ) {
        userRunningFallbackPods.push(pod)
      }
      continue
    }

    evaluatePodForTier1(pod, isAtlasManaged ? 'atlas' : 'authorized')
  }
  tier1Candidates.sort((a, b) => b.score - a.score || a.confirmedHourlyPriceUsd - b.confirmedHourlyPriceUsd)

  if (tier1Candidates.length > 0) {
    priorityNotes.push(
      `Prioridade 1 atendida: ${tier1Candidates.length} Pod(s) compatível(is) ativo(s) disponível(is) para reaproveitamento.`,
    )
  }

  // =========================================================================
  // PRÉ-FILTRO DE GPUs ELEGÍVEIS NO CATÁLOGO GLOBAL (PREÇO REAL + TÉCNICO)
  // =========================================================================
  type EligibleCatalogGpu = {
    entry: RunpodGpuCatalogEntry
    hardware: GpuHardwareSpec
    price: number
    cloud: 'SECURE' | 'COMMUNITY'
    priceSource: 'catalog_secure' | 'catalog_community'
    telemetry: GpuTelemetrySummary | null
    globalAvailability: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE' | 'UNKNOWN'
  }

  const eligibleCatalogGpus: EligibleCatalogGpu[] = []
  for (const gpu of input.gpuCatalog) {
    const gpuDisplay = gpu.name || gpu.id
    if (!matchesExplicitGpuFilter(gpu.id, gpuDisplay, input.explicitGpuFilter)) {
      discarded.push({
        targetType: 'gpu',
        gpuId: gpu.id,
        displayName: gpuDisplay,
        dataCenterId: null,
        podId: null,
        vramGb: gpu.memoryGb,
        priceUsd: gpu.securePrice ?? gpu.communityPrice,
        reasonCode: 'DISALLOWED_BY_EXPLICIT_FILTER',
        reason: `GPU fora do filtro explícito informado na requisição.`,
      })
      continue
    }

    const hardware = resolveGpuHardwareProfile(gpu.id, gpu.name, gpu.memoryGb)
    const telemetry = lookupTelemetry(input.telemetryByGpu, gpu.id, gpu.name)
    const tech = assessGpuTechnicalEligibility(hardware, {
      workflowPreset: input.workflowPreset,
      minVramGb,
      telemetry,
    })
    if (!tech.eligible) {
      discarded.push({
        targetType: 'gpu',
        gpuId: gpu.id,
        displayName: gpuDisplay,
        dataCenterId: null,
        podId: null,
        vramGb: hardware.vramGb,
        priceUsd: gpu.securePrice ?? gpu.communityPrice,
        reasonCode: tech.reasonCode ?? 'INCOMPATIBLE_ARCHITECTURE',
        reason: tech.reason ?? 'GPU tecnicamente incompatível.',
      })
      continue
    }

    const resolvedPrice = resolveConfirmedCatalogPrice(gpu, preferredCloud, effectiveMaxUsdPerHour)
    if (!resolvedPrice) {
      discarded.push({
        targetType: 'gpu',
        gpuId: gpu.id,
        displayName: gpuDisplay,
        dataCenterId: null,
        podId: null,
        vramGb: hardware.vramGb,
        priceUsd: null,
        reasonCode: 'UNCONFIRMED_PRICE',
        reason: `Preço real/hora de ${gpuDisplay} não confirmado pela API do RunPod (contratação bloqueada).`,
      })
      continue
    }

    if (resolvedPrice.price > effectiveMaxUsdPerHour + RUNPOD_PRICE_EPSILON) {
      discarded.push({
        targetType: 'gpu',
        gpuId: gpu.id,
        displayName: gpuDisplay,
        dataCenterId: null,
        podId: null,
        vramGb: hardware.vramGb,
        priceUsd: resolvedPrice.price,
        reasonCode: 'OVER_MAX_PRICE',
        reason: `Preço real US$ ${resolvedPrice.price.toFixed(2)}/h ultrapassa o limite máximo de US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h.`,
      })
      continue
    }

    eligibleCatalogGpus.push({
      entry: gpu,
      hardware,
      price: resolvedPrice.price,
      cloud: resolvedPrice.cloud,
      priceSource: resolvedPrice.priceSource,
      telemetry,
      globalAvailability: normalizeAvailability(gpu.availability),
    })
  }

  // Mapa de disponibilidade por datacenter -> gpuId (lowercase + chave normalizada)
  const dcMap = new Map<string, RunpodDatacenterCatalogEntry>()
  const dcGpuAvailability = new Map<string, Map<string, 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE' | 'UNKNOWN'>>()
  for (const dc of input.dataCenters) {
    const dcId = dc.id.trim().toUpperCase()
    if (!dcId) continue
    dcMap.set(dcId, dc)
    const inner = new Map<string, 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE' | 'UNKNOWN'>()
    for (const row of dc.gpuAvailability ?? []) {
      const norm = normalizeAvailability(row.availability)
      if (row.id) {
        inner.set(row.id.trim().toLowerCase(), norm)
        const k = normalizeGpuMatchKey(row.id)
        if (k && !inner.has(k)) inner.set(k, norm)
      }
      if (row.name) {
        inner.set(row.name.trim().toLowerCase(), norm)
        const k = normalizeGpuMatchKey(row.name)
        if (k && !inner.has(k)) inner.set(k, norm)
      }
    }
    dcGpuAvailability.set(dcId, inner)
  }

  const lookupDcAvail = (dcId: string, gpu: RunpodGpuCatalogEntry): 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE' | 'UNKNOWN' | null => {
    const inner = dcGpuAvailability.get(dcId.trim().toUpperCase())
    if (!inner || inner.size === 0) return null
    return (
      inner.get(gpu.id.trim().toLowerCase()) ??
      inner.get(gpu.name.trim().toLowerCase()) ??
      inner.get(normalizeGpuMatchKey(gpu.id)) ??
      inner.get(normalizeGpuMatchKey(gpu.name)) ??
      null
    )
  }

  // =========================================================================
  // PRIORIDADE 2 — GPUs DISPONÍVEIS NO DATACENTER DO STORAGE COMPATÍVEL
  // =========================================================================
  const tier2Candidates: RunpodSelectionDecisionCandidate[] = []
  const storageDcUpper = effectiveStorage?.dataCenterId?.trim().toUpperCase() ?? null
  let storageFallbackReason: string | null = null

  if (!useNetworkVolume) {
    storageFallbackReason = null
  } else if (!effectiveStorage) {
    storageFallbackReason = allVolumes.some((v) => v.isLegacyLtx25)
      ? 'Apenas o volume legado AtlasStudio-LTX25 existe na conta (proibido para LTX-2.3 sem autorização explícita).'
      : `Nenhum Network Volume compatível com LTX-2.3 (${preferredStorageName}) foi encontrado na conta RunPod.`
  }

  if (effectiveStorage && storageDcUpper && (!explicitDcSet || explicitDcSet.has(storageDcUpper))) {
    const storageDcEntry = dcMap.get(storageDcUpper)
    const anyDcHasCatalog = input.dataCenters.some((dc) => (dc.gpuAvailability?.length ?? 0) > 0)
    const hasDcCatalog = Boolean(
      storageDcEntry && ((storageDcEntry.gpuAvailability?.length ?? 0) > 0 || anyDcHasCatalog),
    )
    const tier2SecureCandidates: RunpodSelectionDecisionCandidate[] = []
    const tier2CommunityCandidates: RunpodSelectionDecisionCandidate[] = []
    const tier2DeferredSecureRejections: RunpodDiscardedCandidate[] = []

    for (const item of eligibleCatalogGpus) {
      const dcAvail = hasDcCatalog
        ? lookupDcAvail(storageDcUpper, item.entry)
        : item.globalAvailability
      if (dcAvail == null || dcAvail === 'NONE') {
        if (hasDcCatalog) {
          discarded.push({
            targetType: 'gpu',
            gpuId: item.entry.id,
            displayName: item.entry.name || item.entry.id,
            dataCenterId: effectiveStorage.dataCenterId,
            podId: null,
            vramGb: item.hardware.vramGb,
            priceUsd: item.price,
            reasonCode: 'UNAVAILABLE',
            reason: `Indisponível no datacenter do storage (${effectiveStorage.dataCenterId}).`,
          })
        }
        continue
      }

      // Network Volumes do RunPod exigem Secure Cloud na prática — prioriza sempre preço SECURE <= teto;
      // só recorre a COMMUNITY <= teto em Prioridade 2 quando nenhuma GPU SECURE elegível existe no DC.
      const securePriceForVolume = resolveConfirmedCatalogPrice(item.entry, 'SECURE', effectiveMaxUsdPerHour)
      const useSecurePrice =
        securePriceForVolume != null &&
        securePriceForVolume.price <= effectiveMaxUsdPerHour + RUNPOD_PRICE_EPSILON

      const candidateCloud: 'SECURE' | 'COMMUNITY' = useSecurePrice ? 'SECURE' : item.cloud
      const candidatePrice = useSecurePrice ? securePriceForVolume.price : item.price
      const candidatePriceSource: RunpodSelectionDecisionCandidate['priceSource'] = useSecurePrice
        ? 'catalog_secure'
        : item.priceSource

      if (!useSecurePrice && candidateCloud !== 'COMMUNITY') {
        if (hasDcCatalog) {
          discarded.push({
            targetType: 'gpu',
            gpuId: item.entry.id,
            displayName: item.entry.name || item.entry.id,
            dataCenterId: effectiveStorage.dataCenterId,
            podId: null,
            vramGb: item.hardware.vramGb,
            priceUsd: securePriceForVolume?.price ?? null,
            reasonCode: securePriceForVolume ? 'OVER_MAX_PRICE' : 'UNCONFIRMED_PRICE',
            reason: securePriceForVolume
              ? `Preço Secure Cloud em ${effectiveStorage.dataCenterId} (US$ ${securePriceForVolume.price.toFixed(2)}/h, exigido para Network Volume) ultrapassa o limite de US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h.`
              : `Sem preço Secure Cloud confirmado em ${effectiveStorage.dataCenterId} para montar Network Volume.`,
          })
        }
        continue
      }

      const estProvSec = item.telemetry?.avgProvisioningSecWithStorage ?? 75
      const scored = scoreEligibleCandidate({
        priorityTier: 2,
        hardware: item.hardware,
        hourlyPriceUsd: candidatePrice,
        maxUsdPerHour: effectiveMaxUsdPerHour,
        availability: dcAvail,
        needsModelDownload: false,
        estimatedProvisioningSec: estProvSec,
        workflowPreset: input.workflowPreset,
        strategy,
        telemetry: item.telemetry,
        sceneCountEstimate,
      })

      const reasons = [
        `Prioridade 2 — Volume persistente "${effectiveStorage.volumeName}" (${effectiveStorage.volumeId}) em ${effectiveStorage.dataCenterId} (modelos reutilizados após verificação de integridade)`,
        `${item.entry.name || item.entry.id} · ${item.hardware.vramGb ?? '?'} GB VRAM · US$ ${candidatePrice.toFixed(2)}/h (${candidateCloud === 'SECURE' ? 'Secure Cloud' : 'Community Cloud'}) · disp. ${dcAvail}`,
        item.hardware.hardwareSummary,
        ...(scored.validationStatus === 'unvalidated'
          ? ['GPU nova/ainda não avaliada: passará por validação técnica antes dos renders']
          : ['GPU validada pelo Atlas em execuções anteriores']),
        ...(scored.measuredCostPerSceneUsd != null
          ? [`Histórico Atlas: US$ ${scored.measuredCostPerSceneUsd.toFixed(3)}/cena · ~${Math.round(item.telemetry?.avgRenderSecPerScene ?? 0)}s/cena`]
          : []),
      ]

      const candidateObj: RunpodSelectionDecisionCandidate = {
        priorityTier: 2,
        mode: 'provision_with_storage',
        gpuId: item.entry.id,
        gpuDisplayName: item.entry.name || item.entry.id,
        vramGb: item.hardware.vramGb,
        dataCenterId: effectiveStorage.dataCenterId,
        cloud: candidateCloud,
        confirmedHourlyPriceUsd: candidatePrice,
        priceSource: candidatePriceSource,
        availability: dcAvail,
        podId: null,
        podName: null,
        podStatus: null,
        podComfyUrl: null,
        networkVolumeId: effectiveStorage.volumeId,
        networkVolumeName: effectiveStorage.volumeName,
        networkVolumeSizeGb: effectiveStorage.sizeGb,
        globalVolumeId: null,
        globalVolumeName: null,
        globalVolumeMountPath: null,
        needsModelDownload: false,
        requiredDiskGb: diskPlan.containerDiskGb,
        estimatedProvisioningSec: estProvSec,
        measuredCostPerSceneUsd: scored.measuredCostPerSceneUsd,
        estimatedSessionCost: scored.estimatedSessionCost,
        hardware: item.hardware,
        validationStatus: scored.validationStatus,
        requiresTechnicalValidation: scored.validationStatus !== 'validated',
        telemetry: item.telemetry,
        score: scored.score,
        scoreBreakdown: scored.breakdown,
        selectionReasons: reasons,
        summaryReason: reasons.slice(0, 2).join(' · '),
      }

      if (useSecurePrice) {
        tier2SecureCandidates.push(candidateObj)
      } else {
        tier2CommunityCandidates.push(candidateObj)
        tier2DeferredSecureRejections.push({
          targetType: 'gpu',
          gpuId: item.entry.id,
          displayName: item.entry.name || item.entry.id,
          dataCenterId: effectiveStorage.dataCenterId,
          podId: null,
          vramGb: item.hardware.vramGb,
          priceUsd: securePriceForVolume?.price ?? candidatePrice,
          reasonCode: securePriceForVolume ? 'OVER_MAX_PRICE' : 'UNCONFIRMED_PRICE',
          reason: securePriceForVolume
            ? `Preço Secure Cloud em ${effectiveStorage.dataCenterId} (US$ ${securePriceForVolume.price.toFixed(2)}/h, exigido para Network Volume) ultrapassa o limite de US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h; priorizando GPUs Secure Cloud elegíveis.`
            : `Sem preço Secure Cloud confirmado em ${effectiveStorage.dataCenterId} para montar Network Volume; priorizando GPUs Secure Cloud elegíveis.`,
        })
      }
    }

    const sortTier2 = (a: RunpodSelectionDecisionCandidate, b: RunpodSelectionDecisionCandidate) =>
      highVramPreferenceBand(b, input.workflowPreset) - highVramPreferenceBand(a, input.workflowPreset) ||
      b.score - a.score ||
      availabilityRank(b.availability) - availabilityRank(a.availability) ||
      a.confirmedHourlyPriceUsd - b.confirmedHourlyPriceUsd

    // Network Volumes do RunPod exigem Secure Cloud obrigatoriamente: JAMAIS promover candidatos
    // COMMUNITY para Prioridade 2 com Network Volume, pois o provisionamento usa SECURE e poderia
    // ultrapassar silenciosamente o teto absoluto de US$ 1,11/h.
    if (tier2SecureCandidates.length > 0) {
      tier2SecureCandidates.sort(sortTier2)
      tier2Candidates.push(...tier2SecureCandidates)
    }
    if (tier2DeferredSecureRejections.length > 0) {
      discarded.push(...tier2DeferredSecureRejections)
    }

    if (tier2Candidates.length === 0) {
      storageFallbackReason = `Volume persistente "${effectiveStorage.volumeName}" (${effectiveStorage.volumeId}) em ${effectiveStorage.dataCenterId} indisponível no momento: nenhuma GPU elegível (≤ US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h, VRAM ≥ ${minVramGb} GB) com disponibilidade em ${effectiveStorage.dataCenterId}.`
      priorityNotes.push(
        `${storageFallbackReason} Buscando alternativa em outros datacenters (exigirá download dos modelos).`,
      )
    }
  } else if (effectiveStorage && storageDcUpper && explicitDcSet && !explicitDcSet.has(storageDcUpper)) {
    storageFallbackReason = `Datacenter ${effectiveStorage.dataCenterId} do volume "${effectiveStorage.volumeName}" (${effectiveStorage.volumeId}) foi excluído pelo filtro explícito de datacenters.`
  }

  // =========================================================================
  // PRIORIDADE 3 — OUTROS DATACENTERS DO RUNPOD (GLOBAL VOLUME OU DISCO TEMPORÁRIO)
  // =========================================================================
  const tier3Candidates: RunpodSelectionDecisionCandidate[] = []
  const tier3GlobalDiskGb = 80
  const otherDcs = input.dataCenters.filter((dc) => {
    const dcUpper = dc.id.trim().toUpperCase()
    if (!dcUpper) return false
    if (storageDcUpper && dcUpper === storageDcUpper) return false
    if (explicitDcSet && !explicitDcSet.has(dcUpper)) return false
    return true
  })

  if (otherDcs.length > 0) {
    // Para cada GPU elegível, encontra os melhores datacenters disponíveis
    for (const item of eligibleCatalogGpus) {
      const availableDcsForGpu: Array<{ dc: RunpodDatacenterCatalogEntry; avail: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN' }> = []
      for (const dc of otherDcs) {
        const av = lookupDcAvail(dc.id, item.entry)
        if (av && av !== 'NONE') {
          availableDcsForGpu.push({ dc, avail: av })
        }
      }
      if (availableDcsForGpu.length === 0) continue

      availableDcsForGpu.sort((a, b) => availabilityRank(b.avail) - availabilityRank(a.avail) || a.dc.id.localeCompare(b.dc.id))
      for (const { dc, avail } of availableDcsForGpu) {
        const hasGlobalVol = Boolean(effectiveGlobalVolume)
        const estProvSec = hasGlobalVol
          ? (item.telemetry?.avgProvisioningSecWithStorage ?? 180)
          : (item.telemetry?.avgProvisioningSecWithoutStorage ?? 360)
        const scored = scoreEligibleCandidate({
          priorityTier: 3,
          hardware: item.hardware,
          hourlyPriceUsd: item.price,
          maxUsdPerHour: effectiveMaxUsdPerHour,
          availability: avail,
          needsModelDownload: !hasGlobalVol,
          estimatedProvisioningSec: estProvSec,
          workflowPreset: input.workflowPreset,
          strategy,
          telemetry: item.telemetry,
          sceneCountEstimate,
        })

        const reasons = [
          hasGlobalVol
            ? `Prioridade 3 — Global Volume "${effectiveGlobalVolume!.volumeName}" (${effectiveGlobalVolume!.volumeId} · ${effectiveGlobalVolume!.mountPath}) em ${dc.id}${dc.region ? ` · ${dc.region}` : ''} copiado para SSD NVMe local de ${tier3GlobalDiskGb} GB`
            : `Prioridade 3 — ${useNetworkVolume ? 'Outro datacenter' : 'Disco temporário'} (${dc.id}${dc.region ? ` · ${dc.region}` : ''}) de ${diskPlan.workspaceVolumeGb} GB com download automático dos modelos`,
          `${item.entry.name || item.entry.id} · ${item.hardware.vramGb ?? '?'} GB VRAM · US$ ${item.price.toFixed(2)}/h · disp. ${avail}`,
          item.hardware.hardwareSummary,
          ...(isHighVramLtxPreset(input.workflowPreset) && (item.hardware.vramGb ?? 0) >= 48
            ? [
                input.workflowPreset === 'ltx-2.3-hq-a'
                  ? 'Requisito ≥ 48 GB VRAM + FP8 nativo atendido para LTX-2.3 HQ-A (folga sem offload de memória)'
                  : `Requisito ≥ 48 GB VRAM + FP8 nativo atendido para ${input.workflowPreset.toUpperCase()} (folga sem offload de memória)`,
              ]
            : []),
          ...(scored.validationStatus === 'unvalidated'
            ? ['GPU nova/ainda não avaliada: passará por validação técnica antes dos renders']
            : ['GPU validada pelo Atlas em execuções anteriores']),
          ...(scored.measuredCostPerSceneUsd != null
            ? [`Histórico Atlas: US$ ${scored.measuredCostPerSceneUsd.toFixed(3)}/cena`]
            : []),
        ]

        tier3Candidates.push({
          priorityTier: 3,
          mode: 'provision_other_datacenter',
          gpuId: item.entry.id,
          gpuDisplayName: item.entry.name || item.entry.id,
          vramGb: item.hardware.vramGb,
          dataCenterId: dc.id,
          cloud: item.cloud,
          confirmedHourlyPriceUsd: item.price,
          priceSource: item.priceSource,
          availability: avail,
          podId: null,
          podName: null,
          podStatus: null,
          podComfyUrl: null,
          networkVolumeId: null,
          networkVolumeName: null,
          networkVolumeSizeGb: null,
          globalVolumeId: effectiveGlobalVolume?.volumeId ?? null,
          globalVolumeName: effectiveGlobalVolume?.volumeName ?? null,
          globalVolumeMountPath: effectiveGlobalVolume?.mountPath ?? null,
          needsModelDownload: !hasGlobalVol,
          requiredDiskGb: hasGlobalVol ? tier3GlobalDiskGb : diskPlan.workspaceVolumeGb,
          estimatedProvisioningSec: estProvSec,
          measuredCostPerSceneUsd: scored.measuredCostPerSceneUsd,
          estimatedSessionCost: scored.estimatedSessionCost,
          hardware: item.hardware,
          validationStatus: scored.validationStatus,
          requiresTechnicalValidation: scored.validationStatus !== 'validated',
          telemetry: item.telemetry,
          score: scored.score,
          scoreBreakdown: scored.breakdown,
          selectionReasons: reasons,
          summaryReason: reasons.slice(0, 2).join(' · '),
        })
      }
    }
  }

  // Fallback global POR GPU: quando /v2/catalog/datacenters veio vazio, omitiu uma GPU ou reportou NONE
  // em todos os DCs Secure listados mas /v2/catalog/gpus reporta disponibilidade global !== NONE
  // (ex.: Community Cloud ou DC novo ainda fora do mapa), emite candidato auto-DC para essa GPU elegível.
  const allExplicitDcsInCatalog =
    explicitDcSet != null &&
    explicitDcSet.size > 0 &&
    Array.from(explicitDcSet).every((dcId) => dcMap.has(dcId))

  for (const item of eligibleCatalogGpus) {
    const alreadyPresentInTier2Or3 =
      tier2Candidates.some((c) => c.gpuId === item.entry.id) ||
      tier3Candidates.some((c) => c.gpuId === item.entry.id)
    if (alreadyPresentInTier2Or3) continue
    if (allExplicitDcsInCatalog) continue

    if (item.globalAvailability === 'NONE') {
      if (input.dataCenters.length === 0) {
        discarded.push({
          targetType: 'gpu',
          gpuId: item.entry.id,
          displayName: item.entry.name || item.entry.id,
          dataCenterId: null,
          podId: null,
          vramGb: item.hardware.vramGb,
          priceUsd: item.price,
          reasonCode: 'UNAVAILABLE',
          reason: `Sem disponibilidade global reportada no catálogo RunPod.`,
        })
      }
      continue
    }

    // Se todos os DCs Secure retornaram NONE para esta GPU e há preço Community <= teto, prioriza Community no auto-DC
    const secureDcsReportedNone = input.dataCenters.length > 0
    const communityFallback =
      secureDcsReportedNone && preferredCloud === 'ANY'
        ? resolveConfirmedCatalogPrice(item.entry, 'COMMUNITY', effectiveMaxUsdPerHour)
        : null
    const useCommunityAuto =
      communityFallback != null &&
      communityFallback.price <= effectiveMaxUsdPerHour + RUNPOD_PRICE_EPSILON
    const effCloud = useCommunityAuto ? 'COMMUNITY' : item.cloud
    const effPrice = useCommunityAuto ? communityFallback.price : item.price
    const effPriceSource: RunpodSelectionDecisionCandidate['priceSource'] = useCommunityAuto
      ? 'catalog_community'
      : item.priceSource

    const hasGlobalVol = Boolean(effectiveGlobalVolume)
    const estProvSec = hasGlobalVol
      ? (item.telemetry?.avgProvisioningSecWithStorage ?? 180)
      : (item.telemetry?.avgProvisioningSecWithoutStorage ?? 360)
    const scored = scoreEligibleCandidate({
      priorityTier: 3,
      hardware: item.hardware,
      hourlyPriceUsd: effPrice,
      maxUsdPerHour: effectiveMaxUsdPerHour,
      availability: item.globalAvailability,
      needsModelDownload: !hasGlobalVol,
      estimatedProvisioningSec: estProvSec,
      workflowPreset: input.workflowPreset,
      strategy,
      telemetry: item.telemetry,
      sceneCountEstimate,
    })

    const reasons = [
      hasGlobalVol
        ? `Prioridade 3 — Datacenter automático RunPod (${effCloud === 'COMMUNITY' ? 'Community Cloud' : 'Secure Cloud'}) com Global Volume "${effectiveGlobalVolume!.volumeName}" (${effectiveGlobalVolume!.volumeId} · ${effectiveGlobalVolume!.mountPath}) copiado para SSD NVMe local de ${tier3GlobalDiskGb} GB`
        : `Prioridade 3 — Datacenter automático RunPod (${effCloud === 'COMMUNITY' ? 'Community Cloud' : 'Secure Cloud'}) com disco temporário de ${diskPlan.workspaceVolumeGb} GB e preparo automático`,
      `${item.entry.name || item.entry.id} · ${item.hardware.vramGb ?? '?'} GB VRAM · US$ ${effPrice.toFixed(2)}/h · disp. ${item.globalAvailability}`,
      item.hardware.hardwareSummary,
    ]

    tier3Candidates.push({
      priorityTier: 3,
      mode: 'provision_other_datacenter',
      gpuId: item.entry.id,
      gpuDisplayName: item.entry.name || item.entry.id,
      vramGb: item.hardware.vramGb,
      dataCenterId: input.explicitDataCenterFilter?.find((d) => d.trim())?.trim() ?? null,
      cloud: effCloud,
      confirmedHourlyPriceUsd: effPrice,
      priceSource: effPriceSource,
      availability: item.globalAvailability,
      podId: null,
      podName: null,
      podStatus: null,
      podComfyUrl: null,
      networkVolumeId: null,
      networkVolumeName: null,
      networkVolumeSizeGb: null,
      globalVolumeId: effectiveGlobalVolume?.volumeId ?? null,
      globalVolumeName: effectiveGlobalVolume?.volumeName ?? null,
      globalVolumeMountPath: effectiveGlobalVolume?.mountPath ?? null,
      needsModelDownload: !hasGlobalVol,
      requiredDiskGb: hasGlobalVol ? tier3GlobalDiskGb : diskPlan.workspaceVolumeGb,
      estimatedProvisioningSec: estProvSec,
      measuredCostPerSceneUsd: scored.measuredCostPerSceneUsd,
      estimatedSessionCost: scored.estimatedSessionCost,
      hardware: item.hardware,
      validationStatus: scored.validationStatus,
      requiresTechnicalValidation: scored.validationStatus !== 'validated',
      telemetry: item.telemetry,
      score: scored.score,
      scoreBreakdown: scored.breakdown,
      selectionReasons: reasons,
      summaryReason: reasons.slice(0, 2).join(' · '),
    })
  }

  tier3Candidates.sort(
    (a, b) =>
      highVramPreferenceBand(b, input.workflowPreset) - highVramPreferenceBand(a, input.workflowPreset) ||
      b.score - a.score ||
      availabilityRank(b.availability) - availabilityRank(a.availability) ||
      a.confirmedHourlyPriceUsd - b.confirmedHourlyPriceUsd,
  )

  // Registra GPUs elegíveis que estavam sem disponibilidade em nenhum datacenter
  for (const item of eligibleCatalogGpus) {
    const appearedInTier2Or3 =
      tier2Candidates.some((c) => c.gpuId === item.entry.id) ||
      tier3Candidates.some((c) => c.gpuId === item.entry.id)
    if (!appearedInTier2Or3 && !discarded.some((d) => d.gpuId === item.entry.id && d.reasonCode === 'UNAVAILABLE')) {
      discarded.push({
        targetType: 'gpu',
        gpuId: item.entry.id,
        displayName: item.entry.name || item.entry.id,
        dataCenterId: null,
        podId: null,
        vramGb: item.hardware.vramGb,
        priceUsd: item.price,
        reasonCode: 'UNAVAILABLE',
        reason: `Sem disponibilidade em nenhum datacenter RunPod no momento.`,
      })
    }
  }

  // Proteção absoluta: NUNCA apropriar Pods manuais não gerenciados pelo Atlas (nem quando o catálogo
  // de GPUs estiver temporariamente vazio ou indisponível).
  for (const pod of userRunningFallbackPods) {
    discarded.push({
      targetType: 'pod',
      gpuId: pod.gpuType ?? 'desconhecida',
      displayName: pod.name,
      dataCenterId: pod.dataCenterId,
      podId: pod.id,
      vramGb: pod.gpuMemoryGb,
      priceUsd: pod.costPerHr,
      reasonCode: 'NOT_ATLAS_MANAGED',
      reason: 'Pod manual não gerenciado pelo Atlas preservado intacto (fora do escopo de reutilização automática).',
    })
  }

  const allCandidates = [...tier1Candidates, ...tier2Candidates, ...tier3Candidates]
  const selected = allCandidates[0] ?? null

  if (!selected) {
    priorityNotes.push(
      `Nenhuma GPU elegível disponível no momento (teto US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h · VRAM ≥ ${minVramGb} GB). O Atlas aguardará e consultará novamente automaticamente.`,
    )
  }

  return {
    evaluatedAt,
    workflowPreset: input.workflowPreset,
    minVramGb,
    effectiveMaxUsdPerHour,
    absoluteMaxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
    strategy,
    useNetworkVolume,
    preferredStorageName,
    compatibleStorage,
    allVolumes,
    useGlobalVolume,
    preferredGlobalVolumeName,
    compatibleGlobalVolume,
    allGlobalVolumes,
    storageFallbackReason:
      selected?.mode === 'provision_with_storage' || (selected?.mode === 'reuse_active_pod' && Boolean(selected.networkVolumeId))
        ? null
        : storageFallbackReason,
    selected,
    candidates: allCandidates,
    discarded,
    priorityNotes,
  }
}

/**
 * Revalidação financeira obrigatória IMEDIATAMENTE antes da contratação de um Pod.
 * Nunca contrata se o preço não puder ser confirmado ou se ultrapassar US$ 1,11/h (ou limite menor configurado).
 */
export function revalidateGpuPriceBeforeProvisioning(input: {
  gpuId: string
  cloud: 'SECURE' | 'COMMUNITY'
  liveCatalog: RunpodGpuCatalogEntry[]
  maxUsdPerHour?: number | null
}): {
  ok: boolean
  confirmedPriceUsd: number | null
  effectiveMaxUsdPerHour: number
  reasonCode?: 'UNCONFIRMED_PRICE' | 'OVER_MAX_PRICE' | 'UNAVAILABLE'
  message: string
} {
  const effectiveMaxUsdPerHour = clampRunpodMaxUsdPerHour(input.maxUsdPerHour)
  const hit = input.liveCatalog.find(
    (g) =>
      g.id.trim().toLowerCase() === input.gpuId.trim().toLowerCase() ||
      g.name.trim().toLowerCase() === input.gpuId.trim().toLowerCase() ||
      normalizeGpuMatchKey(g.id) === normalizeGpuMatchKey(input.gpuId) ||
      normalizeGpuMatchKey(g.name) === normalizeGpuMatchKey(input.gpuId),
  )
  if (!hit) {
    return {
      ok: false,
      confirmedPriceUsd: null,
      effectiveMaxUsdPerHour,
      reasonCode: 'UNCONFIRMED_PRICE',
      message: `Revalidação pré-provisionamento falhou: GPU "${input.gpuId}" ausente no catálogo ao vivo da RunPod (preço não confirmado).`,
    }
  }
  const avail = normalizeAvailability(hit.availability)
  if (avail === 'NONE') {
    return {
      ok: false,
      confirmedPriceUsd: null,
      effectiveMaxUsdPerHour,
      reasonCode: 'UNAVAILABLE',
      message: `Revalidação pré-provisionamento: GPU "${hit.name || hit.id}" ficou indisponível no catálogo ao vivo.`,
    }
  }
  const rawPrice = input.cloud === 'COMMUNITY' ? hit.communityPrice : hit.securePrice
  const confirmedPriceUsd =
    typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null
  if (confirmedPriceUsd == null) {
    return {
      ok: false,
      confirmedPriceUsd: null,
      effectiveMaxUsdPerHour,
      reasonCode: 'UNCONFIRMED_PRICE',
      message: `Revalidação pré-provisionamento bloqueada: preço efetivo (${input.cloud}) de "${hit.name || hit.id}" não pôde ser confirmado.`,
    }
  }
  if (
    confirmedPriceUsd > effectiveMaxUsdPerHour + RUNPOD_PRICE_EPSILON ||
    confirmedPriceUsd > RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR + RUNPOD_PRICE_EPSILON
  ) {
    return {
      ok: false,
      confirmedPriceUsd,
      effectiveMaxUsdPerHour,
      reasonCode: 'OVER_MAX_PRICE',
      message: `Revalidação pré-provisionamento bloqueada: "${hit.name || hit.id}" está em US$ ${confirmedPriceUsd.toFixed(2)}/h, acima do teto máximo de US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h.`,
    }
  }
  return {
    ok: true,
    confirmedPriceUsd,
    effectiveMaxUsdPerHour,
    message: `Preço confirmado imediatamente antes da contratação: ${hit.name || hit.id} a US$ ${confirmedPriceUsd.toFixed(2)}/h (≤ US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h).`,
  }
}

/** Revalidação financeira obrigatória imediatamente antes de iniciar/reutilizar um Pod existente. */
export function revalidateExistingPodPrice(input: {
  podId: string
  podName: string
  costPerHr: number | null | undefined
  maxUsdPerHour?: number | null
}): {
  ok: boolean
  confirmedPriceUsd: number | null
  effectiveMaxUsdPerHour: number
  reasonCode?: 'UNCONFIRMED_PRICE' | 'OVER_MAX_PRICE'
  message: string
} {
  const effectiveMaxUsdPerHour = clampRunpodMaxUsdPerHour(input.maxUsdPerHour)
  const price =
    typeof input.costPerHr === 'number' && Number.isFinite(input.costPerHr) && input.costPerHr > 0
      ? input.costPerHr
      : null
  if (price == null) {
    return {
      ok: false,
      confirmedPriceUsd: null,
      effectiveMaxUsdPerHour,
      reasonCode: 'UNCONFIRMED_PRICE',
      message: `Preço horário do Pod "${input.podName}" (${input.podId}) não confirmado pela API RunPod.`,
    }
  }
  if (
    price > effectiveMaxUsdPerHour + RUNPOD_PRICE_EPSILON ||
    price > RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR + RUNPOD_PRICE_EPSILON
  ) {
    return {
      ok: false,
      confirmedPriceUsd: price,
      effectiveMaxUsdPerHour,
      reasonCode: 'OVER_MAX_PRICE',
      message: `Pod "${input.podName}" custa US$ ${price.toFixed(2)}/h, acima do teto absoluto de US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h.`,
    }
  }
  return {
    ok: true,
    confirmedPriceUsd: price,
    effectiveMaxUsdPerHour,
    message: `Preço confirmado do Pod "${input.podName}": US$ ${price.toFixed(2)}/h (≤ US$ ${effectiveMaxUsdPerHour.toFixed(2)}/h).`,
  }
}

/** Constrói estado live padrão / a partir de um `RunpodSelectionPlan` para exibição imediata na UI. */
export function buildRunpodGpuSelectionLiveStateFromPlan(
  plan: RunpodSelectionPlan,
  overrides: Partial<RunpodGpuSelectionLiveState> = {},
): RunpodGpuSelectionLiveState {
  const sel = plan.selected
  const storageMode: RunpodGpuSelectionLiveState['storageMode'] = !sel
    ? 'none'
    : sel.mode === 'reuse_active_pod'
      ? 'reuse_active_pod'
      : sel.mode === 'provision_with_storage'
        ? 'network_volume'
        : sel.globalVolumeId
          ? 'global_volume'
          : 'ephemeral_other_dc'

  const storageSummary = sel?.networkVolumeName
    ? `Volume persistente ${sel.networkVolumeName} (${sel.networkVolumeId ?? 'id n/d'} · ${sel.networkVolumeSizeGb ?? '?'} GB · ${sel.dataCenterId ?? 'DC'})`
    : sel?.globalVolumeId
      ? `Volume Global ${sel.globalVolumeName ?? plan.preferredGlobalVolumeName ?? 'AtlasStudio-LTX23-Global'} (${sel.globalVolumeId} · ${sel.globalVolumeMountPath ?? '/workspace-global'} · cópia para SSD NVMe local ${sel.requiredDiskGb} GB)`
      : plan.compatibleGlobalVolume && !plan.useNetworkVolume
        ? `Volume Global ${plan.compatibleGlobalVolume.volumeName} (${plan.compatibleGlobalVolume.volumeId} · ${plan.compatibleGlobalVolume.mountPath} · qualquer datacenter · 100 GB grátis)`
        : plan.compatibleStorage
          ? `${plan.compatibleStorage.volumeName} (${plan.compatibleStorage.volumeId} · ${plan.compatibleStorage.sizeGb ?? '?'} GB · ${plan.compatibleStorage.dataCenterId ?? 'DC'})${sel?.mode === 'provision_other_datacenter' ? ` — ${plan.storageFallbackReason || 'sem GPU elegível neste DC; usando disco temporário'}` : ''}`
          : plan.useNetworkVolume
            ? `Storage preferencial "${plan.preferredStorageName}" não detectado na conta (usará disco temporário ${sel?.requiredDiskGb ?? 80} GB)`
            : `Disco temporário efêmero (${sel?.requiredDiskGb ?? 80} GB · mínimo ≥ ${plan.minVramGb} GB)`

  const discardedHighlights = plan.discarded
    .slice(0, 6)
    .map((d) => `${d.displayName}${d.priceUsd != null ? ` (US$ ${d.priceUsd.toFixed(2)}/h)` : ''}: ${d.reason}`)

  return {
    updatedAt: plan.evaluatedAt,
    source: 'read_only_preview',
    maxUsdPerHour: plan.effectiveMaxUsdPerHour,
    absoluteMaxUsdPerHour: plan.absoluteMaxUsdPerHour,
    strategy: plan.strategy,
    useNetworkVolume: plan.useNetworkVolume,
    preferredStorageName: plan.preferredStorageName,
    useGlobalVolume: plan.useGlobalVolume,
    preferredGlobalVolumeName: plan.preferredGlobalVolumeName,
    workflowPreset: plan.workflowPreset,
    minVramGb: plan.minVramGb,
    selectedGpu: sel
      ? {
          gpuId: sel.gpuId,
          displayName: sel.gpuDisplayName,
          vramGb: sel.vramGb,
          architecture: sel.hardware.architecture,
          validationStatus: sel.validationStatus,
          podId: sel.podId,
          podName: sel.podName,
        }
      : null,
    dataCenterId: sel?.dataCenterId ?? null,
    storageMode,
    storageId:
      sel?.networkVolumeId ??
      sel?.globalVolumeId ??
      plan.compatibleStorage?.volumeId ??
      plan.compatibleGlobalVolume?.volumeId ??
      null,
    storageName:
      sel?.networkVolumeName ??
      sel?.globalVolumeName ??
      plan.compatibleStorage?.volumeName ??
      plan.compatibleGlobalVolume?.volumeName ??
      null,
    storageCapacityGb: sel?.networkVolumeSizeGb ?? plan.compatibleStorage?.sizeGb ?? null,
    storageUsage: null,
    storageSummary,
    storageFallbackReason: plan.storageFallbackReason ?? null,
    presentModels: [],
    missingModels: [],
    realHourlyPriceUsd: sel?.confirmedHourlyPriceUsd ?? null,
    accruedCostUsd: null,
    priceConfirmed: Boolean(sel && sel.confirmedHourlyPriceUsd > 0),
    selectionPriorityTier: sel?.priorityTier ?? null,
    selectionReason: sel?.summaryReason ?? plan.priorityNotes[plan.priorityNotes.length - 1] ?? null,
    selectionReasons: sel?.selectionReasons ?? plan.priorityNotes,
    preparationPhase: sel ? 'idle' : 'waiting_gpu_availability',
    preparationMessage: sel
      ? `Pronto para provisionar ${sel.gpuDisplayName}${sel.dataCenterId ? ` em ${sel.dataCenterId}` : ''} a US$ ${sel.confirmedHourlyPriceUsd.toFixed(2)}/h.`
      : `Nenhuma GPU elegível disponível agora (≤ US$ ${plan.effectiveMaxUsdPerHour.toFixed(2)}/h, ≥ ${plan.minVramGb} GB VRAM).`,
    waitingRetryAttempt: 0,
    nextRetryAtIso: null,
    downloadProgress: null,
    estimatedSessionCost: sel?.estimatedSessionCost ?? null,
    activeRunId: null,
    activeProjectName: null,
    eligibleCandidatesCount: plan.candidates.length,
    discardedCandidatesCount: plan.discarded.length,
    discardedHighlights,
    error: null,
    activeEnvironments: [],
    activeGpuCount: 0,
    aggregateHourlyCostUsd: 0,
    aggregateAccruedCostUsd: 0,
    ...overrides,
  }
}

export interface RunpodMultiGpuPanelSummary {
  activeEnvironments: RunpodActiveGpuEnvironment[]
  activeGpuCount: number
  aggregateHourlyCostUsd: number
  aggregateAccruedCostUsd: number
  hasUnknownHourlyPrice: boolean
  focusedEnv: RunpodActiveGpuEnvironment | null
  totalRenderingScenes: number
  totalQueuedScenes: number
  anyRecovering: boolean
  effectivePhase: RunpodPreparationPhase
  effectiveError: string | null
  shouldShowErrorAlert: boolean
}

/**
 * Deriva o resumo consolidado de múltiplos ambientes GPU RunPod para a UI,
 * garantindo isolamento por produção (`focusRunId`), cálculo de custo horário agregado
 * e supressão de alertas vermelhos durante recuperação automática ou espera de GPU.
 */
export function deriveRunpodMultiGpuPanelSummary(
  liveState: RunpodGpuSelectionLiveState | null | undefined,
  focusRunId?: string | null,
): RunpodMultiGpuPanelSummary {
  const activeEnvironments = Array.isArray(liveState?.activeEnvironments)
    ? liveState.activeEnvironments
    : []
  const focusedEnv =
    (focusRunId ? activeEnvironments.find((e) => e.runId === focusRunId) ?? null : null) ??
    (focusRunId ? null : activeEnvironments[0] ?? null)

  let activeGpuCount = liveState?.activeGpuCount ?? 0
  let aggregateHourlyCostUsd = liveState?.aggregateHourlyCostUsd ?? 0
  let aggregateAccruedCostUsd = liveState?.aggregateAccruedCostUsd ?? 0
  let hasUnknownHourlyPrice = false
  if (activeEnvironments.length > 0) {
    let counted = 0
    let sumUsd = 0
    let sumAccrued = 0
    const billedPodKeys = new Set<string>()
    for (const env of activeEnvironments) {
      if (env.podId || env.gpuId) {
        counted += 1
        const podKey = env.podId ? `pod:${env.podId}` : `run:${env.runId}`
        if (!billedPodKeys.has(podKey)) {
          billedPodKeys.add(podKey)
          if (typeof env.hourlyPriceUsd === 'number' && Number.isFinite(env.hourlyPriceUsd) && env.hourlyPriceUsd > 0) {
            sumUsd += env.hourlyPriceUsd
          } else {
            hasUnknownHourlyPrice = true
          }
          if (typeof env.accruedCostUsd === 'number' && Number.isFinite(env.accruedCostUsd) && env.accruedCostUsd > 0) {
            sumAccrued += env.accruedCostUsd
          }
        }
      }
    }
    activeGpuCount = counted
    aggregateHourlyCostUsd = Number(sumUsd.toFixed(4))
    aggregateAccruedCostUsd = Number(sumAccrued.toFixed(4))
  } else if (activeGpuCount > 0 && aggregateHourlyCostUsd <= 0) {
    hasUnknownHourlyPrice = true
  }

  let totalRenderingScenes = 0
  let totalQueuedScenes = 0
  let anyRecovering = false
  for (const env of activeEnvironments) {
    totalRenderingScenes += Math.max(0, env.renderingScenesCount ?? 0)
    totalQueuedScenes += Math.max(0, env.queuedScenesCount ?? 0)
    if (env.recovering || env.preparationPhase === 'waiting_gpu_availability') {
      anyRecovering = true
    }
  }

  const rawPhase: RunpodPreparationPhase = focusedEnv
    ? focusedEnv.preparationPhase
    : activeEnvironments.length > 0
      ? (activeEnvironments.find((e) => e.preparationPhase === 'rendering')?.preparationPhase ??
          activeEnvironments.find((e) => e.preparationPhase === 'downloading_models')?.preparationPhase ??
          activeEnvironments[0]!.preparationPhase)
      : (liveState?.preparationPhase ?? 'idle')

  const focusedRecovering = Boolean(
    focusedEnv?.recovering ||
      focusedEnv?.preparationPhase === 'waiting_gpu_availability' ||
      (!focusRunId && anyRecovering),
  )

  const effectivePhase: RunpodPreparationPhase =
    focusedRecovering && rawPhase === 'error' ? 'evaluating_catalog' : rawPhase

  const rawError = focusedEnv
    ? (focusedEnv.recovering ? null : focusedEnv.error)
    : focusRunId
      ? (liveState?.activeRunId === focusRunId ? liveState.error : null)
      : (anyRecovering ? null : liveState?.error ?? null)

  const shouldShowErrorAlert = Boolean(
    rawError && !focusedRecovering && effectivePhase !== 'waiting_gpu_availability',
  )

  return {
    activeEnvironments,
    activeGpuCount,
    aggregateHourlyCostUsd,
    aggregateAccruedCostUsd,
    hasUnknownHourlyPrice,
    focusedEnv,
    totalRenderingScenes,
    totalQueuedScenes,
    anyRecovering,
    effectivePhase,
    effectiveError: shouldShowErrorAlert ? rawError : null,
    shouldShowErrorAlert,
  }
}
