import { describe, expect, it } from 'vitest'
import {
  ltxPromptNeedsPerformanceSpecialization,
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
      workflowPreset: 'ltx-2.5',
      captions: CAPTIONS,
      requestedPrompt: STORED_LEGACY, // a interface envia o próprio prompt armazenado
    })
    expect(r.source).toBe('specialized_at_dispatch')
    expect(r.mode).toBe('singing')
    expect(r.workflowPreset).toBe('ltx-2.5')
    // Performance primeiro, cenário preservado depois.
    expect(r.prompt.startsWith('VOCAL PERFORMANCE PRIORITY')).toBe(true)
    expect(r.prompt).toContain('never keep the mouth closed or merely nod the head')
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

  it('prompt editado pelo usuário é enviado como está', () => {
    const r = resolveLtxDispatchPrompt({
      scene: vocalScene(),
      workflowPreset: 'ltx-2.5',
      captions: CAPTIONS,
      requestedPrompt: 'Prompt escrito à mão pelo usuário para esta versão.',
    })
    expect(r.source).toBe('manual_override')
    expect(r.prompt).toBe('Prompt escrito à mão pelo usuário para esta versão.')
  })

  it('não especializa de novo um prompt que já veio do motor no storyboard', () => {
    const already = `VOCAL PERFORMANCE PRIORITY: The singer is actively singing on camera. ${STORED_LEGACY}`
    const r = resolveLtxDispatchPrompt({ scene: vocalScene({ ltxPrompt: already }), workflowPreset: 'ltx-2.5', captions: CAPTIONS })
    expect(r.source).toBe('stored_specialized')
    expect(r.prompt).toBe(already)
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
    expect(r.prompt).toContain('No one sings')
    expect(r.vocalIntervals).toEqual([])
  })

  it('o prompt antigo genérico "lips articulate naturally" é sempre especializado e a frase genérica removida', () => {
    const generic = 'Daniel sings on stage, lips articulate naturally with the music, warm light.'
    expect(ltxPromptNeedsPerformanceSpecialization(generic, 'VOCAL_PERFORMANCE')).toBe(true)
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
    expect(r.prompt).toBe(STORED_LEGACY)
  })

  it('proveniência registra origem, modo, janelas e que a letra não foi incluída', () => {
    const r = resolveLtxDispatchPrompt({ scene: vocalScene(), workflowPreset: 'ltx-2.5', captions: CAPTIONS })
    expect(ltxPromptProvenance(r)).toMatchObject({
      source: 'specialized_at_dispatch',
      engineId: 'ltxPerformancePromptEngine/v1',
      mode: 'singing',
      workflowPreset: 'ltx-2.5',
      vocalIntervalCount: 3,
      lyricsIncluded: false,
    })
  })
})

describe('relativeVocalIntervalsForWindow', () => {
  it('ignora legendas fora da janela e com sobreposição desprezível', () => {
    expect(relativeVocalIntervalsForWindow([{ start: 9, end: 10.1, text: 'x' }], 10, 15)).toEqual([])
    expect(relativeVocalIntervalsForWindow([{ start: 9, end: 11, text: 'x' }], 10, 15)).toEqual([{ startSec: 0, endSec: 1 }])
    expect(relativeVocalIntervalsForWindow([{ start: 11, end: 12, text: '   ' }], 10, 15)).toEqual([])
  })
})
