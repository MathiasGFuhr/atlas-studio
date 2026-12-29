import { Bot } from 'lucide-react'
import type { AtlasAiProviderId, AtlasAiProviderOption } from '@shared/ai/providers'
import { cn } from '../lib/utils'

export interface AtlasAiSelectProps {
  providers: AtlasAiProviderOption[]
  value: AtlasAiProviderId | null
  onChange: (provider: AtlasAiProviderId) => void
  loading?: boolean
  disabled?: boolean
  /** Quando true, sinaliza opções sem suporte a visão (ex.: OpenRouter). */
  requireVision?: boolean
  /** Altura reduzida para caber ao lado de botões de ação em barras e modais. */
  compact?: boolean
  label?: string
  ariaLabel?: string
  className?: string
}

/**
 * Seletor unificado de IA do Atlas Studio.
 * Permite ao usuário trocar livremente entre Codex, Claude, Antigravity e Modelos gratuitos
 * antes de executar qualquer operação.
 */
export function AtlasAiSelect({
  providers,
  value,
  onChange,
  loading = false,
  disabled = false,
  requireVision = false,
  compact = true,
  label = 'IA',
  ariaLabel = 'Escolher IA para esta operação',
  className,
}: AtlasAiSelectProps) {
  const ready = providers.filter((item) => item.ready && (!requireVision || item.supportsVision))
  const anyReady = providers.some((item) => item.ready)
  const selected = providers.find((item) => item.id === value) ?? null
  const disconnectedChoice = Boolean(
    selected && (!selected.ready || (requireVision && !selected.supportsVision)) && anyReady,
  )

  const assistants = providers.filter((item) => item.group === 'assistant')
  const freeModels = providers.filter((item) => item.group === 'free')

  const tooltip = !anyReady
    ? 'Conecte Codex, Claude, Antigravity ou Modelos gratuitos em Configurações.'
    : disconnectedChoice && selected
      ? !selected.ready
        ? `${selected.label} indisponível (${selected.detail}). Troque para outra IA conectada.`
        : `${selected.label} não analisa imagens. Troque para uma IA com visão.`
      : selected?.detail
        ? `${selected.label} · ${selected.detail}`
        : 'Escolha qual IA executa esta operação'

  const optionLabel = (item: AtlasAiProviderOption) => {
    if (!item.ready) return `${item.label} (indisponível)`
    if (requireVision && !item.supportsVision) return `${item.label} (sem visão)`
    return item.label
  }

  return (
    <label
      title={tooltip}
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-lg border bg-input px-2.5 text-text transition-colors focus-within:border-accent',
        compact ? 'h-8 text-xs' : 'h-9 text-sm',
        disconnectedChoice ? 'border-warning/70 bg-warning-subtle/30 text-warning' : 'border-border hover:border-border-strong',
        (disabled || loading) && 'opacity-65',
        className,
      )}
    >
      <Bot className={cn('shrink-0', compact ? 'h-3.5 w-3.5' : 'h-4 w-4', disconnectedChoice ? 'text-warning' : 'text-muted')} aria-hidden="true" />
      <span className="shrink-0 font-medium text-muted">{label}</span>
      <select
        aria-label={ariaLabel}
        value={value ?? ''}
        disabled={disabled || loading || !anyReady}
        onChange={(event) => {
          const next = event.target.value as AtlasAiProviderId | ''
          if (next) onChange(next)
        }}
        className="min-w-0 max-w-[14rem] cursor-pointer truncate bg-transparent pr-1 font-medium text-inherit focus:outline-none disabled:cursor-not-allowed"
      >
        {providers.length === 0 ? (
          <option value="" className="bg-surface text-text">
            {loading ? 'Carregando IAs…' : 'Nenhuma IA'}
          </option>
        ) : !anyReady ? (
          <option value="" className="bg-surface text-text">
            Nenhuma IA conectada
          </option>
        ) : null}
        {assistants.length > 0 ? (
          <optgroup label="Assistentes conectados" className="bg-surface text-text">
            {assistants.map((item) => (
              <option
                key={item.id}
                value={item.id}
                disabled={!item.ready}
                className="bg-surface text-text"
              >
                {optionLabel(item)}
              </option>
            ))}
          </optgroup>
        ) : null}
        {freeModels.length > 0 ? (
          <optgroup label="Modelos gratuitos" className="bg-surface text-text">
            {freeModels.map((item) => (
              <option
                key={item.id}
                value={item.id}
                disabled={!item.ready || (requireVision && !item.supportsVision)}
                className="bg-surface text-text"
              >
                {optionLabel(item)}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
      {requireVision && ready.length === 0 && anyReady ? (
        <span className="sr-only">Nenhuma IA com visão pronta no momento.</span>
      ) : null}
    </label>
  )
}
