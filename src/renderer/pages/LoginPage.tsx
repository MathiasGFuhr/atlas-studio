import { useEffect, useState } from 'react'
import type { AtlasSession } from '@shared/account'
import type { AtlasRuntimeBuildInfo } from '@shared/types'
import { AtlasLogo } from '../components/AtlasLogo'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { getAtlasApi } from '../lib/api'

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
        if (info?.isDevPilot && info.environmentBadgeLabel) {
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

  return (
    <div className="atlas-shell flex h-full w-full items-center justify-center px-4 text-text">
      <div className="w-full max-w-md rounded-2xl border border-border-soft/90 bg-card p-6 shadow-card">
        <div className="mb-6 flex flex-col items-center text-center">
          {buildInfo?.isDevPilot && buildInfo.environmentBadgeLabel ? (
            <span
              data-testid="login-pilot-environment-badge"
              className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-gold/40 bg-gold/10 px-2.5 py-0.5 text-xs font-semibold tracking-[0.08em] text-gold"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-gold" aria-hidden="true" />
              {buildInfo.environmentBadgeLabel}
            </span>
          ) : null}
          <AtlasLogo
            variant="horizontal"
            className="h-auto w-full max-w-[240px]"
            alt="Atlas Studio — Central de Produção Musical"
          />
          <p className="mt-2 text-xs text-muted">
            {mode === 'signup' ? 'Crie sua conta para continuar' : 'Entre para continuar'}
          </p>
        </div>

        <form
          className="space-y-3"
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
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          <Button type="submit" fullWidth disabled={busy} className="h-11">
            {busy ? 'Aguarde...' : mode === 'signup' ? 'Criar conta' : 'Entrar'}
          </Button>
        </form>

        <button
          type="button"
          className="mt-4 w-full text-center text-sm text-muted hover:text-text"
          onClick={() => {
            setError('')
            setMode(mode === 'signup' ? 'signin' : 'signup')
          }}
        >
          {mode === 'signup' ? 'Já tem conta? Entrar' : 'Não tem conta? Criar agora'}
        </button>
      </div>
    </div>
  )
}
