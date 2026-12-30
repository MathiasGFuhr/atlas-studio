import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, Copy, FolderOpen, FolderSearch, GripVertical, ImagePlus, Music2, Plus, Sparkles, Trash2, UserCheck } from 'lucide-react'
import type { Channel, ChannelVideo, ChannelVideoStatus, TitleStrengthAnalysis } from '@shared/types'
import { channelCalendarPath, channelVideoPath, sortPublishedChannelVideos, parseDateKey, toDateKey, todayDateKey } from '@shared/channelVideos'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { AtlasAiSelect } from '../components/AtlasAiSelect'
import { Button } from '../components/Button'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input } from '../components/Input'
import { Textarea } from '../components/Textarea'
import { Select } from '../components/Select'
import { Card } from '../components/Card'
import { StatusBadge } from '../components/StatusBadge'
import { getAtlasApi } from '../lib/api'
import { useAtlasAiProviders } from '../hooks/useAtlasAiProviders'
import { useToast } from '../components/Toast'
import { TitleScoreBadge, TitleScorePanel } from '../components/TitleScore'
import { ShortPublicationRoute } from '../components/shorts/ShortPublicationRoute'
import { ReleaseTextsBox } from '../components/production/ReleasePackage'
import { applyReleaseFillToCalendarForm } from '../components/production/releaseAutoFill'
import { PublicationDatePicker } from '../components/production/PublicationDatePicker'
import { formatBrazilianDate } from '../components/production/publicationDateCalendar'
import { applyOptimisticVideoMove, resolveCalendarDropDecision } from '../lib/channelCalendarDrag'
import { notifyVideosChanged, onVideosChanged } from '../lib/videoEvents'
import { notifyChannelsChanged } from '../lib/channelEvents'
import { notifyProjectsChanged } from '../lib/projectEvents'
import { projectPath } from '../lib/environments'
import { cn } from '../lib/utils'

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

function monthLabel(year: number, month: number): string {
  const label = new Date(year, month, 1).toLocaleDateString('pt-BR', {
    month: 'long',
    year: 'numeric',
  })
  return label.charAt(0).toUpperCase() + label.slice(1)
}

function ChannelVideoSummaryCard({
  video,
  channelType,
  onEdit,
  onOpenProject,
}: {
  video: ChannelVideo
  channelType: Channel['channelType']
  onEdit: () => void
  onOpenProject?: () => void
}) {
  return (
    <Card className="flex gap-3" padding="sm">
      <div className="h-20 w-[142px] shrink-0 overflow-hidden rounded-lg border border-border-soft bg-elevated">
        {video.thumbnailDataUrl ? (
          <img src={video.thumbnailDataUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-2">
            <ImagePlus className="h-5 w-5" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-text">{video.title}</p>
        <p className="mt-1 text-xs text-muted">
          {new Date(`${video.scheduledDate}T00:00:00`).toLocaleDateString('pt-BR')}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <StatusBadge status={video.status} />
          {video.publicationKind === 'short' && <span className="rounded-md bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">Shorts</span>}
          <TitleScoreBadge score={video.titleScore} />
          {video.projectFolderPath ? (
            <span className="inline-flex items-center gap-1 text-xs text-muted">
              <FolderOpen className="h-3.5 w-3.5" />
              Pasta
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-2">
        <Button variant="secondary" className="h-9 px-3 text-xs" onClick={onEdit}>
          Editar
        </Button>
        {video.projectId && channelType === 'music' && onOpenProject ? (
          <Button variant="ghost" className="h-9 px-3 text-xs" onClick={onOpenProject}>
            Abrir projeto
          </Button>
        ) : null}
      </div>
    </Card>
  )
}

export function ChannelCalendarPage() {
  const { id, videoId } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push, pushError } = useToast()
  const titleAi = useAtlasAiProviders({ scopeKey: 'calendar-title-analysis' })
  const now = parseDateKey(searchParams.get('data') ?? '') ?? new Date()
  const openedFromRoute = useRef<string | null>(null)
  const publishedTab = searchParams.get('aba') === 'publicados'
  const [channel, setChannel] = useState<Channel | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [videos, setVideos] = useState<ChannelVideo[]>([])
  const [publishedVideos, setPublishedVideos] = useState<ChannelVideo[]>([])
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth())
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<ChannelVideo | null>(null)
  const [pendingThumb, setPendingThumb] = useState<string | null>(null)
  const [pendingThumbPreview, setPendingThumbPreview] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<ChannelVideo | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [analysis, setAnalysis] = useState<TitleStrengthAnalysis | null>(null)
  const [analyzedTitle, setAnalyzedTitle] = useState<string | null>(null)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [copied, setCopied] = useState<'title' | 'description' | null>(null)
  const [draggingVideo, setDraggingVideo] = useState<ChannelVideo | null>(null)
  const [dropTargetDate, setDropTargetDate] = useState<string | null>(null)
  const [movingVideoId, setMovingVideoId] = useState<string | null>(null)
  const [hoverMonthShift, setHoverMonthShift] = useState<-1 | 1 | null>(null)
  const draggingVideoRef = useRef<ChannelVideo | null>(null)
  const justDraggedRef = useRef(false)
  const monthShiftTimerRef = useRef<number | null>(null)
  const [form, setForm] = useState({
    title: '',
    description: '',
    scheduledDate: todayDateKey(),
    status: 'editando' as ChannelVideoStatus,
    projectFolderPath: null as string | null,
    thumbnailText: '',
    songTitle: '',
    artistName: '',
    eventName: '',
  })

  const cells = useMemo(() => {
    const first = new Date(year, month, 1)
    const startWeekday = first.getDay()
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const prevDays = new Date(year, month, 0).getDate()
    const items: Array<{ key: string; day: number; inMonth: boolean }> = []

    for (let i = startWeekday - 1; i >= 0; i -= 1) {
      const day = prevDays - i
      const date = new Date(year, month - 1, day)
      items.push({
        key: toDateKey(date.getFullYear(), date.getMonth(), day),
        day,
        inMonth: false,
      })
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      items.push({ key: toDateKey(year, month, day), day, inMonth: true })
    }
    let extra = 1
    while (items.length % 7 !== 0) {
      const date = new Date(year, month + 1, extra)
      items.push({
        key: toDateKey(date.getFullYear(), date.getMonth(), extra),
        day: extra,
        inMonth: false,
      })
      extra += 1
    }
    return items
  }, [year, month])

  const from = cells[0]?.key ?? toDateKey(year, month, 1)
  const to = cells[cells.length - 1]?.key ?? toDateKey(year, month, new Date(year, month + 1, 0).getDate())
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`

  const loadSeq = useRef(0)

  async function load() {
    if (!id) return
    const seq = ++loadSeq.current
    const [found, list, published] = await Promise.all([
      api.channels.get(id),
      api.videos.list({ channelId: id, from, to, excludeStatus: 'publicado' }),
      api.videos.list({ channelId: id, status: 'publicado' }),
    ])
    // Navegação rápida entre meses/canais: só a resposta mais recente vale.
    if (seq !== loadSeq.current) return
    setChannel(found)
    setVideos(list)
    setPublishedVideos(sortPublishedChannelVideos(published))
    setLoaded(true)
  }

  function setPublishedTab(open: boolean) {
    const next = new URLSearchParams(searchParams)
    if (open) next.set('aba', 'publicados')
    else next.delete('aba')
    setSearchParams(next, { replace: true })
  }

  useEffect(() => {
    void load().catch((error) => pushError(error, 'Não foi possível carregar o calendário do canal.'))
    return onVideosChanged(() => { void load().catch((error) => pushError(error, 'Não foi possível carregar o calendário.')) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, year, month])

  const targetDate = searchParams.get('data')
  useEffect(() => {
    const date = targetDate ? parseDateKey(targetDate) : null
    if (!date) return
    setYear(date.getFullYear())
    setMonth(date.getMonth())
  }, [targetDate])

  const videosByDate = useMemo(() => {
    const map = new Map<string, ChannelVideo[]>()
    for (const video of videos) {
      const list = map.get(video.scheduledDate) ?? []
      list.push(video)
      map.set(video.scheduledDate, list)
    }
    return map
  }, [videos])

  const monthVideos = useMemo(
    () => videos.filter((video) => video.scheduledDate.startsWith(monthPrefix)),
    [videos, monthPrefix],
  )

  useEffect(() => {
    return () => {
      if (monthShiftTimerRef.current !== null) {
        window.clearTimeout(monthShiftTimerRef.current)
      }
    }
  }, [])

  function clearMonthShiftHover() {
    if (monthShiftTimerRef.current !== null) {
      window.clearTimeout(monthShiftTimerRef.current)
      monthShiftTimerRef.current = null
    }
    setHoverMonthShift(null)
  }

  function handleMonthButtonDragOver(delta: -1 | 1, event: DragEvent) {
    if (!draggingVideoRef.current) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (hoverMonthShift === delta) return
    clearMonthShiftHover()
    setHoverMonthShift(delta)
    monthShiftTimerRef.current = window.setTimeout(() => {
      monthShiftTimerRef.current = null
      shiftMonth(delta)
      setHoverMonthShift(null)
    }, 550)
  }

  async function rescheduleVideoToDate(video: ChannelVideo, targetDateKey: string) {
    const decision = resolveCalendarDropDecision(video, targetDateKey)
    if (!decision.shouldMove || movingVideoId === video.id) return
    const snapshot = videos
    setMovingVideoId(video.id)
    setVideos((prev) => applyOptimisticVideoMove(prev, video, targetDateKey))
    try {
      const updated = await api.videos.update(video.id, { scheduledDate: targetDateKey })
      if (!updated) throw new Error('Vídeo não encontrado.')
      notifyVideosChanged()
      if (channel?.channelType === 'music') notifyProjectsChanged()
      push(`"${video.title}" movido para ${formatBrazilianDate(targetDateKey)}.`, 'success')
      await load()
    } catch (error) {
      setVideos(snapshot)
      pushError(error, 'Não foi possível mover o vídeo para esta data.')
    } finally {
      setMovingVideoId((curr) => (curr === video.id ? null : curr))
    }
  }

  function shiftMonth(delta: number) {
    const next = new Date(year, month + delta, 1)
    setYear(next.getFullYear())
    setMonth(next.getMonth())
  }

  function openCreate(dateKey?: string) {
    setEditing(null)
    setPendingThumb(null)
    setPendingThumbPreview(null)
    setAnalysis(null)
    setAnalyzedTitle(null)
    setAnalysisError(null)
    setForm({
      title: '',
      description: '',
      scheduledDate: dateKey ?? todayDateKey(),
      status: 'editando',
      projectFolderPath: null,
      thumbnailText: '',
      songTitle: '',
      artistName: '',
      eventName: '',
    })
    setModalOpen(true)
  }

  function openEdit(video: ChannelVideo) {
    setEditing(video)
    setPendingThumb(null)
    setPendingThumbPreview(null)
    setAnalysis(video.titleAnalysis ?? null)
    setAnalyzedTitle(video.titleAnalysis ? video.title : null)
    setAnalysisError(null)
    setForm({
      title: video.title,
      description: video.description,
      scheduledDate: video.scheduledDate,
      status: video.status === 'colocando' ? 'editando' : video.status,
      projectFolderPath: video.projectFolderPath ?? null,
      thumbnailText: '',
      songTitle: '',
      artistName: '',
      eventName: '',
    })
    setModalOpen(true)
  }

  function closeModal(options?: { publishedTab?: boolean }) {
    const showPublished = options?.publishedTab ?? publishedTab
    setModalOpen(false)
    openedFromRoute.current = null
    if (id && videoId) {
      navigate(channelCalendarPath(id, showPublished ? 'publicados' : undefined), { replace: true })
      return
    }
    setPublishedTab(showPublished)
  }

  function openExistingVideo(video: ChannelVideo) {
    if (!id) return
    const tab = video.status === 'publicado' ? 'publicados' : undefined
    if (videoId === video.id) {
      if (tab === 'publicados' && !publishedTab) setPublishedTab(true)
      openEdit(video)
      return
    }
    navigate(channelVideoPath(id, video.id, tab ? { tab } : undefined))
  }

  useEffect(() => {
    if (!videoId || !id) {
      openedFromRoute.current = null
      return
    }
    if (openedFromRoute.current === videoId) return
    let cancelled = false
    void (async () => {
      const video = await api.videos.get(videoId)
      if (cancelled) return
      if (!video || video.channelId !== id) {
        push('Vídeo não encontrado neste canal.', 'error')
        navigate(`/canais/${id}`, { replace: true })
        return
      }
      if (video.status === 'publicado') {
        setSearchParams((prev) => {
          if (prev.get('aba') === 'publicados') return prev
          const next = new URLSearchParams(prev)
          next.set('aba', 'publicados')
          return next
        }, { replace: true })
      } else {
        const parsed = video.scheduledDate.split('-').map(Number)
        const nextYear = parsed[0]
        const nextMonth = (parsed[1] ?? 1) - 1
        if (nextYear !== year || nextMonth !== month) {
          setYear(nextYear)
          setMonth(nextMonth)
        }
        setSearchParams((prev) => {
          if (!prev.has('aba')) return prev
          const next = new URLSearchParams(prev)
          next.delete('aba')
          return next
        }, { replace: true })
      }
      openEdit(video)
      openedFromRoute.current = videoId
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, id])

  async function pickThumb() {
    const file = await api.dialog.selectImage()
    if (!file) return
    const preview = await api.dialog.readImageDataUrl(file)
    setPendingThumbPreview(preview)
    if (editing) {
      try {
        const updated = await api.videos.setThumbnail(editing.id, file)
        if (updated) setEditing(updated)
        push('Thumbnail atualizada.', 'success')
        notifyVideosChanged()
        await load()
      } catch (error) {
        pushError(error, 'Falha ao salvar a thumbnail')
      }
      return
    }
    setPendingThumb(file)
  }

  async function copyField(key: 'title' | 'description', value: string, emptyMessage: string, successMessage: string) {
    const text = value.trim()
    if (!text) {
      push(emptyMessage, 'error')
      return
    }
    try {
      await api.system.copyText(text)
      setCopied(key)
      push(successMessage, 'success')
      window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 1800)
    } catch {
      push('Não foi possível copiar.', 'error')
    }
  }

  async function pickProjectFolder() {
    const folder = await api.dialog.selectFolder({
      title: 'Pasta do projeto',
      defaultPath:
        (channel?.folderPath && channel.folderExists !== false ? channel.folderPath : undefined) ||
        undefined,
    })
    if (!folder) return
    setForm((f) => ({ ...f, projectFolderPath: folder }))
    push('Pasta do projeto selecionada.', 'success')
  }

  async function linkArtistFolder() {
    if (!channel) return
    const folder = await api.dialog.selectFolder({
      title: channel.channelType === 'music' ? 'Pasta do artista' : 'Pasta do canal',
      defaultPath: channel.folderPath || undefined,
    })
    if (!folder) return
    try {
      const updated = await api.channels.update(channel.id, { folderPath: folder })
      if (updated) setChannel(updated)
      notifyChannelsChanged()
      push(
        channel.channelType === 'music' ? 'Pasta do artista vinculada.' : 'Pasta do canal vinculada.',
        'success',
      )
    } catch (error) {
      pushError(error, 'Falha ao vincular a pasta')
    }
  }

  async function openArtistFolder() {
    if (!channel?.folderPath) return
    try {
      await api.system.openPath(channel.folderPath)
    } catch (error) {
      pushError(error, 'Falha ao abrir a pasta')
    }
  }

  async function openProjectFolder() {
    if (!form.projectFolderPath) return
    try {
      await api.system.openPath(form.projectFolderPath)
    } catch (error) {
      pushError(error, 'Falha ao abrir a pasta')
    }
  }

  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const analyzeContextRef = useRef<{ open: boolean; videoId: string | null }>({
    open: false,
    videoId: null,
  })
  analyzeContextRef.current = { open: modalOpen, videoId: editing?.id ?? null }

  async function analyzeTitle() {
    if (!form.title.trim()) {
      push('Escreva o título antes de analisar.', 'error')
      return
    }
    const targetVideoId = editing?.id ?? null
    const targetTitle = form.title.trim()
    setAnalyzing(true)
    setAnalysisError(null)
    try {
      const result = await api.videos.analyzeTitle({
        title: targetTitle,
        description: form.description,
        channelId: channel?.id,
        channelName: channel?.name,
        projectType: channel?.channelType,
        videoId: editing?.id,
        thumbnailText: form.thumbnailText.trim() || undefined,
        songTitle: form.songTitle.trim() || undefined,
        artistName: form.artistName.trim() || undefined,
        eventName: form.eventName.trim() || undefined,
        recentChannelTitles: [...videos, ...publishedVideos]
          .filter((item) => item.id !== editing?.id)
          .map((item) => item.title)
          .filter(Boolean),
        ...(titleAi.provider ? { provider: titleAi.provider } : {}),
      })
      if (
        !analyzeContextRef.current.open ||
        analyzeContextRef.current.videoId !== targetVideoId
      ) {
        return
      }
      setAnalysis(result.analysis)
      setAnalyzedTitle(targetTitle)
      if (result.video) setEditing(result.video)
      push(`Força do título: ${result.analysis.score}/100`, 'success')
      notifyVideosChanged()
      await load()
    } catch (error) {
      if (
        !analyzeContextRef.current.open ||
        analyzeContextRef.current.videoId !== targetVideoId
      ) {
        return
      }
      setAnalysis(null)
      setAnalyzedTitle(null)
      const message = error instanceof Error ? error.message : 'Não foi possível analisar o título.'
      const failed = /não foi possível analisar o título/i.test(message)
        ? 'Não foi possível analisar o título.'
        : message
      setAnalysisError(failed)
      push(failed, 'error')
    } finally {
      setAnalyzing(false)
    }
  }

  async function save() {
    if (!id || savingRef.current) return
    if (!form.title.trim()) {
      push('O título do vídeo é obrigatório.', 'error')
      return
    }
    if (editing?.publicationKind === 'short' && (form.title.trim().length > 100 || !form.description.trim())) {
      push('Informe um título de até 100 caracteres e a descrição do Short.', 'error')
      return
    }
    if (!form.scheduledDate) {
      push('Escolha a data do vídeo.', 'error')
      return
    }
    savingRef.current = true
    setSaving(true)
    try {
      let saved: ChannelVideo
      if (editing) {
        const updated = await api.videos.update(editing.id, {
          title: form.title.trim(),
          description: form.description,
          scheduledDate: form.scheduledDate,
          status: form.status,
          projectFolderPath: form.projectFolderPath,
        })
        if (!updated) throw new Error('Vídeo não encontrado')
        saved = updated
        push(
          form.status === 'publicado'
            ? 'Vídeo publicado. Ele saiu do calendário e da agenda.'
            : 'Vídeo atualizado.',
          'success',
        )
      } else {
        saved = await api.videos.create({
          channelId: id,
          title: form.title.trim(),
          description: form.description,
          thumbnailPath: '',
          scheduledDate: form.scheduledDate,
          status: form.status,
          scriptId: null,
          projectFolderPath: form.projectFolderPath,
          songTitle: form.songTitle.trim() || null,
        })
        push(
          form.status === 'publicado'
            ? 'Vídeo publicado. Ele aparece só em vídeos publicados.'
            : channel?.channelType === 'music'
              ? 'Vídeo adicionado e vinculado ao projeto de Música.'
              : 'Vídeo adicionado ao calendário.',
          'success',
        )
      }
      if (pendingThumb) {
        const withThumb = await api.videos.setThumbnail(saved.id, pendingThumb)
        if (withThumb) saved = withThumb
      }
      if (analysis && analyzedTitle === form.title.trim()) {
        await api.videos.update(saved.id, {
          titleScore: analysis.score,
          titleAnalysis: analysis,
          titleAnalyzedAt: new Date().toISOString(),
        })
      }
      notifyVideosChanged()
      if (channel?.channelType === 'music') notifyProjectsChanged()
      closeModal({ publishedTab: form.status === 'publicado' })
      await load()
    } catch (error) {
      pushError(error, 'Falha ao salvar vídeo')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    try {
      await api.videos.remove(deleting.id)
      push(
        channel?.channelType === 'music'
          ? 'Agendamento removido. O projeto de Música foi mantido.'
          : 'Vídeo removido.',
        'success',
      )
      notifyVideosChanged()
      if (channel?.channelType === 'music') notifyProjectsChanged()
      setDeleting(null)
      closeModal()
      await load()
    } catch (error) {
      pushError(error, 'Falha ao remover vídeo')
    }
  }

  if (!loaded || !channel) {
    return (
      <PageShell>
        <PageHeader
          breadcrumb="Atlas / Canais"
          title={loaded ? 'Canal não encontrado' : 'Canal'}
          subtitle={loaded ? 'Esse canal não existe mais.' : 'Carregando calendário...'}
        />
        {loaded ? (
          <Button variant="secondary" onClick={() => navigate('/canais')}>
            Voltar aos canais
          </Button>
        ) : null}
        <ShortPublicationRoute />
      </PageShell>
    )
  }

  const thumbPreviewSrc = pendingThumbPreview || editing?.thumbnailDataUrl

  return (
    <PageShell>
      <ShortPublicationRoute />
      <div className="mb-2">
        <button
          type="button"
          onClick={() => navigate('/canais')}
          className="text-xs text-muted hover:text-text"
        >
          ← Voltar aos canais
        </button>
      </div>
      <PageHeader
        breadcrumb={`Atlas / Canais / ${channel.name}`}
        title={channel.name}
        subtitle="Planeje título, descrição e thumbnail — arraste qualquer vídeo entre os dias para reagendar."
      />

      <div data-tour="page-actions" className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Visão do canal"
          className="inline-flex rounded-lg border border-border-soft bg-topbar p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!publishedTab}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              !publishedTab ? 'bg-accent/15 text-ivory' : 'text-muted hover:text-text',
            )}
            onClick={() => setPublishedTab(false)}
          >
            <CalendarDays className="h-3.5 w-3.5" />
            Calendário
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={publishedTab}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              publishedTab ? 'bg-accent/15 text-ivory' : 'text-muted hover:text-text',
            )}
            onClick={() => setPublishedTab(true)}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Publicados
            {publishedVideos.length > 0 ? (
              <span className="rounded bg-elevated px-1.5 py-0.5 text-xs tabular-nums">
                {publishedVideos.length}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:text-text"
            onClick={() => navigate(`/canais/${channel.id}/identidade`)}
          >
            <UserCheck className="h-3.5 w-3.5" />
            Identidade Visual
          </button>
        </div>
        {publishedTab ? null : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              className={cn(
                'h-10 w-10 px-0',
                hoverMonthShift === -1 && 'border-accent bg-accent/15 text-accent',
              )}
              onClick={() => shiftMonth(-1)}
              onDragOver={(event) => handleMonthButtonDragOver(-1, event)}
              onDragLeave={clearMonthShiftHover}
              onDrop={(event) => {
                event.preventDefault()
                clearMonthShiftHover()
              }}
              aria-label="Mês anterior"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <div className="min-w-[180px] text-center text-sm font-semibold text-text">
              {monthLabel(year, month)}
            </div>
            <Button
              variant="secondary"
              className={cn(
                'h-10 w-10 px-0',
                hoverMonthShift === 1 && 'border-accent bg-accent/15 text-accent',
              )}
              onClick={() => shiftMonth(1)}
              onDragOver={(event) => handleMonthButtonDragOver(1, event)}
              onDragLeave={clearMonthShiftHover}
              onDrop={(event) => {
                event.preventDefault()
                clearMonthShiftHover()
              }}
              aria-label="Próximo mês"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button
              variant="secondary"
              icon={<FolderOpen className="h-4 w-4" />}
              onClick={() =>
                void (
                  channel.folderPath && channel.folderExists !== false
                    ? openArtistFolder()
                    : linkArtistFolder()
                )
              }
            >
              {channel.folderPath && channel.folderExists !== false ? 'Pasta' : 'Vincular pasta'}
            </Button>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => openCreate()}>
              Novo vídeo
            </Button>
          </div>
        )}
      </div>

      {publishedTab ? (
        <div className="space-y-6">
          {([{title:'Vídeos publicados',items:publishedVideos.filter(video=>video.publicationKind!=='short')},{title:'Shorts publicados',items:publishedVideos.filter(video=>video.publicationKind==='short')}]).map(group=><section key={group.title}>
            <h2 className="mb-3 text-sm font-semibold text-text">{group.title} <span className="ml-1 font-normal text-muted">{group.items.length}</span></h2>
            {!group.items.length?<p className="text-sm text-muted">Nenhuma publicação nesta categoria.</p>:<div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {group.items.map(video=>(
                <ChannelVideoSummaryCard
                  key={video.id}
                  video={video}
                  channelType={channel.channelType}
                  onEdit={() => openExistingVideo(video)}
                  onOpenProject={
                    video.projectId && channel.channelType === 'music'
                      ? () => navigate(projectPath('music', video.projectId!))
                      : undefined
                  }
                />
              ))}
            </div>}
          </section>)}
        </div>
      ) : (
        <>
      <Card padding="none" className="overflow-x-auto">
        <div className="min-w-[720px]">
        <div className="grid grid-cols-7 border-b border-border-soft bg-topbar/80">
          {WEEKDAYS.map((day) => (
            <div key={day} className="px-2 py-2.5 text-center text-xs font-medium text-muted">
              {day}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {cells.map((cell) => {
            const dayVideos = videosByDate.get(cell.key) ?? []
            const isToday = cell.key === todayDateKey()
            const isDropTarget =
              dropTargetDate === cell.key &&
              Boolean(draggingVideo) &&
              draggingVideo?.scheduledDate !== cell.key
            return (
              <div
                key={cell.key}
                data-calendar-day={cell.key}
                className={cn(
                  'min-h-[124px] border-b border-r border-border-soft p-2 text-left align-top transition-colors',
                  isDropTarget
                    ? 'bg-accent/12 ring-2 ring-inset ring-accent'
                    : cn('hover:bg-hover/45', !cell.inMonth && 'bg-topbar/40'),
                )}
                onDragOver={(event) => {
                  if (
                    !draggingVideoRef.current &&
                    !event.dataTransfer.types.includes('application/x-atlas-video-id')
                  ) {
                    return
                  }
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  if (dropTargetDate !== cell.key) setDropTargetDate(cell.key)
                }}
                onDragLeave={(event) => {
                  const related = event.relatedTarget as Node | null
                  if (related && event.currentTarget.contains(related)) return
                  setDropTargetDate((curr) => (curr === cell.key ? null : curr))
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  clearMonthShiftHover()
                  const draggedId =
                    event.dataTransfer.getData('application/x-atlas-video-id') ||
                    event.dataTransfer.getData('text/plain')
                  const dragged =
                    draggingVideoRef.current ??
                    videos.find((item) => item.id === draggedId) ??
                    null
                  draggingVideoRef.current = null
                  setDraggingVideo(null)
                  setDropTargetDate(null)
                  if (dragged) void rescheduleVideoToDate(dragged, cell.key)
                }}
                onClick={() => {
                  if (justDraggedRef.current) return
                  if (dayVideos.length === 0) openCreate(cell.key)
                }}
              >
                <div className="mb-2 flex items-center justify-between gap-1">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      openCreate(cell.key)
                    }}
                    className={cn(
                      'inline-flex h-6 w-6 items-center justify-center rounded-md text-xs tabular-nums',
                      isToday ? 'bg-accent font-semibold text-on-accent' : cell.inMonth ? 'text-text' : 'text-muted-2',
                    )}
                    aria-label={`Adicionar vídeo em ${cell.key}`}
                  >
                    {cell.day}
                  </button>
                  {isDropTarget ? (
                    <span className="rounded-md bg-accent px-1.5 py-0.5 text-xs font-semibold text-on-accent">
                      Soltar aqui
                    </span>
                  ) : null}
                </div>
                {dayVideos.map((video) => {
                  const isBeingDragged = draggingVideo?.id === video.id
                  const isSavingMove = movingVideoId === video.id
                  return (
                    <button
                      key={video.id}
                      type="button"
                      draggable={!isSavingMove}
                      data-video-id={video.id}
                      title="Clique para editar ou arraste para outro dia"
                      onDragStart={(event) => {
                        event.stopPropagation()
                        event.dataTransfer.effectAllowed = 'move'
                        event.dataTransfer.setData('application/x-atlas-video-id', video.id)
                        event.dataTransfer.setData('text/plain', video.id)
                        draggingVideoRef.current = video
                        setDraggingVideo(video)
                      }}
                      onDragEnd={() => {
                        justDraggedRef.current = true
                        window.setTimeout(() => {
                          justDraggedRef.current = false
                        }, 120)
                        draggingVideoRef.current = null
                        setDraggingVideo(null)
                        setDropTargetDate(null)
                        clearMonthShiftHover()
                      }}
                      className={cn(
                        'group relative mb-1.5 w-full cursor-grab overflow-hidden rounded-md border bg-elevated text-left transition-all active:cursor-grabbing',
                        isBeingDragged
                          ? 'scale-[0.98] border-accent/60 opacity-45'
                          : isSavingMove
                            ? 'border-accent/70 opacity-75'
                            : 'border-border-soft hover:border-border-strong',
                      )}
                      onClick={(event) => {
                        event.stopPropagation()
                        if (justDraggedRef.current) return
                        openExistingVideo(video)
                      }}
                    >
                      {video.thumbnailDataUrl ? (
                        <img
                          src={video.thumbnailDataUrl}
                          alt=""
                          draggable={false}
                          className="h-10 w-full object-cover"
                        />
                      ) : (
                        <div className="h-1 w-full" style={{ background: channel.color }} />
                      )}
                      <span
                        aria-hidden
                        className="pointer-events-none absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded bg-bg/75 text-muted opacity-0 transition-opacity group-hover:opacity-100"
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </span>
                      {video.publicationKind === 'short' && (
                        <p className="px-1.5 pt-1 text-xs font-medium text-info">Shorts</p>
                      )}
                      <p className="line-clamp-2 px-1.5 py-1 text-xs leading-tight text-text">{video.title}</p>
                      {video.titleScore != null ? (
                        <p className="px-1.5 pb-1 font-mono text-xs tabular-nums text-gold">{video.titleScore}</p>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
        </div>
      </Card>

      <div className="mt-6">
        <h2 className="mb-3 text-sm font-semibold text-text">Vídeos deste mês</h2>
        {monthVideos.length === 0 ? (
          <p className="text-sm text-muted">Nenhum vídeo neste mês. Clique em um dia para adicionar.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {monthVideos.map((video) => (
              <ChannelVideoSummaryCard
                key={video.id}
                video={video}
                channelType={channel.channelType}
                onEdit={() => openExistingVideo(video)}
                onOpenProject={
                  video.projectId && channel.channelType === 'music'
                    ? () => navigate(projectPath('music', video.projectId!))
                    : undefined
                }
              />
            ))}
          </div>
        )}
      </div>
        </>
      )}

      <Modal
        open={modalOpen}
        title={editing?.publicationKind === 'short' ? 'Editar Short' : editing ? 'Editar vídeo' : 'Novo vídeo'}
        size="lg"
        onClose={closeModal}
        footer={
          <>
            {editing ? (
              <Button
                variant="ghost"
                className="mr-auto"
                icon={<Trash2 className="h-4 w-4" />}
                onClick={() => setDeleting(editing)}
              >
                Excluir
              </Button>
            ) : null}
            {editing?.publicationKind === 'short' && editing.projectFolderPath ? (
              <Button variant="secondary" icon={<FolderOpen className="h-4 w-4" />}
                onClick={()=>void api.system.openPath(editing.projectFolderPath!).then(opened=>{if(!opened)push('Não foi possível abrir a pasta do Short.','error')}).catch(error=>pushError(error,'Não foi possível abrir a pasta do Short.'))}>
                Abrir pasta
              </Button>
            ) : null}
            {editing?.publicationKind === 'short' && editing.shortsExportPath ? (
              <Button
                variant="secondary"
                icon={<FolderOpen className="h-4 w-4" />}
                onClick={() => void api.system.openPath(editing.shortsExportPath!).then((opened) => {
                  if (!opened) push('Não foi possível abrir o arquivo do Short.', 'error')
                }).catch((error) => pushError(error, 'Não foi possível abrir o arquivo do Short.'))}
              >
                Abrir arquivo
              </Button>
            ) : null}
            {editing?.projectId && channel.channelType === 'music' ? (
              <Button
                variant="secondary"
                icon={<Music2 className="h-4 w-4" />}
                onClick={() => navigate(projectPath('music', editing.projectId!))}
              >
                Abrir projeto
              </Button>
            ) : null}
            <Button variant="secondary" disabled={saving} onClick={() => closeModal()}>
              Cancelar
            </Button>
            <Button disabled={saving} onClick={() => void save()}>
              {saving ? 'Salvando...' : 'Salvar'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-muted">Título</span>
              <Button
                type="button"
                variant="ghost"
                className="h-8 px-2 text-xs"
                icon={copied === 'title' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                onClick={() =>
                  void copyField('title', form.title, 'Escreva o título antes de copiar.', 'Título copiado.')
                }
              >
                Copiar
              </Button>
            </div>
            <Input
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              maxLength={editing?.publicationKind === 'short' ? 100 : undefined}
              placeholder="Título que vai no YouTube"
            />
          </div>
          {channel?.channelType === 'music' ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input
                label="Artista"
                value={form.artistName}
                onChange={(e) => setForm((f) => ({ ...f, artistName: e.target.value }))}
                placeholder="Opcional"
              />
              <Input
                label="Música"
                value={form.songTitle}
                onChange={(e) => setForm((f) => ({ ...f, songTitle: e.target.value }))}
                placeholder="Opcional"
              />
              <Input
                label="Evento / live"
                value={form.eventName}
                onChange={(e) => setForm((f) => ({ ...f, eventName: e.target.value }))}
                placeholder="Opcional"
              />
            </div>
          ) : null}
          {channel.channelType === 'music' && editing?.projectId && editing.publicationKind !== 'short' ? (
            <ReleaseTextsBox
              key={editing.projectId}
              projectId={editing.projectId}
              onUse={(patch) => {
                setForm((f) => {
                  const { next, changed } = applyReleaseFillToCalendarForm(f, patch)
                  return changed ? { ...f, ...next } : f
                })
                if (patch.reason === 'all') push('Título e descrição preenchidos. Confira e salve.', 'success')
                else if (patch.reason === 'description') push('Descrição atualizada. Confira e salve.', 'success')
              }}
            />
          ) : null}
          <Input
            label="Texto da thumbnail"
            value={form.thumbnailText}
            onChange={(e) => setForm((f) => ({ ...f, thumbnailText: e.target.value }))}
            placeholder="Opcional — se houver texto na arte"
          />
          <div className="flex flex-wrap items-center gap-2">
            <AtlasAiSelect
              providers={titleAi.providers}
              value={titleAi.provider}
              loading={titleAi.loading}
              disabled={analyzing}
              onChange={titleAi.setProvider}
              ariaLabel="Escolher IA para analisar a força do título"
            />
            <Button
              variant="secondary"
              className="h-9 px-3 text-xs"
              icon={<Sparkles className={`h-3.5 w-3.5 ${analyzing ? 'animate-pulse' : ''}`} />}
              onClick={() => void analyzeTitle()}
              disabled={analyzing}
            >
              {analyzing ? 'Analisando título...' : 'Analisar força do título'}
            </Button>
            {analysis ? <TitleScoreBadge score={analysis.score} /> : null}
          </div>
          <TitleScorePanel
            analysis={analysis}
            currentTitle={form.title}
            error={analysisError}
            onUseTitle={(title) => setForm((f) => ({ ...f, title }))}
          />
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-muted">Descrição</span>
              <Button
                type="button"
                variant="ghost"
                className="h-8 px-2 text-xs"
                icon={
                  copied === 'description' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />
                }
                onClick={() =>
                  void copyField(
                    'description',
                    form.description,
                    'Escreva a descrição antes de copiar.',
                    'Descrição copiada.',
                  )
                }
              >
                Copiar
              </Button>
            </div>
            <Textarea
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Descrição do vídeo"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PublicationDatePicker
              label="Data"
              value={form.scheduledDate}
              onChange={(nextDate) => setForm((f) => ({ ...f, scheduledDate: nextDate }))}
              channelId={id}
              channelName={channel?.name}
              currentVideoId={editing?.id}
              currentProjectId={editing?.projectId}
            />
            <Select
              label="Status"
              value={form.status}
              onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as ChannelVideoStatus }))}
              options={[
                { value: 'editando', label: 'Editando' },
                { value: 'agendando', label: 'Agendando' },
                { value: 'publicado', label: 'Publicado' },
              ]}
            />
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">Pasta do projeto</p>
            {form.projectFolderPath ? (
              <>
                <p className="mb-2 break-all rounded-lg border border-border-soft bg-elevated px-3 py-2 font-mono text-xs text-muted">
                  {form.projectFolderPath}
                </p>
                {editing?.projectFolderPath === form.projectFolderPath && editing.folderExists === false ? (
                  <p className="mb-2 text-xs text-warning">A pasta vinculada não foi encontrada no disco.</p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-9 px-3 text-xs"
                    icon={<FolderOpen className="h-3.5 w-3.5" />}
                    onClick={() => void openProjectFolder()}
                  >
                    Abrir pasta
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-9 px-3 text-xs"
                    icon={<FolderSearch className="h-3.5 w-3.5" />}
                    onClick={() => void pickProjectFolder()}
                  >
                    Alterar pasta
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-9 px-3 text-xs"
                    onClick={() => setForm((f) => ({ ...f, projectFolderPath: null }))}
                  >
                    Desvincular
                  </Button>
                </div>
              </>
            ) : (
              <Button
                type="button"
                variant="secondary"
                className="h-9 px-3 text-xs"
                icon={<FolderSearch className="h-3.5 w-3.5" />}
                onClick={() => void pickProjectFolder()}
              >
                Vincular pasta
              </Button>
            )}
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">Thumbnail</p>
            <div className="flex items-start gap-3">
              <div className="h-[90px] w-[160px] overflow-hidden rounded-lg border border-border-soft bg-cinema-stage">
                {thumbPreviewSrc ? (
                  <img
                    src={thumbPreviewSrc}
                    alt="Preview da thumbnail"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-muted-2">
                    <ImagePlus className="h-5 w-5" />
                  </div>
                )}
              </div>
              <Button variant="secondary" className="h-9 px-3 text-xs" onClick={() => void pickThumb()}>
                {pendingThumb || pendingThumbPreview ? 'Imagem selecionada' : 'Escolher thumb'}
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title={channel.channelType === 'music' ? 'Excluir agendamento?' : 'Excluir vídeo'}
        message={
          channel.channelType === 'music'
            ? `Excluir “${deleting?.title ?? ''}” do calendário? O projeto de Música será mantido.`
            : `Excluir “${deleting?.title ?? ''}” do calendário?`
        }
        confirmLabel="Excluir"
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleting(null)}
      />
    </PageShell>
  )
}
