import {
  resolveProductionLtxPreset,
  type LtxCutDurationBounds,
} from './ltxVersionCatalog'
import type { LtxSupportedVersion } from './ltxPerformancePromptEngine'
import type { AiStudioProductionConfig } from './types'
import type { EditingDirectorProvider } from '../agents/claude'
import { isAtlasAiProviderId, type AtlasAiProviderId } from '../ai/providers'

export function usesAuthorialEditing(config: AiStudioProductionConfig | null | undefined): boolean {
  const mode = config?.editingDirectorAutonomyMode
  return config?.editingDirectorProvider !== 'manual' &&
    (mode === 'autonomous_direction' || mode === 'full_creative_director')
}

export type AiStudioDirectorProvider = AtlasAiProviderId

export const AI_STUDIO_DIRECTOR_PROVIDERS = [
  'claude',
  'codex',
  'antigravity',
  'free_auto',
  'groq',
  'google',
  'cloudflare',
  'mistral',
  'openrouter',
] as const

export type AiStudioDirectorStageId =
  | 'music_interpretation'
  | 'creative_direction'
  | 'visual_bible'
  | 'storyboard'
  | 'visual_qc'
  | 'editing'

export const AI_STUDIO_DIRECTOR_STAGES: ReadonlyArray<{
  id: AiStudioDirectorStageId
  label: string
  description: string
}> = [
  {
    id: 'music_interpretation',
    label: 'Análise musical e letra',
    description: 'Interpretação emocional, estrutura musical e narrativa da letra.',
  },
  {
    id: 'creative_direction',
    label: 'Direção criativa e conceitos',
    description: 'Pesquisa audiovisual, propostas conceituais e mapa de cobertura.',
  },
  {
    id: 'visual_bible',
    label: 'Bíblia Visual e arte',
    description: 'Cenários, figurinos, banda, palco, iluminação e regras de continuidade.',
  },
  {
    id: 'storyboard',
    label: 'Storyboard e prompts',
    description: 'Planejamento cena a cena, prompts cinematográficos e ritmo visual.',
  },
  {
    id: 'visual_qc',
    label: 'Inspeção visual (QC)',
    description: 'Avaliação multimodal de identidade, enquadramento e coerência das mídias.',
  },
  {
    id: 'editing',
    label: 'Edição cinematográfica',
    description: 'Montagem na timeline, seleção/criação de B-rolls e revisão final.',
  },
] as const

export interface AiStudioStageDirectorOverride {
  provider: AiStudioDirectorProvider
  model?: string | null
  effort?: string | null
}

export interface AiStudioPrimaryDirectorConfig {
  provider: AiStudioDirectorProvider
  model?: string | null
  effort?: string | null
  stageOverrides?: Partial<Record<AiStudioDirectorStageId, AiStudioStageDirectorOverride | null>>
  updatedAt?: string | null
}

export type AiStudioLipsyncCutDurationMode = 'intelligent' | 'custom'

export interface AiStudioLipsyncCutDurationConfig {
  mode: AiStudioLipsyncCutDurationMode
  /** Duração-alvo desejada pelo usuário em segundos (obrigatória no modo `custom`; nula no modo `intelligent`). */
  targetDurationSec?: number | null
  /** Limite máximo rígido opcional em segundos (sempre validado contra o limite real do workflow LTX escolhido). */
  maxDurationSec?: number | null
  note?: string | null
}

export type AiStudioBrollResolutionStrategy = 'editor_ai' | 'initial_batch'

export type AiStudioMultimodalTransport =
  | 'cli_image_flag'
  | 'cli_read_tool_add_dir'
  | 'cli_scoped_media_dir'
  | 'free_models_api'
  | 'none'

export interface AiStudioProviderStaticCapabilities {
  provider: AiStudioDirectorProvider
  label: string
  vendor: string
  supportsStructuredJson: boolean
  supportsMultimodalVision: boolean
  /** Mecanismo real de entrega de imagens usado pelo adaptador deste provedor. */
  multimodalTransport: AiStudioMultimodalTransport
  /** Formatos de imagem aceitos pelo adaptador. */
  supportedImageFormats: ReadonlyArray<'png' | 'jpg' | 'jpeg' | 'webp'>
  /** Limite recomendado de imagens por turno para equilibrar qualidade visual e latência. */
  maxRecommendedImagesPerTurn: number
  /** Distingue rigorosamente compatibilidade arquitetural de execução multimodal real já comprovada. */
  multimodalRealExecutionValidated: boolean
  supportsScopedMcp: boolean
  limitationNote: string | null
}

export interface AiStudioProviderLiveSummary extends AiStudioProviderStaticCapabilities {
  connected: boolean
  authenticated: boolean
  activeModality: string | null
  defaultModel: string | null
  statusMessage: string
}

export const AI_STUDIO_PROVIDER_CAPABILITIES: Record<
  AiStudioDirectorProvider,
  AiStudioProviderStaticCapabilities
> = {
  claude: {
    provider: 'claude',
    label: 'Claude (Anthropic)',
    vendor: 'Anthropic',
    supportsStructuredJson: true,
    supportsMultimodalVision: true,
    multimodalTransport: 'cli_read_tool_add_dir',
    supportedImageFormats: ['png', 'jpg', 'jpeg', 'webp'],
    maxRecommendedImagesPerTurn: 8,
    multimodalRealExecutionValidated: true,
    supportsScopedMcp: true,
    limitationNote: null,
  },
  codex: {
    provider: 'codex',
    label: 'Codex (OpenAI)',
    vendor: 'OpenAI',
    supportsStructuredJson: true,
    supportsMultimodalVision: true,
    multimodalTransport: 'cli_image_flag',
    supportedImageFormats: ['png', 'jpg', 'jpeg', 'webp'],
    maxRecommendedImagesPerTurn: 10,
    multimodalRealExecutionValidated: true,
    supportsScopedMcp: true,
    limitationNote: null,
  },
  antigravity: {
    provider: 'antigravity',
    label: 'Antigravity (Google)',
    vendor: 'Google',
    supportsStructuredJson: true,
    supportsMultimodalVision: true,
    multimodalTransport: 'cli_scoped_media_dir',
    supportedImageFormats: ['png', 'jpg', 'jpeg', 'webp'],
    maxRecommendedImagesPerTurn: 8,
    multimodalRealExecutionValidated: true,
    supportsScopedMcp: true,
    limitationNote: null,
  },
  free_auto: {
    provider: 'free_auto',
    label: 'Grátis (Automático)',
    vendor: 'Atlas Free Models',
    supportsStructuredJson: true,
    supportsMultimodalVision: true,
    multimodalTransport: 'free_models_api',
    supportedImageFormats: ['png', 'jpg', 'jpeg', 'webp'],
    maxRecommendedImagesPerTurn: 10,
    multimodalRealExecutionValidated: false,
    supportsScopedMcp: false,
    limitationNote: 'Roda via APIs gratuitas autorizadas com rodízio automático (sem CLI MCP local; edição via agente próprio do Editor).',
  },
  groq: {
    provider: 'groq',
    label: 'Groq (Grátis)',
    vendor: 'Groq',
    supportsStructuredJson: true,
    supportsMultimodalVision: true,
    multimodalTransport: 'free_models_api',
    supportedImageFormats: ['png', 'jpg', 'jpeg', 'webp'],
    maxRecommendedImagesPerTurn: 10,
    multimodalRealExecutionValidated: false,
    supportsScopedMcp: false,
    limitationNote: 'API gratuita Groq (sem CLI MCP local; edição via agente próprio do Editor).',
  },
  google: {
    provider: 'google',
    label: 'Google Gemini (Grátis)',
    vendor: 'Google AI Studio',
    supportsStructuredJson: true,
    supportsMultimodalVision: true,
    multimodalTransport: 'free_models_api',
    supportedImageFormats: ['png', 'jpg', 'jpeg', 'webp'],
    maxRecommendedImagesPerTurn: 10,
    multimodalRealExecutionValidated: false,
    supportsScopedMcp: false,
    limitationNote: 'API gratuita Google Gemini (sem CLI MCP local; edição via agente próprio do Editor).',
  },
  cloudflare: {
    provider: 'cloudflare',
    label: 'Cloudflare (Grátis)',
    vendor: 'Cloudflare Workers AI',
    supportsStructuredJson: true,
    supportsMultimodalVision: true,
    multimodalTransport: 'free_models_api',
    supportedImageFormats: ['png', 'jpg', 'jpeg', 'webp'],
    maxRecommendedImagesPerTurn: 10,
    multimodalRealExecutionValidated: false,
    supportsScopedMcp: false,
    limitationNote: 'API gratuita Cloudflare Workers AI (sem CLI MCP local; edição via agente próprio do Editor).',
  },
  mistral: {
    provider: 'mistral',
    label: 'Mistral (Grátis)',
    vendor: 'Mistral AI',
    supportsStructuredJson: true,
    supportsMultimodalVision: true,
    multimodalTransport: 'free_models_api',
    supportedImageFormats: ['png', 'jpg', 'jpeg', 'webp'],
    maxRecommendedImagesPerTurn: 10,
    multimodalRealExecutionValidated: false,
    supportsScopedMcp: false,
    limitationNote: 'API gratuita Mistral (sem CLI MCP local; edição via agente próprio do Editor).',
  },
  openrouter: {
    provider: 'openrouter',
    label: 'OpenRouter (Grátis)',
    vendor: 'OpenRouter',
    supportsStructuredJson: true,
    supportsMultimodalVision: false,
    multimodalTransport: 'none',
    supportedImageFormats: ['png', 'jpg', 'jpeg', 'webp'],
    maxRecommendedImagesPerTurn: 0,
    multimodalRealExecutionValidated: false,
    supportsScopedMcp: false,
    limitationNote: 'API gratuita OpenRouter (focado em texto/JSON; sem visão de imagens nem CLI MCP local).',
  },
}

export function isAiStudioDirectorProvider(raw: unknown): raw is AiStudioDirectorProvider {
  return isAtlasAiProviderId(raw)
}

export function formatAiStudioDirectorProviderLabel(
  provider: AiStudioDirectorProvider | EditingDirectorProvider | null | undefined,
): string {
  if (provider === 'claude') return 'Claude (Anthropic)'
  if (provider === 'codex') return 'Codex (OpenAI)'
  if (provider === 'antigravity') return 'Antigravity (Google)'
  if (provider === 'free_auto') return 'Grátis (Automático)'
  if (provider === 'groq') return 'Groq (Grátis)'
  if (provider === 'cloudflare') return 'Cloudflare (Grátis)'
  if (provider === 'google') return 'Google Gemini (Grátis)'
  if (provider === 'mistral') return 'Mistral (Grátis)'
  if (provider === 'openrouter') return 'OpenRouter (Grátis)'
  if (provider === 'manual') return 'Edição manual'
  return 'Não definido'
}

export function normalizePrimaryAiDirectorConfig(
  raw: AiStudioPrimaryDirectorConfig | null | undefined,
): AiStudioPrimaryDirectorConfig | null {
  if (!raw || !isAiStudioDirectorProvider(raw.provider)) return null
  const model = typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : null
  const effort = typeof raw.effort === 'string' && raw.effort.trim() ? raw.effort.trim() : null

  const cleanOverrides: Partial<Record<AiStudioDirectorStageId, AiStudioStageDirectorOverride>> = {}
  if (raw.stageOverrides && typeof raw.stageOverrides === 'object') {
    for (const stage of AI_STUDIO_DIRECTOR_STAGES) {
      const ov = raw.stageOverrides[stage.id]
      if (ov && isAiStudioDirectorProvider(ov.provider)) {
        cleanOverrides[stage.id] = {
          provider: ov.provider,
          model: typeof ov.model === 'string' && ov.model.trim() ? ov.model.trim() : null,
          effort: typeof ov.effort === 'string' && ov.effort.trim() ? ov.effort.trim() : null,
        }
      }
    }
  }

  return {
    provider: raw.provider,
    model,
    effort,
    ...(Object.keys(cleanOverrides).length > 0 ? { stageOverrides: cleanOverrides } : {}),
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt.trim() : null,
  }
}

export function normalizeBrollResolutionStrategy(
  raw: unknown,
  fallback: AiStudioBrollResolutionStrategy = 'editor_ai',
): AiStudioBrollResolutionStrategy {
  if (raw === 'editor_ai' || raw === 'initial_batch') return raw
  return fallback
}

export const LTX_CUT_DURATION_BOUNDS_BY_PRESET: Record<LtxSupportedVersion, LtxCutDurationBounds> = {
  'ltx-2.3-hq-a': {
    minSec: 4,
    recommendedMinSec: 6,
    recommendedMaxSec: 18,
    defaultTargetSec: 12,
    catalogMaxSec: 24,
    maxValidatedSec: 24,
    realRenderValidatedMaxSec: null,
    limitBasis: 'catalog_declared_pending_real_render',
    note: 'LTX-2.3 HQ-A (1600×896): faixa declarada no catálogo de 4 s a 24 s em ≥32 GB VRAM (qualidade audiovisual em cortes longos sujeita à validação real em P09/P10).',
  },
  'ltx-2.3-hq-b': {
    minSec: 4,
    recommendedMinSec: 6,
    recommendedMaxSec: 16,
    defaultTargetSec: 12,
    catalogMaxSec: 20,
    maxValidatedSec: 20,
    realRenderValidatedMaxSec: null,
    limitBasis: 'catalog_declared_pending_real_render',
    note: 'LTX-2.3 HQ-B Cinematic (1920×1088): exige ≥48 GB VRAM + FP8 nativo; faixa declarada no catálogo de 4 s a 20 s (validação comparativa em GPU pendente de autorização).',
  },
  'ltx-2.3-hq-c': {
    minSec: 4,
    recommendedMinSec: 6,
    recommendedMaxSec: 16,
    defaultTargetSec: 10,
    catalogMaxSec: 20,
    maxValidatedSec: 20,
    realRenderValidatedMaxSec: null,
    limitBasis: 'catalog_declared_pending_real_render',
    note: 'LTX-2.3 HQ-C Ultra Cinematic DEV (Experimental): 30 steps DEV + refinamento Distilled; exige ≥48 GB VRAM + FP8 nativo e ComfyUI v0.44.0+.',
  },
  'ltx-2.3': {
    minSec: 4,
    recommendedMinSec: 6,
    recommendedMaxSec: 20,
    defaultTargetSec: 14,
    catalogMaxSec: 30,
    maxValidatedSec: 30,
    realRenderValidatedMaxSec: null,
    limitBasis: 'catalog_declared_pending_real_render',
    note: 'LTX-2.3 Original (1280×704): faixa declarada no catálogo de 4 s a 30 s em ≥24 GB VRAM (qualidade audiovisual em cortes longos sujeita à validação real em P09/P10).',
  },
}

export function getLtxCutDurationBounds(
  rawPreset?: string | null,
): LtxCutDurationBounds & { preset: LtxSupportedVersion } {
  const preset = resolveProductionLtxPreset(rawPreset)
  return {
    preset,
    ...LTX_CUT_DURATION_BOUNDS_BY_PRESET[preset],
  }
}

export type LipsyncCutDurationValidationCode =
  | 'LIPSYNC_CUT_DURATION_INVALID'
  | 'LIPSYNC_CUT_DURATION_BELOW_MINIMUM'
  | 'LIPSYNC_CUT_DURATION_EXCEEDS_WORKFLOW_LIMIT'
  | 'LIPSYNC_CUT_TARGET_EXCEEDS_MAX'

export type LipsyncCutDurationValidationResult =
  | {
      ok: true
      normalized: AiStudioLipsyncCutDurationConfig
      bounds: LtxCutDurationBounds & { preset: LtxSupportedVersion }
    }
  | {
      ok: false
      code: LipsyncCutDurationValidationCode
      message: string
      bounds: LtxCutDurationBounds & { preset: LtxSupportedVersion }
    }

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

/**
 * Valida a configuração de duração dos cortes LipSync contra os limites reais do workflow LTX escolhido.
 * NUNCA altera silenciosamente valores fora dos limites quando o usuário escolhe modo personalizado.
 */
export function validateLipsyncCutDurationConfig(
  raw: AiStudioLipsyncCutDurationConfig | null | undefined,
  rawPreset?: string | null,
): LipsyncCutDurationValidationResult {
  const bounds = getLtxCutDurationBounds(rawPreset)
  if (!raw || raw.mode === 'intelligent') {
    const rawMax = raw?.maxDurationSec
    if (rawMax != null) {
      if (typeof rawMax !== 'number' || !Number.isFinite(rawMax)) {
        return {
          ok: false,
          code: 'LIPSYNC_CUT_DURATION_INVALID',
          message: 'O teto máximo opcional de corte LipSync precisa ser um número válido em segundos.',
          bounds,
        }
      }
      if (rawMax < bounds.minSec) {
        return {
          ok: false,
          code: 'LIPSYNC_CUT_DURATION_BELOW_MINIMUM',
          message: `O teto máximo de corte (${rawMax} s) está abaixo do mínimo válido (${bounds.minSec} s) para ${bounds.preset}.`,
          bounds,
        }
      }
      if (rawMax > bounds.maxValidatedSec) {
        return {
          ok: false,
          code: 'LIPSYNC_CUT_DURATION_EXCEEDS_WORKFLOW_LIMIT',
          message: `O teto máximo de corte (${rawMax} s) excede o limite declarado no catálogo de ${bounds.maxValidatedSec} s para o workflow ${bounds.preset}.`,
          bounds,
        }
      }
    }
    return {
      ok: true,
      normalized: {
        mode: 'intelligent',
        targetDurationSec: null,
        maxDurationSec: rawMax != null ? round1(rawMax) : null,
        note: typeof raw?.note === 'string' && raw.note.trim() ? raw.note.trim() : null,
      },
      bounds,
    }
  }

  if (raw.mode !== 'custom') {
    return {
      ok: false,
      code: 'LIPSYNC_CUT_DURATION_INVALID',
      message: `Modo de duração de corte LipSync inválido: "${String((raw as { mode?: unknown }).mode)}". Use "intelligent" ou "custom".`,
      bounds,
    }
  }

  const target = raw.targetDurationSec
  if (typeof target !== 'number' || !Number.isFinite(target)) {
    return {
      ok: false,
      code: 'LIPSYNC_CUT_DURATION_INVALID',
      message: 'No modo personalizado, informe uma duração-alvo válida em segundos para os cortes LipSync.',
      bounds,
    }
  }
  if (target < bounds.minSec) {
    return {
      ok: false,
      code: 'LIPSYNC_CUT_DURATION_BELOW_MINIMUM',
      message: `A duração-alvo (${target} s) está abaixo do mínimo técnico (${bounds.minSec} s) para manter continuidade vocal no ${bounds.preset}.`,
      bounds,
    }
  }
  if (target > bounds.maxValidatedSec) {
    return {
      ok: false,
      code: 'LIPSYNC_CUT_DURATION_EXCEEDS_WORKFLOW_LIMIT',
      message: `A duração-alvo (${target} s) excede o limite máximo declarado no catálogo de ${bounds.maxValidatedSec} s para o workflow ${bounds.preset}. Escolha um valor entre ${bounds.minSec} s e ${bounds.maxValidatedSec} s ou mude o workflow.`,
      bounds,
    }
  }

  const maxRaw = raw.maxDurationSec
  if (maxRaw != null) {
    if (typeof maxRaw !== 'number' || !Number.isFinite(maxRaw)) {
      return {
        ok: false,
        code: 'LIPSYNC_CUT_DURATION_INVALID',
        message: 'A duração máxima rígida precisa ser um número válido em segundos.',
        bounds,
      }
    }
    if (maxRaw < target) {
      return {
        ok: false,
        code: 'LIPSYNC_CUT_TARGET_EXCEEDS_MAX',
        message: `A duração máxima (${maxRaw} s) não pode ser menor que a duração-alvo (${target} s).`,
        bounds,
      }
    }
    if (maxRaw > bounds.maxValidatedSec) {
      return {
        ok: false,
        code: 'LIPSYNC_CUT_DURATION_EXCEEDS_WORKFLOW_LIMIT',
        message: `A duração máxima (${maxRaw} s) excede o limite declarado no catálogo de ${bounds.maxValidatedSec} s para o workflow ${bounds.preset}.`,
        bounds,
      }
    }
  }

  return {
    ok: true,
    normalized: {
      mode: 'custom',
      targetDurationSec: round1(target),
      maxDurationSec: maxRaw != null ? round1(maxRaw) : null,
      note: typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim() : null,
    },
    bounds,
  }
}

export function resolveEffectiveCutPlannerBounds(
  config: AiStudioLipsyncCutDurationConfig | null | undefined,
  rawPreset?: string | null,
): {
  mode: AiStudioLipsyncCutDurationMode
  minCutSec: number
  targetCutSec: number | null
  maxCutSec: number
  workflowLimitSec: number
} {
  const bounds = getLtxCutDurationBounds(rawPreset)
  if (!config || config.mode === 'intelligent') {
    const ceiling =
      typeof config?.maxDurationSec === 'number' &&
      Number.isFinite(config.maxDurationSec) &&
      config.maxDurationSec >= bounds.minSec
        ? Math.min(bounds.maxValidatedSec, round1(config.maxDurationSec))
        : bounds.maxValidatedSec
    return {
      mode: 'intelligent',
      minCutSec: bounds.minSec,
      targetCutSec: null,
      maxCutSec: ceiling,
      workflowLimitSec: bounds.maxValidatedSec,
    }
  }

  const target =
    typeof config.targetDurationSec === 'number' && Number.isFinite(config.targetDurationSec)
      ? Math.max(bounds.minSec, Math.min(bounds.maxValidatedSec, round1(config.targetDurationSec)))
      : bounds.defaultTargetSec
  const hardMax =
    typeof config.maxDurationSec === 'number' && Number.isFinite(config.maxDurationSec)
      ? Math.max(target, Math.min(bounds.maxValidatedSec, round1(config.maxDurationSec)))
      : Math.min(bounds.maxValidatedSec, round1(Math.max(target + 2, target)))
  const minCutSec = Math.max(bounds.minSec, round1(Math.min(target, Math.max(bounds.minSec, target - 2.5))))

  return {
    mode: 'custom',
    minCutSec,
    targetCutSec: target,
    maxCutSec: hardMax,
    workflowLimitSec: bounds.maxValidatedSec,
  }
}

export interface ResolvedStageDirector {
  provider: AiStudioDirectorProvider
  model: string | null
  effort: string | null
  source: 'stage_override' | 'editing_provider' | 'production_primary' | 'legacy_default'
  isLegacyRun: boolean
}

/**
 * Resolve qual IA (provedor, modelo e esforço) dirige efetivamente uma etapa da produção.
 * - Respeita override por etapa (quando configurado explicitamente pelo usuário).
 * - Respeita a IA principal escolhida para esta produção (`productionConfig.primaryAiDirector`).
 * - NUNCA substitui silenciosamente a escolha do usuário por outro provedor.
 * - Preserva compatibilidade para produções legadas anteriores ao P01 sem `primaryAiDirector`.
 */
export function resolveEffectiveStageDirector(
  productionConfig:
    | {
        primaryAiDirector?: AiStudioPrimaryDirectorConfig | null
        editingDirectorProvider?: EditingDirectorProvider
      }
    | null
    | undefined,
  stageId: AiStudioDirectorStageId,
): ResolvedStageDirector {
  const primary = normalizePrimaryAiDirectorConfig(productionConfig?.primaryAiDirector)
  const stageOverride = primary?.stageOverrides?.[stageId]
  if (stageOverride && isAiStudioDirectorProvider(stageOverride.provider)) {
    return {
      provider: stageOverride.provider,
      model: stageOverride.model ?? null,
      effort: stageOverride.effort ?? null,
      source: 'stage_override',
      isLegacyRun: false,
    }
  }

  if (stageId === 'editing') {
    const editProv = productionConfig?.editingDirectorProvider
    if (isAiStudioDirectorProvider(editProv)) {
      const sameAsPrimary = primary?.provider === editProv
      return {
        provider: editProv,
        model: sameAsPrimary ? (primary?.model ?? null) : null,
        effort: sameAsPrimary ? (primary?.effort ?? null) : null,
        source: sameAsPrimary ? 'production_primary' : 'editing_provider',
        isLegacyRun: false,
      }
    }
  }

  if (primary) {
    return {
      provider: primary.provider,
      model: primary.model ?? null,
      effort: primary.effort ?? null,
      source: 'production_primary',
      isLegacyRun: false,
    }
  }

  return {
    provider: 'antigravity',
    model: null,
    effort: null,
    source: 'legacy_default',
    isLegacyRun: true,
  }
}

export function formatLipsyncCutDurationSummary(
  config: AiStudioLipsyncCutDurationConfig | null | undefined,
  rawPreset?: string | null,
): string {
  const bounds = getLtxCutDurationBounds(rawPreset)
  if (!config || config.mode === 'intelligent') {
    if (typeof config?.maxDurationSec === 'number' && Number.isFinite(config.maxDurationSec)) {
      return `Inteligente — IA decide (teto ${config.maxDurationSec} s · limite ${bounds.preset}: ${bounds.maxValidatedSec} s)`
    }
    return `Inteligente — IA decide (até ${bounds.maxValidatedSec} s no ${bounds.preset})`
  }
  const target = config.targetDurationSec ?? bounds.defaultTargetSec
  if (typeof config.maxDurationSec === 'number' && Number.isFinite(config.maxDurationSec)) {
    return `Personalizado — alvo ${target} s · máx. ${config.maxDurationSec} s`
  }
  return `Personalizado — alvo ${target} s (limite ${bounds.maxValidatedSec} s)`
}

export function formatBrollResolutionStrategyLabel(
  strategy: AiStudioBrollResolutionStrategy | null | undefined,
): string {
  if (strategy === 'initial_batch') return 'Lote inicial (proporção no storyboard)'
  return 'Editor com IA (criação e seleção na edição)'
}

