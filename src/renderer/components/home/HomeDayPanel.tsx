import { useState } from 'react'
import { Check } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Channel, ChannelVideo } from '@shared/types'
import { channelVideoPath } from '@shared/channelVideos'
import { dayHeadline, longDayLabel, shortVideoTitle, splitDay } from '../../lib/homeAgenda'
import { cn } from '../../lib/utils'
import { StatusBadge } from '../StatusBadge'
import { ArtistFace } from './ArtistFace'

type Size = 'hero' | 'medium' | 'small'

const COVER: Record<Size, string> = {
  hero: 'w-full @min-[440px]:w-[min(320px,48%)]',
  medium: 'w-[128px] @min-[440px]:w-[176px]',
  small: 'w-[112px]',
}

/** Capa do vídeo; sem ela, a foto do artista; sem as duas, as iniciais. */
function Cover({ video, avatar, className }: { video: ChannelVideo; avatar?: string | null; className: string }) {
  const [failed, setFailed] = useState<string[]>([])
  const src = [video.thumbnailDataUrl, avatar].find((item) => item && !failed.includes(item))
  return (
    <div className={cn('flex aspect-video shrink-0 items-center justify-center overflow-hidden rounded-lg bg-elevated', className)}>
      {src
        ? <img src={src} alt="" decoding="async" onError={() => setFailed((current) => [...current, src])} className={cn('h-full w-full object-cover', src === avatar && 'object-[50%_30%]')} />
        : <ArtistFace name={video.channelName ?? ''} className="h-10 w-10 text-sm" />}
    </div>
  )
}

function VideoRow({ video, avatar, size }: { video: ChannelVideo; avatar?: string | null; size: Size }) {
  const name = video.channelName || 'Canal'
  return (
    <li>
      <Link
        to={channelVideoPath(video.channelId, video.id)}
        title={video.title}
        className={cn(
          'group flex min-w-0 gap-4 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-4 focus-visible:ring-offset-card',
          size === 'hero' ? 'flex-col @min-[440px]:flex-row @min-[440px]:items-center' : 'items-center',
        )}
      >
        <Cover video={video} avatar={avatar} className={COVER[size]} />
        <div className="min-w-0 flex-1">
          <p className={cn(
            'text-balance font-semibold text-text group-hover:underline group-hover:underline-offset-4',
            size === 'hero' ? 'line-clamp-3 text-2xl leading-tight tracking-[-0.02em]' : size === 'medium' ? 'line-clamp-2 text-lg leading-snug' : 'line-clamp-2 text-base leading-snug',
          )}>
            {shortVideoTitle(video.title, video.channelName)}
          </p>
          <div className={cn('flex flex-wrap items-center gap-2 text-muted', size === 'hero' ? 'mt-3 text-base' : 'mt-1.5 text-[13px]')}>
            <ArtistFace name={name} src={avatar} className={size === 'hero' ? 'h-7 w-7' : 'h-[22px] w-[22px]'} />
            <span className="min-w-0 truncate">{name}</span>
            {video.publicationKind === 'short' ? <span className="rounded-md bg-elevated px-1.5 py-0.5 text-xs font-medium text-text">Short</span> : null}
            {video.status !== 'agendando' ? <StatusBadge status={video.status} /> : null}
          </div>
        </div>
      </Link>
    </li>
  )
}

export function HomeDayPanel({ day, dateKey, videos, next, channels, loading, failed }: {
  day: 'today' | 'tomorrow'
  dateKey: string
  videos: ChannelVideo[]
  /** Próximo lançamento depois de amanhã, para o dia sem nada pendente. */
  next?: ChannelVideo | null
  channels: Map<string, Channel>
  loading: boolean
  failed: boolean
}) {
  const split = splitDay(videos)
  const { pending, published } = split
  const today = day === 'today'
  const ready = !loading && !failed
  // Dia concluído: os publicados ocupam o lugar da lista, em vez de um bloco vazio.
  const listed = pending.length ? pending : published
  const size: Size = !today || !pending.length ? 'small' : pending.length === 1 ? 'hero' : 'medium'

  return (
    <section aria-labelledby={`home-${day}`} className="@container flex min-w-0 flex-col rounded-2xl bg-card p-5 @min-[900px]/home:px-6">
      <header className="mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={`home-${day}`} className={cn('font-display font-[760] leading-none tracking-[-0.03em]', today ? 'text-[2.5rem] text-accent' : 'text-[1.75rem] text-text')}>
          {today ? 'Hoje' : 'Amanhã'}
        </h2>
        <span className="text-sm text-muted">{longDayLabel(dateKey, true)}</span>
        {ready ? <strong className="ml-auto text-sm font-semibold text-text">{dayHeadline(split, day)}</strong> : null}
      </header>

      {listed.length ? (
        <ul className={cn('flex flex-col gap-3', size === 'hero' && 'my-auto')}>
          {listed.map((video) => <VideoRow key={video.id} video={video} avatar={channels.get(video.channelId)?.avatarDataUrl} size={size} />)}
        </ul>
      ) : (
        <div className="my-auto py-4 text-sm text-muted">
          <p className={cn('text-text', today && 'text-lg font-semibold')}>
            {loading ? 'Carregando agenda…'
              : failed ? 'Não foi possível carregar a agenda.'
              : today ? 'Nada para publicar hoje.' : 'Nada para publicar amanhã.'}
          </p>
          {ready && next ? (
            <p className="mt-1.5">
              Próximo:{' '}
              <Link to={channelVideoPath(next.channelId, next.id)} className="rounded text-text underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                {next.channelName || 'Canal'}, {longDayLabel(next.scheduledDate, true)}
              </Link>
            </p>
          ) : null}
        </div>
      )}

      {pending.length && published.length ? (
        <p className="mt-auto flex items-center gap-2 pt-5 text-[13px] text-muted">
          <Check aria-hidden className="h-4 w-4 text-success" />
          <span aria-hidden className="flex -space-x-1.5">
            {published.slice(0, 6).map((video) => (
              <ArtistFace key={video.id} name={video.channelName ?? ''} src={channels.get(video.channelId)?.avatarDataUrl} className="h-[26px] w-[26px] border-2 border-card" />
            ))}
          </span>
          {published.length} já {published.length === 1 ? 'publicado' : 'publicados'}
        </p>
      ) : null}
    </section>
  )
}
