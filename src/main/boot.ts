import { app, ipcMain, type BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { initDatabase } from './db/database'
import { registerIpcHandlers } from './ipc/handlers'
import { getSharedAiModelsHub } from './ipc/aiModelsHandlers'
import { registerMusicInboxHandlers } from './ipc/musicInboxHandlers'
import { CodexService } from './services/codex/CodexService'
import { CodexRuntimeManager } from './services/codex/CodexRuntimeManager'
import { AntigravityService } from './services/antigravity/AntigravityService'
import { ClaudeService } from './services/claude/ClaudeService'
import { createAtlasActionRegistry } from './services/actions/registerAtlasActions'
import { ChatService } from './services/chat/ChatService'
import { createAgentModelCatalog } from './services/agents/createAgentModelCatalog'
import { getDatabasePath, getWorkspaceRoot } from './paths'
import { settingsRepository } from './repositories/settingsRepository'
import { registerAtlasMediaProtocol } from './services/media/atlasMediaProtocol'
import { flowStudioService } from './services/flow'
import { flowVideoQueueService } from './services/flow/video/FlowVideoQueueService'
import { sweepDeletedProjectPreviews } from './services/production/projectRemoval'
import { startEditorAtlasFlowReconciliation } from './services/editor/EditorAtlasFlowService'
import { IPC } from '../shared/types'
import { startElectronInProcessCentralBroker } from './services/aiStudio/mcp/atlasCentralBroker'
import { defaultAiStudioAsyncJobManager } from './services/aiStudio/AiStudioAsyncJobManager'
import { defaultComfyLipsyncService } from './services/aiStudio/ComfyLipsyncExecutionService'
import { getLipSyncQcQueue } from './services/lipsyncQc'
import { silentProcessManager } from './services/process/SilentProcessManager'
import { defaultMultiProjectCreativeScheduler } from './services/creativeRuntime/MultiProjectCreativeScheduler'
import { defaultCinematicExpansionOrchestrator } from './services/creativeEngine/CinematicExpansionOrchestrator'
import { defaultOpenCreativeEngineOrchestrator } from './services/creativeEngine/OpenCreativeEngineOrchestrator'
import { resolveAtlasInstanceIsolation } from './services/flow/flowInstanceIsolation'
import { cleanupStaleEditorMcpConfigFiles } from './services/editor/editorMcpSession'
import { cleanupStaleAiStudioRouterSessionDirs } from './services/aiStudio/AiStudioStructuredAiRouter'
import {
  installIpcLatencyProbe,
  startEventLoopStallMonitor,
} from './services/diagnostics/mainThreadResponsiveness'

let mainWindow: BrowserWindow | null = null
let codexService: CodexService | null = null
let runtimeManager: CodexRuntimeManager | null = null
let antigravityService: AntigravityService | null = null
let claudeService: ClaudeService | null = null

export function getClaudeService(): ClaudeService | null {
  return claudeService
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

export function setMainWindow(window: BrowserWindow | null) {
  mainWindow = window
}

export function getCodexService(): CodexService | null {
  return codexService
}

export function getRuntimeManager(): CodexRuntimeManager | null {
  return runtimeManager
}

function migratePackagedPaths(workspaceRoot: string) {
  if (!app.isPackaged) return
  const settings = settingsRepository.get()
  const patch: Partial<import('../shared/types').AppSettings> = {}
  const projects = path.join(workspaceRoot, 'projects')

  if (settings.workspacePath !== workspaceRoot) {
    patch.workspacePath = workspaceRoot
  }

  const scripts = settings.scriptsPath?.trim() || ''
  const scriptsMissing = !scripts || !fs.existsSync(scripts)
  const scriptsInsideInstallOrDev =
    /[\\/]Program Files[\\/]/i.test(scripts) ||
    /[\\/]resources[\\/]workspace[\\/]/i.test(scripts) ||
    /altas Studio[\\/]workspace/i.test(scripts)

  if (scriptsMissing || scriptsInsideInstallOrDev) {
    patch.scriptsPath = projects
  }

  if (Object.keys(patch).length > 0) {
    settingsRepository.update(patch)
  }
}

type BootAtlasResult = {
  workspaceRoot: string
  codexService: CodexService
  runtimeManager: CodexRuntimeManager
  antigravityService: AntigravityService
  claudeService: ClaudeService
}

let bootPromise: Promise<BootAtlasResult> | null = null

export async function bootAtlasApp(): Promise<BootAtlasResult> {
  if (bootPromise) return bootPromise
  bootPromise = runBootAtlasApp().catch((error) => {
    bootPromise = null
    throw error
  })
  return bootPromise
}

async function runBootAtlasApp(): Promise<BootAtlasResult> {
  const workspaceRoot = getWorkspaceRoot()
  // Mede bloqueios da thread principal (handlers IPC lentos e pausas do event loop) no log diário.
  installIpcLatencyProbe(ipcMain)
  startEventLoopStallMonitor()
  try {
    cleanupStaleEditorMcpConfigFiles()
  } catch {
    /* limpeza best-effort de arquivos efêmeros MCP antigos */
  }
  try {
    cleanupStaleAiStudioRouterSessionDirs()
  } catch {
    /* limpeza best-effort de diretórios efêmeros antigos do roteador de IA */
  }
  silentProcessManager.inspectStaleLocksOnStartup([`${getDatabasePath()}.owner.lock`])
  await initDatabase(workspaceRoot)
  silentProcessManager.attachWindow(
    getMainWindow,
    () => Boolean(settingsRepository.get().developerDiagnosticsMode),
  )
  if (process.env.ATLAS_DISABLE_INPROCESS_BROKER !== '1') {
    await startElectronInProcessCentralBroker()
  }
  registerAtlasMediaProtocol()
  migratePackagedPaths(workspaceRoot)

  runtimeManager = new CodexRuntimeManager({
    getWindow: getMainWindow,
  })

  codexService = new CodexService({
    workspaceRoot,
    getWindow: getMainWindow,
    runtimeManager,
  })

  antigravityService = new AntigravityService({
    getWindow: getMainWindow,
  })

  claudeService = new ClaudeService({
    getWindow: getMainWindow,
  })

  const actionRegistry = createAtlasActionRegistry({
    getMainWindow,
    codexService,
  })
  const chatService = new ChatService({
    registry: actionRegistry,
    codexService,
    runtimeManager,
    antigravityService,
    claudeService,
    aiModelsHub: getSharedAiModelsHub(),
    getMainWindow,
  })

  const agentModelCatalog = createAgentModelCatalog({
    runtimeManager,
    antigravityService,
    claudeService,
  })

  registerMusicInboxHandlers(getMainWindow)
  registerIpcHandlers({
    codexService,
    runtimeManager,
    antigravityService,
    claudeService,
    chatService,
    agentModelCatalog,
    getMainWindow,
  })

  void flowStudioService.start({ getWindow: getMainWindow }).catch(() => undefined)
  flowVideoQueueService.attachWindow(getMainWindow)
  if (process.env.VITEST !== 'true') {
    // Antes da primeira tela e da fila do Flow, para o projeto excluído não reaparecer. A Lixeira lenta não segura a abertura.
    await Promise.race([
      sweepDeletedProjectPreviews().catch(() => 0),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ])
  }
  void flowVideoQueueService.reconcileOnBoot().catch(() => undefined)
  flowVideoQueueService.autoStartFlowPilotOnBoot()
  void defaultAiStudioAsyncJobManager.recoverInterruptedJobsOnBoot().catch(() => undefined)
  try {
    defaultMultiProjectCreativeScheduler.recoverInterruptedOnBoot()
  } catch {
    /* recuperação opcional do Creative Runtime */
  }
  const bootIsolation = resolveAtlasInstanceIsolation(process.env, {
    userDataPath: path.dirname(getDatabasePath()),
    isPackaged: app.isPackaged,
  })
  const forbidPaidTools =
    process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1' ||
    process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === 'true'

  if (process.env.VITEST !== 'true') {
    startEditorAtlasFlowReconciliation((projectId, sceneNumber) => {
      const win = getMainWindow()
      if (win && !win.isDestroyed()) win.webContents.send(IPC.editor.projectChanged, {
        projectId, reason: 'progressive-sync', sceneNumber, message: 'Mídia do Atlas Flow sincronizada com o Editor.'
      })
    }, bootIsolation.allowBootQueueAutoRestore)
  }
  if (process.env.VITEST !== 'true' && bootIsolation.allowBootQueueAutoRestore) {
    try {
      defaultCinematicExpansionOrchestrator.recoverActiveSessionsOnBoot()
      defaultOpenCreativeEngineOrchestrator.recoverActiveDirectorSessionsOnBoot()
    } catch {
      /* recuperação opcional de sessões de expansão cinematográfica e direção autônoma */
    }
  }
  // Pods temporários registrados e ainda abertos são órfãos de uma execução anterior deste perfil.
  // Instâncias isoladas/clones de teste ou com FORBID_ALL_PAID_TOOLS=1 nunca mutam Pods remotos na RunPod.
  if (bootIsolation.mode !== 'isolated_test' && !forbidPaidTools) {
    void defaultComfyLipsyncService.recoverOrphanTemporaryPods('boot').catch(() => undefined)
  }
  // Atlas LipSync QC: retoma avaliações locais pendentes (fila persistida; CPU, prioridade baixa).
  setTimeout(() => {
    try {
      getLipSyncQcQueue().resume()
    } catch {
      /* avaliador opcional */
    }
  }, 30_000).unref()
  // Reconciliação periódica: Pods temporários com prazo de vida vencido e sem lote ativo neste processo.
  if (bootIsolation.mode !== 'isolated_test' && !forbidPaidTools) {
    setInterval(() => {
      void defaultComfyLipsyncService.recoverOrphanTemporaryPods('expired').catch(() => undefined)
    }, 10 * 60_000).unref()
  }

  void runtimeManager
    .initialize()
    .then((status) => {
      console.log('[atlas] codex status:', status.authState, '-', status.message)
      void agentModelCatalog.refresh('codex').catch(() => undefined)
    })
    .catch(() => undefined)

  void antigravityService
    .initialize()
    .then((status) => {
      console.log('[atlas] antigravity status:', status.authState, '-', status.message)
      void agentModelCatalog.refresh('antigravity').catch(() => undefined)
    })
    .catch(() => undefined)

  void claudeService
    .healthCheck({ probeApiModels: false })
    .then((status) => {
      console.log(
        '[atlas] claude status:',
        status.authState,
        `(${status.activeModality}, v${status.cliVersion ?? '-'})`,
      )
      void agentModelCatalog.refresh('claude').catch(() => undefined)
    })
    .catch((err) => {
      console.error(
        '[atlas] claude boot healthCheck failed:',
        err instanceof Error ? err.message : String(err),
      )
    })

  return {
    workspaceRoot,
    codexService,
    runtimeManager,
    antigravityService,
    claudeService,
  }
}
