import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getDb, initDatabase } from '../../db/database'
import type { StockSecretCodec } from '../creativeEngine/stockMediaSecretStore'
import { AiModelsSecretStore } from './AiModelsSecretStore'

const KEY = 'gsk_abcdefghijklmnop7f3a'
const TOKEN = 'cf-token_'.padEnd(40, 'x')
const ACCOUNT = 'a1b2c3d4'.repeat(4)
const codec = (available = true): StockSecretCodec => ({
  isEncryptionAvailable: () => available,
  encryptString: (plain) => Buffer.from(`ENC::${Buffer.from(plain).toString('hex')}`),
  decryptString: (buffer) => {
    const text = buffer.toString()
    if (!text.startsWith('ENC::')) throw new Error('blob inválido')
    return Buffer.from(text.slice(5), 'hex').toString()
  },
})
const groq = { provider: 'groq', apiKey: KEY, noBillingConfirmed: true } as const
const settingsText = (): string => JSON.stringify(getDb().prepare("SELECT key, value FROM settings WHERE key LIKE 'ai_models_%'").all())
const corrupt = (key: string): void => {
  getDb().prepare('UPDATE settings SET value = ? WHERE key = ?').run(JSON.stringify(Buffer.from('lixo').toString('base64')), key)
}

describe('cofre dos modelos gratuitos', () => {
  let store: AiModelsSecretStore
  beforeAll(() => initDatabase(process.env.ATLAS_WORKSPACE_ROOT!))
  beforeEach(() => {
    getDb().prepare("DELETE FROM settings WHERE key LIKE 'ai_models_%'").run()
    store = new AiModelsSecretStore(() => codec())
  })

  it('recusa salvar sem a cifragem do Windows', () => {
    expect(() => new AiModelsSecretStore(() => codec(false)).saveKey(groq)).toThrow('AI_MODELS_ENCRYPTION_UNAVAILABLE')
    expect(() => new AiModelsSecretStore(() => null).saveKey(groq)).toThrow('AI_MODELS_ENCRYPTION_UNAVAILABLE')
    expect(settingsText()).not.toContain('key_enc')
  })

  it('remove espaços das pontas, guarda cifrado e mostra só o final', () => {
    store.saveKey({ ...groq, apiKey: `  ${KEY}\r\n` })
    expect(store.readKeysForService()).toEqual([{ provider: 'groq', key: KEY }])
    expect(store.maskedHint('groq')).toBe('7f3a')
    expect(settingsText()).not.toContain(KEY)
  })

  it('junta o ID da conta ao token da Cloudflare', () => {
    store.saveKey({ provider: 'cloudflare', accountId: ` ${ACCOUNT} `, apiKey: TOKEN, noBillingConfirmed: true })
    expect(store.readKeysForService()).toEqual([{ provider: 'cloudflare', key: `${ACCOUNT}:${TOKEN}` }])
  })

  it('recusa formato inválido sem repetir o valor na mensagem', () => {
    const cloudflare = { provider: 'cloudflare', accountId: 'curto', apiKey: TOKEN, noBillingConfirmed: true } as const
    expect(() => store.saveKey(cloudflare)).toThrow('ID da conta')
    expect(() => store.saveKey({ ...cloudflare, accountId: ACCOUNT, apiKey: 'curto' })).toThrow('token')
    expect(() => store.saveKey({ ...groq, noBillingConfirmed: false })).toThrow('Confirme')
    let message = ''
    try { store.saveKey({ ...groq, apiKey: 'segredo-errado' }) } catch (error) { message = String(error) }
    expect(message).toContain('gsk_')
    expect(message).not.toContain('segredo-errado')
  })

  it('salvar de novo limpa recusa, pausa e falha; remover apaga tudo', () => {
    store.saveKey(groq)
    store.patchState('groq', { keyRejected: true, pausedUntil: 99, lastFailure: 'key_refused', lastOkAt: '2026-12-26T00:00:00.000Z' })
    expect(new AiModelsSecretStore(() => codec()).getState('groq')).toMatchObject({ keyRejected: true, pausedUntil: 99 })
    store.saveKey(groq)
    expect(store.getState('groq')).toEqual({ noBillingConfirmed: true, keyRejected: false, pausedUntil: null, lastOkAt: null, lastFailure: null })
    store.clearKey('groq')
    expect(store.readKeysForService()).toEqual([])
    expect(store.maskedHint('groq')).toBeNull()
    expect(store.getState('groq').noBillingConfirmed).toBe(false)
  })

  it('trata chave que não abre mais como ausente', () => {
    store.saveKey(groq)
    corrupt('ai_models_groq_key_enc')
    expect(store.readKeysForService()).toEqual([])
    expect(store.maskedHint('groq')).toBeNull()
  })

  it('começa desligado e lembra a escolha', () => {
    expect(store.isEnabled()).toBe(false)
    store.setEnabled(true)
    expect(new AiModelsSecretStore(() => codec()).isEnabled()).toBe(true)
  })

  it('cria a chave-mestra uma vez e a refaz se ela não abrir', () => {
    const first = store.readOrCreateMasterKey()
    expect(first.key).toMatch(/^[a-f0-9]{64}$/)
    expect(first.recreated).toBe(true)
    expect(store.readOrCreateMasterKey()).toEqual({ key: first.key, recreated: false })
    corrupt('ai_models_service_master_enc')
    const second = store.readOrCreateMasterKey()
    expect(second.recreated).toBe(true)
    expect(second.key).not.toBe(first.key)
    expect(settingsText()).not.toContain(second.key)
  })

  it('guarda a versão do catálogo para mostrar sem iniciar o serviço', () => {
    expect(store.getCatalog()).toEqual({ version: null, syncedAt: null })
    store.setCatalog({ version: '2026.12.25', syncedAt: '2026-12-26T00:00:00.000Z' })
    store.patchState('groq', { pausedUntil: 5 })
    expect(store.getCatalog().version).toBe('2026.12.25')
  })

  it('valida chaves do Google Gemini (AQ. e AIza), Mistral e OpenRouter e persiste autoRotate ligado por padrão', () => {
    expect(store.isAutoRotateEnabled()).toBe(true)
    store.setAutoRotate(false)
    expect(new AiModelsSecretStore(() => codec()).isAutoRotateEnabled()).toBe(false)
    store.setAutoRotate(true)
    expect(new AiModelsSecretStore(() => codec()).isAutoRotateEnabled()).toBe(true)

    expect(() => store.saveKey({ provider: 'google', apiKey: 'errada', noBillingConfirmed: true })).toThrow('AQ.')
    expect(() => store.saveKey({ provider: 'google', apiKey: 'errada', noBillingConfirmed: true })).toThrow('AIza')
    expect(() => store.saveKey({ provider: 'google', apiKey: 'AQ.Ab8RN6FakeTruncatedGoogleKey123456...', noBillingConfirmed: true })).toThrow('AQ.')
    expect(() => store.saveKey({ provider: 'openrouter', apiKey: 'errada', noBillingConfirmed: true })).toThrow('sk-or-v1-')
    expect(() => store.saveKey({ provider: 'mistral', apiKey: 'curta', noBillingConfirmed: true })).toThrow('Mistral')

    const googleLegacyKey = 'AIzaSy'.padEnd(36, 'A')
    const googleAuthKey = 'AQ.Ab8RN6'.padEnd(53, 'B')
    const mistralKey = 'mistralKey'.padEnd(28, 'M')
    const openrouterKey = 'sk-or-v1-'.padEnd(36, 'R')
    store.saveKey({ provider: 'google', apiKey: googleLegacyKey, noBillingConfirmed: true })
    expect(store.readKeysForService().find((k) => k.provider === 'google')?.key).toBe(googleLegacyKey)
    store.saveKey({ provider: 'google', apiKey: googleAuthKey, noBillingConfirmed: true })
    expect(store.readKeysForService().find((k) => k.provider === 'google')?.key).toBe(googleAuthKey)
    store.saveKey({ provider: 'mistral', apiKey: mistralKey, noBillingConfirmed: true })
    store.saveKey({ provider: 'openrouter', apiKey: openrouterKey, noBillingConfirmed: true })
    expect(store.readKeysForService().map((k) => k.provider)).toEqual(['google', 'mistral', 'openrouter'])
    expect(settingsText()).not.toContain(googleLegacyKey)
    expect(settingsText()).not.toContain(googleAuthKey)
    expect(settingsText()).not.toContain(openrouterKey)
  })
})
