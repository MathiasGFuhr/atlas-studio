import { describe, expect, it } from 'vitest'
import type { MusicSegment } from '../musicAnalysis'
import { applyEditorClassification, editorChoiceOf } from './editorClassification'
import type { PlannedMusicCut } from './cutPlanner'

const planCut = (n: number, start: number, end: number, sung: boolean, extra: Partial<PlannedMusicCut> = {}): PlannedMusicCut =>
  ({
    sceneNumber: n, label: `Corte ${n}`, intervalClass: sung ? 'lead_vocal' : 'instrumental', requiresLipSync: sung,
    editStart: start, editEnd: end, editDuration: end - start,
    editStartSec: start, editEndSec: end, editDurationSec: end - start,
    genStart: start - 0.2, genEnd: end + 0.2, genDuration: end - start + 0.4,
    genStartSec: start - 0.2, genEndSec: end + 0.2, genDurationSec: end - start + 0.4,
    appliedPreMarginSec: 0.2, appliedPostMarginSec: 0.2, syncOffsetSec: 0.2,
    editorialLyricExcerpt: sung ? 'verso cantado' : '',
    ...extra,
  }) as PlannedMusicCut
const mark = (start: number, end: number, extra: Partial<MusicSegment>): MusicSegment =>
  ({ id: `${start}`, start, end, label: '', source: 'manual', ...extra })

describe('escolha do editor de música', () => {
  it('lê as quatro opções e ignora trecho sem opinião', () => {
    expect(editorChoiceOf(mark(0, 1, { reviewedChoice: 'plateia', kind: 'canto' }))).toBe('plateia')
    expect(editorChoiceOf(mark(0, 1, { kind: 'banda' }))).toBe('banda_instrumental')
    expect(editorChoiceOf(mark(0, 1, { kind: 'canto' }))).toBe('canto')
    expect(editorChoiceOf(mark(0, 1, { kind: 'fala' }))).toBe('canto')
    expect(editorChoiceOf(mark(0, 1, { kind: 'incerto' }))).toBeNull()
    expect(editorChoiceOf(mark(0, 1, { kind: 'banda', requiresReview: true }))).toBeNull()
    expect(editorChoiceOf(mark(0, 1, {}))).toBeNull()
  })

  it('banda no editor tira o cantor do corte que a análise achou cantado', () => {
    const [cut] = applyEditorClassification([planCut(1, 0, 8, true)], [mark(0, 8, { kind: 'banda' })])
    expect(cut).toMatchObject({ requiresLipSync: false, intervalClass: 'instrumental', editorChoice: 'banda_instrumental', editorialLyricExcerpt: '' })
  })

  it('canto no editor põe o cantor onde a análise não ouviu voz', () => {
    const [cut] = applyEditorClassification([planCut(1, 0, 8, false)], [mark(0, 8, { kind: 'canto' })])
    expect(cut).toMatchObject({ requiresLipSync: true, intervalClass: 'lead_vocal', editorChoice: 'canto' })
  })

  it('divide o corte onde a escolha muda, sem perder cobertura nem margem de sincronia', () => {
    const cuts = applyEditorClassification(
      [planCut(1, 0, 8, true), planCut(2, 8, 16, true)],
      [mark(0, 5, { kind: 'canto' }), mark(5, 16, { kind: 'banda' })],
    )
    expect(cuts.map((c) => [c.sceneNumber, c.editStartSec, c.editEndSec, c.requiresLipSync])).toEqual([
      [1, 0, 5, true], [2, 5, 8, false], [3, 8, 16, false],
    ])
    expect(cuts[1]).toMatchObject({ genStartSec: 5, genEndSec: 8, syncOffsetSec: 0, editDurationSec: 3 })
  })

  it('não cria lasca menor que um segundo: vale a escolha que ocupa mais o corte', () => {
    const cuts = applyEditorClassification([planCut(1, 0, 8, true)], [mark(0, 7.4, { kind: 'canto' }), mark(7.4, 8, { kind: 'banda' })])
    expect(cuts).toHaveLength(1)
    expect(cuts[0]).toMatchObject({ editorChoice: 'canto', requiresLipSync: true })
  })

  it('sem classificação, o plano sai idêntico', () => {
    const plan = [planCut(1, 0, 8, true), planCut(2, 8, 16, false)]
    expect(applyEditorClassification(plan, [])).toEqual(plan)
    expect(applyEditorClassification(plan, [mark(0, 16, {})])).toEqual(plan)
  })

  it('coral ou backing isolado não vira cantor solo', () => {
    const [cut] = applyEditorClassification([planCut(1, 0, 8, true)], [mark(0, 8, { kind: 'canto', subtype: 'CHOIR_ONLY' })])
    expect(cut).toMatchObject({ requiresLipSync: false, intervalClass: 'choir' })
  })

  it('guarda o instrumento do solo marcado no editor', () => {
    const [cut] = applyEditorClassification([planCut(1, 0, 8, false)], [mark(0, 8, { kind: 'banda', subtype: 'DRUM_SOLO' })])
    expect(cut.editorSubtype).toBe('DRUM_SOLO')
  })
})
