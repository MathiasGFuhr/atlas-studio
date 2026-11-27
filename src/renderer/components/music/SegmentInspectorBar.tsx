import {
  AlertTriangle,
  CheckCircle2,
  Guitar,
  Merge,
  Mic2,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
} from 'lucide-react'
import {
  BAND_SUBTYPES,
  SUBTYPE_LABELS_PT,
  VOCAL_SUBTYPES,
  type IntelligentSegment,
  type MusicSegmentSubtype,
  type MusicSegmentType,
} from '@shared/musicIntelligence/types'
import { Button } from '../Button'
import { cn } from '../../lib/utils'

function fmtMs(ms: number): string {
  const sec = ms / 1000
  const m = Math.floor(sec / 60)
  const s = sec - m * 60
  return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`
}

/**
 * Inspetor do segmento selecionado integrado à aba Cortes (Seção 21).
 * Exibe classificação, subclassificação, confiança, evidências, elegibilidade LipSync
 * e ações validadas (dividir, unir <= 30s, alterar classificação, reanalisar, restaurar).
 */
export function SegmentInspectorBar({
  segment,
  canMergeNext,
  busy,
  onPlay,
  onChangeClassification,
  onApproveReview,
  onSplitAtPlayhead,
  onMergeNext,
  onReanalyze,
  onRestoreAuto,
}: {
  segment: IntelligentSegment
  canMergeNext: boolean
  busy: boolean
  onPlay: () => void
  onChangeClassification: (type: MusicSegmentType, subtype: MusicSegmentSubtype) => void
  onApproveReview: () => void
  onSplitAtPlayhead: () => void
  onMergeNext: () => void
  onReanalyze: () => void
  onRestoreAuto: () => void
}) {
  const subtypeOptions = segment.type === 'VOCAL' ? VOCAL_SUBTYPES : BAND_SUBTYPES

  return (
    <div className="border-b border-border-soft bg-elevated/35 px-5 py-3.5 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-text">
              Trecho #{segment.index} · {segment.section}
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold',
                segment.type === 'BAND' ? 'bg-warning-subtle text-warning' : 'bg-accent-subtle text-accent',
              )}
            >
              {segment.type === 'BAND' ? <Guitar className="h-3 w-3" /> : <Mic2 className="h-3 w-3" />}
              {segment.type === 'BAND' ? 'BANDA' : 'CANTO'}
            </span>
            <span className="rounded-full bg-elevated px-2 py-0.5 text-[10px] text-muted">
              {SUBTYPE_LABELS_PT[segment.subtype]}
            </span>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[10px] font-medium',
                segment.lipSync.eligible
                  ? 'bg-accent-subtle/80 text-accent'
                  : segment.requiresReview
                    ? 'bg-warning-subtle text-warning'
                    : 'bg-elevated text-muted-2',
              )}
              title={segment.lipSync.routingReason}
            >
              {segment.lipSync.eligible
                ? segment.lipSync.requiresChoirContext
                  ? 'LipSync (cantor + coral)'
                  : 'LipSync elegível'
                : segment.requiresReview
                  ? 'Revisão obrigatória'
                  : segment.subtype === 'CHOIR_ONLY'
                    ? 'Cena de coral'
                    : 'Fluxo instrumental'}
            </span>
            {segment.forcedBoundary ? (
              <span className="rounded-full bg-danger/15 px-2 py-0.5 text-[10px] text-danger">
                Limite técnico 30s
              </span>
            ) : null}
          </div>
          <p className="font-mono text-[11px] tabular-nums text-muted" title={`Samples: ${segment.startSample} – ${segment.endSample}`}>
            {fmtMs(segment.startMs)} – {fmtMs(segment.endMs)} ({(segment.durationMs / 1000).toFixed(2)}s)
            {segment.probableInstrument ? ` · Instrumento: ${segment.probableInstrument}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Classificação principal"
            disabled={busy}
            value={segment.type}
            onChange={(e) => {
              const nextType = e.target.value as MusicSegmentType
              const defaultSub: MusicSegmentSubtype =
                nextType === 'VOCAL' ? 'LEAD_VOCAL' : 'INSTRUMENTAL_INTERLUDE'
              onChangeClassification(nextType, defaultSub)
            }}
            className="h-8 rounded-lg border border-border-soft bg-input px-2 text-xs text-text focus:border-accent/60 focus:outline-none"
          >
            <option value="VOCAL">Canto</option>
            <option value="BAND">Banda</option>
          </select>
          <select
            aria-label="Subclassificação musical"
            disabled={busy}
            value={segment.subtype}
            onChange={(e) => onChangeClassification(segment.type, e.target.value as MusicSegmentSubtype)}
            className="h-8 max-w-[180px] rounded-lg border border-border-soft bg-input px-2 text-xs text-text focus:border-accent/60 focus:outline-none"
          >
            {subtypeOptions.map((sub) => (
              <option key={sub} value={sub}>
                {SUBTYPE_LABELS_PT[sub]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Justificativa + letra + pontuação de confiança */}
      <div className="mt-2.5 grid gap-2 lg:grid-cols-[minmax(0,1fr)_auto]">
        <div className="space-y-1">
          <p className="text-muted">
            <strong className="text-text">Justificativa:</strong> {segment.cutReason}
          </p>
          {segment.lyrics ? (
            <p className="line-clamp-2 rounded-lg bg-card/70 px-2.5 py-1.5 text-[11px] italic text-text/90">
              “{segment.lyrics}”
            </p>
          ) : null}
          {segment.requiresReview && segment.reviewReasons.length > 0 ? (
            <p className="flex items-start gap-1.5 text-[11px] text-warning">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{segment.reviewReasons.join(' · ')}</span>
            </p>
          ) : null}
          <p className="text-[10px] text-muted-2">
            Pontuação de evidência (não probabilidade): geral {Math.round(segment.confidence.overall * 100)} · vocal{' '}
            {Math.round(segment.confidence.vocalPresence * 100)} · fronteira{' '}
            {Math.round(segment.confidence.boundaryPrecision * 100)}
            {segment.confidence.lyricAlignment != null
              ? ` · letra ${Math.round(segment.confidence.lyricAlignment * 100)}`
              : ''}
            {segment.confidence.soloIdentification != null
              ? ` · solo ${Math.round(segment.confidence.soloIdentification * 100)}`
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-1.5 lg:justify-end">
          {segment.requiresReview ? (
            <Button
              className="h-8 px-2.5 text-[11px]"
              disabled={busy}
              icon={<CheckCircle2 className="h-3.5 w-3.5" />}
              onClick={onApproveReview}
            >
              Aprovar revisão
            </Button>
          ) : null}
          <Button
            variant="secondary"
            className="h-8 px-2.5 text-[11px]"
            disabled={busy}
            icon={<Play className="h-3.5 w-3.5" />}
            onClick={onPlay}
          >
            Ouvir
          </Button>
          <Button
            variant="secondary"
            className="h-8 px-2.5 text-[11px]"
            disabled={busy}
            icon={<Scissors className="h-3.5 w-3.5" />}
            onClick={onSplitAtPlayhead}
            title="Divide este segmento na posição atual do indicador"
          >
            Dividir
          </Button>
          <Button
            variant="secondary"
            className="h-8 px-2.5 text-[11px]"
            disabled={busy || !canMergeNext}
            icon={<Merge className="h-3.5 w-3.5" />}
            onClick={onMergeNext}
            title="Une com o próximo trecho (bloqueado se o resultado passar de 30s)"
          >
            Unir
          </Button>
          <Button
            variant="secondary"
            className="h-8 px-2.5 text-[11px]"
            disabled={busy}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={onReanalyze}
          >
            Reanalisar
          </Button>
          {segment.manualOverride && segment.autoClassificationSnapshot ? (
            <Button
              variant="ghost"
              className="h-8 px-2 text-[11px]"
              disabled={busy}
              icon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={onRestoreAuto}
              title="Restaurar classificação automática"
            >
              Restaurar
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
