import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '../../lib/utils'
import { AtlasButton } from './AtlasButton'

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

/** Foco entra no diálogo, Tab fica preso nele, Esc fecha e o foco volta para quem abriu. */
function useDialogFocus(open: boolean, onClose: () => void) {
  const panelRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement | null
    const panel = panelRef.current
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? panel)?.focus({ preventScroll: true })

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation()
        onCloseRef.current()
        return
      }
      if (ev.key !== 'Tab' || !panel) return
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (items.length === 0) return
      const head = items[0]
      const tail = items[items.length - 1]
      if (ev.shiftKey && document.activeElement === head) {
        ev.preventDefault()
        tail.focus()
      } else if (!ev.shiftKey && document.activeElement === tail) {
        ev.preventDefault()
        head.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      previous?.focus?.({ preventScroll: true })
    }
  }, [open])

  return panelRef
}

type DialogProps = {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
}

/**
 * Modal único do sistema. Largura por conteúdo (`size`) e altura até 88 % da janela — evita o assistente
 * espremido em ~450 px numa tela de 1080 (problema U5).
 */
export function AtlasDialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}: DialogProps & { size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const panelRef = useDialogFocus(open, onClose)
  const titleId = useId()
  const descId = useId()
  if (!open) return null
  const width = { sm: 'max-w-md', md: 'max-w-2xl', lg: 'max-w-4xl', xl: 'max-w-6xl' }[size]
  return createPortal(
    <div className="atlas-dialog-backdrop fixed inset-0 z-[95] flex items-center justify-center bg-night/80 p-4 sm:p-8" onClick={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'atlas-dialog-panel flex max-h-[88vh] w-full flex-col overflow-hidden rounded-xl border border-border bg-card shadow-modal outline-none',
          width,
        )}
      >
        <DialogHeader titleId={titleId} descId={descId} title={title} description={description} onClose={onClose} />
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border-soft bg-topbar/40 px-5 py-3.5">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  )
}

/** Gaveta lateral: largura mínima de 440 px para não espremer métricas (problema C6). */
export function AtlasDrawer({ open, onClose, title, description, children, footer }: DialogProps) {
  const panelRef = useDialogFocus(open, onClose)
  const titleId = useId()
  const descId = useId()
  if (!open) return null
  return createPortal(
    <div className="atlas-dialog-backdrop fixed inset-0 z-[95] flex justify-end bg-night/70" onClick={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="atlas-drawer-panel flex h-full w-full max-w-[min(560px,100vw)] min-w-[min(440px,100vw)] flex-col border-l border-border bg-card shadow-modal outline-none"
      >
        <DialogHeader titleId={titleId} descId={descId} title={title} description={description} onClose={onClose} />
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer ? <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border-soft px-6 py-4">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  )
}

function DialogHeader({
  titleId,
  descId,
  title,
  description,
  onClose,
}: {
  titleId: string
  descId: string
  title: ReactNode
  description?: ReactNode
  onClose: () => void
}) {
  return (
    <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border-soft bg-topbar/60 px-5 py-4">
      <div className="min-w-0">
        <h2 id={titleId} className="text-[16px] font-semibold tracking-[-0.01em] text-ivory">
          {title}
        </h2>
        {description ? (
          <p id={descId} className="mt-1 text-xs leading-relaxed text-muted">
            {description}
          </p>
        ) : null}
      </div>
      <AtlasButton variant="ghost" size="sm" label="Fechar (Esc)" icon={<X aria-hidden className="h-4 w-4" />} onClick={onClose} />
    </header>
  )
}
