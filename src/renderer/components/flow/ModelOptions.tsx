import {
  estimateModelCredits,
  type FlowProviderCapabilities,
  type FlowProviderModelOption,
  type FlowVideoGenerationSettings,
} from '@shared/flowVideo'
import {
  reconcileSettingsWithCapabilities,
  resolveAspectRatiosForMode,
  resolveDurationsForModel,
  resolveMaxVariantsForModel,
  resolveModelsForMode,
  resolveResolutionsForModel,
} from './flowDesignHelpers'

function formatModelOptionLabel(
  model: FlowProviderModelOption,
  settings: FlowVideoGenerationSettings,
  prefix = '',
): string {
  const est = estimateModelCredits(
    model,
    settings,
    model.supportsImage ? settings.imageVariants || 1 : 1,
  )
  const creditSuffix =
    est === null ? '' : est === 0 ? ' (0 créd.)' : ` (~${est} créd.)`
  return `${prefix}${model.label}${creditSuffix}`
}

export function ModelOptions({
  mode,
  capabilities,
  settings,
  onChange,
  compact = false,
}: {
  mode: 'image_only' | 'direct_video' | 'image_then_animate'
  capabilities: FlowProviderCapabilities | null
  settings: FlowVideoGenerationSettings
  onChange: (patch: Partial<FlowVideoGenerationSettings>) => void
  compact?: boolean
}) {
  const models = resolveModelsForMode(capabilities, mode)
  const imageModels = resolveModelsForMode(capabilities, 'image_only')
  const activeModelId = mode === 'image_only' ? settings.imageModel : settings.videoModel
  const effectiveModelId =
    activeModelId && models.some((m) => m.id === activeModelId)
      ? activeModelId
      : models[0]?.id ?? null

  const aspectRatios = resolveAspectRatiosForMode(capabilities, mode, effectiveModelId)
  const durations =
    mode === 'image_only' ? [] : resolveDurationsForModel(capabilities, mode, effectiveModelId)
  const resolutions =
    mode === 'image_only' ? [] : resolveResolutionsForModel(capabilities, mode, effectiveModelId)
  const maxVariants =
    mode === 'direct_video'
      ? 1
      : resolveMaxVariantsForModel(
          capabilities,
          mode === 'image_only' ? effectiveModelId : settings.imageModel,
        )

  const selectCls = compact
    ? 'h-7 rounded-lg border border-white/[0.08] bg-[#0b0f15] px-2 text-[11px] text-text outline-none transition hover:border-white/[0.16] focus:border-accent/60 disabled:opacity-45'
    : 'h-8 rounded-lg border border-white/[0.08] bg-[#0b0f15] px-2.5 text-[11.5px] text-text outline-none transition hover:border-white/[0.16] focus:border-accent/60 disabled:opacity-45'

  const ratioChoices =
    settings.aspectRatio && !aspectRatios.includes(settings.aspectRatio)
      ? [settings.aspectRatio, ...aspectRatios]
      : aspectRatios

  const emitReconciled = (partial: Partial<FlowVideoGenerationSettings>) => {
    const merged = { ...settings, ...partial }
    const reconciled = reconcileSettingsWithCapabilities(merged, capabilities, mode)
    onChange(reconciled)
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {/* Image model selector inside image_then_animate when provider exposes multiple image models or one is set */}
      {mode === 'image_then_animate' && (imageModels.length > 0 || settings.imageModel) && (
        <select
          aria-label="Modelo de imagem"
          title="Modelo usado na fase de imagem inicial"
          value={settings.imageModel ?? ''}
          onChange={(e) => emitReconciled({ imageModel: e.target.value || null })}
          className={selectCls}
        >
          <option value="">Img: Padrão do provedor</option>
          {settings.imageModel && !imageModels.some((m) => m.id === settings.imageModel) && (
            <option value={settings.imageModel}>Img: {settings.imageModel}</option>
          )}
          {imageModels.map((m) => (
            <option key={m.id} value={m.id}>
              {formatModelOptionLabel(m, settings, 'Img: ')}
            </option>
          ))}
        </select>
      )}

      {/* Primary Model dropdown */}
      <select
        aria-label={mode === 'image_then_animate' ? 'Modelo de vídeo' : 'Modelo'}
        title={
          mode === 'image_only'
            ? 'Escolher modelo de geração de imagem'
            : mode === 'image_then_animate'
              ? 'Escolher modelo de animação de vídeo'
              : 'Escolher modelo de geração de vídeo'
        }
        value={activeModelId ?? ''}
        onChange={(e) => {
          const val = e.target.value || null
          if (mode === 'image_only') {
            emitReconciled({ imageModel: val })
          } else {
            emitReconciled({ videoModel: val })
          }
        }}
        className={selectCls}
      >
        <option value="">
          {mode === 'image_then_animate' ? 'Víd: Padrão do provedor' : 'Padrão do provedor'}
        </option>
        {activeModelId && !models.some((m) => m.id === activeModelId) && (
          <option value={activeModelId}>{activeModelId}</option>
        )}
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {formatModelOptionLabel(m, settings, mode === 'image_then_animate' ? 'Víd: ' : '')}
          </option>
        ))}
      </select>

      {/* Aspect ratio */}
      <select
        aria-label="Proporção"
        value={settings.aspectRatio ?? ratioChoices[0] ?? '16:9'}
        disabled={ratioChoices.length === 0}
        onChange={(e) => emitReconciled({ aspectRatio: e.target.value || null })}
        className={selectCls}
      >
        {ratioChoices.map((ar) => (
          <option key={ar} value={ar}>
            {ar}
          </option>
        ))}
      </select>

      {/* Duration (video only, when exposed by model or already configured) */}
      {mode !== 'image_only' && (durations.length > 0 || settings.durationSec !== null) && (
        <select
          aria-label="Duração"
          value={settings.durationSec ?? ''}
          onChange={(e) =>
            emitReconciled({ durationSec: e.target.value ? Number(e.target.value) : null })
          }
          className={selectCls}
        >
          <option value="">Duração padrão</option>
          {settings.durationSec !== null && !durations.includes(settings.durationSec) && (
            <option value={settings.durationSec}>{settings.durationSec}s</option>
          )}
          {durations.map((d) => (
            <option key={d} value={d}>
              {d}s
            </option>
          ))}
        </select>
      )}

      {/* Resolution (video only, when exposed by model or already configured) */}
      {mode !== 'image_only' && (resolutions.length > 0 || settings.resolution !== null) && (
        <select
          aria-label="Resolução"
          value={settings.resolution ?? ''}
          onChange={(e) => emitReconciled({ resolution: e.target.value || null })}
          className={selectCls}
        >
          <option value="">Resolução padrão</option>
          {settings.resolution && !resolutions.includes(settings.resolution) && (
            <option value={settings.resolution}>{settings.resolution}</option>
          )}
          {resolutions.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      )}

      {/* Variants (image / image_then_animate) */}
      {mode !== 'direct_video' && (
        <select
          aria-label="Quantidade de versões"
          value={Math.min(maxVariants, Math.max(1, settings.imageVariants || 1))}
          disabled={maxVariants <= 1}
          onChange={(e) => emitReconciled({ imageVariants: Number(e.target.value) || 1 })}
          className={selectCls}
          title="Versões de imagem geradas por cena"
        >
          {Array.from({ length: maxVariants }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n} {n === 1 ? 'versão' : 'versões'}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}
