import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Music2,
  PackageCheck,
  RefreshCw,
  Wrench,
  X,
} from 'lucide-react'
import type {
  LocalEnvironmentInstallProgress,
  LocalEnvironmentStatus,
} from '@shared/localEnvironment'
import { getAtlasApi } from '../../lib/api'
import { Button } from '../Button'
import { Card } from '../Card'
import { useToast } from '../Toast'

export function LocalEnvironmentCard() {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [status, setStatus] = useState<LocalEnvironmentStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [progress, setProgress] = useState<LocalEnvironmentInstallProgress | null>(null)
  const [whisperModel, setWhisperModel] = useState<'small' | 'medium'>('small')
  const [preferGpu, setPreferGpu] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  const loadStatus = useCallback(
    async (forceRefresh = false) => {
      if (!api.localEnv?.getStatus) {
        setLoading(false)
        return
      }
      if (forceRefresh) setRefreshing(true)
      try {
        const snap = await api.localEnv.getStatus({ forceRefresh })
        setStatus(snap)
        setProgress(snap.installProgress)
      } catch (error) {
        pushError(error, 'Não foi possível verificar o ambiente local.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [api, pushError],
  )

  useEffect(() => {
    void loadStatus(false)
    if (!api.localEnv?.onProgress) return
    return api.localEnv.onProgress((next) => {
      setProgress(next)
      if (!next.running && (next.phase === 'done' || next.phase === 'error' || next.phase === 'cancelled')) {
        void loadStatus(true)
      }
    })
  }, [api, loadStatus])

  async function handleInstall(repair = false) {
    if (!api.localEnv?.installAudio) return
    try {
      const updated = await api.localEnv.installAudio({
        whisperModel,
        preferGpu,
        includeDemucs: true,
        repair,
      })
      setStatus(updated)
      setProgress(updated.installProgress)
      if (updated.audioEngine.ready && updated.installProgress.phase === 'done') {
        push('Motor de áudio (Python, Whisper e Demucs) pronto para uso.', 'success')
      } else if (updated.installProgress.error) {
        push(updated.installProgress.error, 'error')
      }
    } catch (error) {
      pushError(error, 'Não foi possível preparar o motor de áudio.')
    }
  }

  async function handleCancel() {
    if (!api.localEnv?.cancelInstall) return
    try {
      await api.localEnv.cancelInstall()
    } catch {
      /* ignora se já finalizou */
    }
  }

  const activeProgress = progress ?? status?.installProgress ?? null
  const isInstalling = Boolean(activeProgress?.running)
  const audioReady = Boolean(status?.audioEngine.ready)

  return (
    <Card id="ambiente-local" className="scroll-mt-4">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-border-soft pb-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-elevated text-muted">
            <PackageCheck aria-hidden className="h-[18px] w-[18px]" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-ivory">Ambiente Local & Motores Embutidos</h3>
              {status ? (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${
                    status.overallReady
                      ? 'border-success/30 bg-success/10 text-success'
                      : 'border-warning/30 bg-warning/10 text-warning'
                  }`}
                >
                  {status.overallReady ? (
                    <>
                      <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
                      Tudo pronto
                    </>
                  ) : (
                    <>
                      <AlertTriangle aria-hidden className="h-3.5 w-3.5" />
                      Preparação pendente
                    </>
                  )}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              O Atlas Studio já traz FFmpeg, FlowPilot e gerenciador portátil embutidos no instalador. O motor de
              áudio IA (Whisper e Demucs) é preparado em 1 clique fora da pasta do programa e mantido em todas as
              atualizações.
            </p>
          </div>
        </div>
        <Button
          variant="secondary"
          className="h-9 shrink-0 px-3 text-xs"
          icon={<RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />}
          disabled={loading || refreshing || isInstalling}
          onClick={() => void loadStatus(true)}
        >
          Reverificar
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-4 text-xs text-muted">
          <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
          Inspecionando motores locais…
        </div>
      ) : status ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            <EngineTile
              icon={Film}
              title="FFmpeg (Áudio e Vídeo)"
              ready={status.ffmpeg.ready}
              badge={status.ffmpeg.bundled ? 'Embutido' : status.ffmpeg.ready ? 'Detectado' : 'Ausente'}
              detail={
                status.ffmpeg.ready
                  ? 'Pronto para corte, prévia, sincronização e exportação.'
                  : 'Reinstale o Atlas Studio para restaurar o FFmpeg embutido.'
              }
            />
            <EngineTile
              icon={Cpu}
              title={`FlowPilot (Google Flow)${status.flowPilot.version ? ` · v${status.flowPilot.version}` : ''}`}
              ready={status.flowPilot.ready && status.flowPilot.chromeDetected}
              badge={
                status.flowPilot.bundled
                  ? 'Embutido'
                  : status.flowPilot.ready
                    ? 'Detectado'
                    : 'Ausente'
              }
              detail={
                !status.flowPilot.ready
                  ? 'Conector do Google Flow não encontrado.'
                  : status.flowPilot.chromeDetected
                    ? 'Pronto com Node interno do Atlas e Google Chrome detectado.'
                    : 'FlowPilot pronto, mas o Google Chrome não foi encontrado neste PC.'
              }
              action={
                !status.flowPilot.chromeDetected ? (
                  <button
                    type="button"
                    onClick={() => void api.system.openPath('https://www.google.com/chrome/')}
                    className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                  >
                    Baixar Google Chrome
                    <ExternalLink aria-hidden className="h-3 w-3" />
                  </button>
                ) : null
              }
            />
            <EngineTile
              icon={Wrench}
              title="Gerenciador Portátil (uv)"
              ready={status.uv.ready}
              badge={status.uv.bundled ? 'Embutido' : status.uv.ready ? 'Disponível' : 'Sob demanda'}
              detail={
                status.uv.ready
                  ? 'Instala Python e pacotes isolados sem alterar o Windows.'
                  : 'Será baixado automaticamente com verificação SHA-256 ao preparar o áudio.'
              }
            />
            <EngineTile
              icon={Music2}
              title="Motor de Áudio IA (Whisper + Demucs)"
              ready={audioReady}
              badge={
                audioReady
                  ? status.audioEngine.managedByAtlas
                    ? 'Pronto (Atlas)'
                    : 'Pronto'
                  : '1 clique'
              }
              detail={
                audioReady
                  ? [
                      status.audioEngine.pythonVersion ? `Python ${status.audioEngine.pythonVersion}` : 'Python',
                      status.audioEngine.cachedWhisperModels.length
                        ? `Whisper (${status.audioEngine.cachedWhisperModels.join(', ')})`
                        : 'Whisper instalado',
                      status.audioEngine.demucsReady ? 'Demucs ativo' : 'Sem Demucs',
                      status.audioEngine.gpuDetected && status.audioEngine.gpuName
                        ? `GPU: ${status.audioEngine.gpuName}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Necessário para legenda automática de música e separação vocal Demucs.'
              }
            />
          </div>

          {isInstalling && activeProgress ? (
            <div className="rounded-xl border border-border bg-surface p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-ivory">
                  <Loader2 aria-hidden className="h-4 w-4 shrink-0 animate-spin text-accent" />
                  <span className="truncate">{activeProgress.message || 'Preparando motor de áudio…'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold tabular-nums text-muted">
                    {Math.max(0, Math.min(100, Math.round(activeProgress.percent)))}%
                  </span>
                  <Button
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    icon={<X className="h-3.5 w-3.5" />}
                    onClick={() => void handleCancel()}
                  >
                    Cancelar
                  </Button>
                </div>
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.max(0, Math.min(100, Math.round(activeProgress.percent)))}
                className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-elevated"
              >
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${Math.max(4, Math.min(100, activeProgress.percent))}%` }}
                />
              </div>
              {activeProgress.detail ? (
                <p className="mt-2 text-xs text-muted">{activeProgress.detail}</p>
              ) : null}
            </div>
          ) : null}

          {!isInstalling && activeProgress?.phase === 'error' && activeProgress.error ? (
            <div className="rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs text-danger">
              {activeProgress.error}
            </div>
          ) : null}

          {!audioReady || showAdvanced ? (
            <div className="rounded-xl border border-border-soft bg-surface p-3.5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex flex-col gap-1 text-xs text-muted">
                    <span>Modelo de transcrição (Whisper)</span>
                    <select
                      value={whisperModel}
                      disabled={isInstalling}
                      onChange={(e) => setWhisperModel(e.target.value === 'medium' ? 'medium' : 'small')}
                      className="h-9 rounded-lg border border-border bg-elevated px-2.5 text-xs text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <option value="small">Recomendado · small (~500 MB, mais rápido)</option>
                      <option value="medium">Alta precisão · medium (~1,5 GB)</option>
                    </select>
                  </label>
                  {status.audioEngine.gpuDetected ? (
                    <label className="inline-flex cursor-pointer items-center gap-2 pt-4 text-xs text-text">
                      <input
                        type="checkbox"
                        checked={preferGpu}
                        disabled={isInstalling}
                        onChange={(e) => setPreferGpu(e.target.checked)}
                        className="h-4 w-4 rounded border-border accent-accent"
                      />
                      <span>
                        Usar aceleração GPU NVIDIA ({status.audioEngine.gpuName || 'CUDA'})
                      </span>
                    </label>
                  ) : null}
                </div>
                <Button
                  icon={<Download className="h-4 w-4" />}
                  disabled={isInstalling}
                  onClick={() => void handleInstall(audioReady)}
                >
                  {audioReady ? 'Reparar / reinstalar motor de áudio' : 'Preparar motor de áudio (1 clique)'}
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-2">
                Salvo em <code className="text-muted">{status.audioEngine.installHome}</code>. Feito uma única vez
                — preservado em atualizações futuras do Atlas Studio.
              </p>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 text-xs text-muted">
              <span>
                Ambiente isolado em <code className="text-text">{status.audioEngine.installHome}</code>
              </span>
              <button
                type="button"
                onClick={() => setShowAdvanced(true)}
                className="font-medium text-muted hover:text-text"
              >
                Reparar ou trocar modelo
              </button>
            </div>
          )}
        </div>
      ) : null}
    </Card>
  )
}

function EngineTile({
  icon: Icon,
  title,
  ready,
  badge,
  detail,
  action,
}: {
  icon: typeof Film
  title: string
  ready: boolean
  badge: string
  detail: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-border-soft bg-surface p-3">
      <div
        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
          ready ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning'
        }`}
      >
        <Icon aria-hidden className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="truncate text-xs font-semibold text-ivory">{title}</span>
          <span
            className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium ${
              ready
                ? 'border-success/30 bg-success/10 text-success'
                : 'border-warning/30 bg-warning/10 text-warning'
            }`}
          >
            {badge}
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted">{detail}</p>
        {action}
      </div>
    </div>
  )
}
