import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { AlertCircle, ArrowUpRight, CheckCircle2, Info, X } from 'lucide-react'
import { stripTechnicalErrorWrappers, toUserFacingError } from '@shared/userFacingError'
import { getFabBottomClearance, subscribeFabBottomClearance } from '../lib/fabClearance'
import { cn } from '../lib/utils'

type ToastTone = 'default' | 'success' | 'error'

type ToastAction = {
  label: string
  onClick: () => void
}

type ToastPushOptions = {
  title?: string
  durationMs?: number
  action?: ToastAction
}

type ToastItem = {
  id: string
  title: string
  message: string
  tone: ToastTone
  action?: ToastAction
}

type ToastContextValue = {
  push: (message: string, tone?: ToastTone, options?: ToastPushOptions) => void
  pushError: (error: unknown, fallback?: string) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

const TOAST_DURATION_MS: Record<ToastTone, number> = {
  default: 3400,
  success: 3200,
  error: 5600,
}

const TOAST_TITLE: Record<ToastTone, string> = {
  default: 'Aviso',
  success: 'Pronto',
  error: 'Erro',
}

function prepareToastMessage(message: string, tone: ToastTone): string {
  if (tone === 'error') {
    return toUserFacingError(message)
  }
  const cleaned = stripTechnicalErrorWrappers(message).trim()
  return cleaned || message.trim()
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const [bottomOffset, setBottomOffset] = useState(() => 20 + getFabBottomClearance())
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    const sync = () => setBottomOffset(20 + getFabBottomClearance())
    sync()
    return subscribeFabBottomClearance(sync)
  }, [])

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id)
    if (timer) {
      clearTimeout(timer)
      timersRef.current.delete(id)
    }
    setItems((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const appendToast = useCallback(
    (entry: ToastItem, durationMs: number) => {
      setItems((prev) => {
        const next = [...prev, entry]
        if (next.length > 4) {
          for (const evicted of next.slice(0, next.length - 4)) {
            const oldTimer = timersRef.current.get(evicted.id)
            if (oldTimer) {
              clearTimeout(oldTimer)
              timersRef.current.delete(evicted.id)
            }
          }
        }
        return next.slice(-4)
      })
      const timer = setTimeout(() => dismiss(entry.id), durationMs)
      timersRef.current.set(entry.id, timer)
    },
    [dismiss],
  )

  const push = useCallback(
    (message: string, tone: ToastTone = 'default', options?: ToastPushOptions) => {
      const prepared = prepareToastMessage(message, tone)
      if (!prepared) return
      const duration = options?.durationMs ?? (options?.action ? 6500 : TOAST_DURATION_MS[tone])
      appendToast(
        {
          id: crypto.randomUUID(),
          title: options?.title?.trim() || TOAST_TITLE[tone],
          message: prepared,
          tone,
          ...(options?.action ? { action: options.action } : {}),
        },
        duration,
      )
    },
    [appendToast],
  )

  const pushError = useCallback(
    (error: unknown, fallback = 'Algo deu errado. Tente novamente.') => {
      const prepared = toUserFacingError(error, fallback)
      appendToast(
        { id: crypto.randomUUID(), title: TOAST_TITLE.error, message: prepared, tone: 'error' },
        TOAST_DURATION_MS.error,
      )
    },
    [appendToast],
  )

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const value = useMemo(() => ({ push, pushError }), [push, pushError])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed right-5 z-[90] flex w-[min(22rem,calc(100vw-2.5rem))] flex-col gap-2"
        style={{ bottom: bottomOffset }}
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={() => dismiss(item.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  )
}

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const Icon = item.tone === 'success' ? CheckCircle2 : item.tone === 'error' ? AlertCircle : Info

  return (
    <div
      role={item.tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'pointer-events-auto atlas-toast-enter atlas-surface flex items-start gap-3 rounded-xl border px-3.5 py-3 shadow-popover',
        item.tone === 'success' && 'border-success/30 bg-card text-text',
        item.tone === 'error' && 'border-danger/35 bg-card text-text',
        item.tone === 'default' && 'border-border bg-card text-text',
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
          item.tone === 'success' && 'bg-success-subtle text-success',
          item.tone === 'error' && 'bg-danger-subtle text-danger',
          item.tone === 'default' && 'bg-elevated text-muted',
        )}
      >
        <Icon className="h-4 w-4" aria-hidden />
      </span>

      <div className="min-w-0 flex-1">
        <p
          className={cn(
            'text-xs font-medium',
            item.tone === 'success' && 'text-success',
            item.tone === 'error' && 'text-danger',
            item.tone === 'default' && 'text-muted',
          )}
        >
          {item.title}
        </p>
        <p className="mt-0.5 text-[13px] leading-snug text-text">{item.message}</p>
        {item.action ? (
          <button
            type="button"
            className="mt-2 inline-flex items-center gap-1 rounded-md border border-border bg-elevated px-2.5 py-1 text-xs font-semibold text-text transition-colors hover:border-border-strong hover:bg-hover hover:text-ivory focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={() => {
              onDismiss()
              item.action?.onClick()
            }}
          >
            <span>{item.action.label}</span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <button
        type="button"
        aria-label="Fechar notificação"
        className="mt-0.5 rounded-lg p-1 text-muted transition-colors hover:bg-hover hover:text-text"
        onClick={onDismiss}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}
