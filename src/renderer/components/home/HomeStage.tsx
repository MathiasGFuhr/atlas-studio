import { ArrowRight, Clapperboard, KeyRound, Music2, Plus } from 'lucide-react'
import { AI_CLIP_LOCKED_MESSAGE } from '@shared/workspaceCapabilities'
import { AtlasButton, AtlasStatus } from '../atlas'
import { LocalImageThumb } from '../aiStudio/AiStudioMediaPreview'
import type { HomeFeaturedProduction } from '../../lib/homeFeatured'

const SONG_PARTS: Array<[label: string, color: string, grow: string]> = [
  ['Intro', 'bg-trecho-intro', 'grow'],
  ['Verso', 'bg-trecho-verso', 'grow-[3]'],
  ['Refrão', 'bg-trecho-refrao', 'grow-[3]'],
  ['Ponte', 'bg-trecho-ponte', 'grow-[2]'],
  ['Solo', 'bg-trecho-solo', 'grow-[2]'],
  ['Final', 'bg-trecho-final', 'grow'],
]

/** Abertura do Início: o clipe em andamento ocupa a tela, com a ação de continuar por cima. */
export function HomeStage({
  hello,
  name,
  dateLabel,
  featured,
  onOpenProduction,
  onNewProduction,
  onNewMusicProject,
  productionLocked = false,
}: {
  hello: string
  name: string
  dateLabel: string
  featured: HomeFeaturedProduction | null
  onOpenProduction: (runId: string) => void
  onNewProduction: () => void
  onNewMusicProject: () => void
  /** Clipe com IA protegido por senha: leva para o aviso "em desenvolvimento" com desbloqueio. */
  productionLocked?: boolean
}) {
  const firstName = name.trim().split(/\s+/)[0] || ''
  const greeting = (
    <p className="text-body">
      <span className="font-semibold">
        {hello}
        {firstName ? `, ${firstName}` : ''}.
      </span>{' '}
      <span className="text-muted">{dateLabel}</span>
    </p>
  )

  if (!featured) {
    return (
      <section className="flex min-h-[26rem] flex-col justify-between gap-8 rounded-3xl bg-card p-7 shadow-card sm:p-9">
        {greeting}
        <div>
          <h1 className="font-display max-w-[16ch] text-[42px] leading-[1.02] 2xl:text-[56px]">Qual música vira clipe hoje?</h1>
          <p className="mt-4 max-w-[52ch] text-body-lg leading-relaxed text-muted">
            Escolha uma música. O Atlas cuida do conceito, das referências visuais, do storyboard e da montagem, e você aprova cada etapa.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-2">
            {productionLocked ? (
              <>
                <AtlasButton
                  variant="primary"
                  icon={<Music2 aria-hidden className="h-4 w-4" />}
                  onClick={onNewMusicProject}
                >
                  Projeto de música
                </AtlasButton>
                <AtlasButton
                  variant="secondary"
                  icon={<KeyRound aria-hidden className="h-4 w-4 text-caution" />}
                  onClick={onNewProduction}
                  title={AI_CLIP_LOCKED_MESSAGE}
                  data-testid="home-new-production"
                >
                  Clipe com IA
                </AtlasButton>
              </>
            ) : (
              <>
                <AtlasButton
                  variant="primary"
                  icon={<Clapperboard aria-hidden className="h-4 w-4" />}
                  onClick={onNewProduction}
                  data-testid="home-new-production"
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
              </>
            )}
          </div>
        </div>
        <div aria-hidden className="flex gap-1">
          {SONG_PARTS.map(([label, color, grow]) => (
            <span key={label} className={`font-estreita basis-0 truncate rounded-md px-2 text-[13px] font-bold leading-8 text-tinta ${color} ${grow}`}>
              {label}
            </span>
          ))}
        </div>
      </section>
    )
  }

  return (
    <section className="relative isolate flex min-h-[27rem] flex-col justify-between gap-10 overflow-hidden rounded-3xl bg-card p-7 sm:p-9 2xl:min-h-[32rem]">
      {featured.thumbnailPath ? (
        <div
          aria-hidden
          className="absolute inset-y-0 right-0 -z-10 w-full [mask-image:linear-gradient(to_right,rgb(0_0_0/0.15)_40%,black)] sm:w-[84%] sm:[mask-image:linear-gradient(to_right,transparent_4%,rgb(0_0_0/0.3)_38%,black_66%)]"
        >
          <LocalImageThumb
            filePath={featured.thumbnailPath}
            alt=""
            thumbWidth={1280}
            className="h-full w-full object-cover object-[50%_28%]"
          />
        </div>
      ) : null}

      <div className="flex flex-wrap items-start justify-between gap-3">
        {greeting}
        <AtlasStatus
          tone={featured.tone}
          label={featured.statusLabel}
          pulsing={featured.kind === 'active'}
          className="border-transparent bg-night/85 px-3 py-1.5"
        />
      </div>

      <div className="max-w-[31rem]">
        <p className="text-body font-semibold text-accent">{featured.headline}</p>
        <h1 className="font-display mt-2 line-clamp-3 text-balance pb-2 text-[46px] leading-[1.02] 2xl:text-[60px]" title={featured.name}>
          {featured.name}
        </h1>
        <p className="mt-2 text-body-lg leading-relaxed">
          {featured.artist}
          {featured.scenesCount ? `${featured.artist ? ', ' : ''}${featured.scenesCount} cenas` : ''}
          {featured.stageDetail ? <span className="block text-text/85">{featured.stageDetail}</span> : null}
        </p>

        {featured.percent !== null ? (
          <div className="mt-5 flex max-w-sm items-center gap-3">
            <div
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-text/20"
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
            <span className="text-body font-bold tabular-nums">{featured.percent}%</span>
          </div>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <AtlasButton
            variant="primary"
            icon={<ArrowRight aria-hidden className="h-4 w-4" />}
            onClick={() => onOpenProduction(featured.runId)}
          >
            Abrir produção
          </AtlasButton>
          <AtlasButton variant="secondary" icon={<Plus aria-hidden className="h-4 w-4" />} onClick={onNewProduction}>
            Nova produção
          </AtlasButton>
        </div>
      </div>
    </section>
  )
}
