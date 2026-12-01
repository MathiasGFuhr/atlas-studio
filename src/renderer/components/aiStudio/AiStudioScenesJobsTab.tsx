import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Clock,
  Cpu,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mic2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react'
import type {
  AiStudioIpcStoryboardScene,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import {
  FLOW_VIDEO_DOWNLOAD_QUALITY_META,
  type FlowVideoDownloadQuality,
} from '@shared/flowVideo'
import { formatFlowModalityCostLabel } from '@shared/aiStudio/flowAccountCapabilities'
import {
  STORYBOARD_CATEGORY_META,
  computeStoryboardProductionEstimates,
  engineForStoryboardCategory,
  formatAudioWindowLabel,
  resolveStoryboardSceneCategory,
  type StoryboardEmotionalIntensity,
  type StoryboardSceneCategory,
  type StoryboardSceneSpec,
} from '@shared/aiStudio/storyboardEngine'
import { evaluateSceneFrameLtx25Eligibility } from '@shared/aiStudio/sceneFrameQcGate'
import type { AiStudioIntervalClass } from '@shared/aiStudio/types'
import { getAtlasApi } from '../../lib/api'
import { useFlowAccountCapabilities } from '../../lib/flowAccountCapabilitiesStore'
import { LocalImageThumb, toLocalAtlasMediaUrl } from './AiStudioMediaPreview'
import { FlowAccountCapabilitiesPanel } from './FlowAccountCapabilitiesPanel'

type SceneFilterKey =
  | 'all'
  | 'VOCAL_PERFORMANCE'
  | 'INSTRUMENTAL_PERFORMANCE'
  | 'NARRATIVE_BROLL'
  | 'with_media'

function formatTimecode(sec: number): string {
  const safe = Math.max(0, Number(sec) || 0)
  const mins = Math.floor(safe / 60)
  const rem = safe - mins * 60
  return `${mins}:${rem.toFixed(1).padStart(4, '0')}`
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((v) => String(v ?? '').trim()).filter(Boolean)
}

function sceneToStoryboardSpecView(scene: AiStudioIpcStoryboardScene): StoryboardSceneSpec {
  const attrs = (scene.attributes ?? {}) as Record<string, unknown>
  const category = resolveStoryboardSceneCategory(scene)
  const videoEngine = engineForStoryboardCategory(category)
  const sceneId = String(attrs.sceneId || `S${String(scene.sceneNumber).padStart(2, '0')}`)
  const editDurationSec = Number(Math.max(0, scene.editEndSec - scene.editStartSec).toFixed(3))
  const generationDurationSec = Number(Math.max(0, scene.genEndSec - scene.genStartSec).toFixed(3))
  const rawIntensity = String(attrs.emotionalIntensity || 'building')
  const emotionalIntensity: StoryboardEmotionalIntensity =
    rawIntensity === 'intimate' ||
      rawIntensity === 'building' ||
      rawIntensity === 'peak' ||
      rawIntensity === 'reflective' ||
      rawIntensity === 'resolution'
      ? rawIntensity
      : 'building'

  return {
    sceneId,
    sceneNumber: scene.sceneNumber,
    category,
    videoEngine,
    sceneKind: scene.sceneKind,
    intervalClass: scene.intervalClass as AiStudioIntervalClass,
    requiresLipSync: scene.requiresLipSync,
    editStartSec: scene.editStartSec,
    editEndSec: scene.editEndSec,
    editDurationSec,
    genStartSec: scene.genStartSec,
    genEndSec: scene.genEndSec,
    generationDurationSec,
    syncOffsetSec: scene.syncOffsetSec,
    audioWindowLabel:
      String(attrs.audioWindowLabel || '').trim() ||
      formatAudioWindowLabel(scene.genStartSec, scene.genEndSec, scene.syncOffsetSec),
    musicalSection: String(attrs.musicalSection || '').trim() || 'Estrutura musical',
    emotionalIntensity,
    lyricExcerpt: String(attrs.lyricExcerpt || attrs.songExcerpt || '').trim(),
    participants: asStringArray(attrs.participants),
    instruments: asStringArray(attrs.instruments),
    referenceIds: asStringArray(attrs.referenceIds),
    referenceLabels: asStringArray(attrs.referenceLabels),
    spatialPosition: String(attrs.spatialPosition || '').trim(),
    framing: String(attrs.framing || '').trim(),
    cameraAngle: String(attrs.cameraAngle || '').trim(),
    focalLength: String(attrs.focalLength || '').trim(),
    cameraMotion: String(attrs.cameraMotion || '').trim(),
    bodyMotion: String(attrs.bodyMotion || attrs.observableAction || '').trim(),
    emotionalExpression: String(attrs.emotionalExpression || '').trim(),
    lighting: String(attrs.lighting || '').trim(),
    flowPrompt: scene.flowPrompt || '',
    ltxPrompt: scene.ltxPrompt || '',
    veoPrompt: scene.veoPrompt || '',
    qcCriteria: asStringArray(attrs.qcCriteria),
    editorialJustification: String(attrs.editorialJustification || '').trim(),
    editorialTransitionNote: String(attrs.editorialTransitionNote || '').trim() || undefined,
  }
}

const INTENSITY_LABELS: Record<StoryboardEmotionalIntensity, { label: string; cls: string }> = {
  intimate: { label: 'Íntimo', cls: 'border-sky-500/30 bg-sky-500/10 text-sky-200' },
  building: { label: 'Crescente', cls: 'border-amber-500/30 bg-amber-500/10 text-amber-200' },
  peak: { label: 'Clímax', cls: 'border-rose-500/35 bg-rose-500/15 text-rose-200' },
  reflective: { label: 'Reflexivo', cls: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-200' },
  resolution: { label: 'Resolução', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' },
}

export function AiStudioScenesJobsTab({
  snapshot,
  onSnapshotChange,
  onNotify,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const [filter, setFilter] = useState<SceneFilterKey>('all')
  const [editingSceneNum, setEditingSceneNum] = useState<number | null>(null)
  const [expandedSceneNums, setExpandedSceneNums] = useState<Record<number, boolean>>({})
  const [showValidationDetails, setShowValidationDetails] = useState(false)
  const [planningStoryboard, setPlanningStoryboard] = useState(false)
  const [promptDraft, setPromptDraft] = useState({ flowPrompt: '', ltxPrompt: '', veoPrompt: '' })
  const [validationResult, setValidationResult] = useState<{
    valid: boolean
    issues: Array<{ sceneNumber: number; severity: string; code: string; message: string }>
  } | null>(null)

  // Formulário de Limites de Quantidade e Orçamento Financeiro separados
  const [authMaxCredits, setAuthMaxCredits] = useState('0')
  const [authMaxImages, setAuthMaxImages] = useState('12')
  const [authMaxVeo, setAuthMaxVeo] = useState('3')
  const [authMaxComfy, setAuthMaxComfy] = useState('4')
  const [authMaxUsd, setAuthMaxUsd] = useState('3.00')
  const [authNote, setAuthNote] = useState('Autorizo geração controlada dentro dos limites de quantidade e orçamento financeiro informados.')
  const [busy, setBusy] = useState(false)
  const [savingBrollModel, setSavingBrollModel] = useState(false)

  const {
    capabilities: accountCaps,
    loading: loadingAccountCaps,
    refreshingInBackground: refreshingAccountBg,
    refresh: refreshFlowAccount,
  } = useFlowAccountCapabilities()

  async function refreshAccountCaps(forceRefresh = true) {
    await refreshFlowAccount({
      trigger: 'manual_refresh',
      forceRefresh,
      allowStaleWhileRevalidate: !forceRefresh,
    })
  }

  const activeBrollModel = snapshot.run.brollModel?.trim() || ''
  const selectedVideoModelMeta = accountCaps?.discoveredLive
    ? accountCaps.videoModels.find(
      (m) => m.id.toLowerCase() === activeBrollModel.toLowerCase(),
    ) ?? null
    : null
  const brollModelUnavailableInAccount = Boolean(
    accountCaps?.discoveredLive && activeBrollModel && !selectedVideoModelMeta,
  )

  async function handleChangeBrollModel(nextModelId: string) {
    if (!nextModelId || nextModelId === activeBrollModel) return
    setSavingBrollModel(true)
    try {
      const next = await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        brollModel: nextModelId,
      })
      onSnapshotChange(next)
      const meta = accountCaps?.videoModels.find(
        (m) => m.id.toLowerCase() === nextModelId.toLowerCase(),
      )
      onNotify(
        `Modelo de vídeo B-roll atualizado para "${nextModelId}" (${meta ? formatFlowModalityCostLabel(meta) : 'FlowPilot'}).`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingBrollModel(false)
    }
  }

  // Qualidade econômica de download dos B-rolls Veo (padrão 720p original = 0 cr. de upscale)
  const [brollDownloadQuality, setBrollDownloadQuality] = useState<FlowVideoDownloadQuality>('original')
  const [authorizePaidUpscale, setAuthorizePaidUpscale] = useState(false)
  const [allowTempRunpodPod, setAllowTempRunpodPod] = useState(false)
  const [selectedBatchScenes, setSelectedBatchScenes] = useState<number[]>([])
  const [showAllJobs, setShowAllJobs] = useState(false)
  const selectedQualityMeta = FLOW_VIDEO_DOWNLOAD_QUALITY_META[brollDownloadQuality]
  const activeLipsyncLabel =
    snapshot.run.lipsyncWorkflowPreset?.trim().toLowerCase() === 'ltx-2.3'
      ? 'LTX-2.3 Original'
      : 'LTX-2.3 HQ-A'

  const activeApproval =
    snapshot.approvals.find((a) => a.status === 'active' && a.approval.allowPaidGeneration) ??
    snapshot.approvals.find((a) => a.status === 'active') ??
    null
  const canGenerateImages = Boolean(
    activeApproval &&
    (activeApproval.approval.maxGeneratedImages ?? 1) > 0 &&
    activeApproval.approval.allowedTools.includes('flow_generate_image'),
  )
  const canGenerateBroll = Boolean(
    activeApproval &&
    (activeApproval.approval.maxVeoVideos ?? 1) > 0 &&
    activeApproval.approval.allowedTools.includes('flow_generate_broll'),
  )
  const canGenerateLipsync = Boolean(
    activeApproval &&
    (activeApproval.approval.maxComfyJobs ?? 1) > 0 &&
    activeApproval.approval.allowedTools.includes('comfy_generate_lipsync'),
  )

  const chronologicalScenes = useMemo(() => {
    return [...snapshot.storyboardScenes]
      .sort((a, b) => a.sceneNumber - b.sceneNumber || a.editStartSec - b.editStartSec)
      .map((scene) => ({
        scene,
        spec: sceneToStoryboardSpecView(scene),
      }))
  }, [snapshot.storyboardScenes])

  const categoryCounts = useMemo(() => {
    let vocal = 0
    let instrumental = 0
    let broll = 0
    let withMedia = 0
    for (const item of chronologicalScenes) {
      if (item.spec.category === 'VOCAL_PERFORMANCE') vocal += 1
      else if (item.spec.category === 'INSTRUMENTAL_PERFORMANCE') instrumental += 1
      else broll += 1
      if (snapshot.sceneAssets.some((a) => a.sceneNumber === item.scene.sceneNumber)) {
        withMedia += 1
      }
    }
    return { vocal, instrumental, broll, withMedia, total: chronologicalScenes.length }
  }, [chronologicalScenes, snapshot.sceneAssets])

  const filteredScenes = useMemo(() => {
    return chronologicalScenes.filter(({ scene, spec }) => {
      if (filter === 'VOCAL_PERFORMANCE') return spec.category === 'VOCAL_PERFORMANCE'
      if (filter === 'INSTRUMENTAL_PERFORMANCE') return spec.category === 'INSTRUMENTAL_PERFORMANCE'
      if (filter === 'NARRATIVE_BROLL') return spec.category === 'NARRATIVE_BROLL'
      if (filter === 'with_media') {
        return snapshot.sceneAssets.some((a) => a.sceneNumber === scene.sceneNumber)
      }
      return true
    })
  }, [chronologicalScenes, filter, snapshot.sceneAssets])

  // Recalcula estimativas dinamicamente assim que o FlowPilot descobre os custos reais da conta
  const liveStoryboardEstimates = useMemo(() => {
    if (chronologicalScenes.length === 0) return snapshot.storyboardEstimates ?? null
    if (accountCaps?.discoveredLive) {
      return computeStoryboardProductionEstimates({
        scenes: chronologicalScenes.map((x) => x.spec),
        imageModelId: snapshot.run.imageModel?.trim() || 'Nano Banana Pro',
        brollModelId: activeBrollModel,
        accountCapabilities: accountCaps,
      })
    }
    return snapshot.storyboardEstimates ?? null
  }, [
    chronologicalScenes,
    accountCaps,
    snapshot.storyboardEstimates,
    snapshot.run.imageModel,
    activeBrollModel,
  ])

  const isPlanningActive = Boolean(planningStoryboard || snapshot.storyboardPlanning?.active)
  const hasApprovedVisualBible = Boolean(snapshot.visualBible)

  async function handlePlanStoryboard(forceRegenerate = false) {
    if (isPlanningActive) return
    setPlanningStoryboard(true)
    try {
      const next = await api.aiStudio.planStoryboard({
        runId: snapshot.run.id,
        forceRegenerate,
      })
      onSnapshotChange(next)
      const count = next.storyboardScenes.length
      const est = next.storyboardEstimates
      onNotify(
        est
          ? `Storyboard planejado com ${count} cenas (${est.vocalPerformanceCount} Cantor · ${est.instrumentalPerformanceCount} Banda · ${est.narrativeBrollCount} B-roll) — 0 créditos consumidos.`
          : `Storyboard planejado automaticamente (${count} cenas) — 0 créditos consumidos.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setPlanningStoryboard(false)
    }
  }

  function toggleSceneExpanded(sceneNumber: number) {
    setExpandedSceneNums((prev) => ({ ...prev, [sceneNumber]: !prev[sceneNumber] }))
  }

  function expandOrCollapseAllScenes(expand: boolean) {
    if (!expand) {
      setExpandedSceneNums({})
      return
    }
    const next: Record<number, boolean> = {}
    for (const item of filteredScenes) {
      next[item.scene.sceneNumber] = true
    }
    setExpandedSceneNums(next)
  }

  async function handleAuthorize() {
    const parseNonNeg = (raw: string, fallback: number) => {
      const trimmed = raw.trim()
      if (!trimmed) return fallback
      const n = Number(trimmed)
      return Number.isFinite(n) && n >= 0 ? n : fallback
    }
    const maxCredits = parseNonNeg(authMaxCredits, 0)
    const maxImages = Math.floor(parseNonNeg(authMaxImages, 0))
    const maxVeo = Math.floor(parseNonNeg(authMaxVeo, 0))
    const maxComfy = Math.floor(parseNonNeg(authMaxComfy, 0))
    const maxUsd = parseNonNeg(authMaxUsd, 0)
    const allowedTools: string[] = []
    if (maxImages > 0) allowedTools.push('flow_generate_image')
    if (maxVeo > 0) allowedTools.push('flow_generate_broll')
    if (maxComfy > 0) {
      allowedTools.push('comfy_generate_lipsync', 'runpod_start')
    }
    if (allowedTools.length === 0) {
      onNotify('Defina ao menos um teto maior que zero (Imagens, Veo ou ComfyUI).', 'error')
      return
    }

    setBusy(true)
    try {
      onNotify(
        'Os tetos financeiros manuais foram removidos; use o monitoramento de recursos da nova interface.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function handleRevoke(_approvalId: string) {
    onNotify('Autorizações legadas são mantidas apenas para auditoria histórica.')
  }

  async function handleValidatePrompts() {
    try {
      const res = await api.aiStudio.validateRunPrompts(snapshot.run.id)
      setValidationResult(res)
      onNotify(
        res.valid
          ? 'Validação determinística dos prompts aprovada sem erros bloqueantes.'
          : `Validação encontrou ${res.issues.length} alerta(s)/erro(s).`,
        res.valid ? 'ok' : 'error',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleSavePrompt(sceneNumber: number) {
    try {
      const next = await api.aiStudio.updateScenePrompt({
        runId: snapshot.run.id,
        sceneNumber,
        ...promptDraft,
      })
      onSnapshotChange(next)
      setEditingSceneNum(null)
      onNotify(`Prompts da cena #${sceneNumber} salvos.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleImportAsset(
    sceneNumber: number,
    assetRole: 'frame_image' | 'lipsync_video' | 'broll_video',
  ) {
    const file =
      assetRole === 'frame_image'
        ? await api.dialog.selectImage()
        : (await api.dialog.selectFiles())[0] ?? null
    if (!file) return
    try {
      const next = await api.aiStudio.importManualSceneAsset({
        runId: snapshot.run.id,
        sceneNumber,
        assetRole,
        sourceFilePath: file,
      })
      onSnapshotChange(next)
      onNotify(`Mídia manual (${assetRole}) importada para cena #${sceneNumber}.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleEnqueue(
    sceneNumber: number,
    sceneId: string,
    kind: 'scene_frame' | 'broll_video' | 'lipsync_video',
    prompt: string,
    extra?: {
      pertinentRefIds?: string[]
      initialFramePath?: string
      imagePath?: string
      audioPath?: string
      audioDurationSec?: number
    },
  ) {
    if (!activeApproval) {
      onNotify('Autorize um orçamento antes de gerar mídias externas.', 'error')
      return
    }
    if (
      kind === 'broll_video' &&
      selectedQualityMeta.requiresExplicitUpscaleAuthorization &&
      !authorizePaidUpscale
    ) {
      onNotify(
        `Upscale ${selectedQualityMeta.shortLabel} tem custo extra de +${selectedQualityMeta.upscaleCreditsEstimate} cr. Marque a autorização de upscale ou selecione 720p Original.`,
        'error',
      )
      return
    }
    try {
      const queued = await api.aiStudio.enqueueGeneration({
        runId: snapshot.run.id,
        authorizationId: activeApproval.approval.id,
        kind,
        sceneNumber,
        sceneId,
        prompt,
        ...(kind === 'broll_video'
          ? {
            downloadQuality: brollDownloadQuality,
            authorizePaidUpscale: selectedQualityMeta.requiresExplicitUpscaleAuthorization
              ? authorizePaidUpscale
              : false,
          }
          : {}),
        ...(kind === 'lipsync_video' && allowTempRunpodPod
          ? {
            allowTemporaryPodCreation: true,
            temporaryPodGpuAllowlist: [
              'NVIDIA RTX PRO 4500 Blackwell',
              'NVIDIA RTX PRO 4500 Blackwell Server Edition',
              'NVIDIA RTX 6000 Ada Generation',
            ],
            terminateTemporaryPodOnFinish: true,
          }
          : {}),
        allowPilotQcDelegation: activeApproval.approval.allowPilotQcDelegation,
        ...extra,
      })
      onNotify(
        `Cena ${sceneId} (${kind}${kind === 'broll_video' ? ` · ${selectedQualityMeta.shortLabel}` : ''}) enfileirada na fila ${queued.queue}.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleEnqueueLipsyncBatch() {
    if (!activeApproval) {
      onNotify('Autorize um orçamento antes de gerar mídias externas.', 'error')
      return
    }
    if (selectedBatchScenes.length < 2) {
      onNotify('Selecione ao menos 2 cenas vocais com frame pronto para processar na mesma sessão GPU.', 'error')
      return
    }
    try {
      const queued = await api.aiStudio.enqueueLipsyncBatch({
        runId: snapshot.run.id,
        authorizationId: activeApproval.approval.id,
        sceneNumbers: [...selectedBatchScenes].sort((a, b) => a - b),
        ...(allowTempRunpodPod
          ? {
            allowTemporaryPodCreation: true,
            temporaryPodGpuAllowlist: [
              'NVIDIA RTX PRO 4500 Blackwell',
              'NVIDIA RTX PRO 4500 Blackwell Server Edition',
              'NVIDIA RTX 6000 Ada Generation',
            ],
            terminateTemporaryPodOnFinish: true,
          }
          : {}),
      })
      setSelectedBatchScenes([])
      onNotify(
        `Lote com ${queued.sceneCount} cenas enfileirado na mesma sessão GPU (${activeLipsyncLabel}) sem redownload entre cenas.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleReviewAsset(assetId: string, decision: 'approved' | 'rejected') {
    try {
      const next = await api.aiStudio.reviewSceneAsset({
        runId: snapshot.run.id,
        assetId,
        decision,
        lockedByHuman: decision === 'approved',
      })
      onSnapshotChange(next)
      onNotify(`Asset ${decision === 'approved' ? 'aprovado e travado' : 'rejeitado'}.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <FlowAccountCapabilitiesPanel
        capabilities={accountCaps}
        loading={loadingAccountCaps}
        refreshingInBackground={refreshingAccountBg}
        onRefresh={() => void refreshAccountCaps(true)}
        compact
        effectiveConsumedCredits={
          snapshot.generationCounters?.totalConfirmedCreditsAcrossRun ??
          activeApproval?.ledger.committedOrReservedCredits ??
          0
        }
      />

      {/* Reconciliação de Contadores (Referências Únicas × Gerações × Regenerações × Jobs × Autorizações) */}
      {snapshot.generationCounters ? (
        <section
          data-testid="generation-counters-reconciliation"
          className="rounded-2xl border border-white/10 bg-[#0b1216] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="h-4 w-4 text-emerald-400" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Auditoria & Reconciliação de Contadores da Produção
              </h2>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${snapshot.generationCounters.reconciled
                  ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                  : 'border-amber-500/35 bg-amber-500/15 text-amber-200'
                  }`}
              >
                {snapshot.generationCounters.reconciled
                  ? '100% Reconciliado · Histórico financeiro preservado'
                  : 'Reconciliação pendente'}
              </span>
            </div>
            <span className="text-[11px] text-slate-400">
              {snapshot.generationCounters.paidApprovalsCount} autorização(ões) registrada(s) ·{' '}
              {snapshot.generationCounters.totalConfirmedCreditsAcrossRun} créd. confirmados acumulados
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-white/5 bg-black/30 px-3 py-2">
              <div className="text-[10px] text-slate-400">Referências Únicas</div>
              <div className="font-semibold tabular-nums text-emerald-300">
                {snapshot.generationCounters.uniqueApprovedReferencesCount} /{' '}
                {snapshot.generationCounters.uniquePlannedReferencesCount} aprovadas
              </div>
            </div>
            <div className="rounded-xl border border-white/5 bg-black/30 px-3 py-2">
              <div className="text-[10px] text-slate-400">Gerações Concluídas</div>
              <div className="font-semibold tabular-nums text-white">
                {snapshot.generationCounters.totalCommittedImageGenerations}{' '}
                <span className="text-[10px] font-normal text-slate-400">
                  ({snapshot.generationCounters.uniqueGeneratedReferencesCount} inic.)
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-white/5 bg-black/30 px-3 py-2">
              <div className="text-[10px] text-slate-400">Regenerações (QC)</div>
              <div className="font-semibold tabular-nums text-sky-300">
                +{snapshot.generationCounters.totalRegenerationsCount}
              </div>
            </div>
            <div className="rounded-xl border border-white/5 bg-black/30 px-3 py-2">
              <div className="text-[10px] text-slate-400">Falhas / Liberadas</div>
              <div className="font-semibold tabular-nums text-amber-300">
                {snapshot.generationCounters.totalFailedOrReleasedAttempts}
              </div>
            </div>
            <div className="rounded-xl border border-white/5 bg-black/30 px-3 py-2">
              <div className="text-[10px] text-slate-400">Jobs Assíncronos</div>
              <div className="font-semibold tabular-nums text-white">
                {snapshot.generationCounters.asyncJobsTotal}{' '}
                <span className="text-[10px] font-normal text-slate-400">
                  ({snapshot.generationCounters.asyncJobsCompleted} ok ·{' '}
                  {snapshot.generationCounters.asyncJobsFailed} falha)
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-white/5 bg-black/30 px-3 py-2">
              <div className="text-[10px] text-slate-400">Slice Autorização Ativa</div>
              <div className="font-semibold tabular-nums text-slate-200">
                {snapshot.generationCounters.activeApprovalCommittedImages} /{' '}
                {snapshot.generationCounters.activeApprovalMaxImages ?? '∞'} imgs
              </div>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">{snapshot.generationCounters.summaryText}</p>
        </section>
      ) : null}

      {/* Painel de Autorizações Financeiras & Monitor de Jobs */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Autorização Financeira & Tetos Cumulativos
            </h2>
            {activeApproval ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRevoke(activeApproval.approval.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
              >
                <Ban className="h-3.5 w-3.5" />
                Revogar ativa
              </button>
            ) : null}
          </div>

          {activeApproval ? (
            <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3 text-xs sm:grid-cols-5">
              <div>
                <div className="text-[10px] text-slate-400">Créditos Flow</div>
                <div className="font-semibold tabular-nums text-white">
                  {activeApproval.ledger.committedOrReservedCredits} / {activeApproval.approval.maxFlowCredits ?? '∞'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Imagens</div>
                <div className="font-semibold tabular-nums text-white">
                  {activeApproval.ledger.totalGeneratedImagesCount} / {activeApproval.approval.maxGeneratedImages ?? '∞'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Vídeos Veo</div>
                <div className="font-semibold tabular-nums text-white">
                  {activeApproval.ledger.totalGeneratedVideosCount} / {activeApproval.approval.maxVeoVideos ?? '∞'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Jobs ComfyUI</div>
                <div className="font-semibold tabular-nums text-white">
                  {activeApproval.ledger.totalComfyJobsCount} / {activeApproval.approval.maxComfyJobs ?? '∞'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">RunPod USD</div>
                <div className="font-semibold tabular-nums text-white">
                  ${activeApproval.ledger.committedOrReservedUsd.toFixed(2)} / $
                  {(activeApproval.approval.maxRunpodUsd ?? 0).toFixed(2)}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              Nenhuma autorização financeira ativa. Toda geração paga externa está bloqueada por padrão.
            </div>
          )}

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
            <label className="text-[10px] text-slate-400">
              Orçamento Créditos Flow
              <input
                value={authMaxCredits}
                onChange={(e) => setAuthMaxCredits(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              Limite Qtd. Imagens
              <input
                value={authMaxImages}
                onChange={(e) => setAuthMaxImages(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              Limite Qtd. Vídeos Flow
              <input
                value={authMaxVeo}
                onChange={(e) => setAuthMaxVeo(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              Limite Qtd. ComfyUI
              <input
                value={authMaxComfy}
                onChange={(e) => setAuthMaxComfy(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              Max RunPod ($)
              <input
                value={authMaxUsd}
                onChange={(e) => setAuthMaxUsd(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              />
            </label>
          </div>
          <div className="mt-2.5 flex gap-2">
            <input
              value={authNote}
              onChange={(e) => setAuthNote(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAuthorize()}
              className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {activeApproval ? 'Substituir teto' : 'Autorizar teto'}
            </button>
          </div>
        </section>

        <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">
              Filas & Jobs Assíncronos ({snapshot.asyncJobs.length})
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => onSnapshotChange(await api.aiStudio.pauseRun(snapshot.run.id))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
              >
                <Pause className="h-3 w-3" />
                Pausar
              </button>
              <button
                type="button"
                onClick={async () => onSnapshotChange(await api.aiStudio.resumeRun(snapshot.run.id))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
              >
                <Play className="h-3 w-3" />
                Retomar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await api.aiStudio.cancelPendingJobs(snapshot.run.id)
                  onSnapshotChange(res.snapshot)
                  onNotify(`${res.cancelledCount} tarefa(s) pendente(s) canceladas.`)
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20"
              >
                Cancelar fila
              </button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
            <div className="rounded-lg border border-white/5 bg-black/30 p-2">
              <div className="text-slate-400">Flow Imagem</div>
              <div className="font-semibold text-white">
                {snapshot.queueStatus.flow_image.queued} na fila ·{' '}
                {snapshot.queueStatus.flow_image.running ? 'ativa' : 'ociosa'}
              </div>
            </div>
            <div className="rounded-lg border border-white/5 bg-black/30 p-2">
              <div className="text-slate-400">Flow Vídeo Veo</div>
              <div className="font-semibold text-white">
                {snapshot.queueStatus.flow_video.queued} na fila ·{' '}
                {snapshot.queueStatus.flow_video.running ? 'ativa' : 'ociosa'}
              </div>
            </div>
            <div className="rounded-lg border border-white/5 bg-black/30 p-2">
              <div className="text-slate-400">ComfyUI LTX</div>
              <div className="font-semibold text-white">
                {snapshot.queueStatus.comfy_lipsync.queued} na fila ·{' '}
                {snapshot.queueStatus.comfy_lipsync.running ? 'ativa' : 'ociosa'}
              </div>
            </div>
          </div>

          <div className="mt-3 space-y-1.5 text-xs">
            {(showAllJobs
              ? [...snapshot.asyncJobs].reverse()
              : [...snapshot.asyncJobs].reverse().slice(0, 5)
            ).map((j) => (
              <div
                key={j.jobId}
                className={`flex flex-col gap-1.5 rounded-lg border px-2.5 py-2 ${j.status === 'failed'
                  ? 'border-rose-500/35 bg-rose-950/35'
                  : j.status === 'completed'
                    ? 'border-emerald-500/25 bg-emerald-950/20'
                    : 'border-white/5 bg-black/30'
                  }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-200">
                      {j.toolName} · {j.targetRefId || `Cena #${j.sceneNumber ?? '-'}`}
                      {j.providerJobId ? (
                        <span className="ml-1.5 font-mono text-[10px] text-slate-400">
                          (#{j.providerJobId})
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate text-[11px] text-slate-400">{j.stageLabel}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-medium ${j.status === 'failed'
                      ? 'bg-rose-500/20 text-rose-200'
                      : j.status === 'completed'
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : 'bg-white/10 text-slate-200'
                      }`}
                  >
                    {j.status} ({j.progressPercent}%)
                  </span>
                </div>
                {j.status === 'failed' && j.errorMessage ? (
                  <div className="break-words text-[11px] text-rose-200">
                    {j.errorCode ? `[${j.errorCode}] ` : ''}
                    {j.errorMessage}
                  </div>
                ) : null}
              </div>
            ))}
            {snapshot.asyncJobs.length > 5 ? (
              <button
                type="button"
                onClick={() => setShowAllJobs((v) => !v)}
                className="w-full rounded-lg border border-white/10 bg-white/[0.03] py-1.5 text-[11px] font-medium text-emerald-300 hover:bg-white/[0.06]"
              >
                {showAllJobs
                  ? 'Mostrar apenas os 5 jobs mais recentes'
                  : `Ver todos os ${snapshot.asyncJobs.length} jobs`}
              </button>
            ) : null}
            {snapshot.asyncJobs.length === 0 ? (
              <div className="py-3 text-center text-xs text-slate-500">Nenhum job disparado ainda.</div>
            ) : null}
          </div>

          {snapshot.watchdogLeases.length > 0 ? (
            <div className="mt-2.5 space-y-1 border-t border-white/10 pt-2.5 text-[11px]">
              <div className="font-semibold text-slate-300">Watchdog RunPod (Proteção financeira)</div>
              {snapshot.watchdogLeases.map((lease) => (
                <div
                  key={lease.podId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 bg-black/30 px-2.5 py-1.5"
                >
                  <span className="text-slate-200">
                    Pod {lease.podName} ({lease.podId}) · est. ${lease.estimatedUsdAccrued.toFixed(2)} / $
                    {lease.maxUsd.toFixed(2)}
                  </span>
                  <span
                    className={
                      lease.stopVerified
                        ? 'text-emerald-300'
                        : lease.stoppedAtIso
                          ? 'text-amber-300'
                          : 'text-sky-300'
                    }
                  >
                    {lease.stopVerified
                      ? `Parada confirmada (${lease.stopReason ?? 'ok'})`
                      : lease.stoppedAtIso
                        ? `Parada solicitada (${lease.stopReason ?? 'verificando'})`
                        : 'Ativo sob supervisão'}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      </div>

      {/* Storyboard & Cenas (Etapa 5) */}
      <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Clapperboard className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">
              Storyboard Cinematográfico & Cenas ({filteredScenes.length} / {chronologicalScenes.length})
            </h2>
            <span
              className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-medium text-indigo-200"
              title="Modelo de imagem utilizado para gerar frames iniciais nesta produção"
            >
              <ImageIcon className="h-3 w-3" />
              Frames: {snapshot.run.imageModel || 'Nano Banana Pro'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="btn-plan-storyboard"
              disabled={isPlanningActive || !hasApprovedVisualBible}
              title={
                !hasApprovedVisualBible
                  ? 'Aprove o conceito criativo e gere a Bíblia Visual antes de planejar o storyboard.'
                  : chronologicalScenes.length > 0
                    ? 'Replanejar todo o storyboard com os especialistas de direção cinematográfica (0 créditos Flow/Veo/RunPod)'
                    : 'Acionar automaticamente os especialistas de direção cinematográfica, fotografia, performance e prompts (0 créditos)'
              }
              onClick={() => void handlePlanStoryboard(chronologicalScenes.length > 0)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-sm transition disabled:opacity-45 ${chronologicalScenes.length === 0
                ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                }`}
            >
              {isPlanningActive ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {isPlanningActive
                ? 'Planejando storyboard...'
                : chronologicalScenes.length === 0
                  ? 'Planejar storyboard automaticamente'
                  : 'Replanejar storyboard'}
            </button>

            {chronologicalScenes.length > 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleValidatePrompts()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Validar prompts
                </button>
                <button
                  type="button"
                  onClick={() =>
                    expandOrCollapseAllScenes(
                      Object.values(expandedSceneNums).filter(Boolean).length < filteredScenes.length,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                >
                  {Object.values(expandedSceneNums).filter(Boolean).length < filteredScenes.length
                    ? 'Expandir todas'
                    : 'Recolher todas'}
                </button>
              </>
            ) : null}
          </div>
        </div>

        {/* Progresso em tempo real dos especialistas de Storyboard (0 créditos) */}
        {snapshot.storyboardPlanning &&
          (snapshot.storyboardPlanning.active ||
            snapshot.storyboardPlanning.stage === 'failed' ||
            isPlanningActive) ? (
          <div
            data-testid="storyboard-planning-progress"
            className={`mt-3 rounded-xl border p-3.5 text-xs ${snapshot.storyboardPlanning.stage === 'failed'
              ? 'border-rose-500/35 bg-rose-950/35 text-rose-100'
              : 'border-indigo-500/35 bg-indigo-950/35 text-indigo-100'
              }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                {snapshot.storyboardPlanning.stage === 'failed' ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                ) : (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-300" />
                )}
                <span>
                  {snapshot.storyboardPlanning.stage === 'failed'
                    ? 'Falha ao planejar storyboard automaticamente'
                    : 'Especialistas planejando storyboard completo (0 créditos externos)'}
                </span>
              </div>
              <span className="font-mono text-xs text-indigo-200">
                {snapshot.storyboardPlanning.progressPercent}%
              </span>
            </div>
            <p className="mt-1 text-[11px] opacity-90">{snapshot.storyboardPlanning.stageLabel}</p>
            {snapshot.storyboardPlanning.stage !== 'failed' ? (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-indigo-400 transition-all duration-300"
                  style={{
                    width: `${Math.max(5, Math.min(100, snapshot.storyboardPlanning.progressPercent))}%`,
                  }}
                />
              </div>
            ) : null}
            {snapshot.storyboardPlanning.activeSpecialists.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {snapshot.storyboardPlanning.activeSpecialists.map((specName) => (
                  <span
                    key={specName}
                    className="rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] text-indigo-200"
                  >
                    {specName}
                  </span>
                ))}
              </div>
            ) : null}
            {snapshot.storyboardPlanning.errorMessage ? (
              <p className="mt-1.5 text-[11px] text-rose-200">
                {snapshot.storyboardPlanning.errorMessage}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Painel de Resumo, Cobertura Temporal, Validação Automática & Estimativas Dinâmicas */}
        {chronologicalScenes.length > 0 && liveStoryboardEstimates ? (
          <div
            data-testid="storyboard-estimates-summary"
            className="mt-4 space-y-3 rounded-xl border border-white/10 bg-black/30 p-3.5"
          >
            <div className="grid grid-cols-2 gap-2.5 text-xs md:grid-cols-4 xl:grid-cols-7">
              <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2">
                <div className="flex items-center gap-1 text-[10px] text-emerald-300">
                  <Mic2 className="h-3 w-3" /> Cantor (Vocal)
                </div>
                <div className="mt-0.5 font-semibold tabular-nums text-white">
                  {liveStoryboardEstimates.vocalPerformanceCount} cenas
                </div>
                <div className="text-[10px] text-slate-400">ComfyUI LTX-2.3 LipSync</div>
              </div>

              <div className="rounded-lg border border-amber-500/20 bg-amber-500/[0.06] px-3 py-2">
                <div className="flex items-center gap-1 text-[10px] text-amber-300">
                  <Music className="h-3 w-3" /> Banda (Instrumental)
                </div>
                <div className="mt-0.5 font-semibold tabular-nums text-white">
                  {liveStoryboardEstimates.instrumentalPerformanceCount} cenas
                </div>
                <div className="text-[10px] text-slate-400">ComfyUI LTX-2.3 (sem Veo)</div>
              </div>

              <div className="rounded-lg border border-sky-500/20 bg-sky-500/[0.06] px-3 py-2">
                <div className="flex items-center gap-1 text-[10px] text-sky-300">
                  <Film className="h-3 w-3" /> B-roll Narrativo
                </div>
                <div className="mt-0.5 font-semibold tabular-nums text-white">
                  {liveStoryboardEstimates.narrativeBrollCount} cenas
                </div>
                <div className="text-[10px] text-slate-400">Google Flow Veo 3</div>
              </div>

              <div className="rounded-lg border border-white/10 bg-black/40 px-3 py-2">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Clock className="h-3 w-3" /> Duração Planejada
                </div>
                <div className="mt-0.5 font-semibold tabular-nums text-white">
                  {formatTimecode(liveStoryboardEstimates.totalEditorialDurationSec)}
                  {snapshot.storyboardValidation?.masterDurationSec
                    ? ` / ${formatTimecode(snapshot.storyboardValidation.masterDurationSec)}`
                    : ''}
                </div>
                <div className="text-[10px] text-slate-400">
                  Lacuna: {(snapshot.storyboardValidation?.coverageGapSec ?? 0).toFixed(2)}s
                </div>
              </div>

              <div className="rounded-lg border border-white/10 bg-black/40 px-3 py-2">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <ImageIcon className="h-3 w-3" /> Frames Iniciais
                </div>
                <div className="mt-0.5 font-semibold tabular-nums text-white">
                  {liveStoryboardEstimates.framesToGenerateCount} imgs
                </div>
                <div className="text-[10px] text-slate-400">
                  {liveStoryboardEstimates.imagePricingStatus === 'confirmed_free'
                    ? '0 créd. (gratuito)'
                    : liveStoryboardEstimates.estimatedFramesCredits != null
                      ? `${liveStoryboardEstimates.estimatedFramesCredits} créd.`
                      : 'custo a verificar'}
                </div>
              </div>

              <div className="rounded-lg border border-white/10 bg-black/40 px-3 py-2">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Cpu className="h-3 w-3" /> Vídeos LTX-2.3
                </div>
                <div className="mt-0.5 font-semibold tabular-nums text-white">
                  {liveStoryboardEstimates.ltxVideosToGenerateCount} clipes
                </div>
                <div className="text-[10px] text-slate-400">
                  ~{liveStoryboardEstimates.estimatedGpuMinutes.toFixed(1)} min GPU est.
                </div>
              </div>

              <div className="rounded-lg border border-white/10 bg-black/40 px-3 py-2">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Sparkles className="h-3 w-3" /> Custo Flow Estimado
                </div>
                <div
                  className={`mt-0.5 font-semibold tabular-nums ${liveStoryboardEstimates.hasUnknownFlowCost
                    ? 'text-amber-300'
                    : liveStoryboardEstimates.allFlowConfirmedFree
                      ? 'text-emerald-300'
                      : 'text-amber-200'
                    }`}
                >
                  {liveStoryboardEstimates.hasUnknownFlowCost
                    ? 'Verificar Flow'
                    : liveStoryboardEstimates.allFlowConfirmedFree
                      ? '0 créd. (gratuito)'
                      : `${liveStoryboardEstimates.totalEstimatedFlowCredits} créd.`}
                </div>
                <div className="truncate text-[10px] text-slate-400">
                  {liveStoryboardEstimates.veoVideosToGenerateCount} Veo 3 · sem tabela fixa
                </div>
              </div>
            </div>

            {/* Validação Automática de Cobertura Temporal, Continuidade & Separação de Motores */}
            {snapshot.storyboardValidation ? (
              <div
                className={`flex flex-col gap-2 rounded-lg border px-3 py-2 text-[11px] ${snapshot.storyboardValidation.valid &&
                  snapshot.storyboardValidation.coverageOk &&
                  snapshot.storyboardValidation.warningCount === 0
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : snapshot.storyboardValidation.valid
                    ? 'border-sky-500/30 bg-sky-500/10 text-sky-200'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                  }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {snapshot.storyboardValidation.valid ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    )}
                    <span className="font-semibold">
                      {snapshot.storyboardValidation.coverageOk
                        ? 'Cobertura temporal 100% contínua (zero lacunas)'
                        : `Lacuna detectada: ${snapshot.storyboardValidation.coverageGapSec.toFixed(2)}s`}
                    </span>
                    <span>·</span>
                    <span>
                      {snapshot.storyboardValidation.continuityOk
                        ? 'Separação de motores & continuidade OK'
                        : 'Revisar regras de continuidade'}
                    </span>
                    <span>·</span>
                    <span>
                      {snapshot.storyboardValidation.errorCount} erro(s),{' '}
                      {snapshot.storyboardValidation.warningCount} aviso(s)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] opacity-85">
                      {liveStoryboardEstimates.flowCostSummaryLabel}
                    </span>
                    {snapshot.storyboardValidation.issues.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setShowValidationDetails((v) => !v)}
                        className="rounded border border-white/15 bg-black/30 px-2 py-0.5 text-[10px] font-medium hover:bg-black/50"
                      >
                        {showValidationDetails ? 'Ocultar detalhes' : 'Ver apontamentos'}
                      </button>
                    ) : null}
                  </div>
                </div>
                {showValidationDetails && snapshot.storyboardValidation.issues.length > 0 ? (
                  <ul className="space-y-1 border-t border-white/10 pt-2 text-[11px]">
                    {snapshot.storyboardValidation.issues.slice(0, 12).map((iss, idx) => (
                      <li key={`${iss.code}-${iss.sceneNumber ?? 'all'}-${idx}`}>
                        <span className="font-mono font-semibold">
                          [{iss.severity.toUpperCase()}] {iss.sceneId || (iss.sceneNumber ? `Cena #${iss.sceneNumber}` : 'Geral')}:
                        </span>{' '}
                        {iss.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Filtros Separados por Categoria (Cantor, Banda, B-roll) */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `Todas (${categoryCounts.total})`],
                ['VOCAL_PERFORMANCE', `Cantor (${categoryCounts.vocal})`],
                ['INSTRUMENTAL_PERFORMANCE', `Banda (${categoryCounts.instrumental})`],
                ['NARRATIVE_BROLL', `B-roll (${categoryCounts.broll})`],
                ['with_media', `Com mídia (${categoryCounts.withMedia})`],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                data-testid={`scene-filter-${k}`}
                onClick={() => setFilter(k)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${filter === k
                  ? 'bg-emerald-500 text-slate-950'
                  : 'border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          {chronologicalScenes.length > 0 ? (
            <span className="text-[11px] text-slate-400">
              Áudio master WAV preservado integralmente · Nenhum frame/vídeo disparado sem autorização explícita
            </span>
          ) : null}
        </div>

        {validationResult ? (
          <div
            className={`mt-3 rounded-xl border p-3 text-xs ${validationResult.valid
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
              }`}
          >
            {validationResult.valid
              ? 'Todos os prompts validados sem violações bloqueantes.'
              : `${validationResult.issues.length} apontamento(s): ${validationResult.issues
                .slice(0, 4)
                .map((i) => `Cena #${i.sceneNumber}: ${i.message}`)
                .join(' | ')}`}
          </div>
        ) : null}

        {/* Barra de modelo de vídeo real da conta + qualidade de download B-roll */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/20 bg-sky-500/[0.05] px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-semibold text-sky-200">Modelo B-roll (conta Flow):</span>
            {accountCaps?.discoveredLive && accountCaps.videoModels.length > 0 ? (
              <select
                data-testid="scenes-broll-video-model-select"
                value={activeBrollModel}
                disabled={savingBrollModel}
                onChange={(e) => void handleChangeBrollModel(e.target.value)}
                className="rounded-lg border border-white/15 bg-black/50 px-2.5 py-1 text-xs text-white disabled:opacity-50"
              >
                <option value="">Selecionar modelo disponível...</option>
                {brollModelUnavailableInAccount ? (
                  <option value={activeBrollModel} disabled>
                    {activeBrollModel} [Indisponível nesta conta]
                  </option>
                ) : null}
                {accountCaps.videoModels.map((vm) => (
                  <option key={vm.id} value={vm.id}>
                    {vm.label} — {formatFlowModalityCostLabel(vm)}
                  </option>
                ))}
              </select>
            ) : (
              <span className="rounded-full border border-slate-500/30 bg-slate-500/10 px-2.5 py-0.5 text-[11px] text-slate-300">
                {activeBrollModel || 'Conecte o FlowPilot para descobrir modelos de vídeo da sua conta'}
              </span>
            )}

            {selectedVideoModelMeta ? (
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${selectedVideoModelMeta.pricingStatus === 'confirmed_free'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  : selectedVideoModelMeta.pricingStatus === 'confirmed_paid'
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                  }`}
              >
                {selectedVideoModelMeta.isLowerPriority ? 'Lower Priority · ' : ''}
                {selectedVideoModelMeta.isOmni ? 'Omni · ' : ''}
                {formatFlowModalityCostLabel(selectedVideoModelMeta)}
              </span>
            ) : brollModelUnavailableInAccount ? (
              <span className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                Indisponível nesta conta (sem fallback para pago)
              </span>
            ) : null}

            <span className="font-semibold text-sky-200">Qualidade:</span>
            <select
              value={brollDownloadQuality}
              onChange={(e) => {
                const nextQ = e.target.value as FlowVideoDownloadQuality
                setBrollDownloadQuality(nextQ)
                setAuthorizePaidUpscale(false)
              }}
              className="rounded-lg border border-white/15 bg-black/50 px-2.5 py-1 text-xs text-white"
            >
              {(accountCaps?.resolutions.upscaleOptions ?? [
                {
                  quality: 'original' as const,
                  label: FLOW_VIDEO_DOWNLOAD_QUALITY_META.original.label,
                },
                {
                  quality: '1080p' as const,
                  label: '1080p Upscale (custo dinâmico por conta — exige autorização)',
                },
                {
                  quality: '4k' as const,
                  label: '4K Upscale (custo dinâmico por conta — exige autorização)',
                },
              ]).map((opt) => (
                <option key={opt.quality} value={opt.quality}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          {selectedQualityMeta.requiresExplicitUpscaleAuthorization ? (
            <label className="flex items-center gap-2 text-[11px] text-amber-200">
              <input
                type="checkbox"
                checked={authorizePaidUpscale}
                onChange={(e) => setAuthorizePaidUpscale(e.target.checked)}
                className="h-3.5 w-3.5 accent-amber-400"
              />
              <span>
                Autorizo explicitamente upscale pago ({selectedQualityMeta.resolutionHint}) conforme tarifa da conta
              </span>
            </label>
          ) : (
            <span className="text-[11px] text-emerald-300">
              Custo extra de upscale: <strong>0 créditos confirmados</strong> (resolução nativa original).
            </span>
          )}
        </div>

        {/* Controle explícito de provisionamento temporário RunPod + lote multi-cena na mesma GPU (LTX-2.3) */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/20 bg-violet-500/[0.05] px-3.5 py-2 text-xs">
          <label className="flex items-center gap-2 text-[11px] text-violet-200">
            <input
              type="checkbox"
              data-testid="allow-temp-runpod-pod"
              checked={allowTempRunpodPod}
              onChange={(e) => setAllowTempRunpodPod(e.target.checked)}
              className="h-3.5 w-3.5 accent-violet-400"
            />
            <span>
              Permitir criar <strong>1 Pod temporário {activeLipsyncLabel}</strong> (ComfyUI 0.45.0 / CUDA 13.2 ·
              Blackwell 32 GB ou RTX 6000 Ada 48 GB) se os hosts existentes estiverem lotados —{' '}
              <em>exclui só o temporário ao concluir</em>
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {selectedBatchScenes.length > 0 ? (
              <button
                type="button"
                disabled={!canGenerateLipsync || selectedBatchScenes.length < 2}
                onClick={() => void handleEnqueueLipsyncBatch()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-violet-500 px-3 py-1 text-[11px] font-semibold text-white hover:bg-violet-400 disabled:opacity-40"
              >
                <Mic2 className="h-3 w-3" />
                Gerar {selectedBatchScenes.length} cenas na mesma GPU ({activeLipsyncLabel})
              </button>
            ) : null}
            <span className="text-[10px] text-slate-400">
              Modo isolado: Pods manuais 100% protegidos · Reutiliza AtlasStudio-LTX23 automaticamente · Nunca exclui Network Volume
            </span>
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {filteredScenes.map(({ scene, spec }) => {
            const sceneId = spec.sceneId
            const catMeta = STORYBOARD_CATEGORY_META[spec.category]
            const intensityMeta = INTENSITY_LABELS[spec.emotionalIntensity]
            const isLtxCategory =
              spec.category === 'VOCAL_PERFORMANCE' || spec.category === 'INSTRUMENTAL_PERFORMANCE'
            const isVeoCategory = spec.category === 'NARRATIVE_BROLL'
            const assets = snapshot.sceneAssets
              .filter((a) => a.sceneNumber === scene.sceneNumber)
              .sort((a, b) => b.version - a.version)
            const frameAsset = assets.find((a) => a.assetRole === 'frame_image')
            const frameEligibility = evaluateSceneFrameLtx25Eligibility(frameAsset)
            const videoAsset = assets.find(
              (a) => a.assetRole === 'lipsync_video' || a.assetRole === 'broll_video',
            )
            const isEditing = editingSceneNum === scene.sceneNumber
            const isExpanded = Boolean(expandedSceneNums[scene.sceneNumber])

            const categoryBadgeCls: Record<StoryboardSceneCategory, string> = {
              VOCAL_PERFORMANCE: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200',
              INSTRUMENTAL_PERFORMANCE: 'border-amber-500/35 bg-amber-500/15 text-amber-200',
              NARRATIVE_BROLL: 'border-sky-500/35 bg-sky-500/15 text-sky-200',
            }

            return (
              <div
                key={scene.id}
                data-testid={`storyboard-scene-card-${scene.sceneNumber}`}
                className="rounded-2xl border border-white/10 bg-black/30 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {isLtxCategory && frameAsset ? (
                        <input
                          type="checkbox"
                          disabled={!frameEligibility.allowed}
                          title={
                            frameEligibility.allowed
                              ? `Selecionar cena para lote na mesma sessão GPU (${activeLipsyncLabel})`
                              : frameEligibility.reason || 'Frame bloqueado para LTX-2.3'
                          }
                          checked={frameEligibility.allowed && selectedBatchScenes.includes(scene.sceneNumber)}
                          onChange={(e) =>
                            setSelectedBatchScenes((prev) =>
                              e.target.checked
                                ? [...new Set([...prev, scene.sceneNumber])]
                                : prev.filter((n) => n !== scene.sceneNumber),
                            )
                          }
                          className="h-3.5 w-3.5 accent-violet-400 disabled:opacity-40"
                        />
                      ) : null}
                      <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-xs font-semibold text-white">
                        {sceneId} (#{scene.sceneNumber})
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${categoryBadgeCls[spec.category]}`}
                      >
                        {spec.category === 'VOCAL_PERFORMANCE' ? (
                          <Mic2 className="h-3 w-3" />
                        ) : spec.category === 'INSTRUMENTAL_PERFORMANCE' ? (
                          <Music className="h-3 w-3" />
                        ) : (
                          <Film className="h-3 w-3" />
                        )}
                        {catMeta.filterLabel} · {catMeta.shortLabel}
                      </span>
                      <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                        {catMeta.engineLabel}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${intensityMeta.cls}`}
                      >
                        {spec.musicalSection} · {intensityMeta.label}
                      </span>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-slate-400">
                      <span>
                        <strong className="text-slate-200">Editorial:</strong>{' '}
                        {formatTimecode(spec.editStartSec)} → {formatTimecode(spec.editEndSec)} (
                        {spec.editDurationSec.toFixed(2)}s)
                      </span>
                      <span>
                        <strong className="text-slate-200">Janela Geração:</strong>{' '}
                        {spec.genStartSec.toFixed(2)}s → {spec.genEndSec.toFixed(2)}s (
                        {spec.generationDurationSec.toFixed(2)}s)
                      </span>
                      <span>
                        <strong className="text-slate-200">syncOffsetSec:</strong>{' '}
                        {spec.syncOffsetSec >= 0 ? '+' : ''}
                        {spec.syncOffsetSec.toFixed(2)}s
                      </span>
                    </div>

                    {spec.lyricExcerpt ? (
                      <p className="mt-1.5 text-xs italic text-slate-200">“{spec.lyricExcerpt}”</p>
                    ) : null}

                    {/* Resumo compacto de direção cinematográfica + referências vinculadas */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                      {spec.framing ? (
                        <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-slate-200">
                          {spec.framing}
                        </span>
                      ) : null}
                      {spec.cameraAngle ? (
                        <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-slate-300">
                          {spec.cameraAngle}
                        </span>
                      ) : null}
                      {spec.focalLength ? (
                        <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-slate-300">
                          {spec.focalLength}
                        </span>
                      ) : null}
                      {spec.participants.length > 0 ? (
                        <span className="rounded-md border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-emerald-200">
                          Elenco: {spec.participants.join(', ')}
                        </span>
                      ) : null}
                      {spec.instruments.length > 0 ? (
                        <span className="rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-amber-200">
                          Instrumentos: {spec.instruments.join(', ')}
                        </span>
                      ) : null}
                      {spec.referenceIds.length > 0 ? (
                        <span className="rounded-md border border-indigo-500/25 bg-indigo-500/10 px-2 py-0.5 text-indigo-200">
                          {spec.referenceIds.length} ref(s) vinculada(s)
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleSceneExpanded(scene.sceneNumber)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10"
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="h-3 w-3" />
                          Ocultar ficha
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3 w-3" />
                          Ficha & prompts
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={!canGenerateImages}
                      title={
                        canGenerateImages
                          ? `Gerar frame inicial no Google Flow usando ${snapshot.run.imageModel || 'Nano Banana Pro'} (${spec.referenceIds.length} referência(s) vinculada(s))`
                          : 'Desabilitado pela autorização atual (0 imagens Flow autorizadas)'
                      }
                      onClick={() =>
                        void handleEnqueue(scene.sceneNumber, sceneId, 'scene_frame', scene.flowPrompt, {
                          pertinentRefIds: spec.referenceIds,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
                    >
                      <ImageIcon className="h-3 w-3" />
                      Gerar frame
                    </button>
                    {isLtxCategory ? (
                      <button
                        type="button"
                        disabled={!canGenerateLipsync || !frameAsset || !frameEligibility.allowed}
                        title={
                          !canGenerateLipsync
                            ? 'Desabilitado pela autorização atual (0 jobs ComfyUI autorizados)'
                            : !frameAsset
                              ? `Gere ou importe o frame inicial da cena antes de animar no ComfyUI ${activeLipsyncLabel}.`
                              : !frameEligibility.allowed
                                ? frameEligibility.reason ||
                                'Frame bloqueado para o LTX-2.3 até aprovação/regeneração válida.'
                                : spec.category === 'VOCAL_PERFORMANCE'
                                  ? `Disparar LipSync ComfyUI (${activeLipsyncLabel}) usando frame real + corte WAV`
                                  : `Disparar Performance Instrumental ComfyUI (${activeLipsyncLabel}) — proibido Veo 3`
                        }
                        onClick={() =>
                          void handleEnqueue(
                            scene.sceneNumber,
                            sceneId,
                            'lipsync_video',
                            scene.ltxPrompt || scene.flowPrompt,
                            {
                              imagePath: frameAsset?.localPath,
                              audioDurationSec: Number(
                                Math.max(1, scene.genEndSec - scene.genStartSec).toFixed(3),
                              ),
                            },
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-violet-500/40 bg-violet-500/15 px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-40"
                      >
                        {spec.category === 'VOCAL_PERFORMANCE' ? (
                          <Mic2 className="h-3 w-3" />
                        ) : (
                          <Music className="h-3 w-3" />
                        )}
                        {spec.category === 'VOCAL_PERFORMANCE'
                          ? 'Gerar LipSync'
                          : 'Gerar LTX-2.3 (Banda)'}
                      </button>
                    ) : null}
                    {isVeoCategory ? (
                      <button
                        type="button"
                        disabled={!canGenerateBroll}
                        title={
                          canGenerateBroll
                            ? `Gerar B-roll narrativo no Google Flow Veo 3 (${selectedQualityMeta.shortLabel})`
                            : 'Desabilitado pela autorização atual (0 vídeos Veo autorizados)'
                        }
                        onClick={() =>
                          void handleEnqueue(
                            scene.sceneNumber,
                            sceneId,
                            'broll_video',
                            scene.veoPrompt || scene.flowPrompt,
                            { initialFramePath: frameAsset?.localPath },
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20 disabled:opacity-40"
                      >
                        <Sparkles className="h-3 w-3" />
                        Gerar Veo 3
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void handleImportAsset(scene.sceneNumber, 'frame_image')}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                    >
                      <Upload className="h-3 w-3" />
                      Img manual
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleImportAsset(
                          scene.sceneNumber,
                          isVeoCategory ? 'broll_video' : 'lipsync_video',
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                    >
                      <Upload className="h-3 w-3" />
                      Vídeo manual
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingSceneNum(null)
                        } else {
                          setEditingSceneNum(scene.sceneNumber)
                          setExpandedSceneNums((prev) => ({ ...prev, [scene.sceneNumber]: true }))
                          setPromptDraft({
                            flowPrompt: scene.flowPrompt,
                            ltxPrompt: scene.ltxPrompt,
                            veoPrompt: scene.veoPrompt,
                          })
                        }
                      }}
                      className="rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                    >
                      {isEditing ? 'Fechar edição' : 'Editar prompts'}
                    </button>
                  </div>
                </div>

                {/* Ficha Cinematográfica Completa (todos os 21 campos obrigatórios) + Prompts Expansíveis */}
                {isExpanded ? (
                  <div className="mt-3 space-y-3 rounded-xl border border-white/10 bg-black/40 p-3.5 text-xs">
                    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-4">
                      <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Posição Espacial
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-200">
                          {spec.spatialPosition || '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Enquadramento · Ângulo · Lente
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-200">
                          {[spec.framing, spec.cameraAngle, spec.focalLength].filter(Boolean).join(' · ') || '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Movimento de Câmera
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-200">
                          {spec.cameraMotion || '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Iluminação
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-200">
                          {spec.lighting || '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Movimento Corporal / Performance
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-200">
                          {spec.bodyMotion || '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Expressão Emocional
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-200">
                          {spec.emotionalExpression || '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Janela de Áudio & Sync
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-200">
                          {spec.audioWindowLabel}
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Justificativa Editorial
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-200">
                          {spec.editorialJustification || '—'}
                          {spec.editorialTransitionNote ? (
                            <span className="block text-[10px] text-slate-400">
                              Transição: {spec.editorialTransitionNote}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* Referências Visuais Vinculadas + Critérios de QC */}
                    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                      <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Referências Visuais Vinculadas ({spec.referenceIds.length})
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {spec.referenceIds.length > 0 ? (
                            spec.referenceIds.map((refId, idx) => (
                              <span
                                key={`${refId}-${idx}`}
                                className="rounded-md border border-indigo-500/25 bg-indigo-500/10 px-2 py-0.5 text-[10px] text-indigo-200"
                              >
                                {spec.referenceLabels[idx] || refId}{' '}
                                <span className="font-mono text-indigo-300/70">({refId})</span>
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-slate-500">Nenhuma referência vinculada.</span>
                          )}
                        </div>
                      </div>

                      <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Critérios Individuais de Controle de Qualidade (QC)
                        </div>
                        {spec.qcCriteria.length > 0 ? (
                          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-slate-300">
                            {spec.qcCriteria.map((c, idx) => (
                              <li key={idx}>{c}</li>
                            ))}
                          </ul>
                        ) : (
                          <div className="mt-1 text-[11px] text-slate-500">—</div>
                        )}
                      </div>
                    </div>

                    {/* Visualização dos Prompts (Inglês Profissional) */}
                    {!isEditing ? (
                      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                        <div className="rounded-lg border border-emerald-500/20 bg-emerald-950/20 p-2.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                            Prompt de Imagem Inicial — Google Flow ({snapshot.run.imageModel || 'Nano Banana Pro'})
                          </div>
                          <p className="mt-1 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-200">
                            {spec.flowPrompt || '—'}
                          </p>
                        </div>

                        {isLtxCategory ? (
                          <div className="rounded-lg border border-violet-500/20 bg-violet-950/20 p-2.5">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                              Prompt de Vídeo — ComfyUI {activeLipsyncLabel} (
                              {spec.category === 'VOCAL_PERFORMANCE'
                                ? 'Performance Vocal · LipSync'
                                : 'Performance Instrumental · Banda'}
                              )
                            </div>
                            <p className="mt-1 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-200">
                              {spec.ltxPrompt || '—'}
                            </p>
                          </div>
                        ) : (
                          <div className="rounded-lg border border-sky-500/20 bg-sky-950/20 p-2.5">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                              Prompt Cinematográfico de Vídeo — Google Flow Veo 3 (B-roll)
                            </div>
                            <p className="mt-1 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-200">
                              {spec.veoPrompt || '—'}
                            </p>
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Preview de mídia gerada + QC humano individual */}
                {(frameAsset || videoAsset) ? (
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                    {frameAsset ? (
                      <div className="rounded-xl border border-white/10 bg-black/40 p-2.5">
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                          <span className="font-medium text-slate-200">
                            Frame v{frameAsset.version} ({frameAsset.modelUsed || frameAsset.provider})
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${frameEligibility.sentIngredientsCount > 0
                                ? 'border-indigo-500/35 bg-indigo-500/15 text-indigo-200'
                                : 'border-amber-500/35 bg-amber-500/15 text-amber-200'
                                }`}
                            >
                              {frameEligibility.sentIngredientsCount > 0
                                ? `${frameEligibility.sentIngredientsCount} ingrediente(s) enviado(s)`
                                : '0 ingredientes enviados'}
                            </span>
                            {frameEligibility.qcDecision === 'approved' ? (
                              <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
                                QC aprovado
                              </span>
                            ) : frameEligibility.qcDecision === 'rejected' ? (
                              <span className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                                QC rejeitado · LTX-2.3 bloqueado
                              </span>
                            ) : null}
                            <span className="text-slate-400">{frameAsset.approvalStatus}</span>
                          </div>
                        </div>
                        <LocalImageThumb
                          filePath={frameAsset.localPath}
                          alt={`Frame ${sceneId}`}
                          className="h-40 w-full rounded-lg object-cover"
                        />
                        {frameEligibility.sentAliases.length > 0 ? (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {frameEligibility.sentAliases.map((alias) => (
                              <span
                                key={alias}
                                className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200"
                              >
                                {alias}
                              </span>
                            ))}
                          </div>
                        ) : null}
                        {!frameEligibility.allowed && frameEligibility.reason ? (
                          <div className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[10px] text-rose-200">
                            <strong className="font-semibold">Bloqueado para LTX-2.3:</strong>{' '}
                            {frameEligibility.reason}
                          </div>
                        ) : null}
                        <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-500">
                            {frameAsset.width ?? '?'}×{frameAsset.height ?? '?'} · {frameAsset.creditsUsed} créd
                          </span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleReviewAsset(frameAsset.id, 'approved')}
                              className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/30"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Aprovar
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReviewAsset(frameAsset.id, 'rejected')}
                              className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-2 py-0.5 text-rose-300 hover:bg-rose-500/30"
                            >
                              <XCircle className="h-3 w-3" />
                              Rejeitar
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {videoAsset ? (
                      <div className="rounded-xl border border-white/10 bg-black/40 p-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-200">
                            Vídeo {videoAsset.assetRole} v{videoAsset.version} ({videoAsset.modelUsed || videoAsset.provider})
                          </span>
                          <span className="text-slate-400">{videoAsset.approvalStatus}</span>
                        </div>
                        <video
                          controls
                          src={toLocalAtlasMediaUrl(videoAsset.localPath)}
                          className="h-40 w-full rounded-lg bg-black object-contain"
                        />
                        <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-500">
                            {videoAsset.durationSec?.toFixed(2) ?? '?'}s · {videoAsset.width ?? '?'}×
                            {videoAsset.height ?? '?'}
                          </span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleReviewAsset(videoAsset.id, 'approved')}
                              className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/30"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Aprovar
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReviewAsset(videoAsset.id, 'rejected')}
                              className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-2 py-0.5 text-rose-300 hover:bg-rose-500/30"
                            >
                              <XCircle className="h-3 w-3" />
                              Rejeitar
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {isEditing ? (
                  <div className="mt-3 space-y-2 rounded-xl border border-emerald-500/25 bg-black/40 p-3">
                    <label className="block text-[11px] text-slate-300">
                      Prompt Google Flow (Imagem Inicial)
                      <textarea
                        rows={3}
                        value={promptDraft.flowPrompt}
                        onChange={(e) => setPromptDraft((p) => ({ ...p, flowPrompt: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-white/10 bg-black p-2 font-mono text-xs text-white"
                      />
                    </label>
                    {isLtxCategory ? (
                      <label className="block text-[11px] text-slate-300">
                        Prompt ComfyUI {activeLipsyncLabel} (
                        {spec.category === 'VOCAL_PERFORMANCE'
                          ? 'Performance Vocal · LipSync em Inglês'
                          : 'Performance Instrumental da Banda em Inglês'}
                        )
                        <textarea
                          rows={4}
                          value={promptDraft.ltxPrompt}
                          onChange={(e) => setPromptDraft((p) => ({ ...p, ltxPrompt: e.target.value }))}
                          className="mt-1 w-full rounded-lg border border-white/10 bg-black p-2 font-mono text-xs text-white"
                        />
                      </label>
                    ) : (
                      <label className="block text-[11px] text-slate-300">
                        Prompt Google Flow Veo 3 (B-roll Narrativo / Atmosférico em Inglês)
                        <textarea
                          rows={3}
                          value={promptDraft.veoPrompt}
                          onChange={(e) => setPromptDraft((p) => ({ ...p, veoPrompt: e.target.value }))}
                          className="mt-1 w-full rounded-lg border border-white/10 bg-black p-2 font-mono text-xs text-white"
                        />
                      </label>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingSceneNum(null)}
                        className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSavePrompt(scene.sceneNumber)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Salvar prompts
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )
          })}

          {filteredScenes.length === 0 ? (
            <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-white/10 p-6 text-xs text-slate-400">
              <div className="flex items-center gap-2 text-slate-300">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                {chronologicalScenes.length === 0
                  ? 'Nenhuma cena planejada ainda neste storyboard.'
                  : 'Nenhuma cena encontrada para o filtro selecionado.'}
              </div>
              {chronologicalScenes.length === 0 && hasApprovedVisualBible ? (
                <p className="text-[11px] text-slate-400">
                  Clique em <strong className="text-emerald-300">“Planejar storyboard automaticamente”</strong>{' '}
                  acima para acionar os especialistas de direção cinematográfica, fotografia, performance musical e
                  prompts sem consumir créditos externos.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}
