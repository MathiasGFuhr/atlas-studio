import { AlertTriangle, CheckCircle2, KeyRound, Minus, PauseCircle, XCircle, type LucideIcon } from 'lucide-react'
import { AI_PROVIDERS, describeAiReason, isAiProviderId, type AiOutcome, type AiProviderView, type AiUsageEntry } from '@shared/aiModels/contracts'

export type ProviderTone = 'neutral' | 'success' | 'caution' | 'danger'

export interface ProviderStatusView {
  label: string
  tone: ProviderTone
  icon: LucideIcon
}

export interface UsageRow {
  when: string
  what: string
  provider: string
  model: string
  tokens: string
  time: string
  result: string
}

const NOT_INFORMED = '–'
const OUTCOME_PREFIX: Readonly<Record<Exclude<AiOutcome, 'ok'>, string>> = { blocked: 'Bloqueado', failed: 'Falhou', diverted: 'Descartado' }

const two = (value: number): string => String(value).padStart(2, '0')
const day = (date: Date): string => `${two(date.getDate())}/${two(date.getMonth() + 1)}`
const hour = (date: Date): string => `${two(date.getHours())}:${two(date.getMinutes())}`

export function shortDateTime(iso: string): string {
  const date = new Date(iso)
  return `${day(date)} ${hour(date)}`
}

export function providerStatusView(view: AiProviderView): ProviderStatusView {
  switch (view.status) {
    case 'connected':
      return { label: 'Conectado', tone: 'success', icon: CheckCircle2 }
    case 'key_saved':
      return { label: 'Chave salva', tone: 'neutral', icon: KeyRound }
    case 'key_refused':
      return { label: 'Chave recusada', tone: 'danger', icon: XCircle }
    case 'unavailable':
      return { label: 'Serviço indisponível', tone: 'danger', icon: AlertTriangle }
    case 'paused':
      return { label: pauseLabel(view.pausedUntil), tone: 'caution', icon: PauseCircle }
    case 'no_key':
      return { label: 'Sem chave', tone: 'neutral', icon: Minus }
  }
}

function pauseLabel(until: string | null): string {
  if (!until) return 'Em pausa'
  const date = new Date(until)
  const today = date.toDateString() === new Date().toDateString()
  return `Em pausa até ${today ? hour(date) : shortDateTime(until)}`
}

const TASK_LABELS: Readonly<Record<AiUsageEntry['taskId'], string>> = {
  'provider.test': 'Teste',
  'editor.chat': 'Editor',
  'editor.tool_step': 'Editor (ferramenta)',
  'atlas.release': 'Pacote de lançamento',
  'atlas.shorts': 'Shorts e trechos',
  'atlas.compilations': 'Coletâneas',
  'atlas.preview': 'Atlas Preview',
  'atlas.neural': 'Atlas Neural',
  'atlas.live_director': 'Live Director',
  'atlas.ai_studio': 'Clipe com IA',
  'atlas.chat': 'Chat do Atlas',
  'atlas.music': 'Editor de música',
  'atlas.tools': 'Títulos e prompts',
  'atlas.operation': 'Atlas IA',
}

/** Informação que o provedor não deu aparece como traço, nunca como zero. */
export function usageRow(entry: AiUsageEntry): UsageRow {
  const { inputTokens, outputTokens, durationMs, outcome, reasonCode } = entry
  const reason = reasonCode ? `: ${describeAiReason(reasonCode)}` : ''
  return {
    when: shortDateTime(entry.createdAt),
    what: TASK_LABELS[entry.taskId] ?? entry.taskId,
    provider: isAiProviderId(entry.provider) ? AI_PROVIDERS[entry.provider].name : entry.provider,
    model: entry.requestedModel.split('/').at(-1) ?? entry.requestedModel,
    tokens: inputTokens === null && outputTokens === null ? NOT_INFORMED : `${inputTokens ?? NOT_INFORMED} / ${outputTokens ?? NOT_INFORMED}`,
    time: durationMs === null ? NOT_INFORMED : `${(durationMs / 1000).toFixed(1).replace('.', ',')} s`,
    result: outcome === 'ok' ? 'Respondeu' : `${OUTCOME_PREFIX[outcome]}${reason}`,
  }
}
