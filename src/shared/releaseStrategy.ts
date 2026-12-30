/**
 * Regras puras do estrategista de lançamentos: o que se sabe da música, quais referências combinam com ela
 * e o que reprova um título ou uma descrição. Sem rede, sem banco e sem IA.
 */

/** `registered`: cadastrado pelo usuário. `lyrics`: tirado da letra. `inferred`: dedução da IA. */
export type ReleaseEvidenceOrigin = 'registered' | 'lyrics' | 'inferred'
/** `transcribed` pode trazer palavras trocadas e nunca é publicada como letra. */
export type ReleaseLyrics = { text: string; origin: 'official' | 'transcribed'; source: string }

/** Só o que já está no Atlas, antes de qualquer IA. */
export type ReleaseSongEvidence = {
  lyrics: ReleaseLyrics | null
  /** Gêneros cadastrados na identidade do artista. */
  genres: string[]
  /** Estilo desta música: prompt do Suno ou estudo do áudio. */
  styles: Array<{ text: string; source: string; registered: boolean }>
  vocal: string
  persona: string
  instruments: string[]
  /** O que se vê no videoclipe. Não é a história da letra. */
  clip: string
  credits: string[]
}
export const EMPTY_RELEASE_EVIDENCE: ReleaseSongEvidence = { lyrics: null, genres: [], styles: [], vocal: '', persona: '', instruments: [], clip: '', credits: [] }

export type ReleaseProfile = {
  genre: string
  subgenre: string
  genreOrigin: ReleaseEvidenceOrigin
  genreConfidence: 'high' | 'medium' | 'low'
  genreWhy: string
  /** Termos que o público digita na busca, no idioma da música. */
  searchTerms: string[]
  comparableArtists: string[]
  incompatibleGenres: string[]
  audience: string
  market: string
  persona: string
  vocal: string
  vocalOrigin: ReleaseEvidenceOrigin
  mood: string
  /** Vazio sem letra: o Atlas não inventa história. */
  narrative: string
  keyPhrases: string[]
  imagery: string[]
  /** Leituras que o nome da música sugere e que a letra desmente. */
  misreadings: string[]
  searchQueries: string[]
  instruments: string[]
  lyrics: { origin: ReleaseLyrics['origin']; source: string } | null
  provider: string
  /** Muda quando muda qualquer dado que sustenta o perfil. */
  key: string
}

export type ReleaseTitleStrategy = 'identity' | 'discovery' | 'curiosity' | 'emotion' | 'balance'
/** Cada estratégia é um motivo diferente para tocar no vídeo, não um assunto. Os ids ficam: pacotes salvos dependem deles. */
export const RELEASE_TITLE_STRATEGIES: ReadonlyArray<{ id: ReleaseTitleStrategy; label: string; brief: string }> = [
  { id: 'identity', label: 'Frase de peso', brief: 'a frase mais forte da obra, dita como alguém diria em voz alta, com a atitude deste artista: um pedido, uma recusa, uma decisão. Quem lê quer repetir' },
  { id: 'discovery', label: 'Espelho', brief: 'descreve com precisão a pessoa que precisa ouvir isto, por algo que ela vive e não conta a ninguém. Quem lê pensa “sou eu”. Um estado vago (“para quem está triste”) não serve' },
  { id: 'curiosity', label: 'Virada', brief: 'a contradição, a decisão inesperada ou a consequência que só esta história tem. Quem lê precisa saber o que aconteceu. Afirmação que deixa algo em aberto, quase nunca uma pergunta' },
  { id: 'emotion', label: 'Cena', brief: 'um instante que dá para filmar: uma pessoa, um objeto e um gesto da letra. O sentimento aparece pela cena, sem ser nomeado' },
  { id: 'balance', label: 'Confissão', brief: 'primeira pessoa admitindo o que quase ninguém tem coragem de dizer, no tom do personagem da música' },
]
export const strategyLabel = (id: ReleaseTitleStrategy | undefined): string | null => RELEASE_TITLE_STRATEGIES.find(s => s.id === id)?.label ?? null

export const RELEASE_REVIEW_CRITERIA = [
  { id: 'fidelity', label: 'Fidelidade à letra', min: 7, weight: 2 },
  { id: 'musical', label: 'Coerência musical', min: 7, weight: 1 },
  { id: 'identity', label: 'Identidade artística', min: 6, weight: 2 },
  { id: 'references', label: 'Relevância das referências', min: 5, weight: 1 },
  { id: 'clarity', label: 'Clareza', min: 6, weight: 1 },
  { id: 'originality', label: 'Originalidade', min: 5, weight: 1 },
  { id: 'language', label: 'Naturalidade do idioma', min: 7, weight: 1 },
  { id: 'discovery', label: 'Potencial de descoberta', min: 5, weight: 1 },
] as const
export type ReleaseCriterion = (typeof RELEASE_REVIEW_CRITERIA)[number]['id']
export type ReleaseScores = Record<ReleaseCriterion, number>
export type ReleaseReview = { approved: boolean; scores: ReleaseScores; score: number; problems: string[]; why: string }

const text = (value: unknown, max: number): string => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
const list = (value: unknown, max: number, size: number): string[] => {
  const seen = new Set<string>(), result: string[] = []
  for (const item of Array.isArray(value) ? value : []) {
    const clean = text(item, max), key = clean.toLocaleLowerCase()
    if (clean && !seen.has(key)) { seen.add(key); result.push(clean) }
  }
  return result.slice(0, size)
}

/** Sem acento, caixa ou pontuação: "Já, D’Água!" vira "ja dagua". O possessivo inglês se separa: "Hald’s" ainda cita "Hald". */
export const foldText = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/['’]s\b/g, ' s').replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** Procura a expressão inteira, nunca um pedaço de outra palavra. */
export const mentions = (haystack: string, needle: string): boolean => {
  const wanted = foldText(needle)
  return Boolean(wanted) && ` ${foldText(haystack)} `.includes(` ${wanted} `)
}

/** Palavras de plataforma e de ligação: não dizem nada sobre gênero nem sobre a música. */
const FILLER = new Set((
  'official music video videos videoclip videoclipe clipe clip oficial lyric lyrics letra song songs musica musicas cancao track single audio visualizer live new novo nova hd 4k full version versao feat ft ' +
  'the a an of to in on at and or is it for with my your you i we de da do das dos e o os as um uma no na em com para por que se el la los las y en un una con del al le les et des du der die das und ein eine il di'
).split(' '))
export const contentWords = (value: string): string[] => foldText(value).split(' ').filter(word => word.length > 1 && !FILLER.has(word))

/** Palavras largas demais para provar, sozinhas, que duas músicas são do mesmo gênero. */
const BROAD_GENRE = new Set('pop rock classic modern contemporary alternative traditional american brazilian brasileiro brasileira classico moderno contemporaneo alternativo tradicional female male vocal vocals voz cantor cantora singer band banda epic dark new old'.split(' '))

type GenreHints = Pick<ReleaseProfile, 'genre' | 'subgenre' | 'searchTerms' | 'comparableArtists'>
/** Alguma prova textual de que a referência é do mesmo universo: expressão do gênero, termo de busca ou artista comparável. */
export function sharesGenre(evidence: string, profile: GenreHints): boolean {
  if ([profile.genre, profile.subgenre, ...profile.searchTerms, ...profile.comparableArtists].some(term => contentWords(term).length > 0 && mentions(evidence, term))) return true
  const words = new Set(contentWords(evidence))
  return [profile.genre, profile.subgenre].flatMap(contentWords).some(word => !BROAD_GENRE.has(word) && words.has(word))
}

export type ReferenceEvidence = { title: string; channel: string; keywords?: readonly string[]; about?: string; genre?: string }
/** Recusa sem depender da IA: a referência se declara de um gênero incompatível e nada nela lembra o gênero da música. */
export function incompatibleGenreOf(reference: ReferenceEvidence, profile: GenreHints & Pick<ReleaseProfile, 'incompatibleGenres'>): string | null {
  const evidence = [reference.title, reference.channel, reference.genre, ...(reference.keywords ?? []), reference.about].filter(Boolean).join(' . ')
  if (sharesGenre(evidence, profile)) return null
  return profile.incompatibleGenres.find(genre => mentions(evidence, genre)) ?? null
}

export type ReleaseFit = 'same' | 'adjacent' | 'incompatible'
export type FitVerdict = { fit: ReleaseFit; reason: string; thumbnail: string }
export function normalizeFitVerdicts(raw: Record<string, unknown>, count: number): Map<number, FitVerdict> {
  const verdicts = new Map<number, FitVerdict>()
  for (const item of Array.isArray(raw.references) ? raw.references as Array<Record<string, unknown> | null> : []) {
    const index = Number(item?.number) - 1
    if (!Number.isInteger(index) || index < 0 || index >= count || verdicts.has(index)) continue
    verdicts.set(index, { fit: item?.fit === 'same' || item?.fit === 'adjacent' ? item.fit : 'incompatible', reason: text(item?.reason, 240), thumbnail: text(item?.thumbnail, 200) })
  }
  return verdicts
}

/** O que falta para pesquisar sem chutar. Null quando há base suficiente. */
export function missingGenreEvidence(evidence: ReleaseSongEvidence, notes: readonly string[]): string | null {
  const enough = evidence.lyrics || evidence.genres.length || evidence.styles.length || evidence.instruments.length || evidence.persona || notes.some(note => note.trim())
  return enough ? null : 'O Atlas não encontrou letra, gênero nem estilo desta música, e pesquisar assim traria artistas de outro público. Informe o gênero do cantor em Perfil musical, aqui no pacote, ou cadastre a letra em Editar projeto.'
}

/** Consultas da IA sem o nome da música (pode ser inédita) nem o do artista, completadas quando faltam as do gênero. */
export function safeSearchQueries(queries: readonly string[], profile: GenreHints, input: { songName: string; artistName: string; language: string }): string[] {
  const allowed = queries.filter(query => !mentions(query, input.songName) && !mentions(query, input.artistName))
  const inGenre = allowed.filter(query => sharesGenre(query, profile))
  const portuguese = input.language.toLowerCase().startsWith('pt'), year = new Date().getFullYear()
  const base = [...new Set([profile.subgenre, profile.genre, ...profile.searchTerms].filter(Boolean))]
  const extra = base.flatMap(term => portuguese ? [`${term} clipe oficial`, `${term} ${year}`] : [`${term} official music video`, `${term} ${year}`])
  return [...new Set([...inGenre, ...(inGenre.length < 4 ? extra : []), ...allowed.filter(query => !inGenre.includes(query))])].slice(0, 12)
}

/** Confere com a letra tudo o que a IA diz ter tirado dela. Sem letra, a narrativa fica vazia. */
export function normalizeReleaseProfile(raw: Record<string, unknown>, evidence: ReleaseSongEvidence, input: { songName: string; artistName: string; language: string; provider: string; key: string }): ReleaseProfile {
  const lyrics = evidence.lyrics?.text ?? ''
  const fromLyrics = (value: unknown, max: number, size: number) => lyrics ? list(value, max, 40).filter(item => mentions(lyrics, item)).slice(0, size) : []
  const [registeredGenre, ...registeredRest] = evidence.genres
  const genre = registeredGenre ?? text(raw.genre, 80)
  if (!genre) throw new Error('A IA não identificou o gênero da música. Informe o gênero em Perfil musical e tente de novo.')
  const registeredStyle = evidence.styles.some(style => style.registered)
  const confidence = raw.genreConfidence === 'high' || raw.genreConfidence === 'medium' ? raw.genreConfidence : 'low'
  const base = {
    genre,
    subgenre: registeredRest.join(', ') || text(raw.subgenre, 80),
    searchTerms: list(raw.searchTerms, 60, 10),
    comparableArtists: list(raw.comparableArtists, 60, 10),
  }
  return {
    ...base,
    genreOrigin: registeredGenre || registeredStyle ? 'registered' : 'inferred',
    genreConfidence: registeredGenre || registeredStyle ? 'high' : confidence,
    genreWhy: text(raw.genreWhy, 300),
    // Um gênero incompatível que descreve o próprio gênero da música derrubaria as referências certas.
    incompatibleGenres: list(raw.incompatibleGenres, 60, 14).filter(item => !mentions(`${base.genre} . ${base.subgenre}`, item) && !mentions(item, base.genre)),
    audience: text(raw.audience, 300), market: text(raw.market, 160),
    persona: text(raw.persona, 400) || evidence.persona.slice(0, 400),
    vocal: evidence.vocal || text(raw.vocal, 300),
    vocalOrigin: evidence.vocal ? 'registered' : 'inferred',
    mood: text(raw.mood, 200),
    narrative: lyrics ? text(raw.narrative, 700) : '',
    keyPhrases: fromLyrics(raw.keyPhrases, 140, 8),
    imagery: fromLyrics(raw.imagery, 40, 14),
    misreadings: list(raw.misreadings, 200, 6),
    searchQueries: safeSearchQueries(list(raw.searchQueries, 140, 12), base, input),
    instruments: evidence.instruments.slice(0, 12),
    lyrics: evidence.lyrics ? { origin: evidence.lyrics.origin, source: evidence.lyrics.source } : null,
    provider: input.provider, key: input.key,
  }
}

/** O título do vídeo traz o nome oficial da faixa? */
export const keepsSongName = (title: string, songName: string): boolean => mentions(title, songName)

const LABELS = /[([]?\b(?:official|oficial)?\s*(?:music|lyric|lyrics)?\s*(?:video|videoclipe|clipe|clip|audio|visualizer)\b(?:\s+oficial)?[)\]]?/gi
/** O que sobra do título sem o nome da música, o artista e os rótulos de formato. */
function titleIdea(title: string, songName: string, artistName: string): Set<string> {
  let rest = ` ${foldText(title.replace(LABELS, ' '))} `
  for (const name of [songName, artistName].map(foldText).filter(Boolean)) rest = rest.split(` ${name} `).join(' ')
  return new Set(contentWords(rest))
}
const CLICKBAIT = [/you won ?t believe/, /wait (?:for|until) the end/, /will make you cry/, /gone wrong/, /must watch/, /nao vai acreditar/, /voce vai chorar/, /o final (?:arrepia|surpreende)/, /imperdivel/, /no te lo vas a creer/]

/** Gêneros e subgêneros musicais inequívocos que não devem aparecer no título do vídeo. */
const EXPLICIT_GENRES: readonly string[] = [
  'hard rock', 'blues rock', 'classic rock', 'southern rock', 'soft rock', 'indie rock', 'alt rock', 'alternative rock', 'punk rock', 'folk rock', 'country rock',
  'worship rock', 'christian rock', 'pop rock', 'progressive rock', 'prog rock', 'psychedelic rock', 'garage rock', 'stoner rock', 'glam rock', 'arena rock',
  'heartland rock', 'rock and roll', 'rock n roll', 'rocknroll', 'rock nacional', 'acoustic rock', 'heavy metal', 'power metal', 'symphonic metal', 'death metal', 'black metal', 'thrash metal',
  'nu metal', 'metalcore', 'nordic folk', 'viking folk', 'celtic folk', 'indie folk', 'dark folk', 'neofolk', 'folk metal', 'acoustic folk', 'classic country', 'outlaw country',
  'modern country', 'country pop', 'alt country', 'acoustic country', 'sertanejo gospel', 'sertanejo universitario', 'sertanejo raiz', 'moda de viola', 'louvor e adoracao',
  'musica gospel', 'worship music', 'christian music', 'christian worship', 'contemporary christian', 'musica cristiana', 'alabanza', 'adoracion',
  'gospel rock', 'gospel country', 'pop gospel', 'indie pop', 'synth pop', 'synthpop', 'dream pop', 'acoustic pop',
  'electro pop', 'electropop', 'k pop', 'kpop', 'j pop', 'jpop', 'hip hop', 'hiphop', 'boom bap', 'rap nacional', 'lo fi', 'lofi', 'r b', 'rnb', 'neo soul', 'bossa nova',
  'deep house', 'tech house', 'drum and bass', 'post punk', 'post rock', 'shoegaze', 'britpop', 'rockabilly', 'bluegrass', 'americana', 'honky tonk', 'zydeco',
  'tejano', 'regional mexicano', 'corrido tumbado', 'corridos tumbados', 'latin pop', 'afrobeat', 'afrobeats', 'dancehall', 'reggaeton', 'brega funk',
  'funk carioca', 'forro pe de serra', 'forro eletronico', 'pagode gospel', 'samba rock', 'samba raiz',
  'sertanejo', 'gospel', 'forro', 'pagode', 'piseiro', 'arrocha', 'mpb', 'brega', 'axe', 'jazz', 'reggae', 'grunge', 'techno', 'dubstep', 'edm', 'flamenco',
  'cumbia', 'bachata', 'mariachi', 'ranchera', 'schlager', 'chanson', 'ska',
]
/** Palavras de gênero que podem existir em letras comuns; bloqueadas quando são do gênero do artista ou aparecem como rótulo musical. */
const CONTEXTUAL_GENRE_WORDS = new Set(
  'rock blues folk country pop metal soul punk funk rap trap house indie worship louvor adoracao samba swing disco emo grime drill'.split(' '),
)
const GENRE_MODIFIER_WORDS = new Set((
  'song songs music anthem ballad track sound vibe vibes hits playlist musica cancao som clipe video official oficial live acoustic acustico electric ' +
  'classic modern hard soft heavy southern northern outlaw indie alt alternative nordic viking celtic worship christian gospel sertanejo dark epic driving old roots progressive psychedelic new'
).split(' '))

const hasFoldedPhrase = (haystack: string, needle: string): boolean => Boolean(needle) && haystack.includes(` ${needle} `)

function stripNamesFolded(value: string, songName: string, artistName: string): string {
  let rest = ` ${foldText(value)} `
  const names = [songName, artistName].map(foldText).filter(Boolean).sort((a, b) => b.length - a.length)
  for (const name of names) rest = rest.split(` ${name} `).join(' | ')
  return rest
}

function splitGenreTerms(genres: readonly string[] | undefined): string[] {
  const seen = new Set<string>(), out: string[] = []
  for (const entry of genres ?? []) {
    for (const part of entry.split(/[,;/|]+/)) {
      const clean = part.replace(/\s+/g, ' ').trim(), key = foldText(clean)
      if (clean && key.length >= 2 && !seen.has(key)) { seen.add(key); out.push(clean) }
    }
  }
  return out
}

/** Detecta se o título inclui o gênero ou subgênero musical fora do nome oficial da música/artista. */
export function titleGenreViolation(
  title: string,
  input: { songName: string; artistName: string; genres?: readonly string[]; lyrics?: string },
): string | null {
  const outside = stripNamesFolded(title, input.songName, input.artistName)
  const songFolded = foldText(input.songName), artistFolded = foldText(input.artistName)
  const lyricsFolded = input.lyrics ? ` ${foldText(input.lyrics)} ` : ''
  const declared = splitGenreTerms(input.genres)

  const bracketedChunks: string[] = []
  for (const match of title.matchAll(/\(([^)]+)\)|\[([^\]]+)\]/g)) {
    const raw = (match[1] ?? match[2] ?? '').trim(), folded = foldText(raw)
    if (!folded || (songFolded && mentions(songFolded, folded)) || (artistFolded && mentions(artistFolded, folded))) continue
    bracketedChunks.push(stripNamesFolded(raw, input.songName, input.artistName))
  }
  const delimitedSegments = title.split(/\s*(?:\||—|–| - |: )\s*/).map(seg => {
    const folded = foldText(seg)
    if (!folded || (songFolded && mentions(songFolded, folded)) || (artistFolded && mentions(artistFolded, folded))) return ''
    return stripNamesFolded(seg, input.songName, input.artistName)
  }).filter(Boolean)

  const isTaggedGenreWord = (word: string): boolean => {
    if (bracketedChunks.some(chunk => hasFoldedPhrase(chunk, word))) return true
    for (const seg of delimitedSegments) {
      if (!hasFoldedPhrase(seg, word)) continue
      const words = seg.split(/\s+/).filter(w => w && w !== '|')
      if (words.length > 0 && words.every(w => CONTEXTUAL_GENRE_WORDS.has(w) || GENRE_MODIFIER_WORDS.has(w) || /^\d{4}$/.test(w))) return true
    }
    const tokens = outside.split(/\s+/).filter(Boolean)
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i] !== word) continue
      const prev = tokens[i - 1], next = tokens[i + 1]
      if ((prev && (GENRE_MODIFIER_WORDS.has(prev) || CONTEXTUAL_GENRE_WORDS.has(prev))) || (next && (GENRE_MODIFIER_WORDS.has(next) || CONTEXTUAL_GENRE_WORDS.has(next)))) {
        return true
      }
    }
    return false
  }

  for (const genre of declared) {
    const folded = foldText(genre)
    if (!hasFoldedPhrase(outside, folded)) continue
    if (folded.includes(' ') || !CONTEXTUAL_GENRE_WORDS.has(folded) || !hasFoldedPhrase(lyricsFolded, folded) || isTaggedGenreWord(folded)) {
      return genre
    }
  }

  const ownHeadwords = new Set<string>()
  for (const genre of declared) {
    for (const word of foldText(genre).split(' ')) {
      if (CONTEXTUAL_GENRE_WORDS.has(word)) ownHeadwords.add(word)
    }
  }
  for (const word of ownHeadwords) {
    if (!hasFoldedPhrase(outside, word)) continue
    if (!hasFoldedPhrase(lyricsFolded, word) || isTaggedGenreWord(word)) return word
  }

  for (const genre of EXPLICIT_GENRES) {
    if (hasFoldedPhrase(outside, genre)) return genre
  }

  for (const word of CONTEXTUAL_GENRE_WORDS) {
    if (hasFoldedPhrase(outside, word) && isTaggedGenreWord(word)) return word
  }

  return null
}

/** Rótulo de plataforma, ordem de assistir ou pergunta de enquete: ocupa o título e não diz nada sobre a música. */
const HOLLOW: ReadonlyArray<[RegExp, string]> = [
  [/^(?:watch|listen to|listen|hear|see|assista|assistam|ouca|oucam|escute|veja|confira|mira|escucha)\b/, 'manda assistir ou ouvir em vez de dar um motivo'],
  [/\b(?:on screen|start here|out now|now playing|nas telas|comece aqui|para ouvir sem pressa|pra ouvir sem pressa)\b/, 'usa um rótulo vazio'],
  [/^(?:who|what) comes to mind\b|^(?:qual|que) (?:palavra|frase|parte) (?:fica|ficou|toca)\b|^(?:in a|feeling) \w+ mood\b/, 'faz uma pergunta de enquete'],
  [/^(?:a |uma? )?(?:beautiful|powerful|emotional|heartfelt|linda|bela|emocionante|poderosa) (?:song|story|message|cancao|musica|historia|mensagem)\b/, 'elogia a própria música'],
]
/** O que o título tem de oco, ou null. Confere cada parte, menos o nome da faixa e o do artista, que não se mudam. */
export function hollowTitle(title: string, songName: string, artistName: string): string | null {
  const own = new Set([foldText(songName), foldText(artistName)])
  for (const part of title.split(/\s*(?:\||—|–| - )\s*/)) {
    const folded = foldText(part)
    if (!folded || own.has(folded)) continue
    const found = HOLLOW.find(([rule]) => rule.test(folded))
    if (found) return found[1]
  }
  return null
}
/** O trecho citado como apoio existe mesmo na letra? Tolera pontuação e pequenas diferenças da transcrição. */
export function quotesLyrics(line: string, lyrics: string): boolean {
  const words = foldText(line).split(' ').filter(Boolean)
  if (words.length < 2) return false
  const sung = foldText(lyrics.replace(/\[[^\]]*\]/g, ' ')), padded = ` ${sung} `
  if (padded.includes(` ${words.join(' ')} `)) return true
  const pairs = words.slice(1).map((word, i) => ` ${words[i]} ${word} `)
  return pairs.filter(pair => padded.includes(pair)).length / pairs.length >= 0.6
}

/** Dois apoios são o mesmo verso quando dividem a maior parte das palavras de conteúdo do menor. */
export function sameLine(a: string, b: string): boolean {
  const first = new Set(contentWords(a)), second = new Set(contentWords(b)), smaller = Math.min(first.size, second.size)
  return smaller > 0 && [...first].filter(word => second.has(word)).length / smaller >= 0.7
}

/** Problemas que não dependem de opinião. `others`: títulos já aceitos nesta rodada. */
export function titleProblems(
  title: string,
  input: { songName: string; artistName: string; others: readonly string[]; used: readonly string[]; genres?: readonly string[]; lyrics?: string },
): string[] {
  const problems: string[] = [], folded = foldText(title), idea = titleIdea(title, input.songName, input.artistName)
  const genreFound = titleGenreViolation(title, { songName: input.songName, artistName: input.artistName, genres: input.genres, lyrics: input.lyrics })
  if (genreFound) problems.push(`Coloca o gênero musical (“${genreFound}”) no título.`)
  if (CLICKBAIT.some(rule => rule.test(folded))) problems.push('Usa fórmula de clickbait.')
  const hollow = hollowTitle(title, input.songName, input.artistName)
  if (hollow) problems.push(`Título oco: ${hollow}.`)
  if (input.used.some(other => foldText(other) === folded)) problems.push('Repete um título já usado ou descartado neste canal.')
  for (const other of input.others) {
    const known = titleIdea(other, input.songName, input.artistName)
    const shared = [...idea].filter(word => known.has(word)).length, total = new Set([...idea, ...known]).size
    if (total === 0 || shared / total >= 0.6) { problems.push(`É só uma variação de “${other}”.`); break }
  }
  return problems
}

const clampScore = (value: unknown): number => { const n = Number(value); return Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n * 10) / 10)) : 0 }
export function normalizeReview(raw: Record<string, unknown> | null | undefined): ReleaseReview {
  const given = (raw?.scores && typeof raw.scores === 'object' ? raw.scores : {}) as Record<string, unknown>
  const scores = Object.fromEntries(RELEASE_REVIEW_CRITERIA.map(c => [c.id, clampScore(given[c.id])])) as ReleaseScores
  const weights = RELEASE_REVIEW_CRITERIA.reduce((sum, c) => sum + c.weight, 0)
  const score = Math.round(RELEASE_REVIEW_CRITERIA.reduce((sum, c) => sum + scores[c.id] * c.weight, 0) / weights * 10) / 10
  const low = RELEASE_REVIEW_CRITERIA.filter(c => scores[c.id] < c.min).map(c => `${c.label} abaixo do mínimo.`)
  const unsupported = list(raw?.unsupported, 240, 6).map(claim => `Afirma algo que os dados não sustentam: ${claim}`)
  const reported = list(raw?.problems, 240, 6), refused = raw?.verdict !== 'approve' || low.length > 0, rejected = refused || unsupported.length > 0
  // Aprovado com ressalva de fidelidade: só ela bloqueia. As sugestões de estilo não viram problema.
  return { approved: !rejected, scores, score, why: text(raw?.why, 400), problems: refused ? [...new Set([...unsupported, ...reported, ...low])] : unsupported }
}

export type ReleaseVote = { click: number; generic: boolean; takeaway: string }
/** Votos por posição na lista. Quem não recebeu voto fica de fora. */
export function normalizeVotes(raw: Record<string, unknown>, count: number): Map<number, ReleaseVote> {
  const votes = new Map<number, ReleaseVote>()
  for (const item of Array.isArray(raw.votes) ? raw.votes as Array<Record<string, unknown> | null> : []) {
    const index = Number(item?.number) - 1
    if (Number.isInteger(index) && index >= 0 && index < count && !votes.has(index)) votes.set(index, { click: clampScore(item!.click), generic: item!.generic === true, takeaway: text(item!.takeaway, 160) })
  }
  return votes
}

const EMPTY_PHRASES = [
  /this (?:song|track) (?:captures|explores)/, /speaks to anyone who/, /more than just a song/, /in a world where/, /resonates deeply/, /a journey through/, /we are thrilled/, /unforgettable/, /soulful anthem/, /heartfelt anthem/,
  /a musica fala para quem/, /mais do que uma musica/, /convida o ouvinte/, /o eu lirico/, /imperdivel/, /inesquecivel/, /vai tocar seu coracao/,
]
const GENERIC_INVITE = /^(?:(?:please |don ?t forget to |nao esqueca de |nao se esqueca de )?(?:like(?: and)? |curta e |deixe seu like e )?(?:subscribe|inscreva se|se inscreva|suscribete)(?: to| no| na| al| ao)?(?: the| our| my| nosso| meu| el| o)? ?(?:channel|canal)?(?: for more(?: music| videos)?| para mais(?: musicas| videos)?)?)$/
/** Problemas da descrição que não dependem de opinião: identificação, vínculo com a letra e frases que servem a qualquer artista. */
export function descriptionProblems(parts: { description: string; about?: string; invite?: string }, input: { songName: string; artistName: string; profile: Pick<ReleaseProfile, 'keyPhrases' | 'imagery' | 'searchTerms' | 'genre' | 'subgenre' | 'comparableArtists'> }): string[] {
  const body = [parts.description, parts.about].filter(Boolean).join('\n'), folded = foldText(body), problems: string[] = []
  if (!mentions(body, input.songName)) problems.push(`Não cita o nome oficial da faixa, “${input.songName}”.`)
  if (!mentions(body, input.artistName)) problems.push(`Não cita ${input.artistName}.`)
  const anchors = [...new Set([...input.profile.imagery, ...input.profile.keyPhrases])]
  const found = anchors.filter(anchor => mentions(body, anchor))
  if (anchors.length >= 3 && found.length < 2) problems.push(`Não se apoia na letra: faltam imagens concretas dela (${anchors.slice(0, 6).join(', ')}).`)
  if (!sharesGenre(body, input.profile)) problems.push(`Não situa o gênero da música (${[input.profile.genre, input.profile.subgenre].filter(Boolean).join(', ')}).`)
  if (EMPTY_PHRASES.some(rule => rule.test(folded))) problems.push('Usa frase pronta que serviria a qualquer artista.')
  const song = foldText(input.songName), repeats = song ? ` ${folded} `.split(` ${song} `).length - 1 : 0
  if (repeats > 4) problems.push('Repete demais o nome da música.')
  const invite = foldText(parts.invite ?? '')
  if (!invite) problems.push('Falta o convite para a inscrição no canal.')
  else if (GENERIC_INVITE.test(invite)) problems.push('O convite para a inscrição é genérico.')
  return problems
}

export const RELEASE_TAG_GROUPS = [
  { id: 'song', brief: 'música + artista, artista e música (no máximo 3)' },
  { id: 'genre', brief: 'gênero' },
  { id: 'subgenre', brief: 'subgênero e vertentes próximas' },
  { id: 'instrumentation', brief: 'instrumentos reais da faixa' },
  { id: 'mood', brief: 'atmosfera e tema da letra' },
  { id: 'vocal', brief: 'estilo vocal' },
  { id: 'intent', brief: 'o que alguém digitaria querendo ouvir isto (ocasião, atividade, playlist)' },
  { id: 'audience', brief: 'comunidade ou público relacionado' },
] as const
const GENERIC_TAG = /^(?:(?:new|nova|novo|best|melhor|official|oficial|lyric|lyrics|trending|viral)\s*)*(?:music|musica|song|songs|video|videos|music video|videoclipe|clipe|clip|audio|artist|artista|singer|cantor|cantora|band|banda)(?:\s*(?:new|nova|novo|official|oficial|\d{4}))*$/
/** Intercala os grupos, corta as genéricas e limita as que só repetem o nome da música. */
export function curateReleaseTags(raw: unknown, songName: string, artistName: string): string[] {
  const groups = Array.isArray(raw) ? [raw] : raw && typeof raw === 'object' ? RELEASE_TAG_GROUPS.map(g => (raw as Record<string, unknown>)[g.id]) : []
  const lists = groups.map(group => list(group, 60, 40).map(tag => tag.replace(/[<>#,"]/g, '').trim()).filter(Boolean))
  const result: string[] = [], seen = new Set<string>()
  let withSong = 0
  for (let row = 0; row < Math.max(0, ...lists.map(items => items.length)); row++) for (const items of lists) {
    const tag = items[row], key = tag ? foldText(tag) : ''
    if (!tag || !key || seen.has(key) || GENERIC_TAG.test(key)) continue
    // "Finish the Song official video", "Yrsa Hald new music": o nome de novo, sem informação nova.
    const named = (songName && mentions(tag, songName)) || (artistName && mentions(tag, artistName))
    const plain = [songName, artistName, `${songName} ${artistName}`, `${artistName} ${songName}`].some(name => foldText(name) === key)
    if (named && !plain && titleIdea(tag, songName, artistName).size === 0) continue
    if (songName && mentions(tag, songName) && ++withSong > 3) continue
    seen.add(key); result.push(tag)
  }
  return result
}
const GENERIC_HASHTAG = new Set('music newmusic musicvideo officialvideo officialmusicvideo song video youtube viral trending fyp musica musicanova clipe clipeoficial videoclipe'.split(' '))
export const usefulHashtag = (tag: string): boolean => !GENERIC_HASHTAG.has(foldText(tag).replace(/ /g, ''))

/** O que este canal já ensinou: escolhas do usuário e resultado público dos próprios vídeos. */
export type ReleaseLearning = {
  approved: Array<{ title: string; strategy?: ReleaseTitleStrategy; edited: boolean }>
  rejected: string[]
  /** `ratio`: visualizações por dia em relação à mediana recente do canal. */
  results: Array<{ title: string; url: string; views: number; perDay: number; ratio: number }>
  /** Por que não há resultado real, quando for o caso. */
  resultsNote: string | null
}
export const EMPTY_RELEASE_LEARNING: ReleaseLearning = { approved: [], rejected: [], results: [], resultsNote: null }

export const median = (values: readonly number[]): number => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}
export function viewsPerDay(views: number, publishedAt: string, now = Date.now()): number | null {
  const age = (now - Date.parse(publishedAt)) / 86_400_000
  return Number.isFinite(age) && age >= 1 ? Math.round(views / age * 10) / 10 : null
}

export function learningBlock(learning: ReleaseLearning): string {
  const strategies = new Map<string, number>()
  for (const item of learning.approved) { const label = strategyLabel(item.strategy); if (label) strategies.set(label, (strategies.get(label) ?? 0) + 1) }
  const ranked = [...learning.results].sort((a, b) => b.ratio - a.ratio)
  const line = (item: ReleaseLearning['results'][number]) => `- "${item.title}": ${item.views} visualizações, ${item.perDay} por dia, ${item.ratio.toFixed(1).replace('.', ',')}x o ritmo diário típico do canal`
  const strong = ranked.filter(item => item.ratio >= 1.3).slice(0, 5), weak = ranked.filter(item => item.ratio <= 0.6).slice(-3)
  return [
    learning.approved.length ? 'TÍTULOS QUE O DONO DO CANAL APROVOU:\n' + learning.approved.slice(0, 12).map(item => `- ${item.title}${item.edited ? ' (reescrito por ele a partir das sugestões)' : ''}`).join('\n') : '',
    strategies.size ? 'Estratégias que ele mais escolheu: ' + [...strategies].sort((a, b) => b[1] - a[1]).map(([label, count]) => `${label} (${count})`).join(', ') + '.' : '',
    learning.rejected.length ? 'TÍTULOS QUE ELE DESCARTOU EM OUTRAS MÚSICAS (não volte a esse caminho):\n' + learning.rejected.slice(0, 12).map(title => '- ' + title).join('\n') : '',
    strong.length ? 'VÍDEOS DO PRÓPRIO CANAL ACIMA DO NORMAL DELE:\n' + strong.map(line).join('\n') : '',
    weak.length ? 'VÍDEOS DO PRÓPRIO CANAL ABAIXO DO NORMAL DELE:\n' + weak.map(line).join('\n') : '',
    strong.length || weak.length ? 'Thumbnail, assunto, data e divulgação também influenciam esses números: use como pista, nunca como prova de que o título causou o resultado.' : '',
  ].filter(Boolean).join('\n')
}

/** Bloco dos fatos cadastrados, separado do que é dedução. */
export function evidenceBlock(evidence: ReleaseSongEvidence): string {
  return [
    evidence.genres.length ? `GÊNERO CADASTRADO DO ARTISTA (fato; prevalece sobre qualquer dedução): ${evidence.genres.join(', ')}` : '',
    ...evidence.styles.map(style => `ESTILO DESTA MÚSICA (${style.source}): ${style.text.slice(0, 900)}`),
    evidence.instruments.length ? `INSTRUMENTOS CADASTRADOS DA BANDA: ${evidence.instruments.join('; ')}` : '',
    evidence.vocal ? `VOZ: ${evidence.vocal.slice(0, 400)}` : '',
    evidence.persona ? `PERSONA ARTÍSTICA CADASTRADA: ${evidence.persona.slice(0, 600)}` : '',
    evidence.clip ? `VIDEOCLIPE (só o que se vê nele: plateia, palco e figurantes não fazem parte da letra e não sustentam título nem descrição): ${evidence.clip.slice(0, 700)}` : '',
  ].filter(Boolean).join('\n')
}
export function lyricsBlock(lyrics: ReleaseLyrics | null): string {
  if (!lyrics) return 'LETRA: não encontrada em nenhuma fonte do Atlas. Trabalhe só com o nome da música, o artista e os fatos cadastrados; não invente versos, história nem significado.'
  return lyrics.origin === 'official'
    ? `LETRA:\n${lyrics.text.slice(0, 8000)}`
    : `LETRA (${lyrics.source}; transcrição automática: pode ter palavras trocadas e perder gritos e respostas do coro. Entenda o sentido pelo conjunto e não cite verso que pareça errado):\n${lyrics.text.slice(0, 8000)}`
}
export function profileBlock(profile: ReleaseProfile): string {
  const line = (label: string, value: string | readonly string[]) => { const content = typeof value === 'string' ? value : value.join('; '); return content ? `- ${label}: ${content}` : '' }
  return [
    'PERFIL DO LANÇAMENTO (deduzido dos fatos acima; se divergir de um fato, vale o fato):',
    line('Gênero', `${[profile.genre, profile.subgenre].filter(Boolean).join(' / ')} (${profile.genreOrigin === 'registered' ? 'cadastrado' : 'inferido'})`),
    line('Público', profile.audience), line('Mercado', profile.market), line('Personagem artística', profile.persona), line('Voz', profile.vocal), line('Emoção', profile.mood),
    line('O que acontece na letra', profile.narrative), line('Frases marcantes', profile.keyPhrases), line('Imagens concretas da letra', profile.imagery),
    line('Termos que o público busca', profile.searchTerms), line('LEITURAS ERRADAS a evitar', profile.misreadings),
  ].filter(Boolean).join('\n')
}
