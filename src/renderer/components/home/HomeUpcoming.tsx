import { ArrowRight, CalendarDays, Music2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { ChannelVideo } from '@shared/types'
import { AGENDA_UPCOMING_VIDEO_LIMIT, channelAgendaPath, channelPublishedPath, channelVideoPath } from '@shared/channelVideos'
import { StatusBadge } from '../StatusBadge'

export function HomeUpcoming({ videos, publishedCount, loading, failed }: {
  videos: ChannelVideo[]
  publishedCount: number | null
  loading: boolean
  failed: boolean
}) {
  return (
    <section className="@container rounded-xl border border-border-soft bg-card p-4" aria-labelledby="home-upcoming-heading">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="home-upcoming-heading" className="text-[15px] font-semibold">Próximos lançamentos</h2>
        <Link to={channelAgendaPath()} className="rounded-md px-1.5 py-1 text-xs font-medium text-muted hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Ver agenda <ArrowRight aria-hidden className="inline h-3.5 w-3.5" /></Link>
      </div>
      {videos.length ? (
        <ul className="divide-y divide-border-soft">
          {videos.slice(0, 4).map((video) => (
            <li key={video.id}>
              <Link to={channelVideoPath(video.channelId, video.id)} className="group flex min-w-0 items-center gap-3 rounded-md py-2.5 hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                <div className="flex aspect-video w-[76px] shrink-0 items-center justify-center overflow-hidden rounded-md bg-elevated">
                  {video.thumbnailDataUrl ? <img src={video.thumbnailDataUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Music2 aria-hidden className="h-5 w-5 text-muted" />}
                </div>
                <div className="min-w-0 flex-1 @min-[520px]:flex @min-[520px]:items-center @min-[520px]:gap-3">
                  <p title={video.title} className="min-w-0 flex-1 truncate text-sm font-medium group-hover:text-text">{video.title || 'Sem título'}</p>
                  <p className="mt-1 truncate text-xs text-muted @min-[520px]:mt-0 @min-[520px]:max-w-[40%]">{video.publicationKind === 'short' ? 'Shorts · ' : ''}{video.channelName || 'Canal'} · {video.scheduledDate.split('-').reverse().join('/')}</p>
                  <StatusBadge status={video.status} className="mt-1 shrink-0 text-xs @min-[520px]:mt-0" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 py-5 text-center text-sm text-muted">
          <CalendarDays aria-hidden className="h-5 w-5" />
          <p>{loading ? 'Carregando agenda…' : failed ? 'Agenda indisponível.' : 'Nenhum lançamento agendado.'}</p>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border-soft pt-3 text-xs">
        <span className="text-muted">{loading || failed ? 'Agenda' : `${videos.length}${videos.length === AGENDA_UPCOMING_VIDEO_LIMIT ? '+' : ''} na agenda`}</span>
        <Link to={channelPublishedPath()} className="font-medium text-muted hover:text-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{publishedCount === null ? 'Ver publicados' : `${publishedCount} publicados`}</Link>
      </div>
    </section>
  )
}
