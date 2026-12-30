import { describe, expect, it } from 'vitest'
import { TITLE_LIBRARY, titleReferences, titleReferencesBlock, withoutChannel } from './titleReferenceLibrary'

describe('Biblioteca de títulos reais', () => {
  it('todo canal mostra o que funcionou, com o desempenho do lado certo', () => {
    expect(TITLE_LIBRARY.length).toBeGreaterThan(60)
    for (const c of TITLE_LIBRARY) {
      expect(c.strong.length, c.channel).toBeGreaterThan(0)
      for (const t of c.strong) expect(t.lift, `${c.channel}: ${t.title}`).toBeGreaterThanOrEqual(2)
      for (const t of c.weak) expect(t.lift, `${c.channel}: ${t.title}`).toBeLessThan(0.6)
    }
    expect(TITLE_LIBRARY.some(c => c.weak.length)).toBe(true)
    expect(new Set(TITLE_LIBRARY.map(c => c.language))).toEqual(new Set(['pt', 'en', 'es', 'other']))
  })
  it('mostra primeiro o mesmo gênero e o mesmo idioma, e muda de uma música para outra', () => {
    const daniel = titleReferences(['Sertanejo Gospel'], 'pt', 'Daniel|A', 4)
    expect(daniel.every(c => c.language === 'pt' && ['country-gospel', 'sertanejo', 'gospel'].includes(c.genre))).toBe(true)
    expect(titleReferences(['Classic Rock'], 'en-US', 'STONEHOUND|A', 1)[0]).toMatchObject({ language: 'en', genre: 'rock' })
    expect(titleReferences(['Folk'], 'en', 'a', 8)).toEqual(titleReferences(['Folk'], 'en', 'a', 8))
    expect(titleReferences(['Folk'], 'en', 'a', 8)).not.toEqual(titleReferences(['Folk'], 'en', 'b', 8))
    expect(titleReferences([], 'ja', 'x', 6)).toHaveLength(6)
  })
  it('na leitura às cegas, o nome do canal não aparece', () => {
    expect(withoutChannel('ON MY KNEES AGAIN | A Song About Prayer | Gospel Trails', 'Gospel Trails')).toBe('ON MY KNEES AGAIN | A Song About Prayer')
    expect(withoutChannel('Evan Nicole Bell - Catfish Blues', 'Evan Nicole Bell')).toBe('Catfish Blues'); expect(withoutChannel('Gospel Trails', 'Gospel Trails')).toBe('Gospel Trails')
    expect(titleReferencesBlock(titleReferences(['Country'], 'en', 'x', 1))).toMatch(/^Canal .+\n {2}FUNCIONOU \(.+x o normal do canal\): .+/)
  })
})
