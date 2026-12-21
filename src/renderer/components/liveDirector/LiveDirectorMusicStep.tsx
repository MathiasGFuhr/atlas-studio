import {
  AlertTriangle,
  ArrowRight,
  Check,
  Loader2,
  Music,
  RefreshCw,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { FlowMusicPlan } from '@shared/flowMusic'
import { MUSIC_INTERVAL_LABELS } from '@shared/flowMusic'
import type { LiveDirectorProjectPlan } from '@shared/liveDirector/contracts'
import type { MusicTrack } from '@shared/musicAnalysis'
import { toLocalAtlasMediaUrl } from '../aiStudio/AiStudioMediaPreview'

const selectCls =
  'h-9 w-full rounded-lg border border-border-soft bg-input px-2.5 text-body-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnPrimaryCls =
  'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-body-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnSecondaryCls =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-elevated px-3 text-body-sm font-medium text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

function fmtTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

export interface LiveDirectorMusicStepProps {
  plan: LiveDirectorProjectPlan | null
  musicPlan: FlowMusicPlan | null
  tracks: MusicTrack[]
  activeTrack: MusicTrack | null
  selectedProjectId: string
  selectedTrackId: string
  language: 'pt' | 'en' | 'es' | 'auto'
  maxCutSec: number
  demucsAvailable: boolean
  separatingInstrumental?: boolean
  instrumentalError?: string
  musicProgress: string | null
  busy: string | null
  onSelectTrack: (trackId: string) => void
  onChangeLanguage: (lang: 'pt' | 'en' | 'es' | 'auto') => void
  onChangeMaxCutSec: (sec: number) => void
  onImportTrack: () => void
  onAnalyzeMusic: () => void
  onSeparateDemucs: () => void
  onUploadInstrumental: () => void
  onClearInstrumental: () => void
  onNextStep: () => void
}

/**
 * Etapa 1 — Música e Cortes (layout assimétrico 2 colunas sem caixas aninhadas):
 * Esquerda: configuração dos dois áudios sincronizados (Áudio 1 Original + Áudio 2 Sem Vocal).
 * Direita: mapa de cortes naturais prontos para 100% LipSync.
 */
export function LiveDirectorMusicStep({
  plan,
  musicPlan,
  tracks,
  activeTrack,
  selectedProjectId,
  selectedTrackId,
  language,
  maxCutSec,
  demucsAvailable,
  separatingInstrumental = false,
  instrumentalError = '',
  musicProgress,
  busy,
  onSelectTrack,
  onChangeLanguage,
  onChangeMaxCutSec,
  onImportTrack,
  onAnalyzeMusic,
  onSeparateDemucs,
  onUploadInstrumental,
  onClearInstrumental,
  onNextStep,
}: LiveDirectorMusicStepProps) {
  const instReady = plan?.instrumentalAudio.status === 'ready'
  const instBusy = separatingInstrumental || busy === 'demucs'
  const vocalCutsCount = musicPlan ? musicPlan.cuts.filter((c) => c.requiresLipSync).length : 0

  return (
    <section className="grid min-w-0 gap-5 xl:grid-cols-[minmax(300px,0.88fr)_minmax(0,1.32fr)]">
      {/* Coluna esquerda: Áudio 1 + Áudio 2 em uma única superfície limpa separada por filete */}
      <div className="min-w-0 rounded-2xl bg-card p-5 shadow-card space-y-5">
        {/* Áudio 1 — Master Original */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Volume2 className="h-4 w-4 shrink-0 text-track-video" aria-hidden="true" />
              <h2 className="text-body-lg font-semibold text-text">Áudio 1 · Master original</h2>
            </div>
            <span
              className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                selectedTrackId ? 'bg-success/15 text-success' : 'bg-elevated text-muted'
              }`}
            >
              {selectedTrackId ? <Check className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
              {selectedTrackId ? 'Pronto' : 'Sem faixa'}
            </span>
          </div>
          <p className="text-body-sm text-muted">
            Guia a <strong>Camada A (100% LipSync)</strong> e a trilha final. A análise escuta o áudio e calcula os cortes naturais localmente (0 tokens).
          </p>

          {activeTrack ? (
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
              {tracks.length > 1 ? (
                <select
                  aria-label="Música master do show"
                  className={`${selectCls} min-w-0 flex-1`}
                  value={selectedTrackId}
                  disabled={Boolean(busy)}
                  onChange={(e) => onSelectTrack(e.target.value)}
                >
                  {tracks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} · {fmtTime(t.duration)}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="min-w-0 flex-1 truncate text-xs text-text tabular-nums" title={activeTrack.name}>
                  <strong>{activeTrack.name}</strong> · {fmtTime(activeTrack.duration)}
                  {musicPlan?.bpm ? ` · ${Math.round(musicPlan.bpm)} BPM` : ''}
                </p>
              )}
              <button
                type="button"
                className={btnSecondaryCls}
                disabled={Boolean(busy) || !selectedProjectId}
                onClick={onImportTrack}
                title="Subir áudio MP3/WAV master (vincula automaticamente a pasta da música)"
              >
                {busy === 'import_track' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Subir música</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={`${btnPrimaryCls} w-full`}
              disabled={Boolean(busy) || !selectedProjectId}
              onClick={onImportTrack}
            >
              {busy === 'import_track' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Subir música master (MP3 / WAV)</span>
            </button>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="min-w-0 text-xs text-muted">
              Idioma da letra
              <select
                className={`${selectCls} mt-1`}
                value={language}
                disabled={Boolean(busy)}
                onChange={(e) => onChangeLanguage(e.target.value as typeof language)}
              >
                <option value="pt">Português</option>
                <option value="en">Inglês</option>
                <option value="es">Espanhol</option>
                <option value="auto">Automático</option>
              </select>
            </label>
            <label className="min-w-0 text-xs text-muted">
              Teto por corte
              <select
                className={`${selectCls} mt-1`}
                value={maxCutSec}
                disabled={Boolean(busy)}
                onChange={(e) => onChangeMaxCutSec(Number(e.target.value))}
              >
                <option value={25}>Até 25s</option>
                <option value={20}>Até 20s</option>
                <option value={15}>Até 15s (padrão)</option>
                <option value={12}>Até 12s</option>
                <option value={8}>Até 8s</option>
                <option value={6}>Até 6s</option>
              </select>
            </label>
          </div>

          <button
            type="button"
            className={`${activeTrack ? btnPrimaryCls : btnSecondaryCls} w-full`}
            disabled={Boolean(busy) || !selectedProjectId || !selectedTrackId}
            onClick={onAnalyzeMusic}
          >
            {busy === 'analyze' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{musicPlan ? 'Reanalisar cortes da música' : 'Analisar música e gerar cortes'}</span>
          </button>

          {musicProgress && <p className="text-xs text-info">{musicProgress}</p>}
        </div>

        {/* Filete suave separando Áudio 2 */}
        {plan && (
          <div className="border-t border-border-soft pt-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <VolumeX className="h-4 w-4 shrink-0 text-track-audio" aria-hidden="true" />
                <h3 className="text-body-lg font-semibold text-text">Áudio 2 · Sem vocal</h3>
              </div>
              <span
                className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  instReady
                    ? 'bg-success/15 text-success'
                    : instBusy
                      ? 'bg-accent-subtle text-accent'
                      : 'bg-caution-subtle text-caution'
                }`}
              >
                {instReady ? (
                  <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : instBusy ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                {instReady
                  ? plan.instrumentalAudio.source === 'uploaded'
                    ? 'Sem vocal (importado)'
                    : 'Vocal removido'
                  : instBusy
                    ? 'Removendo vocal…'
                    : 'Vocal não removido'}
              </span>
            </div>
            <p className="text-body-sm text-muted">
              Isola bateria, guitarra e batida sem a voz para animar cenas da <strong>Camada B</strong> no ritmo sem dublagem acidental.
            </p>

            {/* Aviso explícito e direto se o vocal foi removido ou não */}
            {instReady ? (
              <div className="rounded-xl bg-success/10 px-3.5 py-2.5 space-y-2">
                <p className="flex items-start gap-2 text-xs font-medium text-success">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {plan.instrumentalAudio.source === 'uploaded'
                      ? 'Instrumental sem vocal importado — pronto para a Camada B.'
                      : 'Vocal removido com sucesso — faixa apenas instrumental pronta para a Camada B.'}
                    {plan.instrumentalAudio.durationSec
                      ? ` (${fmtTime(plan.instrumentalAudio.durationSec)})`
                      : ''}
                  </span>
                </p>
                {plan.instrumentalAudio.filePath && (
                  <div className="space-y-1">
                    <p className="text-xs text-muted">Ouça para conferir que o vocal saiu:</p>
                    <audio
                      key={plan.instrumentalAudio.filePath}
                      controls
                      preload="metadata"
                      src={toLocalAtlasMediaUrl(plan.instrumentalAudio.filePath)}
                      className="h-8 w-full"
                    />
                  </div>
                )}
              </div>
            ) : instBusy ? (
              <p className="flex items-start gap-2 rounded-xl bg-accent-subtle px-3.5 py-2.5 text-xs font-medium text-accent">
                <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                <span>
                  Removendo o vocal automaticamente em segundo plano — você já pode analisar os cortes normalmente.
                </span>
              </p>
            ) : (
              <div className="rounded-xl bg-caution-subtle px-3.5 py-2.5 space-y-1">
                <p className="flex items-start gap-2 text-xs font-medium text-caution">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {selectedTrackId
                      ? 'O vocal ainda NÃO foi removido desta música. Clique em "Remover vocal" abaixo ou suba o instrumental manualmente.'
                      : 'Suba primeiro a música master acima — o vocal será removido automaticamente.'}
                  </span>
                </p>
                {selectedTrackId && plan.instrumentalAudio.detail && (
                  <p className="pl-5 text-xs text-muted">{plan.instrumentalAudio.detail}</p>
                )}
              </div>
            )}

            {plan.instrumentalAudio.durationDeltaSec !== null && plan.instrumentalAudio.durationDeltaSec > 1 && (
              <p className="text-xs text-caution">
                Diferença de {plan.instrumentalAudio.durationDeltaSec.toFixed(1)}s em relação ao Áudio 1 — confira se é a mesma versão.
              </p>
            )}
            {instrumentalError && !instBusy && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-xl bg-danger-subtle px-3.5 py-2.5 text-xs font-medium text-danger"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{instrumentalError}</span>
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={btnSecondaryCls}
                disabled={instBusy || !selectedTrackId || (Boolean(busy) && busy !== 'analyze')}
                onClick={onSeparateDemucs}
              >
                {instBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {instBusy
                    ? 'Removendo vocal…'
                    : instReady
                      ? 'Remover vocal de novo'
                      : demucsAvailable
                        ? 'Remover vocal (Demucs)'
                        : 'Tentar remover vocal'}
                </span>
              </button>
              <button
                type="button"
                className={btnSecondaryCls}
                disabled={Boolean(busy) || !selectedTrackId}
                onClick={onUploadInstrumental}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Subir instrumental</span>
              </button>
              {plan.instrumentalAudio.source === 'uploaded' && (
                <button
                  type="button"
                  className={btnSecondaryCls}
                  disabled={Boolean(busy)}
                  onClick={onClearInstrumental}
                >
                  Remover
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Coluna direita: Mapa de Cortes da Música */}
      <div className="flex min-w-0 flex-col rounded-2xl bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft pb-3">
          <div className="min-w-0 flex-1 basis-56">
            <h2 className="text-body-lg font-semibold text-text">Mapa de cortes naturais</h2>
            {musicPlan ? (
              <p className="mt-0.5 text-xs text-muted tabular-nums">
                {musicPlan.cuts.length} cortes ({vocalCutsCount} LipSync · {musicPlan.cuts.length - vocalCutsCount} instrumentais) · {fmtTime(musicPlan.durationSec)}
                {musicPlan.bpm ? ` · ${Math.round(musicPlan.bpm)} BPM` : ''}
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-muted">
                Suba a música e clique em Analisar para calcular os cortes.
              </p>
            )}
          </div>
          {musicPlan && (
            <button type="button" className={btnPrimaryCls} onClick={onNextStep}>
              <span>Avançar para Palco</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {musicPlan?.qcWarning && (
          <div className="mt-3 flex items-start gap-2 rounded-xl bg-caution-subtle px-3.5 py-2.5 text-xs text-caution">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{musicPlan.qcWarning}</span>
          </div>
        )}

        {musicPlan ? (
          <div className="mt-3 max-h-[460px] min-w-0 flex-1 divide-y divide-border-soft overflow-y-auto pr-1">
            {musicPlan.cuts.map((cut) => (
              <div
                key={cut.sceneNumber}
                className="flex min-w-0 items-center gap-2.5 py-2.5 text-body-sm sm:gap-3"
              >
                <span className="w-7 shrink-0 font-semibold tabular-nums text-muted sm:w-8">
                  #{cut.sceneNumber}
                </span>
                <span className="w-24 shrink-0 whitespace-nowrap text-xs tabular-nums text-muted sm:w-28">
                  {fmtTime(cut.editStartSec)}–{fmtTime(cut.editEndSec)}{' '}
                  <span className="text-muted-2">({cut.editDurationSec.toFixed(1)}s)</span>
                </span>
                <span
                  className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${
                    cut.requiresLipSync
                      ? 'bg-track-video-surface text-track-video'
                      : 'bg-elevated text-muted'
                  }`}
                >
                  {cut.requiresLipSync ? 'LipSync' : MUSIC_INTERVAL_LABELS[cut.intervalClass]}
                </span>
                <span
                  className="min-w-0 flex-1 truncate text-xs text-muted-2"
                  title={cut.editorialLyricExcerpt || cut.section || cut.label}
                >
                  {cut.editorialLyricExcerpt ? `“${cut.editorialLyricExcerpt}”` : cut.section || cut.label}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center py-14 text-center">
            <Music className="h-8 w-8 text-muted-2" aria-hidden="true" />
            <p className="mt-3 max-w-sm text-body-sm text-muted">
              {selectedTrackId ? (
                <>
                  Clique em <strong className="text-text">Analisar música</strong> à esquerda para montar o mapa de cortes.
                </>
              ) : (
                <>
                  Suba a música master MP3 / WAV à esquerda e clique em <strong className="text-text">Analisar música</strong> para montar o mapa de cortes.
                </>
              )}
            </p>
            {!selectedTrackId && (
              <button
                type="button"
                className={`${btnSecondaryCls} mt-4`}
                disabled={Boolean(busy) || !selectedProjectId}
                onClick={onImportTrack}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Subir música MP3 / WAV</span>
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
