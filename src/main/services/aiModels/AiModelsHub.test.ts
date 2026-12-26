import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiReasonCode, SaveKeyInput } from '../../../shared/aiModels/contracts'
import { getDb, initDatabase } from '../../db/database'
import { aiModelUsageRepository } from '../../repositories/aiModelUsageRepository'
import type { StockSecretCodec } from '../creativeEngine/stockMediaSecretStore'
import { AiModelsHub } from './AiModelsHub'
import { AiModelsSecretStore } from './AiModelsSecretStore'
import { ModelServiceError, type ModelService, type ServiceReply } from './ModelServiceManager'

const KEY = 'gsk_abcdefghijklmnop7f3a'
const groq: SaveKeyInput = { provider: 'groq', apiKey: KEY, noBillingConfirmed: true }
const codec: StockSecretCodec = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(Buffer.from(plain).toString('hex')),
  decryptString: (buffer) => Buffer.from(buffer.toString(), 'hex').toString(),
}
const good: ServiceReply = { status: 200, servedBy: 'groq/openai/gpt-oss-20b', upstreamStatus: 200, retryAfterMs: null, errorCode: null, content: 'OK-RESPOSTA', inputTokens: 11, outputTokens: 7 }

describe('entrada única dos modelos gratuitos', () => {
  let now = new Date(2026, 11, 26, 14, 0)
  let store: AiModelsSecretStore
  let calls: string[] = []
  const service = {
    ensureStarted: vi.fn<ModelService['ensureStarted']>(),
    activeModels: vi.fn<ModelService['activeModels']>(),
    syncCatalog: vi.fn<ModelService['syncCatalog']>(),
    chat: vi.fn<ModelService['chat']>(),
    stop: vi.fn<ModelService['stop']>(),
    forget: vi.fn<ModelService['forget']>(),
  }
  const hub = () => new AiModelsHub({ store, service, usage: aiModelUsageRepository, now: () => now })
  const rows = () => aiModelUsageRepository.listRecent()
  const groqView = (target: AiModelsHub) => target.getSnapshot().providers.find((provider) => provider.id === 'groq')!
  const use = (count: number) => { for (let i = 0; i < count; i += 1) aiModelUsageRepository.record({ createdAt: now.toISOString(), taskId: 'provider.test', provider: 'groq', requestedModel: 'm', servedBy: null, dataClass: 'public', outcome: 'ok', reasonCode: null, inputTokens: null, outputTokens: null, durationMs: null, costClass: 'free_metered' }) }

  beforeAll(() => initDatabase(process.env.ATLAS_WORKSPACE_ROOT!))
  beforeEach(async () => {
    getDb().prepare("DELETE FROM settings WHERE key LIKE 'ai_models_%'").run()
    getDb().prepare('DELETE FROM ai_model_usage').run()
    now = new Date(2026, 11, 26, 14, 0)
    store = new AiModelsSecretStore(() => codec)
    calls = []
    for (const mock of Object.values(service)) mock.mockReset()
    service.ensureStarted.mockResolvedValue({ catalogVersion: '2026.12.25', lastSyncMs: now.getTime() })
    service.activeModels.mockResolvedValue(['openai/gpt-oss-20b'])
    service.chat.mockImplementation(async () => { calls.push('chat'); return good })
    service.stop.mockImplementation(async () => { calls.push('stop') })
    service.forget.mockImplementation(async () => { calls.push('forget') })
    store.saveKey(groq)
    store.setEnabled(true)
  })

  it.each<[AiReasonCode, () => void]>([
    ['disabled', () => store.setEnabled(false)],
    ['key_missing', () => store.clearKey('groq')],
    ['key_rejected', () => store.patchState('groq', { keyRejected: true })],
    ['billing_unconfirmed', () => store.patchState('groq', { noBillingConfirmed: false })],
  ])('bloqueia por %s sem iniciar o serviço', async (code, arrange) => {
    arrange()
    const result = await hub().testProvider('groq')
    expect(result).toMatchObject({ outcome: 'blocked', reasonCode: code })
    expect(service.ensureStarted).not.toHaveBeenCalled()
    expect(service.chat).not.toHaveBeenCalled()
    expect(rows()).toMatchObject([{ outcome: 'blocked', reasonCode: code, inputTokens: null, servedBy: null, durationMs: null }])
  })

  it.each<[AiReasonCode, () => void]>([
    ['catalog_missing', () => { service.ensureStarted.mockResolvedValue({ catalogVersion: null, lastSyncMs: null }) }],
    ['model_unavailable', () => { service.activeModels.mockResolvedValue([]) }],
    ['daily_limit', () => use(50)],
    ['paused', () => store.patchState('groq', { pausedUntil: now.getTime() + 1 })],
  ])('bloqueia por %s sem enviar nada', async (code, arrange) => {
    arrange()
    expect(await hub().testProvider('groq')).toMatchObject({ outcome: 'blocked', reasonCode: code })
    expect(service.chat).not.toHaveBeenCalled()
    expect(rows()[0]).toMatchObject({ outcome: 'blocked', reasonCode: code })
    expect(store.maskedHint('groq')).toBe('7f3a')
  })

  it('registra o sucesso e mostra conectado', async () => {
    const target = hub()
    expect(groqView(target).status).toBe('key_saved')
    const result = await target.testProvider('groq')
    expect(result).toMatchObject({ outcome: 'ok', reasonCode: null })
    expect(service.chat).toHaveBeenCalledWith({ provider: 'groq', model: 'openai/gpt-oss-20b', messages: [{ role: 'user', content: 'Responda apenas: OK' }], maxTokens: 512 })
    expect(rows()).toMatchObject([{ outcome: 'ok', servedBy: 'groq/openai/gpt-oss-20b', dataClass: 'public', inputTokens: 11, outputTokens: 7, costClass: 'free_metered' }])
    expect(groqView(target)).toMatchObject({ status: 'connected', usedToday: 1, dailyLimit: 50, keyHint: '7f3a' })
    expect(target.getSnapshot().catalog.version).toBe('2026.12.25')
  })

  it.each([['cloudflare/@cf/openai/gpt-oss-20b'], ['groq/openai/gpt-oss-120b'], ['cache'], [null]])('descarta resposta vinda de %s e desliga tudo', async (servedBy) => {
    service.chat.mockResolvedValue({ ...good, servedBy })
    const result = await hub().testProvider('groq')
    expect(result).toMatchObject({ outcome: 'diverted', reasonCode: 'unexpected_provider', snapshot: { enabled: false } })
    expect(rows()[0]).toMatchObject({ outcome: 'diverted', servedBy })
    expect(service.stop).toHaveBeenCalled()
  })

  it('chave recusada bloqueia até ser trocada', async () => {
    service.chat.mockResolvedValue({ ...good, status: 502, upstreamStatus: 401, servedBy: null, content: null, errorCode: 'provider_authentication_failed' })
    const target = hub()
    expect(await target.testProvider('groq')).toMatchObject({ outcome: 'failed', reasonCode: 'key_refused' })
    expect(groqView(target).status).toBe('key_refused')
    expect(await target.testProvider('groq')).toMatchObject({ outcome: 'blocked', reasonCode: 'key_rejected' })
    await target.saveKey(groq)
    expect(groqView(target).status).toBe('key_saved')
  })

  it.each([[120_000, 120_000], [null, 900_000]])('limite com prazo %s pausa por %s ms, mesmo depois de reabrir', async (retryAfterMs, pause) => {
    service.chat.mockResolvedValue({ ...good, status: 429, upstreamStatus: 429, servedBy: null, content: null, retryAfterMs, errorCode: 'rate_limit_exceeded' })
    expect(await hub().testProvider('groq')).toMatchObject({ outcome: 'failed', reasonCode: 'rate_limited' })
    expect(groqView(hub())).toMatchObject({ status: 'paused', pausedUntil: new Date(now.getTime() + pause).toISOString() })
    expect(await hub().testProvider('groq')).toMatchObject({ reasonCode: 'paused' })
    now = new Date(now.getTime() + pause + 1)
    service.chat.mockResolvedValue(good)
    expect(await hub().testProvider('groq')).toMatchObject({ outcome: 'ok' })
  })

  it('clique duplo com 49 usados envia um só', async () => {
    use(49)
    const target = hub()
    const results = await Promise.all([target.testProvider('groq'), target.testProvider('groq')])
    expect(results.map((result) => result.reasonCode)).toEqual([null, 'daily_limit'])
    expect(service.chat).toHaveBeenCalledTimes(1)
  })

  it('trocar a chave espera o teste terminar e reinicia o serviço', async () => {
    let finish: (reply: ServiceReply) => void = () => undefined
    service.chat.mockImplementation(() => new Promise((resolve) => { finish = (reply) => { calls.push('chat'); resolve(reply) } }))
    const target = hub()
    const test = target.testProvider('groq')
    const save = target.saveKey({ ...groq, apiKey: 'gsk_zzzzzzzzzzzzzzzz9999' })
    await vi.waitFor(() => expect(service.chat).toHaveBeenCalled())
    expect(store.maskedHint('groq')).toBe('7f3a')
    finish(good)
    await Promise.all([test, save])
    expect(calls).toEqual(['chat', 'forget'])
    expect(store.maskedHint('groq')).toBe('9999')
    expect(groqView(target).status).toBe('key_saved')
  })

  it.each<[string, Partial<ServiceReply>, AiReasonCode]>([
    ['vazia', { content: '  ' }, 'invalid_response'],
    ['malformada', { content: null }, 'invalid_response'],
    ['com erro do provedor', { status: 502, upstreamStatus: 500, servedBy: null, content: null, errorCode: 'upstream_failed' }, 'provider_error'],
  ])('resposta %s vira falha', async (_name, change, code) => {
    service.chat.mockResolvedValue({ ...good, ...change })
    const target = hub()
    expect(await target.testProvider('groq')).toMatchObject({ outcome: 'failed', reasonCode: code })
    expect(groqView(target).status).not.toBe('connected')
  })

  it.each<[string, number | null, AiReasonCode, number]>([
    ['queda de rede', 0, 'provider_error', 1],
    ['falta de permissão', 403, 'access_denied', 1],
    ['recusa do próprio serviço, sem envio', null, 'service_unavailable', 0],
  ])('429 do serviço por %s não vira limite do provedor', async (_name, upstreamStatus, code, used) => {
    service.chat.mockResolvedValue({ ...good, status: 429, upstreamStatus, servedBy: null, content: null, retryAfterMs: 86_400_000, errorCode: 'rate_limit_exceeded' })
    const target = hub()
    expect(await target.testProvider('groq')).toMatchObject({ outcome: 'failed', reasonCode: code })
    expect(groqView(target)).toMatchObject({ status: 'unavailable', pausedUntil: null, usedToday: used })
  })

  it('remover apaga também a cópia do serviço e avisa se não conseguir', async () => {
    const target = hub()
    service.forget.mockRejectedValueOnce(new Error('preso'))
    await expect(target.clearKey('groq')).rejects.toThrow('Tente de novo')
    expect(store.maskedHint('groq')).toBe('7f3a')
    await target.clearKey('groq')
    expect(service.forget).toHaveBeenCalledTimes(2)
    expect(store.maskedHint('groq')).toBeNull()
  })

  it('serviço fora do ar não conta no dia; demora do provedor conta', async () => {
    const target = hub()
    service.ensureStarted.mockRejectedValueOnce(new ModelServiceError('service_unavailable'))
    expect(await target.testProvider('groq')).toMatchObject({ outcome: 'failed', reasonCode: 'service_unavailable' })
    expect(groqView(target)).toMatchObject({ status: 'unavailable', usedToday: 0 })
    service.chat.mockRejectedValueOnce(new ModelServiceError('timeout'))
    expect(await target.testProvider('groq')).toMatchObject({ outcome: 'failed', reasonCode: 'timeout' })
    expect(groqView(target).usedToday).toBe(1)
  })

  it('queda depois do envio conta no dia', async () => {
    service.chat.mockRejectedValueOnce(new ModelServiceError('service_unavailable'))
    const target = hub()
    expect(await target.testProvider('groq')).toMatchObject({ outcome: 'failed', reasonCode: 'provider_error' })
    expect(groqView(target).usedToday).toBe(1)
  })

  it('desligar encerra o serviço, e desligado não busca catálogo', async () => {
    const target = hub()
    expect(await target.setEnabled(false)).toMatchObject({ enabled: false })
    expect(service.stop).toHaveBeenCalled()
    await expect(target.syncCatalog()).rejects.toThrow('Ligue')
    expect(service.syncCatalog).not.toHaveBeenCalled()
  })

  it('avisa quando o catálogo não atualiza', async () => {
    service.syncCatalog.mockResolvedValue({ ok: false, catalogVersion: null, lastSyncMs: null })
    await expect(hub().syncCatalog()).rejects.toThrow('catálogo')
    service.syncCatalog.mockResolvedValue({ ok: true, catalogVersion: 'novo', lastSyncMs: now.getTime() })
    expect((await hub().syncCatalog()).catalog).toEqual({ version: 'novo', syncedAt: now.toISOString() })
  })

  it('apaga registros vencidos ao usar o serviço', async () => {
    aiModelUsageRepository.record({ createdAt: new Date(now.getTime() - 91 * 86_400_000).toISOString(), taskId: 'provider.test', provider: 'groq', requestedModel: 'm', servedBy: null, dataClass: 'public', outcome: 'ok', reasonCode: null, inputTokens: null, outputTokens: null, durationMs: null, costClass: 'free_metered' })
    await hub().testProvider('groq')
    expect(rows()).toHaveLength(1)
  })

  it('nunca devolve nem registra chave, pedido ou resposta', async () => {
    const target = hub()
    const text = JSON.stringify([await target.testProvider('groq'), target.getSnapshot(), target.listUsage(), getDb().prepare('SELECT * FROM ai_model_usage').all()])
    for (const secret of [KEY, 'Responda apenas', 'OK-RESPOSTA']) expect(text).not.toContain(secret)
  })
})
