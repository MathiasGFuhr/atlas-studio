import { describe, expect, it } from 'vitest'
import {
  addTrack,
  adjacentEditPoint,
  clearAllTransitions,
  clipEnd,
  clipsAt,
  createEmptyTimeline,
  deleteClips,
  duplicateClips,
  extractShortTimeline,
  findClip,
  findFreeStart,
  findTrack,
  fitClipToMusicDuration,
  insertAssetClip,
  insertEffectClip,
  insertMotionTextClip,
  isMotionTextClip,
  moveClip,
  moveTrack,
  normalizeTimeline,
  normalizeWatermarks,
  removeTrack,
  resetMotionClipProperties,
  setClipTransition,
  snapClipStart,
  sourceTimeAt,
  splitAt,
  splitClip,
  timelineDuration,
  trimClip,
  updateClip,
  updateMotionProperties,
  updateTrack,
} from './timelineOps'
import type { EditorTimeline } from './types'

const video = (id: string, duration: number) => ({ id, kind: 'video' as const, duration })
const audio = (id: string, duration: number) => ({ id, kind: 'audio' as const, duration })

function withClips(): { timeline: EditorTimeline; a: string; b: string } {
  let timeline = createEmptyTimeline('9:16')
  const first = insertAssetClip(timeline, video('asset-a', 10))
  timeline = first.timeline
  const second = insertAssetClip(timeline, video('asset-b', 6))
  return { timeline: second.timeline, a: first.clipId, b: second.clipId }
}

describe('fitClipToMusicDuration', () => {
  it('corta o excedente do vídeo para a duração da música', () => {
    const inserted = insertAssetClip(createEmptyTimeline(), video('long', 10))
    const fitted = fitClipToMusicDuration(inserted.timeline, inserted.clipId, 8.5)
    expect(findClip(fitted, inserted.clipId)).toMatchObject({ inPoint: 0, outPoint: 8.5, start: 0 })
  })
})

describe('insertAssetClip', () => {
  it('encadeia clipes de vídeo na faixa principal e áudio na faixa de áudio', () => {
    const { timeline, a, b } = withClips()
    expect(findClip(timeline, a)).toMatchObject({ start: 0, inPoint: 0, outPoint: 10 })
    expect(findClip(timeline, b)).toMatchObject({ start: 10, outPoint: 6 })

    const withAudio = insertAssetClip(timeline, audio('music', 30))
    const audioClip = findClip(withAudio.timeline, withAudio.clipId)!
    const audioTrack = withAudio.timeline.tracks.find((track) => track.id === audioClip.trackId)
    expect(audioTrack?.kind).toBe('audio')
    expect(audioClip.start).toBe(0)
    expect(timelineDuration(withAudio.timeline)).toBe(30)
  })

  it('imagem entra com 5s e sem limite de fonte', () => {
    const result = insertAssetClip(createEmptyTimeline(), { id: 'img', kind: 'image', duration: 0.04 })
    expect(findClip(result.timeline, result.clipId)).toMatchObject({ outPoint: 5, sourceDuration: null })
  })

  it('não sobrepõe quando solto em cima de outro clipe', () => {
    const { timeline } = withClips()
    const dropped = insertAssetClip(timeline, video('asset-c', 4), { start: 3 })
    expect(findClip(dropped.timeline, dropped.clipId)!.start).toBe(16)
  })

  it('preferFreeTrack insere na posição da agulha usando a faixa de vídeo base livre primeiro', () => {
    let { timeline } = withClips()
    const baseTrackId = timeline.tracks.find((track) => track.kind === 'video')!.id
    const overlay = addTrack(timeline, 'video')
    timeline = overlay.timeline
    timeline = insertAssetClip(timeline, video('crowd', 4), { trackId: overlay.trackId, start: 3 }).timeline

    // Agulha em 23s (livre nas duas faixas): deve ir exatamente para 23s na faixa base (Vídeo 1).
    const atPlayhead = insertAssetClip(timeline, video('broll-23', 4), {
      start: 23,
      preferFreeTrack: true,
    })
    const clip = findClip(atPlayhead.timeline, atPlayhead.clipId)!
    expect(clip.start).toBe(23)
    expect(clip.trackId).toBe(baseTrackId)
  })

  it('preferFreeTrack sobe para faixa livre ou cria nova faixa quando há clipe na agulha', () => {
    let { timeline } = withClips() // Vídeo 1 ocupada em 0..16
    const overlay = addTrack(timeline, 'video')
    timeline = overlay.timeline
    timeline = insertAssetClip(timeline, video('crowd', 4), { trackId: overlay.trackId, start: 3 }).timeline

    // Agulha em 8s: Vídeo 1 ocupada, Vídeo 2 livre → entra em 8s na Vídeo 2.
    const onOverlay = insertAssetClip(timeline, video('broll-8', 3), {
      start: 8,
      preferFreeTrack: true,
    })
    const clipOnOverlay = findClip(onOverlay.timeline, onOverlay.clipId)!
    expect(clipOnOverlay.start).toBe(8)
    expect(clipOnOverlay.trackId).toBe(overlay.trackId)

    // Agulha em 4s: Vídeo 1 e Vídeo 2 ocupadas → cria Vídeo 3 no topo e entra exatamente em 4s.
    const onNewTrack = insertAssetClip(onOverlay.timeline, video('broll-4', 3), {
      start: 4,
      preferFreeTrack: true,
    })
    const clipOnNew = findClip(onNewTrack.timeline, onNewTrack.clipId)!
    expect(clipOnNew.start).toBe(4)
    expect(onNewTrack.timeline.tracks.filter((track) => track.kind === 'video')).toHaveLength(3)
    expect(onNewTrack.timeline.tracks[0].id).toBe(clipOnNew.trackId)
  })

  it('preferFreeTrack encaixa áudio na agulha criando faixa abaixo quando Áudio 1 está ocupada', () => {
    const base = insertAssetClip(createEmptyTimeline(), audio('original', 60)).timeline
    const audio1Id = base.tracks.find((track) => track.kind === 'audio')!.id

    const inserted = insertAssetClip(base, audio('sfx', 4), {
      start: 23,
      preferFreeTrack: true,
    })
    const sfxClip = findClip(inserted.timeline, inserted.clipId)!
    expect(sfxClip.start).toBe(23)
    expect(sfxClip.trackId).not.toBe(audio1Id)
    expect(inserted.timeline.tracks.filter((track) => track.kind === 'audio')).toHaveLength(2)
  })

  it('preferFreeTrack reaproveita a mesma faixa quando a agulha está exatamente no fim do clipe anterior', () => {
    const { timeline } = withClips() // Vídeo 1: 0..10 e 10..16
    const baseTrackId = timeline.tracks.find((track) => track.kind === 'video')!.id
    const inserted = insertAssetClip(timeline, video('next', 4), {
      start: 16,
      preferFreeTrack: true,
    })
    const clip = findClip(inserted.timeline, inserted.clipId)!
    expect(clip.start).toBe(16)
    expect(clip.trackId).toBe(baseTrackId)
    expect(inserted.timeline.tracks.filter((track) => track.kind === 'video')).toHaveLength(1)
  })
})

describe('findFreeStart', () => {
  it('usa o buraco mais próximo que comporta o clipe', () => {
    const { timeline, a } = withClips()
    const gapTimeline = deleteClips(timeline, [a])
    const others = gapTimeline.clips
    expect(findFreeStart(others, 2, 4)).toBe(2)
    expect(findFreeStart(others, 8, 4)).toBe(6)
  })
})

describe('splitClip', () => {
  it('divide preservando a continuidade da fonte', () => {
    const { timeline, a } = withClips()
    const result = splitClip(timeline, a, 4)
    const left = findClip(result.timeline, a)!
    const right = findClip(result.timeline, result.rightId!)!
    expect(left).toMatchObject({ start: 0, inPoint: 0, outPoint: 4 })
    expect(right).toMatchObject({ start: 4, inPoint: 4, outPoint: 10 })
  })

  it('ignora corte colado na borda', () => {
    const { timeline, a } = withClips()
    expect(splitClip(timeline, a, 0.01).rightId).toBeNull()
  })

  it('splitAt divide todos os clipes sob o playhead', () => {
    let { timeline } = withClips()
    timeline = insertAssetClip(timeline, audio('music', 30)).timeline
    const next = splitAt(timeline, 12)
    expect(next.clips).toHaveLength(timeline.clips.length + 2)
  })

  it('não divide em faixa travada', () => {
    const { timeline, a } = withClips()
    const locked = updateTrack(timeline, timeline.tracks[0].id, { locked: true })
    expect(splitClip(locked, a, 4).rightId).toBeNull()
  })
})

describe('trimClip', () => {
  it('apara o início sem passar do começo da fonte', () => {
    const { timeline, a } = withClips()
    const trimmed = trimClip(timeline, a, 'start', 2)
    expect(findClip(trimmed, a)).toMatchObject({ start: 2, inPoint: 2, outPoint: 10 })
    const back = trimClip(trimmed, a, 'start', -5)
    expect(findClip(back, a)).toMatchObject({ start: 0, inPoint: 0 })
  })

  it('apara o fim sem invadir o próximo clipe nem passar da fonte', () => {
    const { timeline, a, b } = withClips()
    const shorter = trimClip(timeline, a, 'end', 7)
    expect(findClip(shorter, a)).toMatchObject({ outPoint: 7 })
    const blocked = trimClip(shorter, a, 'end', 30)
    expect(clipEnd(findClip(blocked, a)!)).toBe(10)
    const lastClip = trimClip(timeline, b, 'end', 100)
    expect(findClip(lastClip, b)).toMatchObject({ outPoint: 6 })
  })

  it('imagem pode esticar livremente', () => {
    const result = insertAssetClip(createEmptyTimeline(), { id: 'img', kind: 'image', duration: 0 })
    const stretched = trimClip(result.timeline, result.clipId, 'end', 42)
    expect(findClip(stretched, result.clipId)).toMatchObject({ outPoint: 42 })
  })
})

describe('moveClip', () => {
  it('move para outra faixa do mesmo tipo e evita sobreposição', () => {
    const { timeline, a, b } = withClips()
    const overlay = addTrack(timeline, 'video')
    const moved = moveClip(overlay.timeline, b, { start: 1, trackId: overlay.trackId })
    expect(findClip(moved, b)).toMatchObject({ trackId: overlay.trackId, start: 1 })

    const collide = moveClip(timeline, b, { start: 5 })
    expect(findClip(collide, b)!.start).toBe(clipEnd(findClip(collide, a)!))
  })

  it('não move áudio para faixa de vídeo', () => {
    let { timeline } = withClips()
    const inserted = insertAssetClip(timeline, audio('music', 5))
    timeline = inserted.timeline
    const videoTrack = timeline.tracks.find((track) => track.kind === 'video')!
    const moved = moveClip(timeline, inserted.clipId, { start: 0, trackId: videoTrack.id })
    expect(findClip(moved, inserted.clipId)!.trackId).not.toBe(videoTrack.id)
  })
})

describe('deleteClips', () => {
  it('ripple puxa os clipes seguintes', () => {
    const { timeline, a, b } = withClips()
    const rippled = deleteClips(timeline, [a], true)
    expect(findClip(rippled, b)).toMatchObject({ start: 0 })
    const plain = deleteClips(timeline, [a], false)
    expect(findClip(plain, b)).toMatchObject({ start: 10 })
  })


  it('ripple respeita um clipe travado como barreira na faixa', () => {
    const { timeline, a, b } = withClips()
    const locked = insertAssetClip(timeline, video('asset-locked', 4))
    const following = insertAssetClip(locked.timeline, video('asset-following', 5))
    const last = insertAssetClip(following.timeline, video('asset-last', 3))
    const withLock = {
      ...last.timeline,
      clips: last.timeline.clips.map((clip) =>
        clip.id === locked.clipId ? { ...clip, locked: true } : clip,
      ),
    }

    const rippled = deleteClips(withLock, [a, locked.clipId], true)
    expect(findClip(rippled, a)).toBeUndefined()
    expect(findClip(rippled, b)).toMatchObject({ start: 0 })
    expect(findClip(rippled, locked.clipId)).toEqual(findClip(withLock, locked.clipId))
    expect(findClip(rippled, following.clipId)).toMatchObject({ start: 20 })
    expect(findClip(rippled, last.clipId)).toMatchObject({ start: 25 })

    const bothSides = deleteClips(withLock, [a, following.clipId], true)
    expect(findClip(bothSides, locked.clipId)).toEqual(findClip(withLock, locked.clipId))
    expect(findClip(bothSides, last.clipId)).toMatchObject({ start: 20 })
  })
})

describe('updateClip', () => {
  it('limita o volume entre 0 e 200%', () => {
    const { timeline, a } = withClips()
    expect(findClip(updateClip(timeline, a, { volume: 5 }), a)!.volume).toBe(2)
    expect(findClip(updateClip(timeline, a, { volume: -1 }), a)!.volume).toBe(0)
  })
})

describe('snap', () => {
  it('encaixa pelo fim quando está mais perto', () => {
    expect(snapClipStart(4.9, 3, [0, 8], 0.2)).toBe(5)
    expect(snapClipStart(0.1, 3, [0, 8], 0.2)).toBe(0)
    expect(snapClipStart(3, 1, [0, 10], 0.2)).toBe(3)
  })
})

describe('normalizeWatermarks', () => {
  it('migra watermark singular legado para lista', () => {
    const list = normalizeWatermarks({
      watermark: {
        assetId: 'logo',
        corner: 'bottom-left',
        scale: 0.2,
        opacity: 1,
        margin: 0.01,
      },
    })
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ assetId: 'logo', corner: 'bottom-left' })
    expect(list[0].id).toBeTruthy()
  })

  it('respeita o máximo de duas marcas', () => {
    const list = normalizeWatermarks({
      watermarks: [
        { id: 'a', assetId: '1', corner: 'top-left', scale: 0.1, opacity: 1, margin: 0.01 },
        { id: 'b', assetId: '2', corner: 'top-right', scale: 0.1, opacity: 1, margin: 0.01 },
        { id: 'c', assetId: '3', corner: 'bottom-left', scale: 0.1, opacity: 1, margin: 0.01 },
      ],
    })
    expect(list).toHaveLength(2)
    expect(list.map((item) => item.id)).toEqual(['a', 'b'])
  })
})

describe('insertEffectClip', () => {
  it('abre faixa nova acima quando o tempo colide com outro efeito', () => {
    const first = insertEffectClip(createEmptyTimeline(), 'bloom', {
      start: 0,
      duration: 3,
      exactStart: true,
    })
    const second = insertEffectClip(first.timeline, 'blur', {
      start: 1,
      duration: 3,
      exactStart: true,
      trackId: findClip(first.timeline, first.clipId)!.trackId,
    })
    const firstClip = findClip(second.timeline, first.clipId)!
    const secondClip = findClip(second.timeline, second.clipId)!
    expect(secondClip.trackId).not.toBe(firstClip.trackId)
    expect(secondClip.start).toBe(1)
    const secondTrackIndex = second.timeline.tracks.findIndex((track) => track.id === secondClip.trackId)
    const firstTrackIndex = second.timeline.tracks.findIndex((track) => track.id === firstClip.trackId)
    expect(secondTrackIndex).toBeLessThan(firstTrackIndex)
    expect(findTrack(second.timeline, secondClip.trackId)?.kind).toBe('effect')
  })

  it('forceNewTrack cria faixa no topo mesmo com espaço livre', () => {
    const first = insertEffectClip(createEmptyTimeline(), 'bloom', {
      start: 0,
      duration: 3,
      exactStart: true,
    })
    const second = insertEffectClip(first.timeline, 'blur', {
      start: 10,
      duration: 3,
      exactStart: true,
      forceNewTrack: true,
    })
    expect(findClip(second.timeline, second.clipId)!.trackId).not.toBe(
      findClip(second.timeline, first.clipId)!.trackId,
    )
    expect(second.timeline.tracks.filter((track) => track.kind === 'effect')).toHaveLength(2)
  })
})

describe('removeTrack', () => {
  it('preserva uma faixa travada ou com clipe travado até o desbloqueio', () => {
    const { timeline, a, b } = withClips()
    const trackId = findClip(timeline, a)!.trackId
    const withAudio = insertAssetClip(timeline, audio('master', 10))
    const withLock = {
      ...withAudio.timeline,
      clips: withAudio.timeline.clips.map((clip) =>
        clip.id === b || clip.id === withAudio.clipId ? { ...clip, locked: true } : clip,
      ),
    }

    expect(removeTrack(withLock, trackId)).toBe(withLock)
    const lockedTrack = updateTrack(withAudio.timeline, trackId, { locked: true })
    expect(removeTrack(lockedTrack, trackId)).toBe(lockedTrack)

    const unlocked = {
      ...withLock,
      clips: withLock.clips.map((clip) => clip.id === b ? { ...clip, locked: false } : clip),
    }
    const removed = removeTrack(unlocked, trackId)
    expect(findTrack(removed, trackId)).toBeUndefined()
    expect(removed.clips).toEqual([findClip(unlocked, withAudio.clipId)])
  })
})

describe('moveTrack', () => {
  it('reordena vídeo/efeito e mantém áudio fixo no fim', () => {
    let timeline = createEmptyTimeline()
    const video = addTrack(timeline, 'video')
    timeline = video.timeline
    const effect = addTrack(timeline, 'effect')
    timeline = effect.timeline
    const music = insertAssetClip(timeline, audio('music', 12))
    timeline = music.timeline

    const idsBefore = timeline.tracks.map((track) => track.id)
    expect(timeline.tracks.at(-1)?.kind).toBe('audio')

    const moved = moveTrack(timeline, video.trackId, effect.trackId)
    expect(moved.tracks.map((track) => track.kind).filter((kind) => kind === 'audio')).toEqual(['audio'])
    expect(moved.tracks.at(-1)?.kind).toBe('audio')
    expect(moved.tracks.findIndex((track) => track.id === video.trackId)).toBeLessThan(
      moved.tracks.findIndex((track) => track.id === effect.trackId),
    )
    expect(moved.tracks.at(-1)?.id).toBe(idsBefore.at(-1))
  })

  it('não move a faixa de música', () => {
    const timeline = insertAssetClip(createEmptyTimeline(), audio('music', 8)).timeline
    const audioTrack = timeline.tracks.find((track) => track.kind === 'audio')!
    const videoTrack = timeline.tracks.find((track) => track.kind === 'video')!
    const next = moveTrack(timeline, audioTrack.id, videoTrack.id)
    expect(next).toBe(timeline)
  })
})

describe('clipsAt / normalizeTimeline', () => {
  it('acha clipes no tempo e sobrevive a JSON quebrado', () => {
    const { timeline, a, b } = withClips()
    expect(clipsAt(timeline, 9.99).map((clip) => clip.id)).toEqual([a])
    expect(clipsAt(timeline, 10).map((clip) => clip.id)).toEqual([b])

    const roundTrip = normalizeTimeline(JSON.parse(JSON.stringify(timeline)))
    expect(roundTrip).toEqual(timeline)

    const broken = normalizeTimeline({ aspect: 'x', tracks: 'nope', clips: [{ id: 1 }] }, '16:9')
    expect(broken.aspect).toBe('16:9')
    expect(broken.watermarks).toEqual([])
    expect(broken.clips).toEqual([])
    expect(broken.tracks.length).toBeGreaterThan(0)

    const audioPinned = normalizeTimeline({
      aspect: '16:9',
      fps: 30,
      tracks: [
        { id: 'a1', kind: 'audio', name: 'Áudio 1' },
        { id: 'v1', kind: 'video', name: 'Vídeo 1' },
        { id: 'e1', kind: 'effect', name: 'Efeito 1' },
      ],
      clips: [],
    })
    expect(audioPinned.tracks.map((track) => track.kind)).toEqual(['video', 'effect', 'audio'])
  })
})

describe('extractShortTimeline', () => {
  it('extrai trecho selecionado em 9:16 com vídeo, música e efeito alinhados em 0s', () => {
    let timeline = createEmptyTimeline('16:9')
    const v1 = insertAssetClip(timeline, video('v1', 20))
    timeline = v1.timeline
    const m1 = insertAssetClip(timeline, audio('m1', 20))
    timeline = m1.timeline
    const e1 = insertEffectClip(timeline, 'bloom', { start: 0, duration: 20 })
    timeline = e1.timeline

    // Divide tudo em 5s e 12s, depois seleciona o vídeo do meio (5s..12s).
    timeline = splitAt(timeline, 5)
    timeline = splitAt(timeline, 12)
    const middleVideo = timeline.clips.find((clip) => clip.assetId === 'v1' && Math.abs(clip.start - 5) < 0.01)!

    const short = extractShortTimeline(timeline, [middleVideo.id])
    expect(short).not.toBeNull()
    expect(short!.aspect).toBe('9:16')
    expect(short!.clips).toHaveLength(3)
    for (const clip of short!.clips) {
      expect(clip.start).toBe(0)
      expect(clip.outPoint - clip.inPoint).toBeCloseTo(7, 3)
      expect(clip.inPoint).toBeCloseTo(5, 3)
    }
    const shortVideo = short!.clips.find((clip) => clip.assetId === 'v1')!
    expect(shortVideo.fit).toBe('cover')
  })

  it('retorna null quando nenhum clipe está selecionado', () => {
    const { timeline } = withClips()
    expect(extractShortTimeline(timeline, [])).toBeNull()
  })

  it('remove transitionOut e fadeOut no corte antecipado', () => {
    const { timeline: init, a } = withClips()
    let timeline = updateClip(init, a, { fadeIn: 1, fadeOut: 2 })
    timeline = setClipTransition(timeline, a, { id: 'fade', duration: 1.5 })
    timeline = splitClip(timeline, a, 5).timeline
    const firstHalf = findClip(timeline, a)!
    const short = extractShortTimeline(timeline, [firstHalf.id])
    expect(short).not.toBeNull()
    expect(firstHalf.transitionOut).toBeUndefined()
    expect(firstHalf.fadeOut).toBe(0)
  })
})

describe('splitClip transições e fades', () => {
  it('mantém transitionOut só na metade direita e limpa fadeOut/fadeIn do corte', () => {
    const { timeline: init, a } = withClips()
    let timeline = updateClip(init, a, { fadeIn: 0.8, fadeOut: 1.2 })
    timeline = setClipTransition(timeline, a, { id: 'fade', duration: 0.6 })
    const result = splitClip(timeline, a, 4)
    const left = findClip(result.timeline, a)!
    const right = findClip(result.timeline, result.rightId!)!
    expect(left.transitionOut).toBeUndefined()
    expect(left.fadeIn).toBeCloseTo(0.8, 3)
    expect(left.fadeOut).toBe(0)
    expect(right.transitionOut).toEqual({ id: 'fade', duration: 0.6 })
    expect(right.fadeIn).toBe(0)
    expect(right.fadeOut).toBeCloseTo(1.2, 3)
  })
})

describe('duplicateClips e adjacentEditPoint', () => {
  it('duplica clipes selecionados no próximo espaço livre da faixa', () => {
    const { timeline, a } = withClips()
    const dup = duplicateClips(timeline, [a])
    expect(dup.clipIds).toHaveLength(1)
    const copy = findClip(dup.timeline, dup.clipIds[0])!
    expect(copy.assetId).toBe('asset-a')
    expect(copy.start).toBe(16)
    expect(copy.outPoint - copy.inPoint).toBe(10)
  })

  it('navega entre pontos de corte anteriores e próximos', () => {
    const { timeline } = withClips()
    expect(adjacentEditPoint(timeline, 0, 'next')).toBe(10)
    expect(adjacentEditPoint(timeline, 10, 'next')).toBe(16)
    expect(adjacentEditPoint(timeline, 16, 'prev')).toBe(10)
    expect(adjacentEditPoint(timeline, 10, 'prev')).toBe(0)
  })

  it('clearAllTransitions remove transições apenas de faixas destravadas', () => {
    const { timeline: init, a, b } = withClips()
    let timeline = setClipTransition(init, a, { id: 'fade', duration: 0.5 })
    timeline = setClipTransition(timeline, b, { id: 'wipe-left', duration: 0.5 })
    const cleared = clearAllTransitions(timeline)
    expect(findClip(cleared, a)!.transitionOut).toBeUndefined()
    expect(findClip(cleared, b)!.transitionOut).toBeUndefined()
    expect(clearAllTransitions(cleared)).toBe(cleared)
  })
})

describe('AtlasMotion timeline integration', () => {
  it('insere modelo AtlasMotion, evita sobreposição abrindo nova faixa e move entre faixas', () => {
    const first = insertMotionTextClip(createEmptyTimeline('16:9'), 'V10G01', {
      start: 0,
      exactStart: true,
    })
    const c1 = findClip(first.timeline, first.clipId)!
    expect(isMotionTextClip(c1)).toBe(true)
    expect(c1.text?.templateId).toBe('V10G01')
    expect(c1.text?.motion?.duration).toBeGreaterThan(0)

    // Inserir no mesmo intervalo cria nova faixa de texto acima sem sobrepor
    const second = insertMotionTextClip(first.timeline, 'R01', {
      start: 1,
      trackId: c1.trackId,
      exactStart: true,
    })
    const c2 = findClip(second.timeline, second.clipId)!
    expect(c2.trackId).not.toBe(c1.trackId)
    expect(c2.start).toBe(1)

    // Movimentação horizontal e vertical entre faixas de texto
    const moved = moveClip(second.timeline, c2.id, { start: 12, trackId: c1.trackId })
    expect(findClip(moved, c2.id)).toMatchObject({ trackId: c1.trackId, start: 12 })
  })

  it('personaliza todas as propriedades, sincroniza trim/split/duplicação, restaura padrão e persiste JSON', () => {
    const inserted = insertMotionTextClip(createEmptyTimeline('16:9'), 'V9N09', {
      start: 2,
      exactStart: true,
    })
    const id = inserted.clipId
    let timeline = updateMotionProperties(inserted.timeline, id, {
      title: 'Canção da Alvorada',
      artist: 'ARTISTA TESTE',
      credit: 'DIREÇÃO DE FOTOGRAFIA',
      detail: '07',
      titleColor: '#ffddaa',
      artistColor: '#ddeeff',
      creditColor: '#cccccc',
      accent: '#ff5533',
      font: 'Georgia, serif',
      scale: 1.35,
      x: 120,
      y: -80,
      opacity: 0.85,
      duration: 9,
      showGraphics: false,
      graphicsOpacity: 0.4,
    })

    const customized = findClip(timeline, id)!
    expect(customized.outPoint - customized.inPoint).toBe(9)
    expect(customized.opacity).toBe(0.85)
    expect(customized.text?.motion).toMatchObject({
      title: 'Canção da Alvorada',
      artist: 'ARTISTA TESTE',
      credit: 'DIREÇÃO DE FOTOGRAFIA',
      detail: '07',
      scale: 1.35,
      x: 120,
      y: -80,
      duration: 9,
      showGraphics: false,
      graphicsOpacity: 0.4,
    })

    // Redimensionamento temporal (trim) sincroniza duração da animação
    timeline = trimClip(timeline, id, 'end', 8) // start=2 -> end=8 => 6s
    expect(findClip(timeline, id)!.text?.motion?.duration).toBe(6)

    // Persistência round-trip via normalizeTimeline
    const persisted = normalizeTimeline(JSON.parse(JSON.stringify(timeline)))
    expect(findClip(persisted, id)!.text?.motion).toEqual(findClip(timeline, id)!.text?.motion)

    // Duplicação independente
    const dup = duplicateClips(persisted, [id])
    expect(dup.clipIds).toHaveLength(1)
    const copyId = dup.clipIds[0]
    const modifiedCopy = updateMotionProperties(dup.timeline, copyId, { title: 'Outro Título' })
    expect(findClip(modifiedCopy, id)!.text?.motion?.title).toBe('Canção da Alvorada')
    expect(findClip(modifiedCopy, copyId)!.text?.motion?.title).toBe('Outro Título')

    // Split preserva tempo local da animação na segunda metade
    const split = splitClip(persisted, id, 5)
    const right = findClip(split.timeline, split.rightId!)!
    expect(sourceTimeAt(right, 5.5)).toBeCloseTo(3.5, 3)

    // Restaurar configurações originais do modelo
    const restored = resetMotionClipProperties(persisted, id)
    expect(findClip(restored, id)!.text?.motion?.title).not.toBe('Canção da Alvorada')
    expect(findClip(restored, id)!.text?.motion?.scale).toBe(1)
    expect(findClip(restored, id)!.text?.motion?.x).toBe(0)
    expect(findClip(restored, id)!.text?.motion?.y).toBe(0)
    expect(findClip(restored, id)!.text?.motion?.showGraphics).toBe(true)
  })
})
