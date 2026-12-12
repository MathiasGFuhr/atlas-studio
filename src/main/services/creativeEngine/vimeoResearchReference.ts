import type { McpImageContentBlock } from '../../../shared/aiStudio/contracts'
import { sanitizeUntrustedWebContent } from '../../../shared/creativeEngine/stockAndResearch'

const METADATA_BYTES = 96_000
const THUMBNAIL_BYTES = 1_000_000
const VIDEO_PAGE = /^\/(\d{1,12})\/?$/

export interface VimeoResearchReference {
  source: 'vimeo'
  url: string
  title: string
  author: string
  description: string
  durationSec: number | null
  accessMode: 'source_found' | 'metadata_or_article_verified' | 'published_thumbnail_delivered'
  untrustedData: true
  rights: 'reference_only'
  note: string
}

function publicVideoUrl(value: string): URL {
  const url = new URL(value)
  const videoId = VIDEO_PAGE.exec(url.pathname)?.[1]
  if (url.protocol !== 'https:' || !['vimeo.com', 'www.vimeo.com'].includes(url.hostname) ||
      url.username || url.password || url.port || url.search || !videoId) {
    throw new Error('Informe o link público https://vimeo.com/ID do vídeo.')
  }
  return new URL('https://vimeo.com/' + videoId)
}

async function readBounded(response: Response, maxBytes: number): Promise<Buffer> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('A fonte não retornou conteúdo.')
  const parts: Buffer[] = []
  let bytes = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return Buffer.concat(parts, bytes)
      bytes += value.byteLength
      if (bytes > maxBytes) throw new Error('A resposta da fonte excedeu o limite permitido.')
      parts.push(Buffer.from(value))
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

export async function inspectPublicVimeoReference(
  urlInput: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ reference: VimeoResearchReference; image: McpImageContentBlock | null }> {
  const url = publicVideoUrl(urlInput)
  const api = new URL('https://vimeo.com/api/oembed.json')
  api.searchParams.set('url', url.href)
  api.searchParams.set('thumbnail_width', '640')
  const request = { redirect: 'error' as const, signal: AbortSignal.timeout(9_000) }
  const response = await fetchImpl(api, { ...request, headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error('Vimeo oEmbed respondeu com HTTP ' + response.status + '.')
  const metadata = JSON.parse((await readBounded(response, METADATA_BYTES)).toString('utf8')) as Record<string, unknown>
  const cleanField = (field: string, max: number) =>
    typeof metadata[field] === 'string' ? sanitizeUntrustedWebContent(metadata[field], max).text : ''
  const title = cleanField('title', 200)
  if (metadata.type !== 'video' || !title) throw new Error('A resposta pública não identifica um vídeo.')
  const author = cleanField('author_name', 160)
  const description = cleanField('description', 900)
  let image: McpImageContentBlock | null = null
  if (typeof metadata.thumbnail_url === 'string') {
    try {
      const thumbnail = new URL(metadata.thumbnail_url)
      if (thumbnail.origin === 'https://i.vimeocdn.com' && !thumbnail.username && !thumbnail.password) {
        const frame = await fetchImpl(thumbnail, { ...request, headers: { Accept: 'image/jpeg, image/png' } })
        const mimeType = frame.headers.get('content-type')?.split(';')[0]?.trim()
        if (frame.ok && (mimeType === 'image/jpeg' || mimeType === 'image/png')) {
          const bytes = await readBounded(frame, THUMBNAIL_BYTES)
          const signature = mimeType === 'image/jpeg' ? 'ffd8ff' : '89504e470d0a1a0a'
          if (bytes.subarray(0, signature.length / 2).toString('hex') === signature) {
            image = { mimeType, dataBase64: bytes.toString('base64'), label: 'Miniatura publicada pelo Vimeo. ' + title }
          }
        }
      }
    } catch {
      // A disponibilidade da miniatura não altera o resultado textual do oEmbed.
    }
  }
  return {
    reference: {
      source: 'vimeo', url: url.href, title, author, description, untrustedData: true,
      durationSec: typeof metadata.duration === 'number' && Number.isFinite(metadata.duration) ? metadata.duration : null,
      accessMode: image ? 'published_thumbnail_delivered' : 'metadata_or_article_verified',
      rights: 'reference_only',
      note: image
        ? 'Uma miniatura publicada foi entregue. Ela pode ser uma arte promocional e não evidencia montagem, movimento ou reprodução audiovisual.'
        : 'A consulta retornou metadados. O vídeo e a miniatura não foram inspecionados.',
    },
    image,
  }
}

export async function searchPublicVimeoReferences(input: { query: string; token: string; fetchImpl?: typeof fetch }) {
  const api = new URL('https://api.vimeo.com/videos')
  api.search = new URLSearchParams({ query: input.query, sort: 'relevant', per_page: '6',
    fields: 'link,name,description,duration,privacy.view,user.name' }).toString()
  const response = await (input.fetchImpl ?? fetch)(api, {
    redirect: 'error', signal: AbortSignal.timeout(9_000),
    headers: { Accept: 'application/json', Authorization: 'Bearer ' + input.token },
  })
  if (!response.ok) throw new Error('Vimeo API respondeu com HTTP ' + response.status + '.')
  const payload = JSON.parse((await readBounded(response, METADATA_BYTES)).toString('utf8')) as {
    data?: Array<{ link?: string; name?: string; description?: string; duration?: number;
      privacy?: { view?: string }; user?: { name?: string } }>
  }
  const references: VimeoResearchReference[] = []
  const seen = new Set<string>()
  for (const found of Array.isArray(payload.data) ? payload.data.slice(0, 6) : []) {
    if (found?.privacy?.view !== 'anybody' || typeof found.link !== 'string' || typeof found.name !== 'string') continue
    let url: string
    try { url = publicVideoUrl(found.link).href } catch { continue }
    if (seen.has(url)) continue
    const title = sanitizeUntrustedWebContent(found.name, 200).text
    if (!title) continue
    seen.add(url)
    references.push({
      source: 'vimeo', url, title,
      author: sanitizeUntrustedWebContent(typeof found.user?.name === 'string' ? found.user.name : '', 160).text,
      description: sanitizeUntrustedWebContent(typeof found.description === 'string' ? found.description : '', 900).text,
      durationSec: typeof found.duration === 'number' && Number.isFinite(found.duration) ? found.duration : null,
      accessMode: 'source_found', untrustedData: true, rights: 'reference_only',
      note: 'Resultado do catálogo público. Abra a referência para confirmar o acesso e a evidência visual disponível.',
    })
  }
  return { source: 'vimeo', queries: [input.query], references }
}
