import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Columns2,
  ExternalLink,
  Eye,
  GitBranch,
  Layers,
  Loader2,
  Lock,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  XCircle,
} from 'lucide-react'
import type {
  AiStudioIpcWorkspaceSnapshot,
  ReferenceBatchApprovalMode,
  ReferenceBatchItemState,
  ReferenceBatchLivePhase,
  ReferenceBatchStatus,
} from '@shared/aiStudio/ipcTypes'
import type { AiStudioGenerationReferenceAuditRecord, FlowReferenceIngredientType } from '@shared/aiStudio/types'
import {
  DEFAULT_AI_STUDIO_IMAGE_MODEL,
  estimateCreditsPerImageForModel,
} from '@shared/aiStudio/flowImageModels'
import { computeProductionCostForecast } from '@shared/aiStudio/flowAccountCapabilities'
import { selectFlowIngredientsWithHierarchy } from '@shared/aiStudio/flowIngredientHierarchy'
import {
  inspectReferenceCriticalDefects,
  isReferenceLockedForProduction,
  type VisualReferenceDependencyNode,
} from '@shared/aiStudio/visualDependencyEngine'
import { getAtlasApi } from '../../lib/api'
import { useFlowAccountCapabilities } from '../../lib/flowAccountCapabilitiesStore'
import { ImageZoomCompareModal, LocalImageThumb } from './AiStudioMediaPreview'
import { FlowAccountCapabilitiesPanel } from './FlowAccountCapabilitiesPanel'
import { ReferenceApprovalModal, type ReferenceApprovalConfirmPayload } from './ReferenceApprovalModal'

const ART_DIRECTION_CHECKPOINTS: Record<string, string> = {
  concept_approved_starting_art_direction: 'Conceito aprovado! Acionando especialistas de Direção de Arte...',
  art_direction_bible: '1/3 Elaborando Bíblia Visual (Direção de Arte, Cenografia, Figurinos e Fotografia)...',
  art_direction_graph: '2/3 Construindo árvore de dependências visuais com as pranchas oficiais...',
  art_direction_prompts: '3/3 Engenharia de Prompts elaborando prompts profissionais por referência...',
  art_direction_validating: '3/3 Validando topologia do grafo e persistindo prompts e dependências...',
}

const ROLE_CATEGORY_LABELS: Record<string, string> = {
  permanent_identity: 'Identidade Oficial',
  permanent_band_sheet: 'BandSheet Oficial',
  singer_look: 'Look do Cantor',
  singer_sheet: 'Prancha do Cantor',
  band_member_look: 'Look de Músico',
  band_ensemble: 'Banda Completa',
  microphone: 'Microfone / Prop',
  scenario_primary: 'Cenário Principal',
  scenario_perspective: 'Perspectiva do Cenário',
  stage_wide_shot: 'Plano Geral de Palco',
  complementary_ref: 'Complementar',
}

const INGREDIENT_TYPE_LABELS: Record<FlowReferenceIngredientType, string> = {
  singer_character_sheet: 'CharacterSheet Cantor',
  singer_primary_official: 'Foto Principal Cantor',
  singer_face_reinforcement: 'Reforço Facial Cantor',
  musician_character_sheet: 'CharacterSheet Músico',
  musician_body_instrument_crop: 'Corpo + Instrumento',
  musician_face_reinforcement: 'Reforço Facial Músico',
  band_sheet_consolidated: 'BandSheet Oficial',
  official_instrument: 'Instrumento Oficial',
  official_microphone: 'Microfone Oficial',
  singer_production_look: 'Look Cantor (Produção)',
  singer_production_sheet: 'Prancha Cantor (Produção)',
  musician_production_look: 'Look Músico (Produção)',
  band_ensemble_production: 'Banda Aprovada (Produção)',
  stage_wide_master: 'Plano Geral Palco',
  scenario_primary: 'Cenário Principal',
  scenario_perspective: 'Perspectiva Cenário',
  production_microphone_or_prop: 'Microfone / Prop',
  edit_base_version: 'Base Edição',
  other_derived: 'Derivada',
}

function isPermanentNode(node: VisualReferenceDependencyNode): boolean {
  return (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity' ||
    node.status === 'permanent_registered'
  )
}

function nodeStatusBadge(
  node: VisualReferenceDependencyNode,
  opts?: {
    batchItem?: ReferenceBatchItemState | null
    isAutonomousMode?: boolean
    isBatchRunning?: boolean
  },
): { label: string; cls: string } {
  if (isPermanentNode(node)) {
    return { label: 'Identidade permanente', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/30' }
  }
  const batchItem = opts?.batchItem ?? null
  if (batchItem?.status === 'generating') {
    return {
      label: `Gerando imagem (${batchItem.attempts}/${batchItem.maxAttempts})`,
      cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40',
    }
  }
  if (batchItem?.status === 'qc_reviewing') {
    return {
      label: 'IA avaliando qualidade',
      cls: 'bg-indigo-500/25 text-indigo-200 border-indigo-400/45',
    }
  }
  if (
    opts?.isAutonomousMode &&
    opts?.isBatchRunning &&
    batchItem?.status === 'pending' &&
    batchItem.attempts > 0 &&
    batchItem.lastQcRejectionReasons.length > 0
  ) {
    return {
      label: 'Reprovada — corrigindo e tentando novamente',
      cls: 'bg-amber-500/25 text-amber-200 border-amber-400/45',
    }
  }
  if (node.visuallyApprovedByHuman && node.lockedByHuman) {
    return { label: 'Aprovada e travada (humana)', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' }
  }
  if (node.status === 'approved' && node.autoApprovedByVisualQc) {
    return {
      label: `Aprovada automaticamente pela IA${node.latestVisualQc ? ` (${node.latestVisualQc.overallScore}/100)` : ''} · Travada`,
      cls: 'bg-teal-500/20 text-teal-200 border-teal-500/40',
    }
  }
  if (node.staleUpstream) {
    return { label: 'Desatualizada (upstream)', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' }
  }
  if (node.status === 'rejected' || node.status === 'revision_required') {
    return { label: 'Reprovada / Revisar', cls: 'bg-rose-500/20 text-rose-200 border-rose-500/40' }
  }
  if (node.status === 'generated_pending_human_review') {
    if (opts?.isAutonomousMode && opts?.isBatchRunning) {
      return {
        label: 'Na fila para avaliação da IA',
        cls: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
      }
    }
    return { label: 'Aguardando aprovação humana', cls: 'bg-amber-500/20 text-amber-200 border-amber-500/40' }
  }
  return { label: 'Prompt pronto · Aguardando geração', cls: 'bg-slate-500/20 text-slate-300 border-slate-500/30' }
}

const BATCH_LIVE_PHASE_META: Record<ReferenceBatchLivePhase, { label: string; cls: string }> = {
  idle: { label: 'Ocioso', cls: 'border-slate-500/30 bg-slate-500/15 text-slate-300' },
  generating: { label: 'Gerando no Flow', cls: 'border-emerald-500/45 bg-emerald-500/20 text-emerald-200' },
  downloading: { label: 'Baixando', cls: 'border-sky-400/45 bg-sky-500/20 text-sky-200' },
  saved_in_atlas: { label: 'Salva no Atlas', cls: 'border-cyan-400/45 bg-cyan-500/20 text-cyan-200' },
  qc_reviewing: { label: 'Avaliando qualidade', cls: 'border-indigo-400/45 bg-indigo-500/20 text-indigo-200' },
  auto_approved: {
    label: 'Aprovada automaticamente pela IA',
    cls: 'border-teal-400/45 bg-teal-500/20 text-teal-200',
  },
  retrying_after_rejection: {
    label: 'Reprovada — corrigindo e tentando novamente',
    cls: 'border-amber-400/45 bg-amber-500/20 text-amber-200',
  },
  waiting_human_approval: {
    label: 'Aguardando intervenção humana',
    cls: 'border-sky-500/40 bg-sky-500/15 text-sky-200',
  },
  paused: { label: 'Pausado', cls: 'border-amber-500/40 bg-amber-500/15 text-amber-200' },
  completed: { label: 'Lote concluído', cls: 'border-emerald-500/45 bg-emerald-500/25 text-emerald-200' },
  cancelled: { label: 'Cancelado', cls: 'border-slate-500/30 bg-slate-500/15 text-slate-300' },
  failed: { label: 'Interrompido por erro', cls: 'border-rose-500/40 bg-rose-500/15 text-rose-200' },
  budget_exhausted: { label: 'Orçamento atingido', cls: 'border-amber-500/40 bg-amber-500/20 text-amber-200' },
}

const BATCH_STATUS_META: Record<ReferenceBatchStatus, { label: string; cls: string }> = {
  idle: { label: 'Ocioso', cls: 'border-slate-500/30 bg-slate-500/15 text-slate-300' },
  running: { label: 'Gerando em lote', cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200' },
  paused: { label: 'Pausado', cls: 'border-amber-500/40 bg-amber-500/15 text-amber-200' },
  waiting_human_approval: {
    label: 'Aguardando aprovação humana',
    cls: 'border-sky-500/40 bg-sky-500/15 text-sky-200',
  },
  completed: { label: 'Lote concluído', cls: 'border-emerald-500/40 bg-emerald-500/20 text-emerald-200' },
  cancelled: { label: 'Cancelado', cls: 'border-slate-500/30 bg-slate-500/15 text-slate-300' },
  failed: { label: 'Interrompido por erro', cls: 'border-rose-500/40 bg-rose-500/15 text-rose-200' },
  budget_exhausted: { label: 'Orçamento atingido', cls: 'border-amber-500/40 bg-amber-500/20 text-amber-200' },
}

/**
 * Relógio do lote isolado num componente próprio: o tique de 1 s redesenha só este rótulo,
 * e não a aba inteira de referências (que filtra todos os nós e o grafo a cada render).
 */
function ReferenceBatchElapsedLabel({
  elapsedMs,
  lastResumedAt,
}: {
  elapsedMs: number
  lastResumedAt: string | null | undefined
}) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!lastResumedAt) return
    setNowMs(Date.now())
    const t = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(t)
  }, [lastResumedAt])
  let total = elapsedMs
  if (lastResumedAt) {
    const slice = Math.max(0, nowMs - Date.parse(lastResumedAt))
    if (Number.isFinite(slice)) total += slice
  }
  return <>{formatElapsedDuration(total)}</>
}

function formatElapsedDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const hrs = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function AiStudioReferencesTab({
  snapshot,
  onSnapshotChange,
  onNotify,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)
  const [runningArtDirection, setRunningArtDirection] = useState(false)
  const [expandedPromptIds, setExpandedPromptIds] = useState<Record<string, boolean>>({})
  const [expandedQcIds, setExpandedQcIds] = useState<Record<string, boolean>>({})
  const [editingPromptId, setEditingPromptId] = useState<string | null>(null)
  const [promptDraft, setPromptDraft] = useState('')
  const [savingImageModel, setSavingImageModel] = useState(false)
  const [approvalModalNode, setApprovalModalNode] = useState<VisualReferenceDependencyNode | null>(null)
  const [compareModal, setCompareModal] = useState<{
    open: boolean
    title: string
    primaryPath: string | null
    primaryLabel?: string
    secondaryPath?: string | null
    secondaryLabel?: string
  }>({ open: false, title: '', primaryPath: null })

  const graph = snapshot.dependencyGraph?.graph ?? null
  const nodes: VisualReferenceDependencyNode[] = useMemo(() => {
    if (!graph) return []
    const topo = snapshot.dependencyGraph?.validation.topologicalOrder ?? []
    if (topo.length > 0) {
      const seen = new Set<string>()
      const ordered: VisualReferenceDependencyNode[] = []
      for (const id of topo) {
        const n = graph.nodes[id]
        if (n) {
          ordered.push(n)
          seen.add(id)
        }
      }
      for (const n of Object.values(graph.nodes)) {
        if (!seen.has(n.refId)) ordered.push(n)
      }
      return ordered
    }
    return Object.values(graph.nodes)
  }, [graph, snapshot.dependencyGraph?.validation.topologicalOrder])

  const permanentNodes = nodes.filter(isPermanentNode)
  const generatableNodes = nodes.filter((n) => !isPermanentNode(n))
  const pendingGeneratableNodes = generatableNodes.filter((n) => !n.currentLocalPath)
  const unapprovedGeneratableNodes = generatableNodes.filter((n) => n.status !== 'approved')
  const approvedGeneratableNodes = generatableNodes.filter((n) => n.status === 'approved')
  const rejectedGeneratableNodes = generatableNodes.filter(
    (n) => n.status === 'rejected' || n.status === 'revision_required',
  )
  const hasAnyGeneratedPaidNode = generatableNodes.some((n) => Boolean(n.currentLocalPath))
  const referenceBatch = snapshot.referenceBatch ?? null
  const isBatchRunning = referenceBatch?.status === 'running'
  const selectedApprovalMode: ReferenceBatchApprovalMode =
    snapshot.run.autonomyLevel === 'autonomous_bounded' ? 'autonomous' : 'guided'

  const plannedModel =
    snapshot.run.imageModel?.trim() ||
    generatableNodes.find((n) => n.plannedModel)?.plannedModel ||
    DEFAULT_AI_STUDIO_IMAGE_MODEL

  const {
    capabilities: accountCaps,
    loading: loadingFlowModels,
    refreshingInBackground: refreshingFlowBg,
    imageModelsResponse: flowModelsState,
    refresh: refreshFlowAccount,
  } = useFlowAccountCapabilities({
    selectedImageModelId: plannedModel,
  })

  const flowImageModelsCatalog = useMemo(() => {
    if (flowModelsState && flowModelsState.models.length > 0) {
      const hasSelected = flowModelsState.models.some(
        (m) => m.id.toLowerCase() === plannedModel.toLowerCase(),
      )
      if (hasSelected) return flowModelsState.models
      return [
        ...flowModelsState.models,
        {
          id: plannedModel,
          label: plannedModel,
          credits: null,
          estimatedCredits: null,
          creditsSource: 'unknown' as const,
          pricingStatus: 'unknown' as const,
          aspectRatios: ['16:9', '9:16', '1:1'],
          availableInFlow: false,
          discoveredFromFlowPilot: false,
        },
      ]
    }
    return [
      {
        id: 'Nano Banana Pro',
        label: 'Nano Banana Pro',
        credits: null,
        estimatedCredits: null,
        creditsSource: 'unknown' as const,
        pricingStatus: 'unknown' as const,
        aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
        availableInFlow: false,
        discoveredFromFlowPilot: false,
      },
      {
        id: 'Nano Banana 2.1',
        label: 'Nano Banana 2.1',
        credits: null,
        estimatedCredits: null,
        creditsSource: 'unknown' as const,
        pricingStatus: 'unknown' as const,
        aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
        availableInFlow: false,
        discoveredFromFlowPilot: false,
      },
    ]
  }, [flowModelsState, plannedModel])

  const selectedModelMeta = useMemo(
    () =>
      flowImageModelsCatalog.find(
        (m) => m.id.toLowerCase() === plannedModel.toLowerCase(),
      ) ?? null,
    [flowImageModelsCatalog, plannedModel],
  )
  const selectedModelUnavailable = Boolean(
    flowModelsState?.discoveredLive && selectedModelMeta && !selectedModelMeta.availableInFlow,
  )
  const unitCreditInfo = useMemo(
    () => estimateCreditsPerImageForModel(plannedModel, flowImageModelsCatalog),
    [plannedModel, flowImageModelsCatalog],
  )
  const costForecast = useMemo(
    () =>
      computeProductionCostForecast({
        pendingImagesCount: pendingGeneratableNodes.length,
        imageModelCredits: unitCreditInfo.creditsPerImage,
        imagePricingStatus: unitCreditInfo.pricingStatus,
      }),
    [pendingGeneratableNodes.length, unitCreditInfo.creditsPerImage, unitCreditInfo.pricingStatus],
  )
  const estimatedPendingCredits = costForecast.knownPendingCredits
  const referencesAllCompleted = generatableNodes.length > 0 && pendingGeneratableNodes.length === 0
  const forecastDisplayLabel = referencesAllCompleted
    ? '0 créd. (referências concluídas)'
    : costForecast.summaryLabel
  const forecastDisplayStatus: 'confirmed_free' | 'confirmed_paid' | 'unknown' = referencesAllCompleted
    ? 'confirmed_free'
    : costForecast.hasUnknownCost
      ? 'unknown'
      : costForecast.allConfirmedFree
        ? 'confirmed_free'
        : 'confirmed_paid'

  const permanentSingerPath =
    nodes.find((n) => n.nodeKind === 'permanent_singer_identity')?.currentLocalPath ??
    snapshot.artistProfile?.permanentCharacterSheetPath ??
    snapshot.artistProfile?.primaryOfficialImagePath ??
    snapshot.artistProfile?.basePhotoPaths[0] ??
    null
  const latestAuditByRefId = useMemo(() => {
    const map = new Map<string, AiStudioGenerationReferenceAuditRecord>()
    for (const aud of snapshot.generationReferenceAudits ?? []) {
      if (aud.targetKind !== 'reference_image') continue
      const prev = map.get(aud.targetRefOrSceneId)
      if (!prev || aud.createdAt > prev.createdAt) {
        map.set(aud.targetRefOrSceneId, aud)
      }
    }
    return map
  }, [snapshot.generationReferenceAudits])
  const consumption = snapshot.consumptionSummary ?? null

  const isArtDirectionRunning =
    runningArtDirection ||
    Boolean(
      snapshot.run.productionState === 'planning' &&
      snapshot.run.lastCheckpointStep &&
      ART_DIRECTION_CHECKPOINTS[snapshot.run.lastCheckpointStep],
    )

  const ACTIVE_JOB_STATUSES = new Set(['queued', 'running', 'awaiting_provider', 'downloading', 'reconciling'])
  const activeRefJobs = snapshot.asyncJobs.filter(
    (j) => j.toolName === 'flow_generate_image' && ACTIVE_JOB_STATUSES.has(j.status),
  )
  const latestJobByRefId = useMemo(() => {
    const map = new Map<string, (typeof snapshot.asyncJobs)[number]>()
    for (const j of snapshot.asyncJobs) {
      if (j.targetRefId) {
        map.set(j.targetRefId, j)
      }
    }
    return map
  }, [snapshot.asyncJobs])

  async function handleRunArtDirection(forceRegenerate = false) {
    setRunningArtDirection(true)
    try {
      const next = await api.aiStudio.runArtDirection({
        runId: snapshot.run.id,
        forceRegenerate,
      })
      onSnapshotChange(next)
      const total = Object.keys(next.dependencyGraph?.graph.nodes ?? {}).length
      onNotify(
        `Direção de Arte concluída: Bíblia Visual v${next.visualBible?.version ?? 1} e ${total} nós de referência preparados com prompts profissionais (0 créditos consumidos).`,
      )
    } catch (err) {
      try {
        onSnapshotChange(await api.aiStudio.getWorkspace(snapshot.run.id))
      } catch {
        /* ignore */
      }
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setRunningArtDirection(false)
    }
  }

  async function handleSaveNodePrompt(refId: string) {
    setBusyId(refId)
    try {
      const next = await api.aiStudio.updateReferencePrompt({
        runId: snapshot.run.id,
        referenceId: refId,
        plannedPrompt: promptDraft,
      })
      onSnapshotChange(next)
      setEditingPromptId(null)
      onNotify(`Prompt preparado de "${refId}" atualizado.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyId(null)
    }
  }

  function handleApproveAndLock(node: VisualReferenceDependencyNode) {
    if (!node.currentLocalPath) return
    if (node.status === 'revision_required' || node.status === 'rejected') {
      setApprovalModalNode(node)
      return
    }
    void submitApproveAndLock(node, {
      approvalMode: 'approved',
      humanNote: `Aprovação visual humana confirmada pelo proprietário para ${node.label} (v${node.currentVersion}).`,
    })
  }

  async function submitApproveAndLock(
    node: VisualReferenceDependencyNode,
    opts: ReferenceApprovalConfirmPayload,
  ) {
    setBusyId(node.refId)
    try {
      const cleanSync = opts.syncVisualBibleNote?.trim()
      const existingPanels =
        snapshot.visualBible?.p06Dossier?.stageSpatialMap?.scenicPanelsAndLightingPositions?.trim() ?? ''
      const selectiveVisualBiblePatch = cleanSync
        ? {
            humanEditNote: `Adaptação seletiva após aprovação visual de ${node.refId} (v${node.currentVersion}): ${cleanSync}`,
            ...(node.nodeKind === 'primary_architecture' || node.nodeKind === 'complementary_architecture'
              ? {
                  stageSpatialMap: {
                    scenicPanelsAndLightingPositions: existingPanels
                      ? `${existingPanels}\n[Adaptação seletiva aprovada em ${node.refId} v${node.currentVersion}]: ${cleanSync}`
                      : `[Adaptação seletiva aprovada em ${node.refId} v${node.currentVersion}]: ${cleanSync}`,
                  },
                }
              : {}),
          }
        : undefined
      const next = await api.aiStudio.approveAndLockReference({
        runId: snapshot.run.id,
        referenceId: node.refId,
        humanNote: opts.humanNote.trim(),
        approvalMode: opts.approvalMode,
        aestheticCaveats: opts.aestheticCaveats,
        allowRevisionOverride: opts.allowRevisionOverride,
        selectiveVisualBiblePatch,
      })
      onSnapshotChange(next)
      setApprovalModalNode(null)
      onNotify(
        opts.approvalMode === 'approved_with_aesthetic_caveats'
          ? `Referência "${node.label}" aprovada com ressalvas estéticas${selectiveVisualBiblePatch ? ' e Bíblia Visual atualizada (v+1)' : ''}!`
          : opts.allowRevisionOverride
            ? `Referência "${node.label}" aprovada e travada por decisão humana explícita!`
            : `Referência "${node.label}" aprovada e travada!`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
      throw err
    } finally {
      setBusyId(null)
    }
  }

  async function handleReject(node: VisualReferenceDependencyNode) {
    setBusyId(node.refId)
    try {
      const next = await api.aiStudio.rejectReference({
        runId: snapshot.run.id,
        referenceId: node.refId,
        reason: 'Rejeitada pelo usuário para revisão visual.',
      })
      onSnapshotChange(next)
      onNotify(`Referência "${node.label}" marcada para revisão.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function handleImportManual(node: VisualReferenceDependencyNode) {
    const file = await api.dialog.selectImage({ projectId: snapshot.run.projectId })
    if (!file) return
    setBusyId(node.refId)
    try {
      const next = await api.aiStudio.importManualReference({
        runId: snapshot.run.id,
        referenceId: node.refId,
        sourceFilePath: file,
      })
      onSnapshotChange(next)
      onNotify(`Imagem manual importada para "${node.label}". Revise e aprove antes de travar.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function handleChangeBatchMode(mode: ReferenceBatchApprovalMode) {
    try {
      const next = await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        autonomyLevel: mode === 'autonomous' ? 'autonomous_bounded' : 'concept_and_refs',
      })
      onSnapshotChange(next)
      onNotify(
        mode === 'autonomous'
          ? 'Modo Autônomo ativado: o Agente de QC Visual Multimodal analisará e aprovará/corrigirá cada referência.'
          : 'Modo Guiado ativado: referências desbloqueadas serão geradas solicitando sua aprovação humana.',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleRefreshFlowModels() {
    try {
      const caps = await refreshFlowAccount({
        trigger: 'manual_refresh',
        forceRefresh: true,
        allowStaleWhileRevalidate: false,
      })
      if (caps?.discoveredLive && !caps.fromCache) {
        onNotify(
          `Conta Google Flow atualizada via FlowPilot (${caps.imageModels.filter((m) => m.availableInAccount).length} modelo(s) de imagem disponíveis).`,
        )
      } else if (caps?.discoveredLive && caps.liveVerificationError) {
        onNotify(caps.liveVerificationError)
      } else {
        onNotify(caps?.warning || 'FlowPilot indisponível no momento — custo real ainda não verificado.')
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleChangeImageModel(nextModelId: string) {
    if (!nextModelId || nextModelId === plannedModel) return
    if (isBatchRunning || activeRefJobs.length > 0) {
      onNotify(
        'Não é possível alterar o modelo de imagem enquanto há um lote ou geração em andamento.',
        'error',
      )
      return
    }
    setSavingImageModel(true)
    try {
      const next = await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        imageModel: nextModelId,
      })
      onSnapshotChange(next)
      const nextEst = estimateCreditsPerImageForModel(nextModelId, flowImageModelsCatalog)
      const nextMeta = flowImageModelsCatalog.find(
        (m) => m.id.toLowerCase() === nextModelId.toLowerCase(),
      )
      onNotify(
        nextMeta && !nextMeta.availableInFlow && flowModelsState?.discoveredLive
          ? `Modelo alterado para "${nextModelId}", porém ele está indisponível nesta conta Google Flow (o Atlas não substitui o modelo automaticamente).`
          : `Modelo de imagem atualizado para "${nextModelId}" (${nextEst.pricingStatus === 'confirmed_free'
            ? '0 créd./img · gratuito confirmado'
            : nextEst.pricingStatus === 'confirmed_paid' && nextEst.creditsPerImage != null
              ? `${nextEst.creditsPerImage} créd./img · FlowPilot`
              : 'custo desconhecido até verificar FlowPilot'
          }). Imagens já existentes foram preservadas.`,
        nextMeta && !nextMeta.availableInFlow && flowModelsState?.discoveredLive ? 'error' : 'ok',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingImageModel(false)
    }
  }

  async function handleStartReferenceBatch() {
    setBatchBusy(true)
    try {
      const next = await api.aiStudio.startReferenceBatch({
        runId: snapshot.run.id,
        approvalMode: selectedApprovalMode,
        maxRetriesPerRef: 2,
      })
      onSnapshotChange(next)
      onNotify(
        `Lote automático iniciado (${selectedApprovalMode === 'autonomous' ? 'Modo Autônomo · QC Visual IA' : 'Modo Guiado'}). Referências já aprovadas serão preservadas.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  async function handlePauseReferenceBatch() {
    setBatchBusy(true)
    try {
      const next = await api.aiStudio.pauseReferenceBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Pausa do lote solicitada com segurança.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  async function handleResumeReferenceBatch() {
    setBatchBusy(true)
    try {
      const next = await api.aiStudio.resumeReferenceBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Lote de referências retomado a partir da fila persistida no SQLite.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  async function handleCancelReferenceBatch() {
    setBatchBusy(true)
    try {
      const next = await api.aiStudio.cancelReferenceBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Lote cancelado. Todas as referências já aprovadas foram preservadas.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  async function handleGenerate(node: VisualReferenceDependencyNode) {
    const promptToUse =
      node.plannedPrompt?.trim() ||
      node.versionHistory[node.versionHistory.length - 1]?.promptUsed?.trim() ||
      ''
    if (!promptToUse) {
      onNotify(`A referência "${node.label}" não possui prompt preparado. Edite o prompt ou reexecute a Direção de Arte.`, 'error')
      return
    }
    setBusyId(node.refId)
    try {
      const queued = await api.aiStudio.enqueueGeneration({
        runId: snapshot.run.id,
        kind: 'reference_image',
        referenceId: node.refId,
        prompt: promptToUse,
        modelOverride: node.plannedModel || undefined,
      })
      try {
        onSnapshotChange(await api.aiStudio.getWorkspace(snapshot.run.id))
      } catch {
        /* polling/eventos sincronizam em seguida */
      }
      onNotify(
        `Geração de "${node.label}" persistida na fila (${queued.queue} · job ${queued.queuedTaskId.slice(0, 12)}). Progresso atualizado automaticamente.`,
      )
    } catch (err) {
      try {
        onSnapshotChange(await api.aiStudio.getWorkspace(snapshot.run.id))
      } catch {
        /* ignore */
      }
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Progresso em tempo real da Direção de Arte */}
      {isArtDirectionRunning ? (
        <div className="flex items-center gap-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-100">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-300" />
          <div>
            <div className="font-semibold">Direção de Arte Automática em execução (0 créditos Flow/Veo/RunPod)</div>
            <div className="mt-0.5 text-sky-200/90">
              {(snapshot.run.lastCheckpointStep && ART_DIRECTION_CHECKPOINTS[snapshot.run.lastCheckpointStep]) ||
                'Acionando especialistas de Direção de Arte, Cenografia, Figurinos e Prompts...'}
            </div>
          </div>
        </div>
      ) : null}

      {/* Progresso em tempo real de gerações no Google Flow */}
      {activeRefJobs.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-950/35 px-4 py-3 text-xs text-emerald-100">
          <div className="flex items-center gap-2.5">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-300" />
            <div className="font-semibold">
              Geração no Google Flow em andamento ({activeRefJobs.length} job ativo · atualização automática)
            </div>
          </div>
          {activeRefJobs.map((j) => (
            <div key={j.jobId} className="space-y-1 rounded-xl border border-emerald-500/20 bg-black/30 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-emerald-200">
                  {j.targetRefId || j.toolName} · {j.stageLabel}
                </span>
                <span className="font-mono text-emerald-300">
                  {j.status} · {j.progressPercent}%{j.providerJobId ? ` · Flow #${j.providerJobId}` : ''}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                  style={{ width: `${Math.max(4, Math.min(100, j.progressPercent))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Erro ou aviso persistido da última execução */}
      {!isArtDirectionRunning && activeRefJobs.length === 0 && snapshot.run.errorMessage ? (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-500/35 bg-rose-950/50 px-4 py-3 text-xs text-rose-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div>
            <div className="font-semibold text-rose-200">Diagnóstico da última execução</div>
            <div className="mt-0.5 text-rose-100/90">{snapshot.run.errorMessage}</div>
          </div>
        </div>
      ) : null}

      {/* Cabeçalho + Resumo de Dependências & Custos Previstos */}
      <div className="flex flex-col gap-4 rounded-2xl border border-white/10 bg-[#0b1216] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <GitBranch className="h-4 w-4 text-emerald-400" />
              Árvore de Dependências Visuais & Prompts ({nodes.length} nós)
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Pranchas oficiais (CharacterSheet e BandSheet) são raízes imutáveis. Cada referência derivada só
              pode ser gerada após aprovação de suas dependências e autorização explícita de orçamento.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {generatableNodes.length > 0 ? (
              (() => {
                const canResumeExistingBatch = Boolean(
                  referenceBatch &&
                  (referenceBatch.status === 'paused' ||
                    referenceBatch.status === 'waiting_human_approval' ||
                    referenceBatch.status === 'failed' ||
                    referenceBatch.status === 'budget_exhausted') &&
                  referenceBatch.approvalMode === selectedApprovalMode &&
                  unapprovedGeneratableNodes.length > 0,
                )
                return (
                  <button
                    type="button"
                    data-testid="btn-generate-all-references"
                    disabled={
                      batchBusy ||
                      isBatchRunning ||
                      selectedModelUnavailable ||
                      unapprovedGeneratableNodes.length === 0
                    }
                    onClick={() =>
                      void (canResumeExistingBatch
                        ? handleResumeReferenceBatch()
                        : handleStartReferenceBatch())
                    }
                    title={
                      selectedModelUnavailable
                        ? `Modelo "${plannedModel}" indisponível nesta conta Google Flow`
                        : unapprovedGeneratableNodes.length === 0
                          ? 'Todas as referências já estão aprovadas'
                          : isBatchRunning
                            ? 'Lote automático já está em execução'
                            : canResumeExistingBatch
                              ? `Retomar lote persistido (${unapprovedGeneratableNodes.length} pendente(s)) sem duplicar referências aprovadas`
                              : `Gerar ${unapprovedGeneratableNodes.length} referência(s) pendente(s) em ordem topológica (${selectedApprovalMode === 'autonomous' ? 'Modo Autônomo · QC Visual IA' : 'Modo Guiado'})`
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-sm hover:bg-emerald-400 disabled:opacity-45"
                  >
                    {isBatchRunning || batchBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : canResumeExistingBatch ? (
                      <Play className="h-3.5 w-3.5" />
                    ) : (
                      <Layers className="h-3.5 w-3.5" />
                    )}
                    {isBatchRunning
                      ? 'Gerando lote...'
                      : unapprovedGeneratableNodes.length === 0
                        ? 'Todas aprovadas'
                        : canResumeExistingBatch
                          ? `Retomar lote (${unapprovedGeneratableNodes.length})`
                          : `Gerar todas as referências (${unapprovedGeneratableNodes.length})`}
                  </button>
                )
              })()
            ) : null}

            {snapshot.run.approvedConceptId && !hasAnyGeneratedPaidNode ? (
              <button
                type="button"
                disabled={isArtDirectionRunning}
                onClick={() => void handleRunArtDirection(nodes.length > 0)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50 ${nodes.length === 0
                  ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                  : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                  }`}
              >
                {isArtDirectionRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {isArtDirectionRunning
                  ? 'Preparando Direção de Arte...'
                  : nodes.length === 0
                    ? 'Executar Direção de Arte Automática'
                    : 'Regenerar Direção de Arte'}
              </button>
            ) : null}

            {snapshot.project.channelId ? (
              <button
                type="button"
                onClick={() => navigate(`/canais/${snapshot.project.channelId}/identidade`)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/15 px-3 py-2 text-xs font-medium text-sky-200 hover:bg-sky-500/25"
              >
                <UserCheck className="h-3.5 w-3.5" />
                Identidade Permanente
              </button>
            ) : null}

            {snapshot.dependencyGraph ? (
              <span
                className={`rounded-full border px-2.5 py-1 ${snapshot.dependencyGraph.validation.valid
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/15 text-rose-300'
                  }`}
              >
                DAG {snapshot.dependencyGraph.validation.valid ? 'íntegro' : 'com pendências'}
              </span>
            ) : null}
          </div>
        </div>

        {/* Controle do Modo de Aprovação & Painel de Lote Persistente (Etapa 4C) */}
        {generatableNodes.length > 0 ? (
          <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-black/25 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-300">Modo de aprovação do lote:</span>
                <div className="inline-flex rounded-lg border border-white/10 bg-black/50 p-0.5 text-[11px]">
                  <button
                    type="button"
                    disabled={isBatchRunning}
                    onClick={() => void handleChangeBatchMode('guided')}
                    className={`rounded-md px-2.5 py-1 font-medium transition disabled:opacity-50 ${selectedApprovalMode === 'guided'
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'text-slate-400 hover:text-slate-200'
                      }`}
                  >
                    Modo Guiado (aprovação humana)
                  </button>
                  <button
                    type="button"
                    disabled={isBatchRunning}
                    onClick={() => void handleChangeBatchMode('autonomous')}
                    className={`rounded-md px-2.5 py-1 font-medium transition disabled:opacity-50 ${selectedApprovalMode === 'autonomous'
                      ? 'bg-teal-500/25 text-teal-200'
                      : 'text-slate-400 hover:text-slate-200'
                      }`}
                  >
                    Modo Autônomo (QC Visual IA)
                  </button>
                </div>
              </div>

              {referenceBatch ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${BATCH_STATUS_META[referenceBatch.status].cls}`}
                  >
                    {BATCH_STATUS_META[referenceBatch.status].label}
                  </span>

                  {referenceBatch.status === 'running' ? (
                    <button
                      type="button"
                      disabled={batchBusy}
                      onClick={() => void handlePauseReferenceBatch()}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      <Pause className="h-3 w-3" />
                      Pausar
                    </button>
                  ) : null}

                  {referenceBatch.status === 'paused' ||
                    referenceBatch.status === 'waiting_human_approval' ||
                    referenceBatch.status === 'failed' ||
                    referenceBatch.status === 'budget_exhausted' ? (
                    <button
                      type="button"
                      disabled={batchBusy || selectedModelUnavailable}
                      onClick={() => void handleResumeReferenceBatch()}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      Retomar
                    </button>
                  ) : null}

                  {referenceBatch.status === 'running' ||
                    referenceBatch.status === 'paused' ||
                    referenceBatch.status === 'waiting_human_approval' ? (
                    <button
                      type="button"
                      disabled={batchBusy}
                      onClick={() => void handleCancelReferenceBatch()}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <Ban className="h-3 w-3" />
                      Cancelar
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="text-[11px] text-slate-400">
              {selectedApprovalMode === 'autonomous'
                ? 'No Modo Autônomo, o Agente de QC Visual Multimodal inspeciona cada imagem (identidade, tatuagens, figurino, instrumentos, microfone, cenário e 4 perspectivas), aprova automaticamente para desbloquear dependentes ou corrige o prompt antes de retentar.'
                : 'No Modo Guiado, o Atlas gera todas as referências com dependências já aprovadas em ordem topológica e solicita sua aprovação humana antes de liberar as próximas camadas derivadas.'}
            </div>

            {/* Progresso Geral & Métricas do Lote */}
            {(() => {
              const total = referenceBatch?.totalTargets ?? generatableNodes.length
              const completed =
                referenceBatch?.completedCount ??
                generatableNodes.filter((n) => Boolean(n.currentLocalPath)).length
              const approved = referenceBatch?.approvedCount ?? approvedGeneratableNodes.length
              const rejected = referenceBatch?.rejectedCount ?? rejectedGeneratableNodes.length
              const pending =
                referenceBatch?.pendingCount ??
                Math.max(0, total - completed - rejected)
              const progressPct = total > 0 ? Math.round((completed / total) * 100) : 0
              const currentRefNode = referenceBatch?.currentRefId
                ? graph?.nodes[referenceBatch.currentRefId] ?? null
                : null
              const rejectedBatchItems = referenceBatch
                ? Object.values(referenceBatch.items).filter(
                  (it) =>
                    it.lastQcRejectionReasons.length > 0 &&
                    (it.status === 'rejected' || it.status === 'pending' || it.status === 'failed'),
                )
                : []

              return (
                <div className="space-y-2.5 border-t border-white/10 pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 text-slate-200">
                      {isBatchRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" /> : null}
                      {referenceBatch?.currentPhase ? (
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${BATCH_LIVE_PHASE_META[referenceBatch.currentPhase].cls}`}
                        >
                          {BATCH_LIVE_PHASE_META[referenceBatch.currentPhase].label}
                        </span>
                      ) : null}
                      <span className="font-medium">
                        {referenceBatch?.currentStageLabel ||
                          `Progresso geral: ${approved}/${total} aprovadas · ${completed}/${total} geradas (pronto para geração em lote)`}
                      </span>
                    </div>
                    <span className="font-mono text-emerald-300">{progressPct}%</span>
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                      style={{ width: `${Math.max(progressPct > 0 ? 4 : 0, Math.min(100, progressPct))}%` }}
                    />
                  </div>

                  {currentRefNode || referenceBatch?.nextRefLabel ? (
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                      {currentRefNode ? (
                        <div className="rounded-lg border border-emerald-500/25 bg-emerald-950/30 px-3 py-1.5 text-[11px] text-emerald-100">
                          <span className="font-semibold text-emerald-300">Em execução agora:</span>{' '}
                          {currentRefNode.label}{' '}
                          <span className="font-mono text-emerald-200/80">({currentRefNode.refId})</span>
                        </div>
                      ) : null}
                      {referenceBatch?.nextRefLabel && isBatchRunning ? (
                        <div className="rounded-lg border border-sky-500/25 bg-sky-950/25 px-3 py-1.5 text-[11px] text-sky-100">
                          <span className="font-semibold text-sky-300">Próxima referência na fila:</span>{' '}
                          {referenceBatch.nextRefLabel}{' '}
                          {referenceBatch.nextRefId ? (
                            <span className="font-mono text-sky-200/80">({referenceBatch.nextRefId})</span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {referenceBatch?.recentActivity && referenceBatch.recentActivity.length > 0 ? (
                    <div className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-[10px] text-slate-300">
                      <div className="mb-1 font-semibold text-slate-400">
                        Linha do tempo automática (sem clique humano no Modo Autônomo):
                      </div>
                      <ul className="space-y-0.5">
                        {referenceBatch.recentActivity.slice(0, 3).map((ev, idx) => (
                          <li key={`${ev.atIso}-${idx}`} className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-slate-500">
                              {new Date(ev.atIso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                            </span>
                            <span className="font-semibold text-slate-200">{ev.label}:</span>
                            <span className="text-slate-300">{ev.message}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                    <div className="rounded-lg border border-white/5 bg-black/35 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-400">Concluídas</div>
                      <div className="font-semibold tabular-nums text-white">
                        {completed} / {total}
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/5 bg-black/35 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-400">Aprovadas</div>
                      <div className="font-semibold tabular-nums text-emerald-300">{approved}</div>
                    </div>
                    <div className="rounded-lg border border-white/5 bg-black/35 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-400">Rejeitadas</div>
                      <div className="font-semibold tabular-nums text-rose-300">{rejected}</div>
                    </div>
                    <div className="rounded-lg border border-white/5 bg-black/35 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-400">Pendentes</div>
                      <div className="font-semibold tabular-nums text-amber-300">{pending}</div>
                    </div>
                    <div className="rounded-lg border border-white/5 bg-black/35 px-2.5 py-1.5">
                      <div className="flex items-center gap-1 text-[10px] text-slate-400">
                        <Clock className="h-3 w-3" /> Tempo decorrido
                      </div>
                      <div className="font-semibold tabular-nums text-slate-100">
                        <ReferenceBatchElapsedLabel
                          elapsedMs={referenceBatch?.elapsedMs ?? 0}
                          lastResumedAt={isBatchRunning ? referenceBatch?.lastResumedAt : null}
                        />
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/5 bg-black/35 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-400">Créditos consumidos</div>
                      <div className="font-semibold tabular-nums text-amber-300">
                        {consumption?.flowCreditsConsumed ?? referenceBatch?.creditsUsedInBatch ?? 0} cr.
                      </div>
                    </div>
                  </div>

                  {referenceBatch?.errorMessage ? (
                    <div className="rounded-lg border border-rose-500/35 bg-rose-950/40 px-3 py-2 text-[11px] text-rose-100">
                      {referenceBatch.errorMessage}
                    </div>
                  ) : null}

                  {rejectedBatchItems.length > 0 ? (
                    <div className="space-y-1.5 rounded-lg border border-rose-500/30 bg-rose-950/30 p-3 text-[11px]">
                      <div className="font-semibold text-rose-200">
                        Motivos de reprovação pelo Agente de Qualidade Visual ({rejectedBatchItems.length})
                      </div>
                      {rejectedBatchItems.map((it) => (
                        <div key={it.refId} className="rounded-md border border-rose-500/20 bg-black/30 px-2.5 py-1.5">
                          <div className="font-medium text-rose-100">
                            {it.label} ({it.refId})
                            {it.promptRevisedCount > 0 ? (
                              <span className="ml-2 text-[10px] text-amber-300">
                                · Prompt ajustado {it.promptRevisedCount}x
                              </span>
                            ) : null}
                          </div>
                          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[10px] text-rose-200/90">
                            {it.lastQcRejectionReasons.map((r, i) => (
                              <li key={i}>{r}</li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            })()}
          </div>
        ) : null}

        {/* Painel em Tempo Real da Conta Google Flow (Saldo, Benefícios, Modalidades Gratuitas/Pagas) */}
        <FlowAccountCapabilitiesPanel
          capabilities={accountCaps}
          loading={loadingFlowModels}
          refreshingInBackground={refreshingFlowBg}
          onRefresh={() => void handleRefreshFlowModels()}
          compact
          forecastLabel={forecastDisplayLabel}
          forecastStatus={forecastDisplayStatus}
          effectiveConsumedCredits={
            consumption?.flowCreditsConsumed ??
            snapshot.generationCounters?.totalConfirmedCreditsAcrossRun ??
            referenceBatch?.creditsUsedInBatch ??
            0
          }
        />

        {/* Painel de Custos Previstos & Autorização de Orçamento */}
        {nodes.length > 0 ? (
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/10 bg-black/30 p-3.5 text-xs md:grid-cols-5">
            <div>
              <div className="text-[10px] text-slate-400">Raízes Oficiais</div>
              <div className="mt-0.5 text-sm font-semibold text-sky-300">
                {permanentNodes.length} (0 créd.)
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Quantidade Planejada</div>
              <div className="mt-0.5 text-sm font-semibold text-white">
                {generatableNodes.length} imgs ({pendingGeneratableNodes.length} pendentes)
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-1 text-[10px] text-slate-400">
                <span>Modelo de Imagem (Flow)</span>
                <button
                  type="button"
                  disabled={loadingFlowModels}
                  onClick={() => void handleRefreshFlowModels()}
                  title="Atualizar modelos reais disponíveis na conta Google Flow via FlowPilot (somente leitura)"
                  className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[9px] font-medium normal-case text-slate-300 hover:bg-white/10 disabled:opacity-40"
                >
                  <RefreshCw className={`h-2.5 w-2.5 ${loadingFlowModels ? 'animate-spin' : ''}`} />
                  {flowModelsState?.discoveredLive ? 'FlowPilot' : 'Sondar'}
                </button>
              </div>
              <div className="mt-1 flex items-center gap-1.5">
                <select
                  data-testid="references-image-model-select"
                  value={plannedModel}
                  disabled={isBatchRunning || activeRefJobs.length > 0 || savingImageModel}
                  onChange={(e) => void handleChangeImageModel(e.target.value)}
                  title={
                    isBatchRunning || activeRefJobs.length > 0
                      ? 'Bloqueado enquanto há lote ou geração em andamento (não altera modelo no meio de um lote)'
                      : 'Alterar o modelo de imagem das referências pendentes e frames iniciais desta produção'
                  }
                  className="w-full min-w-0 rounded-lg border border-white/15 bg-black/60 px-2 py-1 text-xs font-semibold text-white outline-none focus:border-emerald-500 disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {flowImageModelsCatalog.map((m) => (
                    <option
                      key={m.id}
                      value={m.id}
                      disabled={Boolean(flowModelsState?.discoveredLive && !m.availableInFlow)}
                    >
                      {m.label} (
                      {m.pricingStatus === 'confirmed_free'
                        ? '0 cr. · gratuito'
                        : m.pricingStatus === 'confirmed_paid' && m.estimatedCredits != null
                          ? `${m.estimatedCredits} cr.`
                          : 'custo desconhecido'}
                      )
                      {flowModelsState?.discoveredLive && !m.availableInFlow ? ' [Indisponível]' : ''}
                    </option>
                  ))}
                </select>
                {isBatchRunning || activeRefJobs.length > 0 ? (
                  <span title="Modelo bloqueado durante lote/geração em andamento" className="inline-flex shrink-0">
                    <Lock className="h-3.5 w-3.5 text-amber-300" />
                  </span>
                ) : null}
              </div>
              <div className="mt-0.5 truncate text-[10px] text-slate-400">
                {isBatchRunning || activeRefJobs.length > 0
                  ? 'Travado durante lote ativo'
                  : unitCreditInfo.pricingStatus === 'confirmed_free'
                    ? '0 créd./img (gratuito confirmado)'
                    : unitCreditInfo.pricingStatus === 'confirmed_paid' && unitCreditInfo.creditsPerImage != null
                      ? `Cotação FlowPilot: ${unitCreditInfo.creditsPerImage} créd./img`
                      : 'Custo desconhecido (verificar FlowPilot)'}
              </div>
            </div>
            <div data-testid="references-cost-forecast-card">
              <div className="text-[10px] text-slate-400">Custo Previsto (Flow)</div>
              <div
                className={`mt-0.5 flex items-center gap-1 text-sm font-semibold ${forecastDisplayStatus === 'unknown'
                  ? 'text-rose-300'
                  : forecastDisplayStatus === 'confirmed_free'
                    ? 'text-emerald-300'
                    : 'text-amber-300'
                  }`}
              >
                <Coins className="h-3.5 w-3.5 shrink-0" />
                {referencesAllCompleted
                  ? '0 créd. (concluído)'
                  : estimatedPendingCredits == null
                    ? 'Desconhecido'
                    : estimatedPendingCredits === 0
                      ? '0 créd. (gratuito)'
                      : `${estimatedPendingCredits} créd.`}
              </div>
              {pendingGeneratableNodes.length > 0 ? (
                <div className="text-[10px] text-slate-400">
                  Pendentes ({pendingGeneratableNodes.length}):{' '}
                  {estimatedPendingCredits == null
                    ? 'não verificado'
                    : `${estimatedPendingCredits} créd.`}
                </div>
              ) : (
                <div className="text-[10px] text-emerald-300/80">
                  Todas as referências concluídas
                </div>
              )}
            </div>
            <div className="flex flex-col justify-center">
              <div className="text-[10px] text-slate-400">Consumo Efetivo</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                {consumption?.imagesGeneratedCount ??
                  snapshot.generationCounters?.totalCommittedImageGenerations ??
                  0}{' '}
                img(s) · {consumption?.flowCreditsConsumed ?? 0} cr.
              </div>
              <div className="text-[10px] text-slate-400">
                Regenerações: +{consumption?.regenerationsCount ?? snapshot.generationCounters?.totalRegenerationsCount ?? 0}
                {consumption && consumption.runpodUsdConsumed > 0
                  ? ` · RunPod $${consumption.runpodUsdConsumed.toFixed(2)}`
                  : ''}
              </div>
            </div>
          </div>
        ) : null}

        {/* Resumo Reconciliado de Gerações & Histórico Financeiro (Etapa 5) */}
        {snapshot.generationCounters && nodes.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/25 px-3.5 py-2 text-[11px] text-slate-300">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${snapshot.generationCounters.reconciled
                  ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                  : 'border-amber-500/35 bg-amber-500/15 text-amber-200'
                  }`}
              >
                {snapshot.generationCounters.reconciled ? 'Contadores reconciliados' : 'Verificando contadores'}
              </span>
              <span>{snapshot.generationCounters.summaryText}</span>
            </div>
            {snapshot.storyboardPlanning?.active ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                <Loader2 className="h-3 w-3 animate-spin" />
                Planejando storyboard automaticamente ({snapshot.storyboardPlanning.progressPercent}%)
              </span>
            ) : snapshot.storyboardScenes.length > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                <CheckCircle2 className="h-3 w-3" />
                Storyboard pronto ({snapshot.storyboardScenes.length} cenas na aba Cenas, Prompts & Jobs)
              </span>
            ) : null}
          </div>
        ) : null}

        {selectedModelUnavailable ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-950/45 px-4 py-2.5 text-xs text-rose-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div>
              <div className="font-semibold text-rose-200">
                Modelo selecionado indisponível nesta conta Google Flow: "{plannedModel}"
              </div>
              <div className="mt-0.5 text-[11px] text-rose-100/90">
                O Atlas não substituirá o modelo automaticamente. Selecione um modelo disponível via FlowPilot (
                {flowImageModelsCatalog
                  .filter((m) => m.availableInFlow)
                  .map((m) => m.id)
                  .join(', ') || 'nenhum reportado'}
                ) antes de iniciar a geração.
              </div>
            </div>
          </div>
        ) : costForecast.hasUnknownCost && pendingGeneratableNodes.length > 0 ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-950/35 px-4 py-2.5 text-xs text-amber-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <div className="font-semibold text-amber-200">
                Custo real ainda não verificado no FlowPilot (custo desconhecido ≠ 0 créditos)
              </div>
              <div className="mt-0.5 text-[11px] text-amber-100/90">
                Conecte o FlowPilot e clique em <strong>Atualizar conta</strong> para confirmar o custo real de "{plannedModel}" nesta conta. A execução permanece bloqueada até a verificação do custo real.
              </div>
            </div>
          </div>
        ) : null}

      </div>

      {/* Grade de Nós em Ordem Topológica */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {nodes.map((node) => {
          const batchItem = referenceBatch?.items[node.refId] ?? null
          const isAutonomousMode =
            (referenceBatch?.status === 'running' ? referenceBatch.approvalMode : selectedApprovalMode) === 'autonomous'
          const badge = nodeStatusBadge(node, {
            batchItem,
            isAutonomousMode,
            isBatchRunning,
          })
          const isPerm = isPermanentNode(node)
          const isAiApprovedLocked = Boolean(
            node.status === 'approved' && node.autoApprovedByVisualQc && !node.visuallyApprovedByHuman,
          )
          const isLockedForProduction = isReferenceLockedForProduction(node)
          const isNodeQcReviewing = batchItem?.status === 'qc_reviewing'
          const prevVersion =
            node.versionHistory.length >= 2
              ? node.versionHistory[node.versionHistory.length - 2]
              : null
          const canCompareWithPermanent =
            !isPerm &&
            Boolean(permanentSingerPath) &&
            node.upstreamRefIds.some((id) => graph?.nodes[id]?.nodeKind === 'permanent_singer_identity')

          const missingUpstreams = node.upstreamRefIds.filter((uid) => {
            const parent = graph?.nodes[uid]
            return !parent || !parent.currentLocalPath
          })
          const roleLabel =
            (node.roleCategory && ROLE_CATEGORY_LABELS[node.roleCategory]) ||
            (isPerm ? 'Identidade Oficial' : node.nodeKind)
          const promptExpanded = Boolean(expandedPromptIds[node.refId])
          const isEditingPrompt = editingPromptId === node.refId
          const nodeJob = latestJobByRefId.get(node.refId) ?? null
          const isNodeGenerating = Boolean(
            batchItem?.status === 'generating' || (nodeJob && ACTIVE_JOB_STATUSES.has(nodeJob.status)),
          )
          const isNodeJobFailed = Boolean(nodeJob && nodeJob.status === 'failed' && !node.currentLocalPath)

          return (
            <div
              key={node.refId}
              className="flex min-w-0 flex-col justify-between rounded-2xl border border-white/10 bg-[#0b1216] p-4"
            >
              <div className="min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="rounded bg-white/10 px-1.5 py-0.5 font-medium text-emerald-300">
                        {roleLabel}
                      </span>
                      <span className="font-mono text-slate-400">
                        {node.refId} {node.bracketTag ? `· ${node.bracketTag}` : ''}
                      </span>
                    </div>
                    <h3 className="mt-1 break-words text-sm font-semibold text-white">{node.label}</h3>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                    {badge.label}
                  </span>
                </div>

                <div className="mt-3">
                  <LocalImageThumb
                    filePath={node.currentLocalPath}
                    alt={node.label}
                    emptyLabel={
                      isPerm
                        ? 'Arquivo oficial não encontrado'
                        : 'Aguardando autorização e geração no Google Flow'
                    }
                    className="h-56 w-full cursor-zoom-in rounded-xl border border-white/10 bg-black/75 object-contain"
                    onClick={
                      node.currentLocalPath
                        ? () =>
                          setCompareModal({
                            open: true,
                            title: `${node.label} (v${node.currentVersion})`,
                            primaryPath: node.currentLocalPath,
                            primaryLabel: `${node.label} · v${node.currentVersion}`,
                            secondaryPath:
                              prevVersion?.localPath ?? (canCompareWithPermanent ? permanentSingerPath : null),
                            secondaryLabel: prevVersion
                              ? `Versão anterior · v${prevVersion.version}`
                              : canCompareWithPermanent
                                ? 'Identidade permanente base'
                                : undefined,
                          })
                        : undefined
                    }
                  />
                </div>

                {isNodeQcReviewing ? (
                  <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-indigo-400/35 bg-indigo-950/40 p-2.5 text-[11px] text-indigo-100">
                    <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-indigo-300" />
                    <div>
                      <strong>IA avaliando qualidade visual multimodal...</strong>
                      <span className="block text-[10px] text-indigo-200/80">
                        Nenhuma ação humana necessária — se aprovada, será travada automaticamente e o lote iniciará a próxima referência.
                      </span>
                    </div>
                  </div>
                ) : isNodeGenerating && nodeJob ? (
                  <div className="mt-2.5 space-y-1.5 rounded-xl border border-emerald-500/35 bg-emerald-950/35 p-2.5 text-[11px] text-emerald-100">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-200">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {nodeJob.stageLabel || 'Executando no Google Flow...'}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-emerald-300">
                        {nodeJob.progressPercent}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                        style={{ width: `${Math.max(4, Math.min(100, nodeJob.progressPercent))}%` }}
                      />
                    </div>
                    {nodeJob.providerJobId ? (
                      <div className="font-mono text-[10px] text-emerald-300/80">
                        FlowPilot Job: {nodeJob.providerJobId}
                      </div>
                    ) : null}
                  </div>
                ) : isNodeJobFailed && nodeJob ? (
                  <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-950/45 p-2.5 text-[11px] text-rose-100">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                    <div className="min-w-0 break-words">
                      <strong className="text-rose-200">
                        Falha na última tentativa{nodeJob.errorCode ? ` (${nodeJob.errorCode})` : ''}
                      </strong>
                      <div className="mt-0.5 text-[10px] text-rose-200/90">
                        {nodeJob.errorMessage || nodeJob.stageLabel}
                      </div>
                    </div>
                  </div>
                ) : null}

                {node.latestVisualQc ? (
                  <div
                    className={`mt-2.5 rounded-xl border p-2.5 text-[11px] ${node.latestVisualQc.decision === 'approved'
                      ? 'border-teal-500/35 bg-teal-950/35 text-teal-100'
                      : 'border-rose-500/35 bg-rose-950/45 text-rose-100'
                      }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">
                        QC Visual IA:{' '}
                        {node.latestVisualQc.decision === 'approved' ? 'Aprovada' : 'Reprovada'} (
                        {node.latestVisualQc.overallScore}/100)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedQcIds((prev) => ({ ...prev, [node.refId]: !prev[node.refId] }))
                        }
                        className="text-[10px] underline opacity-85 hover:opacity-100"
                      >
                        {expandedQcIds[node.refId] ? 'Ocultar critérios' : 'Ver critérios'}
                      </button>
                    </div>
                    <p className="mt-1 text-[10px] leading-relaxed opacity-90">{node.latestVisualQc.summary}</p>
                    {node.latestVisualQc.rejectionReasons.length > 0 ? (
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[10px] text-rose-200">
                        {node.latestVisualQc.rejectionReasons.map((reason, idx) => (
                          <li key={idx}>{reason}</li>
                        ))}
                      </ul>
                    ) : null}
                    {expandedQcIds[node.refId] && node.latestVisualQc.checkedCriteria.length > 0 ? (
                      <div className="mt-2 space-y-1 border-t border-white/10 pt-1.5 text-[10px]">
                        {node.latestVisualQc.checkedCriteria
                          .filter((c) => c.applicable)
                          .map((c, idx) => (
                            <div key={idx} className="flex items-start gap-1.5">
                              <span className={c.passed ? 'text-emerald-300' : 'text-rose-300'}>
                                {c.passed ? '✓' : '✗'}
                              </span>
                              <span>
                                <strong className="opacity-90">{c.category}:</strong> {c.notes}
                              </span>
                            </div>
                          ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {node.pilotQcAcceptance ? (
                  <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <div>
                      <strong>QC Experimental Piloto ({node.pilotQcAcceptance.mode})</strong> — v
                      {node.pilotQcAcceptance.verifiedVersion} ({node.pilotQcAcceptance.criticalDefectsCount} defeitos
                      críticos).
                      <span className="block text-[10px] text-amber-300/80">
                        Aprovação visual humana definitiva permanece pendente (visuallyApprovedByHuman: false).
                      </span>
                    </div>
                  </div>
                ) : null}

                {/* Metadados, Modelo Utilizado, Dependências & Custo Previsto */}
                <div className="mt-3 space-y-1.5 text-[11px] text-slate-400">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                      Versão: <strong className="text-slate-200">v{node.currentVersion}</strong>
                    </span>
                    {!isPerm ? (() => {
                      const latestVer = node.versionHistory[node.versionHistory.length - 1]
                      const recordedModelUsed = latestVer?.modelUsed || node.lastModelUsed || null
                      const effectiveCardCredits =
                        node.currentLocalPath && typeof latestVer?.creditsUsed === 'number'
                          ? latestVer.creditsUsed
                          : unitCreditInfo.creditsPerImage
                      return (
                        <>
                          <span>·</span>
                          <span
                            className={
                              effectiveCardCredits === 0
                                ? 'text-emerald-300'
                                : effectiveCardCredits == null
                                  ? 'text-rose-300'
                                  : 'text-amber-300'
                            }
                          >
                            {node.currentLocalPath && typeof latestVer?.creditsUsed === 'number'
                              ? `Custo real: ${effectiveCardCredits} créd.`
                              : effectiveCardCredits === 0
                                ? '0 créd. (gratuito)'
                                : effectiveCardCredits != null
                                  ? `${effectiveCardCredits} créd.`
                                  : 'Custo desconhecido'}
                          </span>
                          {node.aspectRatio ? (
                            <>
                              <span>·</span>
                              <span>{node.aspectRatio}</span>
                            </>
                          ) : null}
                          {recordedModelUsed ? (
                            <>
                              <span>·</span>
                              <span
                                data-testid={`ref-model-used-${node.refId}`}
                                className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-200"
                              >
                                Modelo usado: {recordedModelUsed}
                              </span>
                            </>
                          ) : (
                            <>
                              <span>·</span>
                              <span className="text-slate-300">
                                Previsto: {node.plannedModel || plannedModel}
                              </span>
                            </>
                          )}
                        </>
                      )
                    })() : (
                      <>
                        <span>·</span>
                        <span className="text-sky-300">0 créd. (arquivo oficial)</span>
                      </>
                    )}
                  </div>

                  {node.upstreamRefIds.length > 0 ? (
                    <div className="break-words">
                      <strong className="text-slate-300">Depende de:</strong>{' '}
                      {node.upstreamRefIds.map((uid, idx) => {
                        const parentReady = Boolean(graph?.nodes[uid]?.currentLocalPath)
                        return (
                          <span key={uid}>
                            {idx > 0 ? ', ' : ''}
                            <span className={parentReady ? 'text-emerald-300' : 'text-amber-300'}>
                              {uid}
                            </span>
                          </span>
                        )
                      })}
                    </div>
                  ) : !isPerm ? (
                    <div className="text-emerald-300/90">Raiz independente (pronta para geração após orçamento)</div>
                  ) : null}

                  {node.dependentRefIds.length > 0 ? (
                    <div className="break-words text-slate-500">
                      <strong className="text-slate-400">Desbloqueia:</strong> {node.dependentRefIds.join(', ')}
                    </div>
                  ) : null}

                  {/* Hierarquia de Ingredientes Google Flow (Previstos & Auditoria Efetivamente Enviada) */}
                  {!isPerm && graph ? (() => {
                    const rawUps = node.upstreamRefIds
                      .map((uid) => graph.nodes[uid])
                      .filter((p): p is VisualReferenceDependencyNode => Boolean(p?.currentLocalPath))
                      .map((p) => ({
                        sourceRefId: p.refId,
                        sourceNodeKind: p.nodeKind,
                        localPath: p.currentLocalPath!,
                        sha256: p.currentSha256 ?? '',
                        version: p.currentVersion,
                        uploadRightsConsented: true,
                      }))
                    const plannedFlow = selectFlowIngredientsWithHierarchy({
                      targetKind: 'reference_image',
                      targetRefId: node.refId,
                      targetNodeKind: node.nodeKind,
                      graph,
                      artistProfile: snapshot.artistProfile ?? null,
                      rawUpstreamSources: rawUps,
                      fileExistsFn: () => true,
                    })
                    const lastAudit = latestAuditByRefId.get(node.refId) ?? null
                    if (plannedFlow.selected.length === 0 && !lastAudit) return null
                    return (
                      <div className="mt-1.5 space-y-1.5 rounded-lg border border-sky-500/20 bg-sky-950/20 p-2 text-[10px]">
                        {plannedFlow.selected.length > 0 ? (
                          <div>
                            <div className="font-semibold text-sky-200">
                              Ingredientes Google Flow ({plannedFlow.selected.length}):
                            </div>
                            <ul className="mt-1 space-y-0.5 text-slate-300">
                              {plannedFlow.selected.slice(0, 6).map((ing, idx) => (
                                <li key={`${ing.refId}-${idx}`} className="flex flex-wrap items-center gap-1">
                                  <span
                                    className={`rounded px-1 py-0.5 text-[9px] font-medium ${ing.origin === 'user_official'
                                      ? 'bg-sky-500/20 text-sky-200'
                                      : 'bg-emerald-500/15 text-emerald-200'
                                      }`}
                                  >
                                    {INGREDIENT_TYPE_LABELS[ing.ingredientType] ?? ing.ingredientType}
                                  </span>
                                  <span className="truncate font-mono text-[10px] text-slate-200" title={ing.localPath}>
                                    {ing.fileName}
                                  </span>
                                </li>
                              ))}
                              {plannedFlow.selected.length > 6 ? (
                                <li className="text-slate-400">
                                  +{plannedFlow.selected.length - 6} ingrediente(s) adicional(is)
                                </li>
                              ) : null}
                            </ul>
                          </div>
                        ) : null}
                        {lastAudit && lastAudit.referencesSent.length > 0 ? (
                          <div className="border-t border-white/10 pt-1 text-slate-400">
                            <span className="font-semibold text-emerald-300">
                              Auditoria último envio ({lastAudit.referencesSent.length}):
                            </span>{' '}
                            {lastAudit.referencesSent
                              .map((r) => {
                                const fn = r.fileName || r.originalPath.split(/[\\/]/).pop() || r.refId
                                const tLabel = r.ingredientType
                                  ? INGREDIENT_TYPE_LABELS[r.ingredientType] ?? r.ingredientType
                                  : r.sourceRole
                                return `${fn} [${tLabel} · ${r.origin === 'user_official' ? 'Oficial' : 'Produção'} · #${r.originalSha256.slice(0, 8)}]`
                              })
                              .join(' ; ')}
                          </div>
                        ) : null}
                      </div>
                    )
                  })() : null}

                  {node.plannedPromptPtSummary ? (
                    <p className="rounded-lg border border-white/5 bg-black/25 p-2 text-[11px] leading-relaxed text-slate-300">
                      {node.plannedPromptPtSummary}
                    </p>
                  ) : null}

                  {node.continuityRules && node.continuityRules.length > 0 ? (
                    <ul className="list-disc space-y-0.5 pl-4 text-[10px] text-slate-400">
                      {node.continuityRules.slice(0, 3).map((r, idx) => (
                        <li key={idx}>{r}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>

                {/* Prompt Profissional Preparado (visualização e edição) */}
                {!isPerm ? (
                  <div className="mt-3 rounded-xl border border-white/10 bg-black/35 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedPromptIds((prev) => ({ ...prev, [node.refId]: !prev[node.refId] }))
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300 hover:text-emerald-200"
                      >
                        {promptExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                        {node.plannedPrompt ? 'Prompt preparado (Google Flow)' : 'Sem prompt preparado'}
                      </button>
                      {!isEditingPrompt ? (
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedPromptIds((prev) => ({ ...prev, [node.refId]: true }))
                            setEditingPromptId(node.refId)
                            setPromptDraft(node.plannedPrompt || '')
                          }}
                          className="inline-flex items-center gap-1 rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/10"
                        >
                          <Pencil className="h-2.5 w-2.5" />
                          Editar
                        </button>
                      ) : null}
                    </div>

                    {isEditingPrompt ? (
                      <div className="mt-2 space-y-2">
                        <textarea
                          rows={5}
                          value={promptDraft}
                          onChange={(e) => setPromptDraft(e.target.value)}
                          className="w-full rounded-lg border border-emerald-500/40 bg-black p-2 text-[11px] leading-relaxed text-white"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingPromptId(null)}
                            className="rounded border border-white/10 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/5"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={busyId === node.refId}
                            onClick={() => void handleSaveNodePrompt(node.refId)}
                            className="inline-flex items-center gap-1 rounded bg-emerald-500 px-2.5 py-1 text-[10px] font-semibold text-slate-950"
                          >
                            <Save className="h-3 w-3" />
                            Salvar prompt
                          </button>
                        </div>
                      </div>
                    ) : promptExpanded && node.plannedPrompt ? (
                      <p className="mt-2 break-words font-mono text-[10px] leading-relaxed text-slate-300">
                        {node.plannedPrompt}
                      </p>
                    ) : node.plannedPrompt ? (
                      <p className="mt-1 line-clamp-2 break-words font-mono text-[10px] text-slate-400">
                        {node.plannedPrompt}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Ações do nó */}
              <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3">
                {node.currentLocalPath ? (() => {
                  const latestModel =
                    node.versionHistory[node.versionHistory.length - 1]?.modelUsed ||
                    node.lastModelUsed ||
                    null
                  return (
                    <button
                      type="button"
                      onClick={() =>
                        setCompareModal({
                          open: true,
                          title: `${node.label} (v${node.currentVersion}${latestModel ? ` · ${latestModel}` : ''})`,
                          primaryPath: node.currentLocalPath,
                          primaryLabel: `${node.label} · v${node.currentVersion}${latestModel ? ` · Modelo: ${latestModel}` : ''}`,
                          secondaryPath: null,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
                    >
                      <Eye className="h-3 w-3" />
                      Ver inteira
                    </button>
                  )
                })() : null}

                {node.currentLocalPath && (prevVersion || canCompareWithPermanent) ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCompareModal({
                        open: true,
                        title: `Comparação · ${node.label}`,
                        primaryPath: node.currentLocalPath,
                        primaryLabel: `${node.label} · v${node.currentVersion}`,
                        secondaryPath: prevVersion?.localPath ?? permanentSingerPath,
                        secondaryLabel: prevVersion ? `v${prevVersion.version}` : 'Identidade permanente',
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
                  >
                    <Columns2 className="h-3 w-3" />
                    Comparar
                  </button>
                ) : null}

                {!isPerm ? (
                  <>
                    {isNodeQcReviewing ? (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/35 bg-indigo-500/15 px-2.5 py-1.5 text-[11px] font-medium text-indigo-200">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        IA avaliando qualidade...
                      </span>
                    ) : isAiApprovedLocked ? (
                      <>
                        <span className="inline-flex items-center gap-1 rounded-lg border border-teal-500/35 bg-teal-500/15 px-2 py-1.5 text-[11px] font-medium text-teal-200">
                          <Lock className="h-3 w-3" />
                          Travada pela IA
                        </span>
                        <button
                          type="button"
                          disabled={busyId === node.refId}
                          onClick={() => void handleApproveAndLock(node)}
                          title="Opcional: confirmar manualmente com assinatura humana (não é necessário para avançar no Modo Autônomo)"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2 py-1.5 text-[10px] text-emerald-300/90 hover:bg-emerald-500/15 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Confirmar (humano)
                        </button>
                      </>
                    ) : node.currentLocalPath &&
                      !(node.visuallyApprovedByHuman && node.lockedByHuman) &&
                      !(isAutonomousMode && isBatchRunning && isNodeGenerating) ? (
                      <button
                        type="button"
                        disabled={busyId === node.refId}
                        onClick={() => void handleApproveAndLock(node)}
                        title={
                          isAutonomousMode
                            ? 'Opcional no Modo Autônomo: você pode intervir manualmente ou deixar o agente de QC aprovar automaticamente'
                            : 'Aprovar visualmente e travar esta versão para liberar dependências'
                        }
                        className={
                          isAutonomousMode && isBatchRunning
                            ? 'inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50'
                            : 'inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50'
                        }
                      >
                        <Lock className="h-3 w-3" />
                        {node.status === 'revision_required' || node.status === 'rejected'
                          ? inspectReferenceCriticalDefects(node.latestVisualQc).hasCriticalDefects
                            ? 'Decisão humana'
                            : 'Aprovar c/ ressalvas'
                          : isAutonomousMode && isBatchRunning
                            ? 'Aprovar manual (opcional)'
                            : 'Aprovar e travar'}
                      </button>
                    ) : null}

                    {node.currentLocalPath && !node.lockedByHuman && !isNodeQcReviewing ? (
                      <button
                        type="button"
                        disabled={busyId === node.refId}
                        onClick={() => void handleReject(node)}
                        title={
                          isAiApprovedLocked
                            ? 'Intervenção manual opcional: destravar e rejeitar esta imagem aprovada pela IA para regerar'
                            : 'Rejeitar imagem e solicitar revisão'
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        <XCircle className="h-3 w-3" />
                        {isAiApprovedLocked ? 'Rejeitar / Revisar' : 'Rejeitar'}
                      </button>
                    ) : null}

                    <button
                      type="button"
                      disabled={busyId === node.refId}
                      onClick={() => void handleImportManual(node)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
                    >
                      <Upload className="h-3 w-3" />
                      Importar
                    </button>

                    <button
                      type="button"
                      disabled={
                        busyId === node.refId ||
                        isNodeGenerating ||
                        isNodeQcReviewing ||
                        isBatchRunning ||
                        isLockedForProduction ||
                        selectedModelUnavailable ||
                        missingUpstreams.length > 0
                      }
                      onClick={() => void handleGenerate(node)}
                      title={
                        node.lockedByHuman
                          ? 'Referência aprovada e travada pelo usuário (não regenerada automaticamente)'
                          : isAiApprovedLocked
                            ? 'Referência aprovada e travada automaticamente pela IA (clique em "Rejeitar / Revisar" se desejar regerar)'
                            : isBatchRunning
                              ? 'Lote automático em execução — aguarde ou pause o lote'
                              : isNodeGenerating
                                ? `Job ${nodeJob?.jobId} em execução (${nodeJob?.progressPercent ?? 0}%)`
                                : selectedModelUnavailable
                                  ? `Modelo "${plannedModel}" indisponível nesta conta Google Flow`
                                  : missingUpstreams.length > 0
                                    ? `Gere primeiro a(s) dependência(s): ${missingUpstreams.join(', ')}`
                                    : `Gerar imagem no Google Flow usando ${plannedModel} (${unitCreditInfo.pricingStatus === 'confirmed_free'
                                      ? '0 créditos · gratuito confirmado'
                                      : unitCreditInfo.creditsPerImage != null
                                        ? `${unitCreditInfo.creditsPerImage} créditos`
                                        : 'custo a verificar no FlowPilot'
                                    })`
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
                    >
                      {isNodeGenerating ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3" />
                      )}
                      {isNodeGenerating
                        ? `Gerando (${nodeJob?.progressPercent ?? 0}%)`
                        : node.currentLocalPath
                          ? 'Regerar'
                          : 'Gerar'}
                    </button>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] text-sky-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Prancha oficial imutável
                  </span>
                )}

                {node.currentLocalPath ? (
                  <button
                    type="button"
                    onClick={() => void api.system.openPath(node.currentLocalPath!)}
                    title="Abrir arquivo local"
                    className="ml-auto rounded-lg border border-white/10 p-1.5 text-slate-400 hover:bg-white/5 hover:text-white"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
          )
        })}

        {nodes.length === 0 ? (
          <div className="col-span-full flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-white/10 p-8 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>
                {snapshot.run.approvedConceptId
                  ? 'O conceito criativo já foi aprovado, mas a Direção de Arte automática ainda não inicializou a árvore de referências.'
                  : 'Aprove um conceito criativo na aba Análise, Conceitos & Direção para inicializar automaticamente a Bíblia Visual e as referências.'}
              </span>
            </div>
            {snapshot.run.approvedConceptId ? (
              <button
                type="button"
                disabled={isArtDirectionRunning}
                onClick={() => void handleRunArtDirection(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {isArtDirectionRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                Executar Direção de Arte Automática
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <ReferenceApprovalModal
        node={approvalModalNode}
        busy={Boolean(approvalModalNode && busyId === approvalModalNode.refId)}
        onClose={() => setApprovalModalNode(null)}
        onZoom={(node) =>
          setCompareModal({
            open: true,
            title: node.label,
            primaryPath: node.currentLocalPath,
            primaryLabel: `${node.label} · v${node.currentVersion}`,
          })
        }
        onConfirm={async (payload) => {
          if (!approvalModalNode) return
          await submitApproveAndLock(approvalModalNode, payload)
        }}
      />

      <ImageZoomCompareModal
        open={compareModal.open}
        title={compareModal.title}
        primaryPath={compareModal.primaryPath}
        primaryLabel={compareModal.primaryLabel}
        secondaryPath={compareModal.secondaryPath}
        secondaryLabel={compareModal.secondaryLabel}
        onClose={() => setCompareModal((m) => ({ ...m, open: false }))}
      />
    </div>
  )
}
