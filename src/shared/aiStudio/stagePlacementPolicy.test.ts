import { describe, expect, it } from 'vitest'
import { applyStagePlacementPolicy, evaluateStagePlacement, resolveStagePlacementMode, stagePlacementQcInstructions } from './stagePlacementPolicy'

const raisedStage = {
  geographyAndFloorPlan: 'Palco de madeira elevado 1 metro no centro da praça natalina, plateia no chão.',
  stagePositionsRule: 'Cantor centro, guitarrista à esquerda, baterista ao fundo.',
}
const theater = { geographyAndFloorPlan: 'Teatro com palco italiano, plateia em poltronas.', stagePositionsRule: 'Guitarrista à direita.' }
const studio = { geographyAndFloorPlan: 'Estúdio acústico com músicos sobre tapete no piso.', stagePositionsRule: 'Centro do tapete.' }

describe('physical stage continuity', () => {
  it.each([raisedStage, theater])('locks every performance to the approved deck, independent of audience-side camera', (visualBible) => {
    const mode = resolveStagePlacementMode({ visualBible, spatialPosition: 'Frente esquerda', narrative: false })
    expect(mode).toBe('required')
    const prompt = applyStagePlacementPolicy('Tight shot of [guitarrista], camera in audience at 85mm.', mode)
    expect(prompt).toContain('ON the actual approved performance stage')
    expect(prompt).toContain('A close-up may crop out the deck')
    expect(prompt).toContain('[guitarrista]')
    expect(prompt).toContain('85mm')
    expect(applyStagePlacementPolicy(prompt, mode)).toBe(prompt)
  })
  it('preserves binding header and aliases on a retry', () => {
    const raw = 'VISUAL REFERENCE BINDING (1): [palco] = stage\n\nClose-up of guitarist.'
    const prompt = applyStagePlacementPolicy(raw, 'required')
    expect(prompt.startsWith('VISUAL REFERENCE BINDING')).toBe(true)
    expect(applyStagePlacementPolicy(prompt, 'required')).toBe(prompt)
  })
  it('does not turn a stage-less performance into a show', () => {
    expect(resolveStagePlacementMode({ visualBible: studio, spatialPosition: 'Center stage', narrative: false })).toBe('none')
    expect(resolveStagePlacementMode({ visualBible: { ...studio, geographyAndFloorPlan: 'Show ao ar livre sem palco, músicos no chão' }, format: 'live_show', narrative: false })).toBe('none')
    expect(resolveStagePlacementMode({ visualBible: { ...studio, geographyAndFloorPlan: 'Ground-level stage, no raised stage' }, narrative: false })).toBe('required')
    expect(resolveStagePlacementMode({ visualBible: { ...raisedStage, stagePositionsRule: 'Sem palco vazio' }, narrative: false })).toBe('required')
  })
  it('keeps audience-only, exterior and narrative shots free of added performers', () => {
    const audience = resolveStagePlacementMode({ visualBible: raisedStage, spatialPosition: 'Plateia diante do palco', narrative: true })
    expect(audience).toBe('if_visible')
    expect(applyStagePlacementPolicy('Close-up of audience', audience)).toContain('Do not introduce performers')
    expect(resolveStagePlacementMode({ visualBible: raisedStage, prompt: 'Snowy street far from concert', narrative: true })).toBe('none')
  })
  it('hard rejects offstage evidence despite an otherwise approved frame', () => {
    const raw = { status: 'off_stage', evidenceNotes: 'Guitarist at audience level; deck and band behind him' }
    expect(evaluateStagePlacement('required', raw)).toMatchObject({ outcome: 'reject', note: expect.stringContaining('fora do piso') })
    expect(evaluateStagePlacement('if_visible', raw).outcome).toBe('reject')
    expect(evaluateStagePlacement('none', raw).outcome).toBe('pass')
  })
  it('accepts a tightly cropped shot with evidence and holds inconclusive frames', () => {
    expect(evaluateStagePlacement('required', { status: 'on_stage', evidenceNotes: 'Matching stage perspective and backline occlusion' }).outcome).toBe('pass')
    expect(evaluateStagePlacement('required', { status: 'uncertain' }).outcome).toBe('inconclusive')
    expect(evaluateStagePlacement('required', undefined).outcome).toBe('inconclusive')
    expect(evaluateStagePlacement('required', { status: 'no_performers_visible' }).outcome).toBe('reject')
    expect(evaluateStagePlacement('if_visible', { status: 'no_performers_visible' }).outcome).toBe('pass')
    expect(stagePlacementQcInstructions('required')).toContain('não exija pés/piso')
  })
})
