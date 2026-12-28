/**
 * Chaves e estado dos modelos gratuitos. As chaves ficam cifradas pelo Windows (safeStorage);
 * sem cifragem, o Atlas recusa salvar. O sufixo `_enc` faz o backup automático removê-las.
 */
import { randomBytes } from 'node:crypto'
import { safeStorage } from 'electron'
import {
  AI_PROVIDER_IDS,
  type AiCatalogInfo,
  type AiProviderId,
  type AiProviderState,
  type SaveKeyInput,
} from '../../../shared/aiModels/contracts'
import { getDb } from '../../db/database'
import type { StockSecretCodec } from '../creativeEngine/stockMediaSecretStore'

const KEY_SETTING: Readonly<Record<AiProviderId, string>> = {
  groq: 'ai_models_groq_key_enc',
  cerebras: 'ai_models_cerebras_key_enc',
  sambanova: 'ai_models_sambanova_key_enc',
  cloudflare: 'ai_models_cloudflare_key_enc',
  google: 'ai_models_google_key_enc',
  mistral: 'ai_models_mistral_key_enc',
  openrouter: 'ai_models_openrouter_key_enc',
}
const MASTER_SETTING = 'ai_models_service_master_enc'
const ENABLED_SETTING = 'ai_models_enabled'
const AUTO_ROTATE_SETTING = 'ai_models_auto_rotate'
const STATE_SETTING = 'ai_models_state_v1'

const EMPTY_STATE: AiProviderState = { noBillingConfirmed: false, keyRejected: false, pausedUntil: null, lastOkAt: null, lastFailure: null }
const EMPTY_CATALOG: AiCatalogInfo = { version: null, syncedAt: null }

interface StoredState {
  providers?: Partial<Record<AiProviderId, AiProviderState>>
  catalog?: AiCatalogInfo
}

function electronCodec(): StockSecretCodec | null {
  return typeof safeStorage?.isEncryptionAvailable === 'function' ? safeStorage : null
}

function read<T>(key: string): T | null {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  if (!row) return null
  try {
    return JSON.parse(row.value) as T
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  const db = getDb()
  if (value === null) db.prepare('DELETE FROM settings WHERE key = ?').run(key)
  else db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
  db.persist()
}

function validatedKey(input: SaveKeyInput): string {
  const apiKey = input.apiKey.trim()
  if (input.provider === 'groq') {
    if (!/^gsk_[A-Za-z0-9_-]{16,}$/.test(apiKey)) throw new Error('A chave da Groq começa com "gsk_". Copie a chave inteira.')
    return apiKey
  }
  if (input.provider === 'cerebras') {
    if (!/^csk-[A-Za-z0-9_-]{20,}$/.test(apiKey)) throw new Error('A chave da Cerebras começa com "csk-". Copie a chave inteira.')
    return apiKey
  }
  if (input.provider === 'sambanova') {
    if (!/^[A-Za-z0-9_-]{20,}$/.test(apiKey)) throw new Error('A chave da SambaNova está incompleta. Copie a chave inteira.')
    return apiKey
  }
  if (input.provider === 'google') {
    if (!/^AIza[A-Za-z0-9_-]{25,}$/.test(apiKey)) throw new Error('A chave do Google AI Studio começa com "AIza". Copie a chave inteira.')
    return apiKey
  }
  if (input.provider === 'mistral') {
    if (!/^[A-Za-z0-9_-]{20,}$/.test(apiKey)) throw new Error('A chave da Mistral está incompleta. Copie a chave inteira.')
    return apiKey
  }
  if (input.provider === 'openrouter') {
    if (!/^sk-or-v1-[A-Za-z0-9_-]{20,}$/.test(apiKey)) throw new Error('A chave do OpenRouter começa com "sk-or-v1-". Copie a chave inteira.')
    return apiKey
  }
  const accountId = input.accountId.trim().toLowerCase()
  if (!/^[a-f0-9]{32}$/.test(accountId)) throw new Error('O ID da conta da Cloudflare tem 32 letras e números.')
  if (!/^[A-Za-z0-9_-]{30,}$/.test(apiKey)) throw new Error('O token da Cloudflare está incompleto. Copie o token inteiro.')
  return `${accountId}:${apiKey}`
}

export class AiModelsSecretStore {
  constructor(private readonly codecFactory: () => StockSecretCodec | null = electronCodec) {}

  isEncryptionAvailable(): boolean {
    try {
      return Boolean(this.codecFactory()?.isEncryptionAvailable())
    } catch {
      return false
    }
  }

  isEnabled(): boolean {
    return read<boolean>(ENABLED_SETTING) === true
  }

  setEnabled(value: boolean): void {
    write(ENABLED_SETTING, value)
  }

  /** Rodízio automático entre provedores gratuitos conectados: ligado por padrão. */
  isAutoRotateEnabled(): boolean {
    return read<boolean>(AUTO_ROTATE_SETTING) !== false
  }

  setAutoRotate(value: boolean): void {
    write(AUTO_ROTATE_SETTING, value)
  }

  saveKey(input: SaveKeyInput): void {
    const key = validatedKey(input)
    if (!input.noBillingConfirmed) throw new Error('Confirme que esta conta não tem cartão nem plano pago.')
    this.writeSecret(KEY_SETTING[input.provider], key)
    this.writeState(input.provider, { ...EMPTY_STATE, noBillingConfirmed: true })
  }

  clearKey(provider: AiProviderId): void {
    write(KEY_SETTING[provider], null)
    this.writeState(provider, EMPTY_STATE)
  }

  maskedHint(provider: AiProviderId): string | null {
    return this.readSecret(KEY_SETTING[provider])?.slice(-4) ?? null
  }

  /** Uso exclusivo do gestor do serviço, no processo principal. */
  readKeysForService(): { provider: AiProviderId; key: string }[] {
    return AI_PROVIDER_IDS.flatMap((provider) => {
      const key = this.readSecret(KEY_SETTING[provider])
      return key ? [{ provider, key }] : []
    })
  }

  readOrCreateMasterKey(): { key: string; recreated: boolean } {
    const saved = this.readSecret(MASTER_SETTING)
    if (saved && /^[a-f0-9]{64}$/.test(saved)) return { key: saved, recreated: false }
    const key = randomBytes(32).toString('hex')
    this.writeSecret(MASTER_SETTING, key)
    return { key, recreated: true }
  }

  getState(provider: AiProviderId): AiProviderState {
    return { ...EMPTY_STATE, ...read<StoredState>(STATE_SETTING)?.providers?.[provider] }
  }

  patchState(provider: AiProviderId, patch: Partial<AiProviderState>): void {
    this.writeState(provider, { ...this.getState(provider), ...patch })
  }

  getCatalog(): AiCatalogInfo {
    return { ...EMPTY_CATALOG, ...read<StoredState>(STATE_SETTING)?.catalog }
  }

  setCatalog(catalog: AiCatalogInfo): void {
    write(STATE_SETTING, { ...read<StoredState>(STATE_SETTING), catalog })
  }

  private writeState(provider: AiProviderId, state: AiProviderState): void {
    const stored = read<StoredState>(STATE_SETTING)
    write(STATE_SETTING, { ...stored, providers: { ...stored?.providers, [provider]: state } })
  }

  private writeSecret(setting: string, plain: string): void {
    const codec = this.isEncryptionAvailable() ? this.codecFactory() : null
    if (!codec) {
      throw new Error('AI_MODELS_ENCRYPTION_UNAVAILABLE: a proteção de senhas do Windows não está disponível. Por segurança, o Atlas não salvou a chave.')
    }
    write(setting, codec.encryptString(plain).toString('base64'))
  }

  private readSecret(setting: string): string | null {
    const blob = read<string>(setting)
    if (!blob || !this.isEncryptionAvailable()) return null
    try {
      return this.codecFactory()?.decryptString(Buffer.from(blob, 'base64')) || null
    } catch {
      return null // outro usuário do Windows ou blob danificado: vale como chave ausente
    }
  }
}
