import { existsSync, mkdirSync, promises as fsPromises, readdirSync, rmSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  AI_STUDIO_PROVIDER_CAPABILITIES,
  formatAiStudioDirectorProviderLabel,
  type AiStudioDirectorProvider,
  type AiStudioDirectorStageId,
  type AiStudioMultimodalTransport,
  type AiStudioProviderLiveSummary,
} from '../../../shared/aiStudio/productionDirectorConfig'
import type { AiTurnProgressEvent } from '../agents/aiTurnTracker'
import { AntigravityService } from '../antigravity/AntigravityService'
import { ClaudeService } from '../claude/ClaudeService'
import type { CodexService } from '../codex/CodexService'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { isFreeAtlasAiProvider } from '../../../shared/ai/providers'
import { getUserDataPath } from '../../paths'
import { logger } from '../logging/logger'

export interface AiStudioStructuredStepRequest {
  provider: AiStudioDirectorProvider
  stageId: AiStudioDirectorStageId
  model?: string | null
  effort?: string | null
  schemaFile: string
  schema: object
  prompt: string
  invalidMessage: string
  allowedProjectRoot?: string | null
  /** Raízes adicionais explicitamente autorizadas para anexar imagens oficiais (ex.: diretório do artista do canal). */
  allowedImageRoots?: string[]
  inspectSubdirs?: string[]
  imagePaths?: string[]
  requireScopedMcp?: boolean
  timeoutMs?: number
  printTimeout?: string
  requestKey?: string | null
  signal?: AbortSignal
  onStatus?: (event: AiTurnProgressEvent) => void
  validateResult?: (
    data: Record<string, unknown>,
  ) => { valid: true } | { valid: false; reason: string; recoverable?: boolean }
  trackLiveness?: boolean
  inactivityTimeoutMs?: number
  softStillRunningMs?: number
  heartbeatIntervalMs?: number
  maxWallClockMs?: number
  maxResumeAttempts?: number
  maxFreshRetries?: number
  retryBackoffMs?: number
  enforceTimeout?: boolean
}

export interface AiStudioStructuredStepProvenance {
  provider: AiStudioDirectorProvider
  requestedModel: string | null
  canonicalModel: string | null
  effort: string | null
  modality: string
  stageId: AiStudioDirectorStageId
  durationMs: number | null
  executedAt: string
  imagesAttachedCount?: number
  imagesAttachedFiles?: string[]
  multimodalTransportUsed?: AiStudioMultimodalTransport
}

export interface AiStudioStructuredStepOutcome {
  data: Record<string, unknown>
  provenance: AiStudioStructuredStepProvenance
}

export interface AiStudioStructuredStepRunner {
  runStructuredStep(opts: AiStudioStructuredStepRequest): Promise<AiStudioStructuredStepOutcome>
  getProvidersLiveSummary(): Promise<AiStudioProviderLiveSummary[]>
}

export interface SessionDirCleanupDeps {
  rmSyncImpl?: typeof rmSync
  rmAsyncImpl?: (target: string, opts: { recursive: boolean; force: boolean }) => Promise<void>
  delaysMs?: readonly number[]
}

export interface AiStudioStructuredAiRouterDeps {
  claudeService?: Pick<ClaudeService, 'getStatus' | 'healthCheck' | 'runAuthorizedPrompt'> | null
  codexService?: Pick<CodexService, 'getStatus' | 'healthCheck' | 'runChatPrompt'> | null
  antigravityService?: Pick<
    AntigravityService,
    'getStatus' | 'initialize' | 'runAiStudioStructuredStep'
  > | null
  aiModelsHub?: NeuralChatRuntimeDeps['aiModelsHub']
  sessionDirCleanupDeps?: SessionDirCleanupDeps
}

function resolveSafeScopedDirs(
  allowedProjectRoot?: string | null,
  inspectSubdirs?: string[],
): string[] {
  if (!inspectSubdirs || inspectSubdirs.length === 0) return []
  const rootRaw = allowedProjectRoot?.trim()
  if (!rootRaw) {
    throw new Error('allowedProjectRoot é obrigatório para inspecionar diretórios no AI Studio.')
  }
  const resolvedRoot = path.resolve(rootRaw)
  const homeResolved = path.resolve(os.homedir())
  if (resolvedRoot.toLowerCase() === homeResolved.toLowerCase()) {
    throw new Error('Diretório raiz do usuário não pode ser exposto como workspace do AI Studio.')
  }
  const out: string[] = []
  for (const candidate of inspectSubdirs) {
    const resolved = path.isAbsolute(candidate)
      ? path.resolve(candidate)
      : path.resolve(resolvedRoot, candidate)
    const rel = path.relative(resolvedRoot, resolved)
    if (
      rel === '..' ||
      rel.startsWith(`..${path.sep}`) ||
      rel.startsWith('../') ||
      path.isAbsolute(rel)
    ) {
      throw new Error(`Diretório fora do escopo do projeto bloqueado para o agente: ${candidate}`)
    }
    out.push(resolved)
  }
  return out
}

const SUPPORTED_MULTIMODAL_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

function isPathContainedInRoot(resolvedRoot: string, resolvedTarget: string): boolean {
  const rel = path.relative(resolvedRoot, resolvedTarget)
  return !(
    rel === '..' ||
    rel.startsWith(`..${path.sep}`) ||
    rel.startsWith('../') ||
    path.isAbsolute(rel)
  )
}

function resolveSafeScopedImages(
  allowedProjectRoot?: string | null,
  imagePaths?: string[],
  allowedImageRoots?: string[],
): string[] {
  if (!imagePaths || imagePaths.length === 0) return []
  const homeResolved = path.resolve(os.homedir()).toLowerCase()
  const roots: string[] = []
  for (const candidate of [allowedProjectRoot, ...(allowedImageRoots ?? [])]) {
    const clean = String(candidate ?? '').trim()
    if (!clean) continue
    const resolved = path.resolve(clean)
    if (resolved.toLowerCase() === homeResolved) {
      throw new Error('Diretório raiz do usuário não pode ser exposto como raiz de imagens no AI Studio.')
    }
    roots.push(resolved)
  }

  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of imagePaths) {
    const trimmed = String(raw ?? '').trim()
    if (!trimmed) continue
    const resolved = path.resolve(trimmed)
    const key = resolved.toLowerCase()
    if (seen.has(key)) continue
    if (!existsSync(resolved)) continue
    const ext = path.extname(resolved).toLowerCase()
    if (!SUPPORTED_MULTIMODAL_IMAGE_EXTS.has(ext)) {
      throw new Error(`Formato de imagem multimodal não suportado (${ext}): ${path.basename(resolved)}`)
    }
    if (roots.length > 0 && !roots.some((r) => isPathContainedInRoot(r, resolved))) {
      throw new Error(`Arquivo de imagem fora das raízes autorizadas bloqueado: ${trimmed}`)
    }
    seen.add(key)
    out.push(resolved)
  }
  return out
}

export function extractJsonObjectFromAiText(rawText: string): Record<string, unknown> | null {
  const trimmed = String(rawText ?? '').trim()
  if (!trimmed) return null

  // 1. JSON puro
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      /* tenta estratégias seguintes */
    }
  }

  // 2. Bloco markdown ```json ... ```
  const fencedMatches = [...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)]
  for (const match of fencedMatches) {
    const candidate = (match[1] ?? '').trim()
    if (!candidate.startsWith('{')) continue
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      /* continua */
    }
  }

  // 3. Primeiro objeto balanceado de chaves no texto
  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      /* falha final */
    }
  }

  return null
}

/**
 * Normaliza recursivamente qualquer JSON Schema para o contrato estrito do Codex (`--output-schema`):
 * - Todo objeto (`type: 'object'` ou com `properties`) exige `additionalProperties: false`.
 * - Toda chave em `properties` deve constar em `required` (chaves antes opcionais passam a aceitar `null`).
 */
export function normalizeJsonSchemaForCodexStrict(schema: unknown): Record<string, unknown> {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit)
    if (!node || typeof node !== 'object') return node
    const src = node as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(src)) {
      if (k === 'properties' || k === '$defs' || k === 'definitions') {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const mapped: Record<string, unknown> = {}
          for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
            mapped[pk] = visit(pv)
          }
          out[k] = mapped
        } else {
          out[k] = v
        }
      } else if (k === 'items' || k === 'anyOf' || k === 'oneOf' || k === 'allOf') {
        out[k] = visit(v)
      } else {
        out[k] = v
      }
    }
    const isObjectSchema =
      out.type === 'object' ||
      (Array.isArray(out.type) && out.type.includes('object')) ||
      (out.properties && typeof out.properties === 'object' && !Array.isArray(out.properties))
    if (isObjectSchema) {
      if (out.additionalProperties === undefined) {
        out.additionalProperties = false
      }
      if (out.properties && typeof out.properties === 'object' && !Array.isArray(out.properties)) {
        const propEntries = out.properties as Record<string, unknown>
        const propKeys = Object.keys(propEntries)
        const existingReq = new Set(
          Array.isArray(out.required) ? (out.required as unknown[]).map(String) : [],
        )
        for (const pk of propKeys) {
          if (!existingReq.has(pk)) {
            const propDef = propEntries[pk]
            if (propDef && typeof propDef === 'object' && !Array.isArray(propDef)) {
              const pObj = { ...(propDef as Record<string, unknown>) }
              if (typeof pObj.type === 'string' && pObj.type !== 'null') {
                pObj.type = [pObj.type, 'null']
              } else if (Array.isArray(pObj.type) && !pObj.type.includes('null')) {
                pObj.type = [...pObj.type, 'null']
              }
              propEntries[pk] = pObj
            }
          }
        }
        out.required = propKeys
      }
    }
    return out
  }
  return visit(schema) as Record<string, unknown>
}

function buildStrictJsonPrompt(prompt: string, schema: object, extraNote?: string): string {
  const compactSchema = JSON.stringify(schema)
  const parts = [
    prompt.trim(),
    '',
    'CONTRATO DE SAÍDA OBRIGATÓRIO:',
    '- Responda EXCLUSIVAMENTE com um único objeto JSON válido, sem texto introdutório, sem explicações fora do JSON e sem blocos markdown extras.',
  ]
  if (compactSchema.length <= 12_000) {
    parts.push(`- Siga estritamente este JSON Schema: ${compactSchema}`)
  } else {
    parts.push('- Siga estritamente todas as chaves obrigatórias especificadas nas instruções acima.')
  }
  if (extraNote) {
    parts.push(`- Correção obrigatória: ${extraNote}`)
  }
  return parts.join('\n')
}

const RETRYABLE_CLEANUP_CODES = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES'])
const DEFERRED_CLEANUP_DELAYS_MS = [250, 1_000, 3_000, 8_000] as const
const DEFAULT_CLAUDE_STRUCTURED_TIMEOUT_MS = 240_000
const HEAVY_CLAUDE_LONG_STAGE_MIN_TIMEOUT_MS = 10 * 60_000
const MAX_CLAUDE_STRUCTURED_TIMEOUT_MS = 15 * 60_000

function getErrnoCode(err: unknown): string {
  return err && typeof err === 'object' && 'code' in err
    ? String((err as NodeJS.ErrnoException).code ?? '')
    : ''
}

function createIsolatedSessionDir(prefix: string): string {
  const dir = path.join(
    getUserDataPath(),
    'ai-studio-router',
    `${prefix}-${randomUUID().slice(0, 8)}`,
  )
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * Agenda remoção assíncrona com backoff (timers `.unref()`) para diretórios temporários
 * ainda retidos transitoriamente no Windows (ex.: `EBUSY` logo após timeout/cancelamento de CLI).
 */
export function scheduleDeferredDirectoryCleanup(
  dirPath: string,
  deps?: Pick<SessionDirCleanupDeps, 'rmAsyncImpl' | 'delaysMs'>,
): void {
  const rmAsync = deps?.rmAsyncImpl ?? ((target, opts) => fsPromises.rm(target, opts))
  const delays = deps?.delaysMs ?? DEFERRED_CLEANUP_DELAYS_MS

  const runAttempt = (idx: number) => {
    const delayMs = delays[idx]
    if (delayMs === undefined) {
      logger.warn('ai_studio.structured_ai.session_dir_cleanup_deferred_exhausted', { dirPath })
      return
    }
    const timer = setTimeout(() => {
      void rmAsync(dirPath, { recursive: true, force: true }).catch((err) => {
        const code = getErrnoCode(err)
        if (code === 'ENOENT') return
        if (RETRYABLE_CLEANUP_CODES.has(code) && idx + 1 < delays.length) {
          runAttempt(idx + 1)
          return
        }
        logger.warn('ai_studio.structured_ai.session_dir_cleanup_failed', {
          dirPath,
          code: code || null,
          error: err instanceof Error ? err.message : String(err),
        })
      })
    }, delayMs)
    timer.unref?.()
  }

  runAttempt(0)
}

/**
 * Remove o diretório isolado de sessão sem jamais lançar exceção a partir de um bloco `finally`:
 * evita mascarar o erro real da etapa (ex.: timeout/cancelamento) ou descartar uma resposta válida
 * da IA caso o Windows mantenha um handle transitório (`EBUSY`/`EPERM`) sobre o `cwd` do processo.
 */
export function cleanupIsolatedSessionDir(
  dirPath: string,
  deps?: SessionDirCleanupDeps,
): boolean {
  const removeSync = deps?.rmSyncImpl ?? rmSync
  try {
    removeSync(dirPath, { recursive: true, force: true })
    return true
  } catch (err) {
    const code = getErrnoCode(err)
    if (code === 'ENOENT') return true
    logger.warn('ai_studio.structured_ai.session_dir_cleanup_busy', {
      dirPath,
      code: code || null,
      error: err instanceof Error ? err.message : String(err),
    })
    if (RETRYABLE_CLEANUP_CODES.has(code)) {
      scheduleDeferredDirectoryCleanup(dirPath, deps)
    }
    return false
  }
}

/**
 * Varre no boot diretórios efêmeros `claude-*` / `codex-*` antigos que ficaram em
 * `<userData>/ai-studio-router` após quedas ou bloqueios `EBUSY` de sessões anteriores.
 */
export function cleanupStaleAiStudioRouterSessionDirs(
  routerRoot = path.join(getUserDataPath(), 'ai-studio-router'),
  maxAgeMs = 15 * 60_000,
): { removed: string[]; kept: string[] } {
  const removed: string[] = []
  const kept: string[] = []
  try {
    if (!existsSync(routerRoot)) return { removed, kept }
    const now = Date.now()
    for (const name of readdirSync(routerRoot)) {
      if (!/^(?:claude|codex)-[0-9a-f]{8}$/i.test(name)) continue
      const full = path.join(routerRoot, name)
      try {
        const st = statSync(full)
        if (!st.isDirectory()) continue
        if (now - st.mtimeMs >= maxAgeMs) {
          rmSync(full, { recursive: true, force: true })
          removed.push(full)
        } else {
          kept.push(full)
        }
      } catch {
        kept.push(full)
      }
    }
  } catch {
    /* limpeza best-effort */
  }
  return { removed, kept }
}

/**
 * Calcula o timeout efetivo para o Claude CLI em modo estruturado (`--output-format json`).
 * Como o modo JSON não emite streaming intermediário até o fim do turno, respeita `maxWallClockMs`
 * declarado pela etapa (ex.: 12 min no Storyboard) e protege modelos/esforços pesados (`opus`/`high`)
 * em etapas longas contra cortes prematuros de 180s/360s.
 */
export function resolveClaudeStructuredTimeoutMs(opts: {
  timeoutMs?: number
  maxWallClockMs?: number
  model?: string | null
  effort?: string | null
  enforceTimeout?: boolean
}): number {
  const rawTimeout =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? Math.round(opts.timeoutMs)
      : DEFAULT_CLAUDE_STRUCTURED_TIMEOUT_MS

  if (opts.enforceTimeout === true) {
    return rawTimeout
  }

  const rawMaxWallClock =
    typeof opts.maxWallClockMs === 'number' &&
    Number.isFinite(opts.maxWallClockMs) &&
    opts.maxWallClockMs > 0
      ? Math.round(opts.maxWallClockMs)
      : 0

  let effective = Math.max(rawTimeout, rawMaxWallClock)

  const modelStr = String(opts.model ?? '').trim().toLowerCase()
  const effortStr = String(opts.effort ?? '').trim().toLowerCase()
  const isHeavyReasoning =
    modelStr.includes('opus') ||
    effortStr === 'high' ||
    effortStr === 'xhigh' ||
    effortStr === 'max'

  if (isHeavyReasoning && effective >= 180_000) {
    effective = Math.max(effective, HEAVY_CLAUDE_LONG_STAGE_MIN_TIMEOUT_MS)
  }

  return Math.min(MAX_CLAUDE_STRUCTURED_TIMEOUT_MS, effective)
}

/**
 * Roteador unificado de etapas estruturadas do Atlas AI Studio.
 *
 * Regras de integridade (Protocolo P01 / R01):
 * - Invoca EXCLUSIVAMENTE o provedor selecionado para a produção/etapa (`claude`, `codex` ou `antigravity`).
 * - NUNCA realiza fallback silencioso para outro provedor quando a IA escolhida está indisponível ou falha.
 * - Verifica capacidades reais (ex.: MCP isolado no Antigravity bloqueado fail-closed).
 * - Preserva isolamento de diretórios (`allowedProjectRoot`), sandbox e sanitização de credenciais.
 */
export class AiStudioStructuredAiRouter implements AiStudioStructuredStepRunner {
  private readonly claudeService: AiStudioStructuredAiRouterDeps['claudeService']
  private readonly codexService: AiStudioStructuredAiRouterDeps['codexService']
  private readonly antigravityService: AiStudioStructuredAiRouterDeps['antigravityService']
  private readonly aiModelsHub: AiStudioStructuredAiRouterDeps['aiModelsHub']
  private readonly sessionDirCleanupDeps?: SessionDirCleanupDeps

  constructor(deps: AiStudioStructuredAiRouterDeps = {}) {
    this.claudeService = deps.claudeService ?? null
    this.codexService = deps.codexService ?? null
    this.antigravityService = deps.antigravityService ?? null
    this.aiModelsHub = deps.aiModelsHub ?? null
    this.sessionDirCleanupDeps = deps.sessionDirCleanupDeps
  }

  async getProvidersLiveSummary(): Promise<AiStudioProviderLiveSummary[]> {
    const summaries: AiStudioProviderLiveSummary[] = []

    // 1. Claude
    {
      const caps = AI_STUDIO_PROVIDER_CAPABILITIES.claude
      if (!this.claudeService) {
        summaries.push({
          ...caps,
          connected: false,
          authenticated: false,
          activeModality: null,
          defaultModel: null,
          statusMessage: 'Serviço Claude não inicializado neste contexto.',
        })
      } else {
        let st = this.claudeService.getStatus()
        if (st.authState === 'initializing') {
          try {
            st = await this.claudeService.healthCheck({ probeApiModels: false })
          } catch {
            /* mantém status atual */
          }
        }
        summaries.push({
          ...caps,
          connected: Boolean(st.connected),
          authenticated: Boolean(st.authenticated),
          activeModality: st.activeModality !== 'none' ? st.activeModality : null,
          defaultModel: st.activeModality === 'claude_cli' ? 'opus' : null,
          statusMessage: st.message || (st.connected ? 'Conectado' : 'Não conectado'),
          limitationNote:
            st.activeModality === 'anthropic_api'
              ? 'Na modalidade Anthropic API, ferramentas MCP locais via CLI não são anexadas automaticamente; use Claude Code CLI para MCP local.'
              : caps.limitationNote,
        })
      }
    }

    // 2. Codex
    {
      const caps = AI_STUDIO_PROVIDER_CAPABILITIES.codex
      if (!this.codexService) {
        summaries.push({
          ...caps,
          connected: false,
          authenticated: false,
          activeModality: null,
          defaultModel: null,
          statusMessage: 'Serviço Codex não inicializado neste contexto.',
        })
      } else {
        let st = this.codexService.getStatus()
        if (!st.connected && st.authState !== 'not_found') {
          try {
            st = await this.codexService.healthCheck()
          } catch {
            /* mantém status atual */
          }
        }
        summaries.push({
          ...caps,
          connected: Boolean(st.connected),
          authenticated: Boolean(st.authenticated),
          activeModality: st.connected ? 'cli-exec' : null,
          defaultModel: st.model ?? null,
          statusMessage: st.message || (st.connected ? 'Conectado' : 'Não conectado'),
        })
      }
    }

    // 3. Antigravity
    {
      const caps = AI_STUDIO_PROVIDER_CAPABILITIES.antigravity
      if (!this.antigravityService) {
        summaries.push({
          ...caps,
          connected: false,
          authenticated: false,
          activeModality: null,
          defaultModel: null,
          statusMessage: 'Serviço Antigravity não inicializado neste contexto.',
        })
      } else {
        let st = this.antigravityService.getStatus()
        if (!st.connected && st.authState !== 'not_found') {
          try {
            st = await this.antigravityService.initialize()
          } catch {
            /* mantém status atual */
          }
        }
        summaries.push({
          ...caps,
          connected: Boolean(st.connected),
          authenticated: Boolean(st.authenticated),
          activeModality: st.connected ? 'agy-cli' : null,
          defaultModel: null,
          statusMessage: st.message || (st.connected ? 'Conectado' : 'Não conectado'),
        })
      }
    }

    // 4. Modelos gratuitos (API via AiModelsHub)
    if (this.aiModelsHub) {
      const { listAtlasAiProviders } = await import('../production/atlasAiCatalog')
      const freeEntries = listAtlasAiProviders({ aiModelsHub: this.aiModelsHub }).filter((entry) =>
        isFreeAtlasAiProvider(entry.id),
      )
      for (const entry of freeEntries) {
        const caps = AI_STUDIO_PROVIDER_CAPABILITIES[entry.id]
        summaries.push({
          ...caps,
          connected: entry.ready,
          authenticated: entry.ready,
          activeModality: entry.ready ? 'free_models_api' : null,
          defaultModel: null,
          statusMessage: entry.detail || (entry.ready ? 'Conectado' : 'Não configurado'),
        })
      }
    }

    return summaries
  }

  async runStructuredStep(
    opts: AiStudioStructuredStepRequest,
  ): Promise<AiStudioStructuredStepOutcome> {
    const caps = AI_STUDIO_PROVIDER_CAPABILITIES[opts.provider]
    if (!caps) {
      throw new Error(
        `AI_PROVIDER_UNSUPPORTED: Provedor de IA desconhecido "${String(opts.provider)}".`,
      )
    }

    if (opts.requireScopedMcp && !caps.supportsScopedMcp) {
      throw new Error(
        `AI_PROVIDER_CAPABILITY_UNSUPPORTED: ${caps.label} não suporta MCP isolado por sessão (${caps.limitationNote ?? 'limitação do provedor'}). Nenhuma troca silenciosa de provedor foi executada.`,
      )
    }

    const safeAddDirs = resolveSafeScopedDirs(opts.allowedProjectRoot, opts.inspectSubdirs)
    const safeImagePaths = resolveSafeScopedImages(
      opts.allowedProjectRoot,
      opts.imagePaths,
      opts.allowedImageRoots,
    )

    if (opts.provider === 'claude') {
      return this.runWithClaude(opts, safeAddDirs, safeImagePaths)
    }
    if (opts.provider === 'codex') {
      return this.runWithCodex(opts, safeAddDirs, safeImagePaths)
    }
    if (isFreeAtlasAiProvider(opts.provider)) {
      return this.runWithFreeModel(opts, safeImagePaths)
    }
    return this.runWithAntigravity(opts, safeImagePaths)
  }

  private async runWithFreeModel(
    opts: AiStudioStructuredStepRequest,
    safeImagePaths: string[],
  ): Promise<AiStudioStructuredStepOutcome> {
    if (!this.aiModelsHub) {
      throw new Error(
        `AI_PROVIDER_UNAVAILABLE: ${formatAiStudioDirectorProviderLabel(opts.provider)} não está disponível neste processo. Configure os Modelos gratuitos em Configurações ou escolha outra IA — o Atlas não fará troca silenciosa.`,
      )
    }
    const [{ listAtlasAiProviders }, { runReleaseAi }] = await Promise.all([
      import('../production/atlasAiCatalog'),
      import('../production/releaseAi'),
    ])
    const freeEntries = listAtlasAiProviders({ aiModelsHub: this.aiModelsHub })
    const entry = freeEntries.find((item) => item.id === opts.provider)
    if (!entry?.ready) {
      throw new Error(
        `AI_PROVIDER_UNAVAILABLE: ${formatAiStudioDirectorProviderLabel(opts.provider)} não está pronto (${entry?.detail || 'sem chave configurada'}). Configure em Configurações ou escolha outra IA.`,
      )
    }
    if (opts.signal?.aborted) {
      throw new Error('Execução interrompida por pausa ou cancelamento da sessão.')
    }

    const startedAt = Date.now()
    const invokeOnce = async (promptText: string) =>
      runReleaseAi(
        { aiModelsHub: this.aiModelsHub },
        {
          name: opts.schemaFile.replace(/\.json$/i, ''),
          schema: opts.schema,
          prompt: promptText,
          images: safeImagePaths,
          provider: opts.provider,
          taskId: 'atlas.ai_studio',
        },
      )

    let res = await invokeOnce(opts.prompt)
    const checkResult = (candidate: Record<string, unknown> | null) => {
      if (!candidate) return { valid: false as const, reason: opts.invalidMessage }
      if (opts.validateResult) return opts.validateResult(candidate)
      return { valid: true as const }
    }

    const firstCheck = checkResult(res.data)
    if (!firstCheck.valid) {
      if (opts.signal?.aborted) {
        throw new Error('Execução interrompida por pausa ou cancelamento da sessão.')
      }
      logger.warn('ai_studio.structured_ai.free_model_retry_validation', {
        provider: opts.provider,
        stageId: opts.stageId,
        schemaFile: opts.schemaFile,
        reason: firstCheck.reason,
      })
      res = await invokeOnce(
        `${opts.prompt}\n\nCorreção obrigatória: a resposta anterior não atendeu ao contrato (${firstCheck.reason}). Corrija e retorne SOMENTE o objeto JSON completo.`,
      )
      const secondCheck = checkResult(res.data)
      if (!secondCheck.valid) {
        throw new Error(`${opts.invalidMessage} (${secondCheck.reason})`)
      }
    }

    const attachedCount = res.imagesAttachedCount ?? 0
    const outcome: AiStudioStructuredStepOutcome = {
      data: res.data,
      provenance: {
        provider: opts.provider,
        requestedModel: opts.model ?? null,
        canonicalModel: res.modelUsed ?? null,
        effort: null,
        modality: 'free_models_api',
        stageId: opts.stageId,
        durationMs: Date.now() - startedAt,
        executedAt: new Date().toISOString(),
        imagesAttachedCount: attachedCount,
        imagesAttachedFiles: safeImagePaths.slice(0, attachedCount).map((p) => path.basename(p)),
        multimodalTransportUsed: attachedCount > 0 ? 'free_models_api' : 'none',
      },
    }
    logger.info('ai_studio.structured_ai.completed', {
      provider: outcome.provenance.provider,
      stageId: opts.stageId,
      canonicalModel: outcome.provenance.canonicalModel,
      durationMs: outcome.provenance.durationMs,
      imagesAttachedCount: attachedCount,
    })
    return outcome
  }

  private async runWithClaude(
    opts: AiStudioStructuredStepRequest,
    safeAddDirs: string[],
    safeImagePaths: string[],
  ): Promise<AiStudioStructuredStepOutcome> {
    if (!this.claudeService) {
      throw new Error(
        'AI_PROVIDER_UNAVAILABLE: O serviço Claude não está disponível neste processo. Selecione ou reconecte o Claude em Configurações — o Atlas não fará troca silenciosa para outra IA.',
      )
    }

    let status = this.claudeService.getStatus()
    if (!status.connected || status.authState === 'initializing') {
      status = await this.claudeService.healthCheck({ probeApiModels: false })
    }
    if (!status.connected || status.activeModality === 'none') {
      throw new Error(
        `AI_PROVIDER_UNAVAILABLE: ${formatAiStudioDirectorProviderLabel('claude')} selecionado para esta produção não está autenticado (${status.diagnosticError || status.message || 'desconectado'}). Reconecte o Claude em Configurações ou altere explicitamente a IA da produção.`,
      )
    }

    const startedAt = Date.now()
    const sessionDir = createIsolatedSessionDir('claude')
    try {
      const imageParentDirs = Array.from(new Set(safeImagePaths.map((p) => path.dirname(p))))
      const mergedAddDirs = Array.from(new Set([...safeAddDirs, ...imageParentDirs]))
      const allowedTools = mergedAddDirs.length > 0 ? ['Read'] : []
      const disallowedTools = ['Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch']
      const promptWithImageDirective =
        safeImagePaths.length > 0
          ? [
              opts.prompt,
              '',
              '=== REFERÊNCIAS VISUAIS AUTORIZADAS PARA INSPEÇÃO MULTIMODAL (USE A FERRAMENTA Read ANTES DE RESPONDER) ===',
              ...safeImagePaths.map((p, idx) => `${idx + 1}. ${p}`),
            ].join('\n')
          : opts.prompt

      const effectiveTimeoutMs = resolveClaudeStructuredTimeoutMs({
        timeoutMs: opts.timeoutMs,
        maxWallClockMs: opts.maxWallClockMs,
        model: opts.model,
        effort: opts.effort,
        enforceTimeout: opts.enforceTimeout,
      })

      const invokeOnce = async (promptText: string) => {
        const res = await this.claudeService!.runAuthorizedPrompt({
          prompt: promptText,
          model: opts.model ?? null,
          effort: opts.effort ?? null,
          jsonSchema: opts.schema,
          addDirs: mergedAddDirs.length > 0 ? mergedAddDirs : undefined,
          cwd: sessionDir,
          timeoutMs: effectiveTimeoutMs,
          signal: opts.signal,
          explicitUserAuthorization: true,
          allowedTools: allowedTools.length > 0 ? allowedTools : undefined,
          disallowedTools,
        })
        const data =
          res.structuredOutput && typeof res.structuredOutput === 'object'
            ? res.structuredOutput
            : extractJsonObjectFromAiText(res.text)
        return { res, data }
      }

      const first = await invokeOnce(buildStrictJsonPrompt(promptWithImageDirective, opts.schema))
      let finalData = first.data
      let finalRes = first.res

      const checkResult = (candidate: Record<string, unknown> | null) => {
        if (!candidate) return { valid: false as const, reason: opts.invalidMessage }
        if (opts.validateResult) return opts.validateResult(candidate)
        return { valid: true as const }
      }

      const firstCheck = checkResult(finalData)
      if (!firstCheck.valid) {
        if (opts.signal?.aborted) {
          throw new Error('Execução do Claude interrompida por pausa ou cancelamento da sessão.')
        }
        logger.warn('ai_studio.structured_ai.claude_retry_validation', {
          stageId: opts.stageId,
          schemaFile: opts.schemaFile,
          reason: firstCheck.reason,
        })
        const repair = await invokeOnce(
          buildStrictJsonPrompt(
            promptWithImageDirective,
            opts.schema,
            `A resposta anterior não atendeu ao contrato (${firstCheck.reason}). Corrija e retorne SOMENTE o objeto JSON completo.`,
          ),
        )
        finalData = repair.data
        finalRes = repair.res
        const secondCheck = checkResult(finalData)
        if (!secondCheck.valid) {
          throw new Error(`${opts.invalidMessage} (${secondCheck.reason})`)
        }
      }

      const outcome: AiStudioStructuredStepOutcome = {
        data: finalData!,
        provenance: {
          provider: 'claude',
          requestedModel: finalRes.requestedModel ?? opts.model ?? null,
          canonicalModel: finalRes.canonicalModel ?? null,
          effort: opts.effort ?? null,
          modality: finalRes.modality,
          stageId: opts.stageId,
          durationMs: finalRes.durationMs ?? Date.now() - startedAt,
          executedAt: new Date().toISOString(),
          imagesAttachedCount: safeImagePaths.length,
          imagesAttachedFiles: safeImagePaths.map((p) => path.basename(p)),
          multimodalTransportUsed: safeImagePaths.length > 0 ? 'cli_read_tool_add_dir' : 'none',
        },
      }
      logger.info('ai_studio.structured_ai.completed', {
        provider: outcome.provenance.provider,
        stageId: opts.stageId,
        requestedModel: outcome.provenance.requestedModel,
        canonicalModel: outcome.provenance.canonicalModel,
        effort: outcome.provenance.effort,
        durationMs: outcome.provenance.durationMs,
      })
      return outcome
    } finally {
      cleanupIsolatedSessionDir(sessionDir, this.sessionDirCleanupDeps)
    }
  }

  private async runWithCodex(
    opts: AiStudioStructuredStepRequest,
    safeAddDirs: string[],
    safeImagePaths: string[],
  ): Promise<AiStudioStructuredStepOutcome> {
    if (!this.codexService) {
      throw new Error(
        'AI_PROVIDER_UNAVAILABLE: O serviço Codex não está disponível neste processo. Reconecte o Codex em Configurações ou altere explicitamente a IA da produção.',
      )
    }

    let status = this.codexService.getStatus()
    if (!status.connected) {
      status = await this.codexService.healthCheck()
    }
    if (!status.connected || !status.authenticated) {
      throw new Error(
        `AI_PROVIDER_UNAVAILABLE: ${formatAiStudioDirectorProviderLabel('codex')} selecionado para esta produção não está autenticado (${status.message || 'desconectado'}). Reconecte o Codex em Configurações ou altere explicitamente a IA da produção.`,
      )
    }

    const startedAt = Date.now()
    const sessionDir = createIsolatedSessionDir('codex')
    const codexStrictSchema = normalizeJsonSchemaForCodexStrict(opts.schema)
    try {
      const invokeOnce = async (promptText: string) => {
        const rawText = await this.codexService!.runChatPrompt(
          promptText,
          opts.signal,
          safeAddDirs.length > 0 ? safeAddDirs : undefined,
          {
            model: opts.model ?? null,
            effort: opts.effort ?? null,
            cwd: sessionDir,
            sandboxMode: 'read-only',
            ignoreUserConfig: true,
            stripOpenAiApiKey: true,
            imagePaths: safeImagePaths.length > 0 ? safeImagePaths : undefined,
            outputSchema: codexStrictSchema,
          },
        )
        return extractJsonObjectFromAiText(rawText)
      }

      let finalData = await invokeOnce(buildStrictJsonPrompt(opts.prompt, codexStrictSchema))

      const checkResult = (candidate: Record<string, unknown> | null) => {
        if (!candidate) return { valid: false as const, reason: opts.invalidMessage }
        if (opts.validateResult) return opts.validateResult(candidate)
        return { valid: true as const }
      }

      const firstCheck = checkResult(finalData)
      if (!firstCheck.valid) {
        if (opts.signal?.aborted) {
          throw new Error('Execução do Codex interrompida por pausa ou cancelamento da sessão.')
        }
        logger.warn('ai_studio.structured_ai.codex_retry_validation', {
          stageId: opts.stageId,
          schemaFile: opts.schemaFile,
          reason: firstCheck.reason,
        })
        finalData = await invokeOnce(
          buildStrictJsonPrompt(
            opts.prompt,
            codexStrictSchema,
            `A resposta anterior não atendeu ao contrato (${firstCheck.reason}). Corrija e retorne SOMENTE o objeto JSON completo.`,
          ),
        )
        const secondCheck = checkResult(finalData)
        if (!secondCheck.valid) {
          throw new Error(`${opts.invalidMessage} (${secondCheck.reason})`)
        }
      }

      const outcome: AiStudioStructuredStepOutcome = {
        data: finalData!,
        provenance: {
          provider: 'codex',
          requestedModel: opts.model ?? status.model ?? null,
          canonicalModel: opts.model ?? status.model ?? null,
          effort: opts.effort ?? null,
          modality: 'codex_cli_exec',
          stageId: opts.stageId,
          durationMs: Date.now() - startedAt,
          executedAt: new Date().toISOString(),
          imagesAttachedCount: safeImagePaths.length,
          imagesAttachedFiles: safeImagePaths.map((p) => path.basename(p)),
          multimodalTransportUsed: safeImagePaths.length > 0 ? 'cli_image_flag' : 'none',
        },
      }
      logger.info('ai_studio.structured_ai.completed', {
        provider: outcome.provenance.provider,
        stageId: opts.stageId,
        requestedModel: outcome.provenance.requestedModel,
        effort: outcome.provenance.effort,
        durationMs: outcome.provenance.durationMs,
        imagesAttachedCount: safeImagePaths.length,
      })
      return outcome
    } finally {
      cleanupIsolatedSessionDir(sessionDir, this.sessionDirCleanupDeps)
    }
  }

  private async runWithAntigravity(
    opts: AiStudioStructuredStepRequest,
    safeImagePaths: string[],
  ): Promise<AiStudioStructuredStepOutcome> {
    const agy = this.antigravityService ?? new AntigravityService()
    const status = await agy.initialize()
    if (!status.authenticated || !status.connected) {
      throw new Error(
        `AI_PROVIDER_UNAVAILABLE: ${formatAiStudioDirectorProviderLabel('antigravity')} selecionado para esta produção não está autenticado (${status.message || 'desconectado'}). Reconecte o Antigravity em Configurações ou altere explicitamente a IA da produção.`,
      )
    }

    const imageParentDirs = Array.from(new Set(safeImagePaths.map((p) => path.dirname(p))))
    const promptWithImages =
      safeImagePaths.length > 0
        ? [
            opts.prompt,
            '',
            '=== REFERÊNCIAS VISUAIS AUTORIZADAS PARA INSPEÇÃO MULTIMODAL (INSPECIONE AS IMAGENS COM A FERRAMENTA DE LEITURA ANTES DE RESPONDER) ===',
            ...safeImagePaths.map((p, idx) => `${idx + 1}. ${p}`),
          ].join('\n')
        : opts.prompt

    const startedAt = Date.now()
    const data = await agy.runAiStudioStructuredStep({
      schemaFile: opts.schemaFile,
      schema: opts.schema,
      prompt: promptWithImages,
      invalidMessage: opts.invalidMessage,
      allowedProjectRoot: opts.allowedProjectRoot,
      inspectSubdirs: opts.inspectSubdirs,
      allowedImageDirs: imageParentDirs.length > 0 ? imageParentDirs : undefined,
      timeoutMs: opts.timeoutMs,
      printTimeout: opts.printTimeout,
      model: opts.model,
      effort: opts.effort,
      requestKey: opts.requestKey,
      signal: opts.signal,
      onStatus: opts.onStatus,
      validateResult: opts.validateResult,
      trackLiveness: opts.trackLiveness,
      inactivityTimeoutMs: opts.inactivityTimeoutMs,
      softStillRunningMs: opts.softStillRunningMs,
      heartbeatIntervalMs: opts.heartbeatIntervalMs,
      maxWallClockMs: opts.maxWallClockMs,
      maxResumeAttempts: opts.maxResumeAttempts,
      maxFreshRetries: opts.maxFreshRetries,
      retryBackoffMs: opts.retryBackoffMs,
      enforceTimeout: opts.enforceTimeout,
    })

    const outcome: AiStudioStructuredStepOutcome = {
      data,
      provenance: {
        provider: 'antigravity',
        requestedModel: opts.model ?? null,
        canonicalModel: opts.model ?? null,
        effort: opts.effort ?? null,
        modality: 'antigravity_cli',
        stageId: opts.stageId,
        durationMs: Date.now() - startedAt,
        executedAt: new Date().toISOString(),
        imagesAttachedCount: safeImagePaths.length,
        imagesAttachedFiles: safeImagePaths.map((p) => path.basename(p)),
        multimodalTransportUsed: safeImagePaths.length > 0 ? 'cli_scoped_media_dir' : 'none',
      },
    }
    logger.info('ai_studio.structured_ai.completed', {
      provider: outcome.provenance.provider,
      stageId: opts.stageId,
      requestedModel: outcome.provenance.requestedModel,
      effort: outcome.provenance.effort,
      durationMs: outcome.provenance.durationMs,
    })
    return outcome
  }
}
