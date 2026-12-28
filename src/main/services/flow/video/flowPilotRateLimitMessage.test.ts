import { describe, expect, it } from 'vitest'
import { translateFlowPilotError } from './FlowPilotHttpProvider'

const URL = 'https://flow.google.com/project/aa850c08-8022-4302-b2ae-fe630f74e6cf?hl=en'

describe('mensagem de recusa do Google Flow', () => {
  it('não diz que os créditos foram gastos quando o Google recusou o pedido', () => {
    const msg = translateFlowPilotError(
      'rate_limited',
      `Flow reported unusual activity or a rate limit. Wait a while and try again. The generation was submitted and credits were spent; it exists in Flow: ${URL}`,
    )
    expect(msg).not.toMatch(/credits were spent|exists in Flow/i)
    expect(msg).toMatch(/atividade incomum/i)
    expect(msg).toMatch(/não cobra/i)
    // A fila usa este código para fazer a pausa automática.
    expect(msg).toContain('rate_limited')
  })
})
