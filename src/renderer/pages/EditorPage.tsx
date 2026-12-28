import { editorBackTarget } from '../lib/editorNavigation'
import { useAutomaticShorts } from '../lib/automaticShortsStore'
import { AutomaticShortsModal } from '../components/editor/AutomaticShortsModal'
import { SongLanguageField, useSongLanguage } from '../components/editor/SongLanguageField'
import { applyCinematicBookends, CinematicBookendPlanSchema } from '@shared/creativeEngine/cinematicBookends'
import { ArtisticMetadataFields } from '../components/editor/ArtisticMetadataFields'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { shortPublicationPath } from '@shared/shortsPublication'
import {
  ArrowLeft,
  AudioLines,
  Bot,
  CalendarDays,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Crosshair,
  Download,
  Film,
  Loader2,
  Magnet,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  Music2,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Scissors,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { CreativeRuntimeActiveBadge } from '../components/editor/CreativeRuntimeActiveBadge'
import {
  EDITOR_ASPECTS,
  EDITOR_DEFAULT_WATERMARK,
  EDITOR_MAX_WATERMARKS,
  formatTimecode,
  type EditorAspect,
  type EditorAsset,
  type EditorAssetOrigin,
  type EditorClip,
  type EditorProject,
  type EditorTimeline,
  type EditorWatermark,
} from '@shared/editor/types'
import {
  AtlasMotion,
  defaultPropertiesForModel,
  isAtlasMotionTemplateId,
  motionModelMetaById,
  normalizeMotionProperties,
  type AtlasMotionProperties,
} from '@shared/editor/atlasMotion'
import { cutTimeOnBeat } from '@shared/editor/musicGrid'
import { useEditorMusicGrid } from '../hooks/useEditorMusicGrid'
import {
  addTrack,
  adjacentEditPoint,
  applyEffectToFullTimeline,
  clearAllTransitions,
  clipEnd,
  deleteClips,
  duplicateClips,
  ensureTextTrack,
  findClip,
  insertAssetClip,
  insertEffectClip,
  insertMotionTextClip,
  insertTextClip,
  isEffectClip,
  isMotionTextClip,
  isTextClip,
  makeWatermark,
  moveClip,
  normalizeTimeline,
  removeAssetClips,
  removeClipEffect,
  removeWatermark,
  removeWatermarksUsingAsset,
  resetMotionClipProperties,
  setClipAnimationSlot,
  setClipTransition,
  setEffectIntensity,
  setWatermarkAnimationSlot,
  splitAt,
  stretchEffectToFullTimeline,
  timelineDuration,
  trackKindForAsset,
  trimClip,
  updateClip,
  updateMotionProperties,
  updateTextContent,
  upsertWatermark,
} from '@shared/editor/timelineOps'
import { applyAutomaticCaptions, AUTO_CAPTION_TEMPLATE_ID, pickCaptionAssetId } from '@shared/editor/autoCaptions'
import {
  autoUpgradeImageClipsToVideos,
  countUpgradeableImageClips,
} from '@shared/editor/autoVideoUpgrade'
import {
  mergeProgressiveTimelineUpdate,
  summarizeProgressiveTimeline,
} from '@shared/editor/progressiveEdit'
import {
  normalizeEditingDirectorProvider,
  type EditingDirectorProvider,
} from '@shared/agents/claude'
import { sceneNumberFromAsset, applyAlignedVideoToTimeline } from '@shared/editor/syncToMusic'
import {
  clampShortRange,
  resetShortRange,
  resolveDefaultShortRange,
  type ShortSelectionRange,
  type TimelineRangeExportFormat,
} from '@shared/editor/shortSelection'
import type { MusicCaptionLanguage } from '@shared/musicAnalysis'
import { editorAnimationById, type EditorAnimationKind } from '@shared/editor/animationsCatalog'
import { editorEffectById, type EditorEffectId } from '@shared/editor/effectsCatalog'
import { editorTextTemplateById } from '@shared/editor/textTemplatesCatalog'
import { editorTransitionById, type EditorTransitionId } from '@shared/editor/transitionsCatalog'
import { Button } from '../components/Button'
import { ConfirmDialog, Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { EditorLibraryBar, EDITOR_LIBRARY_BAR_HEIGHT } from '../components/editor/EditorLibraryBar'
import type { EditorLibraryTool } from '../components/editor/editorLibraryTools'
import type { AppliedTransitionItem } from '../components/editor/TransitionsLibraryPanel'
import { MediaPanel } from '../components/editor/MediaPanel'
import type { AuditionMotionState } from '../components/editor/MotionTitleOverlay'
import type { MotionSelectionPayload } from '../components/editor/TextLibraryPanel'
import { WatermarkConfigModal } from '../components/editor/WatermarkConfigModal'
import {
  PreviewPlayer,
  type PreviewPlayerHandle,
  type PreviewScaleOption,
} from '../components/editor/PreviewPlayer'
import { PropertiesPanel } from '../components/editor/PropertiesPanel'
import { EditorPublicationPanel } from '../components/editor/EditorPublicationPanel'
import {
  formatCompactScheduledDate,
  type EditorPublicationSummary,
} from '../components/editor/editorPublicationState'
import {
  exportFileName,
  formatExportTimestamp,
  initialEditorExportStatus,
  mergeLiveEditorExportStatus,
} from '../components/editor/editorExportStatus'
import { ExportModal } from '../components/editor/ExportModal'
import { ShortSelectionBar } from '../components/editor/ShortSelectionBar'
import {
  Timeline,
  TIMELINE_MAX_ZOOM,
  TIMELINE_MIN_ZOOM,
} from '../components/editor/Timeline'
import { fitTimelineZoom } from '../lib/editor/timelineNavigation'
import { useEditorHistory } from '../hooks/useEditorHistory'
import { useEditorExport } from '../hooks/useEditorExport'
import { disposeMotionFontCache } from '../lib/editor/atlasMotion/fontCache'
import { disposeMotionThumbnailCache } from '../lib/editor/atlasMotion/thumbnailCache'
import { createPlaybackStore, type PlaybackStore } from '../lib/editor/playbackStore'
import { getAtlasApi } from '../lib/api'
import { openAtlasChat } from '../lib/chatEvents'
import { clearFabBottomClearance, setFabBottomClearance } from '../lib/fabClearance'
import { cn } from '../lib/utils'

const AUTOSAVE_DELAY_MS = 800
const DEFAULT_ZOOM = 20
const BEATS_STORAGE_KEY = 'atlas.editor.beats'
const LAYOUT_STORAGE_KEY = 'atlas:editor:studio-layout:v1'

type SaveState = 'saved' | 'dirty' | 'saving' | 'error'

function clampZoom(value: number) {
  return Math.max(TIMELINE_MIN_ZOOM, Math.min(TIMELINE_MAX_ZOOM, value))
}

function readStoredLayout(): { left: number; right: number; bottom: number } {
  const defaultBottom =
    typeof window !== 'undefined' && window.innerHeight <= 760 ? 275 : 338
  const defaultLeft = typeof window !== 'undefined' && window.innerWidth <= 1366 ? 276 : 292
  const defaultRight = typeof window !== 'undefined' && window.innerWidth <= 1366 ? 252 : 268
  if (typeof window === 'undefined') {
    return { left: defaultLeft, right: defaultRight, bottom: defaultBottom }
  }
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (!raw) return { left: defaultLeft, right: defaultRight, bottom: defaultBottom }
    const parsed = JSON.parse(raw) as Partial<{ left: number; right: number; bottom: number }>
    return {
      left: Math.max(220, Math.min(440, Number(parsed.left) || defaultLeft)),
      right: Math.max(220, Math.min(400, Number(parsed.right) || defaultRight)),
      bottom: Math.max(190, Math.min(480, Number(parsed.bottom) || defaultBottom)),
    }
  } catch {
    return { left: defaultLeft, right: defaultRight, bottom: defaultBottom }
  }
}

function persistLayout(next: { left: number; right: number; bottom: number }) {
  try {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
}

function TimeDisplay({ store, duration, fps }: { store: PlaybackStore; duration: number; fps: number }) {
  const time = useSyncExternalStore(store.subscribe, store.getTime)
  return (
    <span className="font-mono text-[13px] tabular-nums text-muted">
      <strong className="font-semibold text-ivory">{formatTimecode(time, fps)}</strong>
      <span className="text-muted-2"> / {formatTimecode(duration, fps)}</span>
    </span>
  )
}

function TransportBar({ store, duration, fps }: { store: PlaybackStore; duration: number; fps: number }) {
  const playing = useSyncExternalStore(store.subscribe, store.isPlaying)
  const step = (delta: number) => {
    store.pause()
    store.seek(store.getTime() + delta)
  }
  const button =
    'flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-35'
  return (
    <div className="flex items-center justify-center gap-1">
      <button type="button" title="Início (Home)" aria-label="Ir para o início" className={button} onClick={() => step(-Number.MAX_SAFE_INTEGER)}>
        <SkipBack className="h-3.5 w-3.5" />
      </button>
      <button type="button" title="Quadro anterior (←)" aria-label="Quadro anterior" className={button} onClick={() => step(-1 / fps)}>
        <ChevronLeft className="h-4 w-4" />
      </button>
      <button
        type="button"
        title="Reproduzir / pausar (Espaço)"
        aria-label={playing ? 'Pausar reprodução' : 'Reproduzir timeline'}
        disabled={duration <= 0}
        onClick={() => store.toggle()}
        className="flex h-8 w-10 items-center justify-center rounded-md bg-accent text-on-accent transition-colors hover:bg-accent-hover disabled:bg-hover disabled:text-disabled"
      >
        {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
      </button>
      <button type="button" title="Próximo quadro (→)" aria-label="Próximo quadro" className={button} onClick={() => step(1 / fps)}>
        <ChevronRight className="h-4 w-4" />
      </button>
      <button type="button" title="Final (End)" aria-label="Ir para o final" className={button} onClick={() => step(Number.MAX_SAFE_INTEGER)}>
        <SkipForward className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

function SaveIndicator({ state }: { state: SaveState }) {
  const dotClass =
    state === 'error'
      ? 'bg-danger'
      : state === 'saved'
        ? 'bg-success'
        : 'bg-warning'
  const label =
    state === 'error' ? 'Falha ao salvar' : state === 'saved' ? 'Salvo' : 'Salvando...'

  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', dotClass)} />
      <span>{label}</span>
    </span>
  )
}

function EditorWorkspace({ project, initialAssets }: { project: EditorProject; initialAssets: EditorAsset[] }) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push, pushError } = useToast()

  const editorExport = useEditorExport()
  const exportJob = editorExport.jobFor(project.id)
  const isExportingProject = exportJob?.status === 'picking' || exportJob?.status === 'rendering'
  const history = useEditorHistory(project.timeline)
  const { timeline, commit, undo, redo, rebase, reset, canUndo, canRedo } = history
  const timelineRef = useRef(timeline)
  timelineRef.current = timeline
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const store = useMemo(() => createPlaybackStore(), [])
  const initialLayout = useMemo(() => readStoredLayout(), [])
  const [assets, setAssets] = useState<EditorAsset[]>(initialAssets)
  const [name, setName] = useState(project.name)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selectedLibraryVideoIds, setSelectedLibraryVideoIds] = useState<string[]>([])
  const [zoom, setZoom] = useState(DEFAULT_ZOOM)
  const [snapping, setSnapping] = useState(true)
  const [showBeats, setShowBeats] = useState(() => window.localStorage.getItem(BEATS_STORAGE_KEY) !== 'off')
  const toggleBeats = () => {
    window.localStorage.setItem(BEATS_STORAGE_KEY, showBeats ? 'off' : 'on')
    setShowBeats(!showBeats)
  }
  const music = useEditorMusicGrid(project.id, timeline)
  const [leftWidth, setLeftWidth] = useState(initialLayout.left)
  const [rightWidth, setRightWidth] = useState(initialLayout.right)
  const [timelineHeight, setTimelineHeight] = useState(initialLayout.bottom)
  const previousTimelineHeight = useRef(initialLayout.bottom)
  const [timelineExpanded, setTimelineExpanded] = useState(false)
  const toggleTimelineHeight = () => {
    if (timelineExpanded) setTimelineHeight(previousTimelineHeight.current)
    else {
      previousTimelineHeight.current = timelineHeight
      setTimelineHeight(Math.max(220, Math.min(Math.round(window.innerHeight * 0.60), window.innerHeight - 280 - EDITOR_LIBRARY_BAR_HEIGHT)))
    }
    setTimelineExpanded(v => !v)
  }
  const layoutRef = useRef({
    left: initialLayout.left,
    right: initialLayout.right,
    bottom: initialLayout.bottom,
  })
  layoutRef.current = { left: leftWidth, right: rightWidth, bottom: timelineHeight }

  useEffect(() => {
    const clampPanelsToViewport = () => {
      const vw = window.innerWidth
      const vh = window.innerHeight
      // Reserva 56px da sidebar recolhida + mínimo 420px pro Monitor; a biblioteca agora está no topo.
      const availableSides = Math.max(440, vw - 56 - 420)
      setLeftWidth((curr) => Math.min(curr, Math.max(220, Math.floor(availableSides * 0.52))))
      setRightWidth((curr) => Math.min(curr, Math.max(220, Math.floor(availableSides * 0.48))))
      setTimelineHeight((curr) => Math.min(curr, Math.max(190, Math.min(Math.floor(vh * 0.44), vh - 280 - EDITOR_LIBRARY_BAR_HEIGHT))))
    }
    clampPanelsToViewport()
    window.addEventListener('resize', clampPanelsToViewport)
    return () => window.removeEventListener('resize', clampPanelsToViewport)
  }, [])

  const [busy, setBusy] = useState(false)
  const [shortRange, setShortRange] = useState<ShortSelectionRange | null>(null)
  const shortRangeRef = useRef<ShortSelectionRange | null>(null)
  shortRangeRef.current = shortRange
  const [rangeFormat, setRangeFormat] = useState<TimelineRangeExportFormat>('9:16')
  const rangeFormatRef = useRef<TimelineRangeExportFormat>('9:16')
  rangeFormatRef.current = rangeFormat
  const [manualShortBusy, setShortBusy] = useState(false)
  const autoShorts = useAutomaticShorts(project.id)
  const shortBusy = manualShortBusy || autoShorts.running
  const shortsToReview = autoShorts.items.filter((item) => item.status === 'review').length
  const [automaticShortsOpen,setAutomaticShortsOpen]=useState(false)
  const [askShortLanguage,setAskShortLanguage]=useState(false)
  const shortLanguage=useSongLanguage(project.id,askShortLanguage)
  const [shortPercent, setShortPercent] = useState<number | null>(null)
  const [captionBusy, setCaptionBusy] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [exportModalDefaultScope, setExportModalDefaultScope] = useState<'full' | 'range'>('full')
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [assetToRemove, setAssetToRemove] = useState<EditorAsset | null>(null)
  const [searchParams] = useSearchParams()
  const backTarget = editorBackTarget({
    returnState: useLocation().state,
    // Montagens do Atlas Preview pertencem ao projeto sem ter `musicProjectId`: vale a rota.
    productionId: searchParams.get('producao'),
    channelId: project.channelId,
  })
  const [libraryTool, setLibraryTool] = useState<EditorLibraryTool>(() =>
    searchParams.get('tool') === 'ai' ? 'ai' : 'media',
  )
  const [rightTab, setRightTab] = useState<'properties' | 'publication'>(() =>
    searchParams.get('inspector') === 'publication' ? 'publication' : 'properties',
  )
  const [linkedMusicProjectId, setLinkedMusicProjectId] = useState<string | null>(
    project.musicProjectId ?? null,
  )
  const [linkedChannel, setLinkedChannel] = useState<{ id: string | null; name: string | null }>({
    id: project.channelId ?? null,
    name: project.channelName ?? null,
  })
  const [publicationSummary, setPublicationSummary] = useState<EditorPublicationSummary | null>(null)
  const [exportStatus, setExportStatus] = useState(() => initialEditorExportStatus(project))

  useEffect(() => {
    setExportStatus((current) => mergeLiveEditorExportStatus(current, exportJob))
  }, [exportJob])
  const [auditionMotion, setAuditionMotion] = useState<AuditionMotionState | null>(null)
  const [watermarkConfigOpen, setWatermarkConfigOpen] = useState(false)
  const [watermarkFolder,setWatermarkFolder]=useState<{folderPath:string|null;count:number}>({folderPath:null,count:0})
  const [selectedWatermarkId, setSelectedWatermarkId] = useState<string | null>(null)
  const [animationTarget, setAnimationTarget] = useState<'clip' | 'watermark'>('clip')
  const [previewScale, setPreviewScale] = useState<PreviewScaleOption>('fit')
  const [compareMode, setCompareMode] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [trackMenuOpen, setTrackMenuOpen] = useState(false)
  const [hasAiOriginalSnapshot, setHasAiOriginalSnapshot] = useState(
    Boolean(project.hasAiOriginalSnapshot),
  )
  const [restoringAiOriginal, setRestoringAiOriginal] = useState(false)
  const [selectedAiProvider, setSelectedAiProvider] = useState<EditingDirectorProvider>(() =>
    project.editingDirectorProvider
      ? normalizeEditingDirectorProvider(project.editingDirectorProvider, 'claude')
      : 'claude',
  )

  useEffect(() => {
    if (project.editingDirectorProvider) {
      setSelectedAiProvider(
        normalizeEditingDirectorProvider(project.editingDirectorProvider, 'claude'),
      )
      return
    }
    void api.settings
      .get()
      .then((settings) => {
        if (!mountedRef.current || !settings) return
        setSelectedAiProvider(
          normalizeEditingDirectorProvider(settings.defaultEditingDirectorProvider, 'claude'),
        )
      })
      .catch(() => undefined)
  }, [api, project.editingDirectorProvider])

  const handleRestoreAiOriginalInEditor = useCallback(async () => {
    if (restoringAiOriginal || typeof api.editor?.restoreAiOriginal !== 'function') return
    setRestoringAiOriginal(true)
    try {
      const restored = await api.editor.restoreAiOriginal(project.id)
      if (!restored) {
        push('Nenhuma montagem original da IA disponível para restauração.', 'error')
        return
      }
      reset(restored.timeline)
      setHasAiOriginalSnapshot(Boolean(restored.hasAiOriginalSnapshot))
      setSaveState('saved')
      push('Montagem original realizada pela IA restaurada na timeline.', 'success')
    } catch (error) {
      pushError(error, 'Falha ao restaurar montagem original da IA')
    } finally {
      setRestoringAiOriginal(false)
    }
  }, [api, project.id, push, pushError, reset, restoringAiOriginal])

  const timelineBoxRef = useRef<HTMLDivElement>(null)
  const monitorRef = useRef<HTMLElement>(null)
  const previewRef = useRef<PreviewPlayerHandle>(null)
  const trackMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setFabBottomClearance(timelineHeight + 34)
    return () => clearFabBottomClearance()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- atualizado no pointerup do divisor
  }, [])

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  useEffect(() => {
    if (!trackMenuOpen) return
    const onDown = (event: MouseEvent) => {
      if (!trackMenuRef.current?.contains(event.target as Node | null)) {
        setTrackMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [trackMenuOpen])

  const assetMap = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets])
  const assetsRef = useRef<EditorAsset[]>(assets)
  assetsRef.current = assets
  const upgradeableImagesCount = useMemo(
    () => countUpgradeableImageClips(timeline, assets.filter(asset => asset.origin !== 'lipsync')),
    [assets, timeline],
  )
  const clipIdSet = useMemo(() => new Set(timeline.clips.map((clip) => clip.id)), [timeline.clips])
  useEffect(() => {
    setSelectedIds((prev) => {
      const filtered = prev.filter((id) => clipIdSet.has(id))
      return filtered.length === prev.length ? prev : filtered
    })
  }, [clipIdSet])

  const usedAssetIds = useMemo(
    () =>
      new Set(
        timeline.clips
          .filter((clip) => !isEffectClip(clip) && !isTextClip(clip))
          .map((clip) => clip.assetId),
      ),
    [timeline.clips],
  )
  const duration = timelineDuration(timeline)

  useLayoutEffect(() => {
    store.setDuration(duration)
  }, [duration, store])

  useEffect(
    () => () => {
      store.pause()
      disposeMotionThumbnailCache()
      disposeMotionFontCache()
      AtlasMotion.disposeResources()
    },
    [store],
  )

  useEffect(
    () =>
      api.editor.onAssetChanged((asset) => {
        if (asset.projectId !== project.id) return
        const prevList = assetsRef.current
        const index = prevList.findIndex((item) => item.id === asset.id)
        const nextList =
          index < 0
            ? [...prevList, asset]
            : prevList.map((item) => (item.id === asset.id ? asset : item))
        assetsRef.current = nextList
        setAssets(nextList)

        if (asset.kind === 'video' && asset.origin !== 'lipsync' && asset.available !== false && asset.duration > 0) {
          const upgraded = autoUpgradeImageClipsToVideos(timelineRef.current, nextList, {
            candidateVideos: [asset],
          })
          if (upgraded.upgradedCount > 0) {
            commit(upgraded.timeline, `auto-upgrade:${asset.id}`)
            const first = upgraded.upgraded[0]
            push(
              upgraded.upgradedCount === 1 && first
                ? `"${first.previousAssetName}" substituída automaticamente por "${first.nextAssetName}".`
                : `${upgraded.upgradedCount} imagem(ns) substituída(s) automaticamente pelo vídeo correspondente.`,
              'success',
            )
          }
        }
      }),
    [api, commit, project.id, push],
  )

  // --- autosave ---
  const savedRef = useRef<EditorTimeline>(project.timeline)
  const pendingRef = useRef<EditorTimeline | null>(null)
  const observeLearning = useRef(false)
  const manualWitness = useRef<{before:EditorTimeline;after:EditorTimeline}|null>(null)
  useEffect(()=>{
    let epoch=0
    const refresh=()=>{
      const request=++epoch
      observeLearning.current=false; manualWitness.current=null
      void api.neural.getSnapshot().then(s=>{if(request===epoch) observeLearning.current=!!s.enabled&&!!s.learningEnabled}).catch(()=>undefined)
    }
    refresh()
    const unsubscribe=api.account.onChanged(refresh)
    return ()=>{epoch++;observeLearning.current=false;manualWitness.current=null;unsubscribe()}
  },[api])
  const commitHumanTiming=useCallback((next:EditorTimeline,key?:string)=>{
    if(observeLearning.current && timelineRef.current===savedRef.current) manualWitness.current={before:timelineRef.current,after:next}
    else manualWitness.current=null
    commit(next,key)
  },[commit])
  const timerRef = useRef<number | null>(null)

  useEffect(
    () =>
      api.editor.onProjectChanged((event) => {
        if (event.projectId !== project.id) return
        void (async () => {
          try {
            const fresh = await api.editor.get(project.id)
            if (!fresh || !mountedRef.current) return
            setExportStatus(initialEditorExportStatus(fresh.project))
            const hadLocalPendingEdits = Boolean(pendingRef.current)
            if (hadLocalPendingEdits) {
              // Preserva 100% das edições locais ainda no buffer de autosave mesclando apenas slots da IA
              const localAssetKinds = new Map(fresh.assets.map((a) => [a.id, a.kind]))
              const mergedRaw = mergeProgressiveTimelineUpdate(
                timelineRef.current,
                fresh.project.timeline,
                { localAssetKinds, savedTimeline: savedRef.current },
              )
              const mergedUpgraded = autoUpgradeImageClipsToVideos(mergedRaw, fresh.assets, { candidateVideos: fresh.assets.filter(asset => asset.origin !== 'lipsync') })
              const merged = mergedUpgraded.timeline
              rebase(merged)
              savedRef.current = fresh.project.timeline
              pendingRef.current = merged
              setSaveState('dirty')
            } else {
              if (timerRef.current) {
                window.clearTimeout(timerRef.current)
                timerRef.current = null
              }
              rebase(fresh.project.timeline)
              savedRef.current = fresh.project.timeline
              setSaveState('saved')
            }
            setAssets(fresh.assets)
            setHasAiOriginalSnapshot(Boolean(fresh.project.hasAiOriginalSnapshot))
            push(event.message, 'success')
          } catch (error) {
            console.error('[atlas] falha ao atualizar o editor após sincronização progressiva', error)
          }
        })()
      }),
    [api, project.id, push, rebase],
  )

  const inFlightFlushRef = useRef<Promise<void> | null>(null)
  const resizeCleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.()
      resizeCleanupRef.current = null
    }
  }, [])

  const flush = useCallback(async () => {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = null
    if (inFlightFlushRef.current) {
      await inFlightFlushRef.current
    }
    while (pendingRef.current) {
      const next = pendingRef.current
      pendingRef.current = null
      if (mountedRef.current) setSaveState('saving')
      const savePromise = (async () => {
        try {
          const witness=manualWitness.current
          manualWitness.current=null
          let neuralManualBaseHash:string|undefined
          if(observeLearning.current && witness?.after===next && witness.before===savedRef.current) {
            try {
              const data=new TextEncoder().encode(JSON.stringify(normalizeTimeline(witness.before,witness.before.aspect)))
              const digest=await crypto.subtle.digest('SHA-256',data)
              if(observeLearning.current) neuralManualBaseHash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
            } catch { /* autosave permanece normal */ }
          }
          await api.editor.update(project.id, { timeline: next, ...(neuralManualBaseHash?{neuralManualBaseHash}:{}) })
          savedRef.current = next
          if (mountedRef.current) setSaveState(pendingRef.current ? 'dirty' : 'saved')
        } catch (error) {
          pendingRef.current = pendingRef.current ?? next
          if (mountedRef.current) setSaveState('error')
          console.error('[atlas] falha ao salvar a timeline', error)
          throw error
        }
      })().finally(() => {
        if (inFlightFlushRef.current === savePromise) {
          inFlightFlushRef.current = null
        }
      })
      inFlightFlushRef.current = savePromise
      try {
        await savePromise
      } catch {
        break
      }
    }
  }, [api, project.id])

  /** Exportar lê o banco: sem salvar antes, o arquivo sairia com a versão antiga. */
  const flushForExport = useCallback(async () => {
    await flush()
    if (pendingRef.current) throw new Error('As últimas alterações não foram salvas. Tente de novo antes de exportar.')
  }, [flush])

  useEffect(() => {
    if (timeline === savedRef.current) return
    pendingRef.current = timeline
    setSaveState('dirty')
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => void flush(), AUTOSAVE_DELAY_MS)
  }, [flush, timeline])

  useEffect(() => () => void flush(), [flush])

  // Fechar a janela não desmonta a tela: o que ainda esperava o salvamento automático é enviado agora.
  useEffect(() => {
    const saveOnClose = () => {
      if (pendingRef.current) void api.editor.update(project.id, { timeline: pendingRef.current })
    }
    window.addEventListener('beforeunload', saveOnClose)
    return () => window.removeEventListener('beforeunload', saveOnClose)
  }, [api, project.id])

  // --- mídia ---
  const mergeAssets = useCallback((incoming: EditorAsset[]): EditorAsset[] => {
    const map = new Map(assetsRef.current.map((asset) => [asset.id, asset]))
    for (const asset of incoming) map.set(asset.id, asset)
    const next = [...map.values()]
    assetsRef.current = next
    setAssets(next)
    return next
  }, [])

  const applyAutoVideoUpgradeForAssets = useCallback(
    (allAssets: EditorAsset[], candidateVideos?: EditorAsset[]) => {
      const upgraded = autoUpgradeImageClipsToVideos(timelineRef.current, allAssets, {
        candidateVideos: (candidateVideos ?? allAssets).filter(asset => asset.origin !== 'lipsync'),
      })
      if (upgraded.upgradedCount <= 0) return 0
      commit(upgraded.timeline, `auto-upgrade-frames:${Date.now()}`)
      push(
        upgraded.upgradedCount === 1
          ? `1 imagem provisória substituída automaticamente por "${upgraded.upgraded[0]!.nextAssetName}".`
          : `${upgraded.upgradedCount} imagens provisórias substituídas automaticamente pelos vídeos correspondentes.`,
        'success',
      )
      return upgraded.upgradedCount
    },
    [commit, push],
  )

  const handleUpgradeFramesNow = useCallback(() => {
    const count = applyAutoVideoUpgradeForAssets(assetsRef.current)
    if (count === 0) {
      push('Nenhum frame de B-roll para substituir. Use Sincronizar para vídeos LipSync.', 'default')
    }
  }, [applyAutoVideoUpgradeForAssets, push])

  const handleApplyAiTimeline = useCallback(
    (nextTimeline: EditorTimeline, summary: string) => {
      commit(nextTimeline, `ai-director:${Date.now()}`)
      // Recarrega a biblioteca de assets caso o Open Creative Engine tenha criado composições
      // (Code Lab alpha, Depth 2.5D parallax, stock licenciado ou takes corrigidos).
      void api.editor
        .get(project.id)
        .then((fresh) => {
          if (mountedRef.current && fresh?.assets) {
            setAssets(fresh.assets)
          }
        })
        .catch(() => undefined)
      push(summary || 'Edição do Diretor IA aplicada na timeline (Ctrl+Z para desfazer).', 'success')
    },
    [api.editor, commit, project.id, push],
  )

  const reportErrors = useCallback(
    (errors: string[]) => {
      if (errors.length === 0) return
      push(errors.length > 1 ? `${errors[0]} (+${errors.length - 1})` : errors[0], 'error')
    },
    [push],
  )

  const insertAssets = useCallback(
    (
      list: EditorAsset[],
      target: { trackId?: string | null; time?: number | null; newTrack?: boolean; preferFreeTrack?: boolean } = {},
    ) => {
      if (list.length === 0) return
      let next = timelineRef.current
      let trackId = target.trackId ?? null
      const defaultStart = target.time ?? store.getTime()
      let time: number | null = defaultStart
      let lastKind: string | null = null
      let lastId: string | null = null
      const useFreeTrack = target.preferFreeTrack ?? (target.trackId == null && target.newTrack !== true)
      for (const asset of list) {
        if (asset.available === false) continue
        const kind = trackKindForAsset(asset.kind)
        if (lastKind && kind !== lastKind) {
          trackId = null
          time = defaultStart
        }
        if (target.newTrack && !trackId) {
          const created = addTrack(next, kind)
          next = created.timeline
          trackId = created.trackId
        }
        const inserted = insertAssetClip(next, asset, {
          trackId,
          start: time,
          preferFreeTrack: useFreeTrack && !trackId,
        })
        next = inserted.timeline
        const clip = findClip(next, inserted.clipId)
        trackId = clip?.trackId ?? trackId
        time = clip ? clipEnd(clip) : time
        lastKind = kind
        lastId = inserted.clipId
      }
      commit(next)
      if (lastId) setSelectedIds([lastId])
    },
    [commit, store],
  )

  const importPaths = useCallback(
    async (paths: string[], origin: EditorAssetOrigin): Promise<EditorAsset[]> => {
      if (paths.length === 0) return []
      setBusy(true)
      try {
        const result = await api.editor.addFiles(project.id, paths, origin)
        const nextAssets = mergeAssets(result.assets)
        applyAutoVideoUpgradeForAssets(nextAssets, result.assets.filter(asset => asset.origin !== 'lipsync'))
        reportErrors(result.errors)
        return result.assets
      } catch (error) {
        pushError(error, 'Falha ao importar mídia')
        return []
      } finally {
        setBusy(false)
      }
    },
    [api, applyAutoVideoUpgradeForAssets, mergeAssets, project.id, pushError, reportErrors],
  )

  const importDialog = useCallback(async () => {
    setBusy(true)
    try {
      const result = await api.editor.importFiles(project.id)
      const nextAssets = mergeAssets(result.assets)
      applyAutoVideoUpgradeForAssets(nextAssets, result.assets.filter(asset => asset.origin !== 'lipsync'))
      reportErrors(result.errors)
    } catch (error) {
      pushError(error, 'Falha ao importar mídia')
    } finally {
      setBusy(false)
    }
  }, [api, applyAutoVideoUpgradeForAssets, mergeAssets, project.id, pushError, reportErrors])

  const applyAssetAsWatermark = useCallback(
    (image: EditorAsset, targetId: string | null = null) => {
      const list = timelineRef.current.watermarks
      const existing = targetId ? list.find((item) => item.id === targetId) : null
      if (existing) {
        const next = upsertWatermark(timelineRef.current, { ...existing, assetId: image.id })
        commit(next)
        setSelectedWatermarkId(existing.id)
        push("Imagem da marca d'água atualizada.", 'success')
        return
      }
      if (list.length >= EDITOR_MAX_WATERMARKS) {
        push(`No máximo ${EDITOR_MAX_WATERMARKS} marcas d'água.`, 'error')
        return
      }
      const defaults =
        list.length > 0
          ? {
              corner:
                list[0].corner === 'top-right' ? ('bottom-left' as const) : ('top-right' as const),
              scale: list[0].scale,
              opacity: list[0].opacity,
              margin: list[0].margin,
            }
          : {}
      const created = makeWatermark(image.id, {
        ...EDITOR_DEFAULT_WATERMARK,
        ...defaults,
        animation: { ...EDITOR_DEFAULT_WATERMARK.animation },
      })
      commit(upsertWatermark(timelineRef.current, created))
      setSelectedWatermarkId(created.id)
      push(
        list.length === 0 ? "Marca d'água adicionada." : "Segunda marca d'água adicionada.",
        'success',
      )
    },
    [commit, push],
  )

  const pickWatermark = useCallback(
    async (targetId: string | null = null) => {
      setBusy(true)
      try {
        const result = await api.editor.importFiles(project.id)
        mergeAssets(result.assets)
        reportErrors(result.errors)
        const image = result.assets.find((asset) => asset.kind === 'image')
        if (!image) {
          if (result.assets.length > 0) {
            push('Escolha um arquivo de imagem (PNG, JPG, WebP…).', 'error')
          }
          return
        }
        applyAssetAsWatermark(image, targetId)
      } catch (error) {
        pushError(error, "Falha ao definir a marca d'água")
      } finally {
        setBusy(false)
      }
    },
    [api, applyAssetAsWatermark, mergeAssets, project.id, push, pushError, reportErrors],
  )

  useEffect(()=>{
    if(!watermarkConfigOpen)return
    let active=true
    void api.editor.watermarkFolder(project.id).then(info=>{if(active)setWatermarkFolder(info)}).catch(error=>{if(active)pushError(error,'Não foi possível consultar a pasta de marcas d’água.')})
    return ()=>{active=false}
  },[api,project.id,watermarkConfigOpen,pushError])

  const sortWatermark=useCallback(async(targetId:string|null=null)=>{
    setBusy(true)
    try {
      const selected=timelineRef.current.watermarks.find(w=>w.id===targetId)
      const exclude=selected?assetMap.get(selected.assetId)?.sourcePath:null
      const source=await api.editor.randomWatermark(project.id,exclude)
      if(!source){push('Cadastre uma pasta com imagens de marca d’água.','error');return}
      const result=await api.editor.addFiles(project.id,[source])
      mergeAssets(result.assets);reportErrors(result.errors)
      const image=result.assets.find(a=>a.kind==='image')
      if(!image)throw new Error('Não foi possível importar a marca selecionada.')
      applyAssetAsWatermark(image,targetId)
    }catch(error){pushError(error,'Falha ao escolher a marca da pasta.')}finally{setBusy(false)}
  },[api,project.id,assetMap,mergeAssets,reportErrors,applyAssetAsWatermark,push,pushError])
  const chooseWatermarkFolder=useCallback(async()=>{
    setBusy(true)
    try{
      const info=await api.editor.chooseWatermarkFolder(project.id)
      if(!info)return
      setWatermarkFolder(info)
      push('Pasta cadastrada para este cantor.','success')
      if(!timelineRef.current.watermarks.length)await sortWatermark(null)
    }catch(error){pushError(error,'Não foi possível cadastrar a pasta.')}finally{setBusy(false)}
  },[api,project.id,push,pushError,sortWatermark])

  const clearWatermark = useCallback(
    (watermarkId: string) => {
      const next = removeWatermark(timelineRef.current, watermarkId)
      commit(next)
      if (next.watermarks.length === 0) {
        setSelectedWatermarkId(null)
        setWatermarkConfigOpen(false)
        return
      }
      setSelectedWatermarkId((current) =>
        current === watermarkId ? next.watermarks[0]?.id ?? null : current,
      )
    },
    [commit],
  )

  const patchWatermark = useCallback(
    (
      watermarkId: string,
      patch: Partial<
        Pick<EditorWatermark, 'corner' | 'scale' | 'opacity' | 'margin' | 'animation'>
      >,
    ) => {
      const current = timelineRef.current.watermarks.find((item) => item.id === watermarkId)
      if (!current) return
      commit(
        upsertWatermark(timelineRef.current, {
          ...current,
          ...patch,
          animation: patch.animation
            ? { ...current.animation, ...patch.animation }
            : current.animation,
        }),
        patch.animation ? `wm-anim-dur:${watermarkId}` : undefined,
      )
    },
    [commit],
  )

  const filesToPaths = useCallback(
    (files: File[]) => files.map((file) => api.editor.pathForFile(file)).filter((value) => Boolean(value)),
    [api],
  )

  const confirmRemoveAsset = useCallback(async () => {
    const asset = assetToRemove
    if (!asset) return
    setAssetToRemove(null)
    try {
      let next = removeAssetClips(timelineRef.current, asset.id)
      next = removeWatermarksUsingAsset(next, asset.id)
      commit(next)
      await api.editor.removeAsset(asset.id)
      setAssets((list) => list.filter((item) => item.id !== asset.id))
      setSelectedIds([])
    } catch (error) {
      pushError(error, 'Falha ao remover a mídia')
    }
  }, [api, assetToRemove, commit, pushError])

  // --- edição ---
  const split = useCallback(() => {
    const current = timelineRef.current
    // Parado, corta exatamente no cursor; tocando, leva o corte à batida para compensar o tempo de reação.
    const time = store.isPlaying() && snapping && showBeats ? cutTimeOnBeat(store.getTime(), music.grid) : store.getTime()
    const selectedUnderPlayhead = selectedIds.filter((id) => {
      const clip = findClip(current, id)
      return clip ? clip.start < time && time < clipEnd(clip) : false
    })
    const next = splitAt(
      current,
      time,
      selectedUnderPlayhead.length > 0 ? selectedUnderPlayhead : undefined,
    )
    if (next !== current) commit(next)
  }, [commit, music.grid, selectedIds, showBeats, snapping, store])

  const removeSelected = useCallback(
    (ripple: boolean) => {
      if (selectedIds.length === 0) return
      const current = timelineRef.current
      const next = deleteClips(current, selectedIds, ripple)
      if (next === current) {
        push('A faixa selecionada está travada.', 'error')
        return
      }
      commit(next)
      const remaining = new Set(next.clips.map((c) => c.id))
      setSelectedIds((ids) => ids.filter((id) => remaining.has(id)))
    },
    [commit, push, selectedIds],
  )

  const duplicateSelected = useCallback(() => {
    if (selectedIds.length === 0) return
    const current = timelineRef.current
    const result = duplicateClips(current, selectedIds)
    if (result.clipIds.length === 0 || result.timeline === current) return
    commit(result.timeline)
    setSelectedIds(result.clipIds)
  }, [commit, selectedIds])

  useEffect(() => {
    return editorExport.onOpenModalRequested(project.id, () => {
      store.pause()
      setExportOpen(true)
    })
  }, [editorExport, project.id, store])

  useEffect(() => {
    if (!shortBusy) return
    return api.editor.onExportProgress((event) => {
      if (event.projectId === project.id && event.stage === 'rendering' && (!event.kind || event.kind === 'short')) {
        setShortPercent(event.percent)
      }
    })
  }, [api, project.id, shortBusy])

  // Mantém a régua de Shorts sempre dentro dos limites caso a timeline mude (undo/redo, edição manual, etc.).
  useEffect(() => {
    setShortRange((current) => {
      if (!current) return null
      if (duration < 0.1) return null
      const clamped = clampShortRange(current, duration, timeline.fps)
      if (
        Math.abs(clamped.start - current.start) < 1e-6 &&
        Math.abs(clamped.end - current.end) < 1e-6
      ) {
        return current
      }
      return clamped
    })
  }, [duration, timeline.fps])

  const cancelShortMode = useCallback(() => {
    if (shortBusy) return
    store.pause()
    store.clearPlayRange()
    setShortRange(null)
  }, [shortBusy, store])

  const toggleRangeSelectionMode = useCallback(
    (targetFormat: TimelineRangeExportFormat) => {
      if (shortBusy) return
      if (shortRangeRef.current) {
        if (rangeFormatRef.current === targetFormat) {
          cancelShortMode()
        } else {
          setRangeFormat(targetFormat)
        }
        return
      }
      const initial = resolveDefaultShortRange(
        timelineRef.current,
        selectedIds,
        store.getTime(),
      )
      if (!initial) {
        push(
          targetFormat === '16:9'
            ? 'Adicione mídia na timeline antes de selecionar um trecho.'
            : 'Adicione mídia na timeline antes de selecionar um Short.',
          'error',
        )
        return
      }
      store.pause()
      setRangeFormat(targetFormat)
      setShortRange(initial)
      store.seek(initial.start)
    },
    [cancelShortMode, push, selectedIds, shortBusy, store],
  )

  const openExportRangeModal = useCallback(() => {
    const activeRange = shortRangeRef.current
    if (!activeRange || activeRange.end - activeRange.start < 0.1 || shortBusy) return
    store.pause()
    store.clearPlayRange()
    setExportModalDefaultScope('range')
    setExportOpen(true)
  }, [shortBusy, store])

  const handleShortRangeChange = useCallback(
    (next: ShortSelectionRange, seekTo?: number) => {
      setShortRange(next)
      if (typeof seekTo === 'number' && Number.isFinite(seekTo)) {
        store.seek(seekTo)
      }
    },
    [store],
  )

  const resetShortSelection = useCallback(() => {
    if (shortBusy) return
    store.pause()
    store.clearPlayRange()
    const total = timelineDuration(timelineRef.current)
    const next = resetShortRange(total, store.getTime(), timelineRef.current.fps)
    setShortRange(next)
    store.seek(next.start)
  }, [shortBusy, store])

  const makeShort = useCallback(async () => {
    const activeRange = shortRangeRef.current
    if (!activeRange || activeRange.end - activeRange.start < 0.1 || shortBusy) return
    store.pause()
    store.clearPlayRange()
    setShortBusy(true)
    setShortPercent(0)
    try {
      await flushForExport()
      if (!(await api.editor.songLanguage(project.id)).source) {
        setAskShortLanguage(true)
        return
      }
      const result = await api.editor.makeShort({
        projectId: project.id,
        startSec: activeRange.start,
        endSec: activeRange.end,
        resolution: 1080,
      })
      if (result.publication) {
        push('Short salvo na pasta Shorts do projeto. Escolha a data de publicação.', 'success')
        navigate(shortPublicationPath(result.publication.jobId, result.publication.clipId, result.publication.channelId))
      } else {
        push(`Short salvo em: ${result.outputPath}`, 'success')
        push(`Não foi possível preparar o agendamento. ${result.publicationError ?? ''} Importe o MP4 no Shorts Studio para agendar.`, 'error')
      }
    } catch (error) {
      pushError(error, 'Falha ao gerar Short 9:16')
    } finally {
      setShortBusy(false)
      setShortPercent(null)
    }
  }, [api, flushForExport, navigate, project.id, push, pushError, shortBusy, store])

  const syncAssetsToMusic = useCallback(
    async (inputAssets: EditorAsset[]): Promise<boolean> => {
      const videos = inputAssets
        .filter((asset) => asset.kind === 'video' && asset.available !== false)
        .slice()
        .sort((a, b) => {
          const sa = sceneNumberFromAsset(a) ?? Number.POSITIVE_INFINITY
          const sb = sceneNumberFromAsset(b) ?? Number.POSITIVE_INFINITY
          return sa - sb || a.name.localeCompare(b.name)
        })
      if (videos.length === 0) {
        push('Selecione pelo menos um vídeo para sincronizar.', 'error')
        return false
      }

      setBusy(true)
      try {
        await flush()
        if (pendingRef.current) throw new Error('Salve a timeline antes de sincronizar.')
        // Se o usuário selecionou um clipe de áudio específico na timeline, usa esse áudio como referência.
        const selectedAudioAssetId =
          selectedIds
            .map((id) => {
              const clip = findClip(timelineRef.current, id)
              const asset = clip ? assetsRef.current.find((item) => item.id === clip.assetId) : null
              return asset?.kind === 'audio' ? asset.id : null
            })
            .find((id): id is string => Boolean(id)) ?? null
        const aligned = await api.editor.alignToMusic(
          project.id,
          videos.map((asset) => asset.id),
          selectedAudioAssetId,
        )
        // Relê depois da análise assíncrona; não restaura uma revisão antiga da edição.
        let current = timelineRef.current
        let moved = 0
        let inserted = 0
        let replacedImages = 0
        let unmapped = 0
        let lastStart = 0
        let lastScene: number | null = null
        let lastLabel: string | null = null
        const newClipIds: string[] = []
        let firstError = aligned.skipped[0]?.reason ?? null
        for (const placement of aligned.placements) {
          const asset = assetsRef.current.find(item => item.id === placement.assetId) ?? videos.find(item => item.id === placement.assetId)
          const applied = asset && applyAlignedVideoToTimeline({
            timeline: current, asset, assets: assetsRef.current,
            musicClips: current.clips.filter(clip => clip.assetId === aligned.musicAssetId),
            sourceStart: placement.start,
            duration: placement.duration,
            sourceTrimStart: placement.sourceTrimStart,
            muteVideo: false,
          })
          if (!applied) {
            unmapped += 1
            firstError ??= 'Trecho fora da janela da música, travado ou repetido na timeline.'
            continue
          }
          current = applied.timeline
          newClipIds.push(applied.clipId)
          if (applied.action === 'moved') moved += 1
          else if (applied.action === 'inserted') inserted += 1
          else replacedImages += 1
          lastStart = applied.start
          lastScene = placement.sceneNumber
          lastLabel = asset.name
        }
        const total = moved + inserted + replacedImages
        const skipped = aligned.skipped.length + unmapped
        if (!total) {
          push(firstError ?? 'Não consegui confirmar a sincronia. Os vídeos permanecem na biblioteca/timeline sem reposicionamento.', 'error')
          return false
        }

        commit(current)
        setSelectedIds(newClipIds)
        store.seek(Math.max(0, lastStart))
        if (skipped > 0) {
          push(`${total} vídeo(s) sincronizado(s) · ${skipped} não confirmado(s) e preservado(s). ${firstError ?? ''}`, 'error')
        } else if (total === 1) {
          const label = lastScene != null ? `Trecho ${lastScene}` : (lastLabel || 'Vídeo')
          push(`${label} alinhado em ${formatTimecode(lastStart, current.fps)}.`, 'success')
        } else {
          push(`${total} vídeos alinhados e atualizados no trecho da música.`, 'success')
        }
        return true
      } catch (error) {
        pushError(error, 'Falha ao sincronizar com a música')
        return false
      } finally {
        setBusy(false)
      }
    },
    [api, commit, flush, project.id, push, pushError, selectedIds, store],
  )

  const importLipsync = useCallback(
    async (paths: string[], addToTimeline: boolean) => {
      const imported = await importPaths(paths, 'lipsync')
      if (!addToTimeline || imported.length === 0) return
      const byPath = new Map(imported.map((asset) => [asset.sourcePath.toLowerCase(), asset]))
      const ordered = paths
        .map((item) => byPath.get(item.toLowerCase()))
        .filter((asset): asset is EditorAsset => Boolean(asset))
      const list = ordered.length > 0 ? ordered : imported
      await syncAssetsToMusic(list)
      // Sem prova sonora, não inserir automaticamente numa posição arbitrária.
    },
    [importPaths, syncAssetsToMusic],
  )

  const syncAssetToMusic = useCallback(
    async (asset: EditorAsset) => {
      await syncAssetsToMusic([asset])
    },
    [syncAssetsToMusic],
  )

  const syncSelectedToMusic = useCallback(async () => {
    const current = timelineRef.current
    const selectedVideoAssets = selectedIds
      .map((id) => {
        const clip = findClip(current, id)
        return clip ? assetMap.get(clip.assetId) : null
      })
      .filter((asset): asset is EditorAsset => Boolean(asset && asset.kind === 'video'))

    if (selectedVideoAssets.length > 0) {
      await syncAssetsToMusic(selectedVideoAssets)
      return
    }

    const selectedLibraryVideos = selectedLibraryVideoIds
      .map((id) => assetMap.get(id))
      .filter((asset): asset is EditorAsset => Boolean(asset && asset.kind === 'video' && asset.available !== false))

    if (selectedLibraryVideos.length > 0) {
      await syncAssetsToMusic(selectedLibraryVideos)
      return
    }

    const timelineVideos = current.clips
      .map((clip) => assetMap.get(clip.assetId))
      .filter((asset): asset is EditorAsset => Boolean(asset && asset.kind === 'video'))

    if (timelineVideos.length > 0) {
      const unique = [...new Map(timelineVideos.map((asset) => [asset.id, asset])).values()]
      await syncAssetsToMusic(unique)
      return
    }

    const libraryVideos = assets.filter((asset) => asset.kind === 'video' && asset.available !== false)
    await syncAssetsToMusic(libraryVideos)
  }, [assetMap, assets, selectedIds, selectedLibraryVideoIds, syncAssetsToMusic])

  const selectedClip: EditorClip | null =
    selectedIds.length > 0 ? (findClip(timeline, selectedIds[0]) ?? null) : null
  const selectedMotionClip: EditorClip | null =
    selectedIds.length === 1 && selectedClip && isMotionTextClip(selectedClip)
      ? selectedClip
      : null

  useEffect(() => {
    if (selectedIds.length > 0 && auditionMotion) {
      setAuditionMotion(null)
    }
  }, [auditionMotion, selectedIds.length])

  const { selectionHasVisual, selectionHasAudio, selectedVisualClip, selectedAudioClip } = useMemo(() => {
    let hasVisual = false
    let hasAudio = false
    let firstVisual: EditorClip | null = null
    let firstAudio: EditorClip | null = null
    for (const id of selectedIds) {
      const clip = findClip(timeline, id)
      if (!clip || isEffectClip(clip) || isTextClip(clip)) continue
      const asset = assetMap.get(clip.assetId)
      if (!asset) continue
      if (asset.kind !== 'audio') {
        hasVisual = true
        if (!firstVisual) firstVisual = clip
      }
      if (asset.kind === 'audio' || asset.hasAudio) {
        hasAudio = true
        if (!firstAudio) firstAudio = clip
      }
    }
    return {
      selectionHasVisual: hasVisual,
      selectionHasAudio: hasAudio,
      selectedVisualClip: firstVisual,
      selectedAudioClip: firstAudio,
    }
  }, [assetMap, selectedIds, timeline])

  const { timelineVideoClipCount, selectedVideoClipIds } = useMemo(() => {
    const visibleVideoTrackIds = new Set(
      timeline.tracks.filter((track) => track.kind === 'video' && !track.hidden).map((track) => track.id),
    )
    const selectedSet = new Set(selectedIds)
    let count = 0
    const selectedVideo: string[] = []
    for (const clip of timeline.clips) {
      if (isEffectClip(clip) || isTextClip(clip)) continue
      if (!visibleVideoTrackIds.has(clip.trackId)) continue
      const asset = assetMap.get(clip.assetId)
      if (!asset || asset.kind !== 'video') continue
      count += 1
      if (selectedSet.has(clip.id)) selectedVideo.push(clip.id)
    }
    return { timelineVideoClipCount: count, selectedVideoClipIds: selectedVideo }
  }, [assetMap, selectedIds, timeline.clips, timeline.tracks])

  const activeEffectIds = useMemo(
    () =>
      timeline.clips
        .filter((clip) => isEffectClip(clip) && clip.effectId)
        .map((clip) => clip.effectId as string),
    [timeline.clips],
  )

  const appliedTransitions = useMemo<AppliedTransitionItem[]>(() => {
    const trackMap = new Map(timeline.tracks.map((track) => [track.id, track]))
    return timeline.clips
      .filter((clip) => Boolean(clip.transitionOut))
      .slice()
      .sort((a, b) => a.start - b.start)
      .map((clip) => {
        const trans = clip.transitionOut!
        const asset = assetMap.get(clip.assetId)
        const track = trackMap.get(clip.trackId)
        return {
          clipId: clip.id,
          clipLabel: asset?.name ?? 'Clipe',
          transitionId: trans.id,
          transitionLabel: editorTransitionById(trans.id)?.label ?? trans.id,
          start: clip.start,
          end: clipEnd(clip),
          duration: trans.duration,
          locked: Boolean(track?.locked),
        }
      })
  }, [assetMap, timeline.clips, timeline.tracks])

  const resolveTransitionTargets = useCallback(
    (current: EditorTimeline): EditorClip[] => {
      const videoTrackIds = new Set(current.tracks.filter((t) => t.kind === 'video').map((t) => t.id))
      const selectedVideo = selectedIds
        .map((id) => findClip(current, id))
        .filter(
          (c): c is EditorClip =>
            Boolean(c) && videoTrackIds.has(c!.trackId) && !isEffectClip(c!) && !isTextClip(c!),
        )
      if (selectedVideo.length > 0) return selectedVideo
      const playhead = store.getTime()
      const underPlayhead = current.clips.find(
        (c) =>
          videoTrackIds.has(c.trackId) &&
          !isEffectClip(c) &&
          !isTextClip(c) &&
          c.start <= playhead + 0.001 &&
          playhead < clipEnd(c),
      )
      return underPlayhead ? [underPlayhead] : []
    },
    [selectedIds, store],
  )

  const resolveRemovableTransitionTargets = useCallback(
    (current: EditorTimeline): EditorClip[] => {
      const direct = resolveTransitionTargets(current).filter((c) => Boolean(c.transitionOut))
      if (direct.length > 0) return direct

      const playhead = store.getTime()
      const selected = selectedIds
        .map((id) => findClip(current, id))
        .filter((c): c is EditorClip => Boolean(c))
      const seamTimes = selected.length > 0 ? selected.map((c) => c.start) : [playhead]
      const trackIds = selected.length > 0 ? new Set(selected.map((c) => c.trackId)) : null

      return current.clips.filter((c) => {
        if (!c.transitionOut) return false
        if (trackIds && !trackIds.has(c.trackId)) return false
        const end = clipEnd(c)
        return seamTimes.some((t) => Math.abs(end - t) <= 0.35 || (c.start <= t + 0.01 && t <= end + 0.01))
      })
    },
    [resolveTransitionTargets, selectedIds, store],
  )

  const noopSubscribe = useCallback(() => () => undefined, [])
  const activeTransitionId = useSyncExternalStore(
    libraryTool === 'transitions' ? store.subscribe : noopSubscribe,
    () => {
      const targets = resolveRemovableTransitionTargets(timelineRef.current)
      return targets[0]?.transitionOut?.id ?? null
    },
  )

  const patchSelected = useCallback(
    (
      patch: Partial<
        Pick<
          EditorClip,
          | 'volume'
          | 'muted'
          | 'fit'
          | 'scale'
          | 'opacity'
          | 'fadeIn'
          | 'fadeOut'
          | 'effects'
          | 'animation'
          | 'transitionOut'
        >
      >,
    ) => {
      if (selectedIds.length === 0) return
      let next = timelineRef.current
      for (const id of selectedIds) {
        const clip = findClip(next, id)
        if (clip && isEffectClip(clip) && patch.effects?.[0]?.intensity != null) {
          next = setEffectIntensity(next, id, patch.effects[0].intensity)
          continue
        }
        next = updateClip(next, id, patch)
      }
      const key =
        selectedIds.length === 1
          ? patch.volume !== undefined
            ? `volume:${selectedIds[0]}`
            : patch.scale !== undefined
              ? `scale:${selectedIds[0]}`
              : patch.opacity !== undefined
                ? `opacity:${selectedIds[0]}`
                : patch.fadeIn !== undefined
                  ? `fadeIn:${selectedIds[0]}`
                  : patch.fadeOut !== undefined
                    ? `fadeOut:${selectedIds[0]}`
                    : patch.effects !== undefined
                      ? `effects:${selectedIds[0]}`
                      : patch.animation !== undefined
                        ? `animation:${selectedIds[0]}`
                        : undefined
          : patch.volume !== undefined
            ? `volume:multi`
            : patch.scale !== undefined
              ? `scale:multi`
              : patch.opacity !== undefined
                ? `opacity:multi`
                : patch.fadeIn !== undefined
                  ? `fadeIn:multi`
                  : patch.fadeOut !== undefined
                    ? `fadeOut:multi`
                    : patch.effects !== undefined
                      ? `effects:multi`
                      : patch.animation !== undefined
                        ? `animation:multi`
                        : undefined
      commit(next, key)
    },
    [commit, selectedIds],
  )

  const changeSelectedClipTiming = useCallback(
    (patch: { start?: number; duration?: number }) => {
      if (selectedIds.length !== 1) return
      const clipId = selectedIds[0]
      let next = timelineRef.current
      const clip = findClip(next, clipId)
      if (!clip) return

      if (patch.start !== undefined && Number.isFinite(patch.start)) {
        next = moveClip(next, clipId, { start: Math.max(0, patch.start) })
      }

      if (patch.duration !== undefined && Number.isFinite(patch.duration)) {
        const refreshed = findClip(next, clipId)
        if (refreshed) {
          const wantedDur = Math.max(0.2, patch.duration)
          if (isMotionTextClip(refreshed)) {
            next = updateMotionProperties(next, clipId, { duration: wantedDur })
          } else {
            next = trimClip(next, clipId, 'end', refreshed.start + wantedDur)
          }
        }
      }

      if (next !== timelineRef.current) {
        commitHumanTiming(next, `clip-timing:${clipId}`)
      }
    },
    [commitHumanTiming, selectedIds],
  )

  const placeEffectOnTimeline = useCallback(
    (
      effectId: EditorEffectId,
      trackId: string | null = null,
      time: number | null = null,
      options: { newTrack?: boolean } = {},
    ) => {
      const effect = editorEffectById(effectId)
      if (!effect) return
      const start = time ?? store.getTime()
      const inserted = insertEffectClip(timelineRef.current, effectId, {
        start,
        trackId,
        exactStart: true,
        forceNewTrack: options.newTrack === true,
      })
      if (!inserted.clipId) return
      commit(inserted.timeline, `effect-insert:${effectId}`)
      setSelectedIds([inserted.clipId])
      push(`Efeito "${effect.label}" adicionado na timeline.`, 'success')
    },
    [commit, push, store],
  )

  const toggleEffectOnTimeline = useCallback(
    (effectId: EditorEffectId, options?: { applyToAll?: boolean }) => {
      const effect = editorEffectById(effectId)
      if (!effect) return
      const existing = timelineRef.current.clips.filter(
        (clip) => isEffectClip(clip) && clip.effectId === effectId,
      )
      if (existing.length > 0) {
        const next = deleteClips(
          timelineRef.current,
          existing.map((clip) => clip.id),
          false,
        )
        commit(next, `effect-remove:${effectId}`)
        setSelectedIds((ids) => ids.filter((id) => !existing.some((clip) => clip.id === id)))
        push(`Efeito "${effect.label}" removido.`, 'success')
        return
      }
      if (options?.applyToAll) {
        const applied = applyEffectToFullTimeline(timelineRef.current, effectId)
        if (!applied.clipId) return
        commit(applied.timeline, `effect-all:${effectId}`)
        setSelectedIds([applied.clipId])
        push(`Efeito "${effect.label}" aplicado do início ao fim.`, 'success')
        return
      }
      placeEffectOnTimeline(effectId)
    },
    [commit, placeEffectOnTimeline, push],
  )

  const activeAnimation = useMemo(() => {
    if (animationTarget === 'watermark') {
      const mark =
        (selectedWatermarkId
          ? timeline.watermarks.find((item) => item.id === selectedWatermarkId)
          : null) ?? timeline.watermarks[0]
      return mark?.animation ?? null
    }
    if (!selectedClip || isEffectClip(selectedClip)) return null
    if (isTextClip(selectedClip)) return selectedClip.animation
    const asset = assetMap.get(selectedClip.assetId)
    if (!asset || asset.kind === 'audio') return null
    return selectedClip.animation
  }, [animationTarget, assetMap, selectedClip, selectedWatermarkId, timeline.watermarks])

  const selectMotionModelForAudition = useCallback(
    (payload: MotionSelectionPayload) => {
      const meta = motionModelMetaById(payload.templateId)
      if (!meta) return
      const defaults = defaultPropertiesForModel(meta.options)
      const properties = payload.properties
        ? normalizeMotionProperties(payload.properties, defaults)
        : defaults
      store.pause()
      setSelectedIds([])
      setAuditionMotion((prev) => ({
        nonce: (prev?.nonce ?? 0) + 1,
        templateId: meta.id,
        properties,
        presetId: payload.presetId ?? null,
        presetName: payload.presetName ?? null,
      }))
    },
    [store],
  )

  const placeMotionModelOnTimeline = useCallback(
    (
      payload: { templateId: string; properties?: Partial<AtlasMotionProperties> },
      target: { trackId?: string | null; time?: number | null; newTrack?: boolean } = {},
    ) => {
      const startHint = target.time ?? store.getTime()
      if (isAtlasMotionTemplateId(payload.templateId)) {
        const meta = motionModelMetaById(payload.templateId)
        if (!meta) return
        const inserted = insertMotionTextClip(timelineRef.current, meta.id, {
          start: startHint,
          trackId: target.trackId ?? null,
          exactStart: true,
          forceNewTrack: target.newTrack === true,
          properties: payload.properties,
        })
        if (!inserted.clipId) return
        commit(inserted.timeline, `motion-insert:${meta.id}:${Date.now()}`)
        setAuditionMotion(null)
        setSelectedIds([inserted.clipId])
        const insertedClip = findClip(inserted.timeline, inserted.clipId)
        if (insertedClip) {
          store.seek(insertedClip.start)
          store.play()
        }
        push(`Título "${meta.name}" adicionado à timeline.`, 'success')
        return
      }
      const template = editorTextTemplateById(payload.templateId)
      if (!template) return
      const inserted = insertTextClip(timelineRef.current, payload.templateId, {
        start: startHint,
        trackId: target.trackId ?? null,
        exactStart: true,
        forceNewTrack: target.newTrack === true,
      })
      if (!inserted.clipId) return
      commit(inserted.timeline, `text-insert:${payload.templateId}`)
      setSelectedIds([inserted.clipId])
      push(`Texto "${template.label}" adicionado.`, 'success')
    },
    [commit, push, store],
  )

  const placeTextTemplate = useCallback(
    (templateId: string) => {
      placeMotionModelOnTimeline({ templateId })
    },
    [placeMotionModelOnTimeline],
  )

  const patchActiveMotionProperties = useCallback(
    (patch: Partial<AtlasMotionProperties>) => {
      if (selectedIds.length === 1) {
        const clip = findClip(timelineRef.current, selectedIds[0])
        if (clip && isMotionTextClip(clip)) {
          const next = updateMotionProperties(timelineRef.current, clip.id, patch)
          const fieldKey = Object.keys(patch).sort().join(',')
          commit(next, `motion-prop:${clip.id}:${fieldKey}`)
          return
        }
      }
      setAuditionMotion((prev) => {
        if (!prev) return null
        const meta = motionModelMetaById(prev.templateId)
        const base = defaultPropertiesForModel(meta?.options)
        return {
          ...prev,
          properties: normalizeMotionProperties({ ...prev.properties, ...patch }, base),
        }
      })
    },
    [commit, selectedIds],
  )

  const resetActiveMotionProperties = useCallback(() => {
    if (selectedIds.length === 1) {
      const clip = findClip(timelineRef.current, selectedIds[0])
      if (clip && isMotionTextClip(clip)) {
        const next = resetMotionClipProperties(timelineRef.current, clip.id)
        commit(next, `motion-reset:${clip.id}`)
        push('Configurações originais do modelo restauradas.', 'default')
        return
      }
    }
    setAuditionMotion((prev) => {
      if (!prev) return null
      const meta = motionModelMetaById(prev.templateId)
      return {
        ...prev,
        nonce: prev.nonce + 1,
        properties: defaultPropertiesForModel(meta?.options),
      }
    })
  }, [commit, push, selectedIds])

  const captionAsset = useMemo(() => {
    const assetId = pickCaptionAssetId(timeline)
    if (!assetId) return null
    return assets.find((asset) => asset.id === assetId) ?? null
  }, [assets, timeline])

  const generateCaptions = useCallback(
    async (language: MusicCaptionLanguage) => {
      if (!captionAsset || captionBusy) return
      setCaptionBusy(true)
      store.pause()
      try {
        const cues = await api.editor.transcribeAsset(captionAsset.id, language)
        const next = applyAutomaticCaptions(timelineRef.current, captionAsset.id, cues)
        if (next === timelineRef.current) {
          push('Não encontrei fala nesse áudio para legendar.', 'error')
          return
        }
        commit(next, `auto-captions:${language}`)
        const count = next.clips.filter(
          (clip) => isTextClip(clip) && clip.text?.templateId === AUTO_CAPTION_TEMPLATE_ID,
        ).length
        push(
          count === 1 ? '1 legenda adicionada na timeline.' : `${count} legendas adicionadas na timeline.`,
          'success',
        )
      } catch (error) {
        pushError(error, 'Falha ao gerar a legenda')
      } finally {
        setCaptionBusy(false)
      }
    },
    [api, captionAsset, captionBusy, commit, push, pushError, store],
  )

  const applyAnimation = useCallback(
    (kind: EditorAnimationKind, id: string) => {
      const def = editorAnimationById(id)
      if (!def) return
      if (animationTarget === 'watermark') {
        if (timelineRef.current.watermarks.length === 0) {
          push("Defina uma marca d'água antes de animar.", 'error')
          return
        }
        const targetId =
          selectedWatermarkId &&
          timelineRef.current.watermarks.some((item) => item.id === selectedWatermarkId)
            ? selectedWatermarkId
            : timelineRef.current.watermarks[0]?.id
        const next = setWatermarkAnimationSlot(timelineRef.current, kind, id, targetId)
        commit(next, `wm-anim:${kind}:${id}`)
        const active = (targetId
          ? next.watermarks.find((item) => item.id === targetId)
          : next.watermarks[0]
        )?.animation
        const stillOn =
          kind === 'in' ? active?.inId === id : kind === 'out' ? active?.outId === id : active?.comboId === id
        push(
          stillOn
            ? `Animação "${def.label}" na marca d'água.`
            : `Animação "${def.label}" removida da marca d'água.`,
          'success',
        )
        return
      }
      const targets = selectedIds
        .map((clipId) => findClip(timelineRef.current, clipId))
        .filter((clip): clip is EditorClip => Boolean(clip) && !isEffectClip(clip!))
        .filter((clip) => {
          if (isTextClip(clip)) return true
          const asset = assetMap.get(clip.assetId)
          return Boolean(asset && asset.kind !== 'audio')
        })
      if (targets.length === 0) {
        push('Selecione um clipe de vídeo, imagem ou texto na timeline.', 'error')
        return
      }
      let next = timelineRef.current
      for (const clip of targets) next = setClipAnimationSlot(next, clip.id, kind, id)
      commit(next, `clip-anim:${kind}:${id}`)
      push(`Animação "${def.label}" aplicada.`, 'success')
    },
    [animationTarget, assetMap, commit, push, selectedIds, selectedWatermarkId],
  )

  const clearAnimationKind = useCallback(
    (kind: EditorAnimationKind) => {
      if (animationTarget === 'watermark') {
        const wm =
          (selectedWatermarkId
            ? timelineRef.current.watermarks.find((item) => item.id === selectedWatermarkId)
            : null) ?? timelineRef.current.watermarks[0]
        if (!wm) return
        const animation = { ...wm.animation }
        if (kind === 'in') animation.inId = null
        if (kind === 'out') animation.outId = null
        if (kind === 'combo') animation.comboId = null
        commit(upsertWatermark(timelineRef.current, { ...wm, animation }), `wm-anim-clear:${kind}`)
        return
      }
      if (selectedIds.length === 0) {
        push('Selecione um clipe de vídeo ou imagem na timeline.', 'error')
        return
      }
      let next = timelineRef.current
      for (const id of selectedIds) {
        const clip = findClip(next, id)
        if (!clip || isEffectClip(clip)) continue
        const animation = { ...clip.animation }
        if (kind === 'in') animation.inId = null
        if (kind === 'out') animation.outId = null
        if (kind === 'combo') animation.comboId = null
        next = updateClip(next, id, { animation })
      }
      commit(next, `clip-anim-clear:${kind}`)
    },
    [animationTarget, commit, push, selectedIds, selectedWatermarkId],
  )

  const stretchSelectedEffectToAll = useCallback(() => {
    if (selectedIds.length !== 1) return
    const clip = findClip(timelineRef.current, selectedIds[0])
    if (!clip || !isEffectClip(clip)) return
    const next = stretchEffectToFullTimeline(timelineRef.current, clip.id)
    if (next === timelineRef.current) return
    commit(next, `effect-stretch:${clip.id}`)
    const effect = clip.effectId ? editorEffectById(clip.effectId) : null
    push(
      effect
        ? `Efeito "${effect.label}" estendido do início ao fim.`
        : 'Efeito estendido do início ao fim.',
      'success',
    )
  }, [commit, push, selectedIds])

  const removeEffectFromSelected = useCallback(
    (effectId: string) => {
      if (selectedIds.length === 0) return
      let next = timelineRef.current
      for (const id of selectedIds) {
        const clip = findClip(next, id)
        if (clip && isEffectClip(clip) && clip.effectId === effectId) {
          next = deleteClips(next, [id], false)
          continue
        }
        next = removeClipEffect(next, id, effectId)
      }
      commit(next, `effects-remove:${effectId}`)
    },
    [commit, selectedIds],
  )

  const changeAspect = useCallback(
    (aspect: EditorAspect) => {
      if (timelineRef.current.aspect === aspect) return
      commit({ ...timelineRef.current, aspect })
    },
    [commit],
  )

  const cycleAspect = useCallback(() => {
    const idx = EDITOR_ASPECTS.indexOf(timelineRef.current.aspect)
    const next = EDITOR_ASPECTS[(idx + 1) % EDITOR_ASPECTS.length]
    changeAspect(next)
  }, [changeAspect])

  const fitZoom = useCallback(() => {
    const width = timelineBoxRef.current?.clientWidth ?? 900
    setZoom(fitTimelineZoom(width, timelineDuration(timelineRef.current)))
  }, [])

  const saveName = useCallback(async () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setName(project.name)
      return
    }
    if (trimmed === project.name.trim()) return
    try {
      await api.editor.update(project.id, { name: trimmed })
    } catch (error) {
      pushError(error, 'Falha ao renomear o projeto')
    }
  }, [api, name, project.id, project.name, pushError])

  const manualSaveProject = useCallback(async () => {
    try {
      pendingRef.current = timelineRef.current
      await Promise.all([flush(), saveName()])
      push('Projeto salvo.', 'success')
    } catch (error) {
      pushError(error, 'Falha ao salvar o projeto')
    }
  }, [flush, push, pushError, saveName])

  const goBackToProjects = useCallback(async () => {
    store.pause()
    await Promise.all([flush(), saveName()])
    navigate(backTarget)
  }, [backTarget, flush, navigate, saveName, store])

  const toggleMonitorFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else if (monitorRef.current) {
        await monitorRef.current.requestFullscreen()
      }
    } catch {
      /* ignore browser restrictions */
    }
  }, [])

  const handleCaptureSnapshot = useCallback(async () => {
    try {
      const captured = await previewRef.current?.captureFramePng()
      if (!captured) {
        push('Não foi possível capturar o quadro atual.', 'error')
        return
      }
      const safeProject = (name.trim() || project.name || 'Atlas')
        .replace(/[<>:"/\\|?*]+/g, '_')
        .slice(0, 48)
      const tc = formatTimecode(store.getTime(), timelineRef.current.fps).replace(/:/g, '-')
      const url = URL.createObjectURL(captured.blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${safeProject}_Quadro_${tc}.png`
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 2500)
      push(`Quadro PNG exportado · ${captured.width} × ${captured.height}`, 'success')
    } catch (error) {
      pushError(error, 'Falha ao exportar quadro PNG')
    }
  }, [name, project.name, push, pushError, store])

  // --- atalhos ---
  const shortcutsRef = useRef({
    split,
    removeSelected,
    duplicateSelected,
    undo,
    redo,
    fitZoom,
    manualSaveProject,
    cancelShortMode,
  })
  shortcutsRef.current = {
    split,
    removeSelected,
    duplicateSelected,
    undo,
    redo,
    fitZoom,
    manualSaveProject,
    cancelShortMode,
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (exportOpen || assetToRemove || watermarkConfigOpen) return
      const target = event.target as HTMLElement | null
      if (
        target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') ||
        document.querySelector('[role="dialog"]')
      ) {
        return
      }
      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      const actions = shortcutsRef.current
      const fps = timelineRef.current.fps

      if (event.code === 'Space') {
        event.preventDefault()
        if (event.repeat) return
        if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur()
        store.toggle()
      } else if (mod && key === 's') {
        event.preventDefault()
        if (event.repeat) return
        void actions.manualSaveProject()
      } else if (mod && key === 'z') {
        event.preventDefault()
        if (event.repeat) return
        if (event.shiftKey) actions.redo()
        else actions.undo()
      } else if (mod && key === 'y') {
        event.preventDefault()
        if (event.repeat) return
        actions.redo()
      } else if (mod && key === 'd') {
        event.preventDefault()
        if (event.repeat) return
        actions.duplicateSelected()
      } else if (mod && key === 'a') {
        event.preventDefault()
        setSelectedIds(timelineRef.current.clips.map((clip) => clip.id))
      } else if (mod && key === '0') {
        event.preventDefault()
        actions.fitZoom()
      } else if (!mod && key === 's') {
        event.preventDefault()
        if (event.repeat) return
        actions.split()
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        if (event.repeat) return
        actions.removeSelected(event.shiftKey)
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        store.pause()
        const delta = (event.shiftKey ? 1 : 1 / fps) * (event.key === 'ArrowRight' ? 1 : -1)
        store.seek(store.getTime() + delta)
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        store.pause()
        store.seek(adjacentEditPoint(timelineRef.current, store.getTime(), event.key === 'ArrowUp' ? 'prev' : 'next'))
      } else if (event.key === 'Home') {
        event.preventDefault()
        store.seek(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        store.seek(store.getDuration())
      } else if (!mod && (event.key === '+' || event.key === '=')) {
        event.preventDefault()
        setZoom((value) => clampZoom(value * 1.25))
      } else if (!mod && event.key === '-') {
        event.preventDefault()
        setZoom((value) => clampZoom(value / 1.25))
      } else if (event.key === 'Escape') {
        if (shortRangeRef.current) {
          actions.cancelShortMode()
        } else {
          setSelectedIds([])
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [assetToRemove, exportOpen, store, watermarkConfigOpen])

  // --- divisores redimensionáveis (esquerda, direita, timeline inferior) ---
  const startColumnResize = (side: 'left' | 'right', event: ReactPointerEvent) => {
    event.preventDefault()
    resizeCleanupRef.current?.()
    const startX = event.clientX
    const startValue = side === 'left' ? leftWidth : rightWidth
    let latest = startValue
    let raf = 0

    const move = (e: PointerEvent) => {
      const delta = e.clientX - startX
      if (side === 'left') {
        latest = Math.max(195, Math.min(520, startValue + delta))
      } else {
        latest = Math.max(215, Math.min(480, startValue - delta))
      }
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        if (!mountedRef.current) return
        if (side === 'left') setLeftWidth(latest)
        else setRightWidth(latest)
      })
    }

    const detach = () => {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', up)
      resizeCleanupRef.current = null
    }

    const up = () => {
      detach()
      if (!mountedRef.current) return
      if (side === 'left') setLeftWidth(latest)
      else setRightWidth(latest)
      persistLayout({
        ...layoutRef.current,
        [side]: latest,
      })
    }

    resizeCleanupRef.current = detach
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('blur', up)
  }

  const startBottomResize = (event: ReactPointerEvent) => {
    event.preventDefault()
    resizeCleanupRef.current?.()
    const startY = event.clientY
    const startHeight = timelineHeight
    let latest = startHeight
    let raf = 0
    const move = (e: PointerEvent) => {
      const max = Math.max(220, Math.min(Math.round(window.innerHeight * 0.6), window.innerHeight - 280 - EDITOR_LIBRARY_BAR_HEIGHT))
      latest = Math.max(175, Math.min(max, startHeight - (e.clientY - startY)))
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        if (mountedRef.current) setTimelineHeight(latest)
      })
    }
    const detach = () => {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', up)
      resizeCleanupRef.current = null
    }
    const up = () => {
      detach()
      if (!mountedRef.current) return
      setTimelineHeight(latest)
      if (Math.abs(latest - startHeight) > 2) setTimelineExpanded(false)
      setFabBottomClearance(latest + 34)
      persistLayout({
        ...layoutRef.current,
        bottom: latest,
      })
    }
    resizeCleanupRef.current = detach
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('blur', up)
  }

  const handleRemoveTransition = useCallback(
    (clipId: string) => {
      commit(setClipTransition(timelineRef.current, clipId, null))
      push('Transição removida.', 'default')
    },
    [commit, push],
  )

  const progressiveSummary = useMemo(() => summarizeProgressiveTimeline(timeline), [timeline])

  const tlBtn =
    'inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent'

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg text-text">
      {/* Cabeçalho de Estúdio (46px) */}
      <header className="flex h-[46px] shrink-0 items-center gap-2.5 border-b border-border-soft bg-topbar px-3">
        <button
          type="button"
          title={backTarget.startsWith('/musica/') ? "Voltar à central do projeto" : "Voltar para os projetos"}
          aria-label={backTarget.startsWith('/musica/') ? "Voltar à central do projeto" : "Voltar para os projetos"}
          onClick={() => void goBackToProjects()}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>

        <div className="hidden items-center gap-2 sm:flex">
          <span className="grid h-6 w-6 place-items-center rounded-md border border-gold-line bg-gold-subtle font-display text-sm text-ivory">
            A
          </span>
          <span className="h-4 w-px bg-border-soft" />
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => void saveName()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
            aria-label="Nome do projeto"
            title={name}
            className="h-7 w-[220px] truncate rounded-md border border-transparent bg-transparent px-1.5 text-[13px] font-semibold text-ivory hover:border-border-soft focus:border-accent focus:bg-input focus:outline-none xl:w-[270px]"
          />
          <CreativeRuntimeActiveBadge timeline={timeline} />
          {progressiveSummary.totalPlannedScenes > 0 ? (
            <div
              data-testid="editor-progressive-status"
              title="Status ao vivo da montagem progressiva por cena na timeline"
              className="hidden items-center gap-1.5 rounded-md border border-border-soft bg-card px-2 py-0.5 text-xs tabular-nums xl:inline-flex"
            >
              <span className="font-medium text-success">
                {progressiveSummary.qcApprovedCount} QC OK
              </span>
              {progressiveSummary.provisionalCount > 0 ? (
                <span className="text-info">· {progressiveSummary.provisionalCount} provis.</span>
              ) : null}
              {progressiveSummary.processingCount > 0 ? (
                <span className="text-accent">· {progressiveSummary.processingCount} gerando</span>
              ) : null}
              {progressiveSummary.awaitingGenerationCount > 0 ? (
                <span className="text-muted">· {progressiveSummary.awaitingGenerationCount} aguard.</span>
              ) : null}
              {progressiveSummary.manuallyEditedCount > 0 ? (
                <span className="text-gold">· {progressiveSummary.manuallyEditedCount} edit.</span>
              ) : null}
              {progressiveSummary.needsCorrectionCount > 0 ? (
                <span className="font-medium text-danger">
                  · {progressiveSummary.needsCorrectionCount} correção
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <SaveIndicator state={saveState} />

          {exportStatus.exported && !isExportingProject ? (
            <button
              type="button"
              data-testid="editor-already-exported-badge"
              title={`Vídeo já exportado: ${exportFileName(exportStatus.outputPath)}${formatExportTimestamp(exportStatus.exportedAt) ? ` (${formatExportTimestamp(exportStatus.exportedAt)})` : ''} — clique para assistir, abrir a pasta ou exportar nova versão`}
              onClick={() => {
                store.pause()
                setExportOpen(true)
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-success/35 bg-success-subtle px-2 text-xs font-medium text-success transition-colors hover:bg-success/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="hidden lg:inline">Já exportado</span>
            </button>
          ) : null}

          <div className="ml-1 flex items-center gap-0.5">
            <button
              type="button"
              title="Desfazer (Ctrl+Z)"
              aria-label="Desfazer"
              disabled={!canUndo}
              onClick={undo}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-35"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="Refazer (Ctrl+Y)"
              aria-label="Refazer"
              disabled={!canRedo}
              onClick={redo}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-35"
            >
              <Redo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="Assistente Atlas"
              aria-label="Abrir assistente Atlas"
              onClick={() => openAtlasChat()}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text"
            >
              <MessageSquare className="h-4 w-4" />
            </button>
          </div>

          <span className="mx-0.5 h-4 w-px bg-border-soft" />

          {upgradeableImagesCount > 0 ? (
            <button
              type="button"
              data-testid="editor-header-upgrade-frames"
              title="Substituir imagens provisórias (Frame Real) pelos vídeos prontos na biblioteca"
              onClick={handleUpgradeFramesNow}
              className="hidden h-8 items-center gap-1.5 rounded-md border border-accent/40 bg-accent-subtle px-2.5 text-xs font-medium text-accent transition-colors hover:bg-accent/20 lg:inline-flex"
            >
              <Film className="h-3.5 w-3.5" />
              Trocar {upgradeableImagesCount} img → vídeo
            </button>
          ) : null}

          <button
            type="button"
            data-testid="editor-open-ai-director"
            title="Editar timeline com IA (escolher Claude, Codex, Antigravity ou edição local)"
            onClick={() => setLibraryTool((prev) => (prev === 'ai' ? 'media' : 'ai'))}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors',
              libraryTool === 'ai'
                ? 'border-accent/60 bg-accent-subtle text-accent'
                : 'border-border-soft bg-elevated text-text hover:border-border hover:bg-hover',
            )}
          >
            <Bot className="h-3.5 w-3.5 text-muted" />
            <span>Editar com IA</span>
            <span className="hidden rounded bg-bg/70 px-1.5 py-0.5 text-xs leading-none text-muted xl:inline">
              {selectedAiProvider === 'claude'
                ? 'Claude'
                : selectedAiProvider === 'codex'
                  ? 'Codex'
                  : selectedAiProvider === 'antigravity'
                    ? 'Antigravity'
                    : 'Local'}
            </span>
          </button>

          {hasAiOriginalSnapshot ? (
            <button
              type="button"
              data-testid="editor-restore-ai-original"
              disabled={restoringAiOriginal}
              title="Restaurar a montagem original gerada pela IA (preserva todas as mídias)"
              onClick={() => void handleRestoreAiOriginalInEditor()}
              className="hidden h-8 items-center gap-1.5 rounded-md border border-border-soft bg-elevated px-2.5 text-xs font-medium text-muted transition-colors hover:border-border hover:bg-hover hover:text-text disabled:opacity-45 md:inline-flex"
            >
              <RotateCcw className="h-3.5 w-3.5 text-muted" />
              Restaurar IA
            </button>
          ) : null}

          <button
            type="button"
            data-testid="editor-open-publication"
            aria-pressed={rightTab === 'publication'}
            title={
              publicationSummary?.scheduledDate
                ? `Publicação agendada para ${formatCompactScheduledDate(publicationSummary.scheduledDate)} — editar título, descrição e data`
                : 'Definir título, descrição e data de postagem (vinculado à aba Publicação e ao Calendário)'
            }
            onClick={() =>
              setRightTab((prev) => (prev === 'publication' ? 'properties' : 'publication'))
            }
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors',
              rightTab === 'publication'
                ? 'border-accent/60 bg-accent-subtle text-accent'
                : 'border-border-soft bg-elevated text-text hover:border-border hover:bg-hover',
            )}
          >
            <CalendarDays
              className={cn(
                'h-3.5 w-3.5',
                rightTab === 'publication'
                  ? 'text-accent'
                  : publicationSummary?.scheduledVideoId
                    ? 'text-success'
                    : 'text-muted',
              )}
              aria-hidden
            />
            <span className="hidden md:inline">Publicação</span>
            {publicationSummary?.scheduledDate ? (
              <span
                className={cn(
                  'hidden rounded px-1.5 py-0.5 text-xs leading-none tabular-nums xl:inline',
                  rightTab === 'publication'
                    ? 'bg-accent/20 text-accent'
                    : 'bg-bg/70 text-success',
                )}
              >
                {formatCompactScheduledDate(publicationSummary.scheduledDate)}
              </span>
            ) : null}
            {publicationSummary?.dirty ? (
              <span
                aria-label="Alterações não salvas na publicação"
                className="h-1.5 w-1.5 rounded-full bg-caution"
              />
            ) : null}
          </button>

          <button
            type="button"
            title="Salvar alterações agora (Ctrl+S)"
            onClick={() => void manualSaveProject()}
            className="hidden h-8 items-center gap-1.5 rounded-md border border-border-soft bg-elevated px-2.5 text-xs font-medium text-text transition-colors hover:border-border hover:bg-hover sm:inline-flex"
          >
            <Save className="h-3.5 w-3.5 text-muted" />
            Salvar
          </button>

          <button
            type="button"
            disabled={!isExportingProject && duration <= 0}
            onClick={() => {
              store.pause()
              setExportModalDefaultScope(
                shortRangeRef.current && rangeFormatRef.current === '16:9' ? 'range' : 'full',
              )
              setExportOpen(true)
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3.5 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-default disabled:opacity-40"
          >
            {isExportingProject ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>
              {exportJob?.status === 'rendering'
                ? `Exportando ${exportJob.percent ?? 0}%`
                : exportJob?.status === 'picking'
                  ? 'Exportando...'
                  : 'Exportar'}
            </span>
          </button>
        </div>
      </header>

      {/* Ferramentas do editor — barra horizontal em toda a largura */}
      <EditorLibraryBar
        tool={libraryTool}
        onToolChange={setLibraryTool}
        watermarks={timeline.watermarks}
        watermarkAssets={timeline.watermarks
          .map((item) => assetMap.get(item.assetId))
          .filter((asset): asset is EditorAsset => Boolean(asset))}
        onOpenWatermarkConfig={() => {
          setSelectedWatermarkId((current) => current ?? timeline.watermarks[0]?.id ?? null)
          setWatermarkConfigOpen(true)
        }}
      />

      {/* Área Superior de 3 Colunas */}
      <div className="flex min-h-[210px] flex-1 overflow-hidden" data-testid="editor-workspace-columns">
        {/* Painel Esquerdo (Biblioteca) */}
        <aside
          className="flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden bg-sidebar"
          style={{ width: leftWidth }}
        >
          <MediaPanel
            tool={libraryTool}
            assets={assets}
            usedAssetIds={usedAssetIds}
            busy={busy}
            projectId={project.id}
            timeline={timeline}
            upgradeableImagesCount={upgradeableImagesCount}
            canUndo={canUndo}
            selectedAiProvider={selectedAiProvider}
            onSelectAiProvider={setSelectedAiProvider}
            aiStudioRunId={project.aiStudioRunId ?? null}
            initialAiAutonomyMode={project.editingDirectorAutonomyMode ?? null}
            onUpgradeFramesNow={handleUpgradeFramesNow}
            onApplyAiTimeline={handleApplyAiTimeline}
            onUndoAiEdit={undo}
            onOpenSettings={() => {
              store.pause()
              void flush().finally(() => navigate('/settings'))
            }}
            onAiToast={(message, tone) => push(message, tone ?? 'default')}
            onImportDialog={() => void importDialog()}
            onImportFiles={(files) => void importPaths(filesToPaths(files), 'file')}
            onImportLipsync={(paths, add) => void importLipsync(paths, add)}
            onAdd={(asset) => insertAssets([asset])}
            onSync={(asset) => void syncAssetToMusic(asset)}
            onSyncMany={(list) => void syncAssetsToMusic(list)}
            onSelectedVideosChange={setSelectedLibraryVideoIds}
            onRemove={(asset) => {
              if (usedAssetIds.has(asset.id)) setAssetToRemove(asset)
              else {
                const cleaned = removeWatermarksUsingAsset(timelineRef.current, asset.id)
                if (cleaned !== timelineRef.current) commit(cleaned)
                void api.editor
                  .removeAsset(asset.id)
                  .then(() => setAssets((list) => list.filter((item) => item.id !== asset.id)))
                  .catch((error) => pushError(error, 'Não foi possível remover a mídia.'))
              }
            }}
            onSetOrigin={(asset, origin) => {
              void api.editor
                .setAssetOrigin(asset.id, origin)
                .then((updated) => {
                  if (!updated) {
                    push('Não foi possível mover o vídeo de pasta.', 'error')
                    return
                  }
                  setAssets((list) => list.map((item) => (item.id === updated.id ? updated : item)))
                  push(
                    origin === 'lipsync'
                      ? `"${asset.name}" movido para Lipsync.`
                      : `"${asset.name}" movido para Encenação e show.`,
                    'success',
                  )
                })
                .catch((error) => pushError(error, 'Não foi possível mover o vídeo de pasta.'))
            }}
            onPickEffect={(id, options) => toggleEffectOnTimeline(id, options)}
            activeEffectIds={activeEffectIds}
            animationTarget={animationTarget}
            onAnimationTargetChange={setAnimationTarget}
            activeAnimation={activeAnimation}
            hasWatermark={timeline.watermarks.length > 0}
            onPickAnimation={applyAnimation}
            onClearAnimationKind={clearAnimationKind}
            onPickTextTemplate={placeTextTemplate}
            selectedMotionModelId={
              selectedMotionClip?.text?.templateId ?? auditionMotion?.templateId ?? null
            }
            selectedMotionPresetId={auditionMotion?.presetId ?? null}
            onSelectMotionModel={selectMotionModelForAudition}
            onInsertMotionModel={(payload) =>
              placeMotionModelOnTimeline({
                templateId: payload.templateId,
                properties: payload.properties,
              })
            }
            onMotionPresetImportError={(msg) => push(msg, 'error')}
            onMotionPresetImportSuccess={(presetName) =>
              push(`Modelo "${presetName}" importado.`, 'success')
            }
            captionSourceName={captionAsset?.name ?? null}
            captionBusy={captionBusy}
            onGenerateCaptions={(language) => void generateCaptions(language)}
            watermarks={timeline.watermarks}
            selectedWatermarkId={selectedWatermarkId}
            onSelectWatermark={setSelectedWatermarkId}
            onPickWatermark={(targetId) => void pickWatermark(targetId ?? null)}
            onUseAssetAsWatermark={(img) => applyAssetAsWatermark(img, null)}
            onPatchWatermark={patchWatermark}
            onRemoveWatermark={clearWatermark}
            onOpenWatermarkConfig={() => {
              setSelectedWatermarkId((current) => current ?? timeline.watermarks[0]?.id ?? null)
              setWatermarkConfigOpen(true)
            }}
            activeTransitionId={activeTransitionId}
            appliedTransitions={appliedTransitions}
            fps={timeline.fps}
            onClearTransition={() => {
              const current = timelineRef.current
              const targets = resolveRemovableTransitionTargets(current)
              if (targets.length === 0) {
                push('Nenhuma transição na cena selecionada ou no playhead.', 'default')
                return
              }
              let next = current
              for (const target of targets) next = setClipTransition(next, target.id, null)
              if (next === current) {
                push('A faixa dessa transição está travada.', 'error')
                return
              }
              commit(next)
              push(
                targets.length === 1
                  ? 'Transição removida.'
                  : `${targets.length} transições removidas.`,
                'default',
              )
            }}
            onRemoveClipTransition={(clipId) => {
              const current = timelineRef.current
              const next = setClipTransition(current, clipId, null)
              if (next === current) {
                push('A faixa dessa transição está travada.', 'error')
                return
              }
              commit(next)
              push('Transição removida.', 'default')
            }}
            onClearAllTransitions={() => {
              const current = timelineRef.current
              const next = clearAllTransitions(current)
              if (next === current) {
                if (appliedTransitions.length > 0) {
                  push('As transições restantes estão em faixas travadas.', 'error')
                }
                return
              }
              commit(next)
              push('Todas as transições foram removidas.', 'default')
            }}
            onFocusClip={(clipId, time) => {
              store.pause()
              store.seek(time)
              setSelectedIds([clipId])
            }}
            onPickTransition={(id: EditorTransitionId) => {
              const transition = editorTransitionById(id)
              if (!transition) return
              const current = timelineRef.current
              const targets = resolveTransitionTargets(current)
              if (targets.length === 0) {
                push('Selecione um clipe de vídeo para aplicar a transição.', 'error')
                return
              }
              if (targets.every((target) => target.transitionOut?.id === id)) {
                let next = current
                for (const target of targets) next = setClipTransition(next, target.id, null)
                commit(next)
                push(`Transição "${transition.label}" removida.`, 'default')
                return
              }
              let next = current
              for (const target of targets) {
                next = setClipTransition(next, target.id, { id, duration: transition.defaultDuration })
              }
              commit(next)
              setSelectedIds(targets.map((target) => target.id))
              push(
                targets.length === 1
                  ? `Transição "${transition.label}" aplicada (${transition.defaultDuration}s).`
                  : `Transição "${transition.label}" aplicada em ${targets.length} clipes.`,
                'success',
              )
            }}
          />
        </aside>

        {/* Divisor Vertical Esquerdo */}
        <div
          role="separator"
          aria-orientation="vertical"
          title="Arraste para redimensionar a biblioteca"
          onPointerDown={(e) => startColumnResize('left', e)}
          className="atlas-splitter-v"
        />

        {/* Monitor de Programa Central */}
        <main
          ref={monitorRef}
          className="flex min-h-0 min-w-[260px] flex-1 flex-col bg-night"
        >
          <div className="flex h-[38px] shrink-0 items-center gap-2 border-b border-border-soft bg-topbar px-3">
            <span className="truncate text-xs font-medium text-text">Monitor de programa</span>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <button
                type="button"
                title="Alternar proporção do projeto (16:9 / 9:16 / 1:1)"
                onClick={cycleAspect}
                className="rounded-md px-2 py-0.5 text-xs tabular-nums text-muted transition-colors hover:bg-hover hover:text-text"
              >
                {timeline.aspect} · {timeline.fps} fps
              </button>

              <select
                value={previewScale}
                onChange={(e) => setPreviewScale(e.target.value as PreviewScaleOption)}
                aria-label="Escala do monitor"
                className="h-7 w-[88px] rounded-md border border-border-soft bg-input px-2 text-xs text-text outline-none focus:border-accent"
              >
                <option value="fit">Ajustar</option>
                <option value="0.75">75%</option>
                <option value="0.5">50%</option>
              </select>

              <button
                type="button"
                title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
                aria-label={isFullscreen ? 'Sair da tela cheia' : 'Abrir monitor em tela cheia'}
                onClick={() => void toggleMonitorFullscreen()}
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden bg-night p-3">
            <PreviewPlayer
              ref={previewRef}
              timeline={timeline}
              assets={assetMap}
              store={store}
              previewScale={previewScale}
              compareMode={compareMode}
              selectedMotionClip={selectedMotionClip}
              auditionMotion={auditionMotion}
              onPatchMotionProperties={patchActiveMotionProperties}
              onInsertAuditionToTimeline={
                auditionMotion
                  ? () =>
                      placeMotionModelOnTimeline({
                        templateId: auditionMotion.templateId,
                        properties: auditionMotion.properties,
                      })
                  : undefined
              }
              onCloseAudition={() => setAuditionMotion(null)}
            />
          </div>

          <div className="flex h-[44px] shrink-0 items-center justify-between gap-2 border-t border-border-soft bg-topbar px-3">
            <TimeDisplay store={store} duration={duration} fps={timeline.fps} />

            <TransportBar store={store} duration={duration} fps={timeline.fps} />

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                title="Comparar original (sem efeitos) e processado"
                aria-pressed={compareMode}
                onClick={() => setCompareMode((v) => !v)}
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors',
                  compareMode
                    ? 'bg-accent-subtle text-accent ring-1 ring-accent/40'
                    : 'text-muted hover:bg-hover hover:text-text',
                )}
              >
                <Columns2 className="h-3.5 w-3.5" />
                <span>A/B</span>
              </button>
              <button
                type="button"
                title="Salvar quadro atual em PNG"
                aria-label="Salvar quadro atual em PNG"
                onClick={() => void handleCaptureSnapshot()}
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </main>

        {/* Divisor Vertical Direito */}
        <div
          role="separator"
          aria-orientation="vertical"
          title="Arraste para redimensionar o inspetor"
          onPointerDown={(e) => startColumnResize('right', e)}
          className="atlas-splitter-v"
        />

        {/* Painel Direito (Propriedades e Publicação) */}
        <aside
          className="flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden bg-sidebar"
          style={{ width: rightWidth }}
        >
          <div
            role="tablist"
            aria-label="Painel direito do editor"
            className="flex h-[38px] shrink-0 items-center gap-1 border-b border-border-soft bg-topbar px-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'properties'}
              data-testid="editor-right-tab-properties"
              onClick={() => setRightTab('properties')}
              className={cn(
                'inline-flex h-7 flex-1 items-center justify-center rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                rightTab === 'properties'
                  ? 'bg-elevated text-text'
                  : 'text-muted hover:bg-hover/70 hover:text-text',
              )}
            >
              Propriedades
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'publication'}
              data-testid="editor-right-tab-publication"
              onClick={() => setRightTab('publication')}
              className={cn(
                'inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                rightTab === 'publication'
                  ? 'bg-elevated text-text'
                  : 'text-muted hover:bg-hover/70 hover:text-text',
              )}
            >
              <span>Publicação</span>
              {publicationSummary?.dirty ? (
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-caution" />
              ) : publicationSummary?.scheduledVideoId ? (
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-success" />
              ) : null}
            </button>
          </div>

          <div
            className={cn(
              'min-h-0 flex-1 flex-col overflow-hidden',
              rightTab === 'properties' ? 'flex' : 'hidden',
            )}
          >
            <details className="max-h-[48%] shrink-0 overflow-y-auto border-b border-border bg-sidebar p-2.5 text-xs">
              <summary className="cursor-pointer font-medium text-text">Metadados e entregas cinematográficas</summary>
              <div className="mt-3 space-y-3">
                <ArtisticMetadataFields metadata={timeline.artisticMetadata} onChange={(artisticMetadata) =>
                  commit({ ...timelineRef.current, artisticMetadata }, 'cinematic-metadata')} />
                <label className="block">
                  <span className="mb-1 block text-muted">Importar plano cinematográfico</span>
                  <input type="file" className="w-full text-xs" accept="application/json,.json" onChange={async (event) => {
                    const input = event.currentTarget
                    const file = input.files?.[0]
                    input.value = ''
                    if (!file) return
                    try {
                      if (file.size > 2_000_000) throw new Error('O arquivo de composição excede o tamanho aceito.')
                      const raw = JSON.parse(await file.text())
                      const plan = CinematicBookendPlanSchema.parse(raw?.timeline?.cinematicBookends?.plan ?? raw?.plan ?? raw)
                      const profile = project.channelId ? (await api.aiStudio.getArtistIdentity(project.channelId).catch(() => null))?.profile : null
                      const result = applyCinematicBookends(timelineRef.current, plan, { song: project.musicName,
                        artist: profile?.stageName || project.channelName, artistMetadata: profile?.artisticMetadata })
                      commit(result.timeline, 'cinematic-bookend-import')
                      push('Plano cinematográfico aplicado à timeline.', 'success')
                    } catch (error) { pushError(error, 'Falha ao importar o plano cinematográfico.') }
                  }} />
                </label>
                {timeline.cinematicBookends && <div className="flex flex-wrap gap-1.5">
                  {([
                    ['opening', 'Abertura'], ['ending', 'Encerramento'], ['credits', 'Créditos'],
                    ['youtube', 'Versão YouTube'], ['composition', 'Composição editável'],
                  ] as const).filter(([mode]) => mode !== 'youtube' || timeline.cinematicBookends?.plan.youtube).map(([mode, label]) => (
                    <button type="button" className="rounded border border-border px-2 py-1 hover:bg-hover" key={mode}
                      onClick={async () => {
                        try {
                          await flush()
                          const output = await api.editor.export({ projectId: project.id, resolution: 1080, cinematicVariant: mode })
                          if (output) push(`${label} exportada.`, 'success')
                        } catch (error) { pushError(error, 'Falha ao exportar a composição cinematográfica.') }
                      }}>{label}</button>
                  ))}
                </div>}
              </div>
            </details>
            <PropertiesPanel
              timeline={timeline}
              clip={selectedClip}
              visualClip={selectedVisualClip}
              audioClip={selectedAudioClip}
              asset={selectedClip ? (assetMap.get(selectedClip.assetId) ?? null) : null}
              selectionCount={selectedIds.length}
              selectionHasVisual={selectionHasVisual}
              selectionHasAudio={selectionHasAudio}
              onAspectChange={changeAspect}
              onClipPatch={patchSelected}
              onClipTimingChange={changeSelectedClipTiming}
              onRemoveEffect={removeEffectFromSelected}
              onSplit={split}
              onDuplicate={duplicateSelected}
              onDelete={() => removeSelected(false)}
              onApplyEffectToAll={stretchSelectedEffectToAll}
              onTextPatch={(patch) => {
                if (selectedIds.length !== 1) return
                const next = updateTextContent(timelineRef.current, selectedIds[0], patch)
                commit(next, `text-edit:${selectedIds[0]}`)
              }}
              auditionMotion={auditionMotion}
              onMotionPatch={patchActiveMotionProperties}
              onMotionReset={resetActiveMotionProperties}
              onInsertAudition={
                auditionMotion
                  ? () =>
                      placeMotionModelOnTimeline({
                        templateId: auditionMotion.templateId,
                        properties: auditionMotion.properties,
                      })
                  : undefined
              }
              onMotionSavedFeedback={(msg) => push(msg, 'success')}
              onMotionErrorFeedback={(msg) => push(msg, 'error')}
            />
          </div>

          <EditorPublicationPanel
            editorProject={{
              ...project,
              name: name.trim() || project.name,
              musicProjectId: linkedMusicProjectId,
              channelId: linkedChannel.id,
              channelName: linkedChannel.name,
            }}
            musicProjectId={linkedMusicProjectId}
            active={rightTab === 'publication'}
            lastExportPath={exportStatus.outputPath}
            lastExportAt={exportStatus.exportedAt}
            onMusicProjectLinked={(musicProject, updatedEditor) => {
              setLinkedMusicProjectId(musicProject.id)
              setLinkedChannel({
                id: updatedEditor.channelId ?? musicProject.channelId ?? null,
                name: updatedEditor.channelName ?? musicProject.channelName ?? null,
              })
            }}
            onNavigateExternal={(path) => {
              store.pause()
              void Promise.all([flush(), saveName()]).finally(() => navigate(path))
            }}
            onToast={(message, tone) => push(message, tone ?? 'default')}
            onToastError={(error, fallback) => pushError(error, fallback)}
            onSummaryChange={setPublicationSummary}
          />
        </aside>
      </div>

      {/* Divisor Horizontal da Timeline */}
      <div
        role="separator"
        aria-orientation="horizontal"
        title="Arraste para redimensionar a timeline; clique duas vezes para ampliar ou restaurar"
        onDoubleClick={toggleTimelineHeight}
        onPointerDown={startBottomResize}
        className="atlas-splitter-h"
      />

      {/* Seção Inferior: Timeline NLE */}
      <section className="flex shrink-0 flex-col overflow-hidden bg-sidebar" style={{ height: timelineHeight }}>
        <div className="flex h-[38px] shrink-0 items-center gap-1 border-b border-border-soft bg-topbar px-2">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          <span className="mr-2 text-xs font-semibold text-text">Timeline</span>

          <button type="button" title="Dividir no cursor (S)" className={tlBtn} onClick={split}>
            <Scissors className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Dividir</span>
          </button>

          <button
            type="button"
            title="Duplicar seleção (Ctrl+D)"
            className={tlBtn}
            disabled={selectedIds.length === 0}
            onClick={duplicateSelected}
          >
            <Copy className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Duplicar</span>
          </button>

          <button
            type="button"
            title="Excluir seleção (Delete) — Shift+Delete fecha espaço"
            className={tlBtn}
            disabled={selectedIds.length === 0}
            onClick={() => removeSelected(false)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Excluir</span>
          </button>

          <button
            type="button"
            title={snapping ? 'Desativar encaixe magnético' : 'Ativar encaixe magnético'}
            className={cn(
              tlBtn,
              snapping && 'bg-accent-subtle text-accent hover:bg-accent-subtle hover:text-accent',
            )}
            onClick={() => setSnapping((value) => !value)}
          >
            <Magnet className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Encaixe</span>
          </button>

          <button
            type="button"
            aria-pressed={showBeats}
            aria-label="Batidas"
            title={showBeats ? 'Ocultar batidas e seções da música' : 'Mostrar batidas e seções; com o Encaixe ligado, os cortes grudam na batida'}
            className={cn(tlBtn, showBeats && 'bg-accent-subtle text-accent hover:bg-accent-subtle hover:text-accent')}
            onClick={toggleBeats}
          >
            <AudioLines className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Batidas</span>
          </button>

          {/* Menu + Faixa */}
          <div ref={trackMenuRef} className="relative shrink-0">
            <button
              type="button"
              title="Adicionar nova faixa"
              onClick={() => setTrackMenuOpen((v) => !v)}
              className={cn(tlBtn, trackMenuOpen && 'bg-hover text-text')}
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Faixa</span>
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>

            {trackMenuOpen ? (
              <div className="fixed z-[100] w-44 rounded-[5px] border border-border-strong bg-elevated p-1 shadow-popover" style={{ left: Math.max(8, trackMenuRef.current?.getBoundingClientRect().left ?? 8), bottom: window.innerHeight - (trackMenuRef.current?.getBoundingClientRect().top ?? 0) + 4 }}>
                <button
                  type="button"
                  onClick={() => {
                    commit(addTrack(timelineRef.current, 'video').timeline)
                    setTrackMenuOpen(false)
                  }}
                  className="flex w-full items-center gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[11px] text-text hover:bg-hover"
                >
                  <Film className="h-3.5 w-3.5 text-sky-300" />
                  Faixa de vídeo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    commit(addTrack(timelineRef.current, 'audio').timeline)
                    setTrackMenuOpen(false)
                  }}
                  className="flex w-full items-center gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[11px] text-text hover:bg-hover"
                >
                  <Music2 className="h-3.5 w-3.5 text-emerald-300" />
                  Faixa de áudio
                </button>
                <button
                  type="button"
                  onClick={() => {
                    commit(ensureTextTrack(timelineRef.current).timeline)
                    setTrackMenuOpen(false)
                  }}
                  className="flex w-full items-center gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[11px] text-text hover:bg-hover"
                >
                  <Type className="h-3.5 w-3.5 text-amber-300" />
                  Faixa de texto
                </button>
                <button
                  type="button"
                  onClick={() => {
                    commit(addTrack(timelineRef.current, 'effect').timeline)
                    setTrackMenuOpen(false)
                  }}
                  className="flex w-full items-center gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[11px] text-text hover:bg-hover"
                >
                  <Sparkles className="h-3.5 w-3.5 text-caution" />
                  Faixa de efeito
                </button>
              </div>
            ) : null}
          </div>

          <span className="mx-1 h-4 w-px bg-border" />

          <button
            type="button"
            title={
              selectedIds.some((id) => {
                const clip = findClip(timeline, id)
                return Boolean(clip && assetMap.get(clip.assetId)?.kind === 'video')
              }) || selectedLibraryVideoIds.length > 0
                ? 'Alinhar o(s) vídeo(s) selecionado(s) pelo áudio com a música'
                : 'Alinhar todos os vídeos pelo áudio com a música'
            }
            className={tlBtn}
            disabled={busy}
            onClick={() => void syncSelectedToMusic()}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">
              {selectedIds.some((id) => {
                const clip = findClip(timeline, id)
                return Boolean(clip && assetMap.get(clip.assetId)?.kind === 'video')
              }) || selectedLibraryVideoIds.length > 0
                ? 'Sincronizar'
                : 'Sincronizar tudo'}
            </span>
          </button>

          <button
            type="button"
            title={
              shortRange && rangeFormat === '9:16'
                ? 'Fechar régua de seleção de Shorts (Esc)'
                : 'Abrir régua dedicada para selecionar intervalo e criar Short 9:16'
            }
            aria-pressed={Boolean(shortRange && rangeFormat === '9:16')}
            className={cn(
              tlBtn,
              shortRange &&
                rangeFormat === '9:16' &&
                'border-accent/60 bg-accent-subtle text-accent hover:bg-accent-subtle/80 hover:text-accent',
            )}
            disabled={(duration < 0.1 && !shortRange) || shortBusy || busy}
            onClick={() => toggleRangeSelectionMode('9:16')}
          >
            {manualShortBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Smartphone className="h-3.5 w-3.5" />
            )}
            <span className="hidden xl:inline">
              {manualShortBusy
                ? shortPercent != null
                  ? `Short ${shortPercent}%`
                  : 'Gerando Short...'
                : 'Fazer Shorts'}
            </span>
          </button>

          <button
            type="button"
            data-testid="editor-toggle-range-16x9"
            title={
              shortRange && rangeFormat === '16:9'
                ? 'Fechar régua de seleção de trecho 16:9 (Esc)'
                : 'Selecionar um trecho da timeline para exportar em vídeo horizontal 16:9'
            }
            aria-pressed={Boolean(shortRange && rangeFormat === '16:9')}
            className={cn(
              tlBtn,
              shortRange &&
                rangeFormat === '16:9' &&
                'border-accent/60 bg-accent-subtle text-accent hover:bg-accent-subtle/80 hover:text-accent',
            )}
            disabled={(duration < 0.1 && !shortRange) || shortBusy || busy}
            onClick={() => toggleRangeSelectionMode('16:9')}
          >
            <Monitor className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Trecho 16:9</span>
          </button>

          <button type="button" title="Gerar 2 ou 3 Shorts automáticos" className={tlBtn}
            disabled={!autoShorts.running&&autoShorts.items.length===0&&(shortBusy||busy||isExportingProject||duration<12)} onClick={()=>setAutomaticShortsOpen(true)}>
            {autoShorts.running?<Loader2 className="h-3.5 w-3.5 animate-spin"/>:<Sparkles className="h-3.5 w-3.5 text-accent"/>}<span className={autoShorts.running||shortsToReview?'':'hidden xl:inline'}>{autoShorts.running&&!autoShorts.items.length?'Dirigindo Shorts':autoShorts.running?`Shorts ${Math.min(autoShorts.items.filter((item)=>item.status!=='pending').length||1,autoShorts.items.length)} de ${autoShorts.items.length}`:shortsToReview?`Assistir Shorts (${shortsToReview})`:'Shorts automáticos'}</span>
          </button>

          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1 border-l border-border-soft pl-1">
            <button
              type="button"
              title="Diminuir zoom (-)"
              aria-label="Diminuir zoom"
              className={tlBtn}
              onClick={() => setZoom((v) => clampZoom(v / 1.25))}
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <input
              type="range"
              min={Math.log(TIMELINE_MIN_ZOOM)}
              max={Math.log(TIMELINE_MAX_ZOOM)}
              step={0.01}
              value={Math.log(zoom)}
              onChange={(event) => setZoom(clampZoom(Math.exp(Number(event.target.value))))}
              className="atlas-slider w-14 md:w-20 xl:w-24"
              aria-label="Zoom da timeline"
            />
            <button
              type="button"
              title="Aumentar zoom (+)"
              aria-label="Aumentar zoom"
              className={tlBtn}
              onClick={() => setZoom((v) => clampZoom(v * 1.25))}
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Ajustar timeline à janela (Ctrl+0)"
              className={tlBtn}
              onClick={fitZoom}
            >
              Ajustar
            </button>
            <button type="button" title={timelineExpanded ? 'Restaurar altura da timeline' : 'Ampliar timeline'} aria-label={timelineExpanded ? 'Restaurar altura da timeline' : 'Ampliar timeline'} className={tlBtn} onClick={toggleTimelineHeight}>
              {timelineExpanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          </div>
        </div>

        {shortRange ? (
          <ShortSelectionBar
            range={shortRange}
            format={rangeFormat}
            totalDuration={duration}
            fps={timeline.fps}
            store={store}
            busy={shortBusy}
            percent={shortPercent}
            exportingRange={Boolean(isExportingProject && exportJob?.isRange)}
            exportRangePercent={exportJob?.isRange ? exportJob.percent : null}
            onChangeFormat={setRangeFormat}
            onChangeRange={handleShortRangeChange}
            onReset={resetShortSelection}
            onCancel={cancelShortMode}
            onCreateShort={() => void makeShort()}
            onExportRange16x9={openExportRangeModal}
          />
        ) : null}

        <div ref={timelineBoxRef} className="min-h-0 flex-1">
          <Timeline
            timeline={timeline}
            assets={assetMap}
            store={store}
            zoom={zoom}
            onZoomChange={setZoom}
            selectedIds={selectedIds}
            onSelect={setSelectedIds}
            snapping={snapping}
            music={showBeats ? music : null}
            onCommit={commitHumanTiming}
            onInteractionConflict={() => push('A timeline mudou durante o arraste. Repita a edição na revisão atual.', 'error')}
            shortSelection={
              shortRange
                ? {
                    range: shortRange,
                    format: rangeFormat,
                    onChange: setShortRange,
                  }
                : null
            }
            onDropAsset={(assetId, trackId, time) => {
              const asset = assetMap.get(assetId)
              if (asset) insertAssets([asset], { trackId, time, newTrack: trackId === null })
            }}
            onDropFiles={(files, trackId, time) => {
              void importPaths(filesToPaths(files), 'file').then((imported) =>
                insertAssets(imported, { trackId, time, newTrack: trackId === null }),
              )
            }}
            onDropEffect={(effectId, trackId, time) => {
              placeEffectOnTimeline(effectId as EditorEffectId, trackId, time, {
                newTrack: trackId === null,
              })
            }}
            onDropText={(payload, trackId, time) => {
              placeMotionModelOnTimeline(payload, {
                trackId,
                time,
                newTrack: trackId === null,
              })
            }}
            onRemoveTransition={handleRemoveTransition}
          />
        </div>

      </section>

      <WatermarkConfigModal
        open={watermarkConfigOpen}
        aspect={timeline.aspect}
        watermarks={timeline.watermarks}
        selectedId={selectedWatermarkId}
        assetsById={assetMap}
        busy={busy}
        onClose={() => setWatermarkConfigOpen(false)}
        onSelect={setSelectedWatermarkId}
        onChange={patchWatermark}
        onPickImage={(watermarkId) => void pickWatermark(watermarkId)}
        onAdd={() => void pickWatermark(null)}
        onRemove={clearWatermark}
        folder={watermarkFolder}
        onChooseFolder={()=>void chooseWatermarkFolder()}
        onRandom={(id)=>void sortWatermark(id)}
      />

      <Modal open={askShortLanguage} title="Idioma do Short" onClose={()=>setAskShortLanguage(false)} footer={<>
        <Button variant="secondary" onClick={()=>setAskShortLanguage(false)}>Cancelar</Button>
        <Button disabled={shortLanguage.saving||!shortLanguage.value?.code} onClick={()=>{setAskShortLanguage(false);void makeShort()}}>Fazer Short</Button>
      </>}><SongLanguageField {...shortLanguage}/></Modal>
      <AutomaticShortsModal open={automaticShortsOpen} projectId={project.id} timeline={timeline} percent={shortPercent}
        onClose={()=>setAutomaticShortsOpen(false)}
        onBegin={async()=>{store.pause();store.clearPlayRange();setShortPercent(0);await flushForExport()}}/>


      <ExportModal
        open={exportOpen}
        projectId={project.id}
        projectName={name.trim() || project.name}
        aspect={timeline.aspect}
        duration={duration}
        fps={timeline.fps}
        videoClipCount={timelineVideoClipCount}
        timeline={timeline}
        selectedVideoClipIds={selectedVideoClipIds}
        selectedRange={shortRange}
        defaultScope={exportModalDefaultScope}
        rangeAspect="16:9"
        lastExportPath={exportStatus.outputPath}
        lastExportAt={exportStatus.exportedAt}
        onBeforeExport={flushForExport}
        onClose={() => setExportOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(assetToRemove)}
        title="Remover mídia do projeto?"
        message="Os clipes desta mídia também saem da timeline. O arquivo original continua no disco."
        confirmLabel="Remover"
        tone="danger"
        onConfirm={() => void confirmRemoveAsset()}
        onClose={() => setAssetToRemove(null)}
      />
    </div>
  )
}

export function EditorPage() {
  const { id = '' } = useParams<{ id: string }>()
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push } = useToast()
  const [data, setData] = useState<{ project: EditorProject; assets: EditorAsset[] } | null>(null)

  useEffect(() => {
    let cancelled = false
    setData(null)
    void api.editor
      .get(id)
      .then((result) => {
        if (cancelled) return
        if (!result) {
          push('Projeto de edição não encontrado.', 'error')
          navigate('/editor', { replace: true })
          return
        }
        setData(result)
      })
      .catch((error) => {
        if (cancelled) return
        console.error('[atlas] falha ao abrir o projeto de edição', error)
        navigate('/editor', { replace: true })
      })
    return () => {
      cancelled = true
    }
  }, [api, id, navigate, push])

  if (!data) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted">
        <Loader2 className="h-4 w-4 animate-spin" />
        Abrindo o editor...
      </div>
    )
  }

  return <EditorWorkspace key={data.project.id} project={data.project} initialAssets={data.assets} />
}
