import { describe, expect, it } from 'vitest'
import { parseClaudeStreamJsonLine } from './ClaudeService'

/** Etapa 8B — parser das linhas stream-json do Claude CLI (respostas progressivas). */
describe('parseClaudeStreamJsonLine', () => {
  it('extrai deltas de texto parciais', () => {
    const line = JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Olá' } } })
    expect(parseClaudeStreamJsonLine(line).textDelta).toBe('Olá')
  })
  it('reconhece init, mensagem completa e result final', () => {
    expect(parseClaudeStreamJsonLine('{"type":"system","subtype":"init"}').isInit).toBe(true)
    expect(
      parseClaudeStreamJsonLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Tudo bem' }] } })).fullAssistantText,
    ).toBe('Tudo bem')
    expect(parseClaudeStreamJsonLine('{"type":"result","subtype":"success","result":"ok"}').isResult).toBe(true)
  })
  it('tolera linhas parciais ou ruído', () => {
    expect(parseClaudeStreamJsonLine('{"type":"stream_ev').textDelta).toBeNull()
    expect(parseClaudeStreamJsonLine('aviso qualquer').isResult).toBe(false)
  })
})
