import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  BookmarkPlus,
  Copy,
  Crosshair,
  Download,
  Heart,
  Plus,
  RotateCcw,
  Scissors,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  ATLAS_MOTION_FONTS,
  ATLAS_MOTION_LIMITS,
  defaultPropertiesForModel,
  modelSupportsBackdropMedia,
  modelSupportsDetail,
  modelSupportsGraphics,
  motionModelMetaById,
  normalizeMotionProperties,
  parseMotionPresetJson,
  serializeMotionPresetJson,
  type AtlasMotionProperties,
} from '@shared/editor/atlasMotion'
import { formatTimecode, type EditorClip } from '@shared/editor/types'
import { clipDuration } from '@shared/editor/timelineOps'
import { motionUserLibraryStore } from '../../lib/editor/atlasMotion/userLibraryStore'
import { cn } from '../../lib/utils'

function InspectorSection({
  title,
  action,
  children,
}: {
  title: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="space-y-2.5 border-t border-border-soft pt-3 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
          {title}
        </h3>
        {action}
      </div>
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
  const formatted = value.toFixed(2).replace(/\.?0+$/, '') || '0'
  const [draft, setDraft] = useState(formatted)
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

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (hex: string) => void
}) {
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'
  const [draft, setDraft] = useState(value)
  useEffect(() => {
    setDraft(value)
  }, [value])

  return (
    <label className="space-y-1">
      <span className="block truncate text-[11px] text-muted">{label}</span>
      <div className="flex items-center gap-1.5 rounded-[4px] border border-border bg-input px-1.5 py-1">
        <input
          type="color"
          value={safeHex}
          onChange={(e) => onChange(e.target.value)}
          className="h-5 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
        />
        <input
          type="text"
          value={draft}
          onChange={(e) => {
            const v = e.target.value
            setDraft(v)
            if (/^#[0-9a-fA-F]{6}$/.test(v.trim())) {
              onChange(v.trim().toLowerCase())
            }
          }}
          onBlur={() => {
            if (!/^#[0-9a-fA-F]{6}$/.test(draft.trim())) {
              setDraft(safeHex)
            }
          }}
          className="min-w-0 flex-1 bg-transparent font-mono text-[10px] uppercase text-text outline-none"
        />
      </div>
    </label>
  )
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  suffix: string
  onChange: (next: number) => void
}) {
  const display = Number.isInteger(step) ? String(Math.round(value)) : value.toFixed(1)
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-muted">{label}</span>
        <output className="font-mono text-[11px] tabular-nums text-text">
          {display}
          {suffix}
        </output>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[var(--color-accent)]"
        aria-label={label}
      />
    </div>
  )
}

export function MotionTitleInspector({
  templateId,
  rawProperties,
  clip,
  trackName,
  fps,
  presetNameHint,
  onPatch,
  onClipTimingChange,
  onReset,
  onInsertAudition,
  onDuplicate,
  onSplit,
  onDelete,
  onSavedFeedback,
  onErrorFeedback,
}: {
  templateId: string
  rawProperties?: Partial<AtlasMotionProperties> | null
  clip?: EditorClip | null
  trackName?: string | null
  fps: number
  presetNameHint?: string | null
  onPatch: (patch: Partial<AtlasMotionProperties>) => void
  onClipTimingChange?: (patch: { start?: number; duration?: number }) => void
  onReset: () => void
  onInsertAudition?: () => void
  onDuplicate?: () => void
  onSplit?: () => void
  onDelete?: () => void
  onSavedFeedback?: (message: string) => void
  onErrorFeedback?: (message: string) => void
}) {
  const meta = motionModelMetaById(templateId)
  const defaults = defaultPropertiesForModel(meta?.options)
  const props = rawProperties ? normalizeMotionProperties(rawProperties, defaults) : defaults

  const userLib = useSyncExternalStore(
    motionUserLibraryStore.subscribe,
    motionUserLibraryStore.getSnapshot,
  )
  const isFavorite = userLib.favoriteSet.has(templateId)

  const [presetName, setPresetName] = useState(
    presetNameHint || (meta ? `${meta.name} · Custom` : 'Meu título'),
  )
  const importInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setPresetName(presetNameHint || (meta ? `${meta.name} · Custom` : 'Meu título'))
  }, [meta, presetNameHint, templateId])

  const fieldClass =
    'w-full rounded-[4px] border border-border bg-input px-2.5 py-1.5 text-[11px] text-text outline-none placeholder:text-muted-2 focus:border-accent'

  const handleSaveCustomModel = () => {
    try {
      const saved = motionUserLibraryStore.savePreset({
        name: presetName.trim() || `${meta?.name ?? templateId} · Custom`,
        templateId,
        properties: props,
      })
      onSavedFeedback?.(`Modelo "${saved.name}" salvo na aba Salvos.`)
    } catch (err) {
      onErrorFeedback?.(err instanceof Error ? err.message : 'Falha ao salvar modelo.')
    }
  }

  const handleExportJson = () => {
    const json = serializeMotionPresetJson({
      templateId,
      name: presetName.trim() || meta?.name,
      properties: props,
    })
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `atlas-motion-${templateId.toLowerCase()}.json`
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text()
      const parsed = parseMotionPresetJson(text, motionModelMetaById)
      onPatch(parsed.properties)
      if (parsed.name) setPresetName(parsed.name)
      onSavedFeedback?.('Configurações JSON aplicadas ao modelo.')
    } catch (err) {
      onErrorFeedback?.(err instanceof Error ? err.message : 'JSON inválido.')
    }
  }

  const supportsDetail = modelSupportsDetail(meta)
  const supportsBackdrop = modelSupportsBackdropMedia(meta)
  const supportsGraphics = modelSupportsGraphics(meta)

  return (
    <div className="space-y-3.5 p-3">
      {/* Cabeçalho de identificação no estilo NLE */}
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold text-text">
              {meta?.name ?? templateId}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-2">
              {clip
                ? `Faixa ${trackName || 'Texto'} · ${formatTimecode(clip.start, fps)}`
                : 'Prévia da biblioteca · não adicionado'}
            </p>
            <p className="mt-0.5 text-[10px] text-muted-2">
              <span className="font-mono text-text/80">{templateId}</span>
              {meta ? ` · ${meta.genre} · ${meta.category} · ${meta.kind}` : ''}
            </p>
          </div>
          <button
            type="button"
            title={isFavorite ? 'Remover dos favoritos' : 'Favoritar modelo'}
            onClick={() => motionUserLibraryStore.toggleFavorite(templateId)}
            className={cn(
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border border-border-soft transition-colors',
              isFavorite ? 'text-rose-400' : 'text-muted-2 hover:bg-hover hover:text-text',
            )}
          >
            <Heart className={cn('h-3.5 w-3.5', isFavorite && 'fill-current')} />
          </button>
        </div>

        {!clip && onInsertAudition ? (
          <button
            type="button"
            onClick={onInsertAudition}
            className="flex w-full items-center justify-center gap-1.5 rounded-[4px] bg-accent py-2 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover"
          >
            <Plus className="h-4 w-4" />
            Adicionar à timeline
          </button>
        ) : null}
      </div>

      {/* Seção Tempo (Início / Duração editáveis) quando na timeline */}
      {clip ? (
        <InspectorSection title="Tempo">
          <div className="grid grid-cols-2 gap-2">
            <SecondsNumberField
              label="Início (s)"
              value={clip.start}
              min={0}
              onCommit={(start) => onClipTimingChange?.({ start })}
            />
            <SecondsNumberField
              label="Duração (s)"
              value={clipDuration(clip)}
              min={0.2}
              onCommit={(duration) => {
                if (onClipTimingChange) onClipTimingChange({ duration })
                else onPatch({ duration })
              }}
            />
          </div>
        </InspectorSection>
      ) : null}

      {/* Conteúdo */}
      <InspectorSection title="Conteúdo">
        <label className="block space-y-1">
          <span className="text-[11px] text-muted">Título da música</span>
          <textarea
            rows={2}
            value={props.title}
            maxLength={ATLAS_MOTION_LIMITS.titleMaxLength}
            onChange={(e) => onPatch({ title: e.target.value })}
            placeholder="Ex.: Depois do Último Amém"
            className={cn(fieldClass, 'resize-none')}
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] text-muted">Artista</span>
          <input
            type="text"
            value={props.artist}
            maxLength={ATLAS_MOTION_LIMITS.artistMaxLength}
            onChange={(e) => onPatch({ artist: e.target.value })}
            placeholder="Ex.: DANIEL DE JESUS"
            className={fieldClass}
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] text-muted">Créditos</span>
          <input
            type="text"
            value={props.credit}
            maxLength={ATLAS_MOTION_LIMITS.creditMaxLength}
            onChange={(e) => onPatch({ credit: e.target.value })}
            placeholder="Ex.: OFFICIAL MUSIC VIDEO"
            className={fieldClass}
          />
        </label>

        {supportsDetail ? (
          <label className="block space-y-1">
            <span className="text-[11px] text-muted">Texto adicional</span>
            <input
              type="text"
              value={props.detail}
              maxLength={ATLAS_MOTION_LIMITS.detailMaxLength}
              onChange={(e) => onPatch({ detail: e.target.value })}
              placeholder="01"
              className={fieldClass}
            />
          </label>
        ) : null}

        <label className="block space-y-1">
          <span className="text-[11px] text-muted">Fonte (padrão = original do modelo)</span>
          <select
            value={
              ATLAS_MOTION_FONTS.some((f) => f.value === props.font)
                ? props.font
                : props.font || ''
            }
            onChange={(e) => onPatch({ font: e.target.value })}
            className={fieldClass}
            style={props.font ? { fontFamily: props.font } : undefined}
          >
            {ATLAS_MOTION_FONTS.map((font) => (
              <option
                key={font.id}
                value={font.value}
                style={font.value ? { fontFamily: font.value } : undefined}
              >
                {font.label}
              </option>
            ))}
            {props.font && !ATLAS_MOTION_FONTS.some((f) => f.value === props.font) ? (
              <option value={props.font}>{props.font}</option>
            ) : null}
          </select>
        </label>
      </InspectorSection>

      {/* Cores */}
      <InspectorSection title="Cores">
        <div className="grid grid-cols-2 gap-2">
          <ColorField
            label="Título"
            value={props.titleColor}
            onChange={(hex) => onPatch({ titleColor: hex })}
          />
          <ColorField
            label="Artista"
            value={props.artistColor}
            onChange={(hex) => onPatch({ artistColor: hex })}
          />
          <ColorField
            label="Créditos"
            value={props.creditColor}
            onChange={(hex) => onPatch({ creditColor: hex })}
          />
          <ColorField
            label="Elementos"
            value={props.accent}
            onChange={(hex) => onPatch({ accent: hex })}
          />
        </div>
      </InspectorSection>

      {/* Transformação */}
      <InspectorSection
        title="Transformação"
        action={
          props.x !== 0 || props.y !== 0 ? (
            <button
              type="button"
              title="Centralizar posição (0, 0)"
              onClick={() => onPatch({ x: 0, y: 0 })}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-accent hover:bg-accent-subtle"
            >
              <Crosshair className="h-3 w-3" />
              Centro
            </button>
          ) : null
        }
      >
        <SliderRow
          label="Escala"
          value={Math.round(props.scale * 100)}
          min={Math.round(ATLAS_MOTION_LIMITS.scale.min * 100)}
          max={Math.round(ATLAS_MOTION_LIMITS.scale.max * 100)}
          step={1}
          suffix="%"
          onChange={(pct) => onPatch({ scale: pct / 100 })}
        />

        <SliderRow
          label="Posição X"
          value={props.x}
          min={ATLAS_MOTION_LIMITS.x.min}
          max={ATLAS_MOTION_LIMITS.x.max}
          step={1}
          suffix=" px"
          onChange={(x) => onPatch({ x })}
        />

        <SliderRow
          label="Posição Y"
          value={props.y}
          min={ATLAS_MOTION_LIMITS.y.min}
          max={ATLAS_MOTION_LIMITS.y.max}
          step={1}
          suffix=" px"
          onChange={(y) => onPatch({ y })}
        />

        <SliderRow
          label="Opacidade"
          value={Math.round(props.opacity * 100)}
          min={0}
          max={100}
          step={1}
          suffix="%"
          onChange={(pct) => onPatch({ opacity: pct / 100 })}
        />

        {!clip ? (
          <SliderRow
            label="Duração da animação"
            value={Number(props.duration.toFixed(1))}
            min={0.5}
            max={30}
            step={0.1}
            suffix="s"
            onChange={(sec) => onPatch({ duration: sec })}
          />
        ) : null}
      </InspectorSection>

      {/* Elementos Gráficos */}
      {supportsGraphics ? (
        <InspectorSection title="Elementos gráficos">
          <label className="flex items-center justify-between gap-2 text-[11px] text-text">
            <span>Exibir ornamentos e molduras</span>
            <input
              type="checkbox"
              checked={props.showGraphics !== false}
              onChange={(e) => onPatch({ showGraphics: e.target.checked })}
              className="accent-[var(--color-accent)]"
            />
          </label>

          {props.showGraphics !== false ? (
            <SliderRow
              label="Opacidade dos gráficos"
              value={Math.round((props.graphicsOpacity ?? 1) * 100)}
              min={0}
              max={100}
              step={1}
              suffix="%"
              onChange={(pct) => onPatch({ graphicsOpacity: pct / 100 })}
            />
          ) : null}

          {supportsBackdrop ? (
            <label className="flex items-center justify-between gap-2 pt-1 text-[11px] text-text">
              <span>Preencher letras com vídeo do fundo</span>
              <input
                type="checkbox"
                checked={props.useBackdropMedia !== false}
                onChange={(e) => onPatch({ useBackdropMedia: e.target.checked })}
                className="accent-[var(--color-accent)]"
              />
            </label>
          ) : null}
        </InspectorSection>
      ) : null}

      {/* Modelos Personalizados e Ações do Clipe */}
      <InspectorSection title="Modelos personalizados">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={presetName}
            maxLength={80}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="Nome do modelo salvo"
            className={cn(fieldClass, 'flex-1')}
          />
          <button
            type="button"
            title="Salvar na biblioteca (aba Salvos)"
            onClick={handleSaveCustomModel}
            className="flex h-[29px] shrink-0 items-center gap-1 rounded-[4px] bg-accent-subtle px-2.5 text-[11px] font-semibold text-accent hover:bg-accent/20"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            Salvar
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={handleExportJson}
            className="flex items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated py-1.5 text-[10px] font-semibold text-muted hover:bg-hover hover:text-text"
          >
            <Download className="h-3 w-3" />
            Exportar JSON
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.currentTarget.value = ''
              if (file) void handleImportJson(file)
            }}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="flex items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated py-1.5 text-[10px] font-semibold text-muted hover:bg-hover hover:text-text"
          >
            <Upload className="h-3 w-3" />
            Importar JSON
          </button>
        </div>

        <button
          type="button"
          onClick={onReset}
          className="flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-border bg-card px-2.5 py-1.5 text-[11px] font-medium text-muted hover:bg-hover hover:text-text"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Restaurar configurações originais
        </button>
      </InspectorSection>

      {clip ? (
        <InspectorSection title="Clipe">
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
            {onSplit ? (
              <button
                type="button"
                onClick={onSplit}
                className="flex items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated py-1.5 text-[11px] font-medium text-text hover:bg-hover"
              >
                <Scissors className="h-3.5 w-3.5" />
                Dividir
              </button>
            ) : null}
            {onDelete ? (
              <button
                type="button"
                onClick={onDelete}
                className="flex items-center justify-center gap-1 rounded-[4px] border border-danger/30 bg-danger/10 py-1.5 text-[11px] font-medium text-danger hover:bg-danger/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir
              </button>
            ) : null}
          </div>
        </InspectorSection>
      ) : null}
    </div>
  )
}
