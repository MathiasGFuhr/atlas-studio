/**
 * Etapa 8B — Gerenciador de turnos do chat do AI Director (processo principal).
 *
 * O handler IPC devolve o ack em milissegundos (mensagem do usuário gravada e turno
 * aceito); a execução real roda depois, fora do ciclo do `invoke`, emitindo eventos
 * de ciclo de vida para o renderer. Cada turno tem AbortController próprio
 * (cancelamento), deduplicação por `clientMessageId` e métricas de latência por etapa.
 */

import type {
  ActiveChatTurnSnapshot,
  ChatTurnEvent,
  ChatTurnLatencyMetrics,
  ChatTurnRoute,
  ChatTurnStage,
  EditorChatAction,
} from '../../../shared/editor/editorChatTurn'
import { CHAT_TURN_STAGE_LABELS, newChatTurnId } from '../../../shared/editor/editorChatTurn'
import { trackEditorExecution } from './EditorExecutionFence'
import type { DirectorToolExecutionRecord } from '../../../shared/creativeEngine/sessionContracts'

/** Contexto entregue ao executor da rota. */
export interface ChatTurnExecutionContext {
  turnId: string
  projectId: string
  clientMessageId: string
  signal: AbortSignal
  /** Atualiza a etapa visível (fase `processing`). */
  stage: (stage: ChatTurnStage, message?: string | null) => void
  /** Entrega um trecho de texto (fase `streaming`). */
  delta: (text: string) => void
  /** Marcos de latência. */
  mark: (mark: 'context_ready' | 'provider_ready' | 'first_token') => void
  setProvider: (provider: string | null) => void
}

export interface ChatTurnOutcome {
  status: 'completed' | 'cancelled' | 'error'
  text?: string | null
  error?: string | null
  result?: Record<string, unknown> | null
  previewReceipts?: DirectorToolExecutionRecord[]
}

export interface ChatTurnStartInput {
  projectId: string
  clientMessageId: string
  userText: string
  action?: EditorChatAction
  route: ChatTurnRoute
  receivedAtMs: number
  clientSentAtEpochMs?: number | null
  execute: (ctx: ChatTurnExecutionContext) => Promise<ChatTurnOutcome>
  /** Chamado quando o turno é cancelado (ex.: cancelar sessão supervisionada). */
  onCancel?: () => void
}

interface ActiveTurn {
  snapshot: ActiveChatTurnSnapshot
  controller: AbortController
  onCancel?: () => void
  marks: Partial<Record<'context_ready' | 'provider_ready' | 'first_token', number>>
  provider: string | null
  pendingDelta: string
  flushTimer: ReturnType<typeof setTimeout> | null
  terminal: boolean
}

export interface ChatTurnManagerOptions {
  emit: (event: ChatTurnEvent) => void
  onLatency?: (metrics: ChatTurnLatencyMetrics & { turnId: string; projectId: string; status: string }) => void
  now?: () => number
  /** Janela de agregação de deltas (evita um IPC por token). */
  deltaFlushMs?: number
}

const RECENT_TURN_MEMORY = 200

export class EditorChatTurnManager {
  private readonly active = new Map<string, ActiveTurn>()
  /** clientMessageId → turnId (dedup de reenvio, inclusive após o término). */
  private readonly recentByClientId = new Map<string, string>()
  private readonly emitFn: ChatTurnManagerOptions['emit']
  private readonly onLatency?: ChatTurnManagerOptions['onLatency']
  private readonly now: () => number
  private readonly deltaFlushMs: number

  constructor(options: ChatTurnManagerOptions) {
    this.emitFn = options.emit
    this.onLatency = options.onLatency
    this.now = options.now ?? (() => performance.now())
    this.deltaFlushMs = options.deltaFlushMs ?? 40
  }

  getActiveTurn(projectId: string): ActiveChatTurnSnapshot | null {
    for (const turn of this.active.values()) {
      if (turn.snapshot.projectId === projectId && !turn.terminal) return { ...turn.snapshot }
    }
    return null
  }

  findTurnIdByClientMessageId(clientMessageId: string): string | null {
    return this.recentByClientId.get(clientMessageId) ?? null
  }

  /**
   * Registra o turno e agenda a execução para depois do retorno do handler IPC.
   * Retorna o `turnId` imediatamente.
   */
  start(input: ChatTurnStartInput): string {
    const turnId = newChatTurnId()
    const controller = new AbortController()
    const turn: ActiveTurn = {
      snapshot: {
        turnId,
        projectId: input.projectId,
        clientMessageId: input.clientMessageId,
        route: input.route,
        phase: 'processing',
        stage: 'accepted',
        message: CHAT_TURN_STAGE_LABELS.accepted,
        partialText: '',
        userText: input.userText,
        ...(input.action ? { action: input.action } : {}),
        startedAtEpochMs: Date.now(),
      },
      controller,
      onCancel: input.onCancel,
      marks: {},
      provider: null,
      pendingDelta: '',
      flushTimer: null,
      terminal: false,
    }
    this.active.set(turnId, turn)
    this.rememberClientId(input.clientMessageId, turnId)

    const ipcTransitMs =
      typeof input.clientSentAtEpochMs === 'number' && Number.isFinite(input.clientSentAtEpochMs)
        ? Math.max(0, Math.round(Date.now() - input.clientSentAtEpochMs - (this.now() - input.receivedAtMs)))
        : null

    const ctx: ChatTurnExecutionContext = {
      turnId,
      projectId: input.projectId,
      clientMessageId: input.clientMessageId,
      signal: controller.signal,
      stage: (stage, message) => {
        if (turn.terminal) return
        turn.snapshot.stage = stage
        turn.snapshot.message = message ?? CHAT_TURN_STAGE_LABELS[stage]
        this.emit(turn, {
          phase: turn.snapshot.phase === 'streaming' ? 'streaming' : 'processing',
          stage,
          message: turn.snapshot.message,
        })
      },
      delta: (text) => {
        if (turn.terminal || !text) return
        if (turn.marks.first_token == null) turn.marks.first_token = this.now()
        turn.snapshot.partialText += text
        turn.snapshot.phase = 'streaming'
        turn.pendingDelta += text
        if (!turn.flushTimer) {
          turn.flushTimer = setTimeout(() => this.flushDelta(turn), this.deltaFlushMs)
        }
      },
      mark: (mark) => {
        if (turn.marks[mark] == null) turn.marks[mark] = this.now()
      },
      setProvider: (provider) => {
        turn.provider = provider
      },
    }

    // Execução fora do ciclo do invoke: o ack volta antes de qualquer trabalho pesado.
    const releaseExecution = trackEditorExecution(input.projectId, turnId)
    setImmediate(() => {
      if (turn.terminal) { releaseExecution(); return }
      ctx.stage('preparing_context')
      void Promise.resolve()
        .then(() => input.execute(ctx))
        .then(
          (outcome) => { releaseExecution(); this.finish(turn, input, ipcTransitMs, outcome) },
          (error: unknown) => {
            releaseExecution()
            this.finish(turn, input, ipcTransitMs, {
              status: controller.signal.aborted ? 'cancelled' : 'error',
              error: error instanceof Error ? error.message : String(error),
            })
          },
        )
    })
    return turnId
  }

  /** Cancela o turno ativo do projeto (ou o turno informado). */
  cancel(input: { projectId?: string; turnId?: string }): boolean {
    const turn = input.turnId
      ? this.active.get(input.turnId)
      : [...this.active.values()].find((t) => t.snapshot.projectId === input.projectId && !t.terminal)
    if (!turn || turn.terminal) return false
    turn.controller.abort()
    try {
      turn.onCancel?.()
    } catch {
      /* melhor esforço */
    }
    // Encerra a bolha imediatamente: o executor pode demorar a observar o sinal.
    this.finish(turn, null, null, { status: 'cancelled', text: turn.snapshot.partialText || null })
    return true
  }

  private flushDelta(turn: ActiveTurn): void {
    if (turn.flushTimer) {
      clearTimeout(turn.flushTimer)
      turn.flushTimer = null
    }
    if (!turn.pendingDelta) return
    const delta = turn.pendingDelta
    turn.pendingDelta = ''
    this.emit(turn, { phase: 'streaming', delta })
  }

  private finish(
    turn: ActiveTurn,
    input: ChatTurnStartInput | null,
    ipcTransitMs: number | null,
    outcome: ChatTurnOutcome,
  ): void {
    if (turn.terminal) return
    this.flushDelta(turn)
    turn.terminal = true
    const end = this.now()
    const receivedAt = input?.receivedAtMs ?? end
    const startRef = input?.receivedAtMs ?? null
    const metrics: ChatTurnLatencyMetrics = {
      route: turn.snapshot.route,
      provider: turn.provider,
      ipcTransitMs,
      ackMs: null,
      contextPrepMs: turn.marks.context_ready != null && startRef != null ? round(turn.marks.context_ready - startRef) : null,
      providerInitMs:
        turn.marks.provider_ready != null && turn.marks.context_ready != null
          ? round(turn.marks.provider_ready - turn.marks.context_ready)
          : null,
      firstTokenMs: turn.marks.first_token != null && startRef != null ? round(turn.marks.first_token - startRef) : null,
      totalMs: startRef != null ? round(end - receivedAt) : null,
    }
    const status = outcome.status
    turn.snapshot.phase = status
    this.emit(turn, {
      phase: status,
      stage: 'finalizing',
      text: outcome.text ?? (turn.snapshot.partialText || null),
      error: status === 'error' ? outcome.error || 'Falha desconhecida no turno.' : null,
      metrics,
      result: outcome.result ?? null,
    })
    if (input) {
      try {
        this.onLatency?.({ ...metrics, turnId: turn.snapshot.turnId, projectId: turn.snapshot.projectId, status })
      } catch {
        /* telemetria nunca derruba o turno */
      }
    }
    this.active.delete(turn.snapshot.turnId)
  }

  private emit(turn: ActiveTurn, partial: Omit<ChatTurnEvent, 'turnId' | 'projectId' | 'clientMessageId' | 'route' | 'at'>): void {
    try {
      this.emitFn({
        turnId: turn.snapshot.turnId,
        projectId: turn.snapshot.projectId,
        clientMessageId: turn.snapshot.clientMessageId,
        route: turn.snapshot.route,
        at: Date.now(),
        ...partial,
      })
    } catch {
      /* janela fechada: o histórico persistido continua consistente */
    }
  }

  private rememberClientId(clientMessageId: string, turnId: string): void {
    this.recentByClientId.set(clientMessageId, turnId)
    if (this.recentByClientId.size > RECENT_TURN_MEMORY) {
      const oldest = this.recentByClientId.keys().next().value
      if (oldest) this.recentByClientId.delete(oldest)
    }
  }
}

function round(value: number): number {
  return Math.max(0, Math.round(value))
}
