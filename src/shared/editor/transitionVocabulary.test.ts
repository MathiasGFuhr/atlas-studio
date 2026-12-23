import { describe, expect, it } from 'vitest'
import { createEmptyTimeline } from './timelineOps'
import { editorTransitionById } from './transitionsCatalog'
import { TRANSITION_INTENTS, pickTransitionPalette, transitionRepetitionNote } from './transitionVocabulary'
import type { EditorClip } from './types'

describe('vocabulário de transições da IA', () => {
  it('só oferece transições que existem', () => {
    expect(TRANSITION_INTENTS.flatMap((group) => group.ids).filter((id) => !editorTransitionById(id))).toEqual([])
  })

  it('a escolha local varia entre músicas e é estável na mesma', () => {
    const pool = TRANSITION_INTENTS.flatMap((group) => group.ids)
    const palettes = ['a', 'b', 'c', 'd'].map((song) => pickTransitionPalette(pool, song).join())
    expect(new Set(palettes).size).toBe(4)
    expect(pickTransitionPalette(pool, 'a').join()).toBe(palettes[0])
  })

  it('avisa quando uma transição domina o clipe', () => {
    const clips = (ids: string[]) => ids.map((id, start) => ({ start, transitionOut: { id, duration: 0.5 } }) as EditorClip)
    const timeline = createEmptyTimeline('16:9')
    expect(transitionRepetitionNote({ ...timeline, clips: clips(['fade', 'fade', 'fade', 'heart']) })).toContain('3 de 4')
    expect(transitionRepetitionNote({ ...timeline, clips: clips(['fade', 'heart', 'cube', 'swap']) })).toBeNull()
  })
})
