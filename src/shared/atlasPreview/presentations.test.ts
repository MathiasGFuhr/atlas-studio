import { describe, expect, it } from 'vitest'
import { PREVIEW_CONCEPT_AI_SCHEMA } from './concept'
import { type PreviewAutomaticConfig, PreviewAutomaticConfigSchema } from './contracts'
import { choosePresentation, fitPresentation, PRESENTATION_IDS } from './presentations'
import { locationPrompt } from './stageGeometry'

const config: PreviewAutomaticConfig = { formation: 'duo', secondaryChannelId: 'c2', withBand: true, presentation: 'show', audience: true, brief: 'x', engine: 'flow' }

describe('tipos de clipe', () => {
  it('a tela, os dados salvos e a IA aceitam os mesmos tipos', () => {
    expect([...PRESENTATION_IDS].sort()).toEqual([...PreviewAutomaticConfigSchema.shape.presentation.options].sort())
    expect([...PRESENTATION_IDS].sort()).toEqual([...PREVIEW_CONCEPT_AI_SCHEMA.properties.settings.properties.presentation.enum].sort())
  })
  it('cada escolha já liga o que combina com ela', () => {
    const pick = (id: PreviewAutomaticConfig['presentation'], band = true) => { const c = choosePresentation(config, id, band); return [c.formation, c.withBand, c.audience] }
    expect(pick('dvd')).toEqual(['duo', true, true])
    expect(pick('studio')).toEqual(['duo', true, false])
    expect(pick('clip')).toEqual(['duo', false, false])
    expect(pick('solo')).toEqual(['solo', false, false])
    expect(pick('show', false)).toEqual(['duo', false, true])
  })
  it('Solo nunca leva banda, plateia ou segundo cantor', () => {
    expect(fitPresentation({ ...config, presentation: 'solo' })).toMatchObject({ formation: 'solo', secondaryChannelId: null, withBand: false, audience: false })
    expect(fitPresentation(config)).toBe(config)
  })
  it('só na história o cantor pode sair do cenário principal', () => {
    expect(locationPrompt('singer', false, false, false)).toContain('one and only location')
    expect(locationPrompt('singer', false, false, false, true)).toContain('STORY LOCATION')
    expect(locationPrompt('band', false, false, false, true)).toContain('one and only location')
  })
})
