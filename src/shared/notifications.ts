import type { AtlasTask } from './types'
import { daysBetweenYmd, dueDateState, todayYmd } from './tasks'
import { productionPath } from './productionCenter'
import {
  UPDATE_SETTINGS_HREF,
  formatVersionTag,
  summarizeReleaseNotes,
  updateNotificationId,
  type AppUpdateState,
} from './updates'

export type AtlasNotificationKind = 'task-overdue' | 'task-today' | 'app-update' | 'release-ready'

export type ReleaseNotificationItemKind = 'titles' | 'description' | 'translation' | 'thumbnail' | 'cover'

export interface ReleaseNotificationRecord {
  id: string
  projectId: string
  projectName: string
  channelName?: string | null
  itemKind: ReleaseNotificationItemKind
  readyCount?: number
  totalCount?: number
  createdAt: string
}

export interface AtlasNotification {
  id: string
  kind: AtlasNotificationKind
  title: string
  body: string
  hint: string
  href: string
  actionLabel?: string
  taskId?: string
  projectId?: string
  sortAt: string
  createdAt: string
}

export function taskNotificationId(
  kind: 'overdue' | 'today',
  taskId: string,
  dueDate: string,
): string {
  return kind === 'overdue' ? `task-overdue:${taskId}:${dueDate}` : `task-today:${taskId}:${dueDate}`
}

export function normalizeNotificationReadKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && item.length > 0))]
}

export function notificationDueHint(dueDate: string, today = todayYmd()): string {
  const state = dueDateState(dueDate, today)
  if (state === 'today') return 'Hoje'
  if (state === 'overdue') {
    const days = daysBetweenYmd(dueDate, today)
    if (days <= 1) return 'Venceu ontem'
    return `Venceu há ${days} dias`
  }
  return dueDate
}

export function deriveTaskNotifications(
  tasks: AtlasTask[],
  today = todayYmd(),
): AtlasNotification[] {
  const items = new Map<string, AtlasNotification>()

  for (const task of tasks) {
    if (task.status !== 'pending' || !task.dueDate) continue
    const state = dueDateState(task.dueDate, today)
    if (state !== 'overdue' && state !== 'today') continue
    const kind = state === 'overdue' ? 'overdue' : 'today'
    const id = taskNotificationId(kind, task.id, task.dueDate)
    items.set(id, {
      id,
      kind: state === 'overdue' ? 'task-overdue' : 'task-today',
      title: state === 'overdue' ? 'Tarefa atrasada' : 'Para hoje',
      body: task.title,
      hint: notificationDueHint(task.dueDate, today),
      href: `/tarefas?task=${encodeURIComponent(task.id)}`,
      taskId: task.id,
      sortAt: state === 'overdue' ? task.dueDate : task.createdAt,
      createdAt: task.createdAt,
    })
  }

  return sortNotifications([...items.values()])
}

export function deriveUpdateNotification(
  status: {
    state: AppUpdateState | string
    availableVersion: string | null
    releaseNotes?: string | null
  },
): AtlasNotification | null {
  const version = status.availableVersion?.trim()
  if (!version) return null
  if (status.state !== 'available' && status.state !== 'downloading' && status.state !== 'ready') {
    return null
  }
  const id = updateNotificationId(version)
  const versionTag = formatVersionTag(version)
  const summary = summarizeReleaseNotes(status.releaseNotes, 140)
  return {
    id,
    kind: 'app-update',
    title: versionTag ? `Atualização · ${versionTag}` : 'Atualização',
    body: summary ?? 'Nova versão do Atlas Studio disponível.',
    hint: versionTag ? `Atlas Studio ${versionTag}` : `Atlas Studio ${version}`,
    href: UPDATE_SETTINGS_HREF,
    sortAt: version,
    createdAt: version,
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function formatNotificationClock(iso: string, now = new Date()): { sameDay: boolean; text: string } {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return { sameDay: true, text: '' }
  const hhmm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (sameDay) return { sameDay: true, text: hhmm }
  return { sameDay: false, text: `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)} às ${hhmm}` }
}

function releaseNotificationTitle(record: ReleaseNotificationRecord): string {
  switch (record.itemKind) {
    case 'titles':
      return 'Títulos e descrição prontos'
    case 'description':
      return 'Descrição pronta'
    case 'translation':
      return 'Tradução dos títulos pronta'
    case 'thumbnail':
      return record.totalCount === 1 ? 'Thumb pronta' : 'Thumbs prontas'
    case 'cover':
      return record.totalCount === 1 ? 'Capa pronta' : 'Capas prontas'
  }
}

function releaseNotificationHint(record: ReleaseNotificationRecord, now = new Date()): string {
  const clock = formatNotificationClock(record.createdAt, now)
  const total = record.totalCount ?? 0
  const ready = record.readyCount ?? 0
  if (total > 1 && ready > 0) {
    const countText = ready >= total ? `${ready} prontas` : `${ready} de ${total} prontas`
    return clock.text ? `${countText} · ${clock.text}` : countText
  }
  const word = record.itemKind === 'titles' ? 'Pronto' : 'Pronta'
  if (!clock.text) return word
  return clock.sameDay ? `${word} às ${clock.text}` : `${word} em ${clock.text}`
}

export function formatReleaseNotification(
  record: ReleaseNotificationRecord,
  now = new Date(),
): AtlasNotification {
  return {
    id: record.id,
    kind: 'release-ready',
    title: releaseNotificationTitle(record),
    body: record.projectName,
    hint: releaseNotificationHint(record, now),
    href: productionPath(record.projectId, 'publication'),
    actionLabel: 'Abrir projeto',
    projectId: record.projectId,
    sortAt: record.createdAt,
    createdAt: record.createdAt,
  }
}

export function deriveReleaseNotifications(
  records: ReleaseNotificationRecord[],
  now = new Date(),
): AtlasNotification[] {
  const byId = new Map<string, AtlasNotification>()
  for (const record of records) {
    if (!record.id || !record.projectId || byId.has(record.id)) continue
    byId.set(record.id, formatReleaseNotification(record, now))
  }
  return sortNotifications([...byId.values()])
}

function kindRank(kind: AtlasNotificationKind): number {
  if (kind === 'app-update') return 0
  if (kind === 'release-ready') return 1
  if (kind === 'task-overdue') return 2
  if (kind === 'task-today') return 3
  return 4
}

export function sortNotifications(items: AtlasNotification[]): AtlasNotification[] {
  return [...items].sort((a, b) => {
    const rank = kindRank(a.kind) - kindRank(b.kind)
    if (rank !== 0) return rank
    if (a.sortAt !== b.sortAt) return b.sortAt.localeCompare(a.sortAt)
    return b.createdAt.localeCompare(a.createdAt)
  })
}

export function unreadNotifications(
  items: AtlasNotification[],
  readKeys: string[],
): AtlasNotification[] {
  const read = new Set(readKeys)
  return items.filter((item) => !read.has(item.id))
}

export function mergeReadKeys(current: string[], keys: string[]): string[] {
  return [...new Set([...current, ...keys])]
}
