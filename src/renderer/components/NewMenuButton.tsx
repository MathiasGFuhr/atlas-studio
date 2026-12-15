import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { CheckSquare, Clapperboard, Music2, Plus, Tv } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { createMenuAreaFromPath, createMenuOrder, type CreateMenuId } from '@shared/createMenu'
import { filterCreateMenuItems, MUSIC_AI_STUDIO_PATH } from '@shared/workspaceCapabilities'
import { Button } from './Button'
import { useCreateActions } from './CreateActionsProvider'
import { useOptionalAiClipAccess } from '../hooks/useAiClipAccess'
import { cn } from '../lib/utils'

const LABELS: Record<CreateMenuId, { label: string; hint?: string; icon: typeof Music2 }> = {
  production: { label: 'Nova produção', hint: 'Clipe com IA a partir de uma música', icon: Clapperboard },
  music: { label: 'Projeto de Música', icon: Music2 },
  channel: { label: 'Canal', icon: Tv },
  task: { label: 'Tarefa', icon: CheckSquare },
}

export function NewMenuButton() {
  const location = useLocation()
  const navigate = useNavigate()
  const { openCreate } = useCreateActions()
  const { unlocked: aiClipUnlocked } = useOptionalAiClipAccess()
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  const items = filterCreateMenuItems(
    createMenuOrder(createMenuAreaFromPath(location.pathname)),
    { musicEnabled: true },
    { aiClipUnlocked },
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
  }, [location.pathname, open])

  function select(id: CreateMenuId) {
    close()
    // Nova produção abre o assistente do Clipe com IA (AiStudioPage lê ?nova=1).
    if (id === 'production') {
      navigate(`${MUSIC_AI_STUDIO_PATH}?nova=1`)
      return
    }
    openCreate(id)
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
      select(items[activeIndex])
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <Button
        variant="secondary"
        className="h-8.5 px-3"
        icon={<Plus className="h-3.5 w-3.5" />}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Novo"
        onClick={() => setOpen((value) => !value)}
        onKeyDown={onButtonKeyDown}
      >
        <span className="hidden sm:inline">Novo</span>
      </Button>

      {open ? (
        <div
          role="menu"
          aria-label="Criar"
          className="atlas-pop absolute right-0 top-[calc(100%+8px)] z-50 min-w-[240px] rounded-xl border border-border bg-elevated p-1.5 shadow-popover"
        >
          {items.map((id, index) => {
            const meta = LABELS[id]
            const Icon = meta.icon
            const active = index === activeIndex
            const featured = id === 'production'
            return (
              <div key={id}>
                <button
                  type="button"
                  role="menuitem"
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-2.5 text-left text-body text-text transition-colors',
                    featured ? 'py-2.5' : 'py-2',
                    active ? 'bg-accent-subtle/55' : 'hover:bg-hover',
                  )}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => select(id)}
                >
                  {featured ? (
                    <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gold-line bg-gold-subtle text-gold-hi">
                      <Icon className="h-4 w-4" />
                    </span>
                  ) : (
                    <Icon aria-hidden className="h-4 w-4 shrink-0 text-muted" />
                  )}
                  <span className="min-w-0">
                    <span className={cn('block', featured && 'font-semibold')}>{meta.label}</span>
                    {meta.hint ? <span className="block text-caption text-muted">{meta.hint}</span> : null}
                  </span>
                </button>
                {featured && index < items.length - 1 ? <div aria-hidden className="mx-2 my-1 h-px bg-border-soft" /> : null}
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
