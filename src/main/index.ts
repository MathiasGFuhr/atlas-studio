import { app, BrowserWindow, dialog, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'

import { startAppUpdateService, stopAutoCheckTimers } from './services/updates/AppUpdateService'
import { getMainDir } from './paths'
import {
  bootAtlasApp,
  getCodexService,
  getMainWindow,
  getRuntimeManager,
  setMainWindow,
} from './boot'
import { flushDatabasePersist } from './db/database'
import { describeBuild, getBuildInfo, verifyBundleFreshness } from './buildIdentity'
import { resolveAtlasRuntimeEnvironment } from '../shared/runtimeEnvironment'
import { ATLAS_DEV_APP_ID, ATLAS_DEV_APP_NAME, isAtlasDevVersion } from '../shared/devUpdateChannel'
import { resolveInstalledDevProfile } from './services/updates/devProfile'
import { stopElectronInProcessCentralBroker } from './services/aiStudio/mcp/atlasCentralBroker'
import { checkpointEditorDirectorSessionsOnShutdown } from './ipc/editorHandlers'
import { killActiveFfmpegProcesses } from './services/audio/ffmpeg'
import { killActiveTranscribeProcesses } from './services/shorts/transcribeLocal'
import { killActiveVoiceTranscriptionWorkers } from './services/audio/VoiceTranscriptionService'
import { killActiveVoiceSpeechWorker } from './services/audio/VoiceSpeechService'
import { silentProcessManager } from './services/process/SilentProcessManager'
import { teamChatService } from './services/teamChat/teamChatService'
import { automaticBackupService } from './db/automaticBackup'
import { comfyQueueService, manualPodCleanup, remapActiveComfyOutputDirs } from './services/comfy'
import { flowStudioService } from './services/flow'
import { flowVideoQueueService } from './services/flow/video/FlowVideoQueueService'
import {
  registerAtlasMediaScheme,
} from './services/media/atlasMediaProtocol'
import { logIpcLatencyReport } from './services/diagnostics/mainThreadResponsiveness'
import { layoutZoomFactor } from '../shared/layoutScale'
import {
  APP_BACKGROUND,
  MAIN_WINDOW_HEIGHT,
  MAIN_WINDOW_WIDTH,
  showMaximized,
  SplashController,
  isSplashEnabled,
} from './splash'

let splashController: SplashController | null = null

registerAtlasMediaScheme()

// Nome exibido + pasta userData correta no Windows (não o slug npm).
const packagedDev = app.isPackaged && isAtlasDevVersion(app.getVersion())
if (app.isPackaged) {
  app.setName(packagedDev ? ATLAS_DEV_APP_NAME : 'Atlas Studio')
}
if (packagedDev) process.env.ATLAS_INSTALLED_DEV_CHANNEL = '1'
else delete process.env.ATLAS_INSTALLED_DEV_CHANNEL
if (packagedDev) {
  // Mesmo perfil do launcher histórico, mas com identidade de instalação e atualização próprias.
  process.env.ATLAS_USER_DATA_DIR = resolveInstalledDevProfile({
    appData: app.getPath('appData'), platform: process.platform, env: process.env,
    exists: fs.existsSync, realpath: fs.realpathSync,
  })
  process.env.ATLAS_PROFILE = 'dev-pilot'
}

// Execuções NÃO empacotadas (npm run dev, electron . sem launcher) nunca abrem o perfil de produção por acidente:
// sem ATLAS_USER_DATA_DIR e sem ATLAS_PROFILE=production explícito, usam um perfil de desenvolvimento isolado.
if (!app.isPackaged && !process.env.ATLAS_USER_DATA_DIR?.trim() && process.env.ATLAS_PROFILE !== 'production') {
  process.env.ATLAS_USER_DATA_DIR = path.join(app.getPath('appData'), 'Atlas Studio Dev')
}

// Isolamento completo de userData (SQLite + cache Chromium + lock de instância única por perfil)
// quando ATLAS_USER_DATA_DIR é informado. Deve rodar ANTES de requestSingleInstanceLock().
if (process.env.ATLAS_USER_DATA_DIR?.trim()) {
  const isolatedUserData = path.resolve(process.env.ATLAS_USER_DATA_DIR.trim())
  fs.mkdirSync(isolatedUserData, { recursive: true })
  app.setPath('userData', isolatedUserData)
}

if (process.platform === 'win32') {
  app.setAppUserModelId(packagedDev ? ATLAS_DEV_APP_ID : 'com.atlasstudio.app')
}

function focusExistingMainWindow() {
  const win = getMainWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) {
    win.restore()
  }
  if (!win.isVisible()) {
    win.show()
  }
  if (process.platform === 'win32') {
    const wasOnTop = win.isAlwaysOnTop()
    win.setAlwaysOnTop(true)
    win.focus()
    if (!wasOnTop) {
      win.setAlwaysOnTop(false)
    }
  } else {
    win.focus()
  }
}

// Trava nativa de instância única escopada ao userData ativo:
// - Mesmo perfil (ex.: Beta + Beta ou Produção + Produção): restaura e foca a janela existente
//   sem abrir segundo escritor SQLite nem disparar UNCOORDINATED_SECOND_DB_WRITER_BLOCKED.
// - Perfis distintos (Beta isolado vs. Produção): locks independentes, preservação integral do isolamento.
const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  console.log('[atlas] instância já aberta neste perfil — encaminhando foco para a janela existente.')
  app.quit()
} else {
  app.on('second-instance', () => {
    console.log('[atlas] segunda tentativa no mesmo perfil — restaurando janela existente em primeiro plano.')
    focusExistingMainWindow()
  })
}

function resolveAppIcon(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath ?? '', 'icon.ico'),
    path.join(getMainDir(), '../build/icon.ico'),
    path.join(process.cwd(), 'build', 'icon.ico'),
  ]
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate
  }
  return undefined
}

function createWindow() {
  const preloadPath = resolvePreloadPath()
  console.log('[atlas] preload:', preloadPath)

  const runtimeEnv = resolveAtlasRuntimeEnvironment(process.env, app.isPackaged, app.getVersion())
  const resolvedWindowTitle = `${runtimeEnv.windowTitlePrefix}${
    getBuildInfo()?.commitShort ? ` · build ${getBuildInfo()!.commitShort}${getBuildInfo()!.dirty ? '+' : ''}` : ''
  }`
  const mainWindow = new BrowserWindow({
    width: MAIN_WINDOW_WIDTH,
    height: MAIN_WINDOW_HEIGHT,
    minWidth: 1280,
    minHeight: 720,
    backgroundColor: APP_BACKGROUND,
    // Windows: conserva os botões e gestos nativos, mas usa a moldura do Atlas.
    // As outras plataformas mantêm a decoração de janela existente.
    ...(process.platform === 'win32' ? {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { color: '#0f0d0d', symbolColor: '#faf6f4', height: 30 },
      autoHideMenuBar: true,
    } : {}),
    title: resolvedWindowTitle,
    icon: resolveAppIcon(),
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  // Não deixar o menu padrão claro reaparecer com Alt; atalhos de janela
  // (Alt+F4, arraste, maximizar/restaurar) continuam a cargo do Windows.
  if (process.platform === 'win32') mainWindow.removeMenu()
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault()
    if (!mainWindow.isDestroyed()) {
      mainWindow.setTitle(resolvedWindowTitle)
    }
  })
  setMainWindow(mainWindow)

  splashController?.attachMain(mainWindow)

  let revealTimer: ReturnType<typeof setTimeout> | null = null
  let revealed = false
  const revealMainWindow = () => {
    if (revealed || mainWindow.isDestroyed()) return
    revealed = true
    if (revealTimer) {
      clearTimeout(revealTimer)
      revealTimer = null
    }
    if (splashController?.isActive) {
      splashController.notifyMainReady()
      return
    }
    showMaximized(mainWindow)
  }

  mainWindow.once('ready-to-show', revealMainWindow)
  mainWindow.webContents.once('did-finish-load', revealMainWindow)
  mainWindow.webContents.on('did-fail-load', (_event, code, description, validatedURL) => {
    console.error('[atlas] renderer did-fail-load', { code, description, validatedURL })
  })
  mainWindow.webContents.on('console-message', (event, level, message) => {
    const payload = typeof event === 'object' && event && 'message' in event
      ? (event as { level?: string | number; message?: string })
      : null
    const text = String(payload?.message ?? message ?? '')
    const severity = String(payload?.level ?? level ?? '')
    if (!text) return
    const isError = severity === 'error' || severity === 'warning' || Number(severity) >= 2
    if (!isError) return
    console.error('[atlas] renderer console', { level: severity, message: text })
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(parsed.href).catch(() => undefined)
      }
    } catch {
      /* ignora URL inválida */
    }
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devServerUrl = process.env.VITE_DEV_SERVER_URL
    const allowedOrigin = devServerUrl ? new URL(devServerUrl).origin : null
    try {
      const parsed = new URL(targetUrl)
      if (parsed.protocol === 'file:') return
      if (allowedOrigin && parsed.origin === allowedOrigin) return
    } catch {
      /* bloqueia URL inválida */
    }
    event.preventDefault()
  })
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[atlas] renderer process gone', details)
  })

  // Permite microfone (áudio) apenas para a própria origem do Atlas Studio (file:// ou dev server local).
  const isTrustedRendererOrigin = (origin: string | undefined): boolean => {
    if (!origin || origin === 'null') return true
    const devServerUrl = process.env.VITE_DEV_SERVER_URL
    const allowedDevOrigin = devServerUrl ? (() => { try { return new URL(devServerUrl).origin } catch { return null } })() : null
    try {
      const parsed = new URL(origin)
      if (parsed.protocol === 'file:') return true
      if (allowedDevOrigin && parsed.origin === allowedDevOrigin) return true
      if (!app.isPackaged && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) return true
    } catch {
      return false
    }
    return false
  }
  const ALLOWED_APP_PERMISSIONS = new Set([
    'media',
    'clipboard-read',
    'clipboard-sanitized-write',
    'fullscreen',
    'notifications',
  ])
  mainWindow.webContents.session.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    if (!ALLOWED_APP_PERMISSIONS.has(permission)) return false
    if (!isTrustedRendererOrigin(requestingOrigin)) return false
    if (permission === 'media') {
      const mediaType = (details as { mediaType?: string } | undefined)?.mediaType
      return !mediaType || mediaType === 'audio'
    }
    return true
  })
  mainWindow.webContents.session.setPermissionRequestHandler((wc, permission, callback, details) => {
    const origin = details?.requestingUrl || wc.getURL()
    if (!ALLOWED_APP_PERMISSIONS.has(permission) || !isTrustedRendererOrigin(origin)) {
      callback(false)
      return
    }
    if (permission === 'media') {
      const mediaTypes = (details as { mediaTypes?: string[] } | undefined)?.mediaTypes
      callback(!mediaTypes || mediaTypes.length === 0 || mediaTypes.every((t) => t === 'audio'))
      return
    }
    callback(true)
  })

  // Escala do layout em telas grandes com escala baixa do Windows (Visual Renaissance R1; ver shared/layoutScale.ts).
  // Só muda o zoom quando a largura cruza uma faixa, para não brigar com cada evento de resize.
  let layoutZoomTimer: ReturnType<typeof setTimeout> | null = null
  const applyLayoutZoom = () => {
    if (mainWindow.isDestroyed()) return
    const [contentWidth] = mainWindow.getContentSize()
    const factor = layoutZoomFactor(contentWidth)
    if (Math.abs(mainWindow.webContents.getZoomFactor() - factor) > 0.001) {
      mainWindow.webContents.setZoomFactor(factor)
    }
  }
  mainWindow.webContents.on('did-finish-load', applyLayoutZoom)
  mainWindow.on('maximize', applyLayoutZoom)
  mainWindow.on('resize', () => {
    if (layoutZoomTimer) clearTimeout(layoutZoomTimer)
    layoutZoomTimer = setTimeout(applyLayoutZoom, 150)
  })

  // Em desenvolvimento, falhas do serviço de rede do Chromium podem impedir
  // o ready-to-show mesmo com o renderer carregado. Nunca deixe a janela oculta.
  if (process.env.VITE_DEV_SERVER_URL) {
    revealTimer = setTimeout(revealMainWindow, 3000)
  }

  if (process.env.VITE_DEV_SERVER_URL) {
    // vite-plugin-electron + base './' pode gerar "http://localhost:5173./"
    // Vite está em host 127.0.0.1; localhost pode ir para ::1 e a janela fica preta.
    const raw = process.env.VITE_DEV_SERVER_URL
    const devUrl = raw
      .replace(/\.\/?$/, '/')
      .replace(/^http:\/\/localhost(?=:\d+)/i, 'http://127.0.0.1')
      .replace(/^http:\/\/\[::1\](?=:\d+)/i, 'http://127.0.0.1')
    console.log('[atlas] loading renderer', { raw, devUrl })
    void mainWindow.loadURL(devUrl).then(
      () => console.log('[atlas] renderer loadURL ok', devUrl),
      (error) => console.error('[atlas] renderer loadURL failed', error),
    )
  } else {
    void mainWindow.loadFile(path.join(getMainDir(), '../dist/index.html'))
  }

  mainWindow.on('closed', () => {
    if (revealTimer) clearTimeout(revealTimer)
    if (layoutZoomTimer) clearTimeout(layoutZoomTimer)
    setMainWindow(null)
  })
}

function resolvePreloadPath(): string {
  const candidates = [
    path.join(getMainDir(), 'preload.cjs'),
    path.join(getMainDir(), 'preload.js'),
    path.join(process.cwd(), 'dist-electron', 'preload.cjs'),
    path.join(process.cwd(), 'dist-electron', 'preload.js'),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return candidates[0]
}

if (hasSingleInstanceLock) {
  app.whenReady().then(async () => {
    try {
      if (isSplashEnabled()) {
        splashController = new SplashController()
        if (!splashController.start(resolveAppIcon())) {
          splashController = null
        }
      }

      const freshness = await verifyBundleFreshness()
      console.log('[atlas] build:', describeBuild(), freshness.ok ? '' : `(DESATUALIZADO: ${freshness.reason})`)
      if (!freshness.ok) {
        splashController?.dispose()
        splashController = null
        dialog.showErrorBox('Atlas Studio — build desatualizado', freshness.message)
        app.exit(2)
        return
      }

      const { codexService } = await bootAtlasApp()

      if (process.env.ATLAS_STATUS_CHECK === '1') {
        try {
          const status = await codexService.connect()
          console.log('[atlas-status]', JSON.stringify(status))
          app.exit(status.connected ? 0 : 1)
        } catch (error) {
          console.error('[atlas-status] failed', error)
          app.exit(1)
        }
        return
      }

      createWindow()
      startAppUpdateService({ getWindow: getMainWindow })
      remapActiveComfyOutputDirs()
      comfyQueueService.resumeOnBoot()
      manualPodCleanup.start()
      automaticBackupService.start()

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
      })
    } catch (error) {
      console.error('[atlas] falha ao preparar o workspace', error)
      splashController?.dispose()
      splashController = null
      const message = error instanceof Error ? error.message : String(error)
      dialog.showErrorBox('Atlas Studio', `Não foi possível preparar o workspace.\n\n${message}`)
      app.exit(1)
    }
  })
}

let shutdownTriggered = false

app.on('window-all-closed', () => {
  if (!hasSingleInstanceLock) return
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  if (!hasSingleInstanceLock || shutdownTriggered) return
  shutdownTriggered = true
  stopAutoCheckTimers()
  try {
    checkpointEditorDirectorSessionsOnShutdown()
  } catch (error) {
    console.error('[atlas] falha ao gravar checkpoint das sessões do Editor IA ao sair', error)
  }
  void stopElectronInProcessCentralBroker().catch(() => undefined)
  try {
    logIpcLatencyReport('before-quit')
  } catch {
    /* diagnóstico opcional */
  }
  try {
    flushDatabasePersist()
  } catch (error) {
    console.error('[atlas] falha ao gravar o banco ao sair', error)
  }
  splashController?.dispose()
  splashController = null
  teamChatService.stop()
  manualPodCleanup.stop()
  automaticBackupService.stop()
  comfyQueueService.stop()
  flowStudioService.stop()
  flowVideoQueueService.stop()
  killActiveFfmpegProcesses()
  killActiveTranscribeProcesses()
  killActiveVoiceTranscriptionWorkers()
  killActiveVoiceSpeechWorker()
  void getCodexService()?.disconnect()
  void getRuntimeManager()?.shutdown()
  silentProcessManager.shutdownAll()
})
