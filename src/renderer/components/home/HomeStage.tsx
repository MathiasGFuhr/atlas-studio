import { ChevronRight, Clapperboard } from 'lucide-react'
import { AtlasButton, AtlasStatus } from '../atlas'
import { LocalImageThumb } from '../aiStudio/AiStudioMediaPreview'
import type { HomeFeaturedProduction } from '../../lib/homeFeatured'

/** Resumo operacional da produção real, sem ocupar uma tela inteira. */
export function HomeStage({
  featured,
  onOpenProduction,
}: {
  featured: HomeFeaturedProduction
  onOpenProduction: (runId: string) => void
}) {
  return (
    <section aria-labelledby="home-production-heading">
      <h2 id="home-production-heading" className="mb-3 text-lg font-semibold tracking-[-0.02em]">Continuar produção</h2>
      <div className="flex flex-col items-start gap-4 rounded-xl border border-border-soft bg-card p-3 sm:flex-row sm:items-center">
        <div className="flex aspect-video w-full shrink-0 items-center justify-center overflow-hidden rounded-lg bg-elevated sm:w-36">
          {featured.thumbnailPath ? (
            <LocalImageThumb filePath={featured.thumbnailPath} alt="" thumbWidth={360} className="h-full w-full object-cover" />
          ) : (
            <Clapperboard aria-hidden className="h-7 w-7 text-muted" />
          )}
        </div>
        <div className="w-full min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 truncate text-sm font-semibold" title={featured.name}>{featured.name}</h3>
            <AtlasStatus tone={featured.tone} label={featured.statusLabel} />
          </div>
          <p className="text-xs leading-relaxed text-muted">
            {[featured.artist, featured.scenesCount ? `${featured.scenesCount} cenas` : null, featured.stageDetail].filter(Boolean).join(' · ')}
          </p>
          {featured.percent !== null ? (
            <div className="flex max-w-sm items-center gap-2">
              <div role="progressbar" aria-label="Progresso da produção" aria-valuenow={featured.percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 flex-1 overflow-hidden rounded-full bg-elevated">
                <div className="h-full rounded-full bg-accent" style={{ width: `${featured.percent}%` }} />
              </div>
              <span className="text-xs font-medium tabular-nums">{featured.percent}%</span>
            </div>
          ) : null}
        </div>
        <AtlasButton variant="secondary" size="sm" onClick={() => onOpenProduction(featured.runId)}>
          Abrir <ChevronRight aria-hidden className="h-4 w-4" />
        </AtlasButton>
      </div>
    </section>
  )
}
