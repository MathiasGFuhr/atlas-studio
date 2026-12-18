import { describe, expect, it } from 'vitest'
import type { EditorClip, EditorTrack } from './types'
import { captionsFromShortTimeline } from './shortPublication'

const track = { id: 'audio', kind: 'audio', muted: false } as EditorTrack
const clip = { id: 'cut', assetId: 'song', trackId: track.id, start: 2, inPoint: 30, outPoint: 40, muted: false, volume: 1 } as EditorClip
const assets = [{ id: 'song', kind: 'audio' as const, sourcePath: 'D:/music/song.wav' }]
const song = { originalPath: 'd:\\music\\song.wav', previewPath: '', captions: [
  { start: 5, end: 9, text: 'Outside the cut' },
  { start: 28, end: 32, text: 'First line' },
  { start: 34, end: 39, text: 'Second line' },
  { start: 39, end: 45, text: 'Last line' },
] }

describe('legendas do trecho exportado no editor', () => {
  it('usa o áudio realmente selecionado e desloca as legendas para o tempo do Short', () => {
    expect(captionsFromShortTimeline({ tracks: [track], clips: [clip] }, assets, song)).toEqual([
      { start: 2, end: 4, text: 'First line' },
      { start: 6, end: 11, text: 'Second line' },
      { start: 11, end: 12, text: 'Last line' },
    ])
  })
  it('não inventa letra em áudio diferente, mudo ou com volume zero', () => {
    expect(captionsFromShortTimeline({ tracks: [track], clips: [{ ...clip, assetId: 'other' }] }, assets, song)).toEqual([])
    expect(captionsFromShortTimeline({ tracks: [{ ...track, muted: true }], clips: [clip] }, assets, song)).toEqual([])
    expect(captionsFromShortTimeline({ tracks: [track], clips: [{ ...clip, volume: 0 }] }, assets, song)).toEqual([])
    expect(captionsFromShortTimeline({ tracks: [track], clips: [clip] }, assets, null)).toEqual([])
  })
})
