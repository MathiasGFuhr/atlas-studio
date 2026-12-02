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
      ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
      : hasVerifiedData && isCachedLastVerified
        ? 'border-amber-500/35 bg-amber-500/15 text-amber-100'
        : connected
          ? 'border-amber-500/35 bg-amber-500/15 text-amber-200'
          : !capabilities && loading
            ? 'border-sky-500/35 bg-sky-500/15 text-sky-200'
            : 'border-rose-500/35 bg-rose-500/15 text-rose-200'

  const accountStatusLabel = hasVerifiedData
    ? capabilities?.accountLabel || 'Google Flow conectado'
    : capabilities?.accountLabel || (loading ? 'Consultando FlowPilot...' : 'Não verificada')

  return (
    <div
      data-testid="flow-account-capabilities-panel"
      className="flex flex-col gap-2.5 rounded-xl border border-white/10 bg-[#081014] p-3.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusPillClass}`}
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
              className="rounded-full border border-indigo-400/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-200"
            >
              Plano: {capabilities.planName}
            </span>
          ) : null}

          <span
            title="Saldo global informativo da conta Google conectada (pode refletir uso externo em contas compartilhadas; nunca bloqueia a produção)"
            className="inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200"
          >
            <Coins className="h-3 w-3" />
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
                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${capabilities?.benefits.lowerPriorityAvailable
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-slate-500/30 bg-slate-500/10 text-slate-400'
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
                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${capabilities?.benefits.omniAvailable
                  ? 'border-sky-500/35 bg-sky-500/10 text-sky-200'
                  : 'border-slate-500/30 bg-slate-500/10 text-slate-400'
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
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${isCachedLastVerified
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    : 'border-white/10 bg-white/5 text-slate-300'
                    }`}
                >
                  <Clock className="h-2.5 w-2.5" />
                  {isCachedLastVerified
                    ? `Última consulta às ${verifiedTime}`
                    : isCachedFresh
                      ? `Verificado às ${verifiedTime} (cache)`
                      : `Verificado às ${verifiedTime}`}
                </span>
              ) : null}

              {isBgRefreshing && !loading ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/25 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-200">
                  <RefreshCw className="h-2.5 w-2.5 animate-spin" />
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
          className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 disabled:opacity-45"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Atualizando...' : 'Atualizar conta'}
        </button>
      </div>

      {hasVerifiedData && capabilities ? (
        <div className={`grid grid-cols-1 gap-2 ${compact ? 'md:grid-cols-3' : 'md:grid-cols-2 lg:grid-cols-4'}`}>
          <div className="rounded-lg border border-emerald-500/20 bg-emerald-950/20 px-2.5 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
              Modalidades gratuitas (0 cr.)
            </div>
            {capabilities.benefits.freeModalities.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1">
                {capabilities.benefits.freeModalities.map((m) => (
                  <span
                    key={`${m.kind}-${m.id}`}
                    className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-100"
                  >
                    {m.label} ({m.kind === 'image' ? 'img' : 'vídeo'} · 0 cr.)
                  </span>
                ))}
              </div>
            ) : (
              <div className="mt-1 text-[10px] text-slate-400">Nenhuma modalidade gratuita detectada nesta conta.</div>
            )}
          </div>

          <div className="rounded-lg border border-amber-500/20 bg-amber-950/15 px-2.5 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">
              Modalidades pagas (conta atual)
            </div>
            {capabilities.benefits.paidModalities.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1">
                {capabilities.benefits.paidModalities.slice(0, compact ? 4 : 10).map((m) => (
                  <span
                    key={`${m.kind}-${m.id}`}
                    className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-100"
                  >
                    {m.label} (
                    {m.minCredits === m.maxCredits
                      ? `${m.minCredits} cr.`
                      : `${m.minCredits}–${m.maxCredits} cr.`}
                    )
                  </span>
                ))}
                {compact && capabilities.benefits.paidModalities.length > 4 ? (
                  <span className="text-[10px] text-amber-300/80">
                    +{capabilities.benefits.paidModalities.length - 4} mais
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="mt-1 text-[10px] text-slate-400">Nenhuma modalidade paga listada.</div>
            )}
          </div>

          <div className="rounded-lg border border-white/10 bg-black/30 px-2.5 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-300">
              {forecastLabel ? 'Previsão & Consumo Efetivo' : 'Limites & Resoluções'}
            </div>
            {forecastLabel ? (
              <div className="mt-1 space-y-0.5 text-[11px]">
                <div>
                  Previsto:{' '}
                  <strong
                    className={
                      forecastStatus === 'confirmed_free'
                        ? 'text-emerald-300'
                        : forecastStatus === 'unknown'
                          ? 'text-rose-300'
                          : 'text-amber-300'
                    }
                  >
                    {forecastLabel}
                  </strong>
                </div>
                {effectiveConsumedCredits != null ? (
                  <div className="text-[10px] text-slate-400">
                    Consumo efetivo: <strong className="text-slate-200">{effectiveConsumedCredits} créd.</strong>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="mt-1 space-y-0.5 text-[10px] text-slate-300">
                <div>
                  Máx./job: <strong>{capabilities.limits.maxCreditsPerJob ?? '—'} cr.</strong> · Mensal:{' '}
                  <strong>
                    {capabilities.limits.remainingMonthlyCredits ?? '—'}/
                    {capabilities.limits.monthlyCreditLimit ?? '—'} cr.
                  </strong>
                </div>
                <div className="text-slate-400">
                  Ingr.: até {capabilities.limits.maxReferenceImages} · Res. vídeo:{' '}
                  {capabilities.resolutions.videoResolutions.join(', ') || '720p nativo'} · Upscale 1080p/4K conforme
                  seleção
                </div>
              </div>
            )}
          </div>

          {!compact ? (
            <div className="rounded-lg border border-white/10 bg-black/30 px-2.5 py-2">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                <ShieldCheck className="h-3 w-3" /> Política Google Flow
              </div>
              <div className="mt-1 text-[10px] leading-relaxed text-slate-300">
                O Google controla os limites reais da conta e você escolhe os modelos. O Atlas executa continuamente sem troca silenciosa de modelo nem bloqueios por variação externa do saldo.
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-950/25 px-3 py-2 text-[11px] text-amber-100">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          <div>
            {cleanWarning ||
              (loading
                ? 'Consultando modelos, benefícios (Lower Priority / Omni), saldo e tarifas da conta Google Flow via FlowPilot...'
                : 'Conecte e autentique o FlowPilot para descobrir dinamicamente os modelos disponíveis, Lower Priority, Omni e saldo informativo da conta Google Flow.')}
          </div>
        </div>
      )}

      {hasVerifiedData && cleanLiveError ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-950/20 px-2.5 py-1.5 text-[11px] text-amber-200/95">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          <div>
            {cleanLiveError} Antes de iniciar qualquer nova geração ou lote, o Atlas executará
            uma nova validação ao vivo automaticamente.
          </div>
        </div>
      ) : null}

      {validationDiag && validationDiag.stages.length > 0 ? (
        <div
          data-testid="flow-account-validation-diagnostics"
          className="rounded-lg border border-white/10 bg-black/25 px-2.5 py-1.5 text-[10px]"
        >
          <button
            type="button"
            onClick={() => setShowStageDetails((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-left text-slate-300 hover:text-white"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              {hasStageIssues ? (
                <AlertTriangle className="h-3 w-3 text-amber-400" />
              ) : (
                <CheckCircle2 className="h-3 w-3 text-emerald-400" />
              )}
              Diagnóstico da validação ({validationDiag.stages.filter((s) => s.status === 'ok').length}/
              {validationDiag.stages.length} etapas ·{' '}
              {(validationDiag.totalDurationMs / 1000).toFixed(1)}s
              {validationDiag.attempts > 1 ? ` · ${validationDiag.attempts} tentativas` : ''}
              {validationDiag.recoveredFromTransientError ? ' · recuperado automaticamente' : ''})
            </span>
            {showStageDetails || hasStageIssues ? (
              <ChevronUp className="h-3 w-3 shrink-0" />
            ) : (
              <ChevronDown className="h-3 w-3 shrink-0" />
            )}
          </button>
          {showStageDetails || hasStageIssues ? (
            <div className="mt-1.5 grid grid-cols-1 gap-1 border-t border-white/10 pt-1.5 md:grid-cols-2">
              {validationDiag.stages.map((st) => (
                <div
                  key={st.stage}
                  className="flex items-start gap-1.5 rounded bg-white/[0.03] px-2 py-1"
                >
                  {st.status === 'ok' ? (
                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                  ) : st.status === 'warning' ? (
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                  ) : st.status === 'failed' ? (
                    <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-rose-400" />
                  ) : (
                    <Clock className="mt-0.5 h-3 w-3 shrink-0 text-slate-500" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1 text-slate-200">
                      <span className="font-semibold">{st.label}</span>
                      <span className="shrink-0 tabular-nums text-slate-400">
                        {st.durationMs >= 1000
                          ? `${(st.durationMs / 1000).toFixed(1)}s`
                          : `${st.durationMs}ms`}
                      </span>
                    </div>
                    <div className="text-slate-400">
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
        <div className="flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-950/35 px-2.5 py-1.5 text-[11px] text-sky-200">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-sky-300" />
          Alteração de conta ou benefícios detectada no FlowPilot — catálogo de modelos e custos atualizado
          automaticamente.
        </div>
      ) : null}
    </div>
  )
}
