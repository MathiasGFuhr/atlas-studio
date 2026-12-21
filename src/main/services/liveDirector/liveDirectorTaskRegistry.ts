import { randomUUID } from 'node:crypto'
import type {
  LiveDirectorBackgroundTask,
  LiveDirectorBackgroundTaskKind,
} from '../../../shared/liveDirector/contracts'

type TaskListener = (task: LiveDirectorBackgroundTask) => void

interface ActiveEntry {
  task: LiveDirectorBackgroundTask
  promise: Promise<unknown>
}

const activeByKey = new Map<string, ActiveEntry>()
const listeners = new Set<TaskListener>()

function taskKey(projectId: string, kind: LiveDirectorBackgroundTaskKind): string {
  return `${projectId}:${kind}`
}

function cleanTaskError(err: unknown): string {
  if (!(err instanceof Error) || !err.message) return 'Falha ao executar tarefa em segundo plano.'
  return err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim()
}

function emitTaskEvent(task: LiveDirectorBackgroundTask): void {
  const snapshot: LiveDirectorBackgroundTask = { ...task }
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch {
      /* listener de UI não deve interromper o fluxo principal */
    }
  }
}

export function subscribeLiveDirectorTaskEvents(listener: TaskListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function listLiveDirectorActiveTasks(projectId?: string | null): LiveDirectorBackgroundTask[] {
  const target = projectId?.trim() || null
  const out: LiveDirectorBackgroundTask[] = []
  for (const entry of activeByKey.values()) {
    if (target && entry.task.projectId !== target) continue
    out.push({ ...entry.task })
  }
  return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt))
}

/**
 * Executa uma tarefa longa do Live Director no processo principal com:
 * 1) Rastreamento contínuo independente da aba/página estar aberta;
 * 2) Deduplicação automática por `(projectId, kind)` para evitar chamadas duplicadas
 *    caso o usuário saia e volte clicando no mesmo botão;
 * 3) Emissão de eventos `running -> completed | failed` para atualizar a UI ao vivo.
 */
export function runLiveDirectorTrackedTask<T>(options: {
  projectId: string
  kind: LiveDirectorBackgroundTaskKind
  busyKey: string
  label: string
  run: () => Promise<T>
  summarize?: (result: T) => string | null
}): Promise<T> {
  const key = taskKey(options.projectId, options.kind)
  const existing = activeByKey.get(key)
  if (existing) {
    return existing.promise as Promise<T>
  }

  const task: LiveDirectorBackgroundTask = {
    id: randomUUID(),
    projectId: options.projectId,
    kind: options.kind,
    busyKey: options.busyKey,
    label: options.label,
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    message: null,
    error: null,
  }

  const promise = (async () => {
    try {
      const result = await options.run()
      const completed: LiveDirectorBackgroundTask = {
        ...task,
        status: 'completed',
        finishedAt: new Date().toISOString(),
        message: options.summarize ? options.summarize(result) : null,
      }
      activeByKey.delete(key)
      emitTaskEvent(completed)
      return result
    } catch (err) {
      const failed: LiveDirectorBackgroundTask = {
        ...task,
        status: 'failed',
        finishedAt: new Date().toISOString(),
        error: cleanTaskError(err),
      }
      activeByKey.delete(key)
      emitTaskEvent(failed)
      throw err
    }
  })()

  activeByKey.set(key, { task, promise })
  emitTaskEvent(task)
  return promise
}

export function resetLiveDirectorTaskRegistryForTests(): void {
  activeByKey.clear()
  listeners.clear()
}
