/**
 * Fase 3 — Serviço de Pesquisa Cinematográfica Segura na Web.
 *
 * Executa pesquisas orientadas pela música usando APIs públicas somente leitura
 * (ex.: Wikipedia/Wikimedia OpenSearch & Extracts), sanitizando 100% do conteúdo
 * contra prompt injection, extraindo princípios autorais e registrando proveniência.
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  buildMusicOrientedResearchQueries,
  extractAuthorialPrinciplesFromReference,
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

  async researchForProduction(
    query: CinematographicResearchQuery,
    opts: { maxReferences?: number; persistDir?: string; offlineOnly?: boolean } = {},
  ): Promise<CinematographicResearchReport> {
    const queries = buildMusicOrientedResearchQueries(query)
    const maxRefs = Math.max(1, Math.min(8, opts.maxReferences ?? 4))
    const references: CinematographicResearchReference[] = []
    const limitations: string[] = []
    let onlineSourcesQueried = false

    if (!opts.offlineOnly && typeof this.fetchImpl === 'function') {
      onlineSourcesQueried = true
      for (const q of queries) {
        if (references.length >= maxRefs) break
        try {
          const apiUrl =
            `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}` +
            `&srlimit=2&utf8=1&format=json`
          const res = await this.fetchImpl(apiUrl, {
            method: 'GET',
            headers: { 'User-Agent': ATLAS_RESEARCH_UA, Accept: 'application/json' },
          })
          if (!res.ok) {
            limitations.push(`Pesquisa externa retornou HTTP ${res.status} para "${q}".`)
            continue
          }
          const payload = (await res.json()) as {
            query?: { search?: Array<{ title?: string; snippet?: string; pageid?: number }> }
          }
          const items = payload.query?.search ?? []
          for (const item of items) {
            if (references.length >= maxRefs) break
            const title = String(item.title ?? '').trim()
            if (!title) continue
            const url = item.pageid
              ? `https://en.wikipedia.org/?curid=${item.pageid}`
              : `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`
            const ref = extractAuthorialPrinciplesFromReference({
              title,
              url,
              rawSnippet: String(item.snippet ?? ''),
              musicalContext: `${query.musicalStyle} · ${query.emotionalIntent}`,
            })
            if (!references.some((r) => r.url === ref.url)) {
              references.push(ref)
            }
          }
        } catch (err) {
          limitations.push(
            `Pesquisa web indisponível para "${q}": ${err instanceof Error ? err.message : String(err)}`,
          )
        }
      }
    } else if (opts.offlineOnly) {
      limitations.push('Modo offline ativo: utilizando princípios cinematográficos locais de referência.')
    }

    if (references.length === 0) {
      references.push(
        extractAuthorialPrinciplesFromReference({
          title: `Estudo local de linguagem audiovisual — ${query.musicalStyle || query.topic}`,
          url: 'https://atlas-studio.local/research/cinematography-principles',
          rawSnippet: `${query.topic} ${query.musicalStyle} ${query.emotionalIntent} ${query.editingChallenge ?? ''} lighting rhythm color grading montage`,
          musicalContext: `${query.musicalStyle} · ${query.emotionalIntent}`,
        }),
      )
    }

    const synthesizedPrinciples = Array.from(
      new Set(references.flatMap((r) => r.extractedPrinciples)),
    ).slice(0, 6)

    const report: CinematographicResearchReport = {
      searchedAt: new Date().toISOString(),
      queries,
      references,
      synthesizedPrinciples,
      onlineSourcesQueried,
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
