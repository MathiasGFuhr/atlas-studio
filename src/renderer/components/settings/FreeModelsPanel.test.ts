import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AiModelsSnapshot, AiProviderStatus, AiProviderView } from '@shared/aiModels/contracts'
import { FreeModelsPanel, type FreeModelsActions, type FreeModelsNotice } from './FreeModelsPanel'

const provider = (id: 'groq' | 'cloudflare', status: AiProviderStatus): AiProviderView => ({
  id, name: id === 'groq' ? 'Groq' : 'Cloudflare', status, keyHint: status === 'no_key' ? null : '7f3a', usedToday: 2, dailyLimit: 50,
  pausedUntil: status === 'paused' ? new Date(Date.now() + 60_000).toISOString() : null, allowedClasses: ['public', 'internal'], keyUrl: 'https://chaves', privacyUrl: 'https://privacidade',
})
const none = async () => true
const on: FreeModelsActions = { setEnabled: none, saveKey: none, test: none, clearKey: none, syncCatalog: none }
const render = (change: Partial<AiModelsSnapshot> = {}, busy: string | null = null, notice: FreeModelsNotice | null = null) => renderToStaticMarkup(createElement(FreeModelsPanel, {
  snapshot: { enabled: true, encryptionAvailable: true, providers: [provider('groq', 'connected'), provider('cloudflare', 'no_key')], catalog: { version: null, syncedAt: null }, ...change },
  usage: [], busy, notice, on,
}))
const button = (html: string, name: string) => new RegExp(`<button[^>]*aria-label="${name}"[^>]*>`).exec(html)?.[0] ?? ''

describe('cartão dos modelos gratuitos', () => {
  it('diz onde os modelos atuam, o que pode sair e que não há registro', () => {
    const html = render()
    for (const text of ['Provedores sem custo para qualquer operação do Atlas (títulos, thumbs, capas, Shorts, chat, Editor e mais).', 'Trocar automaticamente ao acabar a cota', 'Pode receber: conteúdo público e interno', 'Nenhuma chamada ainda.', 'Chave termina em 7f3a', '2 de 50 pedidos hoje', 'Conectado', 'Sem chave']) expect(html).toContain(text)
  })

  it('deixa testar desligado, mas não sem chave nem durante outra ação', () => {
    const off = render({ enabled: false })
    expect(button(off, 'Testar Groq')).not.toContain('disabled=""')
    expect(button(off, 'Testar Cloudflare')).toBe('')
    expect(button(render({}, 'test:groq'), 'Testar Groq')).toContain('disabled=""')
    expect(button(off, 'Atualizar catálogo')).toContain('disabled=""')
    expect(button(render(), 'Atualizar catálogo')).not.toContain('disabled=""')
  })

  it('mostra o resultado junto do provedor testado', () => {
    const html = render({}, null, { place: 'groq', ok: true, text: 'Groq respondeu.' })
    expect(html.indexOf('Groq respondeu.')).toBeGreaterThan(html.indexOf('>Groq<'))
    expect(html.indexOf('Groq respondeu.')).toBeLessThan(html.indexOf('>Cloudflare<'))
    expect(html.split('Groq respondeu.')).toHaveLength(2)
  })

  it('protege o campo da chave e pede a confirmação da conta', () => {
    const html = render()
    expect(html).toMatch(/<input[^>]*type="password"[^>]*>/)
    expect(html).toContain('autoComplete="off"')
    expect(html).toContain('Esta conta não tem cartão nem plano pago')
    expect(html).toContain('ID da conta')
  })

  it('sem a proteção do Windows, explica e não deixa salvar', () => {
    const html = render({ encryptionAvailable: false })
    expect(html).toContain('O Windows não liberou a proteção de senhas')
    expect(button(html, 'Salvar chave da Cloudflare')).toContain('disabled=""')
  })
})
