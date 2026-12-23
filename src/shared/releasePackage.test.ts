import { describe, expect, it } from 'vitest'
import { composeReleaseDescription, normalizeChannelLinks, normalizeReleaseArt, normalizeReleaseResearch, normalizeReleaseTexts, releaseImagePrompt, youtubeVideoId } from './releasePackage'

describe('Links do cantor', () => {
  it('aceita nomes livres, completa https e ignora linhas vazias', () => {
    expect(normalizeChannelLinks([{ name: ' Spotify ', url: 'open.spotify.com/artist/1' }, { name: '', url: '' }, { name: 'Loja do cantor', url: 'https://loja.com/' }]))
      .toEqual([{ name: 'Spotify', url: 'https://open.spotify.com/artist/1' }, { name: 'Loja do cantor', url: 'https://loja.com/' }])
  })
  it.each([[{ name: 'X', url: 'javascript:alert(1)' }], [{ name: 'X', url: 'file:///c:/a' }], [{ name: 'X', url: '' }], [{ name: '', url: 'https://a.com' }], [{ name: 'X', url: 'https://u:p@a.com' }]])('recusa %o', link => {
    expect(() => normalizeChannelLinks([link])).toThrow()
  })
  it('entram antes das hashtags e nunca são cortados pelo limite do YouTube', () => {
    const links = [{ name: 'Deezer', url: 'https://deezer.com/a' }]
    expect(composeReleaseDescription('Texto.\n\n#fe #louvor', 'Daniel', links)).toBe('Texto.\n\nDaniel\nDeezer: https://deezer.com/a\n\n#fe #louvor')
    const long = composeReleaseDescription('a'.repeat(4990), 'Daniel', links)
    expect(long.length).toBeLessThanOrEqual(5000)
    expect(long).toContain('https://deezer.com/a')
    expect(composeReleaseDescription('Texto.', 'Daniel', [])).toBe('Texto.')
  })
})
describe('Textos e pesquisa', () => {
  it('descarta títulos longos e repetidos, tira links inventados e respeita o limite das tags', () => {
    const texts = normalizeReleaseTexts({ titles: [{ title: 'x'.repeat(101) }, { title: 'Bom <título>', angle: 'a', reason: 'b' }, { title: 'bom título' }], description: 'Ouça em https://falso.com/x agora', tags: Array.from({ length: 90 }, (_, i) => 'tag longa ' + i) })
    expect(texts.titles.map(t => t.title)).toEqual(['Bom título'])
    expect(texts.description).not.toContain('http')
    expect(texts.tags.length).toBeLessThanOrEqual(500)
    expect(() => normalizeReleaseTexts({ titles: [], description: 'x', tags: [] })).toThrow()
  })
  it('só considera endereços de vídeo do YouTube', () => {
    expect(youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1')).toBe('dQw4w9WgXcQ')
    expect(youtubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(youtubeVideoId('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ')).toBeNull()
    expect(normalizeReleaseResearch({ examples: [{ url: 'https://youtu.be/dQw4w9WgXcQ', why: 'a' }, { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', why: 'b' }, { url: 'https://site.com', why: 'c' }], patterns: ['p'], avoid: [] }).candidates).toEqual([{ id: 'dQw4w9WgXcQ', why: 'a' }])
  })
})
describe('Direções de arte', () => {
  const item = { concept: 'c', lettering: 'FICA AQUI', typography: 'carved wood', palette: 'moss and bone', prompt: 'A scene' }
  it('exige o conjunto completo e a capa usa o nome oficial', () => {
    const art = normalizeReleaseArt({ thumbnails: [item, item, item], covers: [item, item] }, 'O Céu Não Atrasou')
    expect(art.map(a => a.lettering)).toEqual(['FICA AQUI', 'FICA AQUI', 'FICA AQUI', 'O Céu Não Atrasou', 'O Céu Não Atrasou'])
    expect(releaseImagePrompt(art[3]!, 'Daniel')).toContain('"O Céu Não Atrasou" with the artist name "Daniel"')
    expect(releaseImagePrompt(art[0]!, 'Daniel')).toContain('carved wood')
    expect(() => normalizeReleaseArt({ thumbnails: [item], covers: [item, item] }, 'X')).toThrow()
  })
})
