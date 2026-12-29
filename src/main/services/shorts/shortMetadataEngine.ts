import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { logger } from '../logging/logger'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import type { AtlasAiProviderId } from '../../../shared/ai/providers'
import { listAtlasAiProviders, providerSupportsNativeWebSearch } from '../production/atlasAiCatalog'
import { neuralReleaseMemories, runReleaseAi, verifyYoutubeExamples } from '../production/releaseAi'
import { readReleaseEvidence } from '../production/releaseEvidence'
import { buildProfile, MIN_REFERENCES } from '../production/releaseStrategist'
import { contactSheet } from '../production/thumbnailFrames'
import { enrichYoutubeExamples } from '../production/youtubeSignals'
import { formatYoutubeSearchCandidatesForPrompt, searchYoutubePublic } from '../production/youtubePublicSearch'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import { AudioAnalysisService } from './AudioAnalysisService'
import { SceneAnalysisService, type ExtractedKeyframe } from './SceneAnalysisService'
import type { ShortsCopyClipInput } from '../../../shared/antigravity/shortsCopy'
import type {
  ShortExcerptAnalysis,
  ShortMetadataPackage,
  ShortRelatedVideoLink,
  ShortTitleOption,
  ShortTitleStrategy,
  ShortsClip,
  ShortsCopyFields,
  ShortsEditorialContext,
  ShortsJob,
  ShortsResearchCache,
} from '../../../shared/shorts'
import { cuesForClip } from '../../../shared/shortsExport'
import { contentLanguagePromptBlock } from '../../../shared/shortsLanguage'
import {
  SHORTS_RESEARCH_SCHEMA,
  SHORTS_TITLE_STRATEGIES,
  SHORT_EXCERPT_ANALYSIS_SCHEMA,
  SHORT_METADATA_GENERATION_SCHEMA,
  SHORT_METADATA_REVIEW_SCHEMA,
  buildShortExcerptAnalysisPrompt,
  buildShortMetadataPrompt,
  buildShortMetadataReviewPrompt,
  buildShortsResearchPrompt,
  curateShortHashtags,
  normalizeShortExcerptAnalysis,
  normalizeShortTitleReview,
  safeShortsSearchQueries,
  validateShortDescription,
  validateShortTitle,
  type ShortIndividualContextInput,
} from '../../../shared/shortsMetadata'
import {
  EMPTY_RELEASE_EVIDENCE,
  foldText,
  incompatibleGenreOf,
  missingGenreEvidence,
  normalizeFitVerdicts,
  sharesGenre,
  type ReleaseProfile,
  type ReleaseSongEvidence,
} from '../../../shared/releaseStrategy'
import { RELEASE_FIT_SCHEMA, buildReleaseFitPrompt } from '../../../shared/releaseStrategyPrompts'
import {
  normalizeReleaseResearch,
  youtubeVideoId,
  type ReleaseRejectedExample,
  type ReleaseResearch,
  type ReleaseResearchExample,
} from '../../../shared/releasePackage'
import {
  audioEventsNear,
  summarizeAudioEvents,
  type AudioFeatureAnalysis,
} from '../../../shared/shorts/audioFeatures'
import { collectSiblingShortTitles, resolveShortRelatedVideo } from './editorialContext'
import { resolveShortsSource } from '../../../shared/shortsPublication'

const RESEARCH_KEY = 'shorts_research:v1:'
const RELEASE_PACKAGE_KEY = 'release_package:v1:'
const RESEARCH_TTL_MS = 3 * 86_400_000
const MAX_REWRITES = 2

const attempt = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn()
  } catch {
    return fallback
  }
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export function hasAnyReleaseAiProvider(deps?: NeuralChatRuntimeDeps | null): deps is NeuralChatRuntimeDeps {
  if (!deps) return false
  return attempt(() => listAtlasAiProviders(deps).some((p) => p.ready), false)
}

function readSettingJson<T>(key: string): T | null {
  return attempt(() => {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row?.value ? (JSON.parse(row.value) as T) : null
  }, null)
}

function saveSettingJson(key: string, value: unknown): void {
  attempt(() => {
    getDb()
      .prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(key, JSON.stringify(value))
    if (!requestDatabasePersistSoon()) getDb().persist()
  }, undefined)
}

function shortsResearchCacheKey(profileKey: string, language: string, genre: string): string {
  return (
    RESEARCH_KEY +
    createHash('sha256')
      .update(JSON.stringify([1, profileKey, language.toLowerCase(), foldText(genre)]))
      .digest('hex')
      .slice(0, 24)
  )
}

export function isShortsResearchFresh(
  cached: ShortsResearchCache | null,
  profileKey: string,
  language: string,
  now = Date.now(),
): cached is ShortsResearchCache {
  return Boolean(
    cached &&
      cached.profileKey === profileKey &&
      cached.language.toLowerCase() === language.toLowerCase() &&
      cached.examples.length >= MIN_REFERENCES &&
      cached.patterns.length > 0 &&
      now - Date.parse(cached.checkedAt) < RESEARCH_TTL_MS,
  )
}

/** Lê perfil/evidências já salvos no Pacote de Lançamento da música, quando existir. */
function readSavedReleaseState(projectId: string | null | undefined): {
  profile: ReleaseProfile | null
  research: ReleaseResearch | null
  rejectedTitles: string[]
} {
  if (!projectId) return { profile: null, research: null, rejectedTitles: [] }
  const saved = readSettingJson<{
    profile?: ReleaseProfile | null
    research?: ReleaseResearch | null
    rejectedTitles?: string[]
  }>(RELEASE_PACKAGE_KEY + projectId)
  return {
    profile: saved?.profile ?? null,
    research: saved?.research ?? null,
    rejectedTitles: Array.isArray(saved?.rejectedTitles) ? saved.rejectedTitles : [],
  }
}

function buildFallbackEvidenceFromEditorial(editorial: ShortsEditorialContext): ReleaseSongEvidence {
  return {
    ...EMPTY_RELEASE_EVIDENCE,
    lyrics: editorial.songLyrics?.trim()
      ? { text: editorial.songLyrics.trim(), origin: 'official', source: 'letra cadastrada no projeto' }
      : null,
    genres: editorial.genres?.length ? [...editorial.genres] : [],
    styles: editorial.musicalStyleNotes?.trim()
      ? [{ text: editorial.musicalStyleNotes.trim(), source: 'estilo cadastrado', registered: true }]
      : [],
    persona: editorial.artistNotes?.trim() ?? '',
    clip: editorial.fullVideoContext?.trim() ?? '',
  }
}

function buildFallbackProfile(
  editorial: ShortsEditorialContext,
  evidence: ReleaseSongEvidence,
  language: string,
): ReleaseProfile | null {
  const [genre, ...rest] = evidence.genres
  if (!genre && !editorial.musicalStyleNotes?.trim()) return null
  const mainGenre = genre || editorial.musicalStyleNotes!.trim().split(/[,.;\n]/)[0]!.trim().slice(0, 80)
  const key = createHash('sha256')
    .update(JSON.stringify(['short-fallback', editorial.songTitle ?? '', editorial.artistName ?? '', language, mainGenre]))
    .digest('hex')
    .slice(0, 24)
  return {
    genre: mainGenre,
    subgenre: rest.join(', '),
    genreOrigin: genre ? 'registered' : 'inferred',
    genreConfidence: genre ? 'high' : 'medium',
    genreWhy: genre ? 'gênero cadastrado na identidade do artista' : 'estilo cadastrado do artista',
    searchTerms: [mainGenre, ...rest].filter(Boolean),
    comparableArtists: [],
    incompatibleGenres: [],
    audience: '',
    market: language,
    persona: evidence.persona,
    vocal: evidence.vocal,
    vocalOrigin: evidence.vocal ? 'registered' : 'inferred',
    mood: '',
    narrative: '',
    keyPhrases: [],
    imagery: [],
    misreadings: [],
    searchQueries: safeShortsSearchQueries([], { genre: mainGenre, subgenre: rest.join(', '), searchTerms: [mainGenre], comparableArtists: [] }, {
      songName: editorial.songTitle ?? '',
      artistName: editorial.artistName ?? '',
      language,
    }),
    instruments: evidence.instruments,
    lyrics: evidence.lyrics ? { origin: evidence.lyrics.origin, source: evidence.lyrics.source } : null,
    provider: 'local',
    key,
  }
}

/** Constrói ou reaproveita o perfil musical da música antes da pesquisa de Shorts. */
export async function resolveShortArtistProfile(input: {
  projectId: string | null
  editorial: ShortsEditorialContext
  evidence: ReleaseSongEvidence
  language: string
  languageBlock: string
  deps: NeuralChatRuntimeDeps
  provider?: AtlasAiProviderId | null
}): Promise<ReleaseProfile | null> {
  const saved = readSavedReleaseState(input.projectId)
  const notes = [
    input.editorial.channelDescription ?? '',
    input.editorial.projectDescription ?? '',
    input.editorial.artistNotes ?? '',
    input.editorial.musicalStyleNotes ?? '',
    input.editorial.equipmentNotes ?? '',
  ]
  const missing = missingGenreEvidence(input.evidence, notes)
  if (missing) return saved.profile ?? buildFallbackProfile(input.editorial, input.evidence, input.language)
  try {
    return await buildProfile(
      {
        songName: input.editorial.songTitle?.trim() || input.editorial.sourceName,
        artistName: input.editorial.artistName?.trim() || input.editorial.channelName?.trim() || '',
        language: input.language,
        languageBlock: input.languageBlock,
        lyrics: input.evidence.lyrics?.text ?? input.editorial.songLyrics ?? '',
        evidence: input.evidence,
        recentTitles: [],
        channelDescription: input.editorial.channelDescription,
        projectDescription: input.editorial.projectDescription,
        formationType: input.editorial.formationType,
        artistNotes: input.editorial.artistNotes ?? '',
        musicalStyleNotes: input.editorial.musicalStyleNotes,
        equipmentNotes: input.editorial.equipmentNotes,
        bandNotes: input.editorial.bandNotes,
        neuralBlock: '',
      },
      saved.profile,
      input.deps,
      input.provider,
    )
  } catch (error) {
    logger.warn('shorts.metadata.profile_fallback', { error: errorText(error) })
    return saved.profile ?? buildFallbackProfile(input.editorial, input.evidence, input.language)
  }
}

/** Pesquisa especializada de YouTube Shorts musicais usando a skill de pesquisa existente do Atlas. */
export async function researchMusicalShorts(input: {
  context: ShortIndividualContextInput
  profile: ReleaseProfile | null
  projectId: string | null
  deps: NeuralChatRuntimeDeps
  provider?: AtlasAiProviderId | null
}): Promise<{ research: ShortsResearchCache | null; limitations: string[] }> {
  const { context, profile, projectId, deps, provider: requestedProvider } = input
  const limitations: string[] = []
  const profileKey =
    profile?.key ||
    createHash('sha256')
      .update(JSON.stringify([context.artistName, context.songName, context.language, context.evidence?.genres ?? []]))
      .digest('hex')
      .slice(0, 24)
  const genreLabel = profile ? [profile.genre, profile.subgenre].filter(Boolean).join(' / ') : context.evidence?.genres?.join(', ') || ''
  const cacheKey = shortsResearchCacheKey(profileKey, context.language, genreLabel)
  const cached = readSettingJson<ShortsResearchCache>(cacheKey)
  if (isShortsResearchFresh(cached, profileKey, context.language)) {
    return { research: cached, limitations }
  }

  const fallbackFromRelease = (): ShortsResearchCache | null => {
    const saved = readSavedReleaseState(projectId).research
    if (!saved?.examples?.length || !saved.patterns?.length) return null
    return {
      examples: saved.examples,
      patterns: saved.patterns,
      avoid: saved.avoid,
      descriptionPatterns: saved.descriptionPatterns ?? [],
      descriptionAvoid: saved.descriptionAvoid ?? [],
      queries: saved.queries ?? [],
      rejected: saved.rejected,
      provider: saved.provider,
      checkedAt: saved.checkedAt,
      profileKey,
      language: context.language,
    }
  }

  const nativeWeb = providerSupportsNativeWebSearch(deps, requestedProvider)
  const queries = profile
    ? safeShortsSearchQueries(profile.searchQueries, profile, {
        songName: context.songName,
        artistName: context.artistName,
        language: context.language,
      })
    : [`${context.artistName} ${context.songName} shorts`.trim(), `${context.songName} official shorts`.trim()].filter(Boolean)

  let accepted: ReleaseResearchExample[] = []
  const rejected: ReleaseRejectedExample[] = []
  let latestFound: ReturnType<typeof normalizeReleaseResearch> | null = null
  let provider = ''

  for (let round = 0; round < 2 && accepted.length < MIN_REFERENCES; round += 1) {
    try {
      let prompt = buildShortsResearchPrompt({
        context,
        profile,
        queries,
        retry: round > 0 ? { rejected, accepted } : undefined,
      })
      if (!nativeWeb) {
        const publicCandidates = await searchYoutubePublic(queries, { shortsOnly: true, maxPerQuery: 8, maxTotal: 20 })
        const block = formatYoutubeSearchCandidatesForPrompt(publicCandidates)
        if (!block) {
          limitations.push('Pesquisa pública de Shorts no YouTube não retornou exemplos agora (pesquisa web nativa requer Codex ou Claude CLI); usados os dados do trecho e do artista.')
          return { research: fallbackFromRelease(), limitations }
        }
        prompt = `${prompt}\n\n${block}`
      }
      const reply = await runReleaseAi(deps, {
        name: 'shorts-research',
        schema: SHORTS_RESEARCH_SCHEMA,
        prompt,
        ...(nativeWeb ? { webSearch: true } : {}),
        ...(requestedProvider ? { provider: requestedProvider } : {}),
      })
      provider = reply.provider
      const rawExamples = Array.isArray(reply.data.examples)
        ? (reply.data.examples as Array<Record<string, unknown>>)
        : []
      const shortKindById = new Map<string, 'short' | 'video'>()
      for (const item of rawExamples) {
        const id = youtubeVideoId(item?.url)
        if (id && !shortKindById.has(id)) {
          shortKindById.set(id, typeof item?.url === 'string' && /\/shorts\//i.test(item.url) ? 'short' : 'video')
        }
      }
      const parsed = normalizeReleaseResearch(reply.data)
      if (parsed.patterns.length || !latestFound) latestFound = parsed
      const known = new Set([...accepted, ...rejected].map((item) => item.url))
      const candidates = parsed.candidates.map((c) => ({
        ...c,
        kind: shortKindById.get(c.id) ?? 'short',
      }))
      const verified = (await verifyYoutubeExamples(candidates)).filter((item) => !known.has(item.url))
      if (!verified.length) continue
      const enriched = await enrichYoutubeExamples(verified)

      if (profile) {
        let verdicts: ReturnType<typeof normalizeFitVerdicts> | null = null
        try {
          const fitReply = await runReleaseAi(deps, {
            name: 'shorts-research-fit',
            schema: RELEASE_FIT_SCHEMA,
            prompt: buildReleaseFitPrompt(profile, enriched, []),
            ...(requestedProvider ? { provider: requestedProvider } : {}),
          })
          verdicts = normalizeFitVerdicts(fitReply.data, enriched.length)
        } catch (error) {
          logger.warn('shorts.research.fit_failed', { error: errorText(error) })
        }

        enriched.forEach((example, idx) => {
          const { about, ...reference } = example
          const verdict = verdicts?.get(idx)
          const refEvidence = { title: example.title, channel: example.channel, keywords: example.keywords, about }
          const conflict = incompatibleGenreOf(refEvidence, profile)
          const matches = sharesGenre(
            [example.title, example.channel, ...(example.keywords ?? []), about ?? ''].join(' . '),
            profile,
          )
          const reason = conflict
            ? `É de ${conflict}, outro público.`
            : verdicts
              ? !verdict
                ? 'Não foi avaliada pela triagem de gênero.'
                : verdict.fit === 'incompatible'
                  ? verdict.reason || 'É de outro público.'
                  : null
              : matches
                ? null
                : 'Não confirma o gênero musical deste artista.'
          if (reason) {
            rejected.push({ title: example.title, channel: example.channel, url: example.url, reason })
          } else {
            accepted.push({
              ...reference,
              fit: verdict && verdict.fit !== 'incompatible' ? verdict.fit : 'same',
              ...(verdict?.reason ? { fitReason: verdict.reason } : {}),
            })
          }
        })
      } else {
        accepted = [...accepted, ...enriched.map(({ about: _about, ...ref }) => ref)]
      }
    } catch (error) {
      logger.warn('shorts.research.round_failed', { round, error: errorText(error) })
      break
    }
  }

  if (accepted.length >= MIN_REFERENCES && latestFound?.patterns.length) {
    const ranked = [...accepted].sort(
      (a, b) =>
        Number(b.fit === 'same') - Number(a.fit === 'same') ||
        (b.channelRatio ?? 0) - (a.channelRatio ?? 0) ||
        (b.perDay ?? 0) - (a.perDay ?? 0),
    )
    const research: ShortsResearchCache = {
      examples: ranked,
      patterns: latestFound.patterns,
      avoid: latestFound.avoid,
      descriptionPatterns: latestFound.descriptionPatterns,
      descriptionAvoid: latestFound.descriptionAvoid,
      queries,
      rejected: rejected.slice(0, 12),
      provider,
      checkedAt: new Date().toISOString(),
      profileKey,
      language: context.language,
    }
    saveSettingJson(cacheKey, research)
    return { research, limitations }
  }

  const reused = fallbackFromRelease()
  if (reused) {
    limitations.push(
      'Pesquisa específica de Shorts trouxe poucas referências compatíveis; reaproveitada a pesquisa verificada do lançamento.',
    )
    return { research: reused, limitations }
  }
  limitations.push(
    'Pesquisa de Shorts no YouTube não encontrou referências suficientes deste gênero agora; os títulos nasceram diretamente do trecho e da identidade artística.',
  )
  return { research: null, limitations }
}

/** Extrai quadros reais do intervalo do Short (ou do MP4 já exportado) e monta folha de contato para visão multimodal. */
async function prepareClipVisualAndAudio(input: {
  job: ShortsJob
  clip: ShortsClip
  existingFrames?: readonly string[]
  existingAudioSummary?: string
  audioAnalysis?: AudioFeatureAnalysis | null
  tempDir: string
}): Promise<{
  contactSheetPath: string | null
  frameCount: number
  audioSummary: string
  musicalPeakHint: string
}> {
  const { job, clip, tempDir } = input
  const clipMedia =
    clip.exportedPath && fs.existsSync(clip.exportedPath)
      ? clip.exportedPath
      : job.sourcePath && fs.existsSync(job.sourcePath)
        ? job.sourcePath
        : null
  const isExportedShort = Boolean(clip.exportedPath && clipMedia === clip.exportedPath)
  const duration = Math.max(0.5, clip.end - clip.start)
  const windowStart = isExportedShort ? 0 : clip.start
  const windowEnd = isExportedShort ? duration : clip.end

  let audioSummary = input.existingAudioSummary?.trim() ?? ''
  let musicalPeakHint = ''

  if (input.audioAnalysis) {
    const events = audioEventsNear(input.audioAnalysis, clip.start, clip.end)
    if (events.length) {
      if (!audioSummary) audioSummary = summarizeAudioEvents({ ...input.audioAnalysis, events }, 10)
      const peak = [...events]
        .filter((e) => e.type === 'peak' || e.type === 'drop' || e.type === 'vocal_entry' || e.type === 'build_up')
        .sort((a, b) => b.intensity - a.intensity)[0]
      if (peak) {
        const rel = Math.max(0, peak.time - clip.start)
        musicalPeakHint = `${peak.type} em +${rel.toFixed(1)}s do início do Short (intensidade ${peak.intensity}/100)`
      }
    }
  } else if (!audioSummary && clipMedia) {
    try {
      const audioService = new AudioAnalysisService()
      const wavPath = path.join(tempDir, `short-${clip.index}.wav`)
      await audioService.extractWav(clipMedia, wavPath)
      const analyzed = await audioService.analyze(wavPath, duration)
      const events = audioEventsNear(analyzed, windowStart, windowEnd)
      if (events.length) {
        audioSummary = summarizeAudioEvents({ ...analyzed, events }, 10)
        const peak = [...events]
          .filter((e) => e.type === 'peak' || e.type === 'drop' || e.type === 'vocal_entry' || e.type === 'build_up')
          .sort((a, b) => b.intensity - a.intensity)[0]
        if (peak) {
          const rel = Math.max(0, peak.time - windowStart)
          musicalPeakHint = `${peak.type} em +${rel.toFixed(1)}s do início do Short (intensidade ${peak.intensity}/100)`
        }
      }
    } catch (error) {
      logger.warn('shorts.metadata.audio_probe_failed', { clipId: clip.id, error: errorText(error) })
    }
  }

  let frameFiles = (input.existingFrames ?? []).filter((p) => p && fs.existsSync(p)).slice(0, 6)
  if (!frameFiles.length && clipMedia) {
    try {
      const sceneService = new SceneAnalysisService()
      const ratios = [0.06, 0.25, 0.48, 0.72, 0.9]
      const times = ratios
        .map((r) => Math.max(windowStart + 0.1, Math.min(windowEnd - 0.15, windowStart + duration * r)))
        .filter((t, idx, arr) => idx === 0 || t - arr[idx - 1]! >= 0.4)
      const extracted: ExtractedKeyframe[] = await sceneService.extract({
        sourcePath: clipMedia,
        dir: path.join(tempDir, `frames-${clip.index}`),
        times,
      })
      frameFiles = extracted.map((f) => f.path).filter((p) => fs.existsSync(p))
    } catch (error) {
      logger.warn('shorts.metadata.keyframes_failed', { clipId: clip.id, error: errorText(error) })
    }
  }

  let contactSheetPath: string | null = null
  if (frameFiles.length > 0) {
    try {
      contactSheetPath = await contactSheet(
        frameFiles,
        path.join(tempDir, `short-${clip.index}-sheet.jpg`),
        { cols: Math.min(3, frameFiles.length), width: 320, height: 180, firstNumber: 1 },
      )
    } catch {
      contactSheetPath = frameFiles[0] ?? null
    }
  }

  return {
    contactSheetPath,
    frameCount: frameFiles.length,
    audioSummary,
    musicalPeakHint,
  }
}

/** Etapa individual obrigatória: analisa letra, áudio, cenas, emoção, expressões, gancho, pico e identidade antes de escrever. */
export async function analyzeShortExcerpt(input: {
  context: ShortIndividualContextInput
  contactSheetPath: string | null
  deps: NeuralChatRuntimeDeps
  provider?: AtlasAiProviderId | null
}): Promise<ShortExcerptAnalysis> {
  const { context, contactSheetPath, deps, provider } = input
  const fallback: ShortExcerptAnalysis = {
    exactLyrics: context.exactLyrics,
    audioCharacteristics: context.audioSummary || context.musicalStyleNotes || '',
    visualScenes: context.visualSummary || context.evidence?.clip || '',
    emotionalIntensity: context.profile?.mood || '',
    characterActions: context.directionIdea || '',
    initialHook: context.directionHook || context.clipHook || context.exactLyrics[0] || '',
    musicalPeak: context.musicalPeakHint || '',
    genre: context.profile?.genre || context.evidence?.genres?.[0] || '',
    subgenre: context.profile?.subgenre || context.evidence?.genres?.slice(1).join(', ') || '',
    artistIdentity: context.profile?.persona || context.artistNotes || context.artistName,
    targetAudience: context.profile?.audience || '',
    fullVideoContext: context.relatedVideo?.title
      ? `Videoclipe completo “${context.relatedVideo.title}”${context.evidence?.clip ? ` — ${context.evidence.clip}` : ''}`
      : context.evidence?.clip || context.songName,
    ...(context.visualCta ? { visualCta: context.visualCta } : {}),
  }

  try {
    const { data } = await runReleaseAi(deps, {
      name: 'shorts-excerpt-analysis',
      schema: SHORT_EXCERPT_ANALYSIS_SCHEMA,
      prompt: buildShortExcerptAnalysisPrompt(context),
      ...(contactSheetPath ? { images: [contactSheetPath] } : {}),
      ...(provider ? { provider } : {}),
    })
    return normalizeShortExcerptAnalysis(data, fallback)
  } catch (error) {
    logger.warn('shorts.metadata.excerpt_analysis_fallback', { index: context.index, error: errorText(error) })
    return fallback
  }
}

function normalizeGeneratedOptions(
  raw: Record<string, unknown>,
  wanted: readonly ShortTitleStrategy[],
): ShortTitleOption[] {
  const list = Array.isArray(raw.titleOptions) ? raw.titleOptions : []
  const free = new Set<ShortTitleStrategy>(wanted)
  const parsed: Array<{ strategy?: ShortTitleStrategy; title: string; angle: string; reason: string }> = []
  const seenTitles = new Set<string>()

  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const title = typeof row.title === 'string' ? row.title.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim() : ''
    const key = foldText(title)
    if (!title || !key || seenTitles.has(key)) continue
    seenTitles.add(key)
    const rawStrategy = typeof row.strategy === 'string' ? (row.strategy as ShortTitleStrategy) : undefined
    const strategy = rawStrategy && free.delete(rawStrategy) ? rawStrategy : undefined
    parsed.push({
      strategy,
      title,
      angle: typeof row.angle === 'string' ? row.angle.replace(/\s+/g, ' ').trim().slice(0, 120) : '',
      reason: typeof row.reason === 'string' ? row.reason.replace(/\s+/g, ' ').trim().slice(0, 320) : '',
    })
  }

  const remaining = [...free]
  return parsed.flatMap((item) => {
    const strategy = item.strategy ?? remaining.shift()
    return strategy ? [{ strategy, title: item.title, angle: item.angle, reason: item.reason }] : []
  })
}

export interface GeneratedShortMetadataResult {
  title: string
  description: string
  hashtags: string[]
  hook: string
  metadata: ShortMetadataPackage
}

/**
 * Gera 5 estratégias reais de título + descrição curta e específica para UM Short,
 * valida nos 6 critérios obrigatórios + regras determinísticas antigenericidade,
 * e regenera automaticamente tudo o que for genérico ou reprovado.
 */
export async function generateValidatedShortMetadata(input: {
  context: ShortIndividualContextInput
  analysis: ShortExcerptAnalysis
  research: ShortsResearchCache | null
  fields: ShortsCopyFields
  contactSheetPath: string | null
  deps: NeuralChatRuntimeDeps
  provider?: AtlasAiProviderId | null
  baseLimitations?: readonly string[]
}): Promise<GeneratedShortMetadataResult> {
  const { context, analysis, research, fields, contactSheetPath, deps, provider: requestedProvider } = input
  const order = SHORTS_TITLE_STRATEGIES.map((s) => s.id)
  const limitations = [...(input.baseLimitations ?? [])]
  const rejectedTitles = [...(context.rejectedTitles ?? [])]

  let approvedOptions: ShortTitleOption[] = []
  let bestDescription = ''
  let bestDescriptionProblems: string[] = ['Descrição não gerada.']
  let bestHashtags: string[] = []
  let bestHook = ''
  let recommendedStrategy: ShortTitleStrategy | null = null
  let recommendedReason = ''
  let provider = ''
  let reviewed = true
  let rejectedFeedback: Array<{ strategy?: ShortTitleStrategy; title: string; problems: string[] }> = []

  for (let round = 0; round <= MAX_REWRITES; round += 1) {
    const missingStrategies =
      fields === 'description'
        ? []
        : order.filter((id) => !approvedOptions.some((opt) => opt.strategy === id))
    const needDescription = fields !== 'title' && (!bestDescription || bestDescriptionProblems.length > 0)
    if (missingStrategies.length === 0 && !needDescription) break

    const requestedStrategies = missingStrategies.length ? missingStrategies : [order[0]!]
    let generated: Record<string, unknown>
    try {
      const reply = await runReleaseAi(deps, {
        name: 'shorts-metadata-generate',
        schema: SHORT_METADATA_GENERATION_SCHEMA,
        prompt: buildShortMetadataPrompt({
          context: { ...context, rejectedTitles },
          analysis,
          research,
          strategies: requestedStrategies,
          approvedOptions,
          rejectedFeedback,
          ...(needDescription && bestDescription
            ? { descriptionFeedback: { previous: bestDescription, problems: bestDescriptionProblems } }
            : {}),
        }),
        ...(contactSheetPath ? { images: [contactSheetPath] } : {}),
        ...(requestedProvider ? { provider: requestedProvider } : {}),
      })
      generated = reply.data
      provider = reply.provider
    } catch (error) {
      if (!approvedOptions.length && fields !== 'description') throw error
      if (!bestDescription && fields === 'description') throw error
      logger.warn('shorts.metadata.rewrite_failed', { round, error: errorText(error) })
      break
    }

    const rawOptions = fields === 'description' ? [] : normalizeGeneratedOptions(generated, requestedStrategies)
    const rawDescription =
      typeof generated.description === 'string'
        ? generated.description.replace(/[<>]/g, '').replace(/\n{3,}/g, '\n\n').trim()
        : ''
    const rawHook =
      typeof generated.hook === 'string' ? generated.hook.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim() : ''
    const rawHashtags = curateShortHashtags(generated.hashtags, {
      songName: context.songName,
      artistName: context.artistName,
      genre: analysis.subgenre || analysis.genre,
      includeShortsTag: true,
    })

    // Camada 1: portão determinístico rígido antigenericidade (nunca passa "Artist shares a piece of Song", etc.)
    const deterministicCandidates: ShortTitleOption[] = []
    rejectedFeedback = []

    for (const option of rawOptions) {
      const problems = validateShortTitle(option.title, {
        songName: context.songName,
        artistName: context.artistName,
        excerptLyrics: analysis.exactLyrics,
        siblingTitles: context.siblingShortTitles,
        otherOptions: [...approvedOptions, ...deterministicCandidates].map((item) => item.title),
        rejectedTitles,
      })
      if (problems.length > 0) {
        rejectedFeedback.push({ strategy: option.strategy, title: option.title, problems })
        rejectedTitles.push(option.title)
      } else {
        deterministicCandidates.push(option)
      }
    }

    const candidateTitleForDesc =
      deterministicCandidates[0]?.title || approvedOptions[0]?.title || context.songName
    const descDeterministicProblems =
      fields !== 'title'
        ? validateShortDescription(rawDescription, {
            title: candidateTitleForDesc,
            songName: context.songName,
            artistName: context.artistName,
            fullVideoTitle: context.relatedVideo?.title,
            hashtags: rawHashtags,
          })
        : []

    if (fields !== 'description' && deterministicCandidates.length === 0 && approvedOptions.length === 0) {
      // Nenhum título passou na barreira determinística — força nova rodada com feedback explícito.
      if (fields !== 'title' && rawDescription && descDeterministicProblems.length < bestDescriptionProblems.length) {
        bestDescription = rawDescription
        bestDescriptionProblems = descDeterministicProblems
        bestHashtags = rawHashtags
      }
      if (rawHook && !bestHook) bestHook = rawHook
      continue
    }

    // Camada 2: revisão editorial independente contra as 6 perguntas obrigatórias
    const reviewBatch = [...approvedOptions, ...deterministicCandidates]
    const keptStrategies = new Set(approvedOptions.map((item) => item.strategy))
    let descReviewProblems = [...descDeterministicProblems]

    if (reviewBatch.length > 0 || (fields !== 'title' && rawDescription)) {
      try {
        const reviewReply = await runReleaseAi(deps, {
          name: 'shorts-metadata-review',
          schema: SHORT_METADATA_REVIEW_SCHEMA,
          prompt: buildShortMetadataReviewPrompt({
            context,
            analysis,
            options: reviewBatch.length
              ? reviewBatch
              : [{ strategy: 'emotional_hook', title: candidateTitleForDesc, angle: '', reason: '' }],
            description: rawDescription || bestDescription || '(não solicitado)',
            hashtags: rawHashtags.length ? rawHashtags : bestHashtags,
          }),
          ...(requestedProvider ? { provider: requestedProvider } : {}),
        })
        const rawReviews = Array.isArray(reviewReply.data.titleReviews)
          ? (reviewReply.data.titleReviews as Array<Record<string, unknown>>)
          : []

        if (fields !== 'description') {
          const nextApproved: ShortTitleOption[] = [...approvedOptions]
          for (const candidate of deterministicCandidates) {
            if (keptStrategies.has(candidate.strategy)) continue
            const found = rawReviews.find((r) => r?.strategy === candidate.strategy)
            const review = normalizeShortTitleReview(found)
            if (review.approved) {
              nextApproved.push({ ...candidate, review })
            } else {
              rejectedFeedback.push({
                strategy: candidate.strategy,
                title: candidate.title,
                problems: review.problems.length ? review.problems : ['Reprovado na revisão editorial por ser genérico.'],
              })
              rejectedTitles.push(candidate.title)
            }
          }
          approvedOptions = nextApproved

          const bestStrat = reviewReply.data.bestStrategy as ShortTitleStrategy | undefined
          if (bestStrat && approvedOptions.some((opt) => opt.strategy === bestStrat)) {
            recommendedStrategy = bestStrat
            if (typeof reviewReply.data.bestReason === 'string' && reviewReply.data.bestReason.trim()) {
              recommendedReason = reviewReply.data.bestReason.replace(/\s+/g, ' ').trim().slice(0, 400)
            }
          }
        }

        if (fields !== 'title' && rawDescription) {
          const descReview = (
            reviewReply.data.descriptionReview && typeof reviewReply.data.descriptionReview === 'object'
              ? reviewReply.data.descriptionReview
              : null
          ) as { approved?: unknown; problems?: unknown } | null
          if (descReview && descReview.approved === false && Array.isArray(descReview.problems)) {
            const extra = descReview.problems.map((p) => String(p ?? '').trim()).filter(Boolean)
            descReviewProblems = [...new Set([...descReviewProblems, ...extra])]
          }
        }
        reviewed = true
      } catch (error) {
        logger.warn('shorts.metadata.review_failed', { error: errorText(error) })
        reviewed = false
        if (fields !== 'description') {
          approvedOptions = [...approvedOptions, ...deterministicCandidates]
        }
      }
    }

    if (fields !== 'title' && rawDescription) {
      if (!bestDescription || descReviewProblems.length <= bestDescriptionProblems.length) {
        bestDescription = rawDescription
        bestDescriptionProblems = descReviewProblems
        bestHashtags = rawHashtags
      }
    }
    if (rawHook && !bestHook) bestHook = rawHook

    if (!recommendedStrategy && typeof generated.recommendedStrategy === 'string') {
      const candidateRec = generated.recommendedStrategy as ShortTitleStrategy
      if (approvedOptions.some((opt) => opt.strategy === candidateRec)) {
        recommendedStrategy = candidateRec
        if (typeof generated.recommendedReason === 'string' && generated.recommendedReason.trim()) {
          recommendedReason = generated.recommendedReason.replace(/\s+/g, ' ').trim().slice(0, 400)
        }
      }
    }
  }

  if (fields !== 'description' && approvedOptions.length === 0) {
    const firstProblem = rejectedFeedback[0]?.problems[0]
    throw new Error(
      `Nenhum título passou na validação antigenericidade${firstProblem ? ` (${firstProblem})` : ''}. Tente gerar novamente.`,
    )
  }

  if (fields !== 'title' && !bestDescription) {
    throw new Error('A IA não devolveu uma descrição específica válida para este Short.')
  }

  const orderedOptions = [...approvedOptions].sort(
    (a, b) => order.indexOf(a.strategy) - order.indexOf(b.strategy),
  )
  const winner =
    orderedOptions.find((opt) => opt.strategy === recommendedStrategy) ??
    [...orderedOptions].sort((a, b) => (b.review?.score ?? 0) - (a.review?.score ?? 0))[0] ??
    null

  const finalOptions: ShortTitleOption[] = orderedOptions.map((opt) => ({
    ...opt,
    ...(winner && opt.strategy === winner.strategy ? { recommended: true } : {}),
  }))

  if (!reviewed) {
    limitations.push('A revisão editorial independente não respondeu; os títulos passaram pela validação determinística.')
  } else if (fields !== 'description' && finalOptions.length < order.length) {
    limitations.push(
      `Apenas ${finalOptions.length} de ${order.length} estratégias passaram na validação; opções genéricas foram descartadas.`,
    )
  }
  if (fields !== 'title' && bestDescriptionProblems.length > 0) {
    limitations.push(`Revisão da descrição: ${bestDescriptionProblems[0]}`)
  }

  const metadata: ShortMetadataPackage = {
    titleOptions: finalOptions,
    recommendedTitle: winner?.title ?? '',
    recommendedStrategy: winner?.strategy ?? null,
    recommendedReason: recommendedReason || winner?.review?.why || winner?.reason || '',
    excerptAnalysis: analysis,
    research: research
      ? {
          exampleCount: research.examples.length,
          patterns: research.patterns,
          provider: research.provider,
          checkedAt: research.checkedAt,
          examples: research.examples.slice(0, 6).map((e) => ({
            title: e.title,
            channel: e.channel,
            url: e.url,
            why: e.why,
          })),
        }
      : null,
    relatedVideo: context.relatedVideo ?? null,
    ...(limitations.length ? { limitations: [...new Set(limitations)] } : {}),
    ...(provider ? { provider } : {}),
    generatedAt: new Date().toISOString(),
  }

  return {
    title: winner?.title ?? '',
    description: bestDescription,
    hashtags: bestHashtags.length
      ? bestHashtags
      : curateShortHashtags([], {
          songName: context.songName,
          artistName: context.artistName,
          genre: analysis.subgenre || analysis.genre,
          includeShortsTag: true,
        }),
    hook: bestHook || analysis.initialHook || winner?.title || '',
    metadata,
  }
}

/**
 * Orquestra a geração individual de metadados para um ou vários Shorts de um job,
 * garantindo pesquisa especializada, contexto individual por recorte e diferenciação entre Shorts irmãos.
 */
export async function generateShortsMetadataWithEngine(input: {
  job: ShortsJob
  clips: ShortsClip[]
  fields: ShortsCopyFields
  editorial: ShortsEditorialContext
  copyInputs: ShortsCopyClipInput[]
  focus?: ShortsClip
  audioAnalysis?: AudioFeatureAnalysis | null
  deps: NeuralChatRuntimeDeps
  provider?: AtlasAiProviderId | null
}): Promise<ShortsClip[]> {
  const { job, clips, fields, editorial, copyInputs, focus, audioAnalysis, deps, provider } = input
  if (copyInputs.length === 0) return clips

  const resolvedSource = attempt(
    () =>
      resolveShortsSource(
        job,
        projectRepository.list({ projectType: 'music', workspace: 'all' }),
        channelRepository.list({ channelType: 'music' }),
      ),
    { project: null, channel: null },
  )
  const musicProject = resolvedSource.project
  const channel =
    resolvedSource.channel ??
    (editorial.channelId ? attempt(() => channelRepository.get(editorial.channelId!), null) : null)

  const evidence = musicProject
    ? attempt(() => readReleaseEvidence(musicProject).evidence, buildFallbackEvidenceFromEditorial(editorial))
    : buildFallbackEvidenceFromEditorial(editorial)

  const cast = channel?.id ? attempt(() => readArtistCastForChannel(channel.id), null) : null
  const artistName =
    editorial.artistName?.trim() || cast?.stageName || channel?.name?.trim() || editorial.channelName?.trim() || ''
  const songName = editorial.songTitle?.trim() || musicProject?.name?.trim() || job.name.trim()
  const language = editorial.contentLanguage?.trim() || editorial.language?.trim() || 'und'
  const languageBlock = contentLanguagePromptBlock({
    contentLanguage: language,
    languageName: editorial.languageName?.trim() || language,
  })

  const isBand = cast?.formationType === 'band' || editorial.formationType === 'band'
  const bandNotes =
    editorial.bandNotes ||
    (isBand && cast?.bandMembers?.length
      ? 'Integrantes cadastrados: ' +
        cast.bandMembers.map((m) => `${m.name} (${m.instrument})`).join('; ')
      : '')
  const artistNotes =
    editorial.artistNotes ||
    [cast?.immutableTraits, cast?.distinctiveMarks, cast?.wardrobeNotes].filter(Boolean).join('\n')

  const enrichedEditorial: ShortsEditorialContext = {
    ...editorial,
    projectId: musicProject?.id ?? editorial.projectId,
    channelId: channel?.id ?? editorial.channelId,
    artistName: artistName || editorial.artistName,
    songTitle: songName || editorial.songTitle,
    channelDescription: editorial.channelDescription ?? channel?.description?.trim() ?? '',
    projectDescription: editorial.projectDescription ?? musicProject?.description?.trim() ?? '',
    formationType: editorial.formationType ?? cast?.formationType,
    genres: editorial.genres?.length ? editorial.genres : evidence.genres,
    artistNotes,
    bandNotes,
    musicalStyleNotes: editorial.musicalStyleNotes || cast?.musicalStyleNotes?.trim() || '',
    equipmentNotes: editorial.equipmentNotes || cast?.officialEquipmentNotes?.trim() || '',
    fullVideoContext: editorial.fullVideoContext || evidence.clip || '',
  }

  const profile = await resolveShortArtistProfile({
    projectId: musicProject?.id ?? null,
    editorial: enrichedEditorial,
    evidence,
    language,
    languageBlock,
    deps,
    provider,
  })

  const memories = await neuralReleaseMemories(
    musicProject?.id ?? job.id,
    `títulos e descrições de YouTube Shorts musicais para ${songName} de ${artistName}`,
  )
  const recentChannelTitles = channel?.id
    ? attempt(() => channelRepository.listRecentTitles(channel.id, { limit: 15 }), [])
    : []
  const savedRelease = readSavedReleaseState(musicProject?.id)

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-shorts-meta-'))
  let sharedResearch: { research: ShortsResearchCache | null; limitations: string[] } | null = null
  const producedSiblingTitles: string[] = []
  const updatedById = new Map<string, ShortsClip>()

  try {
    const targets = focus ? clips.filter((c) => c.id === focus.id) : clips
    for (const clip of targets) {
      const copyInput = copyInputs.find((item) => item.index === clip.index)
      const exactCues = copyInput?.transcript?.length
        ? copyInput.transcript
        : cuesForClip(job.transcript, clip.start, clip.end)
      const exactLyrics = exactCues.map((c) => c.text.replace(/\s+/g, ' ').trim()).filter(Boolean)

      const mediaSignals = await prepareClipVisualAndAudio({
        job,
        clip,
        existingFrames: copyInput?.keyframePaths,
        existingAudioSummary: copyInput?.audioSummary,
        audioAnalysis,
        tempDir,
      })

      const relatedVideo: ShortRelatedVideoLink | null =
        editorial.relatedVideo ??
        attempt(
          () => resolveShortRelatedVideo({ job, clip, project: musicProject, channel, songTitle: songName }),
          null,
        )

      const persistedSiblings = attempt(
        () =>
          collectSiblingShortTitles({
            job,
            excludeClipId: clip.id,
            projectId: musicProject?.id ?? job.projectId,
            channelId: channel?.id ?? null,
            songTitle: songName,
          }),
        [],
      )
      const siblingShortTitles = [
        ...new Set([
          ...(copyInput?.usedTitles ?? []),
          ...persistedSiblings,
          ...producedSiblingTitles,
        ].filter(Boolean)),
      ]

      const rejectedTitles = [
        ...new Set([
          ...savedRelease.rejectedTitles,
          ...(copyInput?.rejectedTitle ? [copyInput.rejectedTitle] : []),
          ...(fields !== 'description' && clip.title.trim() ? [clip.title.trim()] : []),
        ]),
      ]

      const clipContext: ShortIndividualContextInput = {
        index: clip.index,
        start: clip.start,
        end: clip.end,
        songName,
        artistName: artistName || 'Artista',
        language,
        languageBlock,
        formationType: enrichedEditorial.formationType,
        channelDescription: enrichedEditorial.channelDescription,
        projectDescription: enrichedEditorial.projectDescription,
        artistNotes: enrichedEditorial.artistNotes,
        bandNotes: enrichedEditorial.bandNotes,
        musicalStyleNotes: enrichedEditorial.musicalStyleNotes,
        equipmentNotes: enrichedEditorial.equipmentNotes,
        evidence,
        profile,
        exactLyrics,
        fullLyrics: evidence.lyrics?.text || enrichedEditorial.songLyrics || '',
        audioSummary: mediaSignals.audioSummary,
        musicalPeakHint: mediaSignals.musicalPeakHint,
        visualSummary: copyInput?.visualSummary || copyInput?.visualReason || '',
        clipReason: copyInput?.reason || clip.reason,
        clipHook: copyInput?.hook || clip.hook,
        directionIdea: copyInput?.directionIdea || clip.directionIdea,
        directionHook: copyInput?.directionHook || clip.directionHook,
        visualCta: copyInput?.visualCta || clip.visualCta || relatedVideo?.visualCta || undefined,
        relatedVideo,
        siblingShortTitles,
        recentChannelTitles,
        rejectedTitles,
        neuralBlock: memories.block,
        frameCount: mediaSignals.frameCount,
      }

      if (!sharedResearch) {
        sharedResearch = await researchMusicalShorts({
          context: clipContext,
          profile,
          projectId: musicProject?.id ?? null,
          deps,
          provider,
        })
      }

      const analysis = await analyzeShortExcerpt({
        context: clipContext,
        contactSheetPath: mediaSignals.contactSheetPath,
        deps,
        provider,
      })

      const result = await generateValidatedShortMetadata({
        context: clipContext,
        analysis,
        research: sharedResearch.research,
        fields,
        contactSheetPath: mediaSignals.contactSheetPath,
        deps,
        provider,
        baseLimitations: sharedResearch.limitations,
      })

      if (result.title) producedSiblingTitles.push(result.title)

      const mergedMetadata: ShortMetadataPackage =
        fields === 'description' && clip.metadata?.titleOptions?.length
          ? {
              ...clip.metadata,
              excerptAnalysis: result.metadata.excerptAnalysis ?? clip.metadata.excerptAnalysis,
              research: result.metadata.research ?? clip.metadata.research,
              relatedVideo: result.metadata.relatedVideo ?? clip.metadata.relatedVideo,
              limitations: result.metadata.limitations,
              provider: result.metadata.provider ?? clip.metadata.provider,
              generatedAt: result.metadata.generatedAt,
            }
          : result.metadata

      const nextClip: ShortsClip = {
        ...clip,
        copySource: 'ai',
        metadata: mergedMetadata,
        ...(fields === 'all' ? { hook: result.hook } : {}),
        ...(fields !== 'description' ? { title: result.title } : {}),
        ...(fields !== 'title'
          ? {
              description: result.description,
              hashtags: result.hashtags,
            }
          : {}),
      }
      updatedById.set(clip.id, nextClip)
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }

  return clips.map((clip) => updatedById.get(clip.id) ?? clip)
}
