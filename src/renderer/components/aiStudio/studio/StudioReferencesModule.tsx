import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  GitBranch,
  Images,
  LayoutGrid,
  List,
  Lock,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Upload,
  XCircle,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import { resolveRunReferenceImageModel } from '@shared/aiStudio/types'
import { canonicalizeFlowModelName } from '@shared/aiStudio/flowAccountCapabilities'
import {
  inspectReferenceCriticalDefects,
  type ReferenceVisualQcDefectClass,
  type ReferenceVisualQcObservationStatus,
  type VisualReferenceDependencyNode,
} from '@shared/aiStudio/visualDependencyEngine'
import { getAtlasApi } from '../../../lib/api'
import { useFlowAccountCapabilities } from '../../../lib/flowAccountCapabilitiesStore'
import { ImageZoomCompareModal, LocalImageThumb } from '../AiStudioMediaPreview'
import { ReferenceApprovalModal, type ReferenceApprovalConfirmPayload } from '../ReferenceApprovalModal'
import { StudioVisualBiblePanel } from './StudioVisualBiblePanel'
import {
  StudioButton,
  StudioCardGenerationProgressOverlay,
  StudioCollapsible,
  StudioDrawer,
  StudioDropdownMenu,
  StudioEmptyState,
  StudioProgressBar,
  StudioSegmentedControl,
  StudioStatusBadge,
} from './studioDesign'
import {
  REFERENCE_CATEGORY_LABELS,
  classifyReferenceCategory,
  fileBasename,
  isJobActiveStatus,
  resolveReferenceCardProgress,
  translateReferenceStatus,
  type ReferenceCategoryKey,
} from './studioDomain'

type RefViewMode = 'grid' | 'list' | 'dependencies'
type RefStatusFilter = 'all' | 'approved' | 'pending_review' | 'planned' | 'rejected'

const QC_OBS_LABELS: Record<
  ReferenceVisualQcObservationStatus,
  { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' | 'info' }
> = {
  verified_match: { label: 'Verificado', tone: 'success' },
  incorrect: { label: 'Incorreto', tone: 'danger' },
  missing: { label: 'Ausente', tone: 'danger' },
  occluded: { label: 'Encoberto', tone: 'neutral' },
  partially_visible: { label: 'Parcialmente visível', tone: 'warning' },
  not_verifiable_at_angle: { label: 'Não verificável no ângulo', tone: 'neutral' },
  incompatible_with_reference: { label: 'Incompatível', tone: 'danger' },
}

const QC_DEFECT_CLASS_LABELS: Record<
  ReferenceVisualQcDefectClass,
  { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' | 'info' }
> = {
  critical_identity_defect: { label: 'Crítico · Identidade', tone: 'danger' },
  critical_continuity_defect: { label: 'Crítico · Continuidade', tone: 'danger' },
  technical_incompatibility: { label: 'Incompatibilidade técnica', tone: 'danger' },
  relevant_aesthetic_divergence: { label: 'Divergência estética relevante', tone: 'warning' },
  minor_aesthetic_divergence: { label: 'Pequena divergência estética', tone: 'info' },
  non_verifiable_feature: { label: 'Não verificável', tone: 'neutral' },
}

function isBlockingProductionReference(node: VisualReferenceDependencyNode): boolean {
  if (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity' ||
    node.deferredToEditor
  ) {
    return false
  }
  const indispensable =
    node.referenceTier === 'indispensable_initial' ||
    node.referenceTier == null ||
    node.nodeKind === 'stage_master_composition'
  return indispensable && node.status !== 'approved'
}

function resolveLatestVersionCredits(node: VisualReferenceDependencyNode): number | null {
  const latest = node.versionHistory[node.versionHistory.length - 1]
  return typeof latest?.creditsUsed === 'number' && Number.isFinite(latest.creditsUsed)
    ? latest.creditsUsed
    : null
}

export function StudioReferencesModule({
  snapshot,
  onSnapshotChange,
  onNotify,
  onOpenStoryboard,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onOpenStoryboard: () => void
}) {
  const api = getAtlasApi()

  const [viewMode, setViewMode] = useState<RefViewMode>('grid')
  const [categoryFilter, setCategoryFilter] = useState<ReferenceCategoryKey>('all')
  const [statusFilter, setStatusFilter] = useState<RefStatusFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedRefId, setSelectedRefId] = useState<string | null>(null)
  const [approvalMode, setApprovalMode] = useState<'guided' | 'autonomous'>(() =>
    snapshot.referenceBatch?.approvalMode ??
    (snapshot.run.autonomyLevel === 'autonomous_bounded' ? 'autonomous' : 'guided'),
  )

  const [batchBusy, setBatchBusy] = useState(false)
  const [nodeActionBusy, setNodeActionBusy] = useState<string | null>(null)
  const [editingPrompt, setEditingPrompt] = useState('')
  const [savingPrompt, setSavingPrompt] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [showRejectBox, setShowRejectBox] = useState(false)
  const [approvalModalNode, setApprovalModalNode] = useState<VisualReferenceDependencyNode | null>(null)
  const [showLocalizedEditBox, setShowLocalizedEditBox] = useState(false)
  const [localizedEditInstruction, setLocalizedEditInstruction] = useState('')
  const [regenModelOverride, setRegenModelOverride] = useState<string>('')
  const [zoomState, setZoomState] = useState<{
    open: boolean
    title: string
    primaryPath: string | null
    primaryLabel?: string
    secondaryPath?: string | null
    secondaryLabel?: string
  }>({ open: false, title: '', primaryPath: null })

  const activeRefImageModel = resolveRunReferenceImageModel(snapshot.run)
  const { imageModelsResponse } = useFlowAccountCapabilities({
    autoLoad: true,
    selectedImageModelId: activeRefImageModel,
  })
  const availableImageModels = useMemo(
    () => imageModelsResponse.models.filter((m) => m.availableInFlow),
    [imageModelsResponse.models],
  )

  useEffect(() => {
    setRegenModelOverride('')
  }, [selectedRefId])

  const orderedNodes = useMemo(() => {
    const graph = snapshot.dependencyGraph?.graph
    if (!graph) return []
    const topo = snapshot.dependencyGraph?.validation.topologicalOrder ?? []
    const list = Object.values(graph.nodes)
    const orderMap = new Map(topo.map((id, idx) => [id, idx]))
    return [...list].sort((a, b) => {
      const ia = orderMap.get(a.refId) ?? 9999
      const ib = orderMap.get(b.refId) ?? 9999
      return ia - ib || a.label.localeCompare(b.label, 'pt-BR')
    })
  }, [snapshot.dependencyGraph])

  const generatableNodes = useMemo(
    () =>
      orderedNodes.filter(
        (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
      ),
    [orderedNodes],
  )

  const approvedCount = useMemo(
    () => generatableNodes.filter((n) => n.status === 'approved').length,
    [generatableNodes],
  )

  const activeAsyncJobByRefId = useMemo(() => {
    const map = new Map<string, (typeof snapshot.asyncJobs)[number]>()
    for (const job of snapshot.asyncJobs) {
      if (job.targetRefId && isJobActiveStatus(job.status) && !map.has(job.targetRefId)) {
        map.set(job.targetRefId, job)
      }
    }
    return map
  }, [snapshot.asyncJobs])

  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<ReferenceCategoryKey, number>> = { all: orderedNodes.length }
    for (const n of orderedNodes) {
      const cat = classifyReferenceCategory(n)
      counts[cat] = (counts[cat] ?? 0) + 1
    }
    return counts
  }, [orderedNodes])

  const visibleCategories = useMemo(() => {
    const order: ReferenceCategoryKey[] = [
      'all',
      'official_identity',
      'singer',
      'musicians',
      'full_band',
      'wardrobe',
      'instruments',
      'microphone',
      'scenarios',
      'perspectives',
      'stage_master',
      'narrative',
    ]
    return order.filter((k) => k === 'all' || (categoryCounts[k] ?? 0) > 0)
  }, [categoryCounts])

  const filteredNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return orderedNodes.filter((node) => {
      if (categoryFilter !== 'all' && classifyReferenceCategory(node) !== categoryFilter) {
        return false
      }
      if (statusFilter === 'approved' && node.status !== 'approved' && node.status !== 'permanent_registered') {
        return false
      }
      if (
        statusFilter === 'pending_review' &&
        node.status !== 'generated_pending_human_review' &&
        node.status !== 'revision_required'
      ) {
        return false
      }
      if (statusFilter === 'planned' && node.status !== 'planned') return false
      if (statusFilter === 'rejected' && node.status !== 'rejected') return false
      if (q) {
        const hay = `${node.label} ${node.refId} ${node.plannedPromptPtSummary ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [orderedNodes, categoryFilter, statusFilter, searchQuery])

  const selectedNode = useMemo(
    () => (selectedRefId ? snapshot.dependencyGraph?.graph.nodes[selectedRefId] ?? null : null),
    [selectedRefId, snapshot.dependencyGraph],
  )

  const selectedIndex = useMemo(
    () => (selectedRefId ? filteredNodes.findIndex((n) => n.refId === selectedRefId) : -1),
    [filteredNodes, selectedRefId],
  )

  useEffect(() => {
    setEditingPrompt(selectedNode?.plannedPrompt ?? '')
    setShowRejectBox(false)
    setRejectReason('')
    setShowLocalizedEditBox(false)
    setLocalizedEditInstruction('')
  }, [selectedNode?.refId, selectedNode?.plannedPrompt])

  const selectedNodeDefectAudit = useMemo(
    () => inspectReferenceCriticalDefects(selectedNode?.latestVisualQc),
    [selectedNode?.latestVisualQc],
  )

  const selectedNodeAudits = useMemo(() => {
    if (!selectedNode) return []
    return snapshot.generationReferenceAudits
      .filter((a) => a.targetKind === 'reference_image' && a.targetRefOrSceneId === selectedNode.refId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }, [selectedNode, snapshot.generationReferenceAudits])

  const batch = snapshot.referenceBatch
  const batchRunning = batch?.status === 'running'
  const batchPaused = batch?.status === 'paused' || batch?.status === 'waiting_human_approval'
  const progressPct =
    generatableNodes.length > 0
      ? Math.round((approvedCount / generatableNodes.length) * 100)
      : 0

  async function handleStartBatch() {
    setBatchBusy(true)
    try {
      const next = await api.aiStudio.startReferenceBatch({
        runId: snapshot.run.id,
        approvalMode,
      })
      onSnapshotChange(next)
      onNotify(
        approvalMode === 'autonomous'
          ? 'Lote automático de referências iniciado com validação visual por IA.'
          : 'Lote guiado de referências iniciado.',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  async function handlePauseBatch() {
    setBatchBusy(true)
    try {
      const next = await api.aiStudio.pauseReferenceBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Lote de referências pausado.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  async function handleResumeBatch() {
    setBatchBusy(true)
    try {
      const next = await api.aiStudio.resumeReferenceBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Lote de referências retomado.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  async function handleCancelBatch() {
    setBatchBusy(true)
    try {
      const next = await api.aiStudio.cancelReferenceBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Lote de referências cancelado.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  async function handleChangeImageModel(modelId: string) {
    try {
      const next = await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        referenceImageModel: modelId,
      })
      onSnapshotChange(next)
      onNotify(
        `Modelo de referências atualizado para ${modelId} (aplica-se apenas às próximas gerações).`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  function buildSelectiveVisualBiblePatch(
    node: VisualReferenceDependencyNode,
    syncNote?: string,
  ): import('@shared/aiStudio/visualBible').VisualBibleEditPatch | undefined {
    const clean = syncNote?.trim()
    if (!clean) return undefined
    const existingPanels =
      snapshot.visualBible?.p06Dossier?.stageSpatialMap?.scenicPanelsAndLightingPositions?.trim() ?? ''
    const appendedPanels = existingPanels
      ? `${existingPanels}\n[Adaptação seletiva aprovada em ${node.refId} v${node.currentVersion}]: ${clean}`
      : `[Adaptação seletiva aprovada em ${node.refId} v${node.currentVersion}]: ${clean}`
    return {
      humanEditNote: `Adaptação seletiva após aprovação visual de ${node.refId} (v${node.currentVersion}): ${clean}`,
      ...(node.nodeKind === 'primary_architecture' || node.nodeKind === 'complementary_architecture'
        ? {
            stageSpatialMap: {
              scenicPanelsAndLightingPositions: appendedPanels,
            },
          }
        : {}),
    }
  }

  function requestApproveNode(node: VisualReferenceDependencyNode) {
    if (!node.currentLocalPath) return
    if (node.status === 'revision_required' || node.status === 'rejected') {
      setShowRejectBox(false)
      setShowLocalizedEditBox(false)
      setApprovalModalNode(node)
      return
    }
    void handleApproveNode(node, {
      approvalMode: 'approved',
      humanNote: `Aprovação visual humana confirmada pelo proprietário para ${node.label} (v${node.currentVersion}).`,
    })
  }

  async function handleApproveNode(
    node: VisualReferenceDependencyNode,
    opts: ReferenceApprovalConfirmPayload,
  ) {
    setNodeActionBusy(node.refId)
    try {
      const approvalMode = opts.approvalMode
      const selectiveVisualBiblePatch = buildSelectiveVisualBiblePatch(node, opts.syncVisualBibleNote)
      const next = await api.aiStudio.approveAndLockReference({
        runId: snapshot.run.id,
        referenceId: node.refId,
        humanNote: opts.humanNote.trim(),
        approvalMode,
        aestheticCaveats: opts.aestheticCaveats,
        allowRevisionOverride: opts.allowRevisionOverride,
        selectiveVisualBiblePatch,
      })
      onSnapshotChange(next)
      setApprovalModalNode(null)
      onNotify(
        approvalMode === 'approved_with_aesthetic_caveats'
          ? `Referência "${node.label}" aprovada com ressalvas estéticas${selectiveVisualBiblePatch ? ' e Bíblia Visual atualizada (v+1)' : ''}.`
          : opts.allowRevisionOverride
            ? `Referência "${node.label}" aprovada e travada por decisão humana explícita.`
            : `Referência "${node.label}" aprovada e travada.`,
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(msg, 'error')
      throw err
    } finally {
      setNodeActionBusy(null)
    }
  }

  async function handleRestoreVersion(node: VisualReferenceDependencyNode, targetVersion: number) {
    setNodeActionBusy(node.refId)
    try {
      const next = await api.aiStudio.restoreReferenceVersion({
        runId: snapshot.run.id,
        referenceId: node.refId,
        targetVersion,
        reason: `Versão v${targetVersion} restaurada pelo proprietário na interface.`,
      })
      onSnapshotChange(next)
      onNotify(`Versão v${targetVersion} de "${node.label}" restaurada (aguarda nova aprovação visual).`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setNodeActionBusy(null)
    }
  }

  async function handleLocalizedCorrection(node: VisualReferenceDependencyNode, instruction: string) {
    const clean = instruction.trim()
    if (clean.length < 6) {
      onNotify('Descreva o ajuste localizado antes de enviar.', 'error')
      return
    }
    setNodeActionBusy(node.refId)
    try {
      const basePrompt = (node.plannedPrompt || editingPrompt || '').trim()
      const localizedPrompt = `${basePrompt} LOCALIZED CORRECTION ONLY (preserve face, body, wardrobe, instrument, lighting, and overall composition from current base version): ${clean}`.trim()
      const queued = await api.aiStudio.enqueueGeneration({
        runId: snapshot.run.id,
        kind: 'reference_image',
        referenceId: node.refId,
        prompt: localizedPrompt,
        modelOverride: regenModelOverride || undefined,
        priority: 'manual',
        requestNewVersion: true,
        editExistingVersion: true,
        revisionReason: clean,
      })
      setShowLocalizedEditBox(false)
      setLocalizedEditInstruction('')
      onNotify(queued.message || `Correção localizada enfileirada para "${node.label}" preservando a versão base.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setNodeActionBusy(null)
    }
  }

  async function handleRejectNode(node: VisualReferenceDependencyNode, reason: string) {
    setNodeActionBusy(node.refId)
    try {
      const next = await api.aiStudio.rejectReference({
        runId: snapshot.run.id,
        referenceId: node.refId,
        reason: reason.trim() || 'Solicitada nova versão na revisão visual.',
      })
      onSnapshotChange(next)
      setShowRejectBox(false)
      setRejectReason('')
      onNotify(`Referência "${node.label}" marcada para revisão.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setNodeActionBusy(null)
    }
  }

  async function handleGenerateSingleRef(
    node: VisualReferenceDependencyNode,
    requestNewVersion = false,
    modelOverride?: string,
  ) {
    setNodeActionBusy(node.refId)
    try {
      const queued = await api.aiStudio.enqueueGeneration({
        runId: snapshot.run.id,
        kind: 'reference_image',
        referenceId: node.refId,
        prompt: node.plannedPrompt || undefined,
        modelOverride: modelOverride?.trim() || undefined,
        priority: 'manual',
        requestNewVersion,
      })
      onNotify(
        queued?.message ||
          `Referência "${node.label}" enfileirada com prioridade manual no Google Flow.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setNodeActionBusy(null)
    }
  }

  async function handleImportManual(node: VisualReferenceDependencyNode) {
    const filePath = await api.dialog.selectImage()
    if (!filePath) return
    setNodeActionBusy(node.refId)
    try {
      const next = await api.aiStudio.importManualReference({
        runId: snapshot.run.id,
        referenceId: node.refId,
        sourceFilePath: filePath,
      })
      onSnapshotChange(next)
      onNotify(`Imagem importada manualmente para "${node.label}".`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setNodeActionBusy(null)
    }
  }

  async function handleSavePrompt() {
    if (!selectedNode) return
    setSavingPrompt(true)
    try {
      const next = await api.aiStudio.updateReferencePrompt({
        runId: snapshot.run.id,
        referenceId: selectedNode.refId,
        plannedPrompt: editingPrompt,
      })
      onSnapshotChange(next)
      onNotify('Prompt da referência atualizado.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingPrompt(false)
    }
  }

  if (orderedNodes.length === 0) {
    return (
      <StudioEmptyState
        icon={<Images className="h-5 w-5 text-accent" />}
        title="Mapa de referências visuais ainda não planejado"
        description="Aprovar um conceito criativo e gerar a Bíblia Visual cria automaticamente o conjunto de referências de identidade, figurino, banda, microfone e cenário."
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <StudioVisualBiblePanel
        snapshot={snapshot}
        onSnapshotChange={onSnapshotChange}
        onNotify={onNotify}
      />
      {/* Barra única de controle de geração em lote */}
      <section className="rounded-xl border border-border-soft bg-card p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-sm font-semibold text-text">
                Referências Visuais ({approvedCount}/{generatableNodes.length} aprovadas)
              </h2>
              {batchRunning ? (
                <StudioStatusBadge compact label="Gerando em lote" tone="active" pulsing />
              ) : approvedCount === generatableNodes.length && generatableNodes.length > 0 ? (
                <StudioStatusBadge compact label="Todas aprovadas" tone="success" />
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted">
              {batchRunning && batch?.currentRefId
                ? `Em execução: ${
                    snapshot.dependencyGraph?.graph.nodes[batch.currentRefId]?.label || batch.currentRefId
                  }${batch.nextRefLabel ? ` · Próxima: ${batch.nextRefLabel}` : ''}`
                : batchPaused && (batch?.lastStopReasonDetail || batch?.errorMessage)
                  ? batch.lastStopReasonDetail || batch.errorMessage
                  : approvedCount === generatableNodes.length
                    ? 'Identidade, figurinos, banda e cenários travados e prontos para o Storyboard.'
                    : 'As referências são geradas na ordem correta de dependências para preservar identidade facial e continuidade.'}
            </p>
            {batchPaused && batch?.nextAutoResumeAt ? (
              <p className="mt-1 text-[11px] font-medium text-warning">
                Retomada automática agendada (tentativa {batch.autoResumeAttempts ?? 1}) — sem perder imagens já geradas.
              </p>
            ) : null}
            {snapshot.factoryTelemetry ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                <span>Pendentes: <strong className="text-text">{snapshot.factoryTelemetry.productionPipeline.pendingImages}</strong></span>
                <span>Gerando: <strong className="text-text">{snapshot.factoryTelemetry.productionPipeline.generatingImages}</strong></span>
                <span>Avaliando QC: <strong className="text-text">{snapshot.factoryTelemetry.productionPipeline.qcEvaluatingImages}</strong></span>
                <span>Aprovadas: <strong className="text-text">{snapshot.factoryTelemetry.productionPipeline.approvedImages}</strong></span>
                {snapshot.factoryTelemetry.productionPipeline.regeneratingImages > 0 ? (
                  <span>Regenerando: <strong className="text-text">{snapshot.factoryTelemetry.productionPipeline.regeneratingImages}</strong></span>
                ) : null}
                {snapshot.factoryTelemetry.productionPipeline.avgImageSeconds != null ? (
                  <span>Média/img: <strong className="text-text">{snapshot.factoryTelemetry.productionPipeline.avgImageSeconds}s</strong></span>
                ) : null}
                {snapshot.factoryTelemetry.productionPipeline.approvedImagesPerHour != null ? (
                  <span>Ritmo: <strong className="text-text">{snapshot.factoryTelemetry.productionPipeline.approvedImagesPerHour}/h</strong></span>
                ) : null}
                {snapshot.factoryTelemetry.productionPipeline.transientFailuresRecovered > 0 ? (
                  <span>Recuperadas auto: <strong className="text-text">{snapshot.factoryTelemetry.productionPipeline.transientFailuresRecovered}</strong></span>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Controles unificados */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Modelo de referências visuais Google Flow"
              value={
                availableImageModels.find(
                  (m) =>
                    m.id === activeRefImageModel ||
                    canonicalizeFlowModelName(m.id) ===
                      canonicalizeFlowModelName(activeRefImageModel),
                )?.id ?? activeRefImageModel
              }
              onChange={(e) => void handleChangeImageModel(e.target.value)}
              className="h-8 rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus:border-accent"
            >
              {availableImageModels.length > 0 ? (
                availableImageModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                    {m.pricingStatus === 'confirmed_free'
                      ? ' (Gratuito)'
                      : m.credits != null
                        ? ` (${m.credits} créd.)`
                        : ''}
                  </option>
                ))
              ) : (
                <option value={activeRefImageModel || 'Nano Banana Pro'}>
                  {activeRefImageModel || 'Nano Banana Pro'}
                </option>
              )}
            </select>

            <StudioSegmentedControl
              size="xs"
              value={approvalMode}
              onChange={setApprovalMode}
              options={[
                { value: 'guided', label: 'Guiado' },
                { value: 'autonomous', label: 'Autônomo' },
              ]}
            />

            {batchRunning ? (
              <>
                <StudioButton variant="secondary" size="sm" loading={batchBusy} onClick={() => void handlePauseBatch()}>
                  <Pause className="h-3.5 w-3.5" />
                  Pausar
                </StudioButton>
                <StudioButton variant="danger" size="sm" loading={batchBusy} onClick={() => void handleCancelBatch()}>
                  <Square className="h-3 w-3" />
                  Cancelar
                </StudioButton>
              </>
            ) : batchPaused ? (
              <>
                <StudioButton variant="primary" size="sm" loading={batchBusy} onClick={() => void handleResumeBatch()}>
                  <Play className="h-3.5 w-3.5" />
                  Retomar lote
                </StudioButton>
                <StudioButton variant="danger" size="sm" loading={batchBusy} onClick={() => void handleCancelBatch()}>
                  Cancelar
                </StudioButton>
              </>
            ) : approvedCount < generatableNodes.length ? (
              <StudioButton
                variant="primary"
                size="sm"
                loading={batchBusy}
                testId="btn-generate-all-references"
                onClick={() => void handleStartBatch()}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Gerar referências pendentes
              </StudioButton>
            ) : (
              <StudioButton variant="primary" size="sm" onClick={onOpenStoryboard}>
                Avançar para Storyboard
                <ArrowRight className="h-3.5 w-3.5" />
              </StudioButton>
            )}
          </div>
        </div>

        <div className="mt-3">
          <StudioProgressBar
            percent={progressPct}
            tone={progressPct >= 100 ? 'success' : 'active'}
            size="xs"
          />
        </div>
      </section>

      {/* Filtros por categoria + pesquisa + modos de visualização */}
      <section className="flex flex-col gap-2.5 rounded-xl border border-border-soft bg-card px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleCategories.map((cat) => {
            const active = categoryFilter === cat
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-accent text-on-accent'
                    : 'bg-elevated/60 text-muted hover:bg-hover hover:text-text'
                }`}
              >
                <span>{REFERENCE_CATEGORY_LABELS[cat]}</span>
                <span className={`tabular-nums text-[10px] ${active ? 'opacity-80' : 'text-muted-2'}`}>
                  {categoryCounts[cat] ?? 0}
                </span>
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border-soft pt-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <div className="relative min-w-[180px] max-w-xs flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar referência..."
                className="h-8 w-full rounded-lg border border-border-soft bg-input pl-8 pr-3 text-xs text-text focus:border-accent"
              />
            </div>

            <select
              aria-label="Filtrar referências por status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as RefStatusFilter)}
              className="h-8 rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus:border-accent"
            >
              <option value="all">Todos os status</option>
              <option value="approved">Aprovadas e oficiais</option>
              <option value="pending_review">Aguardando revisão</option>
              <option value="planned">Planejadas</option>
              <option value="rejected">Rejeitadas</option>
            </select>
          </div>

          <StudioSegmentedControl
            size="xs"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'grid', label: 'Grade', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
              { value: 'list', label: 'Lista', icon: <List className="h-3.5 w-3.5" /> },
              { value: 'dependencies', label: 'Dependências', icon: <GitBranch className="h-3.5 w-3.5" /> },
            ]}
          />
        </div>
      </section>

      {/* VISUALIZAÇÃO EM GRADE */}
      {viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredNodes.map((node) => {
            const batchItem = batch?.items?.[node.refId] ?? null
            const activeJob = activeAsyncJobByRefId.get(node.refId) ?? null
            const st = translateReferenceStatus(node, batchItem, activeJob)
            const cardProgress = resolveReferenceCardProgress(node, batch, activeJob)
            const cat = classifyReferenceCategory(node)
            const isPermanent =
              node.nodeKind === 'permanent_singer_identity' ||
              node.nodeKind === 'permanent_band_identity'
            const isSelected = selectedRefId === node.refId
            const qc = node.latestVisualQc

            return (
              <article
                key={node.refId}
                data-testid={`reference-card-${node.refId}`}
                onClick={() => setSelectedRefId(node.refId)}
                className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-card transition-colors ${
                  isSelected
                    ? 'border-accent ring-1 ring-accent/40'
                    : 'border-border-soft hover:border-border-strong'
                }`}
              >
                {/* Imagem completa sem cortes — exibe imediatamente assim que salva no Atlas (mesmo antes do QC terminar) */}
                <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-border-soft bg-[#090e13]">
                  {node.currentLocalPath ? (
                    <LocalImageThumb
                      key={`${node.refId}-${node.currentSha256 ?? node.currentVersion}-${node.currentLocalPath}`}
                      filePath={node.currentLocalPath}
                      alt={node.label}
                      thumbWidth={420}
                      className="aspect-[16/10] h-full w-full object-contain"
                      onClick={undefined}
                    />
                  ) : !cardProgress ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-muted-2">
                      <Images className="h-6 w-6 opacity-40" />
                      <span className="text-[11px]">Ainda não gerada</span>
                    </div>
                  ) : null}

                  {cardProgress ? (
                    <StudioCardGenerationProgressOverlay
                      testId={`reference-card-progress-${node.refId}`}
                      label={cardProgress.label}
                      sublabel={cardProgress.sublabel}
                      percent={cardProgress.percent}
                      tone={cardProgress.tone}
                      hasMediaBehind={Boolean(node.currentLocalPath)}
                    />
                  ) : null}

                  <div className="absolute left-2.5 top-2.5 z-20 flex flex-wrap items-center gap-1">
                    <StudioStatusBadge compact label={st.label} tone={st.tone} pulsing={st.pulsing} />
                    {isBlockingProductionReference(node) ? (
                      <StudioStatusBadge compact label="Bloqueia produção" tone="warning" />
                    ) : null}
                    {node.nodeKind === 'stage_master_composition' ? (
                      <StudioStatusBadge compact label="Stage Master" tone="info" />
                    ) : null}
                  </div>
                  {node.currentLocalPath ? (
                    <button
                      type="button"
                      title="Ampliar imagem"
                      onClick={(e) => {
                        e.stopPropagation()
                        setZoomState({
                          open: true,
                          title: node.label,
                          primaryPath: node.currentLocalPath,
                          primaryLabel: `${node.label} · v${node.currentVersion}`,
                        })
                      }}
                      className="absolute right-2.5 top-2.5 rounded-md bg-overlay/80 p-1.5 text-text opacity-0 transition-opacity group-hover:opacity-100 hover:bg-overlay"
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                {/* Metadados essenciais apenas */}
                <div className="flex flex-1 flex-col gap-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-text">{node.label}</div>
                      <div className="mt-0.5 truncate text-[11px] text-muted">
                        {REFERENCE_CATEGORY_LABELS[cat]}
                      </div>
                    </div>
                    <StudioDropdownMenu
                      items={[
                        ...(node.currentLocalPath
                          ? [
                              {
                                id: 'zoom',
                                label: 'Ampliar imagem',
                                icon: <Maximize2 className="h-3.5 w-3.5" />,
                                onSelect: () =>
                                  setZoomState({
                                    open: true,
                                    title: node.label,
                                    primaryPath: node.currentLocalPath,
                                    primaryLabel: `${node.label} · v${node.currentVersion}`,
                                  }),
                              },
                            ]
                          : []),
                        ...(!isPermanent
                          ? [
                              {
                                id: 'generate',
                                label: node.currentLocalPath ? 'Regenerar imagem' : 'Gerar imagem',
                                icon: <RefreshCw className="h-3.5 w-3.5" />,
                                onSelect: () => void handleGenerateSingleRef(node),
                              },
                              ...(node.currentLocalPath && node.status !== 'approved'
                                ? [
                                    {
                                      id: 'approve',
                                      label:
                                        node.status === 'revision_required' || node.status === 'rejected'
                                          ? inspectReferenceCriticalDefects(node.latestVisualQc).hasCriticalDefects
                                            ? 'Decisão humana...'
                                            : 'Aprovar c/ ressalvas...'
                                          : 'Aprovar e travar',
                                      icon: <Check className="h-3.5 w-3.5" />,
                                      onSelect: () => requestApproveNode(node),
                                    },
                                  ]
                                : []),
                              {
                                id: 'import',
                                label: 'Importar imagem manual',
                                icon: <Upload className="h-3.5 w-3.5" />,
                                onSelect: () => void handleImportManual(node),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </div>

                  <div className="mt-auto flex items-center justify-between gap-2 border-t border-border-soft pt-2 text-[10px] text-muted-2">
                    <span className="truncate" title={node.lastModelUsed || node.plannedModel || undefined}>
                      {isPermanent
                        ? 'Arquivo oficial'
                        : node.lastModelUsed
                          ? node.lastModelUsed
                          : node.plannedModel
                            ? `Previsto: ${node.plannedModel}`
                            : 'A gerar'}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                      {!isPermanent && resolveLatestVersionCredits(node) != null ? (
                        <span className="text-muted">
                          {resolveLatestVersionCredits(node)} cr.
                        </span>
                      ) : null}
                      {qc ? (
                        <span
                          className={
                            qc.decision === 'approved' ? 'text-success font-medium' : 'text-danger font-medium'
                          }
                        >
                          QC {qc.overallScore}%
                        </span>
                      ) : null}
                      {qc?.singerIdentityGate ? (
                        <span
                          data-testid="singer-identity-score"
                          title={qc.singerIdentityGate.reasonShort ?? 'Identidade oficial confirmada'}
                          className={qc.singerIdentityGate.passed ? 'text-success font-medium' : 'text-danger font-medium'}
                        >
                          ID {qc.singerIdentityGate.identityScore}
                        </span>
                      ) : null}
                      <span>v{node.currentVersion}</span>
                    </div>
                  </div>
                  {!isPermanent && node.currentLocalPath && node.status !== 'approved' ? (
                    <div className="pt-1">
                      <StudioButton
                        variant={
                          node.status === 'revision_required' || node.status === 'rejected'
                            ? 'secondary'
                            : 'primary'
                        }
                        size="xs"
                        className="w-full justify-center"
                        testId={`card-approve-${node.refId}`}
                        loading={nodeActionBusy === node.refId}
                        onClick={(e) => {
                          e.stopPropagation()
                          requestApproveNode(node)
                        }}
                      >
                        <Lock className="h-3.5 w-3.5" />
                        {node.status === 'revision_required' || node.status === 'rejected'
                          ? inspectReferenceCriticalDefects(node.latestVisualQc).hasCriticalDefects
                            ? 'Decisão humana'
                            : 'Aprovar c/ ressalvas'
                          : 'Aprovar e travar'}
                      </StudioButton>
                    </div>
                  ) : null}
                </div>
              </article>
            )
          })}
        </div>
      ) : viewMode === 'list' ? (
        /* VISUALIZAÇÃO EM LISTA */
        <div className="overflow-hidden rounded-xl border border-border-soft bg-card shadow-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border-soft bg-topbar text-[11px] font-medium text-muted">
                  <th className="px-4 py-2.5">Referência</th>
                  <th className="px-3 py-2.5">Categoria</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">QC</th>
                  <th className="px-3 py-2.5">Modelo</th>
                  <th className="px-3 py-2.5">Créditos</th>
                  <th className="px-3 py-2.5">Versão</th>
                  <th className="px-4 py-2.5 text-right">Inspecionar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-soft">
                {filteredNodes.map((node) => {
                  const st = translateReferenceStatus(
                    node,
                    batch?.items?.[node.refId] ?? null,
                    activeAsyncJobByRefId.get(node.refId) ?? null,
                  )
                  const cat = classifyReferenceCategory(node)
                  return (
                    <tr
                      key={node.refId}
                      onClick={() => setSelectedRefId(node.refId)}
                      className="cursor-pointer transition-colors hover:bg-hover/40"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          <div className="h-10 w-14 shrink-0 overflow-hidden rounded border border-border-soft bg-[#090e13]">
                            {node.currentLocalPath ? (
                              <LocalImageThumb
                                key={`${node.refId}-${node.currentSha256 ?? node.currentVersion}-${node.currentLocalPath}`}
                                filePath={node.currentLocalPath}
                                alt={node.label}
                                thumbWidth={160}
                                className="h-full w-full object-contain"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-muted-2">
                                <Images className="h-3.5 w-3.5 opacity-40" />
                              </div>
                            )}
                          </div>
                          <span className="font-medium text-text">{node.label}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-muted">{REFERENCE_CATEGORY_LABELS[cat]}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <StudioStatusBadge compact label={st.label} tone={st.tone} pulsing={st.pulsing} />
                          {isBlockingProductionReference(node) ? (
                            <StudioStatusBadge compact label="Bloqueia" tone="warning" />
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">
                        {node.latestVisualQc ? (
                          <span
                            className={
                              node.latestVisualQc.decision === 'approved'
                                ? 'text-success'
                                : 'text-danger'
                            }
                          >
                            {node.latestVisualQc.overallScore}%
                          </span>
                        ) : (
                          <span className="text-muted-2">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-muted">
                        {node.lastModelUsed || node.plannedModel || '—'}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums text-muted">
                        {resolveLatestVersionCredits(node) != null
                          ? `${resolveLatestVersionCredits(node)} cr.`
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums text-muted">
                        v{node.currentVersion}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {node.nodeKind !== 'permanent_singer_identity' &&
                          node.nodeKind !== 'permanent_band_identity' &&
                          node.currentLocalPath &&
                          node.status !== 'approved' ? (
                            <StudioButton
                              variant="secondary"
                              size="xs"
                              testId={`list-approve-${node.refId}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                requestApproveNode(node)
                              }}
                            >
                              {node.status === 'revision_required' || node.status === 'rejected'
                                ? inspectReferenceCriticalDefects(node.latestVisualQc).hasCriticalDefects
                                  ? 'Decisão humana'
                                  : 'Aprovar c/ ressalvas'
                                : 'Aprovar'}
                            </StudioButton>
                          ) : null}
                          <StudioButton variant="subtle" size="xs">
                            Abrir inspetor
                          </StudioButton>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* VISUALIZAÇÃO TÉCNICA DE DEPENDÊNCIAS (OPCIONAL) */
        <div className="rounded-xl border border-border-soft bg-card p-4 shadow-card">
          <p className="mb-3 text-xs text-muted">
            Ordem topológica real usada para garantir que cada imagem herde a identidade oficial e as referências antecessoras aprovadas.
          </p>
          <div className="space-y-2">
            {filteredNodes.map((node, idx) => {
              const st = translateReferenceStatus(
                node,
                batch?.items?.[node.refId] ?? null,
                activeAsyncJobByRefId.get(node.refId) ?? null,
              )
              return (
                <div
                  key={node.refId}
                  onClick={() => setSelectedRefId(node.refId)}
                  className="flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-lg border border-border-soft bg-elevated/40 px-3.5 py-2.5 hover:border-border-strong"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-input text-[10px] font-semibold tabular-nums text-muted">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-text">{node.label}</div>
                      <div className="truncate text-[11px] text-muted-2">
                        {node.upstreamRefIds.length > 0
                          ? `Depende de: ${node.upstreamRefIds
                              .map((id) => snapshot.dependencyGraph?.graph.nodes[id]?.label || id)
                              .join(', ')}`
                          : 'Raiz independente'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] tabular-nums text-muted-2">
                      {node.dependentSceneIds.length > 0
                        ? `${node.dependentSceneIds.length} cenas`
                        : `${node.dependentRefIds.length} derivadas`}
                    </span>
                    <StudioStatusBadge compact label={st.label} tone={st.tone} pulsing={st.pulsing} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* INSPETOR LATERAL DE REFERÊNCIA */}
      <StudioDrawer
        open={Boolean(selectedNode)}
        onClose={() => setSelectedRefId(null)}
        testId="reference-inspector-drawer"
        title={selectedNode?.label ?? 'Referência'}
        subtitle={
          selectedNode
            ? `${REFERENCE_CATEGORY_LABELS[classifyReferenceCategory(selectedNode)]} · Versão ${Math.max(
                1,
                selectedNode.currentVersion,
              )}${selectedNode.lastModelUsed ? ` · ${selectedNode.lastModelUsed}` : ''}`
            : undefined
        }
        badge={
          selectedNode
            ? (() => {
                const st = translateReferenceStatus(
                  selectedNode,
                  batch?.items?.[selectedNode.refId] ?? null,
                  activeAsyncJobByRefId.get(selectedNode.refId) ?? null,
                )
                return <StudioStatusBadge compact label={st.label} tone={st.tone} pulsing={st.pulsing} />
              })()
            : undefined
        }
        hasPrev={selectedIndex > 0}
        hasNext={selectedIndex >= 0 && selectedIndex < filteredNodes.length - 1}
        positionLabel={
          selectedIndex >= 0 ? `${selectedIndex + 1} / ${filteredNodes.length}` : undefined
        }
        onPrev={() => {
          if (selectedIndex > 0) setSelectedRefId(filteredNodes[selectedIndex - 1]!.refId)
        }}
        onNext={() => {
          if (selectedIndex >= 0 && selectedIndex < filteredNodes.length - 1) {
            setSelectedRefId(filteredNodes[selectedIndex + 1]!.refId)
          }
        }}
        footer={
          selectedNode &&
          selectedNode.nodeKind !== 'permanent_singer_identity' &&
          selectedNode.nodeKind !== 'permanent_band_identity' ? (
            <>
              <div className="flex items-center gap-2">
                <StudioButton
                  variant="subtle"
                  size="xs"
                  loading={nodeActionBusy === selectedNode.refId}
                  onClick={() => void handleImportManual(selectedNode)}
                >
                  <Upload className="h-3.5 w-3.5" />
                  Importar
                </StudioButton>
                <StudioButton
                  variant="secondary"
                  size="xs"
                  loading={nodeActionBusy === selectedNode.refId}
                  onClick={() =>
                    void handleGenerateSingleRef(
                      selectedNode,
                      false,
                      regenModelOverride || undefined,
                    )
                  }
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {selectedNode.currentLocalPath ? 'Regenerar' : 'Gerar'}
                </StudioButton>
                {selectedNode.currentLocalPath ? (
                  <StudioButton
                    variant="subtle"
                    size="xs"
                    onClick={() => {
                      setShowLocalizedEditBox((v) => !v)
                      setShowRejectBox(false)
                    }}
                  >
                    Correção localizada
                  </StudioButton>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {selectedNode.currentLocalPath ? (
                  <>
                    <StudioButton
                      variant="danger"
                      size="xs"
                      onClick={() => {
                        setShowRejectBox((v) => !v)
                        setShowLocalizedEditBox(false)
                      }}
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Rejeitar
                    </StudioButton>
                    {selectedNode.status === 'approved' && selectedNode.lockedByHuman ? (
                      <StudioButton variant="primary" size="xs" disabled>
                        <Lock className="h-3.5 w-3.5" />
                        Aprovada
                      </StudioButton>
                    ) : selectedNode.status === 'revision_required' || selectedNode.status === 'rejected' ? (
                      selectedNodeDefectAudit.hasCriticalDefects ? (
                        <StudioButton
                          variant="primary"
                          size="xs"
                          testId="drawer-human-override-btn"
                          loading={nodeActionBusy === selectedNode.refId}
                          onClick={() => requestApproveNode(selectedNode)}
                        >
                          <Lock className="h-3.5 w-3.5" />
                          Decisão humana
                        </StudioButton>
                      ) : (
                        <StudioButton
                          variant="primary"
                          size="xs"
                          testId="drawer-caveat-approve-btn"
                          loading={nodeActionBusy === selectedNode.refId}
                          onClick={() => requestApproveNode(selectedNode)}
                        >
                          <Lock className="h-3.5 w-3.5" />
                          Aprovar c/ ressalvas
                        </StudioButton>
                      )
                    ) : (
                      <StudioButton
                        variant="primary"
                        size="xs"
                        testId="drawer-standard-approve-btn"
                        loading={nodeActionBusy === selectedNode.refId}
                        onClick={() => requestApproveNode(selectedNode)}
                      >
                        <Lock className="h-3.5 w-3.5" />
                        Aprovar e travar
                      </StudioButton>
                    )}
                  </>
                ) : null}
              </div>
            </>
          ) : undefined
        }
      >
        {selectedNode ? (
          <div className="space-y-4">
            {/* Status explícito de bloqueio e separação entre gerada vs aprovada */}
            {selectedNode.nodeKind !== 'permanent_singer_identity' &&
            selectedNode.nodeKind !== 'permanent_band_identity' ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border-soft bg-elevated/45 px-3 py-2 text-[11px]">
                <StudioStatusBadge
                  compact
                  label={
                    selectedNode.visuallyApprovedByHuman
                      ? 'Aprovada e travada pelo proprietário'
                      : selectedNode.currentLocalPath
                        ? 'Gerada · aguarda aprovação visual humana'
                        : 'Planejada · ainda não gerada'
                  }
                  tone={selectedNode.visuallyApprovedByHuman ? 'success' : 'warning'}
                />
                {selectedNode.visuallyApprovedByHuman && selectedNode.authoritativeVisualTruth ? (
                  <StudioStatusBadge compact label="Fonte de verdade visual" tone="info" />
                ) : null}
                {selectedNode.humanApprovalMode === 'approved_with_aesthetic_caveats' ? (
                  <StudioStatusBadge compact label="Aprovada c/ ressalvas estéticas" tone="warning" />
                ) : null}
                {selectedNode.visualBibleSyncedVersion != null ? (
                  <StudioStatusBadge
                    compact
                    label={`Bíblia sincronizada v${selectedNode.visualBibleSyncedVersion}`}
                    tone="info"
                  />
                ) : null}
                {isBlockingProductionReference(selectedNode) ? (
                  <StudioStatusBadge compact label="Bloqueia dependentes / P07-P08" tone="danger" />
                ) : null}
                {resolveLatestVersionCredits(selectedNode) != null ? (
                  <span className="ml-auto tabular-nums text-muted">
                    Créditos (v{selectedNode.currentVersion}):{' '}
                    <strong className="text-text">{resolveLatestVersionCredits(selectedNode)}</strong>
                  </span>
                ) : null}
              </div>
            ) : null}

            {/* Faixa contextual imediata no topo para referências em revisão (abre o modal dedicado sem precisar rolar) */}
            {selectedNode.currentLocalPath &&
            (selectedNode.status === 'revision_required' || selectedNode.status === 'rejected') ? (
              <div
                data-testid="drawer-revision-action-banner"
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
                  selectedNodeDefectAudit.hasCriticalDefects
                    ? 'border-danger/35 bg-danger-subtle/40'
                    : 'border-warning/35 bg-warning/5'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="font-semibold text-text">
                    {selectedNodeDefectAudit.hasCriticalDefects
                      ? 'Em revisão · alerta crítico do QC (requer decisão humana explícita)'
                      : 'Em revisão · 0 defeitos críticos (elegível para aprovação com ressalvas estéticas)'}
                  </div>
                  <p className="text-muted">
                    {selectedNodeDefectAudit.hasCriticalDefects
                      ? 'Não pode ser mascarada como ressalva estética. Se aprovar após inspeção direta, registre justificativa explícita no modal.'
                      : 'Você pode aprovar com ressalvas estéticas e opcionalmente atualizar seletivamente a Bíblia Visual (v+1).'}
                  </p>
                </div>
                <StudioButton
                  variant="primary"
                  size="xs"
                  testId="drawer-banner-open-approval-modal"
                  onClick={() => requestApproveNode(selectedNode)}
                >
                  <Lock className="h-3.5 w-3.5" />
                  {selectedNodeDefectAudit.hasCriticalDefects ? 'Decisão humana' : 'Aprovar c/ ressalvas'}
                </StudioButton>
              </div>
            ) : null}

            {/* Imagem ampliada completa sem corte */}
            <div className="relative overflow-hidden rounded-xl border border-border-soft bg-[#090e13]">
              {selectedNode.currentLocalPath ? (
                <div className="relative">
                  <LocalImageThumb
                    key={`${selectedNode.refId}-${selectedNode.currentSha256 ?? selectedNode.currentVersion}-${selectedNode.currentLocalPath}`}
                    filePath={selectedNode.currentLocalPath}
                    alt={selectedNode.label}
                    className="max-h-[300px] w-full object-contain"
                    onClick={() =>
                      setZoomState({
                        open: true,
                        title: selectedNode.label,
                        primaryPath: selectedNode.currentLocalPath,
                        primaryLabel: `${selectedNode.label} · v${selectedNode.currentVersion}${selectedNode.lastModelUsed ? ` (${selectedNode.lastModelUsed})` : ''}`,
                        secondaryPath:
                          selectedNode.versionHistory.length > 1
                            ? selectedNode.versionHistory[selectedNode.versionHistory.length - 2]?.localPath ?? null
                            : null,
                        secondaryLabel:
                          selectedNode.versionHistory.length > 1
                            ? `v${selectedNode.versionHistory[selectedNode.versionHistory.length - 2]?.version}${selectedNode.versionHistory[selectedNode.versionHistory.length - 2]?.modelUsed ? ` (${selectedNode.versionHistory[selectedNode.versionHistory.length - 2]?.modelUsed})` : ''}`
                            : undefined,
                      })
                    }
                  />
                </div>
              ) : (
                <div className="flex h-44 items-center justify-center text-xs text-muted-2">
                  Imagem ainda não gerada para esta referência.
                </div>
              )}
              {(() => {
                const drawerProgress = resolveReferenceCardProgress(
                  selectedNode,
                  batch,
                  activeAsyncJobByRefId.get(selectedNode.refId) ?? null,
                )
                return drawerProgress ? (
                  <StudioCardGenerationProgressOverlay
                    label={drawerProgress.label}
                    sublabel={drawerProgress.sublabel}
                    percent={drawerProgress.percent}
                    tone={drawerProgress.tone}
                    hasMediaBehind={Boolean(selectedNode.currentLocalPath)}
                  />
                ) : null
              })()}
            </div>

            {/* Modelo pontual para geração / regeneração individual desta referência */}
            {selectedNode.nodeKind !== 'permanent_singer_identity' &&
            selectedNode.nodeKind !== 'permanent_band_identity' ? (
              <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                <label className="mb-1 block text-[11px] font-medium text-muted">
                  Modelo Google Flow para esta geração / regeneração individual
                </label>
                <select
                  data-testid="ref-regen-model-override"
                  value={regenModelOverride}
                  onChange={(e) => setRegenModelOverride(e.target.value)}
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus:border-accent"
                >
                  <option value="">
                    Padrão da produção ({activeRefImageModel || 'Nano Banana Pro'})
                  </option>
                  {availableImageModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                      {m.pricingStatus === 'confirmed_free'
                        ? ' — Gratuito (0 créd.)'
                        : m.credits != null
                          ? ` — ${m.credits} créd.`
                          : ''}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[10px] text-muted-2">
                  Usado apenas ao clicar em {selectedNode.currentLocalPath ? 'Regenerar' : 'Gerar'} neste item, sem alterar o modelo padrão da produção.
                </p>
              </div>
            ) : null}

            {/* Painel de correção localizada preservando a versão base */}
            {showLocalizedEditBox && selectedNode.currentLocalPath ? (
              <div className="space-y-2 rounded-lg border border-accent/35 bg-elevated/70 p-3 text-xs">
                <div className="font-semibold text-text">
                  Correção localizada (preserva rosto, corpo, figurino e instrumento da v{selectedNode.currentVersion})
                </div>
                <textarea
                  rows={3}
                  value={localizedEditInstruction}
                  onChange={(e) => setLocalizedEditInstruction(e.target.value)}
                  placeholder="Ex.: Corrigir apenas a tatuagem do antebraço direito usando a ficha oficial (montanhas, rosa-dos-ventos e pinheiros), preservando integralmente rosto, violão sunburst, banco e figurino."
                  className="w-full rounded-lg border border-border-soft bg-input p-2 text-xs text-text"
                />
                <div className="flex justify-end gap-2">
                  <StudioButton variant="ghost" size="xs" onClick={() => setShowLocalizedEditBox(false)}>
                    Cancelar
                  </StudioButton>
                  <StudioButton
                    variant="primary"
                    size="xs"
                    loading={nodeActionBusy === selectedNode.refId}
                    onClick={() => void handleLocalizedCorrection(selectedNode, localizedEditInstruction)}
                  >
                    Enviar correção localizada
                  </StudioButton>
                </div>
              </div>
            ) : null}

            {/* Motivo de rejeição inline */}
            {showRejectBox ? (
              <div className="space-y-2 rounded-lg border border-danger/35 bg-danger-subtle/50 p-3">
                <label className="block text-xs font-medium text-danger">
                  Motivo da rejeição (orientará a próxima geração):
                </label>
                <textarea
                  rows={2}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Ex.: O rosto perdeu fidelidade ao CharacterSheet / o figurino não bate com a Bíblia..."
                  className="w-full rounded-lg border border-border-soft bg-input p-2 text-xs text-text"
                />
                <div className="flex justify-end gap-2">
                  <StudioButton variant="ghost" size="xs" onClick={() => setShowRejectBox(false)}>
                    Cancelar
                  </StudioButton>
                  <StudioButton
                    variant="danger"
                    size="xs"
                    loading={nodeActionBusy === selectedNode.refId}
                    onClick={() => void handleRejectNode(selectedNode, rejectReason)}
                  >
                    Confirmar rejeição
                  </StudioButton>
                </div>
              </div>
            ) : null}

            {/* Objetivo visual em português */}
            {selectedNode.plannedPromptPtSummary ? (
              <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                <div className="text-[11px] font-semibold text-text">Objetivo visual</div>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  {selectedNode.plannedPromptPtSummary}
                </p>
              </div>
            ) : null}

            {/* Controle de qualidade visual multimodal */}
            {selectedNode.latestVisualQc ? (
              <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-text">
                    <ShieldCheck className="h-3.5 w-3.5 text-accent" />
                    Auditoria de Controle de Qualidade
                  </span>
                  <StudioStatusBadge
                    compact
                    label={
                      selectedNode.latestVisualQc.decision === 'approved'
                        ? `Aprovado (${selectedNode.latestVisualQc.overallScore}%)`
                        : `Reprovado (${selectedNode.latestVisualQc.overallScore}%)`
                    }
                    tone={selectedNode.latestVisualQc.decision === 'approved' ? 'success' : 'danger'}
                  />
                </div>
                {selectedNode.latestVisualQc.singerIdentityGate ? (
                  <div className="mt-2 space-y-0.5 text-[11px] tabular-nums" data-testid="singer-identity-gate">
                    <div className={selectedNode.latestVisualQc.singerIdentityGate.passed ? 'text-success' : 'text-danger'}>
                      Identidade do cantor: {selectedNode.latestVisualQc.singerIdentityGate.identityScore}/100 (mínimo{' '}
                      {selectedNode.latestVisualQc.singerIdentityGate.minLikeness})
                    </div>
                    <div className="text-muted">
                      Composição/look:{' '}
                      {selectedNode.latestVisualQc.singerIdentityGate.compositionLookScore ?? '—'}/100
                    </div>
                    {selectedNode.latestVisualQc.singerIdentityGate.reasonShort ? (
                      <div className="text-danger">{selectedNode.latestVisualQc.singerIdentityGate.reasonShort}</div>
                    ) : null}
                  </div>
                ) : null}
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  {selectedNode.latestVisualQc.summary}
                </p>
                {selectedNode.latestVisualQc.cinematicImpactAssessment ? (
                  <p className="mt-1.5 text-xs leading-relaxed text-text">
                    <strong>Impacto cinematográfico:</strong> {selectedNode.latestVisualQc.cinematicImpactAssessment}
                  </p>
                ) : null}
                {selectedNodeDefectAudit.hasCriticalDefects ? (
                  <div className="mt-2 rounded-md border border-danger/35 bg-danger-subtle/30 px-2.5 py-1.5 text-xs text-danger">
                    Defeito crítico detectado — ressalvas estéticas estão bloqueadas para não mascarar erro crítico. Use Correção localizada ou Regenerar.
                  </div>
                ) : selectedNode.status === 'revision_required' ? (
                  <div className="mt-2 rounded-md border border-warning/35 bg-elevated px-2.5 py-1.5 text-xs text-muted">
                    Sem defeitos críticos de identidade, anatomia ou continuidade estrutural: elegível para aprovação com ressalvas estéticas e adaptação seletiva da Bíblia Visual.
                  </div>
                ) : null}
                {selectedNode.latestVisualQc.rejectionReasons.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-[11px] text-danger">
                    {selectedNode.latestVisualQc.rejectionReasons.map((r, i) => (
                      <li key={i}>• {r}</li>
                    ))}
                  </ul>
                ) : null}
                {selectedNode.latestVisualQc.featureObservations &&
                selectedNode.latestVisualQc.featureObservations.length > 0 ? (
                  <div className="mt-2.5 space-y-1 border-t border-border-soft pt-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                      Observações por característica (erro × oclusão × ângulo)
                    </div>
                    {selectedNode.latestVisualQc.featureObservations.map((obs, idx) => {
                      const meta = QC_OBS_LABELS[obs.status]
                      const clsMeta = obs.defectClass ? QC_DEFECT_CLASS_LABELS[obs.defectClass] : null
                      return (
                        <div
                          key={`${obs.feature}-${idx}`}
                          className="flex items-start justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-text">{obs.feature}:</span>{' '}
                            <span className="text-muted">{obs.notes}</span>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-1">
                            {clsMeta ? (
                              <StudioStatusBadge compact label={clsMeta.label} tone={clsMeta.tone} />
                            ) : null}
                            <StudioStatusBadge compact label={meta.label} tone={meta.tone} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : null}
                {selectedNode.latestVisualQc.checkedCriteria.filter((c) => c.applicable).length > 0 ? (
                  <div className="mt-2.5 space-y-1 border-t border-border-soft pt-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                      Critérios aplicáveis avaliados
                    </div>
                    {selectedNode.latestVisualQc.checkedCriteria
                      .filter((c) => c.applicable)
                      .map((c) => {
                        const obsMeta = c.observationStatus ? QC_OBS_LABELS[c.observationStatus] : null
                        return (
                          <div
                            key={c.category}
                            className="flex items-start justify-between gap-2 text-[11px]"
                          >
                            <span className={c.passed ? 'text-muted' : 'text-danger'}>
                              {c.passed ? '✓' : '✕'} {c.category}: {c.notes}
                            </span>
                            {obsMeta ? (
                              <StudioStatusBadge compact label={obsMeta.label} tone={obsMeta.tone} />
                            ) : null}
                          </div>
                        )
                      })}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Prompt técnico editável */}
            {selectedNode.nodeKind !== 'permanent_singer_identity' &&
            selectedNode.nodeKind !== 'permanent_band_identity' ? (
              <StudioCollapsible title="Prompt enviado ao Google Flow" defaultOpen={false}>
                <textarea
                  rows={5}
                  value={editingPrompt}
                  onChange={(e) => setEditingPrompt(e.target.value)}
                  className="w-full rounded-lg border border-border-soft bg-input p-2.5 font-mono text-[11px] leading-relaxed text-text focus:border-accent"
                />
                <div className="mt-2 flex justify-end">
                  <StudioButton
                    variant="secondary"
                    size="xs"
                    loading={savingPrompt}
                    onClick={() => void handleSavePrompt()}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Salvar prompt
                  </StudioButton>
                </div>
              </StudioCollapsible>
            ) : null}

            {/* Ingredientes efetivamente enviados */}
            {selectedNodeAudits.length > 0 ? (
              <StudioCollapsible
                title="Ingredientes visuais enviados na última geração"
                badge={
                  <StudioStatusBadge
                    compact
                    label={`${selectedNodeAudits[0]!.referencesSent.length} arquivos`}
                    tone="info"
                  />
                }
              >
                <div className="space-y-1.5">
                  {selectedNodeAudits[0]!.referencesSent.map((entry, idx) => (
                    <div
                      key={`${entry.refId}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-md border border-border-soft bg-input/60 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-text">
                          {entry.alias ? `${entry.alias} · ` : ''}
                          {entry.label}
                        </div>
                        <div className="truncate text-[10px] text-muted-2">
                          {entry.fileName || fileBasename(entry.originalPath)}
                        </div>
                      </div>
                      <StudioStatusBadge
                        compact
                        label={entry.origin === 'user_official' ? 'Oficial' : 'Derivada'}
                        tone={entry.origin === 'user_official' ? 'info' : 'neutral'}
                      />
                    </div>
                  ))}
                </div>
              </StudioCollapsible>
            ) : null}

            {/* Dependências e histórico de versões */}
            <StudioCollapsible
              title="Dependências e histórico de versões"
              subtitle={`${selectedNode.upstreamRefIds.length} origem(ns) · ${selectedNode.versionHistory.length} versão(ões)`}
            >
              <div className="space-y-3 text-xs">
                {selectedNode.upstreamRefIds.length > 0 ? (
                  <div>
                    <div className="mb-1 text-[11px] font-medium text-muted">Referências de origem</div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedNode.upstreamRefIds.map((uid) => {
                        const up = snapshot.dependencyGraph?.graph.nodes[uid]
                        return (
                          <button
                            key={uid}
                            type="button"
                            onClick={() => setSelectedRefId(uid)}
                            className="rounded-md border border-border-soft bg-elevated px-2 py-1 text-[11px] text-text hover:border-accent"
                          >
                            {up?.label || uid}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ) : null}

                {selectedNode.versionHistory.length > 0 ? (
                  <div>
                    <div className="mb-1 text-[11px] font-medium text-muted">
                      Versões geradas (resolução integral e comparação lado a lado)
                    </div>
                    <div className="space-y-1.5">
                      {[...selectedNode.versionHistory].reverse().map((v) => (
                        <div
                          key={v.version}
                          className="flex items-center justify-between gap-2 rounded-md border border-border-soft bg-input/60 px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-text">v{v.version}</span>
                            <span className="ml-2 text-muted">
                              {v.modelUsed || 'Google Flow'}
                            </span>
                            {typeof v.creditsUsed === 'number' ? (
                              <span className="ml-2 tabular-nums text-muted-2">
                                {v.creditsUsed} cr.
                              </span>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <StudioButton
                              variant="ghost"
                              size="xs"
                              onClick={() =>
                                setZoomState({
                                  open: true,
                                  title: `${selectedNode.label} — v${v.version} (${v.modelUsed || 'Google Flow'})`,
                                  primaryPath: v.localPath,
                                  primaryLabel: `v${v.version} · ${v.modelUsed || 'Google Flow'}${typeof v.creditsUsed === 'number' ? ` · ${v.creditsUsed} cr.` : ''}`,
                                })
                              }
                            >
                              Ampliar
                            </StudioButton>
                            {v.version !== selectedNode.currentVersion ? (
                              <>
                                <StudioButton
                                  variant="subtle"
                                  size="xs"
                                  onClick={() =>
                                    setZoomState({
                                      open: true,
                                      title: `${selectedNode.label} — v${selectedNode.currentVersion} × v${v.version}`,
                                      primaryPath: selectedNode.currentLocalPath,
                                      primaryLabel: `Atual v${selectedNode.currentVersion} (${selectedNode.lastModelUsed || 'Google Flow'})`,
                                      secondaryPath: v.localPath,
                                      secondaryLabel: `Anterior v${v.version} (${v.modelUsed || 'Google Flow'})`,
                                    })
                                  }
                                >
                                  Comparar
                                </StudioButton>
                                <StudioButton
                                  variant="ghost"
                                  size="xs"
                                  loading={nodeActionBusy === selectedNode.refId}
                                  onClick={() => void handleRestoreVersion(selectedNode, v.version)}
                                >
                                  Restaurar
                                </StudioButton>
                              </>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </StudioCollapsible>
          </div>
        ) : null}
      </StudioDrawer>

      {/* Modal dedicado de aprovação (ressalvas estéticas ou decisão humana explícita) */}
      <ReferenceApprovalModal
        node={approvalModalNode}
        busy={Boolean(approvalModalNode && nodeActionBusy === approvalModalNode.refId)}
        onClose={() => setApprovalModalNode(null)}
        onZoom={(node) =>
          setZoomState({
            open: true,
            title: node.label,
            primaryPath: node.currentLocalPath,
            primaryLabel: `${node.label} · v${node.currentVersion}${node.lastModelUsed ? ` (${node.lastModelUsed})` : ''}`,
            secondaryPath:
              node.versionHistory.length > 1
                ? node.versionHistory[node.versionHistory.length - 2]?.localPath ?? null
                : null,
            secondaryLabel:
              node.versionHistory.length > 1
                ? `v${node.versionHistory[node.versionHistory.length - 2]?.version}${node.versionHistory[node.versionHistory.length - 2]?.modelUsed ? ` (${node.versionHistory[node.versionHistory.length - 2]?.modelUsed})` : ''}`
                : undefined,
          })
        }
        onConfirm={async (payload) => {
          if (!approvalModalNode) return
          await handleApproveNode(approvalModalNode, payload)
        }}
      />

      {/* Modal de zoom / comparação em tela cheia */}
      <ImageZoomCompareModal
        open={zoomState.open}
        title={zoomState.title}
        primaryPath={zoomState.primaryPath}
        primaryLabel={zoomState.primaryLabel}
        secondaryPath={zoomState.secondaryPath}
        secondaryLabel={zoomState.secondaryLabel}
        onClose={() => setZoomState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  )
}
