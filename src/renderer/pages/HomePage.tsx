import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Activity,
  CalendarDays,
  ListTodo,
  Newspaper,
} from 'lucide-react'
import type { AtlasTask, Channel, ChannelVideo, Project, ProjectType } from '@shared/types'
import type { MusicTrack } from '@shared/musicAnalysis'
import type { WorldClock } from '@shared/worldClocks'
import { normalizeWorldClocks } from '@shared/worldClocks'
import { dueDateState, pendingDueTodayCount, pendingTasksForHome } from '@shared/tasks'
import { buildHomeActivity } from '@shared/homeActivity'
import { buildHomeModuleStats } from '@shared/homeStats'
import {
  AGENDA_UPCOMING_VIDEO_LIMIT,
  HOME_UPCOMING_VIDEO_LIMIT,
  channelAgendaPath,
  channelCalendarPath,
  channelPublishedPath,
  channelVideoPath,
  todayDateKey,
} from '@shared/channelVideos'
import { MUSIC_AI_STUDIO_PATH, MUSIC_LIPSYNC_PATH, MUSIC_PROMPTS_PATH } from '@shared/workspaceCapabilities'
import { useOptionalAiClipAccess } from '../hooks/useAiClipAccess'
import type { TeamChatPeer } from '@shared/account'
import { HomeStage } from '../components/home/HomeStage'
import { pickHomeFeatured, type HomeFeaturedProduction } from '../lib/homeFeatured'
import { pickProductionThumbnailPath } from '../components/aiStudio/studio/studioDomain'
import { HomeStatCard } from '../components/home/HomeStatCard'
import { HomeCalendarCard } from '../components/home/HomeCalendarCard'
import { HomeMarketsCard } from '../components/home/HomeMarketsCard'
import { HomePipeline } from '../components/home/HomePipeline'
import { HomeQuickActions, HOME_QUICK_ICONS } from '../components/home/HomeQuickActions'
import { HomeActivityCard } from '../components/home/HomeActivityCard'
import { HomeTasksCard } from '../components/home/HomeTasksCard'
import { Card } from '../components/Card'
import { AnimatedContent } from '../components/bits/AnimatedContent'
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
import { formatRelativeDate } from '../lib/utils'
import type { CSSProperties } from 'react'
import homeAtmosphereUrl from '../assets/home-atmosphere.svg'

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
  const [tasks, setTasks] = useState<AtlasTask[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [tracks, setTracks] = useState<MusicTrack[]>([])
  const [upcomingVideos, setUpcomingVideos] = useState<ChannelVideo[]>([])
  const [publishedCount, setPublishedCount] = useState(0)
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
          // Mantém slate cinematográfico silenciosamente.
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
    try {
      const [
        music,
        taskList,
        channelList,
        trackList,
        videoList,
        publishedTotal,
        settings,
        online,
      ] = await Promise.all([
        api.projects.list({ projectType: 'music' }),
        getCachedTasks(api),
        getCachedChannels(api),
        api.music.list(),
        api.videos.list({
          from: todayDateKey(),
          limit: AGENDA_UPCOMING_VIDEO_LIMIT,
          excludeStatus: 'publicado',
        }),
        api.videos.count({ status: 'publicado' }).catch(() => 0),
        getCachedSettings(api),
        getCachedOnlinePeers(api).catch(() => [] as TeamChatPeer[]),
      ])
      if (seq !== loadSeq.current) return
      setProjects(music)
      setTasks(taskList)
      setChannels(channelList)
      setTracks(trackList)
      setUpcomingVideos(videoList)
      setPublishedCount(publishedTotal)
      setAccountName(settings.accountName?.trim() ?? '')
      setWorldClocks(normalizeWorldClocks(settings.worldClocks))
      setChatOnline(online)
    } catch (error) {
      if (seq !== loadSeq.current) return
      pushError(error, 'Falha ao carregar o início')
    }
  }, [api, pushError])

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
  const pendingHome = pendingTasksForHome(tasks, 6)
  const todayCount = pendingDueTodayCount(tasks)
  const overdueCount = pending.filter((task) => dueDateState(task.dueDate) === 'overdue').length
  const pipelineVideos = upcomingVideos.slice(0, HOME_UPCOMING_VIDEO_LIMIT + 2)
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
  const latestActivity = activity[0]
  const hasAnyStat = upcomingVideos.length > 0 || publishedCount > 0 || pending.length > 0 || Boolean(latestActivity)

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
        : 'Organizadas por prazo e prioridade'

  return (
    <div
      className="home-v2 relative h-full overflow-y-auto"
      style={{ '--home-atmosphere': `url("${homeAtmosphereUrl}")` } as CSSProperties}
    >
      <div className="relative mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6 sm:py-6">
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,2.75fr)_minmax(19rem,1fr)] xl:gap-5">
          {/* Coluna principal */}
          <div className="flex min-w-0 flex-col gap-5">
            <HomeStage
              hello={homeHello()}
              name={accountName}
              dateLabel={homeDateLabel()}
              featured={aiClipUnlocked ? featured : null}
              productionLocked={!aiClipUnlocked}
              onOpenProduction={(runId) => navigate(`${MUSIC_AI_STUDIO_PATH}/${runId}`)}
              onNewProduction={() => navigate(`${MUSIC_AI_STUDIO_PATH}?nova=1`)}
              onNewMusicProject={() => openCreate('music')}
            />

            {/* Conta nova: quatro zeros não informam nada (E5) — a faixa só aparece quando há algo a contar. */}
            {hasAnyStat ? (
            <Card padding="sm" className="home-v2-panel atlas-rise overflow-hidden !p-0" style={{ animationDelay: '120ms' }}>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
                <HomeStatCard
                  className="border-b border-border-soft/80 sm:border-r xl:border-b-0 xl:border-r"
                  icon={<CalendarDays className="h-4 w-4" />}
                  label="Agendamentos"
                  value={upcomingVideos.length}
                  hint={upcomingVideos.length === 0 ? 'Nada na agenda' : 'Na agenda'}
                  onClick={() => navigate(channelAgendaPath())}
                />
                <HomeStatCard
                  className="border-b border-border-soft/80 sm:border-r-0 xl:border-b-0 xl:border-r"
                  icon={<Newspaper className="h-4 w-4" />}
                  label="Publicações"
                  value={publishedCount}
                  hint="Publicados"
                  onClick={() => navigate(channelPublishedPath())}
                />
                <HomeStatCard
                  className="border-b border-border-soft/80 sm:border-r xl:border-b-0 xl:border-r"
                  icon={<ListTodo className="h-4 w-4" />}
                  label="Tarefas pendentes"
                  value={pending.length}
                  hint={todayCount > 0 ? `${todayCount} para hoje` : 'Nada para hoje'}
                  onClick={() => navigate('/tarefas')}
                />
                <HomeStatCard
                  icon={<Activity className="h-4 w-4" />}
                  label="Atividade recente"
                  value={latestActivity ? formatRelativeDate(latestActivity.at) : '—'}
                  hint={latestActivity?.detail ?? 'Sem movimento'}
                />
              </div>
            </Card>
            ) : null}

            <div className="atlas-rise grid grid-cols-1 gap-5 lg:grid-cols-3" style={{ animationDelay: '200ms' }}>
              <div className="min-w-0 lg:col-span-2">
                <HomeCalendarCard
                  channels={channels}
                  onOpenChannel={(id) => navigate(channelCalendarPath(id))}
                  onOpenDay={(id) => navigate(channelCalendarPath(id))}
                  onOpenVideo={(video) => navigate(channelVideoPath(video.channelId, video.id))}
                />
              </div>
              <HomeQuickActions
                actions={[
                  {
                    id: 'project',
                    label: 'Novo projeto',
                    icon: HOME_QUICK_ICONS.FolderPlus,
                    onClick: () => openCreate('music'),
                  },
                  {
                    id: 'lipsync',
                    label: 'Lipsync',
                    icon: HOME_QUICK_ICONS.Mic2,
                    onClick: () => navigate(MUSIC_LIPSYNC_PATH),
                  },
                  {
                    id: 'shorts',
                    label: 'Shorts Studio',
                    icon: HOME_QUICK_ICONS.Clapperboard,
                    onClick: () => navigate('/shorts'),
                  },
                  {
                    id: 'channels',
                    label: 'Canais',
                    icon: HOME_QUICK_ICONS.Tv,
                    onClick: () => navigate('/canais'),
                  },
                  {
                    id: 'prompts',
                    label: 'Prompts',
                    icon: HOME_QUICK_ICONS.MessageSquareText,
                    onClick: () => navigate(MUSIC_PROMPTS_PATH),
                  },
                  {
                    id: 'chat',
                    label: chatOnline.length > 0 ? `Chat · ${chatOnline.length}` : 'Chat equipe',
                    icon: HOME_QUICK_ICONS.MessagesSquare,
                    onClick: () => navigate('/equipe'),
                  },
                ]}
              />
            </div>

            <AnimatedContent delay={280}>
              <HomePipeline
                videos={pipelineVideos}
                onOpen={(video) => navigate(channelVideoPath(video.channelId, video.id))}
                onSeeAll={() => navigate(channelAgendaPath())}
              />
            </AnimatedContent>
          </div>

          {/* Coluna direita */}
          <div className="atlas-rise flex min-w-0 flex-col gap-5" style={{ animationDelay: '160ms' }}>
            <div id="team-chat-incoming-slot" className="contents" />
            <HomeTasksCard
              tasks={pendingHome}
              hint={tasksHint}
              onToggle={(task) => void completeTask(task)}
              onOpenRelated={(path) => navigate(path)}
              onOpenAll={() => navigate('/tarefas')}
              onCreate={() => navigate('/tarefas')}
            />
            <HomeActivityCard
              items={activity.slice(0, 8)}
              onOpen={(href) => navigate(href)}
            />
            {/* Fusos horários saem da primeira dobra (U3): úteis, mas não são o centro de um estúdio de música. */}
            <HomeMarketsCard
              clocks={worldClocks}
              saving={savingClocks}
              onChange={(next) => void saveWorldClocks(next)}
            />
          </div>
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
