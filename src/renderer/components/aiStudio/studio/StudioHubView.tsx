import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Cpu,
  Film,
  FolderOpen,
  History,
  LayoutGrid,
  List,
  Lock,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  UserRound,
  Users,
} from 'lucide-react'
import type {
  AiStudioIpcCreateRunInput,
  AiStudioIpcHubData,
  AiStudioIpcRunSummary,
  AiStudioIpcWorkspaceSnapshot,
  ArtistIdentitySummaryCard,
} from '@shared/aiStudio/ipcTypes'
import type { AtlasRuntimeBuildInfo } from '@shared/types'
import { getAtlasApi } from '../../../lib/api'
import { LocalImageThumb } from '../AiStudioMediaPreview'
import {
  StudioButton,
  StudioDropdownMenu,
  StudioEmptyState,
  StudioModal,
  StudioProgressBar,
  StudioSegmentedControl,
  StudioStatusBadge,
} from './studioDesign'
import {
  HUB_NO_CHANNEL_GROUP_ID,
  HUB_SORT_OPTIONS,
  classifyHubRunBucket,
  computeProductionProgress,
  estimateHubRunProgress,
  formatCredits,
  formatElapsedFromIso,
  formatLtxPresetShortLabel,
  formatTimecode,
  formatUsd,
  groupHubRunsByChannel,
  isHubRunFinalized,
  loadHubSortMode,
  pickProductionThumbnailPath,
  resolveHubRunOccurrences,
  saveHubSortMode,
  sortHubRuns,
  translateProductionState,
  type HubChannelGroup,
  type HubSortMode,
  type HubStatusBucket,
} from './studioDomain'
import { AmbientLight } from './studioScoreParts'
import { StudioCreationWizardModal } from './StudioCreationWizardModal'
import {
  StudioHubOccurrencePill,
  StudioHubOccurrencesDrawer,
} from './StudioHubOccurrencesDrawer'
import { RunpodGpuSelectionPanel } from '../../settings/RunpodGpuSelectionPanel'

interface EnrichedRunMeta {
  thumbnailPath: string | null
  overallPercent: number
  currentStageDetail: string
  refsApproved: number
  refsTotal: number
  framesDone: number
  videosDone: number
  scenesTotal: number
}

const enrichedCache = new Map<string, EnrichedRunMeta>()

const ACTIVE_BUCKET_OPTIONS: Array<{ id: HubStatusBucket; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'in_progress', label: 'Em andamento' },
  { id: 'queued', label: 'Na fila' },
  { id: 'paused', label: 'Pausadas' },
  { id: 'needs_review', label: 'Aguardando revisão' },
  { id: 'error', label: 'Atenção necessária' },
]

interface HubCardCallbacks {
  onOpenRun: (runId: string) => void
  onOpenOccurrences: (runId: string) => void
  onOpenPath: (targetPath: string) => void
  onNavigate: (route: string) => void
  onBoostPriority: (item: AiStudioIpcRunSummary) => void
  onTogglePause: (item: AiStudioIpcRunSummary) => void
  onRequestFinalize: (item: AiStudioIpcRunSummary) => void
  onReopenRun: (item: AiStudioIpcRunSummary) => void
  onCancelPending: (item: AiStudioIpcRunSummary) => void
  onRequestDelete: (item: AiStudioIpcRunSummary) => void
}

function buildHubSecondaryMenuItems(
  item: AiStudioIpcRunSummary,
  isBusy: boolean,
  callbacks: HubCardCallbacks,
) {
  const isFinalized = isHubRunFinalized(item)
  const isPaused = item.run.productionState === 'paused'
  const occ = resolveHubRunOccurrences(item)
  const canPauseOrResume =
    !isFinalized &&
    (isPaused ||
      item.run.productionState === 'generating' ||
      item.run.productionState === 'analyzing' ||
      item.run.productionState === 'planning' ||
      item.activeJobsCount > 0)

  return [
    ...(!isFinalized
      ? [
          {
            id: 'finalize-run',
            label: 'Marcar como finalizado (100%)',
            icon: <CheckCircle2 className="h-3.5 w-3.5" />,
            disabled: isBusy,
            onSelect: () => callbacks.onRequestFinalize(item),
          },
        ]
      : [
          {
            id: 'reopen-run',
            label: 'Reabrir para Em produção',
            icon: <RotateCcw className="h-3.5 w-3.5" />,
            disabled: isBusy,
            onSelect: () => callbacks.onReopenRun(item),
          },
        ]),
    ...(occ.totalCount > 0
      ? [
          {
            id: 'view-occurrences',
            label: `Histórico de ocorrências (${occ.totalCount})`,
            icon: <History className="h-3.5 w-3.5" />,
            onSelect: () => callbacks.onOpenOccurrences(item.run.id),
          },
        ]
      : []),
    ...(item.progress?.finalMp4Path
      ? [
          {
            id: 'open-final-mp4',
            label: 'Abrir vídeo final (MP4)',
            icon: <Play className="h-3.5 w-3.5" />,
            onSelect: () => {
              if (item.progress?.finalMp4Path) callbacks.onOpenPath(item.progress.finalMp4Path)
            },
          },
        ]
      : []),
    ...(item.queuePosition?.comfyItemId
      ? [
          {
            id: 'boost-priority',
            label: `Elevar prioridade na fila GPU (#${item.queuePosition.comfyRank ?? '?'})`,
            icon: <Sparkles className="h-3.5 w-3.5" />,
            disabled: isBusy,
            onSelect: () => callbacks.onBoostPriority(item),
          },
        ]
      : []),
    ...(item.projectFolderPath
      ? [
          {
            id: 'open-folder',
            label: 'Abrir pasta da produção',
            icon: <FolderOpen className="h-3.5 w-3.5" />,
            onSelect: () => {
              if (item.projectFolderPath) callbacks.onOpenPath(item.projectFolderPath)
            },
          },
        ]
      : []),
    ...(canPauseOrResume
      ? [
          {
            id: 'toggle-pause',
            label: isPaused ? 'Retomar produção' : 'Pausar produção',
            icon: isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />,
            disabled: isBusy,
            onSelect: () => callbacks.onTogglePause(item),
          },
        ]
      : []),
    ...(item.activeJobsCount > 0
      ? [
          {
            id: 'cancel-pending',
            label: `Cancelar tarefas pendentes (${item.activeJobsCount})`,
            icon: <AlertTriangle className="h-3.5 w-3.5" />,
            disabled: isBusy,
            onSelect: () => callbacks.onCancelPending(item),
          },
        ]
      : []),
    ...(item.run.channelId
      ? [
          {
            id: 'artist-identity',
            label: 'Identidade do artista',
            icon: <UserCheck className="h-3.5 w-3.5" />,
            onSelect: () => callbacks.onNavigate(`/canais/${item.run.channelId}/identidade`),
          },
        ]
      : []),
    ...(item.editorProjectId
      ? [
          {
            id: 'open-editor',
            label: 'Abrir no Editor nativo',
            icon: <Film className="h-3.5 w-3.5" />,
            onSelect: () => callbacks.onNavigate(`/editor/${item.editorProjectId}`),
          },
        ]
      : []),
    {
      id: 'delete-run',
      label: 'Excluir produção',
      icon: <Trash2 className="h-3.5 w-3.5" />,
      danger: true,
      disabled: isBusy,
      onSelect: () => callbacks.onRequestDelete(item),
    },
  ]
}

/** Cartão no formato de vídeo. `featured` abre o mesmo conteúdo em destaque, com a luz do clipe atrás. */
const StudioHubGridCard = memo(function StudioHubGridCard({
  item,
  featured = false,
  enriched,
  artistCard,
  isBusy,
  callbacks,
}: {
  item: AiStudioIpcRunSummary
  featured?: boolean
  enriched: EnrichedRunMeta | undefined
  artistCard: ArtistIdentitySummaryCard | null
  isBusy: boolean
  callbacks: HubCardCallbacks
}) {
  const isFinalized = isHubRunFinalized(item)
  const stateMeta = translateProductionState(item.run.productionState)
  const thumbPath =
    enriched?.thumbnailPath ??
    artistCard?.primaryOfficialImagePath ??
    artistCard?.permanentCharacterSheetPath ??
    null
  const progressPct = isFinalized
    ? 100
    : (item.progress?.overallPercent ?? enriched?.overallPercent ?? estimateHubRunProgress(item))
  const activeOp = isFinalized ? null : (item.activeOperations?.[0] ?? null)
  const isActive = !isFinalized && (Boolean(activeOp) || item.activeJobsCount > 0 || stateMeta.tone === 'active')
  const elapsed = formatElapsedFromIso(item.run.createdAt, item.run.updatedAt, isActive)
  const credits = item.consumption?.flowCreditsConsumed ?? 0
  const runpodUsd = item.consumption?.runpodUsdConsumed ?? 0
  const imagesCount = item.consumption?.imagesGeneratedCount ?? 0
  const videosCount = item.consumption?.videosGeneratedCount ?? 0
  const occurrences = resolveHubRunOccurrences(item)
  const cardStageLabel =
    activeOp?.stageLabel ||
    item.progress?.stageSummary ||
    enriched?.currentStageDetail ||
    stateMeta.label
  const secondaryItems = useMemo(
    () => buildHubSecondaryMenuItems(item, isBusy, callbacks),
    [item, isBusy, callbacks],
  )

  const finalizeButton = !isFinalized ? (
    <StudioButton
      variant={featured ? 'secondary' : 'ghost'}
      size={featured ? 'md' : 'xs'}
      testId={`btn-finalize-run-${item.run.id}`}
      disabled={isBusy}
      title="Marcar projeto como finalizado (100%) e mover para Projetos finalizados"
      onClick={(e) => {
        e.stopPropagation()
        callbacks.onRequestFinalize(item)
      }}
    >
      Finalizar
    </StudioButton>
  ) : null

  return (
    <article
      data-testid={`hub-card-${item.run.id}`}
      role="button"
      tabIndex={0}
      aria-label={`${isFinalized ? 'Abrir projeto' : 'Abrir produção'} ${item.projectName}`}
      onClick={() => callbacks.onOpenRun(item.run.id)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          callbacks.onOpenRun(item.run.id)
        }
      }}
      className={`group relative min-w-0 cursor-pointer rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent ${
        featured
          ? 'isolate grid items-center gap-x-9 gap-y-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(18rem,1fr)]'
          : 'flex flex-col'
      }`}
    >
      {featured ? <AmbientLight path={thumbPath} className="-inset-x-24 -top-56 h-[170%]" /> : null}

      {/* Capa 16:9, com o andamento na borda como em um player */}
      <div
        className={`relative aspect-video w-full overflow-hidden rounded-2xl bg-card ${
          featured ? 'shadow-modal' : 'transition-transform duration-200 ease-out-quint group-hover:-translate-y-1'
        }`}
      >
        {thumbPath ? (
          <LocalImageThumb
            filePath={thumbPath}
            alt=""
            thumbWidth={featured ? 1280 : 640}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 px-6 text-center text-muted">
            <Music2 className={featured ? 'h-10 w-10' : 'h-7 w-7'} />
            <span className="text-body-sm">A capa aparece com a primeira imagem do clipe</span>
          </div>
        )}

        <div className="absolute left-3 top-3 rounded-full bg-night/80">
          <StudioStatusBadge label={stateMeta.shortLabel} tone={stateMeta.tone} pulsing={isActive} />
        </div>
        {item.trackDurationSec ? (
          <span className="absolute bottom-3.5 right-3 rounded-md bg-night/85 px-1.5 text-[13px] font-semibold leading-6 tabular-nums text-text">
            {formatTimecode(item.trackDurationSec)}
          </span>
        ) : null}
        <span
          role="progressbar"
          aria-label={`Progresso de ${item.projectName}`}
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
          className="absolute inset-x-0 bottom-0 h-1.5 bg-night/70"
        >
          <span
            className={`block h-full ${stateMeta.tone === 'danger' ? 'bg-danger' : progressPct >= 100 ? 'bg-success' : 'bg-accent'}`}
            style={{ width: `${progressPct}%` }}
          />
        </span>
      </div>

      <div className={`flex min-w-0 flex-col ${featured ? '' : 'pt-3'}`}>
        <div className="flex items-start gap-2">
          <h2
            title={item.projectName}
            className={
              featured
                ? 'font-display line-clamp-3 min-w-0 flex-1 text-balance pb-1.5 text-[36px] leading-[1.06] 2xl:text-[46px]'
                : 'line-clamp-2 min-w-0 flex-1 text-[17px] font-bold leading-snug tracking-[-0.015em]'
            }
          >
            {item.projectName}
          </h2>
          {!featured ? (
            <div className="-mr-1 shrink-0">
              <StudioDropdownMenu items={secondaryItems} />
            </div>
          ) : null}
        </div>

        <p className={`truncate ${featured ? 'mt-2 text-body' : 'mt-0.5 text-body-sm text-muted'}`}>
          {item.artistName || 'Sem artista vinculado'}
          {item.scenesCount > 0 ? `, ${item.scenesCount} cenas` : ''}
        </p>

        <p className={`text-text ${featured ? 'mt-5 text-body-lg leading-relaxed' : 'mt-2 line-clamp-1 text-body-sm'}`}>
          <strong className={`font-bold tabular-nums ${featured ? 'font-display mr-2 text-[26px]' : 'mr-1.5'}`}>{progressPct}%</strong>
          <span title={cardStageLabel}>{cardStageLabel}</span>
        </p>
        {item.progress?.nextStepLabel ? (
          <p className={`${featured ? 'mt-1 text-body' : 'mt-0.5 truncate text-body-sm text-muted'}`} title={item.progress.nextStepLabel}>
            Depois: {item.progress.nextStepLabel}
          </p>
        ) : null}

        {featured ? (
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <StudioButton
              variant="primary"
              size="md"
              onClick={(e) => {
                e.stopPropagation()
                callbacks.onOpenRun(item.run.id)
              }}
            >
              Abrir produção
              <ArrowRight className="h-4 w-4" />
            </StudioButton>
            {finalizeButton}
            <StudioDropdownMenu items={secondaryItems} />
          </div>
        ) : null}

        <div className={`empty:hidden ${featured ? 'mt-5 max-w-sm' : 'mt-2.5'}`}>
          <StudioHubOccurrencePill
            occurrences={occurrences}
            onOpen={() => callbacks.onOpenOccurrences(item.run.id)}
          />
        </div>

        <div
          className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums ${
            featured ? 'mt-5 text-muted' : 'mt-1.5 min-h-8 text-muted-2'
          }`}
        >
          <span className="inline-flex items-center gap-1" title="Tempo de produção">
            <Clock className="h-3.5 w-3.5" />
            {elapsed}
          </span>
          {item.conceptLock?.locked ? (
            <span
              data-testid="hub-card-concept-lock"
              title={`${item.conceptLock.activeConceptTitle ? `Conceito ativo: ${item.conceptLock.activeConceptTitle} · ` : ''}${item.conceptLock.reasonMessage}`}
              className="inline-flex items-center gap-1"
            >
              <Lock className="h-3 w-3 shrink-0" />
              Travado
            </span>
          ) : null}
          {item.queuePosition?.comfyRank ? (
            <span className="font-semibold text-accent">GPU #{item.queuePosition.comfyRank}</span>
          ) : null}
          {item.progress?.exportStatus === 'final_ready' ? (
            <span className="font-semibold text-success">MP4 pronto</span>
          ) : null}
          <span className="min-w-0 truncate" title={`Preset desta produção: ${formatLtxPresetShortLabel(item.run.lipsyncWorkflowPreset)}`}>
            {formatCredits(credits)}
            {imagesCount > 0 ? ` · ${imagesCount} img` : ''}
            {videosCount > 0 ? ` · ${videosCount} víd` : ''}
            {runpodUsd > 0 ? ` · ${formatUsd(runpodUsd)}` : ''}
            {featured ? ` · ${formatLtxPresetShortLabel(item.run.lipsyncWorkflowPreset)}` : ''}
          </span>
          {!featured && finalizeButton ? <span className="-mr-2 ml-auto">{finalizeButton}</span> : null}
        </div>
      </div>
    </article>
  )
})

const StudioHubListRow = memo(function StudioHubListRow({
  item,
  enriched,
  artistCard,
  isBusy,
  callbacks,
}: {
  item: AiStudioIpcRunSummary
  enriched: EnrichedRunMeta | undefined
  artistCard: ArtistIdentitySummaryCard | null
  isBusy: boolean
  callbacks: HubCardCallbacks
}) {
  const isFinalized = isHubRunFinalized(item)
  const stateMeta = translateProductionState(item.run.productionState)
  const thumbPath =
    enriched?.thumbnailPath ??
    artistCard?.primaryOfficialImagePath ??
    artistCard?.permanentCharacterSheetPath ??
    null
  const progressPct = isFinalized
    ? 100
    : (item.progress?.overallPercent ?? enriched?.overallPercent ?? estimateHubRunProgress(item))
  const activeOp = isFinalized ? null : (item.activeOperations?.[0] ?? null)
  const isActive = !isFinalized && (Boolean(activeOp) || item.activeJobsCount > 0 || stateMeta.tone === 'active')
  const elapsed = formatElapsedFromIso(item.run.createdAt, item.run.updatedAt, isActive)
  const credits = item.consumption?.flowCreditsConsumed ?? 0
  const runpodUsd = item.consumption?.runpodUsdConsumed ?? 0
  const occurrences = resolveHubRunOccurrences(item)
  const listStageLabel =
    activeOp?.stageLabel ||
    item.progress?.stageSummary ||
    enriched?.currentStageDetail ||
    stateMeta.shortLabel
  const secondaryItems = useMemo(
    () => buildHubSecondaryMenuItems(item, isBusy, callbacks),
    [item, isBusy, callbacks],
  )

  return (
    <tr
      data-testid={`hub-row-${item.run.id}`}
      onClick={() => callbacks.onOpenRun(item.run.id)}
      className="cursor-pointer transition-colors hover:bg-hover/40"
    >
      <td className="max-w-[260px] px-3 py-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="h-10 w-16 shrink-0 overflow-hidden rounded-md border border-border-soft bg-topbar">
            {thumbPath ? (
              <LocalImageThumb
                filePath={thumbPath}
                alt={item.projectName}
                thumbWidth={200}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-muted-2">
                <Music2 className="h-4 w-4 opacity-50" />
              </div>
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate font-semibold text-text">{item.projectName}</div>
            <div className="truncate text-[11px] text-muted">
              {item.artistName || 'Sem artista'} · {listStageLabel}
            </div>
          </div>
        </div>
      </td>
      <td className="px-3 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <StudioStatusBadge
            label={stateMeta.shortLabel}
            tone={stateMeta.tone}
            pulsing={isActive}
            compact
          />
          {item.conceptLock?.locked ? (
            <span
              title={`${item.conceptLock.activeConceptTitle ? `Conceito: ${item.conceptLock.activeConceptTitle} · ` : ''}${item.conceptLock.reasonMessage}`}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                item.conceptLock.mode === 'locked_in_progress'
                  ? 'bg-accent/15 text-accent'
                  : 'bg-elevated text-muted'
              }`}
            >
              <Lock className="h-2.5 w-2.5 shrink-0" />
              <span>Travado</span>
            </span>
          ) : null}
          <StudioHubOccurrencePill
            occurrences={occurrences}
            compact
            onOpen={() => callbacks.onOpenOccurrences(item.run.id)}
          />
        </div>
      </td>
      <td className="w-36 px-3 py-3">
        <StudioProgressBar
          percent={progressPct}
          tone={stateMeta.tone === 'danger' ? 'danger' : progressPct >= 100 ? 'success' : 'active'}
          size="xs"
          valueLabel={`${progressPct}%`}
        />
      </td>
      <td className="hidden px-3 py-3 tabular-nums text-muted md:table-cell">
        {item.trackDurationSec ? formatTimecode(item.trackDurationSec) : '—'}
      </td>
      <td className="hidden px-3 py-3 tabular-nums text-muted lg:table-cell">{elapsed}</td>
      <td className="hidden px-3 py-3 tabular-nums text-muted xl:table-cell">
        <div>{formatCredits(credits)}</div>
        <div className="text-[10px] text-muted-2">
          {item.consumption?.imagesGeneratedCount ?? 0} img ·{' '}
          {item.consumption?.videosGeneratedCount ?? 0} víd
          {runpodUsd > 0 ? ` · ${formatUsd(runpodUsd)}` : ''}
        </div>
      </td>
      <td className="px-3 py-3 text-right sm:px-4">
        <div className="inline-flex items-center gap-1.5">
          {!isFinalized ? (
            <StudioButton
              variant="subtle"
              size="xs"
              testId={`btn-list-finalize-run-${item.run.id}`}
              disabled={isBusy}
              title="Marcar projeto como finalizado (100%) e mover para Projetos finalizados"
              onClick={(e) => {
                e.stopPropagation()
                callbacks.onRequestFinalize(item)
              }}
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-success" />
              Finalizar
            </StudioButton>
          ) : null}
          <StudioButton
            variant="secondary"
            size="xs"
            onClick={(e) => {
              e.stopPropagation()
              callbacks.onOpenRun(item.run.id)
            }}
          >
            Abrir
          </StudioButton>
          <StudioDropdownMenu items={secondaryItems} />
        </div>
      </td>
    </tr>
  )
})

const StudioHubChannelCard = memo(function StudioHubChannelCard({
  group,
  coverPath,
  onSelect,
  onOpenIdentity,
}: {
  group: HubChannelGroup
  coverPath: string | null
  onSelect: (groupId: string) => void
  onOpenIdentity: (channelId: string) => void
}) {
  const isNoChannel = group.id === HUB_NO_CHANNEL_GROUP_ID

  return (
    <article
      data-testid={`hub-channel-card-${group.id}`}
      className="group/card relative overflow-hidden rounded-2xl bg-card transition-transform duration-200 ease-out-quint hover:-translate-y-1"
    >
      <button
        type="button"
        onClick={() => onSelect(group.id)}
        className="block w-full text-left"
      >
        <div className="relative aspect-video w-full overflow-hidden bg-elevated">
          {coverPath ? (
            <LocalImageThumb
              filePath={coverPath}
              alt={group.name}
              thumbWidth={520}
              className="h-full w-full object-cover transition-transform duration-300 group-hover/card:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-elevated text-muted-2">
              {isNoChannel ? (
                <FolderOpen className="h-10 w-10 opacity-45" />
              ) : (
                <Music2 className="h-10 w-10 opacity-45" />
              )}
            </div>
          )}

          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />

          {/* Status resumido em tempo real do canal/cantor */}
          <div className="absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
            {group.inProgressCount > 0 ? (
              <StudioStatusBadge
                label={`${group.inProgressCount} em andamento`}
                tone="active"
                pulsing={group.hasActiveWork}
                compact
              />
            ) : null}
            {group.needsReviewCount > 0 ? (
              <StudioStatusBadge
                label={`${group.needsReviewCount} revisão`}
                tone="warning"
                compact
              />
            ) : null}
            {group.errorCount > 0 ? (
              <StudioStatusBadge
                label={`${group.errorCount} atenção`}
                tone="danger"
                compact
              />
            ) : null}
            {group.inProgressCount === 0 &&
            group.needsReviewCount === 0 &&
            group.errorCount === 0 &&
            group.completedCount > 0 ? (
              <StudioStatusBadge
                label={`${group.completedCount} finalizad${group.completedCount === 1 ? 'o' : 'os'}`}
                tone="success"
                compact
              />
            ) : null}
          </div>

          <div className="absolute bottom-0 left-0 right-0 p-4">
            <div className="flex items-end gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-[26px] leading-tight text-text">
                  {group.name}
                </p>
                <p className="mt-1 truncate text-body-sm tabular-nums text-text/80">
                  {group.totalCount} {group.totalCount === 1 ? 'produção' : 'produções'}
                  {group.pausedCount > 0 ? ` · ${group.pausedCount} pausada${group.pausedCount === 1 ? '' : 's'}` : ''}
                  {group.totalRunpodUsd > 0 ? ` · ${formatUsd(group.totalRunpodUsd)}` : ''}
                </p>
              </div>
              <ArrowUpRight className="h-5 w-5 shrink-0 text-text" />
            </div>
          </div>
        </div>
      </button>

      {!isNoChannel ? (
        <button
          type="button"
          title={`Identidade do artista (${group.name})`}
          onClick={(event) => {
            event.stopPropagation()
            onOpenIdentity(group.id)
          }}
          className="absolute right-2.5 top-2.5 z-10 flex h-8 w-8 items-center justify-center rounded-lg bg-night/85 text-text opacity-0 transition-opacity hover:bg-accent hover:text-on-accent focus-visible:opacity-100 group-hover/card:opacity-100"
        >
          <UserCheck className="h-4 w-4" />
        </button>
      ) : null}
    </article>
  )
})

export function StudioHubView({
  hub,
  loading,
  onRefresh,
  onOpenRun,
  onCreateRun,
  onNotify,
}: {
  hub: AiStudioIpcHubData | null
  loading: boolean
  onRefresh: () => void
  onOpenRun: (runId: string) => void
  onCreateRun: (input: AiStudioIpcCreateRunInput) => Promise<void>
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const selectedChannelId = searchParams.get('cantor')
  const hubTab: 'active' | 'finalized' =
    searchParams.get('aba') === 'finalizados' ? 'finalized' : 'active'

  const setSelectedChannelId = useCallback(
    (nextId: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (nextId) next.set('cantor', nextId)
          else next.delete('cantor')
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const setHubTab = useCallback(
    (nextTab: 'active' | 'finalized') => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (nextTab === 'finalized') next.set('aba', 'finalizados')
          else next.delete('aba')
          return next
        },
        { replace: true },
      )
      if (nextTab === 'finalized') {
        setBucket('all')
      }
    },
    [setSearchParams],
  )

  const [groupingMode, setGroupingMode] = useState<'by_channel' | 'all'>('by_channel')
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')
  const [bucket, setBucket] = useState<HubStatusBucket>('all')
  const [artistFilter, setArtistFilter] = useState<string>('all')
  const [sortMode, setSortMode] = useState<HubSortMode>(() => loadHubSortMode())
  const [query, setQuery] = useState('')

  const handleSortModeChange = useCallback((nextMode: HubSortMode) => {
    setSortMode(nextMode)
    saveHubSortMode(nextMode)
  }, [])
  const [wizardOpen, setWizardOpen] = useState(false)
  const [gpuPanelOpen, setGpuPanelOpen] = useState(false)
  const [busyRunId, setBusyRunId] = useState<string | null>(null)
  const [finalizeTarget, setFinalizeTarget] = useState<AiStudioIpcRunSummary | null>(null)
  const [finalizingRun, setFinalizingRun] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<AiStudioIpcRunSummary | null>(null)
  const [occurrencesTargetRunId, setOccurrencesTargetRunId] = useState<string | null>(null)
  const [deleteDiskFolder, setDeleteDiskFolder] = useState(false)
  const [deletingRun, setDeletingRun] = useState(false)
  const [buildInfo, setBuildInfo] = useState<AtlasRuntimeBuildInfo | null>(null)
  const [artistsMap, setArtistsMap] = useState<Record<string, ArtistIdentitySummaryCard>>({})
  const [enrichedByRun, setEnrichedByRun] = useState<Record<string, EnrichedRunMeta>>(() => {
    const init: Record<string, EnrichedRunMeta> = {}
    for (const [k, v] of enrichedCache.entries()) init[k] = v
    return init
  })

  // Carrega identificador do build em execução (para identificação imediata na interface)
  useEffect(() => {
    let cancelled = false
    if (typeof api.system?.getBuildInfo === 'function') {
      void api.system
        .getBuildInfo()
        .then((info) => {
          if (!cancelled && info) setBuildInfo(info)
        })
        .catch(() => {
          /* fallback silencioso */
        })
    }
    return () => {
      cancelled = true
    }
  }, [api])

  // Carrega cartões de identidade dos artistas uma vez para thumbnails oficiais
  useEffect(() => {
    let cancelled = false
    void api.aiStudio
      .listArtistIdentities()
      .then((cards) => {
        if (cancelled) return
        const map: Record<string, ArtistIdentitySummaryCard> = {}
        for (const c of cards) map[c.channelId] = c
        setArtistsMap(map)
      })
      .catch(() => {
        /* fallback silencioso */
      })
    return () => {
      cancelled = true
    }
  }, [api])

  // Enriquece em segundo plano (somente leitura) thumbnail e progresso real das produções visíveis
  useEffect(() => {
    const runs = hub?.runs ?? []
    if (runs.length === 0) return
    let cancelled = false

    const toFetch = runs.slice(0, 18).filter((item) => !enrichedCache.has(item.run.id))
    if (toFetch.length === 0) return

    void (async () => {
      for (const item of toFetch) {
        if (cancelled) return
        try {
          const ws: AiStudioIpcWorkspaceSnapshot = await api.aiStudio.getWorkspace(item.run.id)
          if (cancelled) return
          const progress = computeProductionProgress(ws)
          const artistCard = ws.project.channelId ? artistsMap[ws.project.channelId] : null
          const meta: EnrichedRunMeta = {
            thumbnailPath: pickProductionThumbnailPath(ws, artistCard),
            overallPercent: progress.overallPercent,
            currentStageDetail:
              progress.totalScenesCount > 0
                ? `${progress.approvedRefsCount}/${progress.totalGeneratableRefsCount} refs · ${progress.framesDoneCount}/${progress.totalScenesCount} frames`
                : progress.totalGeneratableRefsCount > 0
                  ? `${progress.approvedRefsCount}/${progress.totalGeneratableRefsCount} referências`
                  : translateProductionState(ws.run.productionState).shortLabel,
            refsApproved: progress.approvedRefsCount,
            refsTotal: progress.totalGeneratableRefsCount,
            framesDone: progress.framesDoneCount,
            videosDone: progress.videosDoneCount,
            scenesTotal: progress.totalScenesCount,
          }
          enrichedCache.set(item.run.id, meta)
          setEnrichedByRun((prev) => ({ ...prev, [item.run.id]: meta }))
        } catch {
          /* ignora erro pontual de leitura */
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [api, hub?.runs, artistsMap])

  const runs = useMemo(() => hub?.runs ?? [], [hub?.runs])
  const occurrencesTarget = useMemo(
    () =>
      occurrencesTargetRunId
        ? runs.find((r) => r.run.id === occurrencesTargetRunId) ?? null
        : null,
    [runs, occurrencesTargetRunId],
  )

  const allChannelGroups = useMemo(
    () => groupHubRunsByChannel(runs, hub?.artists ?? []),
    [runs, hub?.artists],
  )

  const activeChannelGroup = useMemo(
    () =>
      groupingMode === 'by_channel' && selectedChannelId
        ? allChannelGroups.find((g) => g.id === selectedChannelId) ?? null
        : null,
    [groupingMode, selectedChannelId, allChannelGroups],
  )

  useEffect(() => {
    if (
      groupingMode === 'by_channel' &&
      selectedChannelId &&
      hub &&
      !allChannelGroups.some((g) => g.id === selectedChannelId)
    ) {
      setSelectedChannelId(null)
    }
  }, [groupingMode, selectedChannelId, hub, allChannelGroups, setSelectedChannelId])

  const scopeAllRuns = useMemo(
    () => (activeChannelGroup ? activeChannelGroup.runs : runs),
    [activeChannelGroup, runs],
  )

  const activeTabRuns = useMemo(
    () => scopeAllRuns.filter((r) => !isHubRunFinalized(r)),
    [scopeAllRuns],
  )

  const finalizedTabRuns = useMemo(
    () => scopeAllRuns.filter((r) => isHubRunFinalized(r)),
    [scopeAllRuns],
  )

  const tabScopedRuns = useMemo(
    () => (hubTab === 'finalized' ? finalizedTabRuns : activeTabRuns),
    [hubTab, finalizedTabRuns, activeTabRuns],
  )

  const bucketCounts = useMemo(() => {
    const counts: Record<HubStatusBucket, number> = {
      all: activeTabRuns.length,
      in_progress: 0,
      queued: 0,
      paused: 0,
      needs_review: 0,
      completed: finalizedTabRuns.length,
      error: 0,
    }
    for (const r of activeTabRuns) {
      counts[classifyHubRunBucket(r)] += 1
    }
    return counts
  }, [activeTabRuns, finalizedTabRuns.length])

  const artistOptions = useMemo(() => {
    const seen = new Map<string, string>()
    for (const r of tabScopedRuns) {
      if (r.run.channelId && r.artistName) {
        seen.set(r.run.channelId, r.artistName)
      }
    }
    for (const a of hub?.artists ?? []) {
      if (!seen.has(a.id)) seen.set(a.id, a.name)
    }
    return Array.from(seen.entries()).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
  }, [tabScopedRuns, hub?.artists])

  const filteredRuns = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = tabScopedRuns.filter((item) => {
      if (hubTab === 'active' && bucket !== 'all' && classifyHubRunBucket(item) !== bucket) {
        return false
      }
      if (
        !activeChannelGroup &&
        groupingMode === 'all' &&
        artistFilter !== 'all' &&
        item.run.channelId !== artistFilter
      ) {
        return false
      }
      if (q) {
        const hay = `${item.projectName} ${item.artistName ?? ''} ${item.trackName ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    const getPct = (item: AiStudioIpcRunSummary) =>
      isHubRunFinalized(item)
        ? 100
        : (item.progress?.overallPercent ?? enrichedByRun[item.run.id]?.overallPercent ?? estimateHubRunProgress(item))

    return sortHubRuns(list, sortMode, getPct)
  }, [activeChannelGroup, groupingMode, tabScopedRuns, hubTab, bucket, artistFilter, query, sortMode, enrichedByRun])

  const visibleChannelGroups = useMemo(
    () => groupHubRunsByChannel(filteredRuns, hub?.artists ?? []),
    [filteredRuns, hub?.artists],
  )

  const showingChannelCards = groupingMode === 'by_channel' && !activeChannelGroup

  // Destaque: a produção em aberto mexida por último. Some quando a pessoa está procurando outra coisa.
  const featuredRun = useMemo(() => {
    const browsing = hubTab === 'active' && bucket === 'all' && !query.trim() && artistFilter === 'all'
    if (!browsing || viewMode !== 'grid') return null
    return activeTabRuns.reduce<AiStudioIpcRunSummary | null>(
      (latest, item) =>
        !latest || (item.run.updatedAt || item.run.createdAt) > (latest.run.updatedAt || latest.run.createdAt) ? item : latest,
      null,
    )
  }, [hubTab, bucket, query, artistFilter, viewMode, activeTabRuns])
  const gridRuns = featuredRun ? filteredRuns.filter((item) => item !== featuredRun) : filteredRuns

  const resolveChannelCoverPath = useCallback(
    (group: HubChannelGroup): string | null => {
      if (group.id !== HUB_NO_CHANNEL_GROUP_ID) {
        const card = artistsMap[group.id]
        if (card?.primaryOfficialImagePath) return card.primaryOfficialImagePath
        if (card?.permanentCharacterSheetPath) return card.permanentCharacterSheetPath
      }
      const newestFirst = [...group.runs].sort((a, b) =>
        (b.run.updatedAt || b.run.createdAt).localeCompare(a.run.updatedAt || a.run.createdAt),
      )
      for (const item of newestFirst) {
        const thumb = enrichedByRun[item.run.id]?.thumbnailPath
        if (thumb) return thumb
      }
      return null
    },
    [artistsMap, enrichedByRun],
  )

  const handleTogglePause = useCallback(
    async (item: AiStudioIpcRunSummary) => {
      setBusyRunId(item.run.id)
      try {
        if (item.run.productionState === 'paused') {
          await api.aiStudio.resumeRun(item.run.id)
          onNotify(`Produção "${item.projectName}" retomada.`)
        } else {
          await api.aiStudio.pauseRun(item.run.id)
          onNotify(`Produção "${item.projectName}" pausada.`)
        }
        enrichedCache.delete(item.run.id)
        onRefresh()
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      } finally {
        setBusyRunId(null)
      }
    },
    [api, onNotify, onRefresh],
  )

  const handleBoostPriority = useCallback(
    async (item: AiStudioIpcRunSummary) => {
      const comfyItemId = item.queuePosition?.comfyItemId
      if (!comfyItemId) return
      setBusyRunId(item.run.id)
      try {
        const nextPrio = Math.max(1, (item.queuePosition?.comfyPriority ?? 100) - 20)
        await api.aiStudio.setComfyQueuePriority({ itemId: comfyItemId, priority: nextPrio })
        onNotify(`Prioridade de "${item.projectName}" elevada na fila ComfyUI (prio ${nextPrio}).`)
        onRefresh()
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      } finally {
        setBusyRunId(null)
      }
    },
    [api, onNotify, onRefresh],
  )

  const handleCancelPending = useCallback(
    async (item: AiStudioIpcRunSummary) => {
      setBusyRunId(item.run.id)
      try {
        const res = await api.aiStudio.cancelPendingJobs(item.run.id)
        onNotify(`${res.cancelledCount} tarefa(s) pendente(s) cancelada(s) em "${item.projectName}".`)
        onRefresh()
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      } finally {
        setBusyRunId(null)
      }
    },
    [api, onNotify, onRefresh],
  )

  const handleOpenPath = useCallback(
    (targetPath: string) => {
      void api.system.openPath(targetPath)
    },
    [api],
  )

  const handleNavigateRoute = useCallback(
    (route: string) => {
      navigate(route)
    },
    [navigate],
  )

  const handleExecuteFinalizeRun = useCallback(
    async (item: AiStudioIpcRunSummary) => {
      setBusyRunId(item.run.id)
      setFinalizingRun(true)
      try {
        await api.aiStudio.finalizeRun(item.run.id)
        enrichedCache.delete(item.run.id)
        setFinalizeTarget(null)
        setHubTab('finalized')
        onNotify(`Produção "${item.projectName}" finalizada (100%) e movida para Projetos finalizados.`)
        onRefresh()
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      } finally {
        setBusyRunId(null)
        setFinalizingRun(false)
      }
    },
    [api, onNotify, onRefresh, setHubTab],
  )

  const handleRequestFinalize = useCallback(
    (item: AiStudioIpcRunSummary) => {
      const hasLiveOps = item.activeJobsCount > 0 || (item.activeOperations?.length ?? 0) > 0
      if (hasLiveOps) {
        setFinalizeTarget(item)
        return
      }
      void handleExecuteFinalizeRun(item)
    },
    [handleExecuteFinalizeRun],
  )

  const handleReopenRun = useCallback(
    async (item: AiStudioIpcRunSummary) => {
      setBusyRunId(item.run.id)
      try {
        await api.aiStudio.reopenRun(item.run.id)
        enrichedCache.delete(item.run.id)
        setHubTab('active')
        onNotify(`Produção "${item.projectName}" reaberta e movida de volta para Em produção.`)
        onRefresh()
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      } finally {
        setBusyRunId(null)
      }
    },
    [api, onNotify, onRefresh, setHubTab],
  )

  const handleRequestDelete = useCallback((item: AiStudioIpcRunSummary) => {
    setDeleteDiskFolder(false)
    setDeleteTarget(item)
  }, [])

  const cardCallbacks = useMemo<HubCardCallbacks>(
    () => ({
      onOpenRun,
      onOpenOccurrences: setOccurrencesTargetRunId,
      onOpenPath: handleOpenPath,
      onNavigate: handleNavigateRoute,
      onBoostPriority: (item) => void handleBoostPriority(item),
      onTogglePause: (item) => void handleTogglePause(item),
      onRequestFinalize: handleRequestFinalize,
      onReopenRun: (item) => void handleReopenRun(item),
      onCancelPending: (item) => void handleCancelPending(item),
      onRequestDelete: handleRequestDelete,
    }),
    [
      onOpenRun,
      handleOpenPath,
      handleNavigateRoute,
      handleBoostPriority,
      handleTogglePause,
      handleRequestFinalize,
      handleReopenRun,
      handleCancelPending,
      handleRequestDelete,
    ],
  )

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    setDeletingRun(true)
    try {
      const res = await api.aiStudio.deleteRun({
        runId: deleteTarget.run.id,
        deleteDiskFolder,
      })
      enrichedCache.delete(deleteTarget.run.id)
      setEnrichedByRun((prev) => {
        const next = { ...prev }
        delete next[deleteTarget.run.id]
        return next
      })
      setDeleteTarget(null)
      setDeleteDiskFolder(false)
      onNotify(
        res.trashedDiskFolder
          ? `Produção "${res.projectName}" excluída e pasta local enviada para a Lixeira.`
          : `Produção "${res.projectName}" excluída (arquivos em disco e identidade do artista preservados).`,
      )
      onRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setDeletingRun(false)
    }
  }

  const featuredCard = featuredRun ? (
    <StudioHubGridCard
      featured
      item={featuredRun}
      enriched={enrichedByRun[featuredRun.run.id]}
      artistCard={featuredRun.run.channelId ? artistsMap[featuredRun.run.channelId] ?? null : null}
      isBusy={busyRunId === featuredRun.run.id}
      callbacks={cardCallbacks}
    />
  ) : null

  return (
    <div className="mx-auto flex w-full max-w-[1600px] min-w-0 flex-col gap-5 px-4 pb-16 pt-5 sm:px-6 lg:px-7">
      {/* Linha 1: Cabeçalho principal */}
      <header className="relative z-10 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          {activeChannelGroup ? (
            <div className="mb-1 flex items-center gap-1.5 text-xs text-muted">
              <button
                type="button"
                onClick={() => {
                  setSelectedChannelId(null)
                  setBucket('all')
                  setQuery('')
                }}
                className="transition-colors hover:text-text"
              >
                Clipe com IA
              </button>
              <span className="text-muted-2">/</span>
              <span className="truncate font-medium text-text">{activeChannelGroup.name}</span>
            </div>
          ) : null}
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="font-display text-[32px] leading-none">
              {activeChannelGroup ? activeChannelGroup.name : 'Clipe com IA'}
            </h1>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="text-body-sm text-muted">
            {hubTab === 'finalized'
              ? activeChannelGroup
                ? `Projetos finalizados de ${activeChannelGroup.name}.`
                : 'Acervo de videoclipes concluídos por canal ou artista.'
              : activeChannelGroup
                ? `Produções ativas de ${activeChannelGroup.name} — acompanhe progresso, referências e fila.`
                : showingChannelCards
                  ? 'Escolha um canal ou artista para abrir suas produções audiovisuais.'
                  : 'Central de produções musicais assistidas por IA.'}
          </p>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-2">
              {hub?.activeProfile?.isIsolated ? (
                <span
                  title={`Perfil isolado: ${hub.activeProfile.databasePath}`}
                  className="rounded-md border border-accent/30 bg-accent-subtle/40 px-2 py-0.5 text-xs font-medium text-accent"
                >
                  Perfil Isolado
                </span>
              ) : null}
              {hub?.storagePreflight?.freeGb != null ? (
                <span
                  title={hub.storagePreflight.warningMessage || `Volume ${hub.storagePreflight.targetDir}`}
                  className={`rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums ${
                    hub.storagePreflight.status === 'critical_insufficient'
                      ? 'border-danger/40 bg-danger-subtle/60 text-danger'
                      : hub.storagePreflight.status === 'warning_low_space'
                        ? 'border-caution/40 bg-caution-subtle/60 text-caution'
                        : 'border-transparent !px-0'
                  }`}
                >
                  Disco{' '}
                  {hub.storagePreflight.driveLetter
                    ? `${hub.storagePreflight.driveLetter.replace(/:+$/, '')}: `
                    : ''}
                  {hub.storagePreflight.freeGb.toFixed(1)} GB livres
                </span>
              ) : null}
              {buildInfo?.commitShort ? (
                <span
                  data-testid="hub-build-badge"
                  title={`${buildInfo.label}${buildInfo.branch ? ` · ${buildInfo.branch}` : ''}`}
                  className="font-mono text-xs tabular-nums text-muted-2"
                >
                  #{buildInfo.commitShort}
                  {buildInfo.dirty ? '+' : ''}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {hubTab === 'active' ? (
            <StudioButton
              variant={gpuPanelOpen ? 'secondary' : 'subtle'}
              size="sm"
              onClick={() => setGpuPanelOpen((prev) => !prev)}
              title="Exibir ou ocultar seleção inteligente de GPU RunPod"
            >
              <Cpu className="h-3.5 w-3.5" />
              GPU RunPod
            </StudioButton>
          ) : null}
          {activeChannelGroup && activeChannelGroup.id !== HUB_NO_CHANNEL_GROUP_ID ? (
            <StudioButton
              variant="subtle"
              size="sm"
              onClick={() => navigate(`/canais/${activeChannelGroup.id}/identidade`)}
            >
              <UserCheck className="h-3.5 w-3.5" />
              Identidade do artista
            </StudioButton>
          ) : null}
          <StudioButton
            variant="subtle"
            size="sm"
            loading={loading}
            onClick={() => {
              enrichedCache.clear()
              onRefresh()
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar
          </StudioButton>
          <StudioButton
            variant="primary"
            size="md"
            testId="btn-new-production"
            onClick={() => setWizardOpen(true)}
          >
            <Plus className="h-4 w-4" />
            Nova produção
          </StudioButton>
        </div>
      </header>

      {/* Painel GPU RunPod sob demanda (evita desperdiçar altura acima da vitrine de projetos) */}
      {hubTab === 'active' && gpuPanelOpen ? (
        <RunpodGpuSelectionPanel mode="compact" />
      ) : null}

      {/* Linha 2: Barra unificada de abas, filtros, busca e alternância de visualização */}
      <section className="relative z-10 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Abas Em produção / Finalizados */}
          <nav
            role="tablist"
            aria-label="Separar projetos em produção e finalizados"
            className="inline-flex items-center gap-5"
          >
            <button
              type="button"
              role="tab"
              data-testid="hub-tab-active"
              aria-selected={hubTab === 'active'}
              onClick={() => setHubTab('active')}
              className={`inline-flex h-9 items-center gap-2 border-b-[3px] text-[16px] font-bold transition-colors ${
                hubTab === 'active' ? 'border-accent text-text' : 'border-transparent text-muted hover:text-text'
              }`}
            >
              <span>Em produção</span>
              <span className="text-body-sm font-semibold tabular-nums text-muted">{activeTabRuns.length}</span>
            </button>

            <button
              type="button"
              role="tab"
              data-testid="hub-tab-finalized"
              aria-selected={hubTab === 'finalized'}
              onClick={() => setHubTab('finalized')}
              className={`inline-flex h-9 items-center gap-2 border-b-[3px] text-[16px] font-bold transition-colors ${
                hubTab === 'finalized' ? 'border-accent text-text' : 'border-transparent text-muted hover:text-text'
              }`}
            >
              <span>Projetos finalizados</span>
              <span className="text-body-sm font-semibold tabular-nums text-muted">{finalizedTabRuns.length}</span>
            </button>
          </nav>

          {/* Busca, ordenação e modo de grade */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1.5">
            {activeChannelGroup ? (
              <StudioButton
                variant="secondary"
                size="xs"
                testId="btn-back-to-channels"
                onClick={() => {
                  setSelectedChannelId(null)
                  setBucket('all')
                  setQuery('')
                }}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Cantores
              </StudioButton>
            ) : null}

            <div className="relative min-w-[140px] flex-1 sm:max-w-[200px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  activeChannelGroup
                    ? `Pesquisar em ${activeChannelGroup.name}...`
                    : showingChannelCards
                      ? 'Pesquisar cantor ou música...'
                      : 'Pesquisar música...'
                }
                className="h-8 w-full min-w-0 rounded-lg border border-border-soft bg-input pl-8 pr-2.5 text-xs text-text placeholder:text-muted-2 focus:border-accent"
              />
            </div>

            {!showingChannelCards && !activeChannelGroup ? (
              <select
                aria-label="Filtrar por artista"
                value={artistFilter}
                onChange={(e) => setArtistFilter(e.target.value)}
                className="h-8 max-w-[148px] rounded-lg border border-border-soft bg-input px-2 text-xs text-text focus:border-accent"
              >
                <option value="all">Todos os artistas</option>
                {artistOptions.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            ) : null}

            {!showingChannelCards ? (
              <select
                aria-label="Ordenar produções"
                data-testid="hub-sort-select"
                value={sortMode}
                onChange={(e) => handleSortModeChange(e.target.value as HubSortMode)}
                className="h-8 max-w-[175px] rounded-lg border border-border-soft bg-input px-2 text-xs text-text focus:border-accent"
              >
                {HUB_SORT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            ) : null}

            {!activeChannelGroup ? (
              <StudioSegmentedControl
                size="xs"
                value={groupingMode}
                onChange={(mode) => {
                  setGroupingMode(mode)
                  if (mode === 'all') setSelectedChannelId(null)
                }}
                options={[
                  { value: 'by_channel', label: 'Por cantor', icon: <Users className="h-3.5 w-3.5" /> },
                  { value: 'all', label: 'Todas', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
                ]}
              />
            ) : null}
            {!showingChannelCards ? (
              <StudioSegmentedControl
                size="xs"
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'grid', label: 'Grade', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
                  { value: 'list', label: 'Lista', icon: <List className="h-3.5 w-3.5" /> },
                ]}
              />
            ) : null}
          </div>
        </div>

        {/* Filtros de status compactos (somente na aba Em produção) */}
        {hubTab === 'active' ? (
          <div
            role="group"
            aria-label="Filtrar produções por status"
            className="flex flex-wrap items-center gap-2"
          >
            {ACTIVE_BUCKET_OPTIONS.map(({ id, label }) => {
              const count = bucketCounts[id]
              const active = bucket === id
              const dot =
                id === 'in_progress'
                  ? 'bg-accent'
                  : id === 'queued'
                    ? 'bg-info'
                    : id === 'needs_review' || id === 'error'
                      ? 'bg-caution'
                      : 'bg-muted-2'
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setBucket(active && id !== 'all' ? 'all' : id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition-colors ${
                    active
                      ? 'bg-text text-tinta'
                      : count > 0 || id === 'all'
                        ? 'bg-elevated text-text hover:bg-hover'
                        : 'text-muted hover:text-text'
                  }`}
                >
                  {id !== 'all' ? (
                    <span
                      aria-hidden
                      className={`h-1.5 w-1.5 rounded-full ${count > 0 ? dot : 'bg-border-strong'}`}
                    />
                  ) : null}
                  <span>{label}</span>
                  <span className="tabular-nums font-medium">{count}</span>
                </button>
              )
            })}
          </div>
        ) : null}
      </section>

      {/* Lista / Grade de canais ou produções */}
      {loading && runs.length === 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-4">
          {[1, 2, 3].map((k) => (
            <div
              key={k}
              className="aspect-video animate-pulse rounded-2xl bg-card"
            />
          ))}
        </div>
      ) : filteredRuns.length === 0 ? (
        <StudioEmptyState
          icon={
            hubTab === 'finalized' ? (
              <CheckCircle2 className="h-5 w-5 text-success" />
            ) : (
              <Sparkles className="h-5 w-5 text-muted" />
            )
          }
          title={
            runs.length === 0
              ? 'Nenhuma produção criada ainda'
              : hubTab === 'finalized' && tabScopedRuns.length === 0
                ? 'Nenhum projeto finalizado ainda'
                : hubTab === 'active' && tabScopedRuns.length === 0
                  ? 'Todas as produções já foram finalizadas'
                  : 'Nenhuma produção corresponde aos filtros'
          }
          description={
            runs.length === 0
              ? 'Crie sua primeira produção musical guiada para analisar o áudio, aprovar a direção artística e gerar o clipe completo.'
              : hubTab === 'finalized' && tabScopedRuns.length === 0
                ? 'Quando terminar um vídeo, clique em "Finalizar" no card ou dentro da produção para marcá-lo como 100% e movê-lo automaticamente para esta aba.'
                : hubTab === 'active' && tabScopedRuns.length === 0
                  ? 'Você pode consultar seus projetos concluídos na aba Projetos finalizados ou iniciar uma nova produção.'
                  : 'Limpe os filtros ativos ou altere o termo de busca para visualizar suas produções.'
          }
          action={
            runs.length === 0 ? (
              <StudioButton variant="primary" onClick={() => setWizardOpen(true)}>
                <Plus className="h-4 w-4" />
                Criar primeira produção
              </StudioButton>
            ) : hubTab === 'finalized' && tabScopedRuns.length === 0 ? (
              <StudioButton variant="secondary" onClick={() => setHubTab('active')}>
                Ver projetos em produção
              </StudioButton>
            ) : hubTab === 'active' && tabScopedRuns.length === 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <StudioButton variant="secondary" onClick={() => setHubTab('finalized')}>
                  <CheckCircle2 className="h-4 w-4 text-success" />
                  Ver projetos finalizados ({finalizedTabRuns.length})
                </StudioButton>
                <StudioButton variant="primary" onClick={() => setWizardOpen(true)}>
                  <Plus className="h-4 w-4" />
                  Nova produção
                </StudioButton>
              </div>
            ) : (
              <StudioButton
                variant="secondary"
                onClick={() => {
                  setBucket('all')
                  setArtistFilter('all')
                  setQuery('')
                }}
              >
                Limpar filtros
              </StudioButton>
            )
          }
        />
      ) : showingChannelCards ? (
        <>
          {featuredCard}
          <p className={`text-body-sm text-muted ${featuredRun ? 'pt-4' : ''}`}>
            {visibleChannelGroups.length}{' '}
            {visibleChannelGroups.length === 1 ? 'cantor' : 'cantores'} · {filteredRuns.length}{' '}
            {filteredRuns.length === 1 ? 'produção' : 'produções'}
          </p>
          <div
            data-testid="hub-channels-grid"
            className="relative z-[1] grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
          >
            {visibleChannelGroups.map((group) => (
              <StudioHubChannelCard
                key={group.id}
                group={group}
                coverPath={resolveChannelCoverPath(group)}
                onSelect={(id) => {
                  setSelectedChannelId(id)
                  setQuery('')
                }}
                onOpenIdentity={(channelId) => navigate(`/canais/${channelId}/identidade`)}
              />
            ))}
          </div>
        </>
      ) : viewMode === 'grid' ? (
        <div data-testid="hub-productions-grid" className="flex flex-col gap-10">
          {featuredCard}
          {gridRuns.length > 0 ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-x-5 gap-y-9 relative z-[1]">
              {gridRuns.map((item) => (
                <StudioHubGridCard
                  key={item.run.id}
                  item={item}
                  enriched={enrichedByRun[item.run.id]}
                  artistCard={item.run.channelId ? artistsMap[item.run.channelId] ?? null : null}
                  isBusy={busyRunId === item.run.id}
                  callbacks={cardCallbacks}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        /* Visualização em lista densa (responsiva em telas menores) */
        <div className="min-w-0 overflow-hidden rounded-xl border border-border-soft bg-card shadow-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border-soft bg-topbar text-[11px] font-medium text-muted">
                  <th className="px-3 py-2.5 sm:px-4">Produção</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Progresso</th>
                  <th className="hidden px-3 py-2.5 md:table-cell">Duração</th>
                  <th className="hidden px-3 py-2.5 lg:table-cell">Decorrido</th>
                  <th className="hidden px-3 py-2.5 xl:table-cell">Recursos</th>
                  <th className="px-3 py-2.5 text-right sm:px-4">Ações</th>
                </tr>
              </thead>
              <tbody data-testid="hub-productions-list" className="divide-y divide-border-soft">
                {filteredRuns.map((item) => (
                  <StudioHubListRow
                    key={item.run.id}
                    item={item}
                    enriched={enrichedByRun[item.run.id]}
                    artistCard={item.run.channelId ? artistsMap[item.run.channelId] ?? null : null}
                    isBusy={busyRunId === item.run.id}
                    callbacks={cardCallbacks}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Assistente de criação em 4 etapas */}
      <StudioCreationWizardModal
        open={wizardOpen}
        hub={hub}
        initialChannelId={
          activeChannelGroup && activeChannelGroup.id !== HUB_NO_CHANNEL_GROUP_ID
            ? activeChannelGroup.id
            : null
        }
        onClose={() => setWizardOpen(false)}
        onCreateRun={async (payload) => {
          await onCreateRun(payload)
          setWizardOpen(false)
        }}
        onNotify={onNotify}
      />

      {/* Gaveta sob demanda com histórico completo de ocorrências da produção */}
      <StudioHubOccurrencesDrawer
        item={occurrencesTarget}
        onClose={() => setOccurrencesTargetRunId(null)}
        onOpenRun={onOpenRun}
      />

      {/* Modal de confirmação quando há tarefas ativas em execução antes de finalizar */}
      <StudioModal
        open={Boolean(finalizeTarget)}
        testId="modal-finalize-production"
        maxWidth="max-w-lg"
        title="Finalizar produção agora?"
        subtitle={
          finalizeTarget
            ? `${finalizeTarget.projectName}${finalizeTarget.artistName ? ` · ${finalizeTarget.artistName}` : ''}`
            : undefined
        }
        onClose={() => {
          if (!finalizingRun) setFinalizeTarget(null)
        }}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <StudioButton
              variant="secondary"
              size="sm"
              disabled={finalizingRun}
              onClick={() => setFinalizeTarget(null)}
            >
              Cancelar
            </StudioButton>
            <StudioButton
              variant="primary"
              size="sm"
              testId="btn-confirm-finalize-production"
              loading={finalizingRun}
              onClick={() => {
                if (finalizeTarget) void handleExecuteFinalizeRun(finalizeTarget)
              }}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Finalizar (100%)
            </StudioButton>
          </div>
        }
      >
        {finalizeTarget ? (
          <div className="space-y-3 text-xs text-muted">
            <p className="leading-relaxed text-text">
              A produção <strong>{finalizeTarget.projectName}</strong> possui tarefas em andamento ou na fila.
              Ao confirmar, as tarefas pendentes serão encerradas com segurança, o progresso passará para{' '}
              <strong>100%</strong> e o projeto será movido para a aba <strong>Projetos finalizados</strong>.
            </p>
            <div className="rounded-lg border border-border-soft bg-elevated/60 p-3 text-[11px] leading-relaxed">
              Todas as mídias, frames, vídeos e projetos do Editor serão preservados integralmente — e você poderá
              reabrir a produção quando quiser.
            </div>
          </div>
        ) : null}
      </StudioModal>

      {/* Modal de confirmação segura para exclusão de produção */}
      <StudioModal
        open={Boolean(deleteTarget)}
        testId="modal-delete-production"
        maxWidth="max-w-lg"
        title="Excluir produção"
        subtitle={
          deleteTarget
            ? `${deleteTarget.projectName}${deleteTarget.artistName ? ` · ${deleteTarget.artistName}` : ''}`
            : undefined
        }
        onClose={() => {
          if (!deletingRun) setDeleteTarget(null)
        }}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <StudioButton
              variant="secondary"
              size="sm"
              disabled={deletingRun}
              onClick={() => setDeleteTarget(null)}
            >
              Cancelar
            </StudioButton>
            <StudioButton
              variant="danger"
              size="sm"
              testId="btn-confirm-delete-production"
              loading={deletingRun}
              onClick={() => void handleConfirmDelete()}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir produção
            </StudioButton>
          </div>
        }
      >
        {deleteTarget ? (
          <div className="space-y-3.5 text-xs text-muted">
            <p className="leading-relaxed text-text">
              Esta ação remove a produção <strong>{deleteTarget.projectName}</strong> da Central de Produções,
              incluindo seus conceitos, storyboard, filas pendentes e histórico no banco local.
            </p>
            <div className="rounded-lg border border-border-soft bg-elevated/60 p-3 text-[11px] leading-relaxed">
              <strong className="text-text">Preservado com segurança:</strong> a identidade permanente do artista
              (CharacterSheet, BandSheet e perfil do canal) <strong>nunca</strong> é excluída.
            </div>
            {deleteTarget.projectFolderPath ? (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-soft bg-input/60 p-3">
                <input
                  type="checkbox"
                  checked={deleteDiskFolder}
                  onChange={(e) => setDeleteDiskFolder(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-danger"
                />
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block font-medium text-text">
                    Também enviar a pasta local desta produção para a Lixeira
                  </span>
                  <span className="block break-all text-[11px] text-muted-2">
                    {deleteTarget.projectFolderPath}
                  </span>
                </span>
              </label>
            ) : null}
          </div>
        ) : null}
      </StudioModal>
    </div>
  )
}
