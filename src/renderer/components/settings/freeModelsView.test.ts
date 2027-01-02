import { describe, expect, it } from 'vitest'
import type { AiProviderView, AiUsageEntry } from '@shared/aiModels/contracts'
import { providerStatusView, usageRow } from './freeModelsView'

const ok: AiUsageEntry = {
  id: '1', createdAt: new Date(2026, 11, 26, 14, 2).toISOString(), taskId: 'provider.test', provider: 'groq', requestedModel: 'openai/gpt-oss-20b',
  servedBy: 'groq/openai/gpt-oss-20b', dataClass: 'public', outcome: 'ok', reasonCode: null, inputTokens: 11, outputTokens: 7, durationMs: 812, costClass: 'free_metered',
}
const groq: AiProviderView = {
  id: 'groq', name: 'Groq', status: 'connected', keyHint: '7f3a', usedToday: 2, dailyLimit: 50, pausedUntil: null, allowedClasses: ['public', 'internal'], keyUrl: 'https://a', privacyUrl: 'https://b',
}

describe('textos dos modelos gratuitos', () => {
  it('mostra o uso como foi informado', () => {
    expect(usageRow(ok)).toEqual({ when: '26/12 14:02', what: 'Teste', provider: 'Groq', model: 'gpt-oss-20b', tokens: '11 / 7', time: '0,8 s', result: 'Respondeu' })
    expect(usageRow({ ...ok, taskId: 'editor.chat' }).what).toBe('Editor')
    expect(usageRow({ ...ok, taskId: 'editor.tool_step' }).what).toBe('Editor (ferramenta)')
  })

  it('não troca informação ausente por zero', () => {
    expect(usageRow({ ...ok, inputTokens: null, outputTokens: null, durationMs: null })).toMatchObject({ tokens: '–', time: '–' })
    expect(usageRow({ ...ok, outputTokens: null })).toMatchObject({ tokens: '11 / –' })
    expect(usageRow({ ...ok, outputTokens: 0 })).toMatchObject({ tokens: '11 / 0' })
  })

  it('explica bloqueio, falha e desvio', () => {
    expect(usageRow({ ...ok, outcome: 'blocked', reasonCode: 'disabled' }).result).toBe('Bloqueado: desligado')
    expect(usageRow({ ...ok, outcome: 'failed', reasonCode: 'timeout' }).result).toBe('Falhou: o provedor demorou demais')
    expect(usageRow({ ...ok, outcome: 'diverted', reasonCode: 'unexpected_provider' }).result).toBe('Descartado: outro provedor respondeu; modelos gratuitos desligados')
  })

  it('nomeia os seis estados', () => {
    const label = (change: Partial<AiProviderView>) => { const view = providerStatusView({ ...groq, ...change }); return [view.label, view.tone] }
    expect(label({ status: 'no_key' })).toEqual(['Sem chave', 'neutral'])
    expect(label({ status: 'key_saved' })).toEqual(['Chave salva', 'neutral'])
    expect(label({ status: 'connected' })).toEqual(['Conectado', 'success'])
    expect(label({ status: 'key_refused' })).toEqual(['Chave recusada', 'danger'])
    expect(label({ status: 'unavailable' })).toEqual(['Serviço indisponível', 'danger'])
    const today = new Date(); today.setHours(23, 58, 0, 0)
    expect(label({ status: 'paused', pausedUntil: today.toISOString() })).toEqual(['Em pausa até 23:58', 'caution'])
    const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 9, 5)
    const dd = String(tomorrow.getDate()).padStart(2, '0')
    const mm = String(tomorrow.getMonth() + 1).padStart(2, '0')
    expect(label({ status: 'paused', pausedUntil: tomorrow.toISOString() })).toEqual([`Em pausa até ${dd}/${mm} 09:05`, 'caution'])
  })
})
