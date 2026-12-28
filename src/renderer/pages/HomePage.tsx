import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Activity, ChevronDown, Plus } from 'lucide-react'
import type { AtlasTask, Channel, ChannelVideo, Project, ProjectType } from '@shared/types'
import type { FlowProjectCardSummary } from '@shared/flowVideo'
import type { MusicTrack } from '@shared/musicAnalysis'
import { dueDateState, pendingDueTodayCount, pendingTasksForHome } from '@shared/tasks'
import { buildHomeActivity } from '@shared/homeActivity'
import { buildHomeModuleStats } from '@shared/homeStats'
import {
  AGENDA_UPCOMING_VIDEO_LIMIT,
  channelCalendarPath,
  channelVideoPath,
  todayDateKey,
} from '@shared/channelVideos'
import { MUSIC_FLOW_STUDIO_PATH } from '@shared/workspaceCapabilities'
import { HomeRecentProjects } from '../components/home/HomeRecentProjects'
import { HomeUpcoming } from '../components/home/HomeUpcoming'
import { buildHomeRecentProjects } from '../lib/homeRecentProjects'
import type { ClipStates } from '@shared/projectClipState'
import { AtlasButton } from '../components/atlas'
import { HomeCalendarCard } from '../components/home/HomeCalendarCard'
import { HomeActivityCard } from '../components/home/HomeActivityCard'
import { HomeTasksCard } from '../components/home/HomeTasksCard'
import { LocalEnvironmentBanner } from '../components/home/LocalEnvironmentBanner'
import {
  EMPTY_PROJECT_FORM,
  ProjectEditorModal,
  type ProjectFormValues,
} from '../components/ProjectEditorModal'
import { getAtlasApi } from '../lib/api'
import {
  getCachedChannels,
  getCachedSettings,
  getCachedTasks,
} from '../lib/initialDataCache'
import { ENVIRONMENTS } from '../lib/environments'
import { notifyProjectsChanged, onProjectsChanged } from '../lib/projectEvents'
import { notifyTasksChanged, onTasksChanged } from '../lib/taskEvents'
import { onChannelsChanged } from '../lib/channelEvents'
import { onVideosChanged } from '../lib/videoEvents'
import { onSettingsChanged } from '../lib/settingsEvents'
import { useToast } from '../components/Toast'

function homeHello(now = new Date()): string {
  const hour = now.getHours()
  return hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite'
}

function homeDateLabel(now = new Date()): string {
  const formatted = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now)
  return formatted.charAt(0).toUpperCase() + formatted.slice(1)
}

export function HomePage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push, pushError } = useToast()

  const [projects, setProjects] = useState<Project[]>([])
  const [flowProjects, setFlowProjects] = useState<FlowProjectCardSummary[]>([])
  const [clipStates, setClipStates] = useState<ClipStates>({})
  const [homeLoading, setHomeLoading] = useState(true)
  const [loadErrors, setLoadErrors] = useState<string[]>([])
  const [activityOpen, setActivityOpen] = useState(false)
  const [tasks, setTasks] = useState<AtlasTask[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [tracks, setTracks] = useState<MusicTrack[]>([])
  const [upcomingVideos, setUpcomingVideos] = useState<ChannelVideo[]>([])
  const [publishedCount, setPublishedCount] = useState<number | null>(null)
  const [accountName, setAccountName] = useState('')
  const [createType, setCreateType] = useState<ProjectType | null>(null)
  const [form, setForm] = useState<ProjectFormValues>(EMPTY_PROJECT_FORM)
  const [saving, setSaving] = useState(false)
  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    const [music, flow, taskList, channelList, trackList, videoList, publishedTotal, settings, clips] =
      await Promise.allSettled([
        api.projects.list({ projectType: 'music' }),
        api.flowVideo.listProjectSummaries(),
        getCachedTasks(api),
        getCachedChannels(api),
        api.music.list(),
        api.videos.list({
          from: todayDateKey(),
          limit: AGENDA_UPCOMING_VIDEO_LIMIT,
          excludeStatus: 'publicado',
        }),
        api.videos.count({ status: 'publicado' }),
        getCachedSettings(api),
        Promise.resolve(api.projects.clipStates?.()),
      ])
    if (seq !== loadSeq.current) return
    const errors: string[] = []
    if (music.status === 'fulfilled') setProjects(music.value)
    else errors.push('Música')
    if (flow.status === 'fulfilled') setFlowProjects(flow.value)
    else errors.push('Atlas Flow')
    // Sem esta leitura os cards continuam abrindo no Flow.
    if (clips.status === 'fulfilled') setClipStates(clips.value ?? {})
    if (taskList.status === 'fulfilled') setTasks(taskList.value)
    else errors.push('Tarefas')
    if (channelList.status === 'fulfilled') setChannels(channelList.value)
    else errors.push('Canais')
    if (trackList.status === 'fulfilled') setTracks(trackList.value)
    else errors.push('Faixas')
    if (videoList.status === 'fulfilled') setUpcomingVideos(videoList.value)
    else errors.push('Agenda')
    if (publishedTotal.status === 'fulfilled') setPublishedCount(publishedTotal.value)
    else errors.push('Publicações')
    if (settings.status === 'fulfilled') {
      setAccountName(settings.value.accountName?.trim() ?? '')
    } else errors.push('Configurações')
    setLoadErrors(errors)
    setHomeLoading(false)
  }, [api])

  useEffect(() => {
    void load()
    let refreshTimer: ReturnType<typeof setTimeout> | null = null
    const refresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => {
        refreshTimer = null
        void load()
      }, 180)
    }
    const stopTasks = onTasksChanged(refresh)
    const stopProjects = onProjectsChanged(refresh)
    const stopVideos = onVideosChanged(refresh)
    const stopChannels = onChannelsChanged(refresh)
    const stopSettings = onSettingsChanged(() => {
      void getCachedSettings(api)
        .then((settings) => {
          setAccountName(settings.accountName?.trim() ?? '')
        })
        .catch(() => undefined)
    })
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      loadSeq.current += 1
      if (refreshTimer) clearTimeout(refreshTimer)
      stopTasks()
      stopProjects()
      stopVideos()
      stopChannels()
      stopSettings()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [api, load])

  const pending = tasks.filter((task) => task.status === 'pending')
  const pendingHome = pendingTasksForHome(tasks, 4)
  const todayCount = pendingDueTodayCount(tasks)
  const overdueCount = pending.filter((task) => dueDateState(task.dueDate) === 'overdue').length
  const recentProjects = useMemo(() => buildHomeRecentProjects(projects, flowProjects, clipStates), [projects, flowProjects, clipStates])
  const moduleStats = useMemo(
    () => buildHomeModuleStats({ projects, tracks, upcomingVideos }),
    [projects, tracks, upcomingVideos],
  )
  const activity = useMemo(
    () =>
      buildHomeActivity({
        projects,
        tasks,
        channels,
        tracks: moduleStats.tracks,
      }),
    [projects, moduleStats.tracks, tasks, channels],
  )

  function openCreate(type: ProjectType) {
    setCreateType(type)
    setForm(EMPTY_PROJECT_FORM)
  }

  async function saveProject() {
    if (!createType) return
    if (!form.name.trim()) {
      push('Informe o nome do projeto.', 'error')
      return
    }
    setSaving(true)
    try {
      const project = await api.projects.create({
        name: form.name.trim(),
        description: form.description.trim(),
        projectType: createType,
        channelId: form.channelId || null,
      })
      setCreateType(null)
      setForm(EMPTY_PROJECT_FORM)
      notifyProjectsChanged()
      navigate(`${ENVIRONMENTS[createType].projectsPath}/${project.id}`)
    } catch (error) {
      pushError(error, 'Falha ao criar projeto')
    } finally {
      setSaving(false)
    }
  }

  async function completeTask(task: AtlasTask) {
    try {
      await api.tasks.setStatus(task.id, 'completed')
      setTasks((current) =>
        current.map((item) =>
          item.id === task.id
            ? { ...item, status: 'completed', completedAt: new Date().toISOString() }
            : item,
        ),
      )
      notifyTasksChanged()
    } catch (error) {
      pushError(error, 'Falha ao atualizar tarefa')
    }
  }

  const createChannels = channels.filter((channel) => channel.channelType === createType)
  const tasksHint =
    overdueCount > 0
      ? `${overdueCount} atrasada${overdueCount === 1 ? '' : 's'}`
      : todayCount > 0
        ? `${todayCount} para hoje`
        : pending.length ? `${pending.length} pendente${pending.length === 1 ? '' : 's'}` : 'Em dia'

  return (
    <div className="relative h-full overflow-y-auto bg-bg">
      <div className="@container/home mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-border-soft pb-5">
          <div className="min-w-0">
            <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em] text-text">
              {homeHello()}{accountName ? `, ${accountName.split(/\s+/)[0]}` : ''}.
            </h1>
            <p className="mt-1 text-sm text-muted">{homeDateLabel()}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link to={MUSIC_FLOW_STUDIO_PATH} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-elevated px-3 text-sm font-semibold hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Atlas Flow</Link>
            <AtlasButton variant="primary" icon={<Plus aria-hidden className="h-4 w-4" />} onClick={() => openCreate('music')}>Novo projeto musical</AtlasButton>
          </div>
        </header>

        <LocalEnvironmentBanner />

        {loadErrors.some((name) => name !== 'Música' && name !== 'Atlas Flow') ? (
          <div role="status" className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-card px-4 py-3 text-sm text-muted">
            <span>Algumas informações estão indisponíveis: {loadErrors.filter((name) => name !== 'Música' && name !== 'Atlas Flow').join(', ')}.</span>
            <AtlasButton size="sm" onClick={() => void load()}>Tentar novamente</AtlasButton>
          </div>
        ) : null}

        <div className="grid grid-cols-1 items-start gap-7 @min-[900px]/home:grid-cols-[minmax(0,1fr)_minmax(18rem,20rem)] @min-[1120px]/home:grid-cols-[minmax(0,1fr)_minmax(19rem,22rem)]">
          <HomeRecentProjects projects={recentProjects} loading={homeLoading} failed={loadErrors.includes('Música') || loadErrors.includes('Atlas Flow')} onRetry={() => void load()} onNewMusic={() => openCreate('music')} />

          <HomeCalendarCard
            channels={channels}
            channelsLoading={homeLoading}
            onOpenChannel={(channelId) => navigate(channelCalendarPath(channelId))}
            onOpenVideo={(video) => navigate(channelVideoPath(video.channelId, video.id))}
          />

          <HomeUpcoming videos={upcomingVideos} publishedCount={publishedCount} loading={homeLoading} failed={loadErrors.includes('Agenda')} />

          <aside aria-label="Tarefas" className="flex min-w-0 flex-col gap-4">
            <div id="team-chat-incoming-slot" className="contents" />
            <HomeTasksCard
              tasks={pendingHome}
              loading={homeLoading}
              failed={loadErrors.includes('Tarefas')}
              hint={homeLoading ? 'Carregando…' : loadErrors.includes('Tarefas') ? 'Tarefas indisponíveis' : tasksHint}
              onToggle={(task) => void completeTask(task)}
              onOpenRelated={(path) => navigate(path)}
              onOpenAll={() => navigate('/tarefas')}
              onCreate={() => navigate('/tarefas')}
            />
          </aside>

          <section>
            <button
              type="button"
              aria-expanded={activityOpen}
              aria-controls="home-activity"
              onClick={() => setActivityOpen((open) => !open)}
              className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border-soft bg-card px-4 py-3 text-left hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Activity aria-hidden className="h-4 w-4 text-muted" />
              <span className="flex-1 text-sm font-medium">Atividade recente</span>
              <ChevronDown aria-hidden className={`h-4 w-4 text-muted ${activityOpen ? 'rotate-180' : ''}`} />
            </button>
            <div id="home-activity" hidden={!activityOpen} className="mt-3">
              {activityOpen ? <HomeActivityCard items={activity.slice(0, 8)} onOpen={(href) => navigate(href)} /> : null}
            </div>
          </section>
        </div>
      </div>

      <ProjectEditorModal
        open={Boolean(createType)}
        projectType={createType ?? 'music'}
        channels={createChannels}
        editing={null}
        form={form}
        saving={saving}
        onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
        onClose={() => setCreateType(null)}
        onSubmit={() => void saveProject()}
      />
    </div>
  )
}
