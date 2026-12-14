import { describe, expect, it } from 'vitest'
import {
  applyChatTurnEvent,
  createPendingChatTurn,
  isLightweightConversationalTurn,
  mergeConversationWithPendingTurns,
  summarizeTimelineForConversation,
  type ChatTurnEvent,
} from './editorChatTurn'
import { newConversationMessage } from './editorConversation'
import type { EditorTimeline } from './types'

/** Etapa 8B — contratos puros do turno de chat com Optimistic UI. */

const baseEvent = (over: Partial<ChatTurnEvent>): ChatTurnEvent => ({
  turnId: 'turn_1',
  projectId: 'p1',
  clientMessageId: 'cm_1',
  phase: 'processing',
  route: 'conversation_light',
  at: 0,
  ...over,
})

describe('isLightweightConversationalTurn', () => {
  it('trata saudações, perguntas e pedidos de opinião como conversa leve', () => {
    expect(isLightweightConversationalTurn('oi, tudo bem?')).toBe(true)
    expect(isLightweightConversationalTurn('Obrigado!')).toBe(true)
    expect(isLightweightConversationalTurn('O que você acha do ritmo da abertura?')).toBe(true)
    expect(isLightweightConversationalTurn('Quantos clipes tem a timeline?')).toBe(true)
    expect(isLightweightConversationalTurn('me explique a escolha de cor')).toBe(true)
  })

  it('mantém o fluxo completo do diretor quando há qualquer pedido de execução', () => {
    expect(isLightweightConversationalTurn('Deixe o início mais escuro')).toBe(false)
    expect(isLightweightConversationalTurn('pode deixar o começo mais lento?')).toBe(false)
    expect(isLightweightConversationalTurn('Edite o refrão com cortes mais rápidos')).toBe(false)
    expect(isLightweightConversationalTurn('ok, aplique a sugestão')).toBe(false)
    expect(isLightweightConversationalTurn('')).toBe(false)
  })
})

describe('applyChatTurnEvent', () => {
  it('avança enviando → processando → streaming → concluído acumulando o texto', () => {
    let turn = createPendingChatTurn('cm_1', 'oi', 0)
    turn = applyChatTurnEvent(turn, baseEvent({ phase: 'processing', stage: 'preparing_context', message: 'Preparando o contexto' }))
    expect(turn.phase).toBe('processing')
    expect(turn.turnId).toBe('turn_1')
    turn = applyChatTurnEvent(turn, baseEvent({ phase: 'streaming', delta: 'Olá' }))
    turn = applyChatTurnEvent(turn, baseEvent({ phase: 'streaming', delta: ', tudo' }))
    expect(turn.streamingText).toBe('Olá, tudo')
    // Uma etapa tardia não faz o streaming regredir para "processando".
    turn = applyChatTurnEvent(turn, baseEvent({ phase: 'processing', stage: 'executing_tools' }))
    expect(turn.phase).toBe('streaming')
    turn = applyChatTurnEvent(turn, baseEvent({ phase: 'completed', text: 'Olá, tudo bem!' }))
    expect(turn.phase).toBe('completed')
    expect(turn.streamingText).toBe('Olá, tudo bem!')
    // Terminal é definitivo.
    expect(applyChatTurnEvent(turn, baseEvent({ phase: 'error', error: 'x' })).phase).toBe('completed')
  })

  it('ignora eventos de outro turno', () => {
    const turn = createPendingChatTurn('cm_1', 'oi', 0)
    expect(applyChatTurnEvent(turn, baseEvent({ clientMessageId: 'cm_2', phase: 'completed' }))).toBe(turn)
  })
})

describe('mergeConversationWithPendingTurns', () => {
  it('mostra a bolha otimista e a pendente antes da persistência', () => {
    const turn = createPendingChatTurn('cm_1', 'Olá diretor', 0)
    const out = mergeConversationWithPendingTurns([], [turn])
    expect(out.map((m) => [m.role, m.text])).toEqual([
      ['user', 'Olá diretor'],
      ['assistant', ''],
    ])
    expect(out[1]!.pending?.phase).toBe('sending')
  })

  it('deduplica por clientMessageId e por turnId depois que o backend grava', () => {
    const user = newConversationMessage({ role: 'user', text: 'Olá diretor', clientMessageId: 'cm_1' })
    const turn = { ...createPendingChatTurn('cm_1', 'Olá diretor', 0), turnId: 'turn_1', phase: 'streaming' as const, streamingText: 'Oi' }
    const midway = mergeConversationWithPendingTurns([user], [turn])
    expect(midway.filter((m) => m.role === 'user')).toHaveLength(1)
    expect(midway.filter((m) => m.role === 'assistant')).toHaveLength(1)
    expect(midway[1]!.text).toBe('Oi')

    const answer = newConversationMessage({ role: 'assistant', text: 'Oi! Como posso ajudar?', turnId: 'turn_1' })
    const done = mergeConversationWithPendingTurns([user, answer], [{ ...turn, phase: 'completed' }])
    expect(done.map((m) => m.text)).toEqual(['Olá diretor', 'Oi! Como posso ajudar?'])
    expect(done.every((m) => !m.pending)).toBe(true)
  })

  it('erro antes do ack fica na bolha do usuário (texto preservado, sem bolha da IA)', () => {
    const turn = { ...createPendingChatTurn('cm_1', 'texto importante', 0), phase: 'error' as const, error: 'IPC indisponível' }
    const out = mergeConversationWithPendingTurns([], [turn])
    expect(out).toHaveLength(1)
    expect(out[0]!.text).toBe('texto importante')
    expect(out[0]!.error).toBe('IPC indisponível')
  })
})

describe('summarizeTimelineForConversation', () => {
  it('resume a timeline sem acessar disco', () => {
    const timeline = {
      aspect: '16:9',
      fps: 30,
      tracks: [{ id: 't1', kind: 'video', name: 'V1', muted: false, locked: false, hidden: false }],
      clips: [
        { id: 'c1', assetId: 'a1', trackId: 't1', start: 0, inPoint: 0, outPoint: 4, role: 'media', effects: [], locked: true },
        { id: 'c2', assetId: 'a2', trackId: 't1', start: 4, inPoint: 1, outPoint: 3, role: 'media', effects: [] },
      ],
      watermarks: [],
    } as unknown as EditorTimeline
    const text = summarizeTimelineForConversation(timeline, { assetNames: new Map([['a1', 'Cena 1']]) })
    expect(text).toContain('2 clipe(s) em 1 trilha(s)')
    expect(text).toContain('duração ≈ 6.0 s')
    expect(text).toContain('Cena 1')
    expect(text).toContain('1 clipe(s) travado(s)')
  })
})
