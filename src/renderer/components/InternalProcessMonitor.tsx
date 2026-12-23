import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react'
import {
  formatProcessElapsed,
  type InternalProcessRecord,
  type InternalProcessSnapshot,
  type InternalProcessStatus,
} from '@shared/processSupervisor'
import { getAtlasApi } from '../lib/api'

const STATUS_META: Record<
  InternalProcessStatus,
  { label: string; badgeCls: string }
> = {
  running: {
    label: 'Executando',
    badgeCls: 'border-accent/35 bg-accent-subtle text-accent',
  },
  completed: {
    label: 'Concluído',
    badgeCls: 'border-info/35 bg-info-subtle text-info',
  },
  failed: {
    label: 'Falhou',
    badgeCls: 'border-danger/35 bg-danger-subtle text-danger',
  },
  timed_out: {
    label: 'Timeout',
    badgeCls: 'border-caution/35 bg-caution-subtle text-caution',
  },
  cancelled: {
    label: 'Cancelado',
    badgeCls: 'border-border-soft bg-elevated text-muted',
  },
  orphan_detected: {
    label: 'Órfão detectado',
    badgeCls: 'border-caution/35 bg-caution-subtle text-caution',
  },
}

export function useInternalProcessSnapshot() {
  const api = getAtlasApi()
  const [snapshot, setSnapshot] = useState<InternalProcessSnapshot | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  async function refresh() {
    try {
      const next = await api.system.listProcesses()
      setSnapshot(next)
    } catch {
      /* ignora se IPC indisponível */
    }
  }

  useEffect(() => {
    void refresh()
    const unsub = api.system.onProcessesUpdated((next) => {
      setSnapshot(next)
    })
    return unsub
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const hasActive = (snapshot?.activeCount ?? 0) > 0
  useEffect(() => {
    if (!hasActive) return
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [hasActive])

  return { snapshot, nowMs, refresh }
}

function ProcessRow({
  item,
  nowMs,
  developerMode,
  onCancel,
}: {
  item: InternalProcessRecord
  nowMs: number
  developerMode: boolean
  onCancel: (id: string) => void
}) {
  const [expanded, setExpanded] = useState(
    developerMode && (item.status === 'running' || item.status === 'failed' || item.status === 'timed_out'),
  )
  const meta = STATUS_META[item.status]
  const liveElapsedMs =
    item.status === 'running'
      ? Math.max(item.elapsedMs, nowMs - Date.parse(item.startedAt))
      : item.elapsedMs

  const hasTechnicalDetails = Boolean(
    item.stdoutTail.trim() ||
      item.stderrTail.trim() ||
      item.argsSummary ||
      item.errorMessage ||
      item.diagnosticHint,
  )

  return (
    <div className="rounded-lg border border-border-soft bg-bg/70 p-3 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {item.status === 'running' ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
            ) : item.status === 'completed' ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-info" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
            )}
            <span className="truncate font-semibold text-text">{item.label}</span>
            <span className={`rounded-md border px-2 py-0.5 text-xs font-medium ${meta.badgeCls}`}>
              {meta.label}
            </span>
            <span className="rounded bg-elevated px-1.5 py-0.5 text-xs text-muted">
              {item.agentOrService}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted">
            <span className="truncate">{item.stageLabel}</span>
            <span className="inline-flex items-center gap-1 tabular-nums text-text">
              <Clock className="h-3 w-3 text-muted-2" />
              {formatProcessElapsed(liveElapsedMs)}
            </span>
            {developerMode && item.pid ? (
              <span className="font-mono text-xs text-muted-2">PID {item.pid}</span>
            ) : null}
            {item.windowsHidden ? (
              <span className="inline-flex items-center gap-1 text-xs text-accent">
                <ShieldCheck className="h-3 w-3" />
                Silencioso
              </span>
            ) : null}
          </div>

          {item.progressPercent != null && item.status === 'running' ? (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-input">
              <div
                className="h-full rounded-full bg-accent transition-all duration-300"
                style={{ width: `${Math.max(2, Math.min(100, item.progressPercent))}%` }}
              />
            </div>
          ) : null}

          {item.errorMessage ? (
            <div className="mt-2 rounded-lg border border-danger/35 bg-danger-subtle px-2.5 py-1.5 text-xs text-danger">
              <strong>Erro:</strong> {item.errorMessage}
            </div>
          ) : null}

          {item.diagnosticHint ? (
            <div className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-caution/35 bg-caution-subtle px-2.5 py-1.5 text-xs text-caution">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-caution" />
              <span>{item.diagnosticHint}</span>
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {item.status === 'running' && item.cancellable ? (
            <button
              type="button"
              onClick={() => onCancel(item.id)}
              title="Encerrar com segurança este processo e seus processos filhos"
              className="inline-flex items-center gap-1 rounded-md border border-danger/35 bg-danger-subtle px-2 py-1 text-xs font-medium text-danger hover:bg-danger/20"
            >
              <Square className="h-3 w-3" />
              Cancelar
            </button>
          ) : null}

          {hasTechnicalDetails ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-border-soft bg-elevated px-2 py-1 text-xs font-medium text-muted hover:bg-hover hover:text-text"
            >
              {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              Logs
            </button>
          ) : null}
        </div>
      </div>

      {expanded ? (
        <div className="mt-2.5 space-y-2 rounded-lg border border-border-soft bg-night p-2.5 font-mono text-xs text-muted">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>
              <strong className="text-text">Executável:</strong> {item.command}
            </span>
            {item.pid ? (
              <span>
                <strong className="text-text">PID:</strong> {item.pid}
              </span>
            ) : null}
            <span>
              <strong className="text-text">Código:</strong> {item.exitCode ?? '—'}
            </span>
            <span>
              <strong className="text-text">Oculto:</strong> {item.windowsHidden ? 'sim' : 'interativo'}
            </span>
          </div>
          {item.argsSummary ? (
            <div className="break-all text-muted-2">
              <strong className="text-text">Args:</strong> {item.argsSummary}
            </div>
          ) : null}
          {item.stderrTail.trim() ? (
            <div>
              <div className="mb-0.5 font-sans text-xs font-medium text-danger">
                stderr
              </div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded bg-danger-subtle/60 p-2 text-xs text-danger">
                {item.stderrTail.trim()}
              </pre>
            </div>
          ) : null}
          {item.stdoutTail.trim() ? (
            <div>
              <div className="mb-0.5 font-sans text-xs font-medium text-accent">
                stdout
              </div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded bg-bg p-2 text-xs text-text">
                {item.stdoutTail.trim()}
              </pre>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function InternalProcessMonitorList({
  compact = false,
  maxItems = 20,
}: {
  compact?: boolean
  maxItems?: number
}) {
  const api = getAtlasApi()
  const { snapshot, nowMs, refresh } = useInternalProcessSnapshot()
  const processes = (snapshot?.processes ?? []).slice(0, maxItems)
  const devMode = Boolean(snapshot?.developerDiagnosticsMode)

  async function handleCancel(id: string) {
    try {
      await api.system.cancelProcess(id)
      await refresh()
    } catch {
      /* ignore */
    }
  }

  async function handleClear() {
    try {
      await api.system.clearProcessHistory()
      await refresh()
    } catch {
      /* ignore */
    }
  }

  return (
    <div data-testid="internal-process-monitor" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-ivory">
            <Activity className="h-4 w-4 text-muted" />
            Monitor de processos
          </span>
          <span className="rounded-md border border-accent/30 bg-accent-subtle px-2 py-0.5 text-xs font-medium tabular-nums text-accent">
            {snapshot?.activeCount ?? 0} ativo(s)
          </span>
          {devMode ? (
            <span className="rounded-md border border-gold-line bg-gold-subtle px-2 py-0.5 text-xs font-medium text-gold">
              Diagnóstico Dev
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-soft bg-elevated px-2.5 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text"
          >
            <RefreshCw className="h-3 w-3" />
            Atualizar
          </button>
          {processes.some((p) => p.status !== 'running') ? (
            <button
              type="button"
              onClick={() => void handleClear()}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-soft bg-elevated px-2.5 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text"
            >
              <Trash2 className="h-3 w-3" />
              Limpar
            </button>
          ) : null}
        </div>
      </div>

      {(snapshot?.orphanWarnings?.length ?? 0) > 0 ? (
        <div className="space-y-1">
          {snapshot!.orphanWarnings.map((warn, i) => (
            <div
              key={i}
              className="flex items-start gap-2 rounded-lg border border-caution/35 bg-caution-subtle px-2.5 py-2 text-xs text-caution"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{warn}</span>
            </div>
          ))}
        </div>
      ) : null}

      {processes.length === 0 ? (
        <div className="rounded-lg border border-border-soft bg-bg/60 px-3.5 py-3 text-xs leading-relaxed text-muted">
          Nenhum processo interno registrado ainda. Todos os agentes e serviços (Antigravity, Codex,
          FlowPilot, MCP, FFmpeg, Whisper e OCR) executam silenciosamente sem abrir janelas de terminal.
        </div>
      ) : (
        <div className={`flex flex-col gap-2 ${compact ? 'max-h-[420px] overflow-y-auto pr-1' : ''}`}>
          {processes.map((item) => (
            <ProcessRow
              key={item.id}
              item={item}
              nowMs={nowMs}
              developerMode={devMode}
              onCancel={(id) => void handleCancel(id)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

export function InternalProcessMonitorButton() {
  const { snapshot, nowMs } = useInternalProcessSnapshot()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  const activeList = (snapshot?.processes ?? []).filter((p) => p.status === 'running')
  const primaryActive = activeList[0] ?? null
  const recentFailure = !primaryActive
    ? (snapshot?.processes ?? []).find(
        (p) => p.status === 'failed' || p.status === 'timed_out',
      ) ?? null
    : null

  const activeElapsed = primaryActive
    ? formatProcessElapsed(Math.max(primaryActive.elapsedMs, nowMs - Date.parse(primaryActive.startedAt)))
    : null

  // Sem nada rodando nem falha recente, o histórico fica em Configurações.
  if (!open && !primaryActive && !recentFailure && !snapshot?.developerDiagnosticsMode) return null

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="topbar-process-monitor-btn"
        onClick={() => setOpen((v) => !v)}
        title="Monitor de agentes e processos internos em segundo plano"
        className={`atlas-press inline-flex h-8.5 items-center gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
          primaryActive
            ? 'border-transparent bg-elevated text-text hover:bg-hover'
            : recentFailure
              ? 'border-caution/35 bg-caution-subtle text-caution hover:bg-caution/20'
              : 'border-transparent text-muted hover:bg-elevated hover:text-text'
        }`}
      >
        {primaryActive ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            <span className="hidden max-w-[160px] truncate md:inline">{primaryActive.label}</span>
            <span className="tabular-nums text-xs text-accent">{activeElapsed}</span>
            {activeList.length > 1 ? (
              <span className="rounded bg-accent/20 px-1.5 py-0.5 text-xs font-semibold leading-none">
                +{activeList.length - 1}
              </span>
            ) : null}
          </>
        ) : (
          <>
            <Terminal className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Processos</span>
            {snapshot?.developerDiagnosticsMode ? (
              <span className="rounded bg-gold-subtle px-1.5 py-0.5 text-[11px] font-medium leading-none text-gold">
                DEV
              </span>
            ) : null}
          </>
        )}
      </button>

      {open ? (
        <div className="atlas-pop fixed right-4 top-14 z-[70] w-[min(560px,calc(100vw-2rem))] rounded-xl border border-border bg-card p-4 shadow-popover">
          <InternalProcessMonitorList compact maxItems={25} />
        </div>
      ) : null}
    </div>
  )
}
