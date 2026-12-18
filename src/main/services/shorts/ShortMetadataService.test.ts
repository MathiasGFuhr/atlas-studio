import { describe, expect, it, vi } from 'vitest'
import type { ShortsClip, ShortsJob, ShortsEditorialContext } from '../../../shared/shorts'
import type { AntigravityService } from '../antigravity/AntigravityService'
import { ShortMetadataService } from './ShortMetadataService'

const clip: ShortsClip = {
  id: 'cut', index: 1, start: 0, end: 20, title: 'Old title', description: 'Old description',
  hashtags: [], accepted: true, exportedPath: 'cut.mp4', score: 0, reason: '', hook: '', focusStrategy: 'center',
}
const job = { id: 'job', profile: 'music', sourceName: 'song.mp4', clips: [clip], transcript: [] } as unknown as ShortsJob
const editorial = { language: 'en', songTitle: 'Faithful God', artistName: 'Maggie' } as ShortsEditorialContext

describe('geração editorial explícita', () => {
  function service(fn: ReturnType<typeof vi.fn>) {
    const metadata = new ShortMetadataService({ generateShortsCopies: fn } as unknown as AntigravityService)
    const input = {
      job, clips: [clip], fields: 'all' as const, editorial,
      copyInputs: metadata.toCopyInputs({ clips: [clip], transcript: [], focus: clip }),
      focus: clip,
    }
    return { metadata, input }
  }
  it('preserva o MP4 e os textos anteriores quando o provedor falha; uma tentativa explícita informa o erro', async () => {
    const { metadata, input } = service(vi.fn().mockRejectedValue(new Error('provider offline')))
    const [fallback] = await metadata.generate(input)
    expect(fallback).toMatchObject({ exportedPath: 'cut.mp4', title: 'Old title', copySource: 'fallback' })
    await expect(metadata.generate({ ...input, requireAi: true })).rejects.toThrow(/provider offline/)
  })
  it('não declara sucesso se o provedor não devolver os textos', async () => {
    const { metadata, input } = service(vi.fn().mockResolvedValue([{ index: 1, title: '', description: '', hashtags: [] }]))
    await expect(metadata.generate({ ...input, requireAi: true })).rejects.toThrow(/não retornou/)
  })
  it('persiste a origem IA quando recebe título e descrição completos', async () => {
    const { metadata, input } = service(vi.fn().mockResolvedValue([{ index: 1, title: 'You are faithful', description: 'A song of hope', hashtags: ['Gospel'] }]))
    const [result] = await metadata.generate({ ...input, requireAi: true })
    expect(result).toMatchObject({ title: 'You are faithful', description: 'A song of hope', exportedPath: 'cut.mp4', copySource: 'ai' })
  })
})
