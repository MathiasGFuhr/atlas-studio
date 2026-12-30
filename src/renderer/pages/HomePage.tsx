import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import type { AtlasTask, Channel, ChannelVideo, ProjectType } from '@shared/types'
import { dueDateState, pendingDueTodayCount } from '@shared/tasks'
import { channelVideoPath } from '@shared/channelVideos'
import { AtlasButton } from '../components/atlas'
import { HomeAgendaCalendar } from '../components/home/HomeAgendaCalendar'
import { HomeDayPanel } from '../components/home/HomeDayPanel'
import { LocalEnvironmentBanner } from '../components/home/LocalEnvironmentBanner'
import {
  EMPTY_PROJECT_FORM,
  ProjectEditorModal,
  type ProjectFormValues,
} from '../components/ProjectEditorModal'
import { getAtlasApi } from '../lib/api'
import { getCachedChannels, getCachedSettings, getCachedTasks } from '../lib/initialDataCache'
import { ENVIRONMENTS } from '../lib/environments'
import { groupAgendaByDay, longDayLabel, shiftDateKey, shortVideoTitle } from '../lib/homeAgenda'
import { useTodayKey } from '../lib/useTodayKey'
import { notifyProjectsChanged } from '../lib/projectEvents'
import { onTasksChanged } from '../lib/taskEvents'
import { onChannelsChanged } from '../lib/channelEvents'
import { onVideosChanged } from '../lib/videoEvents'
import { onSettingsChanged } from '../lib/settingsEvents'
import { useToast } from '../components/Toast'

const FOOT_LINK = 'rounded text-text underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

function homeHello(now = new Date()): string {
  const hour = now.getHours()
  return hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite'
}

export function HomePage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push, pushError } = useToast()
  const today = useTodayKey()
  const tomorrow = shiftDateKey(today, 1)

  const [homeLoading, setHomeLoading] = useState(true)
  const [loadErrors, setLoadErrors] = useState<string[]>([])
  const [tasks, setTasks] = useState<AtlasTask[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [nearVideos, setNearVideos] = useState<ChannelVideo[]>([])
  const [nextVideo, setNextVideo] = useState<ChannelVideo | null>(null)
  const [lateVideos, setLateVideos] = useState<ChannelVideo[]>([])
  const [lateOpen, setLateOpen] = useState(false)
  const [accountName, setAccountName] = useState('')
  const [createType, setCreateType] = useState<ProjectType | null>(null)
  const [form, setForm] = useState<ProjectFormValues>(EMPTY_PROJECT_FORM)
  const [saving, setSaving] = useState(false)
  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    const [near, next, late, taskList, channelList, settings] = await Promise.allSettled([
      api.videos.list({ from: today, to: tomorrow }),
      api.videos.list({ from: shiftDateKey(tomorrow, 1), excludeStatus: 'publicado', limit: 1 }),
      api.videos.list({ to: shiftDateKey(today, -1), excludeStatus: 'publicado' }),
      getCachedTasks(api),
      getCachedChannels(api),
      getCachedSettings(api),
    ])
    if (seq !== loadSeq.current) return
    const errors: string[] = []
    if (near.status === 'fulfilled') setNearVideos(near.value)
    else errors.push('Agenda')
    if (next.status === 'fulfilled') setNextVideo(next.value[0] ?? null)
    if (late.status === 'fulfilled') setLateVideos(late.value)
    if (taskList.status === 'fulfilled') setTasks(taskList.value)
    else errors.push('Tarefas')
    if (channelList.status === 'fulfilled') setChannels(channelList.value)
    else errors.push('Canais')
    if (settings.status === 'fulfilled') {
      setAccountName(settings.value.accountName?.trim() ?? '')
    } else errors.push('Configurações')
    setLoadErrors(errors)
    setHomeLoading(false)
  }, [api, today, tomorrow])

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
      stopVideos()
      stopChannels()
      stopSettings()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [api, load])

  const channelsById = useMemo(() => new Map(channels.map((channel) => [channel.id, channel])), [channels])
  const nearByDay = useMemo(() => groupAgendaByDay(nearVideos), [nearVideos])
  const agendaFailed = loadErrors.includes('Agenda')

  const overdueTasks = tasks.filter((task) => task.status === 'pending' && dueDateState(task.dueDate, today) === 'overdue').length
  const todayTasks = pendingDueTodayCount(tasks)
  const tasksLine = [
    overdueTasks ? `${overdueTasks} ${overdueTasks === 1 ? 'tarefa atrasada' : 'tarefas atrasadas'}` : '',
    todayTasks ? `${todayTasks} ${todayTasks === 1 ? 'tarefa' : 'tarefas'} para hoje` : '',
  ].filter(Boolean).join(' e ')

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

  const createChannels = channels.filter((channel) => channel.channelType === createType)

  return (
    <div className="relative h-full overflow-y-auto bg-bg">
      <div className="@container/home mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <h1 className="min-w-0 text-xl font-semibold tracking-[-0.02em] text-text">
            {homeHello()}{accountName ? `, ${accountName.split(/\s+/)[0]}` : ''}.
          </h1>
          <AtlasButton variant="primary" icon={<Plus aria-hidden className="h-4 w-4" />} onClick={() => openCreate('music')}>Novo projeto musical</AtlasButton>
        </header>

        <LocalEnvironmentBanner />

        {loadErrors.length ? (
          <div role="status" className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-card px-4 py-3 text-sm text-muted">
            <span>Algumas informações estão indisponíveis: {loadErrors.join(', ')}.</span>
            <AtlasButton size="sm" onClick={() => void load()}>Tentar novamente</AtlasButton>
          </div>
        ) : null}

        <div id="team-chat-incoming-slot" className="mb-5 empty:hidden" />

        <div className="mb-8 grid grid-cols-1 gap-5 @min-[900px]/home:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <HomeDayPanel day="today" dateKey={today} videos={nearByDay.get(today) ?? []} next={nearByDay.get(tomorrow)?.length ? null : nextVideo} channels={channelsById} loading={homeLoading} failed={agendaFailed} />
          <HomeDayPanel day="tomorrow" dateKey={tomorrow} videos={nearByDay.get(tomorrow) ?? []} next={nextVideo} channels={channelsById} loading={homeLoading} failed={agendaFailed} />
        </div>

        <HomeAgendaCalendar today={today} channels={channelsById} />

        {tasksLine || lateVideos.length ? (
          <footer className="mt-5 flex flex-col gap-2 text-[13px] text-muted">
            {tasksLine ? <p>{tasksLine}. <Link to="/tarefas" className={FOOT_LINK}>Ver tarefas</Link></p> : null}
            {lateVideos.length ? (
              <div>
                <p>
                  {lateVideos.length === 1 ? '1 vídeo antigo ainda não foi marcado como publicado.' : `${lateVideos.length} vídeos antigos ainda não foram marcados como publicados.`}{' '}
                  <button type="button" aria-expanded={lateOpen} aria-controls="home-late" onClick={() => setLateOpen((open) => !open)} className={FOOT_LINK}>{lateOpen ? 'Fechar' : 'Resolver'}</button>
                </p>
                {lateOpen ? (
                  <ul id="home-late" className="mt-2 flex flex-col gap-1.5">
                    {lateVideos.map((video) => (
                      <li key={video.id}>
                        <Link to={channelVideoPath(video.channelId, video.id)} className={FOOT_LINK}>{shortVideoTitle(video.title, video.channelName)}</Link>
                        {' '}{video.channelName || 'Canal'}, {longDayLabel(video.scheduledDate)}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </footer>
        ) : null}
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
