/**
 * Contratos compartilhados (main / preload / renderer) da configuração permanente
 * de Bancos de Mídia Externos e Acervo Pessoal do Atlas Studio.
 *
 * Regras de segurança:
 * - Nenhum contrato público carrega API Keys em texto puro.
 * - `sanitizeStockSecretFromText` remove parâmetros `?key=...`, cabeçalhos Authorization
 *   e quaisquer segredos literais antes de logs, erros ou relatórios.
 */

import type { StockSourceId } from './stockAndResearch'

export type StockApiProviderId = 'pexels' | 'pixabay'

export type StockConnectionState =
  | 'valid'
  | 'invalid_key'
  | 'rate_limited'
  | 'service_unavailable'
  | 'network_error'
  | 'not_configured'
  | 'disabled'

export interface StockRateLimitInfo {
  /** Limite total informado pela API (ex.: X-Ratelimit-Limit). Null se o serviço não retornar cabeçalho. */
  limit: number | null
  /** Requisições restantes na janela atual (ex.: X-Ratelimit-Remaining). */
  remaining: number | null
  /** Instante ISO previsto de reset da janela (derivado de X-Ratelimit-Reset / Retry-After). */
  resetAtIso: string | null
  /** Nota factual de janela oficial ou cabeçalho observado (nunca inventada). */
  windowNote: string | null
}

export interface StockConnectionSample {
  id: string
  origin: StockSourceId
  mediaKind: 'video' | 'image'
  title: string
  author: string
  previewUrl: string
  url: string
  width: number
  height: number
  durationSec: number | null
  license: string
  attributionRequired: boolean
}

export interface StockConnectionTestResult {
  source: StockSourceId
  ok: boolean
  state: StockConnectionState
  statusCode: number | null
  message: string
  checkedAt: string
  rateLimit: StockRateLimitInfo | null
  samples: StockConnectionSample[]
}

export interface PersonalStockLibraryRecord {
  id: string
  name: string
  rootDir: string
  defaultAuthor: string
  defaultLicense: string
  addedAt: string
  /** Quantidade aproximada de arquivos suportados encontrados na última leitura (opcional). */
  itemCount?: number | null
  existsOnDisk?: boolean
}

export interface StockProviderPublicSummary {
  provider: StockApiProviderId
  name: string
  configured: boolean
  storageMode: 'encrypted' | 'absent'
  maskedHint: string | null
  fingerprint: string
  officialKeyUrl: string
  licenseSummary: string
  attributionPolicy: string
  cachePolicy: string | null
  lastTest: StockConnectionTestResult | null
}

export interface WikimediaCommonsPublicSummary {
  enabled: boolean
  requiresApiKey: false
  officialDocsUrl: string
  licenseSummary: string
  attributionPolicy: string
  lastTest: StockConnectionTestResult | null
}

export interface StockMediaSettingsSnapshot {
  encryptionAvailable: boolean
  encryptionBackendNote: string
  pexels: StockProviderPublicSummary
  pixabay: StockProviderPublicSummary
  wikimediaCommons: WikimediaCommonsPublicSummary
  personalLibraries: PersonalStockLibraryRecord[]
  updatedAt: string
}

export const STOCK_PROVIDER_OFFICIAL_META = {
  pexels: {
    name: 'Pexels',
    officialKeyUrl: 'https://www.pexels.com/api/',
    licenseSummary: 'Pexels License — uso pessoal e comercial gratuito; proibido revender cópia bruta ou sugerir endosso.',
    attributionPolicy: 'Atribuição ao criador e à Pexels fortemente recomendada pelos termos da API e registrada no ledger.',
    cachePolicy: 'Respeita cabeçalhos reais X-Ratelimit-Limit / X-Ratelimit-Remaining / X-Ratelimit-Reset.',
  },
  pixabay: {
    name: 'Pixabay',
    officialKeyUrl: 'https://pixabay.com/api/docs/',
    licenseSummary: 'Pixabay Content License — uso pessoal e comercial gratuito; respeitar direitos de imagem/marcas.',
    attributionPolicy: 'Atribuição opcional pela licença, mas autor/URL permanecem registrados no ledger para auditoria.',
    cachePolicy: 'Cache local obrigatório de 24 horas para consultas de pesquisa conforme termos da Pixabay API.',
  },
  wikimedia_commons: {
    name: 'Wikimedia Commons',
    officialDocsUrl: 'https://commons.wikimedia.org/wiki/Commons:API',
    licenseSummary: 'Apenas obras verificadas CC0, Domínio Público (PD) ou CC-BY (bloqueia CC-NC, ND e desconhecidas).',
    attributionPolicy: 'Atribuição obrigatória para CC-BY/CC-BY-SA registrada no ledger para o Release Studio.',
  },
} as const

export function validateStockApiKeyFormat(
  provider: StockApiProviderId,
  rawKey: string,
): { valid: boolean; reason?: string } {
  const clean = String(rawKey ?? '').trim()
  if (!clean) {
    return { valid: false, reason: `Informe uma API Key válida para ${STOCK_PROVIDER_OFFICIAL_META[provider].name}.` }
  }
  if (/\s/.test(clean)) {
    return { valid: false, reason: 'A API Key não pode conter espaços ou quebras de linha.' }
  }
  if (clean.length < 10) {
    return { valid: false, reason: 'A API Key informada parece incompleta.' }
  }
  if (clean.length > 256) {
    return { valid: false, reason: 'A API Key excede o comprimento máximo esperado.' }
  }
  return { valid: true }
}

export function maskStockApiKey(rawKey: string | null | undefined): string | null {
  const clean = String(rawKey ?? '').trim()
  if (!clean) return null
  if (clean.length <= 8) return '••••'
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`
}

/**
 * Remove segredos conhecidos, query strings `?key=...` (Pixabay) e cabeçalhos Authorization
 * de qualquer texto destinado a logs, diagnósticos, prompts ou respostas da UI/MCP.
 */
export function sanitizeStockSecretFromText(raw: string, explicitSecrets: string[] = []): string {
  let out = String(raw ?? '')
  for (const secret of explicitSecrets) {
    const clean = String(secret ?? '').trim()
    if (clean.length >= 6) {
      out = out.split(clean).join('[REDACTED]')
      const encoded = encodeURIComponent(clean)
      if (encoded !== clean) {
        out = out.split(encoded).join('[REDACTED]')
      }
    }
  }
  out = out.replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
  out = out.replace(/(authorization\s*[:=]\s*(?:bearer\s+)?)[^\s"',;]+/gi, '$1[REDACTED]')
  out = out.replace(/(pexels_api_key|pixabay_api_key)\s*[:=]\s*[^\s"',;]+/gi, '$1=[REDACTED]')
  return out
}
