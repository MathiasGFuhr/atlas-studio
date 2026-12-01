import { logger } from '../logging/logger'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AiStudioApproval } from '../../../shared/aiStudio/types'
import type { ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import { evaluateSceneFrameLtx25Eligibility } from '../../../shared/aiStudio/sceneFrameQcGate'
import {
  buildComfySceneWorkflow,
  comfyOutputPrefix,
  comfyRunpodProxyUrl,
  comfyUploadName,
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
import { assertSupportedLtxPreset } from '../../../shared/aiStudio/ltxVersionCatalog'
import { assertBoundLtxFiles, getRunMasterTrack, ltxFileSha256, type LtxSceneInputBinding } from './ltxSceneInputBinding'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { ComfyClient, ComfyUnreachableError, comfyExecutionError } from '../comfy/ComfyClient'
import { sqliteComfyStore } from '../comfy/comfyStore'
import { RunpodClientV2, type RunpodPodBillingResponse } from '../comfy/runpod/RunpodClientV2'
import { summarizeGpuType, summarizeV2Pod } from '../comfy/runpod/mapRunpodV2'
import {
  LTX_2_3_COMFY_PASSWORD_MIN_LENGTH,
  LTX_2_3_TEMPORARY_POD_NAME_PREFIX,
  LTX_2_5_ALLOWED_GPU_PRIORITY,
  LTX_2_5_PERSISTENT_VOLUME_NAME,
  LTX_2_5_TEMPORARY_POD_NAME_PREFIX,
  LTX_2_5_VERIFIED_MODEL_MANIFEST,
  buildLtx25NetworkVolumePlan,
  buildLtx25TempCleanupCommand,
  detectFatalComfyContainerLogError,
  generateSecureComfyPassword,
  getOfficialLtxDockerImage,
  isAuthorizedLtx25GpuName,
  isTemporaryPilotPodName,
  rankCompatibleRunpodPodsForLipsync,
  sanitizeSecretsFromText,
  selectBestTemporaryPodGpuCandidates,
  type Ltx25NetworkVolumePlan,
  type RankedRunpodPodCandidate,
} from '../../../shared/aiStudio/ltx23Provisioning'
import { normalizeHfToken } from '../comfy/ltx25AutoProvisioner'
import {
  validateHuggingFaceLtx25Credentials,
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
import { probeVideo } from '../media/ffmpegVideo'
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
import { enqueueLipSyncQc, type LipSyncQcJobInput } from '../lipsyncQc'
import {
  createAgyPerformanceMultimodalReviewer,
  type PerformanceMultimodalReviewer,
  type PerformanceSceneKind,
} from './performanceMultimodalReview'
import {
  resolveSafeProjectPath,
  toProjectRelativePath,
  writeAtomicJsonArtifact,
} from './projectWorkspaceLayout'
import {
  defaultRunpodPilotWatchdog,
  type RunpodPilotWatchdog,
} from './RunpodPilotWatchdog'

export interface ComfyLipsyncDeps {
  getRunpodApiKey?: () => string
  getComfyAuthToken?: () => string
  getHfToken?: () => string
  createRunpodClient?: (apiKey: string) => RunpodClientV2
  createComfyClient?: (baseUrl: string, authToken?: string) => ComfyClient
  watchdog?: RunpodPilotWatchdog
  asyncJobManager?: AiStudioAsyncJobManager
  bootPollIntervalMs?: number
  pollIntervalMs?: number
  provisionPollIntervalMs?: number
  provisionTimeoutMs?: number
  fetchFn?: typeof fetch
  skipProvisioning?: boolean
  /** Registro persistente dos Pods temporários (proteção contra órfãos). */
  tempPodRegistry?: RunpodTempPodRegistry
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
}

export type ComfyLipsyncBatchResult = {
  status: 'ok' | 'partial_error' | 'fatal_error' | 'needs_approval'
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
    comfyUrl: string | null
    selectionReasons?: string[]
  } | null
  runpodClient: RunpodClientV2 | null
  startedPodId: string | null
  createdTempPodId: string | null
  createdTempPodName: string | null
  provisioningReport: Ltx23ProvisioningResult | null
  leaseAccruedUsdAtStart: number
}

const COMFY_IMAGE_TRANSPORT_THRESHOLD_BYTES = 8 * 1024 * 1024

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
  private readonly deps: ComfyLipsyncDeps

  constructor(deps: ComfyLipsyncDeps = {}) {
    this.deps = deps
  }

  private get tempPodRegistry(): RunpodTempPodRegistry {
    return this.deps.tempPodRegistry ?? defaultRunpodTempPodRegistry
  }

  /**
   * Encerra Pods temporários órfãos cuja propriedade está comprovada pelo registro persistente.
   * `boot`: chamado na abertura do Atlas (nenhum lote deste perfil está ativo). `expired`: periódico,
   * só Pods com prazo de vida vencido e sem lote ativo neste processo. Sem chave RunPod, não faz nada.
   */
  async recoverOrphanTemporaryPods(reason: 'boot' | 'expired') {
    if (this.tempPodRegistry.listOpen().length === 0) return []
    const apiKey = this.resolveApiKey()
    if (!apiKey) return []
    const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
    const watchdog = this.deps.watchdog ?? defaultRunpodPilotWatchdog
    return this.tempPodRegistry.recoverOrphans({
      client: rp,
      reason,
      isPodInUse: (podId) => watchdog.listLeases().some((l) => l.podId === podId && !l.stopVerified),
    })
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
    try {
      const cfg = sqliteComfyStore.getConfig()
      return {
        useNetworkVolume: cfg.runpodUseNetworkVolume !== false,
        volumeName: cfg.runpodNetworkVolumeName?.trim() || LTX_2_5_PERSISTENT_VOLUME_NAME,
      }
    } catch {
      return {
        useNetworkVolume: true,
        volumeName: LTX_2_5_PERSISTENT_VOLUME_NAME,
      }
    }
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
          (v) => String(v.name ?? '').trim().toLowerCase() === LTX_2_5_PERSISTENT_VOLUME_NAME.toLowerCase(),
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
    const name = (input.name?.trim() || LTX_2_5_PERSISTENT_VOLUME_NAME).trim()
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
   * Cotação SOMENTE LEITURA da sessão temporária LTX-2.5 (nada é criado): catálogo de GPUs autorizadas com
   * preço/h e disponibilidade reais na RunPod, na mesma ordem de escolha usada na criação, e o Network Volume
   * persistente que seria anexado.
   */
  async quoteLtx25TemporaryGpuSession(input?: { useNetworkVolume?: boolean }): Promise<{
    runpodApiKeyAvailable: boolean
    gpuOptions: Array<{ gpuId: string; memoryGb: number | null; costPerHr: number; availability: string }>
    networkVolume: { id: string; name: string; sizeGb: number | null; dataCenter: string | null } | null
    useNetworkVolume: boolean
    error?: string
  }> {
    const volumePref = this.resolveNetworkVolumePreference()
    const useNetworkVolume = input?.useNetworkVolume ?? volumePref.useNetworkVolume
    const apiKey = this.resolveApiKey()
    if (!apiKey) {
      return { runpodApiKeyAvailable: false, gpuOptions: [], networkVolume: null, useNetworkVolume, error: 'Chave API RunPod indisponível.' }
    }
    try {
      const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
      const [catalogRaw, vols] = await Promise.all([
        typeof rp.listGpuTypes === 'function' ? rp.listGpuTypes({ includeAvailability: true }) : Promise.resolve([]),
        useNetworkVolume && typeof rp.listNetworkVolumes === 'function'
          ? rp.listNetworkVolumes().catch(() => [])
          : Promise.resolve([]),
      ])
      const options = selectBestTemporaryPodGpuCandidates(catalogRaw.map((g) => summarizeGpuType(g)), {
        allowedGpuIds: LTX_2_5_ALLOWED_GPU_PRIORITY,
        preferredCloud: 'SECURE',
      })
      const volumeName = (volumePref.volumeName || LTX_2_5_PERSISTENT_VOLUME_NAME).toLowerCase()
      const vol = vols.find((v) => String(v.name ?? '').trim().toLowerCase() === volumeName) ?? null
      return {
        runpodApiKeyAvailable: true,
        gpuOptions: options.map((o) => ({
          gpuId: o.gpuId,
          memoryGb: o.memoryGb,
          costPerHr: o.costPerHr,
          availability: o.availability,
        })),
        networkVolume: vol
          ? { id: vol.id, name: vol.name?.trim() || vol.id, sizeGb: vol.size ?? null, dataCenter: vol.dataCenter ?? null }
          : null,
        useNetworkVolume,
      }
    } catch (err) {
      return {
        runpodApiKeyAvailable: true,
        gpuOptions: [],
        networkVolume: null,
        useNetworkVolume,
        error: sanitizeSecretsFromText(err instanceof Error ? err.message : String(err), [apiKey]),
      }
    }
  }

  async preflightRunpodAndComfy(input?: {
    targetPreset?: 'ltx-2.5' | 'ltx-2.3'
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
        await client.systemStatsRaw()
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
      const targetPreset = input?.targetPreset ?? 'ltx-2.5'
      const ranked = rankCompatibleRunpodPodsForLipsync(summarized, {
        catalog,
        preferredPodId: preferredId,
        authorizedPodIds: input?.authorizedPodIds,
        knownLtx23ReadyPodIds: input?.knownLtx23ReadyPodIds,
        targetPreset,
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
          error: `Nenhum Pod RunPod compatível com ${targetPreset.toUpperCase()} (porta 8188 + Blackwell 32 GB ou RTX 6000 Ada 48 GB) encontrado na conta.`,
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
    /** Uso interno de `executeLipsyncBatch`: reaproveita sessão de GPU já provisionada sem novo download. */
    reuseSession?: ActiveLipsyncGpuSession
    /** Uso interno de `executeLipsyncBatch`: delega desligamento/exclusão do Pod ao encerramento do lote. */
    deferLifecycleCleanupToCaller?: boolean
    /** Uso interno de `executeLipsyncBatch`: reporta estado da sessão ativa em RAM (sem persistir segredos). */
    onSessionState?: (session: ActiveLipsyncGpuSession) => void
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
          !currentFrame || currentFrame.runId !== run.id || currentFrame.sceneNumber !== binding.sceneNumber ||
          currentFrame.sceneId !== binding.sceneId || currentFrame.version !== binding.frameVersion ||
          currentFrame.sha256 !== binding.frameSha256 ||
          path.resolve(currentFrame.localPath) !== path.resolve(input.imagePath) ||
          !evaluateSceneFrameLtx25Eligibility(currentFrame).allowed ||
          !track || track.id !== binding.trackId || ltxFileSha256(track.originalPath) !== binding.masterSha256 ||
          assertSupportedLtxPreset(run.lipsyncWorkflowPreset) !== assertSupportedLtxPreset(input.workflowSelection?.preset)) {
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

    // Padrão oficial definitivo: LTX-2.5. Jamais ocorre fallback silencioso para LTX-2.3.
    const profile = resolveLipsyncWorkflowProfile(
      input.workflowSelection ?? DEFAULT_AI_STUDIO_LIPSYNC_WORKFLOW_SELECTION,
    )
    const targetPreset: 'ltx-2.5' | 'ltx-2.3' = profile.selection.preset === 'ltx-2.3' ? 'ltx-2.3' : 'ltx-2.5'
    const targetPresetLabel = targetPreset.toUpperCase()
    const officialDockerImage = getOfficialLtxDockerImage(targetPreset)
    const tempPodPrefix =
      targetPreset === 'ltx-2.5' ? LTX_2_5_TEMPORARY_POD_NAME_PREFIX : LTX_2_3_TEMPORARY_POD_NAME_PREFIX
    const measuredAudioDuration = binding?.audioDurationSec ?? input.audioDurationSec
    const durationSec = comfyDurationSeconds(measuredAudioDuration, 1) ?? Math.max(2, Math.ceil(measuredAudioDuration))
    const frameMath = resolveWorkflowFrameMath(profile, durationSec)
    if (binding && (!frameMath.resolved || frameMath.satisfies8nPlus1Rule !== true)) {
      return { status: 'fatal_error', requestId: input.requestId, error: { code: 'LTX_FRAME_PLAN_INVALID', message: 'O workflow não satisfez a regra 8n+1.' } }
    }
    const seed =
      typeof input.seedOverride === 'number' && Number.isInteger(input.seedOverride) && input.seedOverride >= 0
        ? input.seedOverride
        : randomComfySeed()
    const batchKey = binding
      ? crypto.createHash('sha256').update(`${input.runId}:${input.requestId}`).digest('hex').slice(0, 8)
      : input.runId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'pilot'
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
      (targetPreset === 'ltx-2.5' &&
        Boolean(input.allowTemporaryPodCreation) &&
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

    await withSerializedDbMutation(() => {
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
      })
    })

    const jobStartedAtMs = Date.now()
    let provisioningStartedAtMs: number | null = null
    let provisioningFinishedAtMs: number | null = null
    let renderStartedAtMs: number | null = null
    let renderFinishedAtMs: number | null = null
    let startedPodId: string | null = reusedSession?.startedPodId ?? null
    let createdTempPodId: string | null = reusedSession?.createdTempPodId ?? null
    let createdTempPodName: string | null = reusedSession?.createdTempPodName ?? null
    let activeRunpodClient: RunpodClientV2 | null = reusedSession?.runpodClient ?? null
    type TempPodCleanupReport = {
      podId: string
      podName: string
      terminated: boolean
      verified: boolean
      detail: string
    }
    let tempPodCleanup: TempPodCleanupReport | null = null as TempPodCleanupReport | null
    let runpodBillingSnapshot: RunpodPodBillingResponse | null = null
    let attachedPersistentVolumeInfo: {
      mode: 'network_volume' | 'ephemeral_local_disk'
      id: string | null
      name: string | null
      sizeGb: number | null
      dataCenter: string | null
    } = {
      mode: 'ephemeral_local_disk',
      id: null,
      name: null,
      sizeGb: null,
      dataCenter: null,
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
    let selectedPod: NonNullable<typeof preflight.pod> | null = reusedSession?.selectedPod ?? preflight.pod
    let provisioningReport: Ltx23ProvisioningResult | null = reusedSession?.provisioningReport ?? null
    const sessionLeaseBaselineUsd = reusedSession?.leaseAccruedUsdAtStart ?? 0
    const emitSessionState = () => {
      if (!input.onSessionState) return
      const activeLease = startedPodId ? watchdog.listLeases().find((l) => l.podId === startedPodId) ?? null : null
      input.onSessionState({
        comfyUrl,
        authToken: activeJobComfyAuthToken,
        selectedPod,
        runpodClient: activeRunpodClient,
        startedPodId,
        createdTempPodId,
        createdTempPodName,
        provisioningReport,
        leaseAccruedUsdAtStart: activeLease?.estimatedUsdAccrued ?? 0,
      })
    }

    const cleanupTemporaryPodIfCreated = async (reason: string) => {
      if (
        !createdTempPodId ||
        !createdTempPodName ||
        !isTemporaryPilotPodName(createdTempPodName) ||
        input.terminateTemporaryPodOnFinish === false ||
        !activeRunpodClient ||
        tempPodCleanup?.terminated
      ) {
        return
      }
      const podId = createdTempPodId
      const podName = createdTempPodName
      try {
        await activeRunpodClient.terminatePod(podId)
        let verified = false
        for (let attempt = 0; attempt < 8; attempt += 1) {
          try {
            const p = await activeRunpodClient.getPod(podId)
            const st = String(p?.status ?? '').toUpperCase()
            if (st === 'TERMINATED') {
              verified = true
              break
            }
          } catch {
            // 404 após terminate confirma exclusão efetiva
            verified = true
            break
          }
          await new Promise((r) => setTimeout(r, 2_000))
        }
        tempPodCleanup = {
          podId,
          podName,
          terminated: true,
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
      const waitForComfyReady = async (
        targetUrl: string,
        podLabel: string,
        timeoutMs: number,
        rpRef?: RunpodClientV2 | null,
        podIdToWatch?: string | null,
        authTokenOverride?: string,
      ): Promise<Awaited<ReturnType<ComfyClient['systemStatsRaw']>>> => {
        const effectiveAuth = authTokenOverride ?? this.resolveComfyAuthToken()
        const probeClient =
          this.deps.createComfyClient?.(targetUrl, effectiveAuth) ??
          new ComfyClient(targetUrl, { authToken: effectiveAuth })
        const readyDeadline = Date.now() + timeoutMs
        let waitTick = 0
        while (Date.now() < readyDeadline) {
          waitTick += 1
          try {
            const stats = await probeClient.systemStatsRaw()
            if (stats && (stats.system || (Array.isArray(stats.devices) && stats.devices.length > 0))) {
              return stats
            }
            throw new ComfyUnreachableError('Resposta /system_stats ainda incompleta durante boot do ComfyUI.')
          } catch (probeErr) {
            if (!(probeErr instanceof ComfyUnreachableError)) {
              const safeReason = sanitizeText(probeErr instanceof Error ? probeErr.message : String(probeErr))
              throw new Error(safeReason)
            }
            // Diagnóstico imediato a cada ~12s: detecta encerramento do Pod OU erro fatal nos logs do container
            // (ex.: COMFYUI_PASSWORD ausente/curta, ComfyUI was not started, CUDA incompatível, sem disco)
            if (rpRef && podIdToWatch && waitTick >= 2 && waitTick % 3 === 0) {
              try {
                const livePod = await rpRef.getPod(podIdToWatch)
                const st = String(livePod?.status ?? '').toUpperCase()
                if (st === 'TERMINATED' || st === 'EXITED' || st === 'STOPPED') {
                  throw new Error(`Pod ${podLabel} mudou para estado ${st} durante a inicialização.`)
                }
              } catch (podErr) {
                const pmsg = sanitizeText(podErr instanceof Error ? podErr.message : String(podErr))
                if (/404|not found|TERMINATED|EXITED|STOPPED/i.test(pmsg)) {
                  throw new Error(`Pod ${podLabel} não está mais ativo no RunPod (${pmsg}).`)
                }
              }
              if (typeof rpRef.getPodLogs === 'function') {
                const logEntries = await rpRef
                  .getPodLogs(podIdToWatch, { source: 'container', tail: 80, maxWaitMs: 1_800 })
                  .catch(() => [])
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
              await jobManager.recordCheckpoint({
                jobId: asyncJob.jobId,
                status: 'running',
                progressPercent: Math.min(25, 16 + Math.floor(waitTick / 2)),
                stageLabel: `Aguardando ComfyUI autenticado na porta 8188 em ${podLabel} (${waitTick * 4}s)`,
                checkpoint: 'waiting_comfy_ready',
              })
            }
            await new Promise((r) => setTimeout(r, this.deps.bootPollIntervalMs ?? 4_000))
          }
        }
        throw new Error(`ComfyUI em ${targetUrl} não ficou pronto dentro do prazo limite.`)
      }

      if (reusedSession) {
        // Sessão GPU já provisionada e autenticada no mesmo lote multi-cena — zero novo download/boot.
        comfyUrl = reusedSession.comfyUrl
        activeJobComfyAuthToken = reusedSession.authToken
        selectedPod = reusedSession.selectedPod
        provisioningReport = reusedSession.provisioningReport
      } else if (!input.comfyBaseUrlOverride && (preflight.pod || input.allowTemporaryPodCreation)) {
        const apiKey = this.resolveApiKey()
        const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
        activeRunpodClient = rp
        const gpuFilter = input.temporaryPodGpuAllowlist?.map((g) => g.toLowerCase()) ?? null
        const rawCandidates = preflight.pod ? [preflight.pod, ...(preflight.fallbackPods ?? [])] : []
        const candidates = gpuFilter?.length
          ? rawCandidates.filter((c) => {
            const gt = (c.gpuType ?? '').toLowerCase()
            return !gt || gpuFilter.some((allowed) => gt.includes(allowed) || allowed.includes(gt))
          })
          : rawCandidates
        let readyCandidate: NonNullable<typeof preflight.pod> | null = null
        let lastFailureMessage = `Nenhum Pod compatível disponível para executar o workflow ${targetPresetLabel} (sem fallback silencioso para LTX-2.3).`

        for (let idx = 0; idx < candidates.length; idx += 1) {
          const candidate = candidates[idx]!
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
              detail: `Pulado: auditoria recente confirmou 0/${cachedInv.modelsRequiredCount || 6} modelos ${targetPresetLabel} instalados neste Pod pré-existente.`,
              accruedUsd: 0,
              stopVerified: null,
            })
            continue
          }
          const candStatusUpper = String(candidate.status ?? '').toUpperCase()
          const candNeedsStart = candStatusUpper !== 'RUNNING'
          let startedThisCandidate = false

          if (candNeedsStart) {
            await jobManager.recordCheckpoint({
              jobId: asyncJob.jobId,
              status: 'running',
              progressPercent: 15,
              stageLabel: `Iniciando Pod ${idx + 1}/${candidates.length}: ${candidate.name} (${candidate.gpuType ?? 'GPU'})`,
              checkpoint: 'starting_runpod_pod',
            })
            try {
              await rp.startPod(candidate.id)
              startedThisCandidate = true
              startedPodId = candidate.id
              watchdog.registerPod({
                podId: candidate.id,
                podName: candidate.name,
                startedByPilot: true,
                costPerHr: candidate.costPerHr ?? 1.09,
                maxUsd: 250,
                maxMinutes: 90,
                client: rp,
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
              candNeedsStart ? 360_000 : 120_000,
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
                stageLabel: `Auditando modelos, espaço e nós ${targetPresetLabel} em ${candidate.name}`,
                checkpoint: 'inspecting_ltx_pod',
              })
              const prov = await inspectAndProvisionLtxPod({
                preset: targetPreset,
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
                throw new Error(`[${prov.failureCode ?? 'PROVISION_FAILED'}] ${prov.message}`)
              }
              provisioningReport = prov
            }

            provisioningFinishedAtMs = Date.now()
            readyCandidate = candidate
            selectedPod = candidate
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

        // Provisionamento operacional de NO MÁXIMO 1 Pod temporário quando todos os hosts existentes estão ocupados (sem teto manual local)
        if (!readyCandidate && input.allowTemporaryPodCreation) {
          const volumePref = this.resolveNetworkVolumePreference()
          const effectiveUseNetworkVolume =
            input.useNetworkVolume !== undefined ? Boolean(input.useNetworkVolume) : volumePref.useNetworkVolume
          const configuredVolumeName = volumePref.volumeName || LTX_2_5_PERSISTENT_VOLUME_NAME
          await jobManager.recordCheckpoint({
            jobId: asyncJob.jobId,
            status: 'running',
            progressPercent: 16,
            stageLabel: `Consultando catálogo RunPod para criar 1 Pod temporário ${targetPresetLabel} (Blackwell / RTX 6000 Ada)`,
            checkpoint: 'selecting_temp_pod_gpu',
          })
          const liveCatalogRaw =
            typeof rp.listGpuTypes === 'function'
              ? await rp.listGpuTypes({ includeAvailability: true }).catch(() => [])
              : []
          const liveCatalog = liveCatalogRaw.map((g) => summarizeGpuType(g))
          const requestedAllowlist =
            input.temporaryPodGpuAllowlist && input.temporaryPodGpuAllowlist.length > 0
              ? targetPreset === 'ltx-2.5'
                ? input.temporaryPodGpuAllowlist.filter((g) => isAuthorizedLtx25GpuName(g))
                : input.temporaryPodGpuAllowlist
              : LTX_2_5_ALLOWED_GPU_PRIORITY
          const gpuOptions = selectBestTemporaryPodGpuCandidates(liveCatalog, {
            allowedGpuIds: requestedAllowlist.length > 0 ? requestedAllowlist : LTX_2_5_ALLOWED_GPU_PRIORITY,
            preferredCloud: 'SECURE',
          })
          if (gpuOptions.length === 0) {
            throw new Error(
              'Nenhuma das GPUs autorizadas (RTX PRO 4500 Blackwell 32 GB ou RTX 6000 Ada 48 GB) possui disponibilidade no catálogo RunPod.',
            )
          }

          const hfToken = activeHfToken
          if (targetPreset === 'ltx-2.5' && !this.deps.skipProvisioning && !hfToken) {
            throw new Error(
              '[HF_TOKEN_REQUIRED_FOR_LTX25] HF_TOKEN obrigatório nas Configurações do ComfyUI para baixar/validar os 6 modelos oficiais LTX-2.5 (abortado antes de criar GPU).',
            )
          }

          // Pre-flight gratuito (sem criar Pod nem gastar créditos): valida credenciais RunPod e TODOS os 6 modelos LTX-2.5 no Hugging Face
          if (targetPreset === 'ltx-2.5' && !this.deps.skipProvisioning && !this.deps.createRunpodClient) {
            await jobManager.recordCheckpoint({
              jobId: asyncJob.jobId,
              status: 'running',
              progressPercent: 16,
              stageLabel: 'Validando credenciais RunPod e acesso aos 6 modelos LTX-2.5 no Hugging Face (custo zero)',
              checkpoint: 'validating_credentials_preflight',
            })
            const [rpCred, hfCred] = await Promise.all([
              validateRunpodCredentials(apiKey, {
                networkVolumeName: configuredVolumeName,
                fetchFn: this.deps.fetchFn ?? fetch,
              }),
              validateHuggingFaceLtx25Credentials(hfToken, this.deps.fetchFn ?? fetch),
            ])
            if (!rpCred.ok) {
              throw new Error(`[RUNPOD_${rpCred.status.toUpperCase()}] ${rpCred.statusLabel}: ${rpCred.message}`)
            }
            if (!hfCred.ok) {
              throw new Error(`[HF_${hfCred.status.toUpperCase()}] ${hfCred.statusLabel}: ${hfCred.message}`)
            }
          }

          const generatedPassword = generateSecureComfyPassword(28)
          if (generatedPassword.length < LTX_2_3_COMFY_PASSWORD_MIN_LENGTH) {
            throw new Error('Falha ao gerar COMFYUI_PASSWORD com comprimento mínimo seguro (>= 12 caracteres).')
          }
          tempComfyPassword = generatedPassword
          // A imagem oficial `runpod/comfyui:2.5.0-comfyuiv0.45.0-cuda13.2` (auth_proxy.py) aceita
          // `Authorization: Bearer <COMFYUI_PASSWORD>` diretamente na porta 8188 sem expor segredos.
          const tempComfyAuthToken = `Bearer ${generatedPassword}`
          const tempPodName = `${tempPodPrefix}${input.sceneId}-${crypto.randomBytes(2).toString('hex')}`

          // Modo configurável: opera COM Network Volume persistente (padrão) OU SEM Network Volume (disco local efêmero),
          // controlado pelas Configurações do ComfyUI ou por parâmetro da requisição, sem alterar código.
          let networkVolumeId = effectiveUseNetworkVolume ? (input.networkVolumeId?.trim() || '') : ''
          let dataCenterIds =
            Array.isArray(input.dataCenterIds) && input.dataCenterIds.length > 0
              ? input.dataCenterIds.map((d) => d.trim()).filter(Boolean)
              : undefined
          attachedPersistentVolumeInfo = {
            mode: 'ephemeral_local_disk',
            id: null,
            name: null,
            sizeGb: 70,
            dataCenter: null,
          }
          if (effectiveUseNetworkVolume && targetPreset === 'ltx-2.5' && typeof rp.listNetworkVolumes === 'function') {
            try {
              const vols = await rp.listNetworkVolumes()
              const matchedVol = networkVolumeId
                ? vols.find((v) => v.id === networkVolumeId)
                : vols.find(
                  (v) => String(v.name ?? '').trim().toLowerCase() === configuredVolumeName.toLowerCase(),
                )
              if (matchedVol) {
                networkVolumeId = matchedVol.id
                if (!dataCenterIds?.length && matchedVol.dataCenter) {
                  dataCenterIds = [matchedVol.dataCenter]
                }
                attachedPersistentVolumeInfo = {
                  mode: 'network_volume',
                  id: matchedVol.id,
                  name: matchedVol.name?.trim() || configuredVolumeName,
                  sizeGb: matchedVol.size ?? null,
                  dataCenter: matchedVol.dataCenter ?? null,
                }
              }
            } catch {
              /* prossegue com configuração informada */
            }
          }

          // Quando um Network Volume está fixado a um datacenter específico, ordena as GPUs autorizadas
          // pela disponibilidade REAL naquele datacenter (priorizando Blackwell 32 GB, com fallback para RTX 6000 Ada 48 GB).
          if (dataCenterIds?.length && typeof rp.listDataCenters === 'function') {
            try {
              const dcs = await rp.listDataCenters({ includeGpuAvailability: true })
              const dcSet = new Set(dataCenterIds.map((d) => d.toUpperCase()))
              const targetDcs = dcs.filter((dc) => dcSet.has(dc.id.toUpperCase()))
              const rankAvail = (s: string | null | undefined) => {
                const up = String(s ?? '').toUpperCase()
                if (up === 'HIGH') return 3
                if (up === 'MEDIUM') return 2
                if (up === 'LOW') return 1
                return 0
              }
              const dcAvailByGpu = new Map<string, number>()
              for (const dc of targetDcs) {
                for (const g of dc.gpuAvailability ?? []) {
                  const k = g.id.toLowerCase()
                  dcAvailByGpu.set(k, Math.max(dcAvailByGpu.get(k) ?? 0, rankAvail(g.availability)))
                }
              }
              if (dcAvailByGpu.size > 0) {
                gpuOptions.sort((a, b) => {
                  const avA = dcAvailByGpu.get(a.gpuId.toLowerCase()) ?? 0
                  const avB = dcAvailByGpu.get(b.gpuId.toLowerCase()) ?? 0
                  const aBw = /rtx\s*pro\s*4500/i.test(a.gpuId)
                  const bBw = /rtx\s*pro\s*4500/i.test(b.gpuId)
                  if (aBw && !bBw && avA >= 2) return -1
                  if (bBw && !aBw && avB >= 2) return 1
                  if (avB !== avA) return avB - avA
                  return a.costPerHr - b.costPerHr
                })
              }
            } catch {
              /* fallback para ordem global */
            }
          }

          let createdPodSummary: ReturnType<typeof summarizeV2Pod> | null = null
          let chosenGpuOption = gpuOptions[0]!
          let createError: unknown = null

          // Higiene preventiva: remove exclusivamente eventuais Pods temporários órfãos registrados por este perfil
          // (`atlas-pilot-temp-*` em `EXITED` sem lease ativa no watchdog). JAMAIS toca em Pods manuais ou em uso.
          try {
            const existingAll = await rp.listPods()
            for (const orphan of existingAll) {
              if (
                isTemporaryPilotPodName(orphan.name) &&
                String(orphan.status ?? '').toUpperCase() === 'EXITED' &&
                !watchdog.listLeases().some((l) => l.podId === orphan.id && !l.stoppedAtIso) &&
                Boolean(this.tempPodRegistry.get(orphan.name) || this.tempPodRegistry.getByPodId(orphan.id))
              ) {
                await rp.terminatePod(orphan.id).catch(() => undefined)
              }
            }
          } catch {
            /* best-effort */
          }

          // Registro persistente ANTES de criar: se o Atlas cair durante a criação, o nome único identifica o Pod.
          this.tempPodRegistry.recordCreating({
            podName: tempPodName,
            ownerUserId: input.ownerUserId,
            projectId: input.projectId ?? null,
            runId: input.runId ?? null,
            batchRequestId: input.requestId,
            gpuType: gpuOptions[0]?.gpuId ?? null,
            costPerHr: gpuOptions[0]?.costPerHr ?? null,
            maxLifetimeMinutes: TEMP_POD_MAX_LIFETIME_MINUTES,
          })

          for (const gpuOpt of gpuOptions) {
            await jobManager.recordCheckpoint({
              jobId: asyncJob.jobId,
              status: 'running',
              progressPercent: 17,
              stageLabel: `Criando Pod temporário isolado ${targetPresetLabel}${attachedPersistentVolumeInfo.mode === 'network_volume' ? ` + ${attachedPersistentVolumeInfo.name} (${attachedPersistentVolumeInfo.dataCenter ?? ''})` : ' (disco local efêmero)'} (${gpuOpt.selectionReason})`,
              checkpoint: 'creating_temp_runpod_pod',
            })
            try {
              // Preserva integralmente o ENTRYPOINT/CMD nativo da imagem oficial `runpod/comfyui`:
              // - Injeta COMFYUI_PASSWORD aleatória (>= 12 chars) em memória apenas neste Pod temporário.
              // - Desativa JupyterLab, FileBrowser e SSH direto (`startJupyter: false`, `startSsh: false`, apenas `8188/http`,
              //   sem JUPYTER_PASSWORD / FILEBROWSER_PASSWORD / PUBLIC_KEY).
              // - Reutiliza automaticamente o Network Volume permanente `AtlasStudio-LTX25` quando presente na conta.
              // - Nunca expõe COMFYUI_PASSWORD ou HF_TOKEN em logs, checkpoints ou metadados.
              const tempEnv: Record<string, string> = {
                COMFYUI_PASSWORD: generatedPassword,
                ...(hfToken ? { HF_TOKEN: hfToken } : {}),
              }
              const createdRaw = await rp.createPod({
                name: tempPodName,
                image: officialDockerImage,
                cloud: 'SECURE',
                ...(dataCenterIds ? { dataCenterIds } : {}),
                gpu: { id: gpuOpt.gpuId, count: 1 },
                disk: 40,
                mounts: networkVolumeId
                  ? { network: [{ volumeId: networkVolumeId, path: '/workspace' }] }
                  : { persistent: { size: 70, path: '/workspace' } },
                ports: ['8188/http'],
                startJupyter: false,
                startSsh: false,
                env: tempEnv,
              })
              createdPodSummary = summarizeV2Pod(createdRaw)
              chosenGpuOption = gpuOpt
              break
            } catch (err) {
              createError = err
              const msg = sanitizeText(err instanceof Error ? err.message : String(err))
              attemptHistory.push({
                podId: `temp-create-failed:${gpuOpt.gpuId}`,
                podName: tempPodName,
                gpuType: gpuOpt.gpuId,
                vramGb: gpuOpt.memoryGb,
                costPerHr: gpuOpt.costPerHr,
                outcome: 'host_unavailable',
                detail: msg,
                accruedUsd: 0,
                stopVerified: null,
              })
              if (!/sem capacidade|free gpu|no instances|400|indisponível|available/i.test(msg)) {
                this.tempPodRegistry.markNeverCreated(tempPodName, msg)
                throw err
              }
            }
          }

          if (!createdPodSummary) {
            this.tempPodRegistry.markNeverCreated(
              tempPodName,
              sanitizeText(createError instanceof Error ? createError.message : String(createError ?? 'sem GPU')),
            )
            throw createError instanceof Error
              ? createError
              : new Error('Não foi possível alocar Pod temporário em nenhuma GPU autorizada.')
          }

          createdTempPodId = createdPodSummary.id
          createdTempPodName = tempPodName
          startedPodId = createdPodSummary.id
          provisioningStartedAtMs = Date.now()

          const tempCostPerHr = createdPodSummary.costPerHr ?? chosenGpuOption.costPerHr
          this.tempPodRegistry.markRunning(tempPodName, {
            podId: createdPodSummary.id,
            gpuType: chosenGpuOption.gpuId,
            costPerHr: tempCostPerHr,
          })
          watchdog.registerPod({
            podId: createdPodSummary.id,
            podName: tempPodName,
            startedByPilot: true,
            costPerHr: tempCostPerHr,
            maxUsd: 250,
            maxMinutes: 90,
            client: rp,
          })
          emitSessionState()

          const tempComfyUrl = createdPodSummary.comfyProxyUrl || comfyRunpodProxyUrl(createdPodSummary.id)
          const authenticatedBootStats = await waitForComfyReady(
            tempComfyUrl,
            `${tempPodName} (${chosenGpuOption.displayName})`,
            420_000,
            rp,
            createdPodSummary.id,
            tempComfyAuthToken,
          )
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
              stageLabel: `Validando CUDA, espaço, nós e modelos verificados ${targetPresetLabel} em ${tempPodName}`,
              checkpoint: 'inspecting_ltx_pod',
            })
            const prov = await inspectAndProvisionLtxPod({
              preset: targetPreset,
              baseUrl: tempComfyUrl,
              workflow: profile.template,
              client: tempClient,
              hfToken,
              fetchFn: this.deps.fetchFn,
              pollIntervalMs: this.deps.provisionPollIntervalMs,
              timeoutMs: this.deps.provisionTimeoutMs,
              bootstrapManagedByContainer: false,
              execInPod:
                typeof rp.execPod === 'function'
                  ? (command, env) =>
                    rp
                      .execPod(createdPodSummary!.id, { command, timeoutSeconds: 20, ...(env ? { env } : {}) })
                      .catch(() => null)
                  : undefined,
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
              throw new Error(`[${prov.failureCode ?? 'PROVISION_FAILED'}] ${prov.message}`)
            }
            provisioningReport = prov
          }

          provisioningFinishedAtMs = Date.now()
          readyCandidate = {
            id: createdPodSummary.id,
            name: tempPodName,
            status: 'RUNNING',
            gpuType: createdPodSummary.gpuType ?? chosenGpuOption.gpuId,
            vramGb: chosenGpuOption.memoryGb,
            costPerHr: tempCostPerHr,
            comfyUrl: tempComfyUrl,
            selectionReasons: [
              `Pod temporário criado automaticamente (${chosenGpuOption.selectionReason})`,
              `Imagem oficial ${officialDockerImage}`,
              ...(networkVolumeId ? [`Network Volume persistente anexado (${networkVolumeId})`] : []),
            ],
          }
          selectedPod = readyCandidate
          comfyUrl = tempComfyUrl
          emitSessionState()
        }

        if (!readyCandidate) {
          throw new Error(
            `Nenhum Pod RunPod autorizado conseguiu preparar o workflow ${targetPresetLabel} (${attemptHistory.length} tentativa(s)): ${lastFailureMessage}`,
          )
        }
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
      const uploadedFrameSha256 = ltxFileSha256(preparedImg.uploadPath)
      const uploadedAudioSha256 = binding?.audioSha256 ?? ltxFileSha256(input.audioPath)
      const uploadedImgName = await client.upload(preparedImg.uploadPath, uploadImgName)
      const uploadedAudName = await client.upload(input.audioPath, uploadAudName)

      const finalSceneInput = {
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
      const vramBeforeRender = extractVramSample(
        typeof client.systemStatsRaw === 'function' ? await client.systemStatsRaw().catch(() => null) : null,
      )

      renderStartedAtMs = Date.now()
      if (binding) assertBoundLtxFiles(binding, input.imagePath, input.audioPath)
      const promptId = await client.queuePrompt(finalCompiled, `atlas-ai-studio-${input.runId}`)
      dispatchedPromptId = promptId
      // O grafo contém nomes de arquivos e parâmetros; tokens e URLs do transporte ficam fora do registro.
      const dispatchProof = {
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
          requestId: input.requestId,
          status: 'reserved',
          providerJobId: promptId,
        })
      })

      const pollDeadline = Date.now() + 720_000
      let outputFile = null as ReturnType<typeof pickComfyVideoOutput>
      let pollTick = 0
      let consecutivePollErrors = 0
      let peakVramUsedGb: number | null = vramBeforeRender.usedGb
      while (Date.now() < pollDeadline) {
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
          (LTX_2_5_VERIFIED_MODEL_MANIFEST.reduce((s, m) => s + m.expectedSizeBytes, 0) / 1024 ** 3).toFixed(2),
        ),
      }
      if (activeRunpodClient && startedPodId && typeof activeRunpodClient.execPod === 'function') {
        try {
          const cleanRes = await activeRunpodClient.execPod(startedPodId, {
            command: [
              'bash',
              '-c',
              `${buildLtx25TempCleanupCommand('atlas_')} && df -B1 /workspace 2>/dev/null | tail -n 1 | awk '{print "DF_TOTAL:"$2" DF_USED:"$3" DF_FREE:"$4}' && du -sb /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models 2>/dev/null | head -n 1 | awk '{print "MODELS_BYTES:"$1}'`,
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
      const deferCleanup = Boolean(input.deferLifecycleCleanupToCaller || input.keepPodAliveForBatch)
      if (startedPodId && !deferCleanup) {
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'running',
          progressPercent: 94,
          stageLabel: `Desligando Pod RunPod (${startedPodId}) e confirmando parada`,
          checkpoint: 'stopping_runpod_pod',
        })
        podStopReport = await watchdog.stopPilotPod(startedPodId, `lipsync_${input.sceneId}_finished`)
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

      const leaseSnapshot =
        podStopReport ??
        (startedPodId ? watchdog.listLeases().find((l) => l.podId === startedPodId) ?? null : null)
      const activePodUsdTotal = leaseSnapshot ? leaseSnapshot.estimatedUsdAccrued : 0
      const activePodUsd = reusedSession
        ? Number(Math.max(0, activePodUsdTotal - sessionLeaseBaselineUsd).toFixed(4))
        : activePodUsdTotal
      if (deferCleanup) {
        emitSessionState()
      }
      const actualUsd = Number(
        (accruedUsdAcrossAttempts + (activePodUsd > 0 ? activePodUsd : accruedUsdAcrossAttempts > 0 ? 0 : estimatedUsd)).toFixed(4),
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

      const savedAsset = await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.requestId,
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
            gpuSeconds: Math.max(0, Math.round((Date.now() - jobStartedAtMs) / 1000)),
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
          attemptHistory,
          provisioningReport,
          podStopReport,
          tempPodCleanup,
          runpodBillingSnapshot,
        },
      }
    } catch (error) {
      const msg = sanitizeText(error instanceof Error ? error.message : String(error))
      const deferCleanupOnErr = Boolean(input.deferLifecycleCleanupToCaller || input.keepPodAliveForBatch)
      let activeStopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null = null
      if (startedPodId && !deferCleanupOnErr) {
        activeStopReport = await watchdog
          .stopPilotPod(startedPodId, `lipsync_${input.sceneId}_error_stop`)
          .catch(() => null)
        accruedUsdAcrossAttempts = Number(
          (accruedUsdAcrossAttempts + (activeStopReport?.estimatedUsdAccrued ?? 0)).toFixed(4),
        )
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
            requestId: input.requestId,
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
            requestId: input.requestId,
            status: 'committed',
            actualCredits: 0,
            actualUsd: accruedUsdAcrossAttempts,
            comfyJobsCount: 0,
            errorCode: 'COMFY_LIPSYNC_FAILED',
            metadataPatch: { error: msg, attemptHistory, activeStopReport },
          })
        } else {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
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
      if (cleanupUploadPath) {
        try {
          fs.rmSync(cleanupUploadPath, { force: true })
        } catch {
          /* ignore */
        }
      }
      const deferCleanupFinally = Boolean(input.deferLifecycleCleanupToCaller || input.keepPodAliveForBatch)
      if (startedPodId && !deferCleanupFinally) {
        await watchdog.stopPilotPod(startedPodId, `lipsync_${input.sceneId}_finished`).catch(() => undefined)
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
   * Processa múltiplas cenas LTX-2.5 sequencialmente dentro da MESMA sessão de GPU:
   * - Sobe/provisiona o Pod UMA única vez na cena 1 (reaproveitando Network Volume se anexado).
   * - Reaproveita o mesmo endpoint autenticado + modelos já carregados nas cenas 2..N (zero redownload).
   * - Revalida revogação da autorização financeira e teto cumulativo antes de CADA cena.
   * - Garante desligamento confirmado da GPU e exclusão exclusiva do Pod temporário ao final em `finally`.
   */
  async executeLipsyncBatch(input: ExecuteLipsyncBatchInput): Promise<ComfyLipsyncBatchResult> {
    const profile = resolveLipsyncWorkflowProfile(
      input.workflowSelection ?? DEFAULT_AI_STUDIO_LIPSYNC_WORKFLOW_SELECTION,
    )
    const watchdog = this.deps.watchdog ?? defaultRunpodPilotWatchdog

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
      }
    }

    let activeSession: ActiveLipsyncGpuSession | null = input.initialSession ?? null
    let retainedSession: ActiveLipsyncGpuSession | null = null
    let stopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null = null
    let tempPodCleanup: ComfyLipsyncBatchResult['tempPodCleanup'] = null
    let runpodBillingSnapshot: RunpodPodBillingResponse | null = null
    const sceneResults: ComfyLipsyncBatchResult['sceneResults'] = []
    let completedCount = 0
    let failedCount = 0
    let skippedCount = 0
    let totalEstimatedUsd = 0

    try {
      for (let i = 0; i < input.scenes.length; i += 1) {
        const scene = input.scenes[i]!

        const generateScene = (requestId: string) =>
          input.requireBoundInputs && !scene.ltxInputBinding
            ? Promise.resolve<ToolResultEnvelope>({
                status: 'conflict', requestId,
                error: { code: 'LTX_INPUT_UNBOUND', message: 'Lote legado sem vínculo de insumos. Prepare o lote novamente.' },
              })
            : this.executeLipsyncGeneration({
          requestId,
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          approval: input.approval ?? null,
          sceneNumber: scene.sceneNumber,
          sceneId: scene.sceneId,
          prompt: scene.prompt,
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
          keepPodAliveForBatch: true,
          deferLifecycleCleanupToCaller: true,
          reuseSession: activeSession ?? undefined,
          estimatedUsd: scene.estimatedUsd,
          onSessionState: (sess) => {
            activeSession = sess
          },
        })

        // Gera, baixa e inspeciona; reprovada no QC técnico é regenerada na MESMA sessão de GPU com limite.
        const maxRegen = Math.max(0, input.maxQcRegenerationsPerScene ?? 1)
        const runQc = input.performanceQc ?? inspectPerformanceVideo
        const multimodalReviewer =
          input.performanceMultimodalReviewer !== undefined
            ? input.performanceMultimodalReviewer
            : process.env.VITEST
              ? null
              : (this.defaultMultimodalReviewer ??= createAgyPerformanceMultimodalReviewer())
        let res = await generateScene(scene.requestId)
        let qcResult: PerformanceVideoQcResult | null = null
        for (let regen = 0; ; regen += 1) {
          const genAsset = (res.data as { asset?: { id?: string; localPath?: string } } | undefined)?.asset
          if (res.status !== 'ok' || !scene.qc || !genAsset?.id || !genAsset.localPath) break
          qcResult = await runQc({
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
          }).catch((err) => {
            logger.warn('ai_studio.performance_qc.failed_to_run', {
              sceneId: scene.sceneId,
              error: err instanceof Error ? err.message : String(err),
            })
            return null
          })
          if (!qcResult) break
          const approved = isPerformanceQcApproved(qcResult.decision)
          const current = aiStudioRepository.getSceneAsset(genAsset.id)
          aiStudioRepository.updateSceneAssetReview({
            assetId: genAsset.id,
            approvalStatus: approved ? (input.autonomousApproval ? 'approved' : 'pending') : 'rejected',
            qcReport: {
              ...((current?.qcReport as Record<string, unknown> | null) ?? {}),
              performanceQc: {
                decision: qcResult.decision,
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
              // O vídeo LTX começa no mesmo instante do WAV de geração (recorte do master).
              referenceAudioOffsetSec: 0,
              videoModel: profile.selection.preset,
            })
          }
          if (approved || regen >= maxRegen) break
          const sessNow = activeSession as ActiveLipsyncGpuSession | null
          if (!sessNow?.comfyUrl) break
          res = await generateScene(`${scene.requestId}-qc${regen + 1}`)
        }
        if (res.status === 'ok' && qcResult && !isPerformanceQcApproved(qcResult.decision)) {
          res = {
            ...res,
            status: 'retryable_error',
            error: {
              code: 'PERFORMANCE_QC_REJECTED',
              message: `QC técnico reprovou ${scene.sceneId} após ${maxRegen + 1} geração(ões): ${qcResult.failingCodes.join(', ')}`,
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
        sceneResults.push({
          sceneNumber: scene.sceneNumber,
          sceneId: scene.sceneId,
          requestId: scene.requestId,
          status: res.status,
          assetId: dataObj.asset?.id,
          localPath: dataObj.asset?.localPath,
          confirmedUsd,
          errorCode: res.error?.code,
          errorMessage: res.error?.message,
        })

        if (res.status === 'ok') {
          completedCount += 1
        } else {
          failedCount += 1
          // Se a primeira cena falhou antes mesmo de adquirir uma sessão GPU válida, encerra o lote
          const currentSession = activeSession as ActiveLipsyncGpuSession | null
          if (!currentSession || !currentSession.comfyUrl) {
            skippedCount += input.scenes.length - (i + 1)
            for (let k = i + 1; k < input.scenes.length; k += 1) {
              const sk = input.scenes[k]!
              sceneResults.push({
                sceneNumber: sk.sceneNumber,
                sceneId: sk.sceneId,
                requestId: sk.requestId,
                status: 'skipped',
                errorCode: 'BATCH_SESSION_UNAVAILABLE',
                errorMessage: 'Sessão GPU não pôde ser estabelecida na cena inicial do lote.',
              })
            }
            break
          }
        }
      }
    } finally {
      const sess = activeSession as ActiveLipsyncGpuSession | null
      const keepAliveForNextProject = Boolean(
        sess?.comfyUrl && input.shouldKeepSessionAlive?.(sess) === true,
      )
      if (keepAliveForNextProject && sess) {
        retainedSession = sess
      } else if (sess) {
        const teardown = await this.teardownRetainedSession(sess, {
          reason: `lipsync_batch_${input.batchRequestId}_finished`,
          terminateTemporaryPod: input.terminateTemporaryPodOnFinish !== false,
        })
        stopReport = teardown.stopReport
        tempPodCleanup = teardown.tempPodCleanup
        runpodBillingSnapshot = teardown.runpodBillingSnapshot
      }
    }

    const finalSess = activeSession as ActiveLipsyncGpuSession | null
    const finalStatus: ComfyLipsyncBatchResult['status'] =
      completedCount === input.scenes.length
        ? 'ok'
        : completedCount > 0
          ? 'partial_error'
          : sceneResults.some((r) => r.status === 'needs_approval' || r.errorCode?.startsWith('BUDGET_') || r.errorCode?.startsWith('AUTHORIZATION_'))
            ? 'needs_approval'
            : 'fatal_error'

    return {
      status: finalStatus,
      batchRequestId: input.batchRequestId,
      workflowProfileId: profile.profileId,
      totalRequested: input.scenes.length,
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
    }
  }

  /**
   * Encerra com segurança uma sessão GPU retida (stop via watchdog + terminate verificado apenas para
   * Pods temporários `atlas-pilot-temp-*` de propriedade comprovada; Pods manuais nunca são terminados).
   */
  async teardownRetainedSession(
    sess: ActiveLipsyncGpuSession,
    opts: { reason: string; terminateTemporaryPod?: boolean },
  ): Promise<{
    stopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null
    tempPodCleanup: ComfyLipsyncBatchResult['tempPodCleanup']
    runpodBillingSnapshot: RunpodPodBillingResponse | null
  }> {
    const watchdog = this.deps.watchdog ?? defaultRunpodPilotWatchdog
    let stopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null = null
    let tempPodCleanup: ComfyLipsyncBatchResult['tempPodCleanup'] = null
    let runpodBillingSnapshot: RunpodPodBillingResponse | null = null

    if (sess.startedPodId) {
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
      const podName = sess.createdTempPodName
      try {
        await sess.runpodClient.terminatePod(podId)
        let verified = false
        for (let attempt = 0; attempt < 8; attempt += 1) {
          try {
            const p = await sess.runpodClient.getPod(podId)
            if (String(p?.status ?? '').toUpperCase() === 'TERMINATED') {
              verified = true
              break
            }
          } catch {
            verified = true
            break
          }
          await new Promise((r) => setTimeout(r, 2_000))
        }
        tempPodCleanup = {
          podId,
          podName,
          terminated: true,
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
    return { stopReport, tempPodCleanup, runpodBillingSnapshot }
  }
}

export const defaultComfyLipsyncService = new ComfyLipsyncExecutionService()
