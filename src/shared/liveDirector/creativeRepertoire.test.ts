import { describe, expect, it } from 'vitest'
import {
  detectDuplicateSignatureGestures,
  detectUsedCreativeMotifs,
  LIVE_DIRECTOR_CREATIVE_REPERTOIRE,
  pickVariedConcertIdeaForSegment,
  selectFreshShowInspirations,
} from './creativeRepertoire'

describe('creativeRepertoire — direção dinâmica e antirrepetição de shows', () => {
  it('seleciona pacote equilibrado incluindo plateia cantando, interação palco↔plateia, micro-histórias e banda', () => {
    const res = selectFreshShowInspirations({
      seed: 'proj-1:trk-1:first',
      hasBand: true,
      bandLineup: 'bateria, guitarra, baixo e teclado',
      venue: 'Vale ao ar livre no pôr do sol',
      atmosphere: 'Show acústico-country emocionante',
      artistStyle: 'Country gospel vibrante',
      bpm: 118,
      hasVocalChorus: true,
    })

    const families = new Set(res.selected.map((item) => item.family))
    expect(families.has('audience_singing')).toBe(true)
    expect(families.has('stage_crowd_interaction')).toBe(true)
    expect(families.has('human_micro_stories')).toBe(true)
    expect(families.has('band_chemistry')).toBe(true)
    expect(families.has('dynamic_stage_camera')).toBe(true)
    expect(res.selected.filter((item) => item.family === 'audience_singing').length).toBeGreaterThanOrEqual(2)
    expect(res.promptBrief).toContain('Plateia cantando em coro')
    expect(res.promptBrief).toContain('Troca viva palco ↔ plateia')
    expect(res.promptBrief).toContain('REGRA ANTI-CLICHÊ')
  })

  it('evita motivos usados recentemente no artista e no take anterior ao regerar', () => {
    const first = selectFreshShowInspirations({
      seed: 'proj-2:trk-1:first',
      hasBand: true,
      bandLineup: 'bateria, guitarra e baixo',
      venue: 'Teatro de madeira acolhedor',
      atmosphere: 'Show íntimo emocional',
      bpm: 80,
      hasVocalChorus: true,
      recentlyUsedIdeaIds: ['fan_blows_kiss_stage', 'phone_recording_warm_glow', 'chorus_friends_embrace'],
    })

    const firstIds = new Set(first.selected.map((i) => i.id))
    expect(firstIds.has('fan_blows_kiss_stage')).toBe(false)
    expect(firstIds.has('phone_recording_warm_glow')).toBe(false)
    expect(first.avoidedRecentlyUsed.map((a) => a.id)).toContain('fan_blows_kiss_stage')
    expect(first.promptBrief).toContain('MOTIVOS JÁ USADOS RECENTEMENTE')

    const secondTake = selectFreshShowInspirations({
      seed: 'proj-2:trk-1:2026-12-21T15:00:00Z',
      hasBand: true,
      bandLineup: 'bateria, guitarra e baixo',
      venue: 'Teatro de madeira acolhedor',
      atmosphere: 'Show íntimo emocional',
      bpm: 80,
      hasVocalChorus: true,
      recentlyUsedIdeaIds: ['fan_blows_kiss_stage', 'phone_recording_warm_glow'],
      previousTakeIdeaIds: [...firstIds],
    })

    const overlap = secondTake.selected.filter((i) => firstIds.has(i.id))
    expect(overlap.length).toBeLessThan(secondTake.selected.length / 2)
  })

  it('respeita shows solo sem banda (sem sugerir baterista/guitarrista) e detecta motivos usados e duplicados', () => {
    const solo = selectFreshShowInspirations({
      seed: 'proj-solo:trk-1:first',
      hasBand: false,
      venue: 'Capela acústica',
      atmosphere: 'Intimista',
      hasVocalChorus: true,
    })
    expect(solo.selected.every((i) => !i.requiresBand)).toBe(true)

    const used = detectUsedCreativeMotifs([
      'Fã dando tchau animado pro cantor na grade',
      'Close 85mm of a smiling fan blowing a kiss toward the band',
      'Amigos abraçados cantando o refrão na primeira fileira',
    ])
    expect(used).toContain('fan_waves_hello_stage')
    expect(used).toContain('fan_blows_kiss_stage')
    expect(used).toContain('chorus_friends_embrace')

    const dupes = detectDuplicateSignatureGestures([
      { title: 'Beijo soprado 1', actionDescription: 'Fã mandando beijo pro cantor' },
      { title: 'Beijo soprado 2', actionDescription: 'Outra fã blowing a kiss to the guitarist' },
      { title: 'Amigos cantando', actionDescription: 'Amigos abraçados cantando o refrão' },
    ])
    expect(dupes).toHaveLength(1)
    expect(dupes[0]?.id).toBe('fan_blows_kiss_stage')
    expect(dupes[0]?.count).toBe(2)
  })

  it('seleciona ideias locais variadas sem repetir o mesmo motivo em sequência na Camada B', () => {
    const used = new Set<string>()
    const picks = ['chorus', 'verse', 'climax', 'bridge', 'chorus'].map((trigger, idx) => {
      const idea = pickVariedConcertIdeaForSegment({
        layer: 'layerB_flow_broll',
        trigger,
        energy: trigger === 'climax' ? 'explosive' : trigger === 'chorus' ? 'high' : 'medium',
        seed: `song-A:${idx}:${trigger}`,
        usedIds: used,
        hasBand: true,
      })
      used.add(idea.id)
      return idea
    })

    expect(new Set(picks.map((p) => p.id)).size).toBe(picks.length)
    expect(picks.some((p) => p.family === 'audience_singing')).toBe(true)
    expect(LIVE_DIRECTOR_CREATIVE_REPERTOIRE.length).toBeGreaterThanOrEqual(30)
  })
})
