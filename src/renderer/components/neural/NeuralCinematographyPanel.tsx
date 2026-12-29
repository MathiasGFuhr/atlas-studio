import { useCallback, useEffect, useRef, useState } from 'react'
import { BarChart3, Check, CheckCheck, Film, ImagePlus, Loader2, RefreshCw } from 'lucide-react'
import type {
  NeuralChatProvider,
  NeuralChatProviderStatus,
  NeuralCinematographyMetricsSnapshot,
  NeuralMemoryScope,
  NeuralScopeTarget,
  NeuralVisualStudyProposal,
  NeuralVisualStudyResult,
} from '../../../shared/neural/contracts'
import {
  NEURAL_ENERGY_LABELS_PT,
  NEURAL_MUSICAL_TRIGGER_LABELS_PT,
} from '../../../shared/neural/cinematography'
import { getAtlasApi } from '../../lib/api'

const fieldCls =
  'min-h-9 w-full rounded-lg border border-border bg-input px-3 py-2 text-body-sm text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50'
const btnPrimaryCls =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-body-sm font-semibold text-on-accent hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50'
const btnSecondaryCls =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-body-sm font-medium text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50'

function targetKey(scope: NeuralMemoryScope, id: string | null): string {
  return `${scope}:${id ?? ''}`
}

function parseTarget(key: string): { scope: NeuralMemoryScope; targetId: string | null } {
  const idx = key.indexOf(':')
  return {
    scope: (key.slice(0, idx) as NeuralMemoryScope) || 'user',
    targetId: key.slice(idx + 1) || null,
  }
}

export function NeuralCinematographyPanel({
  accountId,
  externalRevision = 0,
  onUpdated,
}: {
  accountId: string
  externalRevision?: number
  onUpdated: () => void
}) {
  const api = getAtlasApi()
  const [metrics, setMetrics] = useState<NeuralCinematographyMetricsSnapshot | null>(null)
  const [targets, setTargets] = useState<NeuralScopeTarget[]>([
    { scope: 'user', id: null, label: 'Minha memória', channelId: null },
  ])
  const [providers, setProviders] = useState<NeuralChatProviderStatus[]>([])
  const [selectedTarget, setSelectedTarget] = useState('user:')
  const [provider, setProvider] = useState<NeuralChatProvider>('antigravity')
  const [selectedImages, setSelectedImages] = useState<string[]>([])
  const [directorNote, setDirectorNote] = useState('')
  const [studyResult, setStudyResult] = useState<NeuralVisualStudyResult | null>(null)
  const [savedProposalIds, setSavedProposalIds] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const alive = useRef(true)

  const refresh = useCallback(async () => {
    try {
      const [nextMetrics, chatSnap] = await Promise.all([
        api.neural.getCinematographyMetrics({ expectedAccountId: accountId }),
        api.neural.getChat({ expectedAccountId: accountId }),
      ])
      if (!alive.current) return
      setMetrics(nextMetrics)
      setTargets(chatSnap.targets)
      setProviders(chatSnap.providers)
      const firstReady =
        chatSnap.providers.find((p) => p.id === 'antigravity' && p.ready) ??
        chatSnap.providers.find((p) => p.ready)
      if (firstReady) setProvider((prev) => (chatSnap.providers.some((p) => p.id === prev && p.ready) ? prev : firstReady.id))
    } catch {
      if (alive.current) setError('Não foi possível carregar os dados do Diretor Cinematográfico.')
    }
  }, [api, accountId])

  useEffect(() => {
    alive.current = true
    void refresh()
    return () => {
      alive.current = false
    }
  }, [refresh, externalRevision])

  async function pickReferenceImages() {
    if (busy) return
    setError('')
    try {
      const paths = await api.dialog.selectImages()
      if (!alive.current || !paths || paths.length === 0) return
      setSelectedImages((prev) => Array.from(new Set([...prev, ...paths])).slice(0, 10))
    } catch {
      if (alive.current) setError('Não foi possível abrir o seletor de imagens.')
    }
  }

  async function runIncrementalStudy() {
    if (busy || selectedImages.length === 0) return
    setBusy('study')
    setError('')
    setFeedback('')
    setSavedProposalIds({})
    try {
      const { scope, targetId } = parseTarget(selectedTarget)
      const result = await api.neural.studyVisualReferences({
        expectedAccountId: accountId,
        scope,
        targetId,
        provider,
        imagePaths: selectedImages,
        ...(directorNote.trim() ? { directorNote: directorNote.trim() } : {}),
      })
      if (!alive.current) return
      setStudyResult(result)
      setFeedback(result.summary)
      await refresh()
    } catch (err) {
      if (alive.current) {
        setError(err instanceof Error ? err.message : 'Falha ao estudar imagens de referência.')
      }
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  async function saveProposal(proposal: NeuralVisualStudyProposal, confirmImmediately = true) {
    if (busy || savedProposalIds[proposal.id]) return
    setBusy(`save:${proposal.id}`)
    setError('')
    try {
      const { scope, targetId } = parseTarget(selectedTarget)
      await api.neural.saveCinematographyMemory({
        expectedAccountId: accountId,
        scope,
        targetId,
        title: proposal.title,
        category: proposal.category,
        knowledge: proposal.knowledge,
        confirmImmediately,
      })
      if (!alive.current) return
      setSavedProposalIds((prev) => ({ ...prev, [proposal.id]: true }))
      onUpdated()
      await refresh()
    } catch (err) {
      if (alive.current) {
        setError(err instanceof Error ? err.message : 'Não foi possível salvar memória cinematográfica.')
      }
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  async function saveAllProposals() {
    if (busy || !studyResult?.proposals.length) return
    const pending = studyResult.proposals.filter((p) => !savedProposalIds[p.id])
    if (pending.length === 0) return
    setBusy('save-all')
    setError('')
    try {
      const { scope, targetId } = parseTarget(selectedTarget)
      let savedCount = 0
      for (const proposal of pending) {
        await api.neural.saveCinematographyMemory({
          expectedAccountId: accountId,
          scope,
          targetId,
          title: proposal.title,
          category: proposal.category,
          knowledge: proposal.knowledge,
          confirmImmediately: true,
        })
        savedCount += 1
        if (alive.current) {
          setSavedProposalIds((prev) => ({ ...prev, [proposal.id]: true }))
        }
      }
      if (!alive.current) return
      setFeedback(`${savedCount} memória(s) cinematográfica(s) salva(s) e indexada(s) localmente.`)
      onUpdated()
      await refresh()
    } catch (err) {
      if (alive.current) {
        setError(err instanceof Error ? err.message : 'Não foi possível salvar todas as memórias.')
      }
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const pendingProposals = studyResult?.proposals.filter((p) => !savedProposalIds[p.id]).length ?? 0

  return (
    <section aria-labelledby="neural-cinema-title" className="mt-5 max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="neural-cinema-title" className="flex items-center gap-2.5 text-title font-semibold text-text">
            <Film className="h-5 w-5" aria-hidden="true" />
            Diretor Cinematográfico · Aprendizado Visual
          </h2>
          <p className="mt-1 text-body-sm text-muted">
            Estuda fotos de shows reais uma única vez (SHA-256 + hash perceptual), separa o que foi observado das
            sugestões musicais e aplica com variedade respeitando a continuidade oficial de cada clipe.
          </p>
        </div>
        <button
          type="button"
          className={btnSecondaryCls}
          disabled={Boolean(busy)}
          onClick={() => void refresh()}
          aria-label="Atualizar monitoramento cinematográfico"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Atualizar
        </button>
      </div>

      {/* Estudo Visual Incremental */}
      <div className="mt-5 rounded-xl border border-border-soft bg-elevated/40 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-body-sm text-muted">
            Escopo da memória
            <select
              className={fieldCls + ' mt-1'}
              value={selectedTarget}
              disabled={Boolean(busy)}
              onChange={(e) => setSelectedTarget(e.target.value)}
            >
              {targets.map((t) => (
                <option key={targetKey(t.scope, t.id)} value={targetKey(t.scope, t.id)}>
                  {t.scope === 'artist' ? 'Cantor · ' : t.scope === 'project' ? 'Projeto · ' : ''}
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-body-sm text-muted">
            Provedor de Visão IA (somente para fotos inéditas)
            <select
              className={fieldCls + ' mt-1'}
              value={provider}
              disabled={Boolean(busy)}
              onChange={(e) => setProvider(e.target.value as NeuralChatProvider)}
            >
              {providers.length === 0 && <option value="codex">Codex</option>}
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} · {p.ready ? 'Conectado' : p.message}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="mt-3 block text-body-sm text-muted">
          Orientação opcional do diretor (ex.: focar em viradas de bateria ou contra-plano de plateia)
          <input
            className={fieldCls + ' mt-1'}
            maxLength={400}
            value={directorNote}
            disabled={Boolean(busy)}
            onChange={(e) => setDirectorNote(e.target.value)}
            placeholder="Opcional — deixe vazio para extração cinematográfica completa"
          />
        </label>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className={btnSecondaryCls} disabled={Boolean(busy)} onClick={() => void pickReferenceImages()}>
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
            Selecionar fotos de show ({selectedImages.length}/10)
          </button>
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={Boolean(busy) || selectedImages.length === 0}
            onClick={() => void runIncrementalStudy()}
          >
            {busy === 'study' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Estudar com cache perceptual
          </button>
          {selectedImages.length > 0 && (
            <button
              type="button"
              className={btnSecondaryCls}
              disabled={Boolean(busy)}
              onClick={() => {
                setSelectedImages([])
                setStudyResult(null)
              }}
            >
              Limpar seleção
            </button>
          )}
        </div>

        {selectedImages.length > 0 && (
          <p className="mt-2 break-all text-xs text-muted">
            Arquivos: {selectedImages.map((p) => p.split(/[\\/]/).pop()).join(' · ')}
          </p>
        )}

        {error && (
          <p role="alert" className="mt-3 text-body-sm text-danger">
            {error}
          </p>
        )}
        {feedback && (
          <p role="status" className="mt-3 text-body-sm text-text">
            {feedback}
          </p>
        )}

        {studyResult && studyResult.proposals.length > 0 && (
          <div className="mt-4 space-y-3 border-t border-border-soft pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-body-sm text-muted tabular-nums">
                {studyResult.stats.newlyAnalyzed} nova(s) · {studyResult.stats.exactCacheHits} exata(s) em cache ·{' '}
                {studyResult.stats.perceptualCacheHits} semelhante(s) reaproveitada(s) ·{' '}
                {studyResult.stats.externalCallsMade} chamada(s) externa(s)
                {studyResult.tokenUsage?.totalTokens != null
                  ? ` · ${studyResult.tokenUsage.totalTokens.toLocaleString('pt-BR')} tokens reportados`
                  : ''}
              </p>
              {pendingProposals > 0 && (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={Boolean(busy)}
                  onClick={() => void saveAllProposals()}
                >
                  <CheckCheck className="h-4 w-4" aria-hidden="true" />
                  Salvar todas ({pendingProposals})
                </button>
              )}
            </div>

            {studyResult.proposals.map((prop) => {
              const obs = prop.knowledge.observed
              const inf = prop.knowledge.inferred
              const isSaved = Boolean(savedProposalIds[prop.id])
              return (
                <article key={prop.id} className="rounded-xl border border-border bg-card p-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-body font-semibold text-text">{prop.title}</h3>
                        <span className="rounded bg-elevated px-2 py-0.5 text-xs text-muted">{prop.category}</span>
                        {prop.reusedFromCache && (
                          <span className="rounded bg-elevated px-2 py-0.5 text-xs text-success">
                            Cache local · 0 tokens
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-body-sm text-text">{prop.knowledge.techniqueSummary}</p>
                    </div>
                    <button
                      type="button"
                      className={isSaved ? btnSecondaryCls : btnPrimaryCls}
                      disabled={Boolean(busy) || isSaved}
                      onClick={() => void saveProposal(prop, true)}
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      {isSaved ? 'Salva' : 'Salvar e ativar'}
                    </button>
                  </div>

                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-border-soft bg-elevated/35 p-2.5 text-xs">
                      <p className="font-semibold text-text">Observado na imagem</p>
                      <p className="mt-1 text-muted">
                        <strong>Enquadramento:</strong> {obs.framingLabel} ({obs.cameraPosition})
                      </p>
                      <p className="mt-0.5 text-muted">
                        <strong>Composição / foco:</strong> {obs.composition} · {obs.depthOfField}
                      </p>
                      <p className="mt-0.5 text-muted">
                        <strong>Ação / luz:</strong> {obs.subjectsAndActions} · {obs.lightingAndAtmosphere}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border-soft bg-elevated/35 p-2.5 text-xs">
                      <p className="font-semibold text-text">Inferência e aplicação musical</p>
                      <p className="mt-1 text-muted">
                        <strong>Gatilhos:</strong>{' '}
                        {inf.musicalTriggers.map((t) => NEURAL_MUSICAL_TRIGGER_LABELS_PT[t] ?? t).join(', ')}
                      </p>
                      <p className="mt-0.5 text-muted">
                        <strong>Energia:</strong>{' '}
                        {inf.energyRange.map((e) => NEURAL_ENERGY_LABELS_PT[e] ?? e).join(' / ')} ·{' '}
                        <strong>Duração:</strong> {inf.suggestedDurationSec.min}–{inf.suggestedDurationSec.max}s
                      </p>
                      <p className="mt-0.5 text-muted">
                        <strong>Movimento / Motor:</strong> {inf.suggestedCameraMotion} ·{' '}
                        {inf.recommendedEngine === 'comfy_audio2'
                          ? 'ComfyUI (Áudio 2)'
                          : inf.recommendedEngine === 'atlas_flow'
                            ? 'Atlas Flow'
                            : 'Camada A (LipSync)'}
                      </p>
                    </div>
                  </div>

                  <p className="mt-2 text-xs text-muted">
                    <strong>Continuidade:</strong> {inf.continuityConstraints[0]}
                  </p>
                </article>
              )
            })}
          </div>
        )}
      </div>

      {/* Monitoramento Real & Evolução */}
      {metrics && (
        <div className="mt-5 border-t border-border-soft pt-5">
          <h3 className="flex items-center gap-2 text-body-lg font-semibold text-text">
            <BarChart3 className="h-4 w-4" aria-hidden="true" />
            Monitoramento real e evolução
          </h3>
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-border-soft p-3">
              <dt className="text-xs text-muted">Imagens analisadas</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-text">{metrics.imagesAnalyzedCount}</dd>
            </div>
            <div className="rounded-lg border border-border-soft p-3">
              <dt className="text-xs text-muted">Memórias criadas</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-text">{metrics.memoriesCreatedCount}</dd>
            </div>
            <div className="rounded-lg border border-border-soft p-3">
              <dt className="text-xs text-muted">Memórias reutilizadas</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-text">{metrics.memoriesReusedCount}</dd>
            </div>
            <div className="rounded-lg border border-border-soft p-3">
              <dt className="text-xs text-muted">Reanálises evitadas</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-text">
                {metrics.duplicateAnalysesAvoidedCount}
              </dd>
            </div>
            <div className="rounded-lg border border-border-soft p-3">
              <dt className="text-xs text-muted">Chamadas externas IA</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-text">
                {metrics.externalAiRequestsCount}
              </dd>
            </div>
            <div className="rounded-lg border border-border-soft p-3">
              <dt className="text-xs text-muted">Tokens externos reportados</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-text">
                {metrics.reportedExternalTokens.callsWithReportedTokens > 0
                  ? metrics.reportedExternalTokens.totalTokens.toLocaleString('pt-BR')
                  : '—'}
              </dd>
            </div>
            <div className="rounded-lg border border-border-soft p-3">
              <dt className="text-xs text-muted">Aprovação / Rejeição</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-text">
                {metrics.decisionFeedback.approvalRate !== null
                  ? `${Math.round(metrics.decisionFeedback.approvalRate * 100)}%`
                  : '—'}
              </dd>
              <p className="text-xs text-muted tabular-nums">
                {metrics.decisionFeedback.approved} ok · {metrics.decisionFeedback.rejected + metrics.decisionFeedback.replaced} ajustes
              </p>
            </div>
            <div className="rounded-lg border border-border-soft p-3">
              <dt className="text-xs text-muted">Índice estruturado</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-text">
                {metrics.indexCoverage.structuredMemoriesConfirmed}
              </dd>
              <p className="text-xs text-muted tabular-nums">
                {metrics.indexCoverage.instrumentsIndexed.length} inst. · {metrics.indexCoverage.contextsIndexed.length} gatilhos
              </p>
            </div>
          </dl>
          <p className="mt-3 text-xs text-muted">{metrics.honestyNote}</p>
        </div>
      )}
    </section>
  )
}
