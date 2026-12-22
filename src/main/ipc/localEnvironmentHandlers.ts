import { ipcMain, type BrowserWindow } from 'electron'
import { IPC } from '../../shared/types'
import type { LocalEnvironmentInstallOptions } from '../../shared/localEnvironment'
import { localEnvironmentService } from '../services/runtime/LocalEnvironmentService'

let registered = false
let unsubscribeProgress: (() => void) | null = null

export function registerLocalEnvironmentHandlers(getMainWindow: () => BrowserWindow | null): void {
  if (registered) return
  registered = true

  unsubscribeProgress?.()
  unsubscribeProgress = localEnvironmentService.onProgress((progress) => {
    const win = getMainWindow()
    if (!win || win.isDestroyed()) return
    try {
      win.webContents.send(IPC.localEnv.progress, progress)
    } catch {
      /* janela fechando */
    }
  })

  ipcMain.handle(IPC.localEnv.getStatus, async (_e, opts?: { forceRefresh?: boolean }) => {
    return localEnvironmentService.getStatus({ forceRefresh: Boolean(opts?.forceRefresh) })
  })

  ipcMain.handle(IPC.localEnv.installAudio, async (_e, options?: LocalEnvironmentInstallOptions) => {
    const clean: LocalEnvironmentInstallOptions = {
      whisperModel: options?.whisperModel === 'medium' ? 'medium' : 'small',
      preferGpu: Boolean(options?.preferGpu),
      includeDemucs: options?.includeDemucs !== false,
      repair: Boolean(options?.repair),
    }
    return localEnvironmentService.installAudioRuntime(clean)
  })

  ipcMain.handle(IPC.localEnv.cancelInstall, () => {
    return localEnvironmentService.cancelInstall()
  })
}
