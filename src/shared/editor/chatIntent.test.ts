import { describe, expect, it } from 'vitest'
import { decideChatToolIntent } from './chatIntent'

/**
 * Unificação das ferramentas do chat (Consolidação Final 8A): roteamento contextual
 * conservador — ambiguidade resolve para o fluxo principal de direção.
 */

describe('decideChatToolIntent', () => {
  it('roteia criação de recurso original para creative_resource', () => {
    expect(decideChatToolIntent('Crie uma abertura cinematográfica com o título da música')).toBe('creative_resource')
    expect(decideChatToolIntent('Crie uma tipografia exclusiva para o refrão')).toBe('creative_resource')
  })

  it('roteia pedido de cenas/B-rolls para flow_visual', () => {
    expect(decideChatToolIntent('Gere 3 B-rolls no Flow para o clímax')).toBe('flow_visual')
    expect(decideChatToolIntent('Crie novas cenas com o cantor')).toBe('flow_visual')
  })

  it('roteia revisão/avaliação/correção para timeline_review', () => {
    expect(decideChatToolIntent('Revise o ritmo dos cortes')).toBe('timeline_review')
    expect(decideChatToolIntent('O corte está ruim, corriga o sincronismo')).toBe('timeline_review')
  })

  it('roteia conversa/consulta/direção geral para direction (fail-safe)', () => {
    expect(decideChatToolIntent('O que você acha do resultado?')).toBe('direction')
    expect(decideChatToolIntent('Quero uma direção mais contemplativa')).toBe('direction')
    expect(decideChatToolIntent('')).toBe('direction')
  })

  it('ambiguidade cria×flow resolve para a ferramenta mais específica (creative_resource)', () => {
    // "crie uma abertura com cenas" tem objeto criativo explícito → creative_resource tem precedência.
    expect(decideChatToolIntent('Crie uma abertura com cenas do cantor')).toBe('creative_resource')
  })

  it('pedido ambíguo usa o histórico da conversa como contexto (não só palavras-chave)', () => {
    // "corrija o ritmo e crie uma abertura" casa criativo E revisão; sem histórico, precedência fixa
    // escolhe creative_resource. Com histórico de revisão recente, a revisão vence (contexto contínuo).
    const ambiguous = 'corrija o ritmo do corte e crie uma abertura'
    expect(decideChatToolIntent(ambiguous)).toBe('creative_resource')
    expect(decideChatToolIntent(ambiguous, ['timeline_review'])).toBe('timeline_review')
    // Histórico de criação recente mantém a escolha criativa.
    expect(decideChatToolIntent(ambiguous, ['creative_resource'])).toBe('creative_resource')
  })

  it('histórico não muda pedidos não ambíguos', () => {
    expect(decideChatToolIntent('Revise o ritmo dos cortes', ['creative_resource'])).toBe('timeline_review')
    expect(decideChatToolIntent('Gere B-rolls no Flow', ['timeline_review'])).toBe('flow_visual')
  })
})