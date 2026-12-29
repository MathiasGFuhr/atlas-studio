import fs from 'node:fs'
import path from 'node:path'
import { median, viewsPerDay, type ReleaseLearning } from '../../../shared/releaseStrategy'
import type { ReleaseResearchExample } from '../../../shared/releasePackage'

/**
 * Dados públicos do YouTube, sem chave nem login: a página do vídeo e o feed RSS do canal.
 * Tudo aqui é melhor esforço. O que o YouTube não informa fica ausente; nunca vira estimativa.
 */
const PAGE = 'https://www.youtube.com/', THUMB = 'https://i.ytimg.com/vi/'
const TIMEOUT_MS = 10_000, OWN_TTL = 6 * 3_600_000, MAX_BYTES = 6_000_000
/** Menos que isto não faz uma mediana que diga algo sobre o canal. */
const MIN_CHANNEL_VIDEOS = 4

const decode = (value: string): string => value.replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([\da-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const clean = (value: string | undefined, max: number): string => decode(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
const count = (value: string | undefined): number | undefined => { const n = Number(value); return value && Number.isSafeInteger(n) && n >= 0 ? n : undefined }
const videoIdOf = (url: string): string | null =>
  /[?&]v=([\w-]{11})/.exec(url)?.[1] ?? /\/shorts\/([\w-]{11})/.exec(url)?.[1] ?? /youtu\.be\/([\w-]{11})/.exec(url)?.[1] ?? null
const isShortUrl = (url: string): boolean => /\/shorts\/[\w-]{11}/.test(url)

async function page(url: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const response = await fetchImpl(url, { credentials: 'omit', redirect: 'error', headers: { 'accept-language': 'en' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) return null
    const body = await response.text()
    return body.length <= MAX_BYTES ? body : null
  } catch { return null }
}

export type VideoSignals = { views?: number; likes?: number; publishedAt?: string; keywords: string[]; about: string; channelId: string | null }
export function parseVideoPage(html: string): VideoSignals {
  const counter = (action: string) => count(new RegExp(`itemprop="interactionType" content="[^"]*${action}[^"]*"[^>]*>\\s*<meta itemprop="userInteractionCount" content="(\\d+)"`).exec(html)?.[1])
  const published = /itemprop="datePublished" content="([^"]+)"/.exec(html)?.[1]
  const views = counter('WatchAction'), likes = counter('LikeAction')
  return {
    ...(views !== undefined ? { views } : {}), ...(likes !== undefined ? { likes } : {}),
    ...(published && Number.isFinite(Date.parse(published)) ? { publishedAt: published } : {}),
    keywords: clean(/<meta name="keywords" content="([^"]*)"/.exec(html)?.[1], 1200).split(',').map(k => k.trim()).filter(Boolean).slice(0, 30),
    about: clean(/<meta name="description" content="([^"]*)"/.exec(html)?.[1], 400),
    channelId: /"externalChannelId":"(UC[\w-]{22})"/.exec(html)?.[1] ?? null,
  }
}

export type ChannelVideo = { id: string; title: string; publishedAt: string; views: number; short: boolean }
export function parseChannelFeed(xml: string): ChannelVideo[] {
  return xml.split('<entry>').slice(1).flatMap(entry => {
    const id = /<yt:videoId>([\w-]{11})<\/yt:videoId>/.exec(entry)?.[1], publishedAt = /<published>([^<]+)</.exec(entry)?.[1]
    const views = count(/<media:statistics views="(\d+)"/.exec(entry)?.[1]), title = clean(/<title>([^<]*)</.exec(entry)?.[1], 160)
    return id && publishedAt && views !== undefined && title ? [{ id, title, publishedAt, views, short: /href="[^"]*\/shorts\//.test(entry) }] : []
  })
}
async function channelVideos(channelId: string, fetchImpl: typeof fetch, onlyShorts = false): Promise<ChannelVideo[]> {
  const xml = await page(`${PAGE}feeds/videos.xml?channel_id=${channelId}`, fetchImpl)
  // Shorts e vídeos longos têm escalas diferentes de visualizações e não devem se misturar na mediana.
  return xml ? parseChannelFeed(xml).filter(video => (onlyShorts ? video.short : !video.short)) : []
}
const paces = (videos: readonly ChannelVideo[], exceptId?: string): number[] => videos.filter(v => v.id !== exceptId).map(v => viewsPerDay(v.views, v.publishedAt)).filter((v): v is number => v !== null)
/** Ritmo diário do vídeo em relação à mediana recente do próprio canal. */
export function channelRatioOf(perDay: number | null, videos: readonly ChannelVideo[], exceptId?: string): number | undefined {
  const others = paces(videos, exceptId), typical = median(others)
  return perDay !== null && others.length >= MIN_CHANNEL_VIDEOS && typical > 0 ? Math.round(perDay / typical * 10) / 10 : undefined
}

export type EnrichedExample = ReleaseResearchExample & { about?: string }
/** Completa as referências já conferidas com números reais. Uma falha deixa só aquele dado de fora. */
export async function enrichYoutubeExamples(examples: readonly ReleaseResearchExample[], fetchImpl: typeof fetch = fetch): Promise<EnrichedExample[]> {
  const feeds = new Map<string, Promise<ChannelVideo[]>>()
  return Promise.all(examples.map(async example => {
    const id = videoIdOf(example.url), html = id ? await page(`${PAGE}watch?v=${id}`, fetchImpl) : null
    if (!id || !html) return { ...example }
    const shortKind = isShortUrl(example.url)
    const { channelId, about, keywords, ...numbers } = parseVideoPage(html)
    const perDay = numbers.views !== undefined && numbers.publishedAt ? viewsPerDay(numbers.views, numbers.publishedAt) : null
    const feedKey = channelId ? `${channelId}:${shortKind ? 'short' : 'video'}` : ''
    if (channelId && perDay !== null && !feeds.has(feedKey)) feeds.set(feedKey, channelVideos(channelId, fetchImpl, shortKind))
    const channelRatio = channelId && perDay !== null ? channelRatioOf(perDay, await feeds.get(feedKey)!, id) : undefined
    return { ...example, ...numbers, ...(perDay !== null ? { perDay } : {}), ...(channelRatio !== undefined ? { channelRatio } : {}), ...(keywords.length ? { keywords } : {}), ...(about ? { about } : {}) }
  }))
}

/** Só endereços de canal do próprio YouTube viram consulta. */
export function youtubeChannelPath(url: string): string | null {
  try {
    const { protocol, hostname, pathname } = new URL(url.trim())
    if (!/^https?:$/.test(protocol) || !/^(?:www\.|m\.|music\.)?youtube\.com$/.test(hostname)) return null
    return /^\/(?:channel\/UC[\w-]{22}|(?:c|user)\/[^/]+|@[^/]+)/.exec(pathname)?.[0].slice(1) ?? null
  } catch { return null }
}
type OwnResults = Pick<ReleaseLearning, 'results' | 'resultsNote'>
const own = new Map<string, { at: number; value: OwnResults }>()
export const forgetOwnResults = (): void => own.clear()
/** Desempenho público dos vídeos recentes do próprio artista. CTR, impressões e retenção não são públicos. */
export async function readOwnChannelResults(url: string, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<OwnResults> {
  const target = youtubeChannelPath(url)
  if (!target) return { results: [], resultsNote: 'Sem resultados reais do canal: cadastre o endereço do YouTube deste artista para o Atlas comparar os vídeos publicados.' }
  const known = own.get(target)
  if (known && now - known.at < OWN_TTL) return known.value
  const channelId = /^channel\/(UC[\w-]{22})$/.exec(target)?.[1] ?? /"(?:externalId|channelId)":"(UC[\w-]{22})"/.exec(await page(PAGE + target, fetchImpl) ?? '')?.[1]
  const videos = channelId ? await channelVideos(channelId, fetchImpl) : []
  if (!videos.length) return { results: [], resultsNote: 'O YouTube não informou os resultados do canal agora. A geração seguiu sem eles.' }
  const results = videos.flatMap(video => {
    const perDay = viewsPerDay(video.views, video.publishedAt, now), ratio = channelRatioOf(perDay, videos, video.id)
    return perDay !== null && ratio !== undefined ? [{ title: video.title, url: `${PAGE}watch?v=${video.id}`, views: video.views, perDay, ratio }] : []
  })
  const value: OwnResults = { results, resultsNote: results.length ? null : 'O canal ainda tem poucos vídeos publicados para comparar resultados.' }
  own.set(target, { at: now, value })
  return value
}

/** Baixa as thumbnails das referências. `numbers` diz de qual referência (a partir de 1) é cada arquivo. */
export async function downloadThumbnails(examples: readonly ReleaseResearchExample[], folder: string, fetchImpl: typeof fetch = fetch): Promise<{ files: string[]; numbers: number[] }> {
  const saved = await Promise.all(examples.map(async (example, index) => {
    const id = videoIdOf(example.url)
    if (!id) return null
    try {
      const response = await fetchImpl(`${THUMB}${id}/mqdefault.jpg`, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
      if (!response.ok || !(response.headers.get('content-type') ?? '').startsWith('image/')) return null
      const data = Buffer.from(await response.arrayBuffer())
      if (!data.length || data.length > 1_000_000) return null
      const file = path.join(folder, `referencia-${String(index + 1).padStart(2, '0')}.jpg`)
      fs.writeFileSync(file, data)
      return { file, number: index + 1 }
    } catch { return null }
  }))
  const found = saved.filter(item => item !== null)
  return { files: found.map(item => item.file), numbers: found.map(item => item.number) }
}

export {
  formatYoutubeSearchCandidatesForPrompt,
  parseYoutubeSearchHtml,
  searchYoutubePublic,
  type YoutubeSearchCandidate,
} from './youtubePublicSearch'
