import path from 'node:path'
import { ipcMain, shell, type BrowserWindow } from 'electron'
import { IPC } from '../../shared/types'
import { getUserDataPath } from '../paths'
import { editorRepository } from '../repositories/editorRepository'
import { musicRepository } from '../repositories/musicRepository'
import { logger } from '../services/logging/logger'
import { hasFinalExport } from '../services/musicInbox/exportedVideo'
import { createMusicInbox } from '../services/musicInbox/musicInboxService'
import { removeProjectEverywhere } from '../services/production/projectRemoval'
import { flowStudioService } from '../services/flow'
import { isDeliveringInto } from '../services/storage/editorExportStorage'
import { listActiveGeneration } from '../services/videos/projectActiveGeneration'

const SCAN_INTERVAL_MS = 8000
/** Dados do Atlas que guardam caminhos completos fora do banco. */
const JSON_FOLDERS = ['atlas-preview', 'atlas-shows', 'live-director', 'release-packages', 'flow-music', 'project-materials', 'compilations', 'shorts', 'editor', 'editor-staged-edits', 'editor-conversations', 'ai-studio-projects', 'projects']

const inbox = createMusicInbox({
  importTrack: (filePath, projectId, channelId) => musicRepository.importFromFile(filePath, projectId, channelId),
  isExported: (projectId) =>
    hasFinalExport(projectId, {
      previewRoot: path.join(getUserDataPath(), 'atlas-preview'),
      listEditorProjects: () => editorRepository.listProjects(),
    }),
  removeProject: async (projectId) => {
    await removeProjectEverywhere(projectId)
  },
  isFolderBusy: (projectId, folder) => {
    if (isDeliveringInto(folder) || listActiveGeneration(projectId).length > 0) return true
    flowStudioService.releaseFolder(folder)
    return false
  },
  jsonRoots: () => JSON_FOLDERS.map((name) => path.join(getUserDataPath(), name)),
})

export function registerMusicInboxHandlers(getMainWindow: () => BrowserWindow | null): void {
  const notify = () => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) win.webContents.send(IPC.musicInbox.changed)
  }
  let lastErrors = ''
  const scan = async () => {
    const { changed } = await inbox.scan()
    const errors = inbox.snapshot().errors.join('\n')
    if (changed || errors !== lastErrors) {
      lastErrors = errors
      notify()
    }
  }
  const scanInBackground = () => {
    void scan().catch((error) => logger.warn('music_inbox.scan_failed', { error: String(error) }))
  }

  // Responde na hora: importar músicas novas leva alguns segundos e a tela é avisada quando terminar.
  ipcMain.handle(IPC.musicInbox.snapshot, () => {
    scanInBackground()
    return inbox.snapshot()
  })
  ipcMain.handle(IPC.musicInbox.markDone, (_e, id: string) => {
    inbox.markDone(String(id))
    notify()
    return inbox.snapshot()
  })
  ipcMain.handle(IPC.musicInbox.dismiss, async (_e, id: string) => {
    await inbox.dismiss(String(id))
    notify()
    return inbox.snapshot()
  })
  ipcMain.handle(IPC.musicInbox.openFolder, async (_e, channelId: string) => {
    await scan()
    const folder = inbox.snapshot().folders.find((f) => f.channelId === channelId)?.inboxPath
    if (!folder) return false
    return (await shell.openPath(folder)) === ''
  })

  // A suíte e o smoke não mexem em pastas reais.
  if (process.env.VITEST === 'true') return
  setTimeout(scanInBackground, 5000).unref?.()
  setInterval(scanInBackground, SCAN_INTERVAL_MS).unref?.()
}
