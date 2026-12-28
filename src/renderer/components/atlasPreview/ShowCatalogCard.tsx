import { ArrowUpRight, Clock3, Disc3, ListMusic, Loader2, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { PreviewCatalogItem } from '@shared/atlasPreview/contracts'
import type { PreviewShowView } from '@shared/atlasPreview/show'
import { formatRelativeDate } from '../../lib/utils'
import { Button } from '../Button'
import { Card } from '../Card'
import { songTime } from '../musicInbox/SongPreview'
import { showCardProgress, showWorking } from './showCreator'

/** Um show ocupa um cartão só, com as músicas na ordem. */
export function ShowCatalogCard({ view, previews, updatedAt, busy, onOpen, onDelete }: { view: PreviewShowView; previews: PreviewCatalogItem[]; updatedAt: string; busy: boolean; onOpen: () => void; onDelete: () => void }) {
  const [failed, setFailed] = useState<string | null>(null)
  const { show, songs } = view
  const cover = (previews.find((p) => p.id === show.leadId)?.coverUrl ?? previews.find((p) => p.coverUrl)?.coverUrl) || null
  const working = showWorking(view) || previews.some((p) => p.videoRun || p.automationRunning)
  return (
    <Card padding="none" className={`project-catalog-card flex min-w-0 flex-col transition-colors hover:border-border-strong${working ? ' project-catalog-card-active' : ''}`}>
      <button type="button" disabled={busy} onClick={onOpen} aria-label={`Abrir show ${show.name} no Atlas Preview`} className="project-catalog-link flex min-w-0 flex-1 flex-col rounded-t-xl p-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-50">
        <div className="project-catalog-heading w-full">
          {cover && failed !== cover ? (
            <div className="project-catalog-cover overflow-hidden rounded-lg border border-border-soft bg-cinema-stage"><img src={cover} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" onError={() => setFailed(cover)} /></div>
          ) : (
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-subtle text-accent"><Disc3 className="h-5 w-5" aria-hidden="true" /></div>
          )}
          <div className="min-w-0 flex-1">
            <h3 title={show.name} className="project-catalog-title line-clamp-2 break-words font-display text-base leading-tight font-semibold text-text">{show.name}</h3>
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-2">{songs.map((s) => s.name).join(', ')}</p>
          </div>
          <ArrowUpRight className="project-catalog-arrow h-4 w-4 shrink-0 text-muted-2" aria-hidden="true" />
        </div>
        <div className="project-catalog-meta text-xs text-muted">
          <span className="inline-flex shrink-0 items-center gap-1.5"><ListMusic className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Show · {songs.length} músicas</span>
          <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums"><Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{songTime(songs.reduce((sum, s) => sum + s.duration, 0))}</span>
          <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums">{working && <Loader2 className="h-3 w-3 shrink-0 text-accent motion-safe:animate-spin" aria-hidden="true" />}{showCardProgress(view)}</span>
        </div>
      </button>
      <div className="project-catalog-footer border-t border-border-soft px-4 py-2">
        <time dateTime={updatedAt} title={`Atualizado em ${new Date(updatedAt).toLocaleString('pt-BR')}`} className="min-w-0 text-xs text-muted-2">{formatRelativeDate(updatedAt)}</time>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button variant="ghost" className="project-catalog-delete h-9 w-9 hover:text-danger" icon={<Trash2 className="h-4 w-4 shrink-0" />} title="Excluir show" aria-label={`Excluir show ${show.name}`} disabled={busy} onClick={onDelete} />
          <Button variant="secondary" className="h-9 px-3 py-0 text-xs" aria-label={`Abrir ${show.name}`} disabled={busy} onClick={onOpen}>Abrir</Button>
        </div>
      </div>
    </Card>
  )
}
