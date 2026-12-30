/** Etapas de IA das thumbs, com os provedores já conectados: guia do artista, direção, tipografia e revisão. */
import fs from 'node:fs'
import path from 'node:path'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { logger } from '../logging/logger'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import type { AtlasAiProviderId } from '../../../shared/ai/providers'
import {
  bestThumbReferences, buildThumbDirectionPrompt, buildThumbGuidePrompt, buildThumbResearchPrompt, buildThumbReviewPrompt, readThumbDirections, readThumbGuide, readThumbResearch, readThumbReviews,
  thumbDirectionSchema, thumbGuideBlock, thumbHeadline, thumbReviewSchema, THUMB_GUIDE_SCHEMA, THUMB_RESEARCH_SCHEMA,
  type ThumbDirection, type ThumbFrame, type ThumbGuide, type ThumbProposal, type ThumbReference, type ThumbReview, type ThumbVisualRef,
} from '../../../shared/thumbnailEngine'
import { buildThumbLayoutPrompt, lookOf, readThumbLayout, thumbLayoutSchema, varyLayouts, type ThumbLayout, type ThumbLook } from '../../../shared/thumbnailType'
import { libraryIdeas, libraryReferences } from '../../../shared/thumbReferenceLibrary'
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
/** v2: a manchete é obrigatória e a régua são canais reais. Os guias v1 recomendavam thumb sem texto. */
const GUIDE_KEY = 'thumbnail_guide:v2:'
const MIN_REFERENCES = 4
/** Thumbs da biblioteca que a IA examina para escrever o guia do artista. */
const LIBRARY_STUDY = 24
/** Com esta quantidade no gênero, a biblioteca basta e a pesquisa na web é dispensada. */
const LIBRARY_ENOUGH = 12
/** Régua das outras etapas: as escolhidas do guia e mais algumas da biblioteca, que mudam a cada música. */
const NICHE_CELLS = 12
/** Última fileira da folha: modelos de outros gêneros, para as thumbs não ficarem todas iguais. */
const IDEA_CELLS = 4

export type ThumbSubject = {
  channelId: string | null; songName: string; artistName: string; title: string
  /** Bloco de contexto da música e do artista. */
  context: string
  /** Gêneros cadastrados pelo usuário na identidade do artista. */
  genres: readonly string[]
  /** Letra usada para conferir o texto da thumb. */
  lyrics: string
  characterSheet: string | null; bandSheet: string | null
  /** Referências criadas na etapa Visual deste clipe (Look do cantor, banda, cenário, objetos, plateia). */
  visualRefs?: readonly ThumbVisualRef[]
  frames: readonly ThumbFrame[]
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
        ...[...subject.genres].slice(0, 2).flatMap(g => [`${g} live official full concert`, `${g} official music video`]),
        ...(subject.genres.length ? [] : ['official live concert music']),
      ].filter(Boolean)
      const candidates = await searchYoutubePublic(queries, { maxPerQuery: 8, maxTotal: 28 })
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
  const library = await referenceThumbs(libraryReferences(subject.genres, subject.artistName, LIBRARY_STUDY), path.join(subject.dir, 'referencias'))
  const { genre, subgenre, found } = library.length >= LIBRARY_ENOUGH ? { genre: '', subgenre: '', found: library } : await researchReferences(subject, deps, chosenProvider), sheets = path.join(subject.dir, 'folhas')
  const attachments = attach([
    found.length ? { name: 'Folha de referências: thumbnails reais do nicho', file: await contactSheet(found.map(f => f.file), path.join(sheets, 'referencias.jpg'), { cols: 4, width: 320, height: 180, firstNumber: 1 }) } : null,
    subject.characterSheet ? { name: 'Look do artista neste clipe', file: subject.characterSheet } : null,
    subject.bandSheet ? { name: 'BandSheet deste clipe', file: subject.bandSheet } : null,
  ])
  const references = found.map(f => f.reference)
  const { data, provider } = await runReleaseAi(deps, { name: 'thumb-guide', schema: THUMB_GUIDE_SCHEMA, images: attachments.map(a => a.file), prompt: buildThumbGuidePrompt(subject.context, { genre, subgenre, genres: subject.genres, references, images: attachments.map(a => a.name) }), ...(chosenProvider ? { provider: chosenProvider } : {}) })
  const guide = readThumbGuide(data, { references: bestThumbReferences(data, references), registeredGenres: [...subject.genres], provider, createdAt: new Date().toISOString() })
  saveGuide(subject.channelId, guide)
  return guide
}

/** Folha com as thumbnails de canais reais escolhidas no guia: a régua de acabamento de todas as etapas. */
async function nicheSheet(subject: ThumbSubject, guide: ThumbGuide): Promise<string | null> {
  const chosen = guide.references.slice(0, IDEA_CELLS), used = chosen.flatMap(r => youtubeVideoId(r.url) ?? [])
  const own = [...chosen, ...libraryReferences(subject.genres, subject.songName, NICHE_CELLS - IDEA_CELLS - chosen.length, used)]
  const ideas = libraryIdeas(subject.genres, subject.songName, NICHE_CELLS - own.length, used)
  try {
    const found = await referenceThumbs([...own, ...ideas], path.join(subject.dir, 'referencias'))
    return found.length ? await contactSheet(found.map(f => f.file), path.join(subject.dir, 'folhas', 'nicho.jpg'), { cols: 4, width: 400, height: 225 }) : null
  } catch (error) {
    logger.warn('thumbs.niche_sheet_failed', { error: error instanceof Error ? error.message : String(error) })
    return null
  }
}
const NICHE_SHEET = 'Thumbnails de canais reais, primeiro as do nicho e por fim modelos de outros gêneros: régua de acabamento e fonte de ideias de composição, sem copiar nenhuma'

export async function directThumbs(
  subject: ThumbSubject, guide: ThumbGuide, deps: NeuralChatRuntimeDeps,
  options: { used: readonly string[]; usedFrames?: readonly string[]; only?: ThumbProposal; others?: readonly string[]; problem?: string; provider?: AtlasAiProviderId | null },
): Promise<ThumbDirection[]> {
  const sheets = path.join(subject.dir, 'folhas')
  const visualRefs = subject.visualRefs ?? []
  const visualSheet = visualRefs.length
    ? await contactSheet(visualRefs.map(r => r.path), path.join(sheets, 'visual.jpg'), { cols: Math.min(3, visualRefs.length), width: 320, height: 180, firstNumber: 1 })
    : null
  const niche = await nicheSheet(subject, guide)
  const attachments = attach([
    ...(await frameSheets(subject.frames, sheets)).map((file, i) => ({ name: `Quadros do videoclipe, folha ${i + 1}`, file })),
    visualSheet ? { name: 'Referências do Visual deste clipe (numeradas)', file: visualSheet } : null,
    subject.characterSheet ? { name: 'Look do artista neste clipe: rosto e figurino obrigatórios', file: subject.characterSheet } : null,
    subject.bandSheet ? { name: 'BandSheet deste clipe: músicos e instrumentos certos', file: subject.bandSheet } : null,
    niche ? { name: NICHE_SHEET, file: niche } : null,
  ])
  const prompt = buildThumbDirectionPrompt({ context: subject.context, guide, title: subject.title, headline: thumbHeadline(subject), frames: subject.frames, visualRefs, images: attachments.map(a => a.name), ...options })
  const { data } = await runReleaseAi(deps, { name: 'thumb-direction', schema: thumbDirectionSchema(options.only), images: attachments.map(a => a.file), prompt, ...(options.provider ? { provider: options.provider } : {}) })
  return readThumbDirections(data, { frames: subject.frames, visualRefs, title: subject.title, songName: subject.songName, artistName: subject.artistName, lyrics: subject.lyrics, only: options.only, usedFrames: options.usedFrames })
}

const LOOKS_KEY = 'thumbnail_looks:v1:'
/** Três propostas de quatro músicas: o que o público do canal ainda tem na tela. */
const LOOKS_KEPT = 12
type SavedLook = { song: string; proposal: string; look: ThumbLook }
function readLooks(channelId: string | null): SavedLook[] {
  if (!channelId) return []
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(LOOKS_KEY + channelId) as { value: string } | undefined
  try {
    const list: unknown = JSON.parse(row?.value ?? '[]')
    return Array.isArray(list) ? list.filter((l): l is SavedLook => Boolean(l?.look?.font) && typeof l.song === 'string') : []
  } catch { return [] }
}
function saveLooks(channelId: string | null, looks: readonly SavedLook[]): void {
  if (!channelId) return
  getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(LOOKS_KEY + channelId, JSON.stringify(looks.slice(-LOOKS_KEPT)))
  if (!requestDatabasePersistSoon()) getDb().persist()
}

export type ThumbPhotoReady = { proposal: ThumbProposal; concept: string; lettering: string; photo: string; problem?: string }
export async function layoutThumbs(subject: ThumbSubject, guide: ThumbGuide, photos: readonly ThumbPhotoReady[], deps: NeuralChatRuntimeDeps, provider?: AtlasAiProviderId | null): Promise<Record<string, ThumbLayout>> {
  const niche = await nicheSheet(subject, guide), saved = readLooks(subject.channelId), now = new Set<string>(photos.map(p => p.proposal))
  const recent = saved.filter(l => l.song !== subject.songName).map(l => l.look)
  const { data } = await runReleaseAi(deps, {
    name: 'thumb-layout', schema: thumbLayoutSchema(photos.map(p => p.proposal)), images: [...photos.map(p => p.photo), ...(niche ? [niche] : [])],
    prompt: buildThumbLayoutPrompt({ guide: thumbGuideBlock(guide), photos: photos.map(p => ({ id: p.proposal, concept: p.concept, lettering: p.lettering, problem: p.problem })), hasNiche: Boolean(niche), recent }),
    ...(provider ? { provider } : {}),
  })
  const layouts = photos.map((p, i) => [p.proposal, readThumbLayout(data[p.proposal], { lettering: p.lettering, kicker: subject.artistName }, guide.fonts[i % guide.fonts.length]!)] as const)
  const others = saved.filter(l => l.song === subject.songName && !now.has(l.proposal))
  const varied = varyLayouts(layouts, guide.fonts, recent, others.map(l => l.look))
  saveLooks(subject.channelId, [...saved.filter(l => l.song !== subject.songName), ...others, ...Object.entries(varied).map(([proposal, layout]) => ({ song: subject.songName, proposal, look: lookOf(layout) }))])
  return varied
}

export type ThumbRendered = { proposal: ThumbProposal; file: string; lettering: string }
/** Examina os arquivos finais, inteiros e no tamanho em que aparecem no celular. */
export async function reviewThumbs(subject: ThumbSubject, guide: ThumbGuide, thumbs: readonly ThumbRendered[], others: ReadonlyArray<{ concept: string; file: string }>, deps: NeuralChatRuntimeDeps, chosenProvider?: AtlasAiProviderId | null): Promise<Partial<Record<ThumbProposal, ThumbReview>>> {
  const sheets = path.join(subject.dir, 'folhas'), clip = subject.frames.slice(0, 9)
  const stageRef = !clip.length ? subject.visualRefs?.find(r => r.role === 'stage' || r.role === 'camera') : undefined
  const niche = await nicheSheet(subject, guide)
  const small = await contactSheet(thumbs.map(t => t.file), path.join(sheets, 'celular.jpg'), { cols: thumbs.length, width: 168, height: 94 })
  const attachments = attach([
    ...thumbs.map(t => ({ name: `THUMB ${t.proposal}`, file: t.file })),
    ...others.map((o, i) => ({ name: `Outra proposta em vigor ${i + 1}, só para comparar`, file: o.file })),
    subject.characterSheet ? { name: 'Look do artista neste clipe: rosto e figurino certos', file: subject.characterSheet } : null,
    subject.bandSheet ? { name: 'BandSheet deste clipe: músicos e instrumentos certos', file: subject.bandSheet } : null,
    clip.length ? { name: 'Quadros do videoclipe', file: await contactSheet(clip.map(f => f.path), path.join(sheets, 'clipe.jpg'), { cols: 3, width: 320, height: 180 }) }
      : stageRef ? { name: 'Cenário do Visual deste clipe', file: stageRef.path } : null,
    niche ? { name: NICHE_SHEET, file: niche } : null,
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
