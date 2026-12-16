/**
 * Fase 3 + Integração Operacional Completa — Stock Footage Engine Oficial
 * (Pexels · Pixabay · Wikimedia Commons · Acervo Pessoal).
 *
 * Fluxo completo de ponta a ponta:
 * 1. Definir necessidade artística -> 2. Pesquisar fontes autorizadas (DPAPI/safeStorage) ->
 * 3. Inspecionar metadados/prévias -> 4. Validar licença comercial -> 5. Selecionar melhor mídia ->
 * 6. Baixar/deduplicar via SHA-256 e cache -> 7. Validar integridade técnica (FFmpeg/probe) ->
 * 8. Sugerir adaptação cromática -> 9. Registrar proveniência completa em STOCK_PROVENANCE_LEDGER.json ->
 * 10. Entregar à Universal Asset Bridge / Atlas Editor MCP.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  EDITOR_IMAGE_EXTENSIONS,
  EDITOR_VIDEO_EXTENSIONS,
  editorAssetKindFromPath,
  type EditorClipColorGrade,
} from '../../../shared/editor/types'
import {
  buildStockLicenseProvenanceRecord,
  evaluateStockLicenseCompliance,
  scoreStockNarrativeRelevance,
  type StockLicenseProvenanceRecord,
  type StockMediaCandidate,
  type StockSourceId,
} from '../../../shared/creativeEngine/stockAndResearch'
import {
  sanitizeStockSecretFromText,
  type StockApiProviderId,
  type StockConnectionSample,
  type StockConnectionTestResult,
  type StockRateLimitInfo,
} from '../../../shared/creativeEngine/stockMediaConfig'
import { resolveCreativeRuntimePaths } from '../creativeRuntime/runtimePaths'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'
import {
  safeDownloadBuffer,
  sanitizeMediaExtension,
  validateContainedPath,
} from '../security/networkAndPathGuards'
import type { FetchLike } from './CinematographicResearchService'
import {
  defaultStockMediaSecretStore,
  type StockMediaSecretStore,
} from './stockMediaSecretStore'

export interface PersonalStockLibrary {
  id: string
  name: string
  rootDir: string
  defaultAuthor: string
  defaultLicense: string
}

export interface StockSearchRequest {
  query: string
  mediaKind: 'video' | 'image'
  sources?: StockSourceId[]
  preferredAspect?: '16:9' | '9:16' | '1:1'
  minDurationSec?: number
  limitPerSource?: number
  /** Número da página (1-based) para curadoria multi-página (Gate G5 / T45). */
  page?: number
  /** Quando true (padrão no modo agêntico MCP), retorna candidatos licenciados mesmo abaixo do corte heurístico de keywords. */
  includeLowRelevance?: boolean
}

export interface StockSourceDiagnostic {
  source: StockSourceId
  ok: boolean
  count: number
  note: string
  rateLimit?: StockRateLimitInfo | null
  state?: StockConnectionTestResult['state']
  page?: number
  totalResults?: number | null
  hasNextPage?: boolean
}

export interface StockSearchResult {
  candidates: Array<{
    candidateId: string
    candidate: StockMediaCandidate
    licenseCheck: ReturnType<typeof evaluateStockLicenseCompliance>
    relevance: ReturnType<typeof scoreStockNarrativeRelevance>
  }>
  rejectedCount: number
  page: number
  perPage?: number
  totalResults?: number | null
  hasNextPage: boolean
  sourceDiagnostics: StockSourceDiagnostic[]
}

export interface AcquiredStockMediaResult {
  localFilePath: string
  sha256: string
  fileSizeBytes: number
  provenance: StockLicenseProvenanceRecord
  recommendedColorGrade: EditorClipColorGrade
  ledgerPath: string
  deduplicatedFromCache: boolean
  technicalValidation: {
    validated: boolean
    width: number
    height: number
    durationSec: number | null
    fps: number | null
    note: string
  }
}

export type StockMediaProbeFn = (
  filePath: string,
) => Promise<{ width: number; height: number; durationSec: number; fps: number }>

interface StockCacheIndexEntry {
  cacheKey: string
  origin: StockSourceId
  sourceAssetId: string
  sha256: string
  cachedFilePath: string
  fileSizeBytes: number
  cachedAt: string
}

interface PersistedPixabayCacheEntry {
  expiresAt: number
  items: StockMediaCandidate[]
}

const ATLAS_STOCK_UA = 'AtlasStudio/2.0 (https://atlasstudio.app; licensed-stock-client)'
const PIXABAY_CACHE_TTL_MS = 24 * 60 * 60_000

function writeFileAtomicSync(destPath: string, data: string | Buffer): void {
  const dir = path.dirname(destPath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = `${destPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmpPath, data)
    let renamed = false
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        fs.renameSync(tmpPath, destPath)
        renamed = true
        break
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && attempt < 3) {
          continue
        }
        throw err
      }
    }
    if (!renamed) {
      fs.writeFileSync(destPath, data)
    }
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
    } catch {
      /* ignore */
    }
  }
}

/**
 * Lê dimensões reais de imagem local (PNG, JPEG, WebP, GIF, BMP) sem invocar `probeVideo`,
 * evitando que `Duration: N/A` rejeite e apague imagens válidas baixadas de bancos de mídia.
 */
export function probeImageFileDimensions(filePath: string): { width: number; height: number } | null {
  try {
    const buf = fs.readFileSync(filePath)
    if (buf.length < 16) return null
    if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      const width = buf.readUInt32BE(16)
      const height = buf.readUInt32BE(20)
      return width > 0 && height > 0 ? { width, height } : null
    }
    if (buf.length >= 10 && buf.toString('ascii', 0, 3) === 'GIF') {
      const width = buf.readUInt16LE(6)
      const height = buf.readUInt16LE(8)
      return width > 0 && height > 0 ? { width, height } : null
    }
    if (buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
      const width = Math.abs(buf.readInt32LE(18))
      const height = Math.abs(buf.readInt32LE(22))
      return width > 0 && height > 0 ? { width, height } : null
    }
    if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = buf.toString('ascii', 12, 16)
      if (chunk === 'VP8X' && buf.length >= 30) {
        const width = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16))
        const height = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16))
        return width > 0 && height > 0 ? { width, height } : null
      }
      if (chunk === 'VP8 ' && buf.length >= 30) {
        const width = buf.readUInt16LE(26) & 0x3fff
        const height = buf.readUInt16LE(28) & 0x3fff
        return width > 0 && height > 0 ? { width, height } : null
      }
      if (chunk === 'VP8L' && buf.length >= 25) {
        const b0 = buf[21]!
        const b1 = buf[22]!
        const b2 = buf[23]!
        const b3 = buf[24]!
        const width = 1 + (b0 | ((b1 & 0x3f) << 8))
        const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10))
        return width > 0 && height > 0 ? { width, height } : null
      }
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let offset = 2
      while (offset + 9 < buf.length) {
        if (buf[offset] !== 0xff) {
          offset += 1
          continue
        }
        while (offset < buf.length && buf[offset] === 0xff) offset += 1
        if (offset >= buf.length) break
        const marker = buf[offset]!
        offset += 1
        if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          continue
        }
        if (offset + 2 > buf.length) break
        const segLen = buf.readUInt16BE(offset)
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          if (offset + 7 <= buf.length) {
            const height = buf.readUInt16BE(offset + 3)
            const width = buf.readUInt16BE(offset + 5)
            return width > 0 && height > 0 ? { width, height } : null
          }
          break
        }
        if (segLen < 2) break
        offset += segLen
      }
    }
    return null
  } catch {
    return null
  }
}

function resolvePexelsOrientation(aspect?: '16:9' | '9:16' | '1:1'): 'landscape' | 'portrait' | 'square' {
  if (aspect === '9:16') return 'portrait'
  if (aspect === '1:1') return 'square'
  return 'landscape'
}

function readHeaderCaseInsensitive(
  headers: { get: (name: string) => string | null } | Headers | undefined,
  names: string[],
): string | null {
  if (!headers || typeof headers.get !== 'function') return null
  for (const name of names) {
    const val = headers.get(name) ?? headers.get(name.toLowerCase())
    if (val !== null && String(val).trim().length > 0) return String(val).trim()
  }
  return null
}

export function parseRateLimitHeaders(
  headers: { get: (name: string) => string | null } | Headers | undefined,
  source: StockApiProviderId,
): StockRateLimitInfo | null {
  const limitRaw = readHeaderCaseInsensitive(headers, ['X-Ratelimit-Limit', 'X-RateLimit-Limit'])
  const remainingRaw = readHeaderCaseInsensitive(headers, ['X-Ratelimit-Remaining', 'X-RateLimit-Remaining'])
  const resetRaw = readHeaderCaseInsensitive(headers, ['X-Ratelimit-Reset', 'X-RateLimit-Reset'])
  const retryAfterRaw = readHeaderCaseInsensitive(headers, ['Retry-After'])

  const limit = limitRaw != null && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : null
  const remaining = remainingRaw != null && Number.isFinite(Number(remainingRaw)) ? Number(remainingRaw) : null

  let resetAtIso: string | null = null
  if (resetRaw != null && Number.isFinite(Number(resetRaw))) {
    const num = Number(resetRaw)
    // Pexels envia Unix epoch em segundos (> 1e9); Pixabay costuma enviar segundos restantes (< 1e7)
    const epochMs = num > 1_000_000_000 ? num * 1000 : Date.now() + num * 1000
    resetAtIso = new Date(epochMs).toISOString()
  } else if (retryAfterRaw != null && Number.isFinite(Number(retryAfterRaw))) {
    resetAtIso = new Date(Date.now() + Number(retryAfterRaw) * 1000).toISOString()
  }

  if (limit === null && remaining === null && resetAtIso === null) {
    return null
  }

  const windowNote =
    source === 'pexels'
      ? 'Limites reais retornados pelos cabeçalhos da Pexels API.'
      : 'Limites reais retornados pelos cabeçalhos da Pixabay API (cache obrigatório 24h).'

  return { limit, remaining, resetAtIso, windowNote }
}

function toConnectionSample(c: StockMediaCandidate): StockConnectionSample {
  return {
    id: c.id,
    origin: c.origin,
    mediaKind: c.mediaKind,
    title: c.title,
    author: c.author,
    previewUrl: sanitizeStockSecretFromText(c.previewUrl),
    url: sanitizeStockSecretFromText(c.url),
    width: c.width,
    height: c.height,
    durationSec: c.durationSec,
    license: c.license,
    attributionRequired: c.attributionRequired,
  }
}

export class StockFootageEngineService {
  private readonly fetchImpl: FetchLike
  private readonly hasCustomFetch: boolean
  private readonly dnsLookup?: (hostname: string) => Promise<string[]>
  private readonly downloadMaxBytes?: number
  private readonly downloadTimeoutMs?: number
  private readonly envOverride: NodeJS.ProcessEnv | null
  private readonly secretStore: StockMediaSecretStore | null
  private readonly sharedCacheDir: string | null
  private readonly mediaProbeImpl: StockMediaProbeFn | null
  private readonly personalLibraries = new Map<string, PersonalStockLibrary>()
  private readonly pixabayCache = new Map<string, PersistedPixabayCacheEntry>()
  private readonly lastRateLimits = new Map<StockApiProviderId, StockRateLimitInfo>()
  /** Registro server-side de candidatos devolvidos por `search()` (T45/T46 — impede forja de URL/licença). */
  private readonly candidateRegistry = new Map<string, { candidate: StockMediaCandidate; registeredAt: number }>()

  constructor(
    opts: {
      fetchImpl?: FetchLike
      dnsLookup?: (hostname: string) => Promise<string[]>
      downloadMaxBytes?: number
      downloadTimeoutMs?: number
      env?: NodeJS.ProcessEnv
      secretStore?: StockMediaSecretStore | null
      sharedCacheDir?: string | null
      mediaProbe?: StockMediaProbeFn | null
    } = {},
  ) {
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike)
    this.hasCustomFetch = Boolean(opts.fetchImpl)
    this.dnsLookup = opts.dnsLookup
    this.downloadMaxBytes = opts.downloadMaxBytes
    this.downloadTimeoutMs = opts.downloadTimeoutMs
    this.envOverride = opts.env ?? null
    // Se `opts.env` foi passado explicitamente sem `secretStore` (testes unitários isolados),
    // não mistura com SQLite real; caso contrário usa `defaultStockMediaSecretStore`.
    this.secretStore =
      opts.secretStore !== undefined
        ? opts.secretStore
        : opts.env
          ? null
          : defaultStockMediaSecretStore
    this.sharedCacheDir =
      opts.sharedCacheDir !== undefined
        ? opts.sharedCacheDir
        : opts.env
          ? null
          : this.resolveDefaultCacheDir()
    this.mediaProbeImpl = opts.mediaProbe ?? null
    this.loadPersistedPixabayCache()
  }

  private resolveDefaultCacheDir(): string | null {
    try {
      const paths = resolveCreativeRuntimePaths()
      const dir = path.join(paths.cacheDir, 'stock')
      fs.mkdirSync(dir, { recursive: true })
      return dir
    } catch {
      return null
    }
  }

  private getPixabayCacheFilePath(): string | null {
    if (!this.sharedCacheDir) return null
    return path.join(this.sharedCacheDir, 'pixabay-query-cache-24h.json')
  }

  private loadPersistedPixabayCache(): void {
    const file = this.getPixabayCacheFilePath()
    if (!file || !fs.existsSync(file)) return
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, PersistedPixabayCacheEntry>
      const now = Date.now()
      for (const [k, entry] of Object.entries(parsed)) {
        if (entry && typeof entry.expiresAt === 'number' && entry.expiresAt > now && Array.isArray(entry.items)) {
          this.pixabayCache.set(k, entry)
        }
      }
    } catch {
      /* ignora cache corrompido */
    }
  }

  private persistPixabayCache(): void {
    const file = this.getPixabayCacheFilePath()
    if (!file) return
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const now = Date.now()
      const obj: Record<string, PersistedPixabayCacheEntry> = {}
      for (const [k, entry] of this.pixabayCache.entries()) {
        if (entry.expiresAt > now) obj[k] = entry
      }
      fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8')
    } catch {
      /* cache em disco é best-effort */
    }
  }

  private resolveApiKey(provider: StockApiProviderId): string {
    if (this.secretStore) {
      const fromStore = this.secretStore.readApiKeyForMainProcess(provider, this.envOverride ?? undefined)
      if (fromStore.apiKey) return fromStore.apiKey
    }
    const env = this.envOverride ?? process.env
    const raw = provider === 'pexels' ? env.PEXELS_API_KEY : env.PIXABAY_API_KEY
    return String(raw ?? '').trim()
  }

  private isWikimediaAllowed(): boolean {
    if (!this.secretStore) return true
    return this.secretStore.isWikimediaEnabled()
  }

  registerPersonalLibrary(lib: PersonalStockLibrary): void {
    const resolved = path.resolve(lib.rootDir)
    this.personalLibraries.set(lib.id, { ...lib, rootDir: resolved })
  }

  listPersonalLibraries(): PersonalStockLibrary[] {
    const merged = new Map<string, PersonalStockLibrary>()
    if (this.secretStore) {
      for (const item of this.secretStore.listPersonalLibraries()) {
        merged.set(path.resolve(item.rootDir).toLowerCase(), {
          id: item.id,
          name: item.name,
          rootDir: item.rootDir,
          defaultAuthor: item.defaultAuthor,
          defaultLicense: item.defaultLicense,
        })
      }
    }
    for (const item of this.personalLibraries.values()) {
      merged.set(path.resolve(item.rootDir).toLowerCase(), item)
    }
    return Array.from(merged.values())
  }

  getLastObservedRateLimit(provider: StockApiProviderId): StockRateLimitInfo | null {
    return this.lastRateLimits.get(provider) ?? null
  }

  /**
   * Executa um teste REAL contra a API oficial da plataforma (nunca simulado).
   * Diferencia credencial válida, inválida, rate limit (429), serviço indisponível (5xx),
   * falha de rede, plataforma não configurada ou desativada.
   */
  async testConnection(
    source: StockSourceId,
    opts: { sampleQuery?: string; persistResult?: boolean } = {},
  ): Promise<StockConnectionTestResult> {
    const checkedAt = new Date().toISOString()
    const sampleQuery = (opts.sampleQuery || 'nature sunrise cinema').trim()
    const persist = opts.persistResult !== false && Boolean(this.secretStore)

    const finalize = (result: StockConnectionTestResult): StockConnectionTestResult => {
      if (persist && this.secretStore) {
        try {
          this.secretStore.saveConnectionTestResult(result)
        } catch {
          /* best-effort */
        }
      }
      return result
    }

    if (source === 'personal_library') {
      const libs = this.listPersonalLibraries()
      if (libs.length === 0) {
        return finalize({
          source,
          ok: false,
          state: 'not_configured',
          statusCode: null,
          message: 'Nenhuma pasta cadastrada no Acervo Pessoal.',
          checkedAt,
          rateLimit: null,
          samples: [],
        })
      }
      const existing = libs.filter((l) => fs.existsSync(l.rootDir))
      const videoSamples = await this.searchPersonalLibraries('', 'video', 3)
      const imageSamples = await this.searchPersonalLibraries('', 'image', 2)
      const samples = videoSamples.items
        .concat(imageSamples.items)
        .slice(0, 3)
        .map(toConnectionSample)
      return finalize({
        source,
        ok: existing.length > 0,
        state: existing.length > 0 ? 'valid' : 'service_unavailable',
        statusCode: null,
        message:
          existing.length > 0
            ? `${existing.length} pasta(s) acessível(is) no Acervo Pessoal.`
            : 'As pastas cadastradas no Acervo Pessoal não foram encontradas em disco.',
        checkedAt,
        rateLimit: null,
        samples,
      })
    }

    if (source === 'wikimedia_commons') {
      if (!this.isWikimediaAllowed()) {
        return finalize({
          source,
          ok: false,
          state: 'disabled',
          statusCode: null,
          message: 'Wikimedia Commons está desativada nas configurações.',
          checkedAt,
          rateLimit: null,
          samples: [],
        })
      }
      const wikiQuery = (opts.sampleQuery || 'sunrise landscape').trim()
      const endpoint =
        `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6` +
        `&gsrsearch=${encodeURIComponent(`${wikiQuery} filetype:bitmap`)}&gsrlimit=10` +
        `&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=640&format=json`
      try {
        const res = await this.fetchImpl(endpoint, {
          method: 'GET',
          headers: { 'User-Agent': ATLAS_STOCK_UA, Accept: 'application/json' },
        })
        if (res.status === 429) {
          return finalize({
            source,
            ok: false,
            state: 'rate_limited',
            statusCode: 429,
            message: 'Wikimedia Commons limitou temporariamente as requisições (HTTP 429).',
            checkedAt,
            rateLimit: null,
            samples: [],
          })
        }
        if (res.status >= 500) {
          return finalize({
            source,
            ok: false,
            state: 'service_unavailable',
            statusCode: res.status,
            message: `Wikimedia Commons temporariamente indisponível (HTTP ${res.status}).`,
            checkedAt,
            rateLimit: null,
            samples: [],
          })
        }
        if (!res.ok) {
          return finalize({
            source,
            ok: false,
            state: 'service_unavailable',
            statusCode: res.status,
            message: `Wikimedia Commons respondeu com HTTP ${res.status}.`,
            checkedAt,
            rateLimit: null,
            samples: [],
          })
        }
        const data = (await res.json()) as { query?: { pages?: Record<string, Record<string, unknown>> } }
        const parsed = this.parseWikimediaPages(data, sampleQuery, 'image')
          .filter((c) => evaluateStockLicenseCompliance(c).approved)
          .slice(0, 3)
        return finalize({
          source,
          ok: true,
          state: 'valid',
          statusCode: res.status,
          message:
            parsed.length > 0
              ? `Wikimedia Commons operacional (consulta pública sem API Key · ${parsed.length} amostra(s) comercialmente segura(s)).`
              : 'Wikimedia Commons operacional (consulta pública sem API Key verificada).',
          checkedAt,
          rateLimit: null,
          samples: parsed.map(toConnectionSample),
        })
      } catch (err) {
        return finalize({
          source,
          ok: false,
          state: 'network_error',
          statusCode: null,
          message: `Falha de rede ao consultar Wikimedia Commons: ${sanitizeStockSecretFromText(err instanceof Error ? err.message : String(err))}`,
          checkedAt,
          rateLimit: null,
          samples: [],
        })
      }
    }

    // Pexels ou Pixabay (exigem API Key)
    const apiKey = this.resolveApiKey(source)
    if (!apiKey) {
      return finalize({
        source,
        ok: false,
        state: 'not_configured',
        statusCode: null,
        message: `${source === 'pexels' ? 'Pexels' : 'Pixabay'} ainda não configurado — informe sua API Key oficial e salve antes de testar.`,
        checkedAt,
        rateLimit: null,
        samples: [],
      })
    }

    if (source === 'pexels') {
      const endpoint = `https://api.pexels.com/videos/search?query=${encodeURIComponent(sampleQuery)}&per_page=3&orientation=landscape`
      try {
        const res = await this.fetchImpl(endpoint, {
          method: 'GET',
          headers: { Authorization: apiKey, 'User-Agent': ATLAS_STOCK_UA },
        })
        const rateLimit = parseRateLimitHeaders(res.headers, 'pexels')
        if (rateLimit) this.lastRateLimits.set('pexels', rateLimit)

        if (res.status === 401 || res.status === 403) {
          return finalize({
            source,
            ok: false,
            state: 'invalid_key',
            statusCode: res.status,
            message: 'Credencial Pexels inválida ou revogada (HTTP ' + res.status + '). Verifique sua API Key em pexels.com/api.',
            checkedAt,
            rateLimit,
            samples: [],
          })
        }
        if (res.status === 429) {
          return finalize({
            source,
            ok: false,
            state: 'rate_limited',
            statusCode: 429,
            message: 'Limite de requisições da Pexels API atingido (HTTP 429). Aguarde o reset da janela.',
            checkedAt,
            rateLimit,
            samples: [],
          })
        }
        if (res.status >= 500) {
          return finalize({
            source,
            ok: false,
            state: 'service_unavailable',
            statusCode: res.status,
            message: `Serviço Pexels temporariamente indisponível (HTTP ${res.status}).`,
            checkedAt,
            rateLimit,
            samples: [],
          })
        }
        if (!res.ok) {
          return finalize({
            source,
            ok: false,
            state: 'service_unavailable',
            statusCode: res.status,
            message: `Pexels retornou HTTP ${res.status}.`,
            checkedAt,
            rateLimit,
            samples: [],
          })
        }
        const data = (await res.json()) as Record<string, unknown>
        const items = this.parsePexelsData(data, sampleQuery, 'video').slice(0, 3)
        return finalize({
          source,
          ok: true,
          state: 'valid',
          statusCode: res.status,
          message: `Conexão Pexels válida · ${items.length} amostra(s) real(is) recebida(s).`,
          checkedAt,
          rateLimit,
          samples: items.map(toConnectionSample),
        })
      } catch (err) {
        return finalize({
          source,
          ok: false,
          state: 'network_error',
          statusCode: null,
          message: `Falha de conexão com a Pexels API: ${sanitizeStockSecretFromText(err instanceof Error ? err.message : String(err), [apiKey])}`,
          checkedAt,
          rateLimit: null,
          samples: [],
        })
      }
    }

    // Pixabay
    const endpoint = `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(sampleQuery)}&per_page=3&safesearch=true`
    try {
      const res = await this.fetchImpl(endpoint, {
        method: 'GET',
        headers: { 'User-Agent': ATLAS_STOCK_UA },
      })
      const rateLimit = parseRateLimitHeaders(res.headers, 'pixabay')
      if (rateLimit) this.lastRateLimits.set('pixabay', rateLimit)

      if (res.status === 400 || res.status === 401 || res.status === 403) {
        const bodyText = sanitizeStockSecretFromText(await res.text().catch(() => ''), [apiKey])
        const isInvalidKey = res.status === 401 || res.status === 403 || /invalid api key|key/i.test(bodyText)
        return finalize({
          source,
          ok: false,
          state: isInvalidKey ? 'invalid_key' : 'service_unavailable',
          statusCode: res.status,
          message: isInvalidKey
            ? `Credencial Pixabay inválida (HTTP ${res.status}). Confirme sua chave em pixabay.com/api/docs.`
            : `Pixabay recusou a consulta (HTTP ${res.status}): ${bodyText.slice(0, 140)}`,
          checkedAt,
          rateLimit,
          samples: [],
        })
      }
      if (res.status === 429) {
        return finalize({
          source,
          ok: false,
          state: 'rate_limited',
          statusCode: 429,
          message: 'Limite de requisições da Pixabay API atingido (HTTP 429).',
          checkedAt,
          rateLimit,
          samples: [],
        })
      }
      if (res.status >= 500) {
        return finalize({
          source,
          ok: false,
          state: 'service_unavailable',
          statusCode: res.status,
          message: `Serviço Pixabay temporariamente indisponível (HTTP ${res.status}).`,
          checkedAt,
          rateLimit,
          samples: [],
        })
      }
      if (!res.ok) {
        return finalize({
          source,
          ok: false,
          state: 'service_unavailable',
          statusCode: res.status,
          message: `Pixabay retornou HTTP ${res.status}.`,
          checkedAt,
          rateLimit,
          samples: [],
        })
      }
      const data = (await res.json()) as { hits?: Array<Record<string, unknown>> }
      const items = this.parsePixabayData(data, sampleQuery, 'video').slice(0, 3)
      // Aproveita a resposta real já cacheando por 24h conforme termos da Pixabay
      const cacheKey = `video:${sampleQuery.toLowerCase()}:3`
      this.pixabayCache.set(cacheKey, { expiresAt: Date.now() + PIXABAY_CACHE_TTL_MS, items })
      this.persistPixabayCache()

      return finalize({
        source,
        ok: true,
        state: 'valid',
        statusCode: res.status,
        message: `Conexão Pixabay válida · ${items.length} amostra(s) real(is) recebida(s).`,
        checkedAt,
        rateLimit,
        samples: items.map(toConnectionSample),
      })
    } catch (err) {
      return finalize({
        source,
        ok: false,
        state: 'network_error',
        statusCode: null,
        message: `Falha de conexão com a Pixabay API: ${sanitizeStockSecretFromText(err instanceof Error ? err.message : String(err), [apiKey])}`,
        checkedAt,
        rateLimit: null,
        samples: [],
      })
    }
  }

  registerCandidate(candidate: StockMediaCandidate): string {
    const candidateId = `${candidate.origin}:${candidate.id}`
    this.candidateRegistry.set(candidateId, { candidate, registeredAt: Date.now() })
    // Evita crescimento ilimitado em sessões longas mantendo os 2.000 candidatos mais recentes
    if (this.candidateRegistry.size > 2000) {
      const oldestKey = this.candidateRegistry.keys().next().value
      if (oldestKey) this.candidateRegistry.delete(oldestKey)
    }
    return candidateId
  }

  getRegisteredCandidate(candidateId: string): StockMediaCandidate | null {
    const entry = this.candidateRegistry.get(String(candidateId ?? '').trim())
    return entry ? entry.candidate : null
  }

  /**
   * Baixa miniaturas de candidatos registrados (via `safeDownloadBuffer` SSRF-safe) e monta
   * uma folha de contato numerada (`#1`, `#2`, ...) em JPEG para inspeção visual real antes do download de vídeos (G5/T45).
   */
  async buildCandidatesContactSheet(input: {
    candidateIds: string[]
    outputDir: string
    cols?: number
    tileWidth?: number
    maxCandidates?: number
  }): Promise<{
    contactSheetPath: string | null
    thumbnails: Array<{
      index: number
      candidateId: string
      title: string
      origin: StockSourceId
      durationSec: number | null
      license: string
      thumbnailPath: string | null
      ok: boolean
      note?: string
    }>
    sheetBase64Jpeg: string | null
  }> {
    const maxCandidates = Math.max(1, Math.min(12, input.maxCandidates ?? 6))
    const cols = Math.max(1, Math.min(4, input.cols ?? 3))
    const tileW = Math.max(240, Math.min(640, input.tileWidth ?? 420))
    const tileH = Math.round((tileW * 9) / 16)
    const dir = path.resolve(input.outputDir, 'stock-previews')
    fs.mkdirSync(dir, { recursive: true })

    const thumbnails: Array<{
      index: number
      candidateId: string
      title: string
      origin: StockSourceId
      durationSec: number | null
      license: string
      thumbnailPath: string | null
      ok: boolean
      note?: string
    }> = []
    const validThumbPaths: string[] = []

    for (let i = 0; i < Math.min(maxCandidates, input.candidateIds.length); i += 1) {
      const cid = input.candidateIds[i]!
      const cand = this.getRegisteredCandidate(cid)
      if (!cand) {
        thumbnails.push({
          index: i + 1,
          candidateId: cid,
          title: 'Não encontrado no registro de busca',
          origin: 'pexels',
          durationSec: null,
          license: '',
          thumbnailPath: null,
          ok: false,
          note: 'CANDIDATE_NOT_REGISTERED',
        })
        continue
      }

      const safeFile = `thumb_${String(i + 1).padStart(2, '0')}_${cid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)}.jpg`
      const thumbPath = path.join(dir, safeFile)
      try {
        if (cand.origin === 'personal_library') {
          const registeredRoots = this.listPersonalLibraries().map((l) => l.rootDir)
          const check = validateContainedPath(cand.previewUrl, registeredRoots)
          if (!check.allowed || !fs.existsSync(check.resolvedPath)) {
            throw new Error('Arquivo da biblioteca pessoal inacessível.')
          }
          if (cand.mediaKind === 'image') {
            await runFfmpegResult(
              ['-y', '-i', check.resolvedPath, '-vf', `scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2`, '-q:v', '4', thumbPath],
              { timeoutMs: 20_000 },
            )
          } else {
            await runFfmpegResult(
              ['-y', '-ss', '0.5', '-i', check.resolvedPath, '-frames:v', '1', '-vf', `scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2`, '-q:v', '4', thumbPath],
              { timeoutMs: 20_000 },
            )
          }
        } else {
          const previewUrl = cand.previewUrl?.trim()
          if (!previewUrl || !/^https:\/\//i.test(previewUrl)) {
            throw new Error('URL de miniatura ausente ou não-HTTPS.')
          }
          const { buffer } = await safeDownloadBuffer(previewUrl, {
            fetchImpl: this.fetchImpl,
            headers: { 'User-Agent': ATLAS_STOCK_UA },
            maxBytes: 12 * 1024 * 1024,
            timeoutMs: 20_000,
            maxRedirects: 5,
            skipDnsLookup: this.hasCustomFetch && !this.dnsLookup,
            dnsLookup: this.dnsLookup,
          })
          const rawThumb = path.join(dir, `raw_${safeFile}`)
          writeFileAtomicSync(rawThumb, buffer)
          await runFfmpegResult(
            ['-y', '-i', rawThumb, '-frames:v', '1', '-vf', `scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2`, '-q:v', '4', thumbPath],
            { timeoutMs: 20_000 },
          )
          try {
            fs.unlinkSync(rawThumb)
          } catch {
            /* ignore */
          }
        }
        if (fs.existsSync(thumbPath) && fs.statSync(thumbPath).size > 100) {
          validThumbPaths.push(thumbPath)
          thumbnails.push({
            index: i + 1,
            candidateId: cid,
            title: cand.title,
            origin: cand.origin,
            durationSec: cand.durationSec,
            license: cand.license,
            thumbnailPath: thumbPath,
            ok: true,
          })
        } else {
          throw new Error('Miniatura não gerada.')
        }
      } catch (err) {
        thumbnails.push({
          index: i + 1,
          candidateId: cid,
          title: cand.title,
          origin: cand.origin,
          durationSec: cand.durationSec,
          license: cand.license,
          thumbnailPath: null,
          ok: false,
          note: err instanceof Error ? err.message : String(err),
        })
      }
    }

    if (validThumbPaths.length === 0) {
      return { contactSheetPath: null, thumbnails, sheetBase64Jpeg: null }
    }

    const rows = Math.ceil(validThumbPaths.length / cols)
    const sheetPath = path.join(dir, `stock_sheet_${Date.now().toString(36)}_${validThumbPaths.length}x.jpg`)
    if (validThumbPaths.length === 1) {
      fs.copyFileSync(validThumbPaths[0]!, sheetPath)
    } else {
      const inputs: string[] = []
      const labels: string[] = []
      for (let i = 0; i < validThumbPaths.length; i += 1) {
        inputs.push('-i', validThumbPaths[i]!)
        labels.push(`[${i}:v]`)
      }
      const filter = `${labels.join('')}concat=n=${validThumbPaths.length}:v=1:a=0,tile=${cols}x${rows}:padding=6:color=0x161616`
      const ffRes = await runFfmpegResult(
        ['-y', ...inputs, '-filter_complex', filter, '-frames:v', '1', '-q:v', '4', sheetPath],
        { timeoutMs: 30_000 },
      )
      if (ffRes.code !== 0 || !fs.existsSync(sheetPath)) {
        fs.copyFileSync(validThumbPaths[0]!, sheetPath)
      }
    }

    const sheetBase64Jpeg = fs.existsSync(sheetPath)
      ? fs.readFileSync(sheetPath).toString('base64')
      : null
    return { contactSheetPath: sheetPath, thumbnails, sheetBase64Jpeg }
  }

  async search(request: StockSearchRequest): Promise<StockSearchResult> {
    const sources: StockSourceId[] = request.sources?.length
      ? request.sources
      : ['personal_library', 'pexels', 'pixabay', 'wikimedia_commons']
    const limit = Math.max(1, Math.min(40, request.limitPerSource ?? 10))
    const page = Math.max(1, Math.floor(request.page ?? 1))
    const includeLowRelevance = request.includeLowRelevance === true
    const keywords = request.query
      .split(/[\s,;]+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3)

    const rawCandidates: StockMediaCandidate[] = []
    const sourceDiagnostics: StockSourceDiagnostic[] = []
    let anyHasNextPage = false

    for (const source of sources) {
      if (source === 'personal_library') {
        const libs = this.listPersonalLibraries()
        const { items, totalResults, hasNextPage } = await this.searchPersonalLibraries(
          request.query,
          request.mediaKind,
          limit,
          page,
        )
        if (hasNextPage) anyHasNextPage = true
        rawCandidates.push(...items)
        sourceDiagnostics.push({
          source,
          ok: true,
          count: items.length,
          state: libs.length > 0 ? 'valid' : 'not_configured',
          page,
          totalResults,
          hasNextPage,
          note: `${libs.length} biblioteca(s) pessoal(is) consultada(s) (página ${page}, total=${totalResults}).`,
        })
      } else if (source === 'pexels') {
        const key = this.resolveApiKey('pexels')
        if (!key) {
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            state: 'not_configured',
            page,
            note: 'Pexels API Key não configurada em Configurações → Bancos de mídia.',
          })
          continue
        }
        try {
          const { items, rateLimit, totalResults, hasNextPage } = await this.searchPexels(
            request.query,
            request.mediaKind,
            limit,
            key,
            request.preferredAspect,
            page,
          )
          if (hasNextPage) anyHasNextPage = true
          rawCandidates.push(...items)
          sourceDiagnostics.push({
            source,
            ok: true,
            count: items.length,
            state: 'valid',
            rateLimit,
            page,
            totalResults,
            hasNextPage,
            note: `Pexels API oficial consultada (página ${page}).`,
          })
        } catch (err) {
          const msg = sanitizeStockSecretFromText(err instanceof Error ? err.message : String(err), [key])
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            state: /401|403/.test(msg)
              ? 'invalid_key'
              : /429/.test(msg)
                ? 'rate_limited'
                : /5\d\d/.test(msg)
                  ? 'service_unavailable'
                  : 'network_error',
            page,
            note: msg,
          })
        }
      } else if (source === 'pixabay') {
        const key = this.resolveApiKey('pixabay')
        if (!key) {
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            state: 'not_configured',
            page,
            note: 'Pixabay API Key não configurada em Configurações → Bancos de mídia.',
          })
          continue
        }
        try {
          const { items, rateLimit, fromCache, totalResults, hasNextPage } = await this.searchPixabay(
            request.query,
            request.mediaKind,
            limit,
            key,
            page,
          )
          if (hasNextPage) anyHasNextPage = true
          rawCandidates.push(...items)
          sourceDiagnostics.push({
            source,
            ok: true,
            count: items.length,
            state: 'valid',
            rateLimit,
            page,
            totalResults,
            hasNextPage,
            note: fromCache
              ? `Pixabay API atendida pelo cache local de 24h (página ${page}).`
              : `Pixabay API oficial consultada (página ${page}).`,
          })
        } catch (err) {
          const msg = sanitizeStockSecretFromText(err instanceof Error ? err.message : String(err), [key])
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            state: /400|401|403|invalid api key/i.test(msg)
              ? 'invalid_key'
              : /429/.test(msg)
                ? 'rate_limited'
                : /5\d\d/.test(msg)
                  ? 'service_unavailable'
                  : 'network_error',
            page,
            note: msg,
          })
        }
      } else if (source === 'wikimedia_commons') {
        if (!this.isWikimediaAllowed()) {
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            state: 'disabled',
            page,
            note: 'Wikimedia Commons desativada nas configurações.',
          })
          continue
        }
        try {
          const { items, hasNextPage } = await this.searchWikimediaCommons(
            request.query,
            request.mediaKind,
            limit,
            page,
          )
          if (hasNextPage) anyHasNextPage = true
          rawCandidates.push(...items)
          sourceDiagnostics.push({
            source,
            ok: true,
            count: items.length,
            state: 'valid',
            page,
            hasNextPage,
            note: `Wikimedia Commons MediaWiki API consultada com filtro comercial estrito (página ${page}).`,
          })
        } catch (err) {
          const msg = sanitizeStockSecretFromText(err instanceof Error ? err.message : String(err))
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            state: /429/.test(msg)
              ? 'rate_limited'
              : /5\d\d/.test(msg)
                ? 'service_unavailable'
                : 'network_error',
            page,
            note: msg,
          })
        }
      }
    }

    let rejectedCount = 0
    const evaluated = rawCandidates
      .map((candidate) => {
        const licenseCheck = evaluateStockLicenseCompliance(candidate)
        const relevance = scoreStockNarrativeRelevance(candidate, {
          keywords,
          preferredAspect: request.preferredAspect,
          minDurationSec: request.minDurationSec,
        })
        const accepted = licenseCheck.approved && (includeLowRelevance || relevance.accepted)
        if (!accepted) {
          rejectedCount += 1
        }
        const candidateId = licenseCheck.approved ? this.registerCandidate(candidate) : `${candidate.origin}:${candidate.id}`
        return { candidateId, candidate, licenseCheck, relevance, accepted }
      })
      .filter((entry) => entry.accepted)
      .sort((a, b) => b.relevance.score - a.relevance.score)
      .map(({ candidateId, candidate, licenseCheck, relevance }) => ({
        candidateId,
        candidate,
        licenseCheck,
        relevance,
      }))

    const knownTotals = sourceDiagnostics
      .map((d) => d.totalResults)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    const totalResults = knownTotals.length > 0 ? knownTotals.reduce((acc, v) => acc + v, 0) : null

    return {
      candidates: evaluated,
      rejectedCount,
      page,
      perPage: limit,
      totalResults,
      hasNextPage: anyHasNextPage,
      sourceDiagnostics,
    }
  }

  private async searchPersonalLibraries(
    query: string,
    mediaKind: 'video' | 'image',
    limit: number,
    page = 1,
  ): Promise<{ items: StockMediaCandidate[]; totalResults: number; hasNextPage: boolean }> {
    const rawTokens = query
      .toLowerCase()
      .split(/[\s,;/]+/)
      .filter((t) => t.length >= 2)
    const bilingualEquiv: Record<string, string[]> = {
      road: ['estrada', 'caminho'],
      sunrise: ['amanhecer', 'nascer'],
      sunset: ['entardecer', 'crepusculo'],
      stars: ['estrela', 'estrelas', 'ceu'],
      starry: ['estrelado', 'estrela', 'ceu'],
      christmas: ['natal', 'natalino'],
      candle: ['vela', 'velas'],
      night: ['noite', 'noturno'],
      lights: ['luz', 'luzes'],
      storm: ['tempestade', 'nuvens'],
      wall: ['muro', 'pedra'],
      ocean: ['mar', 'oceano'],
      rain: ['chuva'],
      estrada: ['road', 'horizon'],
      amanhecer: ['sunrise', 'dawn'],
      natal: ['christmas', 'holiday'],
      vela: ['candle', 'flame'],
    }
    const tokens = Array.from(
      new Set(
        rawTokens.flatMap((t) => [t, ...(bilingualEquiv[t] ?? [])]),
      ),
    )
    const allowedExts = new Set(mediaKind === 'video' ? EDITOR_VIDEO_EXTENSIONS : EDITOR_IMAGE_EXTENSIONS)
    const out: StockMediaCandidate[] = []

    for (const lib of this.listPersonalLibraries()) {
      if (!fs.existsSync(lib.rootDir)) continue
      const entries = fs.readdirSync(lib.rootDir, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isFile()) continue
        const fullPath = path.join(lib.rootDir, entry.name)
        const kind = editorAssetKindFromPath(fullPath)
        if (kind !== mediaKind) continue
        const ext = path.extname(entry.name).slice(1).toLowerCase()
        if (!allowedExts.has(ext)) continue
        const lowerName = entry.name.toLowerCase()
        if (tokens.length > 0 && !tokens.some((t) => lowerName.includes(t))) continue

        let probedWidth = 1920
        let probedHeight = 1080
        let probedDuration: number | null = mediaKind === 'video' ? 8 : null
        if (mediaKind === 'image') {
          const dims = probeImageFileDimensions(fullPath)
          if (dims) {
            probedWidth = dims.width
            probedHeight = dims.height
          }
        } else {
          try {
            const p = this.mediaProbeImpl
              ? await this.mediaProbeImpl(fullPath)
              : await probeVideo(fullPath).then((v) => ({
                  width: v.width,
                  height: v.height,
                  durationSec: v.duration,
                  fps: v.fps,
                }))
            if (p.width > 0 && p.height > 0) {
              probedWidth = p.width
              probedHeight = p.height
            }
            if (p.durationSec > 0) {
              probedDuration = p.durationSec
            }
          } catch {
            /* mantém fallback seguro para arquivos sintéticos em testes unitários */
          }
        }

        out.push({
          id: `${lib.id}-${crypto.createHash('sha1').update(fullPath).digest('hex').slice(0, 10)}`,
          origin: 'personal_library',
          mediaKind,
          title: path.parse(entry.name).name.replace(/[_-]+/g, ' '),
          url: `file://${fullPath.replace(/\\/g, '/')}`,
          previewUrl: fullPath,
          downloadUrl: fullPath,
          author: lib.defaultAuthor,
          license: lib.defaultLicense || 'Personal Library Commercial Authorized',
          commercialUseAllowed: true,
          attributionRequired: false,
          usageRestrictions: ['Uso autorizado pelo proprietário da biblioteca pessoal.'],
          width: probedWidth,
          height: probedHeight,
          durationSec: probedDuration,
          tags: path
            .parse(entry.name)
            .name.split(/[\s_-]+/)
            .filter(Boolean),
        })
      }
    }
    const startIdx = Math.max(0, (page - 1) * limit)
    const paged = out.slice(startIdx, startIdx + limit)
    return { items: paged, totalResults: out.length, hasNextPage: startIdx + paged.length < out.length }
  }

  private parsePexelsData(
    data: Record<string, unknown>,
    query: string,
    mediaKind: 'video' | 'image',
  ): StockMediaCandidate[] {
    if (mediaKind === 'video') {
      const videos = Array.isArray(data.videos) ? (data.videos as Array<Record<string, unknown>>) : []
      return videos
        .map((v): StockMediaCandidate | null => {
          const files = Array.isArray(v.video_files) ? (v.video_files as Array<Record<string, unknown>>) : []
          const best =
            files.find((f) => Number(f.width) >= 1280 && Number(f.width) <= 2560 && String(f.file_type).includes('mp4')) ??
            files.find((f) => Number(f.width) >= 1280 && String(f.file_type).includes('mp4')) ??
            files[0]
          if (!best || typeof best.link !== 'string') return null
          const user = (v.user ?? {}) as Record<string, unknown>
          const rawSlug = String(v.url ?? '').split('/').filter(Boolean).pop() || ''
          const slugWords = rawSlug
            .replace(/-\d+$/, '')
            .split(/[-_\s]+/)
            .map((w) => w.trim())
            .filter((w) => w.length >= 2)
          const apiTags = Array.isArray(v.tags) ? v.tags.map((t) => String(t).trim()).filter(Boolean) : []
          const title = slugWords.join(' ') || query
          const videoPictures = Array.isArray(v.video_pictures)
            ? (v.video_pictures as Array<Record<string, unknown>>)
            : []
          const firstPicture = videoPictures
            .map((pic) => (typeof pic?.picture === 'string' ? pic.picture.trim() : ''))
            .find(Boolean)
          const previewThumb =
            (typeof v.image === 'string' && v.image.trim()) || firstPicture || best.link
          return {
            id: String(v.id ?? ''),
            origin: 'pexels',
            mediaKind: 'video',
            title,
            url: String(v.url ?? ''),
            previewUrl: previewThumb,
            downloadUrl: best.link,
            author: String(user.name ?? 'Pexels Contributor'),
            license: 'Pexels License (Commercial OK)',
            commercialUseAllowed: true,
            attributionRequired: false,
            usageRestrictions: ['Não revender cópias não modificadas; não implicar endosso de pessoas identificáveis.'],
            width: Number(best.width) || Number(v.width) || 1920,
            height: Number(best.height) || Number(v.height) || 1080,
            durationSec: Number(v.duration) || null,
            tags: apiTags.length > 0 ? apiTags : slugWords,
          }
        })
        .filter((x): x is StockMediaCandidate => Boolean(x))
    }

    const photos = Array.isArray(data.photos) ? (data.photos as Array<Record<string, unknown>>) : []
    return photos
      .map((p): StockMediaCandidate | null => {
        const src = (p.src ?? {}) as Record<string, unknown>
        const downloadUrl = String(src.large2x ?? src.original ?? src.large ?? '')
        if (!downloadUrl) return null
        const altWords = String(p.alt ?? '')
          .split(/[\s,;_-]+/)
          .map((w) => w.trim())
          .filter((w) => w.length >= 2)
        return {
          id: String(p.id ?? ''),
          origin: 'pexels',
          mediaKind: 'image',
          title: String(p.alt ?? query) || query,
          url: String(p.url ?? ''),
          previewUrl: String(src.medium ?? downloadUrl),
          downloadUrl,
          author: String(p.photographer ?? 'Pexels Photographer'),
          license: 'Pexels License (Commercial OK)',
          commercialUseAllowed: true,
          attributionRequired: false,
          usageRestrictions: ['Não revender cópias não modificadas; não implicar endosso de marcas/pessoas.'],
          width: Number(p.width) || 1920,
          height: Number(p.height) || 1080,
          durationSec: null,
          tags: altWords.length > 0 ? altWords : String(p.url ?? '').split(/[-/\s]+/).filter((w) => w.length >= 3),
        }
      })
      .filter((x): x is StockMediaCandidate => Boolean(x))
  }

  private async searchPexels(
    query: string,
    mediaKind: 'video' | 'image',
    limit: number,
    apiKey: string,
    preferredAspect?: '16:9' | '9:16' | '1:1',
    page = 1,
  ): Promise<{
    items: StockMediaCandidate[]
    rateLimit: StockRateLimitInfo | null
    totalResults: number | null
    hasNextPage: boolean
  }> {
    const orientation = resolvePexelsOrientation(preferredAspect)
    const endpoint =
      mediaKind === 'video'
        ? `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&per_page=${limit}&page=${page}&orientation=${orientation}`
        : `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${limit}&page=${page}&orientation=${orientation}`

    const res = await this.fetchImpl(endpoint, {
      method: 'GET',
      headers: { Authorization: apiKey, 'User-Agent': ATLAS_STOCK_UA },
    })
    const rateLimit = parseRateLimitHeaders(res.headers, 'pexels')
    if (rateLimit) this.lastRateLimits.set('pexels', rateLimit)
    if (!res.ok) throw new Error(`Pexels HTTP ${res.status}`)
    const data = (await res.json()) as Record<string, unknown>
    const items = this.parsePexelsData(data, query, mediaKind)
    const totalResults = typeof data.total_results === 'number' ? data.total_results : null
    const hasNextPage = Boolean(data.next_page) || (totalResults !== null && page * limit < totalResults)
    return { items, rateLimit, totalResults, hasNextPage }
  }

  private parsePixabayData(
    data: { hits?: Array<Record<string, unknown>> },
    query: string,
    mediaKind: 'video' | 'image',
  ): StockMediaCandidate[] {
    const hits = Array.isArray(data.hits) ? data.hits : []
    return hits
      .map((h): StockMediaCandidate | null => {
        const tags = String(h.tags ?? '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
        if (mediaKind === 'video') {
          const videos = (h.videos ?? {}) as Record<string, Record<string, unknown>>
          const best = videos.large ?? videos.medium ?? videos.small
          const downloadUrl = String(best?.url ?? '')
          if (!downloadUrl) return null
          const thumbFromVideos = [
            best?.thumbnail,
            videos.medium?.thumbnail,
            videos.small?.thumbnail,
            videos.tiny?.thumbnail,
          ]
            .map((val) => (typeof val === 'string' ? val.trim() : ''))
            .find(Boolean)
          const pictureId = typeof h.picture_id === 'string' ? h.picture_id.trim() : ''
          const previewThumb =
            thumbFromVideos ||
            (pictureId ? `https://i.vimeocdn.com/video/${pictureId}_640x360.jpg` : '') ||
            downloadUrl
          return {
            id: String(h.id ?? ''),
            origin: 'pixabay',
            mediaKind: 'video',
            title: tags.join(' ') || query,
            url: String(h.pageURL ?? ''),
            previewUrl: previewThumb,
            downloadUrl,
            author: String(h.user ?? 'Pixabay Contributor'),
            license: 'Pixabay Content License (Commercial OK)',
            commercialUseAllowed: true,
            attributionRequired: false,
            usageRestrictions: ['Cache obrigatório 24h; proibido redistribuir em banco concorrente de stock.'],
            width: Number(best?.width) || 1920,
            height: Number(best?.height) || 1080,
            durationSec: Number(h.duration) || null,
            tags,
          }
        }
        const downloadUrl = String(h.largeImageURL ?? h.webformatURL ?? '')
        if (!downloadUrl) return null
        return {
          id: String(h.id ?? ''),
          origin: 'pixabay',
          mediaKind: 'image',
          title: tags.join(' ') || query,
          url: String(h.pageURL ?? ''),
          previewUrl: String(h.previewURL ?? downloadUrl),
          downloadUrl,
          author: String(h.user ?? 'Pixabay Contributor'),
          license: 'Pixabay Content License (Commercial OK)',
          commercialUseAllowed: true,
          attributionRequired: false,
          usageRestrictions: ['Cache obrigatório 24h; respeitar marcas/pessoas retratadas.'],
          width: Number(h.imageWidth) || 1920,
          height: Number(h.imageHeight) || 1080,
          durationSec: null,
          tags,
        }
      })
      .filter((x): x is StockMediaCandidate => Boolean(x))
  }

  private async searchPixabay(
    query: string,
    mediaKind: 'video' | 'image',
    limit: number,
    apiKey: string,
    page = 1,
  ): Promise<{
    items: StockMediaCandidate[]
    rateLimit: StockRateLimitInfo | null
    fromCache: boolean
    totalResults: number | null
    hasNextPage: boolean
  }> {
    const cacheKey = `${mediaKind}:${query.toLowerCase()}:${limit}:p${page}`
    const cached = this.pixabayCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return {
        items: cached.items,
        rateLimit: this.lastRateLimits.get('pixabay') ?? null,
        fromCache: true,
        totalResults: null,
        hasNextPage: cached.items.length >= limit,
      }
    }

    const endpoint =
      mediaKind === 'video'
        ? `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&per_page=${Math.max(3, limit)}&page=${page}&safesearch=true`
        : `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&per_page=${Math.max(3, limit)}&page=${page}&safesearch=true&image_type=photo`

    const res = await this.fetchImpl(endpoint, {
      method: 'GET',
      headers: { 'User-Agent': ATLAS_STOCK_UA },
    })
    const rateLimit = parseRateLimitHeaders(res.headers, 'pixabay')
    if (rateLimit) this.lastRateLimits.set('pixabay', rateLimit)
    if (!res.ok) {
      const detail = sanitizeStockSecretFromText(await res.text().catch(() => ''), [apiKey]).slice(0, 120)
      throw new Error(`Pixabay HTTP ${res.status}${detail ? `: ${detail}` : ''}`)
    }
    const data = (await res.json()) as { hits?: Array<Record<string, unknown>>; totalHits?: number }
    const items = this.parsePixabayData(data, query, mediaKind)
    const totalResults = typeof data.totalHits === 'number' ? data.totalHits : null
    const hasNextPage = totalResults !== null ? page * limit < totalResults : items.length >= limit

    this.pixabayCache.set(cacheKey, { expiresAt: Date.now() + PIXABAY_CACHE_TTL_MS, items })
    this.persistPixabayCache()
    return { items, rateLimit, fromCache: false, totalResults, hasNextPage }
  }

  private parseWikimediaPages(
    data: { query?: { pages?: Record<string, Record<string, unknown>> } },
    query: string,
    mediaKind: 'video' | 'image',
  ): StockMediaCandidate[] {
    const pages = Object.values(data.query?.pages ?? {})
    return pages
      .map((page): StockMediaCandidate | null => {
        const infoList = Array.isArray(page.imageinfo) ? (page.imageinfo as Array<Record<string, unknown>>) : []
        const info = infoList[0]
        if (!info || typeof info.url !== 'string') return null
        const mime = String(info.mime ?? '')
        if (mediaKind === 'video' && !mime.startsWith('video/')) return null
        if (mediaKind === 'image' && !mime.startsWith('image/')) return null
        const meta = (info.extmetadata ?? {}) as Record<string, { value?: string }>
        const license = String(meta.LicenseShortName?.value ?? 'Unknown').trim()
        const artistRaw = String(meta.Artist?.value ?? 'Wikimedia Contributor').replace(/<[^>]+>/g, '').trim()
        const isCommercialSafe =
          /\b(cc0|public domain|pd|cc[- ]by(\s+sa)?\s*[1-4]\.\d)\b/i.test(license) &&
          !/nc|non-?commercial|nd/i.test(license)
        const title = String(page.title ?? query).replace(/^File:/i, '').replace(/\.[^.]+$/, '')
        const thumbUrl = typeof info.thumburl === 'string' && info.thumburl.trim() ? info.thumburl.trim() : ''
        return {
          id: String(page.pageid ?? title),
          origin: 'wikimedia_commons',
          mediaKind,
          title,
          url: String(info.descriptionurl ?? info.url),
          previewUrl: thumbUrl || String(info.url),
          downloadUrl: String(info.url),
          author: artistRaw || 'Wikimedia Commons Contributor',
          license,
          commercialUseAllowed: isCommercialSafe,
          attributionRequired: /cc[- ]by/i.test(license),
          usageRestrictions: /sa/i.test(license)
            ? ['ShareAlike: manter nota de atribuição e licença compatível.']
            : ['Atribuição conforme termos da licença Wikimedia verificada.'],
          width: Number(info.width) || 1280,
          height: Number(info.height) || 720,
          durationSec: mediaKind === 'video' ? Number(info.duration) || 8 : null,
          tags: [...title.split(/[\s_-]+/), ...query.split(/\s+/)].filter(Boolean),
        }
      })
      .filter((x): x is StockMediaCandidate => Boolean(x))
  }

  private async searchWikimediaCommons(
    query: string,
    mediaKind: 'video' | 'image',
    limit: number,
    page = 1,
  ): Promise<{ items: StockMediaCandidate[]; hasNextPage: boolean }> {
    const mimeHint = mediaKind === 'video' ? 'filetype:video' : 'filetype:bitmap'
    const offset = Math.max(0, (page - 1) * limit)
    const endpoint =
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6` +
      `&gsrsearch=${encodeURIComponent(`${query} ${mimeHint}`)}&gsrlimit=${limit}&gsroffset=${offset}` +
      `&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=640&format=json`

    const res = await this.fetchImpl(endpoint, {
      method: 'GET',
      headers: { 'User-Agent': ATLAS_STOCK_UA, Accept: 'application/json' },
    })
    if (!res.ok) throw new Error(`Wikimedia Commons HTTP ${res.status}`)
    const data = (await res.json()) as {
      continue?: { gsroffset?: number }
      query?: { pages?: Record<string, Record<string, unknown>> }
    }
    return {
      items: this.parseWikimediaPages(data, query, mediaKind),
      hasNextPage: Boolean(data.continue?.gsroffset),
    }
  }

  private readCacheIndex(): StockCacheIndexEntry[] {
    if (!this.sharedCacheDir) return []
    const indexPath = path.join(this.sharedCacheDir, 'media-dedup-index.json')
    if (!fs.existsSync(indexPath)) return []
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'))
      return Array.isArray(parsed) ? (parsed as StockCacheIndexEntry[]) : []
    } catch {
      return []
    }
  }

  private writeCacheIndex(entries: StockCacheIndexEntry[]): void {
    if (!this.sharedCacheDir) return
    try {
      fs.mkdirSync(this.sharedCacheDir, { recursive: true })
      writeFileAtomicSync(
        path.join(this.sharedCacheDir, 'media-dedup-index.json'),
        JSON.stringify(entries.slice(-500), null, 2),
      )
    } catch {
      /* best-effort */
    }
  }

  /**
   * Lê o ledger de proveniência (`STOCK_PROVENANCE_LEDGER.json`) de uma produção,
   * expondo atribuições obrigatórias para inspeção e para o futuro Release Studio.
   */
  readProvenanceLedger(destinationDir: string): StockLicenseProvenanceRecord[] {
    const ledgerPath = path.join(path.resolve(destinationDir), 'STOCK_PROVENANCE_LEDGER.json')
    if (!fs.existsSync(ledgerPath)) return []
    try {
      const parsed = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'))
      return Array.isArray(parsed) ? (parsed as StockLicenseProvenanceRecord[]) : []
    } catch {
      return []
    }
  }

  /**
   * Baixa (ou reutiliza do cache deduplicado / copia do acervo pessoal) uma mídia estritamente
   * aprovada em licença, valida integridade em disco, sugere adaptação cromática e registra no ledger obrigatório.
   */
  async acquireLicensedCandidate(input: {
    candidate: StockMediaCandidate
    destinationDir: string
    narrativePurpose: string
    targetPaletteHint?: string
    productionId?: string | null
    /** Quando true, executa sondagem real FFmpeg de stream/resolução/duração no arquivo baixado. */
    verifyTechnicalIntegrity?: boolean
  }): Promise<AcquiredStockMediaResult> {
    const check = evaluateStockLicenseCompliance(input.candidate)
    if (!check.approved) {
      throw new Error(`Download bloqueado por licença/origem: ${check.reasons.join(' ')}`)
    }

    const stockDir = path.resolve(input.destinationDir, 'stock', input.candidate.origin)
    fs.mkdirSync(stockDir, { recursive: true })

    const extFromUrl = sanitizeMediaExtension(input.candidate.downloadUrl, input.candidate.mediaKind)
    const safeId = input.candidate.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)
    const targetPath = path.join(stockDir, `stock_${input.candidate.origin}_${safeId}${extFromUrl}`)
    const cacheKey = `${input.candidate.origin}:${input.candidate.id}`

    let deduplicatedFromCache = false
    const existingCacheEntries = this.readCacheIndex()
    const cacheHit = existingCacheEntries.find(
      (entry) => entry.cacheKey === cacheKey && fs.existsSync(entry.cachedFilePath),
    )

    if (fs.existsSync(targetPath) && fs.statSync(targetPath).size >= 32) {
      // Arquivo já existe nesta produção — evita download duplicado
      deduplicatedFromCache = true
    } else if (cacheHit && input.candidate.origin !== 'personal_library') {
      const cachedBuf = fs.readFileSync(cacheHit.cachedFilePath)
      const cachedHash = crypto.createHash('sha256').update(cachedBuf).digest('hex')
      if (cachedBuf.length >= 32 && cachedHash === cacheHit.sha256) {
        fs.copyFileSync(cacheHit.cachedFilePath, targetPath)
        deduplicatedFromCache = true
      }
    }

    if (!deduplicatedFromCache) {
      if (input.candidate.origin === 'personal_library') {
        const registeredRoots = this.listPersonalLibraries().map((l) => l.rootDir)
        const containment = validateContainedPath(input.candidate.downloadUrl, registeredRoots)
        if (!containment.allowed) {
          throw new Error(
            `PERSONAL_LIBRARY_PATH_BLOCKED: Caminho da biblioteca pessoal fora das pastas registradas (${containment.reason || 'bloqueado'}).`,
          )
        }
        if (!fs.existsSync(containment.resolvedPath)) {
          throw new Error(`Arquivo da biblioteca pessoal não encontrado: ${containment.resolvedPath}`)
        }
        fs.copyFileSync(containment.resolvedPath, targetPath)
      } else {
        const defaultMaxBytes =
          input.candidate.mediaKind === 'image' ? 30 * 1024 * 1024 : 250 * 1024 * 1024
        const { buffer: buf } = await safeDownloadBuffer(input.candidate.downloadUrl, {
          fetchImpl: this.fetchImpl,
          headers: { 'User-Agent': ATLAS_STOCK_UA },
          maxBytes: this.downloadMaxBytes ?? defaultMaxBytes,
          timeoutMs: this.downloadTimeoutMs ?? 60_000,
          maxRedirects: 5,
          skipDnsLookup: this.hasCustomFetch && !this.dnsLookup,
          dnsLookup: this.dnsLookup,
        })
        if (buf.length < 32) throw new Error('Arquivo baixado inválido ou vazio.')
        writeFileAtomicSync(targetPath, buf)
      }
    }

    const fileBuf = fs.readFileSync(targetPath)
    if (fileBuf.length < 32) {
      throw new Error('Arquivo de mídia licenciada inválido ou truncado (< 32 bytes).')
    }
    const sha256 = crypto.createHash('sha256').update(fileBuf).digest('hex')

    // Validação técnica real (integridade, resolução e duração) quando ativada ou com probe injetado
    let technicalValidation: AcquiredStockMediaResult['technicalValidation'] = {
      validated: false,
      width: input.candidate.width,
      height: input.candidate.height,
      durationSec: input.candidate.durationSec,
      fps: input.candidate.mediaKind === 'video' ? 24 : null,
      note: 'Integridade de bytes e SHA-256 verificados.',
    }

    if (input.verifyTechnicalIntegrity || this.mediaProbeImpl) {
      try {
        let probed: { width: number; height: number; durationSec: number; fps: number }
        if (this.mediaProbeImpl) {
          probed = await this.mediaProbeImpl(targetPath)
        } else if (input.candidate.mediaKind === 'image') {
          const imgDims = probeImageFileDimensions(targetPath)
          if (!imgDims) {
            throw new Error('Cabeçalho de imagem inválido ou formato não suportado.')
          }
          probed = { width: imgDims.width, height: imgDims.height, durationSec: 0, fps: 0 }
        } else {
          probed = await probeVideo(targetPath).then((p) => ({
            width: p.width,
            height: p.height,
            durationSec: p.duration,
            fps: p.fps,
          }))
        }
        if (probed.width < 320 || probed.height < 180) {
          fs.rmSync(targetPath, { force: true })
          throw new Error(`Mídia rejeitada na validação técnica: resolução insuficiente (${probed.width}x${probed.height}).`)
        }
        if (input.candidate.mediaKind === 'video' && !(probed.durationSec > 0.2)) {
          fs.rmSync(targetPath, { force: true })
          throw new Error(`Mídia rejeitada na validação técnica: duração inválida (${probed.durationSec}s).`)
        }
        technicalValidation = {
          validated: true,
          width: probed.width,
          height: probed.height,
          durationSec: input.candidate.mediaKind === 'video' ? probed.durationSec : null,
          fps: input.candidate.mediaKind === 'video' ? probed.fps : null,
          note: `Stream validado (${probed.width}x${probed.height}${input.candidate.mediaKind === 'video' ? ` · ${probed.durationSec.toFixed(2)}s @ ${probed.fps}fps` : ''}).`,
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Mídia rejeitada')) throw err
        fs.rmSync(targetPath, { force: true })
        throw new Error(
          `Arquivo baixado corrompido ou ilegível na inspeção técnica: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }

    // Grava no cache compartilhado de deduplicação (para evitar downloads repetidos entre produções)
    if (this.sharedCacheDir && input.candidate.origin !== 'personal_library' && !deduplicatedFromCache) {
      try {
        const cachedBlobsDir = path.join(this.sharedCacheDir, 'blobs')
        fs.mkdirSync(cachedBlobsDir, { recursive: true })
        const cachedFilePath = path.join(cachedBlobsDir, `${sha256.slice(0, 24)}${extFromUrl}`)
        if (!fs.existsSync(cachedFilePath)) {
          fs.copyFileSync(targetPath, cachedFilePath)
        }
        const nextIndex = [
          ...existingCacheEntries.filter((e) => e.cacheKey !== cacheKey && e.sha256 !== sha256),
          {
            cacheKey,
            origin: input.candidate.origin,
            sourceAssetId: input.candidate.id,
            sha256,
            cachedFilePath,
            fileSizeBytes: fileBuf.length,
            cachedAt: new Date().toISOString(),
          },
        ]
        this.writeCacheIndex(nextIndex)
      } catch {
        /* cache compartilhado é best-effort */
      }
    }

    const provenance = buildStockLicenseProvenanceRecord({
      candidate: {
        ...input.candidate,
        width: technicalValidation.width || input.candidate.width,
        height: technicalValidation.height || input.candidate.height,
        durationSec: technicalValidation.durationSec ?? input.candidate.durationSec,
      },
      localFilePath: targetPath,
      sha256,
      narrativePurpose: input.narrativePurpose,
      productionId: input.productionId,
    })

    const ledgerPath = path.join(path.resolve(input.destinationDir), 'STOCK_PROVENANCE_LEDGER.json')
    const existing = this.readProvenanceLedger(input.destinationDir)
    const prevRecord = existing.find((r) => r.provenanceId === provenance.provenanceId)
    const mergedProductions = Array.from(
      new Set([
        ...(prevRecord?.usedByProductions ?? []),
        ...(provenance.usedByProductions ?? []),
      ].filter(Boolean)),
    )
    const finalProvenance: StockLicenseProvenanceRecord = {
      ...provenance,
      usedByProductions: mergedProductions,
    }
    const nextLedger = [
      ...existing.filter((r) => r.provenanceId !== finalProvenance.provenanceId),
      finalProvenance,
    ]
    writeFileAtomicSync(ledgerPath, JSON.stringify(nextLedger, null, 2))

    // Adaptação visual coerente com a fotografia da produção
    const hint = (input.targetPaletteHint ?? '').toLowerCase()
    const recommendedColorGrade: EditorClipColorGrade = /warm|dourad|gold|intim|ac[uú]stic|velas/.test(hint)
      ? { temperature: 5800, saturation: 0.94, contrast: 1.06, lookName: 'Stock Match · Warm Intimate' }
      : /cold|frio|noturn|noir|azul|chuva/.test(hint)
        ? { temperature: 7400, saturation: 0.88, contrast: 1.12, lookName: 'Stock Match · Cool Cinematic' }
        : { temperature: 6400, saturation: 0.96, contrast: 1.05, lookName: 'Stock Match · Balanced Film' }

    return {
      localFilePath: targetPath,
      sha256,
      fileSizeBytes: fileBuf.length,
      provenance: finalProvenance,
      recommendedColorGrade,
      ledgerPath,
      deduplicatedFromCache,
      technicalValidation,
    }
  }
}

export const defaultStockFootageEngineService = new StockFootageEngineService()
