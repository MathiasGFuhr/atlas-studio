import { describe, expect, it } from 'vitest'
import {
  captionAtTime,
  captionsInRange,
  filterHallucinatedPreviewCaptions,
  isCutActivelySung,
} from './captions'

describe('Atlas Preview — legendas sincronizadas e filtro de canto real', () => {
  it('remove alucinação isolada do Whisper na abertura instrumental ("Amém." antes de 21s instrumentais) e preserva versos e encerramento falado', () => {
    const raw = [
      { start: 9.04, end: 10.44, text: 'Amém.' },
      { start: 31.46, end: 39.62, text: 'As vezes só encosto a testa no volante desligado' },
      { start: 39.62, end: 40.08, text: 'falo' },
      { start: 219.24, end: 223.48, text: 'É assim que eu falo com Deus e Ele cuida de mim' },
      { start: 223.48, end: 230.46, text: 'Obrigado gente' },
      { start: 230.46, end: 237.68, text: 'Deus abençoe cada coração aqui' },
    ]
    const clean = filterHallucinatedPreviewCaptions(raw, 247.56)
    expect(clean.map((c) => c.text)).toEqual([
      'As vezes só encosto a testa no volante desligado',
      'falo',
      'É assim que eu falo com Deus e Ele cuida de mim',
      'Obrigado gente',
      'Deus abençoe cada coração aqui',
    ])
  })

  it('isCutActivelySung bloqueia LipSync na abertura instrumental e no corte da alucinação, liberando somente onde há canto real', () => {
    const captions = filterHallucinatedPreviewCaptions(
      [
        { start: 9.04, end: 10.44, text: 'Amém.' },
        { start: 31.46, end: 39.62, text: 'As vezes só encosto a testa no volante desligado' },
      ],
      247.56,
    )
    const cuts = [
      { editStartSec: 0, editEndSec: 7.452, requiresLipSync: false, intervalClass: 'instrumental', editorialLyricExcerpt: '' },
      { editStartSec: 7.452, editEndSec: 14.95, requiresLipSync: true, intervalClass: 'lead_vocal', editorialLyricExcerpt: 'Amém.' },
      { editStartSec: 14.95, editEndSec: 22.448, requiresLipSync: false, intervalClass: 'instrumental', editorialLyricExcerpt: '' },
      { editStartSec: 22.448, editEndSec: 31.46, requiresLipSync: false, intervalClass: 'instrumental', editorialLyricExcerpt: '' },
      { editStartSec: 31.46, editEndSec: 37.674, requiresLipSync: true, intervalClass: 'lead_vocal', editorialLyricExcerpt: 'As vezes só encosto a testa no volante' },
    ]
    expect(isCutActivelySung(cuts[0], cuts, 0, captions)).toBe(false)
    expect(isCutActivelySung(cuts[1], cuts, 1, captions)).toBe(false)
    expect(isCutActivelySung(cuts[2], cuts, 2, captions)).toBe(false)
    expect(isCutActivelySung(cuts[3], cuts, 3, captions)).toBe(false)
    expect(isCutActivelySung(cuts[4], cuts, 4, captions)).toBe(true)

    // Mesmo sem array de legendas (plano legado), bloqueia "Amém." isolado seguido de >= 8s instrumentais
    expect(isCutActivelySung(cuts[1], cuts, 1, [])).toBe(false)
    expect(isCutActivelySung(cuts[4], cuts, 4, [])).toBe(true)
  })

  it('captionAtTime e captionsInRange retornam a frase exata do instante e do trecho', () => {
    const captions = [
      { start: 31.46, end: 39.62, text: 'As vezes só encosto a testa no volante desligado' },
      { start: 41.74, end: 49.84, text: 'Já tentei parecer forte pra ninguém notar o peso' },
    ]
    expect(captionAtTime(captions, 10)).toBeNull()
    expect(captionAtTime(captions, 35)?.text).toContain('volante desligado')
    expect(captionsInRange(captions, 0, 15)).toEqual([])
    expect(captionsInRange(captions, 31.46, 37.67)).toHaveLength(1)
  })
})
