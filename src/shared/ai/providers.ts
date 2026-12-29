import type { AiProviderId } from '../aiModels/contracts'

/**
 * Catálogo unificado de provedores de IA disponíveis para qualquer operação no Atlas Studio.
 * Reúne assistentes conectados (Codex, Claude, Antigravity) e Modelos gratuitos (rodízio + individuais).
 */
export const ATLAS_ASSISTANT_PROVIDER_IDS = ['codex', 'claude', 'antigravity'] as const
export type AtlasAssistantProviderId = (typeof ATLAS_ASSISTANT_PROVIDER_IDS)[number]

export const ATLAS_FREE_PROVIDER_IDS = [
  'free_auto',
  'groq',
  'google',
  'cloudflare',
  'mistral',
  'openrouter',
] as const
export type AtlasFreeProviderId = (typeof ATLAS_FREE_PROVIDER_IDS)[number]

export const ATLAS_AI_PROVIDER_IDS = [
  ...ATLAS_ASSISTANT_PROVIDER_IDS,
  ...ATLAS_FREE_PROVIDER_IDS,
] as const
export type AtlasAiProviderId = (typeof ATLAS_AI_PROVIDER_IDS)[number]

/** Provedor padrão global do Atlas Studio quando o usuário não define outro em Configurações. */
export const DEFAULT_ATLAS_AI_PROVIDER: AtlasAiProviderId = 'antigravity'

export const ATLAS_AI_PROVIDER_LABELS: Readonly<Record<AtlasAiProviderId, string>> = {
  codex: 'Codex',
  claude: 'Claude',
  antigravity: 'Antigravity',
  free_auto: 'Grátis (Automático)',
  groq: 'Groq (Grátis)',
  google: 'Google Gemini (Grátis)',
  cloudflare: 'Cloudflare (Grátis)',
  mistral: 'Mistral (Grátis)',
  openrouter: 'OpenRouter (Grátis)',
}

export const ATLAS_AI_PROVIDER_FULL_LABELS: Readonly<Record<AtlasAiProviderId, string>> = {
  codex: 'Codex (OpenAI)',
  claude: 'Claude (Anthropic)',
  antigravity: 'Antigravity (Google)',
  free_auto: 'Grátis (Automático · rodízio)',
  groq: 'Groq (Grátis)',
  google: 'Google Gemini (Grátis)',
  cloudflare: 'Cloudflare (Grátis)',
  mistral: 'Mistral (Grátis)',
  openrouter: 'OpenRouter (Grátis)',
}

export interface AtlasAiProviderOption {
  id: AtlasAiProviderId
  label: string
  group: 'assistant' | 'free'
  ready: boolean
  supportsVision: boolean
  supportsNativeWebSearch: boolean
  editorProposalsReady: boolean
  detail: string
}

export interface AtlasAiProvidersSnapshot {
  defaultProvider: AtlasAiProviderId | null
  providers: AtlasAiProviderOption[]
}

export function isAtlasAiProviderId(value: unknown): value is AtlasAiProviderId {
  return typeof value === 'string' && (ATLAS_AI_PROVIDER_IDS as readonly string[]).includes(value)
}

export function isAtlasAssistantProviderId(value: unknown): value is AtlasAssistantProviderId {
  return typeof value === 'string' && (ATLAS_ASSISTANT_PROVIDER_IDS as readonly string[]).includes(value)
}

export function isFreeAtlasAiProvider(value: unknown): value is AtlasFreeProviderId {
  return typeof value === 'string' && (ATLAS_FREE_PROVIDER_IDS as readonly string[]).includes(value)
}

export function isIndividualFreeAtlasAiProvider(value: unknown): value is AiProviderId {
  return isFreeAtlasAiProvider(value) && value !== 'free_auto'
}

export function normalizeAtlasAiProvider(value: unknown): AtlasAiProviderId | null {
  return isAtlasAiProviderId(value) ? value : null
}

export function atlasAiProviderLabel(id: AtlasAiProviderId | null | undefined): string {
  if (!id) return 'Padrão do Atlas'
  return ATLAS_AI_PROVIDER_LABELS[id] ?? id
}

/**
 * Resolve qual provedor deve iniciar selecionado em uma tela:
 * 1) escolha explícita da tela (se ainda existir no catálogo),
 * 2) IA padrão global definida em Configurações (se pronta e compatível),
 * 3) primeira IA pronta compatível com o requisito (ex.: visão),
 * 4) primeira IA pronta disponível.
 */
export function resolvePreferredAtlasAiProvider(
  snapshot: AtlasAiProvidersSnapshot | null | undefined,
  current?: AtlasAiProviderId | null,
  options: { requireVision?: boolean; requireEditorProposals?: boolean } = {},
): AtlasAiProviderId | null {
  if (!snapshot?.providers.length) return current ?? null
  const matches = (item: AtlasAiProviderOption) =>
    item.ready &&
    (!options.requireVision || item.supportsVision) &&
    (!options.requireEditorProposals || item.editorProposalsReady)

  if (current) {
    const existing = snapshot.providers.find((item) => item.id === current)
    if (existing && matches(existing)) return existing.id
  }
  if (snapshot.defaultProvider) {
    const def = snapshot.providers.find((item) => item.id === snapshot.defaultProvider)
    if (def && matches(def)) return def.id
  } else {
    const preferredDefault = snapshot.providers.find((item) => item.id === DEFAULT_ATLAS_AI_PROVIDER)
    if (preferredDefault && matches(preferredDefault)) return preferredDefault.id
  }
  const firstCompatible = snapshot.providers.find(matches)
  if (firstCompatible) return firstCompatible.id
  const firstReady = snapshot.providers.find((item) => item.ready)
  if (firstReady) return firstReady.id
  return current ?? snapshot.defaultProvider ?? DEFAULT_ATLAS_AI_PROVIDER
}
