import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Coins,
  Copy,
  Download,
  Eye,
  FileUp,
  Film,
  FolderKanban,
  Image as ImageIcon,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import {
  estimateModelCredits,
  filterVideoScenes,
  parseVideoBatchPrompts,
  resolveScopedReferences,
  resolveFlowImageOnlyConcurrency,
  toRefSnapshot,
  validateSceneBeforeSubmit,
  type FlowPilotProjectSummary,
  type FlowProjectImageItem,
  type FlowRefScopeOverride,
  type FlowVideoApprovalPolicy,
  type FlowVideoBatch,
  type FlowVideoBatchFlowProjectMode,
  type FlowVideoBatchMode,
  type FlowVideoBatchWaitPolicy,
  type FlowVideoFilter,
  type FlowVideoScene,
  type FlowVideoSceneMode,
  type FlowVideoSceneStatus,
  type FlowVideoWorkspaceSnapshot,
} from '@shared/flowVideo'
import { Button } from '../Button'
import { ConfirmDialog, Modal } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import { FlowApprovedImagesBrowserModal } from './FlowApprovedImagesBrowserModal'
import { atlasFlowMediaUrl, type FlowMediaPreviewTarget } from './FlowMediaPreviewModal'
import { resolveModelsForMode } from './flowDesignHelpers'

const SHORTCUT_TAGS = ['cantor', 'banda', 'cenario', 'microfone'] as const

const SCENE_STATUS_BADGE: Record<FlowVideoSceneStatus, { label: string; className: string }> = {
  draft: { label: 'Rascunho', className: 'bg-elevated text-muted' },
  queued: { label: 'Na fila', className: 'bg-info-subtle text-info' },
  generating_image: { label: 'Gerando imagem', className: 'bg-sky-500/20 text-sky-300' },
  waiting_image_approval: {
    label: 'Aguardando aprovação',
    className: 'bg-warning-subtle text-warning font-semibold',
  },
  generating_video: { label: 'Gerando vídeo', className: 'bg-sky-500/20 text-sky-300' },
  completed: { label: 'Concluída', className: 'bg-accent/20 text-accent font-semibold' },
  failed: { label: 'Falha', className: 'bg-danger-subtle text-danger' },
  paused: { label: 'Pausada', className: 'bg-elevated text-amber-300' },
  cancelled: { label: 'Cancelada', className: 'bg-elevated text-muted-2' },
}

const FILTER_LABELS: Array<{ id: FlowVideoFilter; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'pending', label: 'Pendentes' },
  { id: 'generating', label: 'Gerando' },
  { id: 'waiting_approval', label: 'Aguardando aprovação' },
  { id: 'completed', label: 'Concluídas' },
  { id: 'failed', label: 'Falhas' },
]

function toggleIdInOverride(
  current: FlowRefScopeOverride,
  item: FlowProjectImageItem,
  currentlyEffective: boolean,
  isInherited: boolean,
): FlowRefScopeOverride {
  const snapshots = { ...(current.snapshots ?? {}), [item.id]: toRefSnapshot(item) }
  if (currentlyEffective) {
    // Remove do escopo atual e, se herdado, coloca em excludeIds
    return {
      includeIds: current.includeIds.filter((id) => id !== item.id),
      excludeIds: isInherited
        ? [...new Set([...current.excludeIds, item.id])]
        : current.excludeIds,
      snapshots,
    }
  }
  return {
    includeIds: [...new Set([...current.includeIds, item.id])],
    excludeIds: current.excludeIds.filter((id) => id !== item.id),
    snapshots,
  }
}

function BufferedPromptArea({
  value,
  onCommit,
  disabled,
  placeholder,
  rows = 3,
}: {
  value: string
  onCommit: (next: string) => void
  disabled?: boolean
  placeholder?: string
  rows?: number
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => {
    setDraft(value)
  }, [value])

  return (
    <textarea
      value={draft}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft)
      }}
      rows={rows}
      placeholder={placeholder}
      className="w-full resize-y rounded-xl border border-border bg-input px-3 py-2 text-xs leading-relaxed text-text focus:border-accent focus:outline-none disabled:opacity-50"
    />
  )
}

export function FlowVideoTab({
  workspace,
  loading,
  onWorkspaceChange,
  onPreviewMedia,
  onOpenProviderModal,
  onNavigateTab,
}: {
  workspace: FlowVideoWorkspaceSnapshot | null
  loading: boolean
  onWorkspaceChange: (next: FlowVideoWorkspaceSnapshot) => void
  onPreviewMedia: (target: FlowMediaPreviewTarget) => void
  onOpenProviderModal: () => void
  onNavigateTab: (tab: 'images' | 'downloads' | 'library') => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()

  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null)
  const [filter, setFilter] = useState<FlowVideoFilter>('all')
  const [batchPromptText, setBatchPromptText] = useState('')
  const [replaceOnImport, setReplaceOnImport] = useState(false)
  const [selectedSceneIds, setSelectedSceneIds] = useState<string[]>([])
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [confirmStartOpen, setConfirmStartOpen] = useState(false)
  const [pendingStartSceneIds, setPendingStartSceneIds] = useState<string[] | undefined>(undefined)
  const [newBatchTitle, setNewBatchTitle] = useState('')
  const [creatingBatch, setCreatingBatch] = useState(false)
  const [busyAction, setBusyAction] = useState(false)
  const [flowProjectsManual, setFlowProjectsManual] = useState<FlowPilotProjectSummary[] | null>(null)
  const [loadingFlowProjects, setLoadingFlowProjects] = useState(false)

  // Modal de seleção na aba Images (para escolher imagem já aprovada ou anexar ref à cena/lote)
  const [imageBrowserTarget, setImageBrowserTarget] = useState<
    | { kind: 'approved_source'; sceneId: string }
    | { kind: 'scene_ref'; sceneId: string }
    | { kind: 'batch_ref' }
    | null
  >(null)

  const activeBatch: FlowVideoBatch | null = useMemo(() => {
    if (!workspace) return null
    if (selectedBatchId) {
      const found = workspace.batches.find((b) => b.id === selectedBatchId)
      if (found) return found
    }
    return workspace.activeBatch ?? workspace.batches[0] ?? null
  }, [workspace, selectedBatchId])

  const images = useMemo(() => workspace?.images ?? [], [workspace])
  const imagesById = useMemo(() => new Map(images.map((i) => [i.id, i])), [images])
  const capabilities = workspace?.capabilities ?? null

  const refreshWorkspace = async (batchId?: string | null) => {
    if (!workspace) return
    const next = await api.flowVideo.getWorkspace({
      projectId: workspace.projectId,
      activeBatchId: batchId ?? activeBatch?.id ?? null,
    })
    if (next) onWorkspaceChange(next)
  }

  const batchScopedRefs = useMemo(() => {
    if (!activeBatch) return null
    return resolveScopedReferences({
      projectImages: images,
      batchOverride: activeBatch.batchRefOverrides,
    })
  }, [images, activeBatch])

  const filteredScenes = useMemo(() => {
    if (!activeBatch) return []
    return filterVideoScenes(activeBatch.scenes, filter)
  }, [activeBatch, filter])

  const countsByFilter = useMemo(() => {
    const all = activeBatch?.scenes ?? []
    return {
      all: all.length,
      pending: filterVideoScenes(all, 'pending').length,
      generating: filterVideoScenes(all, 'generating').length,
      waiting_approval: filterVideoScenes(all, 'waiting_approval').length,
      completed: filterVideoScenes(all, 'completed').length,
      failed: filterVideoScenes(all, 'failed').length,
    }
  }, [activeBatch])

  const preStartSummary = useMemo(() => {
    if (!activeBatch || !capabilities) return null
    const targetIds = pendingStartSceneIds ? new Set(pendingStartSceneIds) : null
    const scenes = activeBatch.scenes.filter((s) => {
      if (targetIds && !targetIds.has(s.id)) return false
      return s.status === 'draft' || s.status === 'paused' || s.status === 'failed' || s.status === 'cancelled'
    })
    const directCount = scenes.filter((s) => s.mode === 'direct_video').length
    const i2vNewImgCount = scenes.filter((s) => s.mode === 'image_then_animate' && !s.useApprovedImageId).length
    const i2vApprovedCount = scenes.filter((s) => s.mode === 'image_then_animate' && Boolean(s.useApprovedImageId)).length
    const errors: string[] = []
    if (capabilities.requiresFlowProjectSelection) {
      const mode = activeBatch.flowProjectMode ?? 'unspecified'
      if (mode === 'unspecified' || (mode === 'existing' && !activeBatch.flowProjectId)) {
        errors.push(
          'Mapeamento obrigatório: selecione um projeto existente do Google Flow ou marque "Criar novo projeto no Flow" nas configurações do lote.',
        )
      }
    }

    let estimatedCreditsTotal = 0
    let hasAllEstimates = scenes.length > 0
    for (const scene of scenes) {
      const scoped = resolveScopedReferences({
        projectImages: images,
        batchOverride: activeBatch.batchRefOverrides,
        sceneOverride: scene.refOverrides,
        promptTexts: [scene.imagePrompt, scene.motionPrompt, scene.videoPrompt],
      })
      const issues = validateSceneBeforeSubmit({
        scene,
        effectiveRefs: scoped.effective,
        approvedImagesById: imagesById,
        capabilities,
      })
      for (const issue of issues) {
        if (issue.severity === 'error') {
          errors.push(`Cena ${String(scene.sceneNumber).padStart(2, '0')}: ${issue.message}`)
        }
      }

      if (scene.mode === 'direct_video') {
        const model =
          capabilities.directVideo.models.find((m) => m.id === scene.settings.videoModel) ??
          capabilities.directVideo.models[0]
        const est = estimateModelCredits(model, scene.settings, 1)
        if (est === null) hasAllEstimates = false
        else estimatedCreditsTotal += est
      } else {
        if (!scene.useApprovedImageId) {
          const imgModel =
            capabilities.image.models.find((m) => m.id === scene.settings.imageModel) ??
            capabilities.image.models[0]
          const imgEst = estimateModelCredits(imgModel, scene.settings, scene.settings.imageVariants)
          if (imgEst === null) hasAllEstimates = false
          else estimatedCreditsTotal += imgEst
        }
        const vidModel =
          capabilities.imageToVideo.models.find((m) => m.id === scene.settings.videoModel) ??
          capabilities.imageToVideo.models[0]
        const vidEst = estimateModelCredits(vidModel, scene.settings, 1)
        if (vidEst === null) hasAllEstimates = false
        else estimatedCreditsTotal += vidEst
      }
    }
    return {
      total: scenes.length,
      directCount,
      i2vNewImgCount,
      i2vApprovedCount,
      errors,
      estimatedCredits: hasAllEstimates ? estimatedCreditsTotal : estimatedCreditsTotal > 0 ? estimatedCreditsTotal : null,
      estimatePartial: !hasAllEstimates && estimatedCreditsTotal > 0,
    }
  }, [activeBatch, capabilities, pendingStartSceneIds, images, imagesById])

  if (loading && !workspace) {
    return (
      <div className="flex min-h-[320px] items-center justify-center rounded-2xl border border-border-soft bg-card/50 p-8 text-sm text-muted">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-accent" />
        Carregando módulo Atlas Flow Vídeos…
      </div>
    )
  }

  if (!workspace) {
    return (
      <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border-soft bg-card/40 p-8 text-center">
        <Film className="h-8 w-8 text-muted-2" />
        <p className="max-w-md text-sm text-muted">
          Selecione um projeto de música no topo para gerenciar lotes de vídeo, referências sincronizadas com a aba Images e fila de geração.
        </p>
      </div>
    )
  }

  async function handleCreateBatch() {
    if (!workspace) return
    try {
      const created = await api.flowVideo.createBatch({
        projectId: workspace.projectId,
        title: newBatchTitle.trim() || `Lote ${workspace.batches.length + 1}`,
        mode: activeBatch?.mode ?? 'direct_video',
      })
      setSelectedBatchId(created.id)
      setNewBatchTitle('')
      setCreatingBatch(false)
      await refreshWorkspace(created.id)
      push('Novo lote criado.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível criar o lote.')
    }
  }

  async function handleChangeBatchMode(mode: FlowVideoBatchMode) {
    if (!activeBatch) return
    try {
      await api.flowVideo.updateBatch({
        batchId: activeBatch.id,
        patch: { mode },
      })
      // Quando sai de misto para modo único, define padrão inicial sem apagar textos existentes das cenas!
      if (mode === 'direct_video' || mode === 'image_then_animate') {
        await Promise.all(
          activeBatch.scenes
            .filter((s) => s.status === 'draft')
            .map((s) => api.flowVideo.updateScene({ sceneId: s.id, patch: { mode } })),
        )
      }
      await refreshWorkspace(activeBatch.id)
    } catch (error) {
      pushError(error, 'Não foi possível alterar o modo do lote.')
    }
  }

  async function handleImportPromptsText(raw: string, label: string) {
    if (!activeBatch) return
    const defaultSceneMode: FlowVideoSceneMode =
      activeBatch.mode === 'image_then_animate' ? 'image_then_animate' : 'direct_video'
    const entries = parseVideoBatchPrompts(raw, defaultSceneMode)
    if (entries.length === 0) {
      push(`${label}: nenhum prompt válido reconhecido.`, 'error')
      return
    }
    try {
      await api.flowVideo.importScenes({
        batchId: activeBatch.id,
        entries,
        replaceExisting: replaceOnImport,
      })
      await refreshWorkspace(activeBatch.id)
      push(`${entries.length} cena(s) adicionada(s) ao lote.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível importar os prompts.')
    }
  }

  async function handleImportFile() {
    try {
      const doc = await api.dialog.selectTextDocument({
        title: 'Importar lote de prompts (.txt, .md, .json)',
      })
      if (!doc) return
      setBatchPromptText(doc.text)
      await handleImportPromptsText(doc.text, doc.fileName)
    } catch (error) {
      pushError(error, 'Não foi possível ler o arquivo selecionado.')
    }
  }

  async function handleAddSingleScene() {
    if (!activeBatch) return
    const defaultSceneMode: FlowVideoSceneMode =
      activeBatch.mode === 'image_then_animate' ? 'image_then_animate' : 'direct_video'
    try {
      await api.flowVideo.addScene({ batchId: activeBatch.id, mode: defaultSceneMode })
      await refreshWorkspace(activeBatch.id)
    } catch (error) {
      pushError(error, 'Não foi possível adicionar cena.')
    }
  }

  function openStartConfirmation(onlySceneIds?: string[]) {
    setPendingStartSceneIds(onlySceneIds)
    setConfirmStartOpen(true)
  }

  async function handleConfirmStart() {
    if (!activeBatch || !capabilities) return
    setBusyAction(true)
    try {
      await api.flowVideo.startBatch({
        batchId: activeBatch.id,
        onlySceneIds: pendingStartSceneIds,
        confirmedPaidRun: !capabilities.isMock,
      })
      setConfirmStartOpen(false)
      setPendingStartSceneIds(undefined)
      await refreshWorkspace(activeBatch.id)
      push(
        capabilities.isMock
          ? 'Lote iniciado em Modo Simulado (Dev).'
          : 'Lote enviado para geração no Flow.',
        'success',
      )
    } catch (error) {
      pushError(error, 'Não foi possível iniciar o lote.')
    } finally {
      setBusyAction(false)
    }
  }

  async function handleToggleBatchRef(item: FlowProjectImageItem) {
    if (!activeBatch || !batchScopedRefs) return
    const isEff = batchScopedRefs.effective.some((e) => e.item.id === item.id)
    const nextOverride = toggleIdInOverride(
      activeBatch.batchRefOverrides,
      item,
      isEff,
      item.origin === 'flow_tag' && (item.approvalStatus === 'approved' || item.reusable),
    )
    await api.flowVideo.updateBatch({
      batchId: activeBatch.id,
      patch: { batchRefOverrides: nextOverride },
    })
    await refreshWorkspace(activeBatch.id)
  }

  async function handleToggleSceneRef(
    scene: FlowVideoScene,
    item: FlowProjectImageItem,
    currentlyEffective: boolean,
    isInherited: boolean,
  ) {
    const nextOverride = toggleIdInOverride(scene.refOverrides, item, currentlyEffective, isInherited)
    await api.flowVideo.updateScene({
      sceneId: scene.id,
      patch: { refOverrides: nextOverride },
    })
    await refreshWorkspace(scene.batchId)
  }

  async function handleMoveScene(sceneId: string, dir: -1 | 1) {
    if (!activeBatch) return
    const ids = activeBatch.scenes.map((s) => s.id)
    const idx = ids.indexOf(sceneId)
    const target = idx + dir
    if (idx < 0 || target < 0 || target >= ids.length) return
    ;[ids[idx], ids[target]] = [ids[target]!, ids[idx]!]
    await api.flowVideo.reorderScenes({ batchId: activeBatch.id, orderedSceneIds: ids })
    await refreshWorkspace(activeBatch.id)
  }

  async function handleDeleteSelectedScenes() {
    if (!activeBatch || selectedSceneIds.length === 0) return
    try {
      await api.flowVideo.removeScenes({ batchId: activeBatch.id, sceneIds: selectedSceneIds })
      setSelectedSceneIds([])
      setConfirmDeleteOpen(false)
      await refreshWorkspace(activeBatch.id)
      push('Cena(s) removida(s).', 'success')
    } catch (error) {
      pushError(error, 'Falha ao remover cenas.')
    }
  }

  const defaultSettings = activeBatch?.defaultSettings

  const availableVideoModels = resolveModelsForMode(
    capabilities,
    activeBatch?.mode === 'direct_video' ? 'direct_video' : 'image_then_animate',
  )
  const availableDurations =
    activeBatch?.mode === 'direct_video'
      ? capabilities?.directVideo.durations ?? []
      : capabilities?.imageToVideo.durations ?? []
  const availableAspects =
    activeBatch?.mode === 'direct_video'
      ? capabilities?.directVideo.aspectRatios ?? []
      : capabilities?.imageToVideo.aspectRatios ?? capabilities?.image.aspectRatios ?? []
  const availableResolutions =
    activeBatch?.mode === 'direct_video'
      ? capabilities?.directVideo.resolutions ?? []
      : capabilities?.imageToVideo.resolutions ?? []

  return (
    <div className="flex flex-col gap-4">
      {/* BANNER DE AVISO DO PROVEDOR (MODO SIMULADO OU DESCONECTADO) */}
      {capabilities && !capabilities.connected ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/35 bg-danger-subtle/50 px-4 py-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
            <div className="text-xs">
              <p className="font-semibold text-text">Conector Google Flow (MCP / HTTP Local) não conectado</p>
              <p className="text-muted">
                {capabilities.error ||
                  'Configure um servidor MCP/HTTP local ou ative o Modo Simulado (Dev) para testar sem créditos.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onOpenProviderModal}>
              Configurar Flow / Modo Simulado
            </Button>
          </div>
        </div>
      ) : capabilities?.isMock ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-warning-subtle/40 px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs">
            <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
            <span>
              <strong className="text-warning">MODO SIMULADO (DESENVOLVIMENTO):</strong> arquivos gerados são apenas protótipos locais de teste — não são vídeos reais do Google Flow.
            </span>
          </div>
          <Button type="button" variant="ghost" onClick={onOpenProviderModal}>
            Trocar para MCP real
          </Button>
        </div>
      ) : null}

      {/* SELETOR PRINCIPAL DE MODO + LOTE + POLÍTICAS */}
      {activeBatch && (
        <section className="rounded-2xl border border-border-soft bg-card/60 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Seletor principal dos 3 modos */}
            <div className="inline-flex flex-wrap gap-1.5 rounded-xl border border-border-soft bg-bg/60 p-1">
              {(
                [
                  { id: 'direct_video', label: 'VÍDEO DIRETO' },
                  { id: 'image_then_animate', label: 'CRIAR IMAGEM + ANIMAR' },
                  { id: 'mixed', label: 'MISTURAR POR CENA' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void handleChangeBatchMode(opt.id)}
                  className={cn(
                    'rounded-lg px-3 py-1.5 text-xs font-semibold tracking-wide transition',
                    activeBatch.mode === opt.id
                      ? 'bg-accent text-on-accent shadow-card'
                      : 'text-muted hover:bg-hover hover:text-text',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Seletor de Lote */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeBatch.id}
                onChange={(e) => setSelectedBatchId(e.target.value)}
                className="rounded-xl border border-border bg-input px-3 py-1.5 text-xs text-text outline-none focus:border-accent"
              >
                {workspace.batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title} ({b.scenes.length} cenas)
                  </option>
                ))}
              </select>

              {creatingBatch ? (
                <div className="flex items-center gap-1.5">
                  <input
                    value={newBatchTitle}
                    onChange={(e) => setNewBatchTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleCreateBatch()
                      if (e.key === 'Escape') setCreatingBatch(false)
                    }}
                    placeholder="Nome do lote"
                    autoFocus
                    className="w-36 rounded-lg border border-border bg-input px-2.5 py-1 text-xs text-text outline-none focus:border-accent"
                  />
                  <Button type="button" variant="primary" onClick={() => void handleCreateBatch()}>
                    Criar
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setCreatingBatch(false)}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => setCreatingBatch(true)}
                >
                  Novo lote
                </Button>
              )}
            </div>
          </div>

          {/* Parâmetros suportados pelo provedor + Política de aprovação */}
          <div className="grid grid-cols-1 gap-2.5 border-t border-border-soft pt-3 md:grid-cols-2 xl:grid-cols-6">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">Modelo de vídeo</label>
              <select
                value={defaultSettings?.videoModel ?? ''}
                disabled={availableVideoModels.length === 0}
                onChange={(e) =>
                  void api.flowVideo
                    .updateBatch({
                      batchId: activeBatch.id,
                      patch: {
                        defaultSettings: {
                          ...activeBatch.defaultSettings,
                          videoModel: e.target.value || null,
                        },
                      },
                    })
                    .then(() => refreshWorkspace(activeBatch.id))
                }
                className="w-full rounded-lg border border-border bg-input px-2.5 py-1.5 text-xs text-text outline-none disabled:opacity-50"
              >
                {availableVideoModels.length === 0 ? (
                  <option value="">Indisponível nesta sessão</option>
                ) : (
                  <>
                    <option value="">Padrão do provedor</option>
                    {availableVideoModels.map((m) => {
                      const est = estimateModelCredits(m, defaultSettings ?? activeBatch.defaultSettings, 1)
                      return (
                        <option key={m.id} value={m.id}>
                          {m.label}
                          {est !== null ? ` (~${est} créd.)` : ''}
                        </option>
                      )
                    })}
                  </>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">Duração</label>
              <select
                value={defaultSettings?.durationSec ?? ''}
                disabled={availableDurations.length === 0}
                onChange={(e) =>
                  void api.flowVideo
                    .updateBatch({
                      batchId: activeBatch.id,
                      patch: {
                        defaultSettings: {
                          ...activeBatch.defaultSettings,
                          durationSec: e.target.value ? Number(e.target.value) : null,
                        },
                      },
                    })
                    .then(() => refreshWorkspace(activeBatch.id))
                }
                className="w-full rounded-lg border border-border bg-input px-2.5 py-1.5 text-xs text-text outline-none disabled:opacity-50"
              >
                {availableDurations.length === 0 ? (
                  <option value="">Indisponível</option>
                ) : (
                  <>
                    <option value="">Padrão</option>
                    {availableDurations.map((d) => (
                      <option key={d} value={d}>
                        {d}s
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">Proporção</label>
              <select
                value={defaultSettings?.aspectRatio ?? '16:9'}
                disabled={availableAspects.length === 0}
                onChange={(e) =>
                  void api.flowVideo
                    .updateBatch({
                      batchId: activeBatch.id,
                      patch: {
                        defaultSettings: {
                          ...activeBatch.defaultSettings,
                          aspectRatio: e.target.value || null,
                        },
                      },
                    })
                    .then(() => refreshWorkspace(activeBatch.id))
                }
                className="w-full rounded-lg border border-border bg-input px-2.5 py-1.5 text-xs text-text outline-none disabled:opacity-50"
              >
                {availableAspects.length === 0 ? (
                  <option value="">Indisponível</option>
                ) : (
                  availableAspects.map((ar) => (
                    <option key={ar} value={ar}>
                      {ar}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">Resolução</label>
              <select
                value={defaultSettings?.resolution ?? ''}
                disabled={availableResolutions.length === 0}
                onChange={(e) =>
                  void api.flowVideo
                    .updateBatch({
                      batchId: activeBatch.id,
                      patch: {
                        defaultSettings: {
                          ...activeBatch.defaultSettings,
                          resolution: e.target.value || null,
                        },
                      },
                    })
                    .then(() => refreshWorkspace(activeBatch.id))
                }
                className="w-full rounded-lg border border-border bg-input px-2.5 py-1.5 text-xs text-text outline-none disabled:opacity-50"
              >
                {availableResolutions.length === 0 ? (
                  <option value="">Indisponível</option>
                ) : (
                  <>
                    <option value="">Padrão</option>
                    {availableResolutions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">Aprovação da imagem</label>
              <select
                value={activeBatch.approvalPolicy}
                onChange={(e) =>
                  void api.flowVideo
                    .updateBatch({
                      batchId: activeBatch.id,
                      patch: { approvalPolicy: e.target.value as FlowVideoApprovalPolicy },
                    })
                    .then(() => refreshWorkspace(activeBatch.id))
                }
                className="w-full rounded-lg border border-border bg-input px-2.5 py-1.5 text-xs text-text outline-none"
              >
                <option value="manual">Manual (espera decisão)</option>
                <option value="auto_first_valid">Auto: 1ª imagem válida</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">Sequência do lote</label>
              <select
                value={activeBatch.batchWaitPolicy}
                onChange={(e) =>
                  void api.flowVideo
                    .updateBatch({
                      batchId: activeBatch.id,
                      patch: { batchWaitPolicy: e.target.value as FlowVideoBatchWaitPolicy },
                    })
                    .then(() => refreshWorkspace(activeBatch.id))
                }
                className="w-full rounded-lg border border-border bg-input px-2.5 py-1.5 text-xs text-text outline-none"
              >
                <option value="wait_batch">Lote espera aprovação</option>
                <option value="continue_others">Outras cenas continuam</option>
              </select>
            </div>
          </div>

          {/* Linha extra de variantes de imagem / concorrência / aviso de capacidade */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted">
            <div className="flex flex-wrap items-center gap-3">
              {activeBatch.mode !== 'direct_video' && (
                <label className="inline-flex items-center gap-1.5">
                  <span>Imagens por cena:</span>
                  <select
                    value={defaultSettings?.imageVariants ?? 1}
                    disabled={(capabilities?.image.maxVariants ?? 1) <= 1}
                    onChange={(e) =>
                      void api.flowVideo
                        .updateBatch({
                          batchId: activeBatch.id,
                          patch: {
                            defaultSettings: {
                              ...activeBatch.defaultSettings,
                              imageVariants: Number(e.target.value) || 1,
                            },
                          },
                        })
                        .then(() => refreshWorkspace(activeBatch.id))
                    }
                    className="rounded-md border border-border bg-input px-2 py-0.5 text-xs text-text disabled:opacity-50"
                  >
                    {Array.from({ length: Math.max(1, capabilities?.image.maxVariants ?? 1) }, (_, i) => i + 1).map(
                      (v) => (
                        <option key={v} value={v}>
                          x{v}
                        </option>
                      ),
                    )}
                  </select>
                </label>
              )}

              <span>Imagens avulsas: até {resolveFlowImageOnlyConcurrency(capabilities, activeBatch)} por vez</span>
              <label className="inline-flex items-center gap-1.5">
                <span>Vídeos e animações:</span>
                <select
                  value={activeBatch.concurrency}
                  disabled={(capabilities?.maxConcurrency ?? 1) <= 1}
                  onChange={(e) =>
                    void api.flowVideo
                      .updateBatch({
                        batchId: activeBatch.id,
                        patch: { concurrency: Number(e.target.value) || 1 },
                      })
                      .then(() => refreshWorkspace(activeBatch.id))
                  }
                  className="rounded-md border border-border bg-input px-2 py-0.5 text-xs text-text disabled:opacity-50"
                >
                  {Array.from({ length: Math.max(1, capabilities?.maxConcurrency ?? 1) }, (_, i) => i + 1).map(
                    (c) => (
                      <option key={c} value={c}>
                        {c} por vez
                      </option>
                    ),
                  )}
                </select>
              </label>

              {!capabilities?.supportsPriority && (
                <span className="text-muted-2">Prioridade: não exposta pelo provedor</span>
              )}
              {capabilities?.requiresUploadRightsConsent && (
                <span className="inline-flex items-center gap-1 rounded bg-accent/10 px-2 py-0.5 text-accent">
                  <ShieldCheck className="h-3 w-3" />
                  Direitos de upload por referência (padrão seguro: desativado)
                </span>
              )}
            </div>

            <span>
              Ordem sequencial: Cena 01 → Cena 02 → Cena 03 · Limite de refs:{' '}
              <strong className="text-text">{capabilities?.maxReferenceImages ?? 0}</strong>
            </span>
          </div>

          {/* Mapeamento explícito Projeto Atlas <-> Projeto no Google Flow + Saldo/Créditos */}
          {capabilities?.requiresFlowProjectSelection && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-soft bg-bg/50 px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                <FolderKanban className="h-4 w-4 shrink-0 text-muted" />
                <span className="font-semibold text-text">Projeto destino no Google Flow:</span>
                <select
                  value={
                    activeBatch.flowProjectMode === 'create_new'
                      ? '__create_new__'
                      : activeBatch.flowProjectMode === 'existing' && activeBatch.flowProjectId
                        ? activeBatch.flowProjectId
                        : ''
                  }
                  onChange={(e) => {
                    const val = e.target.value
                    const flowProjects = flowProjectsManual ?? capabilities.flowProjects ?? []
                    let patch: {
                      flowProjectMode: FlowVideoBatchFlowProjectMode
                      flowProjectId: string | null
                      flowProjectTitle: string | null
                    }
                    if (val === '__create_new__') {
                      patch = {
                        flowProjectMode: 'create_new',
                        flowProjectId: null,
                        flowProjectTitle: activeBatch.flowProjectTitle || workspace.projectName,
                      }
                    } else if (val) {
                      const found = flowProjects.find((p) => p.id === val)
                      patch = {
                        flowProjectMode: 'existing',
                        flowProjectId: val,
                        flowProjectTitle: found?.title ?? val,
                      }
                    } else {
                      patch = {
                        flowProjectMode: 'unspecified',
                        flowProjectId: null,
                        flowProjectTitle: null,
                      }
                    }
                    void api.flowVideo
                      .updateBatch({ batchId: activeBatch.id, patch })
                      .then(() => refreshWorkspace(activeBatch.id))
                  }}
                  className="min-w-[220px] max-w-xs rounded-lg border border-border bg-input px-2.5 py-1 text-xs text-text outline-none focus:border-accent"
                >
                  <option value="">Selecionar explicitamente (obrigatório)</option>
                  {(flowProjectsManual ?? capabilities.flowProjects ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title || p.id}
                    </option>
                  ))}
                  <option value="__create_new__">+ Criar novo projeto no Google Flow</option>
                </select>

                {activeBatch.flowProjectMode === 'create_new' && (
                  <input
                    value={activeBatch.flowProjectTitle ?? workspace.projectName}
                    onChange={(e) =>
                      void api.flowVideo
                        .updateBatch({
                          batchId: activeBatch.id,
                          patch: {
                            flowProjectMode: 'create_new',
                            flowProjectTitle: e.target.value,
                          },
                        })
                        .then(() => refreshWorkspace(activeBatch.id))
                    }
                    placeholder="Nome do novo projeto no Flow"
                    className="w-48 rounded-lg border border-border bg-input px-2.5 py-1 text-xs text-text outline-none focus:border-accent"
                  />
                )}

                <Button
                  type="button"
                  variant="ghost"
                  disabled={loadingFlowProjects}
                  icon={<RefreshCw className={cn('h-3 w-3', loadingFlowProjects && 'animate-spin')} />}
                  onClick={() => {
                    setLoadingFlowProjects(true)
                    void api.flowVideo
                      .listFlowProjects()
                      .then((list) => {
                        setFlowProjectsManual(list)
                        push(`${list.length} projeto(s) carregado(s) do Google Flow.`, 'success')
                      })
                      .catch((err) => pushError(err, 'Não foi possível listar projetos do FlowPilot.'))
                      .finally(() => setLoadingFlowProjects(false))
                  }}
                >
                  Atualizar projetos
                </Button>
              </div>

              {capabilities.credits && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                  <Coins className="h-3.5 w-3.5 text-muted" />
                  <span>
                    Limite/job: <strong className="text-text">{capabilities.credits.maxCreditsPerJob}</strong>
                  </span>
                  <span>
                    Restante mês: <strong className="text-text">{capabilities.credits.remaining}</strong>
                  </span>
                  {capabilities.credits.flowBalance && (
                    <span>
                      Saldo Flow: <strong className="text-accent">{capabilities.credits.flowBalance.credits}</strong>
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* PAINEL SUPERIOR EM 2 COLUNAS: IMPORTAÇÃO EM LOTE + REFERÊNCIAS SINCRONIZADAS COM IMAGES */}
      {activeBatch && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {/* Importar / Colar múltiplos prompts */}
          <section className="flex flex-col gap-2.5 rounded-2xl border border-border-soft bg-card/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-muted" />
                <h3 className="text-sm font-semibold text-text">Importar Prompts em Lote</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  icon={<FileUp className="h-3.5 w-3.5" />}
                  onClick={() => void handleImportFile()}
                >
                  Importar TXT/JSON
                </Button>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                  <input
                    type="checkbox"
                    checked={replaceOnImport}
                    onChange={(e) => setReplaceOnImport(e.target.checked)}
                    className="accent-accent"
                  />
                  Substituir cenas atuais
                </label>
              </div>
            </div>

            <textarea
              value={batchPromptText}
              onChange={(e) => setBatchPromptText(e.target.value)}
              rows={5}
              spellCheck={false}
              placeholder={
                '1- [cantor] cantando sob luz quente em [cenario]\n\n2- IMAGEM: [banda] no palco com [microfone]\nMOVIMENTO: Câmera desliza devagar da esquerda para a direita\n\nou cole JSON / documento CENA 01'
              }
              className="min-h-[112px] w-full resize-y rounded-xl border border-border bg-input px-3 py-2 font-mono text-xs leading-relaxed text-text placeholder:text-muted-2 focus:border-accent focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-muted-2">
                Preserva quebras de linha e converte em cenas numeradas. Suporta tags <code className="text-text">[cantor]</code>, <code className="text-text">[banda]</code>, <code className="text-text">[cenario]</code>, <code className="text-text">[microfone]</code>.
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => void handleAddSingleScene()}
                >
                  + Cena vazia
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  disabled={!batchPromptText.trim()}
                  onClick={() => void handleImportPromptsText(batchPromptText, 'Texto colado')}
                >
                  Converter em cenas
                </Button>
              </div>
            </div>
          </section>

          {/* Painel de Referências Sincronizadas com a aba Images */}
          <section className="flex flex-col gap-2.5 rounded-2xl border border-border-soft bg-card/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-muted" />
                <h3 className="text-sm font-semibold text-text">
                  Referências sincronizadas da aba Images ({images.length})
                </h3>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => void api.flowVideo.syncImages(workspace.projectId).then(() => refreshWorkspace())}
                >
                  Sincronizar
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setImageBrowserTarget({ kind: 'batch_ref' })}
                >
                  Navegar na Images
                </Button>
                <Button type="button" variant="ghost" onClick={() => onNavigateTab('images')}>
                  Abrir Images
                </Button>
              </div>
            </div>

            {activeBatch.mode === 'direct_video' && capabilities && !capabilities.directVideo.supportsReferenceImages && (
              <div className="rounded-xl border border-amber-500/35 bg-warning-subtle/40 px-3 py-2 text-xs text-amber-200">
                O modo <strong>Vídeo Direto</strong> deste provedor não aceita imagens de referência. Mude para <strong>Imagem + Animar</strong> ou <strong>Misto</strong> para usá-las.
              </div>
            )}

            {images.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-border-soft px-4 py-6 text-center text-xs text-muted">
                Nenhuma referência cadastrada na aba Images deste projeto ainda. Adicione fotos em Images para reutilizá-las aqui sem reupload.
              </div>
            ) : (
              <div className="grid max-h-[176px] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {images.map((item) => {
                  const thumb = atlasFlowMediaUrl(item.localPath)
                  const isEff = batchScopedRefs?.effective.some((e) => e.item.id === item.id) ?? false
                  const disabledByDirect =
                    activeBatch.mode === 'direct_video' &&
                    capabilities !== null &&
                    !capabilities.directVideo.supportsReferenceImages
                  const isAutoApproved = item.approvalStatus === 'approved' || item.reusable

                  return (
                    <div
                      key={item.id}
                      className={cn(
                        'flex items-center gap-2.5 rounded-xl border p-2 transition',
                        isEff
                          ? 'border-accent/50 bg-accent/10'
                          : 'border-border-soft bg-bg/40',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onPreviewMedia({
                            kind: 'image',
                            title: item.name,
                            filePath: item.localPath,
                            subtitle: `Tipo: ${item.type} · Estado: ${item.approvalStatus}`,
                          })
                        }
                        className="relative h-12 w-16 shrink-0 overflow-hidden rounded-lg border border-border bg-elevated"
                        title="Ampliar imagem"
                      >
                        {thumb && <img src={thumb} alt={item.name} className="h-full w-full object-cover" />}
                      </button>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-text">{item.name}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px]">
                          <span className="rounded bg-elevated px-1.5 py-0.5 text-muted">{item.type}</span>
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5',
                              item.approvalStatus === 'approved'
                                ? 'bg-accent/20 text-accent'
                                : item.approvalStatus === 'rejected'
                                  ? 'bg-danger-subtle text-danger'
                                  : 'bg-elevated text-muted-2',
                            )}
                          >
                            {item.approvalStatus === 'approved'
                              ? 'Aprovada'
                              : item.approvalStatus === 'rejected'
                                ? 'Rejeitada'
                                : 'Pendente'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1">
                        <button
                          type="button"
                          disabled={disabledByDirect || !item.exists}
                          onClick={() => void handleToggleBatchRef(item)}
                          title={
                            !isAutoApproved && !isEff
                              ? 'Item não aprovado automaticamente — clique para incluir conscientemente no padrão do lote'
                              : isEff
                                ? 'Remover do padrão do lote'
                                : 'Incluir no padrão do lote'
                          }
                          className={cn(
                            'rounded-lg border px-2 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40',
                            isEff
                              ? 'border-accent/50 bg-accent text-on-accent'
                              : 'border-border bg-elevated text-muted hover:text-text',
                          )}
                        >
                          {isEff ? 'No lote ✓' : 'Usar'}
                        </button>
                        {capabilities?.requiresUploadRightsConsent && (
                          <button
                            type="button"
                            onClick={() =>
                              void api.flowVideo
                                .updateImageMeta({
                                  imageId: item.id,
                                  patch: { uploadRightsConsented: !item.uploadRightsConsented },
                                })
                                .then(() => refreshWorkspace(activeBatch.id))
                            }
                            title="Consentimento explícito dos termos de direitos de upload desta referência no Google Flow"
                            className={cn(
                              'rounded px-1.5 py-0.5 text-[10px] font-medium transition',
                              item.uploadRightsConsented
                                ? 'bg-accent/20 text-accent'
                                : 'bg-warning-subtle text-warning hover:opacity-90',
                            )}
                          >
                            {item.uploadRightsConsented ? 'Direitos ✓' : 'Autorizar upload'}
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* BARRA DE FILTROS E AÇÕES EM LOTE */}
      {activeBatch && (
        <section className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border-soft bg-card/60 px-3.5 py-2.5">
          {/* Filtros */}
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_LABELS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={cn(
                  'rounded-lg px-2.5 py-1 text-xs font-medium transition',
                  filter === f.id
                    ? 'bg-accent text-on-accent'
                    : 'bg-elevated/70 text-muted hover:bg-hover hover:text-text',
                )}
              >
                {f.label} ({countsByFilter[f.id]})
              </button>
            ))}
          </div>

          {/* Ações em lote */}
          <div className="flex flex-wrap items-center gap-2">
            {selectedSceneIds.length > 0 && (
              <Button
                type="button"
                variant="danger"
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => setConfirmDeleteOpen(true)}
              >
                Excluir ({selectedSceneIds.length})
              </Button>
            )}

            {activeBatch.status === 'running' ? (
              <Button
                type="button"
                variant="secondary"
                icon={<Pause className="h-3.5 w-3.5" />}
                onClick={() => void api.flowVideo.pauseBatch(activeBatch.id).then(() => refreshWorkspace(activeBatch.id))}
              >
                Pausar fila
              </Button>
            ) : activeBatch.status === 'paused' ? (
              <Button
                type="button"
                variant="primary"
                icon={<Play className="h-3.5 w-3.5" />}
                onClick={() => void api.flowVideo.resumeBatch(activeBatch.id).then(() => refreshWorkspace(activeBatch.id))}
              >
                Continuar
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                icon={<Play className="h-3.5 w-3.5" />}
                disabled={activeBatch.scenes.length === 0 || busyAction}
                onClick={() => openStartConfirmation(undefined)}
              >
                Iniciar lote
              </Button>
            )}

            <Button
              type="button"
              variant="secondary"
              icon={<Square className="h-3.5 w-3.5" />}
              disabled={
                !activeBatch.scenes.some(
                  (s) =>
                    s.status === 'queued' ||
                    s.status === 'paused' ||
                    (capabilities?.supportsCancelJob &&
                      (s.status === 'generating_image' || s.status === 'generating_video')),
                )
              }
              onClick={() =>
                void api.flowVideo
                  .cancelPendingOrActive({ batchId: activeBatch.id })
                  .then(() => refreshWorkspace(activeBatch.id))
              }
              title={
                capabilities?.supportsCancelJob
                  ? 'Cancelar tarefas não iniciadas e jobs ativos suportados'
                  : 'Cancelar tarefas ainda não iniciadas (provedor atual não suporta cancelar job em execução)'
              }
            >
              Cancelar fila
            </Button>

            <Button
              type="button"
              variant="secondary"
              icon={<RotateCcw className="h-3.5 w-3.5" />}
              disabled={countsByFilter.failed === 0}
              onClick={() =>
                openStartConfirmation(
                  activeBatch.scenes.filter((s) => s.status === 'failed').map((s) => s.id),
                )
              }
            >
              Regenerar falhas ({countsByFilter.failed})
            </Button>

            <Button
              type="button"
              variant="ghost"
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={() => onNavigateTab('downloads')}
            >
              Exportar / Downloads
            </Button>
          </div>
        </section>
      )}

      {/* LISTA DE CENAS */}
      {activeBatch && (
        <section className="space-y-3">
          {filteredScenes.length === 0 ? (
            <div className="flex min-h-[200px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border-soft bg-card/30 px-6 py-10 text-center">
              <Film className="h-7 w-7 text-muted-2" />
              <p className="text-sm font-medium text-text">
                {activeBatch.scenes.length === 0
                  ? 'Nenhuma cena neste lote ainda'
                  : 'Nenhuma cena corresponde ao filtro selecionado'}
              </p>
              <p className="max-w-md text-xs text-muted">
                Cole múltiplos prompts acima ou clique em &ldquo;+ Cena vazia&rdquo; para montar seu lote de vídeos.
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {filteredScenes.map((scene) => {
                const badge = SCENE_STATUS_BADGE[scene.status]
                const scoped = resolveScopedReferences({
                  projectImages: images,
                  batchOverride: activeBatch.batchRefOverrides,
                  sceneOverride: scene.refOverrides,
                  promptTexts: [scene.imagePrompt, scene.motionPrompt, scene.videoPrompt],
                })
                const refsAllowedForScene =
                  scene.mode === 'direct_video'
                    ? Boolean(capabilities?.directVideo.supportsReferenceImages)
                    : !scene.useApprovedImageId && Boolean(capabilities?.image.supportsReferenceImages)

                const generatedImages = scene.assets.filter((a) => a.kind === 'generated_image')
                const generatedVideos = scene.assets.filter((a) => a.kind !== 'generated_image')
                const selectedImg =
                  generatedImages.find((a) => a.id === scene.selectedImageAssetId) ?? generatedImages[0] ?? null
                const approvedOriginImg = scene.useApprovedImageId
                  ? imagesById.get(scene.useApprovedImageId) ?? null
                  : null
                const selectedVid =
                  generatedVideos.find((a) => a.id === scene.selectedVideoAssetId) ?? generatedVideos[0] ?? null
                const hasReconciliation = scene.jobs.some((j) => j.reconciliationRequired)
                const isSelected = selectedSceneIds.includes(scene.id)

                return (
                  <li
                    key={scene.id}
                    className={cn(
                      'rounded-2xl border bg-card/70 p-3.5 transition',
                      isSelected ? 'border-accent/60' : 'border-border-soft',
                    )}
                  >
                    {/* CABEÇALHO DO CARTÃO DA CENA */}
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => {
                            setSelectedSceneIds((prev) =>
                              e.target.checked ? [...prev, scene.id] : prev.filter((id) => id !== scene.id),
                            )
                          }}
                          className="accent-accent"
                          aria-label={`Selecionar Cena ${scene.sceneNumber}`}
                        />
                        <span className="rounded-lg bg-elevated px-2.5 py-1 text-xs font-bold tracking-wide text-text">
                          Cena {String(scene.sceneNumber).padStart(2, '0')}
                        </span>

                        {/* Seletor por cena (editável sempre no modo Misto, ou visível como badge) */}
                        {activeBatch.mode === 'mixed' ? (
                          <div className="inline-flex rounded-lg border border-border-soft bg-bg/60 p-0.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() =>
                                void api.flowVideo
                                  .updateScene({ sceneId: scene.id, patch: { mode: 'direct_video' } })
                                  .then(() => refreshWorkspace(activeBatch.id))
                              }
                              className={cn(
                                'rounded-md px-2 py-0.5 font-medium transition',
                                scene.mode === 'direct_video'
                                  ? 'bg-accent text-on-accent'
                                  : 'text-muted hover:text-text',
                              )}
                            >
                              Vídeo direto
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void api.flowVideo
                                  .updateScene({ sceneId: scene.id, patch: { mode: 'image_then_animate' } })
                                  .then(() => refreshWorkspace(activeBatch.id))
                              }
                              className={cn(
                                'rounded-md px-2 py-0.5 font-medium transition',
                                scene.mode === 'image_then_animate'
                                  ? 'bg-accent text-on-accent'
                                  : 'text-muted hover:text-text',
                              )}
                            >
                              Imagem + animar
                            </button>
                          </div>
                        ) : (
                          <span className="rounded-md bg-bg/70 px-2 py-0.5 text-[11px] text-muted">
                            {scene.mode === 'direct_video' ? 'Vídeo direto' : 'Imagem + animar'}
                          </span>
                        )}

                        <span className={cn('rounded-full px-2.5 py-0.5 text-[11px]', badge.className)}>
                          {badge.label}
                        </span>

                        {(selectedImg?.isMock || selectedVid?.isMock) && (
                          <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-amber-300">
                            SIMULADO
                          </span>
                        )}
                      </div>

                      {/* Ações da cena */}
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleMoveScene(scene.id, -1)}
                          className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-text"
                          title="Mover para cima"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleMoveScene(scene.id, 1)}
                          className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-text"
                          title="Mover para baixo"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void api.flowVideo
                              .duplicateScene(scene.id)
                              .then(() => refreshWorkspace(activeBatch.id))
                          }
                          className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-text"
                          title="Duplicar cena"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void api.flowVideo
                              .regenerateScene({
                                sceneId: scene.id,
                                target: 'auto',
                                confirmedPaidRun: !capabilities?.isMock,
                              })
                              .then(() => refreshWorkspace(activeBatch.id))
                              .catch((err) => pushError(err, 'Falha ao regenerar cena.'))
                          }
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted hover:bg-hover hover:text-text"
                          title="Gerar/regenerar esta cena"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Gerar cena
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSceneIds([scene.id])
                            setConfirmDeleteOpen(true)
                          }}
                          className="rounded-lg p-1.5 text-muted hover:bg-danger-subtle hover:text-danger"
                          title="Remover cena"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* CORPO EM 2 COLUNAS: PROMPTS & REFS À ESQUERDA + PREVIEWS À DIREITA */}
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
                      {/* Prompts + Atalhos + Referências Efetivas */}
                      <div className="space-y-2.5">
                        {scene.mode === 'direct_video' ? (
                          <div>
                            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                              <label className="text-xs font-medium text-muted">Prompt de Vídeo Direto</label>
                              <div className="flex flex-wrap gap-1">
                                {SHORTCUT_TAGS.map((tag) => (
                                  <button
                                    key={tag}
                                    type="button"
                                    onClick={() =>
                                      void api.flowVideo
                                        .updateScene({
                                          sceneId: scene.id,
                                          patch: {
                                            videoPrompt: `${scene.videoPrompt}${scene.videoPrompt ? ' ' : ''}[${tag}]`,
                                          },
                                        })
                                        .then(() => refreshWorkspace(activeBatch.id))
                                    }
                                    className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[10.5px] text-accent hover:bg-hover"
                                  >
                                    [{tag}]
                                  </button>
                                ))}
                              </div>
                            </div>
                            <BufferedPromptArea
                              value={scene.videoPrompt}
                              onCommit={(val) =>
                                void api.flowVideo
                                  .updateScene({ sceneId: scene.id, patch: { videoPrompt: val } })
                                  .then(() => refreshWorkspace(activeBatch.id))
                              }
                              placeholder="Descreva a cena de vídeo (ação, câmera, iluminação, ambiente)…"
                            />
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <div>
                              <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                                <label className="text-xs font-medium text-muted">
                                  1. Prompt da Imagem
                                </label>
                                <div className="flex flex-wrap gap-1">
                                  {SHORTCUT_TAGS.map((tag) => (
                                    <button
                                      key={tag}
                                      type="button"
                                      onClick={() =>
                                        void api.flowVideo
                                          .updateScene({
                                            sceneId: scene.id,
                                            patch: {
                                              imagePrompt: `${scene.imagePrompt}${scene.imagePrompt ? ' ' : ''}[${tag}]`,
                                            },
                                          })
                                          .then(() => refreshWorkspace(activeBatch.id))
                                      }
                                      className="rounded bg-elevated px-1 py-0.5 font-mono text-[10px] text-accent hover:bg-hover"
                                    >
                                      [{tag}]
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <BufferedPromptArea
                                value={scene.imagePrompt}
                                disabled={Boolean(scene.useApprovedImageId)}
                                onCommit={(val) =>
                                  void api.flowVideo
                                    .updateScene({
                                      sceneId: scene.id,
                                      patch: { imagePrompt: val },
                                    })
                                    .then(() => refreshWorkspace(activeBatch.id))
                                }
                                placeholder={
                                  scene.useApprovedImageId
                                    ? 'Usando imagem já aprovada da aba Images (criação de imagem pulada)'
                                    : 'Descreva o frame inicial com [cantor], [cenario]…'
                                }
                              />
                              <div className="mt-1 flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setImageBrowserTarget({ kind: 'approved_source', sceneId: scene.id })
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                                >
                                  <Sparkles className="h-3 w-3" />
                                  {scene.useApprovedImageId
                                    ? 'Trocar imagem aprovada'
                                    : 'Usar imagem já aprovada da aba Images'}
                                </button>
                                {scene.useApprovedImageId && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void api.flowVideo
                                        .updateScene({
                                          sceneId: scene.id,
                                          patch: { useApprovedImageId: null },
                                        })
                                        .then(() => refreshWorkspace(activeBatch.id))
                                    }
                                    className="text-[11px] text-muted-2 hover:text-text"
                                  >
                                    (voltar a gerar imagem)
                                  </button>
                                )}
                              </div>
                            </div>

                            <div>
                              <label className="mb-1 block text-xs font-medium text-muted">
                                2. Prompt de Movimento / Animação
                              </label>
                              <BufferedPromptArea
                                value={scene.motionPrompt}
                                onCommit={(val) =>
                                  void api.flowVideo
                                    .updateScene({
                                      sceneId: scene.id,
                                      patch: { motionPrompt: val },
                                    })
                                    .then(() => refreshWorkspace(activeBatch.id))
                                }
                                placeholder="Descreva o movimento de câmera, ação do cantor/banda e ritmo…"
                              />
                            </div>
                          </div>
                        )}

                        {/* Referências efetivas da cena (Cena > Lote > Projeto) */}
                        <div className="rounded-xl border border-border-soft bg-bg/40 p-2.5">
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-muted">
                              Referências efetivas ({scoped.effective.length})
                              {!refsAllowedForScene && (
                                <span className="ml-1.5 font-normal text-amber-300">
                                  · {scene.useApprovedImageId ? 'Usando imagem aprovada fixa' : 'Desabilitado no modo Direto neste provedor'}
                                </span>
                              )}
                            </span>
                            <div className="flex items-center gap-2">
                              {scoped.inheritedExcludedIds.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void api.flowVideo
                                      .updateScene({
                                        sceneId: scene.id,
                                        patch: {
                                          refOverrides: {
                                            ...scene.refOverrides,
                                            excludeIds: [],
                                          },
                                        },
                                      })
                                      .then(() => refreshWorkspace(activeBatch.id))
                                  }
                                  className="text-[11px] text-muted-2 hover:text-text"
                                >
                                  Restaurar herdadas
                                </button>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                disabled={!refsAllowedForScene}
                                onClick={() => setImageBrowserTarget({ kind: 'scene_ref', sceneId: scene.id })}
                                className="px-2 py-1 text-[11px]"
                              >
                                + Escolher da Images
                              </Button>
                            </div>
                          </div>

                          {scoped.unresolvedPromptTags.length > 0 && (
                            <p className="mb-1.5 text-[11px] text-amber-300">
                              Marcadores sem imagem aprovada na aba Images:{' '}
                              {scoped.unresolvedPromptTags.map((t) => `[${t}]`).join(', ')} (não serão enviados como upload textual).
                            </p>
                          )}

                          {scoped.effective.length === 0 ? (
                            <p className="text-[11px] text-muted-2">Nenhuma referência vinculada a esta cena.</p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {scoped.effective.map(({ item, sourceScope, availableOnDisk }) => {
                                const thumb = atlasFlowMediaUrl(item.localPath)
                                const liveItem = imagesById.get(item.id)
                                const scopeLabel =
                                  sourceScope === 'scene'
                                    ? 'Cena'
                                    : sourceScope === 'batch'
                                      ? 'Lote'
                                      : sourceScope === 'prompt_tag'
                                        ? 'Tag'
                                        : 'Projeto'
                                return (
                                  <div
                                    key={item.id}
                                    className={cn(
                                      'inline-flex items-center gap-1.5 rounded-lg border px-1.5 py-1 text-[11px]',
                                      availableOnDisk
                                        ? 'border-border bg-elevated/80 text-text'
                                        : 'border-red-500/40 bg-danger-subtle text-danger',
                                    )}
                                  >
                                    {thumb && (
                                      <img
                                        src={thumb}
                                        alt={item.name}
                                        className="h-5 w-5 rounded object-cover"
                                      />
                                    )}
                                    <span className="max-w-[120px] truncate">{item.name}</span>
                                    <span className="rounded bg-bg/70 px-1 text-[9.5px] text-muted">
                                      {scopeLabel}
                                    </span>
                                    {liveItem && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleToggleSceneRef(
                                            scene,
                                            liveItem,
                                            true,
                                            sourceScope !== 'scene',
                                          )
                                        }
                                        className="rounded p-0.5 text-muted-2 hover:text-text"
                                        title="Remover/limpar desta cena"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* PREVIEWS: IMAGEM À ESQUERDA + VÍDEO À DIREITA */}
                      <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-border-soft bg-bg/40 p-3">
                        <div
                          className={cn(
                            'grid gap-2.5',
                            scene.mode === 'image_then_animate' ? 'grid-cols-2' : 'grid-cols-1',
                          )}
                        >
                          {/* Prévia da Imagem (Modalidade Imagem + Animar) */}
                          {scene.mode === 'image_then_animate' && (
                            <div className="flex flex-col gap-1.5">
                              <div className="flex items-center justify-between text-[11px] font-medium text-muted">
                                <span>Imagem de origem</span>
                                {generatedImages.length > 1 && (
                                  <span>{generatedImages.length} versões</span>
                                )}
                              </div>
                              <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-border bg-elevated">
                                {approvedOriginImg ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onPreviewMedia({
                                        kind: 'image',
                                        title: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · Imagem aprovada`,
                                        filePath: approvedOriginImg.localPath,
                                      })
                                    }
                                    className="h-full w-full"
                                  >
                                    <img
                                      src={atlasFlowMediaUrl(approvedOriginImg.localPath) ?? undefined}
                                      alt={approvedOriginImg.name}
                                      className="h-full w-full object-cover"
                                    />
                                  </button>
                                ) : selectedImg ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onPreviewMedia({
                                        kind: 'image',
                                        title: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · Imagem v${selectedImg.version}`,
                                        filePath: selectedImg.filePath,
                                        isMock: selectedImg.isMock,
                                        asset: selectedImg,
                                        sceneId: scene.id,
                                      })
                                    }
                                    className="group relative h-full w-full"
                                  >
                                    <img
                                      src={atlasFlowMediaUrl(selectedImg.filePath) ?? undefined}
                                      alt={`Cena ${scene.sceneNumber}`}
                                      className="h-full w-full object-cover"
                                    />
                                    <span className="absolute bottom-1 right-1 rounded bg-black/75 p-1 text-white opacity-0 transition group-hover:opacity-100">
                                      <Eye className="h-3 w-3" />
                                    </span>
                                  </button>
                                ) : scene.status === 'generating_image' ? (
                                  <div className="flex flex-col items-center gap-1 text-[11px] text-sky-300">
                                    <Loader2 className="h-5 w-5 animate-spin" />
                                    <span>Gerando imagem…</span>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-muted-2">Aguardando imagem</span>
                                )}
                              </div>

                              {/* Seletor de variantes + Aprovação manual */}
                              {generatedImages.length > 0 && !approvedOriginImg && (
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <div className="flex flex-wrap gap-1">
                                    {generatedImages.map((imgAsset) => (
                                      <button
                                        key={imgAsset.id}
                                        type="button"
                                        onClick={() =>
                                          void api.flowVideo
                                            .updateScene({
                                              sceneId: scene.id,
                                              patch: { selectedImageAssetId: imgAsset.id },
                                            })
                                            .then(() => refreshWorkspace(activeBatch.id))
                                        }
                                        className={cn(
                                          'rounded px-1.5 py-0.5 text-[10px] font-medium transition',
                                          selectedImg?.id === imgAsset.id
                                            ? 'bg-accent text-on-accent'
                                            : imgAsset.approvalStatus === 'rejected'
                                              ? 'bg-danger-subtle text-danger line-through'
                                              : 'bg-elevated text-muted hover:text-text',
                                        )}
                                      >
                                        v{imgAsset.version}
                                        {imgAsset.approvalStatus === 'approved' ? ' ✓' : ''}
                                      </button>
                                    ))}
                                  </div>

                                  {selectedImg && (
                                    <div className="flex items-center gap-1">
                                      {selectedImg.approvalStatus !== 'approved' && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void api.flowVideo
                                              .approveSceneImage({
                                                sceneId: scene.id,
                                                assetId: selectedImg.id,
                                              })
                                              .then(() => refreshWorkspace(activeBatch.id))
                                          }
                                          className="inline-flex items-center gap-0.5 rounded bg-accent px-2 py-0.5 text-[10.5px] font-semibold text-on-accent hover:bg-accent-hover"
                                        >
                                          <Check className="h-3 w-3" /> Aprovar e animar
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void api.flowVideo
                                            .rejectSceneImage({
                                              sceneId: scene.id,
                                              assetId: selectedImg.id,
                                            })
                                            .then(() => refreshWorkspace(activeBatch.id))
                                        }
                                        className="rounded bg-elevated px-1.5 py-0.5 text-[10.5px] text-muted hover:bg-danger-subtle hover:text-danger"
                                      >
                                        Rejeitar
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Prévia do Vídeo Final */}
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-center justify-between text-[11px] font-medium text-muted">
                              <span>{scene.mode === 'direct_video' ? 'Vídeo direto' : 'Vídeo animado'}</span>
                              {generatedVideos.length > 1 && <span>{generatedVideos.length} versões</span>}
                            </div>
                            <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-border bg-elevated">
                              {selectedVid ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onPreviewMedia({
                                      kind: 'video',
                                      title: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · Vídeo v${selectedVid.version}`,
                                      filePath: selectedVid.filePath,
                                      isMock: selectedVid.isMock,
                                      asset: selectedVid,
                                      sceneId: scene.id,
                                    })
                                  }
                                  className="group relative h-full w-full bg-black"
                                >
                                  <video
                                    src={atlasFlowMediaUrl(selectedVid.filePath) ?? undefined}
                                    muted
                                    playsInline
                                    preload="metadata"
                                    className="h-full w-full object-cover"
                                  />
                                  <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white transition group-hover:bg-black/50">
                                    <Play className="h-7 w-7 fill-current" />
                                  </span>
                                </button>
                              ) : scene.status === 'generating_video' ? (
                                <div className="flex flex-col items-center gap-1 text-[11px] text-sky-300">
                                  <Loader2 className="h-5 w-5 animate-spin" />
                                  <span>Gerando vídeo…</span>
                                </div>
                              ) : (
                                <span className="text-[11px] text-muted-2">Aguardando vídeo</span>
                              )}
                            </div>

                            {generatedVideos.length > 0 && (
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <div className="flex flex-wrap gap-1">
                                  {generatedVideos.map((vid) => (
                                    <button
                                      key={vid.id}
                                      type="button"
                                      onClick={() =>
                                        void api.flowVideo
                                          .selectSceneVideoVersion({
                                            sceneId: scene.id,
                                            assetId: vid.id,
                                          })
                                          .then(() => refreshWorkspace(activeBatch.id))
                                      }
                                      className={cn(
                                        'rounded px-1.5 py-0.5 text-[10px] font-medium',
                                        selectedVid?.id === vid.id
                                          ? 'bg-accent text-on-accent'
                                          : 'bg-elevated text-muted hover:text-text',
                                      )}
                                    >
                                      v{vid.version}
                                    </button>
                                  ))}
                                </div>
                                {selectedVid && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void api.flowVideo
                                        .exportAsset({ assetId: selectedVid.id })
                                        .then((saved) => {
                                          if (saved) push(`Exportado para ${saved}`, 'success')
                                        })
                                        .catch((e) => pushError(e, 'Falha ao exportar vídeo.'))
                                    }
                                    className="inline-flex items-center gap-1 text-[10.5px] text-accent hover:underline"
                                  >
                                    <Download className="h-3 w-3" /> Baixar
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Reconciliação após reinício ou erro */}
                        {hasReconciliation && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-warning-subtle/40 px-2.5 py-1.5 text-[11px]">
                            <span className="text-amber-200">
                              Tarefa interrompida ao fechar o Atlas. Confirme antes de reenviar.
                            </span>
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() =>
                                void api.flowVideo
                                  .confirmReconciliation({
                                    sceneId: scene.id,
                                    confirmedPaidRun: !capabilities?.isMock,
                                  })
                                  .then(() => refreshWorkspace(activeBatch.id))
                                  .catch((err) => pushError(err, 'Falha na reconciliação.'))
                              }
                            >
                              Confirmar e reenviar
                            </Button>
                          </div>
                        )}

                        {scene.errorMessage && (
                          <p className="rounded-lg bg-danger-subtle/70 px-2.5 py-1.5 text-xs text-danger">
                            {scene.errorMessage}
                          </p>
                        )}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {/* MODAL DE CONFIRMAÇÃO PRÉ-EXECUÇÃO (EVITA CONSUMO DE CRÉDITO SEM CONFIRMAÇÃO) */}
      <Modal
        open={confirmStartOpen}
        title={capabilities?.isMock ? 'Iniciar Lote (Modo Simulado Dev)' : 'Confirmar Geração em Lote no Flow'}
        size="md"
        onClose={() => setConfirmStartOpen(false)}
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setConfirmStartOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={busyAction || !preStartSummary || preStartSummary.total === 0 || preStartSummary.errors.length > 0}
              onClick={() => void handleConfirmStart()}
            >
              {busyAction
                ? 'Iniciando…'
                : capabilities?.isMock
                  ? 'Executar no Modo Simulado'
                  : 'Confirmar e iniciar geração'}
            </Button>
          </>
        }
      >
        {preStartSummary && (
          <div className="space-y-3 text-sm">
            <div className="rounded-xl border border-border-soft bg-bg/50 p-3 text-xs space-y-1.5">
              <p>
                <strong>Cenas a executar:</strong> {preStartSummary.total}
              </p>
              <p>
                <strong>Vídeo direto:</strong> {preStartSummary.directCount} cena(s)
              </p>
              <p>
                <strong>Criar imagem + animar:</strong> {preStartSummary.i2vNewImgCount} cena(s)
              </p>
              <p>
                <strong>Animar imagem já aprovada (pula Fase 1):</strong> {preStartSummary.i2vApprovedCount} cena(s)
              </p>
              <p>
                <strong>Provedor ativo:</strong>{' '}
                <span className={capabilities?.isMock ? 'text-amber-300 font-semibold' : 'text-accent font-semibold'}>
                  {capabilities?.providerLabel}
                </span>
              </p>
              {!capabilities?.isMock && activeBatch && (
                <p>
                  <strong>Projeto destino no Flow:</strong>{' '}
                  {activeBatch.flowProjectMode === 'create_new'
                    ? `Criar novo ("${activeBatch.flowProjectTitle || workspace.projectName}")`
                    : activeBatch.flowProjectId
                      ? activeBatch.flowProjectTitle || activeBatch.flowProjectId
                      : 'Não selecionado'}
                </p>
              )}
              {!capabilities?.isMock && preStartSummary.estimatedCredits !== null && (
                <p>
                  <strong>Estimativa de créditos:</strong>{' '}
                  <span className="font-semibold text-accent">
                    ~{preStartSummary.estimatedCredits} crédito(s)
                    {preStartSummary.estimatePartial ? ' (parcial — confira modelos sem tabela)' : ''}
                  </span>
                </p>
              )}
            </div>

            {!capabilities?.isMock && (
              <p className="rounded-xl border border-amber-500/35 bg-warning-subtle/40 p-3 text-xs text-amber-200">
                Esta operação enviará solicitações reais ao controlador Flow configurado e poderá consumir créditos da sua conta. Custos exatos dependem da sua sessão no Google Flow.
              </p>
            )}

            {preStartSummary.errors.length > 0 && (
              <div className="space-y-1 rounded-xl border border-red-500/35 bg-danger-subtle/50 p-3 text-xs text-danger">
                <p className="font-semibold">Corrija antes de iniciar:</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {preStartSummary.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* CONFIRMAÇÃO DE EXCLUSÃO */}
      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Remover cenas selecionadas"
        message={`Deseja remover ${selectedSceneIds.length} cena(s) deste lote? Arquivos já gerados em disco não serão apagados automaticamente.`}
        confirmLabel="Remover"
        tone="danger"
        onConfirm={() => void handleDeleteSelectedScenes()}
        onClose={() => setConfirmDeleteOpen(false)}
      />

      {/* NAVEGADOR DA ABA IMAGES */}
      <FlowApprovedImagesBrowserModal
        open={Boolean(imageBrowserTarget)}
        title={
          imageBrowserTarget?.kind === 'approved_source'
            ? 'Escolher imagem já aprovada da aba Images para animar'
            : 'Selecionar referência da aba Images'
        }
        images={images}
        onlyApproved={imageBrowserTarget?.kind === 'approved_source'}
        onClose={() => setImageBrowserTarget(null)}
        onSelect={(item) => {
          if (!imageBrowserTarget || !activeBatch) return
          if (imageBrowserTarget.kind === 'approved_source') {
            void api.flowVideo
              .updateScene({
                sceneId: imageBrowserTarget.sceneId,
                patch: { useApprovedImageId: item.id },
              })
              .then(() => refreshWorkspace(activeBatch.id))
            push('Imagem aprovada vinculada — Fase 1 será pulada.', 'success')
          } else if (imageBrowserTarget.kind === 'batch_ref') {
            void handleToggleBatchRef(item)
          } else if (imageBrowserTarget.kind === 'scene_ref') {
            const scene = activeBatch.scenes.find((s) => s.id === imageBrowserTarget.sceneId)
            if (scene) {
              void handleToggleSceneRef(scene, item, false, false)
            }
          }
        }}
      />
    </div>
  )
}
