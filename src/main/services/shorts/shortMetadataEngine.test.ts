import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShortsClip, ShortsEditorialContext, ShortsJob } from '../../../shared/shorts'
import {
  SHORT_TITLE_VALIDATION_CRITERIA,
  SHORTS_TITLE_STRATEGIES,
  detectGenericShortTitleReason,
  validateShortDescription,
  validateShortTitle,
  type ShortTitleStrategy,
} from '../../../shared/shortsMetadata'
import { buildShortPublicationDraft, buildYoutubeShortRelatedVideoPayload } from '../../../shared/shortsPublication'

const m = vi.hoisted(() => ({
  ai: vi.fn(),
  verify: vi.fn(),
  enrich: vi.fn(),
  providers: [] as Array<{ id: string; label: string; ready: boolean }>,
  memories: vi.fn(),
  settings: new Map<string, string>(),
  projects: [] as Array<Record<string, unknown>>,
  channels: [] as Array<Record<string, unknown>>,
  channelVideos: [] as Array<Record<string, unknown>>,
  shortsJobs: [] as ShortsJob[],
  evidenceByProject: new Map<string, Record<string, unknown>>(),
  castByChannel: new Map<string, Record<string, unknown>>(),
}))

vi.mock('../../db/database', () => ({
  getDb: () => ({
    prepare: (sql: string) => ({
      get: (key: string) => (m.settings.has(key) ? { value: m.settings.get(key) } : undefined),
      run: (key: string, value: string) => {
        if (sql.includes('app_settings')) m.settings.set(key, value)
      },
      all: () => [],
    }),
    persist: () => {},
  }),
  requestDatabasePersistSoon: () => true,
}))
vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: { list: () => m.projects, get: (id: string) => m.projects.find((p) => p.id === id) ?? null },
}))
vi.mock('../../repositories/channelRepository', () => ({
  channelRepository: {
    list: () => m.channels,
    get: (id: string) => m.channels.find((c) => c.id === id) ?? null,
    listRecentTitles: (channelId: string) =>
      m.channelVideos.filter((v) => v.channelId === channelId).map((v) => String(v.title)),
    listVideos: (filters?: { channelId?: string }) =>
      filters?.channelId ? m.channelVideos.filter((v) => v.channelId === filters.channelId) : m.channelVideos,
    getVideoByProjectId: (projectId: string) =>
      m.channelVideos.find((v) => v.projectId === projectId && v.publicationKind !== 'short') ?? null,
  },
}))
vi.mock('../../repositories/shortsRepository', () => ({
  shortsRepository: {
    list: (filters?: { projectId?: string }) =>
      filters?.projectId ? m.shortsJobs.filter((j) => j.projectId === filters.projectId) : m.shortsJobs,
  },
}))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { list: () => [] } }))
vi.mock('../liveDirector/LiveDirectorService', () => ({
  readArtistCastForChannel: (channelId: string | null | undefined) =>
    channelId ? m.castByChannel.get(channelId) ?? null : null,
}))
vi.mock('../production/releaseEvidence', () => ({
  readReleaseEvidence: (project: { id: string }) => ({
    evidence: m.evidenceByProject.get(project.id) ?? {
      lyrics: null,
      genres: [],
      styles: [],
      vocal: '',
      persona: '',
      instruments: [],
      clip: '',
      credits: [],
    },
    captionsLanguage: null,
  }),
}))
vi.mock('../neural/NeuralChatService', () => ({
  listNeuralChatProviders: () => m.providers,
}))
vi.mock('../production/releaseAi', () => ({
  runReleaseAi: m.ai,
  verifyYoutubeExamples: m.verify,
  neuralReleaseMemories: m.memories,
}))
vi.mock('../production/youtubeSignals', () => ({
  enrichYoutubeExamples: m.enrich,
}))
vi.mock('../logging/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}))

import { ShortMetadataService } from './ShortMetadataService'
import { generateShortsMetadataWithEngine } from './shortMetadataEngine'

const scoresOf = (val: number) => Object.fromEntries(SHORT_TITLE_VALIDATION_CRITERIA.map((c) => [c.id, val]))
const passingReviewFor = (strategies: ShortTitleStrategy[], bestStrategy: ShortTitleStrategy, bestReason: string) => ({
  titleReviews: strategies.map((strategy) => ({
    strategy,
    verdict: 'approve',
    checks: {
      couldAnyArtistUse: false,
      representsExcerpt: true,
      interestingToStrangers: true,
      matchesGenre: true,
      honestCuriosity: true,
      distinctFromOtherShorts: true,
    },
    scores: scoresOf(8.5),
    problems: [],
    why: 'Específico do trecho e fiel à identidade do artista.',
  })),
  bestStrategy,
  bestReason,
  descriptionReview: { approved: true, problems: [] },
})

const shortVideoRef = (id: string, title: string, channel: string, keywords: string[] = []) => ({
  title,
  channel,
  url: `https://www.youtube.com/shorts/${id.padEnd(11, 'x')}`,
  why: 'Gancho forte nos primeiros 3 segundos',
  keywords,
})

const deps = {
  codexService: {} as never,
  claudeService: { getStatus: () => ({ activeModality: 'claude_cli' }) } as never,
  antigravityService: {} as never,
  runtimeManager: {} as never,
}

const makeClip = (patch: Partial<ShortsClip> = {}): ShortsClip => ({
  id: 'clip-1',
  index: 1,
  start: 24,
  end: 48,
  score: 92,
  reason: 'Virada do coro no barco',
  hook: '',
  title: '',
  description: '',
  hashtags: [],
  accepted: true,
  exportedPath: null,
  focusStrategy: 'center',
  ...patch,
})

const makeJob = (patch: Partial<ShortsJob> = {}): ShortsJob =>
  ({
    id: 'job-1',
    projectId: 'proj-1',
    name: 'Finish the Song',
    sourcePath: 'D:\\Musicas\\Yrsa Hald\\Finish the Song\\video.mp4',
    sourceName: 'Finish the Song.mp4',
    profile: 'music',
    clips: [makeClip()],
    transcript: [],
    contentLanguage: 'en',
    ...patch,
  }) as unknown as ShortsJob

beforeEach(() => {
  m.settings.clear()
  m.projects = []
  m.channels = []
  m.channelVideos = []
  m.shortsJobs = []
  m.evidenceByProject.clear()
  m.castByChannel.clear()
  m.providers = [{ id: 'codex', label: 'Codex', ready: true }]
  m.memories.mockReset().mockResolvedValue({ block: 'Preferir ganchos diretos sem clickbait.', count: 1 })
  m.verify.mockReset().mockResolvedValue([])
  m.enrich.mockReset().mockImplementation(async (list: unknown) => list)
  m.ai.mockReset()
})

describe('Regressão multiartista — Motor de Títulos e Descrições para Shorts Musicais', () => {
  it('Yrsa Hald (“Finish the Song”, Nordic Folk): rejeita “Yrsa Hald shares a piece of Finish the Song”, pesquisa Shorts nórdicos, analisa o trecho e regenera 5 estratégias válidas', async () => {
    m.channels = [
      { id: 'ch-yrsa', name: 'Yrsa Hald', description: 'Nordic Folk & Viking Rowing Chants', channelType: 'music', language: 'en' },
    ]
    m.projects = [
      {
        id: 'proj-yrsa',
        name: 'Finish the Song',
        description: 'Viking rowing chant led by a 69-year-old matriarch',
        channelId: 'ch-yrsa',
        songLyrics:
          'Is it far? Row!\nYour palms are bleeding, hold the oar\nI crossed this water with a child on my back\nThen pull like you mean it, and finish the song',
        projectType: 'music',
      },
    ]
    m.channelVideos = [
      {
        id: 'vid-yrsa-full',
        channelId: 'ch-yrsa',
        projectId: 'proj-yrsa',
        title: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',
        description: '',
        status: 'agendando',
        scheduledDate: '2026-12-30',
        publicationKind: 'video',
      },
    ]
    m.settings.set(
      'production_center:v1:proj-yrsa',
      JSON.stringify({
        publication: {
          title: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',
          youtubeUrl: 'https://www.youtube.com/watch?v=yrsaFull123',
        },
      }),
    )
    m.evidenceByProject.set('proj-yrsa', {
      lyrics: {
        text: 'Is it far? Row!\nYour palms are bleeding, hold the oar\nI crossed this water with a child on my back\nThen pull like you mean it, and finish the song',
        origin: 'official',
        source: 'letra cadastrada no projeto',
      },
      genres: ['Nordic Folk', 'Viking Folk'],
      styles: [{ text: 'Nordic Viking rowing chant, tagelharpa, frame drums, raw contralto', source: 'Suno', registered: true }],
      vocal: 'Raw weathered 69-year-old female contralto',
      persona: 'Unflinching Nordic ship matriarch commanding tired rowers',
      instruments: ['Tagelharpa', 'Nordic Frame Drum'],
      clip: 'Wooden longship cutting cold dark fjord water under storm clouds while rowers pull in unison.',
      credits: [],
    })
    m.castByChannel.set('ch-yrsa', {
      stageName: 'Yrsa Hald',
      formationType: 'band',
      bandMembers: [
        { name: 'Sigrid', instrument: 'Tagelharpa' },
        { name: 'Eirik', instrument: 'Nordic Frame Drum' },
      ],
      musicalStyleNotes: 'Nordic Folk, Viking rowing chant',
    })

    // 1ª busca devolve indie rock incompatível + 2ª busca devolve Shorts nórdicos compatíveis
    const incompatibleShorts = [
      shortVideoRef('indie1', 'Paramore guitar riff', 'Paramore', ['indie rock']),
      shortVideoRef('indie2', 'Indie pop chorus', 'Alvvays', ['indie pop']),
    ]
    const nordicShorts = [
      shortVideoRef('norse1', 'When the Tagelharpa Drops on the Fjord', 'Wardruna', ['nordic folk']),
      shortVideoRef('norse2', 'Rowing Rhythm That Wakes Ancient Bones', 'Danheim', ['viking folk']),
      shortVideoRef('norse3', 'Raw Viking Chant Live Vocal Cut', 'Heilung', ['nordic folk']),
    ]
    m.verify.mockResolvedValueOnce(incompatibleShorts).mockResolvedValueOnce(nordicShorts)

    const yrsaGoodFive = [
      {
        strategy: 'emotional_hook' as const,
        title: '“Your Palms Are Bleeding — Hold the Oar” | Yrsa Hald',
        angle: 'Força crua na dor',
        reason: 'Abre na frase exata de resistência cantada neste trecho.',
      },
      {
        strategy: 'curiosity' as const,
        title: 'What a 69-Year-Old Captain Shouts When the Crew Wants to Quit',
        angle: 'Tensão da cena',
        reason: 'Desperta curiosidade imediata mesmo em quem não conhece Yrsa Hald.',
      },
      {
        strategy: 'musical_impact' as const,
        title: 'That Frame Drum Drop When the Whole Boat Pulls as One',
        angle: 'Impacto percussivo',
        reason: 'Destaca a virada de tambor nórdico e coro no pico musical deste corte.',
      },
      {
        strategy: 'narrative_personality' as const,
        title: 'I Crossed This Water With a Child on My Back — Keep Rowing',
        angle: 'Autoridade da matriarca',
        reason: 'Só a persona da comandante nórdica Yrsa Hald poderia assinar esta linha.',
      },
      {
        strategy: 'organic_discovery' as const,
        title: 'Raw Nordic Viking Rowing Chant for Tired Arms | Yrsa Hald',
        angle: 'Descoberta orgânica Viking Folk',
        reason: 'Conecta busca orgânica de Viking Folk à identidade vocal da artista.',
      },
    ]

    let generateCalls = 0
    m.ai.mockImplementation(async (_d: unknown, req: { name: string; prompt: string }) => {
      if (req.name === 'release-profile') {
        return {
          provider: 'Codex',
          data: {
            genre: 'Nordic Folk',
            subgenre: 'Viking Folk',
            genreConfidence: 'high',
            genreWhy: 'Tagelharpa e canto de remada nórdico',
            searchTerms: ['viking rowing chant', 'nordic folk female vocal'],
            comparableArtists: ['Wardruna', 'Danheim', 'Heilung'],
            incompatibleGenres: ['indie rock', 'indie pop'],
            audience: 'Ouvintes de música nórdica, folk pagão e trilhas vikings',
            market: 'English / International',
            persona: 'Matriarca nórdica de 69 anos no comando do barco',
            vocal: 'Contralto áspero e imperativo',
            mood: 'Determinação brutal e camaradagem sob tempestade',
            narrative: 'A comandante cobra os remadores exaustos até atravessarem o fiorde.',
            keyPhrases: ['Your palms are bleeding, hold the oar', 'I crossed this water with a child on my back'],
            imagery: ['palms', 'oar', 'water', 'child'],
            misreadings: ['compositora tentando terminar uma música no estúdio'],
            searchQueries: ['viking folk shorts', 'nordic rowing chant shorts'],
          },
        }
      }
      if (req.name === 'shorts-research') {
        return {
          provider: 'Codex',
          data: {
            examples: [
              { url: 'https://www.youtube.com/shorts/norse1xxxxx', genre: 'Nordic Folk', why: 'Abre no instrumento' },
              { url: 'https://www.youtube.com/shorts/norse2xxxxx', genre: 'Viking Folk', why: 'Ritmo de remada' },
              { url: 'https://www.youtube.com/shorts/norse3xxxxx', genre: 'Nordic Folk', why: 'Voz crua ao vivo' },
            ],
            patterns: ['Frase de comando nos primeiros 40 caracteres', 'Nomear a cena do barco ou instrumento nórdico'],
            avoid: ['Artist shares a piece of Song', 'Rótulos genéricos de lançamento'],
            descriptionPatterns: ['1 frase visceral sobre a cena + convite direto para o videoclipe completo'],
            descriptionAvoid: ['Resenha escolar em terceira pessoa'],
          },
        }
      }
      if (req.name === 'shorts-research-fit') {
        const isIndie = req.prompt.includes('Paramore')
        return {
          provider: 'Codex',
          data: {
            references: isIndie
              ? [
                  { number: 1, fit: 'incompatible', reason: 'Indie rock', thumbnail: '' },
                  { number: 2, fit: 'incompatible', reason: 'Indie pop', thumbnail: '' },
                ]
              : [1, 2, 3].map((number) => ({ number, fit: 'same', reason: 'Mesmo público nórdico', thumbnail: '' })),
          },
        }
      }
      if (req.name === 'shorts-excerpt-analysis') {
        return {
          provider: 'Codex',
          data: {
            exactLyrics: [
              'Your palms are bleeding, hold the oar',
              'I crossed this water with a child on my back',
            ],
            audioCharacteristics: 'Tambor de moldura pesado com tagelharpa crescente e ataque vocal áspero',
            visualScenes: 'Proa de barco viking cortando água escura sob neblina fria, remadores em sincronia',
            emotionalIntensity: 'Altíssima — tensão física transformada em desafio coletivo',
            characterActions: 'Yrsa fixa o olhar nos remadores exaustos, ergue o queixo e dita o ritmo da remada',
            initialHook: 'Corte seco na voz de comando sobre o primeiro golpe do tambor',
            musicalPeak: 'Entrada uníssona do coro sobre o tambor nórdico em +14s',
            genre: 'Nordic Folk',
            subgenre: 'Viking Folk',
            artistIdentity: 'Yrsa Hald — comandante nórdica de 69 anos com contralto áspero',
            targetAudience: 'Fãs de Nordic Folk, Wardruna, Heilung e cantos vikings de remada',
            fullVideoContext: 'Conecta com o videoclipe completo “Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem”',
            visualCta: 'Keep pulling · Watch the full video on the channel',
          },
        }
      }
      if (req.name === 'shorts-metadata-generate') {
        generateCalls += 1
        if (generateCalls === 1) {
          // 1ª tentativa simula exatamente o bug real reportado pelo usuário: títulos genéricos!
          return {
            provider: 'Codex',
            data: {
              titleOptions: [
                { strategy: 'emotional_hook', title: 'Yrsa Hald shares a piece of Finish the Song', angle: 'g', reason: 'g' },
                { strategy: 'curiosity', title: 'Listen to this excerpt of Finish the Song', angle: 'g', reason: 'g' },
                { strategy: 'musical_impact', title: 'Discover the new song Finish the Song', angle: 'g', reason: 'g' },
                { strategy: 'narrative_personality', title: 'A special moment with Yrsa Hald', angle: 'g', reason: 'g' },
                { strategy: 'organic_discovery', title: 'Yrsa Hald - Finish the Song', angle: 'g', reason: 'g' },
              ],
              recommendedStrategy: 'emotional_hook',
              recommendedReason: 'genérico',
              hook: 'Hold the oar',
              description: 'Yrsa Hald shares a piece of Finish the Song.',
              hashtags: ['#fyp', '#viral', '#Shorts'],
            },
          }
        }
        // 2ª tentativa (regeneração após bloqueio antigenericidade) entrega 5 opções realmente distintas e fortes
        return {
          provider: 'Codex',
          data: {
            titleOptions: yrsaGoodFive,
            recommendedStrategy: 'narrative_personality',
            recommendedReason: 'Une a voz da matriarca nórdica e a linha mais memorável deste trecho.',
            hook: 'Your palms are bleeding, hold the oar.',
            description:
              'Cold fjord water, bleeding palms on the oar, and a 69-year-old captain refusing to let the crew drop the stroke. Watch the full music video “Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem” on the channel.',
            hashtags: ['VikingFolk', 'NordicFolk', 'YrsaHald', 'Tagelharpa', 'Shorts'],
          },
        }
      }
      if (req.name === 'shorts-metadata-review') {
        return {
          provider: 'Codex',
          data: passingReviewFor(
            SHORTS_TITLE_STRATEGIES.map((s) => s.id),
            'narrative_personality',
            'Combina autoridade única da Yrsa Hald com a linha exata do recorte.',
          ),
        }
      }
      throw new Error(`Chamada inesperada: ${req.name}`)
    })

    const clip = makeClip({
      directionIdea: 'A comandante enfrenta o cansaço dos remadores no meio do fiorde',
      directionHook: 'HOLD THE OAR',
      visualCta: 'Keep pulling · Watch the full video on the channel',
    })
    const job = makeJob({
      projectId: 'proj-yrsa',
      clips: [clip],
      transcript: [
        { start: 24, end: 31, text: 'Your palms are bleeding, hold the oar' },
        { start: 31, end: 40, text: 'I crossed this water with a child on my back' },
      ],
    })
    const editorial: ShortsEditorialContext = {
      language: 'en',
      contentLanguage: 'en',
      languageName: 'English',
      languageSource: 'channel',
      languageConfidence: 0.95,
      projectId: 'proj-yrsa',
      channelId: 'ch-yrsa',
      channelName: 'Yrsa Hald',
      artistName: 'Yrsa Hald',
      songTitle: 'Finish the Song',
      sourceName: 'Finish the Song.mp4',
    }

    const service = new ShortMetadataService({ generateShortsCopies: vi.fn() } as never, deps)
    const [updated] = await service.generate({
      job,
      clips: [clip],
      fields: 'all',
      editorial,
      copyInputs: service.toCopyInputs({ clips: [clip], transcript: job.transcript, focus: clip }),
      focus: clip,
      requireAi: true,
    })

    // 1. Regenerou automaticamente depois que a 1ª rodada veio com "Yrsa Hald shares a piece of Finish the Song"
    expect(generateCalls).toBe(2)
    const retryPrompt = m.ai.mock.calls.filter((c) => c[1].name === 'shorts-metadata-generate')[1]![1].prompt as string
    expect(retryPrompt).toContain('Yrsa Hald shares a piece of Finish the Song')
    expect(retryPrompt).toContain('REPROVADOS NA VALIDAÇÃO ANTERIOR')

    // 2. Pesquisa especializada de Shorts rodou com webSearch e rejeitou indie rock
    const researchCalls = m.ai.mock.calls.filter((c) => c[1].name === 'shorts-research')
    expect(researchCalls.length).toBe(2)
    expect(researchCalls[0]![1].webSearch).toBe(true)

    // 3. Análise individual do Short incluiu letra exata, instrumento, CTA visual e título do videoclipe completo
    const analysisPrompt = m.ai.mock.calls.find((c) => c[1].name === 'shorts-excerpt-analysis')![1].prompt as string
    for (const expected of [
      'Your palms are bleeding, hold the oar',
      'Tagelharpa',
      'HOLD THE OAR',
      'Keep pulling · Watch the full video on the channel',
      'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',
    ]) {
      expect(analysisPrompt).toContain(expected)
    }

    // 4. Entregou todas as 5 estratégias válidas, recomendação e zero títulos genéricos
    expect(updated.copySource).toBe('ai')
    expect(updated.metadata?.titleOptions.map((o) => o.strategy)).toEqual([
      'emotional_hook',
      'curiosity',
      'musical_impact',
      'narrative_personality',
      'organic_discovery',
    ])
    for (const option of updated.metadata!.titleOptions) {
      expect(
        detectGenericShortTitleReason(option.title, { songName: 'Finish the Song', artistName: 'Yrsa Hald' }),
        option.title,
      ).toBeNull()
      expect(
        validateShortTitle(option.title, { songName: 'Finish the Song', artistName: 'Yrsa Hald' }),
        option.title,
      ).toEqual([])
    }
    expect(updated.title).toBe('I Crossed This Water With a Child on My Back — Keep Rowing')
    expect(updated.metadata?.recommendedStrategy).toBe('narrative_personality')
    expect(updated.metadata?.research?.exampleCount).toBe(3)

    // 5. Descrição curta, específica, com CTA para o videoclipe completo e hashtags limpas
    expect(
      validateShortDescription(updated.description, {
        title: updated.title,
        songName: 'Finish the Song',
        artistName: 'Yrsa Hald',
        fullVideoTitle: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',
      }),
    ).toEqual([])
    expect(updated.hashtags).not.toContain('fyp')
    expect(updated.hashtags).not.toContain('viral')

    // 6. Integração com lançamento e vídeo relacionado do YouTube pronta
    expect(updated.metadata?.relatedVideo).toMatchObject({
      projectId: 'proj-yrsa',
      channelVideoId: 'vid-yrsa-full',
      title: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',
      youtubeVideoId: 'yrsaFull123',
      youtubeRelatedReady: true,
    })
    const draft = buildShortPublicationDraft({
      job,
      clip: updated,
      channel: m.channels[0] as never,
      songTitle: 'Finish the Song',
      existing: null,
    })
    expect(buildYoutubeShortRelatedVideoPayload(draft)).toMatchObject({
      relatedVideoId: 'yrsaFull123',
      relatedVideoUrl: 'https://www.youtube.com/watch?v=yrsaFull123',
      ready: true,
    })
  })

  it.each([
    {
      artist: 'Daniel de Jesus',
      channelId: 'ch-daniel',
      projectId: 'proj-daniel',
      song: 'Seu Filho Vai Voltar',
      language: 'pt-BR',
      languageName: 'Brazilian Portuguese',
      genre: 'Sertanejo Gospel',
      subgenre: 'Louvor Sertanejo',
      formation: 'solo' as const,
      instruments: ['Violão aço', 'Sanfona'],
      lyrics: [
        'A cadeira à mesa continua no mesmo lugar',
        'Seu filho vai voltar pra casa antes do sol nascer',
      ],
      fullVideoTitle: 'A Cadeira à Mesa Ainda Espera | Daniel de Jesus – Seu Filho Vai Voltar',
      genericBadTitle: 'Um momento especial com Daniel de Jesus em Seu Filho Vai Voltar',
      five: [
        { strategy: 'emotional_hook' as const, title: 'A Cadeira à Mesa Que Nunca Foi Tirada do Lugar' },
        { strategy: 'curiosity' as const, title: 'Por Que Essa Mãe Ainda Arruma Um Prato a Mais Toda Noite?' },
        { strategy: 'musical_impact' as const, title: 'Quando a Sanfona Abre o Refrão e a Voz Embarga' },
        { strategy: 'narrative_personality' as const, title: '“Seu Filho Vai Voltar Antes do Sol Nascer” | Daniel de Jesus' },
        { strategy: 'organic_discovery' as const, title: 'Louvor Sertanejo de Oração Pelos Filhos | Daniel de Jesus' },
      ],
      recommended: 'emotional_hook' as const,
      description:
        'Para quem ainda guarda uma cadeira vazia à mesa em oração. Assista ao videoclipe completo “A Cadeira à Mesa Ainda Espera” aqui no canal.',
      hashtags: ['SertanejoGospel', 'DanielDeJesus', 'SeuFilhoVaiVoltar', 'Shorts'],
    },
    {
      artist: 'STONEHOUND',
      channelId: 'ch-stone',
      projectId: 'proj-stone',
      song: 'Gasoline & Rust',
      language: 'en',
      languageName: 'English',
      genre: 'Classic Rock',
      subgenre: 'Hard Southern Rock',
      formation: 'band' as const,
      instruments: ['Les Paul Electric Guitar', 'Ludwig Drum Kit', 'Precision Bass'],
      lyrics: [
        'Strike the match on a rusted hood at midnight',
        'We burn the highway till the cylinders scream',
      ],
      fullVideoTitle: 'Burn the Highway at Midnight | STONEHOUND – Gasoline & Rust',
      genericBadTitle: 'STONEHOUND presents a look at Gasoline & Rust',
      five: [
        { strategy: 'emotional_hook' as const, title: 'No Brakes Left When the Highway Catches Fire' },
        { strategy: 'curiosity' as const, title: 'What Happens When a Les Paul Riff Cuts Straight Through Midnight' },
        { strategy: 'musical_impact' as const, title: 'That Twin Guitar Break After the Snare Crack | STONEHOUND' },
        { strategy: 'narrative_personality' as const, title: 'Strike the Match on a Rusted Hood — STONEHOUND Live Attitude' },
        { strategy: 'organic_discovery' as const, title: 'Raw Classic Rock Guitar Riff for Late-Night Drives | STONEHOUND' },
      ],
      recommended: 'musical_impact' as const,
      description:
        'Cranked amps, snare crack, and twin guitars tearing open the midnight chorus. Watch the full music video “Burn the Highway at Midnight” on the channel.',
      hashtags: ['ClassicRock', 'STONEHOUND', 'GuitarRiff', 'Shorts'],
    },
    {
      artist: 'Maggie Holloway',
      channelId: 'ch-maggie',
      projectId: 'proj-maggie',
      song: 'Faithful God',
      language: 'en',
      languageName: 'English',
      genre: 'Classic Country',
      subgenre: 'Country Gospel',
      formation: 'solo' as const,
      instruments: ['Acoustic Dreadnought Guitar', 'Pedal Steel'],
      lyrics: [
        'Even when the porch light flickers in the storm',
        'You never let my trembling hands go',
      ],
      fullVideoTitle: 'When the Porch Light Flickers in the Storm | Maggie Holloway',
      genericBadTitle: 'Discover the new song Faithful God by Maggie Holloway',
      five: [
        { strategy: 'emotional_hook' as const, title: '“You Never Let My Trembling Hands Go”' },
        { strategy: 'curiosity' as const, title: 'Why This Quiet Porch-Light Verse Stops People Mid-Scroll' },
        { strategy: 'musical_impact' as const, title: 'When the Pedal Steel Swells Behind Maggie’s Chorus' },
        { strategy: 'narrative_personality' as const, title: 'Front-Porch Faith Through the Storm | Maggie Holloway' },
        { strategy: 'organic_discovery' as const, title: 'Classic Country Gospel for Hard Nights | Maggie Holloway' },
      ],
      recommended: 'emotional_hook' as const,
      description:
        'Acoustic guitar, pedal steel, and a steady promise when the storm rolls in. Watch the full music video “When the Porch Light Flickers in the Storm” on the channel.',
      hashtags: ['CountryGospel', 'MaggieHolloway', 'ClassicCountry', 'Shorts'],
    },
    {
      artist: 'Johann Falk',
      channelId: 'ch-johann',
      projectId: 'proj-johann',
      song: 'ZU VIEL VON ALLEM',
      language: 'de',
      languageName: 'German',
      genre: 'Deutschrock',
      subgenre: 'Arena Rock',
      formation: 'solo' as const,
      instruments: ['E-Gitarre', 'Schlagzeug'],
      lyrics: [
        'Zu viel von allem und doch fehlt mir dein Blick',
        'Die ganze Halle schreit bevor der Bass fällt',
      ],
      fullVideoTitle: 'Wenn die ganze Halle schweigt | Johann Falk – ZU VIEL VON ALLEM',
      genericBadTitle: 'Johann Falk teilt einen Ausschnitt aus ZU VIEL VON ALLEM',
      five: [
        { strategy: 'emotional_hook' as const, title: 'Zu viel von allem — und doch fehlt nur dein Blick' },
        { strategy: 'curiosity' as const, title: 'Was passiert eine Sekunde bevor die ganze Halle explodiert?' },
        { strategy: 'musical_impact' as const, title: 'Dieser Refrain-Drop reißt jede Arena mit | Johann Falk' },
        { strategy: 'narrative_personality' as const, title: 'Kein Filter, nur raue Stimme im Gegenlicht | Johann Falk' },
        { strategy: 'organic_discovery' as const, title: 'Deutscher Arena-Rock für volle Lautstärke | Johann Falk' },
      ],
      recommended: 'emotional_hook' as const,
      description:
        'Raue Stimme im Gegenlicht und dieser eine Satz, der hängen bleibt. Schau dir jetzt das komplette Musikvideo auf dem Kanal an.',
      hashtags: ['Deutschrock', 'JohannFalk', 'ArenaRock', 'Shorts'],
    },
  ])(
    'Regressão por artista cadastrado: $artist ($genre, $language) rejeita genérico e valida os 5 títulos produzidos',
    async (tc) => {
      m.channels = [
        { id: tc.channelId, name: tc.artist, description: `${tc.genre} / ${tc.subgenre}`, channelType: 'music', language: tc.language },
      ]
      m.projects = [
        {
          id: tc.projectId,
          name: tc.song,
          description: tc.subgenre,
          channelId: tc.channelId,
          songLyrics: tc.lyrics.join('\n'),
          projectType: 'music',
        },
      ]
      m.channelVideos = [
        {
          id: `vid-${tc.projectId}`,
          channelId: tc.channelId,
          projectId: tc.projectId,
          title: tc.fullVideoTitle,
          description: '',
          status: 'agendando',
          scheduledDate: '2026-12-30',
          publicationKind: 'video',
        },
      ]
      m.evidenceByProject.set(tc.projectId, {
        lyrics: { text: tc.lyrics.join('\n'), origin: 'official', source: 'letra cadastrada' },
        genres: [tc.genre, tc.subgenre],
        styles: [{ text: `${tc.genre} ${tc.subgenre}`, source: 'cadastro', registered: true }],
        vocal: 'Authentic lead vocal',
        persona: tc.artist,
        instruments: tc.instruments,
        clip: `Full clip of ${tc.song}`,
        credits: [],
      })
      m.castByChannel.set(tc.channelId, {
        stageName: tc.artist,
        formationType: tc.formation,
        musicalStyleNotes: `${tc.genre}, ${tc.subgenre}`,
      })
      m.verify.mockResolvedValue([
        shortVideoRef(`${tc.channelId}1`, `Ref 1 ${tc.genre}`, 'RefCh1', [tc.genre]),
        shortVideoRef(`${tc.channelId}2`, `Ref 2 ${tc.subgenre}`, 'RefCh2', [tc.subgenre]),
        shortVideoRef(`${tc.channelId}3`, `Ref 3 ${tc.genre}`, 'RefCh3', [tc.genre]),
      ])

      let round = 0
      m.ai.mockImplementation(async (_d: unknown, req: { name: string }) => {
        if (req.name === 'release-profile') {
          return {
            provider: 'Codex',
            data: {
              genre: tc.genre,
              subgenre: tc.subgenre,
              genreConfidence: 'high',
              genreWhy: 'cadastrado',
              searchTerms: [tc.genre.toLowerCase(), tc.subgenre.toLowerCase()],
              comparableArtists: ['RefCh1', 'RefCh2'],
              incompatibleGenres: ['k-pop'],
              audience: `Ouvintes de ${tc.genre}`,
              market: tc.languageName,
              persona: tc.artist,
              vocal: 'expressivo',
              mood: 'intenso',
              narrative: tc.lyrics[0]!,
              keyPhrases: tc.lyrics,
              imagery: [],
              misreadings: [],
              searchQueries: [`${tc.genre} shorts`],
            },
          }
        }
        if (req.name === 'shorts-research') {
          return {
            provider: 'Codex',
            data: {
              examples: [1, 2, 3].map((n) => ({
                url: `https://www.youtube.com/shorts/${`${tc.channelId}${n}`.padEnd(11, 'x')}`,
                genre: tc.genre,
                why: 'Gancho forte',
              })),
              patterns: ['Abrir no verso mais humano'],
              avoid: ['Fórmulas genéricas'],
              descriptionPatterns: ['CTA direto para o videoclipe completo'],
              descriptionAvoid: ['Repetição de palavras'],
            },
          }
        }
        if (req.name === 'shorts-research-fit') {
          return {
            provider: 'Codex',
            data: { references: [1, 2, 3].map((number) => ({ number, fit: 'same', reason: tc.genre, thumbnail: '' })) },
          }
        }
        if (req.name === 'shorts-excerpt-analysis') {
          return {
            provider: 'Codex',
            data: {
              exactLyrics: tc.lyrics,
              audioCharacteristics: tc.instruments.join(', '),
              visualScenes: `Performance de ${tc.artist}`,
              emotionalIntensity: 'Alta',
              characterActions: `${tc.artist} interpreta o verso com entrega real`,
              initialHook: tc.lyrics[0]!,
              musicalPeak: 'Entrada do refrão',
              genre: tc.genre,
              subgenre: tc.subgenre,
              artistIdentity: tc.artist,
              targetAudience: `Público de ${tc.genre}`,
              fullVideoContext: tc.fullVideoTitle,
              visualCta: '',
            },
          }
        }
        if (req.name === 'shorts-metadata-generate') {
          round += 1
          if (round === 1) {
            // Injeta uma opção genérica na 1ª rodada para provar que ela é rejeitada e regenerada!
            return {
              provider: 'Codex',
              data: {
                titleOptions: [
                  { strategy: 'emotional_hook', title: tc.genericBadTitle, angle: 'genérico', reason: 'genérico' },
                  ...tc.five.slice(1).map((o) => ({ ...o, angle: o.strategy, reason: 'trecho' })),
                ],
                recommendedStrategy: tc.recommended,
                recommendedReason: 'Forte',
                hook: tc.lyrics[0]!,
                description: tc.description,
                hashtags: tc.hashtags,
              },
            }
          }
          return {
            provider: 'Codex',
            data: {
              titleOptions: [{ ...tc.five[0]!, angle: 'emoção', reason: 'nasce da letra' }],
              recommendedStrategy: tc.recommended,
              recommendedReason: 'Melhor opção para este trecho',
              hook: tc.lyrics[0]!,
              description: tc.description,
              hashtags: tc.hashtags,
            },
          }
        }
        if (req.name === 'shorts-metadata-review') {
          return {
            provider: 'Codex',
            data: passingReviewFor(
              SHORTS_TITLE_STRATEGIES.map((s) => s.id),
              tc.recommended,
              'Mais forte para este recorte.',
            ),
          }
        }
        throw new Error(`Unexpected: ${req.name}`)
      })

      const clip = makeClip()
      const job = makeJob({
        projectId: tc.projectId,
        name: tc.song,
        clips: [clip],
        transcript: tc.lyrics.map((text, idx) => ({ start: 24 + idx * 6, end: 30 + idx * 6, text })),
        contentLanguage: tc.language,
      })
      const editorial: ShortsEditorialContext = {
        language: tc.language,
        contentLanguage: tc.language,
        languageName: tc.languageName,
        languageSource: 'channel',
        languageConfidence: 0.95,
        projectId: tc.projectId,
        channelId: tc.channelId,
        channelName: tc.artist,
        artistName: tc.artist,
        songTitle: tc.song,
        sourceName: `${tc.song}.mp4`,
      }

      const [result] = await generateShortsMetadataWithEngine({
        job,
        clips: [clip],
        fields: 'all',
        editorial,
        copyInputs: [{ index: 1, start: 24, end: 48, score: 90, reason: '', hook: '', transcript: job.transcript }],
        focus: clip,
        deps,
      })

      expect(round).toBe(2)
      expect(result.metadata?.titleOptions).toHaveLength(5)
      expect(result.metadata?.titleOptions.map((o) => o.title)).not.toContain(tc.genericBadTitle)
      for (const opt of result.metadata!.titleOptions) {
        expect(validateShortTitle(opt.title, { songName: tc.song, artistName: tc.artist }), opt.title).toEqual([])
      }
      expect(
        validateShortDescription(result.description, {
          title: result.title,
          songName: tc.song,
          artistName: tc.artist,
          fullVideoTitle: tc.fullVideoTitle,
        }),
      ).toEqual([])
      expect(result.metadata?.relatedVideo?.title).toBe(tc.fullVideoTitle)
    },
  )

  it('garante diferenciação entre múltiplos Shorts da mesma música e funciona também apenas com Antigravity conectado (sem webSearch)', async () => {
    m.providers = [{ id: 'antigravity', label: 'Antigravity', ready: true }]
    m.channels = [{ id: 'ch-maggie', name: 'Maggie Holloway', description: 'Classic Country', channelType: 'music', language: 'en' }]
    m.projects = [
      {
        id: 'proj-maggie',
        name: 'Faithful God',
        description: 'Country gospel',
        channelId: 'ch-maggie',
        songLyrics: 'Even in the quiet valley\nYou answer every whispered prayer\nYour mercy lifts the heavy morning',
        projectType: 'music',
      },
    ]
    m.evidenceByProject.set('proj-maggie', {
      lyrics: { text: 'Even in the quiet valley\nYou answer every whispered prayer\nYour mercy lifts the heavy morning', origin: 'official', source: 'letra' },
      genres: ['Classic Country', 'Country Gospel'],
      styles: [],
      vocal: 'Warm country alto',
      persona: 'Maggie Holloway',
      instruments: ['Acoustic Guitar'],
      clip: 'Sunrise on a wooden porch',
      credits: [],
    })

    const clip1 = makeClip({ id: 'c1', index: 1, start: 10, end: 32 })
    const clip2 = makeClip({ id: 'c2', index: 2, start: 60, end: 85 })
    const job = makeJob({
      projectId: 'proj-maggie',
      name: 'Faithful God',
      clips: [clip1, clip2],
      transcript: [
        { start: 12, end: 24, text: 'Even in the quiet valley you answer every whispered prayer' },
        { start: 62, end: 78, text: 'Your mercy lifts the heavy morning when the dark gives way' },
      ],
    })

    const genPrompts: string[] = []
    m.ai.mockImplementation(async (_d: unknown, req: { name: string; prompt: string }) => {
      if (req.name === 'release-profile') {
        return {
          provider: 'Antigravity',
          data: {
            genre: 'Classic Country',
            subgenre: 'Country Gospel',
            genreConfidence: 'high',
            genreWhy: 'cadastrado',
            searchTerms: ['country gospel'],
            comparableArtists: ['Dolly Parton'],
            incompatibleGenres: ['trap'],
            audience: 'Country listeners',
            market: 'en',
            persona: 'Maggie Holloway',
            vocal: 'Warm alto',
            mood: 'Hopeful',
            narrative: 'Prayer in the valley to morning mercy',
            keyPhrases: ['every whispered prayer', 'heavy morning'],
            imagery: ['valley', 'morning'],
            misreadings: [],
            searchQueries: ['country gospel shorts'],
          },
        }
      }
      if (req.name === 'shorts-excerpt-analysis') {
        const isFirst = req.prompt.includes('SHORT #1')
        return {
          provider: 'Antigravity',
          data: {
            exactLyrics: [isFirst ? 'Even in the quiet valley you answer every whispered prayer' : 'Your mercy lifts the heavy morning when the dark gives way'],
            audioCharacteristics: isFirst ? 'Soft acoustic picking' : 'Full chorus lift with harmonies',
            visualScenes: isFirst ? 'Quiet dusk on the porch' : 'Golden sunrise breaking across the hills',
            emotionalIntensity: isFirst ? 'Intimate whisper' : 'Soaring relief',
            characterActions: isFirst ? 'Eyes closed over the guitar' : 'Smiling into the morning light',
            initialHook: isFirst ? 'Whispered opening line' : 'Chorus vocal swell',
            musicalPeak: isFirst ? 'Gentle bridge turn' : 'Final soaring note',
            genre: 'Classic Country',
            subgenre: 'Country Gospel',
            artistIdentity: 'Maggie Holloway',
            targetAudience: 'Country Gospel listeners',
            fullVideoContext: 'Faithful God full music video',
            visualCta: '',
          },
        }
      }
      if (req.name === 'shorts-metadata-generate') {
        genPrompts.push(req.prompt)
        const isFirst = req.prompt.includes('SHORT #1')
        return {
          provider: 'Antigravity',
          data: isFirst
            ? {
                titleOptions: [
                  { strategy: 'emotional_hook', title: 'He Hears Every Whispered Prayer in the Valley', angle: 'a', reason: 'r' },
                  { strategy: 'curiosity', title: 'Why This Quiet Acoustic Line Hits Harder Than a Shout', angle: 'a', reason: 'r' },
                  { strategy: 'musical_impact', title: 'Just Voice and Acoustic Strings in the Stillness', angle: 'a', reason: 'r' },
                  { strategy: 'narrative_personality', title: 'Midnight Porch Prayer With Maggie Holloway', angle: 'a', reason: 'r' },
                  { strategy: 'organic_discovery', title: 'Quiet Country Gospel Verse for Heavy Nights', angle: 'a', reason: 'r' },
                ],
                recommendedStrategy: 'emotional_hook',
                recommendedReason: 'Fiel ao verso sussurrado.',
                hook: 'Every whispered prayer',
                description: 'A quiet acoustic moment from the valley verse. Watch the full music video of Faithful God on the channel.',
                hashtags: ['CountryGospel', 'MaggieHolloway', 'Shorts'],
              }
            : {
                titleOptions: [
                  { strategy: 'emotional_hook', title: 'When Mercy Finally Breaks Through a Heavy Morning', angle: 'a', reason: 'r' },
                  { strategy: 'curiosity', title: 'The Exact Second the Dark Gives Way to Sunrise', angle: 'a', reason: 'r' },
                  { strategy: 'musical_impact', title: 'That Soaring Chorus Lift Over Golden Morning Light', angle: 'a', reason: 'r' },
                  { strategy: 'narrative_personality', title: 'Maggie Holloway Sings the Dawn Back In', angle: 'a', reason: 'r' },
                  { strategy: 'organic_discovery', title: 'Uplifting Country Gospel Chorus for New Mornings', angle: 'a', reason: 'r' },
                ],
                recommendedStrategy: 'musical_impact',
                recommendedReason: 'Destaca o clímax luminoso deste segundo corte.',
                hook: 'Your mercy lifts the heavy morning',
                description: 'When the harmonies lift and sunrise hits the porch. Watch the full music video of Faithful God on the channel.',
                hashtags: ['CountryGospel', 'MaggieHolloway', 'Shorts'],
              },
        }
      }
      if (req.name === 'shorts-metadata-review') {
        const isFirst = req.prompt.includes('SHORT #1')
        return {
          provider: 'Antigravity',
          data: passingReviewFor(
            SHORTS_TITLE_STRATEGIES.map((s) => s.id),
            isFirst ? 'emotional_hook' : 'musical_impact',
            'Vence neste trecho.',
          ),
        }
      }
      throw new Error(`Unexpected call: ${req.name}`)
    })

    const result = await generateShortsMetadataWithEngine({
      job,
      clips: [clip1, clip2],
      fields: 'all',
      editorial: {
        language: 'en',
        contentLanguage: 'en',
        languageName: 'English',
        languageSource: 'channel',
        languageConfidence: 0.9,
        projectId: 'proj-maggie',
        channelId: 'ch-maggie',
        artistName: 'Maggie Holloway',
        songTitle: 'Faithful God',
        sourceName: 'Faithful God.mp4',
      },
      copyInputs: [
        { index: 1, start: 10, end: 32, score: 88, reason: '', hook: '', transcript: [job.transcript[0]!] },
        { index: 2, start: 60, end: 85, score: 94, reason: '', hook: '', transcript: [job.transcript[1]!] },
      ],
      deps,
    })

    expect(result).toHaveLength(2)
    expect(result[0]!.title).toBe('He Hears Every Whispered Prayer in the Valley')
    expect(result[1]!.title).toBe('That Soaring Chorus Lift Over Golden Morning Light')
    expect(result[0]!.title).not.toBe(result[1]!.title)
    // Short #2 recebeu explicitamente o título do Short #1 para não repetir!
    expect(genPrompts[1]).toContain('He Hears Every Whispered Prayer in the Valley')
    // Sem Codex/Claude CLI, avisou honestamente a limitação da pesquisa web sem falhar
    expect(result[0]!.metadata?.limitations?.join(' ')).toMatch(/Codex ou Claude/i)
  })
})
