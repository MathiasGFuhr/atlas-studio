import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import { version as appVersion } from '../../../package.json'
import heroImage from '../assets/home-hero.jpg'
import studioConsoleImage from '../assets/sidebar-bg.jpg'
import { AtlasLogo } from './AtlasLogo'
import { ShinyText } from './bits/ShinyText'
import { markPremiereV2Seen } from '../lib/welcomeVisibility'

const EXIT_MS = 720
/** Tempo até o CTA aparecer; Enter/Espaço já pulam antes. */
const CTA_READY_MS = 2400

export function WelcomePremiereV2({
  name,
  onDone,
}: {
  name: string
  onDone: () => void
}) {
  const [leaving, setLeaving] = useState(false)
  const [ctaReady, setCtaReady] = useState(false)
  const firstName = name.trim().split(/\s+/)[0] || ''

  const leave = useCallback(() => {
    if (leaving) return
    markPremiereV2Seen()
    setLeaving(true)
  }, [leaving])

  useEffect(() => {
    const ctaTimer = window.setTimeout(() => setCtaReady(true), CTA_READY_MS)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        leave()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(ctaTimer)
      window.removeEventListener('keydown', onKey)
    }
  }, [leave])

  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(onDone, EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [leaving, onDone])

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Atlas Studio 2.0"
      className={`atlas-premiere fixed inset-0 z-[300] flex flex-col justify-between overflow-hidden bg-[#030809] select-none ${
        leaving ? 'atlas-premiere--leaving' : ''
      }`}
    >
      {/* Atmosfera em profundidade */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div
          className="absolute inset-x-0 top-0 h-[68%]"
          style={{
            WebkitMaskImage:
              'radial-gradient(ellipse 75% 70% at 55% 36%, rgb(0 0 0 / 0.56) 0%, rgb(0 0 0 / 0.2) 55%, transparent 84%)',
            maskImage:
              'radial-gradient(ellipse 75% 70% at 55% 36%, rgb(0 0 0 / 0.56) 0%, rgb(0 0 0 / 0.2) 55%, transparent 84%)',
          }}
        >
          <img
            src={heroImage}
            alt=""
            draggable={false}
            className="atlas-premiere__bg h-full w-full object-cover object-[52%_28%]"
          />
        </div>
        <div
          className="absolute inset-x-0 bottom-0 h-[44%] opacity-30"
          style={{
            WebkitMaskImage:
              'radial-gradient(ellipse 48% 70% at 50% 100%, rgb(0 0 0 / 0.65) 0%, transparent 75%)',
            maskImage:
              'radial-gradient(ellipse 48% 70% at 50% 100%, rgb(0 0 0 / 0.65) 0%, transparent 75%)',
          }}
        >
          <img
            src={studioConsoleImage}
            alt=""
            draggable={false}
            className="h-full w-full object-cover object-center blur-[2px]"
          />
        </div>
        <div className="atlas-welcome__grid absolute inset-0" />
        <div className="atlas-welcome__halo-gold absolute left-1/2 top-[28%] h-[32rem] w-[46rem] -translate-x-1/2 -translate-y-1/2 rounded-full" />
        <div className="atlas-premiere__bloom pointer-events-none absolute left-1/2 top-[46%] h-[38rem] w-[38rem] rounded-full" />
        <div className="atlas-premiere__sheen pointer-events-none absolute inset-0" aria-hidden="true" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_82%_76%_at_50%_46%,transparent_26%,#030809_96%)]" />
      </div>

      {/* Moldura arquitetônica */}
      <div
        className="pointer-events-none absolute inset-3.5 rounded-[1.5rem] border border-white/[0.05] sm:inset-6"
        aria-hidden
      >
        <span className="absolute -left-px -top-px h-4 w-4 rounded-tl-[1.5rem] border-l border-t border-[#d8b46e]/60" />
        <span className="absolute -right-px -top-px h-4 w-4 rounded-tr-[1.5rem] border-r border-t border-accent/60" />
        <span className="absolute -bottom-px -left-px h-4 w-4 rounded-bl-[1.5rem] border-b border-l border-accent/50" />
        <span className="absolute -bottom-px -right-px h-4 w-4 rounded-br-[1.5rem] border-b border-r border-[#d8b46e]/50" />
      </div>

      <header className="relative z-10 flex items-center justify-between px-7 pt-7 sm:px-11 sm:pt-10">
        <span className="inline-flex items-center gap-2 rounded-full border border-[#d8b46e]/30 bg-[#d8b46e]/[0.08] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.28em] text-[#e6c788]">
          <Sparkles className="h-3 w-3" />
          <ShinyText speed={5}>Era 2.0 · Estreia</ShinyText>
        </span>
        <span className="text-[10px] font-medium uppercase tracking-[0.24em] text-muted-2 tabular-nums">
          v{appVersion}
        </span>
      </header>

      <div className="relative z-10 mx-auto flex max-w-3xl flex-col items-center px-6 text-center">
        <div className="atlas-premiere__mark mb-4">
          <AtlasLogo
            variant="horizontal"
            className="h-auto w-[260px] drop-shadow-[0_26px_54px_rgb(0_0_0/0.92)] sm:w-[320px]"
            alt="Atlas Studio — Central de Produção Musical"
          />
        </div>

        <h1 className="atlas-premiere__brand home-greeting mt-2 text-[2.75rem] leading-[1.02] text-text sm:text-[4.25rem] md:text-[4.9rem]">
          O novo padrão de <span className="atlas-welcome__name">criação musical</span>
        </h1>

        <p className="atlas-premiere__line mt-5 max-w-xl text-balance text-base leading-relaxed text-muted sm:text-lg">
          {firstName
            ? `${firstName}, você está entrando no centro de comando definitivo para produzir, orquestrar e lançar em nível máximo.`
            : 'Você está entrando no centro de comando definitivo para produzir, orquestrar e lançar em nível máximo.'}
        </p>

        <button
          type="button"
          onClick={leave}
          disabled={!ctaReady}
          className="atlas-premiere__cta atlas-press group mt-9 inline-flex h-12 items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-accent via-[#42cca7] to-[#d8b46e] px-8 text-sm font-semibold text-[#04120e] shadow-[0_18px_48px_-12px_rgb(53_191_155/0.55),inset_0_1px_0_rgb(255_255_255/0.35)] hover:brightness-105 disabled:pointer-events-none"
        >
          Entrar no Atlas Studio
          <ArrowRight className="h-4 w-4 transition-transform duration-300 ease-out group-hover:translate-x-0.5" />
        </button>

        <p className="atlas-premiere__hint mt-3.5 text-[11px] tracking-wide text-muted-2">
          Pressione <kbd className="rounded border border-white/12 bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-text/80">Enter ↵</kbd> para iniciar
        </p>
      </div>

      <div className="h-8" aria-hidden />
    </div>
  )
}
