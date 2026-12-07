import { CheckSquare, FolderKanban, Music2, Tv } from 'lucide-react'
import type { HomeActivityItem, HomeActivityKind } from '@shared/homeActivity'
import { formatRelativeDate } from '../../lib/utils'

const ICONS: Record<HomeActivityKind, typeof FolderKanban> = {
  'project-created': FolderKanban,
  'project-updated': FolderKanban,
  'task-completed': CheckSquare,
  'channel-created': Tv,
  'music-updated': Music2,
}

export function HomeActivityRow({
  item,
  onOpen,
}: {
  item: HomeActivityItem
  onOpen: (href: string) => void
}) {
  const Icon = ICONS[item.kind]
  const clickable = Boolean(item.href)

  return (
    <li>
      <button
        type="button"
        disabled={!clickable}
        onClick={() => {
          if (item.href) onOpen(item.href)
        }}
        className="group flex w-full items-start gap-2.5 rounded-lg px-1.5 py-2.5 text-left transition-colors hover:bg-hover/45 disabled:cursor-default disabled:hover:bg-transparent"
      >
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border-soft bg-elevated/70 text-muted transition-colors group-hover:text-text">
          <Icon className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-text">{item.title}</p>
          <p className="mt-0.5 truncate text-xs text-muted">{item.detail}</p>
        </div>
        <span className="shrink-0 pt-0.5 text-xs tabular-nums text-muted-2">
          {formatRelativeDate(item.at)}
        </span>
      </button>
    </li>
  )
}
