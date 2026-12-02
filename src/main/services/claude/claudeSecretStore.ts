import crypto from 'node:crypto'
import { safeStorage } from 'electron'
import { getDb } from '../../db/database'

/**
 * Persistência cifrada da Anthropic API Key do próprio usuário (exclusiva do processo Main).
 *
 * - Preferência absoluta: Electron `safeStorage` (DPAPI no Windows).
 * - Nunca exposta em `settingsRepository.get()`, prompts, logs ou arquivos do workspace.
 * - Aceita codec injetável para testes unitários sem dependência do processo Electron.
 */

export const CLAUDE_SECRET_ENC_KEY = 'claude_api_key_enc'
export const CLAUDE_SECRET_PLAIN_KEY = 'claude_api_key_plain'

export type ClaudeSecretCodec = {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(buffer: Buffer): string
}

export type ClaudeSecretStorageMode = 'encrypted' | 'plaintext' | 'absent'

function defaultElectronCodec(): ClaudeSecretCodec | null {
  try {
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function') {
      return {
        isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
        encryptString: (plain) => safeStorage.encryptString(plain),
        decryptString: (buffer) => safeStorage.decryptString(buffer),
      }
    }
  } catch {
    /* ambiente standalone / Vitest sem Electron */
  }
  return null
}

export function maskAnthropicApiKey(rawKey: string | null | undefined): string | null {
  const clean = String(rawKey ?? '').trim()
  if (!clean) return null
  if (clean.length <= 10) return '••••'
  const prefix = clean.slice(0, Math.min(10, clean.length - 4))
  const suffix = clean.slice(-4)
  return `${prefix}…${suffix}`
}

export function validateAnthropicApiKeyFormat(rawKey: string): { valid: boolean; reason?: string } {
  const clean = rawKey.trim()
  if (!clean) return { valid: false, reason: 'Informe uma Anthropic API Key válida.' }
  if (/\s/.test(clean)) {
    return { valid: false, reason: 'A API Key não pode conter espaços ou quebras de linha.' }
  }
  if (clean.length < 20) {
    return { valid: false, reason: 'A API Key informada parece incompleta.' }
  }
  if (!clean.startsWith('sk-ant-')) {
    return {
      valid: false,
      reason: 'Formato inesperado: chaves oficiais da Anthropic começam com "sk-ant-".',
    }
  }
  return { valid: true }
}

export function encodeClaudeSecret(
  plain: string,
  codec: ClaudeSecretCodec | null = defaultElectronCodec(),
): { mode: ClaudeSecretStorageMode; value: string } {
  const value = plain.trim()
  if (!value) return { mode: 'absent', value: '' }
  if (codec?.isEncryptionAvailable()) {
    try {
      return { mode: 'encrypted', value: codec.encryptString(value).toString('base64') }
    } catch {
      /* fallback explícito abaixo */
    }
  }
  return { mode: 'plaintext', value }
}

export function decodeClaudeSecret(
  encryptedBase64: string | null | undefined,
  plaintext: string | null | undefined,
  codec: ClaudeSecretCodec | null = defaultElectronCodec(),
): { apiKey: string; mode: ClaudeSecretStorageMode; shouldMigrateToEncrypted: boolean } {
  const enc = String(encryptedBase64 ?? '').trim()
  if (enc && codec?.isEncryptionAvailable()) {
    try {
      const apiKey = codec.decryptString(Buffer.from(enc, 'base64')).trim()
      if (apiKey) {
        return { apiKey, mode: 'encrypted', shouldMigrateToEncrypted: false }
      }
    } catch {
      /* tenta plaintext residual se houver */
    }
  }
  const plain = String(plaintext ?? '').trim()
  if (plain) {
    return {
      apiKey: plain,
      mode: 'plaintext',
      shouldMigrateToEncrypted: Boolean(codec?.isEncryptionAvailable()),
    }
  }
  return { apiKey: '', mode: 'absent', shouldMigrateToEncrypted: false }
}

function readRawSetting(key: string): string | null {
  try {
    const row = getDb()
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(key) as { value?: string } | undefined
    if (!row?.value) return null
    try {
      const parsed = JSON.parse(row.value)
      return typeof parsed === 'string' ? parsed : String(parsed ?? '')
    } catch {
      return row.value
    }
  } catch {
    return null
  }
}

function writeRawSetting(key: string, value: string | null): void {
  const db = getDb()
  if (value == null || !value.trim()) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key)
    return
  }
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
    key,
    JSON.stringify(value),
  )
}

export class ClaudeSecretStore {
  constructor(private readonly codecFactory: () => ClaudeSecretCodec | null = defaultElectronCodec) {}

  saveApiKey(rawKey: string): { mode: ClaudeSecretStorageMode; maskedHint: string } {
    const check = validateAnthropicApiKeyFormat(rawKey)
    if (!check.valid) {
      throw new Error(check.reason || 'Anthropic API Key inválida.')
    }
    const clean = rawKey.trim()
    const encoded = encodeClaudeSecret(clean, this.codecFactory())
    if (encoded.mode === 'encrypted') {
      writeRawSetting(CLAUDE_SECRET_ENC_KEY, encoded.value)
      writeRawSetting(CLAUDE_SECRET_PLAIN_KEY, null)
    } else if (encoded.mode === 'plaintext') {
      writeRawSetting(CLAUDE_SECRET_PLAIN_KEY, encoded.value)
      writeRawSetting(CLAUDE_SECRET_ENC_KEY, null)
    } else {
      this.clearApiKey()
    }
    return {
      mode: encoded.mode,
      maskedHint: maskAnthropicApiKey(clean) ?? 'sk-ant-…',
    }
  }

  clearApiKey(): void {
    try {
      writeRawSetting(CLAUDE_SECRET_ENC_KEY, null)
      writeRawSetting(CLAUDE_SECRET_PLAIN_KEY, null)
    } catch {
      /* DB pode não estar inicializado */
    }
  }

  /** Uso exclusivo do processo Main para chamadas oficiais à Anthropic API. Nunca logar nem enviar ao renderer. */
  readApiKeyForMainProcess(): {
    apiKey: string
    mode: ClaudeSecretStorageMode
    maskedHint: string | null
  } {
    const enc = readRawSetting(CLAUDE_SECRET_ENC_KEY)
    const plain = readRawSetting(CLAUDE_SECRET_PLAIN_KEY)
    const codec = this.codecFactory()
    const decoded = decodeClaudeSecret(enc, plain, codec)
    if (decoded.apiKey && decoded.shouldMigrateToEncrypted) {
      try {
        const reencoded = encodeClaudeSecret(decoded.apiKey, codec)
        if (reencoded.mode === 'encrypted') {
          writeRawSetting(CLAUDE_SECRET_ENC_KEY, reencoded.value)
          writeRawSetting(CLAUDE_SECRET_PLAIN_KEY, null)
          return {
            apiKey: decoded.apiKey,
            mode: 'encrypted',
            maskedHint: maskAnthropicApiKey(decoded.apiKey),
          }
        }
      } catch {
        /* mantém chave lida */
      }
    }
    return {
      apiKey: decoded.apiKey,
      mode: decoded.mode,
      maskedHint: maskAnthropicApiKey(decoded.apiKey),
    }
  }

  getPublicSummary(): {
    configured: boolean
    mode: ClaudeSecretStorageMode
    maskedHint: string | null
    fingerprint: string
  } {
    const rec = this.readApiKeyForMainProcess()
    const configured = Boolean(rec.apiKey)
    const fingerprint = configured
      ? crypto.createHash('sha256').update(rec.apiKey).digest('hex').slice(0, 12)
      : 'none'
    return {
      configured,
      mode: rec.mode,
      maskedHint: rec.maskedHint,
      fingerprint,
    }
  }
}

export const defaultClaudeSecretStore = new ClaudeSecretStore()
