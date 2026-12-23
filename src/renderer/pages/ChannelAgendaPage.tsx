import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ChannelVideo } from '@shared/types'
import {
  AGENDA_UPCOMING_VIDEO_LIMIT,
  channelPublishedPath,
  channelVideoPath,
  todayDateKey,
} from '@shared/channelVideos'
import { ShortPublicationRoute } from '../components/shorts/ShortPublicationRoute'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { AtlasErrorState } from '../components/atlas/AtlasStateView'
import { AgendaClocks } from '../components/home/AgendaClocks'
import { HomeScheduledVideoCard } from '../components/home/HomeScheduledVideoCard'
import { getAtlasApi } from '../lib/api'
import { onVideosChanged } from '../lib/videoEvents'
import { useToast } from '../components/Toast'
import { projectPath } from '../lib/environments'

export function ChannelAgendaPage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push } = useToast()
  const [videos, setVideos] = useState<ChannelVideo[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const list = await api.videos.list({
        from: todayDateKey(),
        limit: AGENDA_UPCOMING_VIDEO_LIMIT,
        excludeStatus: 'publicado',
      })
      setVideos(list)
      setLoaded(true)
      setLoadError(null)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error))
    }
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
    const stop = onVideosChanged(refresh)
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      if (refreshTimer) clearTimeout(refreshTimer)
      stop()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  async function copyField(value: string, emptyMessage: string, successMessage: string) {
    const text = value.trim()
    if (!text) {
      push(emptyMessage, 'error')
      return
    }
    try {
      await api.system.copyText(text)
      push(successMessage, 'success')
    } catch {
      push('Não foi possível copiar.', 'error')
    }
  }

  return (
    <PageShell>
      <ShortPublicationRoute />
      <PageHeader
        breadcrumb="Atlas / Canais / Agenda"
        title="Vídeos agendados"
        subtitle="Próximos cadastros do calendário de todos os canais."
        hint="Vídeos publicados saem desta lista e ficam em Vídeos publicados."
      />

      <AgendaClocks />

      {loadError && !loaded ? (
        <AtlasErrorState title="Não foi possível carregar a agenda" error={loadError} onRetry={() => void load()} />
      ) : !loaded ? (
        <p data-tour="page-actions" className="text-sm text-muted">Carregando agenda…</p>
      ) : videos.length === 0 ? (
        <div data-tour="page-actions" className="rounded-xl border border-border-soft bg-card p-6">
          <p className="text-sm text-muted">Nenhum vídeo agendado.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => navigate('/canais')}
              className="text-xs font-medium text-accent hover:underline"
            >
              Abrir canais
            </button>
            <button
              type="button"
              onClick={() => navigate(channelPublishedPath())}
              className="text-xs font-medium text-accent hover:underline"
            >
              Ver publicados
            </button>
          </div>
        </div>
      ) : (
        <div data-tour="page-actions" className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {videos.map((video) => (
            <HomeScheduledVideoCard
              key={video.id}
              video={video}
              onOpen={() => navigate(channelVideoPath(video.channelId, video.id))}
              onOpenProject={
                video.channelType === 'music' && video.projectId
                  ? () => navigate(projectPath('music', video.projectId!))
                  : undefined
              }
              onCopyTitle={() =>
                void copyField(video.title, 'Este vídeo ainda não tem título.', 'Título copiado.')
              }
              onCopyDescription={() =>
                void copyField(
                  video.description,
                  'Este vídeo ainda não tem descrição.',
                  'Descrição copiada.',
                )
              }
            />
          ))}
        </div>
      )}
    </PageShell>
  )
}
