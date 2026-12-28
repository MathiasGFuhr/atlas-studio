import { describe, expect, it } from 'vitest'
import { buildShortTextAss, lyricBlocks, takeShortLyrics } from './shortLyrics'
import { createEmptyTimeline, insertTextClip } from './timelineOps'

const lyrics = { style: 'impact' as const, position: 'low' as const, emphasis: ['Passos'] }
const cue = { start: 1, end: 5, text: 'Pois quem firmou meus passos, nunca deixa de guardar' }

describe('letra animada do Short', () => {
  it('divide o verso em blocos legíveis, na ordem, sem perder palavra nem passar do encerramento', () => {
    const blocks = lyricBlocks([cue, { start: 5, end: 9, text: 'Santo' }], 7)
    expect(blocks.map((b) => b.text)).toEqual(['Pois quem firmou meus passos,', 'nunca deixa de guardar', 'Santo'])
    expect(blocks[0]!.start).toBe(1)
    expect(blocks[1]!.end).toBeCloseTo(5)
    expect(blocks.at(-1)!.end).toBe(7)
    expect(lyricBlocks([{ start: 8, end: 9, text: 'fora' }], 7)).toEqual([])
  })

  it('destaca a palavra pedida e limpa o que mudaria a tela', () => {
    const ass = buildShortTextAss({ cues: [{ ...cue, text: 'Firma {\\fs900} meus passos [Refrão]' }], hook: 'Ele não te soltou', lyrics, accent: '#102030', until: 10 })
    expect(ass).toContain('{\\1c&H302010&}PASSOS')
    expect(ass).not.toContain('fs900}')
    expect(ass).not.toMatch(/refrão/i)
    expect(ass).toContain('SOLTOU')
    expect(ass.match(/^Dialogue/gm)).toHaveLength(2)
  })

  it('texto enorme cabe em duas linhas; sem letra nem abertura não gera nada', () => {
    const long = 'Misericordiosamente incompreensivelmente extraordinariamente'
    expect(buildShortTextAss({ cues: [{ start: 0, end: 3, text: long }], hook: '', lyrics, accent: '#ffffff', until: 9 })).toContain('EXTRAORDINARIAMENTE')
    expect(buildShortTextAss({ cues: [], hook: '', lyrics, accent: '#ffffff', until: 9 })).toBe('')
  })

  it('a legenda corrigida pelo usuário vale mais que a transcrição e não aparece duas vezes; títulos ficam', () => {
    let timeline = insertTextClip(createEmptyTimeline('9:16'), 'classic-minimal', { start: 0, duration: 3, exactStart: true, title: 'Letra corrigida', subtitle: '' }).timeline
    const caption = timeline.clips[0]!
    timeline = { ...timeline, clips: [{ ...caption, text: { ...caption.text!, yPercent: 80 } }] }
    timeline = insertTextClip(timeline, 'classic-minimal', { start: 0, duration: 3, forceNewTrack: true, title: 'Título', subtitle: '' }).timeline
    timeline = { ...timeline, clips: timeline.clips.map((clip) => (clip.text?.title === 'Título' ? { ...clip, text: { ...clip.text, yPercent: 20 } } : clip)) }
    const result = takeShortLyrics(timeline, [{ start: 0, end: 3, text: 'Letra errada' }])
    expect(result.cues).toEqual([{ start: 0, end: 3, text: 'Letra corrigida' }])
    expect(result.timeline.clips.map((clip) => clip.text?.title)).toEqual(['Título'])
    expect(takeShortLyrics({ ...timeline, clips: [] }, []).cues).toEqual([])
  })
})
