import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Loader2, PackageCheck, X } from 'lucide-react'
import type {
  LocalEnvironmentInstallProgress,
  LocalEnvironmentStatus,
} from '@shared/localEnvironment'
import { getAtlasApi } from '../../lib/api'
import { AtlasButton } from '../atlas'
import { useToast } from '../Toast'

const DISMISS_KEY = 'atlas.localEnvBanner.dismissedSession'

export function LocalEnvironmentBanner() {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [status, setStatus] = useState<LocalEnvironmentStatus | null>(null)
  const [progress, setProgress] = useState<LocalEnvironmentInstallProgress | null>(null)
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === '1'
    } catch {
      return false
    }
  })

  const refresh = useCallback(async () => {
    if (!api.localEnv?.getStatus) return
    try {
      const snap = await api.localEnv.getStatus({ forceRefresh: false })
      setStatus(snap)
      setProgress(snap.installProgress)
    } catch {
      /* diagnóstico opcional na Home não interrompe o carregamento */
    }
  }, [api])

  useEffect(() => {
    void refresh()
    if (!api.localEnv?.onProgress) return
    return api.localEnv.onProgress((next) => {
      setProgress(next)
      if (!next.running && (next.phase === 'done' || next.phase === 'error' || next.phase === 'cancelled')) {
        void refresh()
      }
    })
  }, [api, refresh])

  const activeProgress = progress ?? status?.installProgress ?? null
  const isInstalling = Boolean(activeProgress?.running)

  if (!status || (status.audioEngine.ready && !isInstalling) || (dismissed && !isInstalling)) {
    return null
  }

  async function startOneClickInstall() {
    if (!api.localEnv?.installAudio) return
    try {
      const updated = await api.localEnv.installAudio({
        whisperModel: 'small',
        preferGpu: false,
        includeDemucs: true,
      })
      setStatus(updated)
      setProgress(updated.installProgress)
      if (updated.audioEngine.ready && updated.installProgress.phase === 'done') {
        push('Motor de áudio preparado com sucesso.', 'success')
      } else if (updated.installProgress.error) {
        push(updated.installProgress.error, 'error')
      }
    } catch (error) {
      pushError(error, 'Não foi possível preparar o motor de áudio.')
    }
  }

  function dismiss() {
    setDismissed(true)
    try {
      sessionStorage.setItem(DISMISS_KEY, '1')
    } catch {
      /* ignore */
    }
  }

  return (
    <section
      aria-label="Preparação única do motor de áudio"
      className="mb-5 rounded-xl border border-border bg-card px-4 py-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-elevated text-accent">
            {isInstalling ? (
              <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
            ) : (
              <PackageCheck aria-hidden className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-text">
              {isInstalling
                ? activeProgress?.message || 'Preparando motor de áudio local…'
                : 'Complete a preparação única do motor de áudio (1 clique)'}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              {isInstalling
                ? activeProgress?.detail || 'Baixando ambiente isolado sem precisar instalar nada manualmente.'
                : 'FFmpeg e FlowPilot já vêm prontos no Atlas. Clique abaixo para instalar automaticamente legenda automática (Whisper) e separação vocal (Demucs) uma única vez.'}
            </p>
            {isInstalling && activeProgress ? (
              <div className="mt-2 flex items-center gap-3">
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.max(0, Math.min(100, Math.round(activeProgress.percent)))}
                  className="h-1.5 flex-1 overflow-hidden rounded-full bg-elevated"
                >
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-300"
                    style={{ width: `${Math.max(4, Math.min(100, activeProgress.percent))}%` }}
                  />
                </div>
                <span className="text-xs font-semibold tabular-nums text-muted">
                  {Math.max(0, Math.min(100, Math.round(activeProgress.percent)))}%
                </span>
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {isInstalling ? (
            <AtlasButton size="sm" onClick={() => void api.localEnv.cancelInstall()}>
              Cancelar
            </AtlasButton>
          ) : (
            <>
              <AtlasButton
                size="sm"
                variant="primary"
                icon={<Download aria-hidden className="h-3.5 w-3.5" />}
                onClick={() => void startOneClickInstall()}
              >
                Preparar agora
              </AtlasButton>
              <Link
                to="/configuracoes?secao=diagnostico"
                className="inline-flex h-8 items-center rounded-lg border border-border bg-elevated px-3 text-xs font-medium text-text hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Detalhes
              </Link>
              <button
                type="button"
                aria-label="Dispensar aviso por esta sessão"
                onClick={dismiss}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X aria-hidden className="h-4 w-4" />
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
