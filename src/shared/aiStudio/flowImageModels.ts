import type { FlowProviderModelOption } from '../flowVideo'
import {
  canonicalizeFlowModelName,
  extractFlowModelNotice,
  isLowerPriorityModelName,
  isRetiringFlowModelName,
  matchFlowModelOption,
  type FlowModelPricingStatus,
} from './flowAccountCapabilities'

export const DEFAULT_AI_STUDIO_IMAGE_MODEL = 'Nano Banana 2.1'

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
  /** Resoluções informadas pelo provedor (vazio quando desconhecido). */
  resolutions?: string[]
  /** Máximo de saídas por job informadas pelo provedor. */
  maxVariants?: number
  /** Indica se é modalidade de baixa prioridade (Lower Priority). */
  isLowerPriority?: boolean
  /** Aviso opcional do Google (Legacy, Deprecated, Preview, etc.). */
  notice?: string | null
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
    id: 'Nano Banana 3',
    label: 'Nano Banana 3',
    description: 'Geração mais recente do Google Flow com máxima fidelidade facial, detalhes finos e consistência visual.',
    priorityOrder: 1,
    aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
  },
  {
    id: 'Nano Banana 2.1',
    label: 'Nano Banana 2.1',
    description: 'Nova geração ágil do Google Flow com equilíbrio entre fidelidade e velocidade.',
    priorityOrder: 3,
    aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
  },
  {
    id: 'Nano Banana 2 Lite',
    label: 'Nano Banana 2 Lite',
    description: 'Variante leve e rápida disponível na sua conta Google Flow.',
    priorityOrder: 4,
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
  const key = canonicalizeFlowModelName(idOrLabel)
  if (!key) return null
  return (
    KNOWN_FLOW_IMAGE_MODEL_META.find(
      (m) => canonicalizeFlowModelName(m.id) === key || canonicalizeFlowModelName(m.label) === key,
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
    const validLive = liveDiscoveredModels.filter((raw) => raw.supportsImage !== false)
    const activeLive = validLive.filter(
      (raw) => !isRetiringFlowModelName(raw.id) && !isRetiringFlowModelName(raw.label),
    )
    const listToBuild = activeLive.length > 0 ? activeLive : validLive
    for (const raw of listToBuild) {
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
        resolutions: Array.isArray(raw.resolutions) ? [...raw.resolutions] : [],
        maxVariants:
          typeof raw.maxImageVariants === 'number' && raw.maxImageVariants > 0
            ? raw.maxImageVariants
            : 4,
        isLowerPriority:
          isLowerPriorityModelName(raw.id) || isLowerPriorityModelName(raw.label),
        notice: extractFlowModelNotice(raw.label) ?? extractFlowModelNotice(raw.id),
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
        resolutions: [],
        maxVariants: 4,
        isLowerPriority: false,
        notice: null,
        availableInFlow: false,
        discoveredFromFlowPilot: false,
        description: primary.description,
      })
    }
  }

  // Preservar modelo já salvo na produção apenas se não casar (nem por nome canônico) com nenhum modelo da conta
  const sel = opts?.selectedModelId?.trim()
  if (sel && !matchFlowModelOption(sel, out)) {
    const known = findKnownMeta(sel)
    out.push({
      id: sel,
      label: sel,
      credits: null,
      estimatedCredits: null,
      creditsSource: 'unknown',
      pricingStatus: 'unknown',
      aspectRatios: known?.aspectRatios ?? ['16:9', '9:16', '1:1'],
      resolutions: [],
      maxVariants: 4,
      isLowerPriority: isLowerPriorityModelName(sel),
      notice: extractFlowModelNotice(sel),
      availableInFlow: false,
      discoveredFromFlowPilot: false,
      description: known?.description,
    })
  }

  return out.sort((a, b) => {
    if (a.availableInFlow !== b.availableInFlow) return a.availableInFlow ? -1 : 1
    const priorityOf = (id: string) => {
      const meta = findKnownMeta(id)
      if (meta) return meta.priorityOrder
      if (canonicalizeFlowModelName(id) === 'nano banana pro') return 2
      return 50
    }
    const pa = priorityOf(a.id)
    const pb = priorityOf(b.id)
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
  const requested = String(modelId || DEFAULT_AI_STUDIO_IMAGE_MODEL).trim()
  if (catalog && catalog.length > 0) {
    const matched = matchFlowModelOption(requested, catalog)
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
 * Resolução fiel do modelo de imagem selecionado contra os modelos reais retornados pelo Google Flow:
 * - Reconhece alterações de nomenclatura do Google (sufixos Legacy, Deprecated, Preview, datas) sem quebrar o seletor.
 * - NUNCA substitui automaticamente o modelo escolhido pelo usuário por outro modelo.
 * - Custo desconhecido no catálogo não bloqueia execução (apenas informa `pricingStatus: 'unknown'`);
 *   o próprio Google Flow valida os limites reais da conta.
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

  const matched = matchFlowModelOption(requestedModel, validCandidates)
  if (!matched) {
    return {
      ok: false,
      code: opts?.expectedFreeOnly ? 'FREE_MODALITY_UNAVAILABLE' : 'FLOW_IMAGE_MODEL_UNAVAILABLE',
      requestedModel,
      availableModels: availableNames,
      message: `O modelo selecionado "${requestedModel}" não está disponível na sua conta Google Flow no momento. Modelos reais disponíveis via FlowPilot: ${availableNames.join(', ')}. Selecione um modelo disponível antes de gerar — o Atlas não substitui o modelo automaticamente.`,
    }
  }

  const quotedCredits = extractNumericModelCredits(matched.credits)
  const pricingStatus = pricingStatusFromQuote(quotedCredits)

  if (opts?.requireConfirmedCost === true && quotedCredits == null) {
    return {
      ok: false,
      code: 'PROVIDER_COST_NOT_IDENTIFIED',
      requestedModel: matched.id,
      availableModels: availableNames,
      quotedCredits: null,
      message: `O custo real em créditos do modelo "${matched.id}" não pôde ser verificado no FlowPilot.`,
    }
  }

  if (opts?.expectedFreeOnly === true && quotedCredits != null && quotedCredits > 0) {
    return {
      ok: false,
      code: 'FREE_MODALITY_BECAME_PAID',
      requestedModel: matched.id,
      availableModels: availableNames,
      quotedCredits,
      message: `A modalidade "${matched.id}" está cobrando ${quotedCredits} créditos/imagem nesta conta.`,
    }
  }

  return {
    ok: true,
    model: matched,
    quotedCredits,
    pricingStatus,
  }
}
