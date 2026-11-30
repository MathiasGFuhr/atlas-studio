import type { FlowProviderModelOption } from '../flowVideo'
import type { FlowModelPricingStatus } from './flowAccountCapabilities'

export const DEFAULT_AI_STUDIO_IMAGE_MODEL = 'Nano Banana Pro'

export interface AiStudioFlowImageModelOption {
  /** Identificador real do modelo aceito pelo Google Flow / FlowPilot (ex.: "Nano Banana Pro", "Nano Banana 2.1"). */
  id: string
  /** Nome amigável exibido na interface. */
  label: string
  /** Custo real em créditos retornado pelo FlowPilot (/models). `null` quando não consultado/desconhecido. */
  credits: number | null
  /** Custo unitário confirmado pelo FlowPilot (`0` se gratuito, `> 0` se pago, `null` se desconhecido — sem estimativas fixas!). */
  estimatedCredits: number | null
  /** Origem da cotação de créditos. */
  creditsSource: 'flowpilot_live' | 'unknown'
  /** Diferencia custo zero confirmado de custo pago confirmado e custo desconhecido. */
  pricingStatus: FlowModelPricingStatus
  /** Proporções suportadas pelo modelo. */
  aspectRatios: string[]
  /** `true` apenas quando confirmado como disponível na conta Google Flow conectada. */
  availableInFlow: boolean
  /** `true` quando retornado ao vivo por `GET /models` do FlowPilot. */
  discoveredFromFlowPilot: boolean
  /** Descrição curta para ajudar na escolha. */
  description?: string
}

export interface AiStudioIpcFlowImageModelsResponse {
  connected: boolean
  authenticated: boolean
  discoveredLive: boolean
  defaultModel: string
  flowBalanceCredits: number | null
  models: AiStudioFlowImageModelOption[]
  checkedAt: string
  warning?: string | null
}

interface KnownImageModelMeta {
  id: string
  label: string
  description: string
  priorityOrder: number
  aspectRatios: string[]
}

const KNOWN_FLOW_IMAGE_MODEL_META: readonly KnownImageModelMeta[] = [
  {
    id: 'Nano Banana Pro',
    label: 'Nano Banana Pro',
    description: 'Máxima fidelidade facial, detalhes finos, tatuagens e consistência visual.',
    priorityOrder: 1,
    aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
  },
  {
    id: 'Nano Banana 2.1',
    label: 'Nano Banana 2.1',
    description: 'Nova geração ágil do Google Flow com equilíbrio entre fidelidade e velocidade.',
    priorityOrder: 2,
    aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
  },
  {
    id: 'Nano Banana 2 Lite',
    label: 'Nano Banana 2 Lite',
    description: 'Variante leve e rápida disponível na sua conta Google Flow.',
    priorityOrder: 3,
    aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
  },
]

function normalizeModelKey(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

function findKnownMeta(idOrLabel: string): KnownImageModelMeta | null {
  const key = normalizeModelKey(idOrLabel)
  if (!key) return null
  return (
    KNOWN_FLOW_IMAGE_MODEL_META.find(
      (m) => normalizeModelKey(m.id) === key || normalizeModelKey(m.label) === key,
    ) ?? null
  )
}

export function extractNumericModelCredits(
  credits?: number | Record<string, number> | null,
): number | null {
  if (typeof credits === 'number' && Number.isFinite(credits) && credits >= 0) {
    return credits
  }
  if (credits && typeof credits === 'object') {
    const vals = Object.values(credits).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0,
    )
    if (vals.length > 0) return Math.max(...vals)
  }
  return null
}

function pricingStatusFromQuote(quoted: number | null): FlowModelPricingStatus {
  if (quoted === 0) return 'confirmed_free'
  if (quoted != null && quoted > 0) return 'confirmed_paid'
  return 'unknown'
}

/**
 * Monta o catálogo dinâmico de modelos de imagem a partir da conta Google Flow conectada:
 * - ZERO tabelas fixas de custos (nunca assume 5 ou 2 créditos por imagem).
 * - Quando `discoveredLive = true`, expõe como utilizáveis (`availableInFlow: true`) EXCLUSIVAMENTE
 *   os modelos reais ofertados pela conta conectada no FlowPilot.
 * - Se um modelo salvo anteriormente (`selectedModelId`) não estiver disponível nesta conta, inclui-o
 *   marcado com `availableInFlow: false` apenas para diagnóstico (nunca como opção utilizável).
 * - Quando o FlowPilot estiver offline (`discoveredLive = false`), retorna custo `null` (`pricingStatus: 'unknown'`).
 */
export function buildAiStudioImageModelCatalog(
  liveDiscoveredModels: readonly FlowProviderModelOption[],
  opts?: {
    discoveredLive?: boolean
    selectedModelId?: string | null
  },
): AiStudioFlowImageModelOption[] {
  const discoveredLive =
    opts?.discoveredLive ?? liveDiscoveredModels.some((m) => m.discoveredFromProvider !== false)
  const out: AiStudioFlowImageModelOption[] = []
  const seen = new Set<string>()

  if (discoveredLive && liveDiscoveredModels.length > 0) {
    for (const raw of liveDiscoveredModels) {
      if (raw.supportsImage === false) continue
      const key = normalizeModelKey(raw.id)
      if (!key || seen.has(key)) continue
      seen.add(key)
      const known = findKnownMeta(raw.id) ?? findKnownMeta(raw.label)
      const quoted = extractNumericModelCredits(raw.credits)
      out.push({
        id: raw.id.trim(),
        label: raw.label?.trim() || raw.id.trim(),
        credits: quoted,
        estimatedCredits: quoted,
        creditsSource: quoted != null ? 'flowpilot_live' : 'unknown',
        pricingStatus: pricingStatusFromQuote(quoted),
        aspectRatios:
          raw.aspectRatios && raw.aspectRatios.length > 0
            ? [...raw.aspectRatios]
            : (known?.aspectRatios ?? ['16:9', '9:16', '1:1']),
        availableInFlow: true,
        discoveredFromFlowPilot: true,
        description: known?.description,
      })
    }
  } else {
    // FlowPilot offline / ainda não sondado: exibe nomes de referência com custo estritamente DESCONHECIDO (`null`)
    for (const primary of KNOWN_FLOW_IMAGE_MODEL_META.slice(0, 2)) {
      const key = normalizeModelKey(primary.id)
      seen.add(key)
      out.push({
        id: primary.id,
        label: primary.label,
        credits: null,
        estimatedCredits: null,
        creditsSource: 'unknown',
        pricingStatus: 'unknown',
        aspectRatios: [...primary.aspectRatios],
        availableInFlow: false,
        discoveredFromFlowPilot: false,
        description: primary.description,
      })
    }
  }

  // Preservar modelo já salvo na produção apenas para exibição diagnóstica (desabilitado se ausente na conta)
  const sel = opts?.selectedModelId?.trim()
  if (sel && !seen.has(normalizeModelKey(sel))) {
    const known = findKnownMeta(sel)
    out.push({
      id: sel,
      label: sel,
      credits: null,
      estimatedCredits: null,
      creditsSource: 'unknown',
      pricingStatus: 'unknown',
      aspectRatios: known?.aspectRatios ?? ['16:9', '9:16', '1:1'],
      availableInFlow: false,
      discoveredFromFlowPilot: false,
      description: known?.description,
    })
  }

  return out.sort((a, b) => {
    if (a.availableInFlow !== b.availableInFlow) return a.availableInFlow ? -1 : 1
    const pa = findKnownMeta(a.id)?.priorityOrder ?? 50
    const pb = findKnownMeta(b.id)?.priorityOrder ?? 50
    if (pa !== pb) return pa - pb
    return a.label.localeCompare(b.label)
  })
}

export function estimateCreditsPerImageForModel(
  modelId: string | null | undefined,
  catalog?: readonly AiStudioFlowImageModelOption[],
): {
  creditsPerImage: number | null
  source: 'flowpilot_live' | 'unknown'
  pricingStatus: FlowModelPricingStatus
} {
  const key = normalizeModelKey(modelId || DEFAULT_AI_STUDIO_IMAGE_MODEL)
  if (catalog && catalog.length > 0) {
    const matched = catalog.find(
      (m) => normalizeModelKey(m.id) === key || normalizeModelKey(m.label) === key,
    )
    if (matched && matched.credits != null) {
      return {
        creditsPerImage: matched.credits,
        source: 'flowpilot_live',
        pricingStatus: matched.pricingStatus,
      }
    }
  }
  // Sem estimativas fixas: se a cotação real da conta não foi confirmada, retorna `null` (unknown)
  return {
    creditsPerImage: null,
    source: 'unknown',
    pricingStatus: 'unknown',
  }
}

export type StrictImageModelResolutionResult =
  | {
      ok: true
      model: FlowProviderModelOption
      quotedCredits: number | null
      pricingStatus: FlowModelPricingStatus
    }
  | {
      ok: false
      code:
        | 'FLOW_IMAGE_MODEL_UNAVAILABLE'
        | 'FREE_MODALITY_UNAVAILABLE'
        | 'FREE_MODALITY_BECAME_PAID'
        | 'PROVIDER_COST_NOT_IDENTIFIED'
      message: string
      requestedModel: string
      availableModels: string[]
      quotedCredits?: number | null
    }

/**
 * Resolução ESTRITA (fail-closed) do modelo de imagem solicitado contra os modelos reais
 * retornados pelo FlowPilot / Google Flow:
 * - NUNCA substitui automaticamente por outro modelo caso o selecionado esteja indisponível.
 * - NUNCA cai automaticamente de uma modalidade gratuita (`0 créd.`) para paga (`> 0 créd.`).
 * - Quando `requireConfirmedCost !== false`, bloqueia se o custo real não pôde ser verificado.
 */
export function resolveStrictRequestedImageModel(
  requestedModelRaw: string | null | undefined,
  availableFlowImageModels: readonly FlowProviderModelOption[],
  opts?: {
    requireConfirmedCost?: boolean
    expectedFreeOnly?: boolean
  },
): StrictImageModelResolutionResult {
  const requestedModel = String(requestedModelRaw ?? '').trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL
  const reqKey = normalizeModelKey(requestedModel)
  const validCandidates = availableFlowImageModels.filter(
    (m) => m.supportsImage !== false && Boolean(m.id?.trim()),
  )
  const availableNames = validCandidates.map((m) => m.id.trim())

  if (validCandidates.length === 0) {
    return {
      ok: false,
      code: opts?.expectedFreeOnly ? 'FREE_MODALITY_UNAVAILABLE' : 'FLOW_IMAGE_MODEL_UNAVAILABLE',
      requestedModel,
      availableModels: [],
      message: `O modelo selecionado "${requestedModel}" não pôde ser confirmado porque nenhum modelo de imagem está disponível na conta Google Flow conectada no momento. Nenhuma geração foi enviada e nenhum outro modelo foi usado automaticamente.`,
    }
  }

  const exactMatch = validCandidates.find(
    (m) => normalizeModelKey(m.id) === reqKey || normalizeModelKey(m.label) === reqKey,
  )
  if (!exactMatch) {
    return {
      ok: false,
      code: opts?.expectedFreeOnly ? 'FREE_MODALITY_UNAVAILABLE' : 'FLOW_IMAGE_MODEL_UNAVAILABLE',
      requestedModel,
      availableModels: availableNames,
      message: opts?.expectedFreeOnly
        ? `A modalidade gratuita "${requestedModel}" deixou de estar disponível nesta conta Google Flow. Modelos disponíveis: ${availableNames.join(', ')}. A fila foi pausada — o Atlas nunca faz fallback automático para outro modelo.`
        : `O modelo selecionado "${requestedModel}" não está disponível na sua conta Google Flow no momento. Modelos reais disponíveis via FlowPilot: ${availableNames.join(', ')}. Selecione um modelo disponível antes de gerar — o Atlas não substitui o modelo automaticamente.`,
    }
  }

  const quotedCredits = extractNumericModelCredits(exactMatch.credits)
  const pricingStatus = pricingStatusFromQuote(quotedCredits)

  if (opts?.requireConfirmedCost && quotedCredits == null) {
    return {
      ok: false,
      code: 'PROVIDER_COST_NOT_IDENTIFIED',
      requestedModel: exactMatch.id,
      availableModels: availableNames,
      quotedCredits: null,
      message: `O custo real em créditos do modelo "${exactMatch.id}" não pôde ser verificado no FlowPilot (custo desconhecido ≠ gratuito). Geração bloqueada até confirmação do custo ou autorização explícita.`,
    }
  }

  if (opts?.expectedFreeOnly && quotedCredits != null && quotedCredits > 0) {
    return {
      ok: false,
      code: 'FREE_MODALITY_BECAME_PAID',
      requestedModel: exactMatch.id,
      availableModels: availableNames,
      quotedCredits,
      message: `A modalidade "${exactMatch.id}" deixou de custar 0 créditos nesta conta (custo atual: ${quotedCredits} créditos/imagem). A fila foi pausada para impedir consumo de créditos sem autorização.`,
    }
  }

  return {
    ok: true,
    model: exactMatch,
    quotedCredits,
    pricingStatus,
  }
}
