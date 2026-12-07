import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { Channel } from '@shared/types'
import {
  AlertTriangle,
  ArrowLeft,
  Captions,
  Clock3,
  Download,
  FolderOpen,
  Guitar,
  Headphones,
  Info,
  Loader2,
  Mic2,
  Pause,
  Play,
  Plus,
  Redo2,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  UserRound,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { MUSIC_LIPSYNC_PATH } from '@shared/workspaceCapabilities'
import {
  MUSIC_CAPTION_LANGUAGES,
  MUSIC_CAPTION_MODELS,
  parseMusicCaptionLanguage,
  parseMusicCaptionModel,
  type AutoCutPreset,
  type MusicAnalysis,
  type MusicCaptionLanguage,
  type MusicCaptionModel,
  type MusicSegment,
  type MusicTrack,
} from '@shared/musicAnalysis'
import {
  analyzeMusic,
  autoCutMusic,
  clipAnalysisToAudible,
  computePeaks,
  formatTimecode,
  mixToMono,
  sliceSamplesToDuration,
} from '@shared/musicAnalysis'
import {
  addManualSelection,
  fitCutsToExactDuration,
  removeCut as removeCutFromList,
  nextSelectedAfterRemove,
  renameCut,
  sanitizeExportName,
  getCutMarkers,
  splitAtPlayhead,
  updateCutBounds,
  moveMarker,
} from '@shared/audio/audioCutService'
import type { CutMarker } from '@shared/audio/audioCutService'
import {
  candidateEdgeTrims,
  candidateSplits,
  candidateWindows,
  summarizeMusicAnalysis,
} from '@shared/audio/audioAnalysisService'
import {
  adviseCutsLocally,
  buildMusicAdviseRequest,
} from '@shared/audio/audioCutAdvisor'
import { buildMusicAiCutRequest, planMusicCutsByTime } from '@shared/audio/aiCutPlan'
import { normalizeVocalCutBounds } from '@shared/audio/vocalAutoCut'
import { createEditorHistory } from '@shared/audio/history'
import { isTypingTarget, nextPlaybackTime, seekStep } from '@shared/audio/playback'
import { parseTimecodeInput } from '@shared/audio/time'
import type { AudioExportFormat, Mp3Bitrate } from '@shared/audio/audioExport'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { Button } from '../components/Button'
import { Card } from '../components/Card'
import { Input } from '../components/Input'
import { Select } from '../components/Select'
import { Waveform } from '../components/Waveform'
import { ConfirmDialog } from '../components/Modal'
import { getAtlasApi } from '../lib/api'
import { decodeWavPcm } from '../lib/decodeWav'
import { useToast } from '../components/Toast'
import { cn } from '../lib/utils'
import { environmentBreadcrumb } from '../lib/environments'
import { mergeTrackCaptions } from '@shared/musicCaptionGeneration'
import { useMusicCaptionGeneration } from '../hooks/useMusicCaptionGeneration'
import {
  SUBTYPE_LABELS_PT,
  defaultMusicAnalysisConfig,
  secToSample,
  type MusicAnalysisConfig,
  type MusicEnvironmentDiagnostics,
  type MusicIntelligenceProgressEvent,
  type MusicIntelligenceReport,
  type MusicSegmentSubtype,
  type MusicSegmentType,
} from '@shared/musicIntelligence/types'
import { MusicIntelligencePanel } from '../components/music/MusicIntelligencePanel'
import { MusicalStudyModal } from '../components/music/MusicalStudyModal'
import { SegmentInspectorBar } from '../components/music/SegmentInspectorBar'

function TimeField({
  label,
  value,
  onCommit,
}: {
  label: string
  value: number
  onCommit: (next: number) => void
}) {
  const [text, setText] = useState(formatTimecode(value))
  useEffect(() => {
    setText(formatTimecode(value))
  }, [value])
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-xs font-medium text-muted">{label}</span>
      <input
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        onBlur={() => {
          const parsed = parseTimecodeInput(text)
          if (parsed == null) {
            setText(formatTimecode(value))
            return
          }
          onCommit(parsed)
        }}
        className="h-9 w-full min-w-0 rounded-lg border border-border-soft bg-input px-2.5 font-mono text-xs tabular-nums text-text transition-colors hover:border-border focus:border-accent/70 focus:outline-none"
      />
    </label>
  )
}

type SideTab = 'auto' | 'captions' | 'export'

type AutoMode = 'ia' | 'tempo'

const AUTO_CUT_PRESETS: Array<{ label: string; min: number; max: number }> = [
  { label: '15–25 s', min: 15, max: 25 },
  { label: '20–40 s', min: 20, max: 40 },
  { label: '30–60 s', min: 30, max: 60 },
]

type AiCutSummary = {
  usedAi: boolean
  message: string
  notes: string
  error: string
  total: number
  band: number
  noLyrics: boolean
}

function ToolbarGroup({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex h-10 items-center gap-0.5 rounded-xl border border-border-soft bg-elevated px-1 text-muted',
        className,
      )}
    >
      {children}
    </div>
  )
}

function IconButton({
  icon,
  label,
  onClick,
  disabled,
  danger,
  title,
}: {
  icon: ReactNode
  label: string
  onClick: () => void
  disabled?: boolean
  danger?: boolean
  title?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
      className={cn(
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        danger ? 'hover:bg-danger/10 hover:text-danger' : 'hover:bg-hover hover:text-text',
      )}
    >
      {icon}
    </button>
  )
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-md border border-border bg-elevated px-1.5 py-0.5 font-mono text-xs text-muted">
      {children}
    </kbd>
  )
}



function asBytes(value: Uint8Array | ArrayBuffer | number[]): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return Uint8Array.from(value)
}

type HistorySnapshot = {
  cuts: MusicSegment[]
  cutMode: MusicTrack['cutMode']
  selectedId: string | null
  appliedPreset: AutoCutPreset | null
}

export function MusicEditorPage() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push, pushError } = useToast()
  const [channels, setChannels] = useState<Channel[]>([])
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const samplesRef = useRef<Float32Array | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const playbackModeRef = useRef<'full' | 'region'>('full')
  const playAuthorizedRef = useRef(false)
  const historyRef = useRef(createEditorHistory<HistorySnapshot>())
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [track, setTrack] = useState<MusicTrack | null>(null)
  const [analysis, setAnalysis] = useState<MusicAnalysis | null>(null)
  const [peaks, setPeaks] = useState<number[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [playhead, setPlayhead] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [loop, setLoop] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [exportFormat, setExportFormat] = useState<AudioExportFormat>('mp3')
  const [bitrate, setBitrate] = useState<Mp3Bitrate>(320)
  const [exportFolder, setExportFolder] = useState('')
  const [iaProgress, setIaProgress] = useState<string | null>(null)
  const [iaError, setIaError] = useState<string | null>(null)
  const [codexNotice, setCodexNotice] = useState<string | null>(null)
  const [pendingPreset, setPendingPreset] = useState<AutoCutPreset | null>(null)
  const [pendingAutoMode, setPendingAutoMode] = useState<AutoMode | null>(null)
  const [pendingIntelForce, setPendingIntelForce] = useState<boolean>(false)
  const [autoMode, setAutoMode] = useState<AutoMode | null>(null)
  const [autoCutMinSec, setAutoCutMinSec] = useState(15)
  const [autoCutMaxSec, setAutoCutMaxSec] = useState(25)
  const [agyReady, setAgyReady] = useState<boolean | null>(null)
  const [aiSummary, setAiSummary] = useState<AiCutSummary | null>(null)
  const [intelConfig, setIntelConfig] = useState<MusicAnalysisConfig>(() => defaultMusicAnalysisConfig())
  const [intelReport, setIntelReport] = useState<MusicIntelligenceReport | null>(null)
  const [intelHistoryCount, setIntelHistoryCount] = useState(0)
  const [intelBusy, setIntelBusy] = useState(false)
  const [intelProgress, setIntelProgress] = useState<MusicIntelligenceProgressEvent | null>(null)
  const [studyModalOpen, setStudyModalOpen] = useState(false)
  const [reviewFilterActive, setReviewFilterActive] = useState(false)
  const [envDiagnostics, setEnvDiagnostics] = useState<MusicEnvironmentDiagnostics | null>(null)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [splitFlash, setSplitFlash] = useState(false)
  const [sideTab, setSideTab] = useState<SideTab>('auto')
  const captionGeneration = useMusicCaptionGeneration()
  const captionGenerationRef = useRef(captionGeneration)
  captionGenerationRef.current = captionGeneration
  const activeCaptionJob = id ? captionGeneration.jobFor(id) : null
  const captionBusy = Boolean(id && captionGeneration.isGenerating(id))
  const latestCaptionResult = id ? captionGeneration.latestResultFor(id) : null
  const appliedCaptionSeqRef = useRef(0)
  const [captionLanguage, setCaptionLanguage] = useState<MusicCaptionLanguage>('pt')
  const [captionModel, setCaptionModel] = useState<MusicCaptionModel>('medium')
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const selected = useMemo(
    () => track?.cuts.find((cut) => cut.id === selectedId) ?? null,
    [track, selectedId],
  )
  const nextCutSeconds = useMemo(() => {
    if (!track || track.duration <= 0) return 0
    const markers = getCutMarkers(track.cuts, track.duration)
    const origin = markers.reduce((last, marker) => (marker.time <= playhead + 0.001 ? marker.time : last), 0)
    return Math.max(0, playhead - origin)
  }, [playhead, track])

  function refreshHistoryFlags() {
    setCanUndo(historyRef.current.canUndo())
    setCanRedo(historyRef.current.canRedo())
  }

  function snapshotFrom(current: MusicTrack, nextSelected = selectedId): HistorySnapshot {
    return {
      cuts: current.cuts,
      cutMode: current.cutMode,
      selectedId: nextSelected,
      appliedPreset: current.appliedPreset ?? null,
    }
  }

  useEffect(() => {
    if (!id) return
    let cancelled = false
    const baselineCaptionSeq = captionGenerationRef.current.latestResultFor(id)?.seq ?? 0
    void (async () => {
      setLoading(true)
      try {
        const current = await api.music.get(id)
        if (!current) throw new Error('Música não encontrada')
        const preview = asBytes(await api.music.preview(id))
        const { samples, sampleRate } = decodeWavPcm(preview)
        const mono = mixToMono({
          numberOfChannels: 1,
          length: samples.length,
          getChannelData: () => samples,
        })
        const nextAnalysis = clipAnalysisToAudible(analyzeMusic(mono, sampleRate))
        const audibleMono = sliceSamplesToDuration(mono, sampleRate, nextAnalysis.duration)
        let nextTrack = {
          ...current,
          duration: nextAnalysis.duration,
          cuts: fitCutsToExactDuration(current.cuts, nextAnalysis.duration),
        }
        const lastCutEnd = nextTrack.cuts.reduce((max, cut) => Math.max(max, cut.end), 0)
        if (
          current.cuts.length > 0 &&
          lastCutEnd > 0 &&
          nextTrack.duration - lastCutEnd > 0.25
        ) {
          nextTrack = { ...nextTrack, duration: lastCutEnd }
        }
        const editorialAnalysis =
          nextTrack.duration < nextAnalysis.duration - 0.05
            ? clipAnalysisToAudible(nextAnalysis, nextTrack.duration)
            : nextAnalysis
        const editorialSamples = sliceSamplesToDuration(audibleMono, sampleRate, nextTrack.duration)
        const durationChanged = Math.abs((current.duration || 0) - nextTrack.duration) > 0.05
        if (durationChanged) {
          await api.music.update(id, { duration: nextTrack.duration, cuts: nextTrack.cuts })
        }
        if (cancelled) return
        let nextUrl: string | null = null
        try {
          if (typeof api.music.previewUrl === 'function') {
            nextUrl = await api.music.previewUrl(id)
          }
        } catch {
          nextUrl = null
        }
        if (!nextUrl) {
          const copy = new Uint8Array(preview.byteLength)
          copy.set(preview)
          nextUrl = URL.createObjectURL(new Blob([copy], { type: 'audio/wav' }))
          if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
          objectUrlRef.current = nextUrl
        }
        if (cancelled) {
          if (objectUrlRef.current) {
            URL.revokeObjectURL(objectUrlRef.current)
            objectUrlRef.current = null
          }
          return
        }
        setPreviewUrl(nextUrl)
        samplesRef.current = editorialSamples
        historyRef.current.clear()
        appliedCaptionSeqRef.current = baselineCaptionSeq
        const runningJob = captionGenerationRef.current.jobFor(id)
        setTrack(nextTrack)
        setCaptionLanguage(runningJob ? runningJob.language : parseMusicCaptionLanguage(nextTrack.captionsLanguage))
        if (runningJob) setCaptionModel(runningJob.model)
        setAnalysis(editorialAnalysis)
        setPeaks(computePeaks(editorialSamples, 1200))
        setSelectedId(nextTrack.selectedId ?? nextTrack.cuts[0]?.id ?? null)
        refreshHistoryFlags()
        const settings = await api.settings.get().catch(() => null)
        if (!cancelled && settings) setExportFolder(settings.musicExportFolder || '')
        void api.antigravity
          .status()
          .then((status) => {
            if (cancelled || status.authState === 'initializing') return
            setAgyReady(Boolean(status.authenticated && status.runtimePath))
          })
          .catch(() => {
            if (!cancelled) setAgyReady(false)
          })
        void Promise.all([
          api.music.getIntelligenceReport(id).catch(() => null),
          api.music.getIntelligenceHistory(id).catch(() => []),
        ]).then(([savedReport, savedHistory]) => {
          if (cancelled) return
          setIntelReport(savedReport)
          setIntelHistoryCount(savedHistory.length)
          if (savedReport?.configuration) {
            setIntelConfig(savedReport.configuration)
          }
          setReviewFilterActive(false)
        })
      } catch (error) {
        if (!cancelled) {
          pushError(error, 'Não foi possível abrir a música')
          navigate('/musica/faixas')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
      if (persistTimer.current) {
        clearTimeout(persistTimer.current)
        persistTimer.current = null
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      setPreviewUrl(null)
    }
  }, [api, id, navigate, push, pushError])

  const trackId = track?.id ?? null

  useEffect(() => {
    return api.antigravity.onAuthStateChanged((status) => {
      if (status.authState === 'initializing') return
      setAgyReady(Boolean(status.authenticated && status.runtimePath))
    })
  }, [api])

  useEffect(() => {
    if (!id) return
    return api.music.onIntelligenceProgress((event) => {
      if (event.trackId !== id) return
      setIntelProgress(event)
    })
  }, [api, id])

  useEffect(() => {
    void api.channels
      .list({ channelType: 'music' })
      .then((list) =>
        setChannels(
          list
            .filter((channel) => channel.active !== false)
            .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })),
        ),
      )
      .catch(() => undefined)
  }, [api])

  useEffect(() => {
    if (!activeCaptionJob) return
    setCaptionLanguage(activeCaptionJob.language)
    setCaptionModel(activeCaptionJob.model)
  }, [activeCaptionJob])

  useEffect(() => {
    if (!latestCaptionResult || latestCaptionResult.seq <= appliedCaptionSeqRef.current) return
    if (!latestCaptionResult.track) return
    appliedCaptionSeqRef.current = latestCaptionResult.seq
    const incoming = latestCaptionResult.track
    setTrack((current) => (current ? mergeTrackCaptions(current, incoming) : incoming))
  }, [latestCaptionResult])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    if (previewUrl && !audio.getAttribute('src')) audio.src = previewUrl
    const onPlay = () => {
      if (!playAuthorizedRef.current) {
        audio.pause()
        setPlaying(false)
        return
      }
      setPlaying(true)
    }
    const onPause = () => setPlaying(false)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    return () => {
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
    }
  }, [previewUrl, trackId])

  useEffect(() => {
    const audio = audioRef.current
    if (audio) audio.volume = muted ? 0 : volume
  }, [volume, muted, trackId])

  useEffect(() => {
    let raf = 0
    let lastUiUpdate = 0
    const tick = (now: number) => {
      const audio = audioRef.current
      if (audio) {
        const limit = track?.duration ?? audio.duration ?? 0
        const time = Math.min(audio.currentTime, limit)
        if (audio.currentTime > limit) audio.currentTime = limit
        if (now - lastUiUpdate >= 50) {
          lastUiUpdate = now
          setPlayhead(time)
        }
        const region = playbackModeRef.current === 'region' ? selected : null
        const next = nextPlaybackTime({
          currentTime: time,
          duration: limit,
          mode: playbackModeRef.current,
          loop,
          region: region ? { start: region.start, end: region.end } : null,
        })
        if (next.looped) {
          audio.currentTime = next.currentTime
          lastUiUpdate = now
          setPlayhead(next.currentTime)
        }
        if (!next.playing && !audio.paused) {
          audio.pause()
          setPlayhead(time)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    if (playing) raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, loop, selected, track?.duration])

  const activeTrackIdRef = useRef<string | null>(null)
  activeTrackIdRef.current = track?.id ?? null
  const trackRef = useRef<MusicTrack | null>(track)
  trackRef.current = track
  const persistSeqRef = useRef(0)

  async function persist(patch: Partial<MusicTrack>) {
    const currentId = activeTrackIdRef.current
    if (!currentId) return
    const seq = ++persistSeqRef.current
    const updated = await api.music.update(currentId, patch)
    if (updated && activeTrackIdRef.current === currentId && seq === persistSeqRef.current) {
      setTrack(updated)
    }
  }

  function queuePersist(patch: Partial<MusicTrack>) {
    if (persistTimer.current) clearTimeout(persistTimer.current)
    persistSeqRef.current += 1
    persistTimer.current = setTimeout(() => {
      persistTimer.current = null
      void persist(patch).catch((error) => pushError(error, 'Não foi possível salvar os cortes'))
    }, 180)
  }

  function applyLocal(next: HistorySnapshot, recordHistory: boolean, baseTrack: MusicTrack | null = track) {
    if (!baseTrack) return
    if (recordHistory) historyRef.current.push(snapshotFrom(baseTrack))
    const updated = {
      ...baseTrack,
      cuts: next.cuts,
      cutMode: next.cutMode,
      selectedId: next.selectedId,
      appliedPreset: next.appliedPreset,
    }
    setTrack(updated)
    setSelectedId(next.selectedId)
    queuePersist({
      cuts: next.cuts,
      cutMode: next.cutMode,
      selectedId: next.selectedId,
      appliedPreset: next.appliedPreset,
    })
    refreshHistoryFlags()
  }

  function seekTo(time: number) {
    const audio = audioRef.current
    const limit = track?.duration ?? audio?.duration ?? 0
    const next = Math.max(0, Math.min(time, limit))
    if (audio) audio.currentTime = next
    setPlayhead(next)
  }

  function stopAudio() {
    playAuthorizedRef.current = false
    const audio = audioRef.current
    if (audio && !audio.paused) audio.pause()
    setPlaying(false)
  }

  function scrubTo(time: number) {
    stopAudio()
    seekTo(time)
  }

  async function playAudio() {
    const audio = audioRef.current
    if (!audio) return
    if (previewUrl && !audio.getAttribute('src')) {
      audio.src = previewUrl
    }
    playAuthorizedRef.current = true
    setPlaying(true)
    try {
      await audio.play()
      if (!playAuthorizedRef.current) {
        audio.pause()
        setPlaying(false)
      }
    } catch (error) {
      playAuthorizedRef.current = false
      setPlaying(false)
      if (error instanceof DOMException && error.name === 'AbortError') return
      pushError(error, 'Não foi possível reproduzir o áudio')
    }
  }

  function togglePlayPause() {
    const audio = audioRef.current
    if (!audio) return
    const isPlaying = !audio.paused || playing
    if (isPlaying) {
      stopAudio()
      return
    }
    playbackModeRef.current = 'full'
    void playAudio()
  }

  function playSelectedRegion(cut = selected) {
    const audio = audioRef.current
    if (!audio || !cut) return
    playbackModeRef.current = 'region'
    setSelectedId(cut.id)
    audio.currentTime = cut.start
    void playAudio()
  }

  function cutAtPlayhead() {
    if (!track) return
    const audio = audioRef.current
    const limit = track.duration
    const time =
      audio && Number.isFinite(audio.currentTime) ? Math.min(Math.max(audio.currentTime, 0), limit) : playhead
    const cuts = splitAtPlayhead(track.cuts, time, limit)
    const right = cuts.find((cut) => Math.abs(cut.start - time) <= 0.2)
    applyLocal(
      {
        cuts,
        cutMode: 'manual',
        selectedId: right?.id ?? selectedId,
        appliedPreset: track.appliedPreset ?? null,
      },
      true,
    )
    setSplitFlash(true)
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setSplitFlash(false), 260)
  }

  async function generateCaptions() {
    if (!track || captionBusy) return
    await captionGeneration.generateCaptions({
      trackId: track.id,
      trackName: track.name,
      language: captionLanguage,
      model: captionModel,
    })
  }

  async function saveCaptionsFile() {
    if (!track) return
    setBusy(true)
    try {
      const saved = await api.music.exportSrt(track.id)
      if (saved) push('Legenda salva.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível salvar a legenda')
    } finally {
      setBusy(false)
    }
  }

  async function importCaptionsFile() {
    if (!track || captionBusy) return
    setBusy(true)
    try {
      const updated = await api.music.importSrt(track.id)
      if (!updated) return
      setTrack((current) =>
        current
          ? {
              ...current,
              captions: updated.captions ?? [],
              captionsLanguage: updated.captionsLanguage ?? current.captionsLanguage,
            }
          : updated,
      )
      push(
        updated.captions.length
          ? `Legenda importada · ${updated.captions.length} trechos.`
          : 'Nenhuma legenda encontrada no SRT.',
        'success',
      )
    } catch (error) {
      pushError(error, 'Não foi possível importar o SRT')
    } finally {
      setBusy(false)
    }
  }

  function addManualCut() {
    if (!track) return
    const next = addManualSelection(track.cuts, playhead, track.duration)
    applyLocal(
      {
        cuts: next.cuts,
        cutMode: 'manual',
        selectedId: next.selectedId,
        appliedPreset: track.appliedPreset ?? null,
      },
      true,
    )
  }

  function deleteSelectedCut(cutId = selectedId) {
    if (!track || !cutId) return
    if (!track.cuts.some((cut) => cut.id === cutId)) return
    applyLocal(
      {
        cuts: removeCutFromList(track.cuts, cutId),
        cutMode: 'manual',
        selectedId: nextSelectedAfterRemove(track.cuts, cutId),
        appliedPreset: track.appliedPreset ?? null,
      },
      true,
    )
  }

  function changeCut(cutId: string, start: number, end: number, recordHistory = false) {
    if (!track) return
    applyLocal(
      {
        cuts: updateCutBounds(track.cuts, cutId, start, end, track.duration),
        cutMode: 'manual',
        selectedId: cutId,
        appliedPreset: track.appliedPreset ?? null,
      },
      recordHistory,
    )
  }

  function commitMarker(marker: CutMarker, time: number, recordHistory = false) {
    if (!track) return
    applyLocal(
      {
        cuts: moveMarker(track.cuts, marker, time, track.duration),
        cutMode: 'manual',
        selectedId: marker.rightId ?? marker.leftId,
        appliedPreset: track.appliedPreset ?? null,
      },
      recordHistory,
    )
  }

  function undo() {
    if (!track) return
    const previous = historyRef.current.undo(snapshotFrom(track))
    if (!previous) return
    setTrack({ ...track, ...previous })
    setSelectedId(previous.selectedId)
    queuePersist(previous)
    refreshHistoryFlags()
  }

  function redo() {
    if (!track) return
    const next = historyRef.current.redo(snapshotFrom(track))
    if (!next) return
    setTrack({ ...track, ...next })
    setSelectedId(next.selectedId)
    queuePersist(next)
    refreshHistoryFlags()
  }

  async function applyPreset(preset: AutoCutPreset) {
    if (!track || !analysis) return
    setIaError(null)
    setBusy(true)
    try {
      setIaProgress('Analisando áudio...')
      const { enriched, summary } = summarizeMusicAnalysis(analysis, samplesRef.current)
      setIaProgress('Detectando transições...')
      const candidates =
        preset === 'gancho15' || preset === 'gancho30'
          ? candidateWindows(analysis, enriched, preset === 'gancho15' ? 15 : 30)
          : preset === 'silencio'
            ? candidateEdgeTrims(analysis)
            : candidateSplits(analysis, enriched, preset === 'estrutura' ? 'estrutura' : 'completo')
      const request = buildMusicAdviseRequest(summary, candidates, preset)
      setIaProgress('Codex avaliando cortes...')
      let result
      try {
        result = await api.music.adviseCuts(request)
      } catch {
        result = adviseCutsLocally(request)
        result = {
          ...result,
          error: 'Não foi possível analisar a faixa com o Codex.',
          message: 'Não foi possível analisar a faixa com o Codex. Usando análise local.',
        }
      }
      setIaProgress('Aplicando sugestões...')
      const rawCuts = result.cuts.length > 0 ? result.cuts : autoCutMusic(analysis, preset)
      const cuts = fitCutsToExactDuration(rawCuts, analysis.duration)
      applyLocal(
        {
          cuts,
          cutMode: 'automatico',
          selectedId: cuts[0]?.id ?? null,
          appliedPreset: preset,
        },
        true,
      )
      if (!result.usedCodex) {
        setCodexNotice(result.message || 'Codex não está conectado. Usando análise local.')
      } else {
        setCodexNotice(result.message || null)
      }
      if (result.error) setIaError(result.error)
      else push(result.usedCodex ? 'Cortes da IA aplicados.' : 'Cortes automáticos atualizados.', 'success')
    } finally {
      setBusy(false)
      setIaProgress(null)
    }
  }

  async function requestPreset(preset: AutoCutPreset) {
    if (!track) return
    if (track.cuts.length > 0) {
      setPendingPreset(preset)
      return
    }
    await applyPreset(preset)
  }

  function updateIntelConfig(patch: Partial<MusicAnalysisConfig>) {
    setIntelConfig((prev) => ({
      ...prev,
      ...patch,
      maxDurationMs: 30_000,
      validateSegments: true,
    }))
  }

  async function runIntelligentAnalysis(opts?: { optimizeOnly?: boolean; forceRefresh?: boolean }) {
    if (!track || intelBusy) return
    const startedTrackId = track.id
    const prevSnapshot = snapshotFrom(track)
    setIaError(null)
    setIntelBusy(true)
    setIntelProgress(null)
    try {
      const report = await api.music.analyzeIntelligence({
        trackId: track.id,
        config: intelConfig,
        optimizeOnly: opts?.optimizeOnly ?? false,
        forceRefreshInterpretation: opts?.forceRefresh ?? false,
        applyToTimeline: true,
      })
      if (activeTrackIdRef.current !== startedTrackId) return
      const [updatedTrack, history] = await Promise.all([
        api.music.get(track.id),
        api.music.getIntelligenceHistory(track.id).catch(() => []),
      ])
      if (activeTrackIdRef.current !== startedTrackId) return
      setIntelReport(report)
      setIntelHistoryCount(history.length)
      if (updatedTrack) {
        historyRef.current.push(prevSnapshot)
        setTrack(updatedTrack)
        setSelectedId(updatedTrack.selectedId ?? updatedTrack.cuts[0]?.id ?? null)
        refreshHistoryFlags()
      }
      if (report.usedAntigravity) {
        push(
          `Estudo Antigravity concluído · ${report.segments.length} cortes validados (≤ 30 s).`,
          'success',
        )
      } else {
        push(
          `Análise acústica local concluída · ${report.segments.length} cortes validados (≤ 30 s).`,
          'default',
        )
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (msg.toLowerCase().includes('cancelad')) {
        push('Análise musical cancelada.', 'default')
      } else {
        pushError(error, 'Falha no motor de inteligência musical')
      }
    } finally {
      setIntelBusy(false)
      setIntelProgress(null)
    }
  }

  async function cancelIntelligentAnalysis() {
    if (!track) return
    try {
      await api.music.cancelIntelligence(track.id)
    } catch {
      /* ignore */
    }
  }

  async function restorePreviousIntelligence() {
    if (!track || intelBusy) return
    const prevSnapshot = snapshotFrom(track)
    setIntelBusy(true)
    try {
      const restored = await api.music.restoreIntelligenceReport(track.id)
      if (!restored) {
        push('Nenhuma segmentação anterior disponível.', 'default')
        return
      }
      const [updatedTrack, history] = await Promise.all([
        api.music.get(track.id),
        api.music.getIntelligenceHistory(track.id).catch(() => []),
      ])
      setIntelReport(restored)
      setIntelHistoryCount(history.length)
      if (updatedTrack) {
        historyRef.current.push(prevSnapshot)
        setTrack(updatedTrack)
        setSelectedId(updatedTrack.selectedId ?? updatedTrack.cuts[0]?.id ?? null)
        refreshHistoryFlags()
      }
      push('Segmentação anterior restaurada.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível restaurar a segmentação anterior')
    } finally {
      setIntelBusy(false)
    }
  }

  async function mutateIntelligence(
    action:
      | {
          kind: 'update_classification'
          segmentId: string
          type: MusicSegmentType
          subtype: MusicSegmentSubtype
          label?: string
          markReviewed?: boolean
        }
      | { kind: 'restore_auto_classification'; segmentId: string }
      | { kind: 'merge_next'; segmentIndex: number }
      | { kind: 'split'; segmentId: string; splitSample: number }
      | { kind: 'reanalyze_segment'; segmentId: string }
      | { kind: 'apply_to_timeline' },
    successMessage?: string,
  ) {
    if (!track || intelBusy) return
    const prevSnapshot = snapshotFrom(track)
    setIntelBusy(true)
    try {
      const updatedReport = await api.music.mutateIntelligenceReport({
        trackId: track.id,
        action,
      })
      const updatedTrack = await api.music.get(track.id)
      setIntelReport(updatedReport)
      if (updatedTrack) {
        historyRef.current.push(prevSnapshot)
        setTrack(updatedTrack)
        if (!updatedTrack.cuts.some((c) => c.id === selectedId)) {
          setSelectedId(updatedTrack.cuts[0]?.id ?? null)
        }
        refreshHistoryFlags()
      }
      if (successMessage) push(successMessage, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível atualizar o segmento')
    } finally {
      setIntelBusy(false)
    }
  }

  function refreshDiagnostics() {
    void api.music
      .environmentDiagnostics(true)
      .then((diag) => setEnvDiagnostics(diag))
      .catch(() => undefined)
  }

  function requestIntelAnalysis(forceRefresh = false) {
    if (!track) return
    if (track.cuts.length > 0) {
      setPendingIntelForce(forceRefresh)
      setPendingAutoMode('ia')
      return
    }
    void runIntelligentAnalysis({ forceRefresh })
  }

  function applyTimeAutoCut() {
    if (!track || !analysis) return
    setIaError(null)
    setAiSummary(null)
    setBusy(true)
    try {
      setIaProgress('Detectando frases e trechos da banda...')
      const bounds = normalizeVocalCutBounds(autoCutMinSec, autoCutMaxSec)
      setAutoCutMinSec(bounds.minSec)
      setAutoCutMaxSec(bounds.maxSec)
      const request = buildMusicAiCutRequest({
        trackName: track.name,
        analysis,
        captions: track.captions ?? [],
        samples: samplesRef.current,
      })
      const cuts = fitCutsToExactDuration(
        planMusicCutsByTime(request, bounds.minSec, bounds.maxSec),
        analysis.duration,
      )
      if (cuts.length === 0) {
        setIaError('Não foi possível criar cortes com esses tempos. Ajuste o mínimo e o máximo.')
        return
      }
      applyLocal(
        {
          cuts,
          cutMode: 'automatico',
          selectedId: cuts[0]?.id ?? null,
          appliedPreset: null,
        },
        true,
      )
      const band = cuts.filter((cut) => cut.kind === 'banda').length
      setAiSummary({
        usedAi: false,
        message: `Corte por tempo entre ${bounds.minSec} e ${bounds.maxSec} s, com frases inteiras e a banda em cortes próprios.`,
        notes: '',
        error: '',
        total: cuts.length,
        band,
        noLyrics: request.lyricsSource !== 'legenda',
      })
      push(`Corte por tempo · ${cuts.length} trechos.`, 'success')
    } catch (error) {
      pushError(error, 'Falha no corte automático')
    } finally {
      setBusy(false)
      setIaProgress(null)
    }
  }

  function requestTimeAutoCut() {
    if (!track || !analysis) return
    if (track.cuts.length > 0) {
      setPendingAutoMode('tempo')
      return
    }
    applyTimeAutoCut()
  }

  async function exportOne(cut: MusicSegment) {
    if (!track) return
    setBusy(true)
    try {
      const base = sanitizeExportName(cut.label, cut.label || 'corte')
      const saved = await api.music.export({
        id: track.id,
        start: cut.start,
        end: cut.end,
        filename: `${base}.${exportFormat}`,
        format: exportFormat,
        bitrate,
        directory: exportFolder || undefined,
      })
      if (saved) {
        setExportFolder(saved.replace(/[/\\][^/\\]+$/, ''))
        push('Corte exportado.', 'success')
      }
    } catch (error) {
      pushError(error, 'Falha ao exportar o corte')
    } finally {
      setBusy(false)
    }
  }

  async function exportAll() {
    if (!track) return
    setBusy(true)
    try {
      const saved = await api.music.exportAll({
        id: track.id,
        format: exportFormat,
        bitrate,
        directory: exportFolder || undefined,
        cuts: track.cuts.map((cut) => ({ start: cut.start, end: cut.end, label: cut.label })),
      })
      if (saved?.length) {
        push(`${saved.length} cortes exportados.`, 'success')
        const folder = saved[0].replace(/[/\\][^/\\]+$/, '')
        if (folder) setExportFolder(folder)
      }
    } catch (error) {
      pushError(error, 'Falha ao exportar os cortes')
    } finally {
      setBusy(false)
    }
  }

  async function chooseFolder() {
    const folder = await api.music.chooseExportFolder()
    if (folder) setExportFolder(folder)
  }

  async function sendCutsToLipSync(cuts?: MusicSegment[]) {
    if (!track) return
    const selectedCuts = cuts?.length ? cuts : track.cuts
    if (selectedCuts.length === 0) {
      push('Faça pelo menos um corte antes de enviar ao LipSync.', 'error')
      return
    }
    if (!track.projectId) {
      push('Vincule esta faixa a um projeto de música antes de enviar ao LipSync.', 'error')
      return
    }
    setBusy(true)
    try {
      const result = await api.music.exportCutsToLipSync({
        trackId: track.id,
        format: exportFormat,
        bitrate,
        cuts: selectedCuts.map((cut) => ({
          id: cut.id,
          start: cut.start,
          end: cut.end,
          label: cut.label,
          kind: cut.kind,
          subtype: cut.subtype,
          requiresReview: cut.requiresReview,
          lipSyncEligible: cut.lipSyncEligible,
          lipSyncTarget: cut.lipSyncTarget,
          startSample: cut.startSample,
          endSample: cut.endSample,
        })),
      })
      if (!result) return
      setExportFolder(result.folder)
      const parts: string[] = []
      if (result.routedVocalCount > 0) {
        parts.push(`${result.routedVocalCount} canto (LipSync)`)
      }
      if (result.routedBandOrChoirCount > 0) {
        parts.push(`${result.routedBandOrChoirCount} banda/coral`)
      }
      if (result.skippedReviewSegments.length > 0) {
        parts.push(`${result.skippedReviewSegments.length} retido(s) p/ revisão`)
      }
      const detail = parts.length > 0 ? ` (${parts.join(' · ')})` : ''
      push(
        `${result.refs.length} corte${result.refs.length === 1 ? '' : 's'} exportado${result.refs.length === 1 ? '' : 's'} e enviado${result.refs.length === 1 ? '' : 's'} ao LipSync${detail}.`,
        'success',
      )
      navigate(MUSIC_LIPSYNC_PATH)
    } catch (error) {
      pushError(error, 'Não foi possível enviar ao LipSync')
    } finally {
      setBusy(false)
    }
  }

  // O handler lê o estado mais recente via ref; o listener é registrado uma vez só
  // (antes era recriado a cada render, inclusive a cada frame do playhead).
  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {})
  keyHandlerRef.current = onKey
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandlerRef.current(event)
    window.addEventListener('keydown', listener, true)
    return () => {
      window.removeEventListener('keydown', listener, true)
      if (flashTimer.current) clearTimeout(flashTimer.current)
    }
  }, [])

  function onKey(event: KeyboardEvent) {
    if (isTypingTarget(event.target)) return
    if (event.code === 'Space') {
      event.preventDefault()
      togglePlayPause()
      return
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'b') {
      event.preventDefault()
      if (event.repeat) return
      cutAtPlayhead()
      return
    }
    if ((event.key === 's' || event.key === 'S') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      cutAtPlayhead()
      return
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (!selectedId || !track) return
      event.preventDefault()
      deleteSelectedCut(selectedId)
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
      event.preventDefault()
      redo()
      return
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const next = seekStep(playhead, event.key === 'ArrowLeft' ? -1 : 1, event.shiftKey, track?.duration ?? 0)
      seekTo(next)
    }
  }

  const selectedIntelSegment = useMemo(() => {
    if (!intelReport || !selected) return null
    return (
      intelReport.segments.find((seg) => seg.id === selected.id) ??
      intelReport.segments.find(
        (seg) =>
          Math.abs(seg.startMs / 1000 - selected.start) <= 0.06 &&
          Math.abs(seg.endMs / 1000 - selected.end) <= 0.06,
      ) ??
      null
    )
  }, [intelReport, selected])

  const visibleCuts = useMemo(() => {
    const cuts = track?.cuts ?? []
    const indexed = cuts.map((cut, index) => ({ cut, index }))
    if (!reviewFilterActive) return indexed
    return indexed.filter(({ cut }) => Boolean(cut.requiresReview))
  }, [reviewFilterActive, track?.cuts])

  if (loading || !track) {
    return (
      <>
        <audio
          ref={audioRef}
          src={previewUrl ?? undefined}
          preload="auto"
          controls={false}
          tabIndex={-1}
          className="pointer-events-none absolute h-0 w-0 opacity-0"
        />
        <div className="flex h-full items-center justify-center text-sm text-muted">
          Analisando a música...
        </div>
      </>
    )
  }

  const folderLabel = exportFolder ? exportFolder.split(/[/\\]/).filter(Boolean).slice(-2).join('/') : 'Escolher pasta'
  const captions = track.captions ?? []
  const liveCaption = captions.find((caption) => playhead >= caption.start && playhead < caption.end)?.text ?? ''

  const backCantor = searchParams.get('cantor') || track.channelId || null
  const backUrl = backCantor
    ? `/musica/faixas?cantor=${encodeURIComponent(backCantor)}`
    : '/musica/faixas'

  async function updateTrackChannel(nextChannelId: string) {
    if (!track) return
    const targetId = nextChannelId.trim() || null
    try {
      const updated = await api.music.update(track.id, { channelId: targetId })
      if (updated) {
        setTrack((current) =>
          current
            ? {
                ...current,
                channelId: updated.channelId ?? null,
                channelName: updated.channelName ?? null,
              }
            : updated,
        )
      }
      const label = targetId
        ? channels.find((item) => item.id === targetId)?.name ?? 'cantor'
        : 'Sem cantor'
      push(`Música vinculada a ${label}.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível vincular o cantor')
    }
  }

  const autoModeEffective: AutoMode = autoMode ?? (agyReady === false ? 'tempo' : 'ia')
  const totalCutSeconds = track.cuts.reduce((sum, cut) => sum + Math.max(0, cut.end - cut.start), 0)
  const selectedIntelIndex = selectedIntelSegment && intelReport
    ? intelReport.segments.findIndex((seg) => seg.id === selectedIntelSegment.id)
    : -1
  const reviewCutsCount = track.cuts.filter((cut) => cut.requiresReview).length
  const mediaBadge = exportFormat === 'mp3' ? `MP3 ${bitrate} kbps` : 'WAV'
  const sideTabs: Array<{ id: SideTab; label: string; icon: ReactNode; badge?: string }> = [
    { id: 'auto', label: 'Automático', icon: <Sparkles className="h-4 w-4" /> },
    {
      id: 'captions',
      label: 'Legenda',
      icon: <Captions className="h-4 w-4" />,
      badge: captionBusy ? '…' : captions.length > 0 ? String(captions.length) : undefined,
    },
    { id: 'export', label: 'Exportar', icon: <Download className="h-4 w-4" /> },
  ]

  return (
    <PageShell>
      <audio
        ref={audioRef}
        src={previewUrl ?? undefined}
        preload="auto"
        controls={false}
        tabIndex={-1}
        className="pointer-events-none absolute h-0 w-0 opacity-0"
      />

      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <button
            type="button"
            onClick={() => navigate(backUrl)}
            aria-label="Voltar para a biblioteca"
            title="Voltar para a biblioteca"
            className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-soft bg-elevated text-muted transition-colors hover:border-border hover:bg-hover hover:text-text"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <PageHeader
            className="mb-0"
            breadcrumb={environmentBreadcrumb('music', track.name, 'Editor de cortes')}
            title={track.name}
            subtitle="Ouça a faixa, marque o ponto e corte. O arquivo original não é alterado."
          />
        </div>
        <div data-tour="page-actions" className="flex shrink-0 flex-wrap items-center gap-2">
          {channels.length > 0 ? (
            <label className="relative flex h-10 items-center">
              <UserRound className="pointer-events-none absolute left-3 h-4 w-4 text-muted-2" />
              <select
                aria-label="Cantor da música"
                title="Cantor desta música"
                value={track.channelId ?? ''}
                onChange={(event) => void updateTrackChannel(event.target.value)}
                className="h-10 max-w-[220px] rounded-xl border border-border-soft bg-elevated pl-9 pr-3 text-xs text-text focus:border-accent/50 focus:outline-none"
              >
                <option value="">Sem cantor</option>
                {channels.map((channel) => (
                  <option key={channel.id} value={channel.id}>
                    {channel.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      </div>

      {codexNotice ? (
        <p className="mb-3 flex items-center gap-2 rounded-xl border border-border-soft bg-card px-3 py-2 text-xs text-muted">
          <Info className="h-3.5 w-3.5 shrink-0 text-info" />
          {codexNotice}
        </p>
      ) : null}
      {iaProgress ? (
        <p className="mb-3 flex items-center gap-2 rounded-xl border border-accent/30 bg-accent/10 px-3 py-2 text-xs text-accent">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          {iaProgress}
        </p>
      ) : null}
      {iaError ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
          <span>{iaError}</span>
          <Button variant="secondary" className="h-8 px-3 py-1 text-xs" onClick={() => void applyPreset(track.appliedPreset ?? 'completo')}>
            Tentar novamente
          </Button>
        </div>
      ) : null}

      <Card padding="none" className="mb-5 overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-border-soft px-4 py-3">
          <button
            type="button"
            onClick={togglePlayPause}
            title="Espaço: play/pause"
            aria-label={playing ? 'Pausar' : 'Reproduzir'}
            className="atlas-press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent shadow-[0_8px_22px_-10px_rgb(53_191_155/0.7)] transition-colors hover:bg-accent-hover"
          >
            {playing ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
          </button>
          <div className="min-w-[7.5rem]">
            <p className="font-mono text-2xl leading-none tabular-nums text-ivory">{formatTimecode(playhead)}</p>
            <p className="mt-1 font-mono text-xs tabular-nums text-muted">/ {formatTimecode(track.duration)}</p>
          </div>

          <div className="mx-1 hidden h-8 w-px bg-border-soft md:block" />

          <Button className="h-10 px-4" icon={<Scissors className="h-4 w-4" />} onClick={cutAtPlayhead} title="Ctrl+B ou S">
            Cortar aqui
          </Button>
          <Button variant="secondary" className="h-10 px-3.5" icon={<Plus className="h-4 w-4" />} onClick={addManualCut} title="Cria um trecho a partir do indicador">
            Novo trecho
          </Button>
          {selected ? (
            <Button
              variant="secondary"
              className="h-10 px-3.5"
              icon={<Headphones className="h-4 w-4" />}
              onClick={() => playSelectedRegion(selected)}
              title="Toca só o trecho selecionado"
            >
              Ouvir corte
            </Button>
          ) : null}

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <ToolbarGroup>
              <IconButton icon={<Undo2 className="h-4 w-4" />} label="Desfazer" title="Desfazer (Ctrl+Z)" onClick={undo} disabled={!canUndo} />
              <IconButton icon={<Redo2 className="h-4 w-4" />} label="Refazer" title="Refazer (Ctrl+Y)" onClick={redo} disabled={!canRedo} />
            </ToolbarGroup>
            <ToolbarGroup>
              <IconButton
                icon={<ZoomOut className="h-4 w-4" />}
                label="Diminuir zoom"
                onClick={() => setZoom((value) => Math.max(1, Number((value - 0.25).toFixed(2))))}
              />
              <span className="min-w-[3rem] text-center text-xs font-medium tabular-nums text-text">{Math.round(zoom * 100)}%</span>
              <IconButton
                icon={<ZoomIn className="h-4 w-4" />}
                label="Aumentar zoom"
                onClick={() => setZoom((value) => Math.min(8, Number((value + 0.25).toFixed(2))))}
              />
            </ToolbarGroup>
            <ToolbarGroup className="gap-1.5 pr-3">
              <IconButton
                icon={muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                label={muted ? 'Ativar som' : 'Silenciar'}
                onClick={() => setMuted((value) => !value)}
              />
              <input
                className="atlas-slider w-20"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={muted ? 0 : volume}
                onChange={(event) => {
                  const next = Number(event.target.value)
                  setVolume(next)
                  if (next > 0) setMuted(false)
                }}
                aria-label="Volume"
              />
            </ToolbarGroup>
          </div>
        </div>

        <div className="p-4">
          <Waveform
            peaks={peaks}
            duration={track.duration}
            cuts={track.cuts}
            selectedId={selected?.id ?? null}
            playhead={playhead}
            zoom={zoom}
            trackName={track.name}
            captions={captions}
            flash={splitFlash}
            onSeek={scrubTo}
            onSelect={(cutId, time) => {
              setSelectedId(cutId)
              scrubTo(time)
            }}
            onDeleteCut={(cutId) => deleteSelectedCut(cutId)}
            onChangeCut={(cutId, start, end) => changeCut(cutId, start, end, false)}
            onCommitCut={() => undefined}
            onMoveMarker={(marker, time) => commitMarker(marker, time, false)}
            onCommitMarker={() => undefined}
            onBeginGesture={() => {
              stopAudio()
              if (!track) return
              historyRef.current.push(snapshotFrom(track))
              refreshHistoryFlags()
            }}
            onZoom={setZoom}
          />
          {liveCaption ? (
            <p className="mt-3 min-h-12 rounded-xl bg-elevated px-4 py-3 text-center text-lg leading-snug text-text">
              {liveCaption}
            </p>
          ) : null}
          {captionBusy ? (
            <p className="mt-3 flex items-start gap-2 rounded-xl border border-accent/30 bg-accent/10 px-4 py-3 text-sm text-accent">
              <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
              <span>
                Gerando com{' '}
                {MUSIC_CAPTION_MODELS.find((item) => item.value === (activeCaptionJob?.model ?? captionModel))
                  ?.label ?? (activeCaptionJob?.model ?? captionModel)}
                . A primeira vez do modelo pode baixar os arquivos. Em CPU, Medium e Large demoram mais. Você pode
                navegar por outras abas enquanto ela continua gerando.
              </span>
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border-soft bg-topbar/60 px-4 py-2.5 text-xs text-muted">
          <span>
            Próximo corte{' '}
            <strong className="font-mono font-medium tabular-nums text-text">{formatTimecode(nextCutSeconds)}</strong>
          </span>
          <span>
            <strong className="font-medium text-text">{track.cuts.length}</strong>{' '}
            {track.cuts.length === 1 ? 'corte' : 'cortes'}
          </span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:ml-auto">
            <span className="inline-flex items-center gap-1.5"><Kbd>Espaço</Kbd> play</span>
            <span className="inline-flex items-center gap-1.5"><Kbd>Ctrl+B</Kbd> cortar</span>
            <span className="inline-flex items-center gap-1.5"><Kbd>Del</Kbd> remover</span>
            <span className="inline-flex items-center gap-1.5"><Kbd>←</Kbd><Kbd>→</Kbd> mover</span>
          </span>
        </div>
      </Card>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_390px]">
        <Card padding="none" className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft px-5 py-3.5">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent-subtle text-accent">
                <Scissors className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-text">Cortes ({track.cuts.length})</p>
                <p className="mt-0.5 text-xs text-muted">
                  {track.cuts.length > 0
                    ? `Total ${formatTimecode(totalCutSeconds)} de ${formatTimecode(track.duration)}`
                    : 'Nenhum trecho marcado'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex h-9 cursor-pointer items-center gap-2 rounded-xl border border-border-soft bg-elevated px-3 text-xs text-muted transition-colors hover:text-text">
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={loop}
                  onChange={(event) => setLoop(event.target.checked)}
                />
                Repetir ao ouvir
              </label>
              <Button
                variant="secondary"
                className="h-9 px-3 text-xs"
                icon={<Mic2 className="h-3.5 w-3.5" />}
                disabled={busy || track.cuts.length === 0}
                onClick={() => void sendCutsToLipSync()}
                title="Escolhe a pasta, baixa os cortes e cria um card no LipSync para cada trecho"
              >
                Enviar ao LipSync
              </Button>
              <Button
                className="h-9 px-3 text-xs"
                icon={<Download className="h-3.5 w-3.5" />}
                disabled={busy || track.cuts.length === 0}
                onClick={() => void exportAll()}
                title={`Exporta todos os cortes (${mediaBadge})`}
              >
                Exportar todos
              </Button>
            </div>
          </div>

          {selectedIntelSegment && intelReport ? (
            <SegmentInspectorBar
              segment={selectedIntelSegment}
              canMergeNext={selectedIntelIndex >= 0 && selectedIntelIndex < intelReport.segments.length - 1}
              busy={busy || intelBusy}
              onPlay={() => {
                if (selected) playSelectedRegion(selected)
              }}
              onChangeClassification={(type, subtype) => {
                void mutateIntelligence(
                  {
                    kind: 'update_classification',
                    segmentId: selectedIntelSegment.id,
                    type,
                    subtype,
                  },
                  'Classificação do trecho atualizada.',
                )
              }}
              onApproveReview={() => {
                void mutateIntelligence(
                  {
                    kind: 'update_classification',
                    segmentId: selectedIntelSegment.id,
                    type: selectedIntelSegment.type,
                    subtype: selectedIntelSegment.subtype,
                    markReviewed: true,
                  },
                  'Trecho aprovado para produção.',
                )
              }}
              onSplitAtPlayhead={() => {
                const targetTime =
                  playhead > selectedIntelSegment.startMs / 1000 + 0.4 &&
                  playhead < selectedIntelSegment.endMs / 1000 - 0.4
                    ? playhead
                    : (selectedIntelSegment.startMs + selectedIntelSegment.endMs) / 2000
                const splitSample = secToSample(targetTime, intelReport.audio.sampleRate)
                void mutateIntelligence(
                  { kind: 'split', segmentId: selectedIntelSegment.id, splitSample },
                  'Segmento dividido com validação em samples.',
                )
              }}
              onMergeNext={() => {
                if (selectedIntelIndex < 0) return
                void mutateIntelligence(
                  { kind: 'merge_next', segmentIndex: selectedIntelIndex },
                  'Segmentos unidos (dentro do limite de 30 s).',
                )
              }}
              onReanalyze={() => {
                void mutateIntelligence(
                  { kind: 'reanalyze_segment', segmentId: selectedIntelSegment.id },
                  'Segmento reanalisado preservando os demais cortes.',
                )
              }}
              onRestoreAuto={() => {
                void mutateIntelligence(
                  { kind: 'restore_auto_classification', segmentId: selectedIntelSegment.id },
                  'Classificação automática restaurada.',
                )
              }}
            />
          ) : null}

          {reviewFilterActive ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/30 bg-warning-subtle/35 px-5 py-2.5 text-xs text-warning">
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Mostrando apenas trechos sinalizados para revisão ({reviewCutsCount}).
              </span>
              <button
                type="button"
                onClick={() => setReviewFilterActive(false)}
                className="font-semibold text-text underline-offset-2 hover:underline"
              >
                Mostrar todos os cortes
              </button>
            </div>
          ) : null}

          {track.cuts.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-14 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border-soft bg-elevated text-muted-2">
                <Scissors className="h-5 w-5" />
              </div>
              <p className="mt-4 text-sm font-medium text-text">A faixa está inteira</p>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">
                Toque a música e use <strong className="text-text">Cortar aqui</strong> no ponto que quiser, ou deixe o
                Atlas sugerir os trechos na aba <strong className="text-text">Automático</strong>.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Button className="h-10" icon={<Scissors className="h-4 w-4" />} onClick={cutAtPlayhead}>
                  Cortar aqui
                </Button>
                <Button variant="secondary" className="h-10" icon={<Sparkles className="h-4 w-4" />} onClick={() => setSideTab('auto')}>
                  Corte automático
                </Button>
              </div>
            </div>
          ) : visibleCuts.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-10 text-center text-xs text-muted">
              <p>Nenhum trecho pendente de revisão.</p>
              <Button variant="secondary" className="mt-3 h-9 text-xs" onClick={() => setReviewFilterActive(false)}>
                Mostrar todos os cortes
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border-soft">
              {visibleCuts.map(({ cut, index }) => {
                const isActive = cut.id === selected?.id
                const subtypeLabel =
                  cut.subtype && cut.subtype in SUBTYPE_LABELS_PT
                    ? SUBTYPE_LABELS_PT[cut.subtype as MusicSegmentSubtype]
                    : null
                return (
                  <li key={cut.id}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedId(cut.id)}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          setSelectedId(cut.id)
                        }
                      }}
                      className={cn(
                        'group cursor-pointer border-l-2 px-5 py-3.5 transition-colors hover:bg-hover/40',
                        isActive
                          ? 'border-l-accent bg-accent-subtle/20'
                          : cut.requiresReview
                            ? 'border-l-warning bg-warning-subtle/15'
                            : 'border-l-transparent',
                      )}
                    >
                      <div className="grid items-end gap-3 sm:grid-cols-[2rem_minmax(0,1fr)_6.5rem_6.5rem] lg:grid-cols-[2rem_minmax(0,1fr)_6.5rem_6.5rem_4.5rem_auto]">
                        <span
                          className={cn(
                            'flex h-8 w-8 items-center justify-center rounded-lg text-xs font-semibold tabular-nums',
                            isActive ? 'bg-accent text-on-accent' : 'bg-elevated text-muted',
                          )}
                        >
                          {index + 1}
                        </span>
                        <label className="col-span-1 flex min-w-0 flex-col gap-1">
                          <span className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-xs font-medium text-muted">Nome</span>
                            <span className="flex flex-wrap items-center gap-1">
                              {cut.requiresReview ? (
                                <span
                                  className="inline-flex items-center gap-1 rounded-md border border-caution/30 bg-caution/12 px-2 py-0.5 text-xs font-semibold text-caution"
                                  title="Trecho sinalizado para revisão antes de LipSync automático"
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  Revisar
                                </span>
                              ) : null}
                              {cut.forcedBoundary ? (
                                <span
                                  className="rounded-md border border-danger/30 bg-danger/12 px-1.5 py-0.5 font-mono text-xs text-danger"
                                  title="Corte aplicado pelo limite máximo absoluto de 30s"
                                >
                                  ≤30s
                                </span>
                              ) : null}
                              {subtypeLabel ? (
                                <span className="rounded-md border border-border-soft bg-elevated px-2 py-0.5 text-xs text-muted">
                                  {subtypeLabel}
                                </span>
                              ) : null}
                              {cut.kind ? (
                                <span
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium',
                                    cut.kind === 'banda'
                                      ? 'border-caution/30 bg-caution/12 text-caution'
                                      : 'border-accent/30 bg-accent/12 text-accent',
                                  )}
                                  title={cut.kind === 'banda' ? 'Trecho só da banda (sem cantor)' : 'Trecho com o cantor'}
                                >
                                  {cut.kind === 'banda' ? <Guitar className="h-3 w-3" /> : <Mic2 className="h-3 w-3" />}
                                  {cut.kind === 'banda' ? 'Banda' : 'Canto'}
                                </span>
                              ) : null}
                            </span>
                          </span>
                          <input
                            value={cut.label}
                            onChange={(event) => {
                              applyLocal(
                                {
                                  cuts: renameCut(track.cuts, cut.id, event.target.value),
                                  cutMode: track.cutMode,
                                  selectedId: cut.id,
                                  appliedPreset: track.appliedPreset ?? null,
                                },
                                false,
                              )
                            }}
                            className="h-9 w-full min-w-0 rounded-lg border border-border-soft bg-input px-2.5 text-sm text-text transition-colors hover:border-border focus:border-accent/70 focus:outline-none"
                          />
                        </label>
                        <TimeField label="Início" value={cut.start} onCommit={(value) => changeCut(cut.id, value, cut.end, true)} />
                        <TimeField label="Fim" value={cut.end} onCommit={(value) => changeCut(cut.id, cut.start, value, true)} />
                        <div className="flex h-9 items-center justify-center rounded-lg bg-elevated px-2 font-mono text-xs tabular-nums text-text" title="Duração do corte">
                          {formatTimecode(cut.end - cut.start)}
                        </div>
                        <div className="flex items-center gap-0.5 sm:col-span-4 lg:col-span-1 lg:justify-end">
                          <IconButton icon={<Play className="h-4 w-4" />} label={`Ouvir corte ${index + 1}`} title="Ouvir este corte" onClick={() => playSelectedRegion(cut)} />
                          <IconButton icon={<Download className="h-4 w-4" />} label={`Exportar corte ${index + 1}`} title={`Exportar (${mediaBadge})`} disabled={busy} onClick={() => void exportOne(cut)} />
                          <IconButton icon={<Mic2 className="h-4 w-4" />} label={`Enviar corte ${index + 1} ao LipSync`} title="Enviar ao LipSync" disabled={busy} onClick={() => void sendCutsToLipSync([cut])} />
                          <IconButton icon={<Trash2 className="h-4 w-4" />} label={`Remover corte ${index + 1}`} title="Remover (Delete)" danger onClick={() => deleteSelectedCut(cut.id)} />
                        </div>
                      </div>
                      {cut.reason ? (
                        <p className="mt-2 flex items-center gap-1.5 pl-11 text-xs text-info">
                          <Sparkles className="h-3 w-3" />
                          {cut.source === 'antigravity' ? 'IA' : 'Auto'} · {cut.reason}
                        </p>
                      ) : null}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        <aside className="xl:sticky xl:top-0 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto">
          <Card padding="none" className="overflow-hidden">
            <div role="tablist" aria-label="Ferramentas" className="m-3 grid grid-cols-3 gap-1 rounded-xl border border-border-soft bg-elevated/60 p-1">
              {sideTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={sideTab === tab.id}
                  onClick={() => setSideTab(tab.id)}
                  className={cn(
                    'flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors',
                    sideTab === tab.id ? 'bg-card text-text shadow-sm ring-1 ring-border' : 'text-muted hover:text-text',
                  )}
                >
                  <span className={sideTab === tab.id ? 'text-accent' : undefined}>{tab.icon}</span>
                  {tab.label}
                  {tab.badge ? (
                    <span className="rounded bg-accent/15 px-1.5 font-mono text-xs tabular-nums text-accent">{tab.badge}</span>
                  ) : null}
                </button>
              ))}
            </div>

            {sideTab === 'auto' ? (
              <div className="space-y-4 px-4 pb-4 pt-1">
                <div role="group" aria-label="Modo do corte automático" className="grid grid-cols-2 gap-1 rounded-xl border border-border-soft bg-elevated/60 p-1">
                  {(
                    [
                      { id: 'ia', label: 'IA Antigravity', icon: <Sparkles className="h-3.5 w-3.5" /> },
                      { id: 'tempo', label: 'Por tempo', icon: <Clock3 className="h-3.5 w-3.5" /> },
                    ] as Array<{ id: AutoMode; label: string; icon: ReactNode }>
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={autoModeEffective === option.id}
                      disabled={busy || captionBusy}
                      onClick={() => setAutoMode(option.id)}
                      className={cn(
                        'flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-60',
                        autoModeEffective === option.id ? 'bg-card text-text shadow-sm ring-1 ring-border' : 'text-muted hover:text-text',
                      )}
                    >
                      <span className={autoModeEffective === option.id ? 'text-accent' : undefined}>{option.icon}</span>
                      {option.label}
                    </button>
                  ))}
                </div>
                {agyReady === false && autoModeEffective === 'tempo' && autoMode === null ? (
                  <p className="flex items-start gap-2 rounded-xl border border-border-soft bg-topbar/75 px-3 py-2 text-xs leading-relaxed text-muted">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-info" />
                    <span>Antigravity não conectado: usando o corte por tempo. Conecte o Google em Configurações para liberar a IA.</span>
                  </p>
                ) : null}
                {autoModeEffective === 'ia' ? (
                  <MusicIntelligencePanel
                    config={intelConfig}
                    onChangeConfig={updateIntelConfig}
                    report={intelReport}
                    hasHistory={intelHistoryCount > 0}
                    busy={intelBusy || captionBusy}
                    progress={intelProgress}
                    agyReady={agyReady}
                    captionsCount={captions.length}
                    diagnostics={envDiagnostics}
                    reviewFilterActive={reviewFilterActive}
                    onAnalyze={(forceRefresh) => requestIntelAnalysis(Boolean(forceRefresh))}
                    onOptimize={() => void runIntelligentAnalysis({ optimizeOnly: true })}
                    onCancel={() => void cancelIntelligentAnalysis()}
                    onOpenStudy={() => setStudyModalOpen(true)}
                    onToggleReviewFilter={() => setReviewFilterActive((prev) => !prev)}
                    onRestorePrevious={() => void restorePreviousIntelligence()}
                    onApplyToTimeline={() =>
                      void mutateIntelligence(
                        { kind: 'apply_to_timeline' },
                        'Segmentos validados reaplicados à timeline.',
                      )
                    }
                    onRefreshDiagnostics={refreshDiagnostics}
                  />
                ) : (
                  <div className="space-y-4">
                    <div>
                      <p className="flex items-center gap-2 text-sm font-semibold text-text">
                        <Clock3 className="h-4 w-4 text-accent" />
                        Corte por tempo
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        Funciona sem Antigravity. Você define o mínimo e o máximo e o Atlas escolhe os melhores pontos
                        dentro desse intervalo — sem cortar frases e com a banda em cortes próprios.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {AUTO_CUT_PRESETS.map((preset) => {
                        const active = autoCutMinSec === preset.min && autoCutMaxSec === preset.max
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            disabled={busy || captionBusy}
                            onClick={() => {
                              setAutoCutMinSec(preset.min)
                              setAutoCutMaxSec(preset.max)
                            }}
                            className={cn(
                              'rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50',
                              active
                                ? 'border-accent/50 bg-accent-subtle text-accent'
                                : 'border-border-soft bg-elevated text-muted hover:border-border hover:text-text',
                            )}
                          >
                            {preset.label}
                          </button>
                        )
                      })}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Input
                        label="Mínimo (s)"
                        type="number"
                        min={3}
                        max={180}
                        step={1}
                        value={autoCutMinSec}
                        disabled={busy || captionBusy}
                        onChange={(event) => setAutoCutMinSec(Number(event.target.value))}
                      />
                      <Input
                        label="Máximo (s)"
                        type="number"
                        min={4}
                        max={240}
                        step={1}
                        value={autoCutMaxSec}
                        disabled={busy || captionBusy}
                        onChange={(event) => setAutoCutMaxSec(Number(event.target.value))}
                      />
                    </div>
                    <Button
                      fullWidth
                      className="h-11"
                      icon={busy && iaProgress ? <Loader2 className="h-4 w-4 animate-spin" /> : <Scissors className="h-4 w-4" />}
                      disabled={busy || captionBusy || !analysis}
                      onClick={() => requestTimeAutoCut()}
                    >
                      {busy && iaProgress ? 'Analisando...' : 'Criar cortes por tempo'}
                    </Button>
                    <p className="rounded-xl border border-border-soft bg-topbar/75 px-3 py-2 text-xs leading-relaxed text-muted">
                      {captions.length > 0
                        ? 'Legenda disponível: os cortes respeitam o fim de cada frase.'
                        : 'Dica: gere a legenda na aba ao lado para os cortes respeitarem as frases. Sem legenda, o Atlas usa a dinâmica do áudio.'}
                    </p>
                  </div>
                )}
                {autoModeEffective === 'tempo' && aiSummary ? (
                  <div className="space-y-1.5 rounded-xl border border-accent/30 bg-accent/10 px-3 py-2.5 text-xs leading-relaxed text-text">
                    <p className="font-semibold text-ivory">Cortes criados por tempo</p>
                    <p className="text-muted">{aiSummary.message}</p>
                    <p className="flex flex-wrap gap-x-3 text-xs text-muted">
                      <span className="inline-flex items-center gap-1"><Mic2 className="h-3 w-3 text-accent" />{aiSummary.total - aiSummary.band} canto</span>
                      <span className="inline-flex items-center gap-1"><Guitar className="h-3 w-3 text-caution" />{aiSummary.band} banda</span>
                    </p>
                    {aiSummary.noLyrics ? <p className="text-xs text-caution">Sem letra, o limite entre canto e banda é uma estimativa.</p> : null}
                    <p className="text-xs text-muted">Ajuste na linha do tempo ou desfaça com Ctrl+Z se quiser.</p>
                  </div>
                ) : null}
              </div>
            ) : null}

            {sideTab === 'captions' ? (
              <div className="space-y-4 px-4 pb-4 pt-1">
                <div>
                  <p className="text-sm font-semibold text-text">Legenda</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Gere aqui ou importe o SRT do CapCut. A legenda entra no tempo da faixa.
                  </p>
                </div>
                {captions.length > 0 ? (
                  <p className="flex items-center gap-2 rounded-xl bg-accent-subtle/60 px-3 py-2 text-xs text-accent">
                    <Captions className="h-3.5 w-3.5" />
                    {captions.length} trechos de legenda nesta faixa
                  </p>
                ) : null}
                <Select
                  label="Idioma"
                  aria-label="Idioma da música"
                  value={captionLanguage}
                  disabled={captionBusy}
                  options={MUSIC_CAPTION_LANGUAGES}
                  onChange={(event) => setCaptionLanguage(parseMusicCaptionLanguage(event.target.value))}
                />
                <Select
                  label="Modelo"
                  aria-label="Modelo da legenda"
                  value={captionModel}
                  disabled={captionBusy}
                  options={MUSIC_CAPTION_MODELS.map((item) => ({ value: item.value, label: item.label }))}
                  onChange={(event) => setCaptionModel(parseMusicCaptionModel(event.target.value))}
                />
                <p className="text-xs leading-relaxed text-muted">
                  {MUSIC_CAPTION_MODELS.find((item) => item.value === captionModel)?.hint}
                  {captionLanguage === 'en' &&
                  (captionModel === 'tiny' ||
                    captionModel === 'base' ||
                    captionModel === 'small' ||
                    captionModel === 'medium')
                    ? ' Em inglês, o Atlas usa a variante só-inglês (.en), que costuma acertar mais.'
                    : null}
                </p>
                <Button
                  fullWidth
                  className="h-11"
                  icon={captionBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Captions className="h-4 w-4" />}
                  disabled={captionBusy}
                  onClick={() => void generateCaptions()}
                >
                  {captionBusy ? 'Gerando...' : captions.length ? 'Gerar de novo' : 'Gerar legenda'}
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    className="h-10"
                    icon={<Upload className="h-4 w-4" />}
                    disabled={busy || captionBusy}
                    onClick={() => void importCaptionsFile()}
                  >
                    Importar SRT
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-10"
                    icon={<Download className="h-4 w-4" />}
                    disabled={busy || captions.length === 0}
                    onClick={() => void saveCaptionsFile()}
                  >
                    Salvar SRT
                  </Button>
                </div>
              </div>
            ) : null}

            {sideTab === 'export' ? (
              <div className="space-y-4 px-4 pb-4 pt-1">
                <div>
                  <p className="text-sm font-semibold text-text">Exportar</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Formato e pasta valem para exportar um corte, todos ou enviar ao LipSync.
                  </p>
                </div>
                <div className={cn('grid gap-3', exportFormat === 'mp3' ? 'grid-cols-2' : 'grid-cols-1')}>
                  <Select
                    label="Formato"
                    value={exportFormat}
                    options={[
                      { value: 'mp3', label: 'MP3' },
                      { value: 'wav', label: 'WAV' },
                    ]}
                    onChange={(event) => setExportFormat(event.target.value as AudioExportFormat)}
                  />
                  {exportFormat === 'mp3' ? (
                    <Select
                      label="Qualidade"
                      value={String(bitrate)}
                      options={[
                        { value: '192', label: '192 kbps' },
                        { value: '256', label: '256 kbps' },
                        { value: '320', label: '320 kbps' },
                      ]}
                      onChange={(event) => setBitrate(Number(event.target.value) as Mp3Bitrate)}
                    />
                  ) : null}
                </div>
                <div>
                  <span className="mb-2 block text-sm font-medium text-muted">Pasta de destino</span>
                  <Button
                    variant="secondary"
                    fullWidth
                    className="h-11 justify-start"
                    icon={<FolderOpen className="h-4 w-4 shrink-0" />}
                    onClick={() => void chooseFolder()}
                    title={exportFolder || 'Escolher pasta'}
                  >
                    <span className="min-w-0 truncate">{folderLabel}</span>
                  </Button>
                </div>
                <div className="space-y-2 border-t border-border-soft pt-4">
                  <Button
                    fullWidth
                    className="h-11"
                    icon={<Download className="h-4 w-4" />}
                    disabled={busy || track.cuts.length === 0}
                    onClick={() => void exportAll()}
                  >
                    Exportar todos ({track.cuts.length})
                  </Button>
                  <Button
                    variant="secondary"
                    fullWidth
                    className="h-11"
                    icon={<Mic2 className="h-4 w-4" />}
                    disabled={busy || track.cuts.length === 0}
                    onClick={() => void sendCutsToLipSync()}
                    title="Escolhe a pasta, baixa os cortes e cria um card no LipSync para cada trecho"
                  >
                    Enviar ao LipSync
                  </Button>
                  <p className="text-xs leading-relaxed text-muted">
                    Ao enviar, você escolhe a pasta: os áudios são baixados ali e cada corte vira um card no LipSync.
                  </p>
                </div>
              </div>
            ) : null}
          </Card>
        </aside>
      </div>

      <ConfirmDialog
        open={pendingPreset != null}
        title="Substituir os cortes atuais?"
        message="Os cortes atuais serão substituídos pelas sugestões automáticas. Você poderá ajustar tudo depois, inclusive com desfazer."
        confirmLabel="Aplicar"
        onClose={() => setPendingPreset(null)}
        onConfirm={() => {
          const preset = pendingPreset
          setPendingPreset(null)
          if (preset) void applyPreset(preset)
        }}
      />
      <ConfirmDialog
        open={pendingAutoMode != null}
        title="Substituir os cortes atuais?"
        message={
          pendingAutoMode === 'tempo'
            ? 'Os cortes atuais serão substituídos pelo corte por tempo. Você pode ajustar e desfazer (Ctrl+Z) depois.'
            : 'Os cortes atuais serão substituídos pela nova segmentação inteligente (validada ≤ 30 s). Você pode restaurar a anterior ou desfazer (Ctrl+Z) depois.'
        }
        confirmLabel={pendingAutoMode === 'tempo' ? 'Criar cortes por tempo' : 'Analisar e gerar cortes'}
        onClose={() => setPendingAutoMode(null)}
        onConfirm={() => {
          const mode = pendingAutoMode
          const force = pendingIntelForce
          setPendingAutoMode(null)
          setPendingIntelForce(false)
          if (mode === 'tempo') applyTimeAutoCut()
          else void runIntelligentAnalysis({ forceRefresh: force })
        }}
      />
      <MusicalStudyModal
        open={studyModalOpen}
        report={intelReport}
        onClose={() => setStudyModalOpen(false)}
        onSelectSegment={(segId) => {
          setSelectedId(segId)
          const seg = intelReport?.segments.find((item) => item.id === segId)
          if (seg) scrubTo(seg.startMs / 1000)
        }}
      />
    </PageShell>
  )
}
