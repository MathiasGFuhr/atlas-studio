import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import { getDb } from '../../../db/database'
import { getUserDataPath } from '../../../paths'
import { flowImagesRegistry } from '../../../repositories/flowImagesRegistry'
import { flowStudioRepository } from '../../../repositories/flowStudioRepository'
import { flowVideoRepository } from '../../../repositories/flowVideoRepository'
import { projectRepository } from '../../../repositories/projectRepository'
import { IPC } from '../../../../shared/types'
import { startFlowPerfTimer } from '../../../../shared/flowPerf'
import {
  applyGlobalImageRealismPolicy,
  applyGlobalVeo3RealismPolicy,
} from '../../../../shared/aiStudio/photographicRealismPolicy'
import {
  MAX_FLOW_BATCH_GENERATIONS,
  GOOGLE_FLOW_FALLBACK_IMAGE_MODELS,
  GOOGLE_FLOW_FALLBACK_VIDEO_MODELS,
  cleanFlowVideoPrompt,
  pickNextVideoQueueAction,
  resolveFlowImageOnlyConcurrency,
  resolveFlowVideoConcurrency,
  resolveVideoSceneReferences,
  validateSceneBeforeSubmit,
  validateLockedEditorReferences,
  toRefSnapshot,
  type FlowBatchImportEntry,
  type FlowSceneSurface,
  type FlowImageApprovalStatus,
  type FlowImageRefType,
  type FlowPilotCreditsSummary,
  type FlowPilotDoctorReport,
  type FlowPilotLoginResult,
  type FlowPilotMediaItem,
  type FlowPilotProjectSummary,
  type FlowPilotSelftestReport,
  type FlowPilotStartResult,
  type FlowProjectCardSummary,
  type FlowProjectImageItem,
  type FlowProviderCapabilities,
  type FlowProviderConfigSummary,
  type FlowProviderId,
  type FlowRefScopeOverride,
  type FlowVideoApprovalPolicy,
  type FlowVideoAsset,
  type FlowVideoBatch,
  type FlowVideoBatchFlowProjectMode,
  type FlowVideoBatchMode,
  type FlowVideoBatchWaitPolicy,
  type FlowVideoGenerationSettings,
  type FlowVideoJob,
  type FlowVideoScene,
  type FlowVideoSceneMode,
  type FlowVideoScenePipelineStage,
  type FlowVideoWorkspaceSnapshot,
} from '../../../../shared/flowVideo'
import type { Project } from '../../../../shared/types'
import { createProjectFolder, folderExists, resolveEnvironmentRoot } from '../../storage/projectFolders'
import { logger } from '../../logging/logger'
import { acquireFlowSessionLease, assertFlowSessionAvailableFor } from '../flowSessionArbitrator'
import { isFlowPilotProvablyIdle, withFlowPilotPreflightLock } from '../flowPilotIdleGate'
import { FLOWPILOT_COMPAT_HOOK_VERSION } from '../../aiStudio/flowCompat/flowCompatRegistry'
import {
  isLoopbackProductionFlowPilotUrl,
  resolveAtlasInstanceIsolation,
} from '../flowInstanceIsolation'
import { sharedFlowStageTimings, mapProviderTimingsToStagePatch } from '../flowStageTimings'
import {
  DEFAULT_FLOWPILOT_HTTP_URL,
  FlowPilotHttpProvider,
  resolveFlowPilotToken,
  resolveFlowPilotTokenPath,
} from './FlowPilotHttpProvider'
import { extractBinaryImageDimensions } from '../../aiStudio/referenceTransportOptimizer'
import { probeVideo } from '../../media/ffmpegVideo'
import { identifyMediaDownloadQuality } from '../../../../shared/flowAssetDownload'
import { FlowPilotServiceManager, resolveSelectorCompatRegisterPath } from './FlowPilotServiceManager'
import type { FlowProvider, FlowProviderJobResult, FlowRemoteAssetRef } from './FlowProvider'
import { McpFlowProvider, isLoopbackHttpUrl } from './McpFlowProvider'
import { AtlasFlowMcpProvider } from './AtlasFlowMcpProvider'
import { MockFlowProvider } from './MockFlowProvider'
import { FlowAssetDownloadService, saveNumberedFlowMedia, numberedMediaFiles } from './FlowAssetDownloadService'
import { isLegacyNestedFlowVideo, publishGeneratedFlowVideo } from './flowVideoStorage'
import { getBulkFlowImageSelections, hasFlowImageBeenDownloaded, isFlowImageSceneReady, resolveFlowDownloadPlan, type FlowProjectDownloadRequest, type FlowQueuedDownloadRequest } from '../../../../shared/flowAssetDownload'
import { FlowAssetDownloadQueue, type FlowDownloadQueueEntry } from './FlowAssetDownloadQueue'

export type EnsureRemoteFlowProjectResult =
  | {
      status: 'linked'
      flowProjectId: string
      flowProjectTitle: string | null
      created: boolean
      source: 'local_batch' | 'explicit_binding' | 'remote_title_match' | 'remote_created' | 'mock_provisioned'
    }
  | {
      status: 'deferred' | 'provider_unavailable' | 'conflict' | 'review'
      reason: string
      message: string
    }

function normalizeRemoteTitle(raw: string | null | undefined): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[—–−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

const SETTING_ACTIVE_PROVIDER = 'flow_video_active_provider'
const SETTING_MCP_COMMAND = 'flow_video_mcp_command'
const SETTING_MCP_ARGS = 'flow_video_mcp_args'
const SETTING_LOCAL_HTTP_URL = 'flow_video_local_http_url'
const SETTING_FLOWPILOT_HTTP_URL = 'flow_video_flowpilot_http_url'
const SETTING_TOKEN_ENC = 'flow_video_token_enc'
const SETTING_AUTO_START_FLOWPILOT = 'flow_video_auto_start_flowpilot'
const SETTING_FLOWPILOT_INSTALL_DIR = 'flow_video_flowpilot_install_dir'

function readSetting(key: string): string {
  try {
    const row = getDb().prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
      | { value?: string }
      | undefined
    return row?.value?.trim() ?? ''
  } catch {
    return ''
  }
}

function writeSetting(key: string, value: string): void {
  try {
    const db = getDb()
    db.prepare(
      `INSERT INTO app_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(key, value)
    db.persist()
  } catch {
    /* ignore before db ready */
  }
}

function trySafeStorage(): {
  isEncryptionAvailable: () => boolean
  encryptString: (plain: string) => Buffer
  decryptString: (buf: Buffer) => string
} | null {
  try {
    const electron = require('electron') as { safeStorage?: unknown }
    const ss = electron?.safeStorage as
      | {
          isEncryptionAvailable?: () => boolean
          encryptString?: (plain: string) => Buffer
          decryptString?: (buf: Buffer) => string
        }
      | undefined
    if (ss && typeof ss.isEncryptionAvailable === 'function' && ss.isEncryptionAvailable()) {
      return {
        isEncryptionAvailable: () => ss.isEncryptionAvailable!(),
        encryptString: (p) => ss.encryptString!(p),
        decryptString: (b) => ss.decryptString!(b),
      }
    }
    return null
  } catch {
    return null
  }
}

function saveEncryptedToken(rawToken: string | null): void {
  if (rawToken === null || !rawToken.trim()) {
    writeSetting(SETTING_TOKEN_ENC, '')
    return
  }
  const clean = rawToken.trim()
  const ss = trySafeStorage()
  if (ss) {
    const enc = ss.encryptString(clean).toString('base64')
    writeSetting(SETTING_TOKEN_ENC, `enc:${enc}`)
    return
  }
  const b64 = Buffer.from(clean, 'utf8').toString('base64')
  writeSetting(SETTING_TOKEN_ENC, `b64:${b64}`)
}

function loadDecryptedToken(): string | null {
  const stored = readSetting(SETTING_TOKEN_ENC)
  if (!stored) return null
  if (stored.startsWith('enc:')) {
    const ss = trySafeStorage()
    if (!ss) return null
    try {
      return ss.decryptString(Buffer.from(stored.slice(4), 'base64'))
    } catch {
      return null
    }
  }
  if (stored.startsWith('b64:')) {
    try {
      return Buffer.from(stored.slice(4), 'base64').toString('utf8')
    } catch {
      return null
    }
  }
  return stored
}

function nextExtension(mimeType: string, fallbackExt: string): string {
  const m = mimeType.toLowerCase()
  if (m.includes('png')) return '.png'
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg'
  if (m.includes('webp')) return '.webp'
  if (m.includes('webm')) return '.webm'
  if (m.includes('mp4')) return '.mp4'
  return fallbackExt
}

function isUncertainPostSubmitError(message: string): boolean {
  const m = message.toLowerCase()
  return /uncertain_submit|etimedout|timeout|timed out|socket hang up|econnreset|aborted|aborterror|fetch failed|network|connection closed|unexpected eof|econnaborted|tempo excedido/.test(m)
}

function isTransientFlowQueueError(message: string): boolean {
  const m = message.toLowerCase()
  if (
    /\b401\b|\b403\b|unauthorized|forbidden|insufficient|saldo|credit|upload_rights|consent|not found|\b404\b/.test(
      m,
    )
  ) {
    return false
  }
  return /econnrefused|econnreset|etimedout|enotfound|fetch failed|socket hang up|network|timeout|timed out|\b502\b|\b503\b|\b504\b|\b429\b|rate.?limit|busy|job_running|session.?busy|temporar/.test(
    m,
  )
}

/** O Flow nem chegou a receber o pedido (botão de gerar desabilitado): repetir não duplica nem cobra. */
function isPreSubmitButtonFailure(message: string): boolean {
  return /start generation button did not become enabled/i.test(message) && !/was submitted|credits were spent/i.test(message)
}

function isFlowRateLimited(message: string): boolean {
  return /rate_limited|rate.?limit|unusual activity/i.test(message)
}

const MAX_CONNECTION_RETRIES = 10
const MAX_PRE_SUBMIT_RETRIES = 2
const RATE_LIMIT_COOLDOWN_MS = 90_000
/** Um lote interrompido há mais tempo que isto espera o clique do usuário ao abrir o Atlas. */
const BOOT_RESUME_MAX_AGE_MS = 12 * 60 * 60_000
const UNCERTAIN_LOOKUP_DELAYS_MS = [5_000, 30_000, 90_000]

export class FlowVideoQueueService {
  private getWindow: () => BrowserWindow | null = () => null
  private flowpilotProvider: FlowPilotHttpProvider
  private atlasFlowProvider: AtlasFlowMcpProvider
  private mcpProvider: McpFlowProvider
  private mockProvider: MockFlowProvider
  private readonly serviceManager: FlowPilotServiceManager
  private pollTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private pollRetries = new Map<string, number>()
  private submitRetries = new Map<string, number>()
  private submitRetryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  // A geração remota acabou; o job permanece ativo até o salvamento local.
  private readonly imageResultsDownloading = new Set<string>()
  private readonly referencePrewarmTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly preparedReferences = new Map<string, Set<string>>()
  private referencePrewarmRunning = false
  private readonly dispatchSnapshotTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private scenePipelineStages = new Map<string, FlowVideoScenePipelineStage>()
  private pumpingBatches = new Set<string>()
  private pendingBatchPumps = new Set<string>()
  private startingBatches = new Set<string>()
  /** Explica na tela por que o lote parou ou está esperando. */
  private readonly batchNotices = new Map<string, string>()
  private readonly connectionRetries = new Map<string, number>()
  private readonly batchRetryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly batchCooldownUntil = new Map<string, number>()
  private readonly uncertainStreak = new Map<string, number>()
  private readonly preSubmitRetries = new Map<string, number>()
  private readonly lookupTimers = new Set<ReturnType<typeof setTimeout>>()
  private lastAutoStartAt = 0
  private readonly canRefreshLocalHook: boolean
  private readonly autoProvisionEnabled: boolean
  private automaticProjectTimer: ReturnType<typeof setTimeout> | null = null
  private automaticProjectStopped = false
  private readonly automaticProjectSyncs = new Map<string, Promise<void>>()
  private readonly capabilityProbes = new Map<string, Promise<FlowProviderCapabilities>>()
  private lastWatchedContext: { projectId: string; activeBatchId?: string | null } | null = null
  private readonly baseOutputRootOverride: string | null
  private readonly assetDownloads: FlowAssetDownloadService
  private readonly downloadQueue: FlowAssetDownloadQueue

  constructor(options: {
    mockDelayMs?: number
    baseOutputRoot?: string | null
    flowpilotProvider?: FlowPilotHttpProvider
    mcpProvider?: McpFlowProvider
    mockProvider?: MockFlowProvider
    serviceManager?: FlowPilotServiceManager
    /** Test seams must opt in and inject a mock transport. */
    autoProvisionEnabled?: boolean
  } = {}) {
    this.baseOutputRootOverride = options.baseOutputRoot ?? null
    this.canRefreshLocalHook = !options.flowpilotProvider && !options.serviceManager && process.env.VITEST !== 'true'
    this.autoProvisionEnabled = options.autoProvisionEnabled ?? (this.canRefreshLocalHook && resolveAtlasInstanceIsolation(process.env, { userDataPath: getUserDataPath() }).allowLiveFlowPilotAutoStart)
    this.serviceManager =
      options.serviceManager ??
      new FlowPilotServiceManager({
        openExternalUrl: async (targetUrl) => {
          try {
            const electron = require('electron') as {
              shell?: { openExternal?: (url: string) => Promise<void> }
            }
            if (electron?.shell?.openExternal) {
              await electron.shell.openExternal(targetUrl)
            }
          } catch {
            /* ignore outside Electron */
          }
        },
      })
    this.flowpilotProvider =
      options.flowpilotProvider ??
      new FlowPilotHttpProvider(() => ({
        httpUrl: readSetting(SETTING_FLOWPILOT_HTTP_URL) || DEFAULT_FLOWPILOT_HTTP_URL,
        authToken: loadDecryptedToken(),
        isAllowedLocalFile: (candidatePath) =>
          flowImagesRegistry.isKnownImagePath(candidatePath) ||
          flowVideoRepository.isKnownAssetPath(candidatePath),
      }))
    this.atlasFlowProvider = new AtlasFlowMcpProvider(this.flowpilotProvider)
    this.assetDownloads = new FlowAssetDownloadService(this.flowpilotProvider)
    this.downloadQueue = new FlowAssetDownloadQueue(entry => this.executeQueuedDownload(entry))
    this.mcpProvider =
      options.mcpProvider ??
      new McpFlowProvider(() => {
        const argsRaw = readSetting(SETTING_MCP_ARGS)
        let args: string[] = []
        if (argsRaw) {
          try {
            const parsed = JSON.parse(argsRaw)
            if (Array.isArray(parsed)) args = parsed.map(String)
          } catch {
            args = argsRaw.split(/\s+/).filter(Boolean)
          }
        }
        return {
          mcpCommand: readSetting(SETTING_MCP_COMMAND),
          mcpArgs: args,
          localHttpUrl: readSetting(SETTING_LOCAL_HTTP_URL),
          authToken: loadDecryptedToken(),
        }
      })
    this.mockProvider = options.mockProvider ?? new MockFlowProvider({ delayMs: options.mockDelayMs ?? 250 })
  }

  private projectChangeListeners = new Set<(projectId: string) => void>()

  attachWindow(getWindow: () => BrowserWindow | null) {
    this.getWindow = getWindow
  }

  subscribeProjectChanges(listener: (projectId: string) => void): () => void {
    this.projectChangeListeners.add(listener)
    return () => {
      this.projectChangeListeners.delete(listener)
    }
  }

  stop() {
    this.automaticProjectStopped = true
    if (this.automaticProjectTimer) clearTimeout(this.automaticProjectTimer)
    this.automaticProjectTimer = null
    this.mcpProvider.close()
    for (const timer of this.pollTimers.values()) {
      clearTimeout(timer)
    }
    for (const timer of this.submitRetryTimers.values()) {
      clearTimeout(timer)
    }
    this.pollTimers.clear()
    this.pollRetries.clear()
    this.submitRetries.clear()
    this.submitRetryTimers.clear()
    this.scenePipelineStages.clear()
    this.imageResultsDownloading.clear()
    for (const timer of this.dispatchSnapshotTimers.values()) clearTimeout(timer)
    this.dispatchSnapshotTimers.clear()
    for (const timer of this.referencePrewarmTimers.values()) clearTimeout(timer)
    this.referencePrewarmTimers.clear()
    this.preparedReferences.clear()
    this.pumpingBatches.clear()
    this.pendingBatchPumps.clear()
    this.startingBatches.clear()
    for (const timer of this.batchRetryTimers.values()) clearTimeout(timer)
    this.batchRetryTimers.clear()
    for (const timer of this.lookupTimers) clearTimeout(timer)
    this.lookupTimers.clear()
  }

  /** Pausa dizendo o motivo; nunca deixa o lote parado sem explicação. */
  private pauseWithNotice(batchId: string, notice: string): void {
    this.connectionRetries.delete(batchId)
    this.batchNotices.set(batchId, notice)
    flowVideoRepository.updateBatch(batchId, { status: 'paused' })
    logger.warn('flow_video.batch_paused', { batchId, notice })
  }

  private scheduleBatchRetry(batchId: string, delayMs: number): void {
    const previous = this.batchRetryTimers.get(batchId)
    if (previous) clearTimeout(previous)
    const timer = setTimeout(() => {
      this.batchRetryTimers.delete(batchId)
      void this.pumpBatch(batchId)
    }, delayMs)
    timer.unref?.()
    this.batchRetryTimers.set(batchId, timer)
  }

  /** Conexão caiu antes de enviar: nada foi gerado, então o lote espera e tenta de novo sozinho. */
  private async waitForConnection(batch: FlowVideoBatch, reason: string): Promise<void> {
    const attempts = (this.connectionRetries.get(batch.id) ?? 0) + 1
    if (attempts > MAX_CONNECTION_RETRIES) {
      this.pauseWithNotice(batch.id, `O Google Flow não respondeu depois de ${MAX_CONNECTION_RETRIES} tentativas. Confira a conexão nas Configurações e clique em Continuar. (${reason})`)
    } else {
      this.connectionRetries.set(batch.id, attempts)
      this.batchNotices.set(batch.id, `Google Flow sem resposta. O lote continua sozinho quando ele voltar (tentativa ${attempts} de ${MAX_CONNECTION_RETRIES}).`)
      this.maybeTriggerBackgroundAutoStart()
      this.scheduleBatchRetry(batch.id, Math.min(60_000, 5_000 * 2 ** (attempts - 1)))
    }
    await this.emitSnapshot(batch.projectId, batch.id)
  }

  /**
   * Envio sem confirmação: segura só esta cena, sem reenviar, e procura o pedido no conector.
   * O lote só para se isso se repetir ou se um projeto novo pode ter sido criado sem recibo.
   */
  private async holdUncertainSubmit(batch: FlowVideoBatch, scene: FlowVideoScene, jobId: string, message: string, provider: FlowProvider): Promise<void> {
    this.scenePipelineStages.set(scene.id, 'reconciling')
    flowVideoRepository.updateJob(jobId, { status: 'reconciliation_required', reconciliationRequired: true, errorMessage: message })
    flowVideoRepository.updateScene(scene.id, { status: 'paused', activeJobId: null, errorMessage: 'Envio não confirmado. O Atlas está procurando esta cena no Flow antes de permitir repetir.' })
    const streak = (this.uncertainStreak.get(batch.id) ?? 0) + 1
    this.uncertainStreak.set(batch.id, streak)
    const mayDuplicateProject = batch.flowProjectMode === 'create_new' && !batch.flowProjectId
    if (streak >= 2 || mayDuplicateProject) {
      this.pauseWithNotice(batch.id, mayDuplicateProject
        ? 'O Flow não confirmou a criação do projeto. Confira no Google Flow e vincule o projeto antes de continuar.'
        : 'O Flow não confirmou dois envios seguidos. O lote parou para não gerar cenas repetidas. Confira a conexão e clique em Continuar.')
    } else if (!provider.isMock) {
      // Dá tempo de a conexão se recuperar antes da próxima cena.
      this.batchCooldownUntil.set(batch.id, Date.now() + 15_000)
    }
    this.scheduleUncertainLookup(jobId, batch.id, provider)
    await this.emitSnapshot(batch.projectId, batch.id)
  }

  private scheduleUncertainLookup(jobId: string, batchId: string, provider: FlowProvider, attempt = 0): void {
    const delay = UNCERTAIN_LOOKUP_DELAYS_MS[attempt]
    if (delay === undefined || provider.isMock || !provider.listJobs) return
    const timer = setTimeout(() => {
      this.lookupTimers.delete(timer)
      void this.adoptUncertainSubmit(jobId, batchId, provider)
        .catch(() => false)
        .then((found) => { if (!found) this.scheduleUncertainLookup(jobId, batchId, provider, attempt + 1) })
    }, delay)
    timer.unref?.()
    this.lookupTimers.add(timer)
  }

  /**
   * Procura no conector o pedido cujo recibo se perdeu. Só vincula com prova: mesmo prompt, mesmo tipo,
   * mesmo projeto, criado depois do envio, ainda sem dono e único. Nunca envia nada.
   */
  private async adoptUncertainSubmit(jobId: string, batchId: string, provider: FlowProvider): Promise<boolean> {
    const batch = flowVideoRepository.getBatch(batchId)
    const job = batch?.scenes.flatMap((scene) => scene.jobs).find((item) => item.id === jobId)
    if (!batch || !job || !job.reconciliationRequired || job.externalJobId) return true
    const prompt = flowVideoRepository.getJobPrompt(job.id)
    if (!prompt || !provider.listJobs) return false
    const createdAt = Date.parse(job.createdAt)
    const matches = (await provider.listJobs({ limit: 100 })).filter((remote) => {
      const remoteCreated = Date.parse(remote.createdAt ?? '')
      const remoteProject = remote.resolvedFlowProjectId || remote.flowProjectId
      return remote.promptText?.trim() === prompt && remote.requestType === job.step &&
        Number.isFinite(remoteCreated) && remoteCreated >= createdAt - 2_000 && remoteCreated <= createdAt + 3 * 60_000 &&
        (!batch.flowProjectId || !remoteProject || remoteProject === batch.flowProjectId) &&
        !flowVideoRepository.isExternalJobLinked(remote.externalJobId)
    })
    if (matches.length !== 1) return false
    const externalJobId = matches[0]!.externalJobId
    flowVideoRepository.updateJob(job.id, { externalJobId, status: 'running', reconciliationRequired: false, errorMessage: null })
    flowVideoRepository.updateScene(job.sceneId, {
      status: job.step === 'image' ? 'generating_image' : 'generating_video', activeJobId: job.id, errorMessage: null,
    })
    this.uncertainStreak.delete(batchId)
    this.scenePipelineStages.set(job.sceneId, 'generating_in_flow')
    logger.info('flow_video.uncertain_submit_adopted', { batchId, jobId, externalJobId })
    await this.emitSnapshot(batch.projectId, batchId)
    this.scheduleJobPoll(job.id, batchId, provider.id)
    return true
  }

  private decorateBatchWithStages(batch: FlowVideoBatch): FlowVideoBatch {
    return {
      ...batch,
      notice: ['running', 'paused'].includes(batch.status) ? this.batchNotices.get(batch.id) ?? null : null,
      scenes: batch.scenes.map((scene) => ({
        ...scene,
        pipelineStage: this.scenePipelineStages.get(scene.id) ?? null,
      })),
    }
  }

  getActiveProviderId(): FlowProviderId {
    const raw = readSetting(SETTING_ACTIVE_PROVIDER)
    if (raw === 'mock') return 'mock'
    if (raw === 'mcp') return 'mcp'
    if (raw === 'atlas_flow') return 'atlas_flow'
    return 'flowpilot'
  }

  getActiveProvider(providerIdOverride?: string): FlowProvider {
    const id = providerIdOverride ?? this.getActiveProviderId()
    if (id === 'mock') return this.mockProvider
    if (id === 'mcp') return this.mcpProvider
    if (id === 'atlas_flow') return this.atlasFlowProvider
    return this.flowpilotProvider
  }

  private isAutoStartEnabled(): boolean {
    return readSetting(SETTING_AUTO_START_FLOWPILOT) !== 'false'
  }

  getProviderConfigSummary(): FlowProviderConfigSummary {
    const argsRaw = readSetting(SETTING_MCP_ARGS)
    let mcpArgs: string[] = []
    if (argsRaw) {
      try {
        const parsed = JSON.parse(argsRaw)
        if (Array.isArray(parsed)) mcpArgs = parsed.map(String)
      } catch {
        mcpArgs = argsRaw.split(/\s+/).filter(Boolean)
      }
    }
    const flowpilotTokenPath = resolveFlowPilotTokenPath()
    const resolvedToken = resolveFlowPilotToken(loadDecryptedToken(), flowpilotTokenPath)
    const token = resolvedToken.token
    const savedInstallDir = readSetting(SETTING_FLOWPILOT_INSTALL_DIR).trim() || null
    const detectedDir = this.serviceManager.detectInstallDir(savedInstallDir)
    return {
      activeProviderId: this.getActiveProviderId(),
      mcpCommand: readSetting(SETTING_MCP_COMMAND),
      mcpArgs,
      localHttpUrl: readSetting(SETTING_LOCAL_HTTP_URL),
      flowpilotHttpUrl: readSetting(SETTING_FLOWPILOT_HTTP_URL) || DEFAULT_FLOWPILOT_HTTP_URL,
      hasToken: Boolean(token),
      tokenHint: token ? `${token.slice(0, 3)}***${token.slice(-2)}` : null,
      tokenSource: resolvedToken.source,
      flowpilotTokenPath,
      autoStartFlowPilot: this.isAutoStartEnabled(),
      flowpilotInstallDir: savedInstallDir ?? detectedDir,
      flowpilotDetectedDir: detectedDir,
      flowpilotInstalled: Boolean(detectedDir),
    }
  }

  async updateProviderConfig(patch: {
    activeProviderId?: FlowProviderId
    mcpCommand?: string
    mcpArgs?: string[]
    localHttpUrl?: string
    flowpilotHttpUrl?: string
    authToken?: string | null
    autoStartFlowPilot?: boolean
    flowpilotInstallDir?: string | null
  }): Promise<{ config: FlowProviderConfigSummary; capabilities: FlowProviderCapabilities }> {
    const currentConfig = this.getProviderConfigSummary()
    const mcpChanged =
      (patch.mcpCommand !== undefined && patch.mcpCommand.trim() !== currentConfig.mcpCommand) ||
      (patch.mcpArgs !== undefined && JSON.stringify(patch.mcpArgs.map((s) => s.trim()).filter(Boolean)) !== JSON.stringify(currentConfig.mcpArgs)) ||
      (patch.localHttpUrl !== undefined && patch.localHttpUrl.trim() !== currentConfig.localHttpUrl)
    const tokenChanged = patch.authToken !== undefined && patch.authToken !== loadDecryptedToken()
    if ((mcpChanged || tokenChanged) && flowVideoRepository.listIncompleteJobs().some((j) => j.providerId === 'mcp')) {
      throw new Error('Conclua ou reconcilie os jobs MCP pendentes antes de mudar a conexão.')
    }
    if ((tokenChanged || (patch.flowpilotHttpUrl !== undefined && patch.flowpilotHttpUrl.trim() !== currentConfig.flowpilotHttpUrl)) &&
      flowVideoRepository.listIncompleteJobs().some((j) => ['flowpilot', 'atlas_flow'].includes(j.providerId))) {
      throw new Error('Conclua ou reconcilie os jobs FlowPilot pendentes antes de trocar a sessão.')
    }
    if (mcpChanged) this.mcpProvider.close()
    if (patch.activeProviderId !== undefined) {
      const normalized: FlowProviderId =
        patch.activeProviderId === 'mock'
          ? 'mock'
          : patch.activeProviderId === 'mcp'
            ? 'mcp'
            : patch.activeProviderId === 'atlas_flow' ? 'atlas_flow' : 'flowpilot'
      writeSetting(SETTING_ACTIVE_PROVIDER, normalized)
    }
    if (patch.mcpCommand !== undefined) {
      writeSetting(SETTING_MCP_COMMAND, patch.mcpCommand.trim())
    }
    if (patch.mcpArgs !== undefined) {
      writeSetting(SETTING_MCP_ARGS, JSON.stringify(patch.mcpArgs.map((s) => s.trim()).filter(Boolean)))
    }
    if (patch.localHttpUrl !== undefined) {
      const trimmed = patch.localHttpUrl.trim()
      if (trimmed && !isLoopbackHttpUrl(trimmed)) {
        throw new Error('Por segurança, informe apenas uma URL local (127.0.0.1 ou localhost).')
      }
      writeSetting(SETTING_LOCAL_HTTP_URL, trimmed)
    }
    if (patch.flowpilotHttpUrl !== undefined) {
      const trimmed = patch.flowpilotHttpUrl.trim()
      if (trimmed && !isLoopbackHttpUrl(trimmed)) {
        throw new Error('Por segurança, o FlowPilot aceita apenas URL local (127.0.0.1 ou localhost).')
      }
      writeSetting(SETTING_FLOWPILOT_HTTP_URL, trimmed || DEFAULT_FLOWPILOT_HTTP_URL)
    }
    if (patch.authToken !== undefined) {
      saveEncryptedToken(patch.authToken)
    }
    if (patch.autoStartFlowPilot !== undefined) {
      writeSetting(SETTING_AUTO_START_FLOWPILOT, patch.autoStartFlowPilot ? 'true' : 'false')
    }
    if (patch.flowpilotInstallDir !== undefined) {
      writeSetting(SETTING_FLOWPILOT_INSTALL_DIR, patch.flowpilotInstallDir?.trim() ?? '')
    }

    this.flowpilotProvider.invalidateCapabilitiesCache()
    this.mcpProvider.invalidateCapabilitiesCache()
    const capabilities = await this.getActiveProvider().capabilities({
      forceRefresh: true,
      probeMode: 'quick',
    })
    return {
      config: this.getProviderConfigSummary(),
      capabilities,
    }
  }

  /**
   * Inicia o FlowPilot silenciosamente em segundo plano na abertura do Atlas Studio
   * (detached + windowsHide: true, sem bloquear a janela principal e respeitando a preferência salva).
   */
  autoStartFlowPilotOnBoot(): void {
    this.maybeTriggerBackgroundAutoStart()
    this.scheduleAutomaticProjectSync()
  }

  private maybeTriggerBackgroundAutoStart(projectId?: string, activeBatchId?: string | null) {
    const isolation = resolveAtlasInstanceIsolation(process.env, {
      userDataPath: getUserDataPath(),
    })
    if (!isolation.allowLiveFlowPilotAutoStart) return
    if (!['flowpilot', 'atlas_flow'].includes(this.getActiveProviderId()) || !this.isAutoStartEnabled()) return
    const now = Date.now()
    if (now - this.lastAutoStartAt < 15_000) return
    const savedDir = readSetting(SETTING_FLOWPILOT_INSTALL_DIR).trim() || null
    const installDir = this.serviceManager.detectInstallDir(savedDir)
    if (!installDir) return
    const httpUrl = readSetting(SETTING_FLOWPILOT_HTTP_URL) || DEFAULT_FLOWPILOT_HTTP_URL
    if (isolation.mode === 'isolated_test' && isLoopbackProductionFlowPilotUrl(httpUrl)) {
      return
    }
    this.lastAutoStartAt = now
    this.serviceManager.repairChromeProfiles([this.flowpilotProvider.getLastKnownProfileDir()])
    void this.serviceManager
      .ensureStarted({ httpUrl, installDir })
      .then(async (res) => {
        if (res.started || res.alreadyRunning) {
          this.serviceManager.repairChromeProfiles([this.flowpilotProvider.getLastKnownProfileDir()])
          this.flowpilotProvider.invalidateCapabilitiesCache()
          await this.flowpilotProvider.capabilities({ forceRefresh: true, probeMode: 'full' })
          const target = projectId
            ? { projectId, activeBatchId }
            : this.lastWatchedContext
          if (target) {
            await this.emitSnapshot(target.projectId, target.activeBatchId ?? null)
          }
        }
      })
      .catch(() => undefined)
  }

  /** The detached service may still be running the previous application's hook. */
  private async refreshIdleFlowPilotHook(): Promise<void> {
    const httpUrl = readSetting(SETTING_FLOWPILOT_HTTP_URL) || DEFAULT_FLOWPILOT_HTTP_URL
    if (!this.canRefreshLocalHook || !isLoopbackHttpUrl(httpUrl) || !resolveSelectorCompatRegisterPath()) return
    await withFlowPilotPreflightLock(async () => {
      if (this.pumpingBatches.size || this.pollTimers.size) return
      const health = await this.flowpilotProvider.getHealth().catch(() => null)
      if (!health?.ok || health.atlasCompat?.hookVersion === FLOWPILOT_COMPAT_HOOK_VERSION) return
      if (!(await isFlowPilotProvablyIdle(this.flowpilotProvider))) return
      const installDir = this.serviceManager.detectInstallDir(readSetting(SETTING_FLOWPILOT_INSTALL_DIR).trim() || null)
      if (!installDir) return
      const token = resolveFlowPilotToken(loadDecryptedToken(), resolveFlowPilotTokenPath()).token
      const stopped = await this.serviceManager.stopService({ httpUrl, token })
      if (!stopped.stopped && stopped.wasRunning) throw new Error(stopped.error || 'Não foi possível atualizar o conector FlowPilot.')
      const started = await this.serviceManager.ensureStarted({ httpUrl, installDir })
      if (!started.started && !started.alreadyRunning) throw new Error(started.error || 'Não foi possível reiniciar o conector FlowPilot.')
      this.flowpilotProvider.invalidateCapabilitiesCache()
    })
  }

  async startFlowPilotService(): Promise<FlowPilotStartResult> {
    await this.refreshIdleFlowPilotHook()
    const httpUrl = readSetting(SETTING_FLOWPILOT_HTTP_URL) || DEFAULT_FLOWPILOT_HTTP_URL
    const savedDir = readSetting(SETTING_FLOWPILOT_INSTALL_DIR).trim() || null
    this.serviceManager.repairChromeProfiles([this.flowpilotProvider.getLastKnownProfileDir()])
    const startedRes = await this.serviceManager.ensureStarted({
      httpUrl,
      installDir: savedDir,
    })
    this.serviceManager.repairChromeProfiles([this.flowpilotProvider.getLastKnownProfileDir()])
    this.flowpilotProvider.invalidateCapabilitiesCache()
    const capabilities = await this.getActiveProvider(this.getActiveProviderId() === 'atlas_flow' ? 'atlas_flow' : 'flowpilot').capabilities({
      forceRefresh: true,
      probeMode: 'full',
    })
    if (this.lastWatchedContext) {
      void this.emitSnapshot(
        this.lastWatchedContext.projectId,
        this.lastWatchedContext.activeBatchId ?? null,
      )
    }
    return {
      started: startedRes.started,
      alreadyRunning: startedRes.alreadyRunning,
      installDir: startedRes.installDir,
      logPath: startedRes.logPath,
      config: this.getProviderConfigSummary(),
      capabilities,
      error: startedRes.error,
    }
  }

  async stopFlowPilotService(): Promise<{
    stopped: boolean
    wasRunning: boolean
    error?: string
    capabilities: FlowProviderCapabilities
  }> {
    const httpUrl = readSetting(SETTING_FLOWPILOT_HTTP_URL) || DEFAULT_FLOWPILOT_HTTP_URL
    const token = resolveFlowPilotToken(loadDecryptedToken(), resolveFlowPilotTokenPath()).token
    const stopRes = await this.serviceManager.stopService({ httpUrl, token })
    this.flowpilotProvider.invalidateCapabilitiesCache()
    const capabilities = await this.getActiveProvider(this.getActiveProviderId() === 'atlas_flow' ? 'atlas_flow' : 'flowpilot').capabilities({
      forceRefresh: true,
      probeMode: 'quick',
    })
    if (this.lastWatchedContext) {
      void this.emitSnapshot(
        this.lastWatchedContext.projectId,
        this.lastWatchedContext.activeBatchId ?? null,
      )
    }
    return { ...stopRes, capabilities }
  }

  async openFlowPilotLogin(): Promise<FlowPilotLoginResult> {
    const savedDir = readSetting(SETTING_FLOWPILOT_INSTALL_DIR).trim() || null
    const result = await this.serviceManager.openLogin({
      installDir: savedDir,
      extraProfileDirs: [this.flowpilotProvider.getLastKnownProfileDir()],
    })
    this.flowpilotProvider.invalidateCapabilitiesCache()
    return result
  }

  async runFlowPilotDoctor(): Promise<FlowPilotDoctorReport> {
    this.serviceManager.repairChromeProfiles([this.flowpilotProvider.getLastKnownProfileDir()])
    return this.flowpilotProvider.runDoctor()
  }

  runFlowPilotSelftest(): Promise<FlowPilotSelftestReport> {
    return this.flowpilotProvider.runSelftest()
  }

  listFlowPilotProjects(): Promise<FlowPilotProjectSummary[]> {
    return this.flowpilotProvider.listFlowProjects()
  }

  getFlowPilotCredits(readFlowBalance = false): Promise<FlowPilotCreditsSummary | null> {
    return this.flowpilotProvider.getCredits(readFlowBalance)
  }

  listFlowPilotProjectMedia(flowProjectId: string, limit = 20): Promise<FlowPilotMediaItem[]> {
    return this.flowpilotProvider.listProjectMedia(flowProjectId, limit)
  }

  async downloadExistingFlowPilotMedia(input: {
    projectId: string
    batchId: string
    sceneNumber: number
    mediaId: string
    flowProjectId?: string
    upscale?: 'original' | '1080p' | '4k'
  }) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-import-'))
    try {
      const downloaded = await this.flowpilotProvider.downloadExistingMedia(
        input.mediaId, input.flowProjectId, path.join(tempDir, 'video.mp4'), input.upscale,
      )
      const filePath = publishGeneratedFlowVideo({ source: downloaded.filePath, folder: this.resolveFlatVideoFolder(input.projectId), sceneNumber: input.sceneNumber, version: 1 })
      return { ...downloaded, filePath, fileSize: fs.statSync(filePath).size }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  }

  async getCapabilities(
    providerIdOverride?: string,
    options?: { forceRefresh?: boolean },
  ): Promise<FlowProviderCapabilities> {
    const provider = this.getActiveProvider(providerIdOverride)
    const caps = options?.forceRefresh
      ? await provider.capabilities({ probeMode: 'quick', forceRefresh: true })
      : await (provider.capabilitiesForDispatch?.() ?? provider.capabilities({ probeMode: 'quick' }))
    if (!caps.connected && !caps.isMock && ['flowpilot', 'atlas_flow'].includes(provider.id)) {
      this.maybeTriggerBackgroundAutoStart()
    }
    return caps
  }

  private buildPendingCapabilitiesFallback(provider: FlowProvider): FlowProviderCapabilities {
    const isFlowPilot = ['flowpilot', 'atlas_flow'].includes(provider.id)
    return {
      providerId: provider.id,
      providerKind: provider.kind,
      providerLabel: provider.label,
      isMock: provider.isMock,
      connected: false,
      authenticated: false,
      authHint: 'Verificando conexão com o provedor…',
      supportsCancelJob: true,
      requiresFlowProjectSelection: !provider.isMock,
      requiresUploadRightsConsent: !provider.isMock,
      maxConcurrency: 1,
      maxReferenceImages: 4,
      maxReferenceSizeBytes: 25 * 1024 * 1024,
      supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
      supportsPriority: false,
      priorities: [],
      directVideo: {
        supported: false,
        supportsReferenceImages: false,
        models: isFlowPilot ? GOOGLE_FLOW_FALLBACK_VIDEO_MODELS : [],
        durations: isFlowPilot ? [5, 8] : [],
        aspectRatios: ['16:9', '9:16'],
        resolutions: isFlowPilot ? ['720p', '1080p'] : [],
      },
      image: {
        supported: false,
        supportsReferenceImages: false,
        models: isFlowPilot ? GOOGLE_FLOW_FALLBACK_IMAGE_MODELS : [],
        aspectRatios: ['16:9', '9:16', '1:1'],
        maxVariants: 4,
      },
      imageToVideo: {
        supported: false,
        models: isFlowPilot ? GOOGLE_FLOW_FALLBACK_VIDEO_MODELS : [],
        durations: isFlowPilot ? [5, 8] : [],
        aspectRatios: ['16:9', '9:16'],
        resolutions: isFlowPilot ? ['720p', '1080p'] : [],
      },
      discoveredAt: new Date().toISOString(),
      error: null,
    }
  }

  private async resolveCapabilitiesFast(
    provider: FlowProvider,
    projectId: string,
    activeBatchId: string | null | undefined,
    skipProbe: boolean,
  ): Promise<FlowProviderCapabilities> {
    const cached = provider.getCachedCapabilities?.() ?? null
    if (cached?.isMock) return cached
    if (cached?.connected && Date.now() - Date.parse(cached.discoveredAt) < 20_000) return cached
    if (skipProbe || provider.isMock) {
      return provider.isMock
        ? provider.capabilities()
        : cached ?? this.buildPendingCapabilitiesFallback(provider)
    }

    // A interface recebe imediatamente os dados locais. A única sondagem pendente
    // por provedor atualiza a tela após concluir, sem acumular callbacks de polling.
    if (!this.capabilityProbes.has(provider.id)) {
      const probe = (provider.capabilitiesForDispatch?.() ?? provider.capabilities({ probeMode: 'quick' })).then((caps) => {
        if (!caps.connected && !caps.isMock && ['flowpilot', 'atlas_flow'].includes(provider.id)) {
          this.maybeTriggerBackgroundAutoStart(projectId, activeBatchId)
        }
        return caps
      }).finally(() => {
        if (this.capabilityProbes.get(provider.id) === probe) this.capabilityProbes.delete(provider.id)
      })
      this.capabilityProbes.set(provider.id, probe)
      void probe.then(() => {
        const target = this.lastWatchedContext
        if (target && this.getActiveProviderId() === provider.id) void this.emitSnapshot(target.projectId, target.activeBatchId)
      }).catch(() => undefined)
    }
    return cached ?? this.buildPendingCapabilitiesFallback(provider)
  }

  private readonly flatVideoProjectsChecked = new Set<string>()

  private organizeLegacyVideos(projectId: string, root: string): void {
    const key = projectId + ":" + path.resolve(root)
    if (this.flatVideoProjectsChecked.has(key)) return
    let hasDeferred = false
    for (const batch of flowVideoRepository.listBatches(projectId)) {
      for (const scene of batch.scenes) {
        // Never relocate a file a running/reconciling job may still be writing.
        if (['generating_image', 'generating_video', 'queued'].includes(scene.status)) {
          if (scene.assets.some(asset => asset.kind !== 'generated_image' && isLegacyNestedFlowVideo(asset.filePath, root))) hasDeferred = true
          continue
        }
        for (const asset of scene.assets) {
          if (asset.kind === 'generated_image' || !isLegacyNestedFlowVideo(asset.filePath, root) || !fs.existsSync(asset.filePath)) continue
          try {
            const dest = publishGeneratedFlowVideo({ source: asset.filePath, folder: path.join(root, 'videos'), sceneNumber: scene.sceneNumber, version: asset.version })
            flowVideoRepository.updateAssetMediaFile({assetId: asset.id, filePath: dest, mimeType: asset.mimeType, fileSize: fs.statSync(dest).size, metadataPatch: { legacyOriginalPath: asset.filePath }})
          } catch (error) {
            hasDeferred = true
            logger.warn('flow_video.legacy_organize_failed', { assetId: asset.id, error: error instanceof Error ? error.message : String(error) })
          }
        }
      }
    }
    if (!hasDeferred) this.flatVideoProjectsChecked.add(key)
  }

  async getWorkspaceSnapshot(
    projectId: string,
    activeBatchId?: string | null,
    options: { skipCapabilitiesProbe?: boolean; skipImageSync?: boolean } = {},
  ): Promise<FlowVideoWorkspaceSnapshot | null> {
    const donePerf = startFlowPerfTimer('flow.getWorkspaceSnapshot')
    try {
      const project = projectRepository.get(projectId)
      if (!project) return null
      if (!options.skipImageSync && project.projectFolderPath && folderExists(project.projectFolderPath)) this.organizeLegacyVideos(projectId, project.projectFolderPath)
      const images = options.skipImageSync
        ? flowImagesRegistry.listProjectImages(projectId)
        : flowImagesRegistry.syncProjectImagesIfStale(projectId)
      let batches = flowVideoRepository.listBatches(projectId)
      if (batches.length === 0) {
        batches = [
          flowVideoRepository.createBatch({
            projectId,
            title: 'Lote Principal',
            concurrency: MAX_FLOW_BATCH_GENERATIONS,
            providerId: this.getActiveProviderId(),
            ...(project.workspace === 'flow' ? { flowProjectMode: 'automatic' as const, flowProjectTitle: project.name } : {}),
          }),
        ]
      }
      // Reconcile old unconfigured Flow productions when the user opens them.
      // Do not touch explicit legacy create_new or non-Flow (editor/music) projects.
      if (this.autoProvisionEnabled && project.workspace === 'flow' && ['flowpilot', 'atlas_flow'].includes(this.getActiveProviderId())) {
        const pending = batches.filter(batch => (batch.flowProjectMode ?? 'unspecified') === 'unspecified')
        for (const batch of pending) this.promoteLegacyFlowDestination(batch)
        if (pending.length) batches = flowVideoRepository.listBatches(projectId)
        if (batches.some(batch => batch.flowProjectMode === 'automatic')) this.scheduleAutomaticProjectSync()
      }
      const activeBatch =
        (activeBatchId ? batches.find((b) => b.id === activeBatchId) : null) ?? batches[0] ?? null
      this.lastWatchedContext = { projectId, activeBatchId: activeBatch?.id ?? activeBatchId }
      const provider = this.getActiveProvider()
      const capabilities = await this.resolveCapabilitiesFast(
        provider,
        projectId,
        activeBatch?.id ?? activeBatchId,
        Boolean(options.skipCapabilitiesProbe),
      )
      const trashedScenes = flowVideoRepository.listTrashedScenes(projectId)
      const trashedAssets = flowVideoRepository.listTrashedAssets(projectId)
      const decoratedBatches = batches.map((b) => this.decorateBatchWithStages(b))
      const decoratedActiveBatch = activeBatch ? this.decorateBatchWithStages(activeBatch) : null
      return {
        projectId: project.id,
        projectName: project.name,
        projectFolderPath: project.projectFolderPath,
        flowStatus: project.flowStatus === 'paused' ? 'paused' : 'active',
        images,
        batches: decoratedBatches,
        activeBatch: decoratedActiveBatch,
        trashedScenes,
        trashedAssets,
        capabilities,
        providerConfig: this.getProviderConfigSummary(),
        updatedAt: new Date().toISOString(),
      }
    } finally {
      donePerf()
    }
  }

  getDefaultProjectRoot(): string {
    return resolveEnvironmentRoot('music')
  }

  listProjectSummaries(): FlowProjectCardSummary[] {
    const donePerf = startFlowPerfTimer('flow.listProjectSummaries')
    try {
      const projects = projectRepository.list({ projectType: 'music', workspace: 'flow' })
      const statsByProject = flowVideoRepository.listProjectCardAggregates()
      return projects.map((project) => {
        const agg = statsByProject.get(project.id)
        return {
          projectId: project.id,
          name: project.name,
          workspace: 'flow',
          flowStatus: project.flowStatus === 'paused' ? 'paused' : 'active',
          channelName: project.channelName ?? null,
          projectFolderPath: project.projectFolderPath,
          folderExists: Boolean(project.folderExists),
          coverImagePath: agg?.coverImagePath ?? null,
          coverDataUrl: null,
          sceneCount: agg?.sceneCount ?? 0,
          imageCount: agg?.imageCount ?? 0,
          videoCount: agg?.videoCount ?? 0,
          activeBatchStatus: agg?.activeBatchStatus ?? null,
          flowProjectMode: agg?.flowProjectMode ?? 'unspecified',
          flowProjectId: agg?.flowProjectId ?? null,
          flowProjectTitle: agg?.flowProjectTitle ?? null,
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
        }
      })
    } finally {
      donePerf()
    }
  }

  createFlowProject(input: {
    name: string
    channelId?: string | null
    autoApproveFolderReferences?: boolean
    projectFolderPath?: string | null
    useDefaultRoot?: boolean
    flowProjectMode?: FlowVideoBatchFlowProjectMode
    flowProjectId?: string | null
    flowProjectTitle?: string | null
  }): Project {
    const cleanName = input.name?.trim()
    if (!cleanName) throw new Error('Informe o nome do projeto.')

    const defaultRoot = resolveEnvironmentRoot('music')
    const chosenFolder = input.projectFolderPath?.trim() || ''
    const resolvedFolder =
      chosenFolder &&
      path.resolve(chosenFolder).toLowerCase() !== path.resolve(defaultRoot).toLowerCase() &&
      !input.useDefaultRoot
        ? chosenFolder
        : createProjectFolder({ name: cleanName, projectType: 'music' })

    const created = projectRepository.create({
      name: cleanName,
      projectType: 'music',
      workspace: 'flow',
      ...(input.channelId ? { channelId: input.channelId } : {}),
      projectFolderPath: resolvedFolder,
    })

    flowStudioRepository.ensureDefaultTags(created.id)
    if (input.autoApproveFolderReferences === true && folderExists(resolvedFolder)) {
      flowImagesRegistry.setFolderAutoApproval(created.id, true)
    }
    const mode = input.flowProjectMode ?? 'automatic'
    flowVideoRepository.createBatch({
      projectId: created.id,
      title: 'Lote Principal',
      providerId: this.getActiveProviderId(),
      flowProjectMode: mode,
      flowProjectId: input.flowProjectId ?? null,
      flowProjectTitle: mode === 'automatic' ? cleanName : input.flowProjectTitle ?? null,
    })
    if (mode === 'automatic') this.scheduleAutomaticProjectSync()
    return created
  }

  duplicateFlowProject(projectId: string): Project | null {
    const source = projectRepository.get(projectId)
    if (!source) return null
    const copyName = `${source.name} (Cópia)`
    const parentDir =
      source.projectFolderPath && folderExists(path.dirname(source.projectFolderPath))
        ? path.dirname(source.projectFolderPath)
        : null
    let folderPath: string
    if (this.baseOutputRootOverride) {
      folderPath = path.join(this.baseOutputRootOverride, `copy-${randomUUID().slice(0, 8)}`)
      fs.mkdirSync(folderPath, { recursive: true })
    } else {
      folderPath = createProjectFolder({
        name: copyName,
        projectType: 'music',
        parentFolder: parentDir,
      })
    }
    const created = projectRepository.create({
      name: copyName,
      description: source.description,
      projectType: source.projectType,
      workspace: 'flow',
      channelId: source.channelId,
      projectFolderPath: folderPath,
    })
    flowStudioRepository.ensureDefaultTags(created.id)
    flowStudioRepository.copyTagsFromProject(source.id, created.id)
    flowVideoRepository.duplicateBatchesToProject(source.id, created.id)
    this.scheduleAutomaticProjectSync()
    return created
  }

  private scheduleAutomaticProjectSync(delayMs = 0): void {
    if (!this.autoProvisionEnabled || this.automaticProjectStopped || this.automaticProjectTimer) return
    this.automaticProjectTimer = setTimeout(() => {
      this.automaticProjectTimer = null
      void this.syncPendingAutomaticProjects()
    }, delayMs)
    this.automaticProjectTimer.unref?.()
  }

  private async syncPendingAutomaticProjects(): Promise<void> {
    if (this.automaticProjectStopped) return
    try {
      if (['flowpilot', 'atlas_flow'].includes(this.getActiveProviderId())) {
        for (const projectId of flowVideoRepository.listAutomaticProjectIds()) {
          if (this.automaticProjectStopped) break
          await this.syncAutomaticFlowProject(projectId)
        }
      }
    } catch (error) {
      logger.warn('flow.automatic_project.sync_failed', { message: String(error) })
    } finally {
      if (!this.automaticProjectStopped && flowVideoRepository.listAutomaticProjectIds().length) this.scheduleAutomaticProjectSync(15_000)
    }
  }

  private promoteLegacyFlowDestination(batch: FlowVideoBatch): FlowVideoBatch {
    if ((batch.flowProjectMode ?? 'unspecified') !== 'unspecified') return batch
    const project = projectRepository.get(batch.projectId)
    if (project?.workspace !== 'flow') return batch
    const batches = flowVideoRepository.listBatches(batch.projectId)
    const linked = batches.filter(item => item.flowProjectMode === 'existing' && item.flowProjectId?.trim())
    const ids = new Set(linked.map(item => item.flowProjectId))
    if (ids.size === 1) {
      const item = linked[0]!
      return flowVideoRepository.updateBatch(batch.id, { flowProjectMode: 'existing', flowProjectId: item.flowProjectId, flowProjectTitle: item.flowProjectTitle })!
    }
    // Never guess a target for an already used or ambiguous legacy project.
    const needsReview = ids.size > 1 || batches.some(item => item.flowProjectId && item.flowProjectMode !== 'existing') || flowVideoRepository.hasRealProjectWork(batch.projectId) ||
      batches.some(item => item.flowProjectMode === 'automatic_review')
    return flowVideoRepository.updateBatch(batch.id, {
      flowProjectMode: needsReview ? 'automatic_review' : 'automatic',
      flowProjectId: null, flowProjectTitle: project.name,
    })!
  }

  /** Independent of generations; a single receipt per local production is shared by all its automatic batches. */
  syncAutomaticFlowProject(projectId: string): Promise<void> {
    if (!this.autoProvisionEnabled || this.automaticProjectStopped || !['flowpilot', 'atlas_flow'].includes(this.getActiveProviderId())) return Promise.resolve()
    const existing = this.automaticProjectSyncs.get(projectId)
    if (existing) return existing
    const task = this.provisionAutomaticFlowProject(projectId).catch(error => {
      logger.warn('flow.automatic_project.sync_failed', { projectId, message: String(error) })
    }).finally(() => {
      this.automaticProjectSyncs.delete(projectId)
      if (!this.automaticProjectStopped && flowVideoRepository.listAutomaticProjectIds().length) this.scheduleAutomaticProjectSync(15_000)
    })
    this.automaticProjectSyncs.set(projectId, task)
    return task
  }

  private propagateResolvedFlowProject(
    projectId: string,
    flowProjectId: string,
    flowProjectTitle?: string | null,
    onlyUnlinked = true,
  ): void {
    const cleanId = flowProjectId.trim()
    if (!cleanId) return
    const batches = flowVideoRepository.listBatches(projectId)
    for (const b of batches) {
      if (onlyUnlinked && b.flowProjectId && b.flowProjectId !== cleanId) continue
      if (b.flowProjectMode === 'existing' && b.flowProjectId === cleanId) continue
      flowVideoRepository.updateBatch(b.id, {
        flowProjectMode: 'existing',
        flowProjectId: cleanId,
        flowProjectTitle: flowProjectTitle?.trim() || b.flowProjectTitle || null,
      })
    }
    if (this.lastWatchedContext?.projectId === projectId) {
      void this.emitSnapshot(projectId, this.lastWatchedContext.activeBatchId)
    }
  }

  private isRemoteProjectOwnedByOtherLocalProject(
    remoteFlowProjectId: string,
    currentProjectId: string,
    allowedLocalProjectIds?: ReadonlySet<string>,
  ): boolean {
    const target = remoteFlowProjectId.trim().toLowerCase()
    if (!target) return false
    try {
      const rows = getDb()
        .prepare(`SELECT DISTINCT project_id FROM flow_video_batches WHERE LOWER(TRIM(flow_project_id)) = ?`)
        .all(target) as Array<{ project_id: string }>
      return rows.some(
        (r) => r.project_id && r.project_id !== currentProjectId && !allowedLocalProjectIds?.has(r.project_id),
      )
    } catch {
      return false
    }
  }

  private ensureRemoteSyncs = new Map<string, Promise<EnsureRemoteFlowProjectResult>>()

  /**
   * Garante exatamente UM projeto remoto no Google Flow para um projeto local do Atlas Flow:
   * 1) Reutiliza vínculo remoto já persistido nos lotes do projeto;
   * 2) Aplica vínculo explícito informado (validando isolamento entre projetos);
   * 3) Verifica se já existe projeto remoto livre com título exato no Google Flow;
   * 4) Provisiona UM único projeto remoto vazio (0 créditos, idempotente) e persiste em todos os lotes.
   */
  ensureRemoteFlowProject(
    projectId: string,
    opts: {
      title?: string | null
      remoteFlowProjectId?: string | null
      remoteFlowProjectTitle?: string | null
      sameProductionLocalProjectIds?: readonly string[]
      isRemoteIdBoundElsewhere?: (remoteId: string) => boolean
    } = {},
  ): Promise<EnsureRemoteFlowProjectResult> {
    const existing = this.ensureRemoteSyncs.get(projectId)
    if (existing) return existing
    const task = this.ensureRemoteFlowProjectImpl(projectId, opts).finally(() => {
      this.ensureRemoteSyncs.delete(projectId)
    })
    this.ensureRemoteSyncs.set(projectId, task)
    return task
  }

  private async ensureRemoteFlowProjectImpl(
    projectId: string,
    opts: {
      title?: string | null
      remoteFlowProjectId?: string | null
      remoteFlowProjectTitle?: string | null
      sameProductionLocalProjectIds?: readonly string[]
      isRemoteIdBoundElsewhere?: (remoteId: string) => boolean
    },
  ): Promise<EnsureRemoteFlowProjectResult> {
    const project = projectRepository.get(projectId)
    if (!project) {
      return { status: 'conflict', reason: 'project_not_found', message: 'Projeto local do Atlas Flow não encontrado.' }
    }
    const batches = flowVideoRepository.listBatches(projectId)
    const existingIds = [...new Set(batches.map((b) => b.flowProjectId?.trim()).filter((id): id is string => Boolean(id)))]
    if (existingIds.length > 1) {
      return {
        status: 'conflict',
        reason: 'multiple_remote_bindings',
        message: 'Este projeto possui múltiplos vínculos remotos conflitantes no Google Flow.',
      }
    }
    const explicitId = opts.remoteFlowProjectId?.trim() || null
    if (existingIds.length === 1) {
      const boundId = existingIds[0]!
      if (explicitId && explicitId !== boundId) {
        return {
          status: 'conflict',
          reason: 'binding_mismatch',
          message: `Projeto já está vinculado ao projeto remoto ${boundId}. Não é permitido trocar o vínculo ativo.`,
        }
      }
      const boundTitle =
        batches.find((b) => b.flowProjectId === boundId && b.flowProjectTitle?.trim())?.flowProjectTitle?.trim() ||
        opts.remoteFlowProjectTitle?.trim() ||
        opts.title?.trim() ||
        project.name
      this.propagateResolvedFlowProject(projectId, boundId, boundTitle)
      return {
        status: 'linked',
        flowProjectId: boundId,
        flowProjectTitle: boundTitle,
        created: false,
        source: 'local_batch',
      }
    }

    const allowedLocalIds = new Set<string>(
      (opts.sameProductionLocalProjectIds ?? []).map((id) => id?.trim()).filter((id): id is string => Boolean(id)),
    )
    allowedLocalIds.add(projectId)

    const ownedElsewhere = (remoteId: string) =>
      this.isRemoteProjectOwnedByOtherLocalProject(remoteId, projectId, allowedLocalIds) ||
      Boolean(opts.isRemoteIdBoundElsewhere?.(remoteId))

    if (explicitId) {
      if (ownedElsewhere(explicitId)) {
        return {
          status: 'conflict',
          reason: 'cross_project_conflict',
          message: `O projeto remoto ${explicitId} já pertence a outra produção do Atlas.`,
        }
      }
      const boundTitle = opts.remoteFlowProjectTitle?.trim() || opts.title?.trim() || project.name
      if (batches.length === 0) {
        flowVideoRepository.createBatch({
          projectId,
          title: 'Lote Principal',
          providerId: this.getActiveProviderId(),
          flowProjectMode: 'existing',
          flowProjectId: explicitId,
          flowProjectTitle: boundTitle,
        })
      } else {
        this.propagateResolvedFlowProject(projectId, explicitId, boundTitle)
      }
      this.scheduleReferencePrewarm(projectId)
      return {
        status: 'linked',
        flowProjectId: explicitId,
        flowProjectTitle: boundTitle,
        created: false,
        source: 'explicit_binding',
      }
    }

    const plannedTitle = (
      opts.title?.trim() ||
      batches.find((b) => b.flowProjectTitle?.trim())?.flowProjectTitle?.trim() ||
      project.name
    ).slice(0, 240)
    const provider = this.getActiveProvider()
    if (provider.isMock) {
      const mockRemoteId = `mock-flow-${projectId}`
      if (batches.length === 0) {
        flowVideoRepository.createBatch({
          projectId,
          title: 'Lote Principal',
          providerId: provider.id,
          flowProjectMode: 'existing',
          flowProjectId: mockRemoteId,
          flowProjectTitle: plannedTitle,
        })
      } else {
        this.propagateResolvedFlowProject(projectId, mockRemoteId, plannedTitle)
      }
      return {
        status: 'linked',
        flowProjectId: mockRemoteId,
        flowProjectTitle: plannedTitle,
        created: true,
        source: 'mock_provisioned',
      }
    }

    if (['1', 'true'].includes(process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS ?? '')) {
      return {
        status: 'deferred',
        reason: 'external_disabled',
        message: 'Provisionamento externo desativado neste perfil de teste.',
      }
    }
    if (!['flowpilot', 'atlas_flow'].includes(provider.id)) {
      return {
        status: 'deferred',
        reason: 'unsupported_provider',
        message: 'Provedor atual não suporta provisionamento automático de projeto remoto.',
      }
    }

    let caps: FlowProviderCapabilities
    try {
      caps = await this.getCapabilities(provider.id)
    } catch (error) {
      return {
        status: 'provider_unavailable',
        reason: 'capabilities_failed',
        message: error instanceof Error ? error.message : String(error),
      }
    }
    if (!caps.connected || !caps.authenticated) {
      return {
        status: 'provider_unavailable',
        reason: caps.connected ? 'unauthenticated' : 'disconnected',
        message: caps.authHint || caps.error || 'Conecte e faça login no Google Flow nas Configurações.',
      }
    }

    try {
      await this.refreshIdleFlowPilotHook()
      const lease = acquireFlowSessionLease('video_queue', 150_000)
      try {
        // 1) Verifica se já existe projeto remoto livre com exatamente o mesmo título normalizado.
        let remoteProjects: FlowPilotProjectSummary[] = []
        try {
          remoteProjects = await this.flowpilotProvider.listFlowProjects()
        } catch {
          remoteProjects = []
        }
        const targetNorm = normalizeRemoteTitle(plannedTitle)
        const exactTitleMatches = remoteProjects.filter(
          (rp) => rp.id?.trim() && normalizeRemoteTitle(rp.title) === targetNorm,
        )
        const freeExactMatches = exactTitleMatches.filter((rp) => !ownedElsewhere(rp.id.trim()))
        if (exactTitleMatches.length === 1 && freeExactMatches.length === 1) {
          const matched = freeExactMatches[0]!
          this.propagateResolvedFlowProject(projectId, matched.id.trim(), matched.title.trim() || plannedTitle)
          this.scheduleReferencePrewarm(projectId)
          return {
            status: 'linked',
            flowProjectId: matched.id.trim(),
            flowProjectTitle: matched.title.trim() || plannedTitle,
            created: false,
            source: 'remote_title_match',
          }
        }

        // 2) Cria UM único projeto remoto vazio (0 créditos, recibo durável).
        // Se já existir outro projeto com o mesmo título (ex.: de outra produção ou múltiplos homônimos),
        // usa título único desambiguado para não colidir nem duplicar indevidamente.
        const needsDisambiguatedTitle = exactTitleMatches.length > 0
        const titleToCreate = needsDisambiguatedTitle
          ? `${plannedTitle.slice(0, 210)} · ${projectId.slice(0, 8)}`
          : plannedTitle
        const receiptKey = needsDisambiguatedTitle ? `${projectId}-ed` : projectId
        let receipt = await this.flowpilotProvider.createEmptyFlowProject(receiptKey, titleToCreate)
        if (receipt.status === 'review' && receipt.reason === 'same_title_exists' && !needsDisambiguatedTitle) {
          const fallbackTitle = `${plannedTitle.slice(0, 210)} · ${projectId.slice(0, 8)}`
          receipt = await this.flowpilotProvider.createEmptyFlowProject(`${projectId}-ed`, fallbackTitle)
        }

        if (receipt.status === 'linked') {
          if (ownedElsewhere(receipt.id)) {
            return {
              status: 'conflict',
              reason: 'cross_project_conflict',
              message: `O projeto remoto retornado (${receipt.id}) já pertence a outra produção.`,
            }
          }
          this.propagateResolvedFlowProject(projectId, receipt.id, receipt.title)
          this.scheduleReferencePrewarm(projectId)
          return {
            status: 'linked',
            flowProjectId: receipt.id,
            flowProjectTitle: receipt.title,
            created: true,
            source: 'remote_created',
          }
        }
        if (receipt.status === 'pending') {
          return {
            status: 'deferred',
            reason: receipt.reason || 'pending',
            message: 'O FlowPilot está ocupado no momento; o projeto remoto único será criado ao enviar a primeira cena.',
          }
        }
        return {
          status: 'review',
          reason: receipt.reason || 'uncertain_create',
          message: 'Não foi possível confirmar o vínculo remoto sem risco de duplicação. Verifique o projeto no Google Flow.',
        }
      } finally {
        lease.release()
      }
    } catch (error) {
      return {
        status: 'deferred',
        reason: 'provision_error',
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }

  private async provisionAutomaticFlowProject(projectId: string): Promise<void> {
    const project = projectRepository.get(projectId)
    if (!project || project.workspace !== 'flow') return
    const batches = flowVideoRepository.listBatches(projectId)
    if (!batches.some(batch => batch.flowProjectMode === 'automatic' && !batch.flowProjectId)) return
    const linked = batches.filter(batch => batch.flowProjectMode === 'existing' && batch.flowProjectId?.trim())
    const ids = new Set(linked.map(batch => batch.flowProjectId))
    const apply = (patch: { flowProjectMode: FlowVideoBatchFlowProjectMode; flowProjectId?: string | null; flowProjectTitle?: string | null }) => {
      if (this.automaticProjectStopped) return
      // Re-read after the remote await: never overwrite a user's explicit selection.
      for (const batch of flowVideoRepository.listBatches(projectId)) {
        if (batch.flowProjectMode === 'automatic' && !batch.flowProjectId) flowVideoRepository.updateBatch(batch.id, patch)
      }
      if (this.lastWatchedContext?.projectId === projectId) void this.emitSnapshot(projectId, this.lastWatchedContext.activeBatchId)
    }
    if (ids.size === 1) {
      const target = linked[0]!
      apply({ flowProjectMode: 'existing', flowProjectId: target.flowProjectId, flowProjectTitle: target.flowProjectTitle })
      return
    }
    if (ids.size > 1 || batches.some(batch => batch.flowProjectId && batch.flowProjectMode !== 'existing') || flowVideoRepository.hasRealProjectWork(projectId) ||
      batches.some(batch => batch.flowProjectMode === 'automatic_review' || batch.flowProjectMode === 'create_new')) {
      apply({ flowProjectMode: 'automatic_review' })
      return
    }
    try {
      await this.refreshIdleFlowPilotHook()
      if (this.automaticProjectStopped) return
      const lease = acquireFlowSessionLease('video_queue', 150_000)
      try {
        const plannedTitle = batches.find(batch => batch.flowProjectMode === 'automatic' && batch.flowProjectTitle?.trim())?.flowProjectTitle?.trim() || project.name
        const receipt = await this.flowpilotProvider.createEmptyFlowProject(projectId, plannedTitle)
        if (receipt.status === 'linked') {
          const current = flowVideoRepository.listBatches(projectId)
          if (current.some(batch => batch.flowProjectMode === 'existing' && batch.flowProjectId !== receipt.id)) {
            apply({ flowProjectMode: 'automatic_review' })
          } else {
            apply({ flowProjectMode: 'existing', flowProjectId: receipt.id, flowProjectTitle: receipt.title })
          }
        } else if (receipt.status === 'review') {
          apply({ flowProjectMode: 'automatic_review' })
        }
      } finally {
        lease.release()
      }
    } catch (error) {
      // Disconnected, busy, old sidecar, or lost reply: keep the same durable request ID.
      logger.warn('flow.automatic_project.pending', { projectId, message: String(error) })
    }
  }

  private async buildAndEmitFastSnapshot(
    projectId: string,
    activeBatchId?: string | null,
  ): Promise<FlowVideoWorkspaceSnapshot | null> {
    const snapshot = await this.getWorkspaceSnapshot(projectId, activeBatchId, {
      skipCapabilitiesProbe: true,
      skipImageSync: true,
    })
    if (snapshot) {
      const win = this.getWindow()
      if (win && !win.isDestroyed()) {
        try {
          win.webContents.send(IPC.flowVideo.workspaceChanged, snapshot)
        } catch {
          /* janela fechando */
        }
      }
    }
    return snapshot
  }

  async softDeleteScene(sceneId: string): Promise<FlowVideoWorkspaceSnapshot | null> {
    const scene = flowVideoRepository.getScene(sceneId)
    if (!scene) return null
    flowVideoRepository.softDeleteScene(sceneId)
    return this.buildAndEmitFastSnapshot(scene.projectId, scene.batchId)
  }

  async restoreScene(sceneId: string): Promise<FlowVideoWorkspaceSnapshot | null> {
    const restored = flowVideoRepository.restoreScene(sceneId)
    if (!restored) return null
    return this.buildAndEmitFastSnapshot(restored.projectId, restored.batchId)
  }

  async purgeScene(projectId: string, sceneId: string): Promise<FlowVideoWorkspaceSnapshot | null> {
    flowVideoRepository.purgeScene(sceneId)
    return this.buildAndEmitFastSnapshot(projectId)
  }

  async softDeleteAsset(assetId: string): Promise<FlowVideoWorkspaceSnapshot | null> {
    const asset = flowVideoRepository.getAsset(assetId)
    if (!asset) return null
    flowVideoRepository.softDeleteAsset(assetId)
    return this.buildAndEmitFastSnapshot(asset.projectId, asset.batchId)
  }

  async restoreAsset(assetId: string): Promise<FlowVideoWorkspaceSnapshot | null> {
    const restored = flowVideoRepository.restoreAsset(assetId)
    if (!restored) return null
    return this.buildAndEmitFastSnapshot(restored.projectId, restored.batchId)
  }

  async purgeAsset(projectId: string, assetId: string): Promise<FlowVideoWorkspaceSnapshot | null> {
    flowVideoRepository.purgeAsset(assetId)
    return this.buildAndEmitFastSnapshot(projectId)
  }

  updateImageMeta(
    imageId: string,
    patch: {
      name?: string
      type?: FlowImageRefType
      approvalStatus?: FlowImageApprovalStatus
      reusable?: boolean
      tagKey?: string | null
      uploadRightsConsented?: boolean
    },
  ): FlowProjectImageItem | null {
    const updated = flowImagesRegistry.updateImageMeta(imageId, patch)
    if (updated) {
      void this.emitSnapshot(updated.projectId)
      if (updated.uploadRightsConsented && updated.approvalStatus === 'approved' && updated.reusable) {
        this.scheduleReferencePrewarm(updated.projectId)
      }
    }
    return updated
  }

  createBatch(input: {
    projectId: string
    title?: string
    mode?: FlowVideoBatchMode
    approvalPolicy?: FlowVideoApprovalPolicy
    batchWaitPolicy?: FlowVideoBatchWaitPolicy
    concurrency?: number
    flowProjectMode?: FlowVideoBatchFlowProjectMode
    flowProjectId?: string | null
    flowProjectTitle?: string | null
  }): FlowVideoBatch {
    const existing = flowVideoRepository.listBatches(input.projectId)
    const linked = existing.filter(batch => batch.flowProjectMode === 'existing' && batch.flowProjectId?.trim())
    const ids = new Set(linked.map(batch => batch.flowProjectId))
    const inherit = input.flowProjectMode === undefined && !input.flowProjectId
    const inherited = inherit && ids.size === 1 ? linked[0] : null
    const pending = inherit && existing.some(batch => batch.flowProjectMode === 'automatic')
    const batch = flowVideoRepository.createBatch({
      ...input,
      ...(inherited ? { flowProjectMode: 'existing' as const, flowProjectId: inherited.flowProjectId, flowProjectTitle: inherited.flowProjectTitle } :
        pending ? { flowProjectMode: 'automatic' as const, flowProjectId: null } : {}),
      concurrency: input.concurrency ?? MAX_FLOW_BATCH_GENERATIONS,
      providerId: this.getActiveProviderId(),
    })
    if (batch.flowProjectMode === 'automatic') this.scheduleAutomaticProjectSync()
    void this.emitSnapshot(batch.projectId, batch.id)
    if (batch.flowProjectId) this.scheduleReferencePrewarm(batch.projectId)
    return batch
  }

  updateBatch(
    batchId: string,
    patch: Partial<{
      title: string
      mode: FlowVideoBatchMode
      approvalPolicy: FlowVideoApprovalPolicy
      batchWaitPolicy: FlowVideoBatchWaitPolicy
      concurrency: number
      flowProjectMode: FlowVideoBatchFlowProjectMode
      flowProjectId: string | null
      flowProjectTitle: string | null
      batchRefOverrides: FlowRefScopeOverride
      applyVideoRefsToAllScenes?: boolean
      defaultSettings: FlowVideoGenerationSettings
    }>,
  ): FlowVideoBatch | null {
    const before = flowVideoRepository.getBatch(batchId)
    // Automatic mode is not permission to discard a verified binding.
    if (patch.flowProjectMode === 'automatic' && before?.flowProjectMode === 'existing' && before.flowProjectId) {
      patch = { ...patch, flowProjectMode: 'existing', flowProjectId: before.flowProjectId, flowProjectTitle: before.flowProjectTitle }
    }
    const updated = flowVideoRepository.updateBatch(batchId, patch)
    if (updated) {
      if (updated.flowProjectMode === 'automatic') {
        void this.syncAutomaticFlowProject(updated.projectId)
        this.scheduleAutomaticProjectSync()
      }
      void this.emitSnapshot(updated.projectId, updated.id)
      if (patch.flowProjectId && updated.flowProjectId) this.scheduleReferencePrewarm(updated.projectId)
    }
    return updated
  }

  importScenes(
    batchId: string,
    entries: FlowBatchImportEntry[],
    replaceExisting = false,
    preserveSceneNumbers = false,
    surface?: FlowSceneSurface,
  ): FlowVideoBatch | null {
    const updated = flowVideoRepository.importScenes(batchId, entries, { replaceExisting, preserveSceneNumbers, surface })
    if (updated) void this.emitSnapshot(updated.projectId, updated.id)
    return updated
  }

  addScene(
    batchId: string,
    input: {
      mode?: FlowVideoSceneMode
      surface?: FlowSceneSurface
      imagePrompt?: string
      motionPrompt?: string
      videoPrompt?: string
      useApprovedImageId?: string | null
      refOverrides?: FlowRefScopeOverride
      settings?: Partial<FlowVideoGenerationSettings>
    },
  ): FlowVideoBatch | null {
    const updated = flowVideoRepository.addScene(batchId, input)
    if (updated) void this.emitSnapshot(updated.projectId, updated.id)
    return updated
  }

  updateScene(
    sceneId: string,
    patch: Partial<{
      mode: FlowVideoSceneMode
      imagePrompt: string
      motionPrompt: string
      videoPrompt: string
      useApprovedImageId: string | null
      selectedImageAssetId: string | null
      selectedVideoAssetId: string | null
      refOverrides: FlowRefScopeOverride
      settings: FlowVideoGenerationSettings
    }>,
  ): FlowVideoScene | null {
    const updated = flowVideoRepository.updateScene(sceneId, patch)
    if (updated) void this.emitSnapshot(updated.projectId, updated.batchId)
    return updated
  }

  duplicateScene(sceneId: string, surface?: FlowSceneSurface): FlowVideoBatch | null {
    const updated = flowVideoRepository.duplicateScene(sceneId, surface)
    if (updated) void this.emitSnapshot(updated.projectId, updated.id)
    return updated
  }

  reorderScenes(batchId: string, orderedSceneIds: string[], surface?: FlowSceneSurface): FlowVideoBatch | null {
    const updated = flowVideoRepository.reorderScenes(batchId, orderedSceneIds, surface)
    if (updated) void this.emitSnapshot(updated.projectId, updated.id)
    return updated
  }

  removeScenes(batchId: string, sceneIds: string[]): FlowVideoBatch | null {
    const batch = flowVideoRepository.getBatch(batchId)
    if (!batch) return null
    const updated = flowVideoRepository.removeScenes(batchId, sceneIds)
    if (updated) void this.emitSnapshot(updated.projectId, updated.id)
    return updated
  }

  async startBatch(
    batchId: string,
    options: { onlySceneIds?: string[]; confirmedPaidRun?: boolean; bulk?: boolean; editorZeroCreditOnly?: boolean } = {},
  ): Promise<FlowVideoBatch> {
    if (this.startingBatches.has(batchId)) {
      const current = flowVideoRepository.getBatch(batchId)
      if (!current) throw new Error('Lote não encontrado.')
      return current
    }

    this.startingBatches.add(batchId)
    try {
      let batch = flowVideoRepository.getBatch(batchId)
      if (!batch) throw new Error('Lote não encontrado.')

      const hasPending = batch.scenes.some((scene) => scene.jobs.some((job) =>
        job.status === 'queued' || job.status === 'running' || job.reconciliationRequired))
      const provider = this.getActiveProvider(hasPending ? batch.providerId : undefined)
      if (!hasPending && options.confirmedPaidRun && ['flowpilot', 'atlas_flow'].includes(provider.id)) {
        assertFlowSessionAvailableFor('video_queue')
        await this.refreshIdleFlowPilotHook()
      }
      if (options.editorZeroCreditOnly && !provider.isMock &&
        (!['flowpilot', 'atlas_flow'].includes(provider.id) || ['1','true'].includes(process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS ?? ''))) {
        throw new Error('O Editor só pode usar a conexão Atlas Flow/FlowPilot com teto de zero créditos.')
      }
      const capabilities = await (provider.capabilitiesForDispatch?.() ?? provider.capabilities())
      if (!provider.isMock && !capabilities.authenticated) throw new Error(capabilities.authHint || 'Faça login no Google Flow.')
      if (!capabilities.connected) {
        throw new Error(
          capabilities.error ||
            'Provedor Flow desconectado. Conecte um servidor MCP/HTTP local ou ative o Modo Simulado.',
        )
      }
      if (!provider.isMock && !options.confirmedPaidRun) {
        throw new Error('Confirmação explícita obrigatória antes de iniciar geração em conta real.')
      }
      if (!provider.isMock) {
        assertFlowSessionAvailableFor('video_queue')
      }
      if (capabilities.requiresFlowProjectSelection) {
        if (['flowpilot', 'atlas_flow'].includes(provider.id)) {
          if ((batch.flowProjectMode ?? 'unspecified') === 'unspecified') batch = this.promoteLegacyFlowDestination(batch)
          if (batch.flowProjectMode === 'automatic') {
            await this.syncAutomaticFlowProject(batch.projectId)
            batch = flowVideoRepository.getBatch(batchId)!
          }
          if (batch.flowProjectMode === 'automatic') throw new Error('O Atlas está sincronizando o projeto com o Google Flow. Tente gerar quando o vínculo automático estiver pronto.')
          if (batch.flowProjectMode === 'automatic_review') throw new Error('Não foi possível confirmar o projeto no Google Flow sem risco de duplicação. Confirme o vínculo existente nas configurações.')
        }
        if (batch.flowProjectMode === 'create_new' && !batch.flowProjectId &&
          batch.scenes.some(scene => scene.jobs.some(job => job.status === 'completed'))) {
          throw new Error('Vincule o projeto já criado no Flow antes de iniciar novas cenas.')
        }
        if (batch.flowProjectMode === 'existing' && !batch.flowProjectId?.trim()) {
          throw new Error('Selecione um projeto existente do Google Flow neste lote antes de iniciar.')
        }
        if (batch.flowProjectMode !== 'existing' && batch.flowProjectMode !== 'create_new') {
          throw new Error(
            'Mapeamento obrigatório: selecione um projeto existente do Google Flow ou escolha "Criar novo projeto no Flow" antes de iniciar.',
          )
        }
      }

      const images = flowImagesRegistry.syncProjectImages(batch.projectId)
      const imagesById = new Map(images.map((i) => [i.id, i]))
      const targetSet = options.onlySceneIds ? new Set(options.onlySceneIds) : null

      // Valida todas as cenas elegíveis antes de colocar na fila (nunca descarta refs silenciosamente)
      const needsReview = (scene: FlowVideoScene) => scene.jobs.some((job) => job.reconciliationRequired)
      // Em "gerar todas", uma cena à espera de confirmação não impede as outras; pedida sozinha, ela explica o bloqueio.
      const skipReview = !targetSet || targetSet.size > 1
      const targetScenes = batch.scenes.filter((scene) => {
        if (targetSet && !targetSet.has(scene.id)) return false
        if (skipReview && needsReview(scene) && batch.scenes.some((other) => (!targetSet || targetSet.has(other.id)) && !needsReview(other) &&
          ['draft', 'paused', 'failed', 'cancelled'].includes(other.status))) return false
        return scene.status === 'draft' || scene.status === 'paused' || scene.status === 'failed' || scene.status === 'cancelled'
      })

      if (targetScenes.length === 0 && !batch.scenes.some((s) => (!targetSet || targetSet.has(s.id)) && (s.status === 'queued' || s.status === 'waiting_image_approval'))) {
        throw new Error('Nenhuma cena pendente ou pronta para iniciar neste lote.')
      }

      for (const scene of targetScenes) {
        const lockedError = validateLockedEditorReferences(scene, images)
        if (lockedError) throw new Error(`Cena ${scene.sceneNumber}: ${lockedError}`)
        if (options.editorZeroCreditOnly && (scene.settings.maxCreditsPerJob !== 0 ||
          (scene.settings.videoDownloadQuality && scene.settings.videoDownloadQuality !== 'original'))) {
          throw new Error('A cena não está configurada para geração/download sem créditos.')
        }
        const scoped = resolveVideoSceneReferences({
          projectImages: images,
          batchOverride: batch.batchRefOverrides,
          scene,
        })
        const issues = validateSceneBeforeSubmit({
          scene,
          effectiveRefs: scoped.effective,
          approvedImagesById: imagesById,
          capabilities,
        })
        const errors = issues.filter((i) => i.severity === 'error')
        if (errors.length > 0) {
          throw new Error(`Cena ${String(scene.sceneNumber).padStart(2, '0')}: ${errors[0]!.message}`)
        }
      }

      // Garante que jobs pendentes sem reconciliação não sejam duplicados
      for (const scene of targetScenes) {
        const unresolved = scene.jobs.find((j) => j.reconciliationRequired)
        if (unresolved) {
          throw new Error(
            `Cena ${String(scene.sceneNumber).padStart(2, '0')} possui tarefa anterior aguardando reconciliação após reinício.`,
          )
        }
      }
      // Valide toda a seleção antes de alterar qualquer cena; não deixe um lote
      // parcialmente enfileirado se alguma delas exigir reconciliação.
      if (targetSet && batch.status === 'paused') {
        for (const scene of batch.scenes) if (!targetSet.has(scene.id) && scene.status === 'queued') {
          flowVideoRepository.updateScene(scene.id, { status: 'paused' })
        }
      }
      this.clearBatchWait(batchId)
      for (const scene of targetScenes) {
        this.preSubmitRetries.delete(scene.id)
        flowVideoRepository.updateScene(scene.id, {
          status: 'queued',
          errorMessage: null,
        })
      }

      const updated = flowVideoRepository.updateBatch(batchId, {
        status: 'running',
        providerId: provider.id,
        // Gerar todos ativa o teto solicitado de três; o pump continua
        // respeitando a capacidade efetiva informada pelo provedor.
        concurrency: batch.approvalPolicy === 'manual' && batch.batchWaitPolicy === 'wait_batch' && batch.scenes.some(scene => scene.mode === 'image_then_animate') ? 1 : MAX_FLOW_BATCH_GENERATIONS,
      })!
      await this.emitSnapshot(updated.projectId, updated.id)
      void this.pumpBatch(batchId)
      return flowVideoRepository.getBatch(batchId)!
    } finally {
      this.startingBatches.delete(batchId)
    }
  }

  pauseBatch(batchId: string, sceneIds?: string[]): FlowVideoBatch | null {
    if (!sceneIds) this.clearBatchWait(batchId)
    if (sceneIds) {
      const batch = flowVideoRepository.getBatch(batchId)
      if (!batch) return null
      const ids = new Set(sceneIds)
      if (!batch.scenes.some(scene => ids.has(scene.id))) return batch
      for (const scene of batch.scenes) if (ids.has(scene.id) && scene.status === 'queued') flowVideoRepository.updateScene(scene.id, { status: 'paused' })
      const latest = flowVideoRepository.getBatch(batchId)!
      if (!latest.scenes.some(scene => ['queued','generating_image','generating_video'].includes(scene.status))) flowVideoRepository.updateBatch(batchId, { status: 'paused' })
      const updated = flowVideoRepository.getBatch(batchId)!
      void this.emitSnapshot(updated.projectId, updated.id)
      return updated
    }
    const updated = flowVideoRepository.updateBatch(batchId, { status: 'paused' })
    if (updated) {
      // Cenas ainda 'queued' viram 'paused' na UI, mas jobs já em andamento continuam sendo acompanhados sem interromper o provedor.
      for (const scene of updated.scenes) {
        if (scene.status === 'queued') {
          flowVideoRepository.updateScene(scene.id, { status: 'paused' })
        }
      }
      const latest = flowVideoRepository.getBatch(batchId)
      if (latest) void this.emitSnapshot(latest.projectId, latest.id)
      return latest
    }
    return null
  }

  private clearBatchWait(batchId: string): void {
    const timer = this.batchRetryTimers.get(batchId)
    if (timer) clearTimeout(timer)
    this.batchRetryTimers.delete(batchId)
    this.batchNotices.delete(batchId)
    this.connectionRetries.delete(batchId)
    this.batchCooldownUntil.delete(batchId)
    this.uncertainStreak.delete(batchId)
  }

  async resumeBatch(batchId: string, sceneIds?: string[]): Promise<FlowVideoBatch | null> {
    const batch = flowVideoRepository.getBatch(batchId)
    if (!batch) return null
    const provider = this.getActiveProvider(batch.providerId)
    const ids = sceneIds ? new Set(sceneIds) : null
    if (!provider.isMock) {
      assertFlowSessionAvailableFor('video_queue')
      if (batch.flowProjectMode === 'automatic' || batch.flowProjectMode === 'automatic_review') {
        throw new Error('Aguarde ou confirme o vínculo do projeto no Google Flow antes de retomar.')
      }
      if (batch.flowProjectMode === 'create_new' && !batch.flowProjectId &&
        batch.scenes.some(scene => scene.jobs.some(job => job.status === 'completed'))) {
        throw new Error('Vincule o projeto já criado no Flow antes de retomar o lote.')
      }
    }
    this.clearBatchWait(batchId)
    for (const scene of batch.scenes) {
      if (ids && !ids.has(scene.id)) {
        // A retomada desta aba não despacha a fila oculta de um lote pausado.
        if (batch.status === 'paused' && scene.status === 'queued') flowVideoRepository.updateScene(scene.id, { status: 'paused' })
        continue
      }
      if (scene.status === 'paused') {
        if (scene.jobs.some((job) => job.reconciliationRequired && !job.externalJobId)) continue
        const recoverableJob = [...scene.jobs]
          .reverse()
          .find((j) => j.reconciliationRequired && Boolean(j.externalJobId?.trim()))
        if (recoverableJob) {
          const outcome = await this.tryReconcileExistingSceneStepJob(
            batch,
            scene,
            recoverableJob.step,
            provider,
          )
          if (outcome === 'handled' || outcome === 'blocked_transient') {
            continue
          }
        }
        flowVideoRepository.updateScene(scene.id, { status: 'queued', errorMessage: null })
      }
    }
    const latest = flowVideoRepository.getBatch(batchId)
    if (!latest?.scenes.some(s => (!ids || ids.has(s.id)) && ['queued', 'generating_image', 'generating_video'].includes(s.status))) return latest
    const updated = flowVideoRepository.updateBatch(batchId, { status: 'running', concurrency: batch.approvalPolicy === 'manual' && batch.batchWaitPolicy === 'wait_batch' && batch.scenes.some(scene => scene.mode === 'image_then_animate') ? 1 : MAX_FLOW_BATCH_GENERATIONS })
    if (updated) {
      await this.emitSnapshot(updated.projectId, updated.id)
      void this.pumpBatch(batchId)
    }
    return flowVideoRepository.getBatch(batchId)
  }

  async cancelPendingOrActive(batchId: string, sceneIds?: string[]): Promise<FlowVideoBatch | null> {
    const batch = flowVideoRepository.getBatch(batchId)
    if (!batch) return null
    const provider = this.getActiveProvider(batch.providerId)
    const caps = await (provider.capabilitiesForDispatch?.() ?? provider.capabilities())
    const filter = sceneIds ? new Set(sceneIds) : null

    for (const scene of batch.scenes) {
      if (filter && !filter.has(scene.id)) continue
      if (scene.status === 'queued' || scene.status === 'paused' || scene.status === 'draft') {
        flowVideoRepository.updateScene(scene.id, { status: 'cancelled', errorMessage: null })
        continue
      }
      if (
        (scene.status === 'generating_image' || scene.status === 'generating_video') &&
        scene.activeJobId &&
        caps.supportsCancelJob &&
        provider.cancelJob
      ) {
        const job = scene.jobs.find((j) => j.id === scene.activeJobId)
        if (job?.externalJobId) {
          const cancelled = await provider.cancelJob(job.externalJobId).catch(() => false)
          if (cancelled) {
            this.imageResultsDownloading.delete(scene.id)
            flowVideoRepository.updateJob(job.id, {
              status: 'cancelled',
              finishedAt: new Date().toISOString(),
            })
            flowVideoRepository.updateScene(scene.id, {
              status: 'cancelled',
              activeJobId: null,
            })
          }
        }
      }
    }

    const updated = flowVideoRepository.getBatch(batchId)!
    const anyStillRunning = updated.scenes.some(
      (s) => s.status === 'generating_image' || s.status === 'generating_video' || s.status === 'queued',
    )
    if (!anyStillRunning && updated.status === 'running') {
      flowVideoRepository.updateBatch(batchId, { status: 'idle' })
    }
    const finalBatch = flowVideoRepository.getBatch(batchId)
    if (finalBatch) await this.emitSnapshot(finalBatch.projectId, finalBatch.id)
    if (finalBatch?.status === 'running') void this.pumpBatch(batchId)
    return finalBatch
  }

  async retryFailedScenes(batchId: string, confirmedPaidRun = false): Promise<FlowVideoBatch | null> {
    const batch = flowVideoRepository.getBatch(batchId)
    if (!batch) return null
    const failedIds = batch.scenes.filter((s) => s.status === 'failed').map((s) => s.id)
    if (failedIds.length === 0) return batch
    return this.startBatch(batchId, { onlySceneIds: failedIds, confirmedPaidRun })
  }

  async regenerateScene(
    sceneId: string,
    target: 'auto' | 'image' | 'video',
    confirmedPaidRun = false,
  ): Promise<FlowVideoBatch | null> {
    const scene = flowVideoRepository.getScene(sceneId)
    if (!scene) return null
    const batch = flowVideoRepository.getBatch(scene.batchId)
    if (!batch) return null
    if (scene.jobs.some(j => j.reconciliationRequired || j.status === 'running' || j.status === 'queued')) {
      throw new Error('Reconcilie ou conclua a geração anterior antes de regenerar esta cena.')
    }

    if (target === 'image' || (target === 'auto' && scene.mode === 'image_only')) {
      flowVideoRepository.updateScene(sceneId, {
        useApprovedImageId: null,
        selectedImageAssetId: null,
        selectedVideoAssetId: null,
        status: 'draft',
        errorMessage: null,
      })
    } else if (target === 'video' || (target === 'auto' && scene.mode === 'direct_video')) {
      flowVideoRepository.updateScene(sceneId, {
        selectedVideoAssetId: null,
        status: 'draft',
        errorMessage: null,
      })
    } else {
      flowVideoRepository.updateScene(sceneId, {
        ...(scene.selectedVideoAssetId ? { selectedVideoAssetId: null } : {}),
        status: 'draft',
        errorMessage: null,
      })
    }

    return this.startBatch(batch.id, { onlySceneIds: [sceneId], confirmedPaidRun })
  }

  async approveSceneImage(sceneId: string, assetId: string): Promise<FlowVideoBatch | null> {
    const scene = flowVideoRepository.getScene(sceneId)
    if (!scene) return null
    const targetAsset = scene.assets.find((a) => a.id === assetId && a.kind === 'generated_image')
    if (!targetAsset) throw new Error('Imagem selecionada não encontrada nesta cena.')

    for (const asset of scene.assets) {
      if (asset.kind !== 'generated_image') continue
      flowVideoRepository.updateAssetApproval(
        asset.id,
        asset.id === assetId ? 'approved' : asset.approvalStatus === 'approved' ? 'pending' : asset.approvalStatus,
      )
    }

    // Registra a imagem aprovada na aba Images do projeto sem duplicar arquivo!
    flowImagesRegistry.registerImage({
      projectId: scene.projectId,
      localPath: targetAsset.filePath,
      name: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · v${targetAsset.version}`,
      type: 'imagem_aprovada',
      origin: 'video_generated',
      approvalStatus: 'approved',
      reusable: true,
      sceneNumber: scene.sceneNumber,
    })

    flowVideoRepository.updateScene(sceneId, {
      selectedImageAssetId: assetId,
      status: scene.mode === 'image_only' ? 'completed' : 'queued',
      errorMessage: null,
    })

    const batch = flowVideoRepository.getBatch(scene.batchId)
    if (batch && scene.mode === 'image_only') {
      await this.emitSnapshot(batch.projectId, batch.id)
    } else if (batch && batch.status !== 'paused') {
      flowVideoRepository.updateBatch(batch.id, { status: 'running' })
      await this.emitSnapshot(batch.projectId, batch.id)
      void this.pumpBatch(batch.id)
    } else if (batch) {
      await this.emitSnapshot(batch.projectId, batch.id)
    }
    return flowVideoRepository.getBatch(scene.batchId)
  }

  rejectSceneImage(sceneId: string, assetId: string): FlowVideoBatch | null {
    const scene = flowVideoRepository.getScene(sceneId)
    if (!scene) return null
    flowVideoRepository.updateAssetApproval(assetId, 'rejected')
    if (scene.selectedImageAssetId === assetId) {
      flowVideoRepository.updateScene(sceneId, { selectedImageAssetId: null })
    }
    const batch = flowVideoRepository.getBatch(scene.batchId)
    if (batch) void this.emitSnapshot(batch.projectId, batch.id)
    return batch
  }

  selectSceneVideoVersion(sceneId: string, assetId: string): FlowVideoBatch | null {
    const scene = flowVideoRepository.getScene(sceneId)
    if (!scene) return null
    const asset = scene.assets.find((a) => a.id === assetId && a.kind !== 'generated_image')
    if (!asset) return null
    flowVideoRepository.updateAssetApproval(assetId, 'approved')
    flowVideoRepository.updateScene(sceneId, { selectedVideoAssetId: assetId })
    const batch = flowVideoRepository.getBatch(scene.batchId)
    if (batch) void this.emitSnapshot(batch.projectId, batch.id)
    return batch
  }

  /**
   * Reconcilia tarefas interrompidas ao reiniciar o Atlas:
   * - Se possui externalJobId, consulta o status real antes de agir.
   * - Nunca reenvia automaticamente tarefa de status desconhecido (evita consumo duplicado de créditos).
   */
  async reconcileOnBoot(): Promise<{ reconciled: number; awaitingConfirmation: number }> {
    const interrupted = flowVideoRepository.listRunningBatches()
    const incomplete = flowVideoRepository.listIncompleteJobs()
    let reconciled = 0
    let awaitingConfirmation = 0

    for (const job of incomplete) {
      if (!job.externalJobId) {
        flowVideoRepository.updateJob(job.id, {
          status: 'reconciliation_required',
          reconciliationRequired: true,
          errorMessage: 'O Atlas foi fechado antes de confirmar o envio ao provedor. Confirme antes de reenviar.',
        })
        flowVideoRepository.updateScene(job.sceneId, {
          status: 'paused',
          activeJobId: null,
          errorMessage: 'Reconciliação necessária após reinício (envio não confirmado).',
        })
        awaitingConfirmation += 1
        this.scheduleUncertainLookup(job.id, job.batchId, this.getActiveProvider(job.providerId))
        continue
      }

      try {
        const provider = this.getActiveProvider(job.providerId)
        const remote = await provider.getJob(job.externalJobId)
        if (remote.status === 'completed') {
          const batch = flowVideoRepository.getBatch(job.batchId)
          if (batch) this.bindJobProject(batch, job, remote, provider)
          await this.handleJobCompleted(job, provider, remote.assets ?? [], remote.finishedAt, remote.providerTimings)
          reconciled += 1
        } else if (remote.status === 'queued' || remote.status === 'running') {
          this.scheduleJobPoll(job.id, job.batchId, job.providerId)
          reconciled += 1
        } else {
          flowVideoRepository.updateJob(job.id, {
            status: 'reconciliation_required',
            reconciliationRequired: true,
            errorMessage:
              remote.errorMessage ||
              'Status do job remoto indeterminado após reinício. Confirme manualmente antes de reenviar.',
          })
          flowVideoRepository.updateScene(job.sceneId, {
            status: 'paused',
            activeJobId: null,
            errorMessage:
              remote.errorMessage ||
              'Status remoto indeterminado após reinício. Confirme manualmente para reenviar.',
          })
          awaitingConfirmation += 1
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        if (isTransientFlowQueueError(msg)) {
          // O conector do Flow abre depois do Atlas: continua consultando em vez de travar a cena.
          this.scheduleJobPoll(job.id, job.batchId, job.providerId, 5_000)
          reconciled += 1
          continue
        }
        flowVideoRepository.updateJob(job.id, {
          status: 'reconciliation_required',
          reconciliationRequired: true,
          errorMessage: `Não foi possível reconciliar automaticamente: ${msg}`,
        })
        flowVideoRepository.updateScene(job.sceneId, {
          status: 'paused',
          activeJobId: null,
          errorMessage: `Aguardando confirmação após reinício (${msg}).`,
        })
        awaitingConfirmation += 1
      }
    }

    await this.continueInterruptedBatches(interrupted)
    return { reconciled, awaitingConfirmation }
  }

  /** Lote que estava gerando quando o Atlas fechou: continua sozinho se foi há pouco; senão espera o clique. */
  private async continueInterruptedBatches(interrupted: Array<{ id: string; updatedAt: string }>): Promise<void> {
    const paidBlocked = ['1', 'true'].includes(process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS ?? '')
    for (const { id, updatedAt } of interrupted) {
      const batch = flowVideoRepository.getBatch(id)
      if (!batch || batch.status !== 'running') continue
      const hasQueued = batch.scenes.some((scene) => scene.status === 'queued')
      const recent = Date.now() - Date.parse(updatedAt) < BOOT_RESUME_MAX_AGE_MS
      // O Live Director controla os próprios lotes.
      if (batch.title.startsWith('Live Director — ')) continue
      if (hasQueued && (!recent || paidBlocked)) {
        this.pauseBatch(id)
        this.batchNotices.set(id, 'O Atlas foi fechado durante este lote. Clique em Continuar para gerar as cenas que faltam.')
        continue
      }
      void this.pumpBatch(id)
    }
  }

  /** Confirma manualmente limpar flag de reconciliação para permitir reenvio de uma cena. */
  confirmReconciliationAndRetry(sceneId: string, confirmedPaidRun = false): Promise<FlowVideoBatch | null> {
    const scene = flowVideoRepository.getScene(sceneId)
    if (!scene) return Promise.resolve(null)
    const batch = flowVideoRepository.getBatch(scene.batchId)
    if (!batch) return Promise.resolve(null)
    if (!this.getActiveProvider(batch.providerId).isMock && !confirmedPaidRun) {
      return Promise.reject(new Error('Confirme o reenvio antes de limpar a reconciliação.'))
    }
    for (const job of scene.jobs) {
      if (job.reconciliationRequired) {
        flowVideoRepository.updateJob(job.id, {
          reconciliationRequired: false,
          status: 'failed',
          finishedAt: new Date().toISOString(),
        })
      }
    }
    flowVideoRepository.updateScene(sceneId, {
      status: 'draft',
      errorMessage: null,
    })
    return this.startBatch(scene.batchId, { onlySceneIds: [sceneId], confirmedPaidRun })
  }

  /** Consulta o provedor por evidência real para uma cena de imagem antes de qualquer reenvio (0 créditos). */
  async reconcileSceneImage(sceneId: string): Promise<'proceed' | 'handled' | 'blocked_transient'> {
    const scene = flowVideoRepository.getScene(sceneId)
    if (!scene) return 'proceed'
    const batch = flowVideoRepository.getBatch(scene.batchId)
    if (!batch) return 'proceed'
    const provider = this.getActiveProvider(batch.providerId)
    const outcome = await this.tryReconcileExistingSceneStepJob(batch, scene, 'image', provider)
    if (outcome === 'proceed') {
      const latest = flowVideoRepository.getScene(sceneId)
      const hasBlockingJob = latest?.jobs.some(
        (j) =>
          j.step === 'image' &&
          (j.reconciliationRequired ||
            j.status === 'reconciliation_required' ||
            j.status === 'running' ||
            j.status === 'queued'),
      )
      if (
        latest &&
        !hasBlockingJob &&
        (latest.status === 'paused' || latest.status === 'generating_image' || latest.status === 'queued')
      ) {
        flowVideoRepository.updateScene(sceneId, { status: 'failed', activeJobId: null })
        await this.emitSnapshot(batch.projectId, batch.id)
      }
    }
    return outcome
  }

  /** Limpa explicitamente a trava de reconciliação após conferência humana no Flow, sem disparar novo envio. */
  acknowledgeSceneReconciliation(sceneId: string): FlowVideoBatch | null {
    const scene = flowVideoRepository.getScene(sceneId)
    if (!scene) return null
    const batch = flowVideoRepository.getBatch(scene.batchId)
    if (!batch) return null
    for (const job of scene.jobs) {
      if (job.reconciliationRequired || job.status === 'reconciliation_required') {
        flowVideoRepository.updateJob(job.id, {
          reconciliationRequired: false,
          status: 'failed',
          finishedAt: job.finishedAt ?? new Date().toISOString(),
        })
      }
    }
    if (scene.status === 'paused' || scene.status === 'queued' || scene.status === 'draft') {
      flowVideoRepository.updateScene(sceneId, {
        status: 'failed',
        activeJobId: null,
      })
    }
    const updated = flowVideoRepository.getBatch(scene.batchId)
    if (updated) void this.emitSnapshot(updated.projectId, updated.id)
    return updated
  }

  async pumpBatch(batchId: string): Promise<void> {
    if (this.pumpingBatches.has(batchId)) {
      // Uma conclusão pode chegar enquanto outra cena está sendo despachada.
      this.pendingBatchPumps.add(batchId)
      return
    }
    this.pumpingBatches.add(batchId)
    try {
      const batch = flowVideoRepository.getBatch(batchId)
      if (!batch || batch.status === 'paused') return

      const provider = this.getActiveProvider(batch.providerId)
      let caps: FlowProviderCapabilities | null = null
      let maxConcurrency = Math.min(MAX_FLOW_BATCH_GENERATIONS, batch.concurrency)

      // Loop enquanto houver capacidade livre para iniciar próximas tarefas elegíveis
      for (;;) {
        const freshBatch = flowVideoRepository.getBatch(batchId)
        if (!freshBatch || freshBatch.status === 'paused') break
        if (!provider.isMock && (freshBatch.flowProjectMode === 'automatic' || freshBatch.flowProjectMode === 'automatic_review')) break

        if (freshBatch.flowProjectMode === 'create_new' && !freshBatch.flowProjectId &&
          freshBatch.scenes.some((scene) => scene.status === 'generating_image' || scene.status === 'generating_video')) break

        const action = pickNextVideoQueueAction({
          scenes: freshBatch.scenes,
          batchStatus: freshBatch.status,
          approvalPolicy: freshBatch.approvalPolicy,
          batchWaitPolicy: freshBatch.batchWaitPolicy,
          maxConcurrency,
          imageResultsDownloading: this.imageResultsDownloading,
          // Apenas sondamos a capacidade potencial para escolher se vale consultar o provedor;
          // nenhuma submissão ocorre até a descoberta confirmar as raias reais.
          maxImageOnlyConcurrency: resolveFlowImageOnlyConcurrency(caps ?? { maxConcurrency: 3, sameProjectImageConcurrency: 3 }, freshBatch),
        })

        if (action.type === 'wait') {
          if (action.reason === 'waiting_approval') {
            flowVideoRepository.updateBatch(batchId, { status: 'waiting_approval' })
            await this.emitSnapshot(freshBatch.projectId, batchId)
          } else if (action.reason === 'done') {
            const anyFailed = freshBatch.scenes.some((s) => s.status === 'failed')
            const allDone = freshBatch.scenes.every(
              (s) => s.status === 'completed' || s.status === 'failed' || s.status === 'cancelled' || s.status === 'draft',
            )
            if (allDone && freshBatch.scenes.some((s) => s.status === 'completed' || s.status === 'failed')) {
              flowVideoRepository.updateBatch(batchId, {
                status: anyFailed && !freshBatch.scenes.some((s) => s.status === 'completed') ? 'failed' : 'completed',
              })
              await this.emitSnapshot(freshBatch.projectId, batchId)
            } else {
              const held = freshBatch.scenes.filter((s) => s.status === 'paused')
              const working = freshBatch.scenes.some((s) => ['queued', 'generating_image', 'generating_video', 'waiting_image_approval'].includes(s.status))
              if (held.length > 0 && !working) {
                // Nada mais a enviar: libera o botão Continuar em vez de ficar "gerando" para sempre.
                const numbers = held.map((s) => String(s.sceneNumber).padStart(2, '0')).join(', ')
                this.pauseWithNotice(batchId, held.length === 1
                  ? `As outras cenas terminaram. Falta conferir a cena ${numbers}.`
                  : `As outras cenas terminaram. Falta conferir as cenas ${numbers}.`)
                await this.emitSnapshot(freshBatch.projectId, batchId)
              }
            }
          }
          break
        }

        const scene = freshBatch.scenes.find((s) => s.id === action.sceneId)
        if (!scene || this.submitRetryTimers.has(scene.id)) break
        const cooldown = (this.batchCooldownUntil.get(batchId) ?? 0) - Date.now()
        if (cooldown > 0) {
          this.scheduleBatchRetry(batchId, cooldown)
          break
        }

        // O lote vazio, concluído ou sem capacidade nunca sonda o navegador.
        // Após a consulta assíncrona, reavalie a fila e seu limite real.
        if (!caps) {
          caps = await (provider.capabilitiesForDispatch?.() ?? provider.capabilities({ probeMode: 'quick' }))
          if (!caps.connected || (!provider.isMock && !caps.authenticated)) {
            if (provider.isMock) {
              flowVideoRepository.updateBatch(batchId, { status: 'paused' })
              await this.emitSnapshot(batch.projectId, batchId)
            } else if (caps.connected && (this.connectionRetries.get(batchId) ?? 0) >= 2) {
              this.pauseWithNotice(batchId, 'O Google Flow pediu login. Entre na sua conta Google nas Configurações do Flow e clique em Continuar.')
              await this.emitSnapshot(batch.projectId, batchId)
            } else {
              await this.waitForConnection(freshBatch, caps.connected ? 'login não confirmado' : caps.error || 'conector fora do ar')
            }
            return
          }
          this.connectionRetries.delete(batchId)
          this.batchNotices.delete(batchId)
          maxConcurrency = resolveFlowVideoConcurrency(caps, freshBatch)
          continue
        }

        if (action.type === 'submit_image') {
          await this.dispatchImageJob(freshBatch, scene, provider)
        } else {
          await this.dispatchVideoJob(freshBatch, scene, provider, action.sourceImageAssetId)
        }
      }
    } catch (error) {
      const batch = flowVideoRepository.getBatch(batchId)
      if (batch) {
        const reason = error instanceof Error ? error.message : String(error)
        // Este erro ocorre antes do envio; os envios tratam os próprios erros.
        if (!this.getActiveProvider(batch.providerId).isMock && isTransientFlowQueueError(reason)) {
          await this.waitForConnection(batch, reason)
          return
        }
        this.pauseWithNotice(batchId, `O lote parou: ${reason}`)
        await this.emitSnapshot(batch.projectId, batch.id)
      }
    } finally {
      this.pumpingBatches.delete(batchId)
      if (this.pendingBatchPumps.delete(batchId)) void this.pumpBatch(batchId)
    }
  }

  /**
   * Reconciliação idempotente antes de qualquer POST /jobs:
   * 1) Se já existe mídia salva e válida no disco para a etapa, reaproveita sem regerar;
   * 2) Se já existe job remoto com externalJobId para a etapa, consulta o provedor antes de enviar novo job.
   */
  private async tryReconcileExistingSceneStepJob(
    batch: FlowVideoBatch,
    scene: FlowVideoScene,
    step: 'image' | 'video',
    provider: FlowProvider,
  ): Promise<'proceed' | 'handled' | 'blocked_transient'> {
    // 1) Verifica se a mídia desta etapa já está salva no disco (nunca regenera mídia concluída)
    if (step === 'image' && scene.selectedImageAssetId) {
      const existingAsset = scene.assets.find(
        (a) => a.id === scene.selectedImageAssetId && a.kind === 'generated_image',
      )
      if (existingAsset && fs.existsSync(existingAsset.filePath)) {
        logger.info('flow_video.reconcile.reused_saved_asset', {
          projectId: batch.projectId,
          batchId: batch.id,
          sceneId: scene.id,
          step,
          assetId: existingAsset.id,
        })
        this.scenePipelineStages.set(scene.id, 'saved_in_atlas')
        flowVideoRepository.updateScene(scene.id, {
          activeJobId: null,
          status:
            scene.mode === 'image_only'
              ? 'completed'
              : batch.approvalPolicy === 'auto_first_valid'
                ? 'queued'
                : 'waiting_image_approval',
          errorMessage: null,
        })
        await this.emitSnapshot(batch.projectId, batch.id)
        return 'handled'
      }
    }
    if (step === 'video' && scene.selectedVideoAssetId) {
      const existingAsset = scene.assets.find(
        (a) => a.id === scene.selectedVideoAssetId && a.kind !== 'generated_image',
      )
      if (existingAsset && fs.existsSync(existingAsset.filePath)) {
        logger.info('flow_video.reconcile.reused_saved_asset', {
          projectId: batch.projectId,
          batchId: batch.id,
          sceneId: scene.id,
          step,
          assetId: existingAsset.id,
        })
        this.scenePipelineStages.set(scene.id, 'saved_in_atlas')
        flowVideoRepository.updateScene(scene.id, {
          activeJobId: null,
          status: 'completed',
          errorMessage: null,
        })
        await this.emitSnapshot(batch.projectId, batch.id)
        return 'handled'
      }
    }

    // 2) Verifica se já existe job remoto pendente/recuperável para esta etapa no provedor
    const existingRemoteJob = [...scene.jobs]
      .reverse()
      .find(
        (j) =>
          j.step === step &&
          Boolean(j.externalJobId?.trim()) &&
          (j.status === 'running' ||
            j.status === 'queued' ||
            j.status === 'reconciliation_required' ||
            j.reconciliationRequired),
      )

    if (scene.jobs.some(j => j.step === step && j.reconciliationRequired && !j.externalJobId)) {
      flowVideoRepository.updateScene(scene.id, { status: 'paused', activeJobId: null, errorMessage: 'Confirme o envio anterior no Flow antes de repetir.' })
      return 'blocked_transient'
    }
    if (!existingRemoteJob || !existingRemoteJob.externalJobId) return 'proceed'

    this.scenePipelineStages.set(scene.id, 'reconciling')
    await this.emitSnapshot(batch.projectId, batch.id)
    try {
      const remote = await provider.getJob(existingRemoteJob.externalJobId)
      if (remote.status === 'completed') {
        if (!remote.assets?.length) throw new Error('Job concluído sem arquivos; reconciliação necessária.')
        this.bindJobProject(batch, existingRemoteJob, remote, provider)
        logger.info('flow_video.reconcile.recovered_completed_remote_job', {
          projectId: batch.projectId,
          batchId: batch.id,
          sceneId: scene.id,
          step,
          externalJobId: existingRemoteJob.externalJobId,
        })
        this.scenePipelineStages.set(scene.id, 'completed_in_flow')
        await this.handleJobCompleted(existingRemoteJob, provider, remote.assets, remote.finishedAt, remote.providerTimings)
        return 'handled'
      }
      if (remote.status === 'queued' || remote.status === 'running') {
        logger.info('flow_video.reconcile.reattached_running_remote_job', {
          projectId: batch.projectId,
          batchId: batch.id,
          sceneId: scene.id,
          step,
          externalJobId: existingRemoteJob.externalJobId,
        })
        flowVideoRepository.updateJob(existingRemoteJob.id, {
          status: 'running',
          reconciliationRequired: false,
          errorMessage: null,
        })
        flowVideoRepository.updateScene(scene.id, {
          status: step === 'image' ? 'generating_image' : 'generating_video',
          activeJobId: existingRemoteJob.id,
          errorMessage: null,
        })
        this.scenePipelineStages.set(
          scene.id,
          remote.providerRawStatus === 'downloading' ? 'completed_in_flow' : remote.status === 'queued' ? 'queued_in_flow' : 'generating_in_flow',
        )
        await this.emitSnapshot(batch.projectId, batch.id)
        this.scheduleJobPoll(existingRemoteJob.id, batch.id, provider.id)
        return 'handled'
      }
      if (remote.errorCode === 'post_submit_uncertain') {
        flowVideoRepository.updateJob(existingRemoteJob.id, { status: 'reconciliation_required', reconciliationRequired: true, errorMessage: remote.errorMessage ?? 'Resultado não confirmado no Flow.' })
        flowVideoRepository.updateScene(scene.id, { status: 'paused', activeJobId: null, errorMessage: 'Confirme o resultado no Flow antes de repetir; o envio anterior pode ter gerado mídia.' })
        await this.emitSnapshot(batch.projectId, batch.id)
        return 'blocked_transient'
      }
      // Falhou ou foi cancelado definitivamente no provedor -> libera para novo envio seguro
      flowVideoRepository.updateJob(existingRemoteJob.id, {
        status: remote.status === 'cancelled' ? 'cancelled' : 'failed',
        reconciliationRequired: false,
        errorMessage: remote.errorMessage ?? existingRemoteJob.errorMessage,
        finishedAt: new Date().toISOString(),
      })
      return 'proceed'
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      flowVideoRepository.updateJob(existingRemoteJob.id, {
        status: 'reconciliation_required',
        reconciliationRequired: true,
        errorMessage: `[RECOVERABLE_RECONCILE] ${msg}`,
      })
      flowVideoRepository.updateScene(scene.id, {
        status: 'paused',
        activeJobId: null,
        errorMessage: `Job remoto ${existingRemoteJob.externalJobId} preservado (erro transitório ao reconciliar): ${msg}`,
      })
      await this.emitSnapshot(batch.projectId, batch.id)
      return 'blocked_transient'
    }
  }

  private scheduleSubmitRetry(batchId: string, sceneId: string, delayMs: number): void {
    const existing = this.submitRetryTimers.get(sceneId)
    if (existing) clearTimeout(existing)
    const timer = setTimeout(() => {
      this.submitRetryTimers.delete(sceneId)
      void this.pumpBatch(batchId)
    }, delayMs)
    timer.unref?.()
    this.submitRetryTimers.set(sceneId, timer)
  }

  private async dispatchImageJob(
    batch: FlowVideoBatch,
    scene: FlowVideoScene,
    provider: FlowProvider,
  ): Promise<void> {
    const reconcileState = await this.tryReconcileExistingSceneStepJob(batch, scene, 'image', provider)
    if (reconcileState !== 'proceed') {
      return
    }

    const images = scene.refOverrides.editorReferenceLock ? flowImagesRegistry.syncProjectImages(batch.projectId) : flowImagesRegistry.syncProjectImagesIfStale(batch.projectId)
    const lockedError = validateLockedEditorReferences(scene, images)
    if (lockedError) {
      flowVideoRepository.updateScene(scene.id, { status:'failed', errorMessage:lockedError })
      await this.emitSnapshot(batch.projectId, batch.id)
      return
    }
    const tagAliases = this.buildTagAliases(batch.projectId)
    const scoped = resolveVideoSceneReferences({
      projectImages: images,
      batchOverride: batch.batchRefOverrides,
      scene,
    })
    const refs = scoped.effective.map(({ item }) => flowImagesRegistry.getById(item.id))
    if (refs.some(ref => !ref || !ref.exists || ref.projectId !== batch.projectId ||
      ref.approvalStatus === 'rejected')) {
      flowVideoRepository.updateScene(scene.id, {
        status: 'failed',
        errorMessage: 'Uma referência selecionada não está mais disponível/aprovada. Revise as referências antes de gerar.',
      })
      await this.emitSnapshot(batch.projectId, batch.id)
      return
    }
    const currentRefs = refs.filter((ref): ref is FlowProjectImageItem => ref !== null).map(toRefSnapshot)
    const project = projectRepository.get(batch.projectId)
    const rawCleanPrompt = cleanFlowVideoPrompt(scene.imagePrompt, tagAliases)
    const cleanPrompt = rawCleanPrompt.trim()
      ? applyGlobalImageRealismPolicy({
          prompt: rawCleanPrompt,
          artisticContext: [batch.title, project?.name, project?.description].filter(Boolean).join(' '),
        }).prompt
      : rawCleanPrompt
    const idempotencyKey = `${batch.id}:${scene.id}:image:${randomUUID()}`

    const job = flowVideoRepository.createJob({
      batchId: batch.id,
      sceneId: scene.id,
      projectId: batch.projectId,
      step: 'image',
      idempotencyKey,
      providerId: provider.id,
      isMock: provider.isMock,
      requestPayload: {
        prompt: cleanPrompt,
        variants: scene.settings.imageVariants,
        settings: scene.settings,
      },
      refsSnapshot: currentRefs,
    })

    this.scenePipelineStages.set(scene.id, 'submitting_to_flow')
    flowVideoRepository.updateScene(scene.id, {
      status: 'generating_image',
      activeJobId: job.id,
      errorMessage: null,
    })
    this.deferDispatchSnapshot(batch.projectId, batch.id)

    try {
      const flowNewProjectTitle =
        batch.flowProjectMode === 'create_new' && !batch.flowProjectId
          ? batch.flowProjectTitle?.trim() || project?.name || batch.title
          : null
      const submission = await provider.submitImage({
        idempotencyKey,
        projectId: batch.projectId,
        batchId: batch.id,
        sceneId: scene.id,
        sceneNumber: scene.sceneNumber,
        prompt: cleanPrompt,
        variants: scene.settings.imageVariants,
        references: currentRefs,
        settings: scene.settings,
        flowProjectId: batch.flowProjectId ?? null,
        flowNewProjectTitle,
        maxCreditsPerJob: scene.settings.maxCreditsPerJob ?? batch.defaultSettings.maxCreditsPerJob ?? null,
        uploadRightsConsented: currentRefs.length === 0 ? true : currentRefs.every((r) => Boolean(r.uploadRightsConsented)),
      })

      if (batch.flowProjectId && submission.resolvedFlowProjectId && batch.flowProjectId !== submission.resolvedFlowProjectId) {
        flowVideoRepository.updateJob(job.id, { externalJobId: submission.externalJobId })
        throw new Error('[UNCERTAIN_SUBMIT] O Flow retornou projeto diferente do vínculo solicitado.')
      }
      this.submitRetries.delete(scene.id)
      this.uncertainStreak.delete(batch.id)
      flowVideoRepository.updateJob(job.id, {
        status: 'running',
        externalJobId: submission.externalJobId,
      })
      if (submission.resolvedFlowProjectId && !batch.flowProjectId) {
        const title = submission.resolvedFlowProjectTitle ?? batch.flowProjectTitle
        flowVideoRepository.updateBatch(batch.id, {
          flowProjectMode: 'existing',
          flowProjectId: submission.resolvedFlowProjectId,
          flowProjectTitle: title,
        })
        this.propagateResolvedFlowProject(batch.projectId, submission.resolvedFlowProjectId, title)
      }
      if (submission.status === 'queued' || submission.status === 'running') {
        this.scenePipelineStages.set(scene.id, submission.status === 'queued' ? 'queued_in_flow' : 'generating_in_flow')
        this.deferDispatchSnapshot(batch.projectId, batch.id)
      }
      this.scheduleJobPoll(job.id, batch.id, provider.id, provider.isMock ? 60 : 250)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const attempts = (this.submitRetries.get(scene.id) ?? 0) + 1
      // Fail-closed em erro incerto pós-envio (timeout/socket hang up/ECONNRESET):
      // NÃO re-submeter com nova idempotencyKey sem reconciliar, evitando duplicidade de job/projeto remoto.
      if (!isUncertainPostSubmitError(message) && isTransientFlowQueueError(message) && attempts <= 5) {
        this.submitRetries.set(scene.id, attempts)
        const backoffMs = provider.isMock
          ? 25
          : Math.min(30_000, Math.round(3_000 * Math.pow(2, attempts - 1)))
        flowVideoRepository.updateJob(job.id, {
          status: 'cancelled',
          errorMessage: `[TRANSIENT_SUBMIT_RETRY ${attempts}/5] ${message}`,
          finishedAt: new Date().toISOString(),
        })
        flowVideoRepository.updateScene(scene.id, {
          status: 'queued',
          activeJobId: null,
          errorMessage: `Sessão ocupada/falha transitória ao enviar imagem (${attempts}/5) — retomando em ${Math.round(backoffMs / 1000)}s: ${message}`,
        })
        this.scenePipelineStages.set(scene.id, 'queued')
        await this.emitSnapshot(batch.projectId, batch.id)
        this.scheduleSubmitRetry(batch.id, scene.id, backoffMs)
        return
      }
      this.submitRetries.delete(scene.id)
      if (isUncertainPostSubmitError(message)) {
        await this.holdUncertainSubmit(batch, scene, job.id, message, provider)
        return
      }
      this.scenePipelineStages.set(scene.id, 'failed')
      flowVideoRepository.updateJob(job.id, {
        status: 'failed',
        errorMessage: message,
        finishedAt: new Date().toISOString(),
      })
      flowVideoRepository.updateScene(scene.id, {
        status: 'failed',
        activeJobId: null,
        errorMessage: message,
      })
      await this.emitSnapshot(batch.projectId, batch.id)
    }
  }

  private async dispatchVideoJob(
    batch: FlowVideoBatch,
    scene: FlowVideoScene,
    provider: FlowProvider,
    sourceImageAssetId: string | null,
  ): Promise<void> {
    const reconcileState = await this.tryReconcileExistingSceneStepJob(batch, scene, 'video', provider)
    if (reconcileState !== 'proceed') {
      return
    }

    const images = flowImagesRegistry.syncProjectImages(batch.projectId)
    const lockedError = validateLockedEditorReferences(scene, images)
    if (lockedError) {
      flowVideoRepository.updateScene(scene.id, { status:'failed', errorMessage:lockedError })
      await this.emitSnapshot(batch.projectId, batch.id)
      return
    }
    const tagAliases = this.buildTagAliases(batch.projectId)

    let sourceImagePath: string | null = null
    if (scene.mode === 'image_then_animate') {
      if (scene.useApprovedImageId && sourceImageAssetId === scene.useApprovedImageId) {
        const approvedImg = images.find((i) => i.id === scene.useApprovedImageId)
        if (!approvedImg || !approvedImg.exists) {
          flowVideoRepository.updateScene(scene.id, {
            status: 'failed',
            errorMessage: 'Imagem aprovada de origem não encontrada no disco.',
          })
          await this.emitSnapshot(batch.projectId, batch.id)
          return
        }
        sourceImagePath = approvedImg.localPath
      } else if (sourceImageAssetId) {
        const asset = scene.assets.find((a) => a.id === sourceImageAssetId)
        if (!asset || !fs.existsSync(asset.filePath)) {
          flowVideoRepository.updateScene(scene.id, {
            status: 'failed',
            errorMessage: 'Imagem aprovada da cena não encontrada no disco para animar.',
          })
          await this.emitSnapshot(batch.projectId, batch.id)
          return
        }
        sourceImagePath = asset.filePath
      }
    }

    const rawPrompt = scene.mode === 'direct_video' ? scene.videoPrompt : scene.motionPrompt
    const scoped = resolveVideoSceneReferences({
      projectImages: images,
      batchOverride: batch.batchRefOverrides,
      scene,
    })
    const refs =
      scene.mode === 'direct_video'
        ? scoped.effective.filter((e) => e.availableOnDisk).map((e) => e.item)
        : []
    const project = projectRepository.get(batch.projectId)
    const rawCleanPrompt = cleanFlowVideoPrompt(rawPrompt, tagAliases)
    const cleanPrompt = rawCleanPrompt.trim()
      ? applyGlobalVeo3RealismPolicy({
          prompt: rawCleanPrompt,
          artisticContext: [batch.title, project?.name, project?.description].filter(Boolean).join(' '),
        }).prompt
      : rawCleanPrompt
    const idempotencyKey = `${batch.id}:${scene.id}:video:${randomUUID()}`

    const job = flowVideoRepository.createJob({
      batchId: batch.id,
      sceneId: scene.id,
      projectId: batch.projectId,
      step: 'video',
      idempotencyKey,
      providerId: provider.id,
      isMock: provider.isMock,
      requestPayload: {
        mode: scene.mode,
        prompt: cleanPrompt,
        sourceImagePath,
        sourceImageAssetId,
        settings: scene.settings,
      },
      refsSnapshot: refs,
    })

    this.scenePipelineStages.set(scene.id, 'submitting_to_flow')
    flowVideoRepository.updateScene(scene.id, {
      status: 'generating_video',
      activeJobId: job.id,
      errorMessage: null,
    })
    await this.emitSnapshot(batch.projectId, batch.id)

    try {
      const flowNewProjectTitle =
        batch.flowProjectMode === 'create_new' && !batch.flowProjectId
          ? batch.flowProjectTitle?.trim() || project?.name || batch.title
          : null

      let uploadRightsConsentedForVideo = refs.length === 0
      if (scene.mode === 'image_then_animate') {
        if (scene.useApprovedImageId) {
          const approvedImg = images.find((i) => i.id === scene.useApprovedImageId)
          uploadRightsConsentedForVideo = Boolean(approvedImg?.uploadRightsConsented)
        } else if (sourceImagePath) {
          const regImg = images.find(
            (i) => path.resolve(i.localPath).toLowerCase() === path.resolve(sourceImagePath!).toLowerCase(),
          )
          const srcAsset = scene.assets.find((a) => a.id === sourceImageAssetId)
          // Imagem recém-gerada neste próprio lote já veio do Flow; se veio externa ou não tem registro, exige consentimento explícito.
          uploadRightsConsentedForVideo = Boolean(
            regImg?.uploadRightsConsented || (srcAsset && !srcAsset.isMock && srcAsset.jobId),
          )
        }
      } else if (refs.length > 0) {
        uploadRightsConsentedForVideo = refs.every((r) => Boolean(r.uploadRightsConsented))
      }

      const submission = await provider.submitVideo({
        idempotencyKey,
        projectId: batch.projectId,
        batchId: batch.id,
        sceneId: scene.id,
        sceneNumber: scene.sceneNumber,
        mode: scene.mode === 'direct_video' ? 'direct_video' : 'image_to_video',
        prompt: cleanPrompt,
        sourceImagePath,
        references: refs,
        settings: scene.settings,
        flowProjectId: batch.flowProjectId ?? null,
        flowNewProjectTitle,
        maxCreditsPerJob: scene.settings.maxCreditsPerJob ?? batch.defaultSettings.maxCreditsPerJob ?? null,
        uploadRightsConsented: uploadRightsConsentedForVideo,
      })

      if (batch.flowProjectId && submission.resolvedFlowProjectId && batch.flowProjectId !== submission.resolvedFlowProjectId) {
        flowVideoRepository.updateJob(job.id, { externalJobId: submission.externalJobId })
        throw new Error('[UNCERTAIN_SUBMIT] O Flow retornou projeto diferente do vínculo solicitado.')
      }
      this.submitRetries.delete(scene.id)
      this.uncertainStreak.delete(batch.id)
      flowVideoRepository.updateJob(job.id, {
        status: 'running',
        externalJobId: submission.externalJobId,
      })
      if (submission.resolvedFlowProjectId && !batch.flowProjectId) {
        const title = submission.resolvedFlowProjectTitle ?? batch.flowProjectTitle
        flowVideoRepository.updateBatch(batch.id, {
          flowProjectMode: 'existing',
          flowProjectId: submission.resolvedFlowProjectId,
          flowProjectTitle: title,
        })
        this.propagateResolvedFlowProject(batch.projectId, submission.resolvedFlowProjectId, title)
      }
      if (submission.status === 'queued' || submission.status === 'running') {
        this.scenePipelineStages.set(scene.id, submission.status === 'queued' ? 'queued_in_flow' : 'generating_in_flow')
        await this.emitSnapshot(batch.projectId, batch.id)
      }
      this.scheduleJobPoll(job.id, batch.id, provider.id, provider.isMock ? 60 : 250)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const attempts = (this.submitRetries.get(scene.id) ?? 0) + 1
      // Fail-closed em erro incerto pós-envio (timeout/socket hang up/ECONNRESET):
      // NÃO re-submeter com nova idempotencyKey sem reconciliar, evitando duplicidade de job/projeto remoto.
      if (!isUncertainPostSubmitError(message) && isTransientFlowQueueError(message) && attempts <= 5) {
        this.submitRetries.set(scene.id, attempts)
        const backoffMs = provider.isMock
          ? 25
          : Math.min(30_000, Math.round(3_000 * Math.pow(2, attempts - 1)))
        flowVideoRepository.updateJob(job.id, {
          status: 'cancelled',
          errorMessage: `[TRANSIENT_SUBMIT_RETRY ${attempts}/5] ${message}`,
          finishedAt: new Date().toISOString(),
        })
        flowVideoRepository.updateScene(scene.id, {
          status: 'queued',
          activeJobId: null,
          errorMessage: `Sessão ocupada/falha transitória ao enviar vídeo (${attempts}/5) — retomando em ${Math.round(backoffMs / 1000)}s: ${message}`,
        })
        this.scenePipelineStages.set(scene.id, 'queued')
        await this.emitSnapshot(batch.projectId, batch.id)
        this.scheduleSubmitRetry(batch.id, scene.id, backoffMs)
        return
      }
      this.submitRetries.delete(scene.id)
      if (isUncertainPostSubmitError(message)) {
        await this.holdUncertainSubmit(batch, scene, job.id, message, provider)
        return
      }
      this.scenePipelineStages.set(scene.id, 'failed')
      flowVideoRepository.updateJob(job.id, {
        status: 'failed',
        errorMessage: message,
        finishedAt: new Date().toISOString(),
      })
      flowVideoRepository.updateScene(scene.id, {
        status: 'failed',
        activeJobId: null,
        errorMessage: message,
      })
      await this.emitSnapshot(batch.projectId, batch.id)
    }
  }

  private bindJobProject(batch: FlowVideoBatch, job: FlowVideoJob, result: FlowProviderJobResult, provider: FlowProvider): void {
    const resolvedId = result.resolvedFlowProjectId || result.flowProjectId
    if (provider.isMock) return
    if (batch.flowProjectId && resolvedId && batch.flowProjectId !== resolvedId) {
      throw new Error('O job retornou um projeto diferente do projeto vinculado.')
    }
    if (batch.flowProjectMode === 'create_new' && !batch.flowProjectId) {
      if (resolvedId) {
        flowVideoRepository.updateBatch(batch.id, { flowProjectMode: 'existing', flowProjectId: resolvedId })
        this.propagateResolvedFlowProject(batch.projectId, resolvedId, batch.flowProjectTitle)
      } else {
        this.pauseWithNotice(batch.id, 'O Flow gerou a cena, mas não informou em qual projeto. Vincule o projeto criado no Flow antes de continuar.')
        logger.warn('flow_video.project_binding_unconfirmed', { batchId: batch.id, jobId: job.id })
      }
    }
  }

  private scheduleJobPoll(
    jobId: string,
    batchId: string,
    providerId: string,
    overrideDelayMs?: number,
  ): void {
    if (this.pollTimers.has(jobId)) return
    const provider = this.getActiveProvider(providerId)
    const intervalMs = overrideDelayMs ?? (provider.isMock ? 120 : 1_000)
    const timer = setTimeout(() => {
      this.pollTimers.delete(jobId)
      void this.pollSingleJob(jobId, batchId, providerId)
    }, intervalMs)
    timer.unref?.()
    this.pollTimers.set(jobId, timer)
  }

  private async pollSingleJob(jobId: string, batchId: string, providerId: string): Promise<void> {
    const batch = flowVideoRepository.getBatch(batchId)
    if (!batch) return
    const job = batch.scenes.flatMap((s) => s.jobs).find((j) => j.id === jobId)
    if (!job || !job.externalJobId || job.status === 'cancelled' || job.status === 'completed' || job.status === 'failed') {
      if (job) this.imageResultsDownloading.delete(job.sceneId)
      return
    }

    const provider = this.getActiveProvider(providerId)
    try {
      const result = await provider.getJob(job.externalJobId)
      this.pollRetries.delete(jobId)
      if (result.status === 'queued') {
        this.imageResultsDownloading.delete(job.sceneId)
        const previousStage = this.scenePipelineStages.get(job.sceneId)
        this.scenePipelineStages.set(job.sceneId, 'queued_in_flow')
        if (previousStage !== 'queued_in_flow') await this.emitSnapshot(job.projectId, batchId)
        this.scheduleJobPoll(jobId, batchId, providerId, provider.isMock ? 60 : 1_500)
        return
      }
      if (result.status === 'running') {
        if (result.providerRawStatus === 'downloading' &&
          (!result.flowProjectId || batch.flowProjectId === result.flowProjectId) &&
          (!result.resolvedFlowProjectId || batch.flowProjectId === result.resolvedFlowProjectId)) {
          this.releaseConfirmedImageSlot(batch, job, provider)
        } else {
          this.imageResultsDownloading.delete(job.sceneId)
        }
        const flowPilotDownloading =
          result.providerRawStatus === 'downloading' ||
          result.stageLabel === 'Baixando mídia do Flow'
        const prevStage = this.scenePipelineStages.get(job.sceneId)
        const nextStage: FlowVideoScenePipelineStage = flowPilotDownloading
          ? 'completed_in_flow'
          : 'generating_in_flow'
        this.scenePipelineStages.set(job.sceneId, nextStage)
        if (prevStage !== nextStage) {
          await this.emitSnapshot(job.projectId, batchId)
        }
        this.scheduleJobPoll(
          jobId,
          batchId,
          providerId,
          provider.isMock ? 60 : flowPilotDownloading ? 500 : 1_000,
        )
        return
      }
      if (result.status === 'completed') {
        if (provider.invalidateCreditsCache) provider.invalidateCreditsCache()
        else provider.invalidateCapabilitiesCache?.()
        this.scenePipelineStages.set(job.sceneId, 'completed_in_flow')
        this.bindJobProject(batch, job, result, provider)
        if (result.assets?.length) this.releaseConfirmedImageSlot(batch, job, provider)
        try {
          await this.handleJobCompleted(job, provider, result.assets ?? [], result.finishedAt ?? null, result.providerTimings)
        } finally {
          this.imageResultsDownloading.delete(job.sceneId)
        }
        void this.pumpBatch(batchId)
        return
      }
      this.imageResultsDownloading.delete(job.sceneId)
      if (result.status === 'cancelled') {
        if (provider.invalidateCreditsCache) provider.invalidateCreditsCache()
        else provider.invalidateCapabilitiesCache?.()
        this.scenePipelineStages.delete(job.sceneId)
        flowVideoRepository.updateJob(job.id, {
          status: 'cancelled',
          finishedAt: new Date().toISOString(),
        })
        flowVideoRepository.updateScene(job.sceneId, {
          status: 'cancelled',
          activeJobId: null,
        })
        await this.emitSnapshot(job.projectId, batchId)
        void this.pumpBatch(batchId)
        return
      }
      // A submitted generation with unverified identity is not a definite failure.
      if (result.errorCode === 'post_submit_uncertain') {
        this.scenePipelineStages.set(job.sceneId, 'reconciling')
        flowVideoRepository.updateJob(job.id, { status: 'reconciliation_required', reconciliationRequired: true, errorMessage: result.errorMessage ?? 'Resultado não confirmado no Flow.' })
        flowVideoRepository.updateScene(job.sceneId, { status: 'paused', activeJobId: null, errorMessage: 'Confirme o resultado no Flow antes de repetir; o envio anterior pode ter gerado mídia.' })
        await this.emitSnapshot(job.projectId, batchId)
        void this.pumpBatch(batchId)
        return
      }
      const failure = result.errorMessage ?? ''
      if (isFlowRateLimited(failure)) {
        // Insistir agora só derruba as próximas cenas também.
        this.batchCooldownUntil.set(batchId, Date.now() + (provider.isMock ? 0 : RATE_LIMIT_COOLDOWN_MS))
        this.batchNotices.set(batchId, 'O Google Flow pediu uma pausa por excesso de pedidos. O lote continua sozinho em 90 segundos.')
      }
      const preSubmitAttempts = (this.preSubmitRetries.get(job.sceneId) ?? 0) + 1
      if (isPreSubmitButtonFailure(failure) && preSubmitAttempts <= MAX_PRE_SUBMIT_RETRIES) {
        this.preSubmitRetries.set(job.sceneId, preSubmitAttempts)
        flowVideoRepository.updateJob(job.id, { status: 'failed', errorMessage: failure, finishedAt: new Date().toISOString() })
        const stillRunning = flowVideoRepository.getBatch(batchId)?.status !== 'paused'
        flowVideoRepository.updateScene(job.sceneId, {
          status: stillRunning ? 'queued' : 'paused', activeJobId: null,
          errorMessage: `O botão de gerar do Flow não habilitou e nada foi enviado. Nova tentativa automática (${preSubmitAttempts} de ${MAX_PRE_SUBMIT_RETRIES}).`,
        })
        this.scenePipelineStages.set(job.sceneId, 'queued')
        await this.emitSnapshot(job.projectId, batchId)
        if (stillRunning) this.scheduleSubmitRetry(batchId, job.sceneId, provider.isMock ? 25 : 8_000)
        return
      }
      // Failed
      if (provider.invalidateCreditsCache) provider.invalidateCreditsCache()
      else provider.invalidateCapabilitiesCache?.()
      this.scenePipelineStages.set(job.sceneId, 'failed')
      flowVideoRepository.updateJob(job.id, {
        status: 'failed',
        errorMessage: result.errorMessage ?? 'Falha retornada pelo provedor Flow.',
        finishedAt: new Date().toISOString(),
      })
      flowVideoRepository.updateScene(job.sceneId, {
        status: 'failed',
        activeJobId: null,
        errorMessage: result.errorMessage ?? 'Falha retornada pelo provedor Flow.',
      })
      await this.emitSnapshot(job.projectId, batchId)
      void this.pumpBatch(batchId)
    } catch (error) {
      this.imageResultsDownloading.delete(job.sceneId)
      const msg = error instanceof Error ? error.message : String(error)
      const isPermanentNotFoundOrAuth = /\b404\b|not found|\b401\b|\b403\b/i.test(msg)
      const retries = (this.pollRetries.get(jobId) ?? 0) + 1
      const maxPollRetries = provider.isMock ? 3 : 20
      if (!isPermanentNotFoundOrAuth && retries <= maxPollRetries) {
        this.pollRetries.set(jobId, retries)
        const backoffMs = provider.isMock
          ? 25
          : Math.min(30_000, Math.round(2_500 * Math.pow(1.5, retries - 1)))
        this.scenePipelineStages.set(job.sceneId, 'reconciling')
        if (retries === 1) {
          await this.emitSnapshot(job.projectId, batchId)
        }
        logger.warn('flow_video.poll.transient_retry', {
          jobId: job.id,
          externalJobId: job.externalJobId,
          sceneId: job.sceneId,
          retries,
          maxPollRetries,
          backoffMs,
          error: msg,
        })
        this.scheduleJobPoll(jobId, batchId, providerId, backoffMs)
        return
      }
      this.pollRetries.delete(jobId)
      if (job.externalJobId) {
        // Preserva externalJobId em reconciliation_required para nunca duplicar mídia já gerada no Flow.
        this.scenePipelineStages.set(job.sceneId, 'reconciling')
        flowVideoRepository.updateJob(job.id, {
          status: 'reconciliation_required',
          reconciliationRequired: true,
          errorMessage: `[RECOVERABLE_POLL] Falha transitória persistente ao consultar status no FlowPilot: ${msg}`,
        })
        flowVideoRepository.updateScene(job.sceneId, {
          status: 'paused',
          activeJobId: null,
          errorMessage: `Job remoto ${job.externalJobId} preservado após instabilidade no polling — clique em Retomar para reconciliar sem duplicar.`,
        })
      } else {
        this.scenePipelineStages.set(job.sceneId, 'failed')
        flowVideoRepository.updateJob(job.id, {
          status: 'failed',
          errorMessage: msg,
          finishedAt: new Date().toISOString(),
        })
        flowVideoRepository.updateScene(job.sceneId, {
          status: 'failed',
          activeJobId: null,
          errorMessage: msg,
        })
      }
      await this.emitSnapshot(job.projectId, batchId)
      void this.pumpBatch(batchId)
    }
  }

  private async handleJobCompleted(
    job: FlowVideoJob,
    provider: FlowProvider,
    remoteAssets: FlowRemoteAssetRef[],
    flowCompletedAt?: string | null,
    providerTimings?: FlowProviderJobResult['providerTimings'],
  ): Promise<void> {
    const batch = flowVideoRepository.getBatch(job.batchId)
    const scene = flowVideoRepository.getScene(job.sceneId)
    if (!batch || !scene) return

    const detectedMs = Date.now()
    const detectedIso = new Date(detectedMs).toISOString()

    if (remoteAssets.length === 0) {
      this.scenePipelineStages.set(scene.id, 'failed')
      flowVideoRepository.updateJob(job.id, {
        status: 'reconciliation_required',
        reconciliationRequired: true,
        errorMessage: 'O provedor concluiu o job sem retornar nenhum arquivo.',
      })
      flowVideoRepository.updateScene(scene.id, {
        status: 'paused',
        activeJobId: null,
        errorMessage: 'Nenhum arquivo retornado pelo provedor. Reconcilie antes de repetir.',
      })
      await this.emitSnapshot(batch.projectId, batch.id)
      return
    }

    // Trava defensiva anti-roubo: impede gravar numa cena um `mediaId` já pertencente a OUTRA cena do mesmo lote.
    if (job.step === 'image') {
      const siblingOwnerByMediaId = new Map<string, number>()
      for (const otherScene of batch.scenes) {
        if (otherScene.id === scene.id) continue
        for (const existingAsset of otherScene.assets) {
          if (existingAsset.kind !== 'generated_image') continue
          const existingMediaId =
            typeof existingAsset.metadata?.mediaId === 'string'
              ? existingAsset.metadata.mediaId.trim().toLowerCase()
              : ''
          if (existingMediaId) siblingOwnerByMediaId.set(existingMediaId, otherScene.sceneNumber)
        }
      }
      const collided = remoteAssets.find((remote) => {
        const mid = typeof remote.metadata?.mediaId === 'string' ? remote.metadata.mediaId.trim().toLowerCase() : ''
        return Boolean(mid && siblingOwnerByMediaId.has(mid))
      })
      if (collided) {
        const collidedId = String(collided.metadata?.mediaId ?? '').trim().toLowerCase()
        const ownerNum = siblingOwnerByMediaId.get(collidedId)
        logger.warn('flow_video.asset.cross_scene_media_collision', {
          jobId: job.id,
          externalJobId: job.externalJobId,
          batchId: batch.id,
          sceneId: scene.id,
          sceneNumber: scene.sceneNumber,
          ownerSceneNumber: ownerNum,
          mediaId: collidedId,
        })
        this.scenePipelineStages.set(scene.id, 'failed')
        flowVideoRepository.updateJob(job.id, {
          status: 'reconciliation_required',
          reconciliationRequired: true,
          errorMessage: `O provedor devolveu uma imagem (mediaId) já pertencente à Cena ${String(ownerNum ?? '?').padStart(2, '0')} deste lote. Regenere esta cena para evitar duplicidade.`,
        })
        flowVideoRepository.updateScene(scene.id, {
          status: 'paused',
          activeJobId: null,
          errorMessage: `Imagem duplicada da Cena ${String(ownerNum ?? '?').padStart(2, '0')} bloqueada automaticamente. Clique em Gerar novamente.`,
        })
        await this.emitSnapshot(batch.projectId, batch.id)
        return
      }
    }

    this.scenePipelineStages.set(scene.id, 'downloading')
    await this.emitSnapshot(batch.projectId, batch.id)

    // Generation material only lives in the private preview cache until an explicit approved export.
    const sceneDir = job.step === 'image'
      ? this.resolveImagePreviewDir(batch.projectId, batch.id, scene.sceneNumber)
      : path.join(this.resolveInternalStorageRoot(batch.projectId), 'metadata')
    fs.mkdirSync(sceneDir, { recursive: true })
    const tempVideoDir = job.step === 'video' ? fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-video-')) : null

    const downloadStartedMs = Date.now()
    const downloadStartedIso = new Date(downloadStartedMs).toISOString()
    const createdAssets: FlowVideoAsset[] = []
    try {
      for (let idx = 0; idx < remoteAssets.length; idx += 1) {
        const remote = remoteAssets[idx]!
        const kind =
          job.step === 'image'
            ? 'generated_image'
            : scene.mode === 'image_then_animate'
              ? 'animated_video'
              : 'direct_video'
        const ext = nextExtension(remote.mimeType, job.step === 'image' ? '.png' : '.mp4')
        const tag = job.step === 'image' ? 'img' : scene.mode === 'image_then_animate' ? 'anim' : 'direto'
        const versionNum = scene.assets.filter((a) => a.kind === kind).length + idx + 1
        const fileName = `v${versionNum}-${tag}-${randomUUID().slice(0, 6)}${ext}`
        const destPath = path.join(tempVideoDir ?? sceneDir, fileName)

        let downloaded: { filePath: string; mimeType: string; fileSize: number } | null = null
        let lastDownloadErr: unknown = null
        const maxDownloadAttempts = 4
        for (let attempt = 1; attempt <= maxDownloadAttempts; attempt += 1) {
          try {
            downloaded = await provider.downloadAsset(remote, destPath)
            break
          } catch (dlErr) {
            lastDownloadErr = dlErr
            if (attempt < maxDownloadAttempts) {
              const retryMs = provider.isMock ? 20 : Math.min(8_000, 1_000 * 2 ** (attempt - 1))
              logger.warn('flow_video.download.retry', {
                jobId: job.id,
                externalJobId: job.externalJobId,
                sceneId: scene.id,
                attempt,
                maxDownloadAttempts,
                retryMs,
                error: dlErr instanceof Error ? dlErr.message : String(dlErr),
              })
              await new Promise((r) => setTimeout(r, retryMs))
            }
          }
        }
        if (!downloaded) {
          throw lastDownloadErr ?? new Error('Falha ao baixar mídia do FlowPilot.')
        }

        // The original is already recoverable. An optional Full HD download must
        // never resubmit a generation or mark a good generated video as failed.
        let automaticFullHd = false
        const model = typeof remote.metadata?.modelUsed === 'string' ? remote.metadata.modelUsed : scene.settings.videoModel
        const preferFreeFullHd = scene.settings.videoDownloadQuality == null ||
          (batch.title.startsWith('Editor IA · ') && scene.settings.videoDownloadQuality === 'original' &&
            scene.settings.maxCreditsPerJob === 0)
        const mediaId = typeof remote.metadata?.mediaId === 'string' ? remote.metadata.mediaId :
          typeof remote.metadata?.downloadFromProject === 'string' ? remote.id : null
        const flowProjectId = remote.metadata?.flowProjectId ?? remote.metadata?.downloadFromProject ?? batch.flowProjectId
        if (kind !== 'generated_image' && !provider.isMock && ['flowpilot', 'atlas_flow'].includes(provider.id) &&
          preferFreeFullHd && /^veo\s*3\.1\s*[-–—]?\s*lite(?:\s*\[\s*lower priority\s*\])?$/i.test(model?.trim() ?? '') &&
          mediaId && typeof flowProjectId === 'string' && flowProjectId) {
          try {
            const original = await probeVideo(downloaded.filePath)
            if (identifyMediaDownloadQuality('video', original.width, original.height) === '720p') {
              const upgraded = await this.flowpilotProvider.downloadExistingMedia(
                mediaId, flowProjectId, path.join(tempVideoDir!, 'fullhd-' + fileName), '1080p',
                { timeoutMs: 180_000, free1080pOnly: true },
              )
              const actual = await probeVideo(upgraded.filePath)
              if (identifyMediaDownloadQuality('video', actual.width, actual.height) === '1080p' &&
                Math.abs(actual.duration - original.duration) <= 0.5) {
                downloaded = upgraded
                automaticFullHd = true
              }
            }
          } catch (err) {
            logger.info('flow_video.download.fullhd_unavailable', {
              sceneId: scene.id, error: err instanceof Error ? err.message : String(err),
            })
          }
        }
        if (kind !== 'generated_image') {
          const published = publishGeneratedFlowVideo({
            source: downloaded.filePath, folder: this.resolveFlatVideoFolder(batch.projectId),
            sceneNumber: scene.sceneNumber, version: versionNum,
          })
          downloaded = { ...downloaded, filePath: published, fileSize: fs.statSync(published).size }
        }
        const nativeDims = kind === 'generated_image'
          ? extractBinaryImageDimensions(fs.readFileSync(downloaded.filePath))
          : null
        const asset = flowVideoRepository.createAsset({
          projectId: batch.projectId,
          batchId: batch.id,
          sceneId: scene.id,
          jobId: job.id,
          kind,
          filePath: downloaded.filePath,
          mimeType: downloaded.mimeType,
          fileSize: downloaded.fileSize,
          isMock: provider.isMock,
          approvalStatus:
            job.step === 'image'
              ? scene.mode !== 'image_only' && batch.approvalPolicy === 'auto_first_valid' && idx === 0
                ? 'approved'
                : 'pending'
              : 'approved',
          sourceImageAssetId:
            job.step === 'video' && scene.mode === 'image_then_animate'
              ? scene.useApprovedImageId ?? scene.selectedImageAssetId
              : null,
          metadata: {
            ...(remote.metadata ?? {}),
            ...(job.step === 'image' ? { previewOnly: true } : {}),
            ...(automaticFullHd ? { downloadedQuality: '1080p' } : {}),
            flowProjectId: remote.metadata?.flowProjectId ?? remote.metadata?.downloadFromProject ?? batch.flowProjectId ?? null,
            ...(nativeDims?.width && nativeDims.height ? { nativeWidth: nativeDims.width, nativeHeight: nativeDims.height } : {}),
            sceneNumber: scene.sceneNumber,
            mode: scene.mode,
            isMock: provider.isMock,
            refsSnapshot: job.refsSnapshot,
            prompt:
              job.step === 'image'
                ? scene.imagePrompt
                : scene.mode === 'direct_video'
                  ? scene.videoPrompt
                  : scene.motionPrompt,
          },
        })
        createdAssets.push(asset)
      }
    } catch (downloadErr) {
      const msg = downloadErr instanceof Error ? downloadErr.message : String(downloadErr)
      this.scenePipelineStages.set(scene.id, 'reconciling')
      flowVideoRepository.updateJob(job.id, {
        status: 'reconciliation_required',
        reconciliationRequired: true,
        errorMessage: `[RECOVERABLE_DOWNLOAD] Mídia concluída no Flow (${job.externalJobId ?? job.id}), mas o download falhou: ${msg}`,
      })
      flowVideoRepository.updateScene(scene.id, {
        status: 'paused',
        activeJobId: null,
        errorMessage: `Download falhou após 4 tentativas (${msg}). Job remoto preservado — clique em Retomar para baixar sem regerar.`,
      })
      await this.emitSnapshot(batch.projectId, batch.id)
      return
    } finally {
      if (tempVideoDir) fs.rmSync(tempVideoDir, { recursive: true, force: true })
    }
    const downloadFinishedMs = Date.now()

    flowVideoRepository.updateJob(job.id, {
      status: 'completed',
      reconciliationRequired: false,
      finishedAt: new Date().toISOString(),
    })

    if (job.step === 'image') {
      const first = createdAssets[0]!
      if (scene.mode === 'image_only') {
        flowVideoRepository.updateScene(scene.id, {
          selectedImageAssetId: first.id,
          activeJobId: null,
          status: 'completed',
          errorMessage: null,
        })
      } else if (batch.approvalPolicy === 'auto_first_valid') {
        flowImagesRegistry.registerImage({
          projectId: batch.projectId,
          localPath: first.filePath,
          name: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · v${first.version}`,
          type: 'imagem_aprovada',
          origin: 'video_generated',
          approvalStatus: 'approved',
          reusable: true,
          sceneNumber: scene.sceneNumber,
        })
        flowVideoRepository.updateScene(scene.id, {
          selectedImageAssetId: first.id,
          activeJobId: null,
          status: 'queued',
          errorMessage: null,
        })
      } else {
        flowVideoRepository.updateScene(scene.id, {
          selectedImageAssetId: first.id,
          activeJobId: null,
          status: 'waiting_image_approval',
          errorMessage: null,
        })
      }
    } else {
      const videoAsset = createdAssets[0]!
      flowVideoRepository.updateScene(scene.id, {
        selectedVideoAssetId: videoAsset.id,
        activeJobId: null,
        status: 'completed',
        errorMessage: null,
      })
    }

    this.writeSceneMetadataFile(sceneDir, scene.sceneNumber, flowVideoRepository.getScene(scene.id)!)
    const savedAtMs = Date.now()
    this.scenePipelineStages.set(scene.id, 'saved_in_atlas')
    await this.emitSnapshot(batch.projectId, batch.id)
    const uiNotifiedMs = Date.now()

    const flowDoneMs = flowCompletedAt ? Date.parse(flowCompletedAt) : NaN
    const detectLagMs = Number.isFinite(flowDoneMs) ? Math.max(0, detectedMs - flowDoneMs) : undefined
    sharedFlowStageTimings.record({
      targetKind: job.step === 'image' ? 'flow_studio_image' : 'flow_studio_video',
      runId: batch.projectId,
      targetId: `scene-${scene.sceneNumber}`,
      providerJobId: job.externalJobId ?? job.id,
      ...mapProviderTimingsToStagePatch(providerTimings),
      ...(detectLagMs != null ? { detectLagMs } : {}),
      downloadStartLagMs: Math.max(0, downloadStartedMs - detectedMs),
      downloadMs: Math.max(0, downloadFinishedMs - downloadStartedMs),
      saveToAtlasMs: Math.max(0, savedAtMs - downloadFinishedMs),
      persistMs: Math.max(0, savedAtMs - downloadFinishedMs),
      uiNotifyMs: Math.max(0, uiNotifiedMs - savedAtMs),
      flowToAtlasVisibleMs: Number.isFinite(flowDoneMs)
        ? Math.max(0, uiNotifiedMs - flowDoneMs)
        : Math.max(0, uiNotifiedMs - detectedMs),
      timestamps: {
        submittedAt: job.createdAt,
        flowCompletedAt: flowCompletedAt ?? detectedIso,
        detectedAt: detectedIso,
        downloadStartedAt: downloadStartedIso,
        downloadFinishedAt: new Date(downloadFinishedMs).toISOString(),
        savedToAtlasAt: new Date(savedAtMs).toISOString(),
        uiNotifiedAt: new Date(uiNotifiedMs).toISOString(),
      },
    })
  }

  private writeSceneMetadataFile(sceneDir: string, sceneNumber: number, scene: FlowVideoScene): void {
    try {
      const metaPath = path.join(sceneDir, `lote-${scene.batchId}-cena-${String(sceneNumber).padStart(2, '0')}-meta.json`)
      const payload = {
        sceneId: scene.id,
        batchId: scene.batchId,
        projectId: scene.projectId,
        sceneNumber: scene.sceneNumber,
        mode: scene.mode,
        imagePrompt: scene.imagePrompt,
        motionPrompt: scene.motionPrompt,
        videoPrompt: scene.videoPrompt,
        status: scene.status,
        selectedImageAssetId: scene.selectedImageAssetId,
        selectedVideoAssetId: scene.selectedVideoAssetId,
        assets: scene.assets.map((a) => ({
          id: a.id,
          kind: a.kind,
          version: a.version,
          filePath: a.filePath,
          isMock: a.isMock,
          approvalStatus: a.approvalStatus,
          sourceImageAssetId: a.sourceImageAssetId,
          createdAt: a.createdAt,
        })),
        updatedAt: new Date().toISOString(),
      }
      fs.writeFileSync(metaPath, JSON.stringify(payload, null, 2), 'utf8')
    } catch (error) {
      logger.warn('[flow-video] falha ao gravar metadata da cena', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  private resolveInternalStorageRoot(projectId: string): string {
    const project = projectRepository.get(projectId)
    return this.baseOutputRootOverride
      ? path.join(this.baseOutputRootOverride, projectId)
      : project?.projectFolderPath && folderExists(project.projectFolderPath)
        ? path.join(project.projectFolderPath, 'flow-videos')
        : path.join(getUserDataPath(), 'flow-videos', projectId)
  }

  private resolveFlatVideoFolder(projectId: string): string {
    const project = projectRepository.get(projectId)
    return project?.projectFolderPath && folderExists(project.projectFolderPath)
      ? path.join(project.projectFolderPath, 'videos')
      : path.join(this.resolveInternalStorageRoot(projectId), 'videos')
  }

  resolveSceneStorageDir(projectId: string, batchId: string, sceneNumber: number): string {
    return path.join(this.resolveInternalStorageRoot(projectId), `lote-${batchId.slice(0, 8)}`, `cena-${String(sceneNumber).padStart(2, '0')}`)
  }

  private resolveImagePreviewDir(projectId: string, batchId: string, sceneNumber: number): string {
    const root = this.baseOutputRootOverride ?? path.join(getUserDataPath(), 'flow-videos')
    return path.join(root, projectId, 'previews', `lote-${batchId.slice(0, 8)}`, `cena-${String(sceneNumber).padStart(2, '0')}`)
  }

  getAssetDownloadOptions(assetIds: string[], declaredPlan?: import('../../../../shared/flowAssetDownload').FlowDeclaredPlan | null) {
    return this.assetDownloads.getOptions(assetIds, declaredPlan)
  }

  listDownloadTasks(projectId: string) {
    return this.downloadQueue.list(projectId)
  }

  enqueueProjectDownloads(input: FlowQueuedDownloadRequest) {
    if (!Array.isArray(input.assetIds) || !input.assetIds.length || input.assetIds.length > 500 ||
        input.assetIds.some(id => typeof id !== 'string' || !id.trim())) throw new Error('Selecione as mídias que deseja baixar.')
    const project = projectRepository.get(input.projectId)
    if (!project?.projectFolderPath) throw new Error('Configure a pasta do projeto antes de baixar.')
    const pending = new Set(input.approvePendingImageIds ?? [])
    const ids = [...new Set(input.assetIds)]
    const batches = new Map<string, FlowVideoBatch | null>()
    const remaining = input.remainingImagesOnly === true
    if (remaining && input.bulkImage4k) throw new Error('Selecione apenas um modo de download.')
    const tasks = remaining ? this.downloadQueue.list(input.projectId) : []
    let skippedExisting = 0, skippedUnavailable = 0
    const entries: FlowDownloadQueueEntry[] = ids.flatMap(assetId => {
      const asset = flowVideoRepository.getAsset(assetId)
      if (!asset || asset.projectId !== input.projectId) throw new Error('Mídia não encontrada neste projeto.')
      if (!batches.has(asset.batchId)) batches.set(asset.batchId, flowVideoRepository.getBatch(asset.batchId))
      const scene = batches.get(asset.batchId)?.scenes.find(item => item.id === asset.sceneId)
      if (!scene || scene.projectId !== input.projectId || !scene.assets.some(item => item.id === assetId)) throw new Error('Mídia não encontrada neste projeto.')
      const kind = asset.kind === 'generated_image' ? 'image' : 'video'
      if (remaining) {
        if (kind !== 'image' || !isFlowImageSceneReady(scene) || scene.selectedImageAssetId !== asset.id || asset.approvalStatus === 'rejected') {
          skippedUnavailable++; return []
        }
        if (hasFlowImageBeenDownloaded(asset, tasks) || numberedMediaFiles(project.projectFolderPath!, scene.sceneNumber, 'image').length > 0) {
          skippedExisting++; return []
        }
      }
      if (kind === 'image' && asset.approvalStatus !== 'approved' &&
          (asset.approvalStatus !== 'pending' || !pending.has(assetId))) throw new Error(`Aprove a imagem da cena ${scene.sceneNumber} antes de baixar.`)
      const folder = kind === 'image' ? project.projectFolderPath! : path.join(project.projectFolderPath!, 'videos')
      return [{ key: `${path.resolve(folder).toLowerCase()}:${scene.sceneNumber}`, projectId: input.projectId,
        assetId, sceneNumber: scene.sceneNumber, kind, quality: kind === 'image' ? input.imageQuality : input.videoQuality,
        request: { ...input, assetIds: [assetId], requireUltra: input.bulkImage4k === true, ...(remaining ? { replaceExisting: false } : {}) }, approvePending: pending.has(assetId), bulkImage4k: input.bulkImage4k === true, ...(remaining ? { remainingImagesOnly: true } : {}) }]
    })
    if (new Set(entries.map(entry => entry.key)).size !== entries.length) throw new Error('Selecione somente uma versão por número de cena.')
    if (input.bulkImage4k) {
      const asset = flowVideoRepository.getAsset(ids[0]!)
      const batch = asset && flowVideoRepository.getBatch(asset.batchId)
      const selections = getBulkFlowImageSelections(batch ?? null)
      if (input.imageQuality !== '4k' || !selections || selections.length !== ids.length ||
          !selections.every(item => ids.includes(item.assetId))) throw new Error('Aguarde todas as imagens do lote terminarem de gerar.')
      if (resolveFlowDownloadPlan(this.flowpilotProvider.getKnownAccountPlanName(), input.declaredPlan).plan !== 'ultra') {
        throw new Error('O download de lote em 4K requer Google AI Ultra.')
      }
    }
    const result = this.downloadQueue.enqueue(entries)
    return remaining ? { ...result, skippedExisting, skippedUnavailable } : result
  }

  private async executeQueuedDownload(entry: FlowDownloadQueueEntry): Promise<string> {
    const asset = flowVideoRepository.getAsset(entry.assetId)
    const scene = asset && flowVideoRepository.getScene(asset.sceneId)
    if (!asset || !scene || asset.projectId !== entry.projectId || scene.sceneNumber !== entry.sceneNumber || !scene.assets.some(item => item.id === entry.assetId) || !flowVideoRepository.getBatch(scene.batchId)?.scenes.some(item => item.id === scene.id)) throw new Error('A cena mudou ou foi removida. Solicite o download novamente.')
    const project = projectRepository.get(entry.projectId)
    if (!project?.projectFolderPath) throw new Error('A pasta do projeto não está mais disponível.')
    const folder = entry.kind === 'image' ? project.projectFolderPath : path.join(project.projectFolderPath, 'videos')
    if (`${path.resolve(folder).toLowerCase()}:${scene.sceneNumber}` !== entry.key) throw new Error('A pasta do projeto mudou. Solicite o download novamente.')
    if ((entry.bulkImage4k || entry.remainingImagesOnly) && scene.selectedImageAssetId !== asset.id) throw new Error('A versão selecionada mudou. Solicite o download novamente.')
    if (entry.remainingImagesOnly) {
      if (!isFlowImageSceneReady(scene)) throw new Error('A cena voltou a gerar. Solicite o download quando estiver pronta.')
      if (hasFlowImageBeenDownloaded(asset) || numberedMediaFiles(folder, scene.sceneNumber, 'image').length) {
        throw new Error('Imagem já baixada ou arquivo com este número presente na pasta. Nenhum download repetido.')
      }
    }
    if (entry.kind === 'image' && asset.approvalStatus !== 'approved') {
      if (asset.approvalStatus !== 'pending' || !entry.approvePending) throw new Error('A aprovação da imagem mudou. Solicite o download novamente.')
      const options = await this.getAssetDownloadOptions([asset.id], entry.request.declaredPlan)
      if (entry.bulkImage4k && resolveFlowDownloadPlan(options.planName, entry.request.declaredPlan).plan !== 'ultra') throw new Error('O download de lote em 4K requer Google AI Ultra.')
      if (!options.items[0]?.choices.some(choice => choice.quality === entry.quality)) throw new Error('Resolução indisponível para esta imagem no plano/modelo atual.')
      // Não reaprova se o usuário rejeitou a imagem enquanto as opções eram consultadas.
      const latest = flowVideoRepository.getAsset(asset.id)
      const currentScene = flowVideoRepository.getScene(scene.id)
      if (!latest || !currentScene || !currentScene.assets.some(item => item.id === asset.id) || latest.approvalStatus === 'rejected' ||
          ((entry.bulkImage4k || entry.remainingImagesOnly) && currentScene.selectedImageAssetId !== asset.id)) throw new Error('A seleção ou aprovação da imagem mudou.')
      if (latest.approvalStatus === 'pending' && !await this.approveSceneImage(scene.id, asset.id)) throw new Error('Não foi possível aprovar a imagem.')
    }
    const result = await this.downloadProjectAssets(entry.request)
    const file = result.exportedFiles[0]
    if (!file) throw new Error('Nenhum arquivo salvo.')
    return file
  }

  async downloadProjectAssets(input: FlowProjectDownloadRequest) {
    try { return await this.assetDownloads.download(input) }
    finally {
      const batches = new Map<string, string>()
      for (const id of input.assetIds ?? []) {
        const asset = flowVideoRepository.getAsset(id)
        if (asset) batches.set(asset.batchId, asset.projectId)
      }
      for (const [batchId, projectId] of batches) void this.emitSnapshot(projectId, batchId)
    }
  }

  exportAssetToFolder(assetId: string, targetFolder: string): string {
    const asset = flowVideoRepository.getAsset(assetId)
    const scene = asset && flowVideoRepository.getScene(asset.sceneId)
    if (!asset || !scene || !fs.existsSync(asset.filePath)) throw new Error('Arquivo do asset não encontrado no disco.')
    if (asset.kind === 'generated_image' && asset.approvalStatus !== 'approved') throw new Error('Aprove a imagem antes de baixar.')
    return saveNumberedFlowMedia({ source: asset.filePath, mimeType: asset.mimeType, projectRoot: targetFolder,
      sceneNumber: scene.sceneNumber, kind: asset.kind === 'generated_image' ? 'image' : 'video' })
  }

  exportBatchToFolder(
    batchId: string,
    targetFolder: string,
    includeMetadata = true,
  ): { exportedFiles: string[] } {
    const batch = flowVideoRepository.getBatch(batchId)
    if (!batch) throw new Error('Lote não encontrado.')
    fs.mkdirSync(targetFolder, { recursive: true })
    const exportedFiles: string[] = []

    for (const scene of batch.scenes) {
      const selectedImg = scene.assets.find((a) => a.id === scene.selectedImageAssetId)
      const selectedVid = scene.assets.find((a) => a.id === scene.selectedVideoAssetId)
      if (selectedImg?.approvalStatus === 'approved' && fs.existsSync(selectedImg.filePath)) {
        exportedFiles.push(this.exportAssetToFolder(selectedImg.id, targetFolder))
      }
      if (selectedVid && fs.existsSync(selectedVid.filePath)) {
        exportedFiles.push(this.exportAssetToFolder(selectedVid.id, targetFolder))
      }
      if (includeMetadata) {
        const metaDest = path.join(
          targetFolder,
          `cena-${String(scene.sceneNumber).padStart(2, '0')}-prompts.json`,
        )
        fs.writeFileSync(
          metaDest,
          JSON.stringify(
            {
              sceneNumber: scene.sceneNumber,
              mode: scene.mode,
              imagePrompt: scene.imagePrompt,
              motionPrompt: scene.motionPrompt,
              videoPrompt: scene.videoPrompt,
              settings: scene.settings,
            },
            null,
            2,
          ),
          'utf8',
        )
        exportedFiles.push(metaDest)
      }
    }
    return { exportedFiles }
  }

  private buildTagAliases(projectId: string): Record<string, string> {
    const aliases: Record<string, string> = {}
    for (const tag of flowStudioRepository.listTags(projectId)) {
      if (tag.alias.trim()) aliases[tag.normalizedName] = tag.alias.trim()
    }
    return aliases
  }

  /**
   * Aproveita a pausa entre a importação explícita de referências e a geração.
   * A preparação é opcional: não cria projeto, não gera mídia e nunca aguarda a fila.
   */
  scheduleReferencePrewarm(projectId: string): void {
    if (!this.canRefreshLocalHook || !['flowpilot', 'atlas_flow'].includes(this.getActiveProviderId())) return
    const previous = this.referencePrewarmTimers.get(projectId)
    if (previous) clearTimeout(previous)
    const timer = setTimeout(() => {
      this.referencePrewarmTimers.delete(projectId)
      void this.prewarmProjectReferences(projectId)
    }, 200)
    this.referencePrewarmTimers.set(projectId, timer)
  }

  private async prewarmProjectReferences(projectId: string): Promise<void> {
    const locallyBusy = () => this.startingBatches.size > 0 || this.pumpingBatches.size > 0 ||
      this.pollTimers.size > 0 || flowVideoRepository.listIncompleteJobs().some(job => ['flowpilot', 'atlas_flow'].includes(job.providerId))
    if (this.referencePrewarmRunning || locallyBusy()) return
    this.referencePrewarmRunning = true
    try {
      const bindings = [...new Set(flowVideoRepository.listBatches(projectId)
        .filter(batch => ['flowpilot', 'atlas_flow'].includes(batch.providerId) && batch.flowProjectMode === 'existing')
        .map(batch => batch.flowProjectId).filter((id): id is string => Boolean(id)))]
      // Não deduz o destino por nome nem envia a outros projetos.
      if (bindings.length !== 1) return
      const flowProjectId = bindings[0]!
      const cacheKey = projectId + ':' + flowProjectId
      const prepared = this.preparedReferences.get(cacheKey) ?? new Set<string>()
      this.preparedReferences.set(cacheKey, prepared)
      const keyFor = (ref: FlowProjectImageItem) => ref.fileHash || ref.localPath.toLowerCase()
      const eligible = (ref: FlowProjectImageItem): boolean => ref.exists && Boolean(ref.uploadRightsConsented) &&
        ref.approvalStatus === 'approved' && ref.reusable &&
        ['flow_tag', 'project_folder', 'video_generated'].includes(ref.origin) &&
        ['.png', '.jpg', '.jpeg', '.webp'].includes(path.extname(ref.localPath).toLowerCase())
      const unique = new Map<string, FlowProjectImageItem>()
      for (const ref of flowImagesRegistry.listProjectImages(projectId)) {
        if (eligible(ref) && !prepared.has(keyFor(ref))) unique.set(keyFor(ref), ref)
      }
      const candidates = [...unique.values()]
      if (!candidates.length || locallyBusy()) return
      // O conector valida novamente se há filas ativas antes de operar na aba.
      for (let start = 0; start < candidates.length; start += 4) {
        if (locallyBusy() || !flowVideoRepository.listBatches(projectId).some(batch =>
          batch.flowProjectMode === 'existing' && batch.flowProjectId === flowProjectId &&
          ['flowpilot', 'atlas_flow'].includes(batch.providerId))) break
        const refs = candidates.slice(start, start + 4).map(ref => flowImagesRegistry.getById(ref.id))
          .filter((ref): ref is FlowProjectImageItem => !!ref && ref.projectId === projectId && eligible(ref))
        if (!refs.length) continue
        if (!(await this.flowpilotProvider.prepareProjectReferences(flowProjectId, refs))) break
        for (const ref of refs) prepared.add(keyFor(ref))
      }
    } catch (error) {
      logger.warn('flow_video.reference_prewarm_skipped', { projectId, error: error instanceof Error ? error.message : String(error) })
    } finally {
      this.referencePrewarmRunning = false
    }
  }

  private releaseConfirmedImageSlot(batch: FlowVideoBatch, job: FlowVideoJob, provider: FlowProvider): void {
    if (provider.isMock || !['flowpilot', 'atlas_flow'].includes(provider.id) ||
      !batch.flowProjectId || job.step !== 'image' ||
      batch.scenes.find(scene => scene.id === job.sceneId)?.mode !== 'image_only' ||
      this.imageResultsDownloading.has(job.sceneId) || this.imageResultsDownloading.size >= 2) return
    this.imageResultsDownloading.add(job.sceneId)
    void this.pumpBatch(batch.id)
  }

  private deferDispatchSnapshot(projectId: string, batchId: string): void {
    if (!this.getWindow() || this.dispatchSnapshotTimers.has(projectId)) return
    const timer = setTimeout(() => {
      this.dispatchSnapshotTimers.delete(projectId)
      void this.emitSnapshot(projectId, batchId)
    }, 25)
    this.dispatchSnapshotTimers.set(projectId, timer)
  }

  private async emitSnapshot(projectId: string, activeBatchId?: string | null): Promise<void> {
    const pending = this.dispatchSnapshotTimers.get(projectId)
    if (pending) clearTimeout(pending)
    this.dispatchSnapshotTimers.delete(projectId)
    for (const listener of this.projectChangeListeners) {
      try {
        listener(projectId)
      } catch {
        /* listener isolado não interfere no snapshot */
      }
    }
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return
    try {
      const snapshot = await this.getWorkspaceSnapshot(projectId, activeBatchId, {
        skipCapabilitiesProbe: true,
        skipImageSync: true,
      })
      if (snapshot) {
        win.webContents.send(IPC.flowVideo.workspaceChanged, snapshot)
      }
    } catch {
      /* janela fechando */
    }
  }
}

export const flowVideoQueueService = new FlowVideoQueueService()
