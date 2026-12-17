import { useEffect, useState, type ReactNode } from 'react'
import { nextSettingsTabIndex } from '../../lib/settingsNavigation'
import { cn } from '../../lib/utils'
import type { LucideIcon } from 'lucide-react'

type TabOption<T extends string> = { id: T; label: string; icon?: LucideIcon; status?: string; connected?: boolean }

export function SettingsTabs<T extends string>({
  id,
  label,
  items,
  selected,
  onSelect,
  variant = 'navigation',
}: {
  id: string
  label: string
  items: readonly TabOption<T>[]
  selected: T
  onSelect: (tab: T) => void
  variant?: 'navigation' | 'providers' | 'compact'
}) {
  const navigation = variant === 'navigation'
  const compact = variant === 'compact'
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        navigation
          ? 'grid grid-cols-2 gap-1 @min-[550px]:grid-cols-3 @min-[820px]:flex @min-[820px]:flex-col'
          : compact ? 'flex flex-wrap gap-1 border-b border-border-soft pb-2' : 'grid grid-cols-1 gap-1 rounded-xl border border-border-soft bg-bg p-1 sm:grid-cols-3',
      )}
    >
      {items.map((item, index) => {
        const Icon = item.icon
        const active = item.id === selected
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`${id}-tab-${item.id}`}
            aria-selected={active}
            aria-controls={`${id}-panel-${item.id}`}
            tabIndex={active ? 0 : -1}
            onClick={() => onSelect(item.id)}
            onKeyDown={(event) => {
              const next = nextSettingsTabIndex(index, items.length, event.key)
              if (next == null) return
              event.preventDefault()
              const target = items[next].id
              onSelect(target)
              document.getElementById(`${id}-tab-${target}`)?.focus()
            }}
            className={cn(
              'min-w-0 rounded-lg border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg',
              navigation
                ? 'flex min-h-10 items-center gap-2.5 px-3 py-2.5 text-sm'
                : compact ? 'flex min-h-9 items-center gap-2 px-3 py-2 text-xs' : 'flex min-h-14 flex-col justify-center gap-1 px-3 py-2 text-sm',
              active
                ? 'border-accent/25 bg-accent/10 font-semibold text-accent'
                : 'border-transparent text-muted hover:bg-hover hover:text-text',
              !navigation && !compact && active && 'bg-card text-text',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              {Icon ? <Icon aria-hidden className="h-[18px] w-[18px] shrink-0" /> : null}
              <span className="break-words">{item.label}</span>
            </span>
            {item.status ? (
              <span className="flex items-center gap-1.5 text-xs font-normal text-muted">
                <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', item.connected ? 'bg-success' : 'bg-muted-2')} />
                {item.status}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

/** Carrega ao visitar pela primeira vez, sem perder campos locais quando o usuário troca de aba. */
export function SettingsTabPanel({ group, id, active, children }: {
  group: string
  id: string
  active: boolean
  children: ReactNode
}) {
  const [visited, setVisited] = useState(active)
  useEffect(() => { if (active) setVisited(true) }, [active])
  return (
    <section
      role="tabpanel"
      id={`${group}-panel-${id}`}
      aria-labelledby={`${group}-tab-${id}`}
      hidden={!active}
      tabIndex={active ? 0 : -1}
      className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {active || visited ? children : null}
    </section>
  )
}
