import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import {
  SHORT_TITLE_VALIDATION_CRITERIA,
  SHORTS_TITLE_STRATEGIES,
  detectGenericShortTitleReason,
  validateShortDescription,
  validateShortTitle,
} from '../../../shared/shortsMetadata'

const m = vi.hoisted(() => ({
  db: null as unknown as AppDatabase,
  ai: vi.fn(),
  verify: vi.fn(),
  enrich: vi.fn(),
  root: '',
}))

vi.mock('../../db/database', async (orig) => ({
  ...(await orig<object>()),
  getDb: () => m.db,
  requestDatabasePersistSoon: () => true,
}))
vi.mock('../../paths', () => ({ getUserDataPath: () => m.root }))
vi.mock('../neural/NeuralChatService', () => ({
  listNeuralChatProviders: () => [{ id: 'codex', label: 'Codex', ready: true }],
}))
vi.mock('../production/releaseAi', () => ({
  runReleaseAi: m.ai,
  verifyYoutubeExamples: m.verify,
  neuralReleaseMemories: async () => ({ block: '', count: 0 }),
}))
vi.mock('../production/youtubeSignals', () => ({
  enrichYoutubeExamples: m.enrich,
}))
vi.mock('../logging/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}))

import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { shortsRepository } from '../../repositories/shortsRepository'
import { forgetReleaseEvidence } from '../production/releaseEvidence'
import { regenerateShortsClipCopy } from './ShortsPipeline'
import { getShortsPublicationDraft } from './shortPublicationService'

const now = '2026-12-29T12:00:00.000Z'
const scores = Object.fromEntries(SHORT_TITLE_VALIDATION_CRITERIA.map((c) => [c.id, 8.5]))
const approveReview = (bestStrategy: string, bestReason: string) => ({
  titleReviews: SHORTS_TITLE_STRATEGIES.map((s) => ({
    strategy: s.id,
    verdict: 'approve',
    checks: {
      couldAnyArtistUse: false,
      representsExcerpt: true,
      interestingToStrangers: true,
      matchesGenre: true,
      honestCuriosity: true,
      distinctFromOtherShorts: true,
    },
    scores,
    problems: [],
    why: 'Aprovado nos 6 critérios.',
  })),
  bestStrategy,
  bestReason,
  descriptionReview: { approved: true, problems: [] },
})

beforeAll(async () => {
  m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-shorts-db-'))
  m.db = await createIsolatedTestDb()
})

afterAll(() => {
  fs.rmSync(m.root, { recursive: true, force: true })
})

beforeEach(() => {
  forgetReleaseEvidence()
  for (const table of ['shorts_jobs', 'channel_videos', 'artist_profiles', 'projects', 'channels', 'app_settings']) {
    m.db.prepare(`DELETE FROM ${table}`).run()
  }
  m.ai.mockReset()
  m.verify.mockReset()
  m.enrich.mockReset().mockImplementation(async (list: unknown) => list)
})

describe('Integração SQLite real — múltiplos artistas cadastrados e diferenciação entre Shorts da mesma música', () => {
  it('lê artist_profiles, projeto, lançamento e Shorts irmãos no SQLite para Yrsa Hald e Daniel de Jesus sem vazamento entre artistas', async () => {
    const yrsaFile1 = path.join(m.root, 'yrsa-short-1.mp4')
    const yrsaFile2 = path.join(m.root, 'yrsa-short-2.mp4')
    const danielFile = path.join(m.root, 'daniel-short-1.mp4')
    fs.writeFileSync(yrsaFile1, 'mp4')
    fs.writeFileSync(yrsaFile2, 'mp4')
    fs.writeFileSync(danielFile, 'mp4')

    const chYrsa = channelRepository.create({
      name: 'Yrsa Hald',
      description: 'Nordic Viking Folk & Rowing Chants',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: 'https://www.youtube.com/@YrsaHald',
      language: 'en',
      color: '#ff5a36',
      channelType: 'music',
      active: true,
      folderPath: null,
    })
    const chDaniel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Sertanejo Gospel e louvor autoral',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: 'https://www.youtube.com/@DanielDeJesus',
      language: 'pt-BR',
      color: '#62dca0',
      channelType: 'music',
      active: true,
      folderPath: null,
    })

    m.db
      .prepare(
        `INSERT INTO artist_profiles (id, channel_id, stage_name, band_members_json, identity_payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'ap-yrsa',
        chYrsa.id,
        'Yrsa Hald',
        JSON.stringify([{ name: 'Sigrid', instrument: 'Tagelharpa' }]),
        JSON.stringify({
          formationType: 'band',
          musicalIdentity: {
            genres: ['Nordic Folk', 'Viking Folk'],
            vocalProfile: 'Weathered 69-year-old female contralto',
            artisticPersona: 'Nordic ship matriarch commanding tired rowers',
          },
        }),
        now,
        now,
      )
    m.db
      .prepare(
        `INSERT INTO artist_profiles (id, channel_id, stage_name, band_members_json, identity_payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'ap-daniel',
        chDaniel.id,
        'Daniel de Jesus',
        JSON.stringify([]),
        JSON.stringify({
          formationType: 'solo',
          musicalIdentity: {
            genres: ['Sertanejo Gospel'],
            vocalProfile: 'Voz quente e emotiva',
            artisticPersona: 'Cantor de oração e esperança familiar',
          },
        }),
        now,
        now,
      )

    const projYrsa = projectRepository.create({
      name: 'Finish the Song',
      description: 'Rowing chant across cold dark waters',
      projectType: 'music',
      channelId: chYrsa.id,
      workspace: 'music',
    })
    projectRepository.update(projYrsa.id, {
      songLyrics:
        'Is it far? Row!\nYour palms are bleeding, hold the oar\nI crossed this water with a child on my back\nThen pull like you mean it, and finish the song',
    })

    const projDaniel = projectRepository.create({
      name: 'Seu Filho Vai Voltar',
      description: 'Oração de uma mãe esperando o filho',
      projectType: 'music',
      channelId: chDaniel.id,
      workspace: 'music',
    })
    projectRepository.update(projDaniel.id, {
      songLyrics: 'A cadeira à mesa continua no mesmo lugar\nSeu filho vai voltar pra casa antes do sol nascer',
    })

    // Vídeo completo no calendário + YouTube URL em production_center para Yrsa
    channelRepository.createVideo({
      channelId: chYrsa.id,
      title: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',
      description: 'Full music video',
      scheduledDate: '2026-12-30',
      status: 'agendando',
      publicationKind: 'video',
      projectId: projYrsa.id,
    })
    m.db
      .prepare('INSERT OR REPLACE INTO app_settings(key, value) VALUES (?, ?)')
      .run(
        'production_center:v1:' + projYrsa.id,
        JSON.stringify({
          publication: {
            title: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',
            youtubeUrl: 'https://www.youtube.com/watch?v=yrsaClip999',
          },
        }),
      )

    // Short #1 (já gerado, como um job separado vindo do Editor) e Short #2 (novo job separado do Editor para a MESMA música)
    const jobYrsa1 = shortsRepository.create({
      name: 'Finish the Song · Short 1',
      sourcePath: yrsaFile1,
      sourceName: 'yrsa-short-1.mp4',
      projectId: projYrsa.id,
      status: 'ready',
      transcript: [{ start: 0, end: 18, text: 'Your palms are bleeding, hold the oar' }],
      transcriptLanguage: 'en',
      clips: [
        {
          id: 'yrsa-c1',
          index: 1,
          start: 0,
          end: 20,
          score: 90,
          reason: '',
          hook: '',
          title: 'Your Palms Are Bleeding — Hold the Oar | Yrsa Hald',
          description: 'Rowing chant excerpt. Watch the full music video on the channel.',
          hashtags: ['VikingFolk', 'YrsaHald', 'Shorts'],
          accepted: true,
          exportedPath: yrsaFile1,
          copySource: 'ai',
          publicationChannelId: chYrsa.id,
          publicationSongTitle: 'Finish the Song',
          focusStrategy: 'center',
        },
      ],
    })
    expect(jobYrsa1.id).toBeTruthy()

    const jobYrsa2 = shortsRepository.create({
      name: 'Finish the Song · Short 2',
      sourcePath: yrsaFile2,
      sourceName: 'yrsa-short-2.mp4',
      projectId: projYrsa.id,
      status: 'ready',
      transcript: [{ start: 0, end: 19, text: 'I crossed this water with a child on my back, pull like you mean it' }],
      transcriptLanguage: 'en',
      clips: [
        {
          id: 'yrsa-c2',
          index: 1,
          start: 0,
          end: 21,
          score: 92,
          reason: '',
          hook: '',
          title: 'Yrsa Hald shares a piece of Finish the Song',
          description: '',
          hashtags: [],
          accepted: true,
          exportedPath: yrsaFile2,
          copySource: 'fallback',
          publicationChannelId: chYrsa.id,
          publicationSongTitle: 'Finish the Song',
          directionHook: 'PULL LIKE YOU MEAN IT',
          visualCta: 'Keep pulling · Watch the full video on the channel',
          focusStrategy: 'center',
        },
      ],
    })

    const jobDaniel = shortsRepository.create({
      name: 'Seu Filho Vai Voltar · Short 1',
      sourcePath: danielFile,
      sourceName: 'daniel-short-1.mp4',
      projectId: projDaniel.id,
      status: 'ready',
      transcript: [{ start: 0, end: 22, text: 'A cadeira à mesa continua no mesmo lugar' }],
      transcriptLanguage: 'pt-BR',
      clips: [
        {
          id: 'dan-c1',
          index: 1,
          start: 0,
          end: 24,
          score: 91,
          reason: '',
          hook: '',
          title: '',
          description: '',
          hashtags: [],
          accepted: true,
          exportedPath: danielFile,
          publicationChannelId: chDaniel.id,
          publicationSongTitle: 'Seu Filho Vai Voltar',
          focusStrategy: 'center',
        },
      ],
    })

    m.verify.mockImplementation(async (candidates: Array<{ id: string }>) =>
      candidates.slice(0, 3).map((c, idx) => ({
        title: `Verified Short ${idx + 1}`,
        channel: idx === 0 ? 'Wardruna' : idx === 1 ? 'Danheim' : 'Fernandinho',
        url: `https://www.youtube.com/shorts/${c.id}`,
        why: 'Referência real',
      })),
    )

    const genPrompts: string[] = []
    m.ai.mockImplementation(async (_d: unknown, req: { name: string; prompt: string }) => {
      const isDaniel = req.prompt.includes('Daniel de Jesus')
      if (req.name === 'release-profile') {
        return {
          provider: 'Codex',
          data: isDaniel
            ? {
                genre: 'Sertanejo Gospel',
                subgenre: 'Louvor Sertanejo',
                genreConfidence: 'high',
                genreWhy: 'cadastrado',
                searchTerms: ['sertanejo gospel', 'louvor familiar'],
                comparableArtists: ['Fernandinho'],
                incompatibleGenres: ['nordic folk'],
                audience: 'Famílias cristãs',
                market: 'pt-BR',
                persona: 'Cantor de oração',
                vocal: 'Voz quente',
                mood: 'Esperança',
                narrative: 'A cadeira vazia à mesa espera a volta do filho.',
                keyPhrases: ['A cadeira à mesa continua no mesmo lugar'],
                imagery: ['cadeira', 'mesa'],
                misreadings: [],
                searchQueries: ['sertanejo gospel shorts'],
              }
            : {
                genre: 'Nordic Folk',
                subgenre: 'Viking Folk',
                genreConfidence: 'high',
                genreWhy: 'cadastrado',
                searchTerms: ['viking folk', 'nordic chant'],
                comparableArtists: ['Wardruna', 'Danheim'],
                incompatibleGenres: ['sertanejo gospel'],
                audience: 'Ouvintes de Nordic Folk',
                market: 'en',
                persona: 'Nordic ship matriarch',
                vocal: 'Weathered contralto',
                mood: 'Fierce resolve',
                narrative: 'Matriarch commands tired rowers.',
                keyPhrases: ['I crossed this water with a child on my back'],
                imagery: ['water', 'child', 'oar'],
                misreadings: [],
                searchQueries: ['viking folk shorts'],
              },
        }
      }
      if (req.name === 'shorts-research') {
        return {
          provider: 'Codex',
          data: {
            examples: [1, 2, 3].map((n) => ({
              url: `https://www.youtube.com/shorts/${(isDaniel ? 'dan' : 'nrs')}${String(n).padStart(8, '0')}`,
              genre: isDaniel ? 'Sertanejo Gospel' : 'Nordic Folk',
              why: 'Padrão real',
            })),
            patterns: ['Gancho direto na frase mais forte'],
            avoid: ['Fórmulas genéricas'],
            descriptionPatterns: ['Curta com CTA para o videoclipe completo'],
            descriptionAvoid: ['Clichê'],
          },
        }
      }
      if (req.name === 'shorts-research-fit') {
        return {
          provider: 'Codex',
          data: { references: [1, 2, 3].map((number) => ({ number, fit: 'same', reason: 'compatível', thumbnail: '' })) },
        }
      }
      if (req.name === 'shorts-excerpt-analysis') {
        return {
          provider: 'Codex',
          data: isDaniel
            ? {
                exactLyrics: ['A cadeira à mesa continua no mesmo lugar'],
                audioCharacteristics: 'Violão acústico e voz emocionada',
                visualScenes: 'Mesa posta aguardando o filho',
                emotionalIntensity: 'Forte ternura e esperança',
                characterActions: 'Daniel canta olhando para a cadeira vazia',
                initialHook: 'Frase sobre a cadeira vazia',
                musicalPeak: 'Subida vocal no refrão',
                genre: 'Sertanejo Gospel',
                subgenre: 'Louvor Sertanejo',
                artistIdentity: 'Daniel de Jesus',
                targetAudience: 'Público gospel brasileiro',
                fullVideoContext: 'Seu Filho Vai Voltar — videoclipe completo',
                visualCta: '',
              }
            : {
                exactLyrics: ['I crossed this water with a child on my back, pull like you mean it'],
                audioCharacteristics: 'Tagelharpa e tambor nórdico em crescendo',
                visualScenes: 'Yrsa na proa do barco em águas escuras',
                emotionalIntensity: 'Determinação brutal',
                characterActions: 'Yrsa encara os remadores exaustos',
                initialHook: 'Olhar firme e ordem de comando',
                musicalPeak: 'Coro uníssono no refrão',
                genre: 'Nordic Folk',
                subgenre: 'Viking Folk',
                artistIdentity: 'Yrsa Hald — matriarca nórdica',
                targetAudience: 'Fãs de Nordic Folk',
                fullVideoContext: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',
                visualCta: 'Keep pulling · Watch the full video on the channel',
              },
        }
      }
      if (req.name === 'shorts-metadata-generate') {
        genPrompts.push(req.prompt)
        return {
          provider: 'Codex',
          data: isDaniel
            ? {
                titleOptions: [
                  { strategy: 'emotional_hook', title: 'A Cadeira à Mesa Que Nunca Foi Guardada', angle: 'emoção', reason: 'verso' },
                  { strategy: 'curiosity', title: 'Por Que Essa Família Nunca Tira Um Prato da Mesa?', angle: 'curiosidade', reason: 'cena' },
                  { strategy: 'musical_impact', title: 'Quando a Voz Embarga Bem Antes do Refrão', angle: 'música', reason: 'dinâmica' },
                  { strategy: 'narrative_personality', title: 'Oração de Mãe em Forma de Canção | Daniel de Jesus', angle: 'identidade', reason: 'persona' },
                  { strategy: 'organic_discovery', title: 'Sertanejo Gospel Para Quem Ora Pela Família | Daniel de Jesus', angle: 'descoberta', reason: 'gênero' },
                ],
                recommendedStrategy: 'emotional_hook',
                recommendedReason: 'Vai direto ao símbolo mais forte do trecho.',
                hook: 'A cadeira à mesa continua no mesmo lugar.',
                description:
                  'Quem espera em oração sabe o peso de uma cadeira vazia à mesa. Assista ao videoclipe completo de “Seu Filho Vai Voltar” no canal.',
                hashtags: ['SertanejoGospel', 'DanielDeJesus', 'SeuFilhoVaiVoltar', 'Shorts'],
              }
            : {
                titleOptions: [
                  { strategy: 'emotional_hook', title: 'I Crossed This Water With a Child on My Back', angle: 'força', reason: 'verso' },
                  { strategy: 'curiosity', title: 'Why Nobody on This Longship Dares Drop Their Oar', angle: 'curiosidade', reason: 'tensão' },
                  { strategy: 'musical_impact', title: 'When the Tagelharpa Roars Over the Rowing Chant', angle: 'música', reason: 'pico' },
                  { strategy: 'narrative_personality', title: 'Pull Like You Mean It — A 69-Year-Old Captain’s Command', angle: 'persona', reason: 'identidade' },
                  { strategy: 'organic_discovery', title: 'Authentic Viking Rowing Folk Chant | Yrsa Hald', angle: 'descoberta', reason: 'gênero' },
                ],
                recommendedStrategy: 'narrative_personality',
                recommendedReason: 'Traz a voz de comando de Yrsa sem repetir o Short #1.',
                hook: 'Pull like you mean it.',
                description:
                  'One brutal reminder from the bow when the crew starts breaking. Watch the full music video “Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem” on the channel.',
                hashtags: ['VikingFolk', 'NordicFolk', 'YrsaHald', 'Shorts'],
              },
        }
      }
      if (req.name === 'shorts-metadata-review') {
        return {
          provider: 'Codex',
          data: approveReview(
            isDaniel ? 'emotional_hook' : 'narrative_personality',
            'A opção mais específica do trecho.',
          ),
        }
      }
      throw new Error(`Unexpected: ${req.name}`)
    })

    const aiDeps = {
      codexService: {} as never,
      claudeService: { getStatus: () => ({ activeModality: 'claude_cli' }) } as never,
      antigravityService: {} as never,
      runtimeManager: {} as never,
    }

    const updatedYrsa2 = await regenerateShortsClipCopy({
      jobId: jobYrsa2.id,
      clipId: 'yrsa-c2',
      fields: 'all',
      channelId: chYrsa.id,
      antigravity: {} as never,
      aiDeps,
      getWindow: () => null,
    })

    const updatedDaniel = await regenerateShortsClipCopy({
      jobId: jobDaniel.id,
      clipId: 'dan-c1',
      fields: 'all',
      channelId: chDaniel.id,
      antigravity: {} as never,
      aiDeps,
      getWindow: () => null,
    })

    // 1. Short #2 de Yrsa recebeu automaticamente o título do Short #1 (de OUTRO job SQLite do mesmo projeto!)
    expect(genPrompts[0]).toContain('Your Palms Are Bleeding — Hold the Oar | Yrsa Hald')
    expect(genPrompts[0]).toContain('Tagelharpa')
    expect(genPrompts[0]).not.toContain('Daniel de Jesus')

    // 2. Short de Daniel não recebeu dados de Yrsa e recebeu o idioma/gênero certos
    expect(genPrompts[1]).toContain('Sertanejo Gospel')
    expect(genPrompts[1]).not.toContain('Yrsa Hald')
    expect(genPrompts[1]).not.toContain('Tagelharpa')

    // 3. Os títulos produzidos passam em todas as validações e diferem dos Shorts irmãos
    const yrsaClip2 = updatedYrsa2.clips[0]!
    expect(yrsaClip2.title).toBe('Pull Like You Mean It — A 69-Year-Old Captain’s Command')
    expect(yrsaClip2.metadata?.titleOptions).toHaveLength(5)
    expect(
      validateShortTitle(yrsaClip2.title, {
        songName: 'Finish the Song',
        artistName: 'Yrsa Hald',
        siblingTitles: ['Your Palms Are Bleeding — Hold the Oar | Yrsa Hald'],
      }),
    ).toEqual([])
    expect(detectGenericShortTitleReason(yrsaClip2.title, { songName: 'Finish the Song', artistName: 'Yrsa Hald' })).toBeNull()

    const danClip = updatedDaniel.clips[0]!
    expect(danClip.title).toBe('A Cadeira à Mesa Que Nunca Foi Guardada')
    expect(danClip.metadata?.titleOptions).toHaveLength(5)
    expect(
      validateShortDescription(danClip.description, {
        title: danClip.title,
        songName: 'Seu Filho Vai Voltar',
        artistName: 'Daniel de Jesus',
      }),
    ).toEqual([])

    // 4. Rascunho de publicação já expõe as 5 opções + vídeo relacionado pronto para o YouTube
    const yrsaDraft = getShortsPublicationDraft(jobYrsa2.id, 'yrsa-c2')
    expect(yrsaDraft.titleOptions).toHaveLength(5)
    expect(yrsaDraft.relatedVideo).toMatchObject({
      title: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',
      youtubeVideoId: 'yrsaClip999',
      youtubeRelatedReady: true,
    })
  })
})
