import { Component, StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import {
  attemptChunkErrorRecovery,
  canAttemptChunkReload,
  clearChunkReloadGuard,
  formatUiError,
  installChunkRecoveryListeners,
  isChunkLoadError,
} from './lib/chunkRecovery'
import './styles/globals.css'

// Archivo, Inter e Instrument Serif são locais (globals.css + assets/fonts, OFL): nenhuma fonte vem da rede (Visual Renaissance I5).

// Janela minimizada/oculta → congela animações CSS (ver html[data-atlas-hidden] no CSS).
function syncVisibility() {
  document.documentElement.toggleAttribute('data-atlas-hidden', document.visibilityState === 'hidden')
}
document.addEventListener('visibilitychange', syncVisibility)
syncVisibility()
installChunkRecoveryListeners()

interface RootErrorBoundaryState {
  message: string | null
  isChunkError: boolean
  recovering: boolean
}

class RootErrorBoundary extends Component<{ children: ReactNode }, RootErrorBoundaryState> {
  state: RootErrorBoundaryState = {
    message: null,
    isChunkError: false,
    recovering: false,
  }

  private autoReloadTriggered = false

  static getDerivedStateFromError(error: unknown): RootErrorBoundaryState {
    const isChunkError = isChunkLoadError(error)
    return {
      message: formatUiError(error),
      isChunkError,
      recovering: isChunkError && canAttemptChunkReload(),
    }
  }

  componentDidCatch(error: unknown) {
    console.error('[atlas] interface', error)
    if (isChunkLoadError(error) && !this.autoReloadTriggered) {
      const reloaded = attemptChunkErrorRecovery(error)
      if (reloaded) {
        this.autoReloadTriggered = true
      } else if (this.state.recovering) {
        this.setState({ recovering: false })
      }
    }
  }

  private handleReload = () => {
    clearChunkReloadGuard()
    window.location.reload()
  }

  private handleGoHome = () => {
    clearChunkReloadGuard()
    if (window.location.hash !== '#/') {
      window.location.hash = '#/'
    }
    window.location.reload()
  }

  render() {
    if (!this.state.message) return this.props.children

    if (this.state.recovering) {
      return (
        <div
          style={{
            minHeight: '100vh',
            padding: 24,
            background: '#14181e',
            color: '#f4f4f5',
            fontFamily: 'Inter, sans-serif',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: 12,
          }}
        >
          <h1 style={{ fontSize: 18, margin: 0 }}>Atualizando a interface…</h1>
          <p style={{ margin: 0, fontSize: 13, color: '#a1a1aa' }}>
            Um novo build foi detectado em disco. Recarregando automaticamente para sincronizar os arquivos.
          </p>
          <button
            type="button"
            onClick={this.handleReload}
            style={{
              padding: '8px 14px',
              borderRadius: 8,
              border: '1px solid rgba(53, 191, 155, 0.45)',
              background: 'rgba(53, 191, 155, 0.16)',
              color: '#f4f4f5',
              fontSize: 13,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            Recarregar agora
          </button>
        </div>
      )
    }

    return (
      <div
        style={{
          minHeight: '100vh',
          padding: 24,
          background: '#14181e',
          color: '#f4f4f5',
          fontFamily: 'Inter, sans-serif',
        }}
      >
        <h1 style={{ fontSize: 18, marginBottom: 8 }}>
          {this.state.isChunkError ? 'A interface precisa ser recarregada' : 'A interface parou de carregar'}
        </h1>
        {this.state.isChunkError && (
          <p style={{ margin: '0 0 14px', fontSize: 13, color: '#a1a1aa', maxWidth: 640, lineHeight: 1.5 }}>
            Os arquivos do aplicativo foram atualizados enquanto a janela estava aberta. Recarregue a interface ou
            reinicie o Atlas Studio para carregar o build mais recente.
          </p>
        )}
        <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
          <button
            type="button"
            onClick={this.handleReload}
            style={{
              padding: '8px 14px',
              borderRadius: 8,
              border: '1px solid rgba(53, 191, 155, 0.45)',
              background: 'rgba(53, 191, 155, 0.16)',
              color: '#f4f4f5',
              fontSize: 13,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            Recarregar interface
          </button>
          <button
            type="button"
            onClick={this.handleGoHome}
            style={{
              padding: '8px 14px',
              borderRadius: 8,
              border: '1px solid rgba(255, 255, 255, 0.14)',
              background: 'rgba(255, 255, 255, 0.05)',
              color: '#e4e4e7',
              fontSize: 13,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            Ir para o início
          </button>
        </div>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, color: '#fca5a5', userSelect: 'text' }}>
          {this.state.message}
        </pre>
      </div>
    )
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </StrictMode>,
)
