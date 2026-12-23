import { describe, expect, it } from 'vitest'
import { buildEditorExportPlan } from './exportPlan'
import { computeCutOutroTiming } from '../shortsCutOutro'
import {
  addTrack,
  createEmptyTimeline,
  insertAssetClip,
  insertEffectClip,
  insertMotionTextClip,
  insertTextClip,
  updateClip,
  updateTrack,
} from './timelineOps'

const assets = {
  base: { path: 'C:\\v\\base.mp4', kind: 'video' as const, hasAudio: true },
  over: { path: 'C:\\v\\logo.png', kind: 'image' as const, hasAudio: false },
  song: { path: 'C:\\a\\song.mp3', kind: 'audio' as const, hasAudio: true },
}

function sample() {
  let timeline = createEmptyTimeline('9:16')
  timeline = insertAssetClip(timeline, { id: 'base', kind: 'video', duration: 8 }).timeline
  const overlay = addTrack(timeline, 'video')
  timeline = insertAssetClip(overlay.timeline, { id: 'over', kind: 'image', duration: 0 }, {
    trackId: overlay.trackId,
    start: 2,
  }).timeline
  const song = insertAssetClip(timeline, { id: 'song', kind: 'audio', duration: 4 }, { start: 1 })
  return { timeline: song.timeline, songClipId: song.clipId }
}

describe('buildEditorExportPlan', () => {
  it('monta entradas recortadas, composição de baixo para cima e mixagem', () => {
    const { timeline } = sample()
    const plan = buildEditorExportPlan({ timeline, assets, width: 1080, height: 1920, outputPath: 'out.mp4' })

    expect(plan.duration).toBe(8)
    expect(plan.inputArgs.slice(0, 4)).toEqual(['-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=30:d=8.000'])
    expect(plan.inputArgs).toEqual(expect.arrayContaining(['-ss', '0.000', '-t', '8.000', '-i', 'C:\\v\\base.mp4']))
    expect(plan.inputArgs).toEqual(expect.arrayContaining(['-loop', '1', '-framerate', '30', '-t', '5.000']))
    expect(plan.visualClipCount).toBe(2)
    expect(plan.audioClipCount).toBe(2)

    const baseOverlay = plan.filterGraph.indexOf('[0:v][v0]overlay')
    const topOverlay = plan.filterGraph.indexOf('[o0][v1]overlay')
    expect(baseOverlay).toBeGreaterThanOrEqual(0)
    expect(topOverlay).toBeGreaterThan(baseOverlay)
    expect(plan.filterGraph).toContain("enable='between(t,2.000,7.000)'")
    expect(plan.filterGraph).toContain('adelay=1000:all=1')
    expect(plan.filterGraph).toContain('amix=inputs=3')
    expect(plan.outputArgs.slice(-1)).toEqual(['out.mp4'])
  })

  it('respeita faixa oculta, faixa muda e clipe mudo', () => {
    const { timeline, songClipId } = sample()
    const videoTop = timeline.tracks[0]
    const audioTrack = timeline.tracks.find((track) => track.kind === 'audio')!
    let next = updateTrack(timeline, videoTop.id, { hidden: true })
    next = updateTrack(next, audioTrack.id, { muted: true })
    const plan = buildEditorExportPlan({ timeline: next, assets, width: 1080, height: 1920, outputPath: 'o.mp4' })
    expect(plan.visualClipCount).toBe(1)
    expect(plan.audioClipCount).toBe(1)

    const baseClip = next.clips.find((clip) => clip.assetId === 'base')!
    const silent = updateClip(updateTrack(next, audioTrack.id, { muted: false }), baseClip.id, { muted: true })
    const silentPlan = buildEditorExportPlan({ timeline: silent, assets, width: 1080, height: 1920, outputPath: 'o.mp4' })
    expect(silentPlan.audioClipCount).toBe(1)
    expect(silent.clips.some((clip) => clip.id === songClipId)).toBe(true)
  })

  it('recusa timeline vazia', () => {
    expect(() =>
      buildEditorExportPlan({ timeline: createEmptyTimeline(), assets, width: 1080, height: 1920, outputPath: 'o.mp4' }),
    ).toThrow(/vazia/)
  })

  it('aplica fade de áudio na exportação', () => {
    const { timeline, songClipId } = sample()
    const withFade = updateClip(timeline, songClipId, { fadeIn: 0.5, fadeOut: 1 })
    const plan = buildEditorExportPlan({
      timeline: withFade,
      assets,
      width: 1080,
      height: 1920,
      outputPath: 'out.mp4',
    })
    expect(plan.filterGraph).toContain('afade=t=in:st=0:d=0.500')
    expect(plan.filterGraph).toContain('afade=t=out:st=3.000:d=1.000')
  })

  it('aplica spans de efeito com enable between após a composição', () => {
    const { timeline } = sample()
    const withEffect = insertEffectClip(timeline, 'glow', { start: 1, duration: 2, exactStart: true }).timeline
    const plan = buildEditorExportPlan({
      timeline: withEffect,
      assets,
      width: 1080,
      height: 1920,
      outputPath: 'out.mp4',
    })
    expect(plan.filterGraph).toContain("enable='between(t,1.000,3.000)'")
    expect(plan.filterGraph).toMatch(/\[o\d+].*gblur=sigma=1\.5:enable=/)
    expect(plan.filterGraph).toContain('[fx0]format=yuv420p[vout]')
  })

  it('aplica drawtext para clipes de texto na timeline', () => {
    const { timeline } = sample()
    const withText = insertTextClip(timeline, 'classic-bold', {
      start: 1,
      duration: 2,
      exactStart: true,
      title: 'OLA',
    }).timeline
    const plan = buildEditorExportPlan({
      timeline: withText,
      assets,
      width: 1080,
      height: 1920,
      outputPath: 'out.mp4',
    })
    expect(plan.filterGraph).toContain("drawtext=text='OLA'")
    expect(plan.filterGraph).toContain("enable='between(t,1.000,3.000)'")
    expect(plan.filterGraph).toMatch(/\[tx\d+]format=yuv420p\[vout]/)
    expect(plan.inputArgs.join(' ')).not.toContain('text:')
  })

  it('aplica marca d\'água no canto escolhido', () => {
    const { timeline } = sample()
    const withMark = {
      ...timeline,
      watermarks: [
        {
          id: 'wm-1',
          assetId: 'over',
          corner: 'bottom-right' as const,
          scale: 0.2,
          opacity: 0.8,
          margin: 0.04,
          animation: { inId: null, outId: null, comboId: null, inDuration: 0.6, outDuration: 0.6 },
        },
      ],
    }
    const plan = buildEditorExportPlan({
      timeline: withMark,
      assets,
      width: 1080,
      height: 1920,
      outputPath: 'out.mp4',
    })
    expect(plan.inputArgs).toEqual(
      expect.arrayContaining(['-loop', '1', '-framerate', '30', '-t', '8.000', '-i', 'C:\\v\\logo.png']),
    )
    expect(plan.filterGraph).toContain('colorchannelmixer=aa=0.800')
    expect(plan.filterGraph).toContain('main_w-overlay_w-43')
    expect(plan.filterGraph).toContain('main_h-overlay_h-43')
    expect(plan.filterGraph).toContain('[wmout0]format=yuv420p[vout]')
  })

  it('empilha duas marcas d\'água no filtro', () => {
    const { timeline } = sample()
    const withMarks = {
      ...timeline,
      watermarks: [
        {
          id: 'wm-a',
          assetId: 'over',
          corner: 'top-left' as const,
          scale: 0.15,
          opacity: 1,
          margin: 0.02,
          animation: { inId: null, outId: null, comboId: null, inDuration: 0.6, outDuration: 0.6 },
        },
        {
          id: 'wm-b',
          assetId: 'over',
          corner: 'bottom-right' as const,
          scale: 0.2,
          opacity: 0.7,
          margin: 0.03,
          animation: { inId: null, outId: null, comboId: null, inDuration: 0.6, outDuration: 0.6 },
        },
      ],
    }
    const plan = buildEditorExportPlan({
      timeline: withMarks,
      assets,
      width: 1080,
      height: 1920,
      outputPath: 'out.mp4',
    })
    expect(plan.filterGraph).toContain('[wm0]')
    expect(plan.filterGraph).toContain('[wm1]')
    expect(plan.filterGraph).toContain('[wmout1]format=yuv420p[vout]')
  })

  it('compõe camadas transparentes AtlasMotion sobre vídeo em Full HD (1920x1080) e 4K (3840x2160)', () => {
    let timeline = createEmptyTimeline('16:9')
    timeline = insertAssetClip(timeline, { id: 'base', kind: 'video', duration: 10 }).timeline
    const motion = insertMotionTextClip(timeline, 'V10G01', {
      start: 1.5,
      duration: 6,
      exactStart: true,
    })
    timeline = motion.timeline

    const fhdPlan = buildEditorExportPlan({
      timeline,
      assets,
      motionOverlays: { [motion.clipId]: { path: 'C:\\tmp\\motion-fhd.mov' } },
      width: 1920,
      height: 1080,
      outputPath: 'out-1080p.mp4',
    })
    expect(fhdPlan.inputArgs).toContain('color=c=black:s=1920x1080:r=30:d=10.000')
    expect(fhdPlan.inputArgs).toEqual(expect.arrayContaining(['-i', 'C:\\tmp\\motion-fhd.mov']))
    expect(fhdPlan.filterGraph).toContain('format=rgba,setpts=PTS-STARTPTS+1.500/TB[mt0]')
    expect(fhdPlan.filterGraph).toContain(
      "[o0][mt0]overlay=x=0:y=0:format=auto:eof_action=pass:enable='between(t,1.500,7.500)'[tx0]",
    )

    const uhdPlan = buildEditorExportPlan({
      timeline,
      assets,
      motionOverlays: { [motion.clipId]: { path: 'C:\\tmp\\motion-4k.mov' } },
      width: 3840,
      height: 2160,
      outputPath: 'out-4k.mp4',
    })
    expect(uhdPlan.inputArgs).toContain('color=c=black:s=3840x2160:r=30:d=10.000')
    expect(uhdPlan.inputArgs).toEqual(expect.arrayContaining(['-i', 'C:\\tmp\\motion-4k.mov']))
    expect(uhdPlan.filterGraph).toContain('[tx0]format=yuv420p[vout]')
  })

  it('gera plano MOV transparente ProRes 4444 (yuva444p10le) em 4K', () => {
    let timeline = createEmptyTimeline('16:9')
    const motion = insertMotionTextClip(timeline, 'G01', {
      start: 0,
      duration: 5,
      exactStart: true,
    })
    timeline = motion.timeline

    const alphaPlan = buildEditorExportPlan({
      timeline,
      assets: {},
      motionOverlays: { [motion.clipId]: { path: 'C:\\tmp\\g01-4k.mov' } },
      width: 3840,
      height: 2160,
      outputPath: 'out-4k-alpha.mov',
      videoOnly: true,
      transparentBackground: true,
    })

    expect(alphaPlan.inputArgs).toContain('color=c=black@0.0:s=3840x2160:r=30:d=5.000,format=rgba')
    expect(alphaPlan.filterGraph).toContain('[tx0]format=yuva444p10le[vout]')
    expect(alphaPlan.outputArgs).toEqual(
      expect.arrayContaining([
        '-c:v',
        'prores_ks',
        '-profile:v',
        '4',
        '-pix_fmt',
        'yuva444p10le',
        '-alpha_bits',
        '16',
        'out-4k-alpha.mov',
      ]),
    )
  })

  it('exporta fades visuais em clipes de vídeo, transições flash-fade e animações in-flash-white/combo-shake no FFmpeg', () => {
    let timeline = createEmptyTimeline('16:9')
    const base = insertAssetClip(timeline, { id: 'base', kind: 'video', duration: 8 })
    timeline = updateClip(base.timeline, base.clipId, {
      fadeIn: 0.8,
      fadeOut: 1.2,
    })

    const fadePlan = buildEditorExportPlan({
      timeline,
      assets,
      width: 1920,
      height: 1080,
      outputPath: 'out-fades.mp4',
    })
    expect(fadePlan.filterGraph).toContain('fade=t=in:st=0:d=0.800:alpha=1')
    expect(fadePlan.filterGraph).toContain('fade=t=out:st=6.800:d=1.200:alpha=1')

    const dynamicTimeline = updateClip(base.timeline, base.clipId, {
      animation: {
        inId: 'in-flash-white',
        outId: null,
        comboId: 'combo-shake',
        inDuration: 0.5,
        outDuration: 0.5,
      },
      transitionOut: { id: 'flash-fade', duration: 0.45 },
    })

    const dynamicPlan = buildEditorExportPlan({
      timeline: dynamicTimeline,
      assets,
      width: 1920,
      height: 1080,
      outputPath: 'out-dynamic.mp4',
    })
    expect(dynamicPlan.filterGraph).toContain("eq=brightness=0.34:contrast=1.12:enable='between(t,0,0.350)'")
    expect(dynamicPlan.filterGraph).toContain('crop=iw*0.96:ih*0.96')
    expect(dynamicPlan.filterGraph).toContain("eq=brightness=0.35:contrast=1.1:enable='between(t,7.550,8.000)'")
  })

  it('isola spans com crop/scale (zoom-blur, camera-shake, pixelate) via split+overlay sem enable inválido e aceita invert/apóstrofo', () => {
    const { timeline } = sample()
    let next = insertEffectClip(timeline, 'zoom-blur', { start: 1, duration: 0.6, exactStart: true }).timeline
    next = insertEffectClip(next, 'camera-shake', { start: 2, duration: 0.5, exactStart: true }).timeline
    next = insertEffectClip(next, 'invert', { start: 3, duration: 0.5, exactStart: true }).timeline
    next = insertTextClip(next, 'classic-bold', {
      start: 1,
      duration: 2,
      exactStart: true,
      title: "D'água",
    }).timeline

    const plan = buildEditorExportPlan({
      timeline: next,
      assets,
      width: 1920,
      height: 1080,
      outputPath: 'out-fx.mp4',
    })

    expect(plan.filterGraph).not.toContain('zoompan')
    expect(plan.filterGraph).not.toContain('iwxih')
    expect(plan.filterGraph).not.toMatch(/crop=[^;,]*:enable=/)
    expect(plan.filterGraph).not.toMatch(/scale=[^;,]*:enable=/)
    expect(plan.filterGraph).toContain('[fxo0][fxs0]')
    expect(plan.filterGraph).toContain(
      "[fxo0][fxp0]overlay=x=0:y=0:format=auto:eof_action=pass:enable='between(t,1.000,1.600)'[fx0]",
    )
    expect(plan.filterGraph).toContain("negate=enable='between(t,3.000,3.500)'")
    expect(plan.filterGraph).toContain("drawtext=text='D'\\\\\\''água'")
  })

  it('BUG-P13-03: injeta tpad=stop_mode=clone antes de setpts para evitar flash preto de 1 frame por EOF precoce em cortes não alinhados ao fps', () => {
    let timeline = createEmptyTimeline('16:9')
    timeline = { ...timeline, fps: 24 }
    const c1 = insertAssetClip(timeline, { id: 'base', kind: 'video', duration: 6.76 })
    const plan = buildEditorExportPlan({
      timeline: c1.timeline,
      assets,
      width: 1280,
      height: 720,
      outputPath: 'out-no-1frame-black.mp4',
      videoOnly: true,
    })
    expect(plan.filterGraph).toContain('tpad=stop_mode=clone:stop_duration=0.12')
    expect(plan.filterGraph.indexOf('tpad=stop_mode=clone:stop_duration=0.12')).toBeLessThan(
      plan.filterGraph.indexOf('setpts=PTS-STARTPTS'),
    )
  })

  it('aplica fade final de imagem, fade de áudio e overlay do cartão único quando endingOutro é fornecido', () => {
    const { timeline } = sample()
    const timing = computeCutOutroTiming(8)!
    const plan = buildEditorExportPlan({
      timeline,
      assets,
      width: 1080,
      height: 1920,
      outputPath: 'short.mp4',
      endingOutro: {
        timing,
        overlayImagePath: 'C:\\tmp\\outro.png',
      },
    })

    expect(plan.inputArgs).toContain('C:\\tmp\\outro.png')
    expect(plan.filterGraph).toContain(
      `fade=t=out:st=${timing.videoFadeStartSec.toFixed(3)}:d=${timing.videoFadeDurationSec.toFixed(3)}:color=black[voutro_fade]`,
    )
    expect(plan.filterGraph).toContain('[voutro_fade][voutro_card]overlay=')
    expect(plan.filterGraph).toContain('[voutro_done]format=yuv420p[vout]')
    expect(plan.filterGraph).toContain(
      `afade=t=out:st=${timing.audioFadeStartSec.toFixed(3)}:d=${timing.audioFadeDurationSec.toFixed(3)}:curve=hsin[aout]`,
    )

    const alphaPlan = buildEditorExportPlan({
      timeline,
      assets,
      width: 1080,
      height: 1920,
      outputPath: 'alpha.mov',
      transparentBackground: true,
      endingOutro: {
        timing,
        overlayImagePath: 'C:\\tmp\\outro.png',
      },
    })
    expect(alphaPlan.filterGraph).not.toContain('[voutro_fade]')
  })
})
