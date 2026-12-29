import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import { getDb } from '../../db/database'
import { getMainDir } from '../../paths'
import { projectRepository } from '../../repositories/projectRepository'
import { flowStudioRepository } from '../../repositories/flowStudioRepository'
import { flowImagesRegistry, invalidateFlowImagesCache } from '../../repositories/flowImagesRegistry'
import { folderExists } from '../storage/projectFolders'
import { lipSyncSceneImageWatcher } from '../storage/lipSyncFolderWatcher'
import { logger } from '../logging/logger'
import { IPC } from '../../../shared/types'
import {
  FLOW_BRIDGE_DEFAULT_CONCURRENCY,
  FLOW_BRIDGE_DEFAULT_DISPATCH_DELAY_MS,
  clampConcurrency,
  clampDispatchDelayMs,
  cleanPromptForFlow,
  resolveSceneReferences,
  type FlowBridgeCommand,
  type FlowBridgeStatus,
  type FlowDownloadIngestResult,
  type FlowProjectSnapshot,
  type FlowReferenceTag,
  type FlowSceneBridgePayload,
  type FlowSceneStatus,
} from '../../../shared/flowStudio'
import { FlowBridgeServer } from './FlowBridgeServer'
import { resolveAtlasInstanceIsolation } from './flowInstanceIsolation'
import { getUserDataPath } from '../../paths'
import {
  assertFlowSessionAvailableFor,
  registerFlowSessionProbes,
} from './flowSessionArbitrator'
import { moveDownloadedFileToProjectRoot, scanProjectRootNumberedImages } from './flowIngest'
import {
  findFlowPromptDocumentInFolder,
  listWatchableReferenceDirs,
  scanFolderForReferenceTags,
} from './flowFolderSync'

const TOKEN_SETTING_KEY = 'flow_bridge_token'
const ACTIVE_PROJECT_SETTING_KEY = 'flow_active_project_id'
const CONCURRENCY_SETTING_KEY = 'flow_queue_concurrency'
const DELAY_SETTING_KEY = 'flow_queue_dispatch_delay_ms'

function readMetaSetting(key: string): string | null {
  try {
    const row = getDb()
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value?: string } | undefined
    return row?.value?.trim() || null
  } catch {
    return null
  }
}

function writeMetaSetting(key: string, value: string) {
  try {
    const db = getDb()
    db.prepare(
      `INSERT INTO app_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(key, value)
    db.persist()
  } catch {
    /* banco ainda não inicializado */
  }
}

export function resolveFlowExtensionDir(): string | null {
  const candidates = [
    path.join(process.resourcesPath ?? '', 'flow-extension'),
    path.join(process.cwd(), 'extensions', 'atlas-flow-lipsync', 'dist'),
    path.join(getMainDir(), '../extensions/atlas-flow-lipsync/dist'),
  ]
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(path.join(candidate, 'manifest.json'))) {
      return candidate
    }
  }
  return path.join(process.cwd(), 'extensions', 'atlas-flow-lipsync', 'dist')
}

class FlowStudioService {
  private server: FlowBridgeServer | null = null
  private getWindow: () => BrowserWindow | null = () => null
  private activeProjectId: string | null = null
  private concurrency = FLOW_BRIDGE_DEFAULT_CONCURRENCY
  private dispatchDelayMs = FLOW_BRIDGE_DEFAULT_DISPATCH_DELAY_MS
  private folderWatchers: fs.FSWatcher[] = []
  private watchedFolderKey: string | null = null
  private watchDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private dismissedPaths = new Map<string, Set<string>>()
  private dismissedTags = new Map<string, Set<string>>()
  private lastAutoDoc = new Map<
    string,
    { fileName: string; filePath: string; text: string; signature: string }
  >()
  private lastImportedDocSig = new Map<string, string>()
  private dismissedDocSig = new Map<string, string>()

  async start(options: { getWindow: () => BrowserWindow | null }): Promise<FlowBridgeStatus> {
    this.getWindow = options.getWindow
    const savedProjectId = readMetaSetting(ACTIVE_PROJECT_SETTING_KEY)
    if (savedProjectId) {
      const savedProject = projectRepository.get(savedProjectId)
      this.activeProjectId = savedProject?.workspace === 'flow' ? savedProjectId : null
    } else {
      this.activeProjectId = null
    }
    const savedConc = Number(readMetaSetting(CONCURRENCY_SETTING_KEY))
    if (Number.isFinite(savedConc) && savedConc >= 1) {
      this.concurrency = clampConcurrency(savedConc)
    }
    const savedDelay = Number(readMetaSetting(DELAY_SETTING_KEY))
    if (Number.isFinite(savedDelay) && savedDelay >= 1500) {
      this.dispatchDelayMs = clampDispatchDelayMs(savedDelay)
    }

    let token = readMetaSetting(TOKEN_SETTING_KEY)
    if (!token) {
      token = randomBytes(12).toString('hex')
      writeMetaSetting(TOKEN_SETTING_KEY, token)
    }

    const isolation = resolveAtlasInstanceIsolation(process.env, {
      userDataPath: getUserDataPath(),
    })
    if (!isolation.allowDefaultBridgePortBind) {
      logger.info('[flow] FlowBridgeServer ignorado em instância isolada', {
        mode: isolation.mode,
        instanceId: isolation.instanceId,
        reason: isolation.reason,
      })
      return this.getStatus()
    }

    if (!this.server) {
      this.server = new FlowBridgeServer({
        token,
        extensionDir: resolveFlowExtensionDir,
        getActiveProjectId: () => this.activeProjectId,
        getSnapshot: () => this.getActiveSnapshot(),
        isAllowedRefFile: (projectId, filePath) =>
          flowStudioRepository.isRegisteredReferencePath(projectId, filePath),
        onExtensionStatus: (update) => {
          if (update.sceneUpdate) {
            const { projectId, sceneNumber, status, errorMessage } = update.sceneUpdate
            flowStudioRepository.updateScene(projectId, sceneNumber, {
              status,
              errorMessage: errorMessage ?? null,
            })
            this.notifySnapshotChanged(projectId)
          }
        },
        onIngest4k: (input) => this.handleIngest4k(input),
        onStatusChanged: (status) => {
          this.emitToRenderer(IPC.flowStudio.statusChanged, status)
        },
      })
    }

    try {
      const status = await this.server.start()
      logger.info('[flow] FlowBridgeServer iniciado', { port: status.port })
      if (this.activeProjectId) {
        this.syncProjectFolderAll(this.activeProjectId, false)
        this.ensureProjectFolderWatcher(this.activeProjectId)
      }
      return status
    } catch (error) {
      logger.error('[flow] Falha ao iniciar FlowBridgeServer', {
        error: error instanceof Error ? error.message : String(error),
      })
      return this.getStatus()
    }
  }

  stop() {
    this.stopFolderWatchers()
    lipSyncSceneImageWatcher.stop()
    this.server?.stop()
  }

  getStatus(): FlowBridgeStatus {
    if (!this.server) {
      return {
        running: false,
        port: 47821,
        token: readMetaSetting(TOKEN_SETTING_KEY) ?? '',
        extensionDir: resolveFlowExtensionDir(),
        extensionConnected: false,
        extensionVersion: null,
        flowTabReady: false,
        flowUrl: null,
        queueState: 'idle',
        inFlightCount: 0,
        blockerReason: null,
        lastHeartbeatAt: null,
        activeProjectId: this.activeProjectId,
      }
    }
    return this.server.getStatus()
  }

  regenerateToken(): FlowBridgeStatus {
    const next = randomBytes(12).toString('hex')
    writeMetaSetting(TOKEN_SETTING_KEY, next)
    this.server?.setToken(next)
    const status = this.getStatus()
    this.emitToRenderer(IPC.flowStudio.statusChanged, status)
    return status
  }

  setActiveProject(projectId: string | null): FlowProjectSnapshot | null {
    const clean = projectId?.trim() || null
    this.activeProjectId = clean
    if (clean) {
      writeMetaSetting(ACTIVE_PROJECT_SETTING_KEY, clean)
      flowStudioRepository.ensureDefaultTags(clean)
      this.syncProjectFolderAll(clean, false)
      this.ensureProjectFolderWatcher(clean)
    } else {
      this.stopFolderWatchers()
    }
    const snapshot = this.getActiveSnapshot()
    this.server?.broadcastSnapshot(snapshot)
    this.emitToRenderer(IPC.flowStudio.statusChanged, this.getStatus())
    if (snapshot) this.emitToRenderer(IPC.flowStudio.snapshotChanged, snapshot)
    return snapshot
  }

  /** Registra arquivos/tags removidos manualmente nesta sessão para o watcher não recolocá-los sozinho. */
  recordManualRemovals(projectId: string, input: { removedPaths?: string[]; removedTagNormalized?: string }) {
    if (input.removedPaths && input.removedPaths.length > 0) {
      const set = this.dismissedPaths.get(projectId) ?? new Set<string>()
      for (const p of input.removedPaths) {
        if (p.trim()) set.add(path.resolve(p).toLowerCase())
      }
      this.dismissedPaths.set(projectId, set)
    }
    if (input.removedTagNormalized) {
      const set = this.dismissedTags.get(projectId) ?? new Set<string>()
      set.add(input.removedTagNormalized.trim().toLowerCase())
      this.dismissedTags.set(projectId, set)
    }
  }

  /** Escaneia a pasta do projeto (forçado pelo botão ou automático pelo watcher) e atualiza tags/cenas. */
  syncProjectFolderReferences(projectId: string, forceResetDismissed = false, includeLegacy = false): boolean {
    const pid = String(projectId ?? '').trim()
    if (!pid) return false
    const project = projectRepository.get(pid)
    if (!project?.projectFolderPath || !folderExists(project.projectFolderPath)) return false

    if (forceResetDismissed) {
      this.dismissedPaths.delete(pid)
      this.dismissedTags.delete(pid)
    }

    const existingTags = flowStudioRepository.listTags(pid)
    const dismissedPathSet = this.dismissedPaths.get(pid) ?? new Set<string>()
    const dismissedTagSet = this.dismissedTags.get(pid) ?? new Set<string>()

    const foundByTag = scanFolderForReferenceTags(
      project.projectFolderPath,
      existingTags.map((t) => t.normalizedName),
    )

    const existingByNorm = new Map(existingTags.map((t) => [t.normalizedName, t]))
    let changed = false

    // 1) Remove caminhos de arquivo que foram apagados do disco
    for (const tag of existingTags) {
      const alive = tag.imagePaths.filter((p) => {
        try {
          return fs.existsSync(p) && fs.statSync(p).isFile()
        } catch {
          return false
        }
      })
      if (alive.length !== tag.imagePaths.length) {
        flowStudioRepository.upsertTag({
          projectId: pid,
          name: tag.name,
          alias: tag.alias,
          imagePaths: alive,
        })
        tag.imagePaths = alive
        changed = true
      }
    }

    // 2) Adiciona automaticamente novas fotos encontradas na pasta para tags conhecidas/existentes
    const discovered: Array<{ name: string; normalizedName: string; imagePaths: string[] }> = []
    for (const [normTag, paths] of foundByTag.entries()) {
      if (dismissedTagSet.has(normTag)) continue
      const eligible = paths.filter((p) => !dismissedPathSet.has(path.resolve(p).toLowerCase()))
      if (eligible.length === 0) continue

      const existing = existingByNorm.get(normTag)
      discovered.push({ name: existing?.name ?? normTag, normalizedName: normTag, imagePaths: eligible })
      if (existing) {
        const currentLower = new Set(existing.imagePaths.map((p) => path.resolve(p).toLowerCase()))
        const toAdd = eligible.filter((p) => !currentLower.has(path.resolve(p).toLowerCase()))
        if (toAdd.length > 0) {
          flowStudioRepository.upsertTag({
            projectId: pid,
            name: existing.name,
            alias: existing.alias,
            imagePaths: [...existing.imagePaths, ...toAdd],
          })
          changed = true
        }
      } else {
        flowStudioRepository.upsertTag({
          projectId: pid,
          name: normTag,
          imagePaths: eligible,
        })
        changed = true
      }
    }

    // Registra também as tags já descobertas antes desta busca. A autorização só é
    // aplicada quando o usuário vinculou explicitamente a pasta para esse fim.
    const catalogChanged = flowImagesRegistry.registerFolderTagReferences(pid, discovered, includeLegacy)
    if (changed) invalidateFlowImagesCache(pid)
    return changed || catalogChanged
  }

  setFolderAutoApproval(projectId: string, enabled: boolean): FlowProjectSnapshot | null {
    flowImagesRegistry.setFolderAutoApproval(projectId, enabled)
    this.syncProjectFolderReferences(projectId, false, enabled)
    if (this.activeProjectId === projectId) this.ensureProjectFolderWatcher(projectId)
    return this.notifySnapshotChanged(projectId)
  }

  /** Marca o documento atual da pasta como ignorado na sessão quando o usuário clica em Limpar. */
  recordManualClearScenes(projectId: string) {
    const doc = this.lastAutoDoc.get(projectId)
    if (doc) {
      this.dismissedDocSig.set(projectId, doc.signature)
    }
    this.lastAutoDoc.delete(projectId)
  }

  /** Detecta e importa automaticamente o documento de prompts Flow (.txt/.md) na pasta raiz do projeto. */
  syncProjectFolderDocument(projectId: string, force = false): boolean {
    const pid = String(projectId ?? '').trim()
    if (!pid) return false
    const project = projectRepository.get(pid)
    if (!project?.projectFolderPath || !folderExists(project.projectFolderPath)) {
      this.lastAutoDoc.delete(pid)
      return false
    }

    if (force) {
      this.dismissedDocSig.delete(pid)
    }

    const doc = findFlowPromptDocumentInFolder(project.projectFolderPath)
    if (!doc) {
      this.lastAutoDoc.delete(pid)
      return false
    }

    if (!force && this.dismissedDocSig.get(pid) === doc.signature) {
      return false
    }

    this.lastAutoDoc.set(pid, {
      fileName: doc.fileName,
      filePath: doc.filePath,
      text: doc.text,
      signature: doc.signature,
    })

    const currentScenes = flowStudioRepository.listScenes(pid)
    const alreadyImportedThisVersion = this.lastImportedDocSig.get(pid) === doc.signature
    if (force || currentScenes.length === 0 || !alreadyImportedThisVersion) {
      flowStudioRepository.replaceScenesFromPrompts(pid, doc.entries)
      this.lastImportedDocSig.set(pid, doc.signature)
      return true
    }
    return false
  }

  /** Sincroniza documento de prompts + referências da pasta do projeto na ordem certa. */
  syncProjectFolderAll(projectId: string, force = false): boolean {
    const docChanged = this.syncProjectFolderDocument(projectId, force)
    const refsChanged = this.syncProjectFolderReferences(projectId, force)
    return docChanged || refsChanged
  }

  syncFolderNow(projectId: string): FlowProjectSnapshot | null {
    this.syncProjectFolderAll(projectId, true)
    this.ensureProjectFolderWatcher(projectId)
    return this.notifySnapshotChanged(projectId)
  }

  /** Observar uma subpasta impede o Windows de mover a pasta do projeto. A observação volta no próximo uso. */
  releaseFolder(folder: string) {
    const root = path.resolve(folder).toLowerCase()
    if (this.watchedFolderKey?.includes(root)) this.stopFolderWatchers()
  }

  private stopFolderWatchers() {
    if (this.watchDebounceTimer) {
      clearTimeout(this.watchDebounceTimer)
      this.watchDebounceTimer = null
    }
    for (const watcher of this.folderWatchers) {
      try {
        watcher.close()
      } catch {
        /* ignore */
      }
    }
    this.folderWatchers = []
    this.watchedFolderKey = null
  }

  private ensureProjectFolderWatcher(projectId: string) {
    const project = projectRepository.get(projectId)
    const folder = project?.projectFolderPath?.trim()
    if (!folder || !folderExists(folder)) {
      this.stopFolderWatchers()
      return
    }
    const dirs = listWatchableReferenceDirs(folder)
    const key = `${projectId}::${dirs.join('|').toLowerCase()}`
    if (this.watchedFolderKey === key && this.folderWatchers.length > 0) return

    this.stopFolderWatchers()
    this.watchedFolderKey = key

    const triggerSync = () => {
      if (this.watchDebounceTimer) clearTimeout(this.watchDebounceTimer)
      this.watchDebounceTimer = setTimeout(() => {
        this.watchDebounceTimer = null
        if (this.activeProjectId !== projectId) return
        this.syncProjectFolderAll(projectId, false)
        // Uma nova subpasta de referências passa a ser observada sem reabrir o projeto.
        this.ensureProjectFolderWatcher(projectId)
        this.notifySnapshotChanged(projectId)
      }, 450)
      this.watchDebounceTimer.unref?.()
    }

    for (const dir of dirs) {
      try {
        const watcher = fs.watch(dir, { persistent: false }, (_eventType, fileName) => {
          const name = String(fileName ?? '').trim().toLowerCase()
          if (name.endsWith('.tmp') || name.endsWith('.crdownload') || name.startsWith('.atlas-')) {
            return
          }
          triggerSync()
        })
        watcher.on('error', () => {
          /* ignora erro se pasta for removida */
        })
        this.folderWatchers.push(watcher)
      } catch {
        /* pasta indisponível para watch */
      }
    }
  }

  updateQueueOptions(input: { concurrency?: number; dispatchDelayMs?: number }): FlowProjectSnapshot | null {
    if (input.concurrency !== undefined) {
      this.concurrency = clampConcurrency(input.concurrency)
      writeMetaSetting(CONCURRENCY_SETTING_KEY, String(this.concurrency))
    }
    if (input.dispatchDelayMs !== undefined) {
      this.dispatchDelayMs = clampDispatchDelayMs(input.dispatchDelayMs)
      writeMetaSetting(DELAY_SETTING_KEY, String(this.dispatchDelayMs))
    }
    const snapshot = this.getActiveSnapshot()
    this.server?.broadcastSnapshot(snapshot)
    if (snapshot) this.emitToRenderer(IPC.flowStudio.snapshotChanged, snapshot)
    return snapshot
  }

  getActiveSnapshot(): FlowProjectSnapshot | null {
    if (!this.activeProjectId) return null
    return this.getProjectSnapshot(this.activeProjectId)
  }

  getProjectSnapshot(projectId: string): FlowProjectSnapshot | null {
    const pid = String(projectId ?? '').trim()
    if (!pid) return null
    const project = projectRepository.get(pid)
    if (!project) return null

    const tags = flowStudioRepository.listTags(pid)
    const scenes = flowStudioRepository.listScenes(pid)
    const diskImages = scanProjectRootNumberedImages(project.projectFolderPath)

    const tagsByNorm = new Map<string, FlowReferenceTag>()
    const tagAliases: Record<string, string> = {}
    for (const tag of tags) {
      tagsByNorm.set(tag.normalizedName, tag)
      if (tag.alias.trim()) {
        tagAliases[tag.normalizedName] = tag.alias.trim()
      }
    }

    const scenePayloads: FlowSceneBridgePayload[] = scenes.map((scene) => {
      const diskPath = diskImages.get(scene.sceneNumber) ?? null
      const outputPath = diskPath ?? (scene.outputPath && fs.existsSync(scene.outputPath) ? scene.outputPath : null)
      const status: FlowSceneStatus =
        outputPath && scene.status === 'pending' ? 'downloaded' : scene.status
      const resolved = resolveSceneReferences({
        tagNames: scene.tagNames,
        extraImagePaths: scene.extraImagePaths,
        tagsByNormalizedName: tagsByNorm,
      })
      return {
        id: scene.id,
        sceneNumber: scene.sceneNumber,
        rawPrompt: scene.prompt,
        cleanPrompt: cleanPromptForFlow(scene.prompt, tagAliases),
        tagNames: scene.tagNames,
        extraImagePaths: scene.extraImagePaths,
        missingTags: resolved.missingTags,
        referenceImagePaths: resolved.referenceImagePaths,
        referenceCacheKey: resolved.referenceCacheKey,
        status,
        errorMessage: scene.errorMessage,
        outputPath,
      }
    })

    return {
      projectId: project.id,
      projectName: project.name,
      channelName: project.channelName ?? null,
      projectFolderPath: project.projectFolderPath,
      folderExists: folderExists(project.projectFolderPath),
      autoApproveFolderReferences: flowImagesRegistry.isFolderAutoApprovalEnabled(pid),
      concurrency: this.concurrency,
      dispatchDelayMs: this.dispatchDelayMs,
      tags,
      scenes: scenePayloads,
      savedSceneNumbers: [...diskImages.keys()].sort((a, b) => a - b),
      sourceDocument: (() => {
        const doc = this.lastAutoDoc.get(pid)
        return doc ? { fileName: doc.fileName, filePath: doc.filePath, text: doc.text } : null
      })(),
      updatedAt: new Date().toISOString(),
    }
  }

  notifySnapshotChanged(projectId: string): FlowProjectSnapshot | null {
    const snapshot = this.getProjectSnapshot(projectId)
    if (projectId === this.activeProjectId) {
      this.server?.broadcastSnapshot(snapshot)
    }
    if (snapshot) {
      this.emitToRenderer(IPC.flowStudio.snapshotChanged, snapshot)
    }
    return snapshot
  }

  sendCommand(command: FlowBridgeCommand): boolean {
    if (command.type === 'START_QUEUE' || command.type === 'RESUME_QUEUE') {
      assertFlowSessionAvailableFor('extension_bridge')
    }
    return this.server?.sendCommand(command) ?? false
  }

  private handleIngest4k(input: {
    projectId: string
    sceneNumber: number
    tempFilePath: string
    mimeType?: string | null
  }): FlowDownloadIngestResult {
    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        ok: false,
        projectId: input.projectId,
        sceneNumber: input.sceneNumber,
        savedPath: null,
        replaced: false,
        error: 'Projeto não encontrado no Atlas.',
      }
    }
    if (!project.projectFolderPath || !folderExists(project.projectFolderPath)) {
      return {
        ok: false,
        projectId: input.projectId,
        sceneNumber: input.sceneNumber,
        savedPath: null,
        replaced: false,
        error: 'Vincule a pasta raiz do projeto antes de baixar as imagens em 4K.',
      }
    }

    try {
      const moved = moveDownloadedFileToProjectRoot({
        tempFilePath: input.tempFilePath,
        projectFolderPath: project.projectFolderPath,
        sceneNumber: input.sceneNumber,
        mimeType: input.mimeType,
      })

      flowStudioRepository.updateScene(project.id, input.sceneNumber, {
        status: 'downloaded',
        errorMessage: null,
        outputPath: moved.savedPath,
      })

      const snapshot = this.notifySnapshotChanged(project.id)
      lipSyncSceneImageWatcher.notifyProjectChanged(project.id)
      logger.info('[flow] Imagem 4K salva na raiz do projeto', {
        projectId: project.id,
        sceneNumber: input.sceneNumber,
        savedPath: moved.savedPath,
        replaced: moved.replaced,
      })

      const result: FlowDownloadIngestResult = {
        ok: true,
        projectId: project.id,
        sceneNumber: input.sceneNumber,
        savedPath: moved.savedPath,
        replaced: moved.replaced,
      }
      this.emitToRenderer(IPC.flowStudio.downloadIngested, result)
      if (snapshot && project.id === this.activeProjectId) {
        this.server?.broadcastSnapshot(snapshot)
      }
      return result
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error('[flow] Falha ao mover imagem 4K para pasta do projeto', {
        projectId: project.id,
        sceneNumber: input.sceneNumber,
        error: message,
      })
      return {
        ok: false,
        projectId: project.id,
        sceneNumber: input.sceneNumber,
        savedPath: null,
        replaced: false,
        error: message,
      }
    }
  }

  private emitToRenderer(channel: string, payload: unknown) {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return
    try {
      win.webContents.send(channel, payload)
    } catch {
      /* janela fechando */
    }
  }
}

export const flowStudioService = new FlowStudioService()

registerFlowSessionProbes({
  getExtensionStatus: () => flowStudioService.getStatus(),
})
