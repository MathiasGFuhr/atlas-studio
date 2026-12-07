import type { ChannelVideo } from '@shared/types'
import { Music2 } from 'lucide-react'
import { StatusBadge } from '../StatusBadge'
import { Card } from '../Card'

export function HomePipeline({
  videos,
  onOpen,
  onSeeAll,
}: {
  videos: ChannelVideo[]
  onOpen: (video: ChannelVideo) => void
  onSeeAll: () => void
}) {
  return (
    <Card padding="md" className="min-h-[240px]">
      <div className="mb-3.5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-text">
            Próximos lançamentos
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Fila editorial agendada nos canais.
          </p>
        </div>
        <button
          type="button"
          onClick={onSeeAll}
          className="shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text"
        >
          Ver agenda
        </button>
      </div>

      {videos.length === 0 ? (
        <div className="flex h-[156px] flex-col items-center justify-center rounded-lg border border-dashed border-border-soft text-center">
          <p className="text-sm font-medium text-text">Nada no pipeline</p>
          <p className="mt-1 text-xs text-muted-2">Os próximos vídeos da agenda aparecem aqui.</p>
        </div>
      ) : (
        <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
          {videos.map((video) => (
            <button
              key={video.id}
              type="button"
              onClick={() => onOpen(video)}
              className="group w-[232px] shrink-0 overflow-hidden rounded-lg border border-border-soft bg-bg/60 text-left transition-colors duration-150 hover:border-border-strong"
            >
              <div
                className="relative aspect-video overflow-hidden bg-elevated"
                style={
                  !video.thumbnailDataUrl && video.channelColor
                    ? { background: `linear-gradient(145deg, ${video.channelColor}24, var(--color-elevated))` }
                    : undefined
                }
              >
                {video.thumbnailDataUrl ? (
                  <img
                    src={video.thumbnailDataUrl}
                    alt=""
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-muted-2">
                    <Music2 className="h-5 w-5" />
                  </div>
                )}
                <div className="absolute left-2 top-2">
                  <StatusBadge status={video.status} className="bg-night/85 px-2 py-0.5 text-xs" />
                </div>
              </div>
              <div className="px-3 py-2.5">
                <p className="line-clamp-2 text-[13px] font-medium leading-snug text-text group-hover:text-ivory">
                  {video.title || 'Sem título'}
                </p>
                <p className="mt-1 truncate text-xs text-muted">
                  {video.channelName ?? 'Canal'} · <span className="tabular-nums">{video.scheduledDate}</span>
                </p>
              </div>
            </button>
          ))}
        </div>
      )}
    </Card>
  )
}
