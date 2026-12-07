import { ArrowRight, Clapperboard, Film, Music2, Plus } from 'lucide-react'
import { AtlasButton, AtlasKicker, AtlasStatus } from '../atlas'
import { LocalImageThumb } from '../aiStudio/AiStudioMediaPreview'
import type { HomeFeaturedProduction } from '../../lib/homeFeatured'

/**
 * Cinema Screening Stage da Home:
 * Direção editorial à esquerda + quadro 16:9 cinematográfico sem aninhamento card-dentro-de-card à direita.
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
    <section className="relative isolate overflow-hidden rounded-xl border border-border-soft bg-night">
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-gold/50 to-transparent" />
        <div className="absolute inset-0 bg-[radial-gradient(80%_70%_at_10%_0%,rgb(216_180_110/0.07),transparent_65%)]" />
      </div>

      <div className="relative grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-center lg:gap-8">
        {/* Coluna Editorial & Ação */}
        <div className="flex min-w-0 flex-col justify-between gap-5">
          <div className="min-w-0">
            <AtlasKicker brand>{dateLabel}</AtlasKicker>
            <h1 className="mt-2 font-display text-[32px] font-normal leading-[1.08] tracking-[-0.015em] text-ivory sm:text-[38px]">
              {hello}
              {firstName ? `, ${firstName}` : ''}.
            </h1>
            <p className="mt-2 text-body text-muted">
              Toda música merece um filme.
            </p>
          </div>

          {featured ? (
            <div className="flex flex-col gap-3.5 border-t border-border-soft/80 pt-4">
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-[0.12em] text-gold">
                  {featured.headline}
                </p>
                <p className="mt-1 truncate font-display text-[24px] leading-tight text-text">
                  {featured.name}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                  {featured.artist ? <span className="truncate">{featured.artist}</span> : null}
                  {featured.artist && featured.stageDetail ? <span className="text-muted-2">·</span> : null}
                  {featured.stageDetail ? <span className="truncate">{featured.stageDetail}</span> : null}
                </div>
              </div>

              {featured.percent !== null ? (
                <div className="flex items-center gap-3">
                  <div
                    className="h-1 flex-1 overflow-hidden rounded-full bg-elevated"
                    role="progressbar"
                    aria-label="Progresso da produção"
                    aria-valuenow={featured.percent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-300"
                      style={{ width: `${featured.percent}%` }}
                    />
                  </div>
                  <span className="text-xs font-semibold tabular-nums text-text">
                    {featured.percent}%
                  </span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <AtlasButton
                  variant="primary"
                  icon={<ArrowRight aria-hidden className="h-4 w-4" />}
                  onClick={() => onOpenProduction(featured.runId)}
                >
                  Abrir produção
                </AtlasButton>
                <AtlasButton
                  variant="secondary"
                  icon={<Plus aria-hidden className="h-4 w-4" />}
                  onClick={onNewProduction}
                >
                  Nova produção
                </AtlasButton>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3.5 border-t border-border-soft/80 pt-4">
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-[0.12em] text-gold">
                  Comece aqui
                </p>
                <p className="mt-1 font-display text-[22px] leading-tight text-text">
                  Sua primeira produção
                </p>
                <p className="mt-1.5 text-body-sm text-muted">
                  Escolha uma música e o Atlas conduz o conceito, a Bíblia Visual, o storyboard e a montagem final.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <AtlasButton
                  variant="primary"
                  icon={<Clapperboard aria-hidden className="h-4 w-4" />}
                  onClick={onNewProduction}
                >
                  Nova produção
                </AtlasButton>
                <AtlasButton
                  variant="secondary"
                  icon={<Music2 aria-hidden className="h-4 w-4" />}
                  onClick={onNewMusicProject}
                >
                  Projeto de música
                </AtlasButton>
              </div>
            </div>
          )}
        </div>

        {/* Coluna Palco Cinematográfico 16:9 */}
        {featured ? (
          <button
            type="button"
            onClick={() => onOpenProduction(featured.runId)}
            aria-label={`Abrir produção ${featured.name}`}
            className="group relative aspect-video w-full overflow-hidden rounded-lg border border-white/[0.08] bg-topbar text-left transition-colors hover:border-gold/45"
          >
            {featured.thumbnailPath ? (
              <LocalImageThumb
                filePath={featured.thumbnailPath}
                alt={featured.name}
                thumbWidth={960}
                className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-[radial-gradient(100%_90%_at_50%_100%,rgb(216_180_110/0.14),rgb(11_15_20/1)_72%)] text-muted">
                <Film className="h-7 w-7 text-gold/75" />
                <span className="text-xs font-medium text-muted">
                  Quadro cinematográfico disponível após referências visuais
                </span>
              </div>
            )}

            {/* Scrim cinematográfico inferior */}
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-night/95 via-night/55 to-transparent"
              aria-hidden
            />

            {/* Status & metadado do quadro */}
            <div className="absolute left-3 top-3">
              <AtlasStatus
                tone={featured.tone}
                label={featured.statusLabel}
                pulsing={featured.kind === 'active'}
                className="bg-night/85"
              />
            </div>

            <div className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium uppercase tracking-[0.12em] text-gold/90">
                  Screening Room · 16:9
                </p>
                <p className="mt-0.5 truncate text-sm font-medium text-ivory">
                  {featured.name}
                </p>
              </div>
              {featured.scenesCount && featured.scenesCount > 0 ? (
                <span className="shrink-0 rounded border border-white/15 bg-night/80 px-2 py-0.5 text-xs font-medium tabular-nums text-ivory">
                  {featured.scenesCount} cenas
                </span>
              ) : null}
            </div>
          </button>
        ) : (
          <div className="relative flex aspect-video w-full flex-col justify-between overflow-hidden rounded-lg border border-border-soft bg-[radial-gradient(100%_95%_at_65%_100%,rgb(216_180_110/0.14),rgb(11_15_20/1)_72%)] p-5">
            <div className="flex items-center justify-between text-xs uppercase tracking-[0.14em] text-gold/80">
              <span>Atlas Cinema Deck</span>
              <span className="tabular-nums text-muted-2">16:9 · 24fps</span>
            </div>
            <div className="my-auto flex flex-col items-start gap-2">
              <p className="font-display text-[26px] leading-tight text-ivory">
                Direção autoral, da partitura ao corte final.
              </p>
              <p className="max-w-md text-xs leading-relaxed text-muted">
                Análise musical, direção criativa, Bíblia Visual, storyboard e edição em timeline profissional no mesmo estúdio.
              </p>
            </div>
            <div className="h-px w-full bg-gradient-to-r from-gold/40 via-border-soft to-transparent" />
          </div>
        )}
      </div>
    </section>
  )
}
