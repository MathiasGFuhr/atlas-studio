import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react'
import type { Channel, ChannelVideo } from '@shared/types'
import { parseDateKey, toDateKey, todayDateKey } from '@shared/channelVideos'
import { pickSidebarChannel, readLastSidebarChannelId } from '@shared/sidebarChannel'
import { getAtlasApi } from '../../lib/api'
import { onSidebarChannelChanged } from '../../lib/sidebarChannelEvents'
import { onVideosChanged } from '../../lib/videoEvents'
import { cn } from '../../lib/utils'
import { homeCalendarDays } from '../../lib/homeCalendar'

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

function monthLabel(year: number, month: number): string {
  const label = new Date(year, month, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export function HomeCalendarCard({
  channels,
  channelsLoading,
  onOpenVideo,
  onOpenChannel,
}: {
  channels: Channel[]
  channelsLoading: boolean
  onOpenVideo: (video: ChannelVideo) => void
  onOpenChannel: (channelId: string) => void
}) {
  const api = getAtlasApi()
  const now = useMemo(() => new Date(), [])
  const [lastChannelId, setLastChannelId] = useState<string | null>(() =>
    readLastSidebarChannelId(typeof localStorage === 'undefined' ? null : localStorage),
  )
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth())
  const [selectedDate, setSelectedDate] = useState(todayDateKey(now))
  const [videos, setVideos] = useState<ChannelVideo[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)

  const musicChannels = useMemo(() => channels.filter((channel) => channel.channelType === 'music'), [channels])
  const selectedChannel = useMemo(() => pickSidebarChannel(musicChannels, { lastChannelId }), [musicChannels, lastChannelId])
  const channelId = selectedChannel?.id ?? ''

  useEffect(() => onSidebarChannelChanged((id) => setLastChannelId(id)), [])
  useEffect(() => onVideosChanged(() => setRevision((prev) => prev + 1)), [])

  useEffect(() => {
    if (!channelId) {
      setVideos([])
      setLoading(false)
      setFailed(false)
      return
    }
    let cancelled = false
    const from = toDateKey(year, month, 1)
    const to = toDateKey(year, month, new Date(year, month + 1, 0).getDate())
    setLoading(true)
    setFailed(false)
    setVideos([])
    void api.videos
      .list({ channelId, from, to, excludeStatus: 'publicado' })
      .then((list) => {
        if (!cancelled) setVideos(list)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [api, channelId, month, year, revision])

  const videosByDate = useMemo(() => {
    const map = new Map<string, ChannelVideo[]>()
    for (const video of videos) {
      if (video.status === 'publicado') continue
      const list = map.get(video.scheduledDate) ?? []
      list.push(video)
      map.set(video.scheduledDate, list)
    }
    return map
  }, [videos])
  const cells = useMemo(() => homeCalendarDays(year, month), [year, month])
  const today = todayDateKey()
  const selectedVideos = videosByDate.get(selectedDate) ?? []
  const selectedLabel = parseDateKey(selectedDate)?.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' }) ?? selectedDate

  function showMonth(date: Date) {
    setYear(date.getFullYear())
    setMonth(date.getMonth())
    const current = new Date()
    setSelectedDate(current.getFullYear() === date.getFullYear() && current.getMonth() === date.getMonth() ? todayDateKey(current) : todayDateKey(date))
  }

  function shiftMonth(delta: number) {
    showMonth(new Date(year, month + delta, 1))
  }

  const status = channelsLoading || loading ? 'Carregando agenda…' : failed ? 'Não foi possível carregar a agenda.' : !channelId ? 'Nenhum canal cadastrado' : selectedChannel?.name

  return (
    <section aria-labelledby="home-calendar-heading" className="@container min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="home-calendar-heading" className="text-lg font-semibold tracking-[-0.02em]">Calendário</h2>
        {selectedChannel ? (
          <button type="button" onClick={() => onOpenChannel(selectedChannel.id)} className="inline-flex items-center gap-1 rounded-md text-xs font-medium text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            Abrir agenda do canal <ArrowUpRight aria-hidden className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
      <div className="rounded-xl border border-border-soft bg-card p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p data-testid="home-calendar-month" className="text-base font-semibold text-text">{monthLabel(year, month)}</p>
            <p aria-live="polite" className="mt-0.5 truncate text-xs text-muted">{status}</p>
            {failed ? <button type="button" onClick={() => setRevision((prev) => prev + 1)} className="mt-1 text-xs text-accent hover:underline">Tentar novamente</button> : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" onClick={() => showMonth(new Date())} className="h-8 rounded-lg border border-border-soft px-3 text-xs font-medium text-muted hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Hoje</button>
            <button type="button" onClick={() => shiftMonth(-1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft text-muted hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label="Mês anterior"><ChevronLeft aria-hidden className="h-4 w-4" /></button>
            <button type="button" onClick={() => shiftMonth(1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft text-muted hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label="Próximo mês"><ChevronRight aria-hidden className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-1">
          {WEEKDAYS.map((day) => (
            <div key={day} className="pb-1 text-center text-xs font-medium text-muted">{day}</div>
          ))}
          {cells.map((cell) => {
            const dayVideos = videosByDate.get(cell.key) ?? []
            const isToday = cell.key === today
            const selected = cell.key === selectedDate
            const hasVideos = cell.inMonth && dayVideos.length > 0
            return (
              <button
                key={cell.key}
                type="button"
                disabled={!cell.inMonth}
                aria-pressed={selected}
                aria-current={isToday ? 'date' : undefined}
                aria-label={`${parseDateKey(cell.key)?.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' }) ?? cell.key}${hasVideos ? `, ${dayVideos.length} lançamento${dayVideos.length === 1 ? '' : 's'}` : ''}`}
                onClick={() => setSelectedDate(cell.key)}
                className={cn(
                  'relative flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1 text-xs tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                  'h-8 @min-[430px]:h-10 @min-[430px]:items-start @min-[430px]:px-2',
                  !cell.inMonth ? 'border-transparent text-muted/45'
                    : selected ? 'border-accent bg-accent/15 text-text'
                    : hasVideos ? 'border-accent/30 bg-accent/10 text-text hover:bg-hover'
                    : 'border-transparent bg-bg/45 text-muted hover:bg-hover hover:text-text',
                )}
              >
                <span className={cn('font-medium', isToday && 'text-accent font-semibold')}>{cell.day}</span>
                {hasVideos ? (
                  <span className="flex w-full min-w-0 items-center justify-center gap-1 text-accent @min-[430px]:justify-start">
                    <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                    <span className="hidden truncate @min-[430px]:inline">{dayVideos.length === 1 ? dayVideos[0].title : `${dayVideos.length} lançamentos`}</span>
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
        <div className="mt-2 border-t border-border-soft pt-2" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">{selectedLabel}</p>
            {!loading && !failed && !channelsLoading && <span className="text-xs text-muted">{selectedVideos.length ? `${selectedVideos.length} lançamento${selectedVideos.length === 1 ? '' : 's'}` : 'Sem lançamentos'}</span>}
          </div>
          {selectedVideos.length > 0 && (
            <ul className="mt-1 divide-y divide-border-soft">
              {selectedVideos.map((video) => (
                <li key={video.id}>
                  <button type="button" onClick={() => onOpenVideo(video)} className="flex w-full items-center gap-2 rounded-md py-1.5 text-left text-sm hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                    <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                    {video.publicationKind === 'short' && <span className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 text-xs text-accent">Shorts</span>}
                    <span className="min-w-0 flex-1 truncate">{video.title || 'Sem título'}</span>
                    <ArrowUpRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}
