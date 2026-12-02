import { ArrowRight, Clapperboard, Music2, Plus } from 'lucide-react'
import { AtlasButton, AtlasKicker, AtlasStatus } from '../atlas'
import type { HomeFeaturedProduction } from '../../lib/homeFeatured'

/**
 * Palco da Home (Visual Renaissance, Etapa 3): um único foco na primeira dobra (H5/E5).
 * Com produção em andamento → "Continue de onde parou"; sem produção → convite para a primeira.
 * Mesma luz da Sala de Estreia: noite profunda, um feixe dourado baixo, título em Instrument Serif.
 */
export function HomeStage({
  hello,
  name,
  dateLabel,
  featured,
  onOpenProduction,
  onNewProduction,
  onNewMusicProject,
}: {
  hello: string
  name: string
  dateLabel: string
  featured: HomeFeaturedProduction | null
  onOpenProduction: (runId: string) => void
  onNewProduction: () => void
  onNewMusicProject: () => void
}) {
  const firstName = name.trim().split(/\s+/)[0] || ''

  return (
    <section className="relative isolate overflow-hidden rounded-[1.75rem] border border-gold-line bg-night shadow-popover">
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_78%_120%,rgb(216_180_110/0.22),transparent_60%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(60%_80%_at_0%_0%,rgb(53_191_155/0.08),transparent_70%)]" />
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-gold/60 to-transparent" />
      </div>

      <div className="relative grid gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-end lg:gap-10 lg:p-10">
        <div className="min-w-0">
          <AtlasKicker brand>{dateLabel}</AtlasKicker>
          <h1 className="mt-3 font-display text-display font-normal tracking-[-0.01em] text-ivory sm:text-display-lg">
            {hello}
            {firstName ? `, ${firstName}` : ''}.
          </h1>
          <p className="mt-3 max-w-md text-body-lg text-muted">Toda música merece um filme.</p>
        </div>

        {featured ? (
          <div className="min-w-0 rounded-2xl border border-border-soft bg-card/70 p-5 backdrop-blur-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <AtlasKicker>{featured.headline}</AtlasKicker>
              <AtlasStatus tone={featured.tone} label={featured.statusLabel} pulsing={featured.kind === 'active'} />
            </div>
            <p className="mt-3 truncate font-display text-title-lg text-text">{featured.name}</p>
            {featured.artist ? <p className="mt-1 truncate text-body text-muted">{featured.artist}</p> : null}
            {featured.percent !== null ? (
              <div className="mt-5 flex items-center gap-3">
                <div
                  className="h-1.5 flex-1 overflow-hidden rounded-full bg-elevated"
                  role="progressbar"
                  aria-label="Progresso da produção"
                  aria-valuenow={featured.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div className="h-full rounded-full bg-accent" style={{ width: `${featured.percent}%` }} />
                </div>
                <span className="text-body-sm font-semibold tabular-nums text-text">{featured.percent}%</span>
              </div>
            ) : null}
            <div className="mt-6 flex flex-wrap gap-2">
              <AtlasButton variant="primary" icon={<ArrowRight aria-hidden className="h-4 w-4" />} onClick={() => onOpenProduction(featured.runId)}>
                Abrir produção
              </AtlasButton>
              <AtlasButton variant="secondary" icon={<Plus aria-hidden className="h-4 w-4" />} onClick={onNewProduction}>
                Nova produção
              </AtlasButton>
            </div>
          </div>
        ) : (
          <div className="min-w-0 rounded-2xl border border-border-soft bg-card/70 p-5 backdrop-blur-sm sm:p-6">
            <AtlasKicker>Comece aqui</AtlasKicker>
            <p className="mt-3 font-display text-title-lg text-text">Sua primeira produção</p>
            <p className="mt-2 text-body text-muted">
              Escolha uma música e o Atlas propõe o conceito, a direção de arte, as cenas e o clipe — você aprova cada passo.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <AtlasButton variant="primary" icon={<Clapperboard aria-hidden className="h-4 w-4" />} onClick={onNewProduction}>
                Nova produção
              </AtlasButton>
              <AtlasButton variant="ghost" icon={<Music2 aria-hidden className="h-4 w-4" />} onClick={onNewMusicProject}>
                Projeto de música
              </AtlasButton>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
