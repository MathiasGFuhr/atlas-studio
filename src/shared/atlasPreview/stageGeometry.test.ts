import { describe, expect, it } from 'vitest'
import { cameraFacesHouse, defaultStage, locationPrompt } from './stageGeometry'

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

  it('sem plateia, ou na cena de plateia, a regra não entra', () => {
    expect(locationPrompt('band', false, false, false)).not.toContain('facing the audience')
    expect(locationPrompt('audience', true, true, true)).not.toContain('perform facing the audience')
  })
})
