import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Loader2, Pause, Play, RotateCcw, Smartphone, X } from 'lucide-react'
import { formatTimecode } from '@shared/editor/types'
import {
  SHORT_DURATION_PRESETS,
  applyManualDurationTimecode,
  applyManualEndTimecode,
  applyManualStartTimecode,
  applyShortDurationPreset,
  matchingShortPreset,
  type ShortSelectionRange,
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
    <label className="flex items-center gap-1 text-[10px] text-muted">
      <span className="font-medium uppercase tracking-wider text-muted-2">{label}</span>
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
          'h-[22px] w-[72px] rounded-[4px] border bg-input px-1.5 text-center font-mono text-[11px] tabular-nums text-text outline-none transition-colors',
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
  totalDuration,
  fps,
  store,
  busy,
  percent,
  onChangeRange,
  onReset,
  onCancel,
  onCreateShort,
}: {
  range: ShortSelectionRange
  totalDuration: number
  fps: number
  store: PlaybackStore
  busy: boolean
  percent: number | null
  onChangeRange: (next: ShortSelectionRange, seekTo?: number) => void
  onReset: () => void
  onCancel: () => void
  onCreateShort: () => void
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
      className="flex min-h-[36px] shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-accent/30 bg-[#0f2220]/95 px-2.5 py-1"
    >
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="inline-flex h-2 w-2 rounded-full bg-accent shadow-[0_0_8px_rgba(53,191,155,0.85)]" />
        <span className="text-[11px] font-semibold text-accent">Seleção de Short</span>
        <span className="rounded-[3px] border border-accent/30 bg-accent/10 px-1 py-0.5 text-[9px] font-semibold text-accent/90">
          9:16
        </span>
      </div>

      <span className="h-3.5 w-px shrink-0 bg-accent/25" aria-hidden />

      <div className="flex shrink-0 items-center gap-2">
        <TimecodeInput
          label="Início"
          valueSec={range.start}
          fps={fps}
          disabled={busy}
          ariaLabel="Timecode inicial do Short"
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
          ariaLabel="Timecode final do Short"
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
          ariaLabel="Duração do Short"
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

      <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Presets de duração de Short">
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
                'h-[22px] rounded-[4px] border px-1.5 text-[10px] font-semibold tabular-nums transition-colors disabled:opacity-40',
                isActive
                  ? 'border-accent bg-accent/20 text-accent shadow-[0_0_8px_rgba(53,191,155,0.22)]'
                  : 'border-border bg-card/80 text-muted hover:border-accent/50 hover:text-text',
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
            'inline-flex h-[24px] items-center gap-1 rounded-[4px] border px-2 text-[11px] font-medium transition-colors disabled:opacity-40',
            playingRange
              ? 'border-accent bg-accent/20 text-accent'
              : 'border-border bg-card text-text hover:border-accent/60 hover:bg-hover',
          )}
        >
          {playingRange ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          <span>{playingRange ? 'Pausar trecho' : 'Reproduzir trecho'}</span>
        </button>

        <button
          type="button"
          disabled={busy}
          title="Redefinir seleção para a janela padrão"
          onClick={onReset}
          className="inline-flex h-[24px] items-center gap-1 rounded-[4px] border border-border bg-card px-2 text-[11px] font-medium text-muted transition-colors hover:border-border-strong hover:bg-hover hover:text-text disabled:opacity-40"
        >
          <RotateCcw className="h-3 w-3" />
          <span className="hidden xl:inline">Redefinir seleção</span>
          <span className="xl:hidden">Redefinir</span>
        </button>

        <button
          type="button"
          disabled={busy}
          title="Cancelar modo de seleção de Shorts (Esc)"
          onClick={onCancel}
          className="inline-flex h-[24px] items-center gap-1 rounded-[4px] border border-border bg-card px-2 text-[11px] font-medium text-muted transition-colors hover:border-border-strong hover:bg-hover hover:text-text disabled:opacity-40"
        >
          <X className="h-3 w-3" />
          <span>Cancelar</span>
        </button>

        <button
          type="button"
          disabled={busy || durationSec <= 0}
          title="Exportar a composição final do intervalo selecionado em Short 9:16"
          onClick={onCreateShort}
          className="inline-flex h-[24px] items-center gap-1.5 rounded-[4px] bg-accent px-2.5 text-[11px] font-semibold text-on-accent shadow-[0_0_12px_rgba(53,191,155,0.28)] transition-colors hover:bg-accent-hover active:bg-accent-pressed disabled:bg-hover disabled:text-disabled disabled:shadow-none"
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
      </div>
    </div>
  )
}
