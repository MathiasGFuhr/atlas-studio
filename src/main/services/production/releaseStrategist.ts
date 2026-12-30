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
import { RELEASE_DESCRIPTION_SCHEMA, RELEASE_RESEARCH_SCHEMA, RELEASE_TITLES_SCHEMA, buildReleaseDescriptionPrompt, buildReleaseResearchPrompt, buildReleaseTitlesPrompt, TITLE_POOL_PER_STRATEGY, contextBlock, normalizeReleaseDescription, normalizeReleaseResearch, normalizeReleaseTitles,
  type ReleaseContext, type ReleaseDescriptionReview, type ReleaseRecommendation, type ReleaseRejectedExample, type ReleaseResearch, type ReleaseResearchExample, type ReleaseStage, type ReleaseTexts, type ReleaseTitle } from '../../../shared/releasePackage'
import { EMPTY_RELEASE_EVIDENCE, RELEASE_TITLE_STRATEGIES, descriptionProblems, foldText, incompatibleGenreOf, missingGenreEvidence, normalizeFitVerdicts, normalizeReleaseProfile, normalizeReview, normalizeVotes, quotesLyrics, sameLine, sharesGenre, strategyLabel, titleProblems, type ReleaseProfile, type ReleaseTitleStrategy } from '../../../shared/releaseStrategy'
import { titleReferences, titleReferencesBlock, withoutChannel } from '../../../shared/titleReferenceLibrary'
import { RELEASE_AUDIENCE_SCHEMA, RELEASE_DESCRIPTION_REVIEW_SCHEMA, RELEASE_FIT_SCHEMA, RELEASE_PROFILE_SCHEMA, RELEASE_REVIEW_SCHEMA, buildReleaseAudiencePrompt, buildReleaseDescriptionReviewPrompt, buildReleaseFitPrompt, buildReleaseProfilePrompt, buildReleaseReviewPrompt } from '../../../shared/releaseStrategyPrompts'

/** Mude quando o perfil ou o filtro de gênero mudarem: invalida perfis e pesquisas salvos. */
const STRATEGY_VERSION = 1
const RESEARCH_TTL = 3 * 86_400_000
export const MIN_REFERENCES = 3
/** Canais reais que ensinam quem escreve. */
const LIBRARY_CHANNELS = 14, SHORTLIST_PER_STRATEGY = 3, GENERIC_PENALTY = 1.5
/** Cada rodada traz 25 propostas: uma reescrita basta, e uma terceira só entra se faltar o mínimo. */
const TITLE_REWRITES = 1
export const MIN_RELEASE_TITLES = 3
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
  const { data } = await runReleaseAi(deps, { name: 'release-review', schema: RELEASE_REVIEW_SCHEMA, prompt: buildReleaseReviewPrompt(facts(input), profile, research.examples.map(referenceLine), titles.map(t => ({ title: t.title, strategy: strategyLabel(t.strategy) ?? t.angle, reason: t.reason, ...(t.appeal?.takeaway ? { takeaway: t.appeal.takeaway } : {}) })), input.songName), ...(chosenProvider ? { provider: chosenProvider } : {}) })
  const reviews = (Array.isArray(data.reviews) ? data.reviews : []) as Array<Record<string, unknown> | null>
  if (!reviews.length) throw new Error('A revisão voltou vazia.')
  const best = (data.best && typeof data.best === 'object' ? data.best : {}) as Record<string, unknown>, chosen = titles[Number(best.number) - 1]
  return {
    // Título que o editor não avaliou conta como reprovado: nada chega à tela sem revisão.
    titles: titles.map((title, index) => ({ ...title, review: normalizeReview(reviews.find(r => Number(r?.number) === index + 1)) })),
    best: chosen && typeof best.reason === 'string' && best.reason.trim() ? { title: chosen.title, reason: best.reason.replace(/\s+/g, ' ').trim().slice(0, 500) } : null,
  }
}
/** Toda proposta fica numa das estratégias pedidas, mesmo quando a IA erra a etiqueta: vai para a que tem menos. */
function withStrategies(titles: ReleaseTitle[], wanted: readonly ReleaseTitleStrategy[]): ReleaseTitle[] {
  const count = new Map(wanted.map(id => [id, 0]))
  const take = (id: ReleaseTitleStrategy) => { count.set(id, count.get(id)! + 1); return id }
  const known = titles.map(title => title.strategy && count.has(title.strategy) ? { ...title, strategy: take(title.strategy) } : { ...title, strategy: undefined })
  return known.map(title => title.strategy ? title : { ...title, strategy: take([...count].sort((a, b) => a[1] - b[1])[0]![0]) })
}

/**
 * O público lê antes do editor: só os títulos, embaralhados, sem letra nem artista. O que ele entendeu mostra quando um
 * título engana, e a nota escolhe entre propostas parecidas. Ela não prevê cliques: em 88 pares de vídeos reais do mesmo
 * canal, a IA acertou o que rendeu mais em cerca de metade. Por isso nenhum título é reprovado só pela nota.
 */
async function voteTitles(input: StrategyInput, profile: ReleaseProfile, titles: ReleaseTitle[], deps: NeuralChatRuntimeDeps, chosenProvider?: AtlasAiProviderId | null): Promise<ReleaseTitle[]> {
  const entries = titles.map((title, own) => ({ shown: withoutChannel(title.title, input.artistName), own }))
    .map(entry => ({ ...entry, key: createHash('sha1').update(input.songName + entry.shown).digest('hex') })).sort((a, b) => a.key.localeCompare(b.key))
  const { data } = await runReleaseAi(deps, { name: 'release-audience', schema: RELEASE_AUDIENCE_SCHEMA, prompt: buildReleaseAudiencePrompt(profile, entries.map(e => e.shown)), ...(chosenProvider ? { provider: chosenProvider } : {}) })
  const votes = normalizeVotes(data, entries.length)
  if (!votes.size) throw new Error('A votação voltou vazia.')
  const voted = titles.map(title => ({ ...title }))
  entries.forEach((entry, index) => {
    const vote = votes.get(index)
    // Escolha do usuário: um título que serviria a outra música perde para um que só serve a esta.
    voted[entry.own]!.appeal = { click: vote ? Math.max(0, Math.round((vote.click - (vote.generic ? GENERIC_PENALTY : 0)) * 10) / 10) : 0, takeaway: vote?.takeaway ?? '' }
  })
  return voted
}
/** Público e editor pesam igual: são duas opiniões, e nenhuma prevê cliques. Sem votação, fica só o editor. */
const strength = (title: ReleaseTitle): number => title.appeal ? (title.appeal.click + (title.review?.score ?? 0)) / 2 : title.review?.score ?? 0

/** Etapa 3: muitas propostas, regras fixas, leitura às cegas, revisão de fidelidade e reescrita do que faltar. */
export async function writeTitles(input: StrategyInput, profile: ReleaseProfile, research: ReleaseResearch, master: string, rejectedTitles: readonly string[], deps: NeuralChatRuntimeDeps, progress: Progress, chosenProvider?: AtlasAiProviderId | null): Promise<{ titles: ReleaseTitle[]; recommended: ReleaseRecommendation; provider: string; limitations: string[] }> {
  const context = { ...input, profile }, limitations: string[] = [], order = RELEASE_TITLE_STRATEGIES.map(s => s.id)
  const evidence = evidenceOf(input)
  const genres = [...evidence.genres, profile.genre, profile.subgenre, ...profile.incompatibleGenres].filter(Boolean)
  const channels = titleReferences([...evidence.genres, profile.genre, profile.subgenre], input.language, `${input.artistName}|${input.songName}`, LIBRARY_CHANNELS), library = titleReferencesBlock(channels)
  // O próprio título anterior desta música também conta: "gerar de novo" pede ideias novas.
  const used = [...input.recentTitles, ...rejectedTitles, ...(input.learning?.rejected ?? [])]
  const rules = (item: ReleaseTitle, others: readonly ReleaseTitle[]) => {
    const found = titleProblems(item.title, { songName: input.songName, artistName: input.artistName, others: others.map(t => t.title), used, genres, lyrics: input.lyrics })
    const twin = input.lyrics && item.line ? others.find(t => t.line && sameLine(t.line, item.line!)) : undefined
    return twin && !found.length ? [`Sai do mesmo verso de “${twin.title}”. Parta de outro ponto da letra.`] : found
  }
  let approved: ReleaseTitle[] = [], spare: ReleaseTitle[] = [], best: ReleaseRecommendation | null = null, provider = '', reviewed = true, voted = true
  const reviewedFallbacks = new Map<string, ReleaseTitle>()
  let problems: Array<{ title: string; problems: string[] }> = []
  const complete = () => approved.length >= order.length || (approved.length >= order.length - 1 && approved.length + spare.length >= order.length)
  for (let round = 0; !complete() && (round <= TITLE_REWRITES || (round <= TITLE_REWRITES + 1 && approved.length + spare.length < MIN_RELEASE_TITLES)); round++) {
    const missing = order.filter(id => !approved.some(t => t.strategy === id))
    progress('texts')
    let written: ReleaseTitle[]
    try {
      const reply = await runReleaseAi(deps, { name: 'release-texts', schema: RELEASE_TITLES_SCHEMA, prompt: buildReleaseTitlesPrompt(context, master, research, rejectedTitles, { strategies: missing, accepted: approved.map(t => t.title), problems, library }), ...(chosenProvider ? { provider: chosenProvider } : {}) })
      provider = reply.provider; written = withStrategies(normalizeReleaseTitles(reply.data, missing.length * TITLE_POOL_PER_STRATEGY), missing)
    } catch (error) {
      // Com propostas já aprovadas ou suficientes no banco de revisadas, uma falha na reescrita não joga fora o que ficou bom.
      if (approved.length + spare.length + reviewedFallbacks.size < MIN_RELEASE_TITLES) throw error
      logger.warn('release.title_rewrite_failed', { error: errorText(error) }); break
    }
    problems = []
    let pool: ReleaseTitle[] = []
    for (const title of written) {
      const found = rules(title, approved)
      if (input.lyrics && title.line && !quotesLyrics(title.line, input.lyrics)) found.push(`Cita como apoio um trecho que não está na letra (“${title.line}”).`)
      if (found.length) problems.push({ title: title.title, problems: found }); else pool.push(title)
    }
    if (!pool.length) continue
    progress('review')
    try { pool = await voteTitles(input, profile, pool, deps, chosenProvider); voted = true } catch (error) {
      logger.warn('release.title_vote_failed', { error: errorText(error) }); voted = false
    }
    const shortlist: ReleaseTitle[] = []
    for (const title of [...pool].sort((a, b) => (b.appeal?.click ?? 0) - (a.appeal?.click ?? 0))) {
      const mates = shortlist.filter(t => t.strategy === title.strategy).length, found = rules(title, [...approved, ...shortlist])
      if (found.length) problems.push({ title: title.title, problems: found })
      else if (mates < SHORTLIST_PER_STRATEGY) shortlist.push(title)
    }
    if (!shortlist.length) continue
    let result: Reviewed
    try { result = await reviewTitles(input, profile, research, [...approved, ...shortlist], deps, chosenProvider) } catch (error) {
      logger.warn('release.title_review_failed', { error: errorText(error) })
      reviewed = false
      for (const title of shortlist) if (!approved.some(t => t.strategy === title.strategy)) approved.push(title)
      if (approved.length >= MIN_RELEASE_TITLES) break
      continue
    }
    // Quem já foi aprovado não volta a ser julgado: a nota nova só serve para comparar.
    const kept = new Set(approved.map(t => t.title))
    for (const item of result.titles.filter(t => !kept.has(t.title)).sort((a, b) => strength(b) - strength(a))) {
      if (item.review!.approved) { if (approved.some(t => t.strategy === item.strategy)) spare.push(item); else approved.push(item); continue }
      const key = foldText(item.title), previous = reviewedFallbacks.get(key)
      if (!previous || strength(item) > strength(previous)) reviewedFallbacks.set(key, item)
      problems.push({ title: item.title, problems: item.review!.problems })
    }
    best = result.best
  }
  // Uma segunda opção forte da mesma estratégia vale mais que uma vaga vazia.
  const selected = [...approved]
  for (const item of spare.sort((a, b) => strength(b) - strength(a))) if (selected.length < order.length && !rules(item, selected).length) selected.push(item)
  const approvedCount = selected.length
  let supplemented = 0
  if (selected.length < MIN_RELEASE_TITLES && reviewedFallbacks.size > 0) {
    const hasUnsupported = (item: ReleaseTitle) => Boolean(item.review?.problems.some(p => p.startsWith('Afirma algo que os dados não sustentam')))
    const ranked = [...reviewedFallbacks.values()].sort((a, b) => Number(hasUnsupported(a)) - Number(hasUnsupported(b)) || strength(b) - strength(a))
    // Prioriza estratégias ainda não presentes, depois completa pelas maiores notas dentro das regras fixas.
    for (const preferDistinctStrategy of [true, false]) {
      for (const candidate of ranked) {
        if (selected.length >= MIN_RELEASE_TITLES) break
        if (preferDistinctStrategy && selected.some(t => t.strategy === candidate.strategy)) continue
        if (rules(candidate, selected).length) continue
        selected.push(candidate)
        supplemented++
      }
    }
  }
  if (!selected.length) {
    throw new Error(`Nenhum título passou na revisão desta vez${problems[0] ? ` (${problems[0].problems[0]})` : ''}. Nada foi alterado. Gere de novo.`)
  }
  if (selected.length < MIN_RELEASE_TITLES) {
    throw new Error(`Não foi possível montar o mínimo de ${MIN_RELEASE_TITLES} títulos válidos${problems[0] ? ` (${problems[0].problems[0]})` : ''}. Nada foi alterado. Gere de novo.`)
  }
  // A ordem na tela é a da força, com a recomendada primeiro.
  const titles = [...selected].sort((a, b) => strength(b) - strength(a))
  if (!reviewed) limitations.push('A revisão editorial dos títulos não respondeu. Eles passaram só pelas regras fixas; confira com mais atenção.')
  else if (supplemented > 0) limitations.push(`Só ${approvedCount} de ${order.length} títulos passaram na revisão editorial; completamos para o mínimo de ${MIN_RELEASE_TITLES} opções com as mais bem avaliadas pelas regras fixas.`)
  else if (titles.length < order.length) limitations.push(`Só ${titles.length} de ${order.length} títulos passaram na revisão. Os demais foram reprovados, e não preenchidos com opções fracas.`)
  if (!voted) limitations.push('A leitura às cegas dos títulos não respondeu. A ordem vale só pela revisão editorial.')
  const top = titles.find(t => t.review?.approved) ?? titles[0]!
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
