const PAGE = 'https://www.youtube.com/'
const TIMEOUT_MS = 10_000
const MAX_BYTES = 6_000_000

const decode = (value: string): string =>
  value
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

const clean = (value: string | undefined, max: number): string =>
  decode(value ?? '')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

export interface YoutubeSearchCandidate {
  id: string
  title: string
  channel: string
  url: string
  viewsText?: string
  publishedText?: string
  short: boolean
}

function readTextRun(node: unknown, max: number): string {
  if (!node || typeof node !== 'object') return ''
  const rec = node as { simpleText?: unknown; runs?: Array<{ text?: unknown }>; content?: unknown }
  if (typeof rec.simpleText === 'string') return clean(rec.simpleText, max)
  if (typeof rec.content === 'string') return clean(rec.content, max)
  if (Array.isArray(rec.runs)) {
    return clean(rec.runs.map((r) => (typeof r?.text === 'string' ? r.text : '')).join(''), max)
  }
  return ''
}

function extractBalancedJson(source: string, startIndex: number): string | null {
  if (startIndex < 0 || source[startIndex] !== '{') return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = startIndex; i < source.length; i++) {
    const ch = source[i]
    if (inString) {
      if (escaped) {
        escaped = false
        continue
      }
      if (ch === '\\') {
        escaped = true
        continue
      }
      if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return source.slice(startIndex, i + 1)
    }
  }
  return null
}

/**
 * Extrai resultados públicos da página HTML de busca do YouTube (`ytInitialData`).
 * Retorna apenas vídeos reais com ID de 11 caracteres e título legível; nunca inventa dados.
 */
export function parseYoutubeSearchHtml(
  html: string,
  options: { shortsOnly?: boolean; limit?: number } = {},
): YoutubeSearchCandidate[] {
  const limit = Math.max(1, Math.min(40, options.limit ?? 15))
  const seen = new Set<string>()
  const out: YoutubeSearchCandidate[] = []
  const push = (item: YoutubeSearchCandidate) => {
    if (!/^[\w-]{11}$/.test(item.id) || !item.title || seen.has(item.id)) return
    if (options.shortsOnly && !item.short) return
    seen.add(item.id)
    out.push(item)
  }

  const markerMatch = /(?:var\s+ytInitialData|window\["ytInitialData"\])\s*=\s*/.exec(html)
  if (markerMatch) {
    const jsonText = extractBalancedJson(html, markerMatch.index + markerMatch[0].length)
    if (jsonText) {
      try {
        const root = JSON.parse(jsonText) as unknown
        const walk = (node: unknown) => {
          if (!node || typeof node !== 'object' || out.length >= limit) return
          if (Array.isArray(node)) {
            for (const entry of node) {
              walk(entry)
              if (out.length >= limit) break
            }
            return
          }
          const rec = node as Record<string, unknown>
          if (rec.videoRenderer && typeof rec.videoRenderer === 'object') {
            const v = rec.videoRenderer as Record<string, unknown>
            const id = typeof v.videoId === 'string' ? v.videoId : ''
            const title = readTextRun(v.title, 160)
            const channel = readTextRun(v.ownerText ?? v.longBylineText ?? v.shortBylineText, 100)
            const viewsText = readTextRun(v.viewCountText ?? v.shortViewCountText, 40)
            const publishedText = readTextRun(v.publishedTimeText, 40)
            const navUrl = String(
              (
                v.navigationEndpoint as
                  | { commandMetadata?: { webCommandMetadata?: { url?: unknown } } }
                  | undefined
              )?.commandMetadata?.webCommandMetadata?.url ?? '',
            )
            const short = navUrl.includes('/shorts/')
            if (id && title) {
              push({
                id,
                title,
                channel,
                url: short ? `${PAGE}shorts/${id}` : `${PAGE}watch?v=${id}`,
                ...(viewsText ? { viewsText } : {}),
                ...(publishedText ? { publishedText } : {}),
                short,
              })
            }
          }
          if (rec.reelItemRenderer && typeof rec.reelItemRenderer === 'object') {
            const r = rec.reelItemRenderer as Record<string, unknown>
            const id = typeof r.videoId === 'string' ? r.videoId : ''
            const title = readTextRun(r.headline, 160)
            const viewsText = readTextRun(r.viewCountText, 40)
            if (id && title) {
              push({
                id,
                title,
                channel: '',
                url: `${PAGE}shorts/${id}`,
                ...(viewsText ? { viewsText } : {}),
                short: true,
              })
            }
          }
          if (rec.shortsLockupViewModel && typeof rec.shortsLockupViewModel === 'object') {
            const s = rec.shortsLockupViewModel as Record<string, unknown>
            const id = String(
              (
                s.onTap as
                  | { innertubeCommand?: { reelWatchEndpoint?: { videoId?: unknown } } }
                  | undefined
              )?.innertubeCommand?.reelWatchEndpoint?.videoId ?? '',
            )
            const overlay = s.overlayMetadata as
              | { primaryText?: unknown; secondaryText?: unknown }
              | undefined
            const title =
              readTextRun(overlay?.primaryText, 160) ||
              clean(typeof s.accessibilityText === 'string' ? s.accessibilityText : '', 160)
            const viewsText = readTextRun(overlay?.secondaryText, 40)
            if (id && title) {
              push({
                id,
                title,
                channel: '',
                url: `${PAGE}shorts/${id}`,
                ...(viewsText ? { viewsText } : {}),
                short: true,
              })
            }
          }
          for (const value of Object.values(rec)) {
            if (value && typeof value === 'object') {
              walk(value)
              if (out.length >= limit) break
            }
          }
        }
        walk(root)
      } catch {
        /* ignora HTML truncado */
      }
    }
  }
  return out
}

async function fetchPublicSearchHtml(url: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const response = await fetchImpl(url, {
      credentials: 'omit',
      redirect: 'error',
      headers: { 'accept-language': 'en' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return null
    const body = await response.text()
    return body.length <= MAX_BYTES ? body : null
  } catch {
    return null
  }
}

/**
 * Pesquisa pública direta no YouTube sem chave nem login, permitindo que qualquer IA
 * (Antigravity, Claude API ou Modelos gratuitos) analise vídeos reais do nicho sem depender
 * de `webSearch` exclusivo do Codex ou Claude CLI.
 */
export async function searchYoutubePublic(
  queries: readonly string[],
  options: { shortsOnly?: boolean; maxPerQuery?: number; maxTotal?: number; fetchImpl?: typeof fetch } = {},
): Promise<YoutubeSearchCandidate[]> {
  // Em testes unitários sem fetch injetado, nunca dispara chamadas externas reais ao YouTube.
  if (process.env.VITEST === 'true' && !options.fetchImpl) return []

  const fetchImpl = options.fetchImpl ?? fetch
  const maxPerQuery = Math.max(2, Math.min(15, options.maxPerQuery ?? 8))
  const maxTotal = Math.max(4, Math.min(30, options.maxTotal ?? 20))
  const cleanQueries = [
    ...new Set(queries.map((q) => q.replace(/\s+/g, ' ').trim()).filter(Boolean)),
  ].slice(0, 5)
  if (!cleanQueries.length) return []

  const results = await Promise.all(
    cleanQueries.map(async (rawQuery) => {
      const query =
        options.shortsOnly && !/\bshorts?\b/i.test(rawQuery) ? `${rawQuery} #shorts` : rawQuery
      const url = `${PAGE}results?search_query=${encodeURIComponent(query)}`
      const html = await fetchPublicSearchHtml(url, fetchImpl)
      return html ? parseYoutubeSearchHtml(html, { shortsOnly: options.shortsOnly, limit: maxPerQuery }) : []
    }),
  )

  const seen = new Set<string>()
  const merged: YoutubeSearchCandidate[] = []
  for (const list of results) {
    for (const item of list) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      merged.push(item)
      if (merged.length >= maxTotal) return merged
    }
  }
  return merged
}

/** Formata os candidatos reais obtidos na busca pública do YouTube para a IA analisar e extrair padrões. */
export function formatYoutubeSearchCandidatesForPrompt(
  candidates: readonly YoutubeSearchCandidate[],
): string {
  if (!candidates.length) return ''
  return [
    'RESULTADOS REAIS DA BUSCA PÚBLICA NO YOUTUBE (coletados agora pelo Atlas — use SOMENTE vídeos desta lista real, nunca invente URLs ou títulos):',
    ...candidates.map((c, index) => {
      const meta = [c.channel, c.viewsText, c.publishedText].filter(Boolean).join(' · ')
      return `${index + 1}. "${c.title}"${meta ? ` (${meta})` : ''} — ${c.url}`
    }),
  ].join('\n')
}
