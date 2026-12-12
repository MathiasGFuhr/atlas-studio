import { describe, expect, it, vi } from 'vitest'
import { inspectPublicVimeoReference, searchPublicVimeoReferences } from './vimeoResearchReference'

const thumbnail = 'https://i.vimeocdn.com/video/123.jpg'
const jpeg = Buffer.from('ffd8ff000011223344ffd9', 'hex')
const payload = { type: 'video', title: '<b>Short film</b>', author_name: 'Editor',
  description: 'A description', duration: 45, thumbnail_url: thumbnail }

describe('Referência audiovisual pública do Vimeo', () => {
  it('entrega a miniatura publicada com escopo de uma imagem', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(payload))
      .mockResolvedValueOnce(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }))
    const result = await inspectPublicVimeoReference('https://vimeo.com/123', fetcher)
    expect(String(fetcher.mock.calls[0]![0])).toContain('vimeo.com/api/oembed.json')
    expect(String(fetcher.mock.calls[1]![0])).toBe(thumbnail)
    expect(result.reference).toMatchObject({ rights: 'reference_only', accessMode: 'published_thumbnail_delivered' })
    expect(result.image?.mimeType).toBe('image/jpeg')
  })

  it('registra só resultados públicos da busca oficial', async () => {
    const publicVideo = { link: 'https://vimeo.com/123', name: 'Public', privacy: { view: 'anybody' } }
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [publicVideo,
      { ...publicVideo, link: 'https://vimeo.com/987', privacy: { view: 'unlisted' } }] }))
    const result = await searchPublicVimeoReferences({ query: 'opening sequence', token: 'test', fetchImpl: fetcher })
    expect(String(fetcher.mock.calls[0]![0])).toContain('https://api.vimeo.com/videos?')
    expect(result.references).toMatchObject([{ url: 'https://vimeo.com/123', accessMode: 'source_found' }])
  })

  it('recusa URLs fora do escopo e não baixa miniatura de domínio externo', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      ...payload, thumbnail_url: 'https://other.example/frame.jpg',
    }))
    await expect(inspectPublicVimeoReference('https://other.example/123', fetcher)).rejects.toThrow()
    const result = await inspectPublicVimeoReference('https://vimeo.com/123', fetcher)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(result.image).toBeNull()
    expect(result.reference.accessMode).toBe('metadata_or_article_verified')
  })
})
