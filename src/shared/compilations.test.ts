import { describe, expect, it } from 'vitest'
import {
  composeCompilationDescription,
  computeCompilationCadence,
  computeCompilationTrackTimestamps,
  formatCompilationChapters,
  isCompilationFocusChannel,
  selectCompilationTracks,
  type CompilationHistoryEntry,
  type CompilationTrackCandidate,
} from './compilations'

function makeCandidates(total: number): CompilationTrackCandidate[] {
  return Array.from({ length: total }, (_, idx) => ({
    trackId: `track-${idx + 1}`,
    projectId: `proj-${idx + 1}`,
    title: `Louvor ${idx + 1}`,
    audioPath: `C:\\audio\\louvor-${idx + 1}.wav`,
    durationSec: 210 + idx * 12,
    usageCount: 0,
    lastUsedAt: null,
    lastCompilationId: null,
    usedInPrevious: false,
    defaultImagePath: `C:\\img\\louvor-${idx + 1}.jpg`,
    defaultImageUrl: null,
  }))
}

describe('compilations — foco, antirrepetição, cadência e capítulos', () => {
  it('identifica apenas o canal Daniel de Jesus como foco inicial', () => {
    expect(isCompilationFocusChannel('Daniel de Jesus')).toBe(true)
    expect(isCompilationFocusChannel('  dániel de jesus  ')).toBe(true)
    expect(isCompilationFocusChannel('Daniel de Jesus Oficial')).toBe(true)
    expect(isCompilationFocusChannel('Daniel Diau')).toBe(false)
    expect(isCompilationFocusChannel('Outro Cantor')).toBe(false)
    expect(isCompilationFocusChannel(null)).toBe(false)
  })

  it('gera 6 coletâneas seguidas sem duplicar faixas, sem repetir sequência/pares e com sobreposição <= 2', () => {
    const baseCandidates = makeCandidates(16)
    const history: CompilationHistoryEntry[] = []
    const usageCount = new Map<string, number>()
    const lastUsedAt = new Map<string, string>()

    const seenSets = new Set<string>()
    const seenSequences = new Set<string>()
    const seenPairs = new Set<string>()

    for (let round = 0; round < 6; round += 1) {
      const prevSet = new Set(history[0]?.trackIds ?? [])
      const candidates = baseCandidates.map((c) => ({
        ...c,
        usageCount: usageCount.get(c.trackId) ?? 0,
        lastUsedAt: lastUsedAt.get(c.trackId) ?? null,
        usedInPrevious: prevSet.has(c.trackId),
      }))

      const plan = selectCompilationTracks({
        candidates,
        history,
        count: 7,
        maxOverlapWithPrevious: 2,
        seed: 1000 + round * 37,
      })

      const ids = plan.tracks.map((t) => t.trackId)
      expect(ids).toHaveLength(7)
      // Zero duplicadas dentro da mesma coletânea
      expect(new Set(ids).size).toBe(7)
      // Sobreposição controlada com a anterior
      expect(plan.diagnostics.reusedFromPreviousCount).toBeLessThanOrEqual(2)
      // Nunca repetir conjunto nem sequência exata
      const setKey = [...ids].sort().join('|')
      const seqKey = ids.join('|')
      expect(seenSets.has(setKey)).toBe(false)
      expect(seenSequences.has(seqKey)).toBe(false)
      seenSets.add(setKey)
      seenSequences.add(seqKey)

      if (history[0]) {
        expect(ids[0]).not.toBe(history[0].trackIds[0])
      }
      for (let i = 0; i < ids.length - 1; i += 1) {
        const pair = `${ids[i]}->${ids[i + 1]}`
        expect(seenPairs.has(pair)).toBe(false)
        seenPairs.add(pair)
      }

      const date = `2026-12-${String(1 + round * 14).padStart(2, '0')}`
      for (const id of ids) {
        usageCount.set(id, (usageCount.get(id) ?? 0) + 1)
        lastUsedAt.set(id, date)
      }
      history.unshift({
        id: `comp-${round + 1}`,
        trackIds: ids,
        visualMode: round % 2 === 0 ? 'single_image' : 'per_track_image',
        scheduledDate: date,
        createdAt: `${date}T12:00:00.000Z`,
        title: `Coletânea #${round + 1}`,
      })
    }
  })

  it('alterna automaticamente o modo visual e calcula cadência quinzenal pulando datas ocupadas', () => {
    const first = computeCompilationCadence([], { now: new Date(2026, 11, 28) })
    expect(first.isDueNow).toBe(true)
    expect(first.recommendedVisualMode).toBe('single_image')
    expect(first.nextDueDate).toBe('2026-12-28')

    const second = computeCompilationCadence(
      [
        {
          id: 'c1',
          trackIds: ['t1', 't2', 't3', 't4', 't5'],
          visualMode: 'single_image',
          scheduledDate: '2026-12-28',
          createdAt: '2026-12-28T10:00:00.000Z',
          title: 'Coletânea #1',
        },
      ],
      {
        now: new Date(2027, 0, 2),
        occupiedDates: new Set(['2027-01-11']),
      },
    )
    expect(second.recommendedVisualMode).toBe('per_track_image')
    expect(second.daysUntilNext).toBe(9)
    expect(second.isDueNow).toBe(false)
    // 2026-12-28 + 14 dias = 2027-01-11 (ocupado) -> pula para 2027-01-12
    expect(second.nextDueDate).toBe('2027-01-12')

    const third = computeCompilationCadence(
      [
        {
          id: 'c2',
          trackIds: ['t6', 't7', 't8', 't9', 't10'],
          visualMode: 'per_track_image',
          scheduledDate: '2026-12-10',
          createdAt: '2026-12-10T10:00:00.000Z',
          title: 'Coletânea #2',
        },
      ],
      { now: new Date(2026, 11, 28) },
    )
    expect(third.recommendedVisualMode).toBe('single_image')
    expect(third.isDueNow).toBe(true)
  })

  it('calcula timestamps exatos, capítulos em horas quando >= 1h e limita descrição a 5000 bytes sem cortar links', () => {
    const computed = computeCompilationTrackTimestamps(
      [
        { trackId: 'a', projectId: null, title: 'Música Um', audioPath: 'a.wav', durationSec: 1800, imagePath: null },
        { trackId: 'b', projectId: null, title: 'Música Dois', audioPath: 'b.wav', durationSec: 1900, imagePath: null },
      ],
      2,
    )
    expect(computed.tracks[0]!.startSec).toBe(0)
    expect(computed.tracks[1]!.startSec).toBe(1802)
    expect(computed.totalDurationSec).toBe(3702)

    const chapters = formatCompilationChapters(computed.tracks, computed.totalDurationSec)
    expect(chapters).toContain('0:00:00 Música Um')
    expect(chapters).toContain('0:30:02 Música Dois')

    const description = composeCompilationDescription({
      hook: 'Coletânea especial de Daniel de Jesus.',
      about: 'Texto longo '.repeat(600),
      hashtags: ['DanielDeJesus', 'Louvor'],
      tracks: computed.tracks,
      totalDurationSec: computed.totalDurationSec,
      artistName: 'Daniel de Jesus',
      links: [{ name: 'Spotify', url: 'https://open.spotify.com/artist/daniel' }],
    })
    expect(new TextEncoder().encode(description).length).toBeLessThanOrEqual(5000)
    expect(description).toContain('https://open.spotify.com/artist/daniel')
    expect(description).toContain('0:00:00 Música Um')
    expect(description).toContain('#DanielDeJesus')
  })
})
