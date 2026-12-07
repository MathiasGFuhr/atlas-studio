import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Clock,
  History,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'
import type { AiStudioIpcRunSummary } from '@shared/aiStudio/ipcTypes'
import {
  StudioButton,
  StudioDrawer,
  StudioSegmentedControl,
  StudioStatusBadge,
} from './studioDesign'
import {
  resolveHubRunOccurrences,
  type HubRunOccurrenceItem,
  type HubRunOccurrencesViewModel,
} from './studioDomain'

export function StudioHubOccurrencePill({
  occurrences,
  compact = false,
  onOpen,
}: {
  occurrences: HubRunOccurrencesViewModel
  compact?: boolean
  onOpen: () => void
}) {
  const indicator = occurrences.cardIndicator
  // Ocorrências já resolvidas ficam acessíveis no menu (•••) "Histórico de ocorrências" sem poluir o card
  if (!indicator || indicator.kind === 'resolved_history') return null

  const styleByKind =
    indicator.kind === 'action_required'
      ? 'border-warning/35 bg-warning-subtle/35 text-warning hover:border-warning/55 hover:bg-warning-subtle/55'
      : indicator.kind === 'auto_recovering'
        ? 'border-info/30 bg-info-subtle/30 text-info hover:border-info/50 hover:bg-info-subtle/45'
        : 'border-border-soft bg-elevated/55 text-muted hover:border-border hover:bg-hover/60 hover:text-text'

  return (
    <button
      type="button"
      data-testid="hub-card-occurrences-trigger"
      data-occurrence-kind={indicator.kind}
      title={indicator.tooltip}
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
      className={`inline-flex max-w-full items-center justify-between gap-1.5 rounded-lg border transition-colors ${
        compact ? 'px-2 py-0.5 text-xs' : 'w-full px-2.5 py-1.5 text-xs'
      } ${styleByKind}`}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        {indicator.kind === 'action_required' ? (
          occurrences.hasActiveCostGuard ? (
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          )
        ) : indicator.kind === 'auto_recovering' ? (
          <RefreshCw className="h-3 w-3 shrink-0 animate-spin" />
        ) : (
          <History className="h-3 w-3 shrink-0" />
        )}
        <span className="truncate font-medium">{indicator.label}</span>
        {!compact && indicator.secondaryLabel ? (
          <span className="shrink-0 text-xs opacity-80">· {indicator.secondaryLabel}</span>
        ) : null}
      </span>
      {!compact ? (
        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs opacity-80">
          <span>Detalhes</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </span>
      ) : null}
    </button>
  )
}

type OccurrenceFilter = 'all' | 'action_required' | 'auto_recovering' | 'resolved'

function formatOccurrenceTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return iso
  try {
    return new Date(ms).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    return iso
  }
}

function statusBadgeProps(item: HubRunOccurrenceItem): {
  label: string
  tone: 'warning' | 'info' | 'success'
} {
  if (item.status === 'action_required') {
    return { label: 'Atenção necessária', tone: 'warning' }
  }
  if (item.status === 'auto_recovering') {
    return { label: 'Recuperação automática', tone: 'info' }
  }
  return { label: 'Resolvida', tone: 'success' }
}

export function StudioHubOccurrencesContent({
  item,
}: {
  item: AiStudioIpcRunSummary
}) {
  const [filter, setFilter] = useState<OccurrenceFilter>('all')

  const occ = useMemo(() => resolveHubRunOccurrences(item), [item])

  const filteredItems = useMemo(() => {
    if (filter === 'all') return occ.items
    return occ.items.filter((entry) => entry.status === filter)
  }, [occ, filter])

  return (
    <div
      data-testid="hub-occurrences-drawer-content"
      className="flex flex-col gap-4"
    >
      {/* Destaque de proteção ativa contra custo inesperado (mantém o usuário protegido sem poluir o card) */}
      {occ.hasActiveCostGuard ? (
        <div
          data-testid="hub-occurrences-cost-guard-banner"
          className="rounded-xl border border-warning/40 bg-warning-subtle/40 p-3.5 text-xs"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="font-semibold text-text">
                Proteção contra custo inesperado ativa
              </div>
              <p className="leading-relaxed text-muted">
                O Atlas pausou automaticamente a fila ao detectar que a modalidade gratuita passou a exigir créditos. Nenhum gasto adicional não autorizado será realizado até sua decisão dentro da produção.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Resumo dos 3 estados distintos */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-border-soft bg-topbar/60 px-3 py-2.5">
          <div className="text-xs font-medium text-muted">Atenção necessária</div>
          <div
            className={`mt-0.5 text-base font-semibold tabular-nums ${
              occ.actionRequiredCount > 0 ? 'text-warning' : 'text-muted-2'
            }`}
          >
            {occ.actionRequiredCount}
          </div>
        </div>
        <div className="rounded-lg border border-border-soft bg-topbar/60 px-3 py-2.5">
          <div className="text-xs font-medium text-muted">Em recuperação</div>
          <div
            className={`mt-0.5 text-base font-semibold tabular-nums ${
              occ.autoRecoveringCount > 0 ? 'text-info' : 'text-muted-2'
            }`}
          >
            {occ.autoRecoveringCount}
          </div>
        </div>
        <div className="rounded-lg border border-border-soft bg-topbar/60 px-3 py-2.5">
          <div className="text-xs font-medium text-muted">Resolvidas</div>
          <div
            className={`mt-0.5 text-base font-semibold tabular-nums ${
              occ.resolvedCount > 0 ? 'text-success' : 'text-muted-2'
            }`}
          >
            {occ.resolvedCount}
          </div>
        </div>
      </div>

      {/* Filtro por categoria de ocorrência */}
      <StudioSegmentedControl
        size="xs"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: 'Todas', count: occ.totalCount },
          {
            value: 'action_required',
            label: 'Atenção',
            count: occ.actionRequiredCount,
          },
          {
            value: 'auto_recovering',
            label: 'Recuperando',
            count: occ.autoRecoveringCount,
          },
          {
            value: 'resolved',
            label: 'Resolvidas',
            count: occ.resolvedCount,
          },
        ]}
      />

      {/* Lista completa preservada sem ocultar falhas nem remover logs */}
      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-border-soft bg-elevated/35 p-5 text-center text-xs text-muted">
          Nenhuma ocorrência nesta categoria.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {filteredItems.map((entry) => {
            const badge = statusBadgeProps(entry)
            return (
              <article
                key={entry.id}
                data-testid="hub-occurrence-entry"
                data-occurrence-status={entry.status}
                className="rounded-xl border border-border-soft bg-elevated/45 p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StudioStatusBadge
                      compact
                      label={badge.label}
                      tone={badge.tone}
                      pulsing={entry.status === 'auto_recovering'}
                    />
                    <span className="rounded border border-border-soft bg-card px-2 py-0.5 text-xs font-medium text-muted">
                      {entry.stageLabel}
                    </span>
                    <span className="rounded border border-border-soft bg-card px-2 py-0.5 text-xs text-muted">
                      {entry.domainLabel}
                    </span>
                    {entry.sceneId ? (
                      <span className="rounded border border-border-soft bg-card px-2 py-0.5 font-mono text-xs text-text-soft">
                        {entry.sceneId}
                      </span>
                    ) : entry.sceneNumber != null ? (
                      <span className="rounded border border-border-soft bg-card px-2 py-0.5 font-mono text-xs text-text-soft">
                        Cena #{entry.sceneNumber}
                      </span>
                    ) : null}
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs tabular-nums text-muted">
                    <Clock className="h-3 w-3" />
                    {formatOccurrenceTime(entry.timestamp)}
                  </span>
                </div>

                <div className="mt-2 flex items-start gap-2">
                  {entry.status === 'action_required' ? (
                    entry.isUnexpectedCostAlert ? (
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                    )
                  ) : entry.status === 'auto_recovering' ? (
                    <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0 text-info" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                  )}
                  <p className="min-w-0 flex-1 font-medium leading-relaxed text-text">
                    {entry.title}
                  </p>
                </div>

                {entry.automaticActionTaken ? (
                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    <strong className="font-medium text-text-soft">Ação automática:</strong>{' '}
                    {entry.automaticActionTaken}
                  </p>
                ) : null}

                {entry.status === 'action_required' && entry.recommendedHumanAction ? (
                  <p className="mt-1.5 rounded-lg border border-warning/25 bg-warning-subtle/30 px-2.5 py-1.5 text-xs leading-relaxed text-text">
                    <strong className="font-medium text-warning">Como resolver:</strong>{' '}
                    {entry.recommendedHumanAction}
                  </p>
                ) : null}

                {entry.status === 'resolved' && entry.resolutionNote ? (
                  <p className="mt-1.5 text-xs text-success">
                    {entry.resolutionNote}
                  </p>
                ) : null}

                {/* Log técnico original sempre acessível sob demanda (sem ocultar falhas) */}
                {entry.rawErrorExcerpt || entry.code || entry.jobId ? (
                  <details className="mt-2.5 rounded-lg border border-border-soft bg-topbar/60 px-2.5 py-2">
                    <summary className="cursor-pointer select-none text-xs font-medium text-muted hover:text-text">
                      Detalhes técnicos e log original ({entry.code})
                    </summary>
                    <div className="mt-2 space-y-1 font-mono text-xs leading-relaxed text-muted">
                      <div>Código: {entry.code}</div>
                      {entry.jobId ? <div>Job ID: {entry.jobId}</div> : null}
                      {entry.rawErrorExcerpt ? (
                        <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded bg-card p-2 text-xs text-text-soft">
                          {entry.rawErrorExcerpt}
                        </pre>
                      ) : null}
                    </div>
                  </details>
                ) : null}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function StudioHubOccurrencesDrawer({
  item,
  onClose,
  onOpenRun,
}: {
  item: AiStudioIpcRunSummary | null
  onClose: () => void
  onOpenRun: (runId: string) => void
}) {
  return (
    <StudioDrawer
      open={Boolean(item)}
      onClose={onClose}
      title="Histórico de ocorrências"
      subtitle={
        item
          ? `${item.projectName}${item.artistName ? ` · ${item.artistName}` : ''}`
          : undefined
      }
      widthClass="w-full max-w-[560px]"
      footer={
        item ? (
          <div className="flex w-full items-center justify-between gap-2">
            <StudioButton variant="subtle" size="sm" onClick={onClose}>
              Fechar
            </StudioButton>
            <StudioButton
              variant="primary"
              size="sm"
              onClick={() => {
                const targetId = item.run.id
                onClose()
                onOpenRun(targetId)
              }}
            >
              Abrir produção
              <ArrowUpRight className="h-3.5 w-3.5" />
            </StudioButton>
          </div>
        ) : null
      }
    >
      {item ? <StudioHubOccurrencesContent key={item.run.id} item={item} /> : null}
    </StudioDrawer>
  )
}
