import { useEffect, useState, type ReactNode } from 'react'
import { Copy, Maximize, Minimize, Scissors, Trash2, Volume2, VolumeX } from 'lucide-react'
import type { AtlasMotionProperties } from '@shared/editor/atlasMotion'
import { editorEffectById } from '@shared/editor/effectsCatalog'
import { editorTransitionById } from '@shared/editor/transitionsCatalog'
import { CapCutAnimationPicker } from './CapCutAnimationPicker'
import { MotionTitleInspector } from './MotionTitleInspector'
import type { AuditionMotionState } from './MotionTitleOverlay'
import {
  EDITOR_TEXT_MOTIONS,
  EDITOR_TEXT_MOTION_SOURCE_LABEL,
  editorTextMotionById,
} from '@shared/editor/textMotionsCatalog'
import { EDITOR_TEXT_FONTS, resolveTextPresentation } from '@shared/editor/textStyleResolve'
import { editorTextTemplateById } from '@shared/editor/textTemplatesCatalog'
import {
  EDITOR_ASPECTS,
  EDITOR_ASPECT_LABEL,
  formatTimecode,
  type EditorAspect,
  type EditorAsset,
  type EditorClip,
  type EditorClipAnimation,
  type EditorTextContent,
  type EditorTimeline,
} from '@shared/editor/types'
import {
  clipDuration,
  findTrack,
  isEffectClip,
  isMotionTextClip,
  isTextClip,
  MAX_CLIP_SCALE,
  MAX_CLIP_VOLUME,
  MIN_CLIP_SCALE,
  timelineDuration,
} from '@shared/editor/timelineOps'
import { cn } from '../../lib/utils'

const SHORTCUTS: Array<[string, string]> = [
  ['Espaço', 'Reproduzir / pausar'],
  ['S', 'Dividir no cursor'],
  ['Ctrl + D', 'Duplicar selecionado'],
  ['Delete', 'Excluir clipe'],
  ['Shift + Delete', 'Excluir e fechar espaço'],
  ['Ctrl + Z / Ctrl + Y', 'Desfazer / refazer'],
  ['← →', 'Quadro anterior / próximo'],
  ['Shift + ← →', 'Avançar 1 segundo'],
  ['↑ ↓', 'Corte anterior / próximo'],
  ['Ctrl + roda', 'Zoom no ponto do mouse'],
  ['Roda', 'Navegar horizontalmente'],
  ['Shift + roda', 'Rolar as faixas verticalmente'],
  ['Botão do meio + arraste', 'Mover a visualização'],
  ['Esc', 'Cancelar arraste de clipe'],
]

type ClipPatch = Partial<
  Pick<
    EditorClip,
    'volume' | 'muted' | 'fit' | 'scale' | 'opacity' | 'fadeIn' | 'fadeOut' | 'effects' | 'animation' | 'transitionOut'
  >
>

const VOLUME_DB_MIN = -60
const VOLUME_DB_MAX = 6

function volumeToDb(volume: number): number {
  if (!(volume > 0.001)) return VOLUME_DB_MIN
  return Math.max(VOLUME_DB_MIN, Math.min(VOLUME_DB_MAX, 20 * Math.log10(volume)))
}

function dbToVolume(db: number): number {
  if (db <= VOLUME_DB_MIN) return 0
  return Math.min(MAX_CLIP_VOLUME, 10 ** (db / 20))
}

function formatDb(db: number): string {
  return db.toFixed(1)
}

function formatSeconds(value: number): string {
  return value.toFixed(1)
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-muted">{label}</span>
      <span className="truncate tabular-nums text-text">{value}</span>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5 border-t border-border-soft pt-3.5 first:border-t-0 first:pt-0">
      <h3 className="text-xs font-medium text-muted">{title}</h3>
      {children}
    </section>
  )
}

function SecondsNumberField({
  label,
  value,
  min,
  onCommit,
}: {
  label: string
  value: number
  min: number
  onCommit: (next: number) => void
}) {
  const [draft, setDraft] = useState(() => value.toFixed(1))
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) setDraft(value.toFixed(1))
  }, [focused, value])

  const commit = () => {
    const parsed = Number(draft.replace(',', '.').trim())
    if (!Number.isFinite(parsed)) {
      setDraft(value.toFixed(1))
      return
    }
    const clamped = Math.max(min, Math.round(parsed * 100) / 100)
    setDraft(clamped.toFixed(1))
    if (Math.abs(clamped - value) > 1e-4) {
      onCommit(clamped)
    }
  }

  return (
    <label className="space-y-1">
      <span className="block text-[11px] text-muted">{label}</span>
      <input
        type="number"
        step={0.1}
        min={min}
        value={draft}
        onFocus={() => setFocused(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setFocused(false)
          commit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
            e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            setDraft(value.toFixed(1))
            e.currentTarget.blur()
          }
        }}
        className="w-full rounded-[4px] border border-border bg-input px-2 py-1.5 text-[11px] tabular-nums text-text outline-none focus:border-accent"
      />
    </label>
  )
}

function ClipTimingSection({
  clip,
  onClipTimingChange,
}: {
  clip: EditorClip
  onClipTimingChange?: (patch: { start?: number; duration?: number }) => void
}) {
  const dur = clipDuration(clip)
  if (!onClipTimingChange) return null
  return (
    <Section title="Tempo">
      <div className="grid grid-cols-2 gap-2">
        <SecondsNumberField
          label="Início (s)"
          value={clip.start}
          min={0}
          onCommit={(start) => onClipTimingChange({ start })}
        />
        <SecondsNumberField
          label="Duração (s)"
          value={dur}
          min={0.2}
          onCommit={(duration) => onClipTimingChange({ duration })}
        />
      </div>
    </Section>
  )
}

function UnitField({
  label,
  value,
  min,
  max,
  step,
  unit,
  display,
  disabled,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  unit: string
  display: string
  disabled?: boolean
  onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState(display)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setDraft(display)
  }, [display, focused])

  const commit = () => {
    const parsed = Number(
      draft
        .replace(',', '.')
        .replace(new RegExp(unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '')
        .trim(),
    )
    if (!Number.isFinite(parsed)) {
      setDraft(display)
      return
    }
    const next = Math.min(max, Math.max(min, parsed))
    setDraft(unit === '%' ? String(Math.round(next)) : next.toFixed(1))
    if (Math.abs(next - value) > 1e-6) onChange(next)
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted">{label}</span>
        <div className="flex h-6 w-[74px] shrink-0 items-center rounded-[4px] border border-border bg-input px-1.5">
          <input
            type="text"
            inputMode="decimal"
            value={draft}
            disabled={disabled}
            onFocus={() => setFocused(true)}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              setFocused(false)
              commit()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commit()
                event.currentTarget.blur()
              } else if (event.key === 'Escape') {
                setDraft(display)
                event.currentTarget.blur()
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-right text-[11px] tabular-nums text-text outline-none disabled:opacity-40"
            aria-label={`${label} (${unit})`}
          />
          <span className="pl-0.5 text-[10px] text-muted-2">{unit}</span>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="atlas-slider w-full disabled:opacity-40"
        aria-label={label}
      />
    </div>
  )
}

function VisualTransformSection({
  clip,
  onClipPatch,
}: {
  clip: EditorClip
  onClipPatch: (patch: ClipPatch) => void
}) {
  const scalePercent = Math.round(clip.scale * 100)
  const opacityPercent = Math.round(clip.opacity * 100)
  const modified = Math.abs(clip.scale - 1) > 0.005 || Math.abs(clip.opacity - 1) > 0.005
  return (
    <Section title="Transformação">
      <UnitField
        label="Escala"
        value={scalePercent}
        min={Math.round(MIN_CLIP_SCALE * 100)}
        max={Math.round(MAX_CLIP_SCALE * 100)}
        step={1}
        unit="%"
        display={String(scalePercent)}
        onChange={(value) => onClipPatch({ scale: value / 100 })}
      />
      <UnitField
        label="Opacidade"
        value={opacityPercent}
        min={0}
        max={100}
        step={1}
        unit="%"
        display={String(opacityPercent)}
        onChange={(value) => onClipPatch({ opacity: value / 100 })}
      />
      {modified ? (
        <button
          type="button"
          onClick={() => onClipPatch({ scale: 1, opacity: 1 })}
          className="w-full rounded-[4px] border border-border bg-card px-2 py-1.5 text-[10px] font-semibold text-muted hover:bg-hover hover:text-text"
        >
          Restaurar transformação
        </button>
      ) : null}
    </Section>
  )
}

function ClipEffectsSection({
  clip,
  onRemoveEffect,
}: {
  clip: EditorClip
  onRemoveEffect?: (effectId: string) => void
}) {
  if (!clip.effects || clip.effects.length === 0) return null
  return (
    <Section title="Efeitos aplicados">
      <ul className="space-y-1.5">
        {clip.effects.map((item) => {
          const def = editorEffectById(item.id)
          return (
            <li
              key={item.id}
              className="flex items-center justify-between gap-2 rounded-[4px] border border-border bg-card px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <p className="truncate text-[11px] font-semibold text-text">{def?.label ?? item.id}</p>
                <p className="text-[10px] text-muted-2">{Math.round(item.intensity * 100)}%</p>
              </div>
              {onRemoveEffect ? (
                <button
                  type="button"
                  title="Remover efeito"
                  onClick={() => onRemoveEffect(item.id)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-2 hover:bg-hover hover:text-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

function ClipAnimationSection({
  clip,
  onClipPatch,
}: {
  clip: EditorClip
  onClipPatch: (patch: ClipPatch) => void
}) {
  const anim = clip.animation ?? { inId: null, outId: null, comboId: null, inDuration: 0.6, outDuration: 0.6 }
  const patchAnim = (patch: Partial<EditorClipAnimation>) =>
    onClipPatch({ animation: { ...anim, ...patch } })

  return (
    <Section title="Animação">
      <CapCutAnimationPicker
        activeInId={anim.inId}
        activeOutId={anim.outId}
        activeComboId={anim.comboId}
        inDuration={anim.inDuration}
        outDuration={anim.outDuration}
        onPick={(kind, id) => {
          if (kind === 'in') patchAnim({ inId: id })
          else if (kind === 'out') patchAnim({ outId: id })
          else patchAnim({ comboId: id })
        }}
        onClearKind={(kind) => {
          if (kind === 'in') patchAnim({ inId: null })
          else if (kind === 'out') patchAnim({ outId: null })
          else patchAnim({ comboId: null })
        }}
        onChangeDuration={(kind, seconds) => {
          if (kind === 'in') patchAnim({ inDuration: seconds })
          else patchAnim({ outDuration: seconds })
        }}
      />
    </Section>
  )
}

function EffectBlockSection({
  clip,
  trackName,
  onClipPatch,
  onClipTimingChange,
  onDuplicate,
  onDelete,
  onApplyToAll,
}: {
  clip: EditorClip
  trackName?: string | null
  onClipPatch: (patch: ClipPatch) => void
  onClipTimingChange?: (patch: { start?: number; duration?: number }) => void
  onDuplicate?: () => void
  onDelete: () => void
  onApplyToAll?: () => void
}) {
  const def = clip.effectId ? editorEffectById(clip.effectId) : undefined
  const intensity = Math.round((clip.effects?.[0]?.intensity ?? 1) * 100)
  return (
    <div className="space-y-3.5 p-3">
      <div>
        <p className="truncate text-[13px] font-semibold text-text">
          {def?.label ?? clip.effectId ?? 'Efeito'}
        </p>
        <p className="mt-0.5 text-[11px] text-muted-2">Faixa {trackName || 'Efeitos'}</p>
        {def?.description ? (
          <p className="mt-1 text-[11px] leading-relaxed text-muted-2">{def.description}</p>
        ) : null}
      </div>

      <ClipTimingSection clip={clip} onClipTimingChange={onClipTimingChange} />

      <Section title="Ajustes do efeito">
        <UnitField
          label="Intensidade"
          value={intensity}
          min={10}
          max={200}
          step={5}
          unit="%"
          display={String(intensity)}
          onChange={(value) => {
            if (!clip.effectId) return
            onClipPatch({ effects: [{ id: clip.effectId, intensity: value / 100 }] })
          }}
        />
        {onApplyToAll ? (
          <button
            type="button"
            onClick={onApplyToAll}
            className="flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-border bg-elevated py-1.5 text-[11px] font-semibold text-text hover:bg-hover"
          >
            Estender do início ao fim
          </button>
        ) : null}
      </Section>

      <Section title="Clipe">
        <div className="grid grid-cols-2 gap-1.5">
          {onDuplicate ? (
            <button
              type="button"
              onClick={onDuplicate}
              className="flex items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated py-1.5 text-[11px] font-medium text-text hover:bg-hover"
            >
              <Copy className="h-3.5 w-3.5" />
              Duplicar
            </button>
          ) : null}
          <button
            type="button"
            onClick={onDelete}
            className="flex items-center justify-center gap-1 rounded-[4px] border border-danger/30 bg-danger/10 py-1.5 text-[11px] font-medium text-danger hover:bg-danger/20"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Excluir
          </button>
        </div>
      </Section>
    </div>
  )
}

function AudioBasicSection({
  clip,
  onClipPatch,
}: {
  clip: EditorClip
  onClipPatch: (patch: ClipPatch) => void
}) {
  const duration = clipDuration(clip)
  const db = volumeToDb(clip.volume)
  const fadeIn = Math.min(clip.fadeIn || 0, duration)
  const fadeOut = Math.min(clip.fadeOut || 0, duration)
  return (
    <Section title="Áudio">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-text">Saída de som</span>
        <button
          type="button"
          title={clip.muted ? 'Ativar som' : 'Silenciar'}
          onClick={() => onClipPatch({ muted: !clip.muted })}
          className={cn(
            'flex h-7 w-7 items-center justify-center rounded-[4px] border border-border',
            clip.muted ? 'text-warning' : 'text-muted hover:text-text',
          )}
        >
          {clip.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
        </button>
      </div>
      <UnitField
        label="Volume"
        value={Number(db.toFixed(1))}
        min={VOLUME_DB_MIN}
        max={VOLUME_DB_MAX}
        step={0.1}
        unit="dB"
        display={formatDb(db)}
        disabled={clip.muted}
        onChange={(value) => onClipPatch({ volume: dbToVolume(value) })}
      />
      <UnitField
        label="Fade-in"
        value={Number(fadeIn.toFixed(1))}
        min={0}
        max={Math.max(0, Number(duration.toFixed(1)))}
        step={0.1}
        unit="s"
        display={formatSeconds(fadeIn)}
        disabled={clip.muted}
        onChange={(value) => onClipPatch({ fadeIn: value })}
      />
      <UnitField
        label="Fade-out"
        value={Number(fadeOut.toFixed(1))}
        min={0}
        max={Math.max(0, Number(duration.toFixed(1)))}
        step={0.1}
        unit="s"
        display={formatSeconds(fadeOut)}
        disabled={clip.muted}
        onChange={(value) => onClipPatch({ fadeOut: value })}
      />
    </Section>
  )
}

export function PropertiesPanel({
  timeline,
  clip,
  visualClip,
  audioClip,
  asset,
  selectionCount,
  selectionHasVisual,
  selectionHasAudio,
  onAspectChange,
  onClipPatch,
  onClipTimingChange,
  onRemoveEffect,
  onSplit,
  onDuplicate,
  onDelete,
  onApplyEffectToAll,
  onTextPatch,
  auditionMotion,
  onMotionPatch,
  onMotionReset,
  onInsertAudition,
  onMotionSavedFeedback,
  onMotionErrorFeedback,
}: {
  timeline: EditorTimeline
  clip: EditorClip | null
  visualClip?: EditorClip | null
  audioClip?: EditorClip | null
  asset: EditorAsset | null
  selectionCount: number
  selectionHasVisual: boolean
  selectionHasAudio: boolean
  onAspectChange: (aspect: EditorAspect) => void
  onClipPatch: (patch: ClipPatch) => void
  onClipTimingChange?: (patch: { start?: number; duration?: number }) => void
  onRemoveEffect?: (effectId: string) => void
  onSplit: () => void
  onDuplicate?: () => void
  onDelete: () => void
  onApplyEffectToAll?: () => void
  onTextPatch?: (patch: Partial<EditorTextContent>) => void
  auditionMotion?: AuditionMotionState | null
  onMotionPatch?: (patch: Partial<AtlasMotionProperties>) => void
  onMotionReset?: () => void
  onInsertAudition?: () => void
  onMotionSavedFeedback?: (message: string) => void
  onMotionErrorFeedback?: (message: string) => void
}) {
  const fps = timeline.fps
  const trackName = clip ? findTrack(timeline, clip.trackId)?.name ?? null : null

  const badgeLabel =
    selectionCount > 1
      ? 'SELEÇÃO'
      : !clip && auditionMotion
        ? 'TEXTO'
        : !clip
          ? 'PROJETO'
          : isEffectClip(clip)
            ? 'EFEITO'
            : isTextClip(clip)
              ? 'TEXTO'
              : asset?.kind === 'audio'
                ? 'ÁUDIO'
                : 'MÍDIA'

  const renderBody = () => {
    if (selectionCount > 1) {
      const activeVisual = visualClip ?? clip
      const activeAudio = audioClip ?? clip
      return (
        <div className="space-y-3.5 p-3">
          <div>
            <p className="text-[13px] font-semibold text-text">
              {selectionCount} clipes selecionados
            </p>
            <p className="mt-0.5 text-[11px] text-muted-2">Edição em lote na timeline</p>
          </div>
          {selectionHasVisual && activeVisual ? (
            <VisualTransformSection clip={activeVisual} onClipPatch={onClipPatch} />
          ) : null}
          {selectionHasVisual && activeVisual ? (
            <ClipEffectsSection clip={activeVisual} onRemoveEffect={onRemoveEffect} />
          ) : null}
          {selectionHasAudio && activeAudio ? (
            <AudioBasicSection clip={activeAudio} onClipPatch={onClipPatch} />
          ) : null}
          <Section title="Clipes">
            <div className="grid grid-cols-2 gap-1.5">
              {onDuplicate ? (
                <button
                  type="button"
                  onClick={onDuplicate}
                  className="flex items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated py-1.5 text-[11px] font-medium text-text hover:bg-hover"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Duplicar
                </button>
              ) : null}
              <button
                type="button"
                onClick={onDelete}
                className="flex items-center justify-center gap-1 rounded-[4px] border border-danger/30 bg-danger/10 py-1.5 text-[11px] font-medium text-danger hover:bg-danger/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir
              </button>
            </div>
          </Section>
        </div>
      )
    }

    if (!clip) {
      if (auditionMotion && onMotionPatch && onMotionReset) {
        return (
          <MotionTitleInspector
            templateId={auditionMotion.templateId}
            rawProperties={auditionMotion.properties}
            fps={fps}
            presetNameHint={auditionMotion.presetName}
            onPatch={onMotionPatch}
            onReset={onMotionReset}
            onInsertAudition={onInsertAudition}
            onSavedFeedback={onMotionSavedFeedback}
            onErrorFeedback={onMotionErrorFeedback}
          />
        )
      }
      return (
        <div className="space-y-3.5 p-3">
          <p className="text-[11px] leading-relaxed text-muted-2">
            Selecione um clipe na timeline ou um modelo na biblioteca para editar suas propriedades.
          </p>

          <Section title="Formato do projeto">
            <div className="grid grid-cols-3 gap-1.5">
              {EDITOR_ASPECTS.map((aspect) => (
                <button
                  key={aspect}
                  type="button"
                  title={EDITOR_ASPECT_LABEL[aspect]}
                  onClick={() => onAspectChange(aspect)}
                  className={cn(
                    'flex flex-col items-center gap-1.5 rounded-[4px] border py-2 text-[11px] font-semibold transition-colors',
                    timeline.aspect === aspect
                      ? 'border-accent/60 bg-accent-subtle text-accent'
                      : 'border-border bg-card text-muted hover:border-border-strong hover:text-text',
                  )}
                >
                  <span
                    className="rounded-[2px] border-2 border-current"
                    style={
                      aspect === '9:16'
                        ? { width: 11, height: 18 }
                        : aspect === '16:9'
                          ? { width: 20, height: 11 }
                          : { width: 15, height: 15 }
                    }
                  />
                  {aspect}
                </button>
              ))}
            </div>
            <div className="space-y-1.5 pt-1">
              <Row label="Duração total" value={formatTimecode(timelineDuration(timeline), fps)} />
              <Row label="Clipes" value={String(timeline.clips.length)} />
              <Row label="Faixas" value={String(timeline.tracks.length)} />
              <Row label="Taxa de quadros" value={`${fps} fps`} />
            </div>
          </Section>

          <Section title="Atalhos rápidos">
            <ul className="space-y-1.5">
              {SHORTCUTS.map(([key, label]) => (
                <li key={key} className="flex items-center justify-between gap-2 text-[11px]">
                  <kbd className="rounded border border-border bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-muted">
                    {key}
                  </kbd>
                  <span className="text-right text-muted-2">{label}</span>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      )
    }

    if (isEffectClip(clip)) {
      return (
        <EffectBlockSection
          clip={clip}
          trackName={trackName}
          onClipPatch={onClipPatch}
          onClipTimingChange={onClipTimingChange}
          onDuplicate={onDuplicate}
          onDelete={onDelete}
          onApplyToAll={onApplyEffectToAll}
        />
      )
    }

    if (isTextClip(clip) && clip.text) {
      if (isMotionTextClip(clip) && onMotionPatch && onMotionReset) {
        return (
          <MotionTitleInspector
            templateId={clip.text.templateId}
            rawProperties={clip.text.motion}
            clip={clip}
            trackName={trackName}
            fps={fps}
            onPatch={onMotionPatch}
            onClipTimingChange={onClipTimingChange}
            onReset={onMotionReset}
            onDuplicate={onDuplicate}
            onSplit={onSplit}
            onDelete={onDelete}
            onSavedFeedback={onMotionSavedFeedback}
            onErrorFeedback={onMotionErrorFeedback}
          />
        )
      }
      const template = editorTextTemplateById(clip.text.templateId)
      const resolved = resolveTextPresentation(clip.text)
      const titleStyle = resolved?.titleStyle
      const subtitleStyle = resolved?.subtitleStyle
      const field =
        'w-full rounded-[4px] border border-border bg-input px-2 py-1.5 text-[11px] text-text outline-none focus:border-accent'
      return (
        <div className="space-y-3.5 p-3">
          <div>
            <p className="truncate text-[13px] font-semibold text-text">
              {template?.label ?? clip.text.templateId}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-2">Faixa {trackName || 'Texto'}</p>
          </div>

          <ClipTimingSection clip={clip} onClipTimingChange={onClipTimingChange} />

          <Section title="Conteúdo">
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">Título</span>
              <textarea
                value={clip.text.title}
                rows={2}
                onChange={(event) => onTextPatch?.({ title: event.target.value })}
                className={cn(field, 'resize-none')}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">Subtítulo</span>
              <textarea
                value={clip.text.subtitle}
                rows={2}
                onChange={(event) => onTextPatch?.({ subtitle: event.target.value })}
                className={cn(field, 'resize-none')}
              />
            </label>
          </Section>

          <Section title="Tipografia">
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">Fonte</span>
              <select
                value={
                  EDITOR_TEXT_FONTS.find((font) => font.family === titleStyle?.fontFamily)?.family ??
                  titleStyle?.fontFamily ??
                  EDITOR_TEXT_FONTS[0].family
                }
                onChange={(event) => onTextPatch?.({ titleStyle: { fontFamily: event.target.value } })}
                className={field}
                style={{ fontFamily: titleStyle?.fontFamily }}
              >
                {EDITOR_TEXT_FONTS.map((font) => (
                  <option key={font.id} value={font.family} style={{ fontFamily: font.family }}>
                    {font.label}
                  </option>
                ))}
                {titleStyle?.fontFamily &&
                !EDITOR_TEXT_FONTS.some((font) => font.family === titleStyle.fontFamily) ? (
                  <option value={titleStyle.fontFamily}>Modelo</option>
                ) : null}
              </select>
            </label>
            <label className="block space-y-1">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span>Tamanho</span>
                <span className="tabular-nums text-text">{(titleStyle?.fontSizePercent ?? 6).toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={1.5}
                max={22}
                step={0.1}
                value={titleStyle?.fontSizePercent ?? 6}
                onChange={(event) =>
                  onTextPatch?.({ titleStyle: { fontSizePercent: Number(event.target.value) } })
                }
                className="atlas-slider w-full"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">Peso</span>
              <select
                value={String(titleStyle?.fontWeight ?? 700)}
                onChange={(event) => {
                  const raw = event.target.value
                  const asNum = Number(raw)
                  onTextPatch?.({ titleStyle: { fontWeight: Number.isFinite(asNum) ? asNum : raw } })
                }}
                className={field}
              >
                {[300, 400, 500, 600, 700, 800, 900].map((weight) => (
                  <option key={weight} value={weight}>
                    {weight}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">Cor do título</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={/^#[0-9a-fA-F]{6}$/.test(titleStyle?.color ?? '') ? titleStyle!.color : '#ffffff'}
                  onChange={(event) => onTextPatch?.({ titleStyle: { color: event.target.value } })}
                  className="h-7 w-9 cursor-pointer rounded border border-border bg-input"
                />
                <input
                  type="text"
                  value={titleStyle?.color ?? '#ffffff'}
                  onChange={(event) => onTextPatch?.({ titleStyle: { color: event.target.value } })}
                  className={cn(field, 'flex-1 font-mono')}
                />
              </div>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">Caixa</span>
              <select
                value={titleStyle?.textTransform ?? 'none'}
                onChange={(event) =>
                  onTextPatch?.({
                    titleStyle: {
                      textTransform: event.target.value as 'none' | 'uppercase' | 'lowercase',
                    },
                  })
                }
                className={field}
              >
                <option value="none">Normal</option>
                <option value="uppercase">MAIÚSCULAS</option>
                <option value="lowercase">minúsculas</option>
              </select>
            </label>
            <label className="flex items-center justify-between gap-2 text-[11px] text-text">
              <span>Sombra</span>
              <input
                type="checkbox"
                checked={Boolean(titleStyle?.textShadow)}
                onChange={(event) =>
                  onTextPatch?.({
                    titleStyle: {
                      textShadow: event.target.checked ? '0 2px 12px rgba(0,0,0,0.55)' : null,
                    },
                  })
                }
                className="accent-[var(--color-accent)]"
              />
            </label>
          </Section>

          <Section title="Subtítulo">
            <label className="block space-y-1">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span>Tamanho</span>
                <span className="tabular-nums text-text">
                  {(subtitleStyle?.fontSizePercent ?? 3.5).toFixed(1)}%
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={14}
                step={0.1}
                value={subtitleStyle?.fontSizePercent ?? 3.5}
                onChange={(event) =>
                  onTextPatch?.({ subtitleStyle: { fontSizePercent: Number(event.target.value) } })
                }
                className="w-full accent-[var(--color-accent)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">Cor do subtítulo</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={
                    /^#[0-9a-fA-F]{6}$/.test(subtitleStyle?.color ?? '')
                      ? subtitleStyle!.color
                      : '#cbd5e1'
                  }
                  onChange={(event) => onTextPatch?.({ subtitleStyle: { color: event.target.value } })}
                  className="h-7 w-9 cursor-pointer rounded border border-border bg-input"
                />
                <input
                  type="text"
                  value={subtitleStyle?.color ?? '#cbd5e1'}
                  onChange={(event) => onTextPatch?.({ subtitleStyle: { color: event.target.value } })}
                  className={cn(field, 'flex-1 font-mono')}
                />
              </div>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">Fonte do subtítulo</span>
              <select
                value={
                  EDITOR_TEXT_FONTS.find((font) => font.family === subtitleStyle?.fontFamily)?.family ??
                  subtitleStyle?.fontFamily ??
                  EDITOR_TEXT_FONTS[0].family
                }
                onChange={(event) => onTextPatch?.({ subtitleStyle: { fontFamily: event.target.value } })}
                className={field}
              >
                {EDITOR_TEXT_FONTS.map((font) => (
                  <option key={font.id} value={font.family}>
                    {font.label}
                  </option>
                ))}
              </select>
            </label>
          </Section>

          <Section title="Transformação">
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">Alinhamento</span>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ['left', 'Esq.'],
                    ['center', 'Centro'],
                    ['right', 'Dir.'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onTextPatch?.({ align: id })}
                    className={cn(
                      'rounded-[4px] border px-2 py-1 text-[10px] font-semibold transition-colors',
                      (resolved?.align ?? 'center') === id
                        ? 'border-accent/60 bg-accent-subtle text-accent'
                        : 'border-border bg-card text-muted-2 hover:text-text',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </label>
            <label className="block space-y-1">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span>Posição X</span>
                <span className="tabular-nums text-text">{Math.round(resolved?.xPercent ?? 50)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={resolved?.xPercent ?? 50}
                onChange={(event) => onTextPatch?.({ xPercent: Number(event.target.value) })}
                className="w-full accent-[var(--color-accent)]"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span>Posição Y</span>
                <span className="tabular-nums text-text">{Math.round(resolved?.yPercent ?? 50)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={resolved?.yPercent ?? 50}
                onChange={(event) => onTextPatch?.({ yPercent: Number(event.target.value) })}
                className="w-full accent-[var(--color-accent)]"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span>Opacidade</span>
                <span className="tabular-nums text-text">{Math.round(clip.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={clip.opacity}
                onChange={(event) => onClipPatch({ opacity: Number(event.target.value) })}
                className="w-full accent-[var(--color-accent)]"
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-[11px] text-text">
              <span>Placa / fundo</span>
              <input
                type="checkbox"
                checked={resolved?.showPlate ?? false}
                onChange={(event) => onTextPatch?.({ showPlate: event.target.checked })}
                className="accent-[var(--color-accent)]"
              />
            </label>
            <button
              type="button"
              onClick={() =>
                onTextPatch?.({
                  xPercent: null,
                  yPercent: null,
                  align: null,
                  titleStyle: null,
                  subtitleStyle: null,
                  showPlate: null,
                })
              }
              className="w-full rounded-[4px] border border-border bg-card px-2 py-1.5 text-[10px] font-semibold text-muted hover:bg-hover hover:text-text"
            >
              Restaurar estilo do modelo
            </button>
          </Section>

          <Section title="Moção">
            {clip.text.cinematicMotion && <label className="block space-y-1">
              <span className="text-[11px] text-muted">Deslocamento vertical ao longo do clipe (%)</span>
              <input className={field} type="number" min={-120} max={120} step={1} value={clip.text.cinematicMotion.travelPercent}
                onChange={(event) => {
                  const travelPercent = event.currentTarget.valueAsNumber
                  if (Number.isFinite(travelPercent)) onTextPatch?.({ cinematicMotion: { travelPercent: Math.max(-120, Math.min(120, travelPercent)) } })
                }} />
            </label>}
            {!clip.text.cinematicMotion && <label className="block space-y-1">
              <span className="text-[11px] text-muted">Moção tipográfica</span>
              <select
                value={clip.text.motionId ?? 'none'}
                onChange={(event) => {
                  const value = event.target.value
                  onTextPatch?.({ motionId: value === 'none' ? null : value })
                }}
                className={field}
              >
                {EDITOR_TEXT_MOTIONS.map((motion) => (
                  <option key={motion.id} value={motion.id}>
                    {motion.label} · {EDITOR_TEXT_MOTION_SOURCE_LABEL[motion.source]}
                  </option>
                ))}
              </select>
              <p className="text-[10px] leading-relaxed text-muted-2">
                {editorTextMotionById(clip.text.motionId)?.description ??
                  'Animação de entrada da legenda'}
              </p>
            </label>}
          </Section>

          <ClipAnimationSection clip={clip} onClipPatch={onClipPatch} />

          <Section title="Clipe">
            <div className="grid grid-cols-3 gap-1.5">
              {onDuplicate ? (
                <button
                  type="button"
                  onClick={onDuplicate}
                  className="flex items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated py-1.5 text-[11px] font-medium text-text hover:bg-hover"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Duplicar
                </button>
              ) : null}
              <button
                type="button"
                onClick={onSplit}
                className="flex items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated py-1.5 text-[11px] font-medium text-text hover:bg-hover"
              >
                <Scissors className="h-3.5 w-3.5" />
                Dividir
              </button>
              <button
                type="button"
                onClick={onDelete}
                className="flex items-center justify-center gap-1 rounded-[4px] border border-danger/30 bg-danger/10 py-1.5 text-[11px] font-medium text-danger hover:bg-danger/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir
              </button>
            </div>
          </Section>
        </div>
      )
    }

    const hasAudio = asset ? asset.kind === 'audio' || asset.hasAudio : false
    const visual = asset ? asset.kind !== 'audio' : false

    return (
      <div className="space-y-3.5 p-3">
        <div>
          <p className="truncate text-[13px] font-semibold text-text" title={asset?.sourcePath}>
            {asset?.name ?? 'Mídia ausente'}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-2">
            Faixa {trackName || (visual ? 'Vídeo' : 'Áudio')}
            {asset && asset.width > 0 ? ` · ${asset.width}×${asset.height}` : ''}
          </p>
        </div>

        <ClipTimingSection clip={clip} onClipTimingChange={onClipTimingChange} />

        {visual ? <VisualTransformSection clip={clip} onClipPatch={onClipPatch} /> : null}

        {visual ? (
          <Section title="Enquadramento">
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  ['contain', 'Encaixar', Minimize],
                  ['cover', 'Preencher', Maximize],
                ] as const
              ).map(([fit, label, Icon]) => (
                <button
                  key={fit}
                  type="button"
                  onClick={() => onClipPatch({ fit })}
                  className={cn(
                    'flex items-center justify-center gap-1.5 rounded-[4px] border py-1.5 text-[11px] font-semibold transition-colors',
                    clip.fit === fit
                      ? 'border-accent/60 bg-accent-subtle text-accent'
                      : 'border-border bg-card text-muted hover:text-text',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>
          </Section>
        ) : null}

        {visual ? <ClipAnimationSection clip={clip} onClipPatch={onClipPatch} /> : null}

        {visual ? <ClipEffectsSection clip={clip} onRemoveEffect={onRemoveEffect} /> : null}

        {visual && clip.transitionOut ? (
          <Section title="Transição">
            <div className="flex items-center justify-between gap-2 rounded-[4px] border border-border bg-card px-2.5 py-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-text">
                  {editorTransitionById(clip.transitionOut.id)?.label ?? clip.transitionOut.id}
                </p>
                <p className="text-[10px] tabular-nums text-muted-2">
                  Duração: {clip.transitionOut.duration.toFixed(1)}s
                </p>
              </div>
              <button
                type="button"
                onClick={() => onClipPatch({ transitionOut: null })}
                className="shrink-0 rounded-[4px] border border-danger/30 bg-danger/10 px-2 py-1 text-[10px] font-semibold text-danger hover:bg-danger/20"
              >
                Remover
              </button>
            </div>
            <UnitField
              label="Duração da transição"
              value={Number(clip.transitionOut.duration.toFixed(1))}
              min={0.1}
              max={Math.max(0.1, Math.min(3, Number(clipDuration(clip).toFixed(1))))}
              step={0.1}
              unit="s"
              display={clip.transitionOut.duration.toFixed(1)}
              onChange={(value) =>
                clip.transitionOut &&
                onClipPatch({ transitionOut: { ...clip.transitionOut, duration: value } })
              }
            />
          </Section>
        ) : null}

        {hasAudio ? <AudioBasicSection clip={clip} onClipPatch={onClipPatch} /> : null}

        <Section title="Clipe">
          <div className="space-y-1 pb-1">
            <Row
              label="Trecho da fonte"
              value={`${formatTimecode(clip.inPoint, fps)} – ${formatTimecode(clip.outPoint, fps)}`}
            />
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {onDuplicate ? (
              <button
                type="button"
                onClick={onDuplicate}
                className="flex items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated py-1.5 text-[11px] font-medium text-text hover:bg-hover"
              >
                <Copy className="h-3.5 w-3.5" />
                Duplicar
              </button>
            ) : null}
            <button
              type="button"
              onClick={onSplit}
              className="flex items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated py-1.5 text-[11px] font-medium text-text hover:bg-hover"
            >
              <Scissors className="h-3.5 w-3.5" />
              Dividir
            </button>
            <button
              type="button"
              onClick={onDelete}
              className="flex items-center justify-center gap-1 rounded-[4px] border border-danger/30 bg-danger/10 py-1.5 text-[11px] font-medium text-danger hover:bg-danger/20"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
        </Section>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-[38px] shrink-0 items-center justify-between gap-2 border-b border-border-soft px-3">
        <span className="text-xs font-medium text-text">Propriedades</span>
        <span className="rounded bg-elevated px-1.5 py-0.5 text-[11px] font-medium text-muted">
          {badgeLabel}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{renderBody()}</div>
    </div>
  )
}
