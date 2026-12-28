import fs from 'node:fs'
import path from 'node:path'
import type {
  ComfyBatchView,
  ComfyConfig,
  ComfyConfigPatch,
  ComfyConnectionInfo,
  ComfyCredentialsValidationReport,
  ComfyDiscoverResult,
  ComfyStartResult,
} from '../../../shared/comfy'
import {
  detectComfyWorkflowMapping,
  getBuiltInComfyWorkflow,
  isComfyBuiltInPreset,
  normalizeComfyConfig,
  parseComfyWorkflow,
  pickRunpodComfyPod,
  planComfyScenes,
  podIdFromComfyUrl,
  resolveAiStudioOwnComfyUrl,
} from '../../../shared/comfy'
import type {
  RunpodInfraStatus,
  RunpodPodLifecycleState,
  RunpodStartPodRequest,
  RunpodStartPreview,
  RunpodStopPodRequest,
  RunpodStopPodResult,
} from '../../../shared/runpod'
import type { LtxEnvironmentPlan, LtxEnvironmentPrepStatus } from '../../../shared/ltxEnvironment'
import { lipSyncRefRepository } from '../../repositories/lipSyncRefRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { folderExists } from '../storage/projectFolders'
import { logger } from '../logging/logger'
import { ComfyClient, clearComfyAuthModeCache } from './ComfyClient'
import { ComfyQueueService } from './ComfyQueueService'
import { LipsyncRunpodAutoService } from './runpod/LipsyncRunpodAutoService'
import {
  ensureLtx25ModelsInstalled,
  launchLtx23ExecDownload,
  podIdFromRunpodProxyUrl,
} from './ltx25AutoProvisioner'
import { validateComfyIntegrationCredentials } from './credentialValidator'
import { sqliteComfyStore } from './comfyStore'
import { coerceComfyDownloadDir, ensureComfyDownloadDir, isLiveDirectorLayerBBatch } from './outputDir'
import { createRunpodClient, listRunpodPods, resolveRunpodComfyUrl } from './runpod'
import { ManualPodCleanup } from './runpod/ManualPodCleanup'
import { RunpodLifecycleManager } from './runpod/RunpodLifecycleManager'
import { ComfyConnectOrchestrator } from './runpod/comfyConnectOrchestrator'
import type {
  ComfyConnectConfirmRequest,
  ComfyConnectConfirmResult,
  ComfyConnectPrepareResult,
  ComfyConnectRefreshResult,
} from '../../../shared/comfyConnect'
import type { ComfyGpuRecoveryConfirmRequest } from '../../../shared/comfyGpuRecovery'
import {
  diagnoseLtxEnvironmentPrep,
  getLtxEnvironmentPlan,
  saveLtxEnvironmentPlan,
} from './runpod/ltxEnvironmentService'
import type { ExportLtxWorkflowResult, LtxPhase4ValidationStatus } from '../../../shared/ltxPhase4'
import type { LtxControlledValidationPlan } from '../../../shared/ltxControlledValidation'
import type { LtxAutoDetectResult } from '../../../shared/ltxAutoDetect'
import type { LtxDetectionBootResult } from '../../../shared/ltxDetectionSnapshot'
import { exportLtxWorkflowFromSqlite } from './runpod/exportLtxWorkflow'
import { validateLtxPhase4 } from './runpod/ltxPhase4Service'
import { prepareLtxControlledValidation } from './runpod/ltxControlledValidationService'
import { detectAndConfigureLtxEnvironment } from './runpod/ltxAutoDetectService'
import {
  bootstrapLtxEnvironment,
  getSavedLtxDetectionForAccount,
} from './runpod/ltxDetectionBootstrap'
import { refreshRunpodInfraStatus } from './runpod/refreshRunpodStatus'
import {
  fingerprintRunpodAccount,
  getCachedRunpodStatus,
  getRunpodStatusCacheMeta,
  setCachedRunpodStatus,
  clearRunpodStatusCache,
  withRunpodStatusInFlight,
} from './runpod/runpodStatusCache'
import { cropComfyVideoTo1080p, trimComfyVideoToAudio } from './trimComfyVideo'
import type { LtxPresetRuntimeId } from '../../../shared/aiStudio/ltx23Provisioning'
import {
  clampRunpodMaxUsdPerHour,
  type RunpodGpuSelectionLiveState,
  type RunpodSelectionPlan,
  type RunpodSelectionStrategy,
} from '../../../shared/runpodGpuSelection'
import { defaultRunpodGpuTelemetryStore } from '../aiStudio/RunpodGpuTelemetryStore'

export const runpodLifecycleManager = new RunpodLifecycleManager({
  createClient: createRunpodClient,
  getApiKey: () => sqliteComfyStore.getRunpodApiKey(),
  getWorkflow: () => sqliteComfyStore.getWorkflow(),
  saveBaseUrl: (url) => {
    saveComfyConfig({ baseUrl: url })
  },
  getDryRunDefault: () => sqliteComfyStore.getConfig().runpodDryRunStarts,
  log: (event, data) => logger.info(event, data),
})

export const comfyConnectOrchestrator = new ComfyConnectOrchestrator({
  getApiKey: () => sqliteComfyStore.getRunpodApiKey(),
  getConfig: () => sqliteComfyStore.getConfig(),
  saveConfig: (patch) => saveComfyConfig(patch),
  getWorkflow: () => sqliteComfyStore.getWorkflow(),
  getLtxPlan: () => getLtxEnvironmentPlan(),
  modelsPersistentlyVerified: () => {
    const saved = getSavedLtxDetectionForAccount(sqliteComfyStore.getRunpodApiKey())
    return Boolean(saved.detection?.persistence?.modelsPersistentlyVerified)
  },
  getRunpodStatus: (options) => getRunpodInfraStatus(options),
  lifecycle: runpodLifecycleManager,
  createClient: createRunpodClient,
  log: (event, data) => logger.info(event, data),
})

export async function prepareComfyConnect(): Promise<ComfyConnectPrepareResult> {
  return comfyConnectOrchestrator.prepare()
}

export async function confirmComfyConnect(
  request: ComfyConnectConfirmRequest,
): Promise<ComfyConnectConfirmResult> {
  return comfyConnectOrchestrator.confirm(request)
}

export async function confirmComfyGpuRecovery(
  request: ComfyGpuRecoveryConfirmRequest,
): Promise<ComfyConnectConfirmResult> {
  return comfyConnectOrchestrator.confirmRecovery(request)
}

export async function refreshComfyConnectStatus(): Promise<ComfyConnectRefreshResult> {
  return comfyConnectOrchestrator.refreshStatus()
}

export { prepareLipsyncControlledTest } from './runpod/lipsyncControlledTestService'
export type { LipsyncControlledTestPlan } from '../../../shared/lipsyncControlledTest'
export { prepareGpuRecoveryValidation } from './runpod/gpuRecoveryValidationService'
export type { GpuRecoveryValidationBundle } from '../../../shared/gpuRecoveryValidation'

function liveComfyDownloadDir(projectId: string | null): string | null {
  if (!projectId) return null
  const folder = projectRepository.get(projectId)?.projectFolderPath ?? null
  return ensureComfyDownloadDir(folder)
}

let editorIngestHook:
  | ((info: { batch: { projectId: string | null }; job: { sceneNumber: number; audioPath: string }; outputPath: string }) => Promise<void>)
  | null = null

/** O Editor registra o hook depois — evita ciclo de import no boot. */
export function setComfyEditorIngestHook(
  hook: typeof editorIngestHook,
) {
  editorIngestHook = hook
}

function isBlockedSsrfComfyUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true
    const host = parsed.hostname.toLowerCase()
    if (
      host === '169.254.169.254' ||
      host === '100.100.100.200' ||
      host === 'metadata.google.internal' ||
      host.startsWith('169.254.')
    ) {
      return true
    }
    return false
  } catch {
    return true
  }
}

function canAttachSavedComfyAuth(targetUrl: string, configuredUrl: string): boolean {
  try {
    const target = new URL(targetUrl.trim())
    const host = target.hostname.toLowerCase()
    if (host === '127.0.0.1' || host === 'localhost' || host === '::1') return true
    if (host.endsWith('.proxy.runpod.net')) return true
    if (configuredUrl.trim()) {
      const configured = new URL(configuredUrl.trim())
      if (target.origin.toLowerCase() === configured.origin.toLowerCase()) return true
    }
    return false
  } catch {
    return false
  }
}

export function createComfyClient(baseUrl?: string, batchId?: string): ComfyClient {
  const configuredUrl = sqliteComfyStore.getConfig().baseUrl
  const effectiveUrl = baseUrl ?? configuredUrl
  if (effectiveUrl && isBlockedSsrfComfyUrl(effectiveUrl)) {
    throw new Error('URL do ComfyUI bloqueada pela política de segurança (protocolo ou destino de metadata inválido).')
  }
  const pinnedAuth = batchId ? sqliteComfyStore.getBatchComfyAuth(batchId) : null
  const auth = pinnedAuth ?? (
    !baseUrl || canAttachSavedComfyAuth(effectiveUrl, configuredUrl)
      ? sqliteComfyStore.getComfyAuthTokenSafe()
      : '')
  return new ComfyClient(effectiveUrl, auth)
}

const lipsyncRunpodAutoService = new LipsyncRunpodAutoService({
  getConfig: () => sqliteComfyStore.getConfig(),
  getApiKey: () => sqliteComfyStore.getRunpodApiKey(),
  getHfToken: () => sqliteComfyStore.getHfTokenSafe(),
  canStoreAuth: () => sqliteComfyStore.canStoreManagedRunpodAuth(),
  readLeases: () => sqliteComfyStore.readManagedRunpodLeases(),
  writeLeases: leases => sqliteComfyStore.writeManagedRunpodLeases(leases),
  createClient: createRunpodClient,
  log: (event, detail) => logger.info(event, detail),
  onLateRelease: (batchId) => {
    const setup = sqliteComfyStore.getBatchSetup?.(batchId)
    if (setup) sqliteComfyStore.updateBatchSetup?.(batchId, { ...setup, baseUrl: '' }, '')
    sqliteComfyStore.updateBatch(batchId, { lastError: 'GPU desligada e apagada na RunPod.' })
  },
})

/** Outro lote ou o Clipe com IA pode estar no mesmo Pod; apagar aqui perderia a renderização dele. */
async function isManualPodInUse(podId: string): Promise<boolean> {
  const cfg = sqliteComfyStore.getConfig()
  const usedByBatch = sqliteComfyStore.activeBatches().some((batch) => {
    const setup = sqliteComfyStore.getBatchSetup?.(batch.id)
    return podIdFromRunpodProxyUrl(setup ? setup.baseUrl : cfg.baseUrl) === podId
  })
  if (usedByBatch) return true
  const { persistentProductionQueueStore } = await import('../aiStudio/PersistentProductionQueueStore')
  const active = persistentProductionQueueStore.listItems({ queueKind: 'comfy_lipsync', statuses: ['queued', 'waiting_retry', 'running'] })
  return active.length > 0 && (
    podIdFromRunpodProxyUrl(resolveAiStudioOwnComfyUrl(cfg) ?? '') === podId ||
    active.some((item) => JSON.stringify(item.payload ?? null).includes(podId)))
}

export const manualPodCleanup = new ManualPodCleanup({
  getApiKey: () => sqliteComfyStore.getRunpodApiKey(),
  createClient: createRunpodClient,
  isPodInUse: isManualPodInUse,
  isComfyReachable: async (baseUrl) => {
    const response = await fetch(new URL('/system_stats', baseUrl), { signal: AbortSignal.timeout(15_000) })
    await response.body?.cancel().catch(() => undefined)
    // O proxy da RunPod devolve 404 ou 5xx quando o Pod não existe mais ou está parado.
    return response.status !== 404 && response.status < 500
  },
  read: () => sqliteComfyStore.readManualPodCleanup(),
  write: (entries) => sqliteComfyStore.writeManualPodCleanup(entries),
  notify: (entry, message) => {
    if (entry.batchId && sqliteComfyStore.getBatch(entry.batchId)?.status === 'done') {
      sqliteComfyStore.updateBatch(entry.batchId, { lastError: message })
    }
  },
  onDeleted: (entry) => {
    clearRunpodStatusCache()
    const setup = entry.batchId ? sqliteComfyStore.getBatchSetup?.(entry.batchId) : null
    if (entry.batchId && setup) sqliteComfyStore.updateBatchSetup?.(entry.batchId, { ...setup, podReleased: true }, '')
    // O endereço salvo apontava para um Pod que não existe mais.
    const cfg = sqliteComfyStore.getConfig()
    if (podIdFromRunpodProxyUrl(cfg.baseUrl) === entry.podId) saveComfyConfig({ baseUrl: '' })
  },
  log: (event, data) => logger.info(event, data),
})

/** Clipe concluído em um Pod escolhido pelo usuário: desliga e apaga, se a chave da aba LipSync estiver ligada. */
export function scheduleManualPodDeletion(baseUrl: string, batchId: string | null) {
  const podId = podIdFromRunpodProxyUrl(baseUrl)
  if (!podId || sqliteComfyStore.getConfig().runpodAutoStopManualPod === false) return
  manualPodCleanup.schedule({ podId, batchId, baseUrl })
}

export const comfyQueueService = new ComfyQueueService({
  managedRunpod: lipsyncRunpodAutoService,
  store: sqliteComfyStore,
  createClient: (baseUrl, batchId) => createComfyClient(baseUrl, batchId),
  log: (event, data) => logger.info(event, data),
  trimOutput: trimComfyVideoToAudio,
  cropOutputTo1080p: cropComfyVideoTo1080p,
  resolveOutputDir: (batch) => {
    const base = liveComfyDownloadDir(batch.projectId)
    if (base && path.basename(batch.outputDir).toLowerCase() === 'lipsync-broll') {
      const dir = path.join(path.dirname(base), 'lipsync-broll')
      fs.mkdirSync(dir, { recursive: true })
      return dir
    }
    return base ?? coerceComfyDownloadDir(batch.outputDir, null)
  },
  onVideoDownloaded: async (info) => {
    if (editorIngestHook) await editorIngestHook(info)
  },
  currentComfyAuth: () => sqliteComfyStore.getComfyAuthTokenSafe(),
  onBatchFinished: ({ batch, baseUrl, managedRunpod, undownloadedCount }) => {
    if (managedRunpod) return
    if (undownloadedCount > 0) {
      if (podIdFromRunpodProxyUrl(baseUrl) && sqliteComfyStore.getConfig().runpodAutoStopManualPod !== false) {
        sqliteComfyStore.updateBatch(batch.id, { lastError: 'Atenção: o Pod continua ligado porque há vídeo pronto que não baixou. Clique em Retomar faltantes; depois do download ele é apagado.' })
      }
      return
    }
    scheduleManualPodDeletion(baseUrl, batch.id)
  },
  recoverConnection: async () => {
    if (!sqliteComfyStore.getRunpodApiKey()) return null
    const discovered = await discoverComfyUrl().catch(() => null)
    return discovered?.ok && discovered.baseUrl ? discovered.baseUrl : null
  },
  ensureLtx25Models: async ({ baseUrl, client, onProgress }) => {
    if (!client.queueManagerModelInstall || !client.startManagerQueue) return
    const hfToken = sqliteComfyStore.getHfTokenSafe()
    const podId = podIdFromRunpodProxyUrl(baseUrl)
    const runpodApiKey = podId ? sqliteComfyStore.getRunpodApiKey() : ''
    const result = await ensureLtx25ModelsInstalled(
      {
        listModels: (folder) => client.listModels(folder),
        queueManagerModelInstall: (model) => client.queueManagerModelInstall!(model),
        startManagerQueue: () => client.startManagerQueue!(),
        // Pod da RunPod: baixa direto no Pod, como o Clipe com IA (o Manager recusa o LTX-2.3).
        execDownload:
          podId && runpodApiKey
            ? async (missing) => {
                const rp = createRunpodClient(runpodApiKey)
                return launchLtx23ExecDownload({
                  podId,
                  hfToken,
                  missingFilenames: missing.map((m) => m.filename),
                  execInPod: (command, env, timeoutSeconds) =>
                    rp.execPod(podId, { command, timeoutSeconds, ...(env ? { env } : {}) }),
                })
              }
            : undefined,
      },
      {
        hfToken,
        waitForCompletion: true,
        log: (event, data) => logger.info(event, { baseUrl, ...(data ?? {}) }),
        onProgress: ({ present, total }) => {
          onProgress(`Baixando componentes LTX-2.3 automaticamente no Pod (${present}/${total} prontos)…`)
        },
      },
    )
    if (!result.ok) {
      throw new Error(result.message)
    }
  },
})

export function getComfyConfig(): ComfyConfig {
  return sqliteComfyStore.getConfig()
}

/** O mapeamento do workflow muda pela seleção de preset (LTX 2.3 / 2.5) ou importação JSON. */
export function saveComfyConfig(patch: ComfyConfigPatch) {
  if (patch.runpodApiKey !== undefined) {
    sqliteComfyStore.saveRunpodApiKey(patch.runpodApiKey)
    clearRunpodStatusCache()
  }
  if (patch.comfyAuthToken !== undefined) {
    sqliteComfyStore.saveComfyAuthToken(patch.comfyAuthToken)
    clearComfyAuthModeCache()
  }
  if (patch.hfToken !== undefined) {
    sqliteComfyStore.saveHfToken(patch.hfToken)
  }
  const current = sqliteComfyStore.getConfig()
  let workflowPreset = current.workflowPreset
  let workflowName = current.workflowName
  let workflowMapping = current.workflowMapping

  if (isComfyBuiltInPreset(patch.workflowPreset)) {
    const builtIn = getBuiltInComfyWorkflow(patch.workflowPreset)
    workflowPreset = builtIn.preset
    workflowName = builtIn.name
    workflowMapping = builtIn.mapping
  } else if (patch.workflowPreset === 'custom') {
    const custom = sqliteComfyStore.getCustomWorkflow()
    if (!custom) {
      throw new Error('Importe primeiro um arquivo JSON de workflow personalizado.')
    }
    workflowPreset = 'custom'
    workflowName = custom.name
    workflowMapping = detectComfyWorkflowMapping(custom.workflow)
  }

  const saved = sqliteComfyStore.saveConfig(
    normalizeComfyConfig({
      ...current,
      baseUrl: patch.baseUrl ?? current.baseUrl,
      queueSize: patch.queueSize ?? current.queueSize,
      durationPadding: patch.durationPadding ?? current.durationPadding,
      trimToAudio: patch.trimToAudio ?? current.trimToAudio,
      cropTo1080p: patch.cropTo1080p ?? current.cropTo1080p,
      workflowPreset,
      workflowName,
      workflowMapping,
      lipsyncRunpodAutomatic: patch.lipsyncRunpodAutomatic ?? current.lipsyncRunpodAutomatic,
      runpodAutoStopManualPod:
        patch.runpodAutoStopManualPod !== undefined
          ? patch.runpodAutoStopManualPod
          : current.runpodAutoStopManualPod,
      runpodAutoInfraEnabled:
        patch.runpodAutoInfraEnabled !== undefined
          ? patch.runpodAutoInfraEnabled
          : current.runpodAutoInfraEnabled,
      runpodPreferredPodId:
        patch.runpodPreferredPodId !== undefined
          ? patch.runpodPreferredPodId
          : current.runpodPreferredPodId,
      runpodDryRunStarts:
        patch.runpodDryRunStarts !== undefined ? patch.runpodDryRunStarts : current.runpodDryRunStarts,
      runpodUseNetworkVolume:
        patch.runpodUseNetworkVolume !== undefined
          ? patch.runpodUseNetworkVolume
          : current.runpodUseNetworkVolume,
      runpodNetworkVolumeName:
        patch.runpodNetworkVolumeName !== undefined
          ? patch.runpodNetworkVolumeName
          : current.runpodNetworkVolumeName,
      runpodNetworkVolumeId:
        patch.runpodNetworkVolumeId !== undefined
          ? patch.runpodNetworkVolumeId
          : current.runpodNetworkVolumeId,
      runpodUseGlobalVolume:
        patch.runpodUseGlobalVolume !== undefined
          ? patch.runpodUseGlobalVolume
          : current.runpodUseGlobalVolume,
      runpodGlobalVolumeName:
        patch.runpodGlobalVolumeName !== undefined
          ? patch.runpodGlobalVolumeName
          : current.runpodGlobalVolumeName,
      runpodGlobalVolumeId:
        patch.runpodGlobalVolumeId !== undefined
          ? patch.runpodGlobalVolumeId
          : current.runpodGlobalVolumeId,
      runpodMaxUsdPerHour:
        patch.runpodMaxUsdPerHour !== undefined
          ? clampRunpodMaxUsdPerHour(patch.runpodMaxUsdPerHour)
          : current.runpodMaxUsdPerHour,
      runpodMaxConcurrentPods: patch.runpodMaxConcurrentPods ?? current.runpodMaxConcurrentPods,
      runpodMaxAggregateUsdPerHour: patch.runpodMaxAggregateUsdPerHour ?? current.runpodMaxAggregateUsdPerHour,
      runpodRequirePersistentModels: patch.runpodRequirePersistentModels ?? current.runpodRequirePersistentModels,
      runpodSelectionStrategy:
        patch.runpodSelectionStrategy !== undefined
          ? patch.runpodSelectionStrategy
          : current.runpodSelectionStrategy,
      aiStudioComfyMode: patch.aiStudioComfyMode ?? current.aiStudioComfyMode,
      aiStudioComfyUrl: patch.aiStudioComfyUrl ?? current.aiStudioComfyUrl,
    }),
  )
  defaultRunpodGpuTelemetryStore.updateLiveState({
    maxUsdPerHour: saved.runpodMaxUsdPerHour,
    strategy: saved.runpodSelectionStrategy,
    useNetworkVolume: saved.runpodUseNetworkVolume,
    preferredStorageName: saved.runpodNetworkVolumeName,
    useGlobalVolume: saved.runpodUseGlobalVolume,
    preferredGlobalVolumeName: saved.runpodGlobalVolumeName,
  })
  return saved
}

export function getRunpodGpuSelectionLiveState(): RunpodGpuSelectionLiveState {
  const cfg = sqliteComfyStore.getConfig()
  const state = defaultRunpodGpuTelemetryStore.getLiveState()
  if (state.source === 'active_execution') {
    return state
  }
  return {
    ...state,
    maxUsdPerHour: cfg.runpodMaxUsdPerHour,
    strategy: cfg.runpodSelectionStrategy,
    useNetworkVolume: cfg.runpodUseNetworkVolume,
    preferredStorageName: cfg.runpodNetworkVolumeName,
    useGlobalVolume: cfg.runpodUseGlobalVolume,
    preferredGlobalVolumeName: cfg.runpodGlobalVolumeName,
  }
}

export async function previewRunpodGpuSelection(options?: {
  targetPreset?: LtxPresetRuntimeId
  useNetworkVolume?: boolean
  preferredStorageName?: string
  useGlobalVolume?: boolean
  preferredGlobalVolumeName?: string
  maxUsdPerHour?: number
  strategy?: RunpodSelectionStrategy
  sceneCountEstimate?: number
}): Promise<{
  runpodApiKeyAvailable: boolean
  plan: RunpodSelectionPlan | null
  liveState: RunpodGpuSelectionLiveState
  error?: string
}> {
  const { defaultComfyLipsyncService } = await import('../aiStudio/ComfyLipsyncExecutionService')
  return defaultComfyLipsyncService.previewIntelligentGpuSelection(options)
}

/**
 * Valida gratuitamente as credenciais salvas de RunPod e Hugging Face (6/6 modelos oficiais LTX-2.5)
 * sem criar Pods, ligar GPUs ou consumir créditos.
 */
export async function validateComfyCredentials(): Promise<ComfyCredentialsValidationReport> {
  const cfg = sqliteComfyStore.getConfig()
  return validateComfyIntegrationCredentials({
    runpodApiKey: sqliteComfyStore.getRunpodApiKey(),
    hfToken: sqliteComfyStore.getHfTokenSafe(),
    networkVolumeName: cfg.runpodNetworkVolumeName,
  })
}

export function importComfyWorkflow(filePath: string): ComfyConfig {
  const text = fs.readFileSync(filePath, 'utf8')
  const workflow = parseComfyWorkflow(text)
  const mapping = detectComfyWorkflowMapping(workflow)
  const fileName = path.basename(filePath)
  sqliteComfyStore.saveWorkflow(workflow, fileName)
  const current = sqliteComfyStore.getConfig()
  return sqliteComfyStore.saveConfig({
    ...current,
    workflowPreset: 'custom',
    workflowName: fileName,
    workflowMapping: mapping,
  })
}

export async function testComfyConnection(baseUrl?: string): Promise<ComfyConnectionInfo> {
  try {
    return await createComfyClient(baseUrl).systemStats()
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

export async function discoverComfyUrl(): Promise<ComfyDiscoverResult> {
  const apiKey = sqliteComfyStore.getRunpodApiKey()
  if (!apiKey) {
    throw new Error(
      'Cole a chave da API do RunPod nas Configurações (uma vez). Depois o Atlas puxa a URL sozinho.',
    )
  }
  const current = sqliteComfyStore.getConfig()
  const preferredId = podIdFromComfyUrl(current.baseUrl)
  const pods = await listRunpodPods(apiKey)
  const preferredStillRunning = Boolean(
    preferredId && pickRunpodComfyPod(pods, preferredId)?.id === preferredId,
  )

  // Só reutiliza a URL se o pod da URL ainda estiver RUNNING com Comfy.
  if (current.baseUrl && preferredStillRunning) {
    const connection = await testComfyConnection(current.baseUrl)
    if (connection.ok) {
      return {
        ok: true,
        changed: false,
        baseUrl: current.baseUrl,
        podId: preferredId ?? '',
        podName: '',
        message: connection.message,
        connection,
      }
    }
  }

  // Pod antigo saiu / URL sem pod válido: nunca mantém endereço obsoleto como se fosse válido.
  const resolved = await resolveRunpodComfyUrl(apiKey, preferredStillRunning ? current.baseUrl : '')
  const saved = saveComfyConfig({ baseUrl: resolved.baseUrl })
  const connection = await testComfyConnection(saved.baseUrl)
  return {
    ok: connection.ok,
    changed: saved.baseUrl !== current.baseUrl,
    baseUrl: saved.baseUrl,
    podId: resolved.podId,
    podName: resolved.podName,
    message: connection.ok
      ? `URL do pod ${resolved.podName}`
      : /401/.test(connection.message)
        ? connection.message
        : `Pod ${resolved.podName} encontrado, mas o ComfyUI ainda não respondeu. Espere uns segundos e teste.`,
    connection,
  }
}

function applySuggestedComfyUrlIfReady(status: RunpodInfraStatus): RunpodInfraStatus {
  if (!status.comfy?.ok || !status.suggestedUrl) return status
  const suggested = status.suggestedUrl.trim()
  if (!suggested) return status
  const configured = status.configuredUrl.trim()
  const shouldApply = !configured || status.urlStale
  if (!shouldApply || suggested === configured) return status
  saveComfyConfig({ baseUrl: suggested })
  return {
    ...status,
    configuredUrl: suggested,
    urlStale: false,
  }
}

/** Snapshot em cache (sem rede). Null se nunca consultou ou conta mudou. */
export function getCachedRunpodInfraStatus(): RunpodInfraStatus | null {
  const fingerprint = fingerprintRunpodAccount(sqliteComfyStore.getRunpodApiKey())
  const cached = getCachedRunpodStatus(fingerprint)
  if (!cached) return null
  return {
    ...cached,
    lifecycle: runpodLifecycleManager.getLatest(),
    preferredPodId: sqliteComfyStore.getConfig().runpodPreferredPodId || cached.preferredPodId,
  }
}

export function getRunpodInfraStatusMeta(): {
  status: RunpodInfraStatus | null
  stale: boolean
  fetchedAtMs: number | null
} {
  const fingerprint = fingerprintRunpodAccount(sqliteComfyStore.getRunpodApiKey())
  const meta = getRunpodStatusCacheMeta(fingerprint)
  if (!meta.status) return meta
  return {
    ...meta,
    status: {
      ...meta.status,
      lifecycle: runpodLifecycleManager.getLatest(),
      preferredPodId: sqliteComfyStore.getConfig().runpodPreferredPodId || meta.status.preferredPodId,
    },
  }
}

/**
 * Status somente-leitura da conta Runpod + Comfy (Fase 1/2).
 * Usa cache + dedupe; `force` ignora TTL e força novo GET.
 */
export async function getRunpodInfraStatus(options?: {
  force?: boolean
}): Promise<RunpodInfraStatus> {
  const apiKey = sqliteComfyStore.getRunpodApiKey()
  const fingerprint = fingerprintRunpodAccount(apiKey)
  const force = Boolean(options?.force)
  const meta = getRunpodStatusCacheMeta(fingerprint)

  if (!force && meta.status && !meta.stale) {
    return {
      ...meta.status,
      lifecycle: runpodLifecycleManager.getLatest(),
      preferredPodId: sqliteComfyStore.getConfig().runpodPreferredPodId || meta.status.preferredPodId,
    }
  }

  return withRunpodStatusInFlight(
    async () => {
      const config = sqliteComfyStore.getConfig()
      let status = await refreshRunpodInfraStatus({
        getApiKey: () => sqliteComfyStore.getRunpodApiKey(),
        getConfiguredUrl: () => config.baseUrl,
        getAutoInfraEnabled: () => config.runpodAutoInfraEnabled,
        getPreferredPodId: () => config.runpodPreferredPodId || null,
        getDryRunStarts: () => config.runpodDryRunStarts,
        getLifecycle: () => runpodLifecycleManager.getLatest(),
        testComfy: testComfyConnection,
      })
      status = applySuggestedComfyUrlIfReady(status)
      setCachedRunpodStatus(fingerprintRunpodAccount(sqliteComfyStore.getRunpodApiKey()), status)
      return status
    },
    { force },
  )
}

/** Compatibilidade com clientes antigos, sem criar ou alterar armazenamento na conta. */
export async function setupGlobalModelLibrary(_request: { name: string; volumeId?: string; acceptStorageCost: boolean }): Promise<{ config: ComfyConfig; created: boolean; volumeId: string }> {
  throw new Error('Global Volume foi desativado para novas GPUs automáticas. O Atlas prepara os modelos no disco local do Pod.')
}

export async function previewRunpodPodStart(podId: string): Promise<RunpodStartPreview> {
  return runpodLifecycleManager.previewStart(podId)
}

export async function startRunpodExistingPod(
  request: RunpodStartPodRequest,
): Promise<RunpodPodLifecycleState> {
  if (request.podId.trim()) {
    saveComfyConfig({ runpodPreferredPodId: request.podId.trim() })
  }
  return runpodLifecycleManager.startExistingPod(request)
}

export async function stopRunpodExistingPod(
  request: RunpodStopPodRequest,
): Promise<RunpodStopPodResult> {
  const config = sqliteComfyStore.getConfig()
  const result = await runpodLifecycleManager.stopExistingPod(request, {
    currentBaseUrl: config.baseUrl,
  })
  // Força próximo status a reler pods (EXITED) sem cache velho.
  clearRunpodStatusCache()
  return result
}

export async function cleanupSupersededRunpodPodsForAccount(options?: {
  dryRun?: boolean
  keepPodId?: string | null
}): Promise<import('./runpod/podCleanupService').CleanupSupersededPodsResult> {
  const { cleanupSupersededRunpodPods } = await import('./runpod/podCleanupService')
  const config = sqliteComfyStore.getConfig()
  const status = await getRunpodInfraStatus({ force: true })
  const keepPodId =
    options?.keepPodId?.trim() ||
    config.runpodPreferredPodId ||
    status.preferredPodId ||
    status.selectedPod?.id ||
    null
  const dryRun = options?.dryRun ?? config.runpodDryRunStarts
  const result = await cleanupSupersededRunpodPods({
    pods: status.pods,
    keepPodId,
    dryRun,
    createClient: createRunpodClient,
    getApiKey: () => sqliteComfyStore.getRunpodApiKey(),
    log: (event, data) => logger.info(event, data),
  })
  if (result.terminated.length > 0) clearRunpodStatusCache()
  return result
}

export function getRunpodPodLifecycle(): RunpodPodLifecycleState | null {
  return runpodLifecycleManager.getLatest()
}

export function getLtxEnvPlan(): LtxEnvironmentPlan {
  return getLtxEnvironmentPlan()
}

export function saveLtxEnvPlan(patch: Partial<LtxEnvironmentPlan>): LtxEnvironmentPlan {
  return saveLtxEnvironmentPlan(patch)
}

/** Diagnóstico Fase 3 — somente leitura / dry-run. */
export async function getLtxEnvironmentStatus(): Promise<LtxEnvironmentPrepStatus> {
  return diagnoseLtxEnvironmentPrep({
    getApiKey: () => sqliteComfyStore.getRunpodApiKey(),
    getWorkflow: () => sqliteComfyStore.getWorkflow(),
    getWorkflowName: () => sqliteComfyStore.getConfig().workflowName,
  })
}

/** Exporta o workflow real do SQLite (API JSON) — Fase 4. */
export function exportLtxWorkflow(): ExportLtxWorkflowResult {
  return exportLtxWorkflowFromSqlite({
    workflow: sqliteComfyStore.getWorkflow(),
    workflowName: sqliteComfyStore.getConfig().workflowName,
  })
}

/** Validação controlada Fase 4 — dry-run; sem provisionamento pago. */
export async function validateLtxPhase4Environment(): Promise<LtxPhase4ValidationStatus> {
  const config = sqliteComfyStore.getConfig()
  return validateLtxPhase4({
    getApiKey: () => sqliteComfyStore.getRunpodApiKey(),
    getWorkflow: () => sqliteComfyStore.getWorkflow(),
    getWorkflowName: () => config.workflowName,
    getComfyBaseUrl: () => config.baseUrl,
    getPreferredPodId: () => config.runpodPreferredPodId || null,
  })
}

/** Pré-Fase 5 — plano de validação real controlada (dry-run / aprovação). */
export async function prepareLtxControlledValidationPlan(): Promise<LtxControlledValidationPlan> {
  const config = sqliteComfyStore.getConfig()
  return prepareLtxControlledValidation({
    getApiKey: () => sqliteComfyStore.getRunpodApiKey(),
    getComfyBaseUrl: () => config.baseUrl,
    getPreferredPodId: () => config.runpodPreferredPodId || null,
    getWorkflowName: () => config.workflowName,
  })
}

function ltxDetectDeps(mode?: 'full' | 'light' | 'auto') {
  const config = sqliteComfyStore.getConfig()
  return {
    getApiKey: () => sqliteComfyStore.getRunpodApiKey(),
    getWorkflow: () => sqliteComfyStore.getWorkflow(),
    getWorkflowName: () => config.workflowName,
    getComfyBaseUrl: () => config.baseUrl,
    getPreferredPodId: () => config.runpodPreferredPodId || null,
    getS3Credentials: () => sqliteComfyStore.getRunpodS3Credentials(),
    mode,
  }
}

/** Detectar e configurar ambiente LTX (somente leitura + salvar preferências). */
export async function detectLtxEnvironmentAuto(options?: {
  forceFullScan?: boolean
}): Promise<LtxAutoDetectResult> {
  return detectAndConfigureLtxEnvironment({
    ...ltxDetectDeps(options?.forceFullScan ? 'full' : 'auto'),
    persistSnapshot: true,
  })
}

/** Snapshot salvo da conta atual (sem rede). */
export function getSavedLtxDetection(): {
  detection: LtxAutoDetectResult | null
  savedAt: string | null
  inventoryVerifiedAt: string | null
} {
  const { snapshot, detection } = getSavedLtxDetectionForAccount(sqliteComfyStore.getRunpodApiKey())
  return {
    detection,
    savedAt: snapshot?.savedAt ?? null,
    inventoryVerifiedAt: snapshot?.inventoryVerifiedAt ?? null,
  }
}

/**
 * Ao abrir Configurações: restaura estado salvo e atualiza leve (sem S3 completo se fresco).
 * Não inicia GPU.
 */
export async function bootstrapLtxEnvironmentAuto(options?: {
  forceFullScan?: boolean
}): Promise<LtxDetectionBootResult> {
  return bootstrapLtxEnvironment({
    ...ltxDetectDeps(options?.forceFullScan ? 'full' : 'auto'),
    forceFullScan: options?.forceFullScan,
    persistSnapshot: true,
  })
}

export function getRunpodS3CredentialStatus(): {
  configured: boolean
  accessKeyPreview: string | null
} {
  const creds = sqliteComfyStore.getRunpodS3Credentials()
  if (!creds) return { configured: false, accessKeyPreview: null }
  const id = creds.accessKeyId
  const preview = id.length <= 10 ? `${id.slice(0, 4)}…` : `${id.slice(0, 8)}…${id.slice(-4)}`
  return { configured: true, accessKeyPreview: preview }
}

export function saveRunpodS3CredentialBundle(input: {
  accessKeyId: string
  secretAccessKey: string
} | null): { configured: boolean; accessKeyPreview: string | null } {
  if (!input?.accessKeyId?.trim() || !input?.secretAccessKey?.trim()) {
    sqliteComfyStore.saveRunpodS3Credentials(null)
    return { configured: false, accessKeyPreview: null }
  }
  sqliteComfyStore.saveRunpodS3Credentials({
    accessKeyId: input.accessKeyId.trim(),
    secretAccessKey: input.secretAccessKey.trim(),
  })
  return getRunpodS3CredentialStatus()
}

/**
 * Após cadastrar S3: roda configuração inicial uma vez (GET/S3 list read-only).
 * Não inicia GPU.
 */
export async function saveRunpodS3CredentialsAndBootstrap(input: {
  accessKeyId: string
  secretAccessKey: string
} | null): Promise<{
  configured: boolean
  accessKeyPreview: string | null
  boot: LtxDetectionBootResult | null
}> {
  const status = saveRunpodS3CredentialBundle(input)
  if (!status.configured) return { ...status, boot: null }
  const boot = await bootstrapLtxEnvironmentAuto({ forceFullScan: true })
  return { ...status, boot }
}

const previewBatchNameCache = new Map<string, string>()

function resolveAtlasPreviewBatchName(outputDir: string | null | undefined): string | null {
  if (!outputDir?.trim()) return null
  const resolved = path.resolve(outputDir)
  const cached = previewBatchNameCache.get(resolved)
  if (cached) return cached
  const videoProdDir = path.resolve(resolved, '..', '..', '..')
  if (path.basename(videoProdDir).toLowerCase() !== 'video-production') return null
  const planFile = path.join(path.dirname(videoProdDir), 'plan.json')
  let label = 'Atlas Preview'
  try {
    if (fs.existsSync(planFile)) {
      const parsed = JSON.parse(fs.readFileSync(planFile, 'utf8')) as { name?: unknown }
      if (typeof parsed.name === 'string' && parsed.name.trim()) {
        label = `Atlas Preview · ${parsed.name.trim()}`
      }
    }
  } catch {
    /* mantém rótulo genérico Atlas Preview */
  }
  previewBatchNameCache.set(resolved, label)
  return label
}

function withProjectName(view: ComfyBatchView | null): ComfyBatchView | null {
  if (!view) return null
  const name = view.batch.projectId
    ? projectRepository.get(view.batch.projectId)?.name ?? null
    : resolveAtlasPreviewBatchName(view.batch.outputDir)
  return { ...view, projectName: name }
}

export function listComfyViews(): ComfyBatchView[] {
  return comfyQueueService.listViews().map((view) => withProjectName(view)!)
}

export function latestComfyView(): ComfyBatchView | null {
  return withProjectName(comfyQueueService.latestView())
}

/** Lotes em andamento passam a gravar em `{pasta vinculada}/lipsync` (ou `lipsync-broll` na Camada B do Live Director). */
export function remapActiveComfyOutputDirs() {
  for (const batch of sqliteComfyStore.activeBatches()) {
    const resolved = liveComfyDownloadDir(batch.projectId)
    if (!resolved) continue
    const isLayerB = path.basename(batch.outputDir).toLowerCase() === 'lipsync-broll'
    const targetDir = isLayerB ? path.join(path.dirname(resolved), 'lipsync-broll') : resolved
    if (isLayerB) fs.mkdirSync(targetDir, { recursive: true })
    if (path.resolve(batch.outputDir) === path.resolve(targetDir)) continue
    sqliteComfyStore.updateBatch(batch.id, { outputDir: targetDir })
  }
}

/**
 * Vários takes de uma única cena: mesmo número, mesma imagem e áudio, um prompt cada.
 * Sempre gera de novo; os arquivos saem como `N 1.mp4`, `N 2.mp4`… sem sobrescrever.
 */
export function startComfySceneTakes(projectId: string, refId: string, prompts: string[]): ComfyBatchView {
  const project = projectRepository.get(projectId)
  if (!project) throw new Error('Projeto não encontrado.')
  const folder = project.projectFolderPath?.trim() ?? ''
  const outputDir = folder && folderExists(folder) ? ensureComfyDownloadDir(folder) : null
  if (!outputDir) throw new Error('Vincule a pasta do show antes de gerar os takes.')
  const refs = lipSyncRefRepository.list({ status: 'active', projectId })
  const { scenes, problems } = planComfyScenes(refs, sqliteComfyStore.getConfig().durationPadding, { refIds: [refId] })
  const scene = scenes[0]
  if (!scene) throw new Error(problems[0] ?? 'A cena não está mais na fila.')
  return withProjectName(comfyQueueService.startBatch({
    projectId, outputDir, reuseExistingOutputs: false,
    scenes: prompts.map((prompt) => ({ ...scene, prompt })),
  }))!
}

/**
 * Envia as cenas ativas do projeto. Os vídeos vão para `{pasta vinculada}/lipsync`
 * (`1.mp4`, `2.mp4`…). Nunca para outro lugar.
 */
export function startComfyBatch(projectId: string | null, refIds?: string[] | null): ComfyStartResult {
  if (!projectId?.trim()) throw new Error('Selecione um projeto para gerar.')
  const project = projectRepository.get(projectId)
  if (!project) throw new Error('Projeto não encontrado.')
  const folder = project.projectFolderPath?.trim() ?? ''
  if (!folder || !folderExists(folder)) {
    throw new Error(
      'Vincule a pasta das imagens e áudios neste projeto (Puxar da pasta). Os vídeos são gravados em lipsync, dentro dessa pasta.',
    )
  }
  const only = Array.isArray(refIds)
    ? refIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : []
  const config = sqliteComfyStore.getConfig()
  const refs = lipSyncRefRepository.list({ status: 'active', projectId })
  const { scenes, problems } = planComfyScenes(
    refs,
    config.durationPadding,
    only.length > 0 ? { refIds: only } : undefined,
  )
  // Live Director Camada B (Áudio 2 sem vocal) grava em subpasta separada `lipsync-broll`
  // para nunca colidir nem reaproveitar indevidamente os `1.mp4..N.mp4` da Camada A em `lipsync`.
  const isLiveDirectorLayerB = isLiveDirectorLayerBBatch(scenes, refs)
  const outputDir = isLiveDirectorLayerB
    ? (() => {
        const dir = path.join(folder, 'lipsync-broll')
        fs.mkdirSync(dir, { recursive: true })
        return dir
      })()
    : ensureComfyDownloadDir(folder)
  if (!outputDir) {
    throw new Error(
      'Vincule a pasta das imagens e áudios neste projeto (Puxar da pasta). Os vídeos são gravados em lipsync, dentro dessa pasta.',
    )
  }
  const view = withProjectName(comfyQueueService.startBatch({ projectId, outputDir, scenes, reuseExistingOutputs: only.length !== 1 }))!

  // Garante projeto do Editor (cantor + música) antes dos vídeos começarem a cair.
  void import('../editor/editorComfyIngest')
    .then(({ seedEditorForMusicProject }) => seedEditorForMusicProject(projectId))
    .catch((error) => {
      logger.warn('editor.seed_after_comfy_batch_failed', {
        projectId,
        error: error instanceof Error ? error.message : String(error),
      })
    })

  return { view, skipped: problems }
}
