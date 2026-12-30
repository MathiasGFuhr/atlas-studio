import { describe, expect, it } from 'vitest'
import { EMPTY_RELEASE_EVIDENCE, EMPTY_RELEASE_LEARNING, RELEASE_REVIEW_CRITERIA, curateReleaseTags, descriptionProblems, incompatibleGenreOf, keepsSongName, learningBlock, lyricsBlock, median, mentions, missingGenreEvidence, normalizeVotes, quotesLyrics, sameLine, normalizeFitVerdicts, normalizeReleaseProfile, normalizeReview, safeSearchQueries, sharesGenre, titleProblems, usefulHashtag, viewsPerDay, type ReleaseSongEvidence } from './releaseStrategy'

const viking = { genre: 'Nordic Folk', subgenre: 'Viking Folk', searchTerms: ['viking rowing song', 'nordic chant'], comparableArtists: ['Wardruna', 'Danheim'], incompatibleGenres: ['indie rock', 'indie pop'] }
const lyrics: ReleaseSongEvidence = { ...EMPTY_RELEASE_EVIDENCE, lyrics: { text: 'Is it far? Row!\nMy back is broken, hold the oar\nThen pull like you mean it, and finish the song', origin: 'transcribed', source: 'legendas do Atlas Preview' } }
const names = { songName: 'Finish the Song', artistName: 'Yrsa Hald', language: 'en', provider: 'Codex', key: 'k' }

describe('Perfil do lançamento', () => {
  it('só aceita como tirado da letra o que está nela', () => {
    const profile = normalizeReleaseProfile({ genre: 'Nordic Folk', genreConfidence: 'high', narrative: 'Uma comandante cobra os remadores.', keyPhrases: ['pull like you mean it', 'voice memos in my phone'], imagery: ['oar', 'notebook'] }, lyrics, names)
    expect(profile.keyPhrases).toEqual(['pull like you mean it'])
    expect(profile.imagery).toEqual(['oar'])
    expect(profile.lyrics).toEqual({ origin: 'transcribed', source: 'legendas do Atlas Preview' })
    expect(profile.genreOrigin).toBe('inferred')
  })
  it('sem letra, descarta narrativa e frases inventadas', () => {
    const profile = normalizeReleaseProfile({ genre: 'Sertanejo', genreConfidence: 'medium', narrative: 'Um homem volta para casa.', keyPhrases: ['volto pra casa'], imagery: ['porteira'] }, EMPTY_RELEASE_EVIDENCE, names)
    expect([profile.narrative, profile.keyPhrases, profile.imagery, profile.lyrics]).toEqual(['', [], [], null])
  })
  it('o gênero cadastrado vence o palpite da IA e nunca vira gênero incompatível', () => {
    const profile = normalizeReleaseProfile({ genre: 'Indie Rock', genreConfidence: 'low', incompatibleGenres: ['Nordic Folk', 'folk', 'Indie Rock'] }, { ...lyrics, genres: ['Nordic Folk', 'Viking Folk'] }, names)
    expect(profile).toMatchObject({ genre: 'Nordic Folk', subgenre: 'Viking Folk', genreOrigin: 'registered', genreConfidence: 'high', incompatibleGenres: ['Indie Rock'] })
  })
  it('pede o dado que falta quando nada sustenta o gênero', () => {
    expect(missingGenreEvidence(EMPTY_RELEASE_EVIDENCE, ['', ' '])).toMatch(/Informe o gênero/)
    expect(missingGenreEvidence(lyrics, [])).toBeNull()
    expect(missingGenreEvidence({ ...EMPTY_RELEASE_EVIDENCE, genres: ['Forró'] }, [])).toBeNull()
  })
  it('as consultas nunca levam o nome da música nem o do artista e são completadas com o gênero', () => {
    const queries = safeSearchQueries(['Finish the Song official video', 'yrsa hald live', 'viking folk female vocal'], viking, names)
    expect(queries[0]).toBe('viking folk female vocal')
    expect(queries.some(q => mentions(q, 'Finish the Song') || mentions(q, 'Yrsa Hald'))).toBe(false)
    expect(queries.length).toBeGreaterThanOrEqual(4)
  })
  it('avisa a IA quando a letra é transcrição e proíbe inventar quando não há', () => {
    expect(lyricsBlock(lyrics.lyrics)).toContain('transcrição automática')
    expect(lyricsBlock(null)).toContain('não invente versos')
  })
})

describe('Compatibilidade das referências', () => {
  it('reconhece o gênero por expressão, termo de busca ou artista, e não por palavra larga', () => {
    expect(sharesGenre('Wardruna - Helvegen', viking)).toBe(true)
    expect(sharesGenre('Epic Viking Music', viking)).toBe(true)
    expect(sharesGenre('Paramore: Hard Times [OFFICIAL VIDEO]', viking)).toBe(false)
    expect(sharesGenre('Classic pop female vocal', { genre: 'Classic Rock', subgenre: '', searchTerms: [], comparableArtists: [] })).toBe(false)
  })
  it('veta a referência que se declara de outro público', () => {
    expect(incompatibleGenreOf({ title: 'Archie, Marry Me', channel: 'Alvvays', keywords: ['indie pop'] }, viking)).toBe('indie pop')
    expect(incompatibleGenreOf({ title: 'Viking Folk meets indie rock', channel: 'X' }, viking)).toBeNull()
    expect(incompatibleGenreOf({ title: 'Helvegen', channel: 'Wardruna' }, viking)).toBeNull()
  })
  it('vereditos fora da lista são ignorados e um valor desconhecido conta como incompatível', () => {
    const verdicts = normalizeFitVerdicts({ references: [{ number: 1, fit: 'same', reason: 'r' }, { number: 2, fit: 'talvez' }, { number: 9, fit: 'same' }, null] }, 2)
    expect([...verdicts].map(([i, v]) => [i, v.fit])).toEqual([[0, 'same'], [1, 'incompatible']])
  })
})

describe('Regras dos títulos', () => {
  const input = { songName: 'Finish the Song', artistName: 'Yrsa Hald', others: [] as string[], used: [] as string[] }
  it('reprova as variações cosméticas do caso real e aceita ideias diferentes', () => {
    const others = ['Finish the Song | Yrsa Hald']
    expect(titleProblems('Finish the Song (Official Music Video) | Yrsa Hald', { ...input, others })[0]).toContain('só uma variação')
    expect(titleProblems('Yrsa Hald - Finish the Song (Music Video)', { ...input, others })[0]).toContain('só uma variação')
    expect(titleProblems('Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem', { ...input, others })).toEqual([])
  })
  it('recusa clickbait e título já usado', () => {
    expect(titleProblems("You won't believe how this ends | Yrsa Hald", input)[0]).toContain('clickbait')
    expect(titleProblems('SHUT UP and row', { ...input, used: ['Shut Up and Row!'] })[0]).toContain('já usado')
  })
  it('reprova os títulos ocos que o Atlas já gerou e deixa passar os que dizem algo', () => {
    const at = (songName: string, artistName: string) => ({ songName, artistName, others: [], used: [] })
    for (const [title, song, artist] of [
      ['Watch “The Rest of the Road” | STONEHOUND', 'The Rest of the Road', 'STONEHOUND'], ['The Rest of the Road — On Screen | STONEHOUND', 'The Rest of the Road', 'STONEHOUND'],
      ['Finish the Song — Start Here | Yrsa Hald', 'Finish the Song', 'Yrsa Hald'], ["Who Comes to Mind? — Say It While They're Here | STONEHOUND", "Say It While They're Here", 'STONEHOUND'],
      ["In a Good Mood? | Don't Take My Good Mood | STONEHOUND", "Don't Take My Good Mood", 'STONEHOUND'], ['Poeira e Graça para Ouvir sem Pressa | Artur Dornelles', 'Poeira e Graça', 'Artur Dornelles'],
      ['Qual Palavra Fica com Você em Poeira e Graça? | Artur Dornelles', 'Poeira e Graça', 'Artur Dornelles'], ['Ouça com sua mãe — Joelhos da Minha Mãe | Artur Dornelles', 'Joelhos da Minha Mãe', 'Artur Dornelles'],
    ] as const) expect(titleProblems(title, at(song, artist)).join(' '), title).toContain('Título oco')
    for (const title of ['O Banco Vazio na Varanda do Meu Avô | Daniel de Jesus', "There's No Prize for Being Miserable | STONEHOUND", 'I Missed My Exit on Purpose | Maggie Holloway', 'Uma Canção Para Quem Carrega Coisas Que Ninguém Vê | Daniel de Jesus', 'Hear Me, Mama | Maggie Holloway'.replace('Hear Me', 'Forgive Me')])
      expect(titleProblems(title, at('X', 'Y')), title).toEqual([])
    // O nome oficial nunca é punido, mesmo quando começa com um verbo de assistir.
    expect(titleProblems('Watch the River | STONEHOUND', at('Watch the River', 'STONEHOUND'))).toEqual([])
  })
  it('confere se o trecho citado existe na letra, sem se enganar com as instruções de arranjo', () => {
    const sung = '[Intro - slow piano over the crowd]\nMinha casa não vai cair\nPode o vento bater na porta'
    expect(quotesLyrics('minha casa não vai cair,', sung)).toBe(true); expect(quotesLyrics('Pode o vento bater à porta', sung)).toBe(true)
    expect(quotesLyrics('slow piano over the crowd', sung)).toBe(false); expect(quotesLyrics('meu pai me ensinou a orar', sung)).toBe(false); expect(quotesLyrics('casa', sung)).toBe(false)
  })
  it('percebe dois títulos tirados do mesmo verso', () => {
    expect(sameLine("There's no medal for a frown", 'no medal for a frown')).toBe(true); expect(sameLine("There's no medal for a frown", "Waiting for the other shoe")).toBe(false); expect(sameLine('sem', '')).toBe(false)
  })
  it('lê a votação pela posição, ignora número inventado e prende a nota entre 0 e 10', () => {
    const votes = normalizeVotes({ votes: [{ number: 2, click: 14, generic: false, takeaway: ' a ' }, { number: 9, click: 5 }, null, { number: 2, click: 1 }] }, 3)
    expect([...votes]).toEqual([[1, { click: 10, generic: false, takeaway: 'a' }]])
  })
  it('reprova título que coloca o gênero ou subgênero musical no título', () => {
    const rockInput = {
      songName: 'I Missed My Exit',
      artistName: 'Maggie Holloway',
      others: [] as string[],
      used: [] as string[],
      genres: ['Hard Rock', 'Blues Rock', 'Southern Rock', 'Classic Rock', 'Worship Rock'],
      lyrics: 'Sun on the dash, windows down, leave that on the radio',
    }
    expect(titleProblems('I Missed My Exit on Purpose — Maggie Holloway (Blues Rock)', rockInput).join(' ')).toMatch(/gênero musical/i)
    expect(titleProblems('I Missed My Exit — Classic Rock Driving Song | Maggie Holloway', rockInput).join(' ')).toMatch(/gênero musical/i)
    expect(titleProblems('I Missed My Exit — Maggie Holloway (Rock)', rockInput).join(' ')).toMatch(/gênero musical/i)
    expect(titleProblems('I Missed My Exit — Maggie Holloway | Sertanejo Gospel', rockInput).join(' ')).toMatch(/gênero musical/i)
    expect(titleProblems('I Missed My Exit on Purpose — Maggie Holloway', rockInput)).toEqual([])
    expect(titleProblems('Leave That On The Radio | Maggie Holloway', rockInput)).toEqual([])
    // Nome oficial da música ou artista que já contém uma palavra de gênero não gera falso positivo.
    expect(titleProblems('Rock of Ages — Maggie Holloway', { ...rockInput, songName: 'Rock of Ages' })).toEqual([])
    expect(titleProblems('Rock of Ages — Maggie Holloway (Blues Rock)', { ...rockInput, songName: 'Rock of Ages' }).join(' ')).toMatch(/gênero musical/i)
    // Palavra comum da letra fora dos gêneros do artista não é confundida com gênero quando não está em rótulo.
    const gospelInput = {
      songName: 'Firme',
      artistName: 'Daniel de Jesus',
      others: [] as string[],
      used: [] as string[],
      genres: ['Sertanejo Gospel'],
      lyrics: 'You are my rock and my fortress in the father house',
    }
    expect(titleProblems('In My Father’s House | Daniel de Jesus', gospelInput)).toEqual([])
    expect(titleProblems('Firme — Daniel de Jesus (Gospel)', gospelInput).join(' ')).toMatch(/gênero musical/i)
    expect(titleProblems('Firme — Louvor | Daniel de Jesus', gospelInput).join(' ')).toMatch(/gênero musical/i)
  })
  it('percebe quando o nome oficial não está no título', () => {
    expect(keepsSongName('Shut Up and Row! | Yrsa Hald', 'Finish the Song')).toBe(false)
    expect(keepsSongName('FINISH THE SONG — Yrsa Hald', 'Finish the Song')).toBe(true)
    expect(mentions('In Yrsa Hald’s “Finish the Song”', 'Yrsa Hald')).toBe(true)
    expect(keepsSongName("Say It While They're Here", 'Say It While They’re Here')).toBe(true)
    expect(keepsSongName('A Graça Que Não Desiste', 'graca')).toBe(true)
  })
})

describe('Revisão editorial', () => {
  const scores = (value: number) => Object.fromEntries(RELEASE_REVIEW_CRITERIA.map(c => [c.id, value]))
  it('aprova só com veredito, notas mínimas e nada sem base', () => {
    expect(normalizeReview({ verdict: 'approve', scores: scores(8), unsupported: [], problems: [], why: 'bom' })).toMatchObject({ approved: true, score: 8, problems: [] })
    expect(normalizeReview({ verdict: 'approve', scores: { ...scores(9), fidelity: 4 } })).toMatchObject({ approved: false, problems: ['Fidelidade à letra abaixo do mínimo.'] })
    expect(normalizeReview({ verdict: 'approve', scores: scores(9), unsupported: ['fala de gravações no celular'] }).problems[0]).toContain('gravações no celular')
    expect(normalizeReview({ verdict: 'reject', scores: scores(9) }).approved).toBe(false)
    expect(normalizeReview({ verdict: 'approve', scores: scores(9), problems: ['encurte'] })).toMatchObject({ approved: true, problems: [] })
    expect(normalizeReview({ verdict: 'approve', scores: scores(9), unsupported: ['fala em jantar'], problems: ['encurte'] }).problems).toHaveLength(1)
    expect(normalizeReview(undefined).approved).toBe(false)
  })
})

describe('Regras da descrição', () => {
  const profile = { ...viking, keyPhrases: ['pull like you mean it'], imagery: ['oar', 'back', 'row'] }
  it('reprova o texto do caso real, sobre compositores e gravações de voz', () => {
    const problems = descriptionProblems({ description: 'Finish the Song, by Yrsa Hald, is for every unfinished demo.', about: 'Those voice memos on your phone deserve an ending. Every songwriter knows the feeling.', invite: 'Subscribe to the channel' }, { songName: 'Finish the Song', artistName: 'Yrsa Hald', profile })
    expect(problems.join(' ')).toMatch(/Não se apoia na letra/)
    expect(problems.join(' ')).toMatch(/Não situa o gênero/)
    expect(problems.join(' ')).toMatch(/convite para a inscrição é genérico/)
  })
  it('aceita o texto fiel à remada', () => {
    expect(descriptionProblems({ description: 'Yrsa Hald has heard every excuse on this boat. “Finish the Song” is what she shouts back.', about: 'Take the oar, forget your back and pull like you mean it. A Viking folk rowing chant.', invite: 'Subscribe if you can keep the stroke: there is always another shore.' }, { songName: 'Finish the Song', artistName: 'Yrsa Hald', profile })).toEqual([])
  })
})

describe('Tags e hashtags', () => {
  it('diversifica, corta as genéricas e limita as que repetem o nome da música', () => {
    const tags = curateReleaseTags({ song: ['Finish the Song Yrsa Hald', 'Yrsa Hald', 'Finish the Song', 'Finish the Song official video', 'Finish the Song viking', 'Finish the Song rowing'], genre: ['nordic folk', 'new music', 'music video 2026'], subgenre: ['viking folk', 'Nordic Folk'], instrumentation: ['tagelharpa'], mood: ['rowing song'], vocal: ['female viking vocals'], intent: ['workout viking music'], audience: ['norse community'] }, 'Finish the Song', 'Yrsa Hald')
    for (const good of ['nordic folk', 'viking folk', 'tagelharpa', 'rowing song', 'workout viking music', 'Yrsa Hald']) expect(tags).toContain(good)
    for (const bad of ['new music', 'music video 2026', 'Finish the Song official video']) expect(tags).not.toContain(bad)
    expect(tags.filter(t => mentions(t, 'Finish the Song'))).toHaveLength(3)
    expect(tags.filter(t => t.toLowerCase() === 'nordic folk')).toHaveLength(1)
  })
  it('hashtag genérica não passa', () => expect(['#MusicVideo', '#NewMusic', '#VikingFolk'].map(usefulHashtag)).toEqual([false, false, true]))
})

describe('Aprendizado do canal', () => {
  it('separa o que foi aprovado, descartado e o que rendeu acima do normal', () => {
    const block = learningBlock({ approved: [{ title: 'Aprovado', strategy: 'identity', edited: false }], rejected: ['Descartado'], results: [{ title: 'Estourou', url: 'u', views: 9000, perDay: 90, ratio: 3 }, { title: 'Normal', url: 'u', views: 900, perDay: 30, ratio: 1 }], resultsNote: null })
    expect(block).toContain('Frase de peso (1)'); expect(block).toContain('Descartado'); expect(block).toContain('Estourou'); expect(block).not.toContain('Normal"')
    expect(block).toContain('nunca como prova de que o título causou')
    expect(learningBlock(EMPTY_RELEASE_LEARNING)).toBe('')
  })
  it('calcula ritmo diário e mediana sem inventar para vídeo do dia', () => {
    const now = Date.parse('2026-12-29T00:00:00Z')
    expect(viewsPerDay(1000, '2026-12-19T00:00:00Z', now)).toBe(100)
    expect(viewsPerDay(1000, '2026-12-28T20:00:00Z', now)).toBeNull()
    expect(viewsPerDay(1000, 'x', now)).toBeNull()
    expect([median([]), median([3, 1, 2]), median([1, 2, 3, 4])]).toEqual([0, 2, 2.5])
  })
})
