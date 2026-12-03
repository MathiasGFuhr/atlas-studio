/**
 * Fase 3 — Stock Footage Engine Oficial (Pexels · Pixabay · Wikimedia Commons · Bibliotecas Pessoais).
 *
 * Fluxo completo de 10 etapas:
 * 1. Definir necessidade -> 2. Pesquisar alternativas -> 3. Inspecionar prévias ->
 * 4. Verificar licença -> 5. Selecionar mídia -> 6. Baixar arquivo autorizado ->
 * 7. Validar qualidade técnica -> 8. Adaptar aparência -> 9. Importar para o projeto ->
 * 10. Registrar proveniência obrigatória para inserção na timeline.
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
import type { FetchLike } from './CinematographicResearchService'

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
}

export interface StockSearchResult {
  candidates: Array<{
    candidate: StockMediaCandidate
    licenseCheck: ReturnType<typeof evaluateStockLicenseCompliance>
    relevance: ReturnType<typeof scoreStockNarrativeRelevance>
  }>
  rejectedCount: number
  sourceDiagnostics: Array<{ source: StockSourceId; ok: boolean; count: number; note: string }>
}

export interface AcquiredStockMediaResult {
  localFilePath: string
  sha256: string
  fileSizeBytes: number
  provenance: StockLicenseProvenanceRecord
  recommendedColorGrade: EditorClipColorGrade
  ledgerPath: string
}

const ATLAS_STOCK_UA = 'AtlasStudioStockEngine/2.0 (licensed-media-client)'

export class StockFootageEngineService {
  private readonly fetchImpl: FetchLike
  private readonly env: NodeJS.ProcessEnv
  private readonly personalLibraries = new Map<string, PersonalStockLibrary>()
  private readonly pixabayCache = new Map<string, { expiresAt: number; items: StockMediaCandidate[] }>()

  constructor(opts: { fetchImpl?: FetchLike; env?: NodeJS.ProcessEnv } = {}) {
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike)
    this.env = opts.env ?? process.env
  }

  registerPersonalLibrary(lib: PersonalStockLibrary): void {
    const resolved = path.resolve(lib.rootDir)
    this.personalLibraries.set(lib.id, { ...lib, rootDir: resolved })
  }

  listPersonalLibraries(): PersonalStockLibrary[] {
    return Array.from(this.personalLibraries.values())
  }

  async search(request: StockSearchRequest): Promise<StockSearchResult> {
    const sources: StockSourceId[] = request.sources?.length
      ? request.sources
      : ['personal_library', 'pexels', 'pixabay', 'wikimedia_commons']
    const limit = Math.max(1, Math.min(12, request.limitPerSource ?? 5))
    const keywords = request.query
      .split(/[\s,;]+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3)

    const rawCandidates: StockMediaCandidate[] = []
    const sourceDiagnostics: StockSearchResult['sourceDiagnostics'] = []

    for (const source of sources) {
      if (source === 'personal_library') {
        const items = this.searchPersonalLibraries(request.query, request.mediaKind, limit)
        rawCandidates.push(...items)
        sourceDiagnostics.push({
          source,
          ok: true,
          count: items.length,
          note: `${this.personalLibraries.size} biblioteca(s) pessoal(is) consultada(s).`,
        })
      } else if (source === 'pexels') {
        const key = this.env.PEXELS_API_KEY?.trim()
        if (!key) {
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            note: 'PEXELS_API_KEY não configurada (integração oficial pronta quando chave fornecida).',
          })
          continue
        }
        try {
          const items = await this.searchPexels(request.query, request.mediaKind, limit, key)
          rawCandidates.push(...items)
          sourceDiagnostics.push({ source, ok: true, count: items.length, note: 'Pexels API oficial consultada.' })
        } catch (err) {
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            note: err instanceof Error ? err.message : String(err),
          })
        }
      } else if (source === 'pixabay') {
        const key = this.env.PIXABAY_API_KEY?.trim()
        if (!key) {
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            note: 'PIXABAY_API_KEY não configurada (integração oficial pronta com cache 24h).',
          })
          continue
        }
        try {
          const items = await this.searchPixabay(request.query, request.mediaKind, limit, key)
          rawCandidates.push(...items)
          sourceDiagnostics.push({ source, ok: true, count: items.length, note: 'Pixabay API oficial consultada.' })
        } catch (err) {
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            note: err instanceof Error ? err.message : String(err),
          })
        }
      } else if (source === 'wikimedia_commons') {
        try {
          const items = await this.searchWikimediaCommons(request.query, request.mediaKind, limit)
          rawCandidates.push(...items)
          sourceDiagnostics.push({
            source,
            ok: true,
            count: items.length,
            note: 'Wikimedia Commons MediaWiki API consultada com filtro comercial estrito.',
          })
        } catch (err) {
          sourceDiagnostics.push({
            source,
            ok: false,
            count: 0,
            note: err instanceof Error ? err.message : String(err),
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
        if (!licenseCheck.approved || !relevance.accepted) {
          rejectedCount += 1
        }
        return { candidate, licenseCheck, relevance }
      })
      .filter((entry) => entry.licenseCheck.approved && entry.relevance.accepted)
      .sort((a, b) => b.relevance.score - a.relevance.score)

    return {
      candidates: evaluated,
      rejectedCount,
      sourceDiagnostics,
    }
  }

  private searchPersonalLibraries(
    query: string,
    mediaKind: 'video' | 'image',
    limit: number,
  ): StockMediaCandidate[] {
    const tokens = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2)
    const allowedExts = new Set(mediaKind === 'video' ? EDITOR_VIDEO_EXTENSIONS : EDITOR_IMAGE_EXTENSIONS)
    const out: StockMediaCandidate[] = []

    for (const lib of this.personalLibraries.values()) {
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
          width: 1920,
          height: 1080,
          durationSec: mediaKind === 'video' ? 8 : null,
          tags: path
            .parse(entry.name)
            .name.split(/[\s_-]+/)
            .filter(Boolean),
        })
        if (out.length >= limit) return out
      }
    }
    return out
  }

  private async searchPexels(
    query: string,
    mediaKind: 'video' | 'image',
    limit: number,
    apiKey: string,
  ): Promise<StockMediaCandidate[]> {
    const endpoint =
      mediaKind === 'video'
        ? `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&per_page=${limit}&orientation=landscape`
        : `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${limit}&orientation=landscape`

    const res = await this.fetchImpl(endpoint, {
      method: 'GET',
      headers: { Authorization: apiKey, 'User-Agent': ATLAS_STOCK_UA },
    })
    if (!res.ok) throw new Error(`Pexels HTTP ${res.status}`)
    const data = (await res.json()) as Record<string, unknown>

    if (mediaKind === 'video') {
      const videos = Array.isArray(data.videos) ? (data.videos as Array<Record<string, unknown>>) : []
      return videos
        .map((v): StockMediaCandidate | null => {
          const files = Array.isArray(v.video_files) ? (v.video_files as Array<Record<string, unknown>>) : []
          const best =
            files.find((f) => Number(f.width) >= 1280 && String(f.file_type).includes('mp4')) ?? files[0]
          if (!best || typeof best.link !== 'string') return null
          const user = (v.user ?? {}) as Record<string, unknown>
          return {
            id: String(v.id ?? ''),
            origin: 'pexels',
            mediaKind: 'video',
            title: String(v.url ?? query).split('/').filter(Boolean).pop()?.replace(/-/g, ' ') || query,
            url: String(v.url ?? ''),
            previewUrl: String(v.image ?? best.link),
            downloadUrl: best.link,
            author: String(user.name ?? 'Pexels Contributor'),
            license: 'Pexels License (Commercial OK)',
            commercialUseAllowed: true,
            attributionRequired: false,
            usageRestrictions: ['Não revender cópias não modificadas; não implicar endosso de pessoas identificáveis.'],
            width: Number(best.width) || Number(v.width) || 1920,
            height: Number(best.height) || Number(v.height) || 1080,
            durationSec: Number(v.duration) || null,
            tags: query.split(/\s+/).filter(Boolean),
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
          tags: [String(p.alt ?? ''), ...query.split(/\s+/)].filter(Boolean),
        }
      })
      .filter((x): x is StockMediaCandidate => Boolean(x))
  }

  private async searchPixabay(
    query: string,
    mediaKind: 'video' | 'image',
    limit: number,
    apiKey: string,
  ): Promise<StockMediaCandidate[]> {
    const cacheKey = `${mediaKind}:${query.toLowerCase()}:${limit}`
    const cached = this.pixabayCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.items
    }

    const endpoint =
      mediaKind === 'video'
        ? `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&per_page=${Math.max(3, limit)}&safesearch=true`
        : `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&per_page=${Math.max(3, limit)}&safesearch=true&image_type=photo`

    const res = await this.fetchImpl(endpoint, {
      method: 'GET',
      headers: { 'User-Agent': ATLAS_STOCK_UA },
    })
    if (!res.ok) throw new Error(`Pixabay HTTP ${res.status}`)
    const data = (await res.json()) as { hits?: Array<Record<string, unknown>> }
    const hits = Array.isArray(data.hits) ? data.hits : []

    const items = hits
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
          return {
            id: String(h.id ?? ''),
            origin: 'pixabay',
            mediaKind: 'video',
            title: tags.join(' ') || query,
            url: String(h.pageURL ?? ''),
            previewUrl: String(best?.thumbnail ?? downloadUrl),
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

    // Termos oficiais da Pixabay API recomendam cache de 24h
    this.pixabayCache.set(cacheKey, { expiresAt: Date.now() + 24 * 60 * 60_000, items })
    return items
  }

  private async searchWikimediaCommons(
    query: string,
    mediaKind: 'video' | 'image',
    limit: number,
  ): Promise<StockMediaCandidate[]> {
    const mimeHint = mediaKind === 'video' ? 'filetype:video' : 'filetype:bitmap'
    const endpoint =
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6` +
      `&gsrsearch=${encodeURIComponent(`${query} ${mimeHint}`)}&gsrlimit=${limit}` +
      `&prop=imageinfo&iiprop=url|size|mime|extmetadata&format=json`

    const res = await this.fetchImpl(endpoint, {
      method: 'GET',
      headers: { 'User-Agent': ATLAS_STOCK_UA, Accept: 'application/json' },
    })
    if (!res.ok) throw new Error(`Wikimedia Commons HTTP ${res.status}`)
    const data = (await res.json()) as {
      query?: { pages?: Record<string, Record<string, unknown>> }
    }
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
        return {
          id: String(page.pageid ?? title),
          origin: 'wikimedia_commons',
          mediaKind,
          title,
          url: String(info.descriptionurl ?? info.url),
          previewUrl: String(info.url),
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

  /**
   * Baixa (ou copia do acervo pessoal) uma mídia estritamente aprovada em licença,
   * valida integridade em disco, sugere adaptação cromática e registra no ledger obrigatório.
   */
  async acquireLicensedCandidate(input: {
    candidate: StockMediaCandidate
    destinationDir: string
    narrativePurpose: string
    targetPaletteHint?: string
  }): Promise<AcquiredStockMediaResult> {
    const check = evaluateStockLicenseCompliance(input.candidate)
    if (!check.approved) {
      throw new Error(`Download bloqueado por licença/origem: ${check.reasons.join(' ')}`)
    }

    const stockDir = path.resolve(input.destinationDir, 'stock', input.candidate.origin)
    fs.mkdirSync(stockDir, { recursive: true })

    const extFromUrl = path.extname(input.candidate.downloadUrl.split('?')[0] || '') || (input.candidate.mediaKind === 'video' ? '.mp4' : '.jpg')
    const safeId = input.candidate.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)
    const targetPath = path.join(stockDir, `stock_${input.candidate.origin}_${safeId}${extFromUrl}`)

    if (input.candidate.origin === 'personal_library') {
      const src = path.resolve(input.candidate.downloadUrl)
      if (!fs.existsSync(src)) throw new Error(`Arquivo da biblioteca pessoal não encontrado: ${src}`)
      fs.copyFileSync(src, targetPath)
    } else {
      const res = await this.fetchImpl(input.candidate.downloadUrl, {
        method: 'GET',
        headers: { 'User-Agent': ATLAS_STOCK_UA },
      })
      if (!res.ok) throw new Error(`Falha ao baixar mídia licenciada (HTTP ${res.status}).`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length < 32) throw new Error('Arquivo baixado inválido ou vazio.')
      fs.writeFileSync(targetPath, buf)
    }

    const fileBuf = fs.readFileSync(targetPath)
    const sha256 = crypto.createHash('sha256').update(fileBuf).digest('hex')
    const provenance = buildStockLicenseProvenanceRecord({
      candidate: input.candidate,
      localFilePath: targetPath,
      sha256,
      narrativePurpose: input.narrativePurpose,
    })

    const ledgerPath = path.join(path.resolve(input.destinationDir), 'STOCK_PROVENANCE_LEDGER.json')
    let existing: StockLicenseProvenanceRecord[] = []
    if (fs.existsSync(ledgerPath)) {
      try {
        existing = JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) as StockLicenseProvenanceRecord[]
      } catch {
        existing = []
      }
    }
    const nextLedger = [...existing.filter((r) => r.provenanceId !== provenance.provenanceId), provenance]
    fs.writeFileSync(ledgerPath, JSON.stringify(nextLedger, null, 2), 'utf8')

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
      provenance,
      recommendedColorGrade,
      ledgerPath,
    }
  }
}
