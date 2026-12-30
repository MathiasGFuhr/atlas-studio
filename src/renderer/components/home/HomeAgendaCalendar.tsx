import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, CircleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Channel, ChannelVideo } from '@shared/types'
import { channelVideoPath, isPublishedChannelVideo } from '@shared/channelVideos'
import { agendaRangeLabel, agendaWindow, groupAgendaByDay, longDayLabel, shiftDateKey, visibleDayVideos } from '../../lib/homeAgenda'
import { getAtlasApi } from '../../lib/api'
import { onVideosChanged } from '../../lib/videoEvents'
import { cn } from '../../lib/utils'
import { ArtistFace } from './ArtistFace'

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const NAV = 'flex h-8 items-center justify-center rounded-lg border border-border text-[13px] text-muted hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

function Entry({ video, avatar, late }: { video: ChannelVideo; avatar?: string | null; late: boolean }) {
  const published = isPublishedChannelVideo(video)
  const name = video.channelName || 'Canal'
  const short = video.publicationKind === 'short'
  const state = published ? 'publicado' : late ? 'não marcado como publicado' : null
  return (
    <li>
      <Link
        to={channelVideoPath(video.channelId, video.id)}
        title={`${name}: ${video.title || 'Sem título'}${state ? ` (${state})` : ''}`}
        aria-label={`${name}${short ? ', Short' : ''}: ${video.title || 'Sem título'}${state ? `, ${state}` : ''}`}
        className={cn(
          'flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-[13px] hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
          published ? 'text-muted-2' : 'text-text',
        )}
      >
        <ArtistFace name={name} src={avatar} className={cn('h-5 w-5', published && 'opacity-60')} />
        <span className="hidden min-w-0 flex-1 truncate @min-[980px]:block">
          {name}{short ? <span className="text-xs text-muted"> Short</span> : null}
        </span>
        {published ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-success" /> : late ? <CircleAlert aria-hidden className="h-3.5 w-3.5 shrink-0 text-caution" /> : null}
      </Link>
    </li>
  )
}

/** Quatro semanas com os lançamentos de todos os canais. */
export function HomeAgendaCalendar({ today, channels }: { today: string; channels: Map<string, Channel> }) {
  const api = getAtlasApi()
  const [page, setPage] = useState(0)
  const [videos, setVideos] = useState<ChannelVideo[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [revision, setRevision] = useState(0)
  const [openDay, setOpenDay] = useState<string | null>(null)

  const days = useMemo(() => agendaWindow(today, page), [today, page])
  const from = days[0].key
  const to = days[days.length - 1].key
  const tomorrow = shiftDateKey(today, 1)
  const byDay = useMemo(() => groupAgendaByDay(videos), [videos])

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') setRevision((current) => current + 1)
    }
    const stop = onVideosChanged(() => setRevision((current) => current + 1))
    document.addEventListener('visibilitychange', refresh)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void api.videos.list({ from, to })
      .then((list) => {
        if (cancelled) return
        setVideos(list)
        setStatus('ready')
      })
      .catch(() => {
        if (!cancelled) setStatus('failed')
      })
    return () => { cancelled = true }
  }, [api, from, to, revision])

  function go(next: number) {
    setPage(next)
    setOpenDay(null)
    setStatus('loading')
  }

  return (
    <section aria-labelledby="home-agenda" className="@container min-w-0">
      <header className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="home-agenda" className="text-xl font-semibold tracking-[-0.02em]">Todos os canais</h2>
        <p aria-live="polite" className="text-sm text-muted">
          {agendaRangeLabel(days)}{status === 'loading' ? ' · Carregando…' : ''}
        </p>
        <div className="ml-auto flex gap-1.5">
          <button type="button" onClick={() => { if (page) go(0) }} className={cn(NAV, 'px-3')}>Hoje</button>
          <button type="button" onClick={() => go(page - 1)} aria-label="Quatro semanas anteriores" className={cn(NAV, 'w-8')}><ChevronLeft aria-hidden className="h-4 w-4" /></button>
          <button type="button" onClick={() => go(page + 1)} aria-label="Próximas quatro semanas" className={cn(NAV, 'w-8')}><ChevronRight aria-hidden className="h-4 w-4" /></button>
        </div>
      </header>

      {status === 'failed' ? (
        <p role="status" className="mb-3 text-sm text-muted">
          Não foi possível carregar o calendário.{' '}
          <button type="button" onClick={() => { setStatus('loading'); setRevision((current) => current + 1) }} className="rounded text-text underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Tentar novamente</button>
        </p>
      ) : null}

      <div aria-hidden className="mb-1.5 grid grid-cols-7 gap-1.5 text-xs text-muted">
        {WEEKDAYS.map((weekday) => <span key={weekday} className="px-2.5">{weekday}</span>)}
      </div>
      <ol className="grid grid-cols-7 gap-1.5">
        {days.map(({ key, label }) => {
          const isToday = key === today
          const isTomorrow = key === tomorrow
          const past = key < today
          const { shown, hidden } = visibleDayVideos(byDay.get(key) ?? [], openDay === key)
          return (
            <li
              key={key}
              aria-current={isToday ? 'date' : undefined}
              className={cn(
                'min-h-[100px] min-w-0 rounded-[10px] px-1.5 pb-1.5 pt-2',
                isToday ? 'bg-accent-subtle ring-[1.5px] ring-inset ring-accent' : isTomorrow ? 'bg-elevated' : past ? 'bg-card/45' : 'bg-card',
              )}
            >
              <p className={cn('mb-1 flex items-baseline justify-between gap-1 px-1 text-sm font-semibold tabular-nums', past ? 'text-muted-2' : 'text-text')}>
                <span><span className="sr-only">{longDayLabel(key, true)}</span><span aria-hidden>{label}</span></span>
                {isToday || isTomorrow ? <span className="hidden text-xs @min-[640px]:inline">{isToday ? 'Hoje' : 'Amanhã'}</span> : null}
              </p>
              {shown.length ? (
                <ul className="flex flex-col gap-0.5">
                  {shown.map((video) => <Entry key={video.id} video={video} avatar={channels.get(video.channelId)?.avatarDataUrl} late={past} />)}
                </ul>
              ) : null}
              {hidden ? (
                <button type="button" onClick={() => setOpenDay(key)} aria-label={`Mostrar mais ${hidden} em ${longDayLabel(key)}`} className="mt-0.5 rounded-md px-1 py-0.5 text-xs text-muted hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent @min-[980px]:ml-[26px]">
                  mais {hidden}
                </button>
              ) : null}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
