import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ values: new Map<string, string>(), ai: vi.fn(), verify: vi.fn(), thumbs: vi.fn() }))
vi.mock('../../db/database', () => ({ requestDatabasePersistSoon: () => true, getDb: () => ({ persist: () => {}, prepare: () => ({ get: (k: string) => m.values.has(k) ? { value: m.values.get(k) } : undefined, run: (k: string, v: string) => m.values.set(k, v) }) }) }))
vi.mock('./releaseAi', () => ({ runReleaseAi: m.ai, verifyYoutubeExamples: m.verify }))
vi.mock('./thumbnailFrames', () => ({ contactSheet: async (_f: unknown, out: string) => out, frameSheets: async () => ['quadros.jpg'], referenceThumbs: m.thumbs }))
import { THUMB_LIBRARY } from '../../../shared/thumbReferenceLibrary'
import { directThumbs, ensureThumbGuide, layoutThumbs, rememberThumbFiles, reviewThumbs, type ThumbSubject } from './thumbnailDirector'

const subject: ThumbSubject = { songKey: 'k', channelId: 'c', songName: 'S', artistName: 'Yrsa', title: 'T', context: 'CTX', genres: ['Trap'], lyrics: '', characterSheet: 'ficha.png', bandSheet: null, frames: [{ path: 'q.jpg', track: 'singer', title: '' }], dir: 'd' }
const guide = { genre: 'Nordic folk', subgenre: 'viking', audience: 'a', persona: 'p', identity: 'i', wardrobe: 'w', instruments: 'lira', photography: 'p', light: 'l', color: 'c', framing: 'f', expression: 'e', typography: 't', fonts: ['film-caps'], principles: ['p'], avoid: ['a'], best_references: [1, 2, 3, 4] }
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
    expect(first).toMatchObject({ genre: 'Nordic folk', registeredGenres: ['Trap'] }); expect(first.references).toHaveLength(4)
    expect(m.ai.mock.calls[0]![1]).toMatchObject({ name: 'thumb-research', webSearch: true })
    expect(m.ai.mock.calls[0]![1].prompt).toContain('Trap')
    await ensureThumbGuide({ ...subject, songName: 'Outra' }, {})
    expect(calls()).toEqual(['thumb-research', 'thumb-guide'])
  })
  it('com o gênero na biblioteca, estuda as thumbs reais guardadas e dispensa a pesquisa na web', async () => {
    const made = await ensureThumbGuide({ ...subject, genres: ['Gospel'] }, {})
    expect(calls()).toEqual(['thumb-guide'])
    expect(m.thumbs.mock.calls[0]![0]).toHaveLength(24)
    expect(made.references).toHaveLength(4)
  })
  it('a régua da direção traz thumbs do gênero e, no fim, modelos de outros gêneros', async () => {
    const gospel = { ...subject, genres: ['Gospel'] }, made = await ensureThumbGuide(gospel, {})
    m.thumbs.mockClear(); m.ai.mockResolvedValueOnce({ provider: 'Codex', data: {} })
    await directThumbs(gospel, made, {}, { used: [] }).catch(() => [])
    const chosen = 4, ids = (m.thumbs.mock.calls[0]![0] as Array<{ url: string }>).map(r => r.url.slice(-11)), own = new Set(THUMB_LIBRARY.gospel.map(e => e.id))
    expect(ids).toHaveLength(16); expect(new Set(ids).size).toBe(16)
    expect(ids.map(id => own.has(id))).toEqual([...Array(chosen + 6).fill(true), ...Array(6).fill(false)])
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
  it('lembra o desenho de cada música e não o repete na seguinte, nem em outro canal', async () => {
    const g = { ...guide, fonts: ['wide-bold', 'condensed-black'], references: [], registeredGenres: [], provider: '', createdAt: '' } as never
    const photo = [{ proposal: 'editorial' as const, concept: 'c', lettering: 'Fica', photo: 'f.jpg' }]
    m.ai.mockResolvedValue({ provider: 'Codex', data: { editorial: { font: 'wide-bold', accent: '#F5B335' } } })
    expect((await layoutThumbs(subject, g, photo, {})).editorial!.font).toBe('wide-bold')
    // Refazer a mesma música não conta contra ela.
    expect((await layoutThumbs(subject, g, photo, {})).editorial!.font).toBe('wide-bold')
    expect((await layoutThumbs({ ...subject, songKey: 'k2', channelId: 'outro' }, g, photo, {})).editorial!.font).toBe('condensed-black')
    expect(m.ai.mock.calls.at(-1)![1].prompt).toContain('Últimas thumbs de todos os canais')
  })
  it('a composição usada em um canal não é oferecida à próxima música, e a IA vê a thumb pronta para não repetir', async () => {
    const g = { ...guide, references: [], registeredGenres: [], provider: '', createdAt: '' } as never, offers: string[][] = []
    m.ai.mockImplementation(async (_d: unknown, r: { schema: { properties: Record<string, { properties: { model: { enum: string[] } } }> } }) => {
      const models = r.schema.properties.cinematic!.properties.model.enum; offers.push(models)
      return { provider: 'Codex', data: { cinematic: { model: models[1], concept: 'c', source: 'new', photo_prompt: 'p' } } }
    })
    const [first] = await directThumbs(subject, g, {}, { used: [], only: 'cinematic' })
    expect(first!.model).toBe(offers[0]![1])
    rememberThumbFiles(subject, [{ proposal: 'cinematic', file: __filename, lettering: '' }])
    await directThumbs({ ...subject, songKey: 'k2', channelId: 'outro' }, g, {}, { used: [], only: 'cinematic' })
    expect(offers[1]).not.toContain(first!.model)
    expect(m.ai.mock.calls.at(-1)![1].images.some((f: string) => f.endsWith('recentes.jpg'))).toBe(true)
  })
  it('duas músicas pedidas ao mesmo tempo recebem composições diferentes', async () => {
    const g = { ...guide, references: [], registeredGenres: [], provider: '', createdAt: '' } as never, offers: string[][] = []
    m.ai.mockImplementation(async (_d: unknown, r: { schema: { properties: Record<string, { properties: { model: { enum: string[] } } }> } }) => {
      offers.push(r.schema.properties.performance!.properties.model.enum); await new Promise(resolve => setTimeout(resolve, 20))
      return { provider: 'Codex', data: { performance: { model: 'x', concept: 'c', source: 'new', photo_prompt: 'p' } } }
    })
    await Promise.all(['a', 'b'].map(songKey => directThumbs({ ...subject, songKey, bandSheet: 'b.png' }, g, {}, { used: [], only: 'performance' })))
    expect(offers[0]!.filter(id => offers[1]!.includes(id))).toEqual([])
  })
  it('a revisão recebe a imagem final, a ficha do artista, o clipe e o tamanho de celular', async () => {
    m.ai.mockResolvedValue({ provider: 'Codex', data: {} })
    const result = await reviewThumbs(subject, await ensureThumbGuide(subject, {}).catch(() => ({ ...guide, references: [{ title: 't', channel: 'c', url: url(1), why: '' }], registeredGenres: [], provider: '', createdAt: '' }) as never), [{ proposal: 'editorial', file: 'final.jpg', lettering: 'Fica' }], [], {})
    const request = m.ai.mock.calls.at(-1)![1]
    expect(request.images[0]).toBe('final.jpg'); expect(request.images).toContain('ficha.png')
    expect(request.images.map((f: string) => f.replace(/.*[\\/]/, ''))).toEqual(['final.jpg', 'ficha.png', 'clipe.jpg', 'nicho.jpg', 'celular.jpg'])
    expect(request.prompt).toContain('exatamente "Fica"')
    // Resposta vazia não aprova nada.
    expect(result.editorial!.approved).toBe(false)
  })
  it('a direção anexa o Look do clipe e a folha numerada do Visual para escolher cenário, banda e objetos conforme precisar', async () => {
    const visualRefs = [
      { key: 'singer', name: 'Look · Yrsa', role: 'singer' as const, path: 'look-clipe.png' },
      { key: 'band', name: 'BandSheet · figurino e instrumentos', role: 'band' as const, path: 'band-clipe.png' },
      { key: 'stage', name: 'Palco / cenário vazio', role: 'stage' as const, path: 'palco-clipe.png' },
      { key: 'object-1', name: 'Harpa antiga', role: 'object' as const, path: 'harpa.png' },
    ]
    const clipSubject: ThumbSubject = { ...subject, characterSheet: 'look-clipe.png', bandSheet: 'band-clipe.png', visualRefs }
    const g = { ...guide, references: [], registeredGenres: [], provider: 'Codex', createdAt: '' } as never
    m.ai.mockResolvedValueOnce({
      provider: 'Codex',
      data: {
        editorial: {
          concept: 'Retrato no palco',
          source: 'new',
          frame: 0,
          reference_frames: [],
          reference_visuals: [3, 4],
          photo_prompt: 'Portrait on stage',
          lettering: '',
          lettering_reason: 'foto limpa',
        },
      },
    })
    const [dir] = await directThumbs(clipSubject, g, {}, { used: [], only: 'editorial' })
    const request = m.ai.mock.calls.at(-1)![1]
    expect(request.images).toContain('look-clipe.png')
    expect(request.images.some((f: string) => f.endsWith('visual.jpg'))).toBe(true)
    expect(request.prompt).toContain('REFERÊNCIAS DO VISUAL DESTE CLIPE')
    expect(request.prompt).toContain('1: Look · Yrsa')
    expect(request.prompt).toContain('3: Palco / cenário vazio')
    expect(dir!.photo).toEqual({ source: 'flow', prompt: 'Portrait on stage', frames: [], visuals: ['palco-clipe.png', 'harpa.png'], textSide: 'left' })
    expect(dir!.lettering).toBe('S')
  })
})
