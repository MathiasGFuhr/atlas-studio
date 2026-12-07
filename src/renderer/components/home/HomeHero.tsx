import { ArrowRight, Sparkles } from 'lucide-react'
import heroImage from '../../assets/home-hero.jpg'
import { AtlasLogo } from '../AtlasLogo'
import { quoteForDate } from './homeQuotes'
import { BlurText } from '../bits/BlurText'
import { ShinyText } from '../bits/ShinyText'

export function HomeHero({
  hello,
  name,
  dateLabel,
  onPrimaryAction,
}: {
  hello: string
  name: string
  dateLabel: string
  onPrimaryAction?: () => void
}) {
  const firstName = name.trim().split(/\s+/)[0] || ''

  return (
    <section className="home-v2-hero relative isolate overflow-hidden rounded-[1.75rem] border border-border-soft/70 shadow-popover">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div
          className="absolute inset-y-0 right-0 w-full sm:w-[84%] lg:w-[80%]"
          style={{
            WebkitMaskImage:
              'linear-gradient(to right, transparent 0%, rgb(0 0 0 / 0.55) 14%, black 30%)',
            maskImage:
              'linear-gradient(to right, transparent 0%, rgb(0 0 0 / 0.55) 14%, black 30%)',
          }}
        >
          <img
            src={heroImage}
            alt=""
            draggable={false}
            className="home-v2-hero__bg h-full w-full select-none object-cover object-[52%_center] sm:object-[48%_center]"
          />
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-[#0a0a0a]/96 via-[#0a0a0a]/82 to-[#0a0a0a]/30 sm:bg-[linear-gradient(90deg,#0a0a0a_0%,rgb(10_10_10/0.88)_28%,rgb(10_10_10/0.38)_46%,transparent_62%)]" />
        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#0a0a0a]/80 via-[#0a0a0a]/25 to-transparent" />
        <div className="home-v2-hero__bloom pointer-events-none absolute -left-20 top-1/2 h-[26rem] w-[26rem] -translate-y-1/2 rounded-full" />
      </div>

      <div className="relative flex min-h-[280px] flex-col justify-end px-6 py-7 sm:min-h-[320px] sm:px-9 sm:py-9 lg:min-h-[340px]">
        <div className="home-v2-hero__in max-w-xl" style={{ animationDelay: '80ms' }}>
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <AtlasLogo variant="mark" className="h-9 w-9 rounded-xl shadow-card" />
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.28em] text-accent">
                <ShinyText speed={5}>Era 2.0</ShinyText>
              </p>
              <p className="mt-0.5 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-2">
                Atlas Studio · {dateLabel}
              </p>
            </div>
          </div>

          <h1 className="home-greeting text-[2.35rem] leading-[1.02] tracking-[-0.03em] text-text drop-shadow-[0_2px_16px_rgb(0_0_0/0.45)] sm:text-[3.15rem] lg:text-[3.4rem]">
            <BlurText
              text={`${hello}${firstName ? ',' : ''}`}
              delay={140}
              className="home-greeting__hello"
            />
            {firstName ? (
              <>
                {' '}
                <span className="atlas-blur-word" style={{ animationDelay: '320ms' }}>
                  <span className="home-v2-hero__name">{firstName}</span>
                </span>
              </>
            ) : null}
          </h1>

          <p className="atlas-rise mt-4 max-w-[28rem] text-[15px] leading-relaxed text-pretty text-muted drop-shadow-[0_1px_10px_rgb(0_0_0/0.55)] sm:text-base" style={{ animationDelay: '420ms' }}>
            O centro de comando da produção musical com IA — mais preciso, mais rápido, mais seu.
          </p>

          <div className="atlas-rise mt-7 flex flex-wrap items-center gap-3" style={{ animationDelay: '520ms' }}>
            {onPrimaryAction ? (
              <button
                type="button"
                onClick={onPrimaryAction}
                className="atlas-press group/cta inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-sm font-semibold text-on-accent shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_10px_28px_-12px_rgb(53_191_155/0.7)] hover:bg-accent-hover"
              >
                <Sparkles className="h-4 w-4" />
                Novo projeto
                <ArrowRight className="h-4 w-4 opacity-80 transition-transform duration-300 ease-out group-hover/cta:translate-x-0.5" />
              </button>
            ) : null}
            <p className="home-greeting max-w-sm text-[0.95rem] leading-snug text-muted/90 drop-shadow-[0_1px_10px_rgb(0_0_0/0.65)] sm:text-[1.05rem]">
              “{quoteForDate()}”
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
