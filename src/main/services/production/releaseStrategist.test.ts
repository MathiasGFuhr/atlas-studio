import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ ai: vi.fn(), verify: vi.fn(), enrich: vi.fn(), thumbs: vi.fn(), ytSearch: vi.fn() }))
vi.mock('./releaseAi', () => ({ runReleaseAi: m.ai, verifyYoutubeExamples: m.verify }))
vi.mock('./youtubeSignals', () => ({ enrichYoutubeExamples: m.enrich, downloadThumbnails: m.thumbs }))
vi.mock('./youtubePublicSearch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./youtubePublicSearch')>()
  return { ...actual, searchYoutubePublic: m.ytSearch }
})
vi.mock('../logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
import { buildProfile, releaseProfileKey, researchIsFresh, researchReferences, writeDescription, writeTitles, type StrategyInput } from './releaseStrategist'
import { EMPTY_RELEASE_EVIDENCE, EMPTY_RELEASE_LEARNING, RELEASE_REVIEW_CRITERIA, type ReleaseProfile, type ReleaseSongEvidence } from '../../../shared/releaseStrategy'
import type { ReleaseResearch } from '../../../shared/releasePackage'

/** Caso real: Yrsa Hald, “Finish the Song”. A letra só existia nas legendas do Atlas Preview. */
const ROWING = 'Is it far? Row!\nYour palms are bleeding, hold the oar\nI crossed this water with a child on my back\nThen pull like you mean it, and finish the song\nThere, that wasn’t far'
const evidence: ReleaseSongEvidence = { ...EMPTY_RELEASE_EVIDENCE, lyrics: { text: ROWING, origin: 'transcribed', source: 'legendas do Atlas Preview' }, instruments: ['Tagelharpa', 'Tambor de moldura nórdico'] }
const yrsa: StrategyInput = { songName: 'Finish the Song', artistName: 'Yrsa Hald', language: 'en', lyrics: ROWING, evidence, learning: EMPTY_RELEASE_LEARNING, recentTitles: [], recentDescriptions: [], channelDescription: '', projectDescription: '', artistNotes: 'Mulher nórdica de 69 anos', neuralBlock: '', languageBlock: 'IDIOMA: en' }
const profileReply = { genre: 'Nordic Folk', subgenre: 'Viking Folk', genreConfidence: 'high', genreWhy: 'tagelharpa', searchTerms: ['viking rowing song', 'nordic chant'], comparableArtists: ['Wardruna', 'Danheim', 'Heilung'], incompatibleGenres: ['indie rock', 'indie pop'], audience: 'a', market: 'm', persona: 'comandante', vocal: 'v', mood: 'm', narrative: 'Ela cobra os remadores.', keyPhrases: ['pull like you mean it'], imagery: ['oar', 'palms', 'back'], misreadings: ['compositora que não termina a música'], searchQueries: ['viking rowing chant', 'nordic folk female vocals'] }
const video = (n: number, title: string, channel: string, keywords: string[] = []) => ({ title, channel, url: `https://www.youtube.com/watch?v=${String(n).padStart(11, 'x')}`, why: 'forte', keywords })
const indie = [video(1, 'Hard Times', 'Paramore', ['indie rock']), video(2, "Don't Delete the Kisses", 'WolfAliceVEVO', ['indie rock']), video(3, 'Archie, Marry Me', 'Alvvays', ['indie pop']), video(4, 'Chaise Longue', 'WetLegVEVO'), video(5, 'Not Strong Enough', 'boygenius')]
const nordic = [video(11, 'Helvegen', 'Wardruna'), video(12, 'Krigsgaldr', 'Heilung'), video(13, 'Hefna', 'Danheim'), video(14, 'My Mother Told Me', 'Viking Chants', ['viking folk'])]
const scores = (value: number) => Object.fromEntries(RELEASE_REVIEW_CRITERIA.map(c => [c.id, value]))
const pass = { verdict: 'approve', scores: scores(8), unsupported: [], problems: [], why: 'fiel à remada' }
const five = [
  { strategy: 'identity', title: 'I Rowed This With a Child on My Back | Yrsa Hald' }, { strategy: 'discovery', title: 'Viking Rowing Chant for Tired Arms | Yrsa Hald' }, { strategy: 'curiosity', title: 'Is It Far? | Yrsa Hald' },
  { strategy: 'emotion', title: 'Your Palms Are Bleeding, Hold the Oar | Yrsa Hald' }, { strategy: 'balance', title: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem' },
].map(t => ({ ...t, angle: 'a', reason: 'letra' }))
const goodDescription = { hook: 'Yrsa Hald heard every excuse on the boat. “Finish the Song” is her answer.', about: 'Bleeding palms, one more oar stroke. A Viking folk chant that says pull like you mean it.', invite: 'Subscribe if you can keep the stroke with us.', hashtags: ['FinishTheSong', 'YrsaHald', 'VikingFolk', 'MusicVideo'], tags: { genre: ['nordic folk'], song: ['Yrsa Hald'] } }
const badDescription = { ...goodDescription, hook: 'Finish the Song by Yrsa Hald is for every unfinished demo.', about: 'Those voice memos on your phone deserve an ending. Every songwriter knows it.' }

type Reply = Record<string, unknown> | Error
let queue: Record<string, Reply[]>
const calls = (name: string) => m.ai.mock.calls.filter(c => c[1].name === name).map(c => c[1] as { prompt: string; images?: string[]; webSearch?: boolean })
const deps = {} as never
const progress = vi.fn()
const count = (prompt: string) => prompt.match(/^\d+\. "/gm)?.length ?? 0
const judge = (prompt: string) => ({ references: Array.from({ length: count(prompt) }, (_, i) => ({ number: i + 1, fit: /Paramore|Wolf|Alvvays|WetLeg|boygenius/.test(new RegExp(`^${i + 1}\\. .*$`, 'm').exec(prompt)![0]) ? 'incompatible' : 'same', reason: 'avaliado', thumbnail: '' })) })
beforeEach(() => {
  queue = {}
  m.ai.mockReset().mockImplementation(async (_d: unknown, r: { name: string; prompt: string }) => {
    const next = queue[r.name]?.length ? queue[r.name]!.shift()! : r.name === 'release-profile' ? profileReply : r.name === 'release-fit' ? judge(r.prompt)
      : r.name === 'release-research' ? { examples: [], patterns: ['verbo de comando'], avoid: ['epic'], descriptionPatterns: ['abre na cena'], descriptionAvoid: ['release'] }
        : r.name === 'release-texts' ? { titles: five } : r.name === 'release-review' ? { reviews: Array.from({ length: count(r.prompt) }, (_, i) => ({ number: i + 1, ...pass })), best: { number: count(r.prompt), reason: 'Une comando e gênero.' } }
          : r.name === 'release-description' ? goodDescription : pass
    if (next instanceof Error) throw next
    return { data: next, provider: 'Codex' }
  })
  m.verify.mockReset().mockResolvedValue(nordic); m.enrich.mockReset().mockImplementation(async (list: unknown) => list); m.thumbs.mockReset().mockResolvedValue({ files: [], numbers: [] }); m.ytSearch.mockReset().mockResolvedValue([])
})
const profileOf = (input = yrsa) => buildProfile(input, null, deps)
const researchOf = async (): Promise<{ profile: ReleaseProfile; research: ReleaseResearch }> => { const profile = await profileOf(); return { profile, research: (await researchReferences(yrsa, profile, deps)).research } }

describe('Regressão: Yrsa Hald, “Finish the Song”', () => {
  it('entende a música pela letra recuperada e pelos instrumentos antes de pesquisar', async () => {
    const profile = await profileOf(), prompt = calls('release-profile')[0]!.prompt
    for (const fact of ['pull like you mean it', 'Tagelharpa', '69 anos', 'transcrição automática']) expect(prompt).toContain(fact)
    await researchReferences(yrsa, profile, deps)
    const search = calls('release-research')[0]!
    expect(search.webSearch).toBe(true)
    for (const part of ['Nordic Folk / Viking Folk', 'Wardruna', 'viking rowing chant', 'indie rock, indie pop', 'compositora que não termina a música']) expect(search.prompt).toContain(part)
  })
  it('recusa Paramore, Wolf Alice, Alvvays, Wet Leg e boygenius e busca de novo dentro do gênero', async () => {
    m.verify.mockResolvedValueOnce(indie).mockResolvedValueOnce(nordic)
    const { research } = await researchOf()
    expect(research.examples.map(e => e.channel)).toEqual(expect.arrayContaining(['Wardruna', 'Heilung', 'Danheim', 'Viking Chants']))
    expect(research.examples).toHaveLength(4)
    expect(research.rejected!.map(e => e.channel)).toEqual(['Paramore', 'WolfAliceVEVO', 'Alvvays', 'WetLegVEVO', 'boygenius'])
    const retry = calls('release-research')[1]!.prompt
    expect(retry).toContain('A BUSCA ANTERIOR FOI RECUSADA'); expect(retry).toContain('Hard Times')
  })
  it('se a pesquisa insiste no gênero errado, para sem escrever nada', async () => {
    m.verify.mockResolvedValue(indie)
    await expect(researchOf()).rejects.toThrow(/0 de 3 vídeos compatíveis com Nordic Folk.*5 foram recusados.*Nada foi alterado/)
    expect(calls('release-texts')).toHaveLength(0)
  })
  it('mesmo com a IA aprovando, um vídeo que se declara de outro gênero fica fora', async () => {
    m.verify.mockResolvedValue([...indie.slice(0, 1), ...nordic])
    queue['release-fit'] = [{ references: [1, 2, 3, 4, 5].map(number => ({ number, fit: 'same', reason: 'ok' })) }]
    expect((await researchOf()).research.examples.map(e => e.channel)).not.toContain('Paramore')
  })
  it('entrega cinco estratégias diferentes, com o nome oficial intocado e uma recomendação explicada', async () => {
    const { profile, research } = await researchOf(), result = await writeTitles(yrsa, profile, research, 'MASTER', [], deps, progress)
    expect(result.titles.map(t => t.strategy)).toEqual(['identity', 'discovery', 'curiosity', 'emotion', 'balance'])
    expect(result.recommended).toEqual({ title: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem', reason: 'Une comando e gênero.' })
    expect(result.limitations).toEqual([])
    const prompt = calls('release-texts')[0]!.prompt
    expect(prompt).toContain('“Finish the Song” é o nome oficial da faixa e não muda'); expect(prompt).toContain('exatamente 5 títulos')
  })
  it('as três variações do pacote antigo não passam: só o que falta é reescrito', async () => {
    const { profile, research } = await researchOf()
    queue['release-texts'] = [{ titles: ['Finish the Song | Yrsa Hald', 'Finish the Song (Official Video) | Yrsa Hald', 'Yrsa Hald – Finish the Song (Music Video)'].map((title, i) => ({ ...five[i]!, title })) }, { titles: five.slice(1) }]
    const result = await writeTitles(yrsa, profile, research, 'MASTER', [], deps, progress)
    expect(result.titles.map(t => t.title)).toEqual(['Finish the Song | Yrsa Hald', ...five.slice(1).map(t => t.title)])
    const retry = calls('release-texts')[1]!.prompt
    expect(retry).toContain('REPROVADOS PELO EDITOR'); expect(retry).toContain('só uma variação'); expect(retry).toContain('exatamente 4 títulos')
  })
  it('reprova a descrição sobre compositores e gravações de voz e entrega a fiel à letra', async () => {
    const { profile, research } = await researchOf()
    queue['release-description'] = [badDescription, goodDescription]
    queue['release-description-review'] = [{ ...pass, verdict: 'reject', unsupported: ['fala de gravações de voz no celular'] }]
    const result = await writeDescription(yrsa, profile, research, { title: five[4]!.title, rejectedDescriptions: [] }, deps, progress)
    expect(result.review).toEqual({ approved: true, problems: [] })
    expect(result.parts.about).toContain('Bleeding palms'); expect(result.parts.hashtags).toBe('#FinishTheSong #YrsaHald #VikingFolk')
    const [first, second] = calls('release-description')
    expect(first!.prompt).toContain('TÍTULO ESCOLHIDO PARA O VÍDEO: Shut Up and Row!'); expect(second!.prompt).toContain('gravações de voz no celular')
  })
})

describe('Motor do lançamento', () => {
  it('reaproveita o perfil até um dado da música mudar', async () => {
    const saved = await profileOf(); m.ai.mockClear()
    expect(await buildProfile(yrsa, saved, deps)).toBe(saved); expect(m.ai).not.toHaveBeenCalled()
    expect(releaseProfileKey({ ...yrsa, evidence: { ...evidence, credits: ['x'] } })).toBe(saved.key)
    expect((await buildProfile({ ...yrsa, evidence: { ...evidence, genres: ['Nordic Folk'] } }, saved, deps)).genreOrigin).toBe('registered')
  })
  it('sem letra nem gênero, pede o dado em vez de chutar', async () => {
    const empty = { ...yrsa, lyrics: '', evidence: EMPTY_RELEASE_EVIDENCE, artistNotes: '' }
    await expect(profileOf(empty)).rejects.toThrow(/Informe o gênero/); expect(m.ai).not.toHaveBeenCalled()
    queue['release-profile'] = [{ ...profileReply, genreConfidence: 'low' }]
    await expect(profileOf()).rejects.toThrow(/não conseguiu confirmar o gênero.*Nordic Folk/)
  })
  it.each([
    ['Daniel de Jesus', 'Sertanejo Gospel', ['Fernandinho', 'Funk']], ['STONEHOUND', 'Classic Rock', ['AC/DC', 'Nu Metal']], ['Maggie Holloway', 'Classic Country', ['Dolly Parton', 'Trap']],
  ])('%s: o gênero cadastrado guia a pesquisa mesmo sem letra', async (artistName, genre, [artist, other]) => {
    const input = { ...yrsa, artistName, songName: 'Faixa', lyrics: '', evidence: { ...EMPTY_RELEASE_EVIDENCE, genres: [genre] } }
    queue['release-profile'] = [{ ...profileReply, genre: 'Indie Pop', subgenre: '', genreConfidence: 'low', searchTerms: [], comparableArtists: [artist], incompatibleGenres: [other] }]
    m.verify.mockResolvedValue([1, 2, 3].map(n => video(n, `Canção ${n}`, artist!)).concat(video(4, 'Hit', 'Outro', [other!])))
    const profile = await profileOf(input), { research } = await researchReferences(input, profile, deps)
    expect(profile).toMatchObject({ genre, narrative: '', genreConfidence: 'high' }); expect(research.examples).toHaveLength(3); expect(research.rejected).toHaveLength(1)
    const prompt = calls('release-research')[0]!.prompt
    expect(prompt).toContain(genre); expect(prompt).toContain('não invente versos')
  })
  it('sem o juiz de gênero, usa as palavras-chave do YouTube e avisa', async () => {
    m.thumbs.mockResolvedValue({ files: ['a.jpg'], numbers: [1] }); queue['release-fit'] = [new Error('imagem'), new Error('fora')]
    m.verify.mockResolvedValue([...indie, ...nordic])
    const profile = await profileOf(), result = await researchReferences(yrsa, profile, deps)
    expect(calls('release-fit').map(c => c.images?.length ?? 0)).toEqual([1, 0])
    expect(result.research.examples).toHaveLength(4); expect(result.limitations.join(' ')).toContain('não conferiu o gênero')
    expect(researchIsFresh(result.research, profile.key)).toBe(false)
  })
  it('sem métricas, avisa e não inventa; com métricas, quem superou o próprio canal vem antes', async () => {
    const profile = await profileOf()
    expect((await researchReferences(yrsa, profile, deps)).limitations.join(' ')).toContain('não informou as visualizações')
    m.enrich.mockImplementation(async (list: typeof nordic) => list.map((e, i) => ({ ...e, views: 1000, perDay: 10, channelRatio: i })))
    const { research } = await researchReferences(yrsa, profile, deps)
    expect(research.examples.map(e => e.channelRatio)).toEqual([3, 2, 1, 0])
    await writeTitles(yrsa, profile, research, 'M', [], deps, progress)
    expect(calls('release-texts')[0]!.prompt).toContain('3,0x o ritmo diário típico do canal')
  })
  it('pesquisa salva só vale para o mesmo perfil e por três dias', async () => {
    const { research, profile } = await researchOf()
    expect(researchIsFresh(research, profile.key)).toBe(true); expect(researchIsFresh(research, 'outro')).toBe(false)
    expect(researchIsFresh({ ...research, profileKey: undefined }, profile.key)).toBe(false); expect(researchIsFresh(research, profile.key, Date.now() + 4 * 86_400_000)).toBe(false)
  })
  it('título reprovado pelo editor não aparece; se faltar, diz quantos passaram', async () => {
    const { profile, research } = await researchOf()
    const failing = { number: 5, ...pass, scores: { ...scores(8), fidelity: 3 } }
    queue['release-review'] = [{ reviews: [1, 2, 3, 4].map(number => ({ number, ...pass })).concat(failing), best: { number: 1, reason: 'a voz dela' } }]
    queue['release-texts'] = [{ titles: five }, { titles: [five[0]] }, new Error('fora do ar')]
    const result = await writeTitles(yrsa, profile, research, 'M', [], deps, progress)
    expect(result.titles).toHaveLength(4); expect(result.recommended).toEqual({ title: five[0]!.title, reason: 'a voz dela' }); expect(result.limitations[0]).toContain('Só 4 de 5')
  })
  it('sem revisão disponível, entrega pelas regras fixas e avisa', async () => {
    const { profile, research } = await researchOf()
    queue['release-review'] = [new Error('x')]
    const result = await writeTitles(yrsa, profile, research, 'M', [], deps, progress)
    expect(result.titles).toHaveLength(5); expect(result.titles.every(t => !t.review)).toBe(true); expect(result.limitations[0]).toContain('não respondeu')
    queue['release-description-review'] = [new Error('x')]
    const description = await writeDescription(yrsa, profile, research, { title: 't', rejectedDescriptions: [] }, deps, progress)
    expect(description.review).toEqual({ approved: false, problems: [] }); expect(description.limitations[0]).toContain('não respondeu')
  })
  it('descrição que não melhora sai com os problemas visíveis', async () => {
    const { profile, research } = await researchOf()
    queue['release-description'] = [badDescription, badDescription, badDescription]
    const result = await writeDescription(yrsa, profile, research, { title: 't', rejectedDescriptions: [] }, deps, progress)
    expect(calls('release-description')).toHaveLength(3); expect(result.review.approved).toBe(false); expect(result.review.problems.join(' ')).toContain('Não se apoia na letra')
  })
  it('não repete título já descartado nem quando nada mais sobra', async () => {
    const { profile, research } = await researchOf()
    await expect(writeTitles(yrsa, profile, research, 'M', five.map(t => t.title), deps, progress)).rejects.toThrow(/Nenhum título passou.*Nada foi alterado/)
  })
  it('com modelo gratuito sem webSearch nativo, usa busca pública do YouTube e mantém o filtro estrito de gênero', async () => {
    const freeDeps = {
      aiModelsHub: {
        getSnapshot: () => ({ enabled: true, encryptionAvailable: true, providers: [], catalog: { version: null, syncedAt: null } }),
        getAutoPoolReadiness: () => ({ ready: true, detail: 'Pronto', availableProviders: ['groq'], totalRemaining: 50, totalLimit: 50 }),
        getEditorReadiness: () => ({ ready: true, detail: 'Pronto' }),
        completeChatWithFailover: vi.fn(),
      },
    } as never
    m.ytSearch
      .mockResolvedValueOnce([{ id: '1111111111x', title: 'Hard Times', channel: 'Paramore', url: 'https://www.youtube.com/watch?v=1111111111x', short: false }])
      .mockResolvedValueOnce([{ id: '2222222222x', title: 'Helvegen', channel: 'Wardruna', url: 'https://www.youtube.com/watch?v=2222222222x', short: false }])
    // Mesmo que o modelo gratuito aprove tudo no juiz de gênero, a trava por gênero incompatível rejeita Paramore na 1ª rodada e força a 2ª.
    m.verify.mockResolvedValueOnce(indie).mockResolvedValueOnce([...indie.slice(0, 1), ...nordic])
    queue['release-fit'] = [
      { references: [1, 2, 3, 4, 5].map(number => ({ number, fit: 'same', reason: 'parece bom' })) },
      { references: [1, 2, 3, 4, 5].map(number => ({ number, fit: 'same', reason: 'parece bom' })) },
    ]
    const profile = await buildProfile(yrsa, null, freeDeps, 'free_auto')
    const { research } = await researchReferences(yrsa, profile, freeDeps, 'free_auto')
    expect(m.ytSearch).toHaveBeenCalledTimes(2)
    expect(m.ytSearch.mock.calls[0]![0]).toEqual(expect.arrayContaining(['viking rowing chant', 'nordic folk female vocals', 'Viking Folk official music video']))
    expect(m.ytSearch.mock.calls[1]![0]).toEqual(expect.arrayContaining(['Nordic Folk Viking Folk music video', 'Wardruna official video']))
    const researchCalls = calls('release-research')
    expect(researchCalls).toHaveLength(2)
    expect(researchCalls.every(c => !c.webSearch)).toBe(true)
    expect(researchCalls[0]!.prompt).toContain('RESULTADOS REAIS DA BUSCA PÚBLICA NO YOUTUBE')
    expect(researchCalls[0]!.prompt).toContain('Hard Times')
    expect(researchCalls[1]!.prompt).toContain('Helvegen')
    expect(research.examples.map(e => e.channel)).not.toContain('Paramore')
    expect(research.examples.map(e => e.channel)).toEqual(expect.arrayContaining(['Wardruna', 'Heilung', 'Danheim', 'Viking Chants']))
  })
})
