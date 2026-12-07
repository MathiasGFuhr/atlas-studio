import { useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react'
import type { FlowAccountCapabilitiesSnapshot } from '@shared/aiStudio/ipcTypes'
import { formatAiStudioUserFacingError } from '@shared/userFacingError'

function formatVerifiedTime(iso: string | null | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return null
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

export function FlowAccountCapabilitiesPanel({
  capabilities,
  loading,
  refreshingInBackground = false,
  onRefresh,
  compact = false,
  effectiveConsumedCredits,
  forecastLabel,
  forecastStatus,
}: {
  capabilities: FlowAccountCapabilitiesSnapshot | null
  loading: boolean
  refreshingInBackground?: boolean
  onRefresh: () => void
  compact?: boolean
  effectiveConsumedCredits?: number | null
  forecastLabel?: string | null
  forecastStatus?: 'confirmed_free' | 'confirmed_paid' | 'unknown'
}) {
  const [showStageDetails, setShowStageDetails] = useState(false)
  const connected = Boolean(capabilities?.connected)
  const authenticated = Boolean(capabilities?.authenticated)
  const discoveredLive = Boolean(capabilities?.discoveredLive)
  const hasVerifiedData = discoveredLive && authenticated
  const validationDiag = capabilities?.validationDiagnostics ?? null
  const hasStageIssues = Boolean(
    validationDiag?.stages?.some((s) => s.status === 'failed' || s.status === 'warning'),
  )
  const cleanWarning = capabilities?.warning
    ? formatAiStudioUserFacingError(capabilities.warning, capabilities.warning)
    : null
  const cleanLiveError = capabilities?.liveVerificationError
    ? formatAiStudioUserFacingError(
        capabilities.liveVerificationError,
        capabilities.liveVerificationError,
      )
    : null
  const isBgRefreshing = Boolean(refreshingInBackground || capabilities?.refreshingInBackground)
  const verifiedTime = formatVerifiedTime(capabilities?.lastVerifiedAt ?? capabilities?.checkedAt)
  const sourceStatus = capabilities?.sourceStatus ?? (hasVerifiedData ? 'live' : 'unverified')
  const isCachedLastVerified =
    hasVerifiedData &&
    (sourceStatus === 'cached_last_verified' || Boolean(capabilities?.liveVerificationError))
  const isCachedFresh = hasVerifiedData && sourceStatus === 'cached_fresh' && !isCachedLastVerified

  const statusPillClass =
    hasVerifiedData && !isCachedLastVerified
      ? 'border-success/35 bg-success/12 text-success'
      : hasVerifiedData && isCachedLastVerified
        ? 'border-caution/35 bg-caution/12 text-caution'
        : connected
          ? 'border-caution/35 bg-caution/12 text-caution'
          : !capabilities && loading
            ? 'border-info/35 bg-info/12 text-info'
            : 'border-danger/35 bg-danger/12 text-danger'

  const accountStatusLabel = hasVerifiedData
    ? capabilities?.accountLabel || 'Google Flow conectado'
    : capabilities?.accountLabel || (loading ? 'Consultando FlowPilot...' : 'Não verificada')

  return (
    <div
      data-testid="flow-account-capabilities-panel"
      className="flex flex-col gap-3 rounded-xl border border-border-soft bg-topbar/75 p-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${statusPillClass}`}
          >
            {hasVerifiedData ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : !capabilities && loading ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <XCircle className="h-3.5 w-3.5" />
            )}
            Conta Google Flow: {accountStatusLabel}
          </span>

          {hasVerifiedData && capabilities?.planName ? (
            <span
              data-testid="flow-account-plan-badge"
              className="rounded-md border border-gold/35 bg-gold/10 px-2.5 py-1 text-xs font-medium text-gold"
            >
              Plano: {capabilities.planName}
            </span>
          ) : null}

          <span
            title="Saldo global informativo da conta Google conectada (pode refletir uso externo em contas compartilhadas; nunca bloqueia a produção)"
            className="inline-flex items-center gap-1.5 rounded-md border border-border-soft bg-elevated px-2.5 py-1 text-xs font-medium tabular-nums text-text"
          >
            <Coins className="h-3.5 w-3.5 text-gold" />
            Saldo global (informativo):{' '}
            {capabilities?.flowBalanceCredits != null
              ? `${capabilities.flowBalanceCredits.toLocaleString('pt-BR')} créd.`
              : !capabilities && loading
                ? 'Carregando...'
                : 'Não informado'}
          </span>

          {hasVerifiedData ? (
            <>
              <span
                className={`rounded-md border px-2 py-1 text-xs font-medium ${capabilities?.benefits.lowerPriorityAvailable
                  ? 'border-success/30 bg-success/10 text-success'
                  : 'border-border-soft bg-elevated text-muted'
                  }`}
              >
                Lower Priority:{' '}
                {capabilities?.benefits.lowerPriorityAvailable
                  ? capabilities.benefits.lowerPriorityFreeModels.length > 0
                    ? 'Disponível (gratuito)'
                    : 'Disponível'
                  : 'Indisponível nesta conta'}
              </span>

              <span
                className={`rounded-md border px-2 py-1 text-xs font-medium ${capabilities?.benefits.omniAvailable
                  ? 'border-info/30 bg-info/10 text-info'
                  : 'border-border-soft bg-elevated text-muted'
                  }`}
              >
                Omni: {capabilities?.benefits.omniAvailable ? 'Disponível' : 'Indisponível nesta conta'}
              </span>

              {verifiedTime ? (
                <span
                  data-testid="flow-account-verified-timestamp"
                  title={
                    isCachedLastVerified
                      ? 'Exibindo última consulta verificada em cache persistente. Uma validação ao vivo será executada antes de iniciar gerações.'
                      : isCachedFresh
                        ? 'Dados verificados reaproveitados do cache recente entre abas.'
                        : 'Dados validados ao vivo diretamente no FlowPilot.'
                  }
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium tabular-nums ${isCachedLastVerified
                    ? 'border-caution/30 bg-caution/10 text-caution'
                    : 'border-border-soft bg-elevated text-muted'
                    }`}
                >
                  <Clock className="h-3 w-3" />
                  {isCachedLastVerified
                    ? `Última consulta às ${verifiedTime}`
                    : isCachedFresh
                      ? `Verificado às ${verifiedTime} (cache)`
                      : `Verificado às ${verifiedTime}`}
                </span>
              ) : null}

              {isBgRefreshing && !loading ? (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-info/30 bg-info/10 px-2 py-1 text-xs text-info">
                  <RefreshCw className="h-3 w-3 animate-spin" />
                  Atualizando em segundo plano...
                </span>
              ) : null}
            </>
          ) : null}
        </div>

        <button
          type="button"
          data-testid="flow-account-refresh-btn"
          disabled={loading}
          onClick={onRefresh}
          title="Atualizar modelos, custos, saldo e benefícios diretamente da conta Google Flow via FlowPilot (somente leitura)"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-3 text-xs font-medium text-text transition-colors hover:border-border-strong hover:bg-hover disabled:opacity-45"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Atualizando...' : 'Atualizar conta'}
        </button>
      </div>

      {hasVerifiedData && capabilities ? (
        <div className={`grid grid-cols-1 gap-2.5 ${compact ? 'md:grid-cols-3' : 'md:grid-cols-2 lg:grid-cols-4'}`}>
          <div className="rounded-lg border border-border-soft bg-card/85 px-3 py-2.5">
            <div className="text-xs font-semibold uppercase tracking-[0.08em] text-success">
              Modalidades gratuitas (0 cr.)
            </div>
            {capabilities.benefits.freeModalities.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {capabilities.benefits.freeModalities.map((m) => (
                  <span
                    key={`${m.kind}-${m.id}`}
                    className="rounded border border-success/25 bg-success/10 px-1.5 py-0.5 text-xs text-text"
                  >
                    {m.label} ({m.kind === 'image' ? 'img' : 'vídeo'} · 0 cr.)
                  </span>
                ))}
              </div>
            ) : (
              <div className="mt-1 text-xs text-muted">Nenhuma modalidade gratuita detectada nesta conta.</div>
            )}
          </div>

          <div className="rounded-lg border border-border-soft bg-card/85 px-3 py-2.5">
            <div className="text-xs font-semibold uppercase tracking-[0.08em] text-caution">
              Modalidades pagas (conta atual)
            </div>
            {capabilities.benefits.paidModalities.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {capabilities.benefits.paidModalities.slice(0, compact ? 4 : 10).map((m) => (
                  <span
                    key={`${m.kind}-${m.id}`}
                    className="rounded border border-caution/25 bg-caution/10 px-1.5 py-0.5 text-xs text-text"
                  >
                    {m.label} (
                    {m.minCredits === m.maxCredits
                      ? `${m.minCredits} cr.`
                      : `${m.minCredits}–${m.maxCredits} cr.`}
                    )
                  </span>
                ))}
                {compact && capabilities.benefits.paidModalities.length > 4 ? (
                  <span className="text-xs text-caution">
                    +{capabilities.benefits.paidModalities.length - 4} mais
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="mt-1 text-xs text-muted">Nenhuma modalidade paga listada.</div>
            )}
          </div>

          <div className="rounded-lg border border-border-soft bg-card/85 px-3 py-2.5">
            <div className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">
              {forecastLabel ? 'Previsão & Consumo Efetivo' : 'Limites & Resoluções'}
            </div>
            {forecastLabel ? (
              <div className="mt-1.5 space-y-1 text-xs">
                <div>
                  Previsto:{' '}
                  <strong
                    className={
                      forecastStatus === 'confirmed_free'
                        ? 'text-success'
                        : forecastStatus === 'unknown'
                          ? 'text-danger'
                          : 'text-caution'
                    }
                  >
                    {forecastLabel}
                  </strong>
                </div>
                {effectiveConsumedCredits != null ? (
                  <div className="text-xs tabular-nums text-muted">
                    Consumo efetivo: <strong className="text-text">{effectiveConsumedCredits} créd.</strong>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="mt-1.5 space-y-1 text-xs text-text-soft">
                <div className="tabular-nums">
                  Máx./job: <strong className="text-text">{capabilities.limits.maxCreditsPerJob ?? '—'} cr.</strong> · Mensal:{' '}
                  <strong className="text-text">
                    {capabilities.limits.remainingMonthlyCredits ?? '—'}/
                    {capabilities.limits.monthlyCreditLimit ?? '—'} cr.
                  </strong>
                </div>
                <div className="text-muted">
                  Ingr.: até {capabilities.limits.maxReferenceImages} · Res. vídeo:{' '}
                  {capabilities.resolutions.videoResolutions.join(', ') || '720p nativo'} · Upscale 1080p/4K conforme
                  seleção
                </div>
              </div>
            )}
          </div>

          {!compact ? (
            <div className="rounded-lg border border-border-soft bg-card/85 px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-info">
                <ShieldCheck className="h-3.5 w-3.5" /> Política Google Flow
              </div>
              <div className="mt-1.5 text-xs leading-relaxed text-muted">
                O Google controla os limites reais da conta e você escolhe os modelos. O Atlas executa continuamente sem troca silenciosa de modelo nem bloqueios por variação externa do saldo.
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex items-start gap-2.5 rounded-lg border border-caution/30 bg-caution/10 px-3.5 py-2.5 text-xs text-text">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-caution" />
          <div>
            {cleanWarning ||
              (loading
                ? 'Consultando modelos, benefícios (Lower Priority / Omni), saldo e tarifas da conta Google Flow via FlowPilot...'
                : 'Conecte e autentique o FlowPilot para descobrir dinamicamente os modelos disponíveis, Lower Priority, Omni e saldo informativo da conta Google Flow.')}
          </div>
        </div>
      )}

      {hasVerifiedData && cleanLiveError ? (
        <div className="flex items-start gap-2.5 rounded-lg border border-caution/30 bg-caution/10 px-3 py-2 text-xs text-caution">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div>
            {cleanLiveError} Antes de iniciar qualquer nova geração ou lote, o Atlas executará
            uma nova validação ao vivo automaticamente.
          </div>
        </div>
      ) : null}

      {validationDiag && validationDiag.stages.length > 0 ? (
        <div
          data-testid="flow-account-validation-diagnostics"
          className="rounded-lg border border-border-soft bg-card/65 px-3 py-2 text-xs"
        >
          <button
            type="button"
            onClick={() => setShowStageDetails((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-left text-muted transition-colors hover:text-text"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              {hasStageIssues ? (
                <AlertTriangle className="h-3.5 w-3.5 text-caution" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-success" />
              )}
              Diagnóstico da validação ({validationDiag.stages.filter((s) => s.status === 'ok').length}/
              {validationDiag.stages.length} etapas ·{' '}
              {(validationDiag.totalDurationMs / 1000).toFixed(1)}s
              {validationDiag.attempts > 1 ? ` · ${validationDiag.attempts} tentativas` : ''}
              {validationDiag.recoveredFromTransientError ? ' · recuperado automaticamente' : ''})
            </span>
            {showStageDetails || hasStageIssues ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>
          {showStageDetails || hasStageIssues ? (
            <div className="mt-2 grid grid-cols-1 gap-1.5 border-t border-border-soft pt-2 md:grid-cols-2">
              {validationDiag.stages.map((st) => (
                <div
                  key={st.stage}
                  className="flex items-start gap-2 rounded-md border border-border-soft/70 bg-elevated/50 px-2.5 py-1.5"
                >
                  {st.status === 'ok' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                  ) : st.status === 'warning' ? (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-caution" />
                  ) : st.status === 'failed' ? (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
                  ) : (
                    <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1 text-text">
                      <span className="font-medium">{st.label}</span>
                      <span className="shrink-0 tabular-nums text-muted">
                        {st.durationMs >= 1000
                          ? `${(st.durationMs / 1000).toFixed(1)}s`
                          : `${st.durationMs}ms`}
                      </span>
                    </div>
                    <div className="text-muted">
                      {formatAiStudioUserFacingError(st.message, st.message, 180)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {capabilities?.accountChangedSinceLastCheck ? (
        <div className="flex items-center gap-2 rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-xs text-info">
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          Alteração de conta ou benefícios detectada no FlowPilot — catálogo de modelos e custos atualizado
          automaticamente.
        </div>
      ) : null}
    </div>
  )
}
