import { useEffect, useState } from 'react'
import { ChevronRight, RefreshCw } from 'lucide-react'
import type { AtlasAiStatusView } from '@shared/atlasAiStatus'
import { sidebarUpdateMonitorLine } from '@shared/updates'
import { useAppUpdate } from '../hooks/useAppUpdate'
import { cn } from '../lib/utils'

const kindDot: Record<AtlasAiStatusView['kind'], string> = {
  connected: 'bg-success',
  connecting: 'bg-accent/80',
  attention: 'bg-warning',
  disconnected: 'border border-muted-2 bg-transparent',
}

const toneDot: Record<ReturnType<typeof sidebarUpdateMonitorLine>['tone'], string> = {
  ok: 'bg-success',
  warn: 'bg-warning',
  busy: 'bg-accent animate-pulse',
  muted: 'border border-muted-2 bg-transparent',
}

/** Re-renderiza a cada 30 s para o "verificado há N min" acompanhar o relógio. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

const kindText: Record<AtlasAiStatusView['kind'], string> = {
  connected: 'text-muted',
  connecting: 'text-muted',
  attention: 'text-warning',
  disconnected: 'text-muted',
}

export function AtlasAiStatusCard({
  view,
  onClick,
  compact = false,
}: {
  view: AtlasAiStatusView
  onClick?: () => void
  compact?: boolean
}) {
  const { status, busy, check } = useAppUpdate()
  const nowMs = useMinuteClock()
  const updateLine = sidebarUpdateMonitorLine(status, nowMs)
  const checking = status?.state === 'checking' || busy
  const live = view.kind === 'connected' || view.kind === 'connecting'
  // Monitor permanente: a linha de atualização fica sempre visível (estado + última verificação).
  const checkDisabled = checking || status?.state === 'dev'

  if (compact) {
    return (
      <div className="flex flex-col gap-1">
        <button
          type="button"
          data-tour="ai"
          title={view.compactLabel}
          aria-label={view.compactLabel}
          onClick={onClick}
          className={cn(
            'relative flex h-9 w-full items-center justify-center overflow-hidden rounded-lg border transition-colors',
            live
              ? 'border-accent/25 bg-card hover:bg-hover'
              : 'border-border-soft bg-card hover:bg-hover',
          )}
        >
          <span aria-hidden className="text-body-sm font-semibold text-text [font-stretch:80%]">IA</span>
          <span
            className={cn('absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full', kindDot[view.kind])}
          />
        </button>
        <button
          type="button"
          data-testid="sidebar-update-monitor"
          title={`${updateLine.label}. ${updateLine.title}`}
          aria-label={`Verificar atualização. ${updateLine.label}`}
          disabled={checkDisabled}
          onClick={() => void check()}
          className="relative flex h-8 w-full items-center justify-center rounded-lg border border-border-soft bg-card text-muted transition-colors hover:border-border hover:bg-hover hover:text-text disabled:opacity-60"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', checking && 'animate-spin')} />
          <span className={cn('absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full', toneDot[updateLine.tone])} />
        </button>
      </div>
    )
  }

  return (
    <div className="overflow-hidden">
      <button
        type="button"
        data-tour="ai"
        title={view.tooltip}
        aria-label={view.compactLabel}
        onClick={onClick}
        className="flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left transition-colors hover:bg-card"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-medium tracking-[-0.01em] text-text">
              {view.title}
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5">
            <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', kindDot[view.kind])} />
            <span className={cn('truncate text-xs', kindText[view.kind])}>{view.statusLabel}</span>
          </div>
        </div>
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-2" />
      </button>

      <div
        data-testid="sidebar-update-monitor"
        className="flex items-center gap-2 px-2.5 py-1"
      >
        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', toneDot[updateLine.tone])} aria-hidden />
        <p
          className={cn(
            'min-w-0 flex-1 truncate text-xs tabular-nums',
            updateLine.tone === 'ok' && 'text-success',
            updateLine.tone === 'warn' && 'text-warning',
            updateLine.tone === 'busy' && 'text-accent',
            updateLine.tone === 'muted' && 'text-muted',
          )}
          title={updateLine.title}
        >
          {updateLine.label}
        </p>
        <button
          type="button"
          disabled={checkDisabled}
          onClick={() => void check()}
          title="Verificar atualização agora"
          aria-label="Verificar atualização agora"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:text-disabled"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', checking && 'animate-spin')} />
        </button>
      </div>
    </div>
  )
}
