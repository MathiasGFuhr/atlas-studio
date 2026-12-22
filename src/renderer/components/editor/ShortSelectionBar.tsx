import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Download, Loader2, Monitor, Pause, Play, RotateCcw, Smartphone, X } from 'lucide-react'
import { formatTimecode } from '@shared/editor/types'
import {
  SHORT_DURATION_PRESETS,
  applyManualDurationTimecode,
  applyManualEndTimecode,
  applyManualStartTimecode,
  applyShortDurationPreset,
  matchingShortPreset,
  type ShortSelectionRange,
  type TimelineRangeExportFormat,
} from '@shared/editor/shortSelection'
import type { PlaybackStore } from '../../lib/editor/playbackStore'
import { cn } from '../../lib/utils'

function TimecodeInput({
  label,
  valueSec,
  fps,
  disabled,
  ariaLabel,
  onCommitText,
}: {
  label: string
  valueSec: number
  fps: number
  disabled?: boolean
  ariaLabel: string
  onCommitText: (raw: string) => boolean
}) {
  const formatted = formatTimecode(valueSec, fps)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(formatted)
  const [invalid, setInvalid] = useState(false)

  useEffect(() => {
    if (!editing) {
      setDraft(formatted)
      setInvalid(false)
    }
  }, [editing, formatted])

  const commit = () => {
    const ok = onCommitText(draft)
    if (!ok) {
      setInvalid(true)
      setDraft(formatted)
    } else {
      setInvalid(false)
    }
    setEditing(false)
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commit()
      event.currentTarget.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setDraft(formatted)
      setInvalid(false)
      setEditing(false)
      event.currentTarget.blur()
    }
  }

  return (
    <label className="flex items-center gap-1.5 text-xs text-muted">
      <span className="font-medium text-muted-2">{label}</span>
      <input
        type="text"
        value={editing ? draft : formatted}
        disabled={disabled}
        aria-label={ariaLabel}
        title={`${ariaLabel} (MM:SS:FF ou segundos)`}
        onFocus={(event) => {
          setEditing(true)
          setDraft(formatted)
          setInvalid(false)
          event.currentTarget.select()
        }}
        onChange={(event) => {
          setDraft(event.target.value)
          if (invalid) setInvalid(false)
        }}
        onBlur={commit}
        onKeyDown={handleKeyDown}
        className={cn(
          'h-[26px] w-[78px] rounded-[5px] border bg-input px-1.5 text-center font-mono text-xs tabular-nums text-ivory outline-none transition-colors',
          invalid
            ? 'border-danger/80 text-danger'
            : editing
              ? 'border-accent bg-elevated text-accent'
              : 'border-border hover:border-accent/50',
          disabled && 'opacity-50',
        )}
      />
    </label>
  )
}

export function ShortSelectionBar({
  range,
  format,
  totalDuration,
  fps,
  store,
  busy,
  percent,
  exportingRange = false,
  exportRangePercent = null,
  onChangeFormat,
  onChangeRange,
  onReset,
  onCancel,
  onCreateShort,
  onExportRange16x9,
}: {
  range: ShortSelectionRange
  format: TimelineRangeExportFormat
  totalDuration: number
  fps: number
  store: PlaybackStore
  busy: boolean
  percent: number | null
  exportingRange?: boolean
  exportRangePercent?: number | null
  onChangeFormat: (next: TimelineRangeExportFormat) => void
  onChangeRange: (next: ShortSelectionRange, seekTo?: number) => void
  onReset: () => void
  onCancel: () => void
  onCreateShort: () => void
  onExportRange16x9: () => void
}) {
  const [playingRange, setPlayingRange] = useState(
    () => store.isPlaying() && store.getActivePlayRange() !== null,
  )

  useEffect(() => {
    const sync = () => {
      const next = store.isPlaying() && store.getActivePlayRange() !== null
      setPlayingRange((prev) => (prev === next ? prev : next))
    }
    sync()
    return store.subscribe(sync)
  }, [store])

  const durationSec = Math.max(0, range.end - range.start)
  const activePreset = matchingShortPreset(range, fps)
  const isWidescreen = format === '16:9'
  const selectionKindLabel = isWidescreen ? 'trecho 16:9' : 'Short'

  const handleTogglePlayInterval = () => {
    if (playingRange) {
      store.pause()
    } else {
      store.playRange(range.start, range.end)
    }
  }

  return (
    <div
      data-testid="short-selection-bar"
      className="flex min-h-[40px] shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-accent/30 bg-accent-subtle/55 px-3 py-1.5"
    >
      <div className="flex shrink-0 items-center gap-2">
        <div className="flex items-center gap-1.5">
          <span className="inline-flex h-2 w-2 rounded-full bg-accent" aria-hidden />
          <span className="text-xs font-semibold text-accent">
            {isWidescreen ? 'Trecho 16:9' : 'Seleção de Short'}
          </span>
        </div>

        <div
          role="group"
          aria-label="Proporção da exportação do trecho"
          className="inline-flex h-[26px] items-center rounded-[5px] border border-border bg-card p-0.5"
        >
          <button
            type="button"
            disabled={busy}
            aria-pressed={!isWidescreen}
            title="Exportar trecho como Short vertical 9:16"
            onClick={() => onChangeFormat('9:16')}
            className={cn(
              'inline-flex h-[20px] items-center gap-1 rounded-[4px] px-1.5 font-mono text-xs font-semibold transition-colors disabled:opacity-50',
              !isWidescreen
                ? 'bg-accent text-on-accent'
                : 'text-muted hover:text-text',
            )}
          >
            <Smartphone className="h-3 w-3" aria-hidden />
            <span>9:16</span>
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={isWidescreen}
            title="Exportar trecho em vídeo horizontal 16:9"
            onClick={() => onChangeFormat('16:9')}
            className={cn(
              'inline-flex h-[20px] items-center gap-1 rounded-[4px] px-1.5 font-mono text-xs font-semibold transition-colors disabled:opacity-50',
              isWidescreen
                ? 'bg-accent text-on-accent'
                : 'text-muted hover:text-text',
            )}
          >
            <Monitor className="h-3 w-3" aria-hidden />
            <span>16:9</span>
          </button>
        </div>
      </div>

      <span className="h-3.5 w-px shrink-0 bg-accent/25" aria-hidden />

      <div className="flex shrink-0 items-center gap-2">
        <TimecodeInput
          label="Início"
          valueSec={range.start}
          fps={fps}
          disabled={busy}
          ariaLabel={`Timecode inicial do ${selectionKindLabel}`}
          onCommitText={(raw) => {
            const next = applyManualStartTimecode(range, raw, totalDuration, fps)
            if (!next) return false
            store.pause()
            onChangeRange(next, next.start)
            return true
          }}
        />
        <TimecodeInput
          label="Fim"
          valueSec={range.end}
          fps={fps}
          disabled={busy}
          ariaLabel={`Timecode final do ${selectionKindLabel}`}
          onCommitText={(raw) => {
            const next = applyManualEndTimecode(range, raw, totalDuration, fps)
            if (!next) return false
            store.pause()
            onChangeRange(next, next.end)
            return true
          }}
        />
        <TimecodeInput
          label="Duração"
          valueSec={durationSec}
          fps={fps}
          disabled={busy}
          ariaLabel={`Duração do ${selectionKindLabel}`}
          onCommitText={(raw) => {
            const next = applyManualDurationTimecode(range, raw, totalDuration, fps)
            if (!next) return false
            store.pause()
            onChangeRange(next, next.start)
            return true
          }}
        />
      </div>

      <span className="h-3.5 w-px shrink-0 bg-accent/25" aria-hidden />

      <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Presets de duração do trecho">
        {SHORT_DURATION_PRESETS.map((preset) => {
          const isActive = activePreset === preset
          const exceedsProject = preset > totalDuration + 0.05
          return (
            <button
              key={preset}
              type="button"
              disabled={busy || totalDuration <= 0}
              title={
                exceedsProject
                  ? `Definir duração de ${preset}s (ajustado ao limite do projeto)`
                  : `Definir duração de ${preset} segundos`
              }
              onClick={() => {
                store.pause()
                const next = applyShortDurationPreset(range, preset, totalDuration, fps)
                onChangeRange(next, next.start)
              }}
              className={cn(
                'h-[26px] rounded-[5px] border px-2 text-xs font-semibold tabular-nums transition-colors disabled:opacity-40',
                isActive
                  ? 'border-accent bg-accent/20 text-accent'
                  : 'border-border bg-card text-muted hover:border-accent/50 hover:text-text',
              )}
            >
              {preset}s
            </button>
          )
        })}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={busy || durationSec <= 0}
          title={playingRange ? 'Pausar reprodução do intervalo' : 'Reproduzir apenas o intervalo selecionado'}
          onClick={handleTogglePlayInterval}
          className={cn(
            'inline-flex h-[26px] items-center gap-1 rounded-[5px] border px-2.5 text-xs font-medium transition-colors disabled:opacity-40',
            playingRange
              ? 'border-accent bg-accent/20 text-accent'
              : 'border-border bg-card text-text hover:border-accent/60 hover:bg-hover',
          )}
        >
          {playingRange ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          <span>{playingRange ? 'Pausar trecho' : 'Reproduzir trecho'}</span>
        </button>

        <button
          type="button"
          disabled={busy}
          title="Redefinir seleção para a janela padrão"
          onClick={onReset}
          className="inline-flex h-[26px] items-center gap-1 rounded-[5px] border border-border bg-card px-2.5 text-xs font-medium text-muted transition-colors hover:border-border-strong hover:bg-hover hover:text-text disabled:opacity-40"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Redefinir seleção</span>
          <span className="xl:hidden">Redefinir</span>
        </button>

        <button
          type="button"
          disabled={busy}
          title="Fechar régua de seleção de trecho (Esc)"
          onClick={onCancel}
          className="inline-flex h-[26px] items-center gap-1 rounded-[5px] border border-border bg-card px-2.5 text-xs font-medium text-muted transition-colors hover:border-border-strong hover:bg-hover hover:text-text disabled:opacity-40"
        >
          <X className="h-3.5 w-3.5" />
          <span>Cancelar</span>
        </button>

        {isWidescreen ? (
          <button
            type="button"
            disabled={busy || durationSec <= 0}
            title="Exportar o intervalo selecionado em vídeo horizontal 16:9"
            onClick={onExportRange16x9}
            className="inline-flex h-[26px] items-center gap-1.5 rounded-[5px] bg-accent px-3 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover active:bg-accent-pressed disabled:bg-hover disabled:text-disabled"
          >
            {exportingRange ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Download className="h-3 w-3" />
            )}
            <span>
              {exportingRange
                ? exportRangePercent != null
                  ? `Exportando ${exportRangePercent}%`
                  : 'Exportando...'
                : 'Exportar 16:9'}
            </span>
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || durationSec <= 0}
            title="Exportar a composição final do intervalo selecionado em Short 9:16"
            onClick={onCreateShort}
            className="inline-flex h-[26px] items-center gap-1.5 rounded-[5px] bg-accent px-3 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover active:bg-accent-pressed disabled:bg-hover disabled:text-disabled"
          >
            {busy ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Smartphone className="h-3 w-3" />
            )}
            <span>
              {busy
                ? percent != null
                  ? `Criando ${percent}%`
                  : 'Criando Short...'
                : 'Criar Short'}
            </span>
          </button>
        )}
      </div>
    </div>
  )
}
