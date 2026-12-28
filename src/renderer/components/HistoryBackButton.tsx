import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { canGoBack } from '../lib/editorNavigation'

/** Voltar à tela anterior (o app não tem a barra do navegador). Alt+← e Alt+→ também navegam. */
export function HistoryBackButton() {
  const navigate = useNavigate()
  useLocation() // redesenha a cada troca de rota
  const enabled = canGoBack(window.history.state)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
      event.preventDefault()
      navigate(event.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate])

  return (
    <button
      type="button"
      aria-label="Voltar à tela anterior"
      title="Voltar à tela anterior (Alt+←)"
      disabled={!enabled}
      onClick={() => navigate(-1)}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-muted transition-colors hover:border-border-soft hover:bg-hover hover:text-text disabled:pointer-events-none disabled:opacity-40"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
    </button>
  )
}
