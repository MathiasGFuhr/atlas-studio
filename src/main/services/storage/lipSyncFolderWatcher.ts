import fs from 'node:fs'
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import {
  LIPSYNC_IMAGE_EXTENSIONS,
  matchNumberedImages,
  type LipSyncSceneImagesSnapshot,
} from '../../../shared/lipSyncRefs'
import { IPC } from '../../../shared/types'
import { lipSyncRefRepository } from '../../repositories/lipSyncRefRepository'
import { projectRepository } from '../../repositories/projectRepository'

const WATCH_DEBOUNCE_MS = 100
const EMPTY_FILE_RETRY_MS = 350

export interface FolderSceneImageScanResult {
  sceneNumbers: number[]
  hasEmptyCandidate: boolean
}

/**
 * Varredura ultrarrápida (somente `readdirSync` + `statSync`, zero ffprobe) das imagens numeradas
 * já presentes na raiz da pasta vinculada do projeto (`1.png`, `01.jpg`, `Trecho 1.webp`, etc.).
 * Ignora arquivos com 0 bytes (download ainda em gravação) e sinaliza `hasEmptyCandidate` para retry breve.
 */
export function scanFolderReadyImageSceneNumbers(
  folder: string | null | undefined,
): FolderSceneImageScanResult {
  const trimmed = String(folder ?? '').trim()
  if (!trimmed) return { sceneNumbers: [], hasEmptyCandidate: false }
  const root = path.resolve(trimmed)
  try {
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      return { sceneNumbers: [], hasEmptyCandidate: false }
    }
    const entries = fs.readdirSync(root, { withFileTypes: true })
    const nonEmptyImageFiles: Array<{ fileName: string; path: string }> = []
    let hasEmptyCandidate = false

    for (const entry of entries) {
      if (!entry.isFile()) continue
      const ext = path.extname(entry.name).toLowerCase()
      if (!LIPSYNC_IMAGE_EXTENSIONS.includes(ext)) continue
      const fullPath = path.join(root, entry.name)
      try {
        const stat = fs.statSync(fullPath)
        if (stat.size > 0) {
          nonEmptyImageFiles.push({ fileName: entry.name, path: fullPath })
        } else {
          hasEmptyCandidate = true
        }
      } catch {
        hasEmptyCandidate = true
      }
    }

    const matched = matchNumberedImages(nonEmptyImageFiles)
    const sceneNumbers = matched.matches.map((m) => m.number).sort((a, b) => a - b)
    return { sceneNumbers, hasEmptyCandidate }
  } catch {
    return { sceneNumbers: [], hasEmptyCandidate: false }
  }
}

export interface LipSyncSceneImageWatcherDeps {
  getProjectFolder: (projectId: string) => string | null
  listActiveScenes: (projectId: string) => Array<{ imagePath: string }>
  emit?: (payload: LipSyncSceneImagesSnapshot) => void
  debounceMs?: number
  emptyRetryMs?: number
}

function snapshotSignature(snapshot: LipSyncSceneImagesSnapshot): string {
  const dbSig = snapshot.lipsyncScenes.map((s) => (s.imagePath.trim() ? '1' : '0')).join('')
  return `${snapshot.projectId}|${dbSig}|${snapshot.folderSceneNumbers.join(',')}`
}

export function buildLipSyncSceneImagesSnapshot(
  projectId: string,
  deps: Pick<LipSyncSceneImageWatcherDeps, 'getProjectFolder' | 'listActiveScenes'>,
): { snapshot: LipSyncSceneImagesSnapshot; hasEmptyCandidate: boolean } {
  const cleanId = projectId.trim()
  if (!cleanId) {
    return {
      snapshot: {
        projectId: '',
        lipsyncScenes: [],
        folderSceneNumbers: [],
        readySceneNumbers: [],
      },
      hasEmptyCandidate: false,
    }
  }
  const lipsyncScenes = deps.listActiveScenes(cleanId)
  const folder = deps.getProjectFolder(cleanId)
  const scan = scanFolderReadyImageSceneNumbers(folder)
  const ready = new Set<number>(scan.sceneNumbers)
  for (let i = 0; i < lipsyncScenes.length; i += 1) {
    if (lipsyncScenes[i]?.imagePath?.trim()) ready.add(i + 1)
  }
  const readySceneNumbers = Array.from(ready).sort((a, b) => a - b)
  return {
    snapshot: {
      projectId: cleanId,
      lipsyncScenes,
      folderSceneNumbers: scan.sceneNumbers,
      readySceneNumbers,
    },
    hasEmptyCandidate: scan.hasEmptyCandidate,
  }
}

/**
 * Monitora em tempo real a pasta vinculada do projeto selecionado na aba Prompts Flow
 * (via `fs.watch` nativo do SO) e reage também a qualquer mutação no banco `lipsync_refs`,
 * enviando atualizações instantâneas para o renderer sem polling lento nem troca de aba.
 */
export class LipSyncSceneImageWatcher {
  private getWindow: () => BrowserWindow | null = () => null
  private watchedProjectId: string | null = null
  private watchedFolderPath: string | null = null
  private watcher: fs.FSWatcher | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private lastSignature: string | null = null
  private readonly deps: LipSyncSceneImageWatcherDeps

  constructor(deps?: Partial<LipSyncSceneImageWatcherDeps>) {
    this.deps = {
      getProjectFolder:
        deps?.getProjectFolder ??
        ((projectId) => {
          try {
            return projectRepository.get(projectId)?.projectFolderPath?.trim() || null
          } catch {
            return null
          }
        }),
      listActiveScenes:
        deps?.listActiveScenes ??
        ((projectId) => {
          try {
            return lipSyncRefRepository
              .list({ projectId, status: 'active' })
              .map((ref) => ({ imagePath: ref.imagePath ?? '' }))
          } catch {
            return []
          }
        }),
      emit: deps?.emit,
      debounceMs: deps?.debounceMs ?? WATCH_DEBOUNCE_MS,
      emptyRetryMs: deps?.emptyRetryMs ?? EMPTY_FILE_RETRY_MS,
    }
  }

  setWindowGetter(getter: () => BrowserWindow | null) {
    this.getWindow = getter
  }

  watchProject(projectId: string | null | undefined): LipSyncSceneImagesSnapshot {
    const cleanId = projectId?.trim() || null
    if (!cleanId) {
      this.stop()
      return { projectId: '', lipsyncScenes: [], folderSceneNumbers: [], readySceneNumbers: [] }
    }

    const folder = this.deps.getProjectFolder(cleanId)
    const normalizedFolder = folder ? path.resolve(folder) : null
    const sameWatch =
      this.watchedProjectId === cleanId &&
      this.watchedFolderPath === normalizedFolder &&
      (normalizedFolder === null || this.watcher !== null)

    if (!sameWatch) {
      this.stop()
      this.watchedProjectId = cleanId
      this.watchedFolderPath = normalizedFolder
      this.attachFolderWatcher(normalizedFolder)
    }

    const { snapshot, hasEmptyCandidate } = buildLipSyncSceneImagesSnapshot(cleanId, this.deps)
    this.lastSignature = snapshotSignature(snapshot)
    if (hasEmptyCandidate) this.scheduleEmptyRetry()
    return snapshot
  }

  /** Chamado por handlers de escrita em `lipsync_refs` ou ingestão Flow para notificação imediata. */
  notifyProjectChanged(projectId?: string | null) {
    const targetId = projectId?.trim() || null
    if (!this.watchedProjectId) return
    if (targetId && targetId !== this.watchedProjectId) return
    this.recomputeAndEmit(false)
  }

  stop() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
    if (this.watcher) {
      try {
        this.watcher.close()
      } catch {
        /* ignore */
      }
      this.watcher = null
    }
    this.watchedProjectId = null
    this.watchedFolderPath = null
    this.lastSignature = null
  }

  private attachFolderWatcher(folder: string | null) {
    if (!folder) return
    try {
      if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return
      // No Windows (libuv fs-event.c), passar caminho 8.3 curto (`MATHIA~1`) ou junction (`C:\Projetos` -> `D:\Projetos`)
      // pode disparar abort nativo em `ReadDirectoryChangesW`; `realpathSync.native` normaliza para o caminho real.
      const realFolder = typeof fs.realpathSync.native === 'function'
        ? fs.realpathSync.native(folder)
        : fs.realpathSync(folder)
      const watcher = fs.watch(realFolder, { persistent: false }, () => {
        this.scheduleDebouncedRecompute()
      })
      watcher.on('error', () => {
        try {
          watcher.close()
        } catch {
          /* ignore */
        }
        if (this.watcher === watcher) {
          this.watcher = null
        }
      })
      this.watcher = watcher
    } catch {
      this.watcher = null
    }
  }

  private scheduleDebouncedRecompute() {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      this.recomputeAndEmit(false)
    }, this.deps.debounceMs)
    this.debounceTimer.unref?.()
  }

  private scheduleEmptyRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.recomputeAndEmit(true)
    }, this.deps.emptyRetryMs)
    this.retryTimer.unref?.()
  }

  private recomputeAndEmit(isEmptyRetry: boolean) {
    const projectId = this.watchedProjectId
    if (!projectId) return
    const { snapshot, hasEmptyCandidate } = buildLipSyncSceneImagesSnapshot(projectId, this.deps)
    const sig = snapshotSignature(snapshot)
    if (sig !== this.lastSignature) {
      this.lastSignature = sig
      this.emitSnapshot(snapshot)
    }
    if (hasEmptyCandidate && !isEmptyRetry) {
      this.scheduleEmptyRetry()
    }
  }

  private emitSnapshot(payload: LipSyncSceneImagesSnapshot) {
    if (this.deps.emit) {
      this.deps.emit(payload)
      return
    }
    const win = this.getWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.lipSyncRefs.sceneImagesChanged, payload)
    }
  }
}

export const lipSyncSceneImageWatcher = new LipSyncSceneImageWatcher()
