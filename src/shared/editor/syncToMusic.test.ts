import { describe, expect, it } from 'vitest'
import type { EditorAsset } from './types'
import type { MusicTrack } from '../musicAnalysis'
import {
  cutStartForScene,
  mapMusicPlacementToTimeline,
  applyMusicSyncPlacement,
  applyAlignedVideoToTimeline,
  musicAssetMatchesTrack,
  pickMusicTrackForSync,
  planClipMusicSync,
  sceneNumberFromAsset,
} from './syncToMusic'
import { createEmptyTimeline, insertAssetClip, clipEnd, sourceTimeAt } from './timelineOps'
import { buildEditorExportPlan } from './exportPlan'

function track(partial: Partial<MusicTrack> & Pick<MusicTrack, 'id' | 'name' | 'cuts'>): MusicTrack {
  return {
    originalPath: 'C:/music/original.wav',
    previewPath: 'C:/music/preview.wav',
    duration: 100,
    cutMode: 'manual',
    captions: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  }
}

describe('sceneNumberFromAsset', () => {
  it('lê o número do nome', () => {
    expect(sceneNumberFromAsset({ name: '2.mp4', sourcePath: 'C:/x/2.mp4' })).toBe(2)
  })

  it('reconhece novas versões do Comfy sem confundir áudios ou imagens', () => {
    expect(sceneNumberFromAsset({ name: '5 1.mp4', sourcePath: 'C:/lipsync/5 1.mp4' })).toBe(5)
    expect(sceneNumberFromAsset({ name: '5 2.mov', sourcePath: 'C:/lipsync/5 2.mov' })).toBe(5)
    expect(sceneNumberFromAsset({ name: '5 1.wav', sourcePath: 'C:/lipsync/5 1.wav' })).toBeNull()
    expect(sceneNumberFromAsset({ name: '5 1.png', sourcePath: 'C:/lipsync/5 1.png' })).toBeNull()
  })

  it('ignora nomes que não são só número', () => {
    expect(sceneNumberFromAsset({ name: 'cena_2.mp4', sourcePath: 'C:/x/cena_2.mp4' })).toBeNull()
  })
})

describe('cutStartForScene', () => {
  it('usa o corte N-1', () => {
    const cuts = [
      { id: 'a', start: 10, end: 20, label: '1', source: 'manual' as const },
      { id: 'b', start: 42.5, end: 55, label: '2', source: 'manual' as const },
    ]
    expect(cutStartForScene(cuts, 2)).toBe(42.5)
    expect(cutStartForScene(cuts, 3)).toBeNull()
  })

  it('prefere o label Trecho N mesmo fora de ordem', () => {
    const cuts = [
      { id: 'b', start: 42.5, end: 55, label: 'Trecho 2', source: 'manual' as const },
      { id: 'a', start: 10, end: 20, label: 'Trecho 1', source: 'manual' as const },
    ]
    expect(cutStartForScene(cuts, 1)).toBe(10)
    expect(cutStartForScene(cuts, 2)).toBe(42.5)
  })

  it('não usa o corte de outro número quando há lacunas na numeração', () => {
    const cuts = [
      { id: 'a', start: 0, end: 5, label: 'Trecho 1', source: 'manual' as const },
      { id: 'b', start: 15, end: 20, label: 'Trecho 4', source: 'manual' as const },
    ]
    expect(cutStartForScene(cuts, 2)).toBeNull()
    expect(cutStartForScene(cuts, 4)).toBe(15)
  })
})

describe('alinhamento do LipSync na janela real da música', () => {
  const music = { start: 12, inPoint: 10, outPoint: 42 }

  it('compensa início deslocado e corte inicial da música', () => {
    expect(mapMusicPlacementToTimeline({ musicClips: [music], sourceStart: 13.25, duration: 4.2, videoDuration: 5 }))
      .toEqual({ start: 15.25, inPoint: 0, outPoint: 4.2 })
  })

  it('corta o início do vídeo se a música foi aparada; não mexe na velocidade', () => {
    const mapped = mapMusicPlacementToTimeline({ musicClips: [music], sourceStart: 8, duration: 7, videoDuration: 8 })!
    expect(mapped).toEqual({ start: 12, inPoint: 2, outPoint: 7 })
    const base = insertAssetClip(createEmptyTimeline(), { id: 'lipsync', kind: 'video', duration: 8 }, { start: 0 })
    const synced = applyMusicSyncPlacement(base.timeline, base.clipId, mapped)
    const clip = synced.clips.find(c => c.id === base.clipId)!
    expect(clipEnd(clip)).toBe(17)
    expect(sourceTimeAt(clip, 13)).toBe(3)
    expect(clip.muted).toBe(true)
    const locked = { ...synced, clips: synced.clips.map(c => ({ ...c, locked: true })) }
    expect(applyMusicSyncPlacement(locked, base.clipId, { ...mapped, start: 3 })).toBe(locked)
  })

  it('limita pela duração real do vídeo e pela janela final da música', () => {
    expect(mapMusicPlacementToTimeline({ musicClips: [music], sourceStart: 40, duration: 5, videoDuration: 3 }))
      .toEqual({ start: 42, inPoint: 0, outPoint: 2 })
    expect(mapMusicPlacementToTimeline({ musicClips: [music], sourceStart: 1, duration: 2, videoDuration: 2 })).toBeNull()
    expect(mapMusicPlacementToTimeline({ musicClips: [music, { ...music, start: 60 }], sourceStart: 15, duration: 4, videoDuration: 5 })).toBeNull()
    expect(mapMusicPlacementToTimeline({
      musicClips: [{ start: 12, inPoint: 10, outPoint: 14 }, { start: 16, inPoint: 14, outPoint: 42 }],
      sourceStart: 13, duration: 4, videoDuration: 5,
    })).toEqual({ start: 15, inPoint: 0, outPoint: 4 })
  })

  it('não confunde arquivos de áudio iguais de projetos diferentes', () => {
    const master = track({ id: 'm', name: 'Canção', cuts: [], originalPath: 'D:/projeto/1.wav' })
    expect(musicAssetMatchesTrack({ kind: 'audio', sourcePath: 'd:\\projeto\\1.wav' }, master)).toBe(true)
    expect(musicAssetMatchesTrack({ kind: 'audio', sourcePath: 'D:/outro/1.wav' }, master)).toBe(false)
  })

  it('usa a aplicação comum para reposicionar um vídeo já existente e respeita clipes travados/repetidos', () => {
    const video = { id: 'v', kind: 'video', name: '5 1.mp4', sourcePath: 'D:/lipsync/5 1.mp4', duration: 7, origin: 'lipsync' } as EditorAsset
    const initial = insertAssetClip(createEmptyTimeline(), video, { start: 32, exactStart: true })
    const input = { timeline: initial.timeline, asset: video, assets: [video], musicClips: [music], sourceStart: 8, duration: 7 }
    const aligned = applyAlignedVideoToTimeline(input)!
    expect(aligned.action).toBe('moved')
    expect(aligned.clipId).toBe(initial.clipId)
    expect(aligned.timeline.clips.find(clip => clip.id === initial.clipId)).toMatchObject({ start: 12, inPoint: 2, outPoint: 7, muted: true })
    expect(applyAlignedVideoToTimeline({ ...input, timeline: { ...initial.timeline, clips: initial.timeline.clips.map(c => ({ ...c, locked: true })) } })).toBeNull()
    expect(applyAlignedVideoToTimeline({ ...input, timeline: { ...initial.timeline, clips: [...initial.timeline.clips, { ...initial.timeline.clips[0]!, id: 'repeat' }] } })).toBeNull()
    expect(applyAlignedVideoToTimeline({ ...input, musicClips: [] })).toBeNull()
  })

  it('empilha vídeos sincronizados sobrepostos em faixas separadas sem colidir e apara pré-roll', () => {
    const fullMusic = { start: 0, inPoint: 0, outPoint: 120 }
    const v1 = { id: 'v1', kind: 'video', name: 'dreamina-1.mp4', sourcePath: 'D:/dreamina-1.mp4', duration: 30, origin: 'file', hasAudio: true } as EditorAsset
    const v2 = { id: 'v2', kind: 'video', name: 'dreamina-2.mp4', sourcePath: 'D:/dreamina-2.mp4', duration: 9, origin: 'file', hasAudio: true } as EditorAsset
    const base = createEmptyTimeline()
    const first = applyAlignedVideoToTimeline({
      timeline: base, asset: v1, assets: [v1, v2], musicClips: [fullMusic],
      sourceStart: 10, duration: 30,
    })!
    const second = applyAlignedVideoToTimeline({
      timeline: first.timeline, asset: v2, assets: [v1, v2], musicClips: [fullMusic],
      sourceStart: 20, duration: 9,
    })!
    const c1 = second.timeline.clips.find((c) => c.id === first.clipId)!
    const c2 = second.timeline.clips.find((c) => c.id === second.clipId)!
    expect(c1.start).toBe(10)
    expect(c2.start).toBe(20)
    expect(c1.trackId).not.toBe(c2.trackId)

    // Vídeo com 0.45s de pré-roll antes de 0:00 da música apara o início no inPoint
    const mappedPreRoll = mapMusicPlacementToTimeline({
      musicClips: [fullMusic], sourceStart: 0, duration: 8.55, videoDuration: 9, sourceTrimStart: 0.45,
    })
    expect(mappedPreRoll).toEqual({ start: 0, inPoint: 0.45, outPoint: 9 })

    // Sincronização manual no Editor (`muteVideo: false`) preserva o áudio original do vídeo
    const withAudio = applyAlignedVideoToTimeline({
      timeline: base, asset: v1, assets: [v1], musicClips: [fullMusic],
      sourceStart: 10, duration: 30, muteVideo: false,
    })!
    const audioClip = withAudio.timeline.clips.find((c) => c.id === withAudio.clipId)!
    expect(audioClip.muted).toBe(false)
    expect(audioClip.volume).toBe(1)
  })

  it('exporta o mesmo intervalo sincronizado que é apresentado na timeline', () => {
    const original = insertAssetClip(createEmptyTimeline(), { id: 'master', kind: 'audio', duration: 60 }, { start: 12, exactStart: true })
    const trimmed = { ...original.timeline, clips: original.timeline.clips.map(clip => ({ ...clip, inPoint: 10, outPoint: 42 })) }
    const video = insertAssetClip(trimmed, { id: 'v', kind: 'video', duration: 7 })
    const mapped = mapMusicPlacementToTimeline({ musicClips: [music], sourceStart: 8, duration: 7, videoDuration: 7 })!
    const timeline = applyMusicSyncPlacement(video.timeline, video.clipId, mapped)
    const plan = buildEditorExportPlan({
      timeline, assets: { master: { kind: 'audio', path: 'master.wav', hasAudio: true }, v: { kind: 'video', path: 'v.mp4', hasAudio: true } },
      width: 1280, height: 720, outputPath: 'output.mp4',
    })
    expect(plan.inputArgs.join(' ')).toContain('-ss 2.000 -t 5.000 -i v.mp4')
    expect(plan.inputArgs.join(' ')).toContain('-ss 10.000 -t 32.000 -i master.wav')
    expect(plan.filterGraph).toContain("between(t,12.000,17.000)")
    expect(plan.filterGraph).toContain('adelay=12000:all=1')
    expect(plan.audioClipCount).toBe(1)
  })
})

describe('pickMusicTrackForSync', () => {
  it('prioriza a música cujo áudio está na timeline', () => {
    const chosen = pickMusicTrackForSync({
      tracks: [
        track({
          id: '1',
          name: 'Outra',
          cuts: [{ id: 'c', start: 1, end: 2, label: '1', source: 'manual' }],
        }),
        track({
          id: '2',
          name: 'Quando Tudo Passar',
          originalPath: 'D:/songs/Quando Tudo Passar.wav',
          cuts: [{ id: 'c', start: 12, end: 25, label: '1', source: 'manual' }],
        }),
      ],
      audioAssets: [{ name: 'Quando Tudo Passar.wav', sourcePath: 'D:/import/Quando Tudo Passar.wav' }],
    })
    expect(chosen?.id).toBe('2')
  })

  it('usa preferredTrackId e depois o nome do projeto', () => {
    const tracks = [
      track({
        id: '1',
        name: 'Outra',
        cuts: [{ id: 'c', start: 1, end: 2, label: '1', source: 'manual' }],
      }),
      track({
        id: '2',
        name: 'O Rei se ajoelhou',
        cuts: [{ id: 'c', start: 12, end: 25, label: '1', source: 'manual' }],
      }),
    ]
    expect(pickMusicTrackForSync({ tracks, audioAssets: [], preferredTrackId: '2' })?.id).toBe('2')
    expect(
      pickMusicTrackForSync({ tracks, audioAssets: [], projectName: 'O Rei se ajoelhou' })?.id,
    ).toBe('2')
  })
})

describe('planClipMusicSync', () => {
  it('planeja o start do trecho', () => {
    const result = planClipMusicSync({
      clip: {
        id: 'clip',
        assetId: 'asset',
        trackId: 'v1',
        start: 0,
        inPoint: 0,
        outPoint: 10,
        sourceDuration: 10,
        volume: 1,
        muted: false,
        fit: 'contain',
        scale: 1,
        opacity: 1,
        fadeIn: 0,
        fadeOut: 0,
        effects: [],
        animation: { inId: null, outId: null, comboId: null, inDuration: 0.6, outDuration: 0.6 },
        role: 'media',
        effectId: null,
        text: null,
      },
      asset: { name: '2.mp4', sourcePath: 'C:/lipsync/2.mp4' } as never,
      track: track({
        id: 'm1',
        name: 'Quando Tudo Passar',
        cuts: [
          { id: 'a', start: 5, end: 15, label: '1', source: 'manual' },
          { id: 'b', start: 40, end: 55, label: '2', source: 'manual' },
        ],
      }),
    })
    expect(result).toEqual({
      ok: true,
      start: 40,
      sceneNumber: 2,
      trackName: 'Quando Tudo Passar',
    })
  })
})
