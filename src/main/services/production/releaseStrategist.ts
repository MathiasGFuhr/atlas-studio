import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import type { AtlasAiProviderId } from '../../../shared/ai/providers'
import { logger } from '../logging/logger'
import { providerSupportsNativeWebSearch } from './atlasAiCatalog'
import { runReleaseAi, verifyYoutubeExamples } from './releaseAi'
import { downloadThumbnails, enrichYoutubeExamples, type EnrichedExample } from './youtubeSignals'
import { formatYoutubeSearchCandidatesForPrompt, searchYoutubePublic } from './youtubePublicSearch'
import { RELEASE_DESCRIPTION_SCHEMA, RELEASE_RESEARCH_SCHEMA, RELEASE_TITLES_SCHEMA, buildReleaseDescriptionPrompt, buildReleaseResearchPrompt, buildReleaseTitlesPrompt, contextBlock, normalizeReleaseDescription, normalizeReleaseResearch, normalizeReleaseTitles,
  type ReleaseContext, type ReleaseDescriptionReview, type ReleaseRecommendation, type ReleaseRejectedExample, type ReleaseResearch, type ReleaseResearchExample, type ReleaseStage, type ReleaseTexts, type ReleaseTitle } from '../../../shared/releasePackage'
import { EMPTY_RELEASE_EVIDENCE, RELEASE_TITLE_STRATEGIES, descriptionProblems, incompatibleGenreOf, missingGenreEvidence, normalizeFitVerdicts, normalizeReleaseProfile, normalizeReview, sharesGenre, strategyLabel, titleProblems, type ReleaseProfile, type ReleaseTitleStrategy } from '../../../shared/releaseStrategy'
import { RELEASE_DESCRIPTION_REVIEW_SCHEMA, RELEASE_FIT_SCHEMA, RELEASE_PROFILE_SCHEMA, RELEASE_REVIEW_SCHEMA, buildReleaseDescriptionReviewPrompt, buildReleaseFitPrompt, buildReleaseProfilePrompt, buildReleaseReviewPrompt } from '../../../shared/releaseStrategyPrompts'

/** Mude quando o perfil ou o filtro de gênero mudarem: invalida perfis e pesquisas salvos. */
const STRATEGY_VERSION = 1
const RESEARCH_TTL = 3 * 86_400_000
export const MIN_REFERENCES = 3
/** Quantas vezes o que foi reprovado volta para ser reescrito. */
const REWRITES = 2

export type StrategyInput = ReleaseContext & { language: string }
type Progress = (stage: ReleaseStage) => void
const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error)
const evidenceOf = (input: ReleaseContext) => input.evidence ?? EMPTY_RELEASE_EVIDENCE
const notesOf = (input: ReleaseContext): string[] => [input.channelDescription ?? '', input.projectDescription ?? '', input.artistNotes ?? '', input.musicalStyleNotes ?? '', input.equipmentNotes ?? '']
/** O contexto com o perfil é montado à parte: nas revisões ele já entra separado. */
const facts = (input: ReleaseContext): string => contextBlock({ ...input, profile: null })

export function releaseProfileKey(input: StrategyInput): string {
  const { credits: _credits, ...evidence } = evidenceOf(input)
  return createHash('sha256').update(JSON.stringify([STRATEGY_VERSION, input.songName, input.artistName, input.language, evidence, notesOf(input)])).digest('hex').slice(0, 24)
}

/** Etapa 1: entender a música antes de pesquisar. Sem base para o gênero, para e pede o dado que falta. */
export async function buildProfile(input: StrategyInput, saved: ReleaseProfile | null, deps: NeuralChatRuntimeDeps, provider?: AtlasAiProviderId | null): Promise<ReleaseProfile> {
  const evidence = evidenceOf(input), missing = missingGenreEvidence(evidence, notesOf(input))
  if (missing) throw new Error(missing)
  const key = releaseProfileKey(input)
  if (saved?.key === key) return saved
  const appearance = input.artistNotes?.trim() ? `\nQUEM É O ARTISTA (ficha cadastrada, só para entender a personagem): ${input.artistNotes.trim().slice(0, 600)}` : ''
  const { data, provider: usedProvider } = await runReleaseAi(deps, { name: 'release-profile', schema: RELEASE_PROFILE_SCHEMA, prompt: buildReleaseProfilePrompt(facts(input) + appearance, input.languageBlock), ...(provider ? { provider } : {}) })
  const profile = normalizeReleaseProfile(data, evidence, { songName: input.songName, artistName: input.artistName, language: input.language, provider: usedProvider, key })
  if (profile.genreConfidence === 'low') throw new Error(`O Atlas não conseguiu confirmar o gênero desta música${profile.genre ? ` (o palpite foi ${profile.genre})` : ''}. Informe o gênero do cantor em Perfil musical, aqui no pacote, e gere de novo.`)
  return profile
}

type Judged = { accepted: ReleaseResearchExample[]; rejected: ReleaseRejectedExample[]; judgeFailed: boolean }
/** Confere se cada referência é do mesmo público. Existir no YouTube não basta. */
async function judgeReferences(profile: ReleaseProfile, examples: EnrichedExample[], deps: NeuralChatRuntimeDeps, provider?: AtlasAiProviderId | null): Promise<Judged> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-release-refs-'))
  let verdicts: ReturnType<typeof normalizeFitVerdicts> | null = null
  try {
    const thumbs = await downloadThumbnails(examples, folder)
    const ask = async (images: string[], numbers: number[]) => normalizeFitVerdicts((await runReleaseAi(deps, { name: 'release-fit', schema: RELEASE_FIT_SCHEMA, prompt: buildReleaseFitPrompt(profile, examples, numbers), ...(images.length ? { images } : {}), ...(provider ? { provider } : {}) })).data, examples.length)
    try { verdicts = await ask(thumbs.files, thumbs.numbers) } catch (error) {
      logger.warn('release.reference_judge_failed', { withImages: thumbs.files.length, error: errorText(error) })
      if (thumbs.files.length) verdicts = await ask([], []).catch(() => null)
    }
  } finally { fs.rmSync(folder, { recursive: true, force: true }) }
  const accepted: ReleaseResearchExample[] = [], rejected: ReleaseRejectedExample[] = []
  examples.forEach((example, index) => {
    const { about, ...reference } = example, verdict = verdicts?.get(index)
    // O gênero declarado por quem pesquisou não entra na prova: foi ele que errou no caso original.
    const evidence = { title: example.title, channel: example.channel, keywords: example.keywords, about }
    const conflict = incompatibleGenreOf(evidence, profile)
    const matches = sharesGenre([example.title, example.channel, ...(example.keywords ?? []), about ?? ''].join(' . '), profile)
    const reason = conflict ? `É de ${conflict}, outro público.` : verdicts ? (!verdict ? 'Não foi avaliada, então ficou de fora.' : verdict.fit === 'incompatible' ? verdict.reason || 'É de outro público.' : null) : matches ? null : 'Nada no vídeo confirma o gênero desta música.'
    if (reason) rejected.push({ title: example.title, channel: example.channel, url: example.url, reason })
    else accepted.push({ ...reference, fit: verdict && verdict.fit !== 'incompatible' ? verdict.fit : 'same', ...(verdict?.reason ? { fitReason: verdict.reason } : {}), ...(verdict?.thumbnail ? { thumbnail: verdict.thumbnail } : {}) })
  })
  return { accepted, rejected, judgeFailed: verdicts === null }
}

export const researchIsFresh = (saved: ReleaseResearch | null, profileKey: string, now = Date.now()): saved is ReleaseResearch =>
  Boolean(saved && saved.profileKey === profileKey && now - Date.parse(saved.checkedAt) < RESEARCH_TTL && saved.descriptionPatterns?.length)

/** Etapa 2: pesquisa guiada pelo perfil, conferida no YouTube e filtrada por gênero. Uma segunda busca corrige a primeira. */
export async function researchReferences(input: StrategyInput, profile: ReleaseProfile, deps: NeuralChatRuntimeDeps, chosenProvider?: AtlasAiProviderId | null): Promise<{ research: ReleaseResearch; limitations: string[] }> {
  const context = { ...input, profile }, limitations: string[] = []
  const nativeWeb = providerSupportsNativeWebSearch(deps, chosenProvider)
  let accepted: ReleaseResearchExample[] = [], rejected: ReleaseRejectedExample[] = [], found: ReturnType<typeof normalizeReleaseResearch> | null = null, provider = '', judged = true
  for (let round = 0; round < 2 && accepted.length < MIN_REFERENCES; round++) {
    let prompt = buildReleaseResearchPrompt(context, round ? { rejected, accepted } : undefined)
    if (!nativeWeb) {
      const queries = round === 0
        ? (profile.searchQueries.length ? profile.searchQueries : [`${profile.genre} ${profile.subgenre} official music video`.trim(), `${profile.genre} ${input.language} song`.trim()])
        : [`${profile.genre} ${profile.subgenre} music video`.trim(), ...profile.comparableArtists.slice(0, 3).map(c => `${c} official video`)]
      const candidates = await searchYoutubePublic(queries, { maxPerQuery: 8, maxTotal: 20 })
      const block = formatYoutubeSearchCandidatesForPrompt(candidates)
      if (block) prompt = `${prompt}\n\n${block}`
    }
    const reply = await runReleaseAi(deps, {
      name: 'release-research',
      schema: RELEASE_RESEARCH_SCHEMA,
      prompt,
      ...(nativeWeb ? { webSearch: true } : {}),
      ...(chosenProvider ? { provider: chosenProvider } : {}),
    })
    provider = reply.provider
    const known = new Set([...accepted, ...rejected].map(e => e.url)), current = normalizeReleaseResearch(reply.data)
    // Os padrões da última busca valem: a primeira pode tê-los tirado do gênero errado.
    if (current.patterns.length || !found) found = current
    const fresh = (await verifyYoutubeExamples(current.candidates)).filter(e => !known.has(e.url))
    if (!fresh.length) continue
    const verdict = await judgeReferences(profile, await enrichYoutubeExamples(fresh), deps, chosenProvider)
    accepted = [...accepted, ...verdict.accepted]; rejected = [...rejected, ...verdict.rejected]
    judged = judged && !verdict.judgeFailed
    if (verdict.judgeFailed) limitations.push('A IA não conferiu o gênero das referências; valeu só a checagem por palavras-chave do YouTube.')
  }
  const genre = [profile.genre, profile.subgenre].filter(Boolean).join(' / ')
  if (accepted.length < MIN_REFERENCES) throw new Error(rejected.length
    ? `A pesquisa só encontrou ${accepted.length} de ${MIN_REFERENCES} vídeos compatíveis com ${genre}; ${rejected.length} foram recusados por serem de outro público. Nada foi alterado. Confira o gênero em Perfil musical e tente de novo.`
    : 'A pesquisa não encontrou vídeos suficientes que existam no YouTube. Nada foi alterado. Tente novamente.')
  if (!found?.patterns.length) throw new Error('A pesquisa não trouxe padrões de título para este gênero. Nada foi alterado. Tente novamente.')
  if (!accepted.some(e => e.views !== undefined)) limitations.push('O YouTube não informou as visualizações das referências nesta consulta.')
  // Desempenho relativo ao próprio canal primeiro: um canal pequeno que estourou ensina mais que um gigante no normal dele.
  const examples = [...accepted].sort((a, b) => Number(b.fit === 'same') - Number(a.fit === 'same') || (b.channelRatio ?? 0) - (a.channelRatio ?? 0) || (b.perDay ?? 0) - (a.perDay ?? 0))
  return { limitations: [...new Set(limitations)], research: { examples, patterns: found.patterns, avoid: found.avoid, descriptionPatterns: found.descriptionPatterns, descriptionAvoid: found.descriptionAvoid, provider, checkedAt: new Date().toISOString(),
    // Sem a conferência da IA, a pesquisa serve só para esta geração: a próxima refaz.
    ...(judged ? { profileKey: profile.key } : {}), queries: profile.searchQueries, rejected: rejected.slice(0, 15) } }
}

const referenceLine = (e: ReleaseResearchExample): string => `"${e.title}" (${e.channel})`
type Reviewed = { titles: ReleaseTitle[]; best: ReleaseRecommendation | null }
async function reviewTitles(input: StrategyInput, profile: ReleaseProfile, research: ReleaseResearch, titles: ReleaseTitle[], deps: NeuralChatRuntimeDeps, chosenProvider?: AtlasAiProviderId | null): Promise<Reviewed> {
  const { data } = await runReleaseAi(deps, { name: 'release-review', schema: RELEASE_REVIEW_SCHEMA, prompt: buildReleaseReviewPrompt(facts(input), profile, research.examples.map(referenceLine), titles.map(t => ({ title: t.title, strategy: strategyLabel(t.strategy) ?? t.angle, reason: t.reason })), input.songName), ...(chosenProvider ? { provider: chosenProvider } : {}) })
  const reviews = (Array.isArray(data.reviews) ? data.reviews : []) as Array<Record<string, unknown> | null>
  if (!reviews.length) throw new Error('A revisão voltou vazia.')
  const best = (data.best && typeof data.best === 'object' ? data.best : {}) as Record<string, unknown>, chosen = titles[Number(best.number) - 1]
  return {
    // Título que o editor não avaliou conta como reprovado: nada chega à tela sem revisão.
    titles: titles.map((title, index) => ({ ...title, review: normalizeReview(reviews.find(r => Number(r?.number) === index + 1)) })),
    best: chosen && typeof best.reason === 'string' && best.reason.trim() ? { title: chosen.title, reason: best.reason.replace(/\s+/g, ' ').trim().slice(0, 500) } : null,
  }
}
/** Garante uma estratégia por título, mesmo quando a IA repete ou esquece a etiqueta. */
function withStrategies(titles: ReleaseTitle[], wanted: readonly ReleaseTitleStrategy[]): ReleaseTitle[] {
  const free = new Set(wanted)
  const labelled = titles.map(title => title.strategy && free.delete(title.strategy) ? title : { ...title, strategy: undefined })
  const rest = [...free]
  return labelled.flatMap(title => { const strategy = title.strategy ?? rest.shift(); return strategy ? [{ ...title, strategy }] : [] })
}

/** Etapa 3: cinco propostas, regras fixas, revisão por outro papel e reescrita só do que foi reprovado. */
export async function writeTitles(input: StrategyInput, profile: ReleaseProfile, research: ReleaseResearch, master: string, rejectedTitles: readonly string[], deps: NeuralChatRuntimeDeps, progress: Progress, chosenProvider?: AtlasAiProviderId | null): Promise<{ titles: ReleaseTitle[]; recommended: ReleaseRecommendation; provider: string; limitations: string[] }> {
  const context = { ...input, profile }, limitations: string[] = [], order = RELEASE_TITLE_STRATEGIES.map(s => s.id)
  // O próprio título anterior desta música também conta: "gerar de novo" pede ideias novas.
  const used = [...input.recentTitles, ...rejectedTitles, ...(input.learning?.rejected ?? [])]
  let approved: ReleaseTitle[] = [], best: ReleaseRecommendation | null = null, provider = '', reviewed = true
  let problems: Array<{ title: string; problems: string[] }> = []
  for (let round = 0; round <= REWRITES && approved.length < order.length; round++) {
    const missing = order.filter(id => !approved.some(t => t.strategy === id))
    progress('texts')
    let written: ReleaseTitle[]
    try {
      const reply = await runReleaseAi(deps, { name: 'release-texts', schema: RELEASE_TITLES_SCHEMA, prompt: buildReleaseTitlesPrompt(context, master, research, rejectedTitles, { strategies: missing, accepted: approved.map(t => t.title), problems }), ...(chosenProvider ? { provider: chosenProvider } : {}) })
      provider = reply.provider; written = withStrategies(normalizeReleaseTitles(reply.data), missing)
    } catch (error) {
      // Com propostas já aprovadas, uma falha na reescrita não joga fora o que ficou bom.
      if (!approved.length) throw error
      logger.warn('release.title_rewrite_failed', { error: errorText(error) }); break
    }
    const candidates: ReleaseTitle[] = []
    problems = []
    for (const title of written) {
      const found = titleProblems(title.title, { songName: input.songName, artistName: input.artistName, others: [...approved, ...candidates].map(t => t.title), used })
      if (found.length) problems.push({ title: title.title, problems: found }); else candidates.push(title)
    }
    if (!candidates.length) continue
    progress('review')
    let result: Reviewed
    try { result = await reviewTitles(input, profile, research, [...approved, ...candidates], deps, chosenProvider) } catch (error) {
      logger.warn('release.title_review_failed', { error: errorText(error) })
      reviewed = false; approved = [...approved, ...candidates]; break
    }
    // Quem já foi aprovado não volta a ser julgado: a nota nova só serve para comparar.
    const kept = new Set(approved.map(t => t.title))
    approved = result.titles.filter(t => kept.has(t.title) || t.review!.approved).map(t => approved.find(a => a.title === t.title) ?? t)
    problems.push(...result.titles.filter(t => !kept.has(t.title) && !t.review!.approved).map(t => ({ title: t.title, problems: t.review!.problems })))
    best = result.best
  }
  if (!approved.length) throw new Error(`Nenhum título passou na revisão desta vez${problems[0] ? ` (${problems[0].problems[0]})` : ''}. Nada foi alterado. Gere de novo.`)
  const titles = [...approved].sort((a, b) => order.indexOf(a.strategy!) - order.indexOf(b.strategy!))
  if (!reviewed) limitations.push('A revisão editorial dos títulos não respondeu. Eles passaram só pelas regras fixas; confira com mais atenção.')
  else if (titles.length < order.length) limitations.push(`Só ${titles.length} de ${order.length} títulos passaram na revisão. Os demais foram reprovados, e não preenchidos com opções fracas.`)
  const top = titles.find(t => t.title === best?.title) ?? [...titles].sort((a, b) => (b.review?.score ?? 0) - (a.review?.score ?? 0))[0]!
  return { titles, provider, limitations, recommended: { title: top.title, reason: top.title === best?.title ? best.reason : top.review?.why || top.reason } }
}

type DescriptionParts = Pick<ReleaseTexts, 'description' | 'about' | 'invite' | 'hashtags' | 'tags'>
/** Etapa 4: a descrição nasce do título escolhido e passa pela mesma revisão. O que restar de problema aparece na tela. */
export async function writeDescription(input: StrategyInput, profile: ReleaseProfile, research: ReleaseResearch, request: { title: string; rejectedDescriptions: readonly string[] }, deps: NeuralChatRuntimeDeps, progress: Progress, chosenProvider?: AtlasAiProviderId | null): Promise<{ parts: DescriptionParts; review: ReleaseDescriptionReview; provider: string; limitations: string[] }> {
  const context = { ...input, profile }
  let best: { parts: DescriptionParts; problems: string[]; provider: string } | null = null, reviewed = true
  for (let round = 0; round <= REWRITES; round++) {
    progress('description')
    let parts: DescriptionParts, provider: string
    try {
      const reply = await runReleaseAi(deps, { name: 'release-description', schema: RELEASE_DESCRIPTION_SCHEMA, prompt: buildReleaseDescriptionPrompt(context, research, { ...request, ...(best ? { problems: best.problems, previous: [best.parts.description, best.parts.about, best.parts.invite].filter(Boolean).join('\n\n') } : {}) }), ...(chosenProvider ? { provider: chosenProvider } : {}) })
      provider = reply.provider; parts = normalizeReleaseDescription(reply.data, { songName: input.songName, artistName: input.artistName })
    } catch (error) {
      if (!best) throw error
      logger.warn('release.description_rewrite_failed', { error: errorText(error) }); break
    }
    let problems = descriptionProblems(parts, { songName: input.songName, artistName: input.artistName, profile })
    progress('review')
    try {
      const { data } = await runReleaseAi(deps, { name: 'release-description-review', schema: RELEASE_DESCRIPTION_REVIEW_SCHEMA, prompt: buildReleaseDescriptionReviewPrompt(facts(input), profile, request.title, [parts.description, parts.about, parts.invite].filter(Boolean).join('\n\n')), ...(chosenProvider ? { provider: chosenProvider } : {}) })
      const review = normalizeReview(data)
      if (!review.approved) problems = [...problems, ...review.problems]
      reviewed = true
    } catch (error) { logger.warn('release.description_review_failed', { error: errorText(error) }); reviewed = false }
    if (!best || problems.length < best.problems.length) best = { parts, problems, provider }
    if (!problems.length) break
  }
  return { parts: best!.parts, provider: best!.provider, review: { approved: reviewed && !best!.problems.length, problems: [...new Set(best!.problems)].slice(0, 6) },
    limitations: reviewed ? [] : ['A revisão editorial da descrição não respondeu. Ela passou só pelas regras fixas; confira com mais atenção.'] }
}
