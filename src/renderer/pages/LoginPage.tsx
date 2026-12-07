import { useEffect, useState } from 'react'
import type { AtlasSession } from '@shared/account'
import type { AtlasRuntimeBuildInfo } from '@shared/types'
import { AtlasLogo } from '../components/AtlasLogo'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { getAtlasApi } from '../lib/api'
import salaDeEstreiaImg from '../assets/intro/sala-de-estreia.jpg'

export function LoginPage({
  onSignedIn,
}: {
  onSignedIn: (session: AtlasSession) => void
}) {
  const api = getAtlasApi()
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [buildInfo, setBuildInfo] = useState<AtlasRuntimeBuildInfo | null>(null)

  useEffect(() => {
    let active = true
    api?.system
      ?.getBuildInfo?.()
      .then((info) => {
        if (!active) return
        setBuildInfo(info)
        if ((info?.environmentKind === 'design_lab' || info?.isDevPilot) && info.environmentBadgeLabel) {
          document.title = info.environmentBadgeLabel
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [api])

  async function submit() {
    setError('')
    setBusy(true)
    try {
      const session =
        mode === 'signup'
          ? await api.account.signUp({ name, email, password })
          : await api.account.signIn({ email, password })
      if (!session.user) throw new Error('Não foi possível entrar.')
      onSignedIn(session)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível entrar.')
    } finally {
      setBusy(false)
    }
  }

  const showEnvBadge = Boolean(
    (buildInfo?.environmentKind === 'design_lab' || buildInfo?.isDevPilot) &&
      buildInfo?.environmentBadgeLabel,
  )

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-night text-text">
      {/* Coluna cinematográfica esquerda (desktop) */}
      <div className="relative hidden flex-1 flex-col justify-between overflow-hidden border-r border-border-soft p-10 lg:flex xl:p-14">
        <img
          src={salaDeEstreiaImg}
          alt=""
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-35"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-night via-night/70 to-night/50"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-gold/55 to-transparent"
        />

        <div className="relative flex items-center justify-between">
          <div className="flex items-center gap-3">
            <AtlasLogo variant="mark" className="h-9 w-9 rounded-lg border border-gold-line" />
            <div className="leading-none">
              <p className="font-display text-[22px] text-ivory">Atlas</p>
              <p className="mt-0.5 text-xs font-medium uppercase tracking-[0.22em] text-gold">
                Studio
              </p>
            </div>
          </div>
          <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted">
            Production Workbench
          </span>
        </div>

        <div className="relative max-w-lg space-y-4">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-gold">
            Direção Audiovisual Musical
          </p>
          <h1 className="font-display text-[44px] font-normal leading-[1.06] tracking-[-0.015em] text-ivory xl:text-[52px]">
            Toda música merece um filme.
          </h1>
          <p className="text-body leading-relaxed text-muted">
            Análise musical, direção criativa, Bíblia Visual, storyboard cinematográfico, LipSync e edição profissional em timeline no mesmo estúdio.
          </p>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/[0.08] pt-5 text-xs text-muted">
            <span>Análise & Cortes</span>
            <span className="text-muted-2">·</span>
            <span>Bíblia Visual P06</span>
            <span className="text-muted-2">·</span>
            <span>LTX-2.3 & Flow</span>
            <span className="text-muted-2">·</span>
            <span>Editor NLE Nativo</span>
          </div>
        </div>
      </div>

      {/* Coluna de autenticação direita */}
      <div className="relative flex w-full flex-col items-center justify-center bg-bg px-6 py-10 lg:w-[460px] lg:shrink-0 xl:w-[500px]">
        <div className="w-full max-w-[360px]">
          <div className="mb-7 flex flex-col items-start">
            {showEnvBadge ? (
              <span
                data-testid="login-pilot-environment-badge"
                className="mb-4 inline-flex items-center gap-1.5 rounded-md border border-gold-line bg-gold-subtle px-2.5 py-1 text-xs font-medium tracking-[0.06em] text-ivory"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-gold" aria-hidden="true" />
                {buildInfo!.environmentBadgeLabel}
              </span>
            ) : null}

            <div className="mb-4 flex items-center gap-2.5 lg:hidden">
              <AtlasLogo variant="mark" className="h-9 w-9 rounded-lg border border-gold-line" />
              <div className="leading-none">
                <p className="font-display text-[22px] text-ivory">Atlas</p>
                <p className="mt-0.5 text-xs font-medium uppercase tracking-[0.2em] text-gold">
                  Studio
                </p>
              </div>
            </div>

            <h2 className="font-display text-[30px] font-normal leading-tight text-ivory">
              {mode === 'signup' ? 'Criar conta no estúdio' : 'Acessar o estúdio'}
            </h2>
            <p className="mt-1.5 text-sm text-muted">
              {mode === 'signup' ? 'Crie sua conta para continuar' : 'Entre para continuar'}
            </p>
          </div>

          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            {mode === 'signup' ? (
              <Input
                label="Nome"
                value={name}
                autoComplete="name"
                onChange={(event) => setName(event.target.value)}
              />
            ) : null}
            <Input
              label="E-mail"
              type="email"
              value={email}
              autoComplete="email"
              onChange={(event) => setEmail(event.target.value)}
            />
            <Input
              label="Senha"
              type="password"
              value={password}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              onChange={(event) => setPassword(event.target.value)}
            />
            {error ? (
              <div
                role="alert"
                className="rounded-lg border border-danger/35 bg-danger-subtle px-3 py-2 text-xs text-danger"
              >
                {error}
              </div>
            ) : null}
            <Button type="submit" fullWidth disabled={busy} className="h-10">
              {busy ? 'Aguarde...' : mode === 'signup' ? 'Criar conta' : 'Entrar'}
            </Button>
          </form>

          <div className="mt-6 border-t border-border-soft pt-4 text-center">
            <button
              type="button"
              className="text-xs font-medium text-muted transition-colors hover:text-ivory"
              onClick={() => {
                setError('')
                setMode(mode === 'signup' ? 'signin' : 'signup')
              }}
            >
              {mode === 'signup' ? 'Já tem conta? Entrar' : 'Não tem conta? Criar agora'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
