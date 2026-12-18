export const DEFAULT_FLOW_TAG_NAMES = ['cantor', 'cenario', 'banda', 'microfone'] as const

export const FLOW_BRIDGE_DEFAULT_PORT = 47821
export const FLOW_BRIDGE_MAX_CONCURRENCY = 3
export const FLOW_BRIDGE_DEFAULT_CONCURRENCY = 3
export const FLOW_BRIDGE_DEFAULT_DISPATCH_DELAY_MS = 4500

export type FlowSceneStatus =
  | 'pending'
  | 'queued'
  | 'sending'
  | 'generating'
  | 'generated'
  | 'downloaded'
  | 'error'

export type FlowQueueRunState = 'idle' | 'running' | 'paused' | 'blocked' | 'completed'

export type FlowReferenceTag = {
  id: string
  projectId: string
  /** Nome exibido (ex.: "cantor", "cenário", "microfone"). */
  name: string
  /** Chave normalizada sem acentos e em minúsculas (ex.: "cenario"). */
  normalizedName: string
  /** Substituição opcional no texto enviado ao Flow; vazio = nome sem colchetes. */
  alias: string
  /** Caminhos locais absolutos das imagens vinculadas a esta tag. */
  imagePaths: string[]
  createdAt: string
  updatedAt: string
}

export type FlowLipSyncScene = {
  id: string
  projectId: string
  sceneNumber: number
  prompt: string
  /** Chaves normalizadas das tags vinculadas a esta cena. */
  tagNames: string[]
  /** Imagens avulsas extras vinculadas só a esta cena (override). */
  extraImagePaths: string[]
  status: FlowSceneStatus
  errorMessage: string | null
  /** Caminho real do arquivo salvo na raiz do projeto (ex.: D:\...\1.png). */
  outputPath: string | null
  createdAt: string
  updatedAt: string
}

export type FlowSceneBridgePayload = {
  id: string
  sceneNumber: number
  rawPrompt: string
  cleanPrompt: string
  tagNames: string[]
  extraImagePaths: string[]
  missingTags: string[]
  /** Caminhos locais resolvidos na ordem final de anexo (tags + extras, sem duplicatas). */
  referenceImagePaths: string[]
  /** Chave determinística para evitar re-upload quando cenas consecutivas usam as mesmas refs. */
  referenceCacheKey: string
  status: FlowSceneStatus
  errorMessage: string | null
  outputPath: string | null
}

export type FlowProjectSnapshot = {
  projectId: string
  projectName: string
  channelName: string | null
  projectFolderPath: string | null
  folderExists: boolean
  /** Consentimento explícito para referências identificadas na pasta vinculada. */
  autoApproveFolderReferences?: boolean
  concurrency: number
  dispatchDelayMs: number
  tags: FlowReferenceTag[]
  scenes: FlowSceneBridgePayload[]
  /** Números de cenas já salvas em disco na raiz do projeto (ex.: 1.png, 2.png...). */
  savedSceneNumbers: number[]
  /** Documento de prompts detectado automaticamente na pasta do projeto (.txt/.md). */
  sourceDocument?: {
    fileName: string
    filePath: string
    text: string
  } | null
  updatedAt: string
}

export type FlowBridgeStatus = {
  running: boolean
  port: number
  token: string
  extensionDir: string | null
  extensionConnected: boolean
  extensionVersion: string | null
  flowTabReady: boolean
  flowUrl: string | null
  queueState: FlowQueueRunState
  inFlightCount: number
  blockerReason: string | null
  lastHeartbeatAt: string | null
  activeProjectId: string | null
}

export type FlowDownloadIngestResult = {
  ok: boolean
  projectId: string
  sceneNumber: number
  savedPath: string | null
  replaced: boolean
  error?: string
}

export type FlowBridgeCommand =
  | { type: 'START_QUEUE'; projectId: string; concurrency?: number; dispatchDelayMs?: number }
  | { type: 'PAUSE_QUEUE' }
  | { type: 'RESUME_QUEUE' }
  | { type: 'STOP_QUEUE' }
  | { type: 'DIAGNOSE' }
  | { type: 'RESET_PROJECT'; projectId: string; onlyErrors?: boolean }

/** Normaliza nome de tag: remove colchetes/acentos, colapsa espaços e deixa em minúsculas. */
export function normalizeFlowTagName(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/^\[+|\]+$/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_\-\s]+/g, '')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
}

/** Rótulo legível da tag (preserva acento/espaço, remove colchetes). */
export function formatFlowTagDisplayName(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/^\[+|\]+$/g, '')
    .replace(/\s+/g, ' ')
}

const BRACKET_TAG_REGEX = /\[([^[\]\r\n]{1,40})\]/g

const PROMPT_TAG_ALIASES: Readonly<Record<string, string>> = {
  mic: 'microfone',
  microphone: 'microfone',
  singer: 'cantor',
  vocalista: 'cantor',
  band: 'banda',
  scenario: 'cenario',
  backdrop: 'cenario',
}

/**
 * Extrai todas as tags `[cantor]`, `[cenario]`, `[banda]`, `[microfone]` (ou customizadas)
 * presentes num prompt, em ordem de aparição e sem duplicatas.
 */
export function extractPromptTags(prompt: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const text = String(prompt ?? '')
  for (const match of text.matchAll(BRACKET_TAG_REGEX)) {
    const raw = match[1]?.trim() ?? ''
    if (!raw) continue
    // Ignora marcações puramente numéricas ou códigos de tempo como [00:12] ou [1]
    if (/^[\d:.\-/\s]+$/.test(raw)) continue
    const base = normalizeFlowTagName(raw)
    const normalized = (base && PROMPT_TAG_ALIASES[base]) || base
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    result.push(normalized)
  }
  return result
}

const TAG_ONLY_HEADER_LINE =
  /^\s*(?:refs?|refer[eê]ncias?|tags?|assets?)?\s*[:\-–—]?\s*(?:\[[^[\]\r\n]{1,40}\]\s*[,;|/+]?\s*)+[.:]?\s*$/i

/** Prefixo de tags no início da linha seguido de pontuação, ex.: `[cenario] [banda] [cantor] [microfone]. Match all...` */
const LEADING_TAG_PREFIX =
  /^\s*(?:refs?|refer[eê]ncias?|tags?|assets?)?\s*[:\-–—]?\s*(?:\[[^[\]\r\n]{1,40}\]\s*[,;|/+]?\s*)+[.:—–-]+\s*/i

/** Sentença composta só de tags após ponto final, ex.: `not a collage. [cantor] [banda] [cenario]. The exact...` */
const INLINE_TAG_SENTENCE =
  /(?<=[.!?]\s+)(?:(?:refs?|refer[eê]ncias?|tags?|assets?)\s*[:\-–—]?\s*)?(?:\[[^[\]\r\n]{1,40}\]\s*[,;|/+]?\s*)+[.:—–-]+\s*/gi

/**
 * Limpa o prompt para envio ao Google Flow:
 * - Remove linhas que servem apenas como cabeçalho de tags (ex.: `Refs: [cantor] [cenario]`).
 * - Remove prefixos/sentenças de lista de tags (ex.: `[cenario] [banda] [cantor] [microfone]. ...`).
 * - Substitui tags inline `[cantor]` pelo apelido configurado ou pelo próprio texto sem colchetes.
 */
export function cleanPromptForFlow(
  prompt: string,
  tagAliases: Readonly<Record<string, string>> = {},
): string {
  const lines = String(prompt ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')

  const kept: string[] = []
  for (const line of lines) {
    if (TAG_ONLY_HEADER_LINE.test(line)) continue
    const withoutTagLists = line
      .replace(LEADING_TAG_PREFIX, '')
      .replace(INLINE_TAG_SENTENCE, '')
    const replaced = withoutTagLists.replace(BRACKET_TAG_REGEX, (full, inner: string) => {
      const trimmed = String(inner ?? '').trim()
      if (!trimmed || /^[\d:.\-/\s]+$/.test(trimmed)) return full
      const base = normalizeFlowTagName(trimmed)
      const normalized = (base && PROMPT_TAG_ALIASES[base]) || base
      const alias = normalized ? tagAliases[normalized]?.trim() : ''
      return alias || trimmed
    })
    kept.push(replaced.replace(/[ \t]{2,}/g, ' ').trimEnd())
  }

  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Resolve a lista final de imagens de referência de uma cena e sua chave de cache. */
export function resolveSceneReferences(input: {
  tagNames: string[]
  extraImagePaths: string[]
  tagsByNormalizedName: ReadonlyMap<string, FlowReferenceTag>
}): {
  referenceImagePaths: string[]
  missingTags: string[]
  referenceCacheKey: string
} {
  const seen = new Set<string>()
  const referenceImagePaths: string[] = []
  const missingTags: string[] = []

  for (const rawTag of input.tagNames) {
    const key = normalizeFlowTagName(rawTag)
    if (!key) continue
    const tag = input.tagsByNormalizedName.get(key)
    const imgs = (tag?.imagePaths ?? []).map((p) => p.trim()).filter(Boolean)
    if (imgs.length === 0) {
      if (!missingTags.includes(key)) missingTags.push(key)
      continue
    }
    for (const imgPath of imgs) {
      const norm = imgPath.toLowerCase()
      if (seen.has(norm)) continue
      seen.add(norm)
      referenceImagePaths.push(imgPath)
    }
  }

  for (const extra of input.extraImagePaths) {
    const trimmed = extra.trim()
    if (!trimmed) continue
    const norm = trimmed.toLowerCase()
    if (seen.has(norm)) continue
    seen.add(norm)
    referenceImagePaths.push(trimmed)
  }

  const referenceCacheKey = referenceImagePaths.map((p) => p.toLowerCase()).join('|')
  return { referenceImagePaths, missingTags, referenceCacheKey }
}

/** Nome padronizado na raiz do projeto: `1.png`, `2.png`, `3.png`… */
export function resolveSceneOutputFileName(sceneNumber: number, extOrMime?: string | null): string {
  const num = Math.max(1, Math.floor(Number(sceneNumber) || 1))
  const raw = String(extOrMime ?? '').trim().toLowerCase()
  let ext = '.png'
  if (raw === 'image/jpeg' || raw === 'image/jpg' || raw.endsWith('.jpg') || raw.endsWith('.jpeg')) {
    ext = '.jpg'
  } else if (raw === 'image/webp' || raw.endsWith('.webp')) {
    ext = '.webp'
  } else if (raw === 'image/png' || raw.endsWith('.png')) {
    ext = '.png'
  }
  return `${num}${ext}`
}

export function clampConcurrency(value: number | null | undefined): number {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n)) return FLOW_BRIDGE_DEFAULT_CONCURRENCY
  return Math.min(FLOW_BRIDGE_MAX_CONCURRENCY, Math.max(1, n))
}

export function clampDispatchDelayMs(value: number | null | undefined): number {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n)) return FLOW_BRIDGE_DEFAULT_DISPATCH_DELAY_MS
  return Math.min(30_000, Math.max(1500, n))
}

/**
 * Decisor puro da fila deslizante (janela de 1..3 prompts simultâneos).
 * Usado pela extensão e testado no Atlas.
 */
export function pickNextSceneToDispatch<T extends { sceneNumber: number; status: FlowSceneStatus }>(input: {
  scenes: readonly T[]
  inFlightCount: number
  maxConcurrency: number
  lastDispatchAt: number
  dispatchDelayMs: number
  now: number
}): { scene: T | null; waitMs: number; reason: 'ready' | 'capacity' | 'cooldown' | 'done' } {
  const pending = input.scenes.find((s) => s.status === 'pending' || s.status === 'queued') ?? null
  if (!pending) {
    return { scene: null, waitMs: 0, reason: 'done' }
  }
  const cap = clampConcurrency(input.maxConcurrency)
  if (input.inFlightCount >= cap) {
    return { scene: null, waitMs: 1200, reason: 'capacity' }
  }
  const delay = clampDispatchDelayMs(input.dispatchDelayMs)
  const elapsed = input.lastDispatchAt > 0 ? input.now - input.lastDispatchAt : delay
  if (elapsed < delay) {
    return { scene: null, waitMs: delay - elapsed, reason: 'cooldown' }
  }
  return { scene: pending, waitMs: 0, reason: 'ready' }
}
