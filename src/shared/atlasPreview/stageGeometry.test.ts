import { describe, expect, it } from 'vitest'
import { cameraFacesHouse, closeOnPerformer, defaultStage, locationPrompt, spatialPrompt } from './stageGeometry'

describe('lado da plateia', () => {
  it('sabe quais câmeras olham para o público', () => {
    let n = 0
    const faces = defaultStage(() => String(n++), ['Ana'], []).cameras.map(cameraFacesHouse)
    expect(faces).toEqual([false, false, false, true])
  })

  it.each(['band', 'singer'] as const)('%s toca virado para o público, sem plateia atrás', (track) => {
    const text = locationPrompt(track, false, true, false)
    expect(text).toContain('perform facing the audience')
    expect(text).toContain('never any crowd, seats or balcony behind them')
  })

  it('na câmera reversa o público aparece à frente de quem está de costas', () => {
    const text = locationPrompt('band', true, true, true)
    expect(text).toContain('seen from behind')
    expect(text).not.toContain('never any crowd')
  })

  it.each(['band', 'singer'] as const)('%s de perto: câmera em cima do palco e ninguém do público no quadro', (track) => {
    const text = locationPrompt(track, false, true, false, false, true)
    expect(text).toContain('the camera is up on the stage')
    expect(text).toContain('never copy the heads')
    expect(text).toContain('stand ON the stage floor')
    // Pediam o público em primeiro plano: no close, as cabeças saíam entre o cantor e a banda.
    expect(text).not.toContain('in the foreground between the camera and the stage')
    expect(text).not.toContain('FULL HOUSE')
  })

  it('sabe quando a cena é de perto: os pés de quem se apresenta ficam fora do quadro', () => {
    let n = 0
    const layout = defaultStage(() => String(n++), ['Ana'], [{ name: 'Beto', instrument: 'Bateria' }])
    const wide = layout.cameras[0]!
    const close = { ...wide, position: { x: 0.7, y: -2.5, z: 1.55 }, target: { x: 0, y: 0, z: 1.35 }, fov: 28 }
    expect(closeOnPerformer(layout, wide, 'singer')).toBe(false)
    expect(closeOnPerformer(layout, close, 'singer')).toBe(true)
    expect(closeOnPerformer(layout, close, 'audience')).toBe(false)
  })

  it('o mapa diz onde o palco acaba, à frente do cantor e do microfone', () => {
    let n = 0
    const layout = defaultStage(() => String(n++), ['Ana'], [])
    const text = spatialPrompt(layout, layout.cameras[0]!)
    // Sem isto, Y=0 "a partir da frente do palco" punha o cantor na borda e o microfone fora dela.
    expect(text).not.toContain('from stage front')
    expect(Number(/front edge of the stage is at Y=(-?[\d.]+)/.exec(text)![1])).toBeLessThan(-2)
  })

  it('sem plateia, ou na cena de plateia, a regra não entra', () => {
    expect(locationPrompt('band', false, false, false)).not.toContain('facing the audience')
    expect(locationPrompt('audience', true, true, true)).not.toContain('perform facing the audience')
  })
})

describe('lugar nos ângulos do show', () => {
  const at = (angle: 'crowd' | 'edge' | 'turned' | 'left') => locationPrompt('singer', true, true, angle === 'turned', false, true, angle)
  it('do meio da plateia e na beira do palco, o público aparece; nos outros, não', () => {
    expect(at('left')).toContain('no spectators')
    for (const angle of ['crowd', 'edge'] as const) { expect(at(angle)).not.toContain('no spectators'); expect(at(angle)).toContain('never any crowd, seats or balcony behind') }
    expect(at('crowd')).toContain('down in the audience'); expect(at('edge')).toContain('front edge of the stage'); expect(at('edge')).not.toContain('well inside its edges')
  })
  it('de trás, o rosto vira para a câmera', () => { expect(at('turned')).toContain('head turned back'); expect(at('turned')).not.toContain('they are seen from behind') })
  it('nunca induz arquibancada atrás do palco nem permite cantor ou banda de costas para a plateia', () => {
    for (const track of ['singer', 'band'] as const) {
      const closeText = locationPrompt(track, false, true, false, false, true, 'left')
      expect(closeText).not.toContain('Any stands behind the stage')
      expect(closeText).toContain('NEVER place the singer or any band member with their backs turned to the audience')
      expect(closeText).toContain('IGNORE that error and show only the dark out-of-focus rear stage backdrop')
    }
    const crowdShot = at('crowd')
    expect(crowdShot).toContain('NEVER any crowd, seats or stadium tiers behind their backs')
  })
})
