import { Bot } from 'lucide-react'
import { isFreeAtlasAiProvider } from '@shared/ai/providers'
import type { PreviewAiProvider, PreviewAiProviderStatus } from '../../../shared/atlasPreview/chat'

export interface AiProviderSelectProps {
  providers: PreviewAiProviderStatus[]
  value: PreviewAiProvider | ''
  loading?: boolean
  disabled?: boolean
  onChange: (provider: PreviewAiProvider) => void
}

/** Seletor da IA usada neste clipe (ideia, prompts das cenas, revisão de imagens e conversa). */
export function AiProviderSelect({ providers, value, loading = false, disabled = false, onChange }: AiProviderSelectProps) {
  const ready = providers.filter((item) => item.ready)
  const isDisabled = disabled || loading || ready.length === 0
  const selectedStatus = providers.find((item) => item.id === value)
  const disconnectedChoice = Boolean(selectedStatus && !selectedStatus.ready && ready.length > 0)
  const assistants = providers.filter((item) => !isFreeAtlasAiProvider(item.id))
  const freeModels = providers.filter((item) => isFreeAtlasAiProvider(item.id))
  const title = ready.length === 0
    ? 'Conecte Codex, Claude, Antigravity ou Modelos gratuitos em Configurações'
    : disconnectedChoice
      ? `${selectedStatus!.label} está indisponível. Troque para outra IA conectada.`
      : 'IA usada para criar ideia, prompts, revisar imagens e conversar sobre as cenas'

  return (
    <label className={'ap-ai-picker' + (disconnectedChoice ? ' ap-ai-picker-warn' : '')} title={title}>
      <Bot size={14} aria-hidden="true" />
      <span>IA</span>
      <select
        aria-label="IA do projeto"
        value={value}
        disabled={isDisabled}
        onChange={(e) => {
          const next = e.target.value as PreviewAiProvider | ''
          if (next) onChange(next)
        }}
      >
        {providers.length === 0 && <option value="">Carregando…</option>}
        {providers.length > 0 && ready.length === 0 && <option value="">Nenhuma conectada</option>}
        {assistants.length > 0 && (
          <optgroup label="Assistentes conectados">
            {assistants.map((item) => (
              <option key={item.id} value={item.id} disabled={!item.ready}>
                {item.ready ? item.label : `${item.label} (desconectado)`}
              </option>
            ))}
          </optgroup>
        )}
        {freeModels.length > 0 && (
          <optgroup label="Modelos gratuitos">
            {freeModels.map((item) => (
              <option key={item.id} value={item.id} disabled={!item.ready}>
                {item.ready ? item.label : `${item.label} (indisponível)`}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  )
}
