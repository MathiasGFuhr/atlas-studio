import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Clock,
  Edit3,
  Film,
  Layers,
  Loader2,
  Mic,
  Music,
  RefreshCw,
  Save,
  Scissors,
  Sparkles,
  X,
} from 'lucide-react'
import type {
  AiStudioIpcWorkspaceSnapshot,
  CoverageCategory,
  CoverageMapEditPatch,
  CoverageMapEditorialReservation,
  CoverageMapPerformanceUnit,
  CoverageMapRecord,
  CoverageMapTimelineSlot,
} from '@shared/aiStudio/ipcTypes'
import { getAtlasApi } from '../../../lib/api'
import {
  StudioButton,
  StudioCollapsible,
  StudioEmptyState,
  StudioModal,
  StudioPanel,
  StudioStatusBadge,
} from './studioDesign'
import { findActiveOperation } from './studioDomain'

type CoverageFilterId =
  | 'all'
  | 'vocal_singing'
  | 'spoken'
  | 'instrumental'
  | 'editorial_deferred'
  | 'flexible_or_alt'
  | 'needs_review'

function formatTc(sec: number): string {
  const safe = Math.max(0, sec)
  const mins = Math.floor(safe / 60)
  const rem = safe - mins * 60
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`
}

function categoryMeta(
  cat: CoverageCategory,
  deliveryMode?: string | null,
): { label: string; barClass: string; badgeTone: 'success' | 'info' | 'warning' | 'neutral' | 'active' } {
  if (cat === 'vocal_required') {
    if (deliveryMode === 'spoken') {
      return {
        label: 'Fala (LipSync)',
        barClass: 'bg-info/80 hover:bg-info',
        badgeTone: 'info',
      }
    }
    if (deliveryMode === 'mixed_vocal_spoken') {
      return {
        label: 'Fala + Canto (LipSync)',
        barClass: 'bg-accent/85 hover:bg-accent',
        badgeTone: 'active',
      }
    }
    return {
      label: 'Canto (LipSync)',
      barClass: 'bg-accent hover:bg-accent-hover',
      badgeTone: 'success',
    }
  }
  if (cat === 'instrumental_required') {
    return {
      label: 'Instrumental Sincronizado',
      barClass: 'bg-info hover:bg-info/90',
      badgeTone: 'info',
    }
  }
  if (cat === 'editorial_deferred') {
    return {
      label: 'Reservado ao Editor',
      barClass: 'bg-border-strong hover:bg-muted-2',
      badgeTone: 'neutral',
    }
  }
  if (cat === 'flexible') {
    return {
      label: 'Flexível / Alternativa',
      barClass: 'bg-warning/75 hover:bg-warning',
      badgeTone: 'warning',
    }
  }
  return {
    label: 'Opcional (apoio)',
    barClass: 'bg-elevated hover:bg-hover',
    badgeTone: 'neutral',
  }
}

function visualSubTypeLabel(subType: CoverageMapEditorialReservation['visualSubType']): string {
  switch (subType) {
    case 'band_complementary':
      return 'Imagem complementar da banda'
    case 'musician_interaction':
      return 'Interação entre músicos'
    case 'stage_wide':
      return 'Plano geral da apresentação'
    case 'audience_reaction':
      return 'Reação da plateia'
    case 'family_narrative':
      return 'Narrativa familiar'
    case 'empty_chair_symbol':
      return 'Cadeira vazia (símbolo)'
    case 'parents_prayer':
      return 'Pais em oração'
    case 'transition_editorial':
      return 'Transição editorial'
    default:
      return 'B-roll atmosférico'
  }
}

export function StudioCoverageMapPanel({
  snapshot,
  onSnapshotChange,
  onNotify,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const [generating, setGenerating] = useState(false)
  const [savingEdit, setSavingEdit] = useState(false)
  const [filter, setFilter] = useState<CoverageFilterId>('all')
  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number | null>(null)
  const [editingPerf, setEditingPerf] = useState<CoverageMapPerformanceUnit | null>(null)
  const [editingRes, setEditingRes] = useState<CoverageMapEditorialReservation | null>(null)

  // Campos controlados do modal de edição sem reiniciar a produção
  const [editJustification, setEditJustification] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editResCategory, setEditResCategory] = useState<'editorial_deferred' | 'flexible' | 'optional'>(
    'editorial_deferred',
  )
  const [editNeedsReview, setEditNeedsReview] = useState(false)
  const [editHumanNote, setEditHumanNote] = useState('')

  const activeOp = useMemo(() => findActiveOperation(snapshot, 'coverage_map'), [snapshot])
  const activeArtOp = useMemo(() => findActiveOperation(snapshot, 'art_direction'), [snapshot])
  const isRunning = generating || Boolean(activeOp)
  const isBlockedByArtDirection = !isRunning && Boolean(activeArtOp)
  const [elapsedSec, setElapsedSec] = useState(0)

  useEffect(() => {
    if (!isRunning) {
      setElapsedSec(0)
      return
    }
    const baseMs = activeOp?.startedAt ? Date.parse(activeOp.startedAt) : Date.now()
    const originMs = Number.isFinite(baseMs) ? baseMs : Date.now()
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - originMs) / 1000)))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [isRunning, activeOp?.startedAt])

  const elapsedLabel = `${String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:${String(elapsedSec % 60).padStart(2, '0')}`
  const approvedConcept = useMemo(
    () =>
      snapshot.concepts.find((c) => c.id === snapshot.run.approvedConceptId || c.status === 'approved') ??
      null,
    [snapshot.concepts, snapshot.run.approvedConceptId],
  )
  const map: CoverageMapRecord | null = snapshot.coverageMap ?? null

  const perfById = useMemo(
    () => new Map((map?.performanceUnits ?? []).map((p) => [p.perfId, p])),
    [map],
  )
  const resById = useMemo(
    () => new Map((map?.editorialReservations ?? []).map((r) => [r.resId, r])),
    [map],
  )

  const filteredSlots = useMemo(() => {
    if (!map) return []
    return map.timelineSlots.filter((slot) => {
      const perf = slot.primarySourceType === 'performance_unit' ? perfById.get(slot.primaryRefId) : null
      if (filter === 'all') return true
      if (filter === 'vocal_singing') {
        return slot.primaryCategory === 'vocal_required' && perf?.deliveryMode !== 'spoken'
      }
      if (filter === 'spoken') {
        return (
          slot.primaryCategory === 'vocal_required' &&
          (perf?.deliveryMode === 'spoken' || perf?.deliveryMode === 'mixed_vocal_spoken')
        )
      }
      if (filter === 'instrumental') return slot.primaryCategory === 'instrumental_required'
      if (filter === 'editorial_deferred') return slot.primaryCategory === 'editorial_deferred'
      if (filter === 'flexible_or_alt') {
        return slot.primaryCategory === 'flexible' || slot.alternativeRefIds.length > 0
      }
      if (filter === 'needs_review') return slot.needsHumanReview
      return true
    })
  }, [map, filter, perfById])

  const selectedSlot: CoverageMapTimelineSlot | null = useMemo(() => {
    if (!map || map.timelineSlots.length === 0) return null
    if (selectedSlotIndex != null) {
      return map.timelineSlots.find((s) => s.slotIndex === selectedSlotIndex) ?? map.timelineSlots[0]!
    }
    return filteredSlots[0] ?? map.timelineSlots[0]!
  }, [map, selectedSlotIndex, filteredSlots])

  async function handleGenerate(forceRegenerate = false) {
    if (isRunning || !approvedConcept) return
    setGenerating(true)
    try {
      const next = await api.aiStudio.generateCoverageMap({
        runId: snapshot.run.id,
        forceRegenerate,
      })
      onSnapshotChange(next)
      onNotify(
        `Mapa Inteligente de Cobertura v${next.coverageMap?.version ?? 1} pronto (${next.coverageMap?.performanceUnits.length ?? 0} performances iniciais e ${next.coverageMap?.editorialReservations.length ?? 0} reservas editoriais).`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setGenerating(false)
    }
  }

  function openEditPerf(perf: CoverageMapPerformanceUnit) {
    setEditingRes(null)
    setEditingPerf(perf)
    setEditJustification(perf.artisticJustification)
    setEditNotes(perf.deliveryAndActingNote)
    setEditNeedsReview(perf.needsHumanReview)
    setEditHumanNote('')
  }

  function openEditRes(res: CoverageMapEditorialReservation) {
    setEditingPerf(null)
    setEditingRes(res)
    setEditJustification(res.artisticJustification)
    setEditNotes(res.desiredVisualContent)
    setEditResCategory(res.category)
    setEditNeedsReview(res.needsHumanReview)
    setEditHumanNote('')
  }

  async function handleSaveEdit() {
    if (savingEdit || (!editingPerf && !editingRes)) return
    setSavingEdit(true)
    try {
      const patch: CoverageMapEditPatch = {
        humanEditNote: editHumanNote.trim() || null,
      }
      if (editingPerf) {
        patch.performanceUnitUpdates = [
          {
            perfId: editingPerf.perfId,
            artisticJustification: editJustification.trim(),
            deliveryAndActingNote: editNotes.trim(),
            needsHumanReview: editNeedsReview,
          },
        ]
      } else if (editingRes) {
        patch.editorialReservationUpdates = [
          {
            resId: editingRes.resId,
            category: editResCategory,
            isMandatoryForTimeline: editResCategory === 'optional' ? false : true,
            artisticJustification: editJustification.trim(),
            desiredVisualContent: editNotes.trim(),
            needsHumanReview: editNeedsReview,
          },
        ]
      }
      const next = await api.aiStudio.updateCoverageMap({
        runId: snapshot.run.id,
        patch,
      })
      onSnapshotChange(next)
      setEditingPerf(null)
      setEditingRes(null)
      onNotify(`Mapa de Cobertura atualizado para v${next.coverageMap?.version ?? 1} sem reiniciar a produção.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingEdit(false)
    }
  }

  return (
    <StudioPanel
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <Layers className="h-4 w-4 text-muted" />
          <span>Mapa Inteligente de Cobertura Cinematográfica (P05)</span>
          {map ? (
            <StudioStatusBadge compact label={`v${map.version}`} tone="info" />
          ) : null}
          {map?.provenance ? (
            <StudioStatusBadge
              compact
              label={`${map.provenance.provider.toUpperCase()} · ${map.provenance.canonicalModel || 'padrão'}`}
              tone="active"
            />
          ) : null}
        </span>
      }
      subtitle="Decide quais performances precisam ser geradas no ComfyUI antes da edição e quais trechos ficam reservados para resolução cinematográfica no Editor com IA — sem cotas fixas."
      actions={
        approvedConcept ? (
          <div className="flex flex-wrap items-center gap-2">
            <StudioButton
              variant={map ? 'subtle' : 'primary'}
              size="xs"
              loading={isRunning}
              disabled={isRunning || isBlockedByArtDirection}
              title={
                isBlockedByArtDirection
                  ? 'Aguarde a Bíblia Visual (P06) concluir para evitar duas chamadas pesadas simultâneas'
                  : undefined
              }
              onClick={() => void handleGenerate(Boolean(map))}
            >
              {map ? <RefreshCw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
              {isRunning
                ? 'Planejando cobertura...'
                : map
                  ? 'Replanejar com IA'
                  : 'Gerar Mapa de Cobertura'}
            </StudioButton>
          </div>
        ) : undefined
      }
    >
      {isRunning && !map ? (
        <div
          data-testid="coverage-map-loading"
          className="mx-auto flex max-w-2xl flex-col items-center gap-3 rounded-xl border border-accent/30 bg-accent/8 p-6 text-center"
        >
          <Loader2 className="h-5 w-5 animate-spin text-accent" />
          <div className="text-sm font-semibold text-text">
            Construindo Mapa Inteligente de Cobertura Cinematográfica
          </div>
          <p className="text-xs text-muted">
            {activeOp?.stageLabel ||
              'Analisando letra, análise musical P02, intervalos P03 e o conceito aprovado para definir performances e reservas editoriais...'}
          </p>
          <p className="text-xs tabular-nums text-muted-2">
            Tempo decorrido: {elapsedLabel}
          </p>
        </div>
      ) : !map ? (
        <StudioEmptyState
          icon={<Layers className="h-5 w-5 text-muted" />}
          title="Mapa de Cobertura ainda não gerado"
          description={
            approvedConcept
              ? `O conceito "${approvedConcept.title}" está selecionado. Gere o Mapa Inteligente de Cobertura (P05) para definir somente as performances necessárias e reservar os B-rolls para o Editor com IA antes da Bíblia Visual (P06).`
              : 'Selecione primeiro um dos conceitos criativos acima para planejar a cobertura cinematográfica.'
          }
          action={
            approvedConcept ? (
              <StudioButton
                variant="primary"
                loading={isRunning}
                disabled={isRunning || isBlockedByArtDirection}
                title={
                  isBlockedByArtDirection
                    ? 'Aguarde a Bíblia Visual (P06) concluir para evitar duas chamadas pesadas simultâneas'
                    : undefined
                }
                onClick={() => void handleGenerate(false)}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Gerar Mapa de Cobertura (P05)
              </StudioButton>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-5" data-testid="coverage-map-ready">
          {/* Resumo objetivo de escalas: Intervalos ≠ Faixas ≠ Jobs ≠ Imagens */}
          <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-border-soft bg-topbar/60 divide-x divide-y divide-border-soft sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0">
            <div className="p-3.5">
              <div className="text-xs text-muted">Duração Master</div>
              <div className="mt-1 text-base font-semibold tabular-nums text-ivory">
                {formatTc(map.masterDurationSec)}
              </div>
              <div className="mt-0.5 text-xs tabular-nums text-muted">
                {map.masterDurationSec.toFixed(2)}s · {map.workflowPreset.toUpperCase()}
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-xs text-muted">Intervalos P03 × Faixas</div>
              <div className="mt-1 text-base font-semibold tabular-nums text-ivory">
                {map.baselineComparison.smartMusicIntervalsCount} → {map.timelineSlots.length}
              </div>
              <div className="mt-0.5 text-xs text-muted">
                Estrutura musical ≠ jobs
              </div>
            </div>

            <div className="bg-accent-subtle/20 p-3.5">
              <div className="text-xs font-medium text-accent">Jobs ComfyUI Previstos</div>
              <div className="mt-1 text-base font-semibold tabular-nums text-ivory">
                {map.baselineComparison.smartPerformanceJobsCount}
              </div>
              <div className="mt-0.5 text-xs tabular-nums text-muted">
                {map.baselineComparison.smartVocalSingingJobsCount} canto · {map.baselineComparison.smartSpokenJobsCount} fala · {map.baselineComparison.smartMixedVocalSpokenJobsCount} misto · {map.baselineComparison.smartInstrumentalSyncedJobsCount} instr.
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-xs text-muted">Reservados ao Editor</div>
              <div className="mt-1 text-base font-semibold tabular-nums text-ivory">
                {map.baselineComparison.smartEditorialDeferredMandatoryCount}
              </div>
              <div className="mt-0.5 text-xs tabular-nums text-muted">
                +{map.baselineComparison.smartFlexibleCount} flexíveis · +{map.baselineComparison.smartOptionalCount} opcionais
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-xs text-muted">Imagens Iniciais (P08)</div>
              <div className="mt-1 text-base font-semibold tabular-nums text-ivory">
                {map.baselineComparison.smartInitialImagesNeededCount}
              </div>
              <div className="mt-0.5 text-xs text-muted">
                Apenas performances
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-xs text-muted">Geração Prevista (Estim.)</div>
              <div className="mt-1 text-base font-semibold tabular-nums text-ivory">
                {map.baselineComparison.smartTotalGenerationSec.toFixed(0)}s
              </div>
              <div className="mt-0.5 text-xs tabular-nums text-gold">
                {map.baselineComparison.smartTotalFrames.toLocaleString('pt-BR')}f · -{map.baselineComparison.savedGenerationPercent}% vs 100%
              </div>
            </div>
          </div>

          {/* Aviso epistêmico transparente: estimativa ≠ custo financeiro comprovado */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-input/60 px-3.5 py-2 text-xs text-muted">
            <span className="inline-flex items-center gap-2">
              {map.validation.valid ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              )}
              <span>
                Cobertura <strong>00:00 → {formatTc(map.masterDurationSec)}</strong> (lacuna{' '}
                <strong className="tabular-nums">{map.validation.coverageGapSec.toFixed(2)}s</strong> · limites{' '}
                {map.workflowPreset.toUpperCase()} 4–{map.workflowPreset === 'ltx-2.3-hq-a' ? '24' : '30'}s validados).{' '}
                {map.baselineComparison.honestFinancialDisclaimer}
              </span>
            </span>
          </div>

          {/* Faixa visual proporcional da timeline inteira (0.00s -> 283.96s) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-text">
                Linha do tempo de cobertura ({map.timelineSlots.length} faixas · clique para inspecionar)
              </span>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-accent" /> Canto
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-info" /> Fala / Instrumental
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-border-strong" /> Editor com IA
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-warning/75" /> Flexível
                </span>
              </div>
            </div>
            <div className="flex h-9 w-full overflow-hidden rounded-lg border border-border-soft bg-input p-0.5">
              {map.timelineSlots.map((slot) => {
                const widthPct = Math.max(
                  0.6,
                  (slot.durationSec / Math.max(1, map.masterDurationSec)) * 100,
                )
                const perf =
                  slot.primarySourceType === 'performance_unit' ? perfById.get(slot.primaryRefId) : null
                const meta = categoryMeta(slot.primaryCategory, perf?.deliveryMode)
                const isSelected = selectedSlot?.slotIndex === slot.slotIndex
                return (
                  <button
                    key={slot.slotIndex}
                    type="button"
                    style={{ width: `${widthPct}%` }}
                    title={`#${slot.slotIndex} ${formatTc(slot.startSec)}–${formatTc(slot.endSec)} · ${meta.label} (${slot.primaryRefId})`}
                    onClick={() => setSelectedSlotIndex(slot.slotIndex)}
                    className={`relative h-full border-r border-bg/70 transition-opacity ${meta.barClass} ${
                      isSelected ? 'ring-2 ring-ivory z-10 opacity-100' : 'opacity-85 hover:opacity-100'
                    }`}
                  >
                    {slot.needsHumanReview ? (
                      <span
                        className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-warning"
                        aria-label="Requer revisão auditiva"
                      />
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Filtros rápidos */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `Todas as faixas (${map.timelineSlots.length})` },
                { id: 'vocal_singing', label: 'Performances Vocais' },
                { id: 'spoken', label: 'Falas' },
                { id: 'instrumental', label: 'Instrumentais Sincronizados' },
                { id: 'editorial_deferred', label: 'Reservados ao Editor' },
                { id: 'flexible_or_alt', label: 'Alternativas / Flexíveis' },
                {
                  id: 'needs_review',
                  label: `Revisão (${map.timelineSlots.filter((s) => s.needsHumanReview).length})`,
                },
              ] as Array<{ id: CoverageFilterId; label: string }>
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setFilter(btn.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  filter === btn.id
                    ? 'border-accent/50 bg-accent/15 text-ivory'
                    : 'border-border-soft bg-topbar/60 text-muted hover:border-border-strong hover:text-text'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          {/* Grade assimétrica: Lista de faixas à esquerda + Inspetor/Editor detalhado à direita */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1 lg:col-span-7">
              {filteredSlots.map((slot) => {
                const perf =
                  slot.primarySourceType === 'performance_unit' ? perfById.get(slot.primaryRefId) : null
                const res =
                  slot.primarySourceType === 'editorial_reservation'
                    ? resById.get(slot.primaryRefId)
                    : null
                const meta = categoryMeta(slot.primaryCategory, perf?.deliveryMode)
                const isSelected = selectedSlot?.slotIndex === slot.slotIndex

                return (
                  <button
                    key={slot.slotIndex}
                    type="button"
                    onClick={() => setSelectedSlotIndex(slot.slotIndex)}
                    className={`w-full rounded-lg border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-accent/60 bg-accent-subtle/20'
                        : 'border-border-soft bg-topbar/45 hover:border-border-strong'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold tabular-nums text-text">
                          #{slot.slotIndex} · {formatTc(slot.startSec)}–{formatTc(slot.endSec)}
                        </span>
                        <span className="text-xs tabular-nums text-muted-2">
                          ({slot.durationSec.toFixed(2)}s)
                        </span>
                        <StudioStatusBadge compact label={meta.label} tone={meta.badgeTone} />
                        {slot.needsHumanReview ? (
                          <StudioStatusBadge compact label="Revisão auditiva" tone="warning" />
                        ) : null}
                      </div>
                      <span className="text-xs font-mono text-muted">
                        {slot.primaryRefId}
                        {slot.alternativeRefIds.length > 0
                          ? ` + ${slot.alternativeRefIds.length} alt.`
                          : ''}
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-medium text-text">
                      {slot.musicalSection} — {perf?.label || res?.label || slot.primaryRefId}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-muted">{slot.artisticJustification}</p>
                  </button>
                )
              })}
            </div>

            {/* Painel lateral de detalhe + edição inline */}
            <div className="rounded-lg border border-border-soft bg-topbar/60 p-4 lg:col-span-5">
              {selectedSlot ? (
                (() => {
                  const perf =
                    selectedSlot.primarySourceType === 'performance_unit'
                      ? perfById.get(selectedSlot.primaryRefId) ?? null
                      : null
                  const res =
                    selectedSlot.primarySourceType === 'editorial_reservation'
                      ? resById.get(selectedSlot.primaryRefId) ?? null
                      : null
                  const meta = categoryMeta(selectedSlot.primaryCategory, perf?.deliveryMode)

                  return (
                    <div className="space-y-3.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs text-muted-2">
                            Faixa #{selectedSlot.slotIndex} · {formatTc(selectedSlot.startSec)} →{' '}
                            {formatTc(selectedSlot.endSec)}
                          </div>
                          <h4 className="mt-0.5 text-sm font-semibold text-text">
                            {perf?.label || res?.label || selectedSlot.musicalSection}
                          </h4>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <StudioStatusBadge compact label={meta.label} tone={meta.badgeTone} />
                            <span className="font-mono text-xs text-muted">
                              {selectedSlot.primaryRefId}
                            </span>
                            {selectedSlot.isMandatoryCoverage ? (
                              <StudioStatusBadge compact label="Cobertura obrigatória" tone="neutral" />
                            ) : (
                              <StudioStatusBadge compact label="Opcional" tone="neutral" />
                            )}
                          </div>
                        </div>
                        {perf ? (
                          <StudioButton variant="subtle" size="xs" onClick={() => openEditPerf(perf)}>
                            <Edit3 className="h-3.5 w-3.5" />
                            Ajustar
                          </StudioButton>
                        ) : res ? (
                          <StudioButton variant="subtle" size="xs" onClick={() => openEditRes(res)}>
                            <Edit3 className="h-3.5 w-3.5" />
                            Ajustar
                          </StudioButton>
                        ) : null}
                      </div>

                      <div className="border-t border-border-soft pt-3">
                        <div className="font-medium text-text">Justificativa artística</div>
                        <p className="mt-1 leading-relaxed text-muted">
                          {selectedSlot.artisticJustification}
                        </p>
                      </div>

                      {perf ? (
                        <div className="space-y-2.5 border-t border-border-soft pt-3">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3.5 w-3.5 text-muted" />
                              Editorial: <strong className="text-text">{perf.editDurationSec.toFixed(2)}s</strong>
                            </span>
                            <span>·</span>
                            <span>
                              Geração LTX:{' '}
                              <strong className="text-text">
                                {perf.workflowCheck.workflowInjectedDurationSec}s ({perf.workflowCheck.workflowComputedFrames}f)
                              </strong>
                            </span>
                            <span>·</span>
                            <span>
                              syncOffset: <strong className="text-text">{perf.syncOffsetSec.toFixed(2)}s</strong>
                            </span>
                          </div>
                          <div>
                            <span className="font-medium text-text">Atuação / Entrega: </span>
                            <span className="text-muted">{perf.deliveryAndActingNote}</span>
                          </div>
                          <div>
                            <span className="font-medium text-text">Câmera e enquadramento: </span>
                            <span className="text-muted">
                              {perf.framingAndPerspective} — {perf.cameraDirection}
                            </span>
                          </div>
                          <div>
                            <span className="font-medium text-text">Participantes e instrumentos: </span>
                            <span className="text-muted">
                              {perf.participants.join(', ') || 'Conforme cena'}
                              {perf.instruments.length > 0 ? ` (${perf.instruments.join(', ')})` : ''}
                            </span>
                          </div>
                          {perf.reusableSubSlices.length > 0 ? (
                            <div className="rounded-lg border border-border-soft bg-input/60 p-2.5">
                              <div className="font-medium text-text">
                                Aproveitamento em múltiplos planos ({perf.reusableSubSlices.length}):
                              </div>
                              <ul className="mt-1 space-y-1 text-xs text-muted">
                                {perf.reusableSubSlices.map((sl, i) => (
                                  <li key={i}>
                                    <span className="tabular-nums text-text">
                                      {formatTc(sl.startSec)}–{formatTc(sl.endSec)}
                                    </span>{' '}
                                    — {sl.purpose}
                                    {sl.canIntercutWithBroll ? ' (aceita intercut B-roll)' : ''}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {res ? (
                        <div className="space-y-2 border-t border-border-soft pt-3">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-accent">
                            <Scissors className="h-3.5 w-3.5" />
                            <span>{visualSubTypeLabel(res.visualSubType)}</span>
                            <span>·</span>
                            <span>Resolução: {res.mediaResolutionMode}</span>
                          </div>
                          <div>
                            <span className="font-medium text-text">Intenção narrativa: </span>
                            <span className="text-muted">{res.narrativeIntent}</span>
                          </div>
                          <div>
                            <span className="font-medium text-text">Função emocional: </span>
                            <span className="text-muted">{res.emotionalFunction}</span>
                          </div>
                          <div>
                            <span className="font-medium text-text">Conteúdo visual desejado: </span>
                            <span className="text-muted">{res.desiredVisualContent}</span>
                          </div>
                          <div>
                            <span className="font-medium text-text">Continuidade (antes → depois): </span>
                            <span className="text-muted">
                              {res.continuityBefore} → {res.continuityAfter}
                            </span>
                          </div>
                          <div>
                            <span className="font-medium text-text">Critério de aceitação: </span>
                            <span className="text-muted">{res.acceptanceCriteria}</span>
                          </div>
                        </div>
                      ) : null}

                      {selectedSlot.alternativeRefIds.length > 0 ? (
                        <div className="border-t border-border-soft pt-2.5 text-xs text-muted">
                          <strong className="text-text">Alternativas de montagem:</strong>{' '}
                          {selectedSlot.alternativeRefIds.join(', ')}
                        </div>
                      ) : null}

                      {selectedSlot.authoringOrigin === 'human_localized_adjustment' ||
                      perf?.authoringOrigin === 'human_localized_adjustment' ||
                      res?.authoringOrigin === 'human_localized_adjustment' ? (
                        <div className="rounded-lg border border-accent/35 bg-accent-subtle/20 p-2.5 text-xs text-text">
                          <strong className="text-accent">Intervenção artística do proprietário (v{map.version}):</strong>{' '}
                          Adição/ajuste localizado aprovado pelo diretor humano — preservando separadamente a autoria base do provedor ({map.provenance.provider}).
                        </div>
                      ) : null}

                      {selectedSlot.needsHumanReview ? (
                        <div className="rounded-lg border border-warning/35 bg-warning-subtle/35 p-2.5 text-xs text-warning">
                          <strong>Revisão auditiva pendente (REV-P03-01):</strong>{' '}
                          {selectedSlot.reviewReason || 'Trecho marcado para conferência humana antes da geração.'}
                        </div>
                      ) : null}
                    </div>
                  )
                })()
              ) : null}
            </div>
          </div>

          {/* Comparação Antes × Depois e Contratos P06–P12 */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <StudioCollapsible title="Comparação Antes (100% ComfyUI) × Depois (Mapa Inteligente P05)">
              <div className="space-y-2.5 text-xs text-muted">
                <p>{map.baselineComparison.baselineMethodDescription}</p>
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-border-soft bg-input/60 p-3 tabular-nums">
                  <div>
                    <div className="text-xs text-muted-2">Antes (CONF-P05-QUOTA-01)</div>
                    <div className="mt-1 font-semibold text-text">
                      {map.baselineComparison.baselinePredictedComfyJobsCount} jobs ·{' '}
                      {map.baselineComparison.baselinePredictedGenerationSec.toFixed(0)}s
                    </div>
                    <div className="text-xs">
                      {map.baselineComparison.baselinePredictedFrames.toLocaleString('pt-BR')} frames ·{' '}
                      {map.baselineComparison.baselinePredictedInitialImagesCount} imagens
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-accent">Depois (Mapa Inteligente P05)</div>
                    <div className="mt-1 font-semibold text-text">
                      {map.baselineComparison.smartPerformanceJobsCount} jobs ·{' '}
                      {map.baselineComparison.smartTotalGenerationSec.toFixed(0)}s
                    </div>
                    <div className="text-xs text-accent">
                      -{map.baselineComparison.redundantJobsAvoidedCount} jobs · -
                      {map.baselineComparison.savedGenerationSec.toFixed(0)}s (-
                      {map.baselineComparison.savedGenerationPercent}%) · -
                      {map.baselineComparison.savedFrames.toLocaleString('pt-BR')} frames
                    </div>
                  </div>
                </div>
                <ul className="list-disc space-y-1 pl-4 text-xs">
                  {map.baselineComparison.assumptions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </div>
            </StudioCollapsible>

            <StudioCollapsible title="Direção Geral, Proveniência e Contratos P06–P12">
              <div className="space-y-2 text-xs text-muted">
                <p>
                  <strong className="text-text">Visão artística:</strong> {map.directorOverview.artisticSummary}
                </p>
                <p>
                  <strong className="text-text">Falas × Canto:</strong> {map.directorOverview.spokenVsSingingApproach}
                </p>
                <p>
                  <strong className="text-text">Instrumental (A/B/C/D):</strong>{' '}
                  {map.directorOverview.instrumentalDistinctionApproach}
                </p>
                <div className="rounded-lg border border-border-soft bg-input/60 p-2.5 text-xs space-y-1">
                  <div>
                    <strong className="text-text">P06 (Bíblia Visual):</strong>{' '}
                    {map.downstreamContracts.p06VisualBible.note}
                  </div>
                  <div>
                    <strong className="text-text">P08 (Imagens Primeiro):</strong>{' '}
                    {map.downstreamContracts.p08InitialMedia.note}
                  </div>
                  <div>
                    <strong className="text-text">P11/P12 (Editor com IA):</strong>{' '}
                    {map.downstreamContracts.p11p12Editor.note}
                  </div>
                </div>
                <div className="flex flex-wrap gap-3 pt-1 text-xs text-muted-2">
                  <span>
                    <Mic className="mr-1 inline h-3 w-3" />
                    Provedor: {map.provenance.provider} ({map.provenance.canonicalModel || 'padrão'})
                  </span>
                  <span>
                    <Film className="mr-1 inline h-3 w-3" />
                    Tempo: {(map.provenance.durationMs / 1000).toFixed(1)}s
                  </span>
                  <span>
                    <Clapperboard className="mr-1 inline h-3 w-3" />
                    Edições manuais: {map.provenance.humanEditsCount}
                  </span>
                  <span>
                    <Music className="mr-1 inline h-3 w-3" />
                    Cota fixa Atlas: não
                  </span>
                </div>
                {map.provenance.humanInterventions && map.provenance.humanInterventions.length > 0 ? (
                  <div className="rounded-lg border border-accent/30 bg-accent-subtle/15 p-2.5 text-xs space-y-1">
                    <div className="font-medium text-text">
                      Intervenções artísticas do proprietário (separadas da autoria base {map.provenance.provider.toUpperCase()}):
                    </div>
                    <ul className="list-disc space-y-1 pl-4 text-muted">
                      {map.provenance.humanInterventions.map((inv, idx) => (
                        <li key={idx}>
                          <strong className="text-text">v{inv.version}</strong> ({inv.actor}): {inv.summary}
                          {inv.addedPerformanceIds.length > 0
                            ? ` · +Performances: ${inv.addedPerformanceIds.join(', ')}`
                            : ''}
                          {inv.addedReservationIds.length > 0
                            ? ` · +Reservas: ${inv.addedReservationIds.join(', ')}`
                            : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </StudioCollapsible>
          </div>
        </div>
      )}

      {/* Modal de ajuste incremental sem reiniciar a produção */}
      <StudioModal
        open={Boolean(editingPerf || editingRes)}
        maxWidth="max-w-xl"
        title={
          editingPerf
            ? `Ajustar performance ${editingPerf.perfId}`
            : editingRes
              ? `Ajustar reserva editorial ${editingRes.resId}`
              : ''
        }
        subtitle="Salva uma nova versão do Mapa de Cobertura sem reiniciar análise musical ou conceitos."
        onClose={() => {
          if (!savingEdit) {
            setEditingPerf(null)
            setEditingRes(null)
          }
        }}
        footer={
          <div className="flex items-center justify-end gap-2">
            <StudioButton
              variant="secondary"
              size="xs"
              disabled={savingEdit}
              onClick={() => {
                setEditingPerf(null)
                setEditingRes(null)
              }}
            >
              <X className="h-3.5 w-3.5" />
              Cancelar
            </StudioButton>
            <StudioButton
              variant="primary"
              size="xs"
              loading={savingEdit}
              onClick={() => void handleSaveEdit()}
            >
              <Save className="h-3.5 w-3.5" />
              Salvar revisão
            </StudioButton>
          </div>
        }
      >
        <div className="space-y-3 text-xs">
          {editingRes ? (
            <label className="block space-y-1">
              <span className="font-medium text-text">Categoria da reserva</span>
              <select
                value={editResCategory}
                onChange={(e) =>
                  setEditResCategory(e.target.value as 'editorial_deferred' | 'flexible' | 'optional')
                }
                className="w-full rounded-lg border border-border bg-input px-3 py-2 text-xs text-text"
              >
                <option value="editorial_deferred">Reservado ao Editor (obrigatório na timeline)</option>
                <option value="flexible">Flexível (alternativas cinematográficas)</option>
                <option value="optional">Opcional (material complementar de apoio)</option>
              </select>
            </label>
          ) : null}

          <label className="block space-y-1">
            <span className="font-medium text-text">
              {editingPerf ? 'Direção de atuação / entrega' : 'Conteúdo visual desejado'}
            </span>
            <textarea
              rows={3}
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              className="w-full rounded-lg border border-border bg-input px-3 py-2 text-xs text-text"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-medium text-text">Justificativa artística</span>
            <textarea
              rows={3}
              value={editJustification}
              onChange={(e) => setEditJustification(e.target.value)}
              className="w-full rounded-lg border border-border bg-input px-3 py-2 text-xs text-text"
            />
          </label>

          <label className="flex items-center gap-2 text-xs text-text">
            <input
              type="checkbox"
              checked={editNeedsReview}
              onChange={(e) => setEditNeedsReview(e.target.checked)}
              className="rounded border-border bg-input"
            />
            <span>Manter marcado para revisão auditiva/humana</span>
          </label>

          <label className="block space-y-1">
            <span className="font-medium text-text">Nota da revisão (opcional)</span>
            <input
              type="text"
              value={editHumanNote}
              onChange={(e) => setEditHumanNote(e.target.value)}
              placeholder="Ex.: Reforçar olhar da mãe antes da oração"
              className="w-full rounded-lg border border-border bg-input px-3 py-2 text-xs text-text"
            />
          </label>
        </div>
      </StudioModal>
    </StudioPanel>
  )
}
