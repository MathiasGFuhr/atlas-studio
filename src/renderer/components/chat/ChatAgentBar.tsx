import {
  ATLAS_AI_PROVIDER_IDS,
  ATLAS_AI_PROVIDER_LABELS,
  isFreeAtlasAiProvider,
} from '@shared/ai/providers'
import type { ChatAgentAvailability, ChatAgentId } from '@shared/chat/types'
import type { AgentModelSnapshot } from '@shared/agents/types'
import { cn } from '../../lib/utils'

function CompactSelect({
  label,
  value,
  options,
  disabled,
  onChange,
  compact,
}: {
  label: string
  value: string
  options: Array<{ value: string; label: string; disabled?: boolean }>
  disabled?: boolean
  onChange: (value: string) => void
  compact?: boolean
}) {
  return (
    <label className="flex min-w-[8.5rem] flex-col gap-1">
      <span className="text-xs font-medium text-muted-2">{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'appearance-none rounded-xl border border-border bg-input px-2.5 pr-7 text-text',
          compact ? 'h-8 text-xs' : 'h-9 text-sm',
          'focus:border-accent/60 focus:outline-none disabled:opacity-60',
        )}
      >
        {options.map((option) => (
          <option
            key={`${label}-${option.value || 'empty'}`}
            value={option.value}
            disabled={option.disabled}
            className="bg-surface text-text"
          >
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function ChatAgentBar({
  agent,
  agents,
  snapshot,
  modelOverride,
  effortOverride,
  loading,
  compact,
  onAgentChange,
  onModelChange,
  onEffortChange,
}: {
  agent: ChatAgentId
  agents?: ChatAgentAvailability[]
  snapshot?: AgentModelSnapshot | null
  modelOverride: string | null
  effortOverride: string | null
  loading: boolean
  compact?: boolean
  onAgentChange: (agent: ChatAgentId) => void
  onModelChange: (model: string) => void
  onEffortChange: (effort: string) => void
}) {
  const statusById = new Map((agents ?? []).map((item) => [item.id, item]))
  const agentList: Array<{ id: ChatAgentId; label: string; ready: boolean; group: 'assistant' | 'free' }> =
    ATLAS_AI_PROVIDER_IDS.map((id) => {
      const st = statusById.get(id)
      return {
        id,
        label: st?.label ?? ATLAS_AI_PROVIDER_LABELS[id],
        ready: st ? st.ready : true,
        group: isFreeAtlasAiProvider(id) ? 'free' : 'assistant',
      }
    })
  const assistants = agentList.filter((item) => item.group === 'assistant')
  const freeModels = agentList.filter((item) => item.group === 'free')

  const isFree = isFreeAtlasAiProvider(agent)
  const models = snapshot?.models ?? []
  const modelOptions = [
    { value: '', label: 'padrão' },
    ...models.map((model) => ({ value: model.id, label: model.label })),
  ]
  if (modelOverride && !modelOptions.some((item) => item.value === modelOverride)) {
    modelOptions.push({ value: modelOverride, label: `${modelOverride} (indisponível)` })
  }
  const effortOptions = [
    { value: '', label: 'padrão' },
    ...(snapshot?.reasoningEfforts ?? []).map((effort) => ({ value: effort.id, label: effort.label })),
  ]

  return (
    <div className={cn('flex flex-wrap items-end gap-2', compact ? 'gap-1.5' : 'gap-2')}>
      <label className="flex min-w-[9.5rem] flex-col gap-1">
        <span className="text-xs font-medium text-muted-2">IA</span>
        <select
          aria-label="Escolher IA do chat"
          value={agent}
          onChange={(event) => onAgentChange(event.target.value as ChatAgentId)}
          className={cn(
            'appearance-none rounded-xl border border-border bg-input px-2.5 pr-7 text-text',
            compact ? 'h-8 text-xs' : 'h-9 text-sm',
            'focus:border-accent/60 focus:outline-none disabled:opacity-60',
          )}
        >
          <optgroup label="Assistentes conectados" className="bg-surface text-text">
            {assistants.map((item) => (
              <option key={item.id} value={item.id} className="bg-surface text-text">
                {item.ready ? item.label : `${item.label} (desconectado)`}
              </option>
            ))}
          </optgroup>
          <optgroup label="Modelos gratuitos" className="bg-surface text-text">
            {freeModels.map((item) => (
              <option key={item.id} value={item.id} className="bg-surface text-text">
                {item.ready ? item.label : `${item.label} (indisponível)`}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {!isFree ? (
        <>
          <CompactSelect
            label="Modelo"
            compact={compact}
            value={loading ? '' : modelOverride || ''}
            disabled={loading}
            onChange={onModelChange}
            options={loading ? [{ value: '', label: 'Carregando...' }] : modelOptions}
          />
          {snapshot?.supportsReasoningEffort ? (
            <CompactSelect
              label="Esforço"
              compact={compact}
              value={loading ? '' : effortOverride || ''}
              disabled={loading}
              onChange={onEffortChange}
              options={loading ? [{ value: '', label: 'Carregando...' }] : effortOptions}
            />
          ) : null}
        </>
      ) : null}
    </div>
  )
}
