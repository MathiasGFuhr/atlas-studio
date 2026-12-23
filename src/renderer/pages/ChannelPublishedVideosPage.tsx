import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ChannelVideo } from '@shared/types'
import {
  channelAgendaPath,
  channelVideoPath,
  sortPublishedChannelVideos,
} from '@shared/channelVideos'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { AtlasErrorState } from '../components/atlas/AtlasStateView'
import { HomeScheduledVideoCard } from '../components/home/HomeScheduledVideoCard'
import { getAtlasApi } from '../lib/api'
import { onVideosChanged } from '../lib/videoEvents'
import { useToast } from '../components/Toast'
import { projectPath } from '../lib/environments'

export function ChannelPublishedVideosPage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push } = useToast()
  const [videos, setVideos] = useState<ChannelVideo[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const list = await api.videos.list({ status: 'publicado' })
      setVideos(sortPublishedChannelVideos(list))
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
      <PageHeader
        breadcrumb="Atlas / Canais / Publicados"
        title="Publicações"
        subtitle="Vídeos e Shorts já publicados de todos os canais. Eles não aparecem mais no calendário nem na agenda."
        hint="Para voltar um vídeo para o calendário, abra o registro e mude o status."
      />

      {loadError && !loaded ? (
        <AtlasErrorState title="Não foi possível carregar os publicados" error={loadError} onRetry={() => void load()} />
      ) : !loaded ? (
        <p data-tour="page-actions" className="text-sm text-muted">Carregando publicados…</p>
      ) : videos.length === 0 ? (
        <div data-tour="page-actions" className="rounded-xl border border-border-soft bg-card p-6">
          <p className="text-sm text-muted">Nenhuma publicação ainda.</p>
          <button
            type="button"
            onClick={() => navigate(channelAgendaPath())}
            className="mt-3 text-xs font-medium text-accent hover:underline"
          >
            Abrir agenda
          </button>
        </div>
      ) : (
        <div data-tour="page-actions" className="space-y-6">
          {([{title:'Vídeos publicados',items:videos.filter(video=>video.publicationKind!=='short')},{title:'Shorts publicados',items:videos.filter(video=>video.publicationKind==='short')}]).map(group=><section key={group.title}>
            <h2 className="mb-3 text-sm font-semibold text-text">{group.title} <span className="ml-1 font-normal text-muted">{group.items.length}</span></h2>
            {!group.items.length?<p className="text-sm text-muted">Nenhuma publicação nesta categoria.</p>:<div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {group.items.map((video) => (
            <HomeScheduledVideoCard
              key={video.id}
              video={video}
              onOpen={() => navigate(channelVideoPath(video.channelId, video.id, { tab: 'publicados' }))}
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
            </div>}
          </section>)}
        </div>
      )}
    </PageShell>
  )
}
