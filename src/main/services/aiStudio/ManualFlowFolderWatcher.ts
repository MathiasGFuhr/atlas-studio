import fs from 'node:fs'
import path from 'node:path'

/** Arquivos que o usuário traz do Flow e que o Atlas importa sozinho. */
const MEDIA_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.mp4', '.mov', '.webm', '.m4v'])
/** Downloads ainda em andamento (Chrome, Edge, Firefox) e temporários. */
/** Subpastas com cópias dos ingredientes que o próprio kit grava: não são arquivos do usuário. */
const KIT_COPY_FOLDERS = new Set(['referencias', '_ingredientes'])
const PARTIAL_EXT = new Set(['.crdownload', '.part', '.tmp', '.download'])

export interface FolderWatchHandle {
  close(): void
}

export type FolderWatchFn = (
  dir: string,
  onChange: (relativePath: string | null) => void,
  onError: (err: unknown) => void,
) => FolderWatchHandle

const defaultWatchFn: FolderWatchFn = (dir, onChange, onError) => {
  const watcher = fs.watch(dir, { recursive: true }, (_event, filename) => {
    onChange(filename ? String(filename) : null)
  })
  watcher.on('error', onError)
  return watcher
}

/**
 * Mudança relevante dentro de `00_Flow`: imagem ou vídeo novo, fora das subpastas `referencias` (cópias dos
 * ingredientes que o próprio kit grava) e fora de downloads incompletos. `null` (o sistema não disse qual
 * arquivo mudou) conta como relevante.
 */
export function isRelevantManualFlowChange(relativePath: string | null): boolean {
  if (relativePath === null) return true
  const parts = relativePath.split(/[\\/]+/).filter(Boolean)
  // `Referencias` na raiz é a pasta das referências do usuário; `referencias` mais abaixo guarda os ingredientes.
  if (parts.slice(1, -1).some((p) => KIT_COPY_FOLDERS.has(p.toLowerCase()))) return false
  const ext = path.extname(relativePath).toLowerCase()
  if (PARTIAL_EXT.has(ext)) return false
  return MEDIA_EXT.has(ext)
}

interface WatchedRun {
  root: string
  ownerUserId: string
  handle: FolderWatchHandle
  timer: ReturnType<typeof setTimeout> | null
  running: boolean
  pendingAgain: boolean
}

/**
 * Vigia a pasta `00_Flow` de cada produção em modo manual e chama `onFolderChanged` quando o usuário salva uma
 * imagem ou um vídeo nela. Agrupa várias mudanças seguidas, espera os arquivos pararem de crescer (download do
 * Flow ainda gravando) e nunca roda duas importações da mesma produção ao mesmo tempo.
 */
export class ManualFlowFolderWatcher {
  private readonly runs = new Map<string, WatchedRun>()
  private readonly debounceMs: number
  private readonly stableCheckMs: number
  private readonly watchFn: FolderWatchFn

  constructor(
    private readonly onFolderChanged: (runId: string, ownerUserId: string) => Promise<void>,
    opts?: { debounceMs?: number; stableCheckMs?: number; watchFn?: FolderWatchFn },
  ) {
    this.debounceMs = opts?.debounceMs ?? 1500
    this.stableCheckMs = opts?.stableCheckMs ?? 700
    this.watchFn = opts?.watchFn ?? defaultWatchFn
  }

  isWatching(runId: string, root?: string): boolean {
    const cur = this.runs.get(runId)
    return Boolean(cur && (!root || path.resolve(cur.root) === path.resolve(root)))
  }

  /** Começa (ou mantém) a vigia da pasta. Na primeira vez também importa o que já estava lá. */
  ensure(runId: string, ownerUserId: string, root: string): void {
    if (this.isWatching(runId, root)) return
    this.stop(runId)
    if (!fs.existsSync(root)) return
    let handle: FolderWatchHandle
    try {
      handle = this.watchFn(
        root,
        (rel) => {
          if (isRelevantManualFlowChange(rel)) this.schedule(runId)
        },
        () => this.stop(runId),
      )
    } catch {
      return
    }
    this.runs.set(runId, { root, ownerUserId, handle, timer: null, running: false, pendingAgain: false })
    this.schedule(runId)
  }

  stop(runId: string): void {
    const cur = this.runs.get(runId)
    if (!cur) return
    if (cur.timer) clearTimeout(cur.timer)
    try {
      cur.handle.close()
    } catch {
      // A pasta pode ter sido apagada: nada a fechar.
    }
    this.runs.delete(runId)
  }

  stopAll(): void {
    for (const runId of [...this.runs.keys()]) this.stop(runId)
  }

  private schedule(runId: string): void {
    const cur = this.runs.get(runId)
    if (!cur) return
    if (cur.running) {
      cur.pendingAgain = true
      return
    }
    if (cur.timer) clearTimeout(cur.timer)
    cur.timer = setTimeout(() => void this.flush(runId), this.debounceMs)
    cur.timer.unref?.()
  }

  private async flush(runId: string): Promise<void> {
    const cur = this.runs.get(runId)
    if (!cur) return
    cur.timer = null
    cur.running = true
    try {
      await this.waitUntilStable(cur.root)
      if (!this.runs.has(runId)) return
      await this.onFolderChanged(runId, cur.ownerUserId)
    } catch {
      // A importação registra o próprio erro; a vigia continua para a próxima mudança.
    } finally {
      const after = this.runs.get(runId)
      if (after) {
        after.running = false
        if (after.pendingAgain) {
          after.pendingAgain = false
          this.schedule(runId)
        }
      }
    }
  }

  /** Espera os arquivos de mídia pararem de mudar de tamanho (no máximo ~10 checagens). */
  private async waitUntilStable(root: string): Promise<void> {
    let previous = snapshotMediaSizes(root)
    for (let i = 0; i < 10; i += 1) {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, this.stableCheckMs)
        t.unref?.()
      })
      const next = snapshotMediaSizes(root)
      if (next === previous) return
      previous = next
    }
  }
}

function snapshotMediaSizes(root: string): string {
  const out: string[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 3) return
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (depth === 0 || !KIT_COPY_FOLDERS.has(e.name.toLowerCase())) walk(full, depth + 1)
      } else if (MEDIA_EXT.has(path.extname(e.name).toLowerCase()) || PARTIAL_EXT.has(path.extname(e.name).toLowerCase())) {
        try {
          out.push(`${full}:${fs.statSync(full).size}`)
        } catch {
          // Arquivo sumiu entre a listagem e o stat (download renomeado).
        }
      }
    }
  }
  walk(root, 0)
  return out.sort().join('|')
}
