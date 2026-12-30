import { describe, expect, it } from 'vitest'
import { createEmptyTimeline, makeTrack } from './timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorClip, type EditorTimeline } from './types'
import { auditVideoUniqueness, buildUniquenessLines, extractVideoFingerprint } from './videoUniqueness'

function video(id: string, input: { font: string; template: string; transitions: string[]; look?: string; composition?: string; artist?: string }) {
  const track = { ...makeTrack('video', 'Principal'), id: 'tv' }
  const text = { ...makeTrack('text', 'Títulos'), id: 'tt' }
  const base: Omit<EditorClip, 'id' | 'start' | 'outPoint'> = {
    assetId: 'a', trackId: 'tv', role: 'media', inPoint: 0, sourceDuration: 60, effectId: null, text: null, volume: 0, muted: true,
    fadeIn: 0, fadeOut: 0, opacity: 1, fit: 'cover', scale: 1, effects: [], animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
  }
  const clips: EditorClip[] = input.transitions.map((transition, i) => ({
    ...base, id: `${id}-${i}`, start: i * 5, outPoint: 5, transitionOut: { id: transition, duration: 0.5 },
    ...(i === 0 ? {
      colorGrade: { lookName: input.look ?? id },
      creativeMeta: { origin: 'remotion' as const, sourceProjectDir: `C:\\w\\${input.composition ?? id}_v2` },
    } : {}),
  }))
  clips.push({ ...base, id: `${id}-t`, trackId: 'tt', role: 'text', start: 1, outPoint: 3, text: {
    templateId: input.template, title: id, subtitle: '', motionId: null, xPercent: null, yPercent: null, align: null,
    titleStyle: { fontFamily: input.font }, subtitleStyle: null, showPlate: null,
  } })
  const timeline: EditorTimeline = { ...createEmptyTimeline('16:9', 24), tracks: [text, track], clips }
  return extractVideoFingerprint({ projectId: id, projectName: id, artistKey: input.artist ?? id, timeline })
}

const past = video('Paper Moon', { font: 'Cinzel', template: 'title-a', transitions: ['ink-bleed', 'prisms', 'tunnel', 'fade'], look: 'Ouro velho', composition: 'abertura-lua' })

describe('Cada vídeo é único', () => {
  it('aponta o que foi copiado de outro vídeo, mesmo de outro artista e com outro nome de versão', () => {
    const copy = video('Novo', { font: 'cinzel', template: 'title-a', transitions: ['prisms', 'ink-bleed', 'tunnel'], look: 'ouro velho', composition: 'abertura-lua' })
    const audit = auditVideoUniqueness(copy, [past])
    expect(audit.unique).toBe(false)
    expect(new Set(audit.collisions.map((c) => c.kind))).toEqual(new Set(['title', 'font', 'look', 'composition', 'transitions']))
    expect(audit.collisions.every((c) => c.videoNames.includes('Paper Moon'))).toBe(true)
  })

  it('aceita recurso isolado, dissolução comum e a fonte que é identidade do mesmo artista', () => {
    const fresh = video('Outro', { font: 'Cinzel', template: 'title-b', transitions: ['ink-bleed', 'fade', 'doorway', 'swirl'], artist: 'Paper Moon' })
    expect(auditVideoUniqueness(fresh, [past])).toEqual({ comparedVideos: 1, unique: true, collisions: [] })
    expect(auditVideoUniqueness(past, [past]).comparedVideos).toBe(0)
  })

  it('leva à IA o repertório já usado, e nada quando é o primeiro vídeo', () => {
    const text = buildUniquenessLines([past, video('B', { font: 'Oswald', template: 'title-a', transitions: ['prisms'] })]).join('\n')
    expect(text).toContain('title-a (2×)')
    expect(text).toContain('abertura-lua')
    expect(text).not.toMatch(/\bfade\b/)
    expect(buildUniquenessLines([])).toEqual([])
  })
})
