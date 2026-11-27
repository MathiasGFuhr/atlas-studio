import { useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  Captions,
  Check,
  ChevronDown,
  ChevronUp,
  Guitar,
  History,
  Info,
  Loader2,
  Lock,
  Mic2,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react'
import {
  MAX_TARGET_SEGMENT_MS,
  MIN_TARGET_SEGMENT_MS,
  type MusicAnalysisConfig,
  type MusicEnvironmentDiagnostics,
  type MusicIntelligenceProgressEvent,
  type MusicIntelligenceReport,
} from '@shared/musicIntelligence/types'
import { Button } from '../Button'
import { cn } from '../../lib/utils'

/**
 * Painel profissional do Motor de Inteligência Musical na aba Automático -> IA Antigravity
 * (Seções 19 e 20). Compacto, funcional e fiel à identidade visual do Atlas.
 */
export function MusicIntelligencePanel({
  config,
  onChangeConfig,
  report,
  hasHistory,
  busy,
  progress,
  agyReady,
  captionsCount,
  diagnostics,
  reviewFilterActive,
  onAnalyze,
  onOptimize,
  onCancel,
  onOpenStudy,
  onToggleReviewFilter,
  onRestorePrevious,
  onApplyToTimeline,
  onRefreshDiagnostics,
}: {
  config: MusicAnalysisConfig
  onChangeConfig: (patch: Partial<MusicAnalysisConfig>) => void
  report: MusicIntelligenceReport | null
  hasHistory: boolean
  busy: boolean
  progress: MusicIntelligenceProgressEvent | null
  agyReady: boolean | null
  captionsCount: number
  diagnostics: MusicEnvironmentDiagnostics | null
  reviewFilterActive: boolean
  onAnalyze: (forceRefresh?: boolean) => void
  onOptimize: () => void
  onCancel: () => void
  onOpenStudy: () => void
  onToggleReviewFilter: () => void
  onRestorePrevious: () => void
  onApplyToTimeline: () => void
  onRefreshDiagnostics: () => void
}) {
  const [showOptions, setShowOptions] = useState(true)
  const [showDiag, setShowDiag] = useState(false)

  const targetSec = Math.round(config.targetDurationMs / 1000)
  const reviewCount = report?.summary.reviewSegmentCount ?? 0

  const toggleRows: Array<{
    key: keyof MusicAnalysisConfig
    label: string
    locked?: boolean
    hint?: string
  }> = [
    { key: 'fullMusicalAnalysis', label: 'Estudo completo' },
    {
      key: 'separateVocalAndInstrumental',
      label: 'Canto / instrumental',
      locked: config.prepareLipSync,
      hint: config.prepareLipSync ? 'Obrigatório enquanto LipSync estiver ativo' : undefined,
    },
    { key: 'preservePhrases', label: 'Preservar frases' },
    { key: 'detectSolos', label: 'Detecção de solos' },
    { key: 'detectChoirAndVocalizations', label: 'Coral e vocalizações' },
    { key: 'respectMusicalTransitions', label: 'Transições musicais' },
    { key: 'validateSegments', label: 'Validação ≤ 30 s', locked: true, hint: 'Invariante obrigatória' },
    { key: 'prepareLipSync', label: 'Preparar LipSync' },
  ]

  return (
    <div className="space-y-3.5">
      <div>
        <p className="flex items-center gap-2 text-sm font-semibold text-text">
          <Sparkles className="h-4 w-4 text-accent" />
          Inteligência Musical · Antigravity
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Analisa áudio, atividade vocal, coral, solos e estrutura com ritmo audiovisual dinâmico e validação em samples.
        </p>
      </div>

      {/* Limite máximo travado + duração preferencial flexível */}
      <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-border-soft bg-elevated/40 p-3">
        <div>
          <span className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-muted-2">
            <Lock className="h-3 w-3" />
            Máximo absoluto
          </span>
          <p className="mt-1 font-mono text-sm font-semibold text-text">30 s</p>
        </div>
        <div>
          <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-muted-2">
            <span>Preferencial</span>
            <span className="font-mono text-xs font-semibold text-accent">{targetSec} s</span>
          </div>
          <input
            type="range"
            aria-label="Duração preferencial em segundos"
            min={MIN_TARGET_SEGMENT_MS / 1000}
            max={MAX_TARGET_SEGMENT_MS / 1000}
            step={1}
            disabled={busy}
            value={targetSec}
            onChange={(e) => onChangeConfig({ targetDurationMs: Number(e.target.value) * 1000 })}
            className="mt-1.5 w-full accent-[var(--color-accent)]"
          />
        </div>
      </div>

      {/* Opções funcionais */}
      <div className="rounded-xl border border-border-soft bg-elevated/35">
        <button
          type="button"
          onClick={() => setShowOptions((v) => !v)}
          className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-text"
        >
          <span className="flex items-center gap-1.5">
            <SlidersHorizontal className="h-3.5 w-3.5 text-muted" />
            Opções de análise
          </span>
          {showOptions ? <ChevronUp className="h-3.5 w-3.5 text-muted" /> : <ChevronDown className="h-3.5 w-3.5 text-muted" />}
        </button>
        {showOptions ? (
          <div className="grid grid-cols-2 gap-1.5 border-t border-border-soft px-3 py-2.5">
            {toggleRows.map((row) => {
              const checked = Boolean(config[row.key])
              return (
                <label
                  key={row.key}
                  title={row.hint}
                  className={cn(
                    'flex items-center gap-2 rounded-lg px-1.5 py-1 text-[11px] select-none',
                    row.locked ? 'cursor-not-allowed text-muted-2' : 'cursor-pointer text-muted hover:text-text',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy || row.locked}
                    onChange={(e) => {
                      if (row.locked) return
                      const nextVal = e.target.checked
                      if (row.key === 'prepareLipSync' && nextVal) {
                        onChangeConfig({ prepareLipSync: true, separateVocalAndInstrumental: true })
                      } else {
                        onChangeConfig({ [row.key]: nextVal } as Partial<MusicAnalysisConfig>)
                      }
                    }}
                    className="accent-[var(--color-accent)]"
                  />
                  <span className="truncate">{row.label}</span>
                  {row.locked ? <Lock className="ml-auto h-2.5 w-2.5 shrink-0 opacity-70" /> : null}
                </label>
              )
            })}
          </div>
        ) : null}
      </div>

      {/* Status de legenda */}
      {captionsCount > 0 ? (
        <p className="flex items-center gap-2 rounded-xl bg-accent-subtle/50 px-3 py-2 text-[11px] text-accent">
          <Captions className="h-3.5 w-3.5 shrink-0" />
          Legenda disponível ({captionsCount} trechos) — alinhamento ativo.
        </p>
      ) : (
        <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-warning/30 bg-warning-subtle/35 px-3 py-2 text-[11px] text-text">
          <input
            type="checkbox"
            className="mt-0.5 accent-[var(--color-accent)]"
            checked={config.autoTranscribeIfMissing}
            disabled={busy}
            onChange={(e) => onChangeConfig({ autoTranscribeIfMissing: e.target.checked })}
          />
          <span>
            Gerar legenda automaticamente se ausente
            <span className="block text-[10px] text-muted">
              Sem legenda, a detecção vocal usa apenas evidências acústicas (harmônicos, centro estéreo e coral).
            </span>
          </span>
        </label>
      )}

      {/* Ação principal + Cancelar */}
      {busy ? (
        <div className="space-y-2 rounded-xl border border-accent/30 bg-accent-subtle/30 p-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-2 font-semibold text-accent">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              {progress
                ? `Etapa ${progress.stageIndex}/${progress.stageCount} · ${progress.label}`
                : 'Iniciando análise musical...'}
            </span>
            {progress && !progress.indeterminate && progress.percent != null ? (
              <span className="font-mono text-[11px] tabular-nums text-text">{progress.percent}%</span>
            ) : null}
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
            {progress && !progress.indeterminate && progress.percent != null ? (
              <div
                className="h-full rounded-full bg-accent transition-all duration-300"
                style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
              />
            ) : (
              <div className="h-full w-1/3 animate-pulse rounded-full bg-accent/80" />
            )}
          </div>
          {progress?.detail ? <p className="text-[11px] leading-snug text-muted">{progress.detail}</p> : null}
          <Button
            variant="secondary"
            fullWidth
            className="h-9 text-xs"
            icon={<X className="h-3.5 w-3.5" />}
            onClick={onCancel}
          >
            Cancelar análise
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <Button
            fullWidth
            className="h-11"
            icon={<Sparkles className="h-4 w-4" />}
            onClick={() => onAnalyze(false)}
          >
            Analisar música e gerar cortes
          </Button>
          {report ? (
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                variant="secondary"
                className="h-9 px-2.5 text-xs"
                icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
                onClick={onOptimize}
                title="Reotimiza os pontos de corte com a duração preferencial atual usando o cache"
              >
                Otimizar cortes
              </Button>
              <Button
                variant="secondary"
                className="h-9 px-2.5 text-xs"
                icon={<BookOpen className="h-3.5 w-3.5" />}
                onClick={onOpenStudy}
              >
                Estudo musical
              </Button>
              <Button
                variant={reviewFilterActive ? 'primary' : 'secondary'}
                className="h-9 px-2.5 text-xs"
                disabled={reviewCount === 0}
                icon={<AlertTriangle className="h-3.5 w-3.5" />}
                onClick={onToggleReviewFilter}
              >
                Revisar ({reviewCount})
              </Button>
              <Button
                variant="secondary"
                className="h-9 px-2.5 text-xs"
                disabled={!hasHistory}
                icon={<History className="h-3.5 w-3.5" />}
                onClick={onRestorePrevious}
              >
                Restaurar anterior
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {agyReady === false ? (
        <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-subtle/35 px-3 py-2 text-[11px] leading-relaxed text-warning">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Antigravity não conectado. O motor acústico local continua funcionando com validação ≤ 30 s, mas sem o estudo contextual da IA.
          </span>
        </p>
      ) : null}

      {/* Resumo compacto do resultado persistido */}
      {report ? (
        <div
          className={cn(
            'space-y-1.5 rounded-xl border px-3 py-2.5 text-xs',
            report.usedAntigravity
              ? 'border-accent/30 bg-accent-subtle/30'
              : 'border-warning/30 bg-warning-subtle/30',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-text">
              {report.usedAntigravity ? (
                <Sparkles className="h-3.5 w-3.5 text-accent" />
              ) : (
                <Info className="h-3.5 w-3.5 text-warning" />
              )}
              {report.usedAntigravity ? 'Estudo Antigravity salvo' : 'Análise acústica local salva'}
            </span>
            <button
              type="button"
              onClick={onApplyToTimeline}
              className="text-[11px] font-medium text-accent hover:underline"
              title="Reaplica os segmentos validados do estudo à timeline"
            >
              Aplicar à timeline
            </button>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1">
              <Mic2 className="h-3 w-3 text-accent" />
              {report.summary.vocalSegmentCount} canto
            </span>
            <span className="inline-flex items-center gap-1">
              <Guitar className="h-3 w-3 text-warning" />
              {report.summary.bandSegmentCount} banda
            </span>
            <span className="inline-flex items-center gap-1">
              <Check className="h-3 w-3 text-accent" />
              {report.summary.lipSyncEligibleCount} LipSync
            </span>
            {report.summary.reviewSegmentCount > 0 ? (
              <span className="inline-flex items-center gap-1 text-warning">
                <AlertTriangle className="h-3 w-3" />
                {report.summary.reviewSegmentCount} revisar
              </span>
            ) : null}
          </div>
          {report.fallbackNotice ? (
            <p className="text-[11px] leading-snug text-warning">{report.fallbackNotice}</p>
          ) : null}
        </div>
      ) : null}

      {/* Diagnóstico de ambiente (compacto e colapsável) */}
      <div className="rounded-xl border border-border-soft bg-elevated/25">
        <button
          type="button"
          onClick={() => {
            const next = !showDiag
            setShowDiag(next)
            if (next && !diagnostics) onRefreshDiagnostics()
          }}
          className="flex w-full items-center justify-between px-3 py-2 text-[11px] text-muted hover:text-text"
        >
          <span className="flex items-center gap-1.5">
            <Wrench className="h-3 w-3" />
            Diagnóstico do motor local
          </span>
          {showDiag ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
        {showDiag && diagnostics ? (
          <div className="space-y-1 border-t border-border-soft px-3 py-2 text-[11px] text-muted">
            <p>FFmpeg: {diagnostics.ffmpegAvailable ? 'OK' : 'Ausente'}</p>
            <p>
              Python: {diagnostics.pythonAvailable ? diagnostics.pythonVersion || 'OK' : 'Ausente'} · Whisper:{' '}
              {diagnostics.fasterWhisperAvailable ? 'OK' : 'Ausente'} · Demucs:{' '}
              {diagnostics.demucsAvailable ? 'OK' : 'DSP nativo'}
            </p>
            <p>
              Hardware: {diagnostics.gpuAvailable ? `GPU (${diagnostics.gpuDetail || 'CUDA'})` : 'CPU'} · Antigravity:{' '}
              {diagnostics.antigravityConnected ? 'Conectado' : 'Desconectado'}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  )
}
