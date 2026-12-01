import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  Check,
  Clapperboard,
  Clock,
  Compass,
  Cpu,
  Download,
  Film,
  FolderOpen,
  Images,
  LayoutDashboard,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  Settings2,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react'
import { MUSIC_AI_STUDIO_PATH } from '@shared/workspaceCapabilities'
import type {
  AiStudioIpcProvidersHealth,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import type { AiStudioAutonomyLevel } from '@shared/aiStudio/types'
import { resolveProductionLtxPreset, type LtxOperationalPresetId } from '@shared/aiStudio/ltxVersionCatalog'
import { getAtlasApi } from '../../../lib/api'
import { useFlowAccountCapabilities } from '../../../lib/flowAccountCapabilitiesStore'
import { FlowAccountCapabilitiesPanel } from '../FlowAccountCapabilitiesPanel'
import { LocalImageThumb } from '../AiStudioMediaPreview'
import {
  StudioButton,
  StudioCollapsible,
  StudioDrawer,
  StudioModal,
  StudioProgressBar,
  StudioStatusBadge,
} from './studioDesign'
import {
  computeProductionProgress,
  formatElapsedFromIso,
  formatTimecode,
  isJobActiveStatus,
  pickProductionThumbnailPath,
  translateAutonomyLevel,
  translateProductionFormat,
  translateProductionState,
  type StudioModuleId,
} from './studioDomain'
import { StudioOverviewModule } from './StudioOverviewModule'
import { StudioMusicAnalysisModule } from './StudioMusicAnalysisModule'
import { StudioCreativeDirectionModule } from './StudioCreativeDirectionModule'
import { StudioReferencesModule } from './StudioReferencesModule'
import { StudioStoryboardModule } from './StudioStoryboardModule'
import { StudioMediaProductionModule } from './StudioMediaProductionModule'
import { StudioEditingModule } from './StudioEditingModule'
import { StudioExportModule } from './StudioExportModule'
import { StudioResourceMonitor } from './StudioResourceMonitor'

const WORKSPACE_MODULES: Array<{
  id: StudioModuleId
  label: string
  icon: typeof LayoutDashboard
}> = [
  { id: 'overview', label: 'Visão Geral', icon: LayoutDashboard },
  { id: 'music', label: 'Análise Musical', icon: Music2 },
  { id: 'direction', label: 'Direção Criativa', icon: Compass },
  { id: 'references', label: 'Referências Visuais', icon: Images },
  { id: 'storyboard', label: 'Storyboard', icon: Clapperboard },
  { id: 'production', label: 'Produção de Mídia', icon: Cpu },
  { id: 'editing', label: 'Edição', icon: Scissors },
  { id: 'export', label: 'Exportação', icon: Download },
]

export function StudioWorkspaceShell({
  snapshot,
  loading,
  onSnapshotChange,
  onSync,
  onNotify,
  onScrollTop,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  loading: boolean
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onSync: () => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onScrollTop?: () => void
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()

  const [activeModule, setActiveModule] = useState<StudioModuleId>('overview')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [pauseBusy, setPauseBusy] = useState(false)
  const [providersHealth, setProvidersHealth] = useState<AiStudioIpcProvidersHealth | null>(null)
  const [checkingHealth, setCheckingHealth] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [deleteDiskFolder, setDeleteDiskFolder] = useState(false)
  const [deletingRun, setDeletingRun] = useState(false)

  // Campos editáveis do drawer de configurações
  const [cfgImageModel, setCfgImageModel] = useState(snapshot.run.imageModel || '')
  const [cfgBrollModel, setCfgBrollModel] = useState(snapshot.run.brollModel || '')
  const [cfgAutonomy, setCfgAutonomy] = useState<AiStudioAutonomyLevel>(snapshot.run.autonomyLevel)
  const [cfgLtxPreset, setCfgLtxPreset] = useState<LtxOperationalPresetId>(
    resolveProductionLtxPreset(snapshot.run.lipsyncWorkflowPreset),
  )

  useEffect(() => {
    setCfgImageModel(snapshot.run.imageModel || '')
    setCfgBrollModel(snapshot.run.brollModel || '')
    setCfgAutonomy(snapshot.run.autonomyLevel)
    setCfgLtxPreset(resolveProductionLtxPreset(snapshot.run.lipsyncWorkflowPreset))
  }, [
    snapshot.run.imageModel,
    snapshot.run.brollModel,
    snapshot.run.autonomyLevel,
    snapshot.run.lipsyncWorkflowPreset,
  ])

  const {
    capabilities,
    loading: loadingFlow,
    refreshingInBackground: refreshingFlowBg,
    imageModelsResponse,
    refresh: refreshFlow,
  } = useFlowAccountCapabilities({
    autoLoad: true,
    selectedImageModelId: snapshot.run.imageModel,
  })

  const refreshProvidersHealth = useCallback(async () => {
    setCheckingHealth(true)
    try {
      const h = await api.aiStudio.checkProvidersHealth()
      setProvidersHealth(h)
    } catch {
      /* silencioso para não poluir toast */
    } finally {
      setCheckingHealth(false)
    }
  }, [api])

  // Consulta inicial leve de provedores quando o usuário abre Configurações ou Produção de Mídia
  useEffect(() => {
    if ((settingsOpen || activeModule === 'production') && !providersHealth && !checkingHealth) {
      void refreshProvidersHealth()
    }
  }, [settingsOpen, activeModule, providersHealth, checkingHealth, refreshProvidersHealth])

  const progress = useMemo(() => computeProductionProgress(snapshot), [snapshot])
  const stateMeta = useMemo(
    () => translateProductionState(snapshot.run.productionState),
    [snapshot.run.productionState],
  )
  const thumbnailPath = useMemo(() => pickProductionThumbnailPath(snapshot), [snapshot])

  const activeJobsCount = useMemo(
    () => snapshot.asyncJobs.filter((j) => isJobActiveStatus(j.status)).length,
    [snapshot.asyncJobs],
  )
  const isActiveWork =
    activeJobsCount > 0 ||
    snapshot.referenceBatch?.status === 'running' ||
    snapshot.sceneFrameBatch?.status === 'running' ||
    Boolean(snapshot.storyboardPlanning?.active) ||
    stateMeta.tone === 'active'
  const isPaused = snapshot.run.productionState === 'paused'

  const elapsedLabel = useMemo(
    () => formatElapsedFromIso(snapshot.run.createdAt, snapshot.run.updatedAt, isActiveWork),
    [snapshot.run.createdAt, snapshot.run.updatedAt, isActiveWork],
  )

  const handleSelectModule = useCallback(
    (next: StudioModuleId) => {
      setActiveModule(next)
      onScrollTop?.()
    },
    [onScrollTop],
  )

  async function handleTogglePause() {
    setPauseBusy(true)
    try {
      const next = isPaused
        ? await api.aiStudio.resumeRun(snapshot.run.id)
        : await api.aiStudio.pauseRun(snapshot.run.id)
      onSnapshotChange(next)
      onNotify(isPaused ? 'Produção retomada.' : 'Produção pausada.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setPauseBusy(false)
    }
  }

  async function handleSaveSettings() {
    setSavingSettings(true)
    try {
      const next = await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        imageModel: cfgImageModel.trim() || null,
        brollModel: cfgBrollModel.trim() || null,
        autonomyLevel: cfgAutonomy,
        lipsyncWorkflowPreset: cfgLtxPreset,
      })
      onSnapshotChange(next)
      onNotify('Configurações da produção atualizadas.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingSettings(false)
    }
  }

  async function handleReviewMemory(memoryId: string, decision: 'confirmed' | 'dismissed') {
    try {
      const next = await api.aiStudio.reviewMemory({
        runId: snapshot.run.id,
        memoryId,
        decision,
      })
      onSnapshotChange(next)
      onNotify(decision === 'confirmed' ? 'Preferência confirmada.' : 'Preferência descartada.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  function getModuleIndicator(id: StudioModuleId): {
    count?: string
    dot?: 'done' | 'active' | 'warning'
  } {
    switch (id) {
      case 'music': {
        const musicRunning =
          snapshot.run.productionState === 'analyzing' ||
          Boolean(
            snapshot.musicAnalysisProgress &&
              snapshot.musicAnalysisProgress.stage !== 'completed' &&
              snapshot.musicAnalysisProgress.stage !== 'failed',
          )
        const musicQcFailed =
          snapshot.track?.musicQualityReport?.passed === false ||
          snapshot.musicAnalysisProgress?.stage === 'failed'
        return {
          dot: musicRunning
            ? 'active'
            : musicQcFailed
              ? 'warning'
              : snapshot.track && snapshot.track.cuts.length > 0
                ? 'done'
                : undefined,
        }
      }
      case 'direction':
        return {
          dot: snapshot.visualBible
            ? 'done'
            : snapshot.concepts.length > 0
              ? 'warning'
              : undefined,
        }
      case 'references':
        return {
          count:
            progress.totalGeneratableRefsCount > 0
              ? `${progress.approvedRefsCount}/${progress.totalGeneratableRefsCount}`
              : undefined,
          dot:
            snapshot.referenceBatch?.status === 'running'
              ? 'active'
              : progress.totalGeneratableRefsCount > 0 &&
                  progress.approvedRefsCount === progress.totalGeneratableRefsCount
                ? 'done'
                : undefined,
        }
      case 'storyboard':
        return {
          count: progress.totalScenesCount > 0 ? String(progress.totalScenesCount) : undefined,
          dot:
            snapshot.storyboardPlanning?.active || snapshot.sceneFrameBatch?.status === 'running'
              ? 'active'
              : progress.totalScenesCount > 0
                ? 'done'
                : undefined,
        }
      case 'production':
        return {
          count: activeJobsCount > 0 ? String(activeJobsCount) : undefined,
          dot: activeJobsCount > 0 ? 'active' : undefined,
        }
      case 'editing':
        return {
          dot: snapshot.editorProject ? 'done' : undefined,
        }
      case 'export':
        return {
          dot: snapshot.sceneAssets.some((a) => a.assetRole === 'preview_export')
            ? 'done'
            : undefined,
        }
      case 'overview':
      default:
        return {}
    }
  }

  const availableImageModels = imageModelsResponse.models.filter((m) => m.availableInFlow)
  const availableVideoModels = (capabilities?.videoModels ?? []).filter((m) => m.availableInAccount)

  return (
    <div className="flex min-h-full w-full min-w-0 flex-col">
      {/* Cabeçalho fixo + Navegação principal única (sem duplicação) */}
      <div className="sticky top-0 z-20 border-b border-border-soft bg-topbar/95 backdrop-blur-md">
        {/* Linha 1: Cabeçalho da produção */}
        <div className="mx-auto flex w-full max-w-[1600px] min-w-0 flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 sm:gap-3 sm:px-5 sm:py-3 lg:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(MUSIC_AI_STUDIO_PATH)}
              title="Voltar para produções"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-soft bg-elevated text-muted transition-colors hover:bg-hover hover:text-text"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>

            <div className="h-9 w-14 shrink-0 overflow-hidden rounded-md border border-border-soft bg-[#090e13]">
              {thumbnailPath ? (
                <LocalImageThumb
                  filePath={thumbnailPath}
                  alt={snapshot.project.name}
                  thumbWidth={180}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-muted-2">
                  <Film className="h-4 w-4 opacity-50" />
                </div>
              )}
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-[15px] font-semibold text-text">
                  {snapshot.project.name}
                </h1>
                <StudioStatusBadge
                  compact
                  label={stateMeta.shortLabel}
                  tone={stateMeta.tone}
                  pulsing={isActiveWork}
                />
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                <span className="truncate">{snapshot.project.channelName || 'Sem artista'}</span>
                <span className="text-muted-2">·</span>
                <span className="tabular-nums">
                  {snapshot.track?.duration ? formatTimecode(snapshot.track.duration) : 'Sem áudio'}
                </span>
                <span className="text-muted-2">·</span>
                <span>{translateProductionFormat(snapshot.run.requestedFormat)}</span>
                <span className="text-muted-2">·</span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Clock className="h-3 w-3 text-muted-2" />
                  {elapsedLabel}
                </span>
              </div>
            </div>
          </div>

          {/* Progresso compacto + Controles operacionais */}
          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <div className="hidden w-32 sm:block">
              <StudioProgressBar
                percent={progress.overallPercent}
                tone={stateMeta.tone === 'danger' ? 'danger' : 'active'}
                size="xs"
                label="Progresso"
                valueLabel={`${progress.overallPercent}%`}
              />
            </div>

            {isActiveWork || isPaused ? (
              <StudioButton
                variant={isPaused ? 'primary' : 'secondary'}
                size="xs"
                loading={pauseBusy}
                onClick={() => void handleTogglePause()}
              >
                {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                {isPaused ? 'Retomar' : 'Pausar'}
              </StudioButton>
            ) : null}

            <StudioButton
              variant="subtle"
              size="xs"
              loading={loading}
              onClick={onSync}
              title="Sincronizar estado da produção"
            >
              <RefreshCw className="h-3 w-3" />
              Sincronizar
            </StudioButton>

            <StudioButton
              variant="subtle"
              size="xs"
              onClick={() => setSettingsOpen(true)}
              title="Configurações e provedores da produção"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Configurações
            </StudioButton>
          </div>
        </div>

        {/* Linha 2: Navegação única dos 8 módulos */}
        <nav
          aria-label="Módulos da produção"
          className="mx-auto flex w-full max-w-[1600px] items-center gap-0.5 overflow-x-auto border-t border-border-soft px-3 2xl:gap-1 2xl:px-7"
        >
          {WORKSPACE_MODULES.map((mod) => {
            const Icon = mod.icon
            const active = activeModule === mod.id
            const ind = getModuleIndicator(mod.id)
            return (
              <button
                key={mod.id}
                type="button"
                data-testid={`studio-nav-${mod.id}`}
                onClick={() => handleSelectModule(mod.id)}
                className={`relative flex shrink-0 items-center gap-1 border-b-2 px-2 py-2.5 text-[11px] font-medium transition-colors 2xl:gap-1.5 2xl:px-3 2xl:text-xs ${
                  active
                    ? 'border-accent text-text'
                    : 'border-transparent text-muted hover:text-text'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-accent' : 'text-muted-2'}`} />
                <span>{mod.label}</span>
                {ind.count ? (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
                      active ? 'bg-accent-subtle text-accent' : 'bg-elevated text-muted-2'
                    }`}
                  >
                    {ind.count}
                  </span>
                ) : null}
                {ind.dot ? (
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      ind.dot === 'done'
                        ? 'bg-success'
                        : ind.dot === 'active'
                          ? 'bg-accent animate-pulse'
                          : 'bg-warning'
                    }`}
                  />
                ) : null}
              </button>
            )
          })}
        </nav>
      </div>

      {/* Área de conteúdo do módulo ativo */}
      <div className="mx-auto w-full max-w-[1600px] min-w-0 flex-1 px-3 pb-20 pt-4 sm:px-5 sm:pt-5 lg:px-7">
        {activeModule === 'overview' ? (
          <StudioOverviewModule
            snapshot={snapshot}
            providersHealth={providersHealth}
            onNavigateModule={handleSelectModule}
            onRefreshProviders={() => void refreshProvidersHealth()}
            refreshingProviders={checkingHealth}
          />
        ) : null}

        {activeModule === 'music' ? (
          <StudioMusicAnalysisModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
          />
        ) : null}

        {activeModule === 'direction' ? (
          <StudioCreativeDirectionModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onOpenReferences={() => handleSelectModule('references')}
          />
        ) : null}

        {activeModule === 'references' ? (
          <StudioReferencesModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onOpenStoryboard={() => handleSelectModule('storyboard')}
          />
        ) : null}

        {activeModule === 'storyboard' ? (
          <StudioStoryboardModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
          />
        ) : null}

        {activeModule === 'production' ? (
          <StudioMediaProductionModule
            snapshot={snapshot}
            providersHealth={providersHealth}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onNavigateModule={handleSelectModule}
            onRefreshProviders={() => void refreshProvidersHealth()}
            refreshingProviders={checkingHealth}
          />
        ) : null}

        {activeModule === 'editing' ? (
          <StudioEditingModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onOpenExport={() => handleSelectModule('export')}
          />
        ) : null}

        {activeModule === 'export' ? (
          <StudioExportModule snapshot={snapshot} onNotify={onNotify} onSync={onSync} />
        ) : null}
      </div>

      {/* Drawer lateral — Configurações da Produção e Infraestrutura */}
      <StudioDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        widthClass="w-full max-w-[560px]"
        testId="production-settings-drawer"
        title="Configurações da produção"
        subtitle={`${snapshot.project.name} · ${translateAutonomyLevel(snapshot.run.autonomyLevel)}`}
        footer={
          <>
            <div className="flex items-center gap-2">
              {snapshot.run.workspaceFolderPath ? (
                <StudioButton
                  variant="subtle"
                  size="xs"
                  onClick={() => void api.system.openPath(snapshot.run.workspaceFolderPath!)}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Pasta do projeto
                </StudioButton>
              ) : null}
              {snapshot.project.channelId ? (
                <StudioButton
                  variant="subtle"
                  size="xs"
                  onClick={() => {
                    setSettingsOpen(false)
                    navigate(`/canais/${snapshot.project.channelId}/identidade`)
                  }}
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  Identidade
                </StudioButton>
              ) : null}
            </div>
            <StudioButton
              variant="primary"
              size="xs"
              loading={savingSettings}
              onClick={() => void handleSaveSettings()}
            >
              Salvar alterações
            </StudioButton>
          </>
        }
      >
        <div className="space-y-4">
          {/* Modelos e automação */}
          <div className="space-y-3 rounded-xl border border-border-soft bg-elevated/40 p-4 text-xs">
            <h4 className="font-semibold text-text">Provedores e automação desta música</h4>

            <div>
              <label className="mb-1 block text-[11px] text-muted">
                Modelo de imagem Google Flow
              </label>
              <select
                value={cfgImageModel}
                onChange={(e) => setCfgImageModel(e.target.value)}
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                {availableImageModels.length > 0 ? (
                  availableImageModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))
                ) : (
                  <option value={cfgImageModel || 'Nano Banana Pro'}>
                    {cfgImageModel || 'Nano Banana Pro'}
                  </option>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-muted">
                Modelo de vídeo B-roll Google Flow
              </label>
              <select
                value={cfgBrollModel}
                onChange={(e) => setCfgBrollModel(e.target.value)}
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                <option value="">Automático da conta</option>
                {availableVideoModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-muted">
                Preset ComfyUI LTX-2.3 (futuras gerações e regenerações)
              </label>
              <select
                data-testid="workspace-settings-ltx-preset"
                value={cfgLtxPreset}
                onChange={(e) =>
                  setCfgLtxPreset(e.target.value === 'ltx-2.3' ? 'ltx-2.3' : 'ltx-2.3-hq-a')
                }
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                <option value="ltx-2.3-hq-a">
                  LTX-2.3 High Quality HQ-A · 1600×896 (Padrão aprovado · 32 GB+ VRAM)
                </option>
                <option value="ltx-2.3">
                  LTX-2.3 Original · 1280×704 (Referência Positiva · LipSync validado)
                </option>
              </select>
              <p className="mt-1 text-[10px] text-muted-2">
                Alterar o preset afeta apenas próximas gerações e regenerações; mídias anteriores permanecem intactas.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-muted">Modo de automação</label>
              <select
                value={cfgAutonomy}
                onChange={(e) => setCfgAutonomy(e.target.value as AiStudioAutonomyLevel)}
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                <option value="step_by_step">Modo Guiado (passo a passo)</option>
                <option value="concept_and_refs">Modo Guiado (aprovações principais)</option>
                <option value="autonomous_bounded">Modo Autônomo (contínuo com QC IA)</option>
              </select>
            </div>
          </div>

          {/* Conta Google Flow conectada (reutiliza painel oficial preservando data-testid) */}
          <FlowAccountCapabilitiesPanel
            capabilities={capabilities}
            loading={loadingFlow}
            refreshingInBackground={refreshingFlowBg}
            onRefresh={() => void refreshFlow({ forceRefresh: true })}
            compact
            effectiveConsumedCredits={snapshot.consumptionSummary?.flowCreditsConsumed ?? null}
            forecastLabel={snapshot.storyboardEstimates?.flowCostSummaryLabel ?? null}
            forecastStatus={
              snapshot.storyboardEstimates?.allFlowConfirmedFree
                ? 'confirmed_free'
                : snapshot.storyboardEstimates?.hasUnknownFlowCost
                  ? 'unknown'
                  : snapshot.storyboardEstimates
                    ? 'confirmed_paid'
                    : undefined
            }
          />

          {/* Diagnóstico de provedores */}
          <StudioCollapsible
            title="Diagnóstico de provedores (FlowPilot, RunPod e Antigravity)"
            defaultOpen={false}
          >
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted">FlowPilot (Google Flow)</span>
                <StudioStatusBadge
                  compact
                  label={providersHealth?.flowPilot.healthy ? 'Conectado' : 'Não verificado'}
                  tone={providersHealth?.flowPilot.healthy ? 'success' : 'neutral'}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">RunPod / ComfyUI LTX-2.3</span>
                <StudioStatusBadge
                  compact
                  label={
                    providersHealth?.runpodComfy.runpodApiKeyAvailable
                      ? providersHealth.runpodComfy.pod
                        ? `Pod ${providersHealth.runpodComfy.pod.status}`
                        : 'Chave configurada'
                      : 'Não configurado'
                  }
                  tone={providersHealth?.runpodComfy.runpodApiKeyAvailable ? 'info' : 'neutral'}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Antigravity (Agentes IA)</span>
                <StudioStatusBadge
                  compact
                  label={providersHealth?.antigravity.available ? 'Ativo' : 'Verificar'}
                  tone={providersHealth?.antigravity.available ? 'success' : 'warning'}
                />
              </div>
              <div className="pt-1 text-right">
                <StudioButton
                  variant="subtle"
                  size="xs"
                  loading={checkingHealth}
                  onClick={() => void refreshProvidersHealth()}
                >
                  <RefreshCw className="h-3 w-3" />
                  Verificar provedores agora
                </StudioButton>
              </div>
            </div>
          </StudioCollapsible>

          {/* Resumo compacto de recursos */}
          <StudioResourceMonitor
            snapshot={snapshot}
            providersHealth={providersHealth}
            compact
            onRefreshProviders={() => void refreshProvidersHealth()}
            refreshingProviders={checkingHealth}
          />

          {/* Memórias aprendidas */}
          {snapshot.memories.length > 0 ? (
            <StudioCollapsible
              title={`Preferências aprendidas (${snapshot.memories.length})`}
              subtitle="Decisões salvas para melhorar futuras produções deste artista."
            >
              <div className="space-y-2">
                {snapshot.memories.slice(0, 10).map((mem) => (
                  <div
                    key={mem.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border-soft bg-input/60 px-2.5 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-text">{mem.memoryKey}</div>
                      <div className="truncate text-muted-2">{mem.category}</div>
                    </div>
                    {mem.status === 'candidate' ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleReviewMemory(mem.id, 'confirmed')}
                          className="rounded p-1 text-success hover:bg-hover"
                          title="Confirmar preferência"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReviewMemory(mem.id, 'dismissed')}
                          className="rounded p-1 text-danger hover:bg-hover"
                          title="Descartar"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <StudioStatusBadge
                        compact
                        label={mem.status === 'confirmed' ? 'Ativa' : 'Ignorada'}
                        tone={mem.status === 'confirmed' ? 'success' : 'neutral'}
                      />
                    )}
                  </div>
                ))}
              </div>
            </StudioCollapsible>
          ) : null}

          {/* Zona de perigo — excluir produção atual */}
          <div className="rounded-xl border border-danger/30 bg-danger-subtle/30 p-3.5">
            <div className="text-xs font-semibold text-danger">Zona de perigo</div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Remove esta produção do Atlas Studio (identidade permanente do artista sempre preservada).
            </p>
            <div className="mt-3">
              <StudioButton
                variant="danger"
                size="xs"
                onClick={() => {
                  setDeleteDiskFolder(false)
                  setDeleteModalOpen(true)
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir esta produção
              </StudioButton>
            </div>
          </div>
        </div>
      </StudioDrawer>

      <StudioModal
        open={deleteModalOpen}
        maxWidth="max-w-lg"
        title="Excluir produção"
        subtitle={snapshot.project.name}
        onClose={() => {
          if (!deletingRun) setDeleteModalOpen(false)
        }}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <StudioButton
              variant="secondary"
              size="sm"
              disabled={deletingRun}
              onClick={() => setDeleteModalOpen(false)}
            >
              Cancelar
            </StudioButton>
            <StudioButton
              variant="danger"
              size="sm"
              loading={deletingRun}
              onClick={async () => {
                setDeletingRun(true)
                try {
                  const res = await api.aiStudio.deleteRun({
                    runId: snapshot.run.id,
                    deleteDiskFolder,
                  })
                  setDeleteModalOpen(false)
                  setSettingsOpen(false)
                  onNotify(
                    res.trashedDiskFolder
                      ? `Produção "${res.projectName}" excluída e pasta enviada para a Lixeira.`
                      : `Produção "${res.projectName}" excluída (arquivos locais preservados).`,
                  )
                  navigate(MUSIC_AI_STUDIO_PATH)
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : String(err), 'error')
                } finally {
                  setDeletingRun(false)
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir produção
            </StudioButton>
          </div>
        }
      >
        <div className="space-y-3 text-xs text-muted">
          <p className="leading-relaxed text-text">
            Confirma a exclusão da produção <strong>{snapshot.project.name}</strong>? A identidade permanente do
            artista (CharacterSheet/BandSheet) será mantida intacta.
          </p>
          {snapshot.run.workspaceFolderPath ? (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-soft bg-input/60 p-3">
              <input
                type="checkbox"
                checked={deleteDiskFolder}
                onChange={(e) => setDeleteDiskFolder(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-danger"
              />
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block font-medium text-text">
                  Também enviar a pasta local para a Lixeira
                </span>
                <span className="block break-all text-[11px] text-muted-2">
                  {snapshot.run.workspaceFolderPath}
                </span>
              </span>
            </label>
          ) : null}
        </div>
      </StudioModal>
    </div>
  )
}
