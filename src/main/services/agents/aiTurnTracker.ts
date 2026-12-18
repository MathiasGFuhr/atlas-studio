import { logger } from '../logging/logger'

export type AiTurnPhase =
  | 'running'
  | 'still_processing'
  | 'recovering'
  | 'retrying'
  | 'completed'
  | 'paused'
  | 'failed'

export interface AiTurnProgressEvent {
  phase: AiTurnPhase
  provider: 'antigravity' | 'codex' | string
  requestKey?: string | null
  conversationId?: string | null
  attempt: number
  maxAttempts: number
  elapsedMs: number
  lastActivityAgoMs?: number | null
  activeStepLabel?: string | null
  message: string
  /** Confirma que a execução da IA ainda está ativa (processo vivo / eventos / recuperação da mesma sessão). */
  confirmedStillProcessing: boolean
}

export interface ParsedAgyEnvelope {
  usage?: Record<string, unknown>
  conversation_id?: string
  session_id?: string
  status?: string
  response?: string
  error?: string
  finished_reason?: string
  reason?: string
  structured_output?: unknown
  type?: string
  step_type?: string
  tool_info?: { name?: string; tool_name?: string } | null
}

export interface ParsedAgyOutput {
  isStreamFormat: boolean
  conversationId: string | null
  hasTerminalResult: boolean
  terminalEnvelope: ParsedAgyEnvelope | null
  eventCount: number
  latestStepType: string | null
  latestStepLabel: string | null
  accumulatedText: string
}

export type AiTurnAttemptOutcome<T> =
  | {
      kind: 'completed'
      value: T
      conversationId?: string | null
    }
  | {
      kind: 'partial_in_progress'
      reason: string
      conversationId?: string | null
      partialText?: string
    }
  | {
      kind: 'transient_failure'
      reason: string
      conversationId?: string | null
    }
  | {
      kind: 'non_retryable_error'
      reason: string
      conversationId?: string | null
      error?: Error
    }
  | {
      kind: 'paused'
      reason: string
      conversationId?: string | null
    }

export class AiTurnPausedError extends Error {
  readonly isPaused = true
  constructor(message = 'Produção pausada pelo usuário.') {
    super(message)
    this.name = 'AiTurnPausedError'
  }
}

export class AiTurnExecutionError extends Error {
  readonly code:
    | 'PARTIAL_RESPONSE_UNRECOVERED'
    | 'AI_TURN_TIMEOUT'
    | 'AI_TURN_FAILED'
    | 'AI_NON_RETRYABLE'
  readonly recoveryExhausted: boolean
  readonly conversationId: string | null
  readonly attemptsExecuted: number

  constructor(
    message: string,
    opts: {
      code:
        | 'PARTIAL_RESPONSE_UNRECOVERED'
        | 'AI_TURN_TIMEOUT'
        | 'AI_TURN_FAILED'
        | 'AI_NON_RETRYABLE'
      recoveryExhausted: boolean
      conversationId?: string | null
      attemptsExecuted: number
    },
  ) {
    super(message)
    this.name = 'AiTurnExecutionError'
    this.code = opts.code
    this.recoveryExhausted = opts.recoveryExhausted
    this.conversationId = opts.conversationId ?? null
    this.attemptsExecuted = opts.attemptsExecuted
  }
}

export function isAiTurnPausedError(err: unknown): boolean {
  if (!err) return false
  if (err instanceof AiTurnPausedError) return true
  if (typeof err === 'object' && 'isPaused' in err && (err as { isPaused?: unknown }).isPaused === true) {
    return true
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /produção pausada pelo usuário|operação cancelada pelo usuário|geração cancelada/i.test(msg)
}

export function isAiRecoveryExhaustedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'recoveryExhausted' in err &&
      (err as { recoveryExhausted?: unknown }).recoveryExhausted === true,
  )
}

export function isPartialOrInProgressSignature(
  text: string,
  envelope?: ParsedAgyEnvelope | null,
  meta?: { code?: number | null; timedOut?: boolean; streamMissingTerminalResult?: boolean },
): boolean {
  if (meta?.timedOut) return true
  if (meta?.streamMissingTerminalResult) return true
  if (meta?.code === 3) return true

  const finishedReason = String(envelope?.finished_reason ?? envelope?.reason ?? '')
    .trim()
    .toLowerCase()
  if (
    finishedReason &&
    finishedReason !== 'stop' &&
    finishedReason !== 'completed' &&
    finishedReason !== 'complete' &&
    finishedReason !== 'success' &&
    finishedReason !== 'end_turn'
  ) {
    if (
      finishedReason === 'print_timeout' ||
      finishedReason === 'timeout' ||
      finishedReason === 'interrupted' ||
      finishedReason === 'partial' ||
      finishedReason === 'max_tokens' ||
      finishedReason === 'max_turns' ||
      finishedReason === 'cancelled' ||
      finishedReason === 'canceled'
    ) {
      return true
    }
  }

  const status = String(envelope?.status ?? '').trim().toUpperCase()
  if (status === 'PARTIAL' || status === 'TIMEOUT' || status === 'IN_PROGRESS' || status === 'INTERRUPTED') {
    return true
  }

  const combined = `${envelope?.error ?? ''}\n${text}`
  return /print[\s_-]?timeout|with the turn still in progress|the response is partial|response is partial|DEADLINE_EXCEEDED|turn still in progress|AGY_ERROR.*timeout/i.test(
    combined,
  )
}

export function isNonRetryableAiError(text: string, code?: number | null): boolean {
  if (code === -1073741819 || code === 3221225477) return true
  return /authentication required|not authenticated|sign in|login required|precisa do login google|não encontrado|enoent|invalid model selection|cannot be resolved|unknown flag|invalid schema|permission denied|account.*suspend/i.test(
    text,
  )
}

export function isRecoverableAiErrorMessage(text: string): boolean {
  if (isNonRetryableAiError(text)) return false
  return /print[\s_-]?timeout|turn still in progress|response is partial|DEADLINE_EXCEEDED|timeout|tempo limite|etimedout|econnreset|econnrefused|socket hang up|502|503|504|429|rate limit|temporarily unavailable|overloaded|resposta vazia|stream.*encerr|incompleto|não retornou.*json/i.test(
    text,
  )
}

const AGY_STREAM_EVENT_KINDS = new Set([
  'init',
  'step_update',
  'result',
  'message',
  'delta',
  'error',
])

function getAgyStreamEventKind(event: Record<string, unknown>): string {
  if (typeof event.event === 'string' && event.event.trim()) {
    return event.event.trim().toLowerCase()
  }
  if (typeof event.type === 'string' && event.type.trim()) {
    return event.type.trim().toLowerCase()
  }
  return ''
}

function unwrapAgyStreamPayload(
  event: Record<string, unknown>,
  kind: string,
): Record<string, unknown> {
  const topConvId =
    typeof event.conversation_id === 'string' && event.conversation_id.trim()
      ? event.conversation_id.trim()
      : typeof event.session_id === 'string' && event.session_id.trim()
        ? event.session_id.trim()
        : null

  const nestedKey =
    kind === 'result'
      ? 'result'
      : kind === 'step_update'
        ? 'step_update'
        : kind === 'init'
          ? 'init'
          : kind === 'error'
            ? 'error'
            : null

  if (nestedKey) {
    const nested = event[nestedKey]
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      const merged: Record<string, unknown> = { ...(nested as Record<string, unknown>) }
      if (topConvId && typeof merged.conversation_id !== 'string' && typeof merged.session_id !== 'string') {
        merged.conversation_id = topConvId
      }
      if (kind === 'error' && typeof merged.status !== 'string') {
        merged.status = 'ERROR'
      }
      return merged
    }
    if (kind === 'error' && typeof nested === 'string' && nested.trim()) {
      return {
        ...(topConvId ? { conversation_id: topConvId } : {}),
        status: 'ERROR',
        error: nested.trim(),
      }
    }
  }

  return event
}

export function describeAgyStreamEvent(event: Record<string, unknown>): {
  conversationId: string | null
  stepType: string | null
  stepLabel: string | null
  isTerminalResult: boolean
} {
  const kind = getAgyStreamEventKind(event)
  const payload = unwrapAgyStreamPayload(event, kind)
  const conversationId =
    typeof payload.conversation_id === 'string' && payload.conversation_id.trim()
      ? payload.conversation_id.trim()
      : typeof payload.session_id === 'string' && payload.session_id.trim()
        ? payload.session_id.trim()
        : typeof event.conversation_id === 'string' && event.conversation_id.trim()
          ? event.conversation_id.trim()
          : typeof event.session_id === 'string' && event.session_id.trim()
            ? event.session_id.trim()
            : null

  const stepType =
    typeof payload.step_type === 'string' && payload.step_type.trim()
      ? payload.step_type.trim().toLowerCase()
      : kind || null

  const toolInfo =
    payload.tool_info && typeof payload.tool_info === 'object'
      ? (payload.tool_info as Record<string, unknown>)
      : event.tool_info && typeof event.tool_info === 'object'
        ? (event.tool_info as Record<string, unknown>)
        : null
  const toolName =
    typeof toolInfo?.name === 'string'
      ? toolInfo.name
      : typeof toolInfo?.tool_name === 'string'
        ? toolInfo.tool_name
        : ''

  let stepLabel: string | null = null
  if (toolName) {
    if (/search|web|fetch|browse/i.test(toolName)) {
      stepLabel = 'Consultando referências cinematográficas na web...'
    } else {
      stepLabel = `Executando ferramenta da IA (${toolName})...`
    }
  } else if (stepType) {
    if (/thought|thinking|reason|plan/i.test(stepType)) {
      stepLabel = 'A IA está estruturando o raciocínio criativo...'
    } else if (/search|web/i.test(stepType)) {
      stepLabel = 'A IA está pesquisando referências audiovisuais...'
    } else if (/tool|function|call/i.test(stepType)) {
      stepLabel = 'A IA está executando uma etapa de apoio...'
    } else if (/response|message|delta|output|assistant/i.test(stepType)) {
      stepLabel = 'A IA está redigindo a resposta estruturada...'
    } else if (kind === 'init') {
      stepLabel = 'Sessão da IA iniciada — processando solicitação...'
    }
  }

  const isTerminalResult =
    kind === 'result' ||
    kind === 'error' ||
    (!kind &&
      ('status' in payload ||
        'structured_output' in payload ||
        'response' in payload ||
        'finished_reason' in payload))

  return {
    conversationId,
    stepType,
    stepLabel,
    isTerminalResult,
  }
}

/**
 * Faz o parse tanto de saída NDJSON (`--output-format stream-json`, suportando o formato real
 * `{"event":"result","result":{...}}` do `agy` CLI 1.5.22+ e o formato plano `{"type":"result",...}`)
 * quanto de envelope JSON único (`--output-format json`).
 */
export function parseAgyStreamOrJsonOutput(stdout: string): ParsedAgyOutput {
  const trimmed = stdout.trim()
  if (!trimmed) {
    return {
      isStreamFormat: false,
      conversationId: null,
      hasTerminalResult: false,
      terminalEnvelope: null,
      eventCount: 0,
      latestStepType: null,
      latestStepLabel: null,
      accumulatedText: '',
    }
  }

  // 1. Tenta parse como objeto JSON único (--output-format json ou 1 evento stream-json)
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const single = JSON.parse(trimmed) as Record<string, unknown>
      if (single && typeof single === 'object' && !Array.isArray(single)) {
        const desc = describeAgyStreamEvent(single)
        const kind = getAgyStreamEventKind(single)
        const isStreamEvent = Boolean(kind && AGY_STREAM_EVENT_KINDS.has(kind))
        const isTerminal = !isStreamEvent || kind === 'result' || kind === 'error'
        const payload = isTerminal ? unwrapAgyStreamPayload(single, kind) : null
        return {
          isStreamFormat: isStreamEvent,
          conversationId: desc.conversationId,
          hasTerminalResult: isTerminal,
          terminalEnvelope: payload ? (payload as ParsedAgyEnvelope) : null,
          eventCount: 1,
          latestStepType: desc.stepType,
          latestStepLabel: desc.stepLabel,
          accumulatedText: payload && typeof payload.response === 'string' ? payload.response : '',
        }
      }
    } catch {
      // Pode ser NDJSON com múltiplas linhas começando com '{' e terminando com '}'
    }
  }

  // 2. Parse linha-a-linha (NDJSON --output-format stream-json)
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  let conversationId: string | null = null
  let terminalEnvelope: ParsedAgyEnvelope | null = null
  let hasTerminalResult = false
  let eventCount = 0
  let latestStepType: string | null = null
  let latestStepLabel: string | null = null
  let isStreamFormat = false
  let accumulatedText = ''

  for (const line of lines) {
    if (!line.startsWith('{')) continue
    let parsed: Record<string, unknown> | null = null
    try {
      const raw = JSON.parse(line)
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        parsed = raw as Record<string, unknown>
      }
    } catch {
      continue
    }
    if (!parsed) continue
    eventCount += 1

    const kind = getAgyStreamEventKind(parsed)
    if (kind && AGY_STREAM_EVENT_KINDS.has(kind)) {
      isStreamFormat = true
    }

    const payload = unwrapAgyStreamPayload(parsed, kind)
    const desc = describeAgyStreamEvent(parsed)
    if (desc.conversationId) conversationId = desc.conversationId
    if (desc.stepType) latestStepType = desc.stepType
    if (desc.stepLabel) latestStepLabel = desc.stepLabel

    if (typeof payload.text_delta === 'string') {
      accumulatedText += payload.text_delta
    } else if (typeof payload.delta === 'string') {
      accumulatedText += payload.delta
    } else if (typeof payload.text === 'string' && kind !== 'result') {
      accumulatedText += payload.text
    }

    if (kind === 'result' || kind === 'error') {
      hasTerminalResult = true
      terminalEnvelope = payload as ParsedAgyEnvelope
    } else if (
      !isStreamFormat &&
      ('conversation_id' in parsed ||
        'status' in parsed ||
        'response' in parsed ||
        'structured_output' in parsed ||
        'finished_reason' in parsed)
    ) {
      hasTerminalResult = true
      terminalEnvelope = parsed as ParsedAgyEnvelope
    }
  }

  // 3. Fallback: um único objeto JSON cercado de logs de texto (modo legado json)
  if (eventCount === 0) {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(trimmed.slice(start, end + 1)) as ParsedAgyEnvelope
        if (parsed && typeof parsed === 'object') {
          const convId =
            typeof parsed.conversation_id === 'string'
              ? parsed.conversation_id
              : typeof parsed.session_id === 'string'
                ? parsed.session_id
                : null
          return {
            isStreamFormat: false,
            conversationId: convId,
            hasTerminalResult: true,
            terminalEnvelope: parsed,
            eventCount: 1,
            latestStepType: null,
            latestStepLabel: null,
            accumulatedText: typeof parsed.response === 'string' ? parsed.response : '',
          }
        }
      } catch {
        /* ignore */
      }
    }
  }

  return {
    isStreamFormat,
    conversationId,
    hasTerminalResult,
    terminalEnvelope,
    eventCount,
    latestStepType,
    latestStepLabel,
    accumulatedText,
  }
}

/**
 * Registro single-flight por chave lógica de solicitação para impedir chamadas duplicadas à IA
 * enquanto uma execução ou recuperação já está ativa.
 */
export class SingleFlightTurnRegistry {
  private readonly inFlight = new Map<string, Promise<unknown>>()

  has(key: string): boolean {
    return this.inFlight.has(key)
  }

  run<T>(key: string | null | undefined, factory: () => Promise<T>): Promise<T> {
    const normalized = key?.trim()
    if (!normalized) return factory()
    const existing = this.inFlight.get(normalized)
    if (existing) {
      logger.info('ai_turn.deduplicated_join', { requestKey: normalized })
      return existing as Promise<T>
    }
    let promise: Promise<T> | null = null
    promise = factory().finally(() => {
      if (this.inFlight.get(normalized) === promise) {
        this.inFlight.delete(normalized)
      }
    })
    this.inFlight.set(normalized, promise)
    return promise
  }
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) return Promise.reject(new AiTurnPausedError())
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AiTurnPausedError())
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new AiTurnPausedError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface RunTrackedAiTurnOptions<T> {
  provider: 'antigravity' | 'codex' | string
  requestKey?: string | null
  signal?: AbortSignal
  maxResumeAttempts?: number
  maxFreshRetries?: number
  retryBackoffMs?: number
  onStatus?: (event: AiTurnProgressEvent) => void
  /**
   * Executa uma tentativa única (nova ou retomando `resumeConversationId`).
   * A promessa só deve resolver/rejeitar DEPOIS que o processo/solicitação da IA terminou de fato.
   */
  executeAttempt: (ctx: {
    attempt: number
    maxAttempts: number
    mode: 'initial' | 'resume' | 'retry'
    resumeConversationId: string | null
    emitStatus: (patch: {
      phase: AiTurnPhase
      conversationId?: string | null
      elapsedMs: number
      lastActivityAgoMs?: number | null
      activeStepLabel?: string | null
      message: string
      confirmedStillProcessing: boolean
    }) => void
  }) => Promise<AiTurnAttemptOutcome<T>>
}

/**
 * Orquestra acompanhamento e recuperação controlada de uma solicitação de IA:
 * - Nunca aceita resposta parcial/interrompida como concluída;
 * - Aguarda confirmação real de encerramento antes de qualquer recuperação/retentativa;
 * - Tenta primeiro recuperar a mesma sessão (`resumeConversationId`) quando disponível;
 * - Limita retentativas e respeita pausa explícita (`AbortSignal`).
 */
export async function runTrackedAiTurn<T>(opts: RunTrackedAiTurnOptions<T>): Promise<{
  value: T
  conversationId: string | null
  attemptsExecuted: number
  recoveredFromPartial: boolean
}> {
  const maxResumeAttempts = Math.max(0, opts.maxResumeAttempts ?? 1)
  const maxFreshRetries = Math.max(0, opts.maxFreshRetries ?? 1)
  const maxAttempts = 1 + maxResumeAttempts + maxFreshRetries
  const retryBackoffMs = opts.retryBackoffMs ?? (process.env.VITEST ? 15 : 2_000)

  const startedAtMs = Date.now()
  let attempt = 0
  let resumeAttemptsUsed = 0
  let freshRetriesUsed = 0
  let activeConversationId: string | null = null
  let sawPartialResponse = false
  let lastReason = 'A IA não retornou uma resposta completa.'

  const emit = (ev: Omit<AiTurnProgressEvent, 'provider' | 'requestKey' | 'attempt' | 'maxAttempts'>) => {
    try {
      opts.onStatus?.({
        provider: opts.provider,
        requestKey: opts.requestKey ?? null,
        attempt: Math.max(1, attempt),
        maxAttempts,
        ...ev,
      })
    } catch {
      /* callback da UI/orquestrador não pode quebrar execução */
    }
  }

  let nextMode: 'initial' | 'resume' | 'retry' = 'initial'
  let nextResumeId: string | null = null

  while (attempt < maxAttempts) {
    if (opts.signal?.aborted) {
      emit({
        phase: 'paused',
        conversationId: activeConversationId,
        elapsedMs: Date.now() - startedAtMs,
        message: 'Execução pausada pelo usuário.',
        confirmedStillProcessing: false,
      })
      throw new AiTurnPausedError()
    }

    attempt += 1
    const mode = nextMode
    const resumeId = nextResumeId

    if (mode === 'resume') {
      emit({
        phase: 'recovering',
        conversationId: resumeId,
        elapsedMs: Date.now() - startedAtMs,
        message: 'A resposta anterior veio parcial. Retomando a mesma sessão da IA para recuperar a resposta completa...',
        confirmedStillProcessing: true,
      })
    } else if (mode === 'retry') {
      emit({
        phase: 'retrying',
        conversationId: activeConversationId,
        elapsedMs: Date.now() - startedAtMs,
        message: `Execução anterior encerrada sem conclusão. Iniciando retentativa controlada (${attempt}/${maxAttempts})...`,
        confirmedStillProcessing: false,
      })
    }

    const outcome = await opts.executeAttempt({
      attempt,
      maxAttempts,
      mode,
      resumeConversationId: resumeId,
      emitStatus: (patch) => {
        if (patch.conversationId) activeConversationId = patch.conversationId
        emit(patch)
      },
    })

    if (outcome.conversationId) {
      activeConversationId = outcome.conversationId
    }

    if (outcome.kind === 'completed') {
      emit({
        phase: 'completed',
        conversationId: activeConversationId,
        elapsedMs: Date.now() - startedAtMs,
        message: sawPartialResponse
          ? 'Resposta completa recuperada com sucesso.'
          : 'Resposta completa recebida da IA.',
        confirmedStillProcessing: false,
      })
      return {
        value: outcome.value,
        conversationId: activeConversationId,
        attemptsExecuted: attempt,
        recoveredFromPartial: sawPartialResponse,
      }
    }

    if (outcome.kind === 'paused' || opts.signal?.aborted) {
      emit({
        phase: 'paused',
        conversationId: activeConversationId,
        elapsedMs: Date.now() - startedAtMs,
        message: outcome.reason || 'Execução pausada pelo usuário.',
        confirmedStillProcessing: false,
      })
      throw new AiTurnPausedError(outcome.reason || 'Produção pausada pelo usuário.')
    }

    if (outcome.kind === 'non_retryable_error') {
      emit({
        phase: 'failed',
        conversationId: activeConversationId,
        elapsedMs: Date.now() - startedAtMs,
        message: outcome.reason,
        confirmedStillProcessing: false,
      })
      if (outcome.error) throw outcome.error
      throw new AiTurnExecutionError(outcome.reason, {
        code: 'AI_NON_RETRYABLE',
        recoveryExhausted: true,
        conversationId: activeConversationId,
        attemptsExecuted: attempt,
      })
    }

    lastReason = outcome.reason
    if (outcome.kind === 'partial_in_progress') {
      sawPartialResponse = true
      if (activeConversationId && resumeAttemptsUsed < maxResumeAttempts) {
        resumeAttemptsUsed += 1
        nextMode = 'resume'
        nextResumeId = activeConversationId
        await waitWithAbort(Math.min(retryBackoffMs, 1_500), opts.signal)
        continue
      }
    }

    // Execução anterior terminou (falha transitória ou recuperação de sessão esgotada): retentativa controlada
    if (freshRetriesUsed < maxFreshRetries) {
      freshRetriesUsed += 1
      nextMode = 'retry'
      nextResumeId = null
      await waitWithAbort(retryBackoffMs * freshRetriesUsed, opts.signal)
      continue
    }

    break
  }

  emit({
    phase: 'failed',
    conversationId: activeConversationId,
    elapsedMs: Date.now() - startedAtMs,
    message: lastReason,
    confirmedStillProcessing: false,
  })

  throw new AiTurnExecutionError(lastReason, {
    code: sawPartialResponse ? 'PARTIAL_RESPONSE_UNRECOVERED' : 'AI_TURN_FAILED',
    recoveryExhausted: true,
    conversationId: activeConversationId,
    attemptsExecuted: attempt,
  })
}
