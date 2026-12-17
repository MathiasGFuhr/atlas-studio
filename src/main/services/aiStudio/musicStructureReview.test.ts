import { describe, expect, it } from 'vitest'
import { vocalEvidenceForWindow } from '../../../shared/aiStudio/ltxDispatchPrompt'
import type { MusicStructureReview, MusicTrack } from '../../../shared/musicAnalysis'
import { applyMusicStructureReview, getMusicStructureReviewState, musicStructureBasis } from './musicStructureReview'

describe('revisão da estrutura da música', () => {
  const track: MusicTrack = {
    id: 'master',
    name: 'Canção',
    originalPath: 'master.wav',
    previewPath: 'preview.wav',
    duration: 16,
    cutMode: 'automatico',
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
    cuts: Array.from({ length: 4 }, (_, index) => ({
      id: `cut-${index}`,
      start: index * 4,
      end: (index + 1) * 4,
      source: 'auto',
      label: 'Trecho',
      kind: 'canto',
      subtype: 'lead_vocal',
      requiresReview: true,
    })),
    captions: [{ start: 4, end: 7, text: 'Verso alinhado pela análise' }],
  }
  const review: MusicStructureReview = {
    basis: musicStructureBasis(track),
    confirmedAt: track.createdAt,
    edits: [
      { cutId: 'cut-0', choice: 'canto' },
      { cutId: 'cut-1', choice: 'banda_instrumental' },
      { cutId: 'cut-2', choice: 'plateia' },
      { cutId: 'cut-3', choice: 'instrumental' },
    ],
  }

  it('aplica os quatro tipos sem alterar os tempos, as legendas ou a faixa original', () => {
    const result = applyMusicStructureReview(track, review)
    expect(result.captions).toBe(track.captions)
    expect(result.cuts.map(({ start, end }) => [start, end])).toEqual([[0, 4], [4, 8], [8, 12], [12, 16]])
    expect(result.cuts.map((cut) => cut.kind)).toEqual(['canto', 'banda', 'canto', 'banda'])
    expect(result.cuts[2]?.reviewedChoice).toBe('plateia')
    expect(track.cuts[1]?.kind).toBe('canto')
    expect(vocalEvidenceForWindow({
      startSec: 4, endSec: 8, captions: result.captions, cuts: result.cuts,
    }).vocalActivity).toBe('confirmed_pause')
  })

  it('solicita outra confirmação se um intervalo da análise mudou', () => {
    const updated = { ...track, cuts: track.cuts.map((cut) => cut.id === 'cut-0' ? { ...cut, end: 3.8 } : cut) }
    expect(getMusicStructureReviewState(track, review).confirmed).toBe(true)
    expect(getMusicStructureReviewState(updated, review)).toMatchObject({ needsConfirmation: true, edits: [] })
    expect(applyMusicStructureReview(updated, review)).toBe(updated)
  })
})
