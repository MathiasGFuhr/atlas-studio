import { describe, expect, it } from 'vitest'
import { libraryGenres, libraryIdeas, libraryReferences, THUMB_LIBRARY, type ThumbLibraryGenre } from './thumbReferenceLibrary'

const entries = Object.values(THUMB_LIBRARY).flat()
describe('biblioteca de thumbs reais', () => {
  it('tem mais de 300 vídeos válidos e sem repetição', () => {
    expect(entries.length).toBeGreaterThan(300)
    expect(new Set(entries.map(e => e.id)).size).toBe(entries.length)
    for (const e of entries) { expect(e.id).toMatch(/^[\w-]{11}$/); expect(e.channel).not.toBe(''); expect(e.title).not.toBe('') }
  })
  it('cobre cada gênero com thumbs desenhadas suficientes para dispensar a pesquisa', () => {
    for (const genre of Object.keys(THUMB_LIBRARY) as ThumbLibraryGenre[]) expect(THUMB_LIBRARY[genre].filter(e => e.design).length, genre).toBeGreaterThanOrEqual(12)
  })
  it.each([
    [['Gospel'], ['gospel']], [['Worship'], ['gospel']], [['Country Gospel'], ['country-gospel']], [['Sertanejo', 'Música cristã'], ['country-gospel', 'sertanejo']],
    [['Country'], ['country']], [['Sertanejo universitário'], ['sertanejo']], [['Pop árabe'], ['arabic', 'pop']], [['Khaleeji'], ['arabic']],
    [['Blues Rock', 'Hard Rock'], ['blues', 'rock']], [['Folk gospel', 'Southern rock cristão'], ['country-gospel', 'folk', 'rock']], [['Nordic Folk'], ['folk']], [['Bossa nova'], ['pop']], [['Trap'], []], [[], []],
  ] as const)('%j estuda %j', (genres, expected) => { expect(libraryGenres(genres)).toEqual(expected) })
  it('a amostra é estável, muda com a música, respeita os excluídos e varia os canais', () => {
    const pick = (seed: string, except: string[] = []) => libraryReferences(['Country'], seed, 8, except).map(r => r.url)
    expect(pick('a')).toEqual(pick('a'))
    expect(pick('a')).not.toEqual(pick('outra música'))
    expect(new Set(pick('a')).size).toBe(8)
    const first = pick('a')[0]!.slice(-11)
    expect(pick('a', [first]).some(u => u.endsWith(first))).toBe(false)
    const channels = libraryReferences(['Country'], 'a', 8).map(r => r.channel)
    for (const c of channels) expect(channels.filter(x => x === c).length).toBeLessThanOrEqual(2)
    expect(libraryReferences(['Trap'], 'a', 8)).toEqual([])
  })
  it('os modelos de outros gêneros vêm de várias prateleiras e nunca do próprio gênero', () => {
    const own = new Set(THUMB_LIBRARY.gospel.map(e => e.id)), ideas = libraryIdeas(['Gospel'], 'a', 4).map(r => r.url.slice(-11))
    expect(ideas).toHaveLength(4)
    expect(ideas.some(id => own.has(id))).toBe(false)
    expect(new Set(ideas.map(id => Object.entries(THUMB_LIBRARY).find(([, list]) => list.some(e => e.id === id))![0])).size).toBe(4)
    expect(libraryIdeas(['Trap'], 'a', 12)).toHaveLength(12)
  })
})
