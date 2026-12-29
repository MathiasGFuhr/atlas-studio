import { describe, expect, it } from 'vitest'
import { RELEASE_COVER_RULES, buildReleaseArtPrompt, buildReleaseDescriptionPrompt, buildReleaseResearchPrompt, checkReleasePair, composeReleaseDescription, coverWarnings, extractDescriptionEditorialSnippet, filledChannelLinks, matchReleaseTitle, mobileTitleCut, normalizeChannelLinks, normalizeReleaseArt, normalizeReleaseDescription, normalizeReleaseResearch, normalizeReleaseTexts, canTranslateTitles, normalizeReleaseTitles, releaseImagePrompt, selectedReleaseTitle, titleTranslation, youtubeVideoId } from './releasePackage'

describe('Links do cantor', () => {
  it('aceita nomes livres, completa https e ignora linhas vazias', () => {
    expect(normalizeChannelLinks([{ name: ' Spotify ', url: 'open.spotify.com/artist/1' }, { name: '', url: '' }, { name: 'Loja do cantor', url: 'https://loja.com/' }]))
      .toEqual([{ name: 'Spotify', url: 'https://open.spotify.com/artist/1' }, { name: 'Loja do cantor', url: 'https://loja.com/' }])
  })
  it.each([[{ name: 'X', url: 'javascript:alert(1)' }], [{ name: 'X', url: 'file:///c:/a' }], [{ name: 'X', url: '' }], [{ name: '', url: 'https://a.com' }], [{ name: 'X', url: 'https://u:p@a.com' }]])('recusa %o', link => {
    expect(() => normalizeChannelLinks([link])).toThrow()
  })
  it('o formulário descarta a sugestão sem endereço, mas avisa quando falta o endereço de um nome próprio', () => {
    expect(filledChannelLinks([{ name: 'Spotify', url: ' ' }, { name: 'Deezer', url: 'deezer.com/a' }])).toEqual([{ name: 'Deezer', url: 'https://deezer.com/a' }])
    expect(() => filledChannelLinks([{ name: 'Loja do cantor', url: '' }])).toThrow('Cole o endereço do link Loja do cantor.')
  })
  it('entram antes das hashtags e nunca são cortados pelo limite do YouTube', () => {
    const links = [{ name: 'Deezer', url: 'https://deezer.com/a' }]
    const extra = { artistName: 'Daniel', links, language: 'pt-BR', lyrics: '' }
    expect(composeReleaseDescription({ description: 'Texto.\n\n#fe #louvor' }, extra)).toBe('Texto.\n\nOUÇA NAS PLATAFORMAS\nDeezer: https://deezer.com/a\n\n#fe #louvor')
    const long = composeReleaseDescription({ description: 'ã'.repeat(4990) }, extra)
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(5000)
    expect(long).toContain('https://deezer.com/a')
    expect(composeReleaseDescription({ description: 'Texto.' }, { ...extra, links: [] })).toBe('Texto.')
  })
})
describe('Descrição profissional', () => {
  const texts = { description: 'Linha um.\nLinha dois.', about: 'A história.', invite: 'O que esta estrada lembra você?', hashtags: '#Fe #Folk' }
  const links = [{ name: 'Instagram', url: 'https://instagram.com/a' }, { name: 'Spotify', url: 'https://open.spotify.com/a' }, { name: 'YouTube Music', url: 'https://music.youtube.com/a' }, { name: 'Site oficial', url: 'https://artur.com/' }]
  it('sai em seções, com plataformas separadas das redes e a letra sem marcações do Suno', () => {
    expect(composeReleaseDescription(texts, { artistName: 'Artur', links, language: 'pt-BR', lyrics: '[Verse 1]\nFica com a gente\n\n\n[Chorus: soft]\nQue a tarde caiu (caiu) [pause]' })).toBe([
      'Linha um.\nLinha dois.', 'SOBRE A MÚSICA\nA história.', 'OUÇA NAS PLATAFORMAS\nSpotify: https://open.spotify.com/a\nYouTube Music: https://music.youtube.com/a',
      'ACOMPANHE ARTUR\nInstagram: https://instagram.com/a\nSite oficial: https://artur.com/', 'LETRA\nFica com a gente\n\nQue a tarde caiu (caiu)', 'O que esta estrada lembra você?', '#Fe #Folk'].join('\n\n'))
  })
  it('usa os títulos no idioma da música e nunca publica a letra pela metade', () => {
    const german = composeReleaseDescription(texts, { artistName: 'Artur', links: [], language: 'de', lyrics: 'Zeile' })
    expect(german).toContain('ÜBER DEN SONG'); expect(german).toContain('SONGTEXT\nZeile')
    const long = composeReleaseDescription(texts, { artistName: 'Artur', links, language: 'pt-BR', lyrics: 'verso\n'.repeat(1200) })
    expect(long).not.toContain('LETRA'); expect(long).toContain('#Fe #Folk')
  })
  it('separa as partes, tira links, aceita convite vazio e de 3 a 5 hashtags válidas', () => {
    const base = { titles: [{ title: 'T' }], hook: 'Um\nDois', about: 'Ouça em www.falso.com hoje', invite: '', tags: [] }
    const result = normalizeReleaseTexts({ ...base, hashtags: ['Música Cristã', '#Fe', '#fe', '', '#a', '#b', '#c', '#d'] })
    expect(result).toMatchObject({ description: 'Um\nDois', about: 'Ouça em hoje', invite: '', hashtags: '#MúsicaCristã #Fe #a #b #c' })
    expect(composeReleaseDescription(result, { artistName: 'Artur', links: [], language: 'pt-BR', lyrics: 'Verso' })).toBe(
      ['Um\nDois', 'SOBRE A MÚSICA\nOuça em hoje', 'LETRA\nVerso', '#MúsicaCristã #Fe #a #b #c'].join('\n\n'),
    )
    expect(() => normalizeReleaseTexts({ ...base, about: '' })).toThrow(/descrição/)
  })
  it('extrai só o texto editorial das descrições recentes, sem links, letra nem hashtags', () => {
    const full = [
      'Stonehound — Let the Good Days Be Good\nStop borrowing tomorrow’s trouble.',
      'ABOUT THE SONG\nFunny how fast your brain looks for a catch when things go right. https://spam.example',
      'LISTEN NOW\nSpotify: https://open.spotify.com/a',
      'LYRICS\nI am tired of keeping one eye open',
      '#Stonehound #RockAndRoll',
    ].join('\n\n')
    const snippet = extractDescriptionEditorialSnippet(full)
    expect(snippet).toContain('Stop borrowing tomorrow’s trouble.')
    expect(snippet).toContain('Funny how fast your brain looks for a catch')
    expect(snippet).not.toContain('ABOUT THE SONG')
    expect(snippet).not.toContain('Spotify')
    expect(snippet).not.toContain('keeping one eye open')
    expect(snippet).not.toContain('spam.example')
    expect(snippet).not.toContain('#Stonehound')
  })
  it('monta pesquisa e chamada dedicada de descrição com voz da formação, memória e regras anticlichê', () => {
    const ctx = {
      songName: 'Let the Good Days Be Good', artistName: 'Stonehound', languageBlock: 'IDIOMA: en',
      lyrics: '[Intro: electric guitar]\nLet the good days be good', recentTitles: ['Old Song'],
      recentDescriptions: ['Abertura antiga do canal que não deve se repetir.'],
      channelDescription: 'Classic rock and roll band from Texas.',
      projectDescription: 'Faixa principal do EP.',
      formationType: 'band' as const, artistNotes: '', neuralBlock: 'Evitar tom formal.',
    }
    const researchPrompt = buildReleaseResearchPrompt(ctx)
    expect(researchPrompt).toContain('descrições reais')
    expect(researchPrompt).toContain('descriptionPatterns')
    expect(researchPrompt).toContain('Classic rock and roll band from Texas.')
    expect(researchPrompt).toContain('Stonehound (banda)')

    const research = {
      examples: [{ title: 'Roadhouse Blues', channel: 'Band', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', why: 'direto' }],
      patterns: ['curto'], avoid: ['clichê'],
      descriptionPatterns: ['abre em primeira pessoa com cena concreta'],
      descriptionAvoid: ['terceira pessoa robótica'],
      provider: 'Codex', checkedAt: '2026-12-28T00:00:00.000Z',
    }
    const descPrompt = buildReleaseDescriptionPrompt(ctx, research, {
      title: 'Stop Ruining Your Good Days',
      rejectedDescriptions: ['A quick electric guitar run opens Stonehound.'],
    })
    for (const expected of [
      '1ª pessoa do plural',
      'Stop Ruining Your Good Days',
      'abre em primeira pessoa com cena concreta',
      'terceira pessoa robótica',
      'Abertura antiga do canal que não deve se repetir.',
      'A quick electric guitar run opens Stonehound.',
      'The song speaks to anyone who',
      'devolva string vazia "" por padrão',
      'NUNCA narre o arranjo como bula técnica',
    ]) expect(descPrompt).toContain(expected)
    expect(normalizeReleaseTitles({ titles: [{ title: 'Um', angle: 'a', reason: 'r' }] })).toHaveLength(1)
    expect(normalizeReleaseDescription({ hook: 'Linha forte', about: 'Texto real', invite: '', hashtags: ['#Stonehound'], tags: ['stonehound'] })).toMatchObject({ description: 'Linha forte', about: 'Texto real', invite: '', hashtags: '#Stonehound', tags: 'stonehound' })
  })
})
describe('Textos e pesquisa', () => {
  it('mostra a tradução só quando o título é de outro idioma e oferece traduzir os antigos', () => {
    const [title] = normalizeReleaseTitles({ titles: [{ title: 'Good Mood', angle: 'a', reason: 'r', translation: ' Bom humor ' }] })
    expect(titleTranslation(title!)).toBe('Bom humor')
    const old = { title: 'Good Mood', angle: 'a', reason: 'r' }
    expect([titleTranslation(old), titleTranslation({ ...old, translation: '' }), titleTranslation({ ...old, translation: 'good mood' })]).toEqual([null, null, null])
    expect(canTranslateTitles({ titles: [old], language: 'en' })).toBe(true)
    expect(canTranslateTitles({ titles: [old] })).toBe(true)
    expect(canTranslateTitles({ titles: [old], language: 'pt-BR' })).toBe(false)
    expect(canTranslateTitles({ titles: [{ ...old, translation: '' }], language: 'en' })).toBe(false)
  })
  it('resolve o título escolhido respeitando seleção explícita, fallback salvo e primeira opção', () => {
    const titles = [
      { title: 'Say It While They\'re Here | STONEHOUND', angle: 'a', reason: 'r1' },
      { title: 'Who Comes to Mind? — Say It While They\'re Here | STONEHOUND', angle: 'b', reason: 'r2' },
      { title: 'Words Left Unsaid — Say It While They\'re Here | STONEHOUND', angle: 'c', reason: 'r3' },
    ]
    expect(selectedReleaseTitle(null)).toBeUndefined()
    expect(selectedReleaseTitle({ titles: [] })).toBeUndefined()
    expect(selectedReleaseTitle({ titles })).toBe(titles[0])
    expect(selectedReleaseTitle({ titles, selectedTitle: titles[1]!.title })).toBe(titles[1])
    expect(selectedReleaseTitle({ titles, selectedTitle: '  words left unsaid — say it while they\'re here | stonehound  ' })).toBe(titles[2])
    expect(selectedReleaseTitle({ titles }, titles[1]!.title)).toBe(titles[1])
    // Escolha explícita do usuário prevalece sobre o título salvo anteriormente na publicação.
    expect(selectedReleaseTitle({ titles, selectedTitle: titles[0]!.title }, titles[1]!.title)).toBe(titles[0])
    expect(selectedReleaseTitle({ titles, selectedTitle: 'Título que não existe mais' })).toBe(titles[0])
    expect(matchReleaseTitle(titles, 123)).toBeUndefined()
  })
  it('descarta títulos longos e repetidos, tira links inventados e respeita o limite das tags', () => {
    const texts = normalizeReleaseTexts({ titles: [{ title: 'x'.repeat(101) }, { title: 'Bom <título>', angle: 'a', reason: 'b' }, { title: 'bom título' }], hook: 'Ouça em https://falso.com/x agora', about: 'Sobre', invite: '', hashtags: [], tags: Array.from({ length: 90 }, (_, i) => 'tag longa ' + i) })
    expect(texts.titles.map(t => t.title)).toEqual(['Bom título'])
    expect(texts.description).not.toContain('http')
    expect(texts.tags.length).toBeLessThanOrEqual(500)
    expect(() => normalizeReleaseTexts({ titles: [], hook: 'x', about: 'x', tags: [] })).toThrow()
  })
  it('só considera endereços de vídeo do YouTube', () => {
    expect(youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1')).toBe('dQw4w9WgXcQ')
    expect(youtubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(youtubeVideoId('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ')).toBeNull()
    expect(normalizeReleaseResearch({
      examples: [{ url: 'https://youtu.be/dQw4w9WgXcQ', why: 'a' }, { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', why: 'b' }, { url: 'https://site.com', why: 'c' }],
      patterns: ['p'], avoid: [], descriptionPatterns: ['voz natural'], descriptionAvoid: ['resumo escolar'],
    })).toEqual({
      candidates: [{ id: 'dQw4w9WgXcQ', why: 'a' }],
      patterns: ['p'], avoid: [], descriptionPatterns: ['voz natural'], descriptionAvoid: ['resumo escolar'],
    })
  })
})
describe('Par título e thumb', () => {
  it.each([
    ['Não É Saudade, É Coração Partido', 'CORACAO PARTIDO', ['coracao', 'partido']],
    ['Você Ainda Dorme do Meu Lado', 'DO MEU LADO', ['lado']],
    ['Du bist mein Straßenlicht', 'STRASSENLICHT AUS', ['strassenlicht']],
  ])('aponta em "%s" as palavras que "%s" repete', (title, lettering, repeated) => {
    expect(checkReleasePair(title, lettering).repeated.map(w => w.toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''))).toEqual(repeated)
  })
  it('não acusa palavras de ligação nem pedaços de outra palavra', () => {
    expect(checkReleasePair('A Dor de Quem Ficou com Você', 'E DE VOCÊ').repeated).toEqual([])
    expect(checkReleasePair('Amor Sem Volta', 'AMORES').repeated).toEqual([])
    expect(checkReleasePair('Você Ainda Dorme Quando Eu Saio', 'QUANDO AINDA ERA CEDO').repeated).toEqual([])
    expect(checkReleasePair('', 'NINGUÉM VOLTOU').warnings).toEqual([])
  })
  it('aceita quatro palavras no letreiro e avisa a partir da quinta', () => {
    expect(checkReleasePair('Outro', 'A PORTA FICOU ABERTA').warnings).toEqual([])
    expect(checkReleasePair('Outro', 'A PORTA AINDA FICOU ABERTA').warnings).toEqual([expect.stringContaining('5 palavras')])
  })
  it('mostra até onde o título aparece no celular, sem partir palavra', () => {
    expect(mobileTitleCut('x'.repeat(40))).toBeNull()
    expect(mobileTitleCut('Você Ainda Dorme do Meu Lado da Cama Toda Noite')).toBe('Você Ainda Dorme do Meu Lado da Cama')
    expect(mobileTitleCut('Você Ainda Dorme do Meu Lado da Minha Cama Vazia')).toBe('Você Ainda Dorme do Meu Lado da Minha')
    expect(mobileTitleCut('Você Ainda Dorme do Meu Lado da Vida Bela Hoje')).toBe('Você Ainda Dorme do Meu Lado da Vida')
    expect(mobileTitleCut('y'.repeat(50))).toBe('y'.repeat(40))
  })
})
describe('Direções de arte', () => {
  const item = { concept: 'c', lettering: 'FICA AQUI', typography: 'carved wood', palette: 'moss and bone', prompt: 'A scene' }
  const covers = { portrait: item, scene: item, symbol: item }
  const context = { songName: 'X', artistName: 'Daniel', languageBlock: '', lyrics: 'l', recentTitles: [], artistNotes: '', neuralBlock: '' }
  it('só thumbs: exige 2 musicais e 2 conceituais, sem pedir nem exigir capas', () => {
    const art = normalizeReleaseArt({ musical: [item, item], conceptual: [item, item] }, 'O Céu Não Atrasou', 'thumbnail')
    expect(art.map(a => [a.kind, a.style, a.lettering])).toEqual([
      ['thumbnail', 'musical', 'FICA AQUI'],
      ['thumbnail', 'musical', 'FICA AQUI'],
      ['thumbnail', 'conceptual', 'FICA AQUI'],
      ['thumbnail', 'conceptual', 'FICA AQUI'],
    ])
    expect(releaseImagePrompt(art[0]!, 'Daniel')).toContain('carved wood')
    expect(releaseImagePrompt(art[0]!, 'Daniel')).toContain('authentic musical performance scene')
    expect(() => normalizeReleaseArt({ musical: [item], conceptual: [item, item] }, 'X', 'thumbnail')).toThrow()
    expect(() => normalizeReleaseArt({ musical: [item, item], conceptual: [item] }, 'X', 'thumbnail')).toThrow()
    const prompt = buildReleaseArtPrompt(context, 'MASTER', { title: '', used: [], hasRecentThumbs: false, scope: 'thumbnail' })
    expect(prompt).toContain('exatamente 4 thumbnails 16:9')
    expect(prompt).toContain('"musical" (2 artes)')
    expect(prompt).toContain('"conceptual" (2 artes)')
    for (const part of ['- covers:', 'lettering das capas', 'capa symbol', ...RELEASE_COVER_RULES]) expect(prompt).not.toContain(part)
  })
  it('quando o artista é banda, instrui as 2 thumbs musicais a trazerem a banda real e mantém as 2 conceituais como antes', () => {
    const bandCtx = {
      ...context,
      artistName: 'Stonehound',
      formationType: 'band' as const,
      hasBandSheet: true,
      musicalStyleNotes: 'Classic southern rock',
      equipmentNotes: 'Gibson Les Paul, Vintage Ludwig kit',
      bandNotes: 'Integrantes cadastrados: Luke (Guitarra elétrica); Sam (Bateria)',
    }
    const prompt = buildReleaseArtPrompt(bandCtx, 'MASTER', {
      title: 'Rest of the Road', used: [], hasRecentThumbs: true, recentThumbsCount: 2, hasBandSheetImage: true, scope: 'thumbnail',
    })
    for (const expected of [
      'Stonehound (banda)',
      'Classic southern rock',
      'Gibson Les Paul',
      'Luke (Guitarra elétrica); Sam (Bateria)',
      'A última imagem anexada é a FICHA DA BANDA oficial',
      'OBRIGATORIAMENTE no estilo musical COM A BANDA',
      'ficha oficial da banda',
      'conceptual (2 thumbs no estilo conceitual/editorial)',
    ]) expect(prompt).toContain(expected)

    const [musical, , conceptual] = normalizeReleaseArt({ musical: [item, item], conceptual: [item, item] }, 'Rest of the Road', 'thumbnail')
    const musicalFlow = releaseImagePrompt(musical!, 'Stonehound', { hasBand: true, hasBandSheet: true })
    const conceptualFlow = releaseImagePrompt(conceptual!, 'Stonehound', { hasBand: true, hasBandSheet: true })
    expect(musicalFlow).toContain('attached band reference sheet')
    expect(musicalFlow).toContain('exact musicians playing their real instruments')
    expect(conceptualFlow).not.toContain('attached band reference sheet')
    expect(conceptualFlow).toContain('keep exactly the same face')
  })
  it('só capas: três modelos diferentes, sem pedir nem exigir thumbs', () => {
    const art = normalizeReleaseArt({ covers }, 'X', 'cover')
    // A capa usa o nome oficial, qualquer que seja a sugestão da IA.
    expect(art.map(a => a.lettering)).toEqual(['X', 'X', 'X'])
    expect(releaseImagePrompt(art[0]!, 'Daniel')).toContain('"X" with the artist name "Daniel"')
    expect(art.map(a => [a.kind, a.model])).toEqual([['cover', 'portrait'], ['cover', 'scene'], ['cover', 'symbol']])
    expect(() => normalizeReleaseArt({ covers: { portrait: item, scene: item } }, 'X', 'cover')).toThrow(/direções de arte/)
    const prompt = buildReleaseArtPrompt(context, 'MASTER', { title: '', used: [], hasRecentThumbs: false, scope: 'cover' })
    for (const part of ['MASTER', 'portrait', 'scene', 'symbol', ...RELEASE_COVER_RULES]) expect(prompt).toContain(part)
    expect(prompt).not.toContain('- thumbnails:')
  })
  it('a capa leva as regras das plataformas; só a de símbolo dispensa o rosto do artista', () => {
    const [portrait, , symbol] = normalizeReleaseArt({ covers }, 'X', 'cover').map(a => releaseImagePrompt(a, 'Daniel'))
    for (const prompt of [portrait!, symbol!]) expect(prompt).toMatch(/website address.*price.*store or streaming logo/)
    expect(portrait).toContain('exactly the same face')
    expect(symbol).not.toContain('exactly the same face')
    expect(symbol).toContain('without any person')
  })
})
describe('Capa para as plataformas', () => {
  it('avisa sobre formato, tamanho e arte repetida, e aceita a capa correta', () => {
    expect(coverWarnings({ width: 3000, height: 3000 })).toEqual([])
    expect(coverWarnings({ width: 4000, height: 3000 })).toEqual([expect.stringContaining('quadrada')])
    expect(coverWarnings({ width: 1400, height: 1400 })).toEqual([expect.stringContaining('3000 × 3000')])
    expect(coverWarnings({ width: 3000, height: 3000, reusedIn: 'Outra Música' })).toEqual([expect.stringContaining('“Outra Música”')])
  })
})
