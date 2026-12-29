import { describe, expect, it } from 'vitest'
import { coverDurationWithMoments, missingConceptWardrobe } from './concept'

describe('momentos cobrindo a música', () => {
  it('estica o último momento até o fim e fecha o buraco do meio', () => {
    const moments = [{ start: 0, end: 12 }, { start: 50, end: 90 }]
    expect(coverDurationWithMoments(moments, 60).map((m) => [m.start, m.end])).toEqual([[0, 50], [50, 60]])
  })

  it('o primeiro momento começa em 0 mesmo que a IA tenha começado depois', () => {
    expect(coverDurationWithMoments([{ start: 10, end: 20 }], 60).map((m) => [m.start, m.end])).toEqual([[0, 60]])
  })

  it('sobreposição é cortada no início do seguinte, sem perder o texto', () => {
    const out = coverDurationWithMoments([{ start: 0, end: 30, title: 'A' }, { start: 20, end: 40, title: 'B' }], 60)
    expect(out.map((m) => [m.start, m.end, m.title])).toEqual([[0, 30, 'A'], [30, 60, 'B']])
  })

  it('sem momentos ou sem duração, nada muda', () => {
    expect(coverDurationWithMoments([], 60)).toEqual([])
    expect(coverDurationWithMoments([{ start: 5, end: 9 }], 0).map((m) => [m.start, m.end])).toEqual([[5, 9]])
  })

  it('momento que começa no fim da música é descartado em vez de zerar', () => {
    expect(coverDurationWithMoments([{ start: 0, end: 30 }, { start: 60, end: 60 }], 60).map((m) => [m.start, m.end])).toEqual([[0, 60]])
  })

  it('momento totalmente contido no anterior é descartado sem deixar sobreposição no seguinte', () => {
    const out = coverDurationWithMoments(
      [
        { start: 0, end: 80, title: 'A' },
        { start: 10, end: 50, title: 'B' },
        { start: 60, end: 90, title: 'C' },
      ],
      100,
    )
    expect(out.map((m) => [m.start, m.end, m.title])).toEqual([[0, 80, 'A'], [80, 100, 'C']])

    const atEnd = coverDurationWithMoments(
      [{ start: 0, end: 80, title: 'A' }, { start: 10, end: 50, title: 'B' }],
      100,
    )
    expect(atEnd.map((m) => [m.start, m.end, m.title])).toEqual([[0, 100, 'A']])

    const zeroMiddle = coverDurationWithMoments(
      [{ start: 0, end: 30, title: 'A' }, { start: 55, end: 55, title: 'X' }, { start: 40, end: 60, title: 'C' }],
      60,
    )
    expect(zeroMiddle.map((m) => [m.start, m.end, m.title])).toEqual([[0, 40, 'A'], [40, 60, 'C']])
  })
})

describe('figurino que a ideia deixou de fora', () => {
  const band = [{ name: 'Ana' }, { name: 'Léo' }]

  it('acusa banda sem figurino nenhum', () => {
    expect(missingConceptWardrobe({ wardrobeSecond: '', wardrobeBand: '' }, { withBand: true, formation: 'solo' }, band))
      .toEqual(['falta o figurino da banda'])
  })

  it('acusa integrante que o figurino não descreve, ignorando acento e caixa', () => {
    const idea = { wardrobeSecond: '', wardrobeBand: 'ANA de túnica de linho crua' }
    expect(missingConceptWardrobe(idea, { withBand: true, formation: 'solo' }, band)).toEqual(['o figurino da banda não descreve Léo'])
  })

  it('acusa o segundo cantor sem figurino na dupla', () => {
    expect(missingConceptWardrobe({ wardrobeSecond: '  ', wardrobeBand: '' }, { withBand: false, formation: 'duo' }, []))
      .toEqual(['falta o figurino do segundo cantor'])
  })

  it('não acusa nada quando a ideia cobre todo mundo, ou quando não há banda', () => {
    const idea = { wardrobeSecond: 'camisa branca', wardrobeBand: 'Ana de túnica; Léo de jaqueta' }
    expect(missingConceptWardrobe(idea, { withBand: true, formation: 'duo' }, band)).toEqual([])
    expect(missingConceptWardrobe({ wardrobeSecond: '', wardrobeBand: '' }, { withBand: true, formation: 'solo' }, [])).toEqual([])
    expect(missingConceptWardrobe({ wardrobeSecond: '', wardrobeBand: '' }, { withBand: false, formation: 'solo' }, band)).toEqual([])
  })
})
