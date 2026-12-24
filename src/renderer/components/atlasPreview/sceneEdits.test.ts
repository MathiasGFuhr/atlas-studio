import { describe, expect, it } from 'vitest'
import type { PreviewScene } from '../../../shared/atlasPreview/contracts'
import { draftWithEdits, dropSceneEdits, setSceneEdits } from './sceneEdits'

const scene = {
  id: 's1', title: 'Verso', track: 'band', start: 1, end: 4, imagePrompt: 'antigo', videoPrompt: 'lento', engine: 'flow',
  layoutId: 'l', cameraId: 'c', referenceIds: [], motion: [], locked: false, inputRevision: 1, images: [], chosenImageId: null, generation: null,
} as unknown as PreviewScene

describe('edições não salvas da cena', () => {
  it('guarda só o que mudou e preserva a alteração da IA nos outros campos', () => {
    const edits = setSceneEdits({}, scene, { ...draftWithEdits(scene, undefined), title: 'Meu título' })
    expect(edits.s1).toEqual({ title: 'Meu título' })
    const afterAi = { ...scene, imagePrompt: 'novo da IA' } as PreviewScene
    expect(draftWithEdits(afterAi, edits.s1)).toMatchObject({ title: 'Meu título', imagePrompt: 'novo da IA' })
  })

  it('volta a ficar limpa quando o texto retorna ao que está salvo', () => {
    const edits = setSceneEdits({}, scene, { ...draftWithEdits(scene, undefined), title: 'X' })
    expect(setSceneEdits(edits, scene, draftWithEdits(scene, undefined))).toEqual({})
  })

  it('arrastar o clipe descarta só os tempos pendentes', () => {
    const edits = { s1: { start: 2, end: 5, title: 'X' }, s2: { title: 'Y' } }
    expect(dropSceneEdits(edits, 's1', ['start', 'end', 'motion'])).toEqual({ s1: { title: 'X' }, s2: { title: 'Y' } })
    expect(dropSceneEdits(edits, 's1')).toEqual({ s2: { title: 'Y' } })
  })
})
