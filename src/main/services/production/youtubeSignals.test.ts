import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { channelRatioOf, downloadThumbnails, enrichYoutubeExamples, forgetOwnResults, parseChannelFeed, parseVideoPage, readOwnChannelResults, youtubeChannelPath } from './youtubeSignals'

const UC = 'UC' + 'a'.repeat(22)
const pageOf = (views: number, date = '2026-12-01T00:00:00Z') => `<meta name="keywords" content="viking folk, tagelharpa &amp; drums"><meta name="description" content="Nordic chant">
<div itemprop="interactionStatistic"><meta itemprop="interactionType" content="https://schema.org/LikeAction"><meta itemprop="userInteractionCount" content="50"></div>
<div itemprop="interactionStatistic"><meta itemprop="interactionType" content="https://schema.org/WatchAction"><meta itemprop="userInteractionCount" content="${views}"></div>
<meta itemprop="datePublished" content="${date}">"externalChannelId":"${UC}"`
const entry = (id: string, views: number, published: string, short = false) => `<entry><yt:videoId>${id}</yt:videoId><title>V&#39;${id}</title><link rel="alternate" href="https://www.youtube.com/${short ? 'shorts/' + id : 'watch?v=' + id}"/><published>${published}</published><media:statistics views="${views}"/></entry>`
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
const feed = '<feed>' + [1, 2, 3, 4, 5].map(n => entry('v'.repeat(10) + n, 1000, daysAgo(10))).join('') + entry('s'.repeat(11), 999999, daysAgo(10), true) + '</feed>'
const answer = (routes: Record<string, string | number>) => vi.fn(async (url: unknown) => {
  const hit = Object.entries(routes).find(([part]) => String(url).includes(part))?.[1]
  return typeof hit === 'string' ? new Response(hit) : new Response('', { status: hit ?? 404 })
}) as unknown as typeof fetch
const example = { title: 'Row', channel: 'Norse', url: 'https://www.youtube.com/watch?v=abcdefghijk', why: 'w' }
beforeEach(() => forgetOwnResults())

describe('Sinais públicos do YouTube', () => {
  it('lê visualizações, curtidas, data, palavras-chave e canal da página', () => {
    expect(parseVideoPage(pageOf(1200))).toEqual({ views: 1200, likes: 50, publishedAt: '2026-12-01T00:00:00Z', keywords: ['viking folk', 'tagelharpa & drums'], about: 'Nordic chant', channelId: UC })
    expect(parseVideoPage('<html></html>')).toEqual({ keywords: [], about: '', channelId: null })
  })
  it('compara o vídeo com o ritmo do próprio canal, sem contar Shorts nem canal pequeno demais', async () => {
    const videos = parseChannelFeed(feed)
    expect(videos).toHaveLength(6); expect(videos[0]!.title).toBe("V'" + 'v'.repeat(10) + '1')
    expect(channelRatioOf(300, videos.filter(v => !v.short))).toBe(3)
    expect(channelRatioOf(300, videos.slice(0, 3))).toBeUndefined()
    const [rich] = await enrichYoutubeExamples([example], answer({ 'watch?v=': pageOf(3000, daysAgo(10)), 'feeds/': feed }))
    expect(rich).toMatchObject({ views: 3000, likes: 50, perDay: 300, channelRatio: 3, keywords: ['viking folk', 'tagelharpa & drums'] })
    const shortFeed = '<feed>' + [1, 2, 3, 4, 5].map(n => entry('s'.repeat(10) + n, 5000, daysAgo(10), true)).join('') + '</feed>'
    const [shortRich] = await enrichYoutubeExamples(
      [{ ...example, url: 'https://www.youtube.com/shorts/abcdefghijk' }],
      answer({ 'watch?v=abcdefghijk': pageOf(15000, daysAgo(10)), 'feeds/': shortFeed }),
    )
    expect(shortRich).toMatchObject({ views: 15000, perDay: 1500, channelRatio: 3 })
  })
  it('sem resposta do YouTube, devolve a referência sem nenhum número inventado', async () => {
    expect(await enrichYoutubeExamples([example], answer({}))).toEqual([example])
    expect(await enrichYoutubeExamples([example], vi.fn(async () => { throw new Error('offline') }) as unknown as typeof fetch)).toEqual([example])
  })
  it('só consulta endereços de canal do YouTube', () => {
    expect(youtubeChannelPath('https://www.youtube.com/@DanieldeJesus/videos')).toBe('@DanieldeJesus')
    expect(youtubeChannelPath(`https://youtube.com/channel/${UC}`)).toBe('channel/' + UC)
    for (const bad of ['', 'https://youtube.com.evil.com/@a', 'https://site.com/@a', 'file:///@a', 'https://www.youtube.com/watch?v=abcdefghijk']) expect(youtubeChannelPath(bad)).toBeNull()
  })
  it('lê o desempenho do próprio canal e guarda por algumas horas', async () => {
    const fetchImpl = answer({ '@dan': `"externalId":"${UC}"`, 'feeds/': feed })
    const own = await readOwnChannelResults('https://www.youtube.com/@dan', fetchImpl)
    expect(own.resultsNote).toBeNull(); expect(own.results).toHaveLength(5); expect(own.results[0]).toMatchObject({ ratio: 1, perDay: 100 })
    await readOwnChannelResults('https://www.youtube.com/@dan', fetchImpl)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
  it('explica por que não há resultado real', async () => {
    expect((await readOwnChannelResults('', answer({}))).resultsNote).toMatch(/cadastre o endereço/)
    expect((await readOwnChannelResults('https://www.youtube.com/@dan', answer({}))).resultsNote).toMatch(/não informou/)
  })
  it('baixa as thumbnails dizendo de qual referência é cada uma', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-thumbs-'))
    try {
      const fetchImpl = vi.fn(async (url: unknown) => String(url).includes('kkkkkkkkkkk') ? new Response('jpg', { headers: { 'content-type': 'image/jpeg' } }) : new Response('', { status: 404 })) as unknown as typeof fetch
      const result = await downloadThumbnails([example, { ...example, url: 'https://www.youtube.com/watch?v=kkkkkkkkkkk' }], folder, fetchImpl)
      expect(result.numbers).toEqual([2]); expect(fs.existsSync(result.files[0]!)).toBe(true)
    } finally { fs.rmSync(folder, { recursive: true, force: true }) }
  })
})
