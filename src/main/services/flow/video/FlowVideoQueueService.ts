import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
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
  GOOGLE_FLOW_FALLBACK_IMAGE_MODELS,
  GOOGLE_FLOW_FALLBACK_VIDEO_MODELS,
  cleanFlowVideoPrompt,
  pickNextVideoQueueAction,
  resolveScopedReferences,
  validateSceneBeforeSubmit,
  type FlowBatchImportEntry,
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
  type FlowVideoWorkspaceSnapshot,
} from '../../../../shared/flowVideo'
import type { Project } from '../../../../shared/types'
import { createProjectFolder, folderExists, resolveEnvironmentRoot } from '../../storage/projectFolders'
import { logger } from '../../logging/logger'
import { assertFlowSessionAvailableFor } from '../flowSessionArbitrator'
import {
  DEFAULT_FLOWPILOT_HTTP_URL,
  FlowPilotHttpProvider,
  resolveFlowPilotToken,
  resolveFlowPilotTokenPath,
} from './FlowPilotHttpProvider'
import { FlowPilotServiceManager } from './FlowPilotServiceManager'
import type { FlowProvider, FlowRemoteAssetRef } from './FlowProvider'
import { McpFlowProvider, isLoopbackHttpUrl } from './McpFlowProvider'
import { MockFlowProvider } from './MockFlowProvider'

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

export class FlowVideoQueueService {
  private getWindow: () => BrowserWindow | null = () => null
  private flowpilotProvider: FlowPilotHttpProvider
  private mcpProvider: McpFlowProvider
  private mockProvider: MockFlowProvider
  private readonly serviceManager: FlowPilotServiceManager
  private pollTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private pollRetries = new Map<string, number>()
  private pumpingBatches = new Set<string>()
  private startingBatches = new Set<string>()
  private lastAutoStartAt = 0
  private lastWatchedContext: { projectId: string; activeBatchId?: string | null } | null = null
  private readonly baseOutputRootOverride: string | null

  constructor(options: {
    mockDelayMs?: number
    baseOutputRoot?: string | null
    flowpilotProvider?: FlowPilotHttpProvider
    mcpProvider?: McpFlowProvider
    mockProvider?: MockFlowProvider
    serviceManager?: FlowPilotServiceManager
  } = {}) {
    this.baseOutputRootOverride = options.baseOutputRoot ?? null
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

  attachWindow(getWindow: () => BrowserWindow | null) {
    this.getWindow = getWindow
  }

  stop() {
    for (const timer of this.pollTimers.values()) {
      clearTimeout(timer)
    }
    this.pollTimers.clear()
    this.pollRetries.clear()
    this.pumpingBatches.clear()
    this.startingBatches.clear()
  }

  getActiveProviderId(): FlowProviderId {
    const raw = readSetting(SETTING_ACTIVE_PROVIDER)
    if (raw === 'mock') return 'mock'
    if (raw === 'mcp') return 'mcp'
    return 'flowpilot'
  }

  getActiveProvider(providerIdOverride?: string): FlowProvider {
    const id = providerIdOverride ?? this.getActiveProviderId()
    if (id === 'mock') return this.mockProvider
    if (id === 'mcp') return this.mcpProvider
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
    if (patch.activeProviderId !== undefined) {
      const normalized: FlowProviderId =
        patch.activeProviderId === 'mock'
          ? 'mock'
          : patch.activeProviderId === 'mcp'
            ? 'mcp'
            : 'flowpilot'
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
  }

  private maybeTriggerBackgroundAutoStart(projectId?: string, activeBatchId?: string | null) {
    if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') return
    if (this.getActiveProviderId() !== 'flowpilot' || !this.isAutoStartEnabled()) return
    const now = Date.now()
    if (now - this.lastAutoStartAt < 15_000) return
    const savedDir = readSetting(SETTING_FLOWPILOT_INSTALL_DIR).trim() || null
    const installDir = this.serviceManager.detectInstallDir(savedDir)
    if (!installDir) return
    this.lastAutoStartAt = now
    const httpUrl = readSetting(SETTING_FLOWPILOT_HTTP_URL) || DEFAULT_FLOWPILOT_HTTP_URL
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

  async startFlowPilotService(): Promise<FlowPilotStartResult> {
    const httpUrl = readSetting(SETTING_FLOWPILOT_HTTP_URL) || DEFAULT_FLOWPILOT_HTTP_URL
    const savedDir = readSetting(SETTING_FLOWPILOT_INSTALL_DIR).trim() || null
    this.serviceManager.repairChromeProfiles([this.flowpilotProvider.getLastKnownProfileDir()])
    const startedRes = await this.serviceManager.ensureStarted({
      httpUrl,
      installDir: savedDir,
    })
    this.serviceManager.repairChromeProfiles([this.flowpilotProvider.getLastKnownProfileDir()])
    this.flowpilotProvider.invalidateCapabilitiesCache()
    const capabilities = await this.flowpilotProvider.capabilities({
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
    const capabilities = await this.flowpilotProvider.capabilities({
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
    const dir = this.resolveSceneStorageDir(input.projectId, input.batchId, input.sceneNumber)
    const destPath = path.join(dir, `imported-${input.mediaId.slice(0, 8)}-${randomUUID().slice(0, 6)}.mp4`)
    return this.flowpilotProvider.downloadExistingMedia(
      input.mediaId,
      input.flowProjectId,
      destPath,
      input.upscale,
    )
  }

  async getCapabilities(providerIdOverride?: string): Promise<FlowProviderCapabilities> {
    const provider = this.getActiveProvider(providerIdOverride)
    const caps = await provider.capabilities({ probeMode: 'quick' })
    if (!caps.connected && !caps.isMock && provider.id === 'flowpilot') {
      this.maybeTriggerBackgroundAutoStart()
    }
    return caps
  }

  private buildPendingCapabilitiesFallback(provider: FlowProvider): FlowProviderCapabilities {
    const isFlowPilot = provider.id === 'flowpilot'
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
    if (cached && (cached.connected || cached.isMock)) return cached
    if (skipProbe || provider.isMock) {
      return provider.isMock
        ? provider.capabilities()
        : cached ?? this.buildPendingCapabilitiesFallback(provider)
    }

    // Nunca travar a abertura da UI esperando CDP/HTTP lento: retorna fallback após 1.2s e atualiza em segundo plano.
    const probePromise = provider.capabilities({ probeMode: 'quick' }).then((caps) => {
      if (!caps.connected && !caps.isMock && provider.id === 'flowpilot') {
        this.maybeTriggerBackgroundAutoStart(projectId, activeBatchId)
      }
      void this.emitSnapshot(projectId, activeBatchId)
      return caps
    })
    const timed = await Promise.race<FlowProviderCapabilities | null>([
      probePromise.catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
    ])
    return timed ?? cached ?? this.buildPendingCapabilitiesFallback(provider)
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
      const images = options.skipImageSync
        ? flowImagesRegistry.listProjectImages(projectId)
        : flowImagesRegistry.syncProjectImagesIfStale(projectId)
      let batches = flowVideoRepository.listBatches(projectId)
      if (batches.length === 0) {
        batches = [
          flowVideoRepository.createBatch({
            projectId,
            title: 'Lote Principal',
            providerId: this.getActiveProviderId(),
          }),
        ]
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
      return {
        projectId: project.id,
        projectName: project.name,
        projectFolderPath: project.projectFolderPath,
        flowStatus: project.flowStatus === 'paused' ? 'paused' : 'active',
        images,
        batches,
        activeBatch,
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
      projectFolderPath: resolvedFolder,
    })

    flowStudioRepository.ensureDefaultTags(created.id)
    flowVideoRepository.createBatch({
      projectId: created.id,
      title: 'Lote Principal',
      providerId: this.getActiveProviderId(),
      flowProjectMode: input.flowProjectMode ?? 'unspecified',
      flowProjectId: input.flowProjectId ?? null,
      flowProjectTitle: input.flowProjectTitle ?? null,
    })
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
    return created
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
    if (updated) void this.emitSnapshot(updated.projectId)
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
    const batch = flowVideoRepository.createBatch({
      ...input,
      providerId: this.getActiveProviderId(),
    })
    void this.emitSnapshot(batch.projectId, batch.id)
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
      defaultSettings: FlowVideoGenerationSettings
    }>,
  ): FlowVideoBatch | null {
    const updated = flowVideoRepository.updateBatch(batchId, patch)
    if (updated) void this.emitSnapshot(updated.projectId, updated.id)
    return updated
  }

  importScenes(
    batchId: string,
    entries: FlowBatchImportEntry[],
    replaceExisting = false,
  ): FlowVideoBatch | null {
    const updated = flowVideoRepository.importScenes(batchId, entries, { replaceExisting })
    if (updated) void this.emitSnapshot(updated.projectId, updated.id)
    return updated
  }

  addScene(
    batchId: string,
    input: {
      mode?: FlowVideoSceneMode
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

  duplicateScene(sceneId: string): FlowVideoBatch | null {
    const updated = flowVideoRepository.duplicateScene(sceneId)
    if (updated) void this.emitSnapshot(updated.projectId, updated.id)
    return updated
  }

  reorderScenes(batchId: string, orderedSceneIds: string[]): FlowVideoBatch | null {
    const updated = flowVideoRepository.reorderScenes(batchId, orderedSceneIds)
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
    options: { onlySceneIds?: string[]; confirmedPaidRun?: boolean } = {},
  ): Promise<FlowVideoBatch> {
    if (this.startingBatches.has(batchId)) {
      const current = flowVideoRepository.getBatch(batchId)
      if (!current) throw new Error('Lote não encontrado.')
      return current
    }

    this.startingBatches.add(batchId)
    try {
      const batch = flowVideoRepository.getBatch(batchId)
      if (!batch) throw new Error('Lote não encontrado.')

      const provider = this.getActiveProvider()
      const capabilities = await provider.capabilities()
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
      const targetScenes = batch.scenes.filter((scene) => {
        if (targetSet && !targetSet.has(scene.id)) return false
        return scene.status === 'draft' || scene.status === 'paused' || scene.status === 'failed' || scene.status === 'cancelled'
      })

      if (targetScenes.length === 0 && !batch.scenes.some((s) => s.status === 'queued' || s.status === 'waiting_image_approval')) {
        throw new Error('Nenhuma cena pendente ou pronta para iniciar neste lote.')
      }

      for (const scene of targetScenes) {
        const scoped = resolveScopedReferences({
          projectImages: images,
          batchOverride: batch.batchRefOverrides,
          sceneOverride: scene.refOverrides,
          promptTexts: [scene.imagePrompt, scene.motionPrompt, scene.videoPrompt],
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
        flowVideoRepository.updateScene(scene.id, {
          status: 'queued',
          errorMessage: null,
        })
      }

      const updated = flowVideoRepository.updateBatch(batchId, {
        status: 'running',
        providerId: provider.id,
      })!
      await this.emitSnapshot(updated.projectId, updated.id)
      void this.pumpBatch(batchId)
      return flowVideoRepository.getBatch(batchId)!
    } finally {
      this.startingBatches.delete(batchId)
    }
  }

  pauseBatch(batchId: string): FlowVideoBatch | null {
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

  async resumeBatch(batchId: string): Promise<FlowVideoBatch | null> {
    const batch = flowVideoRepository.getBatch(batchId)
    if (!batch) return null
    const provider = this.getActiveProvider(batch.providerId)
    if (!provider.isMock) {
      assertFlowSessionAvailableFor('video_queue')
    }
    for (const scene of batch.scenes) {
      if (scene.status === 'paused') {
        flowVideoRepository.updateScene(scene.id, { status: 'queued', errorMessage: null })
      }
    }
    const updated = flowVideoRepository.updateBatch(batchId, { status: 'running' })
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
    const caps = await provider.capabilities()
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

    if (target === 'image') {
      flowVideoRepository.updateScene(sceneId, {
        useApprovedImageId: null,
        selectedImageAssetId: null,
        selectedVideoAssetId: null,
        status: 'draft',
        errorMessage: null,
      })
    } else if (target === 'video') {
      flowVideoRepository.updateScene(sceneId, {
        selectedVideoAssetId: null,
        status: 'draft',
        errorMessage: null,
      })
    } else {
      flowVideoRepository.updateScene(sceneId, {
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
      status: 'queued',
      errorMessage: null,
    })

    const batch = flowVideoRepository.getBatch(scene.batchId)
    if (batch && batch.status !== 'paused') {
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
        continue
      }

      try {
        const provider = this.getActiveProvider(job.providerId)
        const remote = await provider.getJob(job.externalJobId)
        if (remote.status === 'completed') {
          await this.handleJobCompleted(job, provider, remote.assets ?? [])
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

    return { reconciled, awaitingConfirmation }
  }

  /** Confirma manualmente limpar flag de reconciliação para permitir reenvio de uma cena. */
  confirmReconciliationAndRetry(sceneId: string, confirmedPaidRun = false): Promise<FlowVideoBatch | null> {
    const scene = flowVideoRepository.getScene(sceneId)
    if (!scene) return Promise.resolve(null)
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

  async pumpBatch(batchId: string): Promise<void> {
    if (this.pumpingBatches.has(batchId)) return
    this.pumpingBatches.add(batchId)
    try {
      const batch = flowVideoRepository.getBatch(batchId)
      if (!batch || batch.status === 'paused') return

      const provider = this.getActiveProvider(batch.providerId)
      const caps = await provider.capabilities()
      const maxConcurrency = Math.min(batch.concurrency, caps.maxConcurrency || 1)

      // Loop enquanto houver capacidade livre para iniciar próximas tarefas elegíveis
      for (;;) {
        const freshBatch = flowVideoRepository.getBatch(batchId)
        if (!freshBatch || freshBatch.status === 'paused') break

        const action = pickNextVideoQueueAction({
          scenes: freshBatch.scenes,
          batchStatus: freshBatch.status,
          approvalPolicy: freshBatch.approvalPolicy,
          batchWaitPolicy: freshBatch.batchWaitPolicy,
          maxConcurrency,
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
            }
          }
          break
        }

        const scene = freshBatch.scenes.find((s) => s.id === action.sceneId)
        if (!scene) break

        if (action.type === 'submit_image') {
          await this.dispatchImageJob(freshBatch, scene, provider)
        } else {
          await this.dispatchVideoJob(freshBatch, scene, provider, action.sourceImageAssetId)
        }
      }
    } finally {
      this.pumpingBatches.delete(batchId)
    }
  }

  private async dispatchImageJob(
    batch: FlowVideoBatch,
    scene: FlowVideoScene,
    provider: FlowProvider,
  ): Promise<void> {
    const images = flowImagesRegistry.syncProjectImages(batch.projectId)
    const tagAliases = this.buildTagAliases(batch.projectId)
    const scoped = resolveScopedReferences({
      projectImages: images,
      batchOverride: batch.batchRefOverrides,
      sceneOverride: scene.refOverrides,
      promptTexts: [scene.imagePrompt],
    })
    const refs = scoped.effective.filter((e) => e.availableOnDisk).map((e) => e.item)
    const cleanPrompt = cleanFlowVideoPrompt(scene.imagePrompt, tagAliases)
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
      refsSnapshot: refs,
    })

    flowVideoRepository.updateScene(scene.id, {
      status: 'generating_image',
      activeJobId: job.id,
      errorMessage: null,
    })
    await this.emitSnapshot(batch.projectId, batch.id)

    try {
      const project = projectRepository.get(batch.projectId)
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
        references: refs,
        settings: scene.settings,
        flowProjectId: batch.flowProjectId ?? null,
        flowNewProjectTitle,
        maxCreditsPerJob: scene.settings.maxCreditsPerJob ?? batch.defaultSettings.maxCreditsPerJob ?? null,
        uploadRightsConsented: refs.length === 0 ? true : refs.every((r) => Boolean(r.uploadRightsConsented)),
      })

      flowVideoRepository.updateJob(job.id, {
        status: 'running',
        externalJobId: submission.externalJobId,
      })
      this.scheduleJobPoll(job.id, batch.id, provider.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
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
    const images = flowImagesRegistry.syncProjectImages(batch.projectId)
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
    const scoped = resolveScopedReferences({
      projectImages: images,
      batchOverride: batch.batchRefOverrides,
      sceneOverride: scene.refOverrides,
      promptTexts: [rawPrompt],
    })
    const refs =
      scene.mode === 'direct_video'
        ? scoped.effective.filter((e) => e.availableOnDisk).map((e) => e.item)
        : []
    const cleanPrompt = cleanFlowVideoPrompt(rawPrompt, tagAliases)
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

    flowVideoRepository.updateScene(scene.id, {
      status: 'generating_video',
      activeJobId: job.id,
      errorMessage: null,
    })
    await this.emitSnapshot(batch.projectId, batch.id)

    try {
      const project = projectRepository.get(batch.projectId)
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

      flowVideoRepository.updateJob(job.id, {
        status: 'running',
        externalJobId: submission.externalJobId,
      })
      this.scheduleJobPoll(job.id, batch.id, provider.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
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

  private async tryResolveCreatedFlowProject(batchId: string, createdTitle: string): Promise<void> {
    try {
      const projects = await this.flowpilotProvider.listFlowProjects()
      const wanted = createdTitle.trim().toLowerCase()
      const match = projects.find((p) => p.title.trim().toLowerCase() === wanted)
      if (match?.id) {
        flowVideoRepository.updateBatch(batchId, {
          flowProjectMode: 'existing',
          flowProjectId: match.id,
          flowProjectTitle: match.title,
        })
      }
    } catch {
      /* ignora se outro job já estiver usando o navegador; será resolvido depois */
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
    const intervalMs = overrideDelayMs ?? (provider.isMock ? 120 : 2_200)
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
      return
    }

    const provider = this.getActiveProvider(providerId)
    try {
      const result = await provider.getJob(job.externalJobId)
      this.pollRetries.delete(jobId)
      if (result.status === 'queued') {
        this.scheduleJobPoll(jobId, batchId, providerId, provider.isMock ? 120 : 3_500)
        return
      }
      if (result.status === 'running') {
        this.scheduleJobPoll(jobId, batchId, providerId, provider.isMock ? 120 : 2_200)
        return
      }
      if (result.status === 'completed') {
        provider.invalidateCapabilitiesCache?.()
        if (batch.flowProjectMode === 'create_new' && !batch.flowProjectId && providerId === 'flowpilot') {
          const project = projectRepository.get(batch.projectId)
          await this.tryResolveCreatedFlowProject(
            batchId,
            batch.flowProjectTitle?.trim() || project?.name || batch.title,
          )
        }
        await this.handleJobCompleted(job, provider, result.assets ?? [])
        void this.pumpBatch(batchId)
        return
      }
      if (result.status === 'cancelled') {
        provider.invalidateCapabilitiesCache?.()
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
      // Failed
      provider.invalidateCapabilitiesCache?.()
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
      const msg = error instanceof Error ? error.message : String(error)
      const retries = (this.pollRetries.get(jobId) ?? 0) + 1
      if (!provider.isMock && retries <= 5) {
        this.pollRetries.set(jobId, retries)
        const backoffMs = Math.min(10_000, Math.round(2_500 * Math.pow(1.6, retries - 1)))
        this.scheduleJobPoll(jobId, batchId, providerId, backoffMs)
        return
      }
      this.pollRetries.delete(jobId)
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
      await this.emitSnapshot(job.projectId, batchId)
      void this.pumpBatch(batchId)
    }
  }

  private async handleJobCompleted(
    job: FlowVideoJob,
    provider: FlowProvider,
    remoteAssets: FlowRemoteAssetRef[],
  ): Promise<void> {
    const batch = flowVideoRepository.getBatch(job.batchId)
    const scene = flowVideoRepository.getScene(job.sceneId)
    if (!batch || !scene) return

    if (remoteAssets.length === 0) {
      flowVideoRepository.updateJob(job.id, {
        status: 'failed',
        errorMessage: 'O provedor concluiu o job sem retornar nenhum arquivo.',
        finishedAt: new Date().toISOString(),
      })
      flowVideoRepository.updateScene(scene.id, {
        status: 'failed',
        activeJobId: null,
        errorMessage: 'Nenhum arquivo retornado pelo provedor.',
      })
      await this.emitSnapshot(batch.projectId, batch.id)
      return
    }

    const sceneDir = this.resolveSceneStorageDir(batch.projectId, batch.id, scene.sceneNumber)
    fs.mkdirSync(sceneDir, { recursive: true })

    const createdAssets: FlowVideoAsset[] = []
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
      const destPath = path.join(sceneDir, fileName)

      const downloaded = await provider.downloadAsset(remote, destPath)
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
            ? batch.approvalPolicy === 'auto_first_valid' && idx === 0
              ? 'approved'
              : 'pending'
            : 'approved',
        sourceImageAssetId:
          job.step === 'video' && scene.mode === 'image_then_animate'
            ? scene.useApprovedImageId ?? scene.selectedImageAssetId
            : null,
        metadata: {
          ...(remote.metadata ?? {}),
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

    flowVideoRepository.updateJob(job.id, {
      status: 'completed',
      reconciliationRequired: false,
      finishedAt: new Date().toISOString(),
    })

    if (job.step === 'image') {
      const first = createdAssets[0]!
      if (scene.mode === 'image_only') {
        if (batch.approvalPolicy === 'auto_first_valid') {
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
        }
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
    await this.emitSnapshot(batch.projectId, batch.id)
  }

  private writeSceneMetadataFile(sceneDir: string, sceneNumber: number, scene: FlowVideoScene): void {
    try {
      const metaPath = path.join(sceneDir, `cena-${String(sceneNumber).padStart(2, '0')}-meta.json`)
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

  resolveSceneStorageDir(projectId: string, batchId: string, sceneNumber: number): string {
    const project = projectRepository.get(projectId)
    const root = this.baseOutputRootOverride
      ? path.join(this.baseOutputRootOverride, projectId)
      : project?.projectFolderPath && folderExists(project.projectFolderPath)
        ? path.join(project.projectFolderPath, 'flow-videos')
        : path.join(getUserDataPath(), 'flow-videos', projectId)
    return path.join(root, `lote-${batchId.slice(0, 8)}`, `cena-${String(sceneNumber).padStart(2, '0')}`)
  }

  exportAssetToFolder(assetId: string, targetFolder: string): string {
    const asset = flowVideoRepository.getAsset(assetId)
    if (!asset || !fs.existsSync(asset.filePath)) {
      throw new Error('Arquivo do asset não encontrado no disco.')
    }
    const scene = flowVideoRepository.getScene(asset.sceneId)
    fs.mkdirSync(targetFolder, { recursive: true })
    const prefix = `cena-${String(scene?.sceneNumber ?? 1).padStart(2, '0')}`
    const kindLabel =
      asset.kind === 'generated_image'
        ? 'imagem'
        : asset.kind === 'animated_video'
          ? 'animado'
          : 'video-direto'
    const ext = path.extname(asset.filePath) || '.bin'
    const dest = path.join(targetFolder, `${prefix}-${kindLabel}-v${asset.version}${ext}`)
    fs.copyFileSync(asset.filePath, dest)
    return dest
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
      if (selectedImg && fs.existsSync(selectedImg.filePath)) {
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

  private async emitSnapshot(projectId: string, activeBatchId?: string | null): Promise<void> {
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
