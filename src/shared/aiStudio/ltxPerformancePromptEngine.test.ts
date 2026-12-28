import { describe, expect, it } from 'vitest'
import {
  auditLtxSceneConditioning,
  buildLtxControlledAbcdPlan,
  buildSpecializedLtxPerformancePrompt,
  inferInstrumentLtxMode,
  inferLtxPerformanceMode,
  type LtxPerformanceMode,
} from './ltxPerformancePromptEngine'

describe('ltxPerformancePromptEngine — geradores especializados de performance LTX e plano controlado A/B/C/D', () => {
  it('cobre todos os 12 modos especializados (canto, fala, vocalização, dueto, coral, pausa e instrumentos)', () => {
    const modes: LtxPerformanceMode[] = [
      'singing',
      'speech',
      'vocalise',
      'duet',
      'choir',
      'vocal_pause',
      'drums',
      'electric_guitar',
      'acoustic_guitar',
      'bass',
      'violin',
      'other_instrument',
    ]

    for (const mode of modes) {
      const out = buildSpecializedLtxPerformancePrompt({
        mode,
        workflowPreset: 'ltx-2.3-hq-a',
        baseVisualPrompt: 'Warm wooden stage with soft amber tungsten backlighting [cantor].',
        vocalIntervals: [{ startSec: 0.6, endSec: 5.4 }],
        generationDurationSec: 6.5,
        intensity: 'peak',
        performerName: 'Clara Mendes',
        partnerPerformerName: 'João Silva',
        instrumentName: mode === 'other_instrument' ? 'Grand Piano' : undefined,
        lyricExcerpt: 'Quando a luz acende no altar',
        experimentalIncludeLyrics: false,
      })

      expect(out.prompt.length).toBeGreaterThan(120)
      expect(out.prompt).not.toMatch(/\[cantor\]/) // proibido colchetes no LTX
      expect(out.lyricsIncluded).toBe(false)
      expect(out.prompt).not.toContain('Quando a luz acende no altar')
    }
  })

  it('coloca canto, articulação, mandíbula, respiração, vibrato e visibilidade da boca em 1º lugar e remove frase genérica fraca', () => {
    const out = buildSpecializedLtxPerformancePrompt({
      mode: 'singing',
      workflowPreset: 'ltx-2.3-hq-a',
      baseVisualPrompt: 'Daniel stands on stage. Daniel\'s lips articulate naturally with emotion. Warm spotlight.',
      vocalIntervals: [
        { startSec: 0.6, endSec: 3.2 },
        { startSec: 4.0, endSec: 6.1 },
      ],
      generationDurationSec: 6.8,
      intensity: 'peak',
      lyricExcerpt: 'A morte perdeu o trono',
      experimentalIncludeLyrics: false,
    })

    expect(out.prompt.startsWith('VOCAL PERFORMANCE PRIORITY')).toBe(true)
    expect(out.prompt).toContain('0.6s–3.2s, 4.0s–6.1s')
    expect(out.prompt).toContain('jaw drops')
    expect(out.prompt).toContain('vibrato')
    expect(out.prompt).toContain('breath intake')
    expect(out.prompt).toContain('unobstructed')
    expect(out.prompt).not.toMatch(/lips articulate naturally/i)
    expect(out.lyricsIncluded).toBe(false)
  })

  it('suporte experimental à letra funciona APENAS em canto/fala/dueto LTX quando habilitado e é bloqueado em instrumental/vocalise/pausa', () => {
    const singingWithLyrics = buildSpecializedLtxPerformancePrompt({
      mode: 'singing',
      generationDurationSec: 6.0,
      lyricExcerpt: 'Santo é o Senhor [refrão]',
      experimentalIncludeLyrics: true,
    })
    expect(singingWithLyrics.lyricsIncluded).toBe(true)
    expect(singingWithLyrics.prompt).toContain('Santo é o Senhor')
    expect(singingWithLyrics.prompt).not.toContain('[refrão]')

    for (const blockedMode of ['drums', 'electric_guitar', 'acoustic_guitar', 'bass', 'violin', 'vocalise', 'vocal_pause'] as const) {
      const res = buildSpecializedLtxPerformancePrompt({
        mode: blockedMode,
        generationDurationSec: 6.0,
        lyricExcerpt: 'Letra proibida em instrumental',
        experimentalIncludeLyrics: true,
      })
      expect(res.lyricsIncluded).toBe(false)
      expect(res.prompt).not.toContain('Letra proibida em instrumental')
    }
  })

  it('infere corretamente instrumento e modo de performance + diferencia prompts LTX-2.3 Original vs LTX-2.3 HQ-A', () => {
    expect(inferInstrumentLtxMode(['Bateria Acústica Maple'])).toBe('drums')
    expect(inferInstrumentLtxMode(['Telecaster Sunburst'])).toBe('electric_guitar')
    expect(inferInstrumentLtxMode(['Violão Folk Nylon'])).toBe('acoustic_guitar')
    expect(inferInstrumentLtxMode(['Contrabaixo Jazz Bass'])).toBe('bass')
    expect(inferInstrumentLtxMode(['Violino clássico'])).toBe('violin')
    expect(inferInstrumentLtxMode(['Piano de Cauda'])).toBe('other_instrument')

    expect(
      inferLtxPerformanceMode({
        category: 'VOCAL_PERFORMANCE',
        intervalClass: 'lead_vocal',
        lyricExcerpt: 'Oh oh ah yeah',
      }),
    ).toBe('vocalise')

    const v23 = buildSpecializedLtxPerformancePrompt({
      mode: 'singing',
      workflowPreset: 'ltx-2.3',
      generationDurationSec: 6,
    })
    const v23HqA = buildSpecializedLtxPerformancePrompt({
      mode: 'singing',
      workflowPreset: 'ltx-2.3-hq-a',
      generationDurationSec: 6,
    })
    expect(v23.prompt).toContain('LTX-2.3:')
    expect(v23HqA.prompt).toContain('LTX-2.3 HQ-A:')
    expect(v23HqA.prompt).not.toContain('LTX-2.5')
  })

  it('audita condicionamento LTX e prepara plano controlado A/B/C/D aguardando autorização de GPU paga', () => {
    const weakAudit = auditLtxSceneConditioning({
      mode: 'singing',
      workflowPreset: 'ltx-2.3-hq-a',
      prompt: 'Portrait in studio [cantor]. Lips articulate naturally.',
      audioConditioningMode: 'master_mix',
      audioDurationSec: 6.62,
      syncOffsetSec: 0.65,
    })
    expect(weakAudit.ok).toBe(false)
    expect(weakAudit.injectedDurationSec).toBe(7)
    expect(weakAudit.issues.map((i) => i.code)).toContain('BRACKET_ALIAS_LEAK')
    expect(weakAudit.issues.map((i) => i.code)).toContain('WEAK_GENERIC_ARTICULATION')

    const plan = buildLtxControlledAbcdPlan({
      sceneId: 'V03',
      sceneNumber: 3,
      workflowPreset: 'ltx-2.3-hq-a',
      fixedSeed: 424242,
      startFramePath: 'C:/tmp/V03.png',
      currentPrompt: 'Warm stage with spotlight. Lips articulate naturally.',
      vocalIntervals: [{ startSec: 0.65, endSec: 5.9 }],
      lyricExcerpt: 'Meu coração se rende a Ti',
      masterMixAudioPath: 'C:/tmp/V03_mix.wav',
      isolatedVocalStemAudioPath: 'C:/tmp/V03_vocals.wav',
      audioDurationSec: 6.62,
      editStartSec: 12.0,
      editEndSec: 17.3,
      genStartSec: 11.35,
      genEndSec: 17.97,
      syncOffsetSec: 0.65,
    })

    expect(plan.requiresPaidGpuAuthorization).toBe(true)
    expect(plan.status).toBe('prepared_awaiting_authorization')
    expect(plan.injectedDurationSec).toBe(7)
    expect(plan.arms).toHaveLength(5)
    expect(plan.arms[0]!.armId).toBe('A_current_prompt_mix')
    expect(plan.arms[1]!.armId).toBe('B_specialized_vocal_mix')
    expect(plan.arms[2]!.includesLyrics).toBe(true)
    expect(plan.arms[3]!.audioConditioningMode).toBe('isolated_vocal_stem')
    expect(plan.arms[3]!.readyToExecuteWhenAuthorized).toBe(true)
    expect(plan.arms[4]!.includesLyrics).toBe(true)
  })
})

describe('sem frases negativas no texto do LTX', () => {
  const modes = ['singing', 'speech', 'vocalise', 'duet', 'choir', 'vocal_pause', 'drums', 'electric_guitar', 'acoustic_guitar', 'bass', 'violin', 'other_instrument'] as const
  it.each(modes)('%s', (mode) => {
    const { prompt } = buildSpecializedLtxPerformancePrompt({
      mode, workflowPreset: 'ltx-2.3-hq-a', generationDurationSec: 6, vocalIntervals: [],
      baseVisualPrompt: 'Warm stage light on the wooden wall, no smoke. No cuts, no morphing. The band never stops playing.',
    })
    expect(prompt).not.toMatch(/\b(no|not|never|without|avoid|zero)\b/i)
    expect(prompt).toContain('Warm stage light on the wooden wall')
  })
})
