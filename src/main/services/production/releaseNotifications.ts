import { BrowserWindow, Notification } from 'electron'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { projectRepository } from '../../repositories/projectRepository'
import {
  formatReleaseNotification,
  type ReleaseNotificationRecord,
} from '../../../shared/notifications'
import { IPC } from '../../../shared/types'

const SETTING_KEY = 'release_notifications:v1'
const MAX_RECORDS = 30
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

type Listener = (record: ReleaseNotificationRecord) => void
const listeners = new Set<Listener>()

function readRaw(): ReleaseNotificationRecord[] {
  try {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(SETTING_KEY) as
      | { value?: string }
      | undefined
    if (!row?.value) return []
    const parsed = JSON.parse(row.value)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is ReleaseNotificationRecord =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.projectId === 'string' &&
        typeof item.projectName === 'string' &&
        typeof item.itemKind === 'string' &&
        typeof item.createdAt === 'string',
    )
  } catch {
    return []
  }
}

function saveRaw(records: ReleaseNotificationRecord[]): void {
  getDb()
    .prepare(
      'INSERT INTO app_settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    )
    .run(SETTING_KEY, JSON.stringify(records))
  if (!requestDatabasePersistSoon()) getDb().persist()
}

export function subscribeReleaseNotifications(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Lista as notificações recentes do Pacote de lançamento de projetos ainda existentes. */
export function listReleaseNotifications(): ReleaseNotificationRecord[] {
  return readRaw().filter((record) => {
    const project = projectRepository.get(record.projectId)
    return Boolean(project && project.workspace !== 'flow')
  })
}

function broadcastToElectron(record: ReleaseNotificationRecord): void {
  try {
    const windows = typeof BrowserWindow?.getAllWindows === 'function' ? BrowserWindow.getAllWindows() : []
    let anyFocused = false
    for (const win of windows) {
      if (win.isDestroyed()) continue
      if (win.isFocused()) anyFocused = true
      win.webContents.send(IPC.projects.releaseNotification, record)
    }
    if (!anyFocused && windows.length > 0 && typeof Notification?.isSupported === 'function' && Notification.isSupported()) {
      const formatted = formatReleaseNotification(record)
      const native = new Notification({
        title: formatted.title,
        body: `${formatted.body} · ${formatted.hint}`,
      })
      native.show()
    }
  } catch {
    // Ambiente fora do Electron (ex.: testes Vitest)
  }
}

/** Registra uma entrega concluída do Pacote de lançamento, deduplicando por ID. */
export function recordReleaseNotification(
  input: Omit<ReleaseNotificationRecord, 'createdAt'> & { createdAt?: string },
): ReleaseNotificationRecord | null {
  const cleanId = input.id.trim()
  if (!cleanId) return null
  const existing = readRaw()
  if (existing.some((item) => item.id === cleanId)) return null

  const nowIso = input.createdAt ?? new Date().toISOString()
  const cutoffMs = Date.parse(nowIso) - MAX_AGE_MS
  const record: ReleaseNotificationRecord = {
    id: cleanId,
    projectId: input.projectId,
    projectName: input.projectName,
    ...(input.channelName ? { channelName: input.channelName } : {}),
    itemKind: input.itemKind,
    ...(input.readyCount != null ? { readyCount: input.readyCount } : {}),
    ...(input.totalCount != null ? { totalCount: input.totalCount } : {}),
    createdAt: nowIso,
  }
  const next = [record, ...existing]
    .filter((item) => {
      const ts = Date.parse(item.createdAt)
      return !Number.isFinite(cutoffMs) || !Number.isFinite(ts) || ts >= cutoffMs
    })
    .slice(0, MAX_RECORDS)
  saveRaw(next)

  for (const listener of listeners) {
    try {
      listener(record)
    } catch {
      /* listener isolado não interrompe entrega */
    }
  }
  broadcastToElectron(record)
  return record
}
