import { describe, expect, it } from 'vitest'
import { RELEASE_COVER_RULES, buildReleaseArtPrompt, checkReleasePair, composeReleaseDescription, coverWarnings, filledChannelLinks, mobileTitleCut, normalizeChannelLinks, normalizeReleaseArt, normalizeReleaseResearch, normalizeReleaseTexts, releaseImagePrompt, youtubeVideoId } from './releasePackage'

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
  it('separa as partes, tira links e aceita de 3 a 5 hashtags válidas', () => {
    const base = { titles: [{ title: 'T' }], hook: 'Um\nDois', about: 'Ouça em www.falso.com hoje', invite: 'E você?', tags: [] }
    const result = normalizeReleaseTexts({ ...base, hashtags: ['Música Cristã', '#Fe', '#fe', '', '#a', '#b', '#c', '#d'] })
    expect(result).toMatchObject({ description: 'Um\nDois', about: 'Ouça em hoje', invite: 'E você?', hashtags: '#MúsicaCristã #Fe #a #b #c' })
    expect(() => normalizeReleaseTexts({ ...base, about: '' })).toThrow(/descrição/)
  })
})
describe('Textos e pesquisa', () => {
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
    expect(normalizeReleaseResearch({ examples: [{ url: 'https://youtu.be/dQw4w9WgXcQ', why: 'a' }, { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', why: 'b' }, { url: 'https://site.com', why: 'c' }], patterns: ['p'], avoid: [] }).candidates).toEqual([{ id: 'dQw4w9WgXcQ', why: 'a' }])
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
  it('só thumbs: exige as três, sem pedir nem exigir capas', () => {
    const art = normalizeReleaseArt({ thumbnails: [item, item, item] }, 'O Céu Não Atrasou', 'thumbnail')
    expect(art.map(a => [a.kind, a.lettering])).toEqual(Array(3).fill(['thumbnail', 'FICA AQUI']))
    expect(releaseImagePrompt(art[0]!, 'Daniel')).toContain('carved wood')
    expect(() => normalizeReleaseArt({ thumbnails: [item] }, 'X', 'thumbnail')).toThrow()
    const prompt = buildReleaseArtPrompt(context, 'MASTER', { title: '', used: [], hasRecentThumbs: false, scope: 'thumbnail' })
    expect(prompt).toContain('- thumbnails: 3')
    for (const part of ['- covers:', 'lettering das capas', 'capa symbol', ...RELEASE_COVER_RULES]) expect(prompt).not.toContain(part)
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
