import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ values: new Map<string, string>(), ai: vi.fn(), verify: vi.fn(), thumbs: vi.fn() }))
vi.mock('../../db/database', () => ({ requestDatabasePersistSoon: () => true, getDb: () => ({ persist: () => {}, prepare: () => ({ get: (k: string) => m.values.has(k) ? { value: m.values.get(k) } : undefined, run: (k: string, v: string) => m.values.set(k, v) }) }) }))
vi.mock('./releaseAi', () => ({ runReleaseAi: m.ai, verifyYoutubeExamples: m.verify }))
vi.mock('./thumbnailFrames', () => ({ contactSheet: async (_f: unknown, out: string) => out, frameSheets: async () => ['quadros.jpg'], referenceThumbs: m.thumbs }))
import { ensureThumbGuide, reviewThumbs, type ThumbSubject } from './thumbnailDirector'

const subject: ThumbSubject = { channelId: 'c', songName: 'S', artistName: 'Yrsa', title: 'T', context: 'CTX', genres: ['Nordic Folk'], lyrics: '', characterSheet: 'ficha.png', bandSheet: null, frames: [{ path: 'q.jpg', track: 'singer', title: '' }], recentThumbs: [], dir: 'd' }
const guide = { genre: 'Nordic folk', subgenre: 'viking', audience: 'a', persona: 'p', identity: 'i', wardrobe: 'w', instruments: 'lira', photography: 'p', light: 'l', color: 'c', framing: 'f', expression: 'e', typography: 't', fonts: ['film-caps'], principles: ['p'], avoid: ['a'] }
const url = (n: number) => `https://www.youtube.com/watch?v=aaaaaaaaaa${n}`
const calls = () => m.ai.mock.calls.map(c => c[1].name)
beforeEach(() => {
  m.values.clear()
  m.ai.mockReset().mockImplementation(async (_d: unknown, r: { name: string }) => ({ provider: 'Codex', data: r.name === 'thumb-research' ? { genre: 'Nordic folk', subgenre: 'viking', references: [1, 2, 3, 4].map(n => ({ url: url(n), kind: 'live', why: 'w' })) } : guide }))
  m.verify.mockReset().mockImplementation(async (list: Array<{ id: string; why: string }>) => list.map(v => ({ title: v.id, channel: 'Canal', url: `https://www.youtube.com/watch?v=${v.id}`, why: v.why })))
  m.thumbs.mockReset().mockImplementation(async (list: unknown[]) => list.map(reference => ({ reference, file: 'r.jpg' })))
})

describe('guia visual do artista', () => {
  it('pesquisa referências reais uma vez e reaproveita nas próximas músicas', async () => {
    const first = await ensureThumbGuide(subject, {})
    expect(first).toMatchObject({ genre: 'Nordic folk', registeredGenres: ['Nordic Folk'] }); expect(first.references).toHaveLength(4)
    expect(m.ai.mock.calls[0]![1]).toMatchObject({ name: 'thumb-research', webSearch: true })
    expect(m.ai.mock.calls[0]![1].prompt).toContain('Nordic Folk')
    await ensureThumbGuide({ ...subject, songName: 'Outra' }, {})
    expect(calls()).toEqual(['thumb-research', 'thumb-guide'])
  })
  it('refaz o guia quando o dono corrige o gênero e não mistura artistas', async () => {
    await ensureThumbGuide(subject, {})
    await ensureThumbGuide({ ...subject, genres: ['Bluegrass Gospel'] }, {})
    await ensureThumbGuide({ ...subject, channelId: 'outro' }, {})
    expect(calls().filter(n => n === 'thumb-guide')).toHaveLength(3)
  })
  it('sem internet, sai um guia só do artista, válido por um dia', async () => {
    m.ai.mockImplementationOnce(async () => { throw new Error('sem rede') })
    expect((await ensureThumbGuide(subject, {})).references).toEqual([])
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 86_400_000 })
    try { expect((await ensureThumbGuide(subject, {})).references).toHaveLength(4) } finally { vi.useRealTimers() }
  })
  it('a revisão recebe a imagem final, a ficha do artista, o clipe e o tamanho de celular', async () => {
    m.ai.mockResolvedValue({ provider: 'Codex', data: {} })
    const result = await reviewThumbs(subject, await ensureThumbGuide(subject, {}).catch(() => ({ ...guide, references: [], registeredGenres: [], provider: '', createdAt: '' }) as never), [{ proposal: 'editorial', file: 'final.jpg', lettering: 'Fica' }], [], {})
    const request = m.ai.mock.calls.at(-1)![1]
    expect(request.images[0]).toBe('final.jpg'); expect(request.images).toContain('ficha.png')
    expect(request.images.map((f: string) => f.replace(/.*[\\/]/, ''))).toEqual(['final.jpg', 'ficha.png', 'clipe.jpg', 'celular.jpg'])
    expect(request.prompt).toContain('exatamente "Fica"')
    // Resposta vazia não aprova nada.
    expect(result.editorial!.approved).toBe(false)
  })
})
