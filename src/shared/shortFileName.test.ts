import { describe, expect, it } from 'vitest'
import { shortFileNames } from './shortFileName'

describe('nome do arquivo do Short', () => {
  it('usa o verso repetido e deixa os outros como alternativa', () => {
    expect(shortFileNames(['Lift him high,.', 'The Holy One.', 'Emmanuel, ring it out!', 'Emmanuel, ring it out', 'Oh']))
      .toEqual(['Emmanuel, ring it out', 'Lift him high', 'The Holy One'])
  })
  it('gera nome válido no Windows e corta em palavra inteira', () => {
    expect(shortFileNames(['Quem: "Deus"/amou?'])).toEqual(['Quem Deus amou'])
    const [long] = shortFileNames(['Pois quem firmou os meus passos nunca deixa de guardar o coração de quem espera'])
    expect(long).toBe('Pois quem firmou os meus passos nunca deixa de guardar o')
  })
  it('sem letra não inventa nome', () => {
    expect(shortFileNames(['', '♪', 'Oh'])).toEqual([])
  })
})
