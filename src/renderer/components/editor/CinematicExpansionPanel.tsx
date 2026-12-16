import { useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Film,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react'
import {
  BROLL_EXPANSION_QUICK_COUNTS,
  CINEMATIC_BROLL_CATEGORY_LABELS,
  FLOW_GENERATION_STRATEGY_LABELS,
  summarizeExpansionSessionOperationalState,
  type BrollExpansionQuantityMode,
  type CinematicBrollExpansionRequestRecord,
  type CinematicExpansionOperationalStatus,
  type CinematicExpansionSessionState,
} from '@shared/creativeEngine/cinematicExpansion'
import type { ProductionCreativeFreedomPermissions } from '@shared/creativeEngine/sessionContracts'
import { cn } from '../../lib/utils'

function formatTimeSec(sec: number): string {
  const s = Math.max(0, Math.round(sec * 10) / 10)
  const m = Math.floor(s / 60)
  const rem = (s - m * 60).toFixed(1).padStart(4, '0')
  return m > 0 ? `${m}:${rem}` : `${rem}s`
}

function getTruthfulRequestStatusLabel(req: CinematicBrollExpansionRequestRecord): {
  label: string
  tone: 'neutral' | 'active' | 'success' | 'warning' | 'danger'
} {
  const confirmedInProvider = Boolean(req.providerAcceptedAt || req.remoteVideoJobId || req.remoteImageJobId)
  const map: Record<CinematicExpansionOperationalStatus, { label: string; tone: 'neutral' | 'active' | 'success' | 'warning' | 'danger' }> = {
    planned: { label: 'Planejada', tone: 'neutral' },
    awaiting_queue: { label: 'Aguardando fila Flow', tone: 'neutral' },
    generating_image: confirmedInProvider
      ? { label: 'Gerando imagem no Flow', tone: 'active' }
      : { label: 'Aguardando aceite do Flow', tone: 'neutral' },
    inspecting_image: { label: 'Inspecionando frame', tone: 'warning' },
    awaiting_video_queue: { label: 'Aguardando geração', tone: 'neutral' },
    accepted_by_provider: confirmedInProvider
      ? { label: 'Aceita pelo Flow', tone: 'active' }
      : { label: 'Aguardando confirmação', tone: 'neutral' },
    generating_video: confirmedInProvider
      ? { label: 'Gerando no Flow', tone: 'active' }
      : { label: 'Aguardando confirmação', tone: 'neutral' },
    downloading: { label: 'Baixando mídia', tone: 'active' },
    inspecting_qc: { label: 'Em inspeção QC', tone: 'warning' },
    replanning: { label: 'Replanejando cena', tone: 'warning' },
    approved: { label: 'Aprovada', tone: 'success' },
    imported_to_timeline: { label: 'Na timeline', tone: 'success' },
    paused: { label: 'Pausada', tone: 'warning' },
    cancelled: { label: 'Cancelada', tone: 'neutral' },
    blocked_policy: { label: 'Bloqueada por política', tone: 'danger' },
    failed: { label: 'Falhou', tone: 'danger' },
  }
  return map[req.status] ?? { label: req.status, tone: 'neutral' }
}

const QUANTITY_MODES: Array<{
  id: BrollExpansionQuantityMode
  label: string
  hint: string
}> = [
  {
    id: 'intelligent',
    label: 'Inteligente — IA decide',
    hint: 'Define a quantidade ideal pela duração, estrutura, narrativa e variedade visual da música.',
  },
  {
    id: 'custom',
    label: 'Quantidade personalizada',
    hint: 'Meta de novos B-rolls efetivamente aprovados e incorporados (sem limite máximo artificial).',
  },
  {
    id: 'broad_creative',
    label: 'Expansão criativa ampla',
    hint: 'Maior participação narrativa e cinematográfica com disciplina artística por seção.',
  },
]

export interface CinematicExpansionPanelProps {
  permissions: ProductionCreativeFreedomPermissions
  onChangePermissions: (next: ProductionCreativeFreedomPermissions) => void
  session: CinematicExpansionSessionState | null
  busy?: boolean
  onPauseSession?: (sessionId: string) => void
  onResumeSession?: (sessionId: string) => void
  onCancelSession?: (sessionId: string) => void
  onReconcileSession?: (sessionId: string) => void
}

export function CinematicExpansionPanel({
  permissions,
  onChangePermissions,
  session,
  busy = false,
  onPauseSession,
  onResumeSession,
  onCancelSession,
  onReconcileSession,
}: CinematicExpansionPanelProps) {
  const [expandedSceneId, setExpandedSceneId] = useState<string | null>(null)
  const [customInputText, setCustomInputText] = useState<string>(() =>
    String(permissions.brollExpansionCustomCount ?? 6),
  )

  const quantityMode: BrollExpansionQuantityMode = permissions.brollExpansionQuantityMode ?? 'intelligent'
  const allowFlowNewImages = permissions.allowFlowNewImages ?? permissions.allowFlowComplementaryScenes
  const summary = summarizeExpansionSessionOperationalState(session)

  const updatePerm = (patch: Partial<ProductionCreativeFreedomPermissions>) => {
    onChangePermissions({
      ...permissions,
      ...patch,
    })
  }

  const handleSelectCustomCount = (val: number) => {
    const clean = Math.max(1, Math.floor(val))
    setCustomInputText(String(clean))
    updatePerm({
      brollExpansionQuantityMode: 'custom',
      brollExpansionCustomCount: clean,
    })
  }

  const isSessionActive =
    session != null &&
    session.phase !== 'completed' &&
    session.phase !== 'cancelled' &&
    session.phase !== 'failed'
  const isSessionPaused = session?.phase === 'paused'
  const isSessionAwaitingStart = session?.phase === 'phase_a_planning'
  const hasRetryableRequests =
    session != null &&
    (summary.failedCount > 0 ||
      summary.pausedCount > 0 ||
      (session.phase === 'cancelled' && summary.plannedCount > 0 && summary.importedCount < summary.plannedCount))

  return (
    <section
      data-testid="editor-cinematic-expansion-section"
      className="space-y-2.5 rounded-[6px] border border-border bg-card p-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Clapperboard className="h-3.5 w-3.5 text-muted" />
          <span className="text-xs font-semibold text-ivory">
            Expansão Cinematográfica
          </span>
        </div>
        {permissions.allowFlowComplementaryScenes || allowFlowNewImages ? (
          <span
            data-testid="expansion-flow-authorized-badge"
            className="rounded-full bg-accent-subtle px-2 py-0.5 text-xs font-semibold text-accent"
          >
            Flow automático
          </span>
        ) : (
          <span className="rounded-full bg-elevated px-2 py-0.5 text-xs font-medium text-muted">
            Manual (só planeja)
          </span>
        )}
      </div>

      {/* 6 permissões unificadas (persistidas por produção) */}
      <div className="space-y-1.5 text-xs text-muted">
        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[4px] border border-border-soft bg-input/50 px-2 py-1.5 hover:border-border">
          <span className="text-text">Criar novas imagens no Google Flow</span>
          <input
            type="checkbox"
            data-testid="expansion-perm-flow-images"
            checked={allowFlowNewImages}
            onChange={(e) => updatePerm({ allowFlowNewImages: e.target.checked })}
            className="h-3.5 w-3.5 accent-accent"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[4px] border border-border-soft bg-input/50 px-2 py-1.5 hover:border-border">
          <span className="text-text">Gerar novos B-rolls no Google Flow</span>
          <input
            type="checkbox"
            data-testid="expansion-perm-flow-brolls"
            checked={permissions.allowFlowComplementaryScenes}
            onChange={(e) => updatePerm({ allowFlowComplementaryScenes: e.target.checked })}
            className="h-3.5 w-3.5 accent-accent"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[4px] border border-border-soft bg-input/50 px-2 py-1.5 hover:border-border">
          <span className="text-text">Pesquisar filmagens externas licenciadas</span>
          <input
            type="checkbox"
            data-testid="expansion-perm-stock"
            checked={permissions.allowExternalStockMedia}
            onChange={(e) => updatePerm({ allowExternalStockMedia: e.target.checked })}
            className="h-3.5 w-3.5 accent-accent"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[4px] border border-border-soft bg-input/50 px-2 py-1.5 hover:border-border">
          <span className="text-text">Utilizar mídias do acervo pessoal</span>
          <input
            type="checkbox"
            data-testid="expansion-perm-personal"
            checked={permissions.allowPersonalLibrary}
            onChange={(e) => updatePerm({ allowPersonalLibrary: e.target.checked })}
            className="h-3.5 w-3.5 accent-accent"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[4px] border border-border-soft bg-input/50 px-2 py-1.5 hover:border-border">
          <span className="text-text">Gerar novas performances no ComfyUI</span>
          <input
            type="checkbox"
            data-testid="expansion-perm-comfy"
            checked={permissions.allowComfyAdditionalTakes}
            onChange={(e) => updatePerm({ allowComfyAdditionalTakes: e.target.checked })}
            className="h-3.5 w-3.5 accent-accent"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[4px] border border-border-soft bg-input/50 px-2 py-1.5 hover:border-border">
          <span className="text-text">Criar composições cinematográficas locais</span>
          <input
            type="checkbox"
            data-testid="expansion-perm-local-compositions"
            checked={permissions.allowLocalCustomCompositions}
            onChange={(e) => updatePerm({ allowLocalCustomCompositions: e.target.checked })}
            className="h-3.5 w-3.5 accent-accent"
          />
        </label>
      </div>

      {/* Controle de quantidade de novos B-rolls (Seção 5) */}
      {permissions.allowFlowComplementaryScenes ? (
        <div
          data-testid="expansion-quantity-control"
          className="space-y-2 rounded-[6px] border border-border-soft bg-surface p-2.5"
        >
          <span className="block text-xs font-semibold text-muted">
            Quantidade de novos B-rolls
          </span>

          <div className="space-y-1.5" role="radiogroup" aria-label="Modalidade de quantidade de novos B-rolls">
            {QUANTITY_MODES.map((mode) => {
              const active = quantityMode === mode.id
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`expansion-qty-mode-${mode.id}`}
                  onClick={() =>
                    updatePerm({
                      brollExpansionQuantityMode: mode.id,
                      ...(mode.id === 'custom' && !permissions.brollExpansionCustomCount
                        ? { brollExpansionCustomCount: Math.max(1, Number(customInputText) || 6) }
                        : {}),
                    })
                  }
                  className={cn(
                    'flex w-full flex-col rounded-[5px] border px-2.5 py-2 text-left transition-colors',
                    active
                      ? 'border-accent bg-accent-subtle/50 text-ivory'
                      : 'border-border-soft bg-input/50 text-muted hover:border-border hover:text-text',
                  )}
                >
                  <span className="text-xs font-semibold">{mode.label}</span>
                  <span className="mt-0.5 text-xs leading-snug text-muted">{mode.hint}</span>
                </button>
              )
            })}
          </div>

          {quantityMode === 'custom' ? (
            <div className="space-y-1.5 pt-1" data-testid="expansion-custom-count-controls">
              <div className="flex flex-wrap gap-1">
                {BROLL_EXPANSION_QUICK_COUNTS.map((n) => {
                  const selected = (permissions.brollExpansionCustomCount ?? 0) === n
                  return (
                    <button
                      key={n}
                      type="button"
                      data-testid={`expansion-quick-count-${n}`}
                      onClick={() => handleSelectCustomCount(n)}
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums transition-colors',
                        selected
                          ? 'border-accent bg-accent-subtle text-accent'
                          : 'border-border bg-card text-muted hover:text-text',
                      )}
                    >
                      {n}
                    </button>
                  )
                })}
              </div>

              <label className="flex items-center justify-between gap-2 text-xs text-muted">
                <span>Outro número:</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  data-testid="expansion-custom-count-input"
                  value={customInputText}
                  onChange={(e) => {
                    setCustomInputText(e.target.value)
                    const parsed = Math.floor(Number(e.target.value))
                    if (Number.isFinite(parsed) && parsed >= 1) {
                      updatePerm({
                        brollExpansionQuantityMode: 'custom',
                        brollExpansionCustomCount: parsed,
                      })
                    }
                  }}
                  className="w-20 rounded-[4px] border border-border bg-input px-2 py-1 text-right text-xs font-semibold tabular-nums text-text outline-none focus:border-accent"
                />
              </label>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Painel operacional discreto e verdadeiro (Seção 20 — zero porcentagens fictícias) */}
      {session && session.requests.length > 0 ? (
        <div
          data-testid="expansion-operational-status"
          className="space-y-2 rounded-[5px] border border-border-soft bg-input/60 p-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {summary.generatingInFlowCount > 0 || summary.inInspectionCount > 0 ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
              ) : summary.approvedCount > 0 ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-success" />
              ) : (
                <Film className="h-3.5 w-3.5 text-muted" />
              )}
              <span className="text-xs font-semibold text-ivory">
                {summary.plannedCount} novas cenas planejadas
              </span>
            </div>

            <div className="flex items-center gap-1">
              {isSessionActive && !isSessionPaused && !isSessionAwaitingStart && onPauseSession ? (
                <button
                  type="button"
                  title="Pausar expansão"
                  data-testid="expansion-btn-pause"
                  disabled={busy}
                  onClick={() => onPauseSession(session.sessionId)}
                  className="rounded border border-border bg-elevated p-1 text-muted hover:text-text disabled:opacity-40"
                >
                  <Pause className="h-3 w-3" />
                </button>
              ) : null}
              {(isSessionPaused || isSessionAwaitingStart || (!isSessionActive && hasRetryableRequests)) &&
              onResumeSession ? (
                <button
                  type="button"
                  title={
                    isSessionAwaitingStart
                      ? 'Iniciar expansão planejada'
                      : session.phase === 'cancelled'
                        ? 'Reativar cenas planejadas (reaproveitando gerações já concluídas no Flow)'
                        : !isSessionActive
                          ? 'Retomar / recuperar cenas pausadas ou falhas'
                          : 'Retomar expansão'
                  }
                  data-testid="expansion-btn-resume"
                  disabled={busy}
                  onClick={() => onResumeSession(session.sessionId)}
                  className="rounded border border-border bg-elevated p-1 text-accent hover:bg-hover disabled:opacity-40"
                >
                  <Play className="h-3 w-3" />
                </button>
              ) : null}
              {onReconcileSession ? (
                <button
                  type="button"
                  title="Sincronizar com Flow e importar aprovadas"
                  data-testid="expansion-btn-reconcile"
                  disabled={busy}
                  onClick={() => onReconcileSession(session.sessionId)}
                  className="rounded border border-border bg-elevated p-1 text-muted hover:text-text disabled:opacity-40"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              ) : null}
              {isSessionActive && onCancelSession ? (
                <button
                  type="button"
                  title="Cancelar expansão sem corromper o projeto"
                  data-testid="expansion-btn-cancel"
                  disabled={busy}
                  onClick={() => onCancelSession(session.sessionId)}
                  className="rounded border border-border bg-elevated p-1 text-muted hover:text-danger disabled:opacity-40"
                >
                  <XCircle className="h-3 w-3" />
                </button>
              ) : null}
            </div>
          </div>

          <div
            data-testid="expansion-status-counters"
            className="flex flex-wrap gap-1.5 text-xs tabular-nums text-muted"
          >
            <span className="rounded bg-success-subtle px-1.5 py-0.5 text-success">
              {summary.approvedCount} aprovadas
            </span>
            {summary.generatingInFlowCount > 0 ? (
              <span className="rounded bg-accent-subtle px-1.5 py-0.5 text-accent">
                {summary.generatingInFlowCount} gerando no Flow
              </span>
            ) : null}
            {summary.awaitingGenerationCount > 0 ? (
              <span className="rounded bg-elevated px-1.5 py-0.5 text-muted">
                {summary.awaitingGenerationCount} aguardando geração
              </span>
            ) : null}
            {summary.inInspectionCount > 0 ? (
              <span className="rounded bg-caution-subtle px-1.5 py-0.5 text-caution">
                {summary.inInspectionCount} em inspeção
              </span>
            ) : null}
            {summary.pausedCount > 0 ? (
              <span className="rounded bg-caution-subtle px-1.5 py-0.5 text-caution">
                {summary.pausedCount} pausadas
              </span>
            ) : null}
            {summary.failedCount + summary.blockedPolicyCount > 0 ? (
              <span className="rounded bg-danger-subtle px-1.5 py-0.5 text-danger">
                {summary.failedCount + summary.blockedPolicyCount} bloqueadas/falhas
              </span>
            ) : null}
          </div>

          {summary.boundRemoteFlowProjectTitle || session.boundRemoteFlowProjectUrl ? (
            <p className="truncate text-xs text-muted" title={session.boundRemoteFlowProjectUrl ?? undefined}>
              Projeto Flow:{' '}
              <span className="text-ivory">
                {summary.boundRemoteFlowProjectTitle || session.boundRemoteFlowProjectId}
              </span>
            </p>
          ) : null}

          {summary.shortfallReason ? (
            <p className="rounded bg-caution-subtle px-2 py-1.5 text-xs leading-snug text-caution">
              {summary.shortfallReason}
            </p>
          ) : null}

          {/* Lista discreta inspecionável por cena */}
          <div className="max-h-60 space-y-1 overflow-y-auto pr-0.5">
            {session.requests.map((req) => {
              const st = getTruthfulRequestStatusLabel(req)
              const open = expandedSceneId === req.expansionId
              return (
                <div
                  key={req.expansionId}
                  data-testid={`expansion-scene-${req.sceneId}`}
                  className="rounded-[5px] border border-border-soft bg-card"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedSceneId(open ? null : req.expansionId)}
                    className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-hover/40"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {open ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" />
                      )}
                      <span className="shrink-0 font-mono text-xs font-semibold text-accent">
                        {req.sceneId}
                      </span>
                      <span className="truncate text-xs text-ivory">{req.artisticPurpose}</span>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold',
                        st.tone === 'success' && 'bg-success-subtle text-success',
                        st.tone === 'active' && 'bg-accent-subtle text-accent',
                        st.tone === 'warning' && 'bg-caution-subtle text-caution',
                        st.tone === 'danger' && 'bg-danger-subtle text-danger',
                        st.tone === 'neutral' && 'bg-elevated text-muted',
                      )}
                    >
                      {st.label}
                    </span>
                  </button>

                  {open ? (
                    <div className="space-y-1.5 border-t border-border-soft px-2.5 py-2 text-xs leading-relaxed text-muted">
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>
                          <strong className="text-text">Categoria:</strong>{' '}
                          {CINEMATIC_BROLL_CATEGORY_LABELS[req.category]}
                        </span>
                        <span>
                          <strong className="text-text">Seção:</strong> {req.musicalSection}
                        </span>
                        <span>
                          <strong className="text-text">Timeline:</strong>{' '}
                          {formatTimeSec(req.timelineInsertion.startSec)} ({req.desiredTimelineDurationSec}s / modelo{' '}
                          {req.supportedModelDurationSec}s)
                        </span>
                      </div>
                      <p>
                        <strong className="text-text">Finalidade:</strong> {req.creativeRationale}
                      </p>
                      <p>
                        <strong className="text-text">Estratégia:</strong>{' '}
                        {FLOW_GENERATION_STRATEGY_LABELS[req.generationStrategy]} · {req.selectedModel}
                      </p>
                      {req.requiredReferenceIds.length > 0 || req.reusedReferencePath ? (
                        <p>
                          <strong className="text-text">Referências:</strong>{' '}
                          {req.requiredReferenceIds.join(', ') || req.reusedReferencePath}
                        </p>
                      ) : null}
                      <div>
                        <strong className="text-text">Prompt vídeo:</strong>
                        <p className="mt-1 rounded bg-cinema-stage p-2 font-mono text-xs text-text/90">
                          {req.videoPrompt}
                        </p>
                      </div>
                      {req.imagePrompt ? (
                        <div>
                          <strong className="text-text">Prompt imagem:</strong>
                          <p className="mt-1 rounded bg-cinema-stage p-2 font-mono text-xs text-text/90">
                            {req.imagePrompt}
                          </p>
                        </div>
                      ) : null}
                      {req.qcResult ? (
                        <div className="flex items-start gap-1.5 rounded bg-elevated p-2">
                          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                          <div>
                            <strong className="text-text">QC:</strong> {req.qcResult.state}
                            {req.qcResult.issues.length > 0 ? ` — ${req.qcResult.issues.join('; ')}` : ''}
                            {req.qcResult.evaluatorErrorMessage ? ` (${req.qcResult.evaluatorErrorMessage})` : ''}
                          </div>
                        </div>
                      ) : null}
                      {req.attempts.length > 0 ? (
                        <div>
                          <strong className="text-text">Tentativas ({req.attempts.length}):</strong>
                          <ul className="mt-0.5 space-y-0.5">
                            {req.attempts.map((a) => (
                              <li key={`${req.expansionId}-att-${a.attemptNumber}`}>
                                #{a.attemptNumber} [{a.stage}] {a.outcome} — {a.note}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {req.errorMessage ? (
                        <p className="text-danger">{req.errorMessage}</p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>

          {session.montageReview ? (
            <div className="flex items-start gap-1.5 rounded bg-elevated px-2.5 py-2 text-xs text-muted">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
              <span>{session.montageReview.selectionJustification}</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
