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
    badgeCls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
  },
  completed: {
    label: 'Concluído',
    badgeCls: 'border-sky-500/35 bg-sky-500/10 text-sky-200',
  },
  failed: {
    label: 'Falhou',
    badgeCls: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
  },
  timed_out: {
    label: 'Timeout',
    badgeCls: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
  },
  cancelled: {
    label: 'Cancelado',
    badgeCls: 'border-slate-500/35 bg-slate-500/15 text-slate-300',
  },
  orphan_detected: {
    label: 'Órfão detectado',
    badgeCls: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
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
    <div className="rounded-xl border border-white/10 bg-[#081014] p-3 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {item.status === 'running' ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-400" />
            ) : item.status === 'completed' ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
            )}
            <span className="truncate font-semibold text-white">{item.label}</span>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeCls}`}>
              {meta.label}
            </span>
            <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300">
              {item.agentOrService}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
            <span className="truncate">{item.stageLabel}</span>
            <span className="inline-flex items-center gap-1 tabular-nums text-slate-300">
              <Clock className="h-3 w-3 text-slate-400" />
              {formatProcessElapsed(liveElapsedMs)}
            </span>
            {developerMode && item.pid ? (
              <span className="font-mono text-[10px] text-slate-400">PID {item.pid}</span>
            ) : null}
            {item.windowsHidden ? (
              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300/90">
                <ShieldCheck className="h-3 w-3" />
                Silencioso
              </span>
            ) : null}
          </div>

          {item.progressPercent != null && item.status === 'running' ? (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                style={{ width: `${Math.max(2, Math.min(100, item.progressPercent))}%` }}
              />
            </div>
          ) : null}

          {item.errorMessage ? (
            <div className="mt-2 rounded-lg border border-rose-500/30 bg-rose-950/30 px-2.5 py-1.5 text-[11px] text-rose-200">
              <strong>Erro:</strong> {item.errorMessage}
            </div>
          ) : null}

          {item.diagnosticHint ? (
            <div className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-950/25 px-2.5 py-1.5 text-[11px] text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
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
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/25"
            >
              <Square className="h-3 w-3" />
              Cancelar
            </button>
          ) : null}

          {hasTechnicalDetails ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] font-medium text-slate-300 hover:bg-white/10"
            >
              {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              Logs técnicos
            </button>
          ) : null}
        </div>
      </div>

      {expanded ? (
        <div className="mt-2.5 space-y-2 rounded-lg border border-white/10 bg-black/55 p-2.5 font-mono text-[10px] text-slate-300">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-400">
            <span>
              <strong>Executável:</strong> {item.command}
            </span>
            {item.pid ? (
              <span>
                <strong>PID:</strong> {item.pid}
              </span>
            ) : null}
            <span>
              <strong>Código:</strong> {item.exitCode ?? '—'}
            </span>
            <span>
              <strong>Oculto:</strong> {item.windowsHidden ? 'sim' : 'interativo'}
            </span>
          </div>
          {item.argsSummary ? (
            <div className="break-all text-slate-400">
              <strong>Args:</strong> {item.argsSummary}
            </div>
          ) : null}
          {item.stderrTail.trim() ? (
            <div>
              <div className="mb-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide text-rose-300">
                stderr
              </div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded bg-rose-950/20 p-2 text-[10px] text-rose-100">
                {item.stderrTail.trim()}
              </pre>
            </div>
          ) : null}
          {item.stdoutTail.trim() ? (
            <div>
              <div className="mb-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                stdout
              </div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded bg-black/50 p-2 text-[10px] text-slate-200">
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
    <div data-testid="internal-process-monitor" className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            Execução Silenciosa & Monitor de Processos
          </span>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
            {snapshot?.activeCount ?? 0} ativo(s)
          </span>
          {devMode ? (
            <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
              Modo Diagnóstico Dev ativo
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] font-medium text-slate-300 hover:bg-white/10"
          >
            <RefreshCw className="h-3 w-3" />
            Atualizar
          </button>
          {processes.some((p) => p.status !== 'running') ? (
            <button
              type="button"
              onClick={() => void handleClear()}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] font-medium text-slate-300 hover:bg-white/10"
            >
              <Trash2 className="h-3 w-3" />
              Limpar histórico
            </button>
          ) : null}
        </div>
      </div>

      {(snapshot?.orphanWarnings?.length ?? 0) > 0 ? (
        <div className="space-y-1">
          {snapshot!.orphanWarnings.map((warn, i) => (
            <div
              key={i}
              className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-950/25 px-2.5 py-1.5 text-[11px] text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{warn}</span>
            </div>
          ))}
        </div>
      ) : null}

      {processes.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-[#081014] px-3 py-3 text-xs text-slate-400">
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

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="topbar-process-monitor-btn"
        onClick={() => setOpen((v) => !v)}
        title="Monitor de agentes e processos internos em segundo plano"
        className={`atlas-press inline-flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors ${
          primaryActive
            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/20'
            : recentFailure
              ? 'border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15'
              : 'border-border-soft bg-surface/60 text-muted hover:bg-hover hover:text-text'
        }`}
      >
        {primaryActive ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
            <span className="hidden max-w-[170px] truncate md:inline">{primaryActive.label}</span>
            <span className="tabular-nums text-[11px] text-emerald-300">{activeElapsed}</span>
            {activeList.length > 1 ? (
              <span className="rounded-full bg-emerald-500/25 px-1.5 py-0.5 text-[10px] font-semibold">
                +{activeList.length - 1}
              </span>
            ) : null}
          </>
        ) : (
          <>
            <Terminal className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Processos</span>
            {snapshot?.developerDiagnosticsMode ? (
              <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-semibold text-amber-200">
                DEV
              </span>
            ) : null}
          </>
        )}
      </button>

      {open ? (
        <div className="fixed right-4 top-16 z-[70] w-[min(560px,calc(100vw-2rem))] rounded-2xl border border-white/15 bg-[#0b1216] p-4 shadow-2xl shadow-black/60">
          <InternalProcessMonitorList compact maxItems={25} />
        </div>
      ) : null}
    </div>
  )
}
