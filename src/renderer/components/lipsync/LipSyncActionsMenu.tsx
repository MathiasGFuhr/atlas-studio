import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, MoreHorizontal } from 'lucide-react'
import { Button } from '../Button'
import { cn } from '../../lib/utils'

type LipSyncAction = {
  label: string
  icon: ReactNode
  onClick: () => void
  disabled?: boolean
  title?: string
  danger?: boolean
  divider?: boolean
}

/** Ações secundárias do projeto, sem competir com a geração. */
export function LipSyncActionsMenu({ actions }: { actions: LipSyncAction[] }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div
      ref={root}
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      {/* The disclosure contains standard buttons, so Tab works without a special menu navigation mode. */}
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        className="atlas-press inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-lg border border-border-soft bg-elevated px-3 text-xs font-semibold text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal className="h-4 w-4" />
        Mais ações
        <ChevronDown className={cn('h-3.5 w-3.5 text-muted transition-transform', open && 'rotate-180')} />
      </button>
      <div
        id={id}
        hidden={!open}
        role="group"
        aria-label="Ações do projeto LipSync"
        className="absolute right-0 top-full z-30 mt-1.5 w-56 rounded-xl border border-border bg-elevated p-1.5"
      >
        {actions.map((action) => (
          <div key={action.label} className={cn(action.divider && 'mt-1 border-t border-border-soft pt-1')}>
            <Button
              variant="ghost"
              disabled={action.disabled}
              title={action.title}
              icon={action.icon}
              className={cn(
                'h-9 w-full justify-start px-2.5 py-0 text-xs font-medium',
                action.danger ? 'text-danger hover:bg-danger/10 hover:text-danger' : 'text-text',
              )}
              onClick={() => {
                setOpen(false)
                trigger.current?.focus()
                action.onClick()
              }}
            >
              {action.label}
            </Button>
          </div>
        ))}
      </div>
    </div>
  )
}
