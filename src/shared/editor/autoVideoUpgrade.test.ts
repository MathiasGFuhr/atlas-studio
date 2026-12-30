import { describe, expect, it } from 'vitest'
import {
  autoUpgradeImageClipsToVideos,
  countUpgradeableImageClips,
  extractAssetVersion,
  extractSceneIdentityFromAsset,
} from './autoVideoUpgrade'
import {
  applyEditorAiDirectorPlan,
  buildLocalDeterministicAiPlan,
  parseEditorAiDirectorPlan,
} from './aiDirector'
import { mergeProgressiveTimelineUpdate } from './progressiveEdit'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorClip, type EditorTimeline } from './types'

function makeAsset(partial: Partial<EditorAsset> & Pick<EditorAsset, 'id' | 'name' | 'kind'>): EditorAsset {
  return {
    projectId: 'ed-1',
    sourcePath: `C:/proj/${partial.name}`,
    proxyPath: null,
    proxyStatus: 'none',
    thumbsPath: null,
    thumbsCount: 0,
    thumbsTileWidth: 0,
    waveformPath: null,
    duration: partial.kind === 'image' ? 5 : 10,
    width: 1280,
    height: 720,
    fps: 24,
    hasAudio: partial.kind === 'audio',
    origin: partial.kind === 'video' ? 'lipsync' : 'file',
    createdAt: '2026-12-02T20:00:00.000Z',
    available: true,
    ...partial,
  }
}

function makeClip(partial: Partial<EditorClip> & Pick<EditorClip, 'id' | 'trackId' | 'assetId'>): EditorClip {
  return {
    role: 'media',
    start: 0,
    inPoint: 0,
    outPoint: 6,
    sourceDuration: null,
    volume: 0,
    muted: true,
    locked: false,
    fadeIn: 0,
    fadeOut: 0,
    scale: 1,
    opacity: 1,
    fit: 'contain',
    effects: [],
    effectId: null,
    text: null,
    transitionOut: null,
    animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
    ...partial,
  }
}

describe('autoVideoUpgrade — troca automática imagem provisória → vídeo real', () => {
  it('extrai identidades canônicas sem confundir versão v1/v2, anos ou resoluções', () => {
    expect(extractSceneIdentityFromAsset({ name: 'V01 (Frame Real v1)', sourcePath: 'C:/a/frame.png' })).toEqual({
      canonicalKey: 'V01',
      prefix: 'V',
      sceneNumber: 1,
    })
    expect(extractSceneIdentityFromAsset({ name: 'V10 (Performance v1)', sourcePath: 'C:/a/v10.mp4' })).toEqual({
      canonicalKey: 'V10',
      prefix: 'V',
      sceneNumber: 10,
    })
    expect(extractSceneIdentityFromAsset({ name: 'B02 (Frame Real v2)', sourcePath: 'C:/a/b02.png' })).toEqual({
      canonicalKey: 'B02',
      prefix: 'B',
      sceneNumber: 2,
    })
    expect(extractSceneIdentityFromAsset({ name: 'I03 (Performance v1)', sourcePath: 'C:/a/i03.mp4' })).toEqual({
      canonicalKey: 'I03',
      prefix: 'I',
      sceneNumber: 3,
    })
    expect(extractSceneIdentityFromAsset({ name: '1.mp4', sourcePath: 'C:/lipsync/1.mp4' })).toEqual({
      canonicalKey: '#01',
      prefix: null,
      sceneNumber: 1,
    })
    expect(extractSceneIdentityFromAsset({ name: 'logo_canal_2026_1080p.png', sourcePath: 'C:/logo.png' })).toBeNull()
    expect(extractAssetVersion({ name: 'B02 (Frame Real v2)', sourcePath: 'C:/b02_v2.png' })).toBe(2)
  })

  it('troca clipes legados Frame Real (sem aiSlot) pelos vídeos correspondentes preservando edições do usuário', () => {
    const assets: EditorAsset[] = [
      makeAsset({ id: 'img-v01', name: 'V01 (Frame Real v1)', kind: 'image', origin: 'file' }),
      makeAsset({ id: 'img-b01', name: 'B01 (Frame Real v1)', kind: 'image', origin: 'file' }),
      makeAsset({ id: 'img-b02', name: 'B02 (Frame Real v2)', kind: 'image', origin: 'file' }),
      makeAsset({ id: 'img-logo', name: 'capa_custom.png', kind: 'image', origin: 'file' }),
      makeAsset({ id: 'vid-v01-v1', name: 'V01 (Performance v1)', kind: 'video', origin: 'lipsync', duration: 12 }),
      makeAsset({ id: 'vid-v01-v2', name: 'V01 (Performance v2)', kind: 'video', origin: 'lipsync', duration: 12 }),
      makeAsset({ id: 'vid-b01', name: 'B01 (broll_video v1)', kind: 'video', origin: 'file', duration: 8 }),
      makeAsset({ id: 'vid-v02', name: 'V02 (Performance v1)', kind: 'video', origin: 'lipsync', duration: 9 }),
    ]

    const timeline: EditorTimeline = {
      aspect: '16:9',
      fps: 30,
      tracks: [
        { id: 't-vocal', kind: 'video', name: 'Cantor / Performance', muted: false, locked: false, hidden: false },
        { id: 't-broll', kind: 'video', name: 'B-Roll / Narrativa', muted: false, locked: false, hidden: false },
        { id: 't-audio', kind: 'audio', name: 'Música Master', muted: false, locked: true, hidden: false },
      ],
      clips: [
        // V01 Frame Real SEM aiSlot, mas com ajustes manuais (efeito, transição, escala, fade)
        makeClip({
          id: 'c-v01',
          trackId: 't-vocal',
          assetId: 'img-v01',
          start: 0.25,
          inPoint: 0,
          outPoint: 6.0,
          scale: 1.07,
          fadeIn: 0.2,
          effects: [{ id: 'cinematic', intensity: 0.7 }],
          transitionOut: { id: 'fade', duration: 0.4 },
        }),
        // B01 Frame Real
        makeClip({
          id: 'c-b01',
          trackId: 't-broll',
          assetId: 'img-b01',
          start: 10,
          inPoint: 0,
          outPoint: 6,
          fadeIn: 0.35,
          fadeOut: 0.35,
        }),
        // B02 Frame Real — NÃO deve casar com vid-v02 (prefixo B !== V!)
        makeClip({
          id: 'c-b02',
          trackId: 't-broll',
          assetId: 'img-b02',
          start: 20,
          inPoint: 0,
          outPoint: 4,
        }),
        // Imagem personalizada sem cena — NÃO deve ser tocada
        makeClip({
          id: 'c-logo',
          trackId: 't-broll',
          assetId: 'img-logo',
          start: 30,
          inPoint: 0,
          outPoint: 3,
        }),
      ],
      watermarks: [],
    }

    expect(countUpgradeableImageClips(timeline, assets)).toBe(2)

    const hints = new Map([['V01', { syncOffsetSec: 0.8, expectedDurationSec: 6.0 }]])
    const res = autoUpgradeImageClipsToVideos(timeline, assets, { sceneHints: hints })

    expect(res.upgradedCount).toBe(2)

    // V01 recebeu a versão mais recente (v2) + respeitou syncOffsetSec + preservou todos os ajustes do usuário!
    const v01 = res.timeline.clips.find((c) => c.id === 'c-v01')!
    expect(v01.assetId).toBe('vid-v01-v2')
    expect(v01.start).toBe(0.25)
    expect(v01.inPoint).toBeCloseTo(0.8, 2)
    expect(v01.outPoint).toBeCloseTo(6.8, 2)
    expect(v01.sourceDuration).toBe(12)
    expect(v01.muted).toBe(true)
    expect(v01.volume).toBe(0)
    expect(v01.scale).toBe(1.07)
    expect(v01.fadeIn).toBe(0.2)
    expect(v01.effects[0]?.id).toBe('cinematic')
    expect(v01.transitionOut?.id).toBe('fade')

    // B01 trocado para broll_video v1
    const b01 = res.timeline.clips.find((c) => c.id === 'c-b01')!
    expect(b01.assetId).toBe('vid-b01')
    expect(b01.fadeIn).toBe(0.35)
    expect(b01.fadeOut).toBe(0.35)

    // B02 permanece intocado (V02 não invade B02!)
    expect(res.timeline.clips.find((c) => c.id === 'c-b02')!.assetId).toBe('img-b02')
    // Logo customizada permanece intocada
    expect(res.timeline.clips.find((c) => c.id === 'c-logo')!.assetId).toBe('img-logo')
  })

  it('nunca modifica faixas travadas, clipes travados ou vídeos já reais', () => {
    const assets: EditorAsset[] = [
      makeAsset({ id: 'img-v01', name: 'V01 (Frame Real v1)', kind: 'image', origin: 'file' }),
      makeAsset({ id: 'vid-v01-v1', name: 'V01 (Performance v1)', kind: 'video', origin: 'lipsync', duration: 8 }),
      makeAsset({ id: 'vid-v01-v2', name: 'V01 (Performance v2)', kind: 'video', origin: 'lipsync', duration: 8 }),
    ]
    const timeline: EditorTimeline = {
      aspect: '16:9',
      fps: 30,
      tracks: [
        { id: 't-locked', kind: 'video', name: 'Travada', muted: false, locked: true, hidden: false },
        { id: 't-open', kind: 'video', name: 'Aberta', muted: false, locked: false, hidden: false },
      ],
      clips: [
        makeClip({ id: 'c-locked-track', trackId: 't-locked', assetId: 'img-v01', start: 0 }),
        makeClip({ id: 'c-locked-clip', trackId: 't-open', assetId: 'img-v01', start: 5, locked: true }),
        makeClip({ id: 'c-already-video', trackId: 't-open', assetId: 'vid-v01-v1', start: 12, sourceDuration: 8 }),
      ],
      watermarks: [],
    }

    const res = autoUpgradeImageClipsToVideos(timeline, assets)
    expect(res.upgradedCount).toBe(0)
    expect(res.timeline).toBe(timeline)
  })

  it('a marca criada em segundo plano entra sem apagar a edição local; a removida pelo usuário não volta', () => {
    const mark: EditorTimeline['watermarks'][number] = { id: 'wm', assetId: 'logo', corner: 'top-right', scale: 0.19, opacity: 0.88, margin: 0.03, animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION } }
    const base = (watermarks: EditorTimeline['watermarks'], start = 0): EditorTimeline => ({
      aspect: '16:9', fps: 30, watermarks,
      tracks: [{ id: 't', kind: 'video', name: 'V', muted: false, locked: false, hidden: false }],
      clips: [makeClip({ id: 'c', trackId: 't', assetId: 'v', start })],
    })
    const merged = mergeProgressiveTimelineUpdate(base([], 3), base([mark]), { savedTimeline: base([]) })
    expect(merged.watermarks).toEqual([mark])
    expect(merged.clips[0]!.start).toBe(3)
    expect(mergeProgressiveTimelineUpdate(base([]), base([mark]), { savedTimeline: base([mark]) }).watermarks).toEqual([])
  })

  it('mergeProgressiveTimelineUpdate promove imagem provisória editada localmente quando vídeo real chega do servidor', () => {
    const local: EditorTimeline = {
      aspect: '16:9',
      fps: 30,
      tracks: [{ id: 't-v', kind: 'video', name: 'Cantor', muted: false, locked: false, hidden: false }],
      clips: [
        makeClip({
          id: 'c-1',
          trackId: 't-v',
          assetId: 'img-v01',
          start: 0.4,
          inPoint: 0,
          outPoint: 4.5,
          effects: [{ id: 'warm', intensity: 0.5 }],
          aiSlot: {
            runId: 'r1',
            sceneNumber: 1,
            sceneId: 'V01',
            sceneKind: 'vocal',
            slotStatus: 'manually_edited',
            mediaOrigin: 'frame_provisional',
            sceneAssetId: 'sa-img',
            sceneAssetVersion: 1,
            aiBaselineFingerprint: 'old-fp',
            plannedStartSec: 0,
            plannedEndSec: 5,
            syncOffsetSec: 0,
          },
        }),
      ],
      watermarks: [],
    }

    const incoming: EditorTimeline = {
      ...local,
      clips: [
        makeClip({
          id: 'c-1',
          trackId: 't-v',
          assetId: 'vid-v01',
          start: 0,
          inPoint: 0.5,
          outPoint: 5.5,
          sourceDuration: 10,
          aiSlot: {
            runId: 'r1',
            sceneNumber: 1,
            sceneId: 'V01',
            sceneKind: 'vocal',
            slotStatus: 'provisional',
            mediaOrigin: 'lipsync_vocal',
            sceneAssetId: 'sa-vid',
            sceneAssetVersion: 1,
            aiBaselineFingerprint: 'new-fp',
            plannedStartSec: 0,
            plannedEndSec: 5,
            syncOffsetSec: 0.5,
          },
        }),
      ],
    }

    const merged = mergeProgressiveTimelineUpdate(local, incoming, {
      localAssetKinds: new Map([
        ['img-v01', 'image'],
        ['vid-v01', 'video'],
      ]),
    })
    const clip = merged.clips.find((c) => c.id === 'c-1')!
    expect(clip.assetId).toBe('vid-v01')
    expect(clip.start).toBe(0.4)
    expect(clip.effects[0]?.id).toBe('warm')
    expect(clip.inPoint).toBeCloseTo(0.5, 2)
    expect(clip.outPoint).toBeCloseTo(5.0, 2)
  })
})

describe('aiDirector — parse e aplicação segura de planos de edição com IA', () => {
  it('interpreta JSON cercado por markdown e ignora IDs inexistentes de catálogo ou clipes travados', () => {
    const raw = [
      'Aqui está o plano:',
      '```json',
      JSON.stringify({
        summary: 'Trocar imagens e aplicar acabamento cinematográfico.',
        editorialNotes: ['Mantém cortes limpos no vocal.'],
        operations: [
          { type: 'upgrade_images_to_videos', reason: 'Troca V01 pelo vídeo real.' },
          { type: 'set_global_effect', effectId: 'cinematic', reason: 'Grade de cinema.' },
          { type: 'set_global_effect', effectId: 'efeito-inventado-inexistente', reason: 'Inválido.' },
          { type: 'set_transition', clipId: 'c-v01', transitionId: 'fade', duration: 0.4, reason: 'Fade suave.' },
          { type: 'set_transition', clipId: 'c-locked', transitionId: 'fade', duration: 0.4, reason: 'Travado.' },
          { type: 'add_opening_title', title: 'Sino da Janela', subtitle: 'Artista', start: 0.5, duration: 3.0, reason: 'Abertura.' },
        ],
      }),
      '```',
    ].join('\n')

    const plan = parseEditorAiDirectorPlan(raw)
    expect(plan).not.toBeNull()
    expect(plan!.operations).toHaveLength(6)

    const assets: EditorAsset[] = [
      makeAsset({ id: 'img-v01', name: 'V01 (Frame Real v1)', kind: 'image', origin: 'file' }),
      makeAsset({ id: 'vid-v01', name: 'V01 (Performance v1)', kind: 'video', origin: 'lipsync', duration: 10 }),
    ]
    const timeline: EditorTimeline = {
      aspect: '16:9',
      fps: 30,
      tracks: [
        { id: 't-v', kind: 'video', name: 'Cantor', muted: false, locked: false, hidden: false },
        { id: 't-a', kind: 'audio', name: 'Master', muted: false, locked: true, hidden: false },
      ],
      clips: [
        makeClip({ id: 'c-v01', trackId: 't-v', assetId: 'img-v01', start: 0, outPoint: 6 }),
        makeClip({ id: 'c-locked', trackId: 't-v', assetId: 'vid-v01', start: 6, outPoint: 12, locked: true, sourceDuration: 10 }),
      ],
      watermarks: [],
    }

    const applied = applyEditorAiDirectorPlan(timeline, assets, plan!)
    expect(applied.upgradedImagesCount).toBe(1)
    expect(applied.appliedOperationsCount).toBe(4) // upgrade + global cinematic + fade em c-v01 + opening title
    expect(applied.ignoredOperationsCount).toBe(2) // efeito inventado + clipe travado
    expect(applied.timeline.clips.find((c) => c.id === 'c-v01')!.assetId).toBe('vid-v01')
    expect(applied.timeline.clips.find((c) => c.id === 'c-v01')!.transitionOut?.id).toBe('fade')
    expect(applied.timeline.clips.find((c) => c.id === 'c-locked')!.transitionOut).toBeNull()
    expect(applied.timeline.clips.some((c) => c.role === 'effect' && c.effectId === 'cinematic')).toBe(true)
    expect(applied.timeline.clips.some((c) => c.role === 'text' && c.text?.title === 'Sino da Janela')).toBe(true)
  })

  it('plano determinístico local (sem IA) troca imagens por vídeos e aplica preset cinematográfico', () => {
    const assets: EditorAsset[] = [
      makeAsset({ id: 'img-b01', name: 'B01 (Frame Real v1)', kind: 'image', origin: 'file' }),
      makeAsset({ id: 'vid-b01', name: 'B01 (broll_video v1)', kind: 'video', origin: 'file', duration: 8 }),
    ]
    const timeline: EditorTimeline = {
      aspect: '16:9',
      fps: 30,
      tracks: [{ id: 't-b', kind: 'video', name: 'B-Roll', muted: false, locked: false, hidden: false }],
      clips: [makeClip({ id: 'c-b01', trackId: 't-b', assetId: 'img-b01', start: 0, outPoint: 5 })],
      watermarks: [],
    }

    const plan = buildLocalDeterministicAiPlan({
      projectName: 'Clipe Teste',
      timeline,
      assets,
      preset: 'auto_polish',
      instruction: '',
    })
    const applied = applyEditorAiDirectorPlan(timeline, assets, plan)
    expect(applied.upgradedImagesCount).toBe(1)
    expect(applied.timeline.clips.find((c) => c.id === 'c-b01')!.assetId).toBe('vid-b01')
    expect(applied.timeline.clips.find((c) => c.id === 'c-b01')!.fadeIn).toBe(0.3)
    expect(applied.timeline.clips.some((c) => c.role === 'effect' && c.effectId === 'cinematic')).toBe(true)
  })
})

describe('autoVideoUpgrade — sincronismo do canto ao trocar o quadro pelo take', () => {
  const assets: EditorAsset[] = [
    makeAsset({ id: 'img', name: 'V01 (Frame Real v1)', kind: 'image', origin: 'file' }),
    makeAsset({ id: 'take', name: 'V01 (Performance v1)', kind: 'video', origin: 'lipsync', duration: 8 }),
  ]
  const slot = {
    runId: 'r', sceneId: 'V01', sceneNumber: 1, sceneKind: 'vocal' as const, slotStatus: 'provisional' as const,
    mediaOrigin: 'frame_provisional' as const, sceneAssetId: null, sceneAssetVersion: null, aiBaselineFingerprint: null,
    plannedStartSec: 10, plannedEndSec: 16, syncOffsetSec: 0.5, musicalSection: null, emotionalIntensity: null,
    cameraMotion: null, qcNote: null,
  }
  const vocal = (id: string, start: number, inPoint: number, outPoint: number): EditorClip =>
    makeClip({ id, trackId: 'v', assetId: 'img', start, inPoint, outPoint, aiSlot: { ...slot } })
  const timelineWith = (clips: EditorClip[]): EditorTimeline => ({
    aspect: '16:9', fps: 30, watermarks: [], clips,
    tracks: [{ id: 'v', kind: 'video', name: 'Cantor', muted: true, locked: false, hidden: false }],
  })
  const anchorOf = (clip: EditorClip) => clip.start - clip.inPoint
  const hints = new Map([['V01', { syncOffsetSec: 0.5, expectedDurationSec: 6 }]])

  it('segunda metade de um quadro dividido continua a frase em vez de recomeçar', () => {
    const res = autoUpgradeImageClipsToVideos(timelineWith([vocal('a', 10, 0, 3), vocal('b', 13, 3, 6)]), assets, { sceneHints: hints })
    const [a, b] = res.timeline.clips
    expect(a!.inPoint).toBeCloseTo(0.5, 3)
    expect(b!.inPoint).toBeCloseTo(3.5, 3)
    expect(anchorOf(b!)).toBeCloseTo(anchorOf(a!), 3)
    expect(b!.outPoint - b!.inPoint).toBeCloseTo(3, 3)
  })

  it('entrada aparada no quadro avança o take na mesma medida e mantém a âncora do slot', () => {
    const res = autoUpgradeImageClipsToVideos(timelineWith([vocal('a', 12, 0, 4)]), assets, { sceneHints: hints })
    const clip = res.timeline.clips[0]!
    expect(clip.inPoint).toBeCloseTo(2.5, 3)
    expect(clip.aiSlot!.plannedStartSec - clip.aiSlot!.syncOffsetSec).toBeCloseTo(anchorOf(clip), 3)
  })

  it('take curto demais não é adiantado para preencher: encurta o clipe sem sair do sincronismo', () => {
    const short = [assets[0]!, makeAsset({ id: 'take', name: 'V01 (Performance v1)', kind: 'video', origin: 'lipsync', duration: 6.2 })]
    const res = autoUpgradeImageClipsToVideos(timelineWith([vocal('a', 10, 0, 6)]), short, { sceneHints: hints })
    const clip = res.timeline.clips[0]!
    expect(clip.inPoint).toBeCloseTo(0.5, 3)
    expect(clip.outPoint).toBeCloseTo(6.2, 3)
  })

  it('take que não cobre o trecho do clipe fica de fora e o quadro permanece', () => {
    const res = autoUpgradeImageClipsToVideos(timelineWith([vocal('a', 17, 0, 3)]), assets, { sceneHints: hints })
    expect(res.upgradedCount).toBe(0)
    expect(res.timeline.clips[0]!.assetId).toBe('img')
  })
})
