import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Loader2, MoreHorizontal, X } from 'lucide-react'

/**
 * Atlas Studio — Primitivas Unificadas do AI Studio (Design System Centralizado).
 * Convergem diretamente sobre os tokens semânticos de `globals.css` e a geometria
 * arquitetônica Atlas Noir (piso tipográfico mínimo de 12 px, raios consistentes de 8/12 px,
 * contraste WCAG AA e restrição estrita do verde esmeralda à ação primária).
 */

export type StudioTone = 'neutral' | 'active' | 'success' | 'warning' | 'danger' | 'info'
export type StudioButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle'
export type StudioButtonSize = 'xs' | 'sm' | 'md'

export function StudioButton({
  children,
  onClick,
  variant = 'secondary',
  size = 'sm',
  disabled = false,
  loading = false,
  type = 'button',
  title,
  className = '',
  testId,
}: {
  children: ReactNode
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void
  variant?: StudioButtonVariant
  size?: StudioButtonSize
  disabled?: boolean
  loading?: boolean
  type?: 'button' | 'submit' | 'reset'
  title?: string
  className?: string
  testId?: string
}) {
  const variantClasses: Record<StudioButtonVariant, string> = {
    primary:
      'bg-accent text-on-accent font-semibold hover:bg-accent-hover active:bg-accent-pressed shadow-[inset_0_1px_0_rgb(255_255_255/0.24)]',
    secondary:
      'border border-border bg-elevated text-text font-medium hover:bg-hover hover:border-border-strong',
    subtle:
      'border border-border-soft bg-card text-muted hover:text-text hover:bg-elevated hover:border-border',
    ghost: 'text-muted hover:text-text hover:bg-hover/70 font-medium',
    danger:
      'border border-danger/35 bg-danger-subtle/85 text-danger font-medium hover:bg-danger-subtle hover:border-danger/60',
  }

  const sizeClasses: Record<StudioButtonSize, string> = {
    xs: 'h-8 px-2.5 text-xs gap-1.5 rounded-lg',
    sm: 'h-9 px-3.5 text-body-sm gap-1.5 rounded-lg',
    md: 'h-10 px-4 text-body gap-2 rounded-lg',
  }

  return (
    <button
      type={type}
      data-testid={testId}
      title={title}
      disabled={disabled || loading}
      onClick={onClick}
      className={`inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-150 ease-atlas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:cursor-not-allowed disabled:opacity-45 ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : null}
      {children}
    </button>
  )
}

export function StudioStatusBadge({
  label,
  tone = 'neutral',
  pulsing = false,
  compact = false,
  className = '',
}: {
  label: string
  tone?: StudioTone
  pulsing?: boolean
  compact?: boolean
  className?: string
}) {
  const toneClasses: Record<StudioTone, string> = {
    neutral: 'border-border-soft bg-elevated text-muted',
    active: 'border-accent/35 bg-accent-subtle text-accent',
    success: 'border-success/30 bg-accent-subtle/80 text-success',
    warning: 'border-caution/35 bg-caution-subtle text-caution',
    danger: 'border-danger/35 bg-danger-subtle text-danger',
    info: 'border-info/30 bg-info-subtle text-info',
  }

  const dotClasses: Record<StudioTone, string> = {
    neutral: 'bg-muted-2',
    active: 'bg-accent',
    success: 'bg-success',
    warning: 'bg-caution',
    danger: 'bg-danger',
    info: 'bg-info',
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border font-medium text-xs ${
        compact ? 'px-2 py-0.5 leading-4' : 'px-2.5 py-1 leading-4'
      } ${toneClasses[tone]} ${className}`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClasses[tone]} ${
          pulsing ? 'animate-pulse-dot' : ''
        }`}
      />
      <span>{label}</span>
    </span>
  )
}

export function StudioPanel({
  title,
  subtitle,
  actions,
  children,
  flush = false,
  className = '',
  testId,
}: {
  title?: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  children: ReactNode
  flush?: boolean
  className?: string
  testId?: string
}) {
  return (
    <section
      data-testid={testId}
      className={`rounded-xl border border-border-soft bg-card shadow-card ${className}`}
    >
      {title || actions ? (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft px-5 py-3.5">
          <div className="min-w-0">
            {title ? <h3 className="truncate text-body font-semibold tracking-[-0.01em] text-text">{title}</h3> : null}
            {subtitle ? <p className="mt-0.5 text-xs leading-relaxed text-muted">{subtitle}</p> : null}
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={flush ? '' : 'p-5'}>{children}</div>
    </section>
  )
}

export function StudioProgressBar({
  percent,
  indeterminate = false,
  tone = 'active',
  size = 'sm',
  label,
  valueLabel,
  className = '',
}: {
  percent?: number | null
  indeterminate?: boolean
  tone?: StudioTone
  size?: 'xs' | 'sm' | 'md'
  label?: string
  valueLabel?: string
  className?: string
}) {
  const hasRealPercent =
    !indeterminate && typeof percent === 'number' && Number.isFinite(percent)
  const clamped = hasRealPercent ? Math.max(0, Math.min(100, percent!)) : 0
  const barClasses: Record<StudioTone, string> = {
    neutral: 'bg-muted-2',
    active: 'bg-accent',
    success: 'bg-success',
    warning: 'bg-caution',
    danger: 'bg-danger',
    info: 'bg-info',
  }
  const heightClass = size === 'xs' ? 'h-1' : size === 'md' ? 'h-2' : 'h-1.5'

  return (
    <div className={`w-full ${className}`}>
      {label || valueLabel ? (
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="truncate text-muted">{label}</span>
          {valueLabel != null ? (
            <span className="shrink-0 font-semibold tabular-nums text-text">{valueLabel}</span>
          ) : hasRealPercent ? (
            <span className="shrink-0 font-semibold tabular-nums text-text">{Math.round(clamped)}%</span>
          ) : null}
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-label={label || 'Progresso'}
        aria-valuemin={hasRealPercent ? 0 : undefined}
        aria-valuemax={hasRealPercent ? 100 : undefined}
        aria-valuenow={hasRealPercent ? Math.round(clamped) : undefined}
        data-indeterminate={hasRealPercent ? 'false' : 'true'}
        className={`relative w-full overflow-hidden rounded-full bg-input ${heightClass}`}
      >
        {hasRealPercent ? (
          <div
            className={`h-full rounded-full transition-[width] duration-300 ease-out ${barClasses[tone]}`}
            style={{ width: `${clamped}%` }}
          />
        ) : (
          <div className={`h-full rounded-full atlas-progress-indeterminate ${barClasses[tone]}`} />
        )}
      </div>
    </div>
  )
}

export function StudioCardGenerationProgressOverlay({
  label,
  sublabel,
  percent = null,
  tone = 'active',
  hasMediaBehind = false,
  compact = false,
  testId,
}: {
  label: string
  sublabel?: string | null
  percent?: number | null
  tone?: StudioTone
  hasMediaBehind?: boolean
  compact?: boolean
  testId?: string
}) {
  const hasRealPercent = typeof percent === 'number' && Number.isFinite(percent)
  const clamped = hasRealPercent ? Math.max(0, Math.min(100, percent!)) : null
  const dotClasses: Record<StudioTone, string> = {
    neutral: 'bg-muted-2',
    active: 'bg-accent animate-pulse-dot',
    success: 'bg-success',
    warning: 'bg-caution animate-pulse-dot',
    danger: 'bg-danger',
    info: 'bg-info animate-pulse-dot',
  }
  const barClasses: Record<StudioTone, string> = {
    neutral: 'bg-muted-2',
    active: 'bg-accent',
    success: 'bg-success',
    warning: 'bg-caution',
    danger: 'bg-danger',
    info: 'bg-info',
  }

  return (
    <div
      data-testid={testId}
      className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col justify-end ${
        hasMediaBehind
          ? 'bg-gradient-to-t from-night/95 via-night/70 to-transparent pt-8'
          : 'inset-0 items-center justify-center bg-night/80'
      } ${compact ? 'p-2.5' : 'p-3'}`}
    >
      <div className="flex w-full flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClasses[tone]}`} />
            <span className="truncate text-xs font-semibold text-text">{label}</span>
          </div>
          {clamped != null ? (
            <span className="shrink-0 text-xs font-semibold tabular-nums text-text">
              {Math.round(clamped)}%
            </span>
          ) : null}
        </div>

        <div
          role="progressbar"
          aria-label={label}
          aria-valuemin={clamped != null ? 0 : undefined}
          aria-valuemax={clamped != null ? 100 : undefined}
          aria-valuenow={clamped != null ? Math.round(clamped) : undefined}
          data-indeterminate={clamped != null ? 'false' : 'true'}
          className="relative h-1 w-full overflow-hidden rounded-full bg-white/15"
        >
          {clamped != null ? (
            <div
              className={`h-full rounded-full transition-[width] duration-300 ease-out ${barClasses[tone]}`}
              style={{ width: `${clamped}%` }}
            />
          ) : (
            <div className={`h-full rounded-full atlas-progress-indeterminate ${barClasses[tone]}`} />
          )}
        </div>

        {sublabel ? <div className="truncate text-xs text-muted">{sublabel}</div> : null}
      </div>
    </div>
  )
}

export function StudioMetricTile({
  label,
  value,
  hint,
  tone = 'neutral',
  className = '',
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  tone?: StudioTone
  className?: string
}) {
  const valueTone: Record<StudioTone, string> = {
    neutral: 'text-text',
    active: 'text-accent',
    success: 'text-success',
    warning: 'text-caution',
    danger: 'text-danger',
    info: 'text-info',
  }
  return (
    <div
      className={`rounded-xl border border-border-soft bg-card px-4 py-3.5 shadow-card ${className}`}
    >
      <div className="truncate text-xs font-medium text-muted">{label}</div>
      <div className={`mt-1.5 truncate text-title font-semibold tabular-nums tracking-[-0.02em] ${valueTone[tone]}`}>
        {value}
      </div>
      {hint ? <div className="mt-1 truncate text-xs text-muted">{hint}</div> : null}
    </div>
  )
}

export function StudioSegmentedControl<T extends string>({
  value,
  onChange,
  options,
  size = 'sm',
  className = '',
}: {
  value: T
  onChange: (next: T) => void
  options: Array<{ value: T; label: string; icon?: ReactNode; count?: number }>
  size?: 'xs' | 'sm'
  className?: string
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex items-center rounded-lg border border-border-soft bg-input p-0.5 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center gap-1.5 rounded-md font-medium transition-colors duration-150 ${
              size === 'xs' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-xs'
            } ${
              active
                ? 'bg-elevated text-text shadow-card'
                : 'text-muted hover:text-text'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {typeof opt.count === 'number' ? (
              <span
                className={`text-xs tabular-nums ${
                  active ? 'text-accent' : 'text-muted'
                }`}
              >
                {opt.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

export function StudioCollapsible({
  title,
  subtitle,
  badge,
  defaultOpen = false,
  children,
  className = '',
  testId,
}: {
  title: ReactNode
  subtitle?: ReactNode
  badge?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
  className?: string
  testId?: string
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div
      data-testid={testId}
      className={`rounded-xl border border-border-soft bg-card ${className}`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-hover/35"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-body-sm font-semibold text-text">{title}</span>
            {badge}
          </div>
          {subtitle ? <div className="mt-0.5 truncate text-xs text-muted">{subtitle}</div> : null}
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-muted" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
        )}
      </button>
      {open ? <div className="border-t border-border-soft p-5">{children}</div> : null}
    </div>
  )
}

export function StudioEmptyState({
  icon,
  title,
  description,
  action,
  className = '',
}: {
  icon: ReactNode
  title: string
  description: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-input/60 px-6 py-12 text-center ${className}`}
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-border-soft bg-elevated text-muted">
        {icon}
      </div>
      <h4 className="mt-3 text-body font-semibold text-text">{title}</h4>
      <p className="mt-1 max-w-md text-body-sm leading-relaxed text-muted">{description}</p>
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  )
}

export function StudioModal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  maxWidth = 'max-w-3xl',
  testId,
}: {
  open: boolean
  title: ReactNode
  subtitle?: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  maxWidth?: string
  testId?: string
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div
      data-testid={testId}
      className="atlas-dialog-backdrop fixed inset-0 z-[95] flex items-center justify-center bg-overlay/80 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`atlas-dialog-panel flex max-h-[90vh] w-full ${maxWidth} flex-col overflow-hidden rounded-xl border border-border bg-card shadow-modal`}
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border-soft bg-topbar px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-body-lg font-semibold text-text">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-xs text-muted">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            title="Fechar (Esc)"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft bg-elevated text-muted transition-colors hover:bg-hover hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? (
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border-soft bg-topbar px-5 py-3">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}

export function StudioDrawer({
  open,
  title,
  subtitle,
  badge,
  onClose,
  onPrev,
  onNext,
  hasPrev = false,
  hasNext = false,
  positionLabel,
  widthClass = 'w-full max-w-[540px]',
  children,
  footer,
  testId,
}: {
  open: boolean
  title: ReactNode
  subtitle?: ReactNode
  badge?: ReactNode
  onClose: () => void
  onPrev?: () => void
  onNext?: () => void
  hasPrev?: boolean
  hasNext?: boolean
  positionLabel?: string
  widthClass?: string
  children: ReactNode
  footer?: ReactNode
  testId?: string
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName?.toLowerCase()
      const isEditing = tag === 'input' || tag === 'textarea' || tag === 'select'
      if (ev.key === 'Escape') {
        onClose()
      } else if (!isEditing && ev.key === 'ArrowLeft' && onPrev && hasPrev) {
        ev.preventDefault()
        onPrev()
      } else if (!isEditing && ev.key === 'ArrowRight' && onNext && hasNext) {
        ev.preventDefault()
        onNext()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, onPrev, onNext, hasPrev, hasNext])

  if (!open) return null

  return createPortal(
    <div
      data-testid={testId}
      className="atlas-dialog-backdrop fixed inset-0 z-[90] flex justify-end bg-overlay/65"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`atlas-drawer-panel flex h-full ${widthClass} flex-col border-l border-border bg-sidebar shadow-modal`}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border-soft bg-topbar px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-body font-semibold text-text">{title}</h3>
              {badge}
            </div>
            {subtitle ? <p className="mt-0.5 truncate text-xs text-muted">{subtitle}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onPrev || onNext ? (
              <div className="mr-1 flex items-center gap-1 rounded-lg border border-border-soft bg-input p-0.5">
                <button
                  type="button"
                  disabled={!hasPrev}
                  onClick={onPrev}
                  aria-label="Item anterior"
                  title="Anterior (←)"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-text disabled:opacity-30"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                {positionLabel ? (
                  <span className="px-1.5 text-xs tabular-nums text-muted">{positionLabel}</span>
                ) : null}
                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={onNext}
                  aria-label="Próximo item"
                  title="Próximo (→)"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-text disabled:opacity-30"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar inspetor"
              title="Fechar inspetor (Esc)"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft bg-elevated text-muted hover:bg-hover hover:text-text"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? (
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border-soft bg-topbar px-5 py-3">
            {footer}
          </footer>
        ) : null}
      </aside>
    </div>,
    document.body,
  )
}

export interface StudioMenuItem {
  id: string
  label: string
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}

export function StudioDropdownMenu({
  items,
  align = 'right',
  ariaLabel = 'Mais ações',
}: {
  items: StudioMenuItem[]
  align?: 'left' | 'right'
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState<{ top: number; left: number; minWidth: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const visible = items.filter(Boolean)

  useEffect(() => {
    if (!open) return

    const updatePosition = () => {
      const btn = triggerRef.current
      if (!btn) return
      const rect = btn.getBoundingClientRect()
      const menuEl = menuRef.current
      const menuW = Math.max(216, menuEl?.offsetWidth ?? 228)
      const estimatedH = menuEl?.offsetHeight || Math.min(360, visible.length * 36 + 12)
      const margin = 8
      const gap = 6

      const spaceBelow = window.innerHeight - rect.bottom - margin
      const spaceAbove = rect.top - margin
      const openUpward = spaceBelow < estimatedH && spaceAbove > spaceBelow

      let top = openUpward ? rect.top - estimatedH - gap : rect.bottom + gap
      top = Math.max(margin, Math.min(window.innerHeight - estimatedH - margin, top))

      let left = align === 'right' ? rect.right - menuW : rect.left
      left = Math.max(margin, Math.min(window.innerWidth - menuW - margin, left))

      setCoords({ top, left, minWidth: 216 })
    }

    updatePosition()
    const rafId = window.requestAnimationFrame(updatePosition)

    const onDown = (ev: MouseEvent) => {
      const target = ev.target as Node
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false)
    }
    const onViewportChange = () => updatePosition()
    const onAnyScroll = (ev: Event) => {
      if (menuRef.current && ev.target instanceof Node && menuRef.current.contains(ev.target)) return
      setOpen(false)
    }

    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onAnyScroll, true)
    return () => {
      window.cancelAnimationFrame(rafId)
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onAnyScroll, true)
    }
  }, [open, align, visible.length])

  if (visible.length === 0) return null

  return (
    <div className="relative inline-flex shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft bg-elevated text-muted transition-colors hover:border-border-strong hover:bg-hover hover:text-text"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              onClick={(e) => e.stopPropagation()}
              style={
                coords
                  ? { top: `${coords.top}px`, left: `${coords.left}px`, minWidth: `${coords.minWidth}px` }
                  : { top: '-9999px', left: '-9999px', minWidth: '216px' }
              }
              className="atlas-pop fixed z-[120] max-h-[min(70vh,360px)] max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl border border-border bg-elevated p-1 shadow-popover"
            >
              {visible.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false)
                    item.onSelect()
                  }}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors disabled:opacity-40 ${
                    item.danger
                      ? 'text-danger hover:bg-danger-subtle/70'
                      : 'text-text hover:bg-hover'
                  }`}
                >
                  {item.icon ? <span className="shrink-0 opacity-80">{item.icon}</span> : null}
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}
