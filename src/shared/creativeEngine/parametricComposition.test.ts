import { describe, expect, it } from 'vitest'
import {
  buildParametricCompositionHtml,
  escapeHtml,
  inferCreativeExtensionKind,
} from './parametricComposition'

/**
 * Creative Extension Engine — dedicado: inferência de tipo e composição paramétrica
 * declarativa a partir do pedido do usuário (sem receita criativa fixa).
 */

describe('inferCreativeExtensionKind', () => {
  it('detecta abertura, encerramento/créditos, título, tipografia e transição', () => {
    expect(inferCreativeExtensionKind('Quero uma abertura cinematográfica')).toBe('opening')
    expect(inferCreativeExtensionKind('Créditos finais elegantes')).toBe('credits')
    expect(inferCreativeExtensionKind('Título principal com glow')).toBe('title')
    expect(inferCreativeExtensionKind('Tipografia exclusica para o refrão')).toBe('typography')
    expect(inferCreativeExtensionKind('Transição orgânica entre cenas')).toBe('transition')
    expect(inferCreativeExtensionKind('Crie uma composição abstrata')).toBe('composition')
  })
})

describe('buildParametricCompositionHtml', () => {
  it('gera documento autocontido com paleta extraída do pedido e sem recursos externos', () => {
    const html = buildParametricCompositionHtml('Abertura dourada com o título da música', 'opening')
    expect(html).toContain('--primary: #d4af37')
    expect(html).toContain('data-kind="opening"')
    expect(html).toContain('background: transparent')
    expect(html).not.toContain('text-shadow: 0 0 48px')
    expect(html).toContain('0 2px 5px rgba(0, 0, 0, 0.55)')
    // Sem rede externa: nenhum http(s):// ou import de CDNs.
    expect(html).not.toMatch(/https?:\/\//)
    expect(html).not.toMatch(/<script/i)
  })

  it('sanitiza entrada maliciosa do usuário (sem injeção de script)', () => {
    const html = buildParametricCompositionHtml('<script>alert(1)</script>', 'title')
    // A sanitização de palavras remove tags crua; o escape cobre sobras: nenhuma tag <script> executável.
    expect(html.match(/<script/i)).toBeNull()
    expect(html).toContain('data-kind="title"')
    const escaped = escapeHtml('<b>&\"')
    expect(escaped).toBe('&lt;b&gt;&amp;&quot;')
  })
})