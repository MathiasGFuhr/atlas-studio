import { describe, expect, it } from 'vitest'
import { PREVIEW_CONCEPT_AI_SCHEMA } from './concept'
import { type PreviewAutomaticConfig, PreviewAutomaticConfigSchema } from './contracts'
import { choosePresentation, fitPresentation, PRESENTATION_CARDS, PRESENTATION_IDS } from './presentations'
import { storyPlaces } from './storyPlaces'
import { locationPrompt } from './stageGeometry'

const config: PreviewAutomaticConfig = { formation: 'duo', secondaryChannelId: 'c2', withBand: true, presentation: 'show', audience: true, brief: 'x', engine: 'flow' }

describe('tipos de clipe', () => {
  it('a tela, os dados salvos e a IA aceitam os mesmos tipos', () => {
    expect([...PRESENTATION_IDS].sort()).toEqual([...PreviewAutomaticConfigSchema.shape.presentation.options].sort())
    expect([...PRESENTATION_IDS].sort()).toEqual([...PREVIEW_CONCEPT_AI_SCHEMA.properties.settings.properties.presentation.enum].sort())
  })
  it('cada escolha já liga o que combina com ela', () => {
    const pick = (id: PreviewAutomaticConfig['presentation']) => { const c = choosePresentation({ ...config, withBand: false }, id); return [c.formation, c.withBand, c.audience] }
    expect(pick('dvd')).toEqual(['duo', true, true])
    expect(pick('studio')).toEqual(['duo', true, false])
    expect(pick('clip')).toEqual(['duo', false, false])
    expect(pick('solo')).toEqual(['solo', false, false])
    expect(pick('acoustic')).toEqual(['duo', true, false])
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

describe('IA escolhe o tipo', () => {
  it('o formato livre não vira um sétimo cartão', () => {
    expect(PRESENTATION_CARDS).toHaveLength(6)
    expect(PRESENTATION_CARDS).not.toContain('free')
  })
  it('o primeiro lugar é o cenário principal; fora do formato livre não há lista', () => {
    const concept = { places: [{ name: 'Penhasco', look: 'a' }, { name: 'Vila', look: 'b' }] } as unknown as PreviewAutomaticConfig['concept']
    expect(storyPlaces({ presentation: 'free', concept }).map((x) => x.key)).toEqual(['stage', 'place-2'])
    expect(storyPlaces({ presentation: 'show', concept })).toEqual([])
  })
  it('escolher um tipo à mão desliga a escolha da IA', () => {
    expect(choosePresentation({ ...config, autoPresentation: true }, 'dvd').autoPresentation).toBeUndefined()
  })
})
