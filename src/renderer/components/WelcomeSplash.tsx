import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import { version as appVersion } from '../../../package.json'
import heroImage from '../assets/home-hero.jpg'
import studioConsoleImage from '../assets/sidebar-bg.jpg'
import { AtlasLogo } from './AtlasLogo'
import { BlurText } from './bits/BlurText'
import { ShinyText } from './bits/ShinyText'
import { dayOfYear } from './home/homeQuotes'
import { markWelcomeShownToday } from '../lib/welcomeVisibility'

const PROGRESS_DELAY_MS = 150
const PROGRESS_MS = 1100
/** Mantém 100% visível por um instante antes de abrir a cortina para o workspace. */
const VISIBLE_MS = PROGRESS_DELAY_MS + PROGRESS_MS + 250
const EXIT_MS = 300

/** Uma frase por dia, na ordem do calendário. */
const LINES = [
  'O estúdio está pronto. Bora criar algo que ninguém esquece.',
  'Mais um dia para transformar ideia em hit.',
  'Seus projetos esperaram por você. Hora de soltar o play.',
  'Cada sessão aqui vira catálogo. Vamos fazer a de hoje valer.',
  'Luz acesa, mesa ligada. O palco é seu.',
  'Hoje é dia de terminar o que começou — e começar o próximo.',
  'O algoritmo não para. Você também não.',
  'Respira, foca e manda ver. O Atlas cuida do resto.',
  'Grandes canais nascem de dias comuns bem trabalhados.',
  'A próxima faixa pode ser a que muda tudo.',
  'Quem publica todo dia não depende de sorte.',
  'Hoje a ideia sai da cabeça e vai para a tela.',
  'O público ainda não sabe, mas está esperando o seu próximo vídeo.',
  'Disciplina hoje, alcance amanhã.',
  'Uma cena por vez. Um sucesso por vez.',
  'O seu estilo é a sua assinatura. Capricha nela hoje.',
  'Menos espera, mais lançamento.',
  'Tudo pronto para mais um dia de criação sem limites.',
  'O play que você der hoje ecoa a semana inteira.',
  'Criar é a parte divertida. Bora começar por ela.',
  'Consistência transforma esforço em audiência.',
  'Seu catálogo cresce cada vez que você aparece.',
  'Hoje tem cena nova, prompt novo e meta batida.',
  'A inspiração gosta de encontrar você trabalhando.',
  'Faça hoje o vídeo que você gostaria de assistir.',
  'Ritmo de produção: ligado.',
  'Pequenos avanços todo dia viram resultado gigante.',
  'O mundo precisa ouvir o que você está criando.',
  'Mais um dia, mais uma chance de viralizar.',
  'Foco no processo. O resultado vem junto.',
  'Bem-vindo de volta ao seu centro de comando.',
]

/** Alturas relativas do espectro simétrico (21 barras) em torno do eixo central. */
const SPECTRUM_BARS = [
  0.22, 0.34, 0.48, 0.38, 0.62, 0.52, 0.78, 0.66, 0.9, 0.76, 1, 0.76, 0.9, 0.66, 0.78, 0.52,
  0.62, 0.38, 0.48, 0.34, 0.22,
]

function greeting(now: Date) {
  const hour = now.getHours()
  if (hour < 5) return 'Madrugada criativa'
  if (hour < 12) return 'Bom dia'
  if (hour < 18) return 'Boa tarde'
  return 'Boa noite'
}

function stageLabel(progress: number): string {
  if (progress < 36) return 'Inicializando núcleo criativo...'
  if (progress < 82) return 'Sincronizando catálogo, canais e IA...'
  if (progress < 100) return 'Calibrando ambiente de produção...'
  return 'Estúdio pronto para produção'
}

export function WelcomeSplash({ name, onDone }: { name: string; onDone: () => void }) {
  const [leaving, setLeaving] = useState(false)
  const [progress, setProgress] = useState(0)
  const firstName = name.trim().split(/\s+/)[0] || ''

  const { hello, line, dateLabel, timeLabel } = useMemo(() => {
    const now = new Date()
    return {
      hello: greeting(now),
      line: LINES[dayOfYear(now) % LINES.length] ?? LINES[0],
      dateLabel: new Intl.DateTimeFormat('pt-BR', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }).format(now),
      timeLabel: new Intl.DateTimeFormat('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(now),
    }
  }, [])

  const leave = useCallback(() => {
    setLeaving((current) => (current ? current : true))
  }, [])

  useEffect(() => {
    markWelcomeShownToday()
    const startAt = performance.now() + PROGRESS_DELAY_MS
    const interval = window.setInterval(() => {
      const elapsed = performance.now() - startAt
      if (elapsed <= 0) return
      const ratio = Math.min(1, elapsed / PROGRESS_MS)
      // Curva ease-out suave para sensação de instrumento de precisão
      const eased = 1 - Math.pow(1 - ratio, 2.2)
      const next = Math.min(100, Math.round(eased * 100))
      setProgress((prev) => (next > prev ? next : prev))
      if (ratio >= 1) window.clearInterval(interval)
    }, 45)

    const timer = window.setTimeout(leave, VISIBLE_MS)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        leave()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearInterval(interval)
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onKey)
    }
  }, [leave])

  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(onDone, EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [leaving, onDone])

  const ready = progress >= 100

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Boas-vindas ao Atlas Studio"
      onClick={leave}
      className={`atlas-welcome group/welcome fixed inset-0 z-[300] flex cursor-pointer flex-col justify-between overflow-hidden bg-[#030809] select-none ${
        leaving ? 'atlas-welcome--leaving' : ''
      }`}
    >
      {/* —— Camada 1: Atmosfera cinematográfica em profundidade —— */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        {/* Horizonte superior: globo & feixes celestes sem distorcer */}
        <div
          className="absolute inset-x-0 top-0 h-[66%]"
          style={{
            WebkitMaskImage:
              'radial-gradient(ellipse 72% 68% at 56% 34%, rgb(0 0 0 / 0.52) 0%, rgb(0 0 0 / 0.18) 54%, transparent 82%)',
            maskImage:
              'radial-gradient(ellipse 72% 68% at 56% 34%, rgb(0 0 0 / 0.52) 0%, rgb(0 0 0 / 0.18) 54%, transparent 82%)',
          }}
        >
          <img
            src={heroImage}
            alt=""
            draggable={false}
            className="atlas-welcome__bg h-full w-full object-cover object-[52%_28%]"
          />
        </div>

        {/* Reflexo quente de console analógico na base */}
        <div
          className="absolute inset-x-0 bottom-0 h-[44%] opacity-30"
          style={{
            WebkitMaskImage:
              'radial-gradient(ellipse 46% 70% at 50% 100%, rgb(0 0 0 / 0.65) 0%, transparent 75%)',
            maskImage:
              'radial-gradient(ellipse 46% 70% at 50% 100%, rgb(0 0 0 / 0.65) 0%, transparent 75%)',
          }}
        >
          <img
            src={studioConsoleImage}
            alt=""
            draggable={false}
            className="h-full w-full object-cover object-center blur-[2px]"
          />
        </div>

        {/* Grade arquitetônica sutil de sala de masterização */}
        <div className="atlas-welcome__grid absolute inset-0" />

        {/* Iluminação volumétrica dupla: ouro escovado + verde esmeralda */}
        <div className="atlas-welcome__halo-gold absolute left-1/2 top-[28%] h-[30rem] w-[44rem] -translate-x-1/2 -translate-y-1/2 rounded-full" />
        <div className="atlas-welcome__glow absolute left-1/2 top-[48%] h-[36rem] w-[36rem] rounded-full" />

        {/* Vinheta cinematográfica periférica */}
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_82%_76%_at_50%_46%,transparent_28%,#030809_96%)]" />
      </div>

      {/* —— Camada 2: Moldura arquitetônica & retículas de precisão —— */}
      <div
        className="pointer-events-none absolute inset-3.5 rounded-[1.5rem] border border-white/[0.045] sm:inset-6"
        aria-hidden
      >
        <span className="absolute -left-px -top-px h-4 w-4 rounded-tl-[1.5rem] border-l border-t border-[#d8b46e]/55" />
        <span className="absolute -right-px -top-px h-4 w-4 rounded-tr-[1.5rem] border-r border-t border-accent/55" />
        <span className="absolute -bottom-px -left-px h-4 w-4 rounded-bl-[1.5rem] border-b border-l border-accent/45" />
        <span className="absolute -bottom-px -right-px h-4 w-4 rounded-br-[1.5rem] border-b border-r border-[#d8b46e]/45" />
      </div>

      {/* —— Camada 3: HUD Superior de Telemetria do Estúdio —— */}
      <header className="atlas-welcome__in relative z-10 flex items-center justify-between px-7 pt-7 sm:px-11 sm:pt-10 [animation-delay:80ms]">
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-accent shadow-[0_0_10px_#35bf9b]" />
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-[0.28em] text-text/80">
            <ShinyText speed={6}>Atlas Engine</ShinyText>
          </span>
          <span className="hidden rounded-full border border-[#d8b46e]/25 bg-[#d8b46e]/[0.08] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.2em] text-[#e6c788] sm:inline-block">
            Suite Master 2.0
          </span>
        </div>

        <div className="flex items-center gap-2.5 text-[10px] font-medium uppercase tracking-[0.22em] text-muted-2 tabular-nums">
          <span className="hidden sm:inline">{dateLabel}</span>
          <span className="hidden text-white/20 sm:inline" aria-hidden>
            ·
          </span>
          <span>{timeLabel}</span>
          <span className="text-white/20" aria-hidden>
            ·
          </span>
          <span className="text-[#d8b46e]/85">v{appVersion}</span>
        </div>
      </header>

      {/* —— Camada 4: Palco Central Monumental —— */}
      <main className="relative z-10 mx-auto flex w-full max-w-3xl flex-col items-center px-6 text-center">
        {/* Emblema oficial com anéis orbitais de precisão */}
        <div className="relative flex items-center justify-center">
          {/* Anéis celestes concêntricos (GPU transform: rotate) */}
          <svg
            viewBox="0 0 360 360"
            fill="none"
            aria-hidden
            className="atlas-welcome__orbit pointer-events-none absolute h-[19rem] w-[19rem] opacity-70 sm:h-[23rem] sm:w-[23rem]"
          >
            <defs>
              <linearGradient id="atlas-orbit-gold" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#e6c788" stopOpacity="0.42" />
                <stop offset="45%" stopColor="#35bf9b" stopOpacity="0.12" />
                <stop offset="100%" stopColor="#e6c788" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="atlas-orbit-emerald" x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#35bf9b" stopOpacity="0.38" />
                <stop offset="55%" stopColor="#e6c788" stopOpacity="0.1" />
                <stop offset="100%" stopColor="#35bf9b" stopOpacity="0" />
              </linearGradient>
            </defs>
            <circle
              cx="180"
              cy="180"
              r="164"
              stroke="url(#atlas-orbit-gold)"
              strokeWidth="0.85"
              strokeDasharray="6 10 48 10"
            />
            <circle
              cx="180"
              cy="180"
              r="136"
              stroke="url(#atlas-orbit-emerald)"
              strokeWidth="0.75"
              strokeDasharray="90 24 14 24"
            />
            <circle cx="180" cy="16" r="2" fill="#e6c788" fillOpacity="0.75" />
            <circle cx="316" cy="180" r="1.75" fill="#35bf9b" fillOpacity="0.75" />
          </svg>

          <div className="atlas-welcome__logo relative overflow-hidden px-4 py-1">
            <AtlasLogo
              variant="horizontal"
              className="h-auto w-[236px] drop-shadow-[0_24px_48px_rgb(0_0_0/0.9)] sm:w-[292px]"
              alt="Atlas Studio — Central de Produção Musical"
            />
            <span
              aria-hidden
              className="atlas-welcome__sheen pointer-events-none absolute inset-0"
            />
          </div>
        </div>

        {/* Equalizador simétrico vivo de estúdio */}
        <div
          aria-hidden
          className="atlas-welcome__in mt-2 flex h-5 items-center justify-center gap-[4px] [animation-delay:320ms]"
        >
          {SPECTRUM_BARS.map((peak, index) => {
            const centerDist = Math.abs(index - 10) / 10
            const isGold = centerDist < 0.36
            return (
              <span
                key={index}
                className={`atlas-welcome__eq-bar inline-block h-full w-[2px] rounded-full ${
                  isGold
                    ? 'bg-gradient-to-t from-accent/70 via-[#e6c788] to-[#fff3d1]'
                    : 'bg-gradient-to-t from-accent/25 via-accent/80 to-[#9ef0d8]'
                }`}
                style={
                  {
                    '--eq-min': `${Math.max(0.18, peak * 0.32).toFixed(2)}`,
                    '--eq-max': `${peak.toFixed(2)}`,
                    animationDelay: `${index * 65}ms`,
                  } as CSSProperties
                }
              />
            )
          })}
        </div>

        {/* Saudação editorial monumental */}
        <h1 className="home-greeting mt-5 text-[2.7rem] leading-[0.98] tracking-[-0.03em] text-text drop-shadow-[0_6px_28px_rgb(0_0_0/0.75)] sm:text-[4.15rem] lg:text-[4.65rem]">
          <BlurText
            text={`${hello}${firstName ? ',' : ''}`}
            delay={380}
            stagger={80}
            className="home-greeting__hello text-[#dce5eb]"
          />
          {firstName ? (
            <>
              {' '}
              <span className="atlas-blur-word" style={{ animationDelay: '580ms' }}>
                <span className="atlas-welcome__name">{firstName}</span>
              </span>
            </>
          ) : null}
        </h1>

        {/* Frase curada do dia */}
        <p className="atlas-welcome__in mt-4 max-w-lg text-balance text-[15px] leading-relaxed text-muted/90 sm:text-[16.5px] [animation-delay:780ms]">
          “{line}”
        </p>
      </main>

      {/* —— Camada 5: Console Inferior Glassmórfico de Inicialização —— */}
      <footer className="atlas-welcome__in relative z-10 mx-auto mb-7 w-full max-w-[460px] px-6 sm:mb-10 [animation-delay:920ms]">
        <div className="rounded-2xl border border-white/[0.08] bg-[#071113]/75 px-4 py-3.5 shadow-[0_24px_60px_-16px_rgb(0_0_0/0.92),inset_0_1px_0_rgb(255_255_255/0.07)] backdrop-blur-md transition-colors duration-300 group-hover/welcome:border-[#d8b46e]/25">
          <div className="flex items-center justify-between gap-3 text-[11px]">
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles
                className={`h-3.5 w-3.5 shrink-0 transition-colors duration-300 ${
                  ready ? 'text-[#e6c788]' : 'text-accent'
                }`}
              />
              <span className="truncate font-medium text-text/90">{stageLabel(progress)}</span>
            </div>
            <span className="shrink-0 font-semibold tabular-nums tracking-wider text-[#e6c788]">
              {String(progress).padStart(2, '0')}%
            </span>
          </div>

          {/* Barra de precisão esmeralda → ouro escovado */}
          <div className="mt-2.5 h-[3px] w-full overflow-hidden rounded-full bg-white/[0.07]">
            <div
              className="atlas-welcome__bar h-full w-full rounded-full"
              style={{
                animationDuration: `${PROGRESS_MS}ms`,
                animationDelay: `${PROGRESS_DELAY_MS}ms`,
              }}
            />
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-[10.5px] text-muted-2">
            <span>Clique em qualquer lugar para abrir</span>
            <span className="inline-flex items-center gap-1.5 font-medium text-text/85 transition-colors group-hover/welcome:text-[#e6c788]">
              Entrar
              <kbd className="rounded border border-white/12 bg-white/[0.05] px-1.5 py-0.5 font-sans text-[9.5px] font-semibold tracking-wide text-muted">
                Enter ↵
              </kbd>
              <ArrowRight className="h-3 w-3 transition-transform duration-300 ease-out group-hover/welcome:translate-x-0.5" />
            </span>
          </div>
        </div>
      </footer>
    </div>
  )
}
