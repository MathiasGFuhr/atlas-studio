import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Eye, EyeOff, Film, KeyRound } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import logoMarkUrl from '../assets/brand/logo-mark.optimized.png'
import stageBackdropUrl from '../assets/intro/sala-de-estreia.jpg'
import { AtlasButton } from '../components/atlas'
import { useOptionalAiClipAccess } from '../hooks/useAiClipAccess'

const UPCOMING_STAGES = [
  {
    colorClass: 'bg-trecho-intro',
    title: 'Análise musical',
    description: 'Mapeia letra, andamento e estrutura completa da faixa.',
  },
  {
    colorClass: 'bg-trecho-pre',
    title: 'Direção e referências',
    description: 'Define conceito visual, elenco e cenários coerentes para o clipe.',
  },
  {
    colorClass: 'bg-trecho-refrao',
    title: 'Performance e B-roll',
    description: 'Combina cenas cantadas em LipSync com tomadas cinematográficas.',
  },
  {
    colorClass: 'bg-trecho-solo',
    title: 'Montagem no editor',
    description: 'Entrega a linha do tempo sincronizada, pronta para acabamento e exportação.',
  },
] as const

/**
 * Tela de aviso do Clipe com IA para usuários sem liberação de testes internos.
 * Apresenta o estágio de desenvolvimento com calma editorial no sistema Luz ambiente
 * e mantém o desbloqueio por senha recolhido sob demanda para a equipe de testes.
 */
export function AiClipLockedPage() {
  const navigate = useNavigate()
  const { unlock } = useOptionalAiClipAccess()
  const inputRef = useRef<HTMLInputElement>(null)
  const [showInternalAccess, setShowInternalAccess] = useState(false)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!showInternalAccess) return
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [showInternalAccess])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setError(null)
    setSubmitting(true)
    try {
      const result = await unlock(password)
      if (!result.unlocked) {
        setError(result.error ?? 'Senha incorreta. O Clipe com IA ainda está em desenvolvimento.')
        requestAnimationFrame(() => {
          inputRef.current?.focus()
          inputRef.current?.select()
        })
      } else {
        setPassword('')
      }
    } catch {
      setError('Não foi possível validar a senha agora. Tente novamente.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="relative isolate flex h-full items-center justify-center overflow-y-auto bg-night px-6 py-10"
      data-testid="ai-clip-locked"
    >
      <img
        src={stageBackdropUrl}
        alt=""
        aria-hidden
        draggable={false}
        decoding="async"
        className="pointer-events-none absolute inset-0 -z-10 h-full w-full select-none object-cover object-bottom opacity-65"
      />

      <section
        aria-labelledby="ai-clip-gate-title"
        className="w-full max-w-[38rem] rounded-2xl bg-card/90 p-7 shadow-card sm:p-10"
      >
        <div className="flex items-center justify-between gap-4">
          <img
            src={logoMarkUrl}
            alt="Atlas Studio"
            draggable={false}
            className="h-8 w-8 rounded-lg object-contain"
          />
          <span className="inline-flex items-center gap-2 rounded-full bg-elevated px-3 py-1 text-caption font-medium text-muted">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-caution" />
            Em preparação
          </span>
        </div>

        <h1
          id="ai-clip-gate-title"
          className="font-display mt-7 text-balance text-headline text-text sm:text-display"
        >
          Clipe com IA em breve
        </h1>

        <p className="mt-3.5 max-w-[54ch] text-body-lg leading-relaxed text-muted">
          Estamos finalizando o fluxo completo de produção de videoclipes musicais no Atlas. Enquanto
          esta etapa passa pelos testes finais, o Editor, Cortes, LipSync, Flow, Prompts e Capas
          seguem liberados normalmente.
        </p>

        <ul className="mt-7 divide-y divide-border-soft border-y border-border-soft">
          {UPCOMING_STAGES.map((stage) => (
            <li key={stage.title} className="flex items-baseline gap-3.5 py-3">
              <span
                aria-hidden
                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${stage.colorClass}`}
              />
              <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-2.5">
                <span className="text-body-sm font-medium text-text sm:w-44 sm:shrink-0">
                  {stage.title}
                </span>
                <span className="mt-0.5 block text-body-sm text-muted sm:mt-0">
                  {stage.description}
                </span>
              </div>
            </li>
          ))}
        </ul>

        <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <AtlasButton
              type="button"
              variant="primary"
              icon={<ArrowLeft aria-hidden className="h-4 w-4" />}
              disabled={submitting}
              onClick={() => navigate('/')}
            >
              Voltar para o Início
            </AtlasButton>
            <AtlasButton
              type="button"
              variant="secondary"
              icon={<Film aria-hidden className="h-4 w-4" />}
              disabled={submitting}
              onClick={() => navigate('/editor')}
            >
              Abrir Editor
            </AtlasButton>
          </div>

          <button
            type="button"
            aria-expanded={showInternalAccess}
            aria-controls="ai-clip-internal-access-panel"
            data-testid="ai-clip-internal-access-toggle"
            onClick={() => {
              setShowInternalAccess((prev) => !prev)
              setError(null)
            }}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-caption text-muted-2 transition-colors duration-150 hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 motion-reduce:transition-none"
          >
            <KeyRound aria-hidden className="h-3.5 w-3.5" />
            Acesso interno
          </button>
        </div>

        {showInternalAccess ? (
          <form
            id="ai-clip-internal-access-panel"
            onSubmit={(event) => void handleSubmit(event)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !submitting) {
                setShowInternalAccess(false)
                setError(null)
              }
            }}
            className="mt-6 border-t border-border-soft pt-5"
          >
            <label
              htmlFor="ai-clip-access-password"
              className="block text-body-sm font-medium text-text"
            >
              Senha de testes internos
            </label>
            <p className="mt-1 text-caption text-muted-2">
              Use apenas se sua equipe autorizou o acesso antecipado nesta sessão.
            </p>

            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <input
                  ref={inputRef}
                  id="ai-clip-access-password"
                  name="aiClipPassword"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="off"
                  value={password}
                  disabled={submitting}
                  placeholder="Digite a senha de acesso"
                  data-testid="ai-clip-password-input"
                  onChange={(event) => {
                    setPassword(event.target.value)
                    if (error) setError(null)
                  }}
                  className="h-10 w-full rounded-lg border border-border bg-input pl-3.5 pr-11 text-body text-text placeholder:text-muted-2 transition-[border-color,background-color] duration-150 hover:border-border-strong focus:border-accent/70 focus:outline-none disabled:cursor-not-allowed disabled:text-disabled motion-reduce:transition-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  disabled={submitting}
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted transition-colors duration-150 hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50 motion-reduce:transition-none"
                >
                  {showPassword ? (
                    <EyeOff aria-hidden className="h-4 w-4" />
                  ) : (
                    <Eye aria-hidden className="h-4 w-4" />
                  )}
                </button>
              </div>

              <AtlasButton
                type="submit"
                variant="primary"
                icon={<KeyRound aria-hidden className="h-4 w-4" />}
                loading={submitting}
                disabled={submitting}
                data-testid="ai-clip-unlock-submit"
              >
                {submitting ? 'Verificando...' : 'Liberar acesso'}
              </AtlasButton>
            </div>

            {error ? (
              <div
                role="alert"
                data-testid="ai-clip-password-error"
                className="mt-3 rounded-lg bg-danger-subtle px-3 py-2 text-body-sm text-danger"
              >
                {error}
              </div>
            ) : null}
          </form>
        ) : null}
      </section>
    </div>
  )
}
