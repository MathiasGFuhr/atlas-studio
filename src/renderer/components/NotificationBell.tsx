import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, Bell } from 'lucide-react'
import type { AtlasTask } from '@shared/types'
import {
  deriveReleaseNotifications,
  deriveTaskNotifications,
  deriveUpdateNotification,
  mergeReadKeys,
  normalizeNotificationReadKeys,
  sortNotifications,
  unreadNotifications,
  type AtlasNotification,
  type ReleaseNotificationRecord,
} from '@shared/notifications'
import { getAtlasApi } from '../lib/api'
import { getCachedSettings, getCachedTasks } from '../lib/initialDataCache'
import { notifyNotificationReadKeysChanged, onNotificationReadKeysChanged } from '../lib/notificationEvents'
import { onProjectsChanged } from '../lib/projectEvents'
import { onTasksChanged } from '../lib/taskEvents'
import { cn } from '../lib/utils'
import { useAppUpdate } from '../hooks/useAppUpdate'

export function NotificationItemRow({
  item,
  isUnread,
  active,
  onHover,
  onOpen,
  onMarkRead,
}: {
  item: AtlasNotification
  isUnread: boolean
  active: boolean
  onHover: () => void
  onOpen: (item: AtlasNotification) => void
  onMarkRead: (item: AtlasNotification) => void
}) {
  return (
    <div
      className={cn(
        'mx-1.5 flex items-start gap-2 rounded-xl px-2 py-2 transition-colors',
        active ? 'bg-accent-subtle/55' : 'hover:bg-hover',
      )}
      onMouseEnter={onHover}
    >
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={() => onOpen(item)}
      >
        <div className="flex items-center gap-2">
          {isUnread ? (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
          ) : (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-transparent" />
          )}
          <span className="text-xs font-medium text-muted-2">
            {item.title}
          </span>
        </div>
        <p className="mt-0.5 truncate pl-3.5 text-sm font-medium text-text">
          {item.body}
        </p>
        <p
          className={cn(
            'pl-3.5 text-xs',
            item.kind === 'task-overdue'
              ? 'text-danger'
              : item.kind === 'app-update'
                ? 'text-accent'
                : item.kind === 'release-ready'
                  ? 'text-success'
                  : 'text-warning',
          )}
        >
          {item.hint}
        </p>
      </button>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {item.actionLabel ? (
          <button
            type="button"
            aria-label={`${item.actionLabel}: ${item.body}`}
            className="inline-flex items-center gap-1 rounded-md border border-border-soft bg-elevated px-2 py-1 text-xs font-semibold text-text transition-colors hover:border-border-strong hover:bg-hover hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={() => onOpen(item)}
          >
            <span>{item.actionLabel}</span>
            <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          </button>
        ) : null}
        {isUnread ? (
          <button
            type="button"
            className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-hover hover:text-text"
            onClick={() => onMarkRead(item)}
          >
            Lida
          </button>
        ) : null}
      </div>
    </div>
  )
}

export function NotificationBell() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { status: updateStatus } = useAppUpdate()
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [tasks, setTasks] = useState<AtlasTask[]>([])
  const [releaseItems, setReleaseItems] = useState<ReleaseNotificationRecord[]>([])
  const [readKeys, setReadKeys] = useState<string[]>([])
  const [activeIndex, setActiveIndex] = useState(0)
  const writeGen = useRef(0)

  const loadTasks = useCallback(async () => {
    try {
      setTasks(await getCachedTasks(api))
    } catch (error) {
      console.error('[atlas] falha ao carregar tarefas das notificações', error)
    }
  }, [api])

  const loadReleaseNotifications = useCallback(async () => {
    if (typeof api.projects?.releaseNotifications !== 'function') return
    try {
      setReleaseItems(await api.projects.releaseNotifications())
    } catch (error) {
      console.error('[atlas] falha ao carregar notificações de lançamento', error)
    }
  }, [api])

  useEffect(() => {
    void loadTasks()
    void loadReleaseNotifications()
    void getCachedSettings(api)
      .then((settings) => {
        if (writeGen.current !== 0) return
        setReadKeys(normalizeNotificationReadKeys(settings.notificationReadKeys))
      })
      .catch((error) => console.error('[atlas] falha ao ler notificações lidas', error))
    const offTasks = onTasksChanged(() => {
      void loadTasks()
    })
    const offProjects = onProjectsChanged(() => {
      void loadReleaseNotifications()
    })
    const offRelease =
      typeof api.projects?.onReleaseNotification === 'function'
        ? api.projects.onReleaseNotification((record) => {
            setReleaseItems((previous) => [record, ...previous.filter((entry) => entry.id !== record.id)].slice(0, 30))
          })
        : () => {}
    const offReadKeys = onNotificationReadKeysChanged((keys) => {
      writeGen.current += 1
      setReadKeys(normalizeNotificationReadKeys(keys))
    })
    const offOpenChat = api.teamChat.onOpenChat((roomId) => {
      setOpen(false)
      const id = typeof roomId === 'string' ? roomId.trim() : ''
      navigate(id ? `/equipe?sala=${encodeURIComponent(id)}` : '/equipe')
    })
    return () => {
      offTasks()
      offProjects()
      offRelease()
      offReadKeys()
      offOpenChat()
    }
  }, [api, loadReleaseNotifications, loadTasks, navigate])

  const items = useMemo(() => {
    const update = updateStatus ? deriveUpdateNotification(updateStatus) : null
    const release = deriveReleaseNotifications(releaseItems)
    const next = deriveTaskNotifications(tasks)
    return sortNotifications([...(update ? [update] : []), ...release, ...next])
  }, [tasks, updateStatus, releaseItems, open])
  const unread = useMemo(() => unreadNotifications(items, readKeys), [items, readKeys])
  const unreadCount = unread.length

  const persistKeys = useCallback(
    async (next: string[]) => {
      writeGen.current += 1
      const normalized = normalizeNotificationReadKeys(next)
      setReadKeys(normalized)
      notifyNotificationReadKeysChanged(normalized)
      try {
        await api.settings.update({ notificationReadKeys: normalized })
      } catch (error) {
        console.error('[atlas] falha ao salvar notificações lidas', error)
      }
    },
    [api],
  )

  const close = useCallback(() => setOpen(false), [])

  useEffect(() => {
    if (!open) return
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    function onPointer(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        close()
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onPointer)
    }
  }, [open, close])

  useEffect(() => {
    setActiveIndex(0)
  }, [open])

  function openItem(item: AtlasNotification) {
    void persistKeys(mergeReadKeys(readKeys, [item.id]))
    close()
    navigate(item.href, { state: { focusTask: item.taskId, nonce: Date.now() } })
  }

  async function markOneRead(item: AtlasNotification) {
    await persistKeys(mergeReadKeys(readKeys, [item.id]))
  }

  async function markAllRead() {
    await persistKeys(mergeReadKeys(readKeys, items.map((item) => item.id)))
  }

  function onButtonKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (!open && (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      setOpen(true)
      return
    }
    if (!open || items.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => (index + 1) % items.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => (index - 1 + items.length) % items.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      openItem(items[activeIndex])
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label="Notificações"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-muted transition-colors hover:border-border-soft hover:bg-hover hover:text-text"
        onClick={() => setOpen((value) => !value)}
        onKeyDown={onButtonKeyDown}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-none text-on-accent">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Notificações"
          className="atlas-pop absolute right-0 top-[calc(100%+6px)] z-50 w-[min(25rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-border bg-card shadow-popover"
        >
          <div className="flex items-center justify-between gap-3 border-b border-border-soft bg-topbar/50 px-3.5 py-2.5">
            <p className="text-sm font-semibold text-ivory">Notificações</p>
            {unreadCount > 0 ? (
              <button
                type="button"
                className="text-xs font-medium text-accent hover:underline"
                onClick={() => void markAllRead()}
              >
                Marcar todas como lidas
              </button>
            ) : null}
          </div>

          {items.length === 0 ? (
            <p className="px-3.5 py-6 text-center text-sm text-muted">Você está em dia.</p>
          ) : (
            <div className="max-h-[min(420px,70vh)] overflow-y-auto py-1.5">
              {items.map((item, index) => {
                const isUnread = unread.some((entry) => entry.id === item.id)
                const active = index === activeIndex
                return (
                  <NotificationItemRow
                    key={item.id}
                    item={item}
                    isUnread={isUnread}
                    active={active}
                    onHover={() => setActiveIndex(index)}
                    onOpen={openItem}
                    onMarkRead={(entry) => void markOneRead(entry)}
                  />
                )
              })}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
