import { useRef, useState, type FormEvent } from 'react'
import { Eye, EyeOff, KeyRound } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { AtlasButton } from '../components/atlas'
import { useOptionalAiClipAccess } from '../hooks/useAiClipAccess'

/**
 * Tela de proteção do Clipe com IA enquanto o recurso segue em desenvolvimento.
 * Informa claramente o estado de desenvolvimento para qualquer pessoa e permite
 * desbloqueio na sessão atual com a senha de acesso.
 */
export function AiClipLockedPage() {
  const navigate = useNavigate()
  const { unlock } = useOptionalAiClipAccess()
  const inputRef = useRef<HTMLInputElement>(null)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
      className="flex h-full items-center justify-center overflow-y-auto p-6"
      data-testid="ai-clip-locked"
    >
      <section
        aria-labelledby="ai-clip-gate-title"
        className="w-full max-w-[30rem] rounded-3xl bg-card p-7 shadow-card sm:p-9"
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gold-subtle text-gold-hi">
          <KeyRound aria-hidden className="h-5 w-5" />
        </div>

        <h1
          id="ai-clip-gate-title"
          className="font-display mt-5 text-balance text-headline text-text"
        >
          Clipe com IA em desenvolvimento
        </h1>

        <p className="mt-3 text-body leading-relaxed text-muted">
          Este módulo ainda está em desenvolvimento e segue com acesso restrito por enquanto. As
          demais ferramentas do Atlas continuam liberadas normalmente.
        </p>

        <form onSubmit={(event) => void handleSubmit(event)} className="mt-7 border-t border-border-soft pt-6">
          <label
            htmlFor="ai-clip-access-password"
            className="block text-body-sm font-medium text-text"
          >
            Senha de acesso
          </label>
          <p className="mt-1 text-caption text-muted-2">
            Se você tem permissão de testes internos, informe a senha para liberar nesta sessão.
          </p>

          <div className="relative mt-3">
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
              className="h-10 w-full rounded-lg border border-border bg-input pl-3.5 pr-11 text-body text-text placeholder:text-muted-2 transition-[border-color,background-color] duration-150 hover:border-border-strong focus:border-accent/70 focus:outline-none disabled:cursor-not-allowed disabled:text-disabled"
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              disabled={submitting}
              aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
              className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50"
            >
              {showPassword ? (
                <EyeOff aria-hidden className="h-4 w-4" />
              ) : (
                <Eye aria-hidden className="h-4 w-4" />
              )}
            </button>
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

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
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
            <AtlasButton
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={() => navigate('/')}
            >
              Voltar para o Início
            </AtlasButton>
          </div>
        </form>
      </section>
    </div>
  )
}
