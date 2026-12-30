import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import {
  AlertTriangle,
  CheckSquare,
  Clapperboard,
  Crosshair,
  FolderOpen,
  Image as ImageIcon,
  ListPlus,
  Loader2,
  Mic2,
  Music2,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react'
import { sceneNumberFromAsset } from '@shared/editor/syncToMusic'
import {
  EDITOR_MAX_WATERMARKS,
  EDITOR_WATERMARK_CORNERS,
  EDITOR_WATERMARK_CORNER_LABEL,
  formatDuration,
  type EditorAsset,
  type EditorAssetOrigin,
  type EditorLipsyncGroup,
  type EditorWatermark,
} from '@shared/editor/types'
import { getAtlasApi } from '../../lib/api'
import {
  assetPlaybackUrl,
  assetThumbDisplayUrl,
  EDITOR_ASSET_DRAG_TYPE,
  formatBytes,
} from '../../lib/editor/editorMedia'
import { cn } from '../../lib/utils'
import type { EditorAnimationKind } from '@shared/editor/animationsCatalog'
import type { EditorEffectId } from '@shared/editor/effectsCatalog'
import type { EditorTransitionId } from '@shared/editor/transitionsCatalog'
import type { EditorLibraryTool } from './editorLibraryTools'
import type {
  EditingDirectorAutonomyMode,
  EditingDirectorProvider,
} from '@shared/agents/claude'
import type { EditorTimeline } from '@shared/editor/types'
import type { MusicCaptionLanguage } from '@shared/musicAnalysis'
import { AnimationsLibraryPanel } from './AnimationsLibraryPanel'
import { AiDirectorLibraryPanel, type IncomingAiPromptDraft } from './AiDirectorLibraryPanel'
import { CaptionsLibraryPanel } from './CaptionsLibraryPanel'
import { EffectsLibraryPanel } from './EffectsLibraryPanel'
import { RemotionLibraryPanel, type RemotionAiPromptDraft } from './RemotionLibraryPanel'
import { TextLibraryPanel, type MotionSelectionPayload } from './TextLibraryPanel'
import { TransitionsLibraryPanel, type AppliedTransitionItem } from './TransitionsLibraryPanel'

function isSyncableVideo(asset: EditorAsset): boolean {
  return asset.kind === 'video' && asset.available !== false
}

type MediaFilter = 'all' | 'lipsync' | 'stage'

const MEDIA_FILTERS: Array<{ id: MediaFilter; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'lipsync', label: 'Lipsync' },
  { id: 'stage', label: 'Encenação' },
]

function isLipsyncVideo(asset: EditorAsset): boolean {
  return asset.kind === 'video' && asset.origin === 'lipsync'
}

function isStageVideo(asset: EditorAsset): boolean {
  return asset.kind === 'video' && asset.origin !== 'lipsync'
}

function AudioWaveformThumb({ seed }: { seed: string }) {
  const pathD = useMemo(() => {
    let hash = 0
    for (let i = 0; i < seed.length; i += 1) {
      hash = (hash * 31 + seed.charCodeAt(i)) | 0
    }
    const parts: string[] = []
    for (let i = 0; i < 64; i += 1) {
      const x = 6 + i * 3.6
      const h = 4 + Math.abs(Math.sin(i * 1.43 + hash) * Math.cos(i * 0.27)) * 28
      parts.push(`M${x.toFixed(1)} ${(45 - h).toFixed(1)}V${(45 + h).toFixed(1)}`)
    }
    return parts.join(' ')
  }, [seed])

  return (
    <div className="flex h-full w-full items-center justify-center bg-night">
      <svg
        viewBox="0 0 240 90"
        preserveAspectRatio="none"
        className="h-full w-full opacity-85"
        aria-hidden
      >
        <path d={pathD} stroke="#57d293" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      </svg>
    </div>
  )
}

function AssetThumb({ asset }: { asset: EditorAsset }) {
  if (asset.kind === 'audio') {
    return <AudioWaveformThumb seed={asset.id || asset.name} />
  }
  if (!asset.thumbsUrl || asset.thumbsTileWidth < 1) {
    const fallbackImg =
      asset.kind === 'image' ? assetThumbDisplayUrl(assetPlaybackUrl(asset) || asset.coverUrl, 360) : null
    if (fallbackImg) {
      return (
        <img
          src={fallbackImg}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="h-full w-full object-cover"
        />
      )
    }
    return (
      <div className="flex h-full w-full items-center justify-center bg-overlay">
        {asset.kind === 'image' ? (
          <ImageIcon className="h-6 w-6 text-muted-2" />
        ) : (
          <Loader2 className="h-5 w-5 animate-spin text-muted-2" />
        )}
      </div>
    )
  }
  if (asset.kind === 'image') {
    return (
      <img
        src={assetThumbDisplayUrl(asset.thumbsUrl, 360) ?? asset.thumbsUrl}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        className="h-full w-full object-cover"
      />
    )
  }
  const middle = Math.floor(asset.thumbsCount / 2)
  const percent = asset.thumbsCount > 1 ? (middle / (asset.thumbsCount - 1)) * 100 : 0
  return (
    <div className="relative h-full w-full overflow-hidden">
      <img
        src={asset.thumbsUrl}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        className="h-full max-w-none object-cover"
        style={{
          width: `${Math.max(1, asset.thumbsCount) * 100}%`,
          transform: `translateX(-${asset.thumbsCount > 1 ? (middle / asset.thumbsCount) * 100 : 0}%)`,
          objectPosition: `${percent}% 0`,
        }}
      />
    </div>
  )
}

const AssetCard = memo(function AssetCard({
  asset,
  used,
  selected,
  syncPartLabel,
  onSelect,
  onAdd,
  onSync,
  onRemove,
  onSetOrigin,
}: {
  asset: EditorAsset
  used: boolean
  selected: boolean
  syncPartLabel: string | null
  onSelect: (event: ReactMouseEvent) => void
  onAdd: () => void
  onSync: () => void
  onRemove: () => void
  onSetOrigin?: (origin: EditorAssetOrigin) => void
}) {
  const unavailable = asset.available === false
  const canSync = Boolean(syncPartLabel) && !unavailable
  const isVideo = asset.kind === 'video'
  const tagLabel =
    asset.kind === 'audio'
      ? 'ÁUDIO'
      : asset.kind === 'image'
        ? 'IMG'
        : asset.origin === 'lipsync'
          ? 'LIPSYNC'
          : 'VÍDEO'

  const metaLabel =
    asset.kind === 'image'
      ? asset.width > 0
        ? `${asset.width}×${asset.height}`
        : 'Imagem'
      : syncPartLabel
        ? `${formatDuration(asset.duration)} · ${syncPartLabel}`
        : `${formatDuration(asset.duration)}${asset.width > 0 ? ` · ${asset.height}p` : ''}`

  return (
    <div
      draggable={!unavailable}
      onDragStart={(event) => {
        event.dataTransfer.setData(EDITOR_ASSET_DRAG_TYPE, asset.id)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      onClick={onSelect}
      onDoubleClick={() => !unavailable && onAdd()}
      title={asset.sourcePath}
      className={cn(
        'group relative flex min-w-0 flex-col overflow-hidden rounded-[5px] border bg-card transition-colors',
        selected ? 'border-accent ring-1 ring-accent/45' : 'border-border',
        unavailable ? 'opacity-60' : 'cursor-grab hover:border-border-strong active:cursor-grabbing',
      )}
    >
      <div className="relative aspect-video w-full overflow-hidden bg-overlay">
        <AssetThumb asset={asset} />

        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[9px] font-medium text-white/90">
          {tagLabel}
        </span>

        {asset.proxyStatus === 'pending' ? (
          <span className="pointer-events-none absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[9px] text-white/90">
            <Loader2 className="h-2.5 w-2.5 animate-spin" />
            Otimizando
          </span>
        ) : null}

        {used ? (
          <>
            <span
              className="pointer-events-none absolute right-1.5 top-1.5 rounded border border-accent/40 bg-night/85 px-1.5 py-0.5 text-[10px] font-medium leading-none text-accent"
              title="Já está na timeline"
            >
              Em uso
            </span>
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-accent"
            />
          </>
        ) : null}

        {unavailable ? (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60">
            <AlertTriangle className="h-5 w-5 text-warning" />
          </div>
        ) : null}

        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/60 px-1.5 opacity-0 transition-opacity group-hover:opacity-100">
          {canSync ? (
            <button
              type="button"
              title={
                syncPartLabel === 'Áudio'
                  ? 'Alinhar este vídeo automaticamente pelo áudio com a música na timeline'
                  : `Sincronizar com ${syncPartLabel} da música`
              }
              onClick={(event) => {
                event.stopPropagation()
                onSync()
              }}
              className="flex max-w-full items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-[10px] font-semibold text-on-accent shadow-sm"
            >
              <Crosshair className="h-3 w-3 shrink-0" />
              <span className="truncate">Sync · {syncPartLabel}</span>
            </button>
          ) : null}
          {isVideo && onSetOrigin ? (
            <button
              type="button"
              title={
                asset.origin === 'lipsync'
                  ? 'Mover para Encenação / show'
                  : 'Mover para Lipsync'
              }
              onClick={(event) => {
                event.stopPropagation()
                onSetOrigin(asset.origin === 'lipsync' ? 'file' : 'lipsync')
              }}
              className="flex max-w-full items-center gap-1 rounded-full bg-elevated/95 px-2.5 py-1 text-[10px] font-semibold text-text hover:bg-hover"
            >
              {asset.origin === 'lipsync' ? (
                <Clapperboard className="h-3 w-3 shrink-0" />
              ) : (
                <Mic2 className="h-3 w-3 shrink-0" />
              )}
              <span className="truncate">
                {asset.origin === 'lipsync' ? '→ Encenação' : '→ Lipsync'}
              </span>
            </button>
          ) : null}
          <button
            type="button"
            title="Remover da biblioteca"
            onClick={(event) => {
              event.stopPropagation()
              onRemove()
            }}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-elevated text-muted hover:text-danger"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-semibold leading-tight text-text">{asset.name}</p>
          <p className="mt-0.5 truncate text-[10px] leading-tight text-muted-2">{metaLabel}</p>
        </div>
        {!unavailable ? (
          <button
            type="button"
            title="Adicionar à timeline na posição da agulha"
            onClick={(event) => {
              event.stopPropagation()
              onAdd()
            }}
            className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded bg-elevated text-accent transition-colors hover:bg-accent hover:text-on-accent"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  )
})

function MediaSection({
  title,
  Icon,
  count,
  children,
}: {
  title: string
  Icon: LucideIcon
  count: number
  children: ReactNode
}) {
  if (count === 0) return null
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-1.5 px-0.5">
        <Icon className="h-3.5 w-3.5 text-muted-2" />
        <h3 className="text-[10px] font-semibold text-muted-2">
          {title}
        </h3>
        <span className="rounded-full bg-elevated px-1.5 py-0.5 text-[9px] tabular-nums text-muted">
          {count}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2.5">{children}</div>
    </section>
  )
}

export function MediaPanel({
  tool,
  assets,
  usedAssetIds,
  busy,
  onImportDialog,
  onImportFiles,
  onImportLipsync,
  onAdd,
  onSync,
  onSyncMany,
  onSelectedVideosChange,
  onRemove,
  onSetOrigin,
  onPickEffect,
  onPickTransition,
  onClearTransition,
  onRemoveClipTransition,
  onClearAllTransitions,
  onFocusClip,
  activeTransitionId,
  appliedTransitions,
  fps,
  activeEffectIds,
  animationTarget,
  onAnimationTargetChange,
  activeAnimation,
  hasWatermark,
  onPickAnimation,
  onClearAnimationKind,
  onPickTextTemplate,
  selectedMotionModelId,
  selectedMotionPresetId,
  onSelectMotionModel,
  onInsertMotionModel,
  onMotionPresetImportError,
  onMotionPresetImportSuccess,
  captionSourceName,
  captionBusy,
  onGenerateCaptions,
  watermarks = [],
  selectedWatermarkId,
  onSelectWatermark,
  onPickWatermark,
  onUseAssetAsWatermark,
  onPatchWatermark,
  onRemoveWatermark,
  onOpenWatermarkConfig,
  projectId,
  timeline,
  upgradeableImagesCount = 0,
  canUndo = false,
  selectedAiProvider = 'claude',
  onSelectAiProvider,
  aiStudioRunId = null,
  initialAiAutonomyMode = null,
  onUpgradeFramesNow,
  onApplyAiTimeline,
  onUndoAiEdit,
  onOpenSettings,
  onAiToast,
  onRefreshProjectAssets,
  incomingAiPromptDraft = null,
  onConsumeIncomingAiPromptDraft,
  onOpenAiDirector,
}: {
  tool: EditorLibraryTool
  assets: EditorAsset[]
  usedAssetIds: Set<string>
  busy: boolean
  onImportDialog: () => void
  onImportFiles: (files: File[]) => void
  onImportLipsync: (paths: string[], addToTimeline: boolean) => void
  onAdd: (asset: EditorAsset) => void
  onSync: (asset: EditorAsset) => void
  onSyncMany: (assets: EditorAsset[]) => void
  onSelectedVideosChange?: (assetIds: string[]) => void
  onRemove: (asset: EditorAsset) => void
  onSetOrigin?: (asset: EditorAsset, origin: EditorAssetOrigin) => void
  onPickEffect?: (id: EditorEffectId, options?: { applyToAll?: boolean }) => void
  onPickTransition?: (id: EditorTransitionId) => void
  onClearTransition?: () => void
  onRemoveClipTransition?: (clipId: string) => void
  onClearAllTransitions?: () => void
  onFocusClip?: (clipId: string, time: number) => void
  activeTransitionId?: string | null
  appliedTransitions?: AppliedTransitionItem[]
  fps?: number
  activeEffectIds?: string[]
  animationTarget?: 'clip' | 'watermark'
  onAnimationTargetChange?: (target: 'clip' | 'watermark') => void
  activeAnimation?: { inId: string | null; outId: string | null; comboId: string | null } | null
  hasWatermark?: boolean
  onPickAnimation?: (kind: EditorAnimationKind, id: string) => void
  onClearAnimationKind?: (kind: EditorAnimationKind) => void
  onPickTextTemplate?: (templateId: string) => void
  selectedMotionModelId?: string | null
  selectedMotionPresetId?: string | null
  onSelectMotionModel?: (payload: MotionSelectionPayload) => void
  onInsertMotionModel?: (payload: MotionSelectionPayload) => void
  onMotionPresetImportError?: (message: string) => void
  onMotionPresetImportSuccess?: (name: string) => void
  captionSourceName?: string | null
  captionBusy?: boolean
  onGenerateCaptions?: (language: MusicCaptionLanguage) => void
  watermarks?: EditorWatermark[]
  selectedWatermarkId?: string | null
  onSelectWatermark?: (id: string) => void
  onPickWatermark?: (targetId?: string | null) => void
  onUseAssetAsWatermark?: (asset: EditorAsset) => void
  onPatchWatermark?: (
    watermarkId: string,
    patch: Partial<Pick<EditorWatermark, 'corner' | 'scale' | 'opacity' | 'margin'>>,
  ) => void
  onRemoveWatermark?: (watermarkId: string) => void
  onOpenWatermarkConfig?: () => void
  projectId?: string
  timeline?: EditorTimeline
  upgradeableImagesCount?: number
  canUndo?: boolean
  selectedAiProvider?: EditingDirectorProvider
  onSelectAiProvider?: (provider: EditingDirectorProvider) => void
  aiStudioRunId?: string | null
  initialAiAutonomyMode?: EditingDirectorAutonomyMode | null
  onUpgradeFramesNow?: () => void
  onApplyAiTimeline?: (timeline: EditorTimeline, summary: string) => void
  onUndoAiEdit?: () => void
  onOpenSettings?: () => void
  onAiToast?: (message: string, tone?: 'default' | 'success' | 'error') => void
  onRefreshProjectAssets?: () => Promise<EditorAsset[]>
  incomingAiPromptDraft?: IncomingAiPromptDraft | null
  onConsumeIncomingAiPromptDraft?: (nonce: number) => void
  onOpenAiDirector?: (draft?: RemotionAiPromptDraft) => void
}) {
  const api = getAtlasApi()
  const [dragOver, setDragOver] = useState(false)
  const [groups, setGroups] = useState<EditorLipsyncGroup[] | null>(null)
  const [loadingGroups, setLoadingGroups] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all')
  const [mediaQuery, setMediaQuery] = useState('')
  const [audioQuery, setAudioQuery] = useState('')
  const lastClickedIdRef = useRef<string | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  const visualAssetsAll = useMemo(
    () => assets.filter((asset) => asset.kind !== 'audio'),
    [assets],
  )
  const audioAssetsAll = useMemo(
    () => assets.filter((asset) => asset.kind === 'audio'),
    [assets],
  )
  const imageAssetsAll = useMemo(
    () => assets.filter((asset) => asset.kind === 'image' && asset.available !== false),
    [assets],
  )

  const filteredMediaAssets = useMemo(() => {
    const q = mediaQuery.trim().toLowerCase()
    if (!q) return visualAssetsAll
    return visualAssetsAll.filter((asset) => asset.name.toLowerCase().includes(q))
  }, [mediaQuery, visualAssetsAll])

  const filteredAudioAssets = useMemo(() => {
    const q = audioQuery.trim().toLowerCase()
    if (!q) return audioAssetsAll
    return audioAssetsAll.filter((asset) => asset.name.toLowerCase().includes(q))
  }, [audioAssetsAll, audioQuery])

  const lipsyncVideos = useMemo(
    () => filteredMediaAssets.filter(isLipsyncVideo),
    [filteredMediaAssets],
  )
  const stageVideos = useMemo(
    () => filteredMediaAssets.filter(isStageVideo),
    [filteredMediaAssets],
  )
  const imageAssets = useMemo(
    () => filteredMediaAssets.filter((asset) => asset.kind === 'image'),
    [filteredMediaAssets],
  )
  const videoAssets = useMemo(() => {
    if (mediaFilter === 'lipsync') return lipsyncVideos.filter(isSyncableVideo)
    if (mediaFilter === 'stage') return stageVideos.filter(isSyncableVideo)
    return filteredMediaAssets.filter(isSyncableVideo)
  }, [filteredMediaAssets, lipsyncVideos, mediaFilter, stageVideos])

  const videoIdSet = useMemo(() => new Set(videoAssets.map((asset) => asset.id)), [videoAssets])
  const selectedVideos = useMemo(
    () => videoAssets.filter((asset) => selectedIds.includes(asset.id)),
    [selectedIds, videoAssets],
  )

  useEffect(() => {
    setSelectedIds((prev) => prev.filter((id) => videoIdSet.has(id)))
  }, [videoIdSet])

  useEffect(() => {
    onSelectedVideosChange?.(selectedVideos.map((asset) => asset.id))
  }, [onSelectedVideosChange, selectedVideos])

  const loadGroups = useCallback(async () => {
    setLoadingGroups(true)
    try {
      setGroups(await api.editor.listLipsync())
    } catch {
      setGroups([])
    } finally {
      setLoadingGroups(false)
    }
  }, [api])

  useEffect(() => {
    if (tool === 'lipsync' && groups === null) void loadGroups()
  }, [groups, loadGroups, tool])

  const assetsByPath = useMemo(() => {
    const map = new Map<string, EditorAsset>()
    for (const asset of assets) map.set(asset.sourcePath.toLowerCase(), asset)
    return map
  }, [assets])

  const assetById = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets])

  const selectAllVideos = useCallback(() => {
    setSelectedIds(videoAssets.map((asset) => asset.id))
  }, [videoAssets])

  const clearSelection = useCallback(() => setSelectedIds([]), [])

  const handleAssetSelect = useCallback(
    (asset: EditorAsset, event: ReactMouseEvent) => {
      if (!isSyncableVideo(asset)) {
        setSelectedIds([])
        lastClickedIdRef.current = null
        return
      }
      const ids = videoAssets.map((item) => item.id)
      const index = ids.indexOf(asset.id)
      if (index < 0) return

      if (event.shiftKey && lastClickedIdRef.current) {
        const anchor = ids.indexOf(lastClickedIdRef.current)
        if (anchor >= 0) {
          const [from, to] = anchor < index ? [anchor, index] : [index, anchor]
          setSelectedIds(ids.slice(from, to + 1))
          return
        }
      }

      if (event.metaKey || event.ctrlKey) {
        setSelectedIds((prev) =>
          prev.includes(asset.id) ? prev.filter((id) => id !== asset.id) : [...prev, asset.id],
        )
      } else {
        setSelectedIds([asset.id])
      }
      lastClickedIdRef.current = asset.id
    },
    [videoAssets],
  )

  const syncTargets = selectedVideos.length > 0 ? selectedVideos : videoAssets
  const syncLabel =
    selectedVideos.length > 0
      ? `Sincronizar ${selectedVideos.length}`
      : videoAssets.length > 0
        ? 'Sincronizar todos'
        : 'Sincronizar'

  const onDrop = (event: ReactDragEvent) => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    setDragOver(false)
    const files = Array.from(event.dataTransfer.files ?? [])
    if (files.length > 0) onImportFiles(files)
  }

  const onPanelKeyDown = (event: ReactKeyboardEvent) => {
    if (tool !== 'media') return
    const mod = event.metaKey || event.ctrlKey
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      selectAllVideos()
      return
    }
    if (event.key === 'Escape') {
      clearSelection()
    }
  }

  if (tool === 'ai' && projectId && timeline) {
    return (
      <AiDirectorLibraryPanel
        projectId={projectId}
        timeline={timeline}
        upgradeableImagesCount={upgradeableImagesCount}
        busy={busy}
        canUndo={canUndo}
        selectedProvider={selectedAiProvider}
        aiStudioRunId={aiStudioRunId}
        initialAutonomyMode={initialAiAutonomyMode}
        incomingPromptDraft={incomingAiPromptDraft}
        onConsumeIncomingPromptDraft={onConsumeIncomingAiPromptDraft}
        onProviderChange={(provider) => onSelectAiProvider?.(provider)}
        onUpgradeFramesNow={() => onUpgradeFramesNow?.()}
        onApplyTimeline={(nextTimeline, summary) => onApplyAiTimeline?.(nextTimeline, summary)}
        onUndo={() => onUndoAiEdit?.()}
        onOpenSettings={() => onOpenSettings?.()}
        onToast={(message, tone) => onAiToast?.(message, tone)}
      />
    )
  }

  if (tool === 'remotion' && projectId && timeline) {
    return (
      <RemotionLibraryPanel
        projectId={projectId}
        timeline={timeline}
        assets={assets}
        onInsertAsset={onAdd}
        onRefreshProjectAssets={onRefreshProjectAssets ?? (async () => assets)}
        onOpenAiDirector={(draft) => onOpenAiDirector?.(draft)}
        onToast={(message, tone) => onAiToast?.(message, tone)}
      />
    )
  }

  if (tool === 'effects') {
    return <EffectsLibraryPanel activeEffectIds={activeEffectIds} onPickEffect={onPickEffect} />
  }

  if (tool === 'animations') {
    return (
      <AnimationsLibraryPanel
        target={animationTarget ?? 'clip'}
        onTargetChange={onAnimationTargetChange ?? (() => undefined)}
        activeInId={activeAnimation?.inId}
        activeOutId={activeAnimation?.outId}
        activeComboId={activeAnimation?.comboId}
        hasWatermark={Boolean(hasWatermark)}
        onPick={onPickAnimation ?? (() => undefined)}
        onClearKind={onClearAnimationKind ?? (() => undefined)}
      />
    )
  }

  if (tool === 'transitions') {
    return (
      <TransitionsLibraryPanel
        activeTransitionId={activeTransitionId}
        appliedTransitions={appliedTransitions}
        fps={fps}
        onPickTransition={onPickTransition}
        onClearTransition={onClearTransition}
        onRemoveClipTransition={onRemoveClipTransition}
        onClearAllTransitions={onClearAllTransitions}
        onFocusClip={onFocusClip}
      />
    )
  }

  if (tool === 'captions') {
    return (
      <CaptionsLibraryPanel
        sourceName={captionSourceName ?? null}
        busy={captionBusy === true}
        onGenerate={(language) => onGenerateCaptions?.(language)}
      />
    )
  }

  if (tool === 'text') {
    return (
      <TextLibraryPanel
        selectedModelId={selectedMotionModelId}
        selectedPresetId={selectedMotionPresetId}
        onSelectModel={(payload) => {
          if (onSelectMotionModel) onSelectMotionModel(payload)
          else onPickTextTemplate?.(payload.templateId)
        }}
        onInsertModel={(payload) => {
          if (onInsertMotionModel) onInsertMotionModel(payload)
          else onPickTextTemplate?.(payload.templateId)
        }}
        onImportPresetError={onMotionPresetImportError}
        onImportPresetSuccess={onMotionPresetImportSuccess}
      />
    )
  }

  if (tool === 'audio') {
    return (
      <div
        className={cn('flex h-full min-h-0 flex-col', dragOver && 'bg-accent-subtle/30')}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(false)
        }}
        onDrop={onDrop}
      >
        <div className="flex h-[38px] shrink-0 items-center justify-between gap-2 border-b border-border-soft px-3">
          <span className="text-xs font-semibold text-text">Áudio</span>
          <span className="text-[11px] tabular-nums text-muted-2">
            {filteredAudioAssets.length} {filteredAudioAssets.length === 1 ? 'item' : 'itens'}
          </span>
        </div>

        <div className="shrink-0 space-y-2 border-b border-border-soft px-3 pb-2.5 pt-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-2" />
            <input
              type="search"
              value={audioQuery}
              onChange={(event) => setAudioQuery(event.target.value)}
              placeholder="Pesquisar na biblioteca…"
              className="w-full rounded-[4px] border border-border bg-input py-1.5 pl-8 pr-7 text-[11px] text-text outline-none placeholder:text-muted-2 focus:border-accent"
            />
            {audioQuery ? (
              <button
                type="button"
                title="Limpar busca"
                onClick={() => setAudioQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-2 hover:text-text"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onImportDialog}
            className="flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-border bg-elevated px-3 py-1.5 text-[11px] font-semibold text-text transition-colors hover:bg-hover disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Importar arquivos de áudio
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-2.5">
          {filteredAudioAssets.length === 0 ? (
            <p className="py-10 text-center text-[11px] leading-relaxed text-muted-2">
              {audioAssetsAll.length === 0
                ? 'Importe sua música ou trilha para começar.'
                : 'Nenhum áudio encontrado para esta busca.'}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {filteredAudioAssets.map((asset) => (
                <AssetCard
                  key={asset.id}
                  asset={asset}
                  used={usedAssetIds.has(asset.id)}
                  selected={false}
                  syncPartLabel={null}
                  onSelect={() => undefined}
                  onAdd={() => onAdd(asset)}
                  onSync={() => undefined}
                  onRemove={() => onRemove(asset)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  if (tool === 'watermark') {
    const canAddMore = watermarks.length < EDITOR_MAX_WATERMARKS
    const activeWatermark =
      (selectedWatermarkId ? watermarks.find((w) => w.id === selectedWatermarkId) : null) ??
      watermarks[0] ??
      null

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-[38px] shrink-0 items-center justify-between gap-2 border-b border-border-soft px-3">
          <span className="text-xs font-semibold text-text">Marca d&apos;água</span>
          <span className="text-[11px] tabular-nums text-muted-2">
            {watermarks.length} / {EDITOR_MAX_WATERMARKS}
          </span>
        </div>

        <div className="shrink-0 space-y-2 border-b border-border-soft px-3 pb-2.5 pt-2.5">
          <button
            type="button"
            disabled={busy || !canAddMore}
            onClick={() => onPickWatermark?.(null)}
            className="flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-border bg-elevated px-3 py-1.5 text-[11px] font-semibold text-text transition-colors hover:bg-hover disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            {canAddMore
              ? 'Importar PNG / Logotipo'
              : `Limite de ${EDITOR_MAX_WATERMARKS} marcas atingido`}
          </button>

          {watermarks.length > 0 && onOpenWatermarkConfig ? (
            <button
              type="button"
              onClick={onOpenWatermarkConfig}
              className="flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-border-soft bg-card px-3 py-1.5 text-[11px] font-medium text-muted transition-colors hover:bg-hover hover:text-text"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Abrir ajuste visual avançado
            </button>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-3 pb-3 pt-2.5">
          {watermarks.length === 0 ? (
            <p className="py-6 text-center text-[11px] leading-relaxed text-muted-2">
              Importe um PNG transparente para aplicar sua marca d&apos;água sobre o vídeo.
            </p>
          ) : (
            <div className="space-y-2.5">
              {watermarks.length > 1 ? (
                <div className="grid grid-cols-2 gap-1.5">
                  {watermarks.map((wm, idx) => {
                    const isCurrent = activeWatermark?.id === wm.id
                    return (
                      <button
                        key={wm.id}
                        type="button"
                        onClick={() => onSelectWatermark?.(wm.id)}
                        className={cn(
                          'rounded-[4px] border px-2 py-1.5 text-[11px] font-semibold transition-colors',
                          isCurrent
                            ? 'border-accent bg-accent-subtle text-accent'
                            : 'border-border bg-card text-muted hover:text-text',
                        )}
                      >
                        Marca {idx + 1}
                      </button>
                    )
                  })}
                </div>
              ) : null}

              {activeWatermark ? (
                <div className="space-y-3 rounded-[5px] border border-border bg-card p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-semibold text-text">
                      {assetById.get(activeWatermark.assetId)?.name ?? "Marca d'água"}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title="Trocar imagem"
                        onClick={() => onPickWatermark?.(activeWatermark.id)}
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium text-accent hover:bg-accent-subtle"
                      >
                        Trocar
                      </button>
                      <button
                        type="button"
                        title="Remover marca d'água"
                        onClick={() => onRemoveWatermark?.(activeWatermark.id)}
                        className="flex h-6 w-6 items-center justify-center rounded text-muted-2 hover:bg-danger/15 hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="block text-[10px] text-muted-2">Posição no quadro</span>
                    <div className="grid grid-cols-2 gap-1">
                      {EDITOR_WATERMARK_CORNERS.map((corner) => (
                        <button
                          key={corner}
                          type="button"
                          onClick={() => onPatchWatermark?.(activeWatermark.id, { corner })}
                          className={cn(
                            'rounded-[4px] border px-2 py-1 text-[10px] font-medium transition-colors',
                            activeWatermark.corner === corner
                              ? 'border-accent/60 bg-accent-subtle text-accent font-semibold'
                              : 'border-border-soft bg-input text-muted hover:text-text',
                          )}
                        >
                          {EDITOR_WATERMARK_CORNER_LABEL[corner]}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="block space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-muted-2">
                      <span>Escala</span>
                      <span className="tabular-nums text-text">
                        {Math.round(activeWatermark.scale * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={45}
                      step={1}
                      value={Math.round(activeWatermark.scale * 100)}
                      onChange={(e) =>
                        onPatchWatermark?.(activeWatermark.id, {
                          scale: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full accent-[var(--color-accent)]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-muted-2">
                      <span>Opacidade</span>
                      <span className="tabular-nums text-text">
                        {Math.round(activeWatermark.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={100}
                      step={1}
                      value={Math.round(activeWatermark.opacity * 100)}
                      onChange={(e) =>
                        onPatchWatermark?.(activeWatermark.id, {
                          opacity: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full accent-[var(--color-accent)]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-muted-2">
                      <span>Margem</span>
                      <span className="tabular-nums text-text">
                        {(activeWatermark.margin * 100).toFixed(1)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={12}
                      step={0.5}
                      value={Number((activeWatermark.margin * 100).toFixed(1))}
                      onChange={(e) =>
                        onPatchWatermark?.(activeWatermark.id, {
                          margin: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full accent-[var(--color-accent)]"
                    />
                  </label>
                </div>
              ) : null}
            </div>
          )}

          {imageAssetsAll.length > 0 && onUseAssetAsWatermark ? (
            <section className="space-y-2">
              <p className="text-[10px] font-semibold text-muted-2">
                Imagens do projeto ({imageAssetsAll.length})
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                {imageAssetsAll.map((img) => {
                  const alreadyWm = watermarks.some((w) => w.assetId === img.id)
                  return (
                    <div
                      key={img.id}
                      className="flex min-w-0 flex-col overflow-hidden rounded-[5px] border border-border bg-card"
                    >
                      <div className="relative aspect-video w-full overflow-hidden bg-overlay">
                        <AssetThumb asset={img} />
                        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[9px] font-medium text-white/90">
                          IMG
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 px-2 py-1.5">
                        <p className="min-w-0 flex-1 truncate text-[11px] font-semibold text-text">
                          {img.name}
                        </p>
                        <button
                          type="button"
                          disabled={alreadyWm || !canAddMore}
                          title={
                            alreadyWm
                              ? 'Já usada como marca'
                              : "Usar como marca d'água"
                          }
                          onClick={() => onUseAssetAsWatermark(img)}
                          className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded bg-elevated text-accent hover:bg-accent hover:text-on-accent disabled:opacity-40"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ) : null}
        </div>
      </div>
    )
  }

  const visibleMediaCount =
    mediaFilter === 'lipsync'
      ? lipsyncVideos.length
      : mediaFilter === 'stage'
        ? stageVideos.length
        : filteredMediaAssets.length

  const totalLipsyncVideos = groups?.reduce((acc, g) => acc + g.videos.length, 0) ?? 0

  return (
    <div
      ref={panelRef}
      tabIndex={0}
      onKeyDown={onPanelKeyDown}
      className="flex h-full min-h-0 flex-col outline-none"
    >
      {tool === 'media' ? (
        <div
          className={cn('flex min-h-0 flex-1 flex-col', dragOver && 'bg-accent-subtle/30')}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes('Files')) return
            event.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(false)
          }}
          onDrop={onDrop}
        >
          <div className="flex h-[38px] shrink-0 items-center justify-between gap-2 border-b border-border-soft px-3">
            <span className="text-xs font-semibold text-text">Mídia</span>
            <span className="text-[11px] tabular-nums text-muted-2">
              {visibleMediaCount} {visibleMediaCount === 1 ? 'item' : 'itens'}
            </span>
          </div>

          <div className="shrink-0 space-y-2 border-b border-border-soft px-3 pb-2.5 pt-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-2" />
              <input
                type="search"
                value={mediaQuery}
                onChange={(event) => setMediaQuery(event.target.value)}
                placeholder="Pesquisar na biblioteca…"
                className="w-full rounded-[4px] border border-border bg-input py-1.5 pl-8 pr-7 text-[11px] text-text outline-none placeholder:text-muted-2 focus:border-accent"
              />
              {mediaQuery ? (
                <button
                  type="button"
                  title="Limpar busca"
                  onClick={() => setMediaQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-2 hover:text-text"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-0.5 rounded-[4px] border border-border-soft bg-input p-0.5">
              {MEDIA_FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMediaFilter(item.id)}
                  className={cn(
                    'flex-1 rounded-[3px] px-1.5 py-1 text-[10px] font-semibold transition-colors',
                    mediaFilter === item.id
                      ? 'bg-accent-subtle text-accent'
                      : 'text-muted hover:text-text',
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={onImportDialog}
              className="flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-border bg-elevated px-3 py-1.5 text-[11px] font-semibold text-text transition-colors hover:bg-hover disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Importar arquivos
            </button>

            {videoAssets.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  title="Selecionar todos os vídeos visíveis (Ctrl+A)"
                  onClick={selectAllVideos}
                  className="flex flex-1 items-center justify-center gap-1 rounded-[4px] border border-border-soft bg-card px-2 py-1.5 text-[10px] font-semibold text-muted transition-colors hover:border-border-strong hover:text-text disabled:opacity-50"
                >
                  <CheckSquare className="h-3 w-3" />
                  Selecionar
                </button>
                <button
                  type="button"
                  disabled={busy || syncTargets.length === 0}
                  title={
                    selectedVideos.length > 0
                      ? `Alinhar ${selectedVideos.length} vídeo(s) pelo áudio igual ao da música`
                      : 'Alinhar os vídeos visíveis pelo áudio igual ao da música'
                  }
                  onClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    onSyncMany(syncTargets)
                  }}
                  className="flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md border border-border-soft bg-elevated px-2 py-1.5 text-xs font-medium text-text transition-colors hover:border-border hover:bg-hover disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" /> : <Crosshair className="h-3.5 w-3.5 shrink-0 text-muted" />}
                  <span className="truncate">{syncLabel}</span>
                </button>
              </div>
            ) : null}

            {selectedVideos.length > 0 ? (
              <button
                type="button"
                onClick={clearSelection}
                className="w-full text-center text-[10px] text-muted-2 hover:text-muted"
              >
                {selectedVideos.length} selecionado(s) · limpar
              </button>
            ) : null}
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-3 pb-3 pt-2.5">
            {visualAssetsAll.length === 0 ? (
              <p className="px-2 py-8 text-center text-[11px] leading-relaxed text-muted-2">
                Importe vídeos ou imagens, ou arraste do Explorer para cá. Para músicas, use a aba Áudio.
              </p>
            ) : (
              <>
                {(mediaFilter === 'all' || mediaFilter === 'lipsync') && (
                  <MediaSection title="Lipsync" Icon={Mic2} count={lipsyncVideos.length}>
                    {lipsyncVideos.map((asset) => {
                      const scene = sceneNumberFromAsset(asset)
                      const syncLabel = scene != null ? `Trecho ${scene}` : asset.hasAudio ? 'Áudio' : null
                      return (
                        <AssetCard
                          key={asset.id}
                          asset={asset}
                          used={usedAssetIds.has(asset.id)}
                          selected={selectedIds.includes(asset.id)}
                          syncPartLabel={syncLabel}
                          onSelect={(event) => handleAssetSelect(asset, event)}
                          onAdd={() => onAdd(asset)}
                          onSync={() => onSync(asset)}
                          onRemove={() => onRemove(asset)}
                          onSetOrigin={
                            onSetOrigin ? (origin) => onSetOrigin(asset, origin) : undefined
                          }
                        />
                      )
                    })}
                  </MediaSection>
                )}
                {(mediaFilter === 'all' || mediaFilter === 'stage') && (
                  <MediaSection title="Encenação e show" Icon={Clapperboard} count={stageVideos.length}>
                    {stageVideos.map((asset) => {
                      const scene = sceneNumberFromAsset(asset)
                      const syncLabel = scene != null ? `Trecho ${scene}` : asset.hasAudio ? 'Áudio' : null
                      return (
                        <AssetCard
                          key={asset.id}
                          asset={asset}
                          used={usedAssetIds.has(asset.id)}
                          selected={selectedIds.includes(asset.id)}
                          syncPartLabel={syncLabel}
                          onSelect={(event) => handleAssetSelect(asset, event)}
                          onAdd={() => onAdd(asset)}
                          onSync={() => onSync(asset)}
                          onRemove={() => onRemove(asset)}
                          onSetOrigin={
                            onSetOrigin ? (origin) => onSetOrigin(asset, origin) : undefined
                          }
                        />
                      )
                    })}
                  </MediaSection>
                )}
                {mediaFilter === 'all' && (
                  <MediaSection title="Imagens" Icon={ImageIcon} count={imageAssets.length}>
                    {imageAssets.map((asset) => (
                      <AssetCard
                        key={asset.id}
                        asset={asset}
                        used={usedAssetIds.has(asset.id)}
                        selected={selectedIds.includes(asset.id)}
                        syncPartLabel={null}
                        onSelect={(event) => handleAssetSelect(asset, event)}
                        onAdd={() => onAdd(asset)}
                        onSync={() => onSync(asset)}
                        onRemove={() => onRemove(asset)}
                      />
                    ))}
                  </MediaSection>
                )}
                {mediaFilter === 'lipsync' && lipsyncVideos.length === 0 ? (
                  <p className="px-2 py-6 text-center text-[11px] leading-relaxed text-muted-2">
                    Nenhum vídeo de Lipsync aqui. Importe pela aba Lipsync ou use “→ Lipsync” no card.
                  </p>
                ) : null}
                {mediaFilter === 'stage' && stageVideos.length === 0 ? (
                  <p className="px-2 py-6 text-center text-[11px] leading-relaxed text-muted-2">
                    Nenhum vídeo de encenação/show. Importe takes de show ou mova um card para cá.
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-[38px] shrink-0 items-center justify-between gap-2 border-b border-border-soft px-3">
            <span className="text-xs font-semibold text-text">Lipsync</span>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] tabular-nums text-muted-2">
                {totalLipsyncVideos} {totalLipsyncVideos === 1 ? 'vídeo' : 'vídeos'}
              </span>
              <button
                type="button"
                title="Atualizar pastas"
                onClick={() => void loadGroups()}
                className="flex h-6 w-6 items-center justify-center rounded text-muted-2 hover:bg-hover hover:text-text"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', loadingGroups && 'animate-spin')} />
              </button>
            </div>
          </div>

          <div className="px-3 py-2 text-[11px] text-muted-2">
            Vídeos gerados em <span className="font-mono text-text/80">{'{pasta do projeto}'}/lipsync</span>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-3">
            {groups === null || (loadingGroups && groups.length === 0) ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-muted-2" />
              </div>
            ) : groups.length === 0 ? (
              <p className="px-2 py-8 text-center text-[11px] leading-relaxed text-muted-2">
                Nenhum vídeo de Lipsync encontrado. Os vídeos gerados no Comfy aparecem aqui quando o projeto
                tem uma pasta vinculada.
              </p>
            ) : (
              groups.map((group) => (
                <div key={group.projectId} className="rounded-[5px] border border-border bg-card">
                  <div className="flex items-center gap-2 border-b border-border-soft px-2.5 py-2">
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-2" />
                    <p className="min-w-0 flex-1 truncate text-xs font-semibold text-text" title={group.folder}>
                      {group.projectName}
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      title="Importar todos em ordem e colocar na timeline"
                      onClick={() => onImportLipsync(group.videos.map((video) => video.path), true)}
                      className="flex items-center gap-1 rounded-[4px] bg-accent-subtle px-2 py-1 text-[10px] font-semibold text-accent hover:bg-accent/20 disabled:opacity-50"
                    >
                      <ListPlus className="h-3 w-3" />
                      Tudo na timeline
                    </button>
                  </div>
                  <ul className="divide-y divide-border-soft">
                    {group.videos.map((video) => {
                      const imported = assetsByPath.get(video.path.toLowerCase())
                      const syncedAsset = imported && isSyncableVideo(imported) ? imported : null
                      const scene = syncedAsset ? sceneNumberFromAsset(syncedAsset) : null
                      return (
                        <li key={video.path} className="flex items-center gap-2 px-2.5 py-1.5">
                          <Music2 className="h-3 w-3 shrink-0 text-muted-2" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[11px] text-text" title={video.path}>
                              {video.name}
                            </p>
                            <p className="text-[10px] text-muted-2">{formatBytes(video.size)}</p>
                          </div>
                          {syncedAsset ? (
                            <button
                              type="button"
                              disabled={busy}
                              title={
                                scene != null
                                  ? `Sincronizar com Trecho ${scene} da música`
                                  : 'Sincronizar pelo áudio igual ao da música'
                              }
                              onClick={() => onSync(syncedAsset)}
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-accent hover:bg-accent-subtle disabled:opacity-50"
                            >
                              <Crosshair className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={busy}
                            title={imported ? 'Colocar mais uma vez na timeline' : 'Importar e colocar na timeline'}
                            onClick={() => {
                              if (imported) onAdd(imported)
                              else onImportLipsync([video.path], true)
                            }}
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-text disabled:opacity-50"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
