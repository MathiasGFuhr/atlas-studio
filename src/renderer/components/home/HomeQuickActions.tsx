import type { ComponentType } from 'react'
import {
  Clapperboard,
  FolderPlus,
  MessageSquareText,
  MessagesSquare,
  Mic2,
  Tv,
} from 'lucide-react'
import { Card } from '../Card'

type QuickAction = {
  id: string
  label: string
  icon: ComponentType<{ className?: string }>
  onClick: () => void
}

export function HomeQuickActions({
  actions,
  secondary,
}: {
  actions: QuickAction[]
  secondary?: Array<{ id: string; label: string; onClick: () => void }>
}) {
  return (
    <Card padding="md" className="flex h-full flex-col">
      <div className="mb-3">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-text">
          Ações rápidas
        </h2>
        <p className="mt-0.5 text-xs text-muted">
          Acesso direto às ferramentas do estúdio.
        </p>
      </div>

      <div className="grid flex-1 grid-cols-2 content-start gap-2">
        {actions.map((action) => {
          const Icon = action.icon
          return (
            <button
              key={action.id}
              type="button"
              onClick={action.onClick}
              className="group flex min-h-[76px] flex-col items-start justify-between gap-2.5 rounded-lg border border-border-soft bg-elevated/45 px-3 py-3 text-left transition-colors duration-150 hover:border-border hover:bg-hover/75"
            >
              <Icon className="h-4 w-4 text-muted transition-colors group-hover:text-accent" />
              <span className="text-[13px] font-medium leading-snug text-text">
                {action.label}
              </span>
            </button>
          )
        })}
      </div>

      {secondary && secondary.length > 0 ? (
        <div className="mt-3 flex flex-col gap-1 border-t border-border-soft pt-3">
          {secondary.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="rounded-lg px-2 py-1.5 text-left text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text"
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </Card>
  )
}

export const HOME_QUICK_ICONS = {
  FolderPlus,
  Mic2,
  Clapperboard,
  Tv,
  MessageSquareText,
  MessagesSquare,
}
