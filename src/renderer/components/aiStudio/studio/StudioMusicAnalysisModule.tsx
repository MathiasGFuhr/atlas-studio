import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  Loader2,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { buildBpmAssessment } from '@shared/aiStudio/bpmAssessment'
import type {
  AiStudioIpcWorkspaceSnapshot,
  AiStudioMusicAnalysisStage,
} from '@shared/aiStudio/ipcTypes'
import { getAtlasApi } from '../../../lib/api'
import { toLocalAtlasMediaUrl } from '../AiStudioMediaPreview'
import {
  StudioButton,
  StudioCollapsible,
  StudioEmptyState,
  StudioMetricTile,
  StudioPanel,
  StudioSegmentedControl,
  StudioStatusBadge,
} from './studioDesign'
import { extractBpmFromText, fileBasename, findActiveOperation, formatTimecode } from './studioDomain'

const WAVEFORM_BARS = 180

const MUSIC_ANALYSIS_PIPELINE_STEPS: Array<{
  stage: AiStudioMusicAnalysisStage
  label: string
}> = [
  { stage: 'analyzing_audio', label: 'Preparando áudio' },
  { stage: 'detecting_vocal_activity', label: 'Identificando atividade vocal' },
  { stage: 'separating_vocals', label: 'Separando voz e instrumental' },
  { stage: 'transcribing_music', label: 'Transcrevendo' },
  { stage: 'aligning_lyrics', label: 'Alinhando letra' },
  { stage: 'verifying_sync', label: 'Analisando estrutura musical' },
  { stage: 'repairing_inconsistent_segments', label: 'Corrigindo trechos inconsistentes' },
  { stage: 'interpreting_with_ai', label: 'Interpretando música com IA' },
  { stage: 'planning_cuts', label: 'Preparando prévia temporal' },
  { stage: 'persisting_results', label: 'Persistindo resultados' },
  { stage: 'completed', label: 'Análise concluída' },
]

function classifyCutDisplay(cut: {
  kind?: string
  subtype?: string
  lipSyncEligible?: boolean
  label?: string
  requiresReview?: boolean
}): {
  category: 'canto' | 'fala' | 'instrumental' | 'incerto' | 'pausa'
  isVocal: boolean
  isSpoken: boolean
  isPause: boolean
  isUncertain: boolean
  badgeLabel: string
  badgeTone: 'active' | 'info' | 'warning'
  engineHint: string
} {
  const kindLower = `${cut.kind ?? ''}`.toLowerCase()
  const subtypeLower = `${cut.subtype ?? ''}`.toLowerCase()
  const labelLower = `${cut.label ?? ''}`.toLowerCase()

  if (kindLower === 'incerto' || subtypeLower === 'uncertain') {
    return {
      category: 'incerto',
      isVocal: false,
      isSpoken: false,
      isPause: false,
      isUncertain: true,
      badgeLabel: 'Incerto · Revisar',
      badgeTone: 'warning',
      engineHint: 'Região acústica ambígua — requer escuta humana na P03 antes de decidir cobertura em P05',
    }
  }

  if (kindLower === 'fala' || subtypeLower === 'spoken') {
    return {
      category: 'fala',
      isVocal: false,
      isSpoken: true,
      isPause: false,
      isUncertain: Boolean(cut.requiresReview),
      badgeLabel: cut.requiresReview ? 'Fala · Revisar' : 'Fala',
      badgeTone: cut.requiresReview ? 'warning' : 'info',
      engineHint: 'Passagem falada (Spoken Word) — classificação preliminar (P05 decide LipSync, câmera ou B-roll)',
    }
  }

  if (subtypeLower === 'mixed') {
    return {
      category: 'canto',
      isVocal: true,
      isSpoken: true,
      isPause: false,
      isUncertain: Boolean(cut.requiresReview),
      badgeLabel: 'Fala + Canto',
      badgeTone: 'active',
      engineHint: 'Performance contínua com fala e canto — sub-eventos preservados para direção e P05',
    }
  }

  if (subtypeLower === 'choir' || subtypeLower === 'choir_only') {
    return {
      category: 'instrumental',
      isVocal: false,
      isSpoken: false,
      isPause: false,
      isUncertain: Boolean(cut.requiresReview),
      badgeLabel: 'Harmonia / Coral',
      badgeTone: 'info',
      engineHint: 'Harmonias vocais / coral — decisão de cobertura na P05',
    }
  }

  if (subtypeLower === 'vocalization') {
    return {
      category: 'incerto',
      isVocal: false,
      isSpoken: false,
      isPause: false,
      isUncertain: true,
      badgeLabel: 'Vocalização · Revisar',
      badgeTone: 'warning',
      engineHint: 'Vocalização sem letra alinhada — revisar auditivamente antes da P05',
    }
  }

  if (
    subtypeLower === 'silence_ambience' ||
    subtypeLower === 'pause' ||
    subtypeLower === 'breath' ||
    labelLower.includes('pausa') ||
    labelLower.includes('silence')
  ) {
    return {
      category: 'pausa',
      isVocal: false,
      isSpoken: false,
      isPause: true,
      isUncertain: Boolean(cut.requiresReview),
      badgeLabel: subtypeLower === 'breath' ? 'Respiração' : 'Pausa',
      badgeTone: 'warning',
      engineHint: 'Pausa / respiração musical — P05 decide cobertura',
    }
  }

  if (subtypeLower === 'transition') {
    return {
      category: 'instrumental',
      isVocal: false,
      isSpoken: false,
      isPause: false,
      isUncertain: Boolean(cut.requiresReview),
      badgeLabel: cut.requiresReview ? 'Transição · Revisar' : 'Transição',
      badgeTone: cut.requiresReview ? 'warning' : 'info',
      engineHint: 'Transição musical — cobertura (banda, plateia ou B-roll) decidida em P05',
    }
  }

  if (
    kindLower === 'banda' ||
    kindLower === 'instrumental' ||
    subtypeLower === 'instrumental' ||
    labelLower.includes('instrument') ||
    labelLower.includes('intro') ||
    labelLower.includes('outro') ||
    labelLower.includes('solo') ||
    labelLower.includes('banda')
  ) {
    return {
      category: 'instrumental',
      isVocal: false,
      isSpoken: false,
      isPause: false,
      isUncertain: Boolean(cut.requiresReview),
      badgeLabel: cut.requiresReview ? 'Instrumental · Revisar' : 'Instrumental',
      badgeTone: cut.requiresReview ? 'warning' : 'info',
      engineHint: cut.requiresReview
        ? 'Instrumental preliminar com subtrecho ambíguo ou coda intensa — conferir por escuta humana na P03'
        : 'Trecho instrumental preliminar — P05 decide performance da banda ou B-roll',
    }
  }

  if (
    kindLower === 'canto' ||
    kindLower === 'vocal' ||
    subtypeLower === 'lead_vocal' ||
    cut.lipSyncEligible === true
  ) {
    return {
      category: 'canto',
      isVocal: true,
      isSpoken: false,
      isPause: false,
      isUncertain: Boolean(cut.requiresReview),
      badgeLabel: cut.requiresReview ? 'Canto · Revisar' : 'Canto',
      badgeTone: cut.requiresReview ? 'warning' : 'active',
      engineHint: 'Canto principal preliminar — elegível para LipSync, cobertura definitiva decidida em P05',
    }
  }

  return {
    category: 'incerto',
    isVocal: false,
    isSpoken: false,
    isPause: false,
    isUncertain: true,
    badgeLabel: 'Revisar',
    badgeTone: 'warning',
    engineHint: 'Classificação pendente de revisão na P03',
  }
}

function generateFallbackPeaks(seedText: string, count: number): number[] {
  let hash = 2166136261
  for (let i = 0; i < seedText.length; i += 1) {
    hash ^= seedText.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const out: number[] = []
  for (let i = 0; i < count; i += 1) {
    const t = i / count
    const envelope = Math.sin(t * Math.PI) * 0.65 + 0.35
    const n = Math.abs(Math.sin((i + (hash % 97)) * 0.43) * Math.cos(i * 0.19))
    out.push(Math.max(0.12, Math.min(0.95, envelope * (0.35 + n * 0.65))))
  }
  return out
}

export function StudioMusicAnalysisModule({
  snapshot,
  onSnapshotChange,
  onNotify,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const track = snapshot.track

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(track?.duration ?? 0)
  const [muted, setMuted] = useState(false)
  const [playbackRate, setPlaybackRate] = useState<number>(1)
  const [activeSegment, setActiveSegment] = useState<{
    start: number
    end: number
    label: string
    cueIndex?: number
  } | null>(null)

  const [peaks, setPeaks] = useState<number[]>(() =>
    generateFallbackPeaks(track?.name || snapshot.project.name, WAVEFORM_BARS),
  )
  const [waveformDecoded, setWaveformDecoded] = useState(false)

  const [analyzing, setAnalyzing] = useState(false)
  const [exportingFormat, setExportingFormat] = useState<'srt' | 'json' | null>(null)
  const [lyricFilter, setLyricFilter] = useState<'all' | 'flagged'>('all')
  const [cutFilter, setCutFilter] = useState<'all' | 'review'>('all')
  const [editingCueIndex, setEditingCueIndex] = useState<number | null>(null)
  const [editText, setEditText] = useState('')
  const [editStart, setEditStart] = useState('')
  const [editEnd, setEditEnd] = useState('')
  const [savingCue, setSavingCue] = useState(false)

  const audioPath = track?.previewPath || track?.originalPath || null
  const audioSrc = useMemo(
    () => (audioPath ? toLocalAtlasMediaUrl(audioPath) : null),
    [audioPath],
  )

  useEffect(() => {
    setDuration(track?.duration ?? 0)
  }, [track?.duration])

  // Decodifica forma de onda real via Web Audio API (com fallback limpo se indisponível)
  useEffect(() => {
    if (!audioSrc) return
    let cancelled = false
    const controller = new AbortController()
    setWaveformDecoded(false)

    void (async () => {
      try {
        const res = await fetch(audioSrc, { signal: controller.signal })
        if (!res.ok) return
        const buf = await res.arrayBuffer()
        if (cancelled) return
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!AudioCtx) return
        const ctx = new AudioCtx()
        try {
          const decoded = await ctx.decodeAudioData(buf.slice(0))
          if (cancelled) return
          const ch = decoded.getChannelData(0)
          const step = Math.max(1, Math.floor(ch.length / WAVEFORM_BARS))
          const computed: number[] = []
          let maxVal = 0.001
          for (let i = 0; i < WAVEFORM_BARS; i += 1) {
            const start = i * step
            const end = Math.min(ch.length, start + step)
            let peak = 0
            for (let j = start; j < end; j += 4) {
              const abs = Math.abs(ch[j] ?? 0)
              if (abs > peak) peak = abs
            }
            computed.push(peak)
            if (peak > maxVal) maxVal = peak
          }
          setPeaks(computed.map((v) => Math.max(0.08, v / maxVal)))
          setWaveformDecoded(true)
        } finally {
          void ctx.close().catch(() => {})
        }
      } catch {
        /* mantém fallback suave */
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [audioSrc])

  // Desenha waveform interativa em Canvas com cortes, trecho selecionado e playhead
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const rect = canvas.getBoundingClientRect()
    const width = Math.max(300, Math.floor(rect.width))
    const height = Math.max(88, Math.floor(rect.height))
    canvas.width = Math.floor(width * dpr)
    canvas.height = Math.floor(height * dpr)
    ctx.scale(dpr, dpr)

    ctx.clearRect(0, 0, width, height)

    const totalDur = Math.max(0.01, duration || track?.duration || 1)

    // Destaque do segmento ativo (trecho de letra ou corte)
    if (activeSegment) {
      const x1 = (activeSegment.start / totalDur) * width
      const x2 = (activeSegment.end / totalDur) * width
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)'
      ctx.fillRect(x1, 0, Math.max(2, x2 - x1), height)
    }

    // Marcadores sutis dos cortes musicais
    for (const cut of track?.cuts ?? []) {
      const x = (cut.start / totalDur) * width
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, height)
      ctx.stroke()
    }

    // Barras da forma de onda
    const barGap = 1.5
    const barW = Math.max(1.5, (width - barGap * peaks.length) / peaks.length)
    const midY = height / 2
    const playRatio = Math.max(0, Math.min(1, currentTime / totalDur))

    for (let i = 0; i < peaks.length; i += 1) {
      const x = i * (barW + barGap)
      const ratio = i / peaks.length
      const barH = Math.max(4, peaks[i]! * (height - 16))
      const played = ratio <= playRatio
      ctx.fillStyle = played ? '#f2f2f2' : '#6c6c6c'
      ctx.fillRect(x, midY - barH / 2, barW, barH)
    }

    // Linha do playhead
    const playX = playRatio * width
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(playX, 0)
    ctx.lineTo(playX, height)
    ctx.stroke()
  }, [peaks, currentTime, duration, track?.duration, track?.cuts, activeSegment])

  // Para automaticamente ao fim do segmento selecionado
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.playbackRate = playbackRate
  }, [playbackRate])

  const playRange = useCallback(
    (start: number, end: number, label: string, cueIndex?: number) => {
      const audio = audioRef.current
      if (!audio) return
      setActiveSegment({ start, end, label, cueIndex })
      audio.currentTime = Math.max(0, start)
      void audio.play().catch(() => {})
    },
    [],
  )

  const togglePlay = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) {
      void audio.play().catch(() => {})
    } else {
      audio.pause()
    }
  }, [])

  const stopPlayback = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.pause()
    audio.currentTime = 0
    setActiveSegment(null)
    setCurrentTime(0)
  }, [])

  function handleWaveformClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const audio = audioRef.current
    const canvas = canvasRef.current
    if (!audio || !canvas) return
    const rect = canvas.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const totalDur = duration || track?.duration || 0
    if (totalDur <= 0) return
    setActiveSegment(null)
    audio.currentTime = ratio * totalDur
    setCurrentTime(ratio * totalDur)
  }

  async function handleRunAnalysis() {
    if (isAnalysisRunning) return
    setAnalyzing(true)
    try {
      const res = await api.aiStudio.runMusicAnalysis(snapshot.run.id)
      onSnapshotChange(res.snapshot)
      const qc = res.snapshot.track?.musicQualityReport
      if (qc && !qc.passed) {
        onNotify(
          `Análise musical bloqueada pelo controle de qualidade: ${qc.summary}`,
          'error',
        )
      } else if (res.snapshot.run.productionState === 'failed') {
        onNotify(
          res.snapshot.run.errorMessage || 'A análise musical encontrou inconsistências que impedem avançar.',
          'error',
        )
      } else {
        const covPct =
          qc && qc.totalOfficialLines > 0
            ? ` · ${Math.round(qc.lyricsCoverageRatio * 100)}% da letra alinhada`
            : ''
        onNotify(
          `Análise musical concluída${covPct}.`,
        )
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
      try {
        const refreshed = await api.aiStudio.getWorkspace(snapshot.run.id)
        onSnapshotChange(refreshed)
      } catch {
        // Ignora erro secundário de refresh
      }
    } finally {
      setAnalyzing(false)
    }
  }

  async function handleExportCaptions(format: 'srt' | 'json') {
    setExportingFormat(format)
    try {
      const res = await api.aiStudio.exportCaptions({ runId: snapshot.run.id, format })
      onNotify(`Legenda exportada em ${format.toUpperCase()}: ${res.relativePath}`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setExportingFormat(null)
    }
  }

  async function handleSaveCue() {
    if (editingCueIndex == null) return
    setSavingCue(true)
    try {
      const startNum = Number(editStart)
      const endNum = Number(editEnd)
      const updated = await api.aiStudio.updateCaptionCue({
        runId: snapshot.run.id,
        cueIndex: editingCueIndex,
        text: editText,
        start: Number.isFinite(startNum) ? startNum : undefined,
        end: Number.isFinite(endNum) ? endNum : undefined,
      })
      onSnapshotChange(updated)
      setEditingCueIndex(null)
      onNotify('Trecho da letra atualizado.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingCue(false)
    }
  }

  const bpmAssessment = useMemo(
    () =>
      track?.bpmAssessment ??
      buildBpmAssessment({
        estimatedBpm: track?.estimatedBpm ?? null,
        sunoStyle: snapshot.run.sunoStyle,
        userCreativeNotes: snapshot.run.userCreativeNotes,
      }),
    [track?.bpmAssessment, track?.estimatedBpm, snapshot.run.sunoStyle, snapshot.run.userCreativeNotes],
  )
  const textBpmDetected = useMemo(
    () => extractBpmFromText(snapshot.run.sunoStyle, snapshot.run.userCreativeNotes),
    [snapshot.run.sunoStyle, snapshot.run.userCreativeNotes],
  )

  const qcReport = track?.musicQualityReport ?? null
  const musicProgress = snapshot.musicAnalysisProgress ?? null
  const activeMusicOp = findActiveOperation(snapshot, 'music_analysis')
  const isAnalysisRunning =
    analyzing ||
    (Boolean(activeMusicOp) && musicProgress?.stage !== 'completed') ||
    (snapshot.run.productionState === 'analyzing' &&
      !findActiveOperation(snapshot, 'creative_concepts') &&
      musicProgress?.stage !== 'completed') ||
    Boolean(
      snapshot.run.productionState === 'analyzing' && musicProgress &&
        musicProgress.stage !== 'completed' &&
        musicProgress.stage !== 'failed',
    )

  const cutsSummary = useMemo(() => {
    const cuts = track?.cuts ?? []
    let vocal = 0
    let spoken = 0
    let instrumental = 0
    let pauses = 0
    let review = 0
    for (const c of cuts) {
      const cls = classifyCutDisplay(c)
      if (cls.isUncertain || c.requiresReview) review += 1
      if (cls.isSpoken && !cls.isVocal) {
        spoken += 1
      } else if (cls.isVocal) {
        vocal += 1
      } else if (cls.isPause) {
        pauses += 1
        instrumental += 1
      } else {
        instrumental += 1
      }
    }
    return { total: cuts.length, vocal, spoken, instrumental, pauses, review }
  }, [track?.cuts])

  const visibleCuts = useMemo(() => {
    const cuts = track?.cuts ?? []
    return cuts
      .map((cut, idx) => ({ cut, idx, cutClass: classifyCutDisplay(cut) }))
      .filter(({ cut, cutClass }) => cutFilter === 'all' || cutClass.isUncertain || Boolean(cut.requiresReview))
  }, [track?.cuts, cutFilter])

  const captions = useMemo(() => track?.captions ?? [], [track?.captions])
  const visibleCaptions = useMemo(() => {
    if (lyricFilter === 'all') {
      return captions.map((cue, index) => ({ cue, index }))
    }
    // Heurística visual transparente para destacar cues muito curtos/longos quando o usuário filtra revisão
    return captions
      .map((cue, index) => ({ cue, index }))
      .filter(({ cue }) => cue.end - cue.start < 0.8 || cue.end - cue.start > 9.5 || cue.text.trim().length < 3)
  }, [captions, lyricFilter])

  if (!track) {
    return (
      <StudioEmptyState
        icon={<Music2 className="h-5 w-5 text-accent" />}
        title="Nenhum áudio master vinculado"
        description="Esta produção ainda não possui faixa master importada. Vincule o áudio ou execute a análise musical para extrair estrutura e letra alinhada."
        action={
          <StudioButton variant="primary" loading={analyzing} onClick={() => void handleRunAnalysis()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Executar análise musical
          </StudioButton>
        }
      />
    )
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Player principal + Waveform interativa */}
      <StudioPanel
        title={
          <span className="inline-flex items-center gap-2">
            <Music2 className="h-4 w-4 text-accent" />
            {track.name || snapshot.project.name}
          </span>
        }
        subtitle={
          waveformDecoded
            ? 'Forma de onda real decodificada do áudio master · Clique em qualquer ponto para reproduzir.'
            : 'Clique na linha do tempo ou em qualquer verso da letra para ouvir o trecho exato.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StudioButton
              variant="subtle"
              size="xs"
              loading={exportingFormat === 'srt'}
              disabled={captions.length === 0}
              onClick={() => void handleExportCaptions('srt')}
            >
              <Download className="h-3.5 w-3.5" />
              SRT
            </StudioButton>
            <StudioButton
              variant="subtle"
              size="xs"
              loading={exportingFormat === 'json'}
              disabled={captions.length === 0}
              onClick={() => void handleExportCaptions('json')}
            >
              <Download className="h-3.5 w-3.5" />
              JSON
            </StudioButton>
            <StudioButton
              variant="primary"
              size="xs"
              loading={isAnalysisRunning}
              disabled={isAnalysisRunning}
              onClick={() => void handleRunAnalysis()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {track.cuts.length > 0 ? 'Reanalisar música' : 'Analisar música'}
            </StudioButton>
          </div>
        }
      >
        {audioSrc ? (
          <audio
            ref={audioRef}
            src={audioSrc}
            muted={muted}
            preload="metadata"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration
              if (Number.isFinite(d) && d > 0) setDuration(d)
            }}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => {
              setIsPlaying(false)
              setActiveSegment(null)
            }}
            onTimeUpdate={(e) => {
              const now = e.currentTarget.currentTime
              setCurrentTime(now)
              if (activeSegment && now >= activeSegment.end) {
                e.currentTarget.pause()
                setActiveSegment(null)
              }
            }}
          />
        ) : null}

        {/* Canvas da forma de onda */}
        <div className="relative overflow-hidden rounded-lg border border-border-soft bg-cinema-stage p-2.5">
          <canvas
            ref={canvasRef}
            onClick={handleWaveformClick}
            className="block h-24 w-full cursor-pointer"
          />
          <div className="mt-2 flex items-center justify-between border-t border-border-soft/70 pt-1.5 font-mono text-xs tabular-nums text-muted">
            <span className="text-ivory">{formatTimecode(currentTime, true)}</span>
            {activeSegment ? (
              <span className="truncate px-2 font-sans text-gold">
                Reproduzindo trecho: {activeSegment.label} ({formatTimecode(activeSegment.start, true)} →{' '}
                {formatTimecode(activeSegment.end, true)})
              </span>
            ) : (
              <span className="font-sans text-muted">{track.audioAvailable ? 'Áudio master pronto' : 'Arquivo de áudio indisponível no disco'}</span>
            )}
            <span>{formatTimecode(duration || track.duration, true)}</span>
          </div>
        </div>

        {/* Controles de transporte */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <StudioButton
              variant="primary"
              size="sm"
              disabled={!audioSrc || !track.audioAvailable}
              onClick={togglePlay}
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? 'Pausar' : 'Reproduzir'}
            </StudioButton>
            <StudioButton
              variant="subtle"
              size="sm"
              disabled={!audioSrc}
              onClick={stopPlayback}
              title="Parar e voltar ao início"
            >
              <Square className="h-3 w-3" />
            </StudioButton>
            <StudioButton
              variant="ghost"
              size="sm"
              onClick={() => setMuted((m) => !m)}
              title={muted ? 'Ativar som' : 'Silenciar'}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </StudioButton>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-muted">
            <span className="mr-1">Velocidade:</span>
            {([0.75, 1, 1.25] as const).map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => setPlaybackRate(rate)}
                className={`rounded-md border px-2 py-1 text-xs tabular-nums transition-colors ${
                  playbackRate === rate
                    ? 'border-accent/40 bg-elevated font-semibold text-accent'
                    : 'border-transparent text-muted hover:bg-hover hover:text-text'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>
      </StudioPanel>

      {/* Progresso real em tempo real durante a análise musical */}
      {(isAnalysisRunning || musicProgress?.stage === 'failed') ? (
        <StudioPanel
          title={
            <span className="inline-flex items-center gap-2">
              {musicProgress?.stage === 'failed' ? (
                <ShieldAlert className="h-4 w-4 text-danger" />
              ) : (
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
              )}
              {musicProgress?.label || 'Analisando áudio'}
            </span>
          }
          subtitle={
            musicProgress?.detail ||
            'Executando separação vocal, transcrição musical, alinhamento da letra oficial e controle de qualidade automático.'
          }
          actions={
            musicProgress ? (
              <StudioStatusBadge
                compact
                label={
                  musicProgress.stage === 'failed'
                    ? 'Falha ou bloqueio'
                    : musicProgress.percent == null || musicProgress.indeterminate
                      ? 'Em processamento'
                      : `${Math.max(1, Math.min(100, Math.round(musicProgress.percent)))}%`
                }
                tone={musicProgress.stage === 'failed' ? 'danger' : 'active'}
                pulsing={musicProgress.stage !== 'failed'}
              />
            ) : null
          }
        >
          <div className="space-y-3" data-testid="music-analysis-live-progress">
            <div className="h-2 w-full overflow-hidden rounded-full bg-elevated">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  musicProgress?.stage === 'failed'
                    ? 'bg-danger'
                    : musicProgress?.percent == null || musicProgress?.indeterminate
                      ? 'bg-accent animate-pulse'
                      : 'bg-accent'
                }`}
                style={{
                  width:
                    musicProgress?.percent == null || musicProgress?.indeterminate
                      ? '100%'
                      : `${Math.max(6, Math.min(100, Math.round(musicProgress.percent)))}%`,
                }}
              />
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              {MUSIC_ANALYSIS_PIPELINE_STEPS.map((step) => {
                const completedSet = new Set(musicProgress?.completedStages ?? [])
                const isDone = completedSet.has(step.stage)
                const isCurrent = musicProgress?.stage === step.stage
                const isFailedHere =
                  musicProgress?.stage === 'failed' &&
                  !isDone &&
                  step.stage === 'verifying_sync'
                return (
                  <div
                    key={step.stage}
                    className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                      isFailedHere
                        ? 'border-danger/40 bg-danger-subtle/50 text-danger'
                        : isCurrent
                          ? 'border-accent/45 bg-accent-subtle/45 font-medium text-text'
                          : isDone
                            ? 'border-border-soft bg-elevated/60 text-muted'
                            : 'border-border-soft/50 bg-topbar/50 text-muted-2'
                    }`}
                  >
                    {isDone ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                    ) : isCurrent ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                    ) : isFailedHere ? (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-border-soft" />
                    )}
                    <span className="truncate">{step.label}</span>
                  </div>
                )
              })}
            </div>
          </div>
        </StudioPanel>
      ) : null}

      {/* Agente de Controle de Qualidade Musical */}
      {qcReport && !isAnalysisRunning ? (
        qcReport.passed ? (
          <div
            data-testid="music-qc-passed-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/30 bg-success/10 px-4 py-2.5 text-xs"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 shrink-0 text-success" />
              <div className="min-w-0">
                <span className="font-medium text-text">
                  Controle de qualidade musical aprovado ({qcReport.score}/100)
                </span>
                <span className="ml-2 text-muted">
                  {qcReport.totalOfficialLines > 0
                    ? `${qcReport.matchedLinesCount}/${qcReport.totalOfficialLines} versos alinhados (${Math.round(qcReport.lyricsCoverageRatio * 100)}%)`
                    : `${captions.length} legendas sincronizadas`}
                  {qcReport.firstCaptionStartSec != null
                    ? ` · 1º vocal em ${formatTimecode(qcReport.firstCaptionStartSec, true)}`
                    : ''}
                  {qcReport.lastCaptionEndSec != null
                    ? ` · Último vocal em ${formatTimecode(qcReport.lastCaptionEndSec, true)}`
                    : ''}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              {qcReport.modelUsed ? (
                <span className="rounded-md border border-border-soft bg-elevated px-2 py-0.5 font-mono">
                  Whisper {qcReport.modelUsed}
                </span>
              ) : null}
              {qcReport.vocalSeparationMode ? (
                <span className="rounded-md border border-border-soft bg-elevated px-2 py-0.5">
                  {qcReport.vocalSeparationMode === 'demucs'
                    ? 'Separação Demucs'
                    : qcReport.vocalSeparationMode === 'dsp_center_vocal'
                      ? 'Isolamento vocal DSP'
                      : 'Áudio master'}
                </span>
              ) : null}
              {qcReport.retryAttemptsExecuted ? (
                <span className="rounded-md border border-accent/25 bg-accent-subtle/60 px-2 py-0.5 text-accent">
                  {qcReport.retryAttemptsExecuted}{' '}
                  {qcReport.retryAttemptsExecuted === 1 ? 'refinamento automático' : 'refinamentos automáticos'}
                </span>
              ) : null}
            </div>
          </div>
        ) : (
          <StudioPanel
            title={
              <span className="inline-flex items-center gap-2 text-danger">
                <ShieldAlert className="h-4 w-4" />
                Controle de qualidade musical bloqueou o avanço ({qcReport.score}/100)
              </span>
            }
            subtitle={qcReport.summary}
            actions={
              <StudioButton
                variant="primary"
                size="xs"
                loading={isAnalysisRunning}
                onClick={() => void handleRunAnalysis()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reexecutar análise
              </StudioButton>
            }
          >
            <div className="space-y-2" data-testid="music-qc-failed-diagnostics">
              {qcReport.issues.map((issue, idx) => (
                <div
                  key={`${issue.code}-${idx}`}
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                    issue.severity === 'error'
                      ? 'border-danger/35 bg-danger-subtle/50 text-danger'
                      : 'border-warning/35 bg-warning-subtle/50 text-warning'
                  }`}
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium">{issue.message}</div>
                    {issue.startSec != null || issue.endSec != null ? (
                      <div className="mt-0.5 font-mono text-xs tabular-nums opacity-85">
                        Trecho: {formatTimecode(issue.startSec ?? 0, true)} →{' '}
                        {formatTimecode(issue.endSec ?? track.duration, true)}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </StudioPanel>
        )
      ) : null}

      {/* Interpretação musical autoral produzida pela IA selecionada */}
      {track.musicalInterpretation && !isAnalysisRunning ? (
        <StudioPanel
          title="Interpretação musical da IA"
          subtitle={`Autoria: ${track.musicalInterpretation.provenance.provider.toUpperCase()} · ${
            track.musicalInterpretation.provenance.canonicalModel ||
            track.musicalInterpretation.provenance.requestedModel ||
            'modelo padrão'
          }${
            track.musicalInterpretation.provenance.audioInputMode === 'structured_evidence_only'
              ? ' · sobre evidências acústicas medidas + letra + Style (sem áudio bruto)'
              : ''
          }`}
          actions={
            <StudioStatusBadge
              compact
              tone="success"
              label={
                track.musicalInterpretation.provenance.cacheHit
                  ? 'Cache validado'
                  : track.musicalInterpretation.provenance.durationMs != null
                    ? `${(track.musicalInterpretation.provenance.durationMs / 1000).toFixed(1)}s`
                    : 'Concluída'
              }
            />
          }
        >
          <div className="space-y-4 text-xs" data-testid="music-ai-interpretation-panel">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div className="rounded-lg border border-border-soft bg-topbar/70 p-3">
                <div className="mb-1 text-xs font-semibold text-text">Significado e mensagem central</div>
                <p className="leading-relaxed text-muted">
                  {track.musicalInterpretation.interpretation.meaningAndCentralMessage}
                </p>
              </div>
              <div className="rounded-lg border border-border-soft bg-topbar/70 p-3">
                <div className="mb-1 text-xs font-semibold text-text">Arco narrativo e emocional</div>
                <p className="leading-relaxed text-muted">
                  {track.musicalInterpretation.interpretation.narrativeAndEmotionalArc}
                </p>
              </div>
              <div className="rounded-lg border border-border-soft bg-topbar/70 p-3">
                <div className="mb-1 text-xs font-semibold text-text">Relação vocal × instrumental</div>
                <p className="leading-relaxed text-muted">
                  {track.musicalInterpretation.interpretation.vocalInstrumentalRelationship}
                </p>
              </div>
            </div>

            {track.musicalInterpretation.interpretation.sections.length > 0 ? (
              <div>
                <div className="mb-2 text-xs font-semibold text-text">
                  Estrutura temporal interpretada ({track.musicalInterpretation.interpretation.sections.length} seções)
                </div>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {track.musicalInterpretation.interpretation.sections.map((sec, idx) => (
                    <div
                      key={`${sec.name}-${idx}`}
                      className="rounded-lg border border-border-soft bg-elevated/40 px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-text">{sec.name}</span>
                        <span className="font-mono text-xs tabular-nums text-muted">
                          {formatTimecode(sec.startSec, true)} → {formatTimecode(sec.endSec, true)}
                        </span>
                      </div>
                      <div className="mt-1 text-muted">{sec.emotionalIntent}</div>
                      <div className="mt-1 text-muted-2">
                        Energia: <strong className="text-text">{sec.energyLevel}</strong> · Papel:{' '}
                        <strong className="text-text">{sec.vocalRole}</strong> · P05: {sec.p05CoverageHint}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {track.musicalInterpretation.interpretation.uncertainties.length > 0 ? (
              <StudioCollapsible
                title={`Incertezas explícitas e limites de observação (${track.musicalInterpretation.interpretation.uncertainties.length})`}
              >
                <ul className="list-disc space-y-1 pl-4 text-muted">
                  {track.musicalInterpretation.interpretation.uncertainties.map((u, idx) => (
                    <li key={idx}>{u}</li>
                  ))}
                </ul>
              </StudioCollapsible>
            ) : null}
          </div>
        </StudioPanel>
      ) : null}

      {/* Métricas musicais */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <StudioMetricTile label="Duração" value={formatTimecode(duration || track.duration)} />
        <StudioMetricTile
          label="Andamento (BPM)"
          value={bpmAssessment.displayValue}
          hint={bpmAssessment.displayHint}
          tone={bpmAssessment.confidence === 'ambiguous_tempo' ? 'warning' : 'neutral'}
        />
        <StudioMetricTile
          label="Intervalos preliminares"
          value={cutsSummary.total}
          hint="Mapa temporal · P05 decide geração"
        />
        <StudioMetricTile
          label="Canto / Fala"
          value={cutsSummary.spoken > 0 ? `${cutsSummary.vocal} / ${cutsSummary.spoken}` : cutsSummary.vocal}
          tone="active"
          hint={
            cutsSummary.spoken > 0
              ? `${cutsSummary.vocal} canto · ${cutsSummary.spoken} fala (preliminar)`
              : 'Elegíveis · P05 decide LipSync'
          }
        />
        <StudioMetricTile
          label="Instrumental / Revisar"
          value={cutsSummary.review > 0 ? `${cutsSummary.instrumental} / ${cutsSummary.review}` : cutsSummary.instrumental}
          tone={cutsSummary.review > 0 ? 'warning' : 'info'}
          hint={
            cutsSummary.review > 0
              ? `${cutsSummary.review} trecho(s) para escuta humana`
              : 'Transições, solo e coda (P05)'
          }
        />
        <StudioMetricTile
          label="Letra alinhada"
          value={
            qcReport && qcReport.totalOfficialLines > 0
              ? `${qcReport.matchedLinesCount}/${qcReport.totalOfficialLines}`
              : `${captions.length} linhas`
          }
          hint={
            qcReport && qcReport.firstCaptionStartSec != null
              ? `1º vocal ${formatTimecode(qcReport.firstCaptionStartSec, true)} · revisar áudio`
              : track.lowConfidenceCueCount > 0
                ? `${track.lowConfidenceCueCount} para conferir`
                : 'Sincronia automática (conferir)'
          }
          tone={
            qcReport && !qcReport.passed
              ? 'warning'
              : track.lowConfidenceCueCount > 0
                ? 'warning'
                : 'success'
          }
        />
      </section>

      {/* Grade 2 colunas: Estrutura musical + Letra alinhada interativa */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Estrutura musical e cortes */}
        <div className="lg:col-span-5">
          <StudioPanel
            title={
              <span className="inline-flex items-center gap-2">
                <Scissors className="h-4 w-4 text-accent" />
                Intervalos musicais preliminares ({track.cuts.length})
              </span>
            }
            subtitle="Classificação temporal preliminar (P05 decide quais trechos viram vídeo). Clique em qualquer trecho para ouvir."
            actions={
              track.cuts.length > 0 ? (
                <StudioSegmentedControl
                  size="xs"
                  value={cutFilter}
                  onChange={setCutFilter}
                  options={[
                    { value: 'all', label: 'Todos', count: cutsSummary.total },
                    { value: 'review', label: 'Revisar', count: cutsSummary.review },
                  ]}
                />
              ) : undefined
            }
            flush
          >
            {visibleCuts.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted">
                {track.cuts.length === 0
                  ? 'Execute a análise musical para mapear canto, fala, transições e trechos instrumentais.'
                  : 'Nenhum intervalo marcado para revisão neste filtro.'}
              </div>
            ) : (
              <div className="max-h-[460px] divide-y divide-border-soft overflow-y-auto">
                {visibleCuts.map(({ cut, idx, cutClass }) => {
                  const isActive =
                    activeSegment &&
                    Math.abs(activeSegment.start - cut.start) < 0.05 &&
                    Math.abs(activeSegment.end - cut.end) < 0.05
                  const isPlayingNow = currentTime >= cut.start && currentTime < cut.end && isPlaying
                  const durSec = Math.max(0, cut.end - cut.start)
                  const subCount = cut.subEvents?.length ?? 0

                  return (
                    <button
                      key={cut.id || idx}
                      type="button"
                      title={cut.classificationEvidence || cutClass.engineHint}
                      onClick={() => playRange(cut.start, cut.end, cut.label || `Corte ${idx + 1}`)}
                      className={`flex w-full items-start justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                        isActive || isPlayingNow
                          ? 'bg-accent-subtle/40'
                          : 'hover:bg-hover/45'
                      }`}
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-elevated text-xs font-semibold tabular-nums text-muted">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-text">
                            {cut.label || `Segmento ${idx + 1}`}
                          </div>
                          <div className="text-xs tabular-nums text-muted-2">
                            {formatTimecode(cut.start, true)} → {formatTimecode(cut.end, true)} ({durSec.toFixed(1)}s)
                            {cut.timingSpec?.workflowInjectedDurationSec
                              ? ` · LTX ${cut.timingSpec.workflowInjectedDurationSec}s`
                              : ''}
                          </div>
                          {cut.reason ? (
                            <div className="mt-0.5 line-clamp-2 text-xs text-muted">
                              {cut.reason}
                              {subCount > 0 ? ` (${subCount} sub-evento${subCount > 1 ? 's' : ''})` : ''}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <StudioStatusBadge
                        compact
                        label={cutClass.badgeLabel}
                        tone={cutClass.badgeTone}
                      />
                    </button>
                  )
                })}
              </div>
            )}
          </StudioPanel>
        </div>

        {/* Letra alinhada clicável */}
        <div className="lg:col-span-7">
          <StudioPanel
            title={`Letra alinhada (${captions.length})`}
            subtitle="Alinhamento automático com controle de qualidade · Clique em um verso para ouvir (edição manual opcional)."
            actions={
              <StudioSegmentedControl
                size="xs"
                value={lyricFilter}
                onChange={setLyricFilter}
                options={[
                  { value: 'all', label: 'Todas', count: captions.length },
                  {
                    value: 'flagged',
                    label: 'Revisar',
                    count: track.lowConfidenceCueCount,
                  },
                ]}
              />
            }
            flush
          >
            {visibleCaptions.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted">
                {captions.length === 0
                  ? 'Nenhuma legenda alinhada ainda. Execute a análise musical para alinhar a letra oficial.'
                  : 'Nenhum trecho suspeito encontrado neste filtro.'}
              </div>
            ) : (
              <div className="max-h-[460px] divide-y divide-border-soft overflow-y-auto">
                {visibleCaptions.map(({ cue, index }) => {
                  const isEditing = editingCueIndex === index
                  const isActiveCue =
                    activeSegment?.cueIndex === index ||
                    (isPlaying && currentTime >= cue.start && currentTime <= cue.end)

                  if (isEditing) {
                    return (
                      <div key={index} className="space-y-2 bg-elevated/70 px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="text-xs text-muted">
                            Início (s):
                            <input
                              type="number"
                              step="0.05"
                              value={editStart}
                              onChange={(e) => setEditStart(e.target.value)}
                              className="ml-1.5 h-8 w-20 rounded-md border border-border-soft bg-input px-2 text-xs tabular-nums text-text"
                            />
                          </label>
                          <label className="text-xs text-muted">
                            Fim (s):
                            <input
                              type="number"
                              step="0.05"
                              value={editEnd}
                              onChange={(e) => setEditEnd(e.target.value)}
                              className="ml-1.5 h-8 w-20 rounded-md border border-border-soft bg-input px-2 text-xs tabular-nums text-text"
                            />
                          </label>
                        </div>
                        <input
                          type="text"
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus:border-accent"
                        />
                        <div className="flex justify-end gap-2">
                          <StudioButton
                            variant="ghost"
                            size="xs"
                            onClick={() => setEditingCueIndex(null)}
                          >
                            <X className="h-3 w-3" />
                            Cancelar
                          </StudioButton>
                          <StudioButton
                            variant="primary"
                            size="xs"
                            loading={savingCue}
                            onClick={() => void handleSaveCue()}
                          >
                            <Check className="h-3 w-3" />
                            Salvar
                          </StudioButton>
                        </div>
                      </div>
                    )
                  }

                  return (
                    <div
                      key={index}
                      onClick={() => playRange(cue.start, cue.end, cue.text, index)}
                      className={`group flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 transition-colors ${
                        isActiveCue ? 'bg-accent-subtle/45' : 'hover:bg-hover/40'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-xs font-medium tabular-nums ${
                            isActiveCue
                              ? 'bg-accent text-on-accent'
                              : 'border border-border-soft bg-elevated text-muted'
                          }`}
                        >
                          {formatTimecode(cue.start, true)}
                        </span>
                        <span className="truncate text-xs text-text">{cue.text}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-xs tabular-nums text-muted">
                          {(cue.end - cue.start).toFixed(1)}s
                        </span>
                        <button
                          type="button"
                          title="Editar texto e tempos"
                          onClick={(e) => {
                            e.stopPropagation()
                            setEditingCueIndex(index)
                            setEditText(cue.text)
                            setEditStart(cue.start.toFixed(2))
                            setEditEnd(cue.end.toFixed(2))
                          }}
                          className="rounded p-1 text-muted-2 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-hover hover:text-text"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </StudioPanel>
        </div>
      </div>

      {/* Detalhes técnicos em painel expansível */}
      <StudioCollapsible
        title="Detalhes técnicos do áudio e metadados"
        subtitle={fileBasename(track.originalPath)}
        badge={
          track.lowConfidenceCueCount > 0 ? (
            <StudioStatusBadge
              compact
              label={`${track.lowConfidenceCueCount} avisos`}
              tone="warning"
            />
          ) : undefined
        }
      >
        <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Arquivo original</dt>
            <dd className="mt-0.5 break-all font-mono text-xs text-text">{track.originalPath}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Avaliação de andamento (BPM)</dt>
            <dd className="mt-0.5 text-text">{bpmAssessment.summaryNote}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Estilo / Gênero (Suno Style){textBpmDetected ? ` · ${textBpmDetected} BPM declarado` : ''}</dt>
            <dd className="mt-0.5 text-text">{snapshot.run.sunoStyle || 'Não informado'}</dd>
          </div>
          {track.lowConfidenceCueCount > 0 ? (
            <div className="sm:col-span-2 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-subtle/50 px-3 py-2 text-xs text-warning">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              Existem {track.lowConfidenceCueCount} trechos com baixa confiança de alinhamento automático. Use o filtro &ldquo;Revisar&rdquo; acima para conferir.
            </div>
          ) : null}
        </dl>
      </StudioCollapsible>
    </div>
  )
}
