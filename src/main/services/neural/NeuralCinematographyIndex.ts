import type {
  NeuralApplicationLayer,
  NeuralCinematographyKnowledge,
  NeuralEnergyLevel,
  NeuralFramingType,
  NeuralMusicalTrigger,
  NeuralRecommendedEngine,
} from '../../../shared/neural/cinematography'
import type { NeuralMemoryCard, NeuralMemoryScope } from '../../../shared/neural/contracts'

/**
 * Índice local multi-facetado + embeddings semânticos locais (0 tokens, 0 rede, 0 dependências externas).
 *
 * - Constrói um vetor normalizado de 128 dimensões combinando:
 *   1) Expansão semântica bilíngue PT/EN de termos cinematográficos e musicais;
 *   2) Projeção de facetas estruturadas (instrumento, enquadramento, energia, emoção, gatilho musical, motor);
 *   3) Trigramas de caracteres com hashing determinístico (FNV-1a) para capturar flexões e sinônimos parciais.
 * - Mantém índices invertidos por instrumento, enquadramento, gênero, energia, emoção, contexto musical e aplicação.
 * - Permite classificar, filtrar, pontuar e verificar suficiência local ANTES de acionar modelos externos.
 */

const EMBEDDING_DIM = 128

const CONCEPT_SYNONYMS: Record<string, readonly string[]> = {
  drums: ['bateria', 'baterista', 'pratos', 'caixa', 'baquetas', 'virada', 'drum', 'drummer', 'cymbals', 'snare', 'drum_fill'],
  guitar: ['guitarra', 'guitarrista', 'riff', 'solo', 'braço', 'trastes', 'palheta', 'electric_guitar', 'guitar_solo'],
  acoustic_guitar: ['violao', 'violonista', 'dedilhado', 'acustico', 'acoustic', 'strumming'],
  bass: ['baixo', 'baixista', 'groove', 'bassist', 'bass_solo'],
  keyboard: ['teclado', 'tecladista', 'piano', 'pianista', 'sintetizador', 'organ', 'keys', 'synth'],
  vocals: ['cantor', 'cantora', 'vocal', 'voz', 'microfone', 'lipsync', 'cantando', 'singer', 'microphone', 'lead_vocal'],
  crowd: ['plateia', 'publico', 'fas', 'multidao', 'maos', 'palmas', 'coro', 'audience', 'crowd', 'fans', 'clapping'],
  stage_lights: ['luz', 'luzes', 'feixes', 'iluminacao', 'neblina', 'haze', 'contraluz', 'bokeh', 'stage', 'palco', 'lighting'],
  drum_fill: ['virada', 'virada de bateria', 'fill', 'explosao', 'transicao', 'buildup'],
  climax: ['climax', 'apice', 'epico', 'refrao final', 'explosivo', 'explosive', 'peak', 'anthem'],
  intimate: ['intimista', 'emocao', 'emoção', 'lagrima', 'olhos', 'calmo', 'suave', 'pausa', 'respiro', 'close', 'macro', 'profile'],
  rear_diagonal: ['atras', 'traseiro', 'diagonal', 'costas do baterista', 'behind', 'rear', 'over_the_shoulder'],
  wide_shot: ['aberto', 'geral', 'amplo', 'estabelecer', 'palco inteiro', 'arena', 'wide', 'establishing'],
  close_up: ['close', 'rosto', 'expressao', 'olhos', 'perfil', 'tight', 'portrait'],
  atlas_flow: ['atmosferico', 'emocional', 'sem batida', 'flow', 'veo', 'reaction', 'reacao'],
  comfy_audio2: ['batida', 'ritmo', 'beat', 'sincronizado', 'instrumental', 'audio 2', 'comfy', 'ltx'],
}

const STOPWORDS = new Set(
  'uma umas uns para pelo pela com sem que por dos das nos nas como esta este esse essa meu minha muito mais sobre quero pode fazer isso aqui tem sao pra pro the and for with from this that have please make would should about'.split(
    ' ',
  ),
)

export function normalizeCinematographyToken(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function addHashedFeature(vec: Float32Array, feature: string, weight: number): void {
  const h = fnv1a32(feature)
  const idx = h % EMBEDDING_DIM
  const sign = (h & 0x80000000) === 0 ? 1 : -1
  vec[idx] = (vec[idx] ?? 0) + sign * weight
}

function expandConcepts(normalizedText: string): string[] {
  const expanded: string[] = []
  for (const [concept, aliases] of Object.entries(CONCEPT_SYNONYMS)) {
    if (normalizedText.includes(concept) || aliases.some((alias) => normalizedText.includes(alias))) {
      expanded.push(concept)
    }
  }
  return expanded
}

/** Gera vetor semântico local L2-normalizado de 128 dimensões (determinístico, 0 tokens). */
export function buildLocalSemanticEmbedding(text: string, facets: string[] = []): Float32Array {
  const vec = new Float32Array(EMBEDDING_DIM)
  const norm = normalizeCinematographyToken(text)
  const words = norm.split(' ').filter((w) => w.length >= 2 && !STOPWORDS.has(w))

  for (const word of words) {
    addHashedFeature(vec, `w:${word}`, 1.0)
    if (word.length >= 4) {
      for (let i = 0; i <= word.length - 3; i += 1) {
        addHashedFeature(vec, `g:${word.slice(i, i + 3)}`, 0.35)
      }
    }
  }
  for (const concept of expandConcepts(norm)) {
    addHashedFeature(vec, `c:${concept}`, 1.6)
  }
  for (const facet of facets) {
    const clean = normalizeCinematographyToken(facet)
    if (clean) addHashedFeature(vec, `f:${clean}`, 2.0)
  }

  let magSq = 0
  for (let i = 0; i < EMBEDDING_DIM; i += 1) {
    const v = vec[i] ?? 0
    magSq += v * v
  }
  if (magSq > 0) {
    const invMag = 1 / Math.sqrt(magSq)
    for (let i = 0; i < EMBEDDING_DIM; i += 1) {
      vec[i] = (vec[i] ?? 0) * invMag
    }
  }
  return vec
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length)
  let dot = 0
  for (let i = 0; i < len; i += 1) {
    dot += (a[i] ?? 0) * (b[i] ?? 0)
  }
  return Math.max(-1, Math.min(1, dot))
}

export interface IndexedCinematographyEntry {
  id: string
  title: string
  category: string
  text: string
  scope: NeuralMemoryScope
  status: 'candidate' | 'confirmed'
  updatedAt: string
  knowledge: NeuralCinematographyKnowledge | null
  embedding: Float32Array
  instruments: string[]
  framings: NeuralFramingType[]
  genres: string[]
  energies: NeuralEnergyLevel[]
  emotions: string[]
  contexts: NeuralMusicalTrigger[]
  application: NeuralApplicationLayer | null
  recommendedEngine: NeuralRecommendedEngine | null
}

export interface NeuralCinematographyLocalIndex {
  entries: IndexedCinematographyEntry[]
  byInstrument: Map<string, string[]>
  byFraming: Map<string, string[]>
  byGenre: Map<string, string[]>
  byEnergy: Map<string, string[]>
  byEmotion: Map<string, string[]>
  byMusicalContext: Map<string, string[]>
  byApplication: Map<string, string[]>
}

export interface CinematographySearchQuery {
  text?: string
  trigger?: NeuralMusicalTrigger
  energy?: NeuralEnergyLevel
  instruments?: string[]
  emotions?: string[]
  genre?: string | null
  application?: NeuralApplicationLayer
  preferredEngine?: NeuralRecommendedEngine
  excludeFramings?: NeuralFramingType[]
  recentMemoryUsage?: Map<string, number>
  feedbackBiasByMemory?: Map<string, number>
  feedbackBiasByFraming?: Map<string, number>
  topK?: number
}

export interface CinematographySearchHit {
  entry: IndexedCinematographyEntry
  score: number
  semanticScore: number
  facetScore: number
  diversityAdjustment: number
  feedbackAdjustment: number
  matchedFacets: string[]
}

function inferFacetsFromCardText(card: NeuralMemoryCard): {
  instruments: string[]
  framings: NeuralFramingType[]
  energies: NeuralEnergyLevel[]
  contexts: NeuralMusicalTrigger[]
  emotions: string[]
  application: NeuralApplicationLayer | null
  recommendedEngine: NeuralRecommendedEngine | null
} {
  const hay = normalizeCinematographyToken(`${card.title} ${card.category} ${card.text}`)
  const instruments: string[] = []
  for (const inst of ['drums', 'guitar', 'acoustic_guitar', 'bass', 'keyboard', 'vocals', 'crowd', 'stage_lights']) {
    const aliases = CONCEPT_SYNONYMS[inst] ?? []
    if (hay.includes(inst) || aliases.some((a) => hay.includes(a))) instruments.push(inst)
  }
  const framings: NeuralFramingType[] = []
  if (/\b(macro|olhos|extremo)\b/.test(hay)) framings.push('extreme_close_up')
  if (/\b(close|perfil|rosto)\b/.test(hay)) framings.push('close_up')
  if (/\b(over the shoulder|ombro|antebraco)\b/.test(hay)) framings.push('over_the_shoulder')
  if (/\b(atras|traseiro|diagonal)\b/.test(hay)) framings.push('rear_diagonal')
  if (/\b(aberto|geral|amplo|grua|show de luzes)\b/.test(hay)) framings.push('wide_shot')
  if (/\b(silhueta|contraluz)\b/.test(hay)) framings.push('silhouette')
  if (/\b(detalhe|maos|dedilhado|baquetas)\b/.test(hay)) framings.push('detail_insert')

  const energies: NeuralEnergyLevel[] = []
  if (/\b(intimista|calmo|suave|pausa|respiro|lagrima)\b/.test(hay)) energies.push('low')
  if (/\b(medio|moderad|verso|estavel)\b/.test(hay)) energies.push('medium')
  if (/\b(alta|intenso|refrao|vibrando|pulando|palmas)\b/.test(hay)) energies.push('high')
  if (/\b(climax|epico|explosiv|virada)\b/.test(hay)) energies.push('explosive')

  const contexts: NeuralMusicalTrigger[] = []
  if (/\b(intro|abertura)\b/.test(hay)) contexts.push('intro')
  if (/\b(verso|estrofe)\b/.test(hay)) contexts.push('verse')
  if (/\b(refrao|coro)\b/.test(hay)) contexts.push('chorus')
  if (/\b(ponte|bridge)\b/.test(hay)) contexts.push('bridge')
  if (/\b(solo)\b/.test(hay)) contexts.push('solo')
  if (/\b(riff)\b/.test(hay)) contexts.push('riff')
  if (/\b(virada|bateria|pratos|caixa)\b/.test(hay)) contexts.push('drum_fill')
  if (/\b(pausa|respiro|silencio)\b/.test(hay)) contexts.push('pause')
  if (/\b(crescimento|crescente|buildup)\b/.test(hay)) contexts.push('buildup')
  if (/\b(climax|apice)\b/.test(hay)) contexts.push('climax')
  if (/\b(encerramento|final|outro)\b/.test(hay)) contexts.push('outro')
  if (/\b(instrumental|banda)\b/.test(hay)) contexts.push('instrumental')

  const emotions: string[] = []
  if (/\b(emocao|lagrima|intimista|olhos|peito)\b/.test(hay)) emotions.push('intimate')
  if (/\b(sorriso|euforia|alegria|vibrando|pulando)\b/.test(hay)) emotions.push('euphoric')
  if (/\b(epico|grandioso|luzes|arena)\b/.test(hay)) emotions.push('epic')
  if (/\b(energia|intenso|foco|garra)\b/.test(hay)) emotions.push('energetic')

  let recommendedEngine: NeuralRecommendedEngine | null = null
  let application: NeuralApplicationLayer | null = null
  if (/\b(comfy|audio 2|na batida|beat|sincronizad)\b/.test(hay)) {
    recommendedEngine = 'comfy_audio2'
    application = 'layerB_comfy_instrumental'
  } else if (/\b(atlas flow|veo 3|sem batida|atmosferic)\b/.test(hay)) {
    recommendedEngine = 'atlas_flow'
    application = 'layerB_flow_broll'
  } else if (/\b(camada a|lipsync|cantor)\b/.test(hay)) {
    recommendedEngine = 'lipsync_layer_a'
    application = 'layerA_lipsync'
  }

  return { instruments, framings, energies, contexts, emotions, application, recommendedEngine }
}

function pushInverted(map: Map<string, string[]>, key: string, id: string): void {
  const norm = normalizeCinematographyToken(key)
  if (!norm) return
  const list = map.get(norm)
  if (!list) {
    map.set(norm, [id])
  } else if (!list.includes(id)) {
    list.push(id)
  }
}

export function buildCinematographyLocalIndex(cards: NeuralMemoryCard[]): NeuralCinematographyLocalIndex {
  const index: NeuralCinematographyLocalIndex = {
    entries: [],
    byInstrument: new Map(),
    byFraming: new Map(),
    byGenre: new Map(),
    byEnergy: new Map(),
    byEmotion: new Map(),
    byMusicalContext: new Map(),
    byApplication: new Map(),
  }

  for (const card of cards) {
    const knowledge = card.cinematography ?? null
    const inferred = knowledge ? null : inferFacetsFromCardText(card)

    const instruments = knowledge
      ? knowledge.observed.instrumentsVisible.map(normalizeCinematographyToken).filter(Boolean)
      : inferred!.instruments
    const framings: NeuralFramingType[] = knowledge
      ? [knowledge.observed.framing]
      : inferred!.framings
    const genres = knowledge
      ? knowledge.inferred.musicalGenres.map(normalizeCinematographyToken).filter(Boolean)
      : ['all']
    const energies: NeuralEnergyLevel[] = knowledge
      ? Array.from(new Set([knowledge.observed.observedEnergy, ...knowledge.inferred.energyRange]))
      : inferred!.energies
    const emotions = knowledge
      ? knowledge.observed.emotionalTone.map(normalizeCinematographyToken).filter(Boolean)
      : inferred!.emotions
    const contexts: NeuralMusicalTrigger[] = knowledge
      ? knowledge.inferred.musicalTriggers
      : inferred!.contexts
    const application = knowledge ? knowledge.inferred.applicationLayer : inferred!.application
    const recommendedEngine = knowledge ? knowledge.inferred.recommendedEngine : inferred!.recommendedEngine

    const facetTokens = [
      ...instruments.map((x) => `inst:${x}`),
      ...framings.map((x) => `frame:${x}`),
      ...energies.map((x) => `energy:${x}`),
      ...emotions.map((x) => `emo:${x}`),
      ...contexts.map((x) => `ctx:${x}`),
      ...(application ? [`app:${application}`] : []),
      ...(recommendedEngine ? [`eng:${recommendedEngine}`] : []),
    ]
    const compositeText = knowledge
      ? [
          card.title,
          card.category,
          knowledge.techniqueSummary,
          knowledge.observed.framingLabel,
          knowledge.observed.cameraPosition,
          knowledge.observed.composition,
          knowledge.observed.subjectsAndActions,
          knowledge.observed.artistAudienceInteraction,
          knowledge.observed.lightingAndAtmosphere,
          knowledge.inferred.suggestedCameraMotion,
        ].join(' ')
      : `${card.title} ${card.category} ${card.text}`

    const entry: IndexedCinematographyEntry = {
      id: card.id,
      title: card.title,
      category: card.category,
      text: card.text,
      scope: card.scope,
      status: card.status,
      updatedAt: card.updatedAt,
      knowledge,
      embedding: buildLocalSemanticEmbedding(compositeText, facetTokens),
      instruments,
      framings,
      genres: genres.length > 0 ? genres : ['all'],
      energies,
      emotions,
      contexts,
      application,
      recommendedEngine,
    }
    index.entries.push(entry)

    for (const inst of entry.instruments) pushInverted(index.byInstrument, inst, entry.id)
    for (const fr of entry.framings) pushInverted(index.byFraming, fr, entry.id)
    for (const g of entry.genres) pushInverted(index.byGenre, g, entry.id)
    for (const e of entry.energies) pushInverted(index.byEnergy, e, entry.id)
    for (const emo of entry.emotions) pushInverted(index.byEmotion, emo, entry.id)
    for (const ctx of entry.contexts) pushInverted(index.byMusicalContext, ctx, entry.id)
    if (entry.application) pushInverted(index.byApplication, entry.application, entry.id)
  }

  return index
}

const SCOPE_WEIGHT: Record<NeuralMemoryScope, number> = {
  user: 0.08,
  artist: 0.16,
  project: 0.22,
}

/**
 * Consulta o índice local combinando facetas exatas + similaridade cosseno local +
 * variedade anti-repetição + feedback do usuário (0 tokens externos).
 */
export function queryCinematographyLocalIndex(
  index: NeuralCinematographyLocalIndex,
  query: CinematographySearchQuery,
): CinematographySearchHit[] {
  if (index.entries.length === 0) return []
  const topK = Math.max(1, Math.min(20, query.topK ?? 6))
  const normInstruments = (query.instruments ?? []).map(normalizeCinematographyToken).filter(Boolean)
  const normEmotions = (query.emotions ?? []).map(normalizeCinematographyToken).filter(Boolean)
  const normGenre = query.genre ? normalizeCinematographyToken(query.genre) : null

  const queryFacets = [
    ...normInstruments.map((x) => `inst:${x}`),
    ...(query.trigger ? [`ctx:${query.trigger}`] : []),
    ...(query.energy ? [`energy:${query.energy}`] : []),
    ...normEmotions.map((x) => `emo:${x}`),
    ...(query.application ? [`app:${query.application}`] : []),
    ...(query.preferredEngine ? [`eng:${query.preferredEngine}`] : []),
  ]
  const queryVec = buildLocalSemanticEmbedding(
    [query.text ?? '', query.trigger ?? '', query.energy ?? '', ...normInstruments, ...normEmotions].join(' '),
    queryFacets,
  )

  const hits: CinematographySearchHit[] = []
  for (const entry of index.entries) {
    if (entry.status !== 'confirmed') continue
    if (query.application && entry.application && entry.application !== query.application) {
      // Não mistura enquadramento exclusivo de LipSync em slot de B-roll ou vice-versa
      continue
    }

    const matchedFacets: string[] = []
    let facetScore = 0

    if (query.trigger && entry.contexts.includes(query.trigger)) {
      facetScore += 0.34
      matchedFacets.push(`contexto:${query.trigger}`)
    }
    if (query.energy && entry.energies.includes(query.energy)) {
      facetScore += 0.18
      matchedFacets.push(`energia:${query.energy}`)
    }
    if (normInstruments.length > 0) {
      const instMatches = normInstruments.filter((inst) => entry.instruments.includes(inst))
      if (instMatches.length > 0) {
        facetScore += Math.min(0.36, instMatches.length * 0.24)
        matchedFacets.push(...instMatches.map((i) => `instrumento:${i}`))
      } else if (
        entry.instruments.length > 0 &&
        !entry.instruments.includes('crowd') &&
        !entry.instruments.includes('stage_lights') &&
        !entry.instruments.includes('vocals')
      ) {
        // Memória específica de um instrumento ausente no trecho recebe penalidade clara
        facetScore -= 0.22
      }
    }
    if (normEmotions.length > 0) {
      const emoMatches = normEmotions.filter((emo) => entry.emotions.includes(emo))
      if (emoMatches.length > 0) {
        facetScore += Math.min(0.16, emoMatches.length * 0.1)
        matchedFacets.push(...emoMatches.map((e) => `emocao:${e}`))
      }
    }
    if (query.preferredEngine && entry.recommendedEngine === query.preferredEngine) {
      facetScore += 0.12
      matchedFacets.push(`motor:${query.preferredEngine}`)
    }
    if (normGenre && entry.genres.length > 0 && !entry.genres.includes('all')) {
      if (entry.genres.some((g) => g.includes(normGenre) || normGenre.includes(g))) {
        facetScore += 0.08
        matchedFacets.push(`genero:${normGenre}`)
      }
    }
    if (entry.knowledge) {
      // Memória cinematográfica estruturada tem leve bônus sobre nota de texto livre
      facetScore += 0.08
    }

    const semanticScore = Math.max(0, cosineSimilarity(queryVec, entry.embedding)) * 0.42
    let diversityAdjustment = 0
    if (query.excludeFramings?.length && entry.framings.some((f) => query.excludeFramings!.includes(f))) {
      diversityAdjustment -= 0.24
    }
    const priorUses = query.recentMemoryUsage?.get(entry.id) ?? 0
    if (priorUses > 0) {
      diversityAdjustment -= Math.min(0.35, priorUses * 0.14)
    }

    const memBias = query.feedbackBiasByMemory?.get(entry.id) ?? 0
    const frameBias = entry.framings.reduce(
      (acc, f) => acc + (query.feedbackBiasByFraming?.get(f) ?? 0),
      0,
    )
    const feedbackAdjustment = Math.max(-0.3, Math.min(0.3, memBias + frameBias))

    const score = Number(
      (facetScore + semanticScore + SCOPE_WEIGHT[entry.scope] + diversityAdjustment + feedbackAdjustment).toFixed(4),
    )
    if (score > 0.15) {
      hits.push({
        entry,
        score,
        semanticScore: Number(semanticScore.toFixed(4)),
        facetScore: Number(facetScore.toFixed(4)),
        diversityAdjustment: Number(diversityAdjustment.toFixed(4)),
        feedbackAdjustment: Number(feedbackAdjustment.toFixed(4)),
        matchedFacets,
      })
    }
  }

  hits.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
  return hits.slice(0, topK)
}
