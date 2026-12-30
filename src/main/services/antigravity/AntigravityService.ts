import { readProviderTokenUsage, type ProviderTokenUsage } from '../../../shared/agents/providerTokenUsage'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import {
  silentProcessManager,
  type ManagedProcessHandle,
  type SilentRunStillRunningInfo,
} from '../process/SilentProcessManager'
import {
  SingleFlightTurnRegistry,
  describeAgyStreamEvent,
  isNonRetryableAiError,
  isPartialOrInProgressSignature,
  isRecoverableAiErrorMessage,
  parseAgyStreamOrJsonOutput,
  runTrackedAiTurn,
  type AiTurnAttemptOutcome,
  type AiTurnProgressEvent,
} from '../agents/aiTurnTracker'
import type { InternalProcessCategory } from '../../../shared/processSupervisor'
import type {
  AnalyzeQuickPromptRequest,
  AnalyzeQuickPromptResult,
  AnalyzeTitleRequest,
  AnalyzeTitleResult,
  AntigravityLoginStartResult,
  AntigravityStatus,
} from '../../../shared/types'
import {
  normalizeQuickPromptAnalysis,
  QUICK_PROMPT_ANALYSIS_SCHEMA,
} from '../../../shared/antigravity/quickPromptAnalysis'
import {
  TITLE_ANALYSIS_FAIL_MESSAGE,
  TITLE_ANALYSIS_SCHEMA,
  buildTitleAnalysisPrompt,
  computeTitleLocalFacts,
  hashTitleAnalysisContext,
  parseTitleAnalysisResponse,
} from '../../../shared/antigravity/titleAnalysis'
import {
  SHORTS_ANALYSIS_FAIL_MESSAGE,
  SHORTS_ANALYSIS_SCHEMA,
  buildShortsAnalysisPrompt,
  normalizeShortsAnalysis,
} from '../../../shared/antigravity/shortsAnalysis'
import {
  SHORTS_COPY_FAIL_MESSAGE,
  SHORTS_COPY_SCHEMA,
  buildShortsCopiesPrompt,
  normalizeShortsCopies,
  type ShortsCopyClipInput,
} from '../../../shared/antigravity/shortsCopy'
import type {
  ShortsCopyFields,
  ShortsDurationMode,
  ShortsEditorialContext,
  ShortsLocalCandidate,
  ShortsProfile,
  TranscriptCue,
} from '../../../shared/shorts'
import { enrichTitleAnalysisPayload } from './enrichTitleContext'
import {
  MUSIC_AI_CUT_FAIL_MESSAGE,
  MUSIC_AI_CUT_SCHEMA,
  buildMusicAiCutPrompt,
  extractJsonFromText,
  parseMusicAiCutResponse,
  type MusicAiCutRequest,
} from '../../../shared/audio/aiCutPlan'
import { IPC } from '../../../shared/types'
import { buildSanitizedAgentCliEnv } from '../security/networkAndPathGuards'
import { logger } from '../logging/logger'
import { settingsRepository } from '../../repositories/settingsRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { getUserDataPath } from '../../paths'
import { resolveRunConfig } from '../../../shared/agents/resolveRunConfig'

const CHAT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    message: { type: 'string', description: 'Texto para o usuário, em português' },
    conversationTitle: { type: 'string' },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          input: { type: 'object' },
        },
        required: ['name'],
      },
    },
  },
  required: ['message'],
}

const TITLE_CACHE_LIMIT = 40

/**
 * Nome do plugin MCP efêmero das sessões do Atlas. O `agy` registra cada ferramenta como
 * `mcp_<plugin>_<servidor>_<ferramenta>` e descarta EM SILÊNCIO as que passam de 64 caracteres:
 * plugin e servidor precisam ser curtos para caber o nome da ferramenta mais longa.
 */
export const AGY_MCP_PLUGIN_NAME = 'atlas'

/** Modelos do `agy` cujo ID já embute o esforço (ex.: `gemini-4-hydrogen-high`) conflitam com `--effort`. */
export function modelHasEmbeddedEffort(model: string | null | undefined): boolean {
  if (!model) return false
  return /-(minimal|low|medium|high|xhigh|max|none)$/i.test(model.trim())
}

export function isEffortConflict(text: string): boolean {
  return /conflicts with --effort|invalid model selection.*--effort/i.test(text)
}

export function stripEffortFlag(args: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--effort') {
      i += 1
      continue
    }
    out.push(args[i])
  }
  return out
}

function extractAgyStreamDeltaText(ev: Record<string, unknown>): string | null {
  if (typeof ev.text_delta === 'string') return ev.text_delta
  if (typeof ev.delta === 'string') return ev.delta
  if (ev.delta && typeof ev.delta === 'object') {
    const d = ev.delta as Record<string, unknown>
    if (typeof d.text === 'string') return d.text
    if (typeof d.text_delta === 'string') return d.text_delta
  }
  const nested =
    (ev.step_update && typeof ev.step_update === 'object' ? (ev.step_update as Record<string, unknown>) : null) ??
    (ev.message && typeof ev.message === 'object' ? (ev.message as Record<string, unknown>) : null)
  if (nested) {
    if (typeof nested.text_delta === 'string') return nested.text_delta
    if (typeof nested.delta === 'string') return nested.delta
    if (nested.delta && typeof nested.delta === 'object') {
      const nd = nested.delta as Record<string, unknown>
      if (typeof nd.text === 'string') return nd.text
    }
  }
  return null
}

function formatAntigravityDurationPt(ms: number): string {
  const safeMs = Math.max(1_000, Math.round(ms))
  if (safeMs >= 60_000) {
    return `${Math.round(safeMs / 60_000)} min`
  }
  return `${Math.max(1, Math.round(safeMs / 1_000))} s`
}

export class AntigravityService {
  private status: AntigravityStatus = {
    connected: false,
    authenticated: false,
    authState: 'initializing',
    version: null,
    runtimePath: null,
    message: 'Procurando Antigravity...',
    lastCheckedAt: new Date().toISOString(),
  }
  private loginProcess: ChildProcess | null = null
  private loginPollTimer: ReturnType<typeof setInterval> | null = null
  private loginTimeout: ReturnType<typeof setTimeout> | null = null
  private currentLoginId: string | null = null
  private locatedBinary: string | null | undefined
  private authProbeInflight = false
  /**
   * Onde o agy guarda o login: arquivo (GEMINI_FORCE_FILE_STORAGE) ou cofre do sistema.
   * Descoberto ao testar a conexão e lembrado em session.json entre aberturas do Atlas.
   */
  private storageMode: 'file' | 'system' = 'file'
  private sessionLoaded = false
  private sessionConnected = false
  private savedStorageMode: 'file' | 'system' | null = null
  private savedVersion: string | null = null
  private readonly titleCache = new Map<string, AnalyzeTitleResult['analysis']>()
  private readonly turnRegistry = new SingleFlightTurnRegistry()
  private streamJsonUnsupported = false
  private readonly getWindow: () => BrowserWindow | null

  constructor(opts?: { getWindow?: () => BrowserWindow | null }) {
    this.getWindow = opts?.getWindow ?? (() => null)
  }

  getStatus(): AntigravityStatus {
    return this.status
  }

  getBinaryPath(): string | null {
    return this.status.runtimePath
  }

  getVersion(): string | null {
    return this.status.version
  }

  getAuthFingerprint(): string {
    try {
      const tokenFile = this.tokenFilePath()
      if (existsSync(tokenFile)) {
        const stats = statSync(tokenFile)
        return `token:${stats.mtimeMs}:${stats.size}`
      }
      const sessionFile = this.sessionFilePath()
      if (existsSync(sessionFile)) {
        const stats = statSync(sessionFile)
        return `session:${stats.mtimeMs}:${stats.size}`
      }
      return 'none'
    } catch {
      return 'unknown'
    }
  }

  async ensureBinary(): Promise<string | null> {
    return this.status.runtimePath || (await this.locateBinary())
  }

  async runCli(
    args: string[],
    timeoutMs = 15_000,
  ): Promise<{ code: number | null; stdout: string; stderr: string }> {
    const binary = await this.ensureBinary()
    if (!binary) return { code: 1, stdout: '', stderr: 'no binary' }
    return this.runAgy(binary, args, timeoutMs)
  }

  async initialize(): Promise<AntigravityStatus> {
    this.locatedBinary = undefined
    const binary = await this.locateBinary()
    if (!binary) {
      this.setStatus({
        authState: 'not_found',
        message: 'Não instalado. Instale o Antigravity CLI (`agy`) e reconecte.',
      })
      return this.status
    }

    this.rememberBinaryPath(binary)
    this.loadSession(true)
    const hasFile = this.hasStoredToken()

    if (hasFile || this.sessionConnected) {
      this.setStatus({
        authState: 'connected',
        authenticated: true,
        connected: true,
        version: this.savedVersion,
        runtimePath: binary,
        message: 'Sessão Google conectada',
      })
      if (!this.savedVersion) {
        void this.readVersion(binary)
          .then((version) => {
            if (!version || !this.status.connected) return
            this.saveSession(true, version)
            this.setStatus({
              authState: 'connected',
              authenticated: true,
              connected: true,
              version,
              runtimePath: binary,
              message: this.status.message || 'Sessão Google conectada',
            })
          })
          .catch(() => undefined)
      }
      logger.info('antigravity.found', {
        binary,
        hasStoredFile: hasFile,
        savedSession: this.sessionConnected,
        storageMode: this.storageMode,
      })
      return this.status
    }

    // Sem arquivo de token e sem session.json ainda (ex.: login no cofre do Windows):
    // verifica de verdade antes de marcar "Sem login".
    this.setStatus({
      authState: 'initializing',
      runtimePath: binary,
      message: 'Verificando sessão do Antigravity...',
    })
    const probed = await this.probeLoggedInAnyMode(binary)
    if (probed) {
      const version = await this.readVersion(binary)
      this.saveSession(true, version)
      this.setStatus({
        authState: 'connected',
        authenticated: true,
        connected: true,
        version,
        runtimePath: binary,
        message: 'Sessão Google encontrada',
      })
    } else {
      const version = await this.readVersion(binary)
      this.setStatus({
        authState: 'not_authenticated',
        version,
        runtimePath: binary,
        message: 'CLI encontrado. Entre com o Google para usar o Antigravity.',
      })
    }
    logger.info('antigravity.found', {
      binary,
      hasStoredFile: hasFile,
      savedSession: this.sessionConnected,
      probed,
      storageMode: this.storageMode,
    })
    return this.status
  }

  async healthCheck(): Promise<AntigravityStatus> {
    this.locatedBinary = undefined
    const binary = await this.locateBinary()
    if (!binary) {
      this.setStatus({
        authState: 'not_found',
        message: 'Não instalado. Instale o CLI com o comando da página oficial e informe o agy.exe.',
      })
      return this.status
    }

    this.rememberBinaryPath(binary)
    this.loadSession()
    const version = await this.readVersion(binary)
    const original = this.storageMode
    const modes: Array<'file' | 'system'> = original === 'file' ? ['file', 'system'] : ['system', 'file']
    let authNeeded = false
    let lastProbe: { stdout: string; stderr: string } = { stdout: '', stderr: '' }

    for (const mode of modes) {
      this.storageMode = mode
      const probe = await this.runAgy(
        binary,
        ['-p', 'Responda exatamente: ok', '--output-format', 'json', '--effort', 'low', '--print-timeout', '45s'],
        50_000,
      )
      lastProbe = probe
      if (this.isCrashExit(probe.code)) {
        this.storageMode = original
        this.setStatus({
          authState: 'error',
          version,
          runtimePath: binary,
          message: 'O agy.exe está danificado. Apague o arquivo e instale o CLI de novo.',
        })
        return this.status
      }
      if (this.isAuthRequired(`${probe.stdout}\n${probe.stderr}`)) {
        authNeeded = true
        continue
      }
      const envelope = this.parseEnvelope(probe.stdout)
      const answeredOk =
        envelope?.status === 'SUCCESS' ||
        (typeof envelope?.response === 'string' && /\bok\b/i.test(envelope.response)) ||
        (!envelope && /\bok\b/i.test(probe.stdout))
      if (answeredOk) {
        this.saveSession(true, version)
        this.setStatus({
          authState: 'connected',
          authenticated: true,
          connected: true,
          version,
          runtimePath: binary,
          message: 'Pronto para usar com o Antigravity',
        })
        return this.status
      }
      authNeeded = false
      break
    }

    this.storageMode = original
    if (authNeeded) {
      this.saveSession(false)
      this.setStatus({
        authState: 'not_authenticated',
        version,
        runtimePath: binary,
        message: 'Entre com o Google para vincular o Antigravity.',
      })
      return this.status
    }

    this.setStatus({
      authState: 'error',
      version,
      runtimePath: binary,
      message: lastProbe.stderr.trim() || lastProbe.stdout.trim() || 'Não foi possível falar com o Antigravity.',
    })
    return this.status
  }

  async loginStart(): Promise<AntigravityLoginStartResult> {
    const binary = this.status.runtimePath || (await this.locateBinary())
    if (!binary) {
      this.setStatus({
        authState: 'not_found',
        message: 'Antigravity CLI (`agy`) não encontrado.',
      })
      throw new Error('Instale o Antigravity CLI (`agy`) neste computador para entrar com o Google.')
    }

    this.loginCancel()
    this.storageMode = 'file'
    const loginId = randomUUID()
    this.currentLoginId = loginId
    this.setStatus({
      authState: 'authenticating',
      version: this.status.version,
      runtimePath: binary,
      message: 'Aguardando login Google no Antigravity...',
    })

    const scriptPath = this.writeLoginScript(binary)
    if (process.platform === 'win32') {
      const title = 'Antigravity Login'
      const command = `start "${title}" cmd.exe /k "${scriptPath}"`
      this.loginProcess = spawn(command, {
        shell: true,
        windowsHide: false,
        detached: true,
        stdio: 'ignore',
        cwd: os.homedir(),
        env: this.agyEnv(),
      })
      this.loginProcess.unref()
    } else {
      this.loginProcess = spawn(binary, [], {
        detached: true,
        stdio: 'ignore',
        cwd: os.homedir(),
        env: this.agyEnv(),
      })
      this.loginProcess.unref()
    }

    this.loginPollTimer = setInterval(() => {
      if (this.currentLoginId !== loginId) return
      void this.pollLogin(loginId, binary)
    }, 2500)

    this.loginTimeout = setTimeout(() => {
      if (this.currentLoginId !== loginId) return
      this.loginCancel()
      this.setStatus({
        authState: 'not_authenticated',
        version: this.status.version,
        runtimePath: binary,
        message: 'O login Google expirou. Tente de novo.',
      })
    }, 10 * 60 * 1000)

    logger.info('antigravity.login.started', { loginId, binary })
    return { loginId }
  }

  loginCancel(): void {
    if (this.loginPollTimer) {
      clearInterval(this.loginPollTimer)
      this.loginPollTimer = null
    }
    if (this.loginTimeout) {
      clearTimeout(this.loginTimeout)
      this.loginTimeout = null
    }
    this.currentLoginId = null
    this.loginProcess = null
    if (this.status.authState === 'authenticating') {
      this.setStatus({
        authState: this.status.runtimePath ? 'not_authenticated' : 'not_found',
        version: this.status.version,
        runtimePath: this.status.runtimePath,
        message: this.status.runtimePath
          ? 'Login cancelado. Entre com o Google para continuar.'
          : 'Não instalado',
      })
    }
  }

  async loginConfirm(): Promise<AntigravityStatus> {
    this.clearLoginTimers()
    this.currentLoginId = null
    const binary = this.status.runtimePath || (await this.locateBinary())
    if (binary && (await this.probeLoggedInAnyMode(binary))) {
      const version = this.status.version || (await this.readVersion(binary))
      this.saveSession(true, version)
      this.setStatus({
        authState: 'connected',
        authenticated: true,
        connected: true,
        version,
        runtimePath: binary,
        message: 'Conta Google vinculada',
      })
      return this.status
    }
    return this.healthCheck()
  }

  async logout(): Promise<AntigravityStatus> {
    this.loginCancel()
    this.saveSession(false)
    const tokenPath = this.tokenFilePath()
    if (existsSync(tokenPath)) {
      try {
        unlinkSync(tokenPath)
      } catch {
        /* ignore */
      }
    }
    this.setStatus({
      authState: this.status.runtimePath ? 'not_authenticated' : 'not_found',
      version: this.status.version,
      runtimePath: this.status.runtimePath,
      message: this.status.runtimePath
        ? 'Sessão Google encerrada'
        : 'Não instalado',
    })
    return this.status
  }

  async analyzeTitle(request: AnalyzeTitleRequest): Promise<AnalyzeTitleResult> {
    const title = request.title.trim()
    if (!title) throw new Error('O título é obrigatório para analisar.')

    const payload = enrichTitleAnalysisPayload({ ...request, title })
    const localFacts = computeTitleLocalFacts(payload.currentTitle)
    const cacheKey = hashTitleAnalysisContext({ ...payload, localFacts })
    let analysis = this.titleCache.get(cacheKey) ?? null

    if (!analysis) {
      let structured: Record<string, unknown>
      try {
        structured = await this.runStructuredPrompt({
          schemaFile: 'title-schema.json',
          schema: TITLE_ANALYSIS_SCHEMA,
          prompt: buildTitleAnalysisPrompt({ ...payload, localFacts }),
          invalidMessage: TITLE_ANALYSIS_FAIL_MESSAGE,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : TITLE_ANALYSIS_FAIL_MESSAGE
        if (/login google|não encontrado|agy/i.test(message)) throw error
        throw new Error(TITLE_ANALYSIS_FAIL_MESSAGE)
      }

      analysis = parseTitleAnalysisResponse(structured, { profile: payload.projectType, localFacts })
      if (!analysis) throw new Error(TITLE_ANALYSIS_FAIL_MESSAGE)
      this.rememberTitleAnalysis(cacheKey, analysis)
    }

    let video = null
    if (request.videoId) {
      video = channelRepository.updateVideo(request.videoId, {
        titleScore: analysis.score,
        titleAnalysis: analysis,
        titleAnalyzedAt: new Date().toISOString(),
      })
    }

    return { analysis, video }
  }

  private rememberTitleAnalysis(key: string, analysis: AnalyzeTitleResult['analysis']) {
    this.titleCache.set(key, analysis)
    while (this.titleCache.size > TITLE_CACHE_LIMIT) {
      const oldest = this.titleCache.keys().next().value
      if (!oldest) break
      this.titleCache.delete(oldest)
    }
  }

  async analyzeQuickPrompt(request: AnalyzeQuickPromptRequest): Promise<AnalyzeQuickPromptResult> {
    const prompt = request.prompt.trim()
    if (!prompt) throw new Error('O prompt é obrigatório para analisar.')

    const structured = await this.runStructuredPrompt({
      schemaFile: 'quick-prompt-schema.json',
      schema: QUICK_PROMPT_ANALYSIS_SCHEMA,
      prompt: this.buildQuickPromptAudit(request),
      invalidMessage: 'O Antigravity não devolveu uma análise válida do prompt.',
    })

    return { analysis: normalizeQuickPromptAnalysis(structured, prompt) }
  }

  async runChatPrompt(
    prompt: string,
    override?: { model?: string | null; effort?: string | null },
  ): Promise<Record<string, unknown>> {
    return this.runStructuredPrompt({
      schemaFile: 'chat-schema.json',
      schema: CHAT_RESPONSE_SCHEMA,
      prompt,
      invalidMessage: 'O Antigravity não devolveu uma resposta válida para o Chat.',
      model: override?.model,
      effort: override?.effort,
    })
  }

  async analyzeShorts(request: {
    profile: ShortsProfile
    duration: number
    clipCount: number
    requestedDuration: number
    durationMode: ShortsDurationMode
    fileName: string
    transcript: TranscriptCue[]
    scenes: Array<{ time: number }>
    localCandidates: ShortsLocalCandidate[]
    hasTranscript: boolean
    editorial?: ShortsEditorialContext
  }) {
    const structured = await this.runStructuredPrompt({
      schemaFile: 'shorts-schema.json',
      schema: SHORTS_ANALYSIS_SCHEMA,
      prompt: buildShortsAnalysisPrompt(request),
      invalidMessage: SHORTS_ANALYSIS_FAIL_MESSAGE,
      timeoutMs: 240_000,
      printTimeout: '4m',
    })
    return normalizeShortsAnalysis(structured, {
      duration: request.duration,
      clipCount: request.clipCount,
      requestedDuration: request.requestedDuration,
      durationMode: request.durationMode,
      localCandidates: request.localCandidates,
    })
  }

  /**
   * Corte automático de música: a IA recebe letra, mapa canto × banda e pontos de corte seguros,
   * e devolve a edição (cortes consecutivos). A validação fica em `buildMusicCutResult`.
   */
  async planMusicCuts(request: MusicAiCutRequest, audio?: { dir: string; file: string } | null) {
    const jsonOnly = [
      '',
      'FORMATO DA RESPOSTA (obrigatório): responda SOMENTE com um objeto JSON válido, sem markdown, sem comentários e sem nenhum texto antes ou depois:',
      '{"cuts":[{"start":0,"end":12.5,"kind":"banda","section":"Intro","reason":"motivo curto"}],"notes":"o que você ouviu e entendeu da música"}',
      `"kind" é "canto" ou "banda". Os tempos são números em segundos. Os cortes cobrem a faixa inteira, de 0 até ${request.duration.toFixed(2)}.`,
    ].join('\n')

    const diagnostics: string[] = []
    const finish = (parsed: ReturnType<typeof parseMusicAiCutResponse>) => ({
      ...parsed,
      debug: diagnostics.length > 0 ? diagnostics.join(' | ') : parsed.debug,
    })

    // Resposta em texto livre: não depende do modo de saída estruturada do CLI.
    const attemptText = async (withAudio: boolean) => {
      const label = withAudio ? 'com áudio' : 'sem áudio'
      const reply = await this.runFreeformPrompt({
        prompt: buildMusicAiCutPrompt(request, { audioPath: withAudio && audio ? audio.file : null }) + jsonOnly,
        timeoutMs: withAudio ? 540_000 : 360_000,
        printTimeout: withAudio ? '8m' : '6m',
        addDirs: withAudio && audio ? [audio.dir] : undefined,
        skipPermissions: Boolean(withAudio && audio),
      })
      const parsed = parseMusicAiCutResponse(extractJsonFromText(reply.text))
      if (parsed.items.length === 0) {
        const env = reply.envelope ?? {}
        const note = [
          label,
          `status=${String(env.status ?? '?')}`,
          `finished_reason=${String(env.finished_reason ?? '?')}`,
          env.error ? `error=${String(env.error).slice(0, 120)}` : '',
          reply.stderr.trim() ? `stderr=${reply.stderr.trim().slice(0, 120)}` : '',
          `resposta="${reply.text.trim().slice(0, 140).replace(/\s+/g, ' ')}"`,
        ]
          .filter(Boolean)
          .join('; ')
        diagnostics.push(note)
        logger.warn('music.ai_cut.empty', { note })
      }
      return parsed
    }

    const attempts: Array<() => Promise<ReturnType<typeof parseMusicAiCutResponse>>> = []
    if (audio) attempts.push(() => attemptText(true))
    attempts.push(() => attemptText(false))
    attempts.push(async () => {
      const structured = await this.runStructuredPrompt({
        schemaFile: 'music-cuts-schema.json',
        schema: MUSIC_AI_CUT_SCHEMA,
        prompt: buildMusicAiCutPrompt(request) + jsonOnly,
        invalidMessage: MUSIC_AI_CUT_FAIL_MESSAGE,
        timeoutMs: 300_000,
        printTimeout: '5m',
      })
      const parsed = parseMusicAiCutResponse(structured)
      if (parsed.items.length === 0) diagnostics.push(`saída estruturada: ${parsed.debug}`)
      return parsed
    })

    let last: ReturnType<typeof parseMusicAiCutResponse> | null = null
    for (const run of attempts) {
      try {
        last = await run()
        if (last.items.length > 0) return finish(last)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (/login google|não encontrado/i.test(message)) throw error
        diagnostics.push(`falha: ${message.slice(0, 140)}`)
        logger.warn('music.ai_cut.attempt_failed', { message })
      }
    }
    return finish(last ?? { items: [], notes: '', debug: 'sem resposta' })
  }

  /**
   * Executa o prompt do Diretor de Inteligência Musical com escuta real do MP3 (quando disponível).
   * Se a tentativa com áudio falhar (exceto erro de login), tenta uma vez apenas com as evidências estruturadas.
   */
  async runMusicalIntelligencePrompt(input: {
    prompt: string
    audioDir?: string | null
  }): Promise<string> {
    const attempt = async (withAudio: boolean) => {
      const reply = await this.runFreeformPrompt({
        prompt: input.prompt,
        timeoutMs: withAudio ? 540_000 : 360_000,
        printTimeout: withAudio ? '8m' : '6m',
        addDirs: withAudio && input.audioDir ? [input.audioDir] : undefined,
        skipPermissions: Boolean(withAudio && input.audioDir),
      })
      const env = reply.envelope
      if (env && env.status === 'ERROR' && !reply.text.trim()) {
        throw new Error(String(env.error || reply.stderr.trim() || 'Erro retornado pelo Antigravity CLI.'))
      }
      if (!reply.text.trim()) {
        throw new Error(
          reply.stderr.trim() ||
            `Antigravity retornou resposta vazia (status=${String(env?.status ?? '?')}).`,
        )
      }
      return reply.text
    }

    if (input.audioDir) {
      try {
        return await attempt(true)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (/login google|não encontrado/i.test(message)) throw error
        logger.warn('music_intelligence.audio_prompt_retry_text', { message })
      }
    }
    return attempt(false)
  }

  /** Ouve um MP3 local. O agente só enxerga a pasta desse arquivo e segue com as permissões normais. */
  async listenToMusic(input: { prompt: string; audioDir: string; signal: AbortSignal }): Promise<string> {
    const reply = await this.runFreeformPrompt({ prompt: input.prompt, addDirs: [input.audioDir], signal: input.signal })
    if (input.signal.aborted) throw new Error('Escuta cancelada.')
    if (!reply.text.trim()) throw new Error(String(reply.envelope?.error || reply.stderr.trim() || 'O Antigravity não respondeu.'))
    return reply.text
  }

  async generateShortsCopies(request: {
    profile: ShortsProfile
    editorial: ShortsEditorialContext
    fileName: string
    videoDuration: number
    fields: ShortsCopyFields
    clips: ShortsCopyClipInput[]
    model?: string | null
    addDirs?: string[]
  }) {
    if (request.clips.length === 0) return []
    const structured = await this.runStructuredPrompt({
      schemaFile: 'shorts-copy-schema.json',
      schema: SHORTS_COPY_SCHEMA,
      prompt: buildShortsCopiesPrompt(request),
      invalidMessage: SHORTS_COPY_FAIL_MESSAGE,
      timeoutMs: request.clips.length > 1 ? 240_000 : 120_000,
      printTimeout: request.clips.length > 1 ? '4m' : '2m',
      model: request.model,
      addDirs: request.addDirs,
      skipPermissions: Boolean(request.addDirs?.length),
    })
    return normalizeShortsCopies(
      structured,
      request.clips.map((clip) => ({ index: clip.index })),
    )
  }

  private buildQuickPromptAudit(request: AnalyzeQuickPromptRequest): string {
    const kindLabel = request.kind === 'image' ? 'Criar imagem' : 'Animar / Lipsync'
    const intent =
      request.intent === 'clean'
        ? 'Priorize limpar redundâncias e unir restrições equivalentes. Ainda reporte incoerências.'
        : 'Analise a coerência do conjunto. Problemas específicos importam mais que a nota.'
    return [
      'Você é um auditor de prompts de imagem/vídeo musical. NÃO crie um prompt novo do zero.',
      'O compositor local já montou o prompt. Você só audita e, se preciso, devolve uma versão corrigida.',
      intent,
      'Responda só no schema JSON pedido, em português do Brasil.',
      '',
      'Regras da correção:',
      '- preserve a intenção original',
      '- não invente cena nova, personagem, instrumento, ambiente ou elementos',
      '- corrija só incoerências, contradições e clareza',
      '- remova redundâncias literais e semânticas (ex.: a mesma restrição dita 2 ou 3 vezes)',
      '',
      'Verifique obrigatoriamente:',
      '1. COERÊNCIA: combinações incompatíveis entre performance, contexto, lipsync e texto do prompt.',
      '   - Performance Plateia + contexto "No palco" → aviso: plateia deveria estar na área do público.',
      '   - Baterista + lipsync ligado → aviso: não existe vocal principal.',
      '   - Banda sem cantor + prompt com "the singer" → erro.',
      '   - Guitarrista sozinho + instruções de mouth/lipsync → erro.',
      '2. LIPSYNC: se for cantor, o prompt deve manter rosto e boca visíveis, evitar perfil extremo e obstrução por microfone, e usar enquadramento adequado.',
      '   Para guitarrista sozinho, baterista, banda sem cantor e plateia: NÃO exigir singer lip sync.',
      '3. CÂMERA: profissional e fisicamente plausível. Alertar orbit, 360, circular camera movement, spinning, movimentos impossíveis, câmera excessivamente rápida, vários movimentos incompatíveis no mesmo take, câmera incompatível com a ação.',
      '4. PRESERVAÇÃO: identidade, rosto, roupa, instrumento, cenário, iluminação, número de pessoas. Detectar instruções que contradizem a imagem de referência.',
      '5. REDUNDÂNCIA: frases repetidas e restrições equivalentes (não só repetição literal).',
      '6. CONTRADIÇÕES internas (ex.: locked camera + lateral tracking; preserve exact composition + dramatically change framing; audience only + singer in foreground).',
      '',
      `Tipo: ${kindLabel}`,
      `Performance: ${request.performance}`,
      request.action ? `Ação: ${request.action}` : '',
      request.framing ? `Enquadramento: ${request.framing}` : '',
      request.camera ? `Câmera: ${request.camera}` : '',
      request.context ? `Contexto: ${request.context}` : '',
      `Lipsync: ${request.lipSync ? 'ligado' : 'desligado'}`,
      request.target ? `Destino/modelo: ${request.target}` : '',
      request.purpose ? `Finalidade: ${request.purpose}` : '',
      '',
      'Prompt final:',
      request.prompt.trim(),
    ]
      .filter((line) => line !== '')
      .join('\n')
  }

  async runMediaStructuredPrompt(opts: {
    schemaFile: string
    schema: object
    prompt: string
    invalidMessage: string
    timeoutMs?: number
    printTimeout?: string
    model?: string | null
    effort?: string | null
    addDirs?: string[]
    settingsFile?: string
    skipPermissions?: boolean
  }): Promise<Record<string, unknown>> {
    return this.runStructuredPrompt(opts)
  }

  /**
   * Modo endurecido exclusivo do Atlas AI Studio:
   * - PROÍBE `--dangerously-skip-permissions`.
   * - Restringe `cwd` a um diretório isolado de trabalho (nunca `os.homedir()`).
   * - Exige que qualquer `--add-dir` esteja estritamente contido em `allowedProjectRoot` ou `allowedImageDirs`.
   * - Suporta injeção de `mcpServers` efêmera por sessão via plugin isolado em `<sessionWorkdir>/.agents/plugins/atlas/`
   *   + `--settings` temporário com allow-rule restrita ao servidor da sessão (ZERO mutação em `~/.gemini`, ZERO segredos em argv)
   *   e retomada via `--resume`.
   */
  async runAiStudioStructuredStep(opts: {
    schemaFile: string
    schema: object
    prompt: string
    invalidMessage: string
    allowedProjectRoot?: string | null
    inspectSubdirs?: string[]
    /** Diretórios adicionais explicitamente autorizados para leitura de imagens/mídias (ex.: identidade do artista / assets do Editor). */
    allowedImageDirs?: string[]
    mcpServers?: Record<
      string,
      { command: string; args?: string[]; env?: Record<string, string> }
    >
    resumeConversationId?: string | null
    timeoutMs?: number
    printTimeout?: string
    model?: string | null
    effort?: string | null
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
    /** Fallback opcional quando o agente conclui o turno com texto limpo (sem JSON) após esgotar recuperação (ex.: após mutações MCP válidas no Editor). */
    fallbackOnProseAfterExhausted?: (ctx: {
      rawText: string
      conversationId: string | null
    }) => Record<string, unknown> | null
  }): Promise<Record<string, unknown>> {
    const safeAddDirs: string[] = []
    const seenAddDirs = new Set<string>()
    const homeResolved = path.resolve(os.homedir()).toLowerCase()
    const pushSafeAddDir = (resolvedDir: string) => {
      const normalized = path.resolve(resolvedDir)
      const key = normalized.toLowerCase()
      const parsed = path.parse(normalized)
      if (key === homeResolved || normalized.toLowerCase() === parsed.root.toLowerCase()) {
        throw new Error('Diretório raiz do usuário ou do sistema não pode ser exposto como workspace do AI Studio.')
      }
      if (!seenAddDirs.has(key)) {
        seenAddDirs.add(key)
        safeAddDirs.push(normalized)
      }
    }
    if (opts.inspectSubdirs && opts.inspectSubdirs.length > 0) {
      const rootRaw = opts.allowedProjectRoot?.trim()
      if (!rootRaw) {
        throw new Error('allowedProjectRoot é obrigatório para inspecionar diretórios no AI Studio.')
      }
      const resolvedRoot = path.resolve(rootRaw)
      if (resolvedRoot.toLowerCase() === homeResolved) {
        throw new Error('Diretório raiz do usuário não pode ser exposto como workspace do AI Studio.')
      }
      for (const candidate of opts.inspectSubdirs) {
        const resolved = path.isAbsolute(candidate)
          ? path.resolve(candidate)
          : path.resolve(resolvedRoot, candidate)
        const rel = path.relative(resolvedRoot, resolved)
        if (rel === '..' || rel.startsWith(`..${path.sep}`) || rel.startsWith('../') || path.isAbsolute(rel)) {
          throw new Error(`Diretório fora do escopo do projeto bloqueado para o agente: ${candidate}`)
        }
        pushSafeAddDir(resolved)
      }
    }
    if (opts.allowedImageDirs && opts.allowedImageDirs.length > 0) {
      for (const candidate of opts.allowedImageDirs) {
        const clean = String(candidate ?? '').trim()
        if (!clean) continue
        pushSafeAddDir(clean)
      }
    }

    return this.turnRegistry.run(opts.requestKey, async () => {
      const sessionWorkdir = path.join(
        getUserDataPath(),
        'antigravity',
        'ai-studio-workdir',
        `session-${randomUUID().slice(0, 8)}`,
      )
      mkdirSync(path.join(sessionWorkdir, '.git'), { recursive: true })

      const binary = this.status.runtimePath || (await this.locateBinary())
      if (!binary) {
        throw new Error('Antigravity CLI (`agy`) não encontrado. Vincule o caminho em Configurações.')
      }

      try {
        let sessionSettingsFile: string | undefined
        if (opts.mcpServers && Object.keys(opts.mcpServers).length > 0) {
          const pluginName = AGY_MCP_PLUGIN_NAME
          const pluginDir = path.join(sessionWorkdir, '.agents', 'plugins', pluginName)
          mkdirSync(pluginDir, { recursive: true, mode: 0o700 })
          writeFileSync(
            path.join(pluginDir, 'plugin.json'),
            JSON.stringify({ name: pluginName }, null, 2),
            { encoding: 'utf8', mode: 0o600 },
          )
          const allowRules: string[] = []
          for (const serverKey of Object.keys(opts.mcpServers)) {
            if (!/^[a-zA-Z0-9_-]{1,80}$/.test(serverKey)) {
              throw new Error(`ANTIGRAVITY_INVALID_MCP_SERVER_NAME: Nome de servidor MCP inválido "${serverKey}".`)
            }
            const namespaced = `${pluginName}_${serverKey}`
            allowRules.push(
              `mcp(${namespaced}/*)`,
              `mcp(${namespaced}:*)`,
              `mcp(${namespaced})`,
            )
          }
          writeFileSync(
            path.join(pluginDir, 'mcp_config.json'),
            JSON.stringify({ mcpServers: opts.mcpServers }, null, 2),
            { encoding: 'utf8', mode: 0o600 },
          )
          sessionSettingsFile = path.join(sessionWorkdir, 'atlas-session-settings.json')
          writeFileSync(
            sessionSettingsFile,
            JSON.stringify({ permissions: { allow: allowRules } }, null, 2),
            { encoding: 'utf8', mode: 0o600 },
          )
        }

        return await this.runStructuredPrompt({
          schemaFile: opts.schemaFile,
          schema: opts.schema,
          prompt: opts.prompt,
          invalidMessage: opts.invalidMessage,
          timeoutMs: opts.timeoutMs,
          printTimeout: opts.printTimeout,
          model: opts.model,
          effort: opts.effort,
          addDirs: safeAddDirs,
          settingsFile: sessionSettingsFile,
          skipPermissions: false,
          sandboxed: true,
          cwd: sessionWorkdir,
          resumeConversationId: opts.resumeConversationId ?? undefined,
          requestKey: opts.requestKey,
          signal: opts.signal,
          onStatus: opts.onStatus,
          validateResult: opts.validateResult,
          trackLiveness: opts.trackLiveness ?? true,
          inactivityTimeoutMs: opts.inactivityTimeoutMs,
          softStillRunningMs: opts.softStillRunningMs,
          heartbeatIntervalMs: opts.heartbeatIntervalMs,
          maxWallClockMs: opts.maxWallClockMs,
          maxResumeAttempts: opts.maxResumeAttempts ?? 1,
          maxFreshRetries: opts.maxFreshRetries ?? 1,
          retryBackoffMs: opts.retryBackoffMs,
          enforceTimeout: opts.enforceTimeout,
          fallbackOnProseAfterExhausted: opts.fallbackOnProseAfterExhausted,
          _alreadyDeduplicated: true,
        })
      } finally {
        if (existsSync(sessionWorkdir)) {
          try {
            rmSync(sessionWorkdir, { recursive: true, force: true })
          } catch {
            // No Windows, processos filhos recém-encerrados podem manter handle EBUSY brevemente.
            const cleanupTimer = setTimeout(() => {
              try {
                if (existsSync(sessionWorkdir)) {
                  rmSync(sessionWorkdir, { recursive: true, force: true })
                }
              } catch {
                /* melhor esforço */
              }
            }, 1_500)
            cleanupTimer.unref?.()
          }
        }
      }
    })
  }

  /**
   * Executa um turno conversacional livre com ferramentas MCP anexadas (sem `--json-schema`),
   * reutilizando o mesmo isolamento efêmero de plugin/permissões/sandbox do AI Studio.
   */
  async runAgenticChatTurn(opts: {
    prompt: string
    allowedImageDirs?: string[]
    mcpServers?: Record<
      string,
      { command: string; args?: string[]; env?: Record<string, string> }
    >
    resumeConversationId?: string | null
    timeoutMs?: number
    inactivityTimeoutMs?: number
    maxWallClockMs?: number
    maxResumeAttempts?: number
    model?: string | null
    effort?: string | null
    signal?: AbortSignal
    onTextDelta?: (delta: string) => void
    onStepLabel?: (label: string) => void
  }): Promise<{ text: string; conversationId: string | null; modelUsed: string | null; tokenUsage?: ProviderTokenUsage | null }> {
    const safeAddDirs: string[] = []
    const seenAddDirs = new Set<string>()
    const homeResolved = path.resolve(os.homedir()).toLowerCase()
    for (const candidate of opts.allowedImageDirs ?? []) {
      const clean = String(candidate ?? '').trim()
      if (!clean) continue
      const normalized = path.resolve(clean)
      const key = normalized.toLowerCase()
      const parsed = path.parse(normalized)
      if (key === homeResolved || key === parsed.root.toLowerCase()) continue
      if (!seenAddDirs.has(key) && existsSync(normalized)) {
        seenAddDirs.add(key)
        safeAddDirs.push(normalized)
      }
    }

    const sessionWorkdir = path.join(
      getUserDataPath(),
      'antigravity',
      'editor-chat-workdir',
      `chat-${randomUUID().slice(0, 8)}`,
    )
    mkdirSync(path.join(sessionWorkdir, '.git'), { recursive: true })

    const binary = this.status.runtimePath || (await this.locateBinary())
    if (!binary) {
      throw new Error('Antigravity CLI (`agy`) não encontrado. Vincule o caminho em Configurações.')
    }
    this.loadSession()

    try {
      let sessionSettingsFile: string | undefined
      const hasMcp = Boolean(opts.mcpServers && Object.keys(opts.mcpServers).length > 0)
      if (hasMcp && opts.mcpServers) {
        const pluginName = AGY_MCP_PLUGIN_NAME
        const pluginDir = path.join(sessionWorkdir, '.agents', 'plugins', pluginName)
        mkdirSync(pluginDir, { recursive: true, mode: 0o700 })
        writeFileSync(
          path.join(pluginDir, 'plugin.json'),
          JSON.stringify({ name: pluginName }, null, 2),
          { encoding: 'utf8', mode: 0o600 },
        )
        const allowRules: string[] = []
        for (const serverKey of Object.keys(opts.mcpServers)) {
          if (!/^[a-zA-Z0-9_-]{1,80}$/.test(serverKey)) {
            throw new Error(`ANTIGRAVITY_INVALID_MCP_SERVER_NAME: Nome de servidor MCP inválido "${serverKey}".`)
          }
          const namespaced = `${pluginName}_${serverKey}`
          allowRules.push(
            `mcp(${namespaced}/*)`,
            `mcp(${namespaced}:*)`,
            `mcp(${namespaced})`,
          )
        }
        writeFileSync(
          path.join(pluginDir, 'mcp_config.json'),
          JSON.stringify({ mcpServers: opts.mcpServers }, null, 2),
          { encoding: 'utf8', mode: 0o600 },
        )
        sessionSettingsFile = path.join(sessionWorkdir, 'atlas-session-settings.json')
        writeFileSync(
          sessionSettingsFile,
          JSON.stringify({ permissions: { allow: allowRules } }, null, 2),
          { encoding: 'utf8', mode: 0o600 },
        )
      }

      const run = this.resolveAntigravityRun({ model: opts.model, effort: opts.effort })
      const timeoutMs =
        typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
          ? Math.round(opts.timeoutMs)
          : 180_000
      const inactivityTimeoutMs =
        typeof opts.inactivityTimeoutMs === 'number' &&
        Number.isFinite(opts.inactivityTimeoutMs) &&
        opts.inactivityTimeoutMs > 0
          ? Math.round(opts.inactivityTimeoutMs)
          : hasMcp
            ? Math.min(timeoutMs, 12 * 60 * 1000)
            : undefined
      const maxWallClockMs =
        typeof opts.maxWallClockMs === 'number' &&
        Number.isFinite(opts.maxWallClockMs) &&
        opts.maxWallClockMs > 0
          ? Math.round(opts.maxWallClockMs)
          : inactivityTimeoutMs
            ? Math.max(timeoutMs, inactivityTimeoutMs)
            : undefined
      const maxResumeAttempts =
        typeof opts.maxResumeAttempts === 'number' &&
        Number.isFinite(opts.maxResumeAttempts) &&
        opts.maxResumeAttempts >= 0
          ? Math.floor(opts.maxResumeAttempts)
          : hasMcp
            ? 1
            : 0

      const buildArgs = (
        useStreamJson: boolean,
        resumeId: string | null,
        attemptTimeoutMs: number,
      ): string[] => {
        const args: string[] = [
          '--output-format',
          useStreamJson ? 'stream-json' : 'json',
          '--print-timeout',
          // Em stream-json, o SilentProcessManager aplica supervisão determinística (inatividade + teto),
          // evitando corrida com o timer interno do CLI e preservando o conversation_id para --resume.
          useStreamJson ? '0' : `${Math.max(15, Math.ceil(attemptTimeoutMs / 1000))}s`,
          '--sandbox',
        ]
        if (sessionSettingsFile) args.push('--settings', sessionSettingsFile)
        if (resumeId?.trim()) args.push('--resume', resumeId.trim())
        if (run.model) args.push('--model', run.model)
        if (run.effort) args.push('--effort', run.effort)
        for (const dir of safeAddDirs) args.push('--add-dir', dir)
        return args
      }

      let liveConversationId: string | null = opts.resumeConversationId?.trim() || null
      let resumeMode: 'interrupted' | 'empty_response' = 'interrupted'

      for (let attempt = 0; attempt <= maxResumeAttempts; attempt += 1) {
        const isResume = attempt > 0
        const effectiveResumeId = isResume ? liveConversationId : opts.resumeConversationId?.trim() || null
        const attemptPrompt = !isResume
          ? opts.prompt
          : resumeMode === 'empty_response'
            ? [
                'Você concluiu as ferramentas anteriores, mas não entregou uma resposta textual final ao usuário.',
                'Resuma agora em português o que foi feito na timeline e nos arquivos produzidos, sem repetir ferramentas já concluídas.',
              ].join(' ')
            : [
                'A execução anterior foi interrompida antes de você concluir e responder ao usuário.',
                'Continue exatamente de onde parou nesta mesma conversa, reaproveitando integralmente as ferramentas e arquivos já produzidos (não repita renderizações ou análises já concluídas).',
                'Aplique as alterações pendentes na timeline (se ainda não tiver aplicado) e entregue agora a resposta final clara em português.',
              ].join(' ')

        const attemptTimeoutMs = isResume ? Math.min(timeoutMs, 10 * 60 * 1000) : timeoutMs
        const attemptInactivityMs = inactivityTimeoutMs
          ? Math.min(inactivityTimeoutMs, attemptTimeoutMs)
          : undefined
        const attemptWallClockMs = maxWallClockMs
          ? isResume
            ? Math.min(maxWallClockMs, attemptTimeoutMs)
            : maxWallClockMs
          : undefined

        let lineBuffer = ''
        let lastEmittedStep = ''
        const onStdoutChunk = (chunk: string) => {
          lineBuffer += chunk
          const lines = lineBuffer.split(/\r?\n/)
          lineBuffer = lines.pop() ?? ''
          for (const rawLine of lines) {
            const trimmed = rawLine.trim()
            if (!trimmed.startsWith('{')) continue
            try {
              const ev = JSON.parse(trimmed) as Record<string, unknown>
              const desc = describeAgyStreamEvent(ev)
              if (desc.conversationId) {
                liveConversationId = desc.conversationId
              }
              if (desc.stepLabel && desc.stepLabel !== lastEmittedStep) {
                lastEmittedStep = desc.stepLabel
                try { opts.onStepLabel?.(desc.stepLabel) } catch { /* melhor esforço */ }
              }
              const deltaText = extractAgyStreamDeltaText(ev)
              if (deltaText) {
                try { opts.onTextDelta?.(deltaText) } catch { /* melhor esforço */ }
              }
            } catch {
              /* linha parcial ignorada */
            }
          }
        }

        const execOpts = (streamEnabled: boolean) => ({
          inputStdin: attemptPrompt,
          signal: opts.signal,
          ...(attemptInactivityMs ? { inactivityTimeoutMs: attemptInactivityMs } : {}),
          ...(attemptWallClockMs ? { maxWallClockMs: attemptWallClockMs } : {}),
          ...(streamEnabled ? { onStdoutChunk } : {}),
        })

        let useStreamJson = !this.streamJsonUnsupported
        let res = await this.runAgyPromptWithEffortFallback(
          binary,
          buildArgs(useStreamJson, effectiveResumeId, attemptTimeoutMs),
          attemptTimeoutMs,
          sessionWorkdir,
          execOpts(useStreamJson),
        )

        if (
          useStreamJson &&
          res.code !== 0 &&
          /invalid.*output[- ]format|unknown.*stream-json|unsupported.*stream-json/i.test(`${res.stdout}\n${res.stderr}`)
        ) {
          this.streamJsonUnsupported = true
          useStreamJson = false
          res = await this.runAgyPromptWithEffortFallback(
            binary,
            buildArgs(false, effectiveResumeId, attemptTimeoutMs),
            attemptTimeoutMs,
            sessionWorkdir,
            execOpts(false),
          )
        }

        if (opts.signal?.aborted || res.cancelled) {
          throw new Error('Execução do Antigravity cancelada pelo usuário.')
        }

        const parsed = parseAgyStreamOrJsonOutput(res.stdout)
        const envelope = parsed.terminalEnvelope
        if (parsed.conversationId) {
          liveConversationId = parsed.conversationId
        }
        const errorSurface = [envelope?.error ?? '', res.stderr].filter(Boolean).join('\n')
        if (res.code !== 0 && !res.timedOut && this.isAuthRequired(errorSurface)) {
          this.saveSession(false)
          this.setStatus({
            authState: 'not_authenticated',
            runtimePath: binary,
            version: this.status.version,
            message: 'Entre com o Google em Configurações para usar o Antigravity.',
          })
          throw new Error('Antigravity precisa do login Google. Abra Configurações e toque em Entrar com o Google.')
        }

        const streamMissingTerminalResult = parsed.isStreamFormat && !parsed.hasTerminalResult
        const isPartialOrTimeout =
          Boolean(res.timedOut) ||
          isPartialOrInProgressSignature(errorSurface, envelope, {
            code: res.code,
            timedOut: res.timedOut,
            streamMissingTerminalResult,
          })

        const text =
          (typeof envelope?.response === 'string' && envelope.response.trim()) ||
          parsed.accumulatedText.trim() ||
          (!parsed.isStreamFormat && res.code === 0 ? res.stdout.trim() : '')

        if (
          text &&
          !isPartialOrTimeout &&
          envelope?.status !== 'ERROR' &&
          !envelope?.error &&
          (res.code === 0 || envelope?.status === 'SUCCESS')
        ) {
          if (envelope?.status === 'SUCCESS' || res.code === 0) {
            this.saveSession(true)
          }
          return {
            text,
            conversationId: liveConversationId,
            modelUsed: run.model || settingsRepository.get().defaultAntigravityModel || 'antigravity',
            tokenUsage: readProviderTokenUsage('antigravity', envelope?.usage),
          }
        }

        const missingResumeTarget =
          isResume && /conversation\s+["']?[^"'\s]+["']?\s+not found/i.test(errorSurface)
        const emptyCleanCompletion =
          !isPartialOrTimeout &&
          res.code === 0 &&
          !text &&
          envelope?.status !== 'ERROR' &&
          !errorSurface.trim()

        if (
          !missingResumeTarget &&
          !opts.signal?.aborted &&
          attempt < maxResumeAttempts &&
          liveConversationId &&
          (isPartialOrTimeout || emptyCleanCompletion)
        ) {
          resumeMode = emptyCleanCompletion ? 'empty_response' : 'interrupted'
          logger.warn('antigravity.agentic_chat.resuming', {
            attempt: attempt + 1,
            maxResumeAttempts,
            resumeMode,
            conversationId: liveConversationId,
            code: res.code,
            timedOut: Boolean(res.timedOut),
            timedOutReason: res.timedOutReason ?? null,
            elapsedMs: res.elapsedMs ?? null,
            streamMissingTerminalResult,
          })
          try {
            opts.onStepLabel?.('Retomando resposta do Antigravity na mesma sessão...')
          } catch {
            /* melhor esforço */
          }
          continue
        }

        logger.warn('antigravity.agentic_chat.failed', {
          attempt,
          code: res.code,
          timedOut: Boolean(res.timedOut),
          timedOutReason: res.timedOutReason ?? null,
          elapsedMs: res.elapsedMs ?? null,
          conversationId: liveConversationId,
          isStreamFormat: parsed.isStreamFormat,
          hasTerminalResult: parsed.hasTerminalResult,
          eventCount: parsed.eventCount,
          envelopeStatus: envelope?.status ?? null,
          envelopeError: envelope?.error ? String(envelope.error).slice(0, 240) : null,
          stderrPreview: res.stderr.trim().slice(0, 240),
        })

        if (res.timedOut) {
          if (res.timedOutReason === 'inactivity') {
            throw new Error(
              `Tempo limite de inatividade excedido (${formatAntigravityDurationPt(attemptInactivityMs ?? attemptTimeoutMs)}) sem resposta do Antigravity.`,
            )
          }
          throw new Error(
            `Tempo limite excedido (${formatAntigravityDurationPt(attemptWallClockMs ?? attemptTimeoutMs)}) antes de o Antigravity concluir a resposta.`,
          )
        }
        if (this.isCrashExit(res.code)) {
          throw new Error(`O processo Antigravity encerrou inesperadamente (código ${String(res.code)}).`)
        }
        throw new Error(
          envelope?.error ||
            res.stderr.trim() ||
            (streamMissingTerminalResult
              ? `O fluxo de resposta do Antigravity foi encerrado antes da conclusão (código ${String(res.code)}).`
              : `Antigravity não retornou resposta textual (código ${String(res.code)}).`),
        )
      }

      throw new Error('Antigravity não retornou resposta textual após tentativa de retomada.')
    } finally {
      if (existsSync(sessionWorkdir)) {
        try {
          rmSync(sessionWorkdir, { recursive: true, force: true })
        } catch {
          const cleanupTimer = setTimeout(() => {
            try {
              if (existsSync(sessionWorkdir)) rmSync(sessionWorkdir, { recursive: true, force: true })
            } catch {
              /* melhor esforço */
            }
          }, 1_500)
          cleanupTimer.unref?.()
        }
      }
    }
  }

  async readCliHelp(): Promise<string> {
    const binary = this.status.runtimePath || (await this.locateBinary())
    if (!binary) return ''
    const help = await this.runAgy(binary, ['--help'], 8000)
    return `${help.stdout}\n${help.stderr}`
  }

  private async runAgyPromptWithEffortFallback(
    binary: string,
    args: string[],
    timeoutMs: number,
    cwd?: string,
    execOpts?: {
      signal?: AbortSignal
      inputStdin?: string
      inactivityTimeoutMs?: number
      maxWallClockMs?: number
      softStillRunningMs?: number
      heartbeatIntervalMs?: number
      onStdoutChunk?: (chunk: string) => void
      onStderrChunk?: (chunk: string) => void
      onStillRunning?: (info: SilentRunStillRunningInfo) => void
      onHandle?: (handle: ManagedProcessHandle) => void
    },
  ): Promise<{
    code: number | null
    stdout: string
    stderr: string
    timedOut?: boolean
    timedOutReason?: 'wall_clock' | 'inactivity' | null
    cancelled?: boolean
    elapsedMs?: number
  }> {
    const first = execOpts
      ? await this.runAgy(binary, args, timeoutMs, cwd, execOpts)
      : await this.runAgy(binary, args, timeoutMs, cwd)
    const combined = `${first.stdout}\n${first.stderr}`
    if (args.includes('--effort') && isEffortConflict(combined)) {
      logger.warn('antigravity.effort_conflict.retry_without_effort', {
        hint: combined.trim().slice(0, 180),
      })
      const stripped = stripEffortFlag(args)
      return execOpts
        ? this.runAgy(binary, stripped, timeoutMs, cwd, execOpts)
        : this.runAgy(binary, stripped, timeoutMs, cwd)
    }
    return first
  }

  /** Pergunta ao agente e devolve o texto da resposta (sem modo de saída estruturada). */
  private async runFreeformPrompt(opts: {
    prompt: string
    timeoutMs?: number
    printTimeout?: string
    model?: string | null
    effort?: string | null
    addDirs?: string[]
    settingsFile?: string
    skipPermissions?: boolean
    signal?: AbortSignal
  }): Promise<{ text: string; envelope: Record<string, unknown> | null; stderr: string }> {
    const binary = this.status.runtimePath || (await this.locateBinary())
    if (!binary) {
      throw new Error('Antigravity CLI (`agy`) não encontrado. Vincule o caminho em Configurações.')
    }
    this.loadSession()
    const run = this.resolveAntigravityRun({ model: opts.model, effort: opts.effort })
    const args: string[] = ['--output-format', 'json', '--print-timeout', '0']
    if (run.model) args.push('--model', run.model)
    if (run.effort) args.push('--effort', run.effort)
    for (const dir of opts.addDirs ?? []) {
      if (dir.trim()) args.push('--add-dir', dir)
    }
    if (opts.skipPermissions && (opts.addDirs ?? []).length > 0) {
      args.push('--dangerously-skip-permissions')
    }

    // Prompt sempre via stdin (nunca em argv) para eliminar spawn ENAMETOOLONG no Windows.
    const result = await this.runAgyPromptWithEffortFallback(binary, args, 0, undefined, {
      inputStdin: opts.prompt,
      signal: opts.signal,
    })
    if (this.isAuthRequired(`${result.stdout}\n${result.stderr}`)) {
      this.saveSession(false)
      this.setStatus({
        authState: 'not_authenticated',
        runtimePath: binary,
        version: this.status.version,
        message: 'Entre com o Google em Configurações para usar o Antigravity.',
      })
      throw new Error('Antigravity precisa do login Google. Abra Configurações e toque em Entrar com o Google.')
    }
    const envelope = this.parseEnvelope(result.stdout) as unknown as Record<string, unknown> | null
    const response = envelope && typeof envelope.response === 'string' ? envelope.response : ''
    if (envelope && envelope.status === 'SUCCESS') {
      this.saveSession(true)
      if (!this.status.connected) {
        this.setStatus({
          authState: 'connected',
          authenticated: true,
          connected: true,
          runtimePath: binary,
          version: this.status.version,
          message: 'Pronto para usar com o Antigravity',
        })
      }
    }
    return { text: response || (envelope ? '' : result.stdout), envelope, stderr: result.stderr }
  }

  private async runStructuredPrompt(opts: {
    schemaFile: string
    schema: object
    prompt: string
    invalidMessage: string
    timeoutMs?: number
    printTimeout?: string
    model?: string | null
    effort?: string | null
    addDirs?: string[]
    settingsFile?: string
    skipPermissions?: boolean
    executionMode?: 'accept-edits' | 'auto' | 'plan'
    sandboxed?: boolean
    cwd?: string
    resumeConversationId?: string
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
    /** Quando true, aplica efetivamente `timeoutMs`/`printTimeout` em vez do modo ilimitado padrão de etapas longas do AI Studio. */
    enforceTimeout?: boolean
    fallbackOnProseAfterExhausted?: (ctx: {
      rawText: string
      conversationId: string | null
    }) => Record<string, unknown> | null
    _alreadyDeduplicated?: boolean
  }): Promise<Record<string, unknown>> {
    const execute = async (): Promise<Record<string, unknown>> => {
      let lastCleanProseCandidate: { rawText: string; conversationId: string | null } | null = null
      const binary = this.status.runtimePath || (await this.locateBinary())
      if (!binary) {
        throw new Error('Antigravity CLI (`agy`) não encontrado. Vincule o caminho em Configurações.')
      }
      this.loadSession()

      const schemaBaseDir = opts.cwd?.trim() || path.join(getUserDataPath(), 'antigravity')
      const schemaPath = path.join(schemaBaseDir, opts.schemaFile)
      mkdirSync(path.dirname(schemaPath), { recursive: true })
      writeFileSync(schemaPath, JSON.stringify(opts.schema), 'utf8')

      const run = this.resolveAntigravityRun({ model: opts.model, effort: opts.effort })
      const trackLiveness = opts.trackLiveness === true
      const enforce = opts.enforceTimeout === true
      // Etapas longas do AI Studio aguardam conclusão sem corte por relógio, salvo quando `enforceTimeout: true` (ex.: Editor AI Director).
      const baseTimeoutMs =
        enforce && typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
          ? Math.round(opts.timeoutMs)
          : 0
      const inactivityTimeoutMs =
        enforce && typeof opts.inactivityTimeoutMs === 'number' && Number.isFinite(opts.inactivityTimeoutMs) && opts.inactivityTimeoutMs > 0
          ? Math.round(opts.inactivityTimeoutMs)
          : undefined
      const softStillRunningMs =
        opts.softStillRunningMs ?? (trackLiveness ? 45_000 : undefined)
      const heartbeatIntervalMs =
        opts.heartbeatIntervalMs ?? (trackLiveness ? 20_000 : undefined)
      const maxWallClockMs =
        enforce && typeof opts.maxWallClockMs === 'number' && Number.isFinite(opts.maxWallClockMs) && opts.maxWallClockMs > 0
          ? Math.round(opts.maxWallClockMs)
          : undefined
      const effectivePrintTimeout =
        enforce && typeof opts.printTimeout === 'string' && opts.printTimeout.trim()
          ? opts.printTimeout.trim()
          : baseTimeoutMs > 0
            ? `${Math.max(1, Math.ceil(baseTimeoutMs / 1000))}s`
            : '0'

      const buildArgs = (params: {
        useStreamJson: boolean
        resumeId: string | null
      }): string[] => {
        const args: string[] = [
          '--output-format',
          params.useStreamJson ? 'stream-json' : 'json',
          '--json-schema',
          schemaPath,
          '--print-timeout',
          effectivePrintTimeout,
        ]
        if (opts.executionMode) {
          args.push('--mode', opts.executionMode)
        }
        if (opts.sandboxed) {
          args.push('--sandbox')
        }
        if (opts.settingsFile?.trim()) {
          args.push('--settings', opts.settingsFile.trim())
        }
        if (params.resumeId) {
          args.push('--resume', params.resumeId)
        }
        if (run.model) args.push('--model', run.model)
        if (run.effort) args.push('--effort', run.effort)
        for (const dir of opts.addDirs ?? []) {
          if (dir.trim()) args.push('--add-dir', dir)
        }
        if (opts.skipPermissions && (opts.addDirs ?? []).length > 0) {
          args.push('--dangerously-skip-permissions')
        }
        // Prompt é sempre entregue via stdin (evita spawn ENAMETOOLONG do limite de 32 KB do Windows).
        return args
      }

      try {
        const tracked = await runTrackedAiTurn<Record<string, unknown>>({
        provider: 'antigravity',
        requestKey: opts.requestKey,
        signal: opts.signal,
        maxResumeAttempts: opts.maxResumeAttempts ?? 1,
        maxFreshRetries: opts.maxFreshRetries ?? (trackLiveness ? 1 : 0),
        retryBackoffMs: opts.retryBackoffMs,
        onStatus: opts.onStatus,
        executeAttempt: async ({ mode, resumeConversationId, emitStatus }): Promise<
          AiTurnAttemptOutcome<Record<string, unknown>>
        > => {
          const effectiveResumeId =
            mode === 'resume'
              ? resumeConversationId
              : mode === 'initial'
                ? (opts.resumeConversationId ?? null)
                : null

          const promptText =
            mode === 'resume' && effectiveResumeId
              ? [
                  'A execução anterior foi interrompida ou encerrada antes da entrega da resposta final no formato JSON.',
                  'Continue exatamente de onde parou nesta mesma conversa, aproveitando integralmente o trabalho e as ferramentas já executados (sem repetir mutações já aplicadas).',
                  'Entregue agora a resposta COMPLETA e final estritamente no schema JSON solicitado, sem truncamentos nem omissões.',
                ].join(' ')
              : opts.prompt

          const attemptStartMs = Date.now()
          let liveConversationId: string | null = effectiveResumeId
          let latestStepLabel: string | null = null
          let lineBuffer = ''
          let activeHandle: ManagedProcessHandle | null = null
          let inStillProcessingState = false

          const handleStdoutChunk = (chunk: string) => {
            lineBuffer += chunk
            const lines = lineBuffer.split(/\r?\n/)
            lineBuffer = lines.pop() ?? ''
            for (const rawLine of lines) {
              const trimmed = rawLine.trim()
              if (!trimmed.startsWith('{')) continue
              try {
                const event = JSON.parse(trimmed) as Record<string, unknown>
                if (!event || typeof event !== 'object' || Array.isArray(event)) continue
                const desc = describeAgyStreamEvent(event)
                if (desc.conversationId) liveConversationId = desc.conversationId
                if (desc.stepLabel) {
                  latestStepLabel = desc.stepLabel
                  activeHandle?.updateProgress(desc.stepLabel)
                  emitStatus({
                    phase: inStillProcessingState ? 'still_processing' : 'running',
                    conversationId: liveConversationId,
                    elapsedMs: Date.now() - attemptStartMs,
                    lastActivityAgoMs: 0,
                    activeStepLabel: desc.stepLabel,
                    message: inStillProcessingState
                      ? `A IA continua processando: ${desc.stepLabel}`
                      : desc.stepLabel,
                    confirmedStillProcessing: true,
                  })
                } else if (desc.conversationId && (event.event === 'init' || event.type === 'init')) {
                  emitStatus({
                    phase: 'running',
                    conversationId: liveConversationId,
                    elapsedMs: Date.now() - attemptStartMs,
                    lastActivityAgoMs: 0,
                    activeStepLabel: 'Sessão iniciada',
                    message: 'Sessão da IA iniciada — acompanhando processamento...',
                    confirmedStillProcessing: true,
                  })
                }
              } catch {
                /* linha parcial ou texto comum ignorado */
              }
            }
          }

          const execOpts = {
            inputStdin: promptText,
            ...(trackLiveness || opts.signal || opts.onStatus
              ? {
                  signal: opts.signal,
                  inactivityTimeoutMs,
                  maxWallClockMs,
                  softStillRunningMs,
                  heartbeatIntervalMs,
                  onStdoutChunk: handleStdoutChunk,
                  onHandle: (h: ManagedProcessHandle) => {
                    activeHandle = h
                  },
                  onStillRunning: (info: SilentRunStillRunningInfo) => {
                    inStillProcessingState = true
                    const msg = latestStepLabel
                      ? `A IA continua processando (${latestStepLabel})`
                      : 'A IA continua processando esta etapa — aguardando a resposta completa...'
                    info.updateProgress(msg)
                    emitStatus({
                      phase: 'still_processing',
                      conversationId: liveConversationId,
                      elapsedMs: info.elapsedMs,
                      lastActivityAgoMs: info.lastActivityAgoMs,
                      activeStepLabel: latestStepLabel,
                      message: msg,
                      confirmedStillProcessing: info.alive,
                    })
                  },
                }
              : {}),
          }

          let useStreamJson = Boolean(trackLiveness && !this.streamJsonUnsupported)
          let result = await this.runAgyPromptWithEffortFallback(
            binary,
            buildArgs({ useStreamJson, resumeId: effectiveResumeId }),
            baseTimeoutMs,
            opts.cwd,
            execOpts,
          )

          if (
            useStreamJson &&
            result.code !== 0 &&
            /invalid.*output[- ]format|unknown.*stream-json|unsupported.*stream-json/i.test(
              `${result.stdout}\n${result.stderr}`,
            )
          ) {
            this.streamJsonUnsupported = true
            useStreamJson = false
            logger.warn('antigravity.stream_json.fallback_to_json', {
              hint: `${result.stderr}\n${result.stdout}`.trim().slice(0, 180),
            })
            result = await this.runAgyPromptWithEffortFallback(
              binary,
              buildArgs({ useStreamJson: false, resumeId: effectiveResumeId }),
              baseTimeoutMs,
              opts.cwd,
              execOpts,
            )
          }

          if (opts.signal?.aborted || result.cancelled) {
            return {
              kind: 'paused',
              reason: 'Produção pausada pelo usuário.',
              conversationId: liveConversationId,
            }
          }

          const parsed = parseAgyStreamOrJsonOutput(result.stdout)
          const envelope = parsed.terminalEnvelope
          const conversationId = parsed.conversationId ?? liveConversationId ?? null
          const streamMissingTerminalResult = parsed.isStreamFormat && !parsed.hasTerminalResult
          const hasCleanTerminalSuccess =
            result.code === 0 &&
            !result.timedOut &&
            parsed.hasTerminalResult &&
            envelope?.status !== 'ERROR'

          // Superfície estrita de erros do CLI: evita falsos positivos em transcrições stream-json,
          // saídas de ferramentas MCP ou prosa/JSON válidos (ex.: "não encontrado", "sign in").
          const errorSurfaceParts = [envelope?.error ?? '', result.stderr]
          if (!parsed.hasTerminalResult && !parsed.isStreamFormat && !result.timedOut && result.code !== 0) {
            errorSurfaceParts.push(result.stdout)
          }
          const errorSurfaceText = errorSurfaceParts.filter(Boolean).join('\n')

          if (!hasCleanTerminalSuccess && this.isAuthRequired(errorSurfaceText)) {
            this.saveSession(false)
            this.setStatus({
              authState: 'not_authenticated',
              runtimePath: binary,
              version: this.status.version,
              message: 'Entre com o Google em Configurações para usar o Antigravity.',
            })
            return {
              kind: 'non_retryable_error',
              reason: 'Antigravity precisa do login Google. Abra Configurações e toque em Entrar com o Google.',
              conversationId,
              error: new Error(
                'Antigravity precisa do login Google. Abra Configurações e toque em Entrar com o Google.',
              ),
            }
          }

          // Se tentamos --resume e a conversa não existe mais, falha transitória para liberar retentativa limpa
          if (
            mode === 'resume' &&
            /conversation\s+["']?[^"'\s]+["']?\s+not found/i.test(errorSurfaceText)
          ) {
            return {
              kind: 'transient_failure',
              reason: envelope?.error || result.stderr.trim() || 'Sessão anterior não encontrada para retomada.',
              conversationId: null,
            }
          }

          // NUNCA aceitar resposta parcial, truncada ou com print_timeout / turn still in progress.
          // Avaliado ANTES de isNonRetryableAiError para que timeouts com saída parcial recuperem via --resume.
          if (
            isPartialOrInProgressSignature(errorSurfaceText, envelope, {
              code: result.code,
              timedOut: result.timedOut,
              streamMissingTerminalResult,
            })
          ) {
            const partialReason =
              envelope?.error ||
              (result.timedOut
                ? result.timedOutReason === 'inactivity'
                  ? 'A execução do Antigravity ficou sem atividade e foi encerrada antes da resposta completa.'
                  : 'Tempo máximo de segurança atingido antes da conclusão da resposta do Antigravity.'
                : streamMissingTerminalResult
                  ? 'O fluxo de resposta do Antigravity foi encerrado antes da entrega final (resposta parcial).'
                  : result.stderr.trim() || 'O Antigravity interrompeu o turno com resposta parcial.')
            logger.warn('antigravity.structured_prompt.partial_detected', {
              requestKey: opts.requestKey ?? null,
              mode,
              conversationId,
              code: result.code,
              timedOut: Boolean(result.timedOut),
              timedOutReason: result.timedOutReason ?? null,
              finishedReason: envelope?.finished_reason ?? null,
              reason: partialReason.slice(0, 200),
            })
            return {
              kind: 'partial_in_progress',
              reason: partialReason,
              conversationId,
              partialText: envelope?.response || parsed.accumulatedText,
            }
          }

          if (this.isCrashExit(result.code) || (!hasCleanTerminalSuccess && isNonRetryableAiError(errorSurfaceText, result.code))) {
            const msg =
              envelope?.error ||
              result.stderr.trim() ||
              (this.isCrashExit(result.code)
                ? `O processo Antigravity encerrou inesperadamente (código ${String(result.code)}).`
                : opts.invalidMessage)
            logger.warn('antigravity.structured_prompt.non_retryable', {
              schemaFile: opts.schemaFile,
              requestKey: opts.requestKey ?? null,
              mode,
              code: result.code,
              conversationId,
              reason: msg.slice(0, 240),
            })
            return {
              kind: 'non_retryable_error',
              reason: msg,
              conversationId,
              error: new Error(msg),
            }
          }

          const isCliEnvelope = Boolean(
            envelope &&
              ('conversation_id' in envelope ||
                'session_id' in envelope ||
                'status' in envelope ||
                'response' in envelope ||
                'finished_reason' in envelope ||
                'type' in envelope),
          )

          if (isCliEnvelope && envelope?.status === 'ERROR') {
            const reason = envelope.error || result.stderr.trim() || opts.invalidMessage
            if (isRecoverableAiErrorMessage(reason)) {
              return { kind: 'transient_failure', reason, conversationId }
            }
            return {
              kind: 'non_retryable_error',
              reason,
              conversationId,
              error: new Error(reason),
            }
          }

          const structured =
            envelope?.structured_output && typeof envelope.structured_output === 'object'
              ? (envelope.structured_output as Record<string, unknown>)
              : isCliEnvelope
                ? typeof envelope?.response === 'string' && envelope.response.trim()
                  ? this.extractJsonObject(envelope.response)
                  : envelope?.response && typeof envelope.response === 'object'
                    ? (envelope.response as Record<string, unknown>)
                    : null
                : this.extractJsonObject(result.stdout)

          if (!structured) {
            const reason = envelope?.error || result.stderr.trim() || opts.invalidMessage
            const rawProse =
              typeof envelope?.response === 'string' && envelope.response.trim()
                ? envelope.response.trim()
                : parsed.accumulatedText.trim()
            if (hasCleanTerminalSuccess && rawProse) {
              lastCleanProseCandidate = { rawText: rawProse, conversationId }
            }
            logger.warn('antigravity.structured_prompt.invalid_output', {
              schemaFile: opts.schemaFile,
              requestKey: opts.requestKey ?? null,
              mode,
              code: result.code,
              timedOut: Boolean(result.timedOut),
              isStreamFormat: parsed.isStreamFormat,
              hasTerminalResult: parsed.hasTerminalResult,
              eventCount: parsed.eventCount,
              hasEnvelope: Boolean(envelope),
              envelopeStatus: envelope?.status ?? null,
              envelopeError: envelope?.error ? String(envelope.error).slice(0, 240) : null,
              stderrPreview: result.stderr.trim().slice(0, 240),
              stdoutTail: result.stdout.trim().slice(-240),
            })
            // Se o agente concluiu o turno com sucesso (ex.: após ferramentas MCP) mas respondeu em prosa,
            // retoma a MESMA conversa via --resume para formatar o JSON sem descartar o trabalho já feito.
            if (conversationId && hasCleanTerminalSuccess && mode !== 'resume') {
              return {
                kind: 'partial_in_progress',
                reason,
                conversationId,
                partialText: rawProse,
              }
            }
            if (trackLiveness || isRecoverableAiErrorMessage(reason)) {
              return { kind: 'transient_failure', reason, conversationId }
            }
            return {
              kind: 'non_retryable_error',
              reason,
              conversationId,
              error: new Error(reason),
            }
          }

          if (opts.validateResult) {
            const check = opts.validateResult(structured)
            if (!check.valid) {
              if (check.recoverable === false) {
                return {
                  kind: 'non_retryable_error',
                  reason: check.reason,
                  conversationId,
                  error: new Error(check.reason),
                }
              }
              return conversationId
                ? { kind: 'partial_in_progress', reason: check.reason, conversationId }
                : { kind: 'transient_failure', reason: check.reason, conversationId: null }
            }
          }

          this.saveSession(true)
          this.setStatus({
            authState: 'connected',
            authenticated: true,
            connected: true,
            runtimePath: binary,
            version: this.status.version,
            message: 'Pronto para usar com o Antigravity',
          })

          return {
            kind: 'completed',
            value: structured,
            conversationId,
          }
        },
      })

        return tracked.value
      } catch (err) {
        if (
          !opts.signal?.aborted &&
          !(err instanceof Error && err.name === 'AiTurnPausedError') &&
          opts.fallbackOnProseAfterExhausted &&
          lastCleanProseCandidate
        ) {
          const recovered = opts.fallbackOnProseAfterExhausted(lastCleanProseCandidate)
          if (recovered && typeof recovered === 'object' && !Array.isArray(recovered)) {
            this.saveSession(true)
            return recovered
          }
        }
        throw err
      }
    }

    if (opts._alreadyDeduplicated || !opts.requestKey) {
      return execute()
    }
    return this.turnRegistry.run(opts.requestKey, execute)
  }

  private async finishLogin(loginId: string, binary: string) {
    if (this.currentLoginId !== loginId) return
    this.clearLoginTimers()
    this.currentLoginId = null
    const version = this.status.version || (await this.readVersion(binary))
    this.saveSession(true, version)
    this.setStatus({
      authState: 'connected',
      authenticated: true,
      connected: true,
      version,
      runtimePath: binary,
      message: 'Conta Google vinculada',
    })
    logger.info('antigravity.login.success', { loginId, storageMode: this.storageMode })
  }

  private async pollLogin(loginId: string, binary: string) {
    if (this.currentLoginId !== loginId || this.authProbeInflight) return
    this.authProbeInflight = true
    try {
      if (await this.probeLoggedInAnyMode(binary)) {
        await this.finishLogin(loginId, binary)
      }
    } finally {
      this.authProbeInflight = false
    }
  }

  private writeLoginScript(binary: string): string {
    const dir = path.join(getUserDataPath(), 'antigravity')
    mkdirSync(dir, { recursive: true })
    const scriptPath = path.join(dir, 'login-google.cmd')
    const content = [
      '@echo off',
      'chcp 65001 >nul',
      'title Antigravity - Login Google',
      'echo.',
      'echo  Atlas Studio — login Google no Antigravity',
      'echo  O navegador deve abrir sozinho. Entre com sua conta Google.',
      'echo  Se pedir um codigo, cole nesta janela.',
      'echo  Depois volte ao Atlas e toque em "Ja entrei com o Google".',
      'echo.',
      'set GEMINI_FORCE_FILE_STORAGE=true',
      `cd /d "${os.homedir()}"`,
      `"${binary}"`,
      'echo.',
      'echo Login encerrado. Voce ja pode fechar esta janela.',
    ].join('\r\n')
    writeFileSync(scriptPath, content, 'utf8')
    return scriptPath
  }

  private hasStoredToken(): boolean {
    if (existsSync(this.tokenFilePath())) return true
    const dir = path.join(os.homedir(), '.gemini', 'antigravity-cli')
    if (!existsSync(dir)) return false
    try {
      return readdirSync(dir).some((name) => /oauth-token|oauth_token|credentials/i.test(name))
    } catch {
      return false
    }
  }

  private isAuthRequired(text: string): boolean {
    return /authentication required|not authenticated|sign in|login required/i.test(text)
  }

  private async probeLoggedIn(binary: string, quick = false): Promise<boolean> {
    if (this.hasStoredToken()) return true
    const result = await this.runAgy(binary, ['models'], quick ? 8_000 : 12_000)
    const combined = `${result.stdout}\n${result.stderr}`
    if (this.isAuthRequired(combined)) return false
    return result.code === 0 && /[a-z0-9._-]{3,}/i.test(result.stdout)
  }

  private async probeLoggedInAnyMode(binary: string): Promise<boolean> {
    if (this.hasStoredToken()) {
      this.storageMode = 'file'
      return true
    }
    const original = this.storageMode
    const modes: Array<'file' | 'system'> = original === 'file' ? ['file', 'system'] : ['system', 'file']
    for (const mode of modes) {
      this.storageMode = mode
      if (await this.probeLoggedIn(binary, true)) {
        return true
      }
    }
    this.storageMode = original
    return false
  }

  private resolveAntigravityRun(override?: { model?: string | null; effort?: string | null }) {
    const settings = settingsRepository.get()
    const resolved = resolveRunConfig({
      overrideModel: override?.model,
      overrideEffort: override?.effort,
      defaultModel: settings.defaultAntigravityModel,
      defaultEffort: settings.defaultAntigravityEffort,
    })
    // Modelos do agy cujo ID já embute o esforço (ex.: gemini-4-hydrogen-high)
    // entram em conflito com a flag --effort e fazem o CLI retornar erro imediato.
    if (resolved.model && modelHasEmbeddedEffort(resolved.model)) {
      return { ...resolved, effort: null }
    }
    return resolved
  }

  private sessionFilePath(): string {
    return path.join(getUserDataPath(), 'antigravity', 'session.json')
  }

  /** Lê o estado de conexão salvo pelo Atlas (útil quando o agy guarda o token no cofre do Windows). */
  private loadSession(force = false) {
    if (this.sessionLoaded && !force) return
    this.sessionLoaded = true
    try {
      const file = this.sessionFilePath()
      if (!existsSync(file)) return
      const data = JSON.parse(readFileSync(file, 'utf8')) as {
        storageMode?: string
        connected?: boolean
        version?: string | null
      }
      if (data.storageMode === 'file' || data.storageMode === 'system') {
        this.storageMode = data.storageMode
        this.savedStorageMode = data.storageMode
      }
      this.sessionConnected = data.connected === true
      this.savedVersion = typeof data.version === 'string' && data.version.trim() ? data.version.trim() : null
    } catch {
      /* arquivo ilegível: segue sem sessão salva */
    }
  }

  /** Salva a conexão para o Atlas lembrar que está logado ao fechar e abrir novamente. */
  private saveSession(connected: boolean, version?: string | null) {
    const nextVersion = version !== undefined ? version : (this.status.version ?? this.savedVersion)
    if (
      this.sessionConnected === connected &&
      this.savedStorageMode === this.storageMode &&
      this.savedVersion === nextVersion
    ) {
      return
    }
    try {
      const file = this.sessionFilePath()
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(
        file,
        JSON.stringify({
          storageMode: this.storageMode,
          connected,
          version: nextVersion ?? null,
          savedAt: new Date().toISOString(),
        }),
        'utf8',
      )
      this.sessionConnected = connected
      this.savedStorageMode = this.storageMode
      this.savedVersion = nextVersion ?? null
    } catch (error) {
      logger.warn('antigravity.session.save_failed', {
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  private tokenFilePath(): string {
    return path.join(os.homedir(), '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
  }

  private agyEnv(): NodeJS.ProcessEnv {
    const env = buildSanitizedAgentCliEnv(process.env, {
      preservePatterns: [/^GEMINI_/i, /^GOOGLE_/i, /^AGY_/i, /^ANTIGRAVITY_/i],
      stripExactCaseInsensitive: ['SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'],
    })
    if (this.storageMode === 'file') {
      env.GEMINI_FORCE_FILE_STORAGE = process.env.GEMINI_FORCE_FILE_STORAGE || 'true'
    } else {
      delete env.GEMINI_FORCE_FILE_STORAGE
    }
    return env
  }

  private clearLoginTimers() {
    if (this.loginPollTimer) {
      clearInterval(this.loginPollTimer)
      this.loginPollTimer = null
    }
    if (this.loginTimeout) {
      clearTimeout(this.loginTimeout)
      this.loginTimeout = null
    }
  }

  private setStatus(partial: Partial<AntigravityStatus> & { authState: AntigravityStatus['authState'] }) {
    this.status = this.buildStatus(partial)
    this.emitState()
  }

  private emitState() {
    const win = this.getWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.antigravity.authStateChanged, this.status)
    }
  }

  private async locateBinary(): Promise<string | null> {
    if (this.locatedBinary !== undefined) return this.locatedBinary

    this.prependWindowsAgyPath()
    const settings = settingsRepository.get()
    const saved = settings.antigravityBinaryPath?.trim()
    const fromPath = await this.findInPath()
    const candidates = [
      saved,
      process.env.AGY_PATH,
      process.env.ANTIGRAVITY_PATH,
      ...this.knownInstallPaths(),
      fromPath,
    ].filter((item, index, list): item is string => Boolean(item) && list.indexOf(item) === index)

    for (const candidate of candidates) {
      if (!existsSync(candidate) || !this.looksLikeAgy(candidate)) continue
      this.locatedBinary = candidate
      return candidate
    }
    this.locatedBinary = null
    return null
  }

  private looksLikeAgy(candidate: string): boolean {
    const base = path.basename(candidate).toLowerCase()
    return base === 'agy.exe' || base === 'agy' || base === 'agy.cmd' || base === 'agy.bat'
  }

  private rememberBinaryPath(binary: string) {
    try {
      const current = settingsRepository.get().antigravityBinaryPath?.trim()
      if (!current) settingsRepository.update({ antigravityBinaryPath: binary })
    } catch {
      /* ignore */
    }
  }

  private isCrashExit(code: number | null): boolean {
    if (code == null) return false
    return code === -1073741819 || code === 3221225477
  }

  private prependWindowsAgyPath() {
    if (process.platform !== 'win32') return
    const localAgy = path.join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin')
    const current = process.env.PATH ?? ''
    if (localAgy && existsSync(localAgy) && !current.toLowerCase().includes(localAgy.toLowerCase())) {
      process.env.PATH = `${localAgy};${current}`
    }
  }

  private knownInstallPaths(): string[] {
    const local = process.env.LOCALAPPDATA ?? ''
    const profile = process.env.USERPROFILE ?? ''
    const home = process.env.HOME ?? profile
    const paths = [
      path.join(local, 'agy', 'bin', 'agy.exe'),
      path.join(local, 'Programs', 'Antigravity', 'agy.exe'),
      path.join(local, 'Programs', 'antigravity', 'agy.exe'),
      path.join(local, 'antigravity', 'agy.exe'),
      path.join(profile, '.local', 'bin', 'agy.exe'),
      path.join(profile, '.gemini', 'antigravity-cli', 'agy.exe'),
      path.join(home, '.local', 'bin', 'agy'),
      path.join(home, '.gemini', 'antigravity-cli', 'agy'),
      '/usr/local/bin/agy',
      '/opt/homebrew/bin/agy',
    ]

    const standalone = path.join(profile, '.gemini', 'antigravity-cli')
    if (existsSync(standalone)) {
      try {
        for (const name of readdirSync(standalone)) {
          paths.push(path.join(standalone, name, 'agy.exe'), path.join(standalone, name, 'agy'))
        }
      } catch {
        /* ignore */
      }
    }
    return paths.filter(Boolean)
  }

  private findInPath(): Promise<string | null> {
    return silentProcessManager.findExecutableOnPath(['agy'])
  }

  private async readVersion(binary: string): Promise<string | null> {
    const result = await this.runAgy(binary, ['--version'], 8000)
    const text = `${result.stdout}\n${result.stderr}`.trim()
    const match = text.match(/\d+\.\d+(\.\d+)?/)
    if (result.code === 0 || match) return match?.[0] ?? text.split(/\r?\n/)[0] ?? null
    return null
  }

  private parseEnvelope(stdout: string): {
    status?: string
    response?: string
    error?: string
    structured_output?: unknown
  } | null {
    const trimmed = stdout.trim()
    if (!trimmed) return null
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      if (parsed && typeof parsed === 'object') {
        return parsed as {
          status?: string
          response?: string
          error?: string
          structured_output?: unknown
        }
      }
    } catch {
      const start = trimmed.indexOf('{')
      const end = trimmed.lastIndexOf('}')
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(trimmed.slice(start, end + 1)) as {
            status?: string
            response?: string
            error?: string
            structured_output?: unknown
          }
        } catch {
          return null
        }
      }
    }
    return null
  }

  private extractJsonObject(text: string): Record<string, unknown> | null {
    const trimmed = text.trim()
    if (!trimmed) return null

    const tryParseObject = (raw: string): Record<string, unknown> | null => {
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>
        }
      } catch {
        return null
      }
      return null
    }

    // 1. Tenta o texto inteiro diretamente
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const direct = tryParseObject(trimmed)
      if (direct) return direct
    }

    // 2. Prioriza blocos markdown ```json ... ``` (do último para o primeiro)
    const fencedMatches: string[] = []
    const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi
    let match: RegExpExecArray | null
    while ((match = fenceRe.exec(trimmed)) !== null) {
      if (match[1]?.trim()) fencedMatches.push(match[1].trim())
    }
    for (let i = fencedMatches.length - 1; i >= 0; i -= 1) {
      const parsed = tryParseObject(fencedMatches[i]!)
      if (parsed) return parsed
    }

    // 3. Varredura de objetos balanceados { ... } (respeitando strings JSON) do último para o primeiro
    const candidates: string[] = []
    let depth = 0
    let startIdx = -1
    let inString = false
    let escaped = false
    for (let i = 0; i < trimmed.length; i += 1) {
      const ch = trimmed[i]!
      if (inString) {
        if (escaped) {
          escaped = false
        } else if (ch === '\\') {
          escaped = true
        } else if (ch === '"') {
          inString = false
        }
        continue
      }
      if (ch === '"') {
        inString = true
      } else if (ch === '{') {
        if (depth === 0) startIdx = i
        depth += 1
      } else if (ch === '}') {
        if (depth > 0) {
          depth -= 1
          if (depth === 0 && startIdx >= 0) {
            candidates.push(trimmed.slice(startIdx, i + 1))
            startIdx = -1
          }
        }
      }
    }
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      const parsed = tryParseObject(candidates[i]!)
      if (parsed) return parsed
    }

    // 4. Fallback legado
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    return tryParseObject(trimmed.slice(start, end + 1))
  }

  private describeAgyInvocation(args: string[]): {
    category: InternalProcessCategory
    label: string
    trackInMonitor: boolean
  } {
    const first = (args[0] || '').toLowerCase()
    const joined = args.join(' ').toLowerCase()
    if (first === '--version' || first === 'models' || first === '--help') {
      return { category: 'antigravity', label: `Antigravity CLI (${first})`, trackInMonitor: false }
    }
    if (first === 'mcp') {
      return { category: 'mcp', label: `Antigravity MCP (${args[1] || 'config'})`, trackInMonitor: true }
    }
    if (joined.includes('visual-qc') || joined.includes('reference-qc')) {
      return { category: 'qc_agent', label: 'Antigravity · QC Visual IA', trackInMonitor: true }
    }
    if (joined.includes('art-direction')) {
      return { category: 'antigravity', label: 'Antigravity · Direção de Arte', trackInMonitor: true }
    }
    if (joined.includes('concept')) {
      return { category: 'antigravity', label: 'Antigravity · Conceitos Criativos', trackInMonitor: true }
    }
    if (joined.includes('sheet-vision')) {
      return { category: 'antigravity', label: 'Antigravity · Análise Semântica de Prancha', trackInMonitor: true }
    }
    if (joined.includes('responda exatamente: ok')) {
      return { category: 'antigravity', label: 'Antigravity · Verificação de Sessão', trackInMonitor: false }
    }
    return { category: 'antigravity', label: 'Antigravity · Agente IA', trackInMonitor: true }
  }

  private async runAgy(
    binary: string,
    args: string[],
    timeoutMs: number,
    cwd?: string,
    execOpts?: {
      signal?: AbortSignal
      inputStdin?: string
      inactivityTimeoutMs?: number
      maxWallClockMs?: number
      softStillRunningMs?: number
      heartbeatIntervalMs?: number
      onStdoutChunk?: (chunk: string) => void
      onStderrChunk?: (chunk: string) => void
      onStillRunning?: (info: SilentRunStillRunningInfo) => void
      onHandle?: (handle: ManagedProcessHandle) => void
    },
  ): Promise<{
    code: number | null
    stdout: string
    stderr: string
    timedOut?: boolean
    timedOutReason?: 'wall_clock' | 'inactivity' | null
    cancelled?: boolean
    elapsedMs?: number
  }> {
    const meta = this.describeAgyInvocation(args)
    const res = await silentProcessManager.runManaged({
      command: binary,
      args,
      cwd: cwd || os.homedir(),
      env: this.agyEnv(),
      timeoutMs,
      inputStdin: execOpts?.inputStdin,
      inactivityTimeoutMs: execOpts?.inactivityTimeoutMs,
      maxWallClockMs: execOpts?.maxWallClockMs,
      softStillRunningMs: execOpts?.softStillRunningMs,
      heartbeatIntervalMs: execOpts?.heartbeatIntervalMs,
      onStdoutChunk: execOpts?.onStdoutChunk,
      onStderrChunk: execOpts?.onStderrChunk,
      onStillRunning: execOpts?.onStillRunning,
      onHandle: execOpts?.onHandle,
      signal: execOpts?.signal,
      category: meta.category,
      label: meta.label,
      agentOrService: 'Antigravity CLI',
      stageLabel: 'Executando agente em segundo plano...',
      trackInMonitor: meta.trackInMonitor,
      maxCaptureChars: 2 * 1024 * 1024,
    })
    return {
      code: res.code,
      stdout: res.stdout,
      stderr: res.stderr,
      timedOut: res.timedOut,
      timedOutReason: res.timedOutReason,
      cancelled: res.cancelled,
      elapsedMs: res.elapsedMs,
    }
  }

  private buildStatus(partial: Partial<AntigravityStatus> & { authState: AntigravityStatus['authState'] }): AntigravityStatus {
    const connected = partial.connected ?? partial.authState === 'connected'
    return {
      connected,
      authenticated: partial.authenticated ?? connected,
      authState: partial.authState,
      version: partial.version ?? null,
      runtimePath: partial.runtimePath ?? null,
      message: partial.message ?? '',
      lastCheckedAt: new Date().toISOString(),
    }
  }
}
