/**
 * Fase 3 — Serviço de Pesquisa Cinematográfica Segura na Web.
 *
 * Executa pesquisas orientadas pela música usando APIs públicas somente leitura
 * (ex.: Wikipedia/Wikimedia OpenSearch & Extracts), sanitizando 100% do conteúdo
 * contra prompt injection, extraindo princípios autorais e registrando proveniência.
 */

import fs from 'node:fs'
import path from 'node:path'
import { audiovisualResearchSources } from './audiovisualResearchSources'
import { searchPublicVimeoReferences } from './vimeoResearchReference'
import {
  buildMusicOrientedResearchQueries,
  extractAuthorialPrinciplesFromReference,
  sanitizeUntrustedWebContent,
  type CinematographicResearchAttempt,
  type CinematographicResearchQuery,
  type CinematographicResearchReference,
} from '../../../shared/creativeEngine/stockAndResearch'

export type FetchLike = (url: string, init?: RequestInit) => Promise<{
  ok: boolean
  status: number
  headers?: { get: (name: string) => string | null } | Headers
  json: () => Promise<unknown>
  text: () => Promise<string>
  arrayBuffer: () => Promise<ArrayBuffer>
}>

export interface CinematographicResearchReport {
  searchedAt: string
  queries: string[]
  plannedQueries?: string[]
  attempts: CinematographicResearchAttempt[]
  references: CinematographicResearchReference[]
  synthesizedPrinciples: string[]
  onlineSourcesQueried: boolean
  limitations: string[]
}

const ATLAS_RESEARCH_UA = 'AtlasStudioOpenCreativeEngine/2.0 (cinematographic-research; read-only)'

export class CinematographicResearchService {
  private readonly fetchImpl: FetchLike

  constructor(opts: { fetchImpl?: FetchLike } = {}) {
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike)
  }

  async searchReferences(input: { query: string; language: string; limit: number; source?: 'wikipedia' | 'wikimedia_commons' }): Promise<CinematographicResearchReport> {
    const query = input.query.trim()
    if (!query || !/^(pt|en|es|fr|it|de)$/.test(input.language)) {
      throw new Error('Consulta ou idioma de pesquisa inválido.')
    }
    const source = input.source ?? 'wikipedia'
    const domain = source === 'wikimedia_commons' ? 'commons.wikimedia.org' : input.language + '.wikipedia.org'
    const attempt: CinematographicResearchAttempt = { query, source, domain, outcome: 'unavailable', referenceUrls: [] }
    const report: CinematographicResearchReport = {
      searchedAt: new Date().toISOString(), queries: [query], references: [], attempts: [attempt],
      synthesizedPrinciples: [], onlineSourcesQueried: false, limitations: [],
    }
    const base = 'https://' + domain
    const apiUrl = new URL('/w/api.php', base)
    apiUrl.search = new URLSearchParams({ action: 'query', list: 'search', srsearch: query,
      ...(source === 'wikimedia_commons' ? { srnamespace: '6' } : {}),
      srlimit: String(Math.max(1, Math.min(8, Math.floor(input.limit)))), utf8: '1', format: 'json' }).toString()
    try {
      report.onlineSourcesQueried = true
      const response = await this.fetchImpl(apiUrl.href, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(7_500),
        headers: { 'User-Agent': ATLAS_RESEARCH_UA, Accept: 'application/json' },
      })
      attempt.httpStatus = response.status
      if (!response.ok) {
        report.limitations.push('Pesquisa externa retornou HTTP ' + response.status + '.')
        return report
      }
      const payload = (await response.json()) as { query?: { search?: Array<{ title?: string; snippet?: string; pageid?: number }> } }
      if (!Array.isArray(payload.query?.search)) throw new Error('Resposta inválida do catálogo.')
      for (const item of payload.query.search) {
        const title = sanitizeUntrustedWebContent(String(item.title ?? ''), 250).text.trim()
        const snippet = String(item.snippet ?? '')
        if (!title || !Number.isSafeInteger(item.pageid) || (!snippet.trim() && source !== 'wikimedia_commons')) continue
        const url = new URL('/', base)
        url.searchParams.set('curid', String(item.pageid))
        if (report.references.some((reference) => reference.url === url.href)) continue
        report.references.push({
          ...extractAuthorialPrinciplesFromReference({ title, url: url.href, rawSnippet: snippet, musicalContext: query }),
          accessMode: 'metadata_or_article_verified',
          ...(source === 'wikimedia_commons' ? { extractedPrinciples: [],
            contributionToDirection: 'Metadados de um arquivo no Commons. Inspecione o conteúdo e confira a licença antes de utilizá-lo.' } : {}),
        })
      }
      attempt.referenceUrls = report.references.map(({ url }) => url)
      attempt.outcome = attempt.referenceUrls.length > 0 ? 'results' : 'no_results'
      report.synthesizedPrinciples = Array.from(new Set(report.references.flatMap((reference) => reference.extractedPrinciples)))
      if (report.references.length === 0) report.limitations.push('A consulta retornou sem referências textuais verificáveis.')
    } catch {
      report.limitations.push('A fonte Wikimedia não respondeu com dados de pesquisa válidos.')
    }
    return report
  }

  async researchForProduction(
    query: CinematographicResearchQuery,
    opts: { maxReferences?: number; persistDir?: string; offlineOnly?: boolean } = {},
  ): Promise<CinematographicResearchReport> {
    const queries = buildMusicOrientedResearchQueries(query)
    const maxRefs = Math.max(1, Math.min(8, opts.maxReferences ?? 4))
    const references: CinematographicResearchReference[] = []
    const limitations: string[] = []
    const executedQueries: string[] = []
    const attempts: CinematographicResearchAttempt[] = []
    if (!opts.offlineOnly) {
      const curated = audiovisualResearchSources(query.audiovisualFormat, Boolean(query.bookendFocus))
      references.push(...curated.slice(0, Math.max(1, maxRefs - 1)))
      const token = process.env.ATLAS_VIMEO_ACCESS_TOKEN?.trim()
      const catalogQuery = query.bookendFocus ? queries[0] : query.audiovisualFormat?.research[0]
      if (token && catalogQuery && references.length < maxRefs) {
        executedQueries.push(`Vimeo: ${catalogQuery}`)
        const attempt: CinematographicResearchAttempt = { query: catalogQuery, source: 'vimeo', domain: 'api.vimeo.com', outcome: 'unavailable', referenceUrls: [] }
        attempts.push(attempt)
        try {
          const result = await searchPublicVimeoReferences({ query: catalogQuery, token })
          attempt.referenceUrls = result.references.map(({ url }) => url)
          attempt.outcome = attempt.referenceUrls.length ? 'results' : 'no_results'
          for (const found of result.references.slice(0, 1)) {
            references.push({
              ...extractAuthorialPrinciplesFromReference({ title: found.title, url: found.url,
                rawSnippet: found.description, musicalContext: query.topic }),
              accessMode: 'source_found',
              extractedPrinciples: [],
              contributionToDirection: found.note,
            })
          }
        } catch {
          limitations.push('O catálogo público do Vimeo não retornou referências nesta consulta.')
        }
      }
      for (const publicQuery of queries) {
        if (references.length >= maxRefs) break
        const report = await this.searchReferences({ query: publicQuery.slice(0, 250), language: 'en', limit: 2 })
        executedQueries.push(...report.queries)
        attempts.push(...report.attempts)
        limitations.push(...report.limitations)
        for (const reference of report.references) {
          if (references.length >= maxRefs) break
          if (!references.some((current) => current.url === reference.url)) references.push(reference)
        }
      }
      const assetQuery = queries[0]?.slice(0, 250)
      if (assetQuery && references.length < maxRefs && !attempts.some((attempt) => attempt.outcome === 'results')) {
        const catalog = await this.searchReferences({ query: assetQuery, language: 'en', limit: 2, source: 'wikimedia_commons' })
        executedQueries.push(...catalog.queries.map((term) => `Commons: ${term}`))
        attempts.push(...catalog.attempts)
        limitations.push(...catalog.limitations)
        references.push(...catalog.references.slice(0, maxRefs - references.length))
      }
    } else {
      limitations.push('Modo offline ativo. A direção tem apenas orientações locais neste turno.')
    }

    if (references.length === 0) {
      references.push(
        { ...extractAuthorialPrinciplesFromReference({
          title: `Estudo local de linguagem audiovisual — ${query.musicalStyle || query.topic}`,
          url: 'https://atlas-studio.local/research/cinematography-principles',
          rawSnippet: `${query.topic} ${query.musicalStyle} ${query.emotionalIntent} ${query.editingChallenge ?? ''} lighting rhythm color grading montage`,
          musicalContext: `${query.musicalStyle} · ${query.emotionalIntent}`,
        }), accessMode: 'local_guidance' },
      )
    }

    const synthesizedPrinciples = Array.from(
      new Set([...(query.audiovisualFormat?.direction ?? []), ...references.flatMap((r) => r.extractedPrinciples)]),
    ).slice(0, 6)

    const report: CinematographicResearchReport = {
      searchedAt: new Date().toISOString(),
      queries: executedQueries,
      plannedQueries: queries,
      attempts,
      references,
      synthesizedPrinciples,
      onlineSourcesQueried: executedQueries.length > 0,
      limitations,
    }

    if (opts.persistDir) {
      try {
        fs.mkdirSync(opts.persistDir, { recursive: true })
        fs.writeFileSync(
          path.join(opts.persistDir, 'cinematographic_research.json'),
          JSON.stringify(report, null, 2),
          'utf8',
        )
      } catch {
        /* não bloqueia direção em erro de escrita auxiliar */
      }
    }

    return report
  }
}
