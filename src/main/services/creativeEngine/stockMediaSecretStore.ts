/**
 * Persistência segura (DPAPI / Electron safeStorage) das credenciais de Bancos de Mídia
 * (Pexels e Pixabay), estado da Wikimedia Commons e pastas do Acervo Pessoal.
 *
 * Requisitos obrigatórios atendidos:
 * - Nunca armazena chaves em texto puro no SQLite ou em arquivos do workspace.
 * - Falha de maneira segura (`STOCK_ENCRYPTION_UNAVAILABLE`) se a criptografia do SO estiver indisponível.
 * - Nunca expõe chaves brutas em `settingsRepository.get()`, renderer, prompts, logs ou MCP.
 * - Chaves configuradas uma única vez e compartilhadas entre todas as produções do Atlas.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { safeStorage } from 'electron'
import { getDb } from '../../db/database'
import {
  EDITOR_IMAGE_EXTENSIONS,
  EDITOR_VIDEO_EXTENSIONS,
} from '../../../shared/editor/types'
import {
  STOCK_PROVIDER_OFFICIAL_META,
  maskStockApiKey,
  sanitizeStockSecretFromText,
  validateStockApiKeyFormat,
  type PersonalStockLibraryRecord,
  type StockApiProviderId,
  type StockConnectionTestResult,
  type StockMediaSettingsSnapshot,
  type StockProviderPublicSummary,
} from '../../../shared/creativeEngine/stockMediaConfig'
import type { StockSourceId } from '../../../shared/creativeEngine/stockAndResearch'

export const STOCK_PEXELS_ENC_KEY = 'stock_pexels_api_key_enc'
export const STOCK_PIXABAY_ENC_KEY = 'stock_pixabay_api_key_enc'
export const STOCK_WIKIMEDIA_ENABLED_KEY = 'stock_wikimedia_enabled'
export const STOCK_PERSONAL_LIBRARIES_KEY = 'stock_personal_libraries_v1'
export const STOCK_LAST_TESTS_KEY = 'stock_last_connection_tests_v1'

export type StockSecretCodec = {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(buffer: Buffer): string
}

function defaultElectronStockCodec(): StockSecretCodec | null {
  try {
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function') {
      return {
        isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
        encryptString: (plain) => safeStorage.encryptString(plain),
        decryptString: (buffer) => safeStorage.decryptString(buffer),
      }
    }
  } catch {
    /* ambiente standalone / Vitest sem processo Electron */
  }
  return null
}

function providerEncKey(provider: StockApiProviderId): string {
  return provider === 'pexels' ? STOCK_PEXELS_ENC_KEY : STOCK_PIXABAY_ENC_KEY
}

function readRawSettingJson<T>(key: string): T | null {
  try {
    const row = getDb()
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(key) as { value?: string } | undefined
    if (!row?.value) return null
    return JSON.parse(row.value) as T
  } catch {
    return null
  }
}

function writeRawSettingJson(key: string, value: unknown | null): void {
  const db = getDb()
  if (value === null || value === undefined) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key)
    try {
      db.persist()
    } catch {
      /* alguns drivers sqlite já persistem sincronamente */
    }
    return
  }
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
    key,
    JSON.stringify(value),
  )
  try {
    db.persist()
  } catch {
    /* ok */
  }
}

function countSupportedFilesInFolder(rootDir: string): { exists: boolean; count: number } {
  try {
    if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
      return { exists: false, count: 0 }
    }
    const allowed = new Set([...EDITOR_VIDEO_EXTENSIONS, ...EDITOR_IMAGE_EXTENSIONS])
    const entries = fs.readdirSync(rootDir, { withFileTypes: true })
    let count = 0
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const ext = path.extname(entry.name).slice(1).toLowerCase()
      if (allowed.has(ext)) count += 1
    }
    return { exists: true, count }
  } catch {
    return { exists: false, count: 0 }
  }
}

export class StockMediaSecretStore {
  constructor(
    private readonly codecFactory: () => StockSecretCodec | null = defaultElectronStockCodec,
  ) {}

  isEncryptionAvailable(): boolean {
    try {
      return Boolean(this.codecFactory()?.isEncryptionAvailable())
    } catch {
      return false
    }
  }

  /**
   * Salva a API Key estritamente cifrada via DPAPI/safeStorage.
   * Falha de forma segura se a criptografia do sistema operacional estiver indisponível
   * (nunca faz fallback para texto puro).
   */
  saveApiKey(provider: StockApiProviderId, rawKey: string): StockProviderPublicSummary {
    const format = validateStockApiKeyFormat(provider, rawKey)
    if (!format.valid) {
      throw new Error(format.reason || 'API Key inválida.')
    }
    const codec = this.codecFactory()
    if (!codec || !codec.isEncryptionAvailable()) {
      throw new Error(
        'STOCK_ENCRYPTION_UNAVAILABLE: Criptografia segura do sistema (Electron safeStorage / DPAPI) indisponível. Por segurança, o Atlas recusa salvar API Keys em texto puro.',
      )
    }

    const clean = rawKey.trim()
    let encryptedBase64: string
    try {
      encryptedBase64 = codec.encryptString(clean).toString('base64')
    } catch (error) {
      throw new Error(
        `STOCK_ENCRYPTION_FAILED: Falha ao criptografar a credencial com segurança (${sanitizeStockSecretFromText(error instanceof Error ? error.message : String(error), [clean])}).`,
      )
    }

    writeRawSettingJson(providerEncKey(provider), encryptedBase64)
    // Limpa resultado de teste anterior da plataforma após substituir a chave
    this.clearConnectionTestResult(provider)
    return this.getPublicProviderSummary(provider)
  }

  clearApiKey(provider: StockApiProviderId): StockProviderPublicSummary {
    try {
      writeRawSettingJson(providerEncKey(provider), null)
      this.clearConnectionTestResult(provider)
    } catch {
      /* DB pode não estar inicializado */
    }
    return this.getPublicProviderSummary(provider)
  }

  /**
   * Uso EXCLUSIVO do processo Main autorizado (StockFootageEngineService).
   * Nunca logar, incluir em prompts ou enviar ao renderer/MCP/Code Lab.
   */
  readApiKeyForMainProcess(
    provider: StockApiProviderId,
    envFallback?: NodeJS.ProcessEnv,
  ): {
    apiKey: string
    storageMode: 'encrypted' | 'absent'
    maskedHint: string | null
  } {
    const enc = readRawSettingJson<string>(providerEncKey(provider))
    const codec = this.codecFactory()
    if (typeof enc === 'string' && enc.trim() && codec?.isEncryptionAvailable()) {
      try {
        const plain = codec.decryptString(Buffer.from(enc.trim(), 'base64')).trim()
        if (plain) {
          return {
            apiKey: plain,
            storageMode: 'encrypted',
            maskedHint: maskStockApiKey(plain),
          }
        }
      } catch {
        /* se o blob cifrado corromper ou trocar de perfil Windows, trata como indisponível com segurança */
      }
    }

    // Fallback opcional apenas quando explicitamente passado em ambiente de teste/CLI (nunca salvo em texto puro)
    if (envFallback) {
      const envKey = provider === 'pexels' ? envFallback.PEXELS_API_KEY : envFallback.PIXABAY_API_KEY
      const cleanEnv = String(envKey ?? '').trim()
      if (cleanEnv) {
        return {
          apiKey: cleanEnv,
          storageMode: 'absent',
          maskedHint: maskStockApiKey(cleanEnv),
        }
      }
    }

    return { apiKey: '', storageMode: 'absent', maskedHint: null }
  }

  isWikimediaEnabled(): boolean {
    const stored = readRawSettingJson<boolean>(STOCK_WIKIMEDIA_ENABLED_KEY)
    return stored === null ? true : Boolean(stored)
  }

  setWikimediaEnabled(enabled: boolean): boolean {
    writeRawSettingJson(STOCK_WIKIMEDIA_ENABLED_KEY, Boolean(enabled))
    if (!enabled) {
      this.clearConnectionTestResult('wikimedia_commons')
    }
    return this.isWikimediaEnabled()
  }

  listPersonalLibraries(): PersonalStockLibraryRecord[] {
    const stored = readRawSettingJson<PersonalStockLibraryRecord[]>(STOCK_PERSONAL_LIBRARIES_KEY)
    if (!Array.isArray(stored)) return []
    return stored
      .filter((item) => item && typeof item.rootDir === 'string' && item.rootDir.trim().length > 0)
      .map((item) => {
        const resolved = path.resolve(item.rootDir)
        const probe = countSupportedFilesInFolder(resolved)
        return {
          id: String(item.id || `lib-${crypto.createHash('sha1').update(resolved).digest('hex').slice(0, 8)}`),
          name: String(item.name || path.basename(resolved) || 'Acervo Pessoal').trim(),
          rootDir: resolved,
          defaultAuthor: String(item.defaultAuthor || 'Acervo Pessoal do Produtor').trim(),
          defaultLicense: String(item.defaultLicense || 'Personal Library Commercial Authorized').trim(),
          addedAt: String(item.addedAt || new Date().toISOString()),
          itemCount: probe.count,
          existsOnDisk: probe.exists,
        }
      })
  }

  addPersonalLibrary(input: {
    name?: string
    rootDir: string
    defaultAuthor?: string
    defaultLicense?: string
  }): PersonalStockLibraryRecord[] {
    const rawDir = String(input.rootDir ?? '').trim()
    if (!rawDir) {
      throw new Error('Informe uma pasta válida para cadastrar no Acervo Pessoal.')
    }
    const resolved = path.resolve(rawDir)
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`A pasta selecionada não existe ou não é um diretório acessível: ${resolved}`)
    }

    const current = this.listPersonalLibraries()
    const normalizedLower = resolved.toLowerCase()
    const existingIdx = current.findIndex((item) => path.resolve(item.rootDir).toLowerCase() === normalizedLower)
    const now = new Date().toISOString()
    const record: PersonalStockLibraryRecord = {
      id:
        existingIdx >= 0
          ? current[existingIdx]!.id
          : `plib-${crypto.createHash('sha1').update(normalizedLower).digest('hex').slice(0, 10)}`,
      name: String(input.name ?? '').trim() || path.basename(resolved) || 'Acervo Pessoal',
      rootDir: resolved,
      defaultAuthor: String(input.defaultAuthor ?? '').trim() || 'Acervo Pessoal do Produtor',
      defaultLicense:
        String(input.defaultLicense ?? '').trim() || 'Personal Library Commercial Authorized',
      addedAt: existingIdx >= 0 ? current[existingIdx]!.addedAt : now,
    }

    const next =
      existingIdx >= 0
        ? current.map((item, idx) => (idx === existingIdx ? record : item))
        : [...current, record]

    writeRawSettingJson(
      STOCK_PERSONAL_LIBRARIES_KEY,
      next.map(({ itemCount: _c, existsOnDisk: _e, ...persisted }) => persisted),
    )
    return this.listPersonalLibraries()
  }

  removePersonalLibrary(id: string): PersonalStockLibraryRecord[] {
    const cleanId = String(id ?? '').trim()
    const current = this.listPersonalLibraries()
    const next = current.filter((item) => item.id !== cleanId)
    writeRawSettingJson(
      STOCK_PERSONAL_LIBRARIES_KEY,
      next.map(({ itemCount: _c, existsOnDisk: _e, ...persisted }) => persisted),
    )
    return this.listPersonalLibraries()
  }

  readConnectionTestResults(): Partial<Record<StockSourceId, StockConnectionTestResult>> {
    const stored = readRawSettingJson<Partial<Record<StockSourceId, StockConnectionTestResult>>>(
      STOCK_LAST_TESTS_KEY,
    )
    return stored && typeof stored === 'object' ? stored : {}
  }

  saveConnectionTestResult(result: StockConnectionTestResult): void {
    const current = this.readConnectionTestResults()
    const sanitized: StockConnectionTestResult = {
      ...result,
      message: sanitizeStockSecretFromText(result.message),
      samples: result.samples.slice(0, 4).map((s) => ({
        ...s,
        previewUrl: sanitizeStockSecretFromText(s.previewUrl),
        url: sanitizeStockSecretFromText(s.url),
      })),
    }
    writeRawSettingJson(STOCK_LAST_TESTS_KEY, {
      ...current,
      [result.source]: sanitized,
    })
  }

  clearConnectionTestResult(source: StockSourceId): void {
    const current = this.readConnectionTestResults()
    if (!(source in current)) return
    const next = { ...current }
    delete next[source]
    writeRawSettingJson(STOCK_LAST_TESTS_KEY, next)
  }

  getPublicProviderSummary(provider: StockApiProviderId): StockProviderPublicSummary {
    const rec = this.readApiKeyForMainProcess(provider)
    const configured = Boolean(rec.apiKey && rec.storageMode === 'encrypted')
    const meta = STOCK_PROVIDER_OFFICIAL_META[provider]
    const tests = this.readConnectionTestResults()
    const fingerprint = configured
      ? crypto.createHash('sha256').update(rec.apiKey).digest('hex').slice(0, 12)
      : 'none'

    return {
      provider,
      name: meta.name,
      configured,
      storageMode: configured ? 'encrypted' : 'absent',
      maskedHint: configured ? rec.maskedHint : null,
      fingerprint,
      officialKeyUrl: meta.officialKeyUrl,
      licenseSummary: meta.licenseSummary,
      attributionPolicy: meta.attributionPolicy,
      cachePolicy: meta.cachePolicy,
      lastTest: tests[provider] ?? null,
    }
  }

  getSnapshot(): StockMediaSettingsSnapshot {
    const encryptionAvailable = this.isEncryptionAvailable()
    const tests = this.readConnectionTestResults()
    const wikiMeta = STOCK_PROVIDER_OFFICIAL_META.wikimedia_commons

    return {
      encryptionAvailable,
      encryptionBackendNote: encryptionAvailable
        ? 'Protegido com Electron safeStorage (DPAPI do Windows). Chaves nunca são salvas em texto puro nem expostas aos agentes ou logs.'
        : 'Criptografia do sistema indisponível neste ambiente — o salvamento de API Keys permanece bloqueado por segurança.',
      pexels: this.getPublicProviderSummary('pexels'),
      pixabay: this.getPublicProviderSummary('pixabay'),
      wikimediaCommons: {
        enabled: this.isWikimediaEnabled(),
        requiresApiKey: false,
        officialDocsUrl: wikiMeta.officialDocsUrl,
        licenseSummary: wikiMeta.licenseSummary,
        attributionPolicy: wikiMeta.attributionPolicy,
        lastTest: tests.wikimedia_commons ?? null,
      },
      personalLibraries: this.listPersonalLibraries(),
      updatedAt: new Date().toISOString(),
    }
  }
}

export const defaultStockMediaSecretStore = new StockMediaSecretStore()
