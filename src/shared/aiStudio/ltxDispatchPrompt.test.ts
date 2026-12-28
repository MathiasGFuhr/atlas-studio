import { describe, expect, it } from 'vitest'
import {
  ltxPromptProvenance,
  relativeVocalIntervalsForWindow,
  resolveLtxDispatchPrompt,
  type LtxDispatchSceneInput,
} from './ltxDispatchPrompt'

// Cena real V01 de "A morte perdeu o trono" (storyboard anterior ao motor especializado), resumida.
const STORED_LEGACY =
  'Centered at the front focal point of the open-air dark basalt quarry plateau, Daniel de Jesus delivers a commanding opening vocal proclamation. Framed in a waist-up Medium Shot, he wears his matte dark olive-green bomber jacket. The microphone stays below his lip line.'

function vocalScene(overrides: Partial<LtxDispatchSceneInput> = {}): LtxDispatchSceneInput {
  return {
    sceneKind: 'vocal_lipsync',
    intervalClass: 'lead_vocal',
    requiresLipSync: true,
    genStartSec: 15.41,
    genEndSec: 26.29,
    ltxPrompt: STORED_LEGACY,
    attributes: {
      sceneId: 'V01',
      category: 'VOCAL_PERFORMANCE',
      emotionalIntensity: 'peak',
      lyricExcerpt: 'A morte perdeu o trono / Jesus ressuscitou! / A morte perdeu o trono',
      participants: ['Daniel de Jesus'],
      instruments: [],
    },
    ...overrides,
  }
}

const CAPTIONS = [
  { start: 10.0, end: 15.3, text: 'antes da janela' },
  { start: 15.9, end: 19.2, text: 'A morte perdeu o trono' },
  { start: 19.4, end: 22.1, text: 'Jesus ressuscitou!' },
  { start: 23.0, end: 26.0, text: 'A morte perdeu o trono' },
  { start: 30.0, end: 32.0, text: 'depois da janela' },
]

describe('resolveLtxDispatchPrompt', () => {
  it('especializa no despacho o prompt antigo de uma cena vocal, com as janelas vocais reais do WAV de geração', () => {
    const r = resolveLtxDispatchPrompt({
      scene: vocalScene(),
      workflowPreset: 'ltx-2.3-hq-a',
      captions: CAPTIONS,
      requestedPrompt: STORED_LEGACY, // a interface envia o próprio prompt armazenado
    })
    expect(r.source).toBe('specialized_at_dispatch')
    expect(r.mode).toBe('singing')
    expect(r.workflowPreset).toBe('ltx-2.3-hq-a')
    // Performance primeiro, cenário preservado depois.
    expect(r.prompt.startsWith('VOCAL PERFORMANCE PRIORITY')).toBe(true)
    expect(r.prompt).toContain('actively singing')
    expect(r.prompt).toContain('jaw drops')
    expect(r.prompt).toContain('vibrato')
    expect(r.prompt).toContain('breath')
    expect(r.prompt).toContain(STORED_LEGACY.slice(0, 60))
    // Intervalos relativos a genStartSec (15,41 s): 0,49–3,79 / 3,99–6,69 (fundidos) / 7,59–10,59.
    expect(r.vocalIntervals).toEqual([
      { startSec: 0.49, endSec: 3.79 },
      { startSec: 3.99, endSec: 6.69 },
      { startSec: 7.59, endSec: 10.59 },
    ])
    expect(r.activeVocalWindows).toBe('0.5s–6.7s, 7.6s–10.6s')
    expect(r.vocalRestWindows).toBe('0.0s–0.5s, 6.7s–7.6s')
    expect(r.prompt).toContain('During the vocal rests at 0.0s–0.5s, 6.7s–7.6s')
    // Letra nunca entra no prompt de produção.
    expect(r.prompt).not.toContain('perdeu o trono')
  })

  it('aproveita a direção manual e elimina ações conflitantes com a voz', () => {
    const r = resolveLtxDispatchPrompt({
      scene: vocalScene(),
      workflowPreset: 'ltx-2.5',
      captions: CAPTIONS,
      requestedPrompt: 'Cool blue side light. He keeps his mouth closed. The camera makes a sudden whip pan.',
    })
    expect(r.source).toBe('manual_override')
    expect(r.prompt).toContain('Cool blue side light')
    expect(r.prompt).toContain('actively singing')
    expect(r.prompt).not.toMatch(/mouth closed|whip pan/i)
  })

  it('não especializa de novo um prompt que já veio do motor no storyboard', () => {
    const scene = vocalScene({ ltxPrompt: 'He is actively singing. ' + STORED_LEGACY })
    const original = resolveLtxDispatchPrompt({ scene, workflowPreset: 'ltx-2.5', captions: CAPTIONS })
    expect(original.source).toBe('specialized_at_dispatch')
    const persisted = { ...scene, ltxPrompt: original.prompt, attributes: { ...scene.attributes, ltxPromptProvenance: ltxPromptProvenance(original) } }
    const r = resolveLtxDispatchPrompt({ scene: persisted, workflowPreset: 'ltx-2.5', captions: CAPTIONS })
    expect(r.source).toBe('stored_specialized')
    expect(r.prompt).toBe(original.prompt)
    const updated = resolveLtxDispatchPrompt({ scene: persisted, workflowPreset: 'ltx-2.5', captions: CAPTIONS.slice(2) })
    expect(updated.source).toBe('specialized_at_dispatch')
    expect(updated.inputSha256).not.toBe(original.inputSha256)
    expect(updated.prompt.match(/VOCAL PERFORMANCE PRIORITY/g)).toHaveLength(1)
  })

  it('performance instrumental recebe diretiva de instrumento e boca fechada, sem janelas vocais', () => {
    const r = resolveLtxDispatchPrompt({
      scene: vocalScene({
        requiresLipSync: false,
        intervalClass: 'instrumental',
        ltxPrompt: 'Felipe Rocha plays the bass on the basalt plateau under amber monolith light.',
        attributes: { category: 'INSTRUMENTAL_PERFORMANCE', instruments: ['baixo elétrico'], participants: ['Felipe Rocha'] },
      }),
      workflowPreset: 'ltx-2.3',
      captions: CAPTIONS,
    })
    expect(r.source).toBe('specialized_at_dispatch')
    expect(r.mode).toBe('bass')
    expect(r.workflowPreset).toBe('ltx-2.3')
    expect(r.prompt.startsWith('BASS INSTRUMENTAL PRIORITY')).toBe(true)
    expect(r.prompt).toContain('plays with a relaxed, closed mouth')
    expect(r.vocalIntervals).toEqual([])
  })

  it('o prompt antigo genérico "lips articulate naturally" é sempre especializado e a frase genérica removida', () => {
    const generic = 'Daniel sings on stage, lips articulate naturally with the music, warm light.'
    const r = resolveLtxDispatchPrompt({ scene: vocalScene({ ltxPrompt: generic }), workflowPreset: 'ltx-2.5', captions: [] })
    expect(r.source).toBe('specialized_at_dispatch')
    expect(r.prompt).not.toMatch(/lips articulate naturally/i)
    // Sem legendas: canta durante toda a janela de geração.
    expect(r.activeVocalWindows).toBe('0.0s–10.9s')
  })

  it('B-roll nunca passa pelo motor de performance', () => {
    const r = resolveLtxDispatchPrompt({
      scene: vocalScene({ sceneKind: 'broll', requiresLipSync: false, attributes: { category: 'NARRATIVE_BROLL' } }),
      workflowPreset: 'ltx-2.5',
      captions: CAPTIONS,
    })
    expect(r.source).toBe('stored_without_performance_data')
    expect(r.prompt).toBe('')
  })

  it('proveniência registra origem, modo, janelas e que a letra não foi incluída', () => {
    const r = resolveLtxDispatchPrompt({ scene: vocalScene(), workflowPreset: 'ltx-2.3-hq-a', captions: CAPTIONS })
    expect(ltxPromptProvenance(r)).toMatchObject({
      source: 'specialized_at_dispatch',
      engineId: 'ltxPerformancePromptEngine/v2',
      mode: 'singing',
      workflowPreset: 'ltx-2.3-hq-a',
      vocalIntervalCount: 3,
      lyricsIncluded: false,
    })
  })
})

describe('relativeVocalIntervalsForWindow', () => {
  it('preserva evidência vocal curta e recorta no intervalo do WAV', () => {
    expect(relativeVocalIntervalsForWindow([{ start: 9, end: 10.1, text: 'x' }], 10, 15)).toEqual([{ startSec: 0, endSec: 0.1 }])
    expect(relativeVocalIntervalsForWindow([{ start: 9, end: 11, text: 'x' }], 10, 15)).toEqual([{ startSec: 0, endSec: 1 }])
    expect(relativeVocalIntervalsForWindow([{ start: 11, end: 12, text: '   ' }], 10, 15)).toEqual([])
  })
})

describe('evidência vocal independente de legenda', () => {
  it.each([
    ['vocal sem excerpt', 'lead_vocal', '', 'singing'],
    ['vocalização sem palavras', 'lead_vocal', 'Vocalização', 'vocalise'],
    ['melisma', 'lead_vocal', 'Melisma', 'vocalise'],
    ['refrão', 'lead_vocal', 'Refrão', 'singing'],
    ['dueto', 'mixed', 'Dueto', 'duet'],
    ['coral', 'choir', '', 'choir'],
    ['fala', 'spoken', '', 'speech'],
  ])('%s', (_name, intervalClass, musicalSection, expectedMode) => {
    const res = resolveLtxDispatchPrompt({
      scene: vocalScene({ intervalClass, attributes: { musicalSection } }),
      workflowPreset: 'ltx23_rtx_pro_4500', captions: [],
      acousticVocalIntervals: [{ startSec: 16, endSec: 20 }],
    })
    expect(res.mode).toBe(expectedMode)
    expect(res.workflowPreset).toBe('ltx-2.3')
    expect(res.vocalActivity).toBe('active')
    expect(res.prompt).not.toMatch(/VOCAL PAUSE|no singing occurs/i)
  })

  it('usa cortes da faixa como evidência sem inventar timestamps de sílabas', () => {
    const res = resolveLtxDispatchPrompt({
      scene: vocalScene({ attributes: {} }), workflowPreset: 'ltx-2.5', captions: [],
      cuts: [{ id: 'cut', start: 18, end: 21, kind: 'canto', subtype: 'VOCALISE', label: 'Vogal', source: 'auto' }],
    })
    expect(res.mode).toBe('vocalise')
    expect(res.vocalIntervals).toEqual([{ startSec: 2.59, endSec: 5.59 }])
  })

  it('só usa pausa vocal real quando confirmada e sem evidência de canto', () => {
    const scene = vocalScene({ intervalClass: 'silence_ambience', attributes: {} })
    const params = { scene, workflowPreset: 'ltx-2.5', captions: [] }
    expect(resolveLtxDispatchPrompt(params).mode).toBe('singing')
    expect(resolveLtxDispatchPrompt({ ...params, vocalActivity: 'confirmed_pause' }).mode).toBe('vocal_pause')
    expect(resolveLtxDispatchPrompt({ ...params, vocalActivity: 'confirmed_pause', captions: CAPTIONS }).mode).toBe('singing')
  })

  it('preserva pausas medidas entre frases e descarta repouso em conflito com voz', () => {
    const res = resolveLtxDispatchPrompt({
      scene: vocalScene({ attributes: {} }), workflowPreset: 'ltx-2.5', captions: [],
      acousticVocalIntervals: [{ startSec: 16, endSec: 17 }, { startSec: 20, endSec: 21 }],
      confirmedVocalRestIntervals: [{ startSec: 16, endSec: 18 }, { startSec: 18, endSec: 19 }],
    })
    expect(res.mode).toBe('singing')
    expect(res.confirmedVocalRestIntervals).toEqual([{ startSec: 2.59, endSec: 3.59 }])
    expect(res.prompt).toContain('confirmed vocal rests')
    expect(res.prompt).toContain('If voice continues')
  })

  it('só usa letra experimental integralmente contida na janela e recusa preset desconhecido', () => {
    const params = { scene: vocalScene({ attributes: {} }), workflowPreset: 'ltx-2.5' }
    const captions = [{ start: 14, end: 16, text: 'Uma palavra truncada' }, { start: 17, end: 18, text: 'Frase inteira para teste' }]
    const experimental = resolveLtxDispatchPrompt({ ...params, captions, experimentalIncludeLyrics: true })
    expect(experimental.prompt).toContain('Frase inteira para teste')
    expect(experimental.prompt).not.toContain('Uma palavra truncada')
    expect(resolveLtxDispatchPrompt({ ...params, captions }).prompt).not.toContain('Frase inteira para teste')
    expect(() => resolveLtxDispatchPrompt({ ...params, captions, workflowPreset: 'ltx-3.0' })).toThrow('LTX_VERSION_INVALID')
  })

  it('BUG-P10-WIDE-PROMPT-01: em takes vocais de plano aberto preserva escala do quadro inicial com linguagem puramente positiva e sem gatilhos de close-up', () => {
    const wideScene = vocalScene({
      ltxPrompt: 'Wide full-stage stationary tripod shot showing Daniel center stage and all five live band musicians behind him on the warm wooden theater stage.',
      attributes: {
        framing: 'Wide full-stage band shot showing Daniel and all five musicians across the theater stage.',
        emotionalIntensity: 'peak',
      },
    })
    const res = resolveLtxDispatchPrompt({ scene: wideScene, workflowPreset: 'ltx-2.3-hq-a', captions: CAPTIONS })
    expect(res.prompt).not.toContain('frontal close, medium close or waist-up framing')
    expect(res.prompt).not.toMatch(/\b(jump-cut|zoom abruptly|tighter shot|close-mic|micro-expressions|neck tension|crisp skin, beard and hair detail)\b/i)
    expect(res.prompt).toContain('locked-off concert shot matching the exact opening frame')
    expect(res.prompt).toContain('Lock the stationary tripod camera to the exact opening-frame shot scale')
    expect(res.prompt).toContain('all five live band musicians')
    // Estreita idempotência mesmo sem ltxPromptProvenance
    const recompiled = resolveLtxDispatchPrompt({
      scene: { ...wideScene, ltxPrompt: res.prompt, attributes: { ...wideScene.attributes } },
      workflowPreset: 'ltx-2.3-hq-a',
      captions: CAPTIONS,
    })
    expect(recompiled.prompt).toBe(res.prompt)
  })
})
