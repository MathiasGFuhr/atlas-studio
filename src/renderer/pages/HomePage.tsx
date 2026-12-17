import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Activity, CalendarDays, ChevronDown, Clock3, Plus } from 'lucide-react'
import type { AtlasTask, Channel, ChannelVideo, Project, ProjectType } from '@shared/types'
import type { FlowProjectCardSummary } from '@shared/flowVideo'
import type { MusicTrack } from '@shared/musicAnalysis'
import type { WorldClock } from '@shared/worldClocks'
import { normalizeWorldClocks } from '@shared/worldClocks'
import { dueDateState, pendingDueTodayCount, pendingTasksForHome } from '@shared/tasks'
import { buildHomeActivity } from '@shared/homeActivity'
import { buildHomeModuleStats } from '@shared/homeStats'
import {
  AGENDA_UPCOMING_VIDEO_LIMIT,
  channelCalendarPath,
  channelVideoPath,
  todayDateKey,
} from '@shared/channelVideos'
import { MUSIC_AI_STUDIO_PATH, MUSIC_FLOW_STUDIO_PATH } from '@shared/workspaceCapabilities'
import { useOptionalAiClipAccess } from '../hooks/useAiClipAccess'
import type { TeamChatPeer } from '@shared/account'
import { HomeStage } from '../components/home/HomeStage'
import { pickHomeFeatured, type HomeFeaturedProduction } from '../lib/homeFeatured'
import { pickProductionThumbnailPath } from '../components/aiStudio/studio/studioDomain'
import { HomeRecentProjects } from '../components/home/HomeRecentProjects'
import { HomeStudioTools } from '../components/home/HomeStudioTools'
import { HomeUpcoming } from '../components/home/HomeUpcoming'
import { buildHomeRecentProjects } from '../lib/homeRecentProjects'
import { AtlasButton } from '../components/atlas'
import { HomeCalendarCard } from '../components/home/HomeCalendarCard'
import { HomeMarketsCard } from '../components/home/HomeMarketsCard'
import { HomeActivityCard } from '../components/home/HomeActivityCard'
import { HomeTasksCard } from '../components/home/HomeTasksCard'
import { notifySettingsChanged } from '../lib/settingsEvents'
import {
  EMPTY_PROJECT_FORM,
  ProjectEditorModal,
  type ProjectFormValues,
} from '../components/ProjectEditorModal'
import { getAtlasApi } from '../lib/api'
import {
  getCachedChannels,
  getCachedOnlinePeers,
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
  const { unlocked: aiClipUnlocked } = useOptionalAiClipAccess()

  const [projects, setProjects] = useState<Project[]>([])
  const [flowProjects, setFlowProjects] = useState<FlowProjectCardSummary[]>([])
  const [homeLoading, setHomeLoading] = useState(true)
  const [loadErrors, setLoadErrors] = useState<string[]>([])
  const [detail, setDetail] = useState<'calendar' | 'activity' | 'clocks' | null>(null)
  const [tasks, setTasks] = useState<AtlasTask[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [tracks, setTracks] = useState<MusicTrack[]>([])
  const [upcomingVideos, setUpcomingVideos] = useState<ChannelVideo[]>([])
  const [publishedCount, setPublishedCount] = useState<number | null>(null)
  const [chatOnline, setChatOnline] = useState<TeamChatPeer[]>([])
  const [accountName, setAccountName] = useState('')
  const [worldClocks, setWorldClocks] = useState<WorldClock[]>([])
  const [createType, setCreateType] = useState<ProjectType | null>(null)
  const [form, setForm] = useState<ProjectFormValues>(EMPTY_PROJECT_FORM)
  const [saving, setSaving] = useState(false)
  const [savingClocks, setSavingClocks] = useState(false)
  const [featured, setFeatured] = useState<HomeFeaturedProduction | null>(null)
  const loadSeq = useRef(0)

  // Produção em destaque do palco. Só lê do Clipe com IA após o acesso ser liberado na sessão.
  useEffect(() => {
    if (!aiClipUnlocked) {
      setFeatured(null)
      return
    }
    let cancelled = false
    void api.aiStudio
      .listHub()
      .then(async (hub) => {
        if (cancelled) return
        const picked = pickHomeFeatured(hub.runs)
        setFeatured(picked)
        if (!picked) return
        try {
          const [workspace, artistCards] = await Promise.all([
            api.aiStudio.getWorkspace(picked.runId),
            api.aiStudio.listArtistIdentities().catch(() => []),
          ])
          if (cancelled || !workspace) return
          const artistCard = workspace.project.channelId
            ? artistCards.find((card) => card.channelId === workspace.project.channelId) ?? null
            : null
          const cinemaThumb = pickProductionThumbnailPath(workspace, artistCard)
          if (cinemaThumb) {
            setFeatured((current) =>
              current && current.runId === picked.runId
                ? { ...current, thumbnailPath: cinemaThumb }
                : current,
            )
          }
        } catch {
          // Conserva os dados do resumo mesmo sem miniatura.
        }
      })
      .catch(() => {
        if (!cancelled) setFeatured(null)
      })
    return () => {
      cancelled = true
    }
  }, [api, aiClipUnlocked])

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    const [music, flow, taskList, channelList, trackList, videoList, publishedTotal, settings, online] =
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
        getCachedOnlinePeers(api),
      ])
    if (seq !== loadSeq.current) return
    const errors: string[] = []
    if (music.status === 'fulfilled') setProjects(music.value)
    else errors.push('Música')
    if (flow.status === 'fulfilled') setFlowProjects(flow.value)
    else errors.push('Atlas Flow')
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
      setWorldClocks(normalizeWorldClocks(settings.value.worldClocks))
    } else errors.push('Configurações')
    if (online.status === 'fulfilled') setChatOnline(online.value)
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
          setWorldClocks(normalizeWorldClocks(settings.worldClocks))
        })
        .catch(() => undefined)
    })
    const stopPresence = api.teamChat.onPresence((peers) => setChatOnline(peers))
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
      stopPresence()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [api, load])

  const pending = tasks.filter((task) => task.status === 'pending')
  const pendingHome = pendingTasksForHome(tasks, 4)
  const todayCount = pendingDueTodayCount(tasks)
  const overdueCount = pending.filter((task) => dueDateState(task.dueDate) === 'overdue').length
  const recentProjects = useMemo(() => buildHomeRecentProjects(projects, flowProjects), [projects, flowProjects])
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

  async function saveWorldClocks(next: WorldClock[]) {
    const previous = worldClocks
    const normalizedNext = normalizeWorldClocks(next)
    setWorldClocks(normalizedNext)
    setSavingClocks(true)
    try {
      const saved = await api.settings.update({ worldClocks: normalizedNext })
      setWorldClocks(normalizeWorldClocks(saved.worldClocks))
      notifySettingsChanged()
    } catch (error) {
      setWorldClocks(previous)
      pushError(error, 'Falha ao salvar fusos horários')
    } finally {
      setSavingClocks(false)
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

        {loadErrors.some((name) => name !== 'Música' && name !== 'Atlas Flow') ? (
          <div role="status" className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-card px-4 py-3 text-sm text-muted">
            <span>Algumas informações estão indisponíveis: {loadErrors.filter((name) => name !== 'Música' && name !== 'Atlas Flow').join(', ')}.</span>
            <AtlasButton size="sm" onClick={() => void load()}>Tentar novamente</AtlasButton>
          </div>
        ) : null}

        <div className="grid grid-cols-1 items-start gap-7 @min-[900px]/home:grid-cols-[minmax(0,1fr)_minmax(18rem,20rem)] @min-[1120px]/home:grid-cols-[minmax(0,1fr)_minmax(19rem,22rem)]">
          <div className="flex min-w-0 flex-col gap-7">
            <HomeRecentProjects projects={recentProjects} loading={homeLoading} failed={loadErrors.includes('Música') || loadErrors.includes('Atlas Flow')} onRetry={() => void load()} onNewMusic={() => openCreate('music')} />

            {aiClipUnlocked && featured ? <HomeStage featured={featured} onOpenProduction={(runId) => navigate(`${MUSIC_AI_STUDIO_PATH}/${runId}`)} /> : null}

            <HomeStudioTools aiUnlocked={aiClipUnlocked} onlineCount={chatOnline.length} />

            <section aria-labelledby="home-more-heading">
              <h2 id="home-more-heading" className="mb-3 text-lg font-semibold tracking-[-0.02em]">Acompanhamento</h2>
              <div className="divide-y divide-border-soft rounded-xl border border-border-soft bg-card">
                {([
                  ['calendar', 'Calendário', CalendarDays],
                  ['activity', 'Atividade recente', Activity],
                  ['clocks', 'Fusos horários', Clock3],
                ] as const).map(([id, label, Icon]) => (
                  <div key={id}>
                    <button
                      type="button"
                      aria-expanded={detail === id}
                      aria-controls={`home-detail-${id}`}
                      onClick={() => setDetail((current) => current === id ? null : id)}
                      className="flex min-h-12 w-full items-center gap-3 rounded-lg px-4 py-3 text-left hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <Icon aria-hidden className="h-4 w-4 text-muted" />
                      <span className="flex-1 text-sm font-medium">{label}</span>
                      <ChevronDown aria-hidden className={`h-4 w-4 text-muted ${detail === id ? 'rotate-180' : ''}`} />
                    </button>

                  </div>
                ))}
              </div>
              <div className={detail ? 'mt-3' : ''}>
                {(['calendar', 'activity', 'clocks'] as const).map((id) => (
                  <div key={id} id={`home-detail-${id}`} hidden={detail !== id}>
                    {detail === id && id === 'calendar' ? (
                      <HomeCalendarCard
                        channels={channels}
                        onOpenChannel={(channelId) => navigate(channelCalendarPath(channelId))}
                        onOpenDay={(channelId) => navigate(channelCalendarPath(channelId))}
                        onOpenVideo={(video) => navigate(channelVideoPath(video.channelId, video.id))}
                      />
                    ) : detail === id && id === 'activity' ? (
                      <HomeActivityCard items={activity.slice(0, 8)} onOpen={(href) => navigate(href)} />
                    ) : detail === id && id === 'clocks' ? (
                      <HomeMarketsCard clocks={worldClocks} saving={savingClocks} onChange={(next) => void saveWorldClocks(next)} />
                    ) : null}
                  </div>
                ))}
              </div>

            </section>
          </div>

          <aside aria-label="Agenda e tarefas" className="flex min-w-0 flex-col gap-4">
            <div id="team-chat-incoming-slot" className="contents" />
            <HomeUpcoming videos={upcomingVideos} publishedCount={publishedCount} loading={homeLoading} failed={loadErrors.includes('Agenda')} />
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
