/** Etapas de IA das thumbs, com os provedores já conectados: guia do artista, direção, tipografia e revisão. */
import fs from 'node:fs'
import path from 'node:path'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { logger } from '../logging/logger'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import type { AtlasAiProviderId } from '../../../shared/ai/providers'
import {
  buildThumbDirectionPrompt, buildThumbGuidePrompt, buildThumbResearchPrompt, buildThumbReviewPrompt, readThumbDirections, readThumbGuide, readThumbResearch, readThumbReviews,
  thumbDirectionSchema, thumbGuideBlock, thumbReviewSchema, THUMB_GUIDE_SCHEMA, THUMB_RESEARCH_SCHEMA,
  type ThumbDirection, type ThumbFrame, type ThumbGuide, type ThumbProposal, type ThumbReference, type ThumbReview,
} from '../../../shared/thumbnailEngine'
import { buildThumbLayoutPrompt, readThumbLayout, thumbLayoutSchema, type ThumbLayout } from '../../../shared/thumbnailType'
import { youtubeVideoId } from '../../../shared/releasePackage'
import { providerSupportsNativeWebSearch } from './atlasAiCatalog'
import { runReleaseAi, verifyYoutubeExamples } from './releaseAi'
import { formatYoutubeSearchCandidatesForPrompt, searchYoutubePublic } from './youtubePublicSearch'
import { contactSheet, frameSheets, referenceThumbs } from './thumbnailFrames'

const DAY = 86_400_000
/** O guia é do artista, não da música: vale para os próximos lançamentos e poupa pesquisa. */
const GUIDE_TTL = 30 * DAY
/** Sem referências reais o guia é provisório. */
const UNREFERENCED_TTL = DAY
const GUIDE_KEY = 'thumbnail_guide:v1:'
const MIN_REFERENCES = 4

export type ThumbSubject = {
  channelId: string | null; songName: string; artistName: string; title: string
  /** Bloco de contexto da música e do artista. */
  context: string
  /** Gêneros cadastrados pelo usuário na identidade do artista. */
  genres: readonly string[]
  /** Letra usada para conferir o texto da thumb. */
  lyrics: string
  characterSheet: string | null; bandSheet: string | null
  frames: readonly ThumbFrame[]
  recentThumbs: readonly string[]
  /** Pasta de trabalho desta música. */
  dir: string
}
type Attachment = { name: string; file: string }
const attach = (items: ReadonlyArray<Attachment | null>) => items.filter((i): i is Attachment => i !== null)

function readGuide({ channelId, genres }: ThumbSubject): ThumbGuide | null {
  if (!channelId) return null
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(GUIDE_KEY + channelId) as { value: string } | undefined
  if (!row) return null
  try {
    const guide = JSON.parse(row.value) as ThumbGuide
    if ((guide.registeredGenres ?? []).join('|') !== genres.join('|')) return null
    return Date.now() - Date.parse(guide.createdAt) < (guide.references.length ? GUIDE_TTL : UNREFERENCED_TTL) ? guide : null
  } catch { return null }
}
function saveGuide(channelId: string | null, guide: ThumbGuide): void {
  if (!channelId) return
  getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(GUIDE_KEY + channelId, JSON.stringify(guide))
  if (!requestDatabasePersistSoon()) getDb().persist()
}

/** Pesquisa thumbnails do nicho. Falhar aqui não impede a thumb: o guia sai só do universo do artista e é refeito no dia seguinte. */
async function researchReferences(subject: ThumbSubject, deps: NeuralChatRuntimeDeps, provider?: AtlasAiProviderId | null): Promise<{ genre: string; subgenre: string; found: Array<{ reference: ThumbReference; file: string }> }> {
  try {
    const nativeWeb = providerSupportsNativeWebSearch(deps, provider)
    let prompt = buildThumbResearchPrompt(subject.context, subject.genres)
    if (!nativeWeb) {
      const queries = [
        ...[...subject.genres].slice(0, 2).map(g => `${g} official music video`),
        `${subject.artistName} ${subject.genres[0] ?? 'music'} live video`.trim(),
      ].filter(Boolean)
      const candidates = await searchYoutubePublic(queries, { maxPerQuery: 8, maxTotal: 16 })
      const block = formatYoutubeSearchCandidatesForPrompt(candidates)
      if (block) prompt = `${prompt}\n\n${block}`
    }
    const { data } = await runReleaseAi(deps, {
      name: 'thumb-research',
      schema: THUMB_RESEARCH_SCHEMA,
      prompt,
      ...(nativeWeb ? { webSearch: true } : {}),
      ...(provider ? { provider } : {}),
    })
    const research = readThumbResearch(data)
    const wanted = new Map(research.references.flatMap(r => { const id = youtubeVideoId(r.url); return id ? [[id, r] as const] : [] }))
    const verified = await verifyYoutubeExamples([...wanted].map(([id, r]) => ({ id, why: r.why })))
    const references = verified.map(v => ({ title: v.title, channel: v.channel, url: v.url, why: v.why, kind: wanted.get(youtubeVideoId(v.url) ?? '')?.kind }))
    const found = await referenceThumbs(references, path.join(subject.dir, 'referencias'))
    return { genre: research.genre, subgenre: research.subgenre, found: found.length >= MIN_REFERENCES ? found : [] }
  } catch (error) {
    logger.warn('thumbs.research_failed', { error: error instanceof Error ? error.message : String(error) })
    return { genre: '', subgenre: '', found: [] }
  }
}
export async function ensureThumbGuide(subject: ThumbSubject, deps: NeuralChatRuntimeDeps, chosenProvider?: AtlasAiProviderId | null): Promise<ThumbGuide> {
  const saved = readGuide(subject)
  if (saved) return saved
  const { genre, subgenre, found } = await researchReferences(subject, deps, chosenProvider), sheets = path.join(subject.dir, 'folhas')
  const attachments = attach([
    found.length ? { name: 'Folha de referências: thumbnails reais do nicho', file: await contactSheet(found.map(f => f.file), path.join(sheets, 'referencias.jpg'), { cols: 3, width: 320, height: 180, firstNumber: 1 }) } : null,
    subject.characterSheet ? { name: 'Ficha do artista', file: subject.characterSheet } : null,
    subject.bandSheet ? { name: 'Ficha da banda', file: subject.bandSheet } : null,
    subject.recentThumbs.length ? { name: 'Thumbs recentes do canal (histórico, não modelo)', file: await contactSheet(subject.recentThumbs, path.join(sheets, 'canal.jpg'), { cols: 3, width: 320, height: 180 }) } : null,
  ])
  const references = found.map(f => f.reference)
  const { data, provider } = await runReleaseAi(deps, { name: 'thumb-guide', schema: THUMB_GUIDE_SCHEMA, images: attachments.map(a => a.file), prompt: buildThumbGuidePrompt(subject.context, { genre, subgenre, genres: subject.genres, references, images: attachments.map(a => a.name) }), ...(chosenProvider ? { provider: chosenProvider } : {}) })
  const guide = readThumbGuide(data, { references, registeredGenres: [...subject.genres], provider, createdAt: new Date().toISOString() })
  saveGuide(subject.channelId, guide)
  return guide
}

export async function directThumbs(
  subject: ThumbSubject, guide: ThumbGuide, deps: NeuralChatRuntimeDeps,
  options: { used: readonly string[]; usedFrames?: readonly string[]; only?: ThumbProposal; others?: readonly string[]; problem?: string; provider?: AtlasAiProviderId | null },
): Promise<ThumbDirection[]> {
  const sheets = path.join(subject.dir, 'folhas')
  const attachments = attach([
    ...(await frameSheets(subject.frames, sheets)).map((file, i) => ({ name: `Quadros do videoclipe, folha ${i + 1}`, file })),
    subject.characterSheet ? { name: 'Ficha do artista: o rosto certo', file: subject.characterSheet } : null,
    subject.bandSheet ? { name: 'Ficha da banda: músicos e instrumentos certos', file: subject.bandSheet } : null,
  ])
  const prompt = buildThumbDirectionPrompt({ context: subject.context, guide, title: subject.title, frames: subject.frames, images: attachments.map(a => a.name), ...options })
  const { data } = await runReleaseAi(deps, { name: 'thumb-direction', schema: thumbDirectionSchema(options.only), images: attachments.map(a => a.file), prompt, ...(options.provider ? { provider: options.provider } : {}) })
  return readThumbDirections(data, { frames: subject.frames, title: subject.title, songName: subject.songName, artistName: subject.artistName, lyrics: subject.lyrics, only: options.only, usedFrames: options.usedFrames })
}

export type ThumbPhotoReady = { proposal: ThumbProposal; concept: string; lettering: string; photo: string; problem?: string }
export async function layoutThumbs(subject: ThumbSubject, guide: ThumbGuide, photos: readonly ThumbPhotoReady[], deps: NeuralChatRuntimeDeps, provider?: AtlasAiProviderId | null): Promise<Record<string, ThumbLayout>> {
  const recent = subject.recentThumbs.length ? await contactSheet(subject.recentThumbs, path.join(subject.dir, 'folhas', 'canal.jpg'), { cols: 3, width: 320, height: 180 }) : null
  const { data } = await runReleaseAi(deps, {
    name: 'thumb-layout', schema: thumbLayoutSchema(photos.map(p => p.proposal)), images: [...photos.map(p => p.photo), ...(recent ? [recent] : [])],
    prompt: buildThumbLayoutPrompt({ guide: thumbGuideBlock(guide), title: subject.title, photos: photos.map(p => ({ id: p.proposal, concept: p.concept, lettering: p.lettering, problem: p.problem })), hasRecent: Boolean(recent) }),
    ...(provider ? { provider } : {}),
  })
  return Object.fromEntries(photos.map((p, i) => [p.proposal, readThumbLayout(data[p.proposal], p.lettering, guide.fonts[i % guide.fonts.length]!)]))
}

export type ThumbRendered = { proposal: ThumbProposal; file: string; lettering: string }
/** Examina os arquivos finais, inteiros e no tamanho em que aparecem no celular. */
export async function reviewThumbs(subject: ThumbSubject, guide: ThumbGuide, thumbs: readonly ThumbRendered[], others: ReadonlyArray<{ concept: string; file: string }>, deps: NeuralChatRuntimeDeps, chosenProvider?: AtlasAiProviderId | null): Promise<Partial<Record<ThumbProposal, ThumbReview>>> {
  const sheets = path.join(subject.dir, 'folhas'), clip = subject.frames.slice(0, 9)
  const small = await contactSheet(thumbs.map(t => t.file), path.join(sheets, 'celular.jpg'), { cols: thumbs.length, width: 168, height: 94 })
  const attachments = attach([
    ...thumbs.map(t => ({ name: `THUMB ${t.proposal}`, file: t.file })),
    ...others.map((o, i) => ({ name: `Outra proposta em vigor ${i + 1}, só para comparar`, file: o.file })),
    subject.characterSheet ? { name: 'Ficha do artista: o rosto certo', file: subject.characterSheet } : null,
    clip.length ? { name: 'Quadros do videoclipe', file: await contactSheet(clip.map(f => f.path), path.join(sheets, 'clipe.jpg'), { cols: 3, width: 320, height: 180 }) } : null,
    { name: `As mesmas thumbs no tamanho do celular: ${thumbs.map(t => t.proposal).join(', ')}`, file: small },
  ])
  const { data, provider } = await runReleaseAi(deps, {
    name: 'thumb-review', schema: thumbReviewSchema(thumbs.map(t => t.proposal)), images: attachments.map(a => a.file),
    prompt: buildThumbReviewPrompt({ songName: subject.songName, artistName: subject.artistName, title: subject.title, guide, images: attachments.map(a => a.name), thumbs, others: others.map(o => o.concept) }),
    ...(chosenProvider ? { provider: chosenProvider } : {}),
  })
  return readThumbReviews(data, thumbs.map(t => t.proposal), { provider, checkedAt: new Date().toISOString() })
}
export const thumbWorkDir = (userData: string, projectId: string) => path.join(userData, 'release-packages', projectId, 'thumbs')
export const thumbFileExists = (file: string | null | undefined): file is string => { try { return Boolean(file) && fs.statSync(file!).size > 0 } catch { return false } }
