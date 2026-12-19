import { describe, expect, it } from 'vitest'
import type { ChatTurnEvent } from '../../../shared/editor/editorChatTurn'
import { countEditorExecutions } from './EditorExecutionFence'
import { EditorChatTurnManager } from './EditorChatTurnManager'

/** Etapa 8B — gerenciador de turnos: ack imediato, eventos, streaming agregado, cancelamento. */

function setup(deltaFlushMs = 5) {
  const events: ChatTurnEvent[] = []
  const latencies: unknown[] = []
  const manager = new EditorChatTurnManager({
    emit: (e) => events.push(e),
    onLatency: (m) => latencies.push(m),
    deltaFlushMs,
  })
  return { manager, events, latencies }
}

const waitFor = async (predicate: () => boolean, timeoutMs = 2000) => {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 5))
  }
}

describe('EditorChatTurnManager', () => {
  it('devolve o turnId antes de executar qualquer trabalho (ack não bloqueia)', async () => {
    const { manager, events } = setup()
    let executed = false
    const turnId = manager.start({
      projectId: 'p1',
      clientMessageId: 'cm_1',
      userText: 'oi',
      route: 'conversation_light',
      receivedAtMs: performance.now(),
      execute: async () => {
        executed = true
        return { status: 'completed', text: 'olá' }
      },
    })
    expect(turnId).toMatch(/^turn_/)
    expect(executed).toBe(false)
    expect(manager.getActiveTurn('p1')?.turnId).toBe(turnId)
    await waitFor(() => events.some((e) => e.phase === 'completed'))
    expect(executed).toBe(true)
    expect(manager.getActiveTurn('p1')).toBeNull()
  })

  it('emite processando → streaming (deltas agregados) → concluído com métricas', async () => {
    const { manager, events, latencies } = setup(20)
    manager.start({
      projectId: 'p1',
      clientMessageId: 'cm_1',
      userText: 'oi',
      route: 'conversation_light',
      receivedAtMs: performance.now(),
      clientSentAtEpochMs: Date.now(),
      execute: async (ctx) => {
        ctx.mark('context_ready')
        ctx.stage('starting_provider')
        ctx.mark('provider_ready')
        ctx.delta('Ol')
        ctx.delta('á')
        ctx.delta('!')
        await new Promise((r) => setTimeout(r, 40))
        return { status: 'completed', text: 'Olá!' }
      },
    })
    await waitFor(() => events.some((e) => e.phase === 'completed'))
    const phases = events.map((e) => e.phase)
    expect(phases[0]).toBe('processing')
    const streaming = events.filter((e) => e.phase === 'streaming' && e.delta)
    // Três deltas no mesmo intervalo → um único evento IPC.
    expect(streaming).toHaveLength(1)
    expect(streaming[0]!.delta).toBe('Olá!')
    const done = events.find((e) => e.phase === 'completed')!
    expect(done.text).toBe('Olá!')
    expect(done.metrics?.contextPrepMs).not.toBeNull()
    expect(done.metrics?.firstTokenMs).not.toBeNull()
    expect(done.metrics?.totalMs).not.toBeNull()
    expect(done.metrics?.ipcTransitMs).not.toBeNull()
    expect(latencies).toHaveLength(1)
  })

  it('cancela imediatamente, aborta o sinal e preserva o texto parcial', async () => {
    const { manager, events } = setup()
    let aborted = false
    manager.start({
      projectId: 'p1',
      clientMessageId: 'cm_1',
      userText: 'conte uma história',
      route: 'conversation_light',
      receivedAtMs: performance.now(),
      execute: (ctx) =>
        new Promise((resolve) => {
          ctx.delta('Era uma vez')
          ctx.signal.addEventListener('abort', () => {
            aborted = true
            resolve({ status: 'cancelled' })
          })
        }),
    })
    await waitFor(() => events.some((e) => e.phase === 'streaming'))
    expect(manager.cancel({ projectId: 'p1' })).toBe(true)
    expect(aborted).toBe(true)
    const terminal = events.filter((e) => e.phase === 'cancelled' || e.phase === 'completed' || e.phase === 'error')
    expect(terminal).toHaveLength(1)
    expect(terminal[0]!.phase).toBe('cancelled')
    expect(terminal[0]!.text).toBe('Era uma vez')
    expect(manager.getActiveTurn('p1')).toBeNull()
    expect(manager.cancel({ projectId: 'p1' })).toBe(false)
  })

  it('mantém fence do executor atrasado mesmo após cancelamento liberar o chat', async () => {
    const {manager}=setup()
    let finish: (()=>void) | undefined
    const turnId=manager.start({projectId:'fence-p',clientMessageId:'fence-msg',userText:'editar',route:'director',receivedAtMs:performance.now(),
      execute:()=>new Promise(resolve=>{finish=()=>resolve({status:'cancelled'})})})
    await waitFor(()=>!!finish)
    expect(countEditorExecutions('fence-p')).toBe(1)
    expect(countEditorExecutions('fence-p',turnId)).toBe(0)
    manager.cancel({turnId})
    expect(manager.getActiveTurn('fence-p')).toBeNull()
    expect(countEditorExecutions('fence-p')).toBe(1)
    finish!()
    await waitFor(()=>countEditorExecutions('fence-p')===0)
  })

  it('converte exceção do executor em evento de erro (nunca silencioso)', async () => {
    const { manager, events } = setup()
    manager.start({
      projectId: 'p1',
      clientMessageId: 'cm_1',
      userText: 'oi',
      route: 'director',
      receivedAtMs: performance.now(),
      execute: async () => {
        throw new Error('provedor caiu')
      },
    })
    await waitFor(() => events.some((e) => e.phase === 'error'))
    expect(events.find((e) => e.phase === 'error')!.error).toBe('provedor caiu')
  })

  it('lembra o clientMessageId para deduplicar reenvios', () => {
    const { manager } = setup()
    const turnId = manager.start({
      projectId: 'p1',
      clientMessageId: 'cm_dup',
      userText: 'oi',
      route: 'conversation_light',
      receivedAtMs: performance.now(),
      execute: async () => ({ status: 'completed' }),
    })
    expect(manager.findTurnIdByClientMessageId('cm_dup')).toBe(turnId)
  })
})
