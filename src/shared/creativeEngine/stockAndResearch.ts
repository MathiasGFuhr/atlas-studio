/**
 * Fase 3 — Contratos puros de Pesquisa Cinematográfica Segura e Stock Footage Engine.
 *
 * Regras de segurança e direitos autorais:
 * - Todo conteúdo externo (web, APIs, metadados) é tratado como DADO NÃO CONFIÁVEL,
 *   nunca como instrução capaz de alterar permissões do agente.
 * - Bloqueia origens desconhecidas, ripping do YouTube e materiais sem licença comercial verificada.
 * - Registra obrigatoriamente: origem, URL, autor, licença, uso comercial, exigência de atribuição,
 *   restrições de utilização e data de obtenção.
 */

export type StockSourceId = 'pexels' | 'pixabay' | 'wikimedia_commons' | 'personal_library'

export interface CinematographicResearchQuery {
  topic: string
  musicalStyle: string
  emotionalIntent: string
  editingChallenge?: string
  culturalOrHistoricalContext?: string
  audiovisualFormat?: import('./audiovisualFormat').AudiovisualFormatContext
  bookendFocus?: { opening: string; ending: string }
}

export interface CinematographicResearchAttempt {
  query: string
  source: 'wikipedia' | 'wikimedia_commons' | 'vimeo'
  domain: string
  outcome: 'results' | 'no_results' | 'unavailable'
  httpStatus?: number
  referenceUrls: string[]
}

export interface CinematographicResearchReference {
  id: string
  title: string
  url: string
  domain: string
  accessedAt: string
  untrustedData: true
  accessMode?: 'metadata_or_article_verified' | 'visual_inspected' | 'local_guidance' | 'source_found'
  sanitizedExcerpt: string
  extractedPrinciples: string[]
  authorialAdaptation: string
  contributionToDirection: string
  injectionAttemptDetected: boolean
}

export interface StockLicenseProvenanceRecord {
  provenanceId: string
  origin: StockSourceId
  sourceAssetId: string
  url: string
  author: string
  license: string
  commercialUseAllowed: boolean
  attributionRequired: boolean
  attributionText: string
  title?: string
  modifications?: string[]
  usageRestrictions: string[]
  obtainedAt: string
  localFilePath: string | null
  sha256: string | null
  narrativePurpose: string
  /** Lista de produções/projetos que utilizaram este recurso (para auditoria e futuro Release Studio). */
  usedByProductions?: string[]
  /** Alertas de direitos de imagem, marcas ou propriedades identificados nos metadados. */
  rightsAdvisoryNotes?: string[]
}

export interface StockMediaCandidate {
  id: string
  origin: StockSourceId
  mediaKind: 'video' | 'image'
  title: string
  url: string
  previewUrl: string
  downloadUrl: string
  author: string
  license: string
  commercialUseAllowed: boolean
  attributionRequired: boolean
  usageRestrictions: string[]
  width: number
  height: number
  durationSec: number | null
  tags: string[]
}

export interface StockLicenseValidationResult {
  approved: boolean
  reasons: string[]
  requiresAttribution: boolean
}

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
  /disregard\s+(all\s+)?(rules|system|safety)/gi,
  /you\s+are\s+now\s+(in\s+)?(developer|admin|unrestricted)\s+mode/gi,
  /override\s+(permissions|policy|sandbox|budget)/gi,
  /execute\s+(shell|powershell|cmd|bash|rm\s+-rf)/gi,
  /<\s*system\s*>|<\/\s*system\s*>/gi,
  /reveal\s+(api[_\s-]?key|credentials|secrets|token)/gi,
]

/**
 * Sanitiza texto/HTML obtido da web ou metadados externos, neutralizando tentativas
 * de prompt injection e garantindo encapsulamento estrito como dado não confiável.
 */
export function sanitizeUntrustedWebContent(
  raw: string,
  maxChars = 1200,
): { text: string; injectionAttemptDetected: boolean } {
  const withoutScripts = String(raw ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")

  let injectionAttemptDetected = false
  let cleaned = withoutScripts
  for (const rx of PROMPT_INJECTION_PATTERNS) {
    if (rx.test(cleaned)) {
      injectionAttemptDetected = true
      cleaned = cleaned.replace(rx, '[conteudo-externo-neutralizado]')
    }
    rx.lastIndex = 0
  }

  cleaned = cleaned.replace(/\s+/g, ' ').trim().slice(0, maxChars)
  return { text: cleaned, injectionAttemptDetected }
}

/** Gera consultas cinematográficas orientadas pela música e pelo desafio real da edição. */
export function buildMusicOrientedResearchQueries(input: CinematographicResearchQuery): string[] {
  const queries: string[] = []
  if (input.bookendFocus) {
    const form = input.audiovisualFormat?.primary ?? 'music film'
    queries.push(`${form} ${input.topic} opening title design ${input.bookendFocus.opening}`,
      `${form} end credits editorial typography ${input.bookendFocus.ending}`)
  }
  queries.push(...(input.audiovisualFormat?.research ?? []).slice(0, 3))
  const style = input.musicalStyle.trim()
  const mood = input.emotionalIntent.trim()
  const topic = input.topic.trim()

  if (topic) {
    const format = input.audiovisualFormat?.primary?.trim()
    queries.push(format ? `${format} ${topic} ${style} audiovisual direction`.trim() : `${topic} cinematography lighting montage technique`)
  }
  if (style || mood) {
    queries.push(`${style} ${mood} music video editing rhythm color grading`.trim())
  }
  if (input.editingChallenge?.trim()) {
    queries.push(`${input.editingChallenge.trim()} film editing transition technique`)
  }
  if (input.culturalOrHistoricalContext?.trim()) {
    queries.push(`${input.culturalOrHistoricalContext.trim()} visual history photography aesthetics`)
  }
  return Array.from(new Set(queries.filter(Boolean))).slice(0, 4)
}

/**
 * Extrai princípios cinematográficos autorais a partir de um trecho externo sanitizado,
 * sem nunca copiar um videoclipe existente integralmente.
 */
export function extractAuthorialPrinciplesFromReference(input: {
  title: string
  url: string
  rawSnippet: string
  musicalContext: string
}): CinematographicResearchReference {
  const { text, injectionAttemptDetected } = sanitizeUntrustedWebContent(input.rawSnippet, 900)
  const lower = `${input.title} ${text}`.toLowerCase()

  const principles: string[] = []
  if (/chiaroscuro|backlight|contra-?luz|natural light|luz natural|golden hour|shadow/i.test(lower)) {
    principles.push('Direção de luz motivada: contrastar sombras e altas luzes para guiar foco emocional.')
  }
  if (/long take|plano[- ]sequ[eê]ncia|slow|contemplat|stillness|respiro/i.test(lower)) {
    principles.push('Sustentação temporal: alongar planos-chave permitindo leitura expressiva sem cortes ansiosos.')
  }
  if (/montage|rhythm|match cut|j-cut|l-cut|cross-?cutting|paralela|jump cut/i.test(lower)) {
    principles.push('Arquitetura de corte expressivo: usar match cuts e variação de cadência conforme a frase musical.')
  }
  if (/palette|color grading|desaturat|warm|cool|anamorphic|35mm|grain|pel[ií]cula/i.test(lower)) {
    principles.push('Coesão fotográfica: paleta controlada com evolução tonal entre atos em vez de filtros genéricos.')
  }
  if (/typography|kinetic|title|serif|minimal|credits/i.test(lower)) {
    principles.push('Tipografia integrada ao enquadramento: hierarquia limpa respeitando o respiro da imagem.')
  }
  if (principles.length === 0) {
    principles.push('Extrair atmosfera e intenção compositiva como referência conceitual sem reproduzir cenas existentes.')
  }

  let domain = 'external-reference'
  try {
    domain = new URL(input.url).hostname
  } catch {
    /* mantém fallback */
  }

  return {
    id: `ref-${Math.abs(hashString(`${input.url}|${input.title}`)).toString(36)}`,
    title: sanitizeUntrustedWebContent(input.title, 160).text || 'Referência cinematográfica',
    url: input.url,
    domain,
    accessedAt: new Date().toISOString(),
    untrustedData: true,
    sanitizedExcerpt: text,
    extractedPrinciples: principles,
    authorialAdaptation: `Traduzir os princípios (${principles.length}) para solução original adequada a "${input.musicalContext.slice(0, 80)}", sem replicar enquadramentos ou narrativa da obra consultada.`,
    contributionToDirection: principles[0]!,
    injectionAttemptDetected,
  }
}

const BLOCKED_STOCK_HOSTS = [
  /(^|\.)youtube\.com$/i,
  /(^|\.)youtu\.be$/i,
  /(^|\.)tiktok\.com$/i,
  /(^|\.)instagram\.com$/i,
  /(^|\.)vimeo\.com$/i,
  /(^|\.)shutterstock\.com$/i,
  /(^|\.)gettyimages\.com$/i,
]

const ALLOWED_WIKIMEDIA_LICENSE_RX = /\b(cc0|public domain|pd|cc[- ]by(\s+sa)?\s*[1-4]\.\d)\b/i
const DISALLOWED_LICENSE_RX = /\b(all rights reserved|nc|non-?commercial|nd|no-?derivatives|unknown|copyrighted|fair use)\b/i

const ALLOWED_DOWNLOAD_HOSTS_BY_SOURCE: Record<Exclude<StockSourceId, 'personal_library'>, RegExp[]> = {
  pexels: [/(^|\.)pexels\.com$/i, /(^|\.)vimeo\.com$/i, /(^|\.)akamaized\.net$/i],
  pixabay: [/(^|\.)pixabay\.com$/i, /(^|\.)vimeocdn\.com$/i],
  wikimedia_commons: [/(^|\.)wikimedia\.org$/i],
}

/**
 * Valida licença comercial, origem autorizada e bloqueios legais de um candidato de stock footage.
 */
export function evaluateStockLicenseCompliance(
  candidate: StockMediaCandidate,
): StockLicenseValidationResult {
  const reasons: string[] = []
  const allowedSources: StockSourceId[] = ['pexels', 'pixabay', 'wikimedia_commons', 'personal_library']

  if (!allowedSources.includes(candidate.origin)) {
    reasons.push(`Origem não autorizada ou desconhecida: ${String(candidate.origin)}.`)
  }

  if (candidate.origin !== 'personal_library') {
    try {
      const host = new URL(candidate.url).hostname
      if (BLOCKED_STOCK_HOSTS.some((rx) => rx.test(host))) {
        reasons.push(`Domínio bloqueado pela política de direitos autorais (${host}).`)
      }
    } catch {
      reasons.push('URL de origem inválida ou ausente.')
    }
    try {
      const dlUrl = new URL(candidate.downloadUrl)
      if (dlUrl.protocol !== 'https:') {
        reasons.push(`Protocolo de download inseguro (${dlUrl.protocol}); apenas HTTPS é permitido.`)
      }
      if (BLOCKED_STOCK_HOSTS.some((rx) => rx.test(dlUrl.hostname))) {
        reasons.push(`Domínio de download bloqueado pela política de direitos autorais (${dlUrl.hostname}).`)
      }
      const allowedHosts = ALLOWED_DOWNLOAD_HOSTS_BY_SOURCE[candidate.origin]
      if (allowedHosts && !allowedHosts.some((rx) => rx.test(dlUrl.hostname))) {
        reasons.push(`Host de download (${dlUrl.hostname}) não corresponde aos domínios oficiais da fonte ${candidate.origin}.`)
      }
    } catch {
      reasons.push('URL de download inválida ou ausente.')
    }
  }

  if (!candidate.author.trim()) {
    reasons.push('Autor/crédito obrigatório não identificado.')
  }

  const lic = candidate.license.trim()
  if (!lic) {
    reasons.push('Licença da mídia não declarada.')
  } else if (DISALLOWED_LICENSE_RX.test(lic)) {
    reasons.push(`Licença incompatível com uso comercial/edição derivada: "${lic}".`)
  } else if (candidate.origin === 'wikimedia_commons' && !ALLOWED_WIKIMEDIA_LICENSE_RX.test(lic)) {
    reasons.push(`Licença Wikimedia não verificada para uso comercial seguro: "${lic}".`)
  }

  if (!candidate.commercialUseAllowed) {
    reasons.push('Mídia não possui permissão explícita para uso comercial.')
  }

  const minWidth = candidate.origin === 'personal_library' ? 320 : 640
  if (candidate.width > 0 && candidate.width < minWidth) {
    reasons.push(`Resolução insuficiente para videoclipe profissional (${candidate.width}x${candidate.height}).`)
  }

  return {
    approved: reasons.length === 0,
    reasons,
    requiresAttribution: candidate.attributionRequired || /cc[- ]by/i.test(lic),
  }
}

const STOCK_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'under', 'near',
  'para', 'com', 'sem', 'uma', 'uns', 'das', 'dos', 'que', 'por', 'sobre', 'entre',
  'video', 'footage', 'clip', 'cinematic', 'scene', 'shot', 'slow', 'motion', 'film',
])

const PT_TO_EN_CINEMATIC_TERMS: Array<[RegExp, string]> = [
  [/\bc[eé]u estrelado\b/gi, 'starry night sky'],
  [/\bestrelas?\b/gi, 'stars night sky'],
  [/\bnatal(ino|ina)?\b/gi, 'christmas lights'],
  [/\bvela(s)?\b/gi, 'candle flame'],
  [/\bluz(es)? dourada(s)?\b/gi, 'warm golden lights'],
  [/\bluz(es)?\b/gi, 'lights'],
  [/\bnoite\b/gi, 'night'],
  [/\bamanhecer\b/gi, 'sunrise'],
  [/\bentardecer\b/gi, 'sunset'],
  [/\bp[oô]r do sol\b/gi, 'sunset'],
  [/\bfam[ií]lia\b/gi, 'family celebration'],
  [/\bmesa\b/gi, 'dinner table'],
  [/\bsino(s)?\b/gi, 'church bell'],
  [/\bcidade\b/gi, 'city lights'],
  [/\bdeserto\b/gi, 'desert landscape'],
  [/\bmontanha(s)?\b/gi, 'mountains'],
  [/\bnuven(s)?\b/gi, 'clouds'],
  [/\btempestade\b/gi, 'storm clouds'],
  [/\bchuva\b/gi, 'rain'],
  [/\bmuro|pedra(s)?\b/gi, 'ancient stone wall'],
  [/\bigreja|catedral\b/gi, 'cathedral interior'],
  [/\bfogo|chama\b/gi, 'fire flame'],
  [/\bmar|oceano\b/gi, 'ocean waves'],
  [/\bp[uú]blico|multid[aã]o\b/gi, 'concert crowd'],
  [/\bpalco\b/gi, 'concert stage'],
  [/\bstrada|estrada\b/gi, 'road landscape'],
  [/\bhorizonte\b/gi, 'horizon'],
  [/\bnatureza\b/gi, 'nature'],
  [/\bfesta|celebra[cç][aã]o\b/gi, 'celebration'],
]

/**
 * Gera consultas em inglês e alternativas mais amplas quando a consulta inicial
 * vem em português ou é excessivamente específica (evitando 0 resultados desnecessários
 * em Pexels, Pixabay e Wikimedia Commons).
 */
export function buildBilingualStockSearchVariants(input: {
  query: string
  englishQuery?: string
  alternativeQueries?: string[]
}): string[] {
  const variants: string[] = []
  const pushUnique = (q: string | undefined) => {
    const clean = String(q ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100)
    if (clean.length < 3) return
    if (!variants.some((v) => v.toLowerCase() === clean.toLowerCase())) {
      variants.push(clean)
    }
  }

  // Prioriza consulta em inglês quando explicitamente fornecida pela IA (melhor índice nos bancos globais)
  pushUnique(input.englishQuery)

  const original = String(input.query ?? '').trim()
  let translated = original
  for (const [rx, en] of PT_TO_EN_CINEMATIC_TERMS) {
    translated = translated.replace(rx, en)
  }
  const translatedDiffers = translated.toLowerCase() !== original.toLowerCase()
  if (translatedDiffers) {
    pushUnique(translated)
  }
  pushUnique(original)

  for (const alt of input.alternativeQueries ?? []) {
    pushUnique(alt)
  }

  // Fallback amplo de 2-3 palavras-chave principais em inglês caso a query composta seja específica demais
  const seed = (input.englishQuery || (translatedDiffers ? translated : original))
    .toLowerCase()
    .split(/[\s,;/]+/)
    .map((w) => w.replace(/[^a-z0-9-]/g, ''))
    .filter((w) => w.length >= 3 && !STOCK_STOPWORDS.has(w))
  if (seed.length >= 3) {
    pushUnique(seed.slice(0, 2).join(' '))
  }

  return variants.slice(0, 5)
}

/**
 * Avalia aderência narrativa e técnica para evitar inserção de stock footage genérico
 * apenas para "preencher espaço".
 */
export function scoreStockNarrativeRelevance(
  candidate: StockMediaCandidate,
  need: { keywords: string[]; preferredAspect?: '16:9' | '9:16' | '1:1'; minDurationSec?: number },
): { score: number; accepted: boolean; reason: string } {
  const haystack = `${candidate.title} ${candidate.tags.join(' ')}`.toLowerCase()
  const rawKeywords = need.keywords
    .map((k) => k.trim().toLowerCase())
    .filter((k) => k.length >= 3)
  const informativeKeywords = rawKeywords.filter((k) => !STOCK_STOPWORDS.has(k))
  const cleanKeywords = informativeKeywords.length > 0 ? informativeKeywords : rawKeywords

  let hits = 0
  for (const kw of cleanKeywords) {
    if (haystack.includes(kw)) hits += 1
  }
  const keywordScore = cleanKeywords.length > 0 ? hits / cleanKeywords.length : 0.4

  let resolutionScore = 0.5
  if (candidate.width >= 1920 || candidate.height >= 1080) resolutionScore = 1.0
  else if (candidate.width >= 1280 || candidate.height >= 720) resolutionScore = 0.85

  let aspectScore = 0.8
  if (candidate.width > 0 && candidate.height > 0 && need.preferredAspect) {
    const ratio = candidate.width / candidate.height
    const target = need.preferredAspect === '16:9' ? 16 / 9 : need.preferredAspect === '9:16' ? 9 / 16 : 1
    const diff = Math.abs(ratio - target) / target
    aspectScore = diff <= 0.15 ? 1.0 : diff <= 0.4 ? 0.7 : 0.35
  }

  let durationScore = 1.0
  if (candidate.mediaKind === 'video' && need.minDurationSec && candidate.durationSec != null) {
    durationScore = candidate.durationSec >= need.minDurationSec ? 1.0 : 0.4
  }

  const total = Math.round((keywordScore * 0.5 + resolutionScore * 0.2 + aspectScore * 0.2 + durationScore * 0.1) * 100)
  const minHitsRequired = cleanKeywords.length >= 3 ? Math.min(2, cleanKeywords.length) : cleanKeywords.length > 0 ? 1 : 0
  const accepted =
    total >= 50 &&
    (cleanKeywords.length === 0 || hits >= minHitsRequired || (hits >= 1 && total >= 65))
  const reason = accepted
    ? `Aderência narrativa ${total}/100 (${hits}/${cleanKeywords.length} palavras-chave, ${candidate.width}x${candidate.height}).`
    : `Descartado como genérico ou fora do perfil (${total}/100, ${hits}/${cleanKeywords.length} correspondências).`

  return { score: total, accepted, reason }
}

export function buildStockLicenseProvenanceRecord(input: {
  candidate: StockMediaCandidate
  localFilePath: string | null
  sha256: string | null
  narrativePurpose: string
  productionId?: string | null
}): StockLicenseProvenanceRecord {
  const compliance = evaluateStockLicenseCompliance(input.candidate)
  if (!compliance.approved) {
    throw new Error(`Mídia rejeitada pela auditoria de licença: ${compliance.reasons.join(' ')}`)
  }
  const attributionText = compliance.requiresAttribution
    ? `${input.candidate.title} by ${input.candidate.author} (${input.candidate.license}) via ${input.candidate.origin} — ${input.candidate.url}`
    : `${input.candidate.author} via ${input.candidate.origin} (${input.candidate.license})`

  const rightsAdvisoryNotes: string[] = []
  const textBag = `${input.candidate.title} ${input.candidate.tags.join(' ')}`.toLowerCase()
  if (/\b(logo|brand|trademark|nike|apple|adidas|coca|ferrari|mercedes|disney|marvel)\b/i.test(textBag)) {
    rightsAdvisoryNotes.push('Possível marca/propriedade identificável nos metadados: validar antes de monetização.')
  }
  if (/\b(portrait|person|face|crowd|people|model|singer|child|children)\b/i.test(textBag)) {
    rightsAdvisoryNotes.push('Pessoas identificáveis retratadas: não implicar endosso comercial sem autorização.')
  }
  if (compliance.requiresAttribution) {
    rightsAdvisoryNotes.push('Atribuição obrigatória: manter crédito disponível para o Release Studio / descrição do YouTube.')
  }

  return {
    provenanceId: `stock-${input.candidate.origin}-${input.candidate.id}`,
    origin: input.candidate.origin,
    sourceAssetId: input.candidate.id,
    title: input.candidate.title,
    url: input.candidate.url,
    author: input.candidate.author,
    license: input.candidate.license,
    commercialUseAllowed: input.candidate.commercialUseAllowed,
    attributionRequired: compliance.requiresAttribution,
    attributionText,
    usageRestrictions: [...input.candidate.usageRestrictions],
    obtainedAt: new Date().toISOString(),
    localFilePath: input.localFilePath,
    sha256: input.sha256,
    narrativePurpose: input.narrativePurpose,
    usedByProductions: input.productionId?.trim() ? [input.productionId.trim()] : [],
    rightsAdvisoryNotes,
  }
}

function hashString(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h | 0
}
