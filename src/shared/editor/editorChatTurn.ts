/**
 * Etapa 8B — Turno de chat do AI Director com Optimistic UI.
 *
 * Contratos e funções PURAS compartilhadas entre o processo principal e o renderer:
 * - ciclo de vida explícito do envio (enviando → processando → streaming → concluído |
 *   cancelado | erro), independente do tempo de resposta do modelo;
 * - correlação por `clientMessageId` (gerado no renderer) para deduplicar e reconciliar a
 *   bolha otimista com a mensagem persistida;
 * - métricas de latência por etapa (IPC, contexto, inicialização do provedor, 1º token);
 * - classificação de consultas conversacionais simples (respondidas sem carregar a produção
 *   inteira nem abrir sessão MCP).
 */

import type { EditorConversationMessage } from './editorConversation'
import { NO_ATLAS_VIDEO_BRANDING_RULE } from './brandPolicy'
import type { EditorTimeline } from './types'
import type { VoiceAudioMeta } from '../voice/voiceInput'

/** Fase visível do turno. `sending` existe só no renderer (antes do ack do IPC). */
export type ChatTurnPhase = 'sending' | 'processing' | 'streaming' | 'completed' | 'cancelled' | 'error'

/** Etapa interna de `processing`, exibida em linguagem humana na bolha pendente. */
export type ChatTurnStage =
  | 'accepted'
  | 'preparing_context'
  | 'starting_provider'
  | 'waiting_first_token'
  | 'executing_tools'
  | 'finalizing'

/** Rota efetivamente usada pelo backend para o turno. */
export type ChatTurnRoute =
  | 'conversation_light'
  | 'director'
  | 'timeline_review'
  | 'creative_resource'
  | 'flow_visual'

export interface ChatTurnLatencyMetrics {
  route: ChatTurnRoute
  provider: string | null
  /** Envio do renderer → recebimento no handler IPC (relógio da mesma máquina). */
  ipcTransitMs: number | null
  /** Recebimento → ack devolvido (gravação da mensagem do usuário incluída). */
  ackMs: number | null
  /** Recebimento → contexto pronto para o provedor. */
  contextPrepMs: number | null
  /** Contexto pronto → primeiro evento do provedor (processo/conexão inicializado). */
  providerInitMs: number | null
  /** Recebimento → primeiro trecho de texto da resposta. */
  firstTokenMs: number | null
  /** Recebimento → fim do turno. */
  totalMs: number | null
}

export type EditorChatAction =
  | { kind: 'prepare_broll' }
  | { kind: 'generate_broll'; sessionId: string }

export function getEditorChatActionLabel(action: EditorChatAction, assisted: boolean): string {
  if (action.kind === 'generate_broll') return 'Gerar B-rolls'
  return assisted ? 'Planejar B-rolls' : 'Criar B-rolls'
}

export interface ChatTurnStartRequest {
  projectId: string
  clientMessageId: string
  userText: string
  action?: EditorChatAction
  provider: string
  model?: string | null
  autonomyMode?: string | null
  applyCorrections?: boolean
  permissions?: Record<string, unknown> | null
  /** `Date.now()` no renderer imediatamente antes do `invoke` (instrumentação). */
  clientSentAtEpochMs?: number | null
  /** Áudio de voz gravado pelo usuário para este turno. */
  voiceAudio?: VoiceAudioMeta | null
}

export interface ChatTurnStartResult {
  ok: boolean
  turnId: string | null
  clientMessageId: string
  /** Reenvio do mesmo `clientMessageId`: nada foi gravado de novo. */
  duplicate: boolean
  route: ChatTurnRoute | null
  userMessage: EditorConversationMessage | null
  error: string | null
  errorCode?: 'EMPTY_MESSAGE' | 'PROJECT_REQUIRED' | 'TURN_ALREADY_ACTIVE' | 'DIRECTOR_SESSION_ACTIVE' | null
  /** Tempo do handler até o ack (ms). */
  ackMs: number
}

export interface ChatTurnEvent {
  turnId: string
  projectId: string
  clientMessageId: string
  phase: Exclude<ChatTurnPhase, 'sending'>
  route: ChatTurnRoute
  stage?: ChatTurnStage
  /** Descrição humana curta da etapa atual. */
  message?: string | null
  /** Trecho novo de texto (streaming). */
  delta?: string | null
  /** Texto final (ou parcial em cancelamento). */
  text?: string | null
  error?: string | null
  metrics?: ChatTurnLatencyMetrics | null
  /** Resultado adicional por rota (ex.: sessão do diretor em modo revisão). */
  result?: Record<string, unknown> | null
  at: number
}

/** Estado do turno ativo, para restaurar a bolha pendente ao remontar o painel. */
export interface ActiveChatTurnSnapshot {
  turnId: string
  projectId: string
  clientMessageId: string
  route: ChatTurnRoute
  phase: Exclude<ChatTurnPhase, 'sending'>
  stage: ChatTurnStage
  message: string | null
  partialText: string
  userText: string
  action?: EditorChatAction
  startedAtEpochMs: number
}

export const CHAT_TURN_STAGE_LABELS: Record<ChatTurnStage, string> = {
  accepted: 'Mensagem recebida',
  preparing_context: 'Preparando o contexto',
  starting_provider: 'Iniciando a IA',
  waiting_first_token: 'Pensando',
  executing_tools: 'Trabalhando na edição',
  finalizing: 'Finalizando',
}

export function isTerminalChatTurnPhase(phase: ChatTurnPhase): boolean {
  return phase === 'completed' || phase === 'cancelled' || phase === 'error'
}

export function newClientMessageId(now: number = Date.now()): string {
  return `cm_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function newChatTurnId(now: number = Date.now()): string {
  return `turn_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

// ---------------------------------------------------------------------------
// Classificação de consultas conversacionais simples
// ---------------------------------------------------------------------------

const EXECUTE_VERB =
  /\b(edite|editar|aplique|aplicar|mude|mudar|altere|alterar|remova|remover|retire|adicione|adicionar|insira|inserir|corte|cortar|divida|troque|trocar|substitua|refa[çc]a|corrija|fa[çc]a|gere|gerar|produza|crie|criar|coloque|colocar|deixe|deixar|acelere|desacelere|escure[çc]a|clareie|monte|montar|reorganize|sincronize|exporte|renderize)\b/i
const EXPLICIT_CONSULT =
  /\b(opini[aã]o|sugest|o que voc[eê] acha|vale a pena|seria melhor|me diz|me explique|explique|por que|porque)\b/i
const GREETING_OR_ACK =
  /^(oi|ol[áa]|e a[íi]|hey|bom dia|boa tarde|boa noite|obrigad[oa]|valeu|tudo bem|tudo certo|beleza|ok|okay|certo|entendi|perfeito|show|legal|[óo]timo|massa)\b/i
const INTERROGATIVE_START =
  /^(o que|qual|quais|quanto|quantos|quantas|quando|onde|quem|por que|como (est[áa]|ficou|funciona|voc[eê])|voc[eê] (consegue ver|v[eê]|sabe|lembra))\b/i

/**
 * Consulta conversacional simples: pode ser respondida com contexto compacto
 * (metadados do projeto + resumo da timeline + histórico), sem sessão MCP e sem
 * carregar toda a produção. Conservadora: qualquer verbo de execução mantém o
 * fluxo completo do diretor.
 */
export function isLightweightConversationalTurn(userText: string): boolean {
  const t = String(userText ?? '').trim()
  if (!t) return false
  if (EXECUTE_VERB.test(t)) return false
  if (EXPLICIT_CONSULT.test(t)) return true
  if (GREETING_OR_ACK.test(t) && t.length <= 80) return true
  if (t.endsWith('?') && INTERROGATIVE_START.test(t)) return true
  return false
}

// ---------------------------------------------------------------------------
// Contexto compacto para a rota conversacional leve
// ---------------------------------------------------------------------------

/** Resumo textual barato da timeline (lida do registro do projeto, sem varrer disco). */
export function summarizeTimelineForConversation(
  timeline: EditorTimeline | null | undefined,
  options: { assetNames?: Map<string, string>; maxClips?: number } = {},
): string {
  if (!timeline || !Array.isArray(timeline.clips)) return 'Timeline vazia.'
  const maxClips = options.maxClips ?? 40
  const clips = timeline.clips
  const tracks = Array.isArray(timeline.tracks) ? timeline.tracks : []
  const clipDuration = (c: EditorTimeline['clips'][number]) => Math.max(0, (Number(c.outPoint) || 0) - (Number(c.inPoint) || 0))
  const end = clips.reduce((acc, c) => Math.max(acc, (Number(c.start) || 0) + clipDuration(c)), 0)
  const byKind = new Map<string, number>()
  for (const track of tracks) {
    const count = clips.filter((c) => c.trackId === track.id).length
    byKind.set(track.kind, (byKind.get(track.kind) ?? 0) + count)
  }
  const lockedCount = clips.filter((c) => c.locked).length
  const lines: string[] = [
    `Formato ${timeline.aspect ?? '?'} · ${timeline.fps ?? '?'} fps · duração ≈ ${end.toFixed(1)} s · ${clips.length} clipe(s) em ${tracks.length} trilha(s).`,
    `Por tipo de trilha: ${[...byKind.entries()].map(([k, n]) => `${k}=${n}`).join(', ') || '—'}${lockedCount ? ` · ${lockedCount} clipe(s) travado(s)` : ''}.`,
  ]
  const ordered = [...clips].sort((a, b) => (Number(a.start) || 0) - (Number(b.start) || 0)).slice(0, maxClips)
  for (const clip of ordered) {
    const label =
      clip.role === 'text'
        ? `texto "${String(clip.text?.title ?? '').slice(0, 50)}"`
        : clip.role === 'effect'
          ? `efeito ${clip.effectId ?? '?'}`
          : (options.assetNames?.get(clip.assetId) ?? clip.assetId)
    const extras = [
      clip.effects?.length ? `${clip.effects.length} efeito(s)` : '',
      clip.transitionOut ? 'transição' : '',
      clip.locked ? 'travado' : '',
    ].filter(Boolean)
    lines.push(
      `- ${(Number(clip.start) || 0).toFixed(1)}s +${clipDuration(clip).toFixed(1)}s · ${String(label).slice(0, 60)}${extras.length ? ` (${extras.join(', ')})` : ''}`,
    )
  }
  if (clips.length > maxClips) lines.push(`… e mais ${clips.length - maxClips} clipe(s).`)
  return lines.join('\n')
}

export function buildLightweightConversationPrompt(input: {
  userText: string
  projectName: string
  musicName?: string | null
  artistName?: string | null
  timelineSummary: string
  conversationBlock: string
}): string {
  return [
    'Você é o Atlas AI Director, diretor de edição de videoclipes musicais no Atlas Studio.',
    'Responda em português do Brasil, de forma natural, direta e útil, como numa conversa.',
    'Este turno é uma CONVERSA: não altere nada e não chame ferramentas. Se o usuário quiser',
    'uma alteração, explique o que faria e diga que basta pedir para executar.',
    NO_ATLAS_VIDEO_BRANDING_RULE,
    '',
    `Projeto: ${input.projectName}${input.musicName ? ` · Música: ${input.musicName}` : ''}${input.artistName ? ` · Artista: ${input.artistName}` : ''}`,
    'Resumo da timeline atual:',
    input.timelineSummary,
    input.conversationBlock ? `\n${input.conversationBlock}` : '',
    '',
    `Mensagem do usuário: ${input.userText}`,
  ]
    .filter((line) => line !== undefined)
    .join('\n')
}

// ---------------------------------------------------------------------------
// Optimistic UI no renderer
// ---------------------------------------------------------------------------

/** Turno local do renderer (bolha do usuário + bolha pendente da IA). */
export interface PendingChatTurn {
  clientMessageId: string
  turnId: string | null
  userText: string
  voiceAudio?: VoiceAudioMeta | null
  action?: EditorChatAction
  phase: ChatTurnPhase
  stage: ChatTurnStage | null
  stageMessage: string | null
  streamingText: string
  error: string | null
  route: ChatTurnRoute | null
  metrics: ChatTurnLatencyMetrics | null
  createdAtEpochMs: number
}

export function createPendingChatTurn(
  clientMessageId: string,
  userText: string,
  now: number = Date.now(),
  voiceAudio?: VoiceAudioMeta | null,
): PendingChatTurn {
  return {
    clientMessageId,
    turnId: null,
    userText,
    ...(voiceAudio ? { voiceAudio } : {}),
    phase: 'sending',
    stage: null,
    stageMessage: null,
    streamingText: '',
    error: null,
    route: null,
    metrics: null,
    createdAtEpochMs: now,
  }
}

/** Aplica um evento do backend ao turno local. Ignora eventos de outro turno e regressões. */
export function applyChatTurnEvent(turn: PendingChatTurn, event: ChatTurnEvent): PendingChatTurn {
  if (event.clientMessageId !== turn.clientMessageId) return turn
  if (isTerminalChatTurnPhase(turn.phase)) return turn
  const next: PendingChatTurn = {
    ...turn,
    turnId: turn.turnId ?? event.turnId,
    route: event.route ?? turn.route,
  }
  if (event.stage) next.stage = event.stage
  if (event.message !== undefined) next.stageMessage = event.message ?? next.stageMessage
  if (event.delta) next.streamingText = `${turn.streamingText}${event.delta}`
  if (typeof event.text === 'string' && event.text) next.streamingText = event.text
  if (event.metrics) next.metrics = event.metrics
  if (event.error) next.error = event.error
  // `streaming` nunca volta para `processing` (o texto já começou a aparecer).
  if (event.phase === 'processing' && turn.phase === 'streaming') return next
  next.phase = event.phase
  return next
}

export interface ChatDisplayMessage {
  key: string
  role: 'user' | 'assistant'
  text: string
  voiceAudio?: VoiceAudioMeta
  provider?: string | null
  mode?: string | null
  executionSummary?: string | null
  toolsInvoked?: EditorConversationMessage['toolsInvoked']
  aiUsage?: EditorConversationMessage['aiUsage']
  error?: string | null
  cancelled?: boolean
  /** Bolha otimista/pendente (ainda não persistida). */
  pending?: { phase: ChatTurnPhase; stageMessage: string | null; clientMessageId: string }
}

/**
 * Mescla o histórico persistido com os turnos locais. Deduplica por `clientMessageId`:
 * assim que o backend grava a mensagem do usuário, a bolha otimista some e a persistida
 * ocupa o mesmo lugar (sem piscar, sem duplicar). A bolha pendente da IA só aparece
 * enquanto o turno não terminou ou enquanto a resposta persistida ainda não chegou.
 */
export function mergeConversationWithPendingTurns(
  messages: EditorConversationMessage[],
  pendingTurns: PendingChatTurn[],
): ChatDisplayMessage[] {
  const persistedClientIds = new Set(
    messages.filter((m) => m.role === 'user' && m.clientMessageId).map((m) => m.clientMessageId as string),
  )
  const answeredTurnIds = new Set(
    messages.filter((m) => m.role === 'assistant' && m.turnId).map((m) => m.turnId as string),
  )
  const out: ChatDisplayMessage[] = messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      key: m.id,
      role: m.role as 'user' | 'assistant',
      text: m.text,
      ...(m.voiceAudio ? { voiceAudio: m.voiceAudio } : {}),
      provider: m.provider ?? null,
      mode: m.mode ?? null,
      executionSummary: m.executionSummary ?? null,
      ...(m.aiUsage ? { aiUsage: m.aiUsage } : {}),
      ...(m.toolsInvoked && m.toolsInvoked.length > 0 ? { toolsInvoked: m.toolsInvoked } : {}),
      error: m.error ?? null,
      cancelled: Boolean(m.cancelled),
    }))
  for (const turn of pendingTurns) {
    if (!persistedClientIds.has(turn.clientMessageId)) {
      out.push({
        key: `optimistic-user-${turn.clientMessageId}`,
        role: 'user',
        text: turn.userText,
        ...(turn.voiceAudio ? { voiceAudio: turn.voiceAudio } : {}),
        // Falha antes do ack: nada foi gravado — o erro fica na própria bolha do usuário.
        error: turn.phase === 'error' && !turn.turnId ? turn.error : null,
        pending: { phase: turn.phase, stageMessage: null, clientMessageId: turn.clientMessageId },
      })
    }
    const answered = turn.turnId ? answeredTurnIds.has(turn.turnId) : false
    if (answered) continue
    // Erro antes do backend aceitar o turno: a bolha do usuário mostra o erro (sem bolha da IA).
    if (turn.phase === 'error' && !turn.turnId) continue
    out.push({
      key: `pending-assistant-${turn.clientMessageId}`,
      role: 'assistant',
      text: turn.streamingText,
      error: turn.phase === 'error' ? turn.error : null,
      cancelled: turn.phase === 'cancelled',
      pending: { phase: turn.phase, stageMessage: turn.stageMessage, clientMessageId: turn.clientMessageId },
    })
  }
  return out
}

/** Persisted, reviewable Atlas Flow plan. No provider job exists until confirmed. */
export type EditorAtlasFlowSceneContext = 'performance' | 'audience' | 'venue' | 'independent'
export interface EditorAtlasFlowPlanSummary {
  id: string
  editorProjectId: string
  flowProjectId: string
  sceneCount: number
  createdAt: string
  scenes: Array<{
    mode: 'image_only' | 'direct_video' | 'image_then_animate'
    sceneContext: EditorAtlasFlowSceneContext
    imagePrompt: string
    videoPrompt: string
    references: Array<{ id: string; name: string }>
    startSec: number | null
    durationSec: number | null
  }>
}
