import { describe, expect, it } from 'vitest'
import type { EditorHyperFramesSlotContract } from '../../../shared/editor/progressiveEdit'
import {
  buildHyperFramesOverlayFfmpegArgs,
  buildHyperFramesRenderCliArgs,
  evaluateCaptionStateAtTime,
  extractDeterministicAudioFeaturesFromPcm,
  mapHyperFramesSlotToTemplateInvocation,
  parseSrtForHyperFrames,
  parseSrtTimestampSec,
} from './hyperframesPoc'

const SAMPLE_SRT = `1
00:00:19,559 --> 00:00:22,640
Foi Teu sangue que nos trouxe
perto

2
00:00:22,980 --> 00:00:27,300
Foi Tua cruz que nos fez irmãos

3
00:00:27,300 --> 00:00:31,140
O muro que erguemos entre nós
`

describe('HyperFrames Motion Engine PoC contract & deterministic helpers', () => {
  it('parses real SRT timestamps, shifts by chorus offset and aligns word highlights deterministically', () => {
    expect(parseSrtTimestampSec('00:00:19,559')).toBeCloseTo(19.559, 3)

    const cues = parseSrtForHyperFrames(SAMPLE_SRT, { offsetSec: 19.0, windowDurationSec: 12.5 })
    expect(cues).toHaveLength(3)
    expect(cues[0].text).toBe('Foi Teu sangue que nos trouxe perto')
    expect(cues[0].startSec).toBeCloseTo(0.559, 3)
    expect(cues[0].endSec).toBeCloseTo(3.64, 3)
    expect(cues[0].words).toHaveLength(7)
    expect(cues[0].words[0].startSec).toBeCloseTo(0.559, 3)
    expect(cues[0].words[6].endSec).toBeCloseTo(3.64, 3)

    const beforeCue = evaluateCaptionStateAtTime(cues, 0.2)
    expect(beforeCue.activeCueIndex).toBeNull()
    expect(beforeCue.nextCueText).toBe('Foi Teu sangue que nos trouxe perto')

    const midCue1 = evaluateCaptionStateAtTime(cues, 2.1)
    expect(midCue1.activeCueIndex).toBe(0)
    expect(midCue1.activeWordIndex).not.toBeNull()
    expect(midCue1.cueProgress).toBeGreaterThan(0.45)
    expect(midCue1.cueProgress).toBeLessThan(0.55)
    expect(midCue1.nextCueText).toBe('Foi Tua cruz que nos fez irmãos')
  })

  it('extracts deterministic audio FFT/RMS features — silence yields zero and real tones separate bass vs vocal bands', () => {
    const sampleRate = 48000
    const durationSec = 1.0
    const sampleCount = sampleRate * durationSec

    // 1. Digital silence must produce exact 0 energy (zero fake/random movement)
    const silence = new Float32Array(sampleCount)
    const silentFeatures = extractDeterministicAudioFeaturesFromPcm(silence, sampleRate, {
      fps: 30,
      durationSec,
      bandCount: 16,
    })
    expect(silentFeatures.frameCount).toBe(30)
    expect(silentFeatures.stats.isSilent).toBe(true)
    expect(silentFeatures.stats.maxFrameRms).toBe(0)
    expect(silentFeatures.frames.every((f) => f.rms === 0 && f.bands.every((b) => b === 0))).toBe(true)

    // 2. First half = 85 Hz bass sine, second half = 1800 Hz vocal-band sine
    const signal = new Float32Array(sampleCount)
    for (let i = 0; i < sampleCount; i++) {
      const t = i / sampleRate
      const freq = t < 0.5 ? 85 : 1800
      signal[i] = 0.6 * Math.sin(2 * Math.PI * freq * t)
    }
    const run1 = extractDeterministicAudioFeaturesFromPcm(signal, sampleRate, { fps: 30, durationSec, bandCount: 16 })
    const run2 = extractDeterministicAudioFeaturesFromPcm(signal, sampleRate, { fps: 30, durationSec, bandCount: 16 })

    // Strict bit-for-bit determinism across runs
    expect(run1).toEqual(run2)
    expect(run1.stats.isSilent).toBe(false)

    // Bass frame (~0.25s, frame 7) dominates subBass over vocalMid
    const bassFrame = run1.frames[7]
    expect(bassFrame.subBass).toBeGreaterThan(bassFrame.vocalMid)

    // Vocal frame (~0.80s, frame 24) dominates vocalMid over subBass
    const vocalFrame = run1.frames[24]
    expect(vocalFrame.vocalMid).toBeGreaterThan(vocalFrame.subBass)
  })

  it('maps Atlas EditorHyperFramesSlotContract slots cleanly into parameterized template invocations', () => {
    const baseSlot: Omit<EditorHyperFramesSlotContract, 'slotId' | 'kind'> = {
      status: 'planned_contract',
      startSec: 2.0,
      endSec: 8.0,
      trackId: 'text-1',
      title: 'O Muro Caiu',
      subtitle: 'Voz principal · O Muro Caiu',
      artistName: 'Projeto Elias & Banda',
      styleProfile: 'atlas-noir',
      nativeFallbackClipId: 'clip-fallback-1',
      compositionSpecVersion: '1.0',
    }

    const titleInv = mapHyperFramesSlotToTemplateInvocation({
      ...baseSlot,
      slotId: 'hf-title',
      kind: 'cinematic_title',
    })
    expect(titleInv.templateId).toBe('atlas-cinematic-title')
    expect(titleInv.requiresAlpha).toBe(true)
    expect(titleInv.recommendedFormat).toBe('webm')
    expect(titleInv.durationSec).toBe(6)
    expect(titleInv.variables.songTitle).toBe('O Muro Caiu')
    expect(titleInv.variables.bgMode).toBe('transparent')

    const lowerInv = mapHyperFramesSlotToTemplateInvocation({
      ...baseSlot,
      slotId: 'hf-lt',
      kind: 'lower_third',
    })
    expect(lowerInv.templateId).toBe('atlas-lower-third')
    expect(lowerInv.variables.artistName).toBe('Projeto Elias & Banda')

    const capInv = mapHyperFramesSlotToTemplateInvocation({
      ...baseSlot,
      slotId: 'hf-cap',
      kind: 'animated_captions',
    })
    expect(capInv.templateId).toBe('atlas-animated-captions')
    expect(capInv.requiresAlpha).toBe(true)

    const vizInv = mapHyperFramesSlotToTemplateInvocation({
      ...baseSlot,
      slotId: 'hf-viz',
      kind: 'motion_graphics',
    })
    expect(vizInv.templateId).toBe('atlas-audio-visualizer')
    expect(vizInv.recommendedFormat).toBe('mp4')

    const outroInv = mapHyperFramesSlotToTemplateInvocation({
      ...baseSlot,
      slotId: 'hf-outro',
      kind: 'custom_outro',
    })
    expect(outroInv.templateId).toBe('atlas-end-credits')
    expect(outroInv.variables.tagline).toBe('Toda música merece um filme.')
  })

  it('inserts -c:v libvpx-vp9 before WebM alpha input for FFmpeg compatibility and preserves native ProRes 4444 decode', () => {
    const webmArgs = buildHyperFramesOverlayFfmpegArgs({
      baseVideoPath: 'C:/base.mp4',
      overlayPath: 'C:/lower-third.webm',
      overlayFormat: 'webm-vp9-alpha',
      outputPath: 'C:/out.mp4',
      startSec: 1.0,
      endSec: 7.0,
      fps: 30,
    })
    const vp9Idx = webmArgs.indexOf('libvpx-vp9')
    const ovIdx = webmArgs.indexOf('C:/lower-third.webm')
    expect(vp9Idx).toBeGreaterThan(-1)
    expect(vp9Idx).toBeLessThan(ovIdx)
    expect(webmArgs.join(' ')).toContain("enable='between(t,1.000,7.000)'")

    const movArgs = buildHyperFramesOverlayFfmpegArgs({
      baseVideoPath: 'C:/base.mp4',
      overlayPath: 'C:/lower-third.mov',
      overlayFormat: 'mov-prores4444',
      outputPath: 'C:/out.mp4',
      startSec: 1.0,
      endSec: 7.0,
      fps: 30,
    })
    expect(movArgs).not.toContain('libvpx-vp9')
    expect(movArgs).toContain('C:/lower-third.mov')
  })

  it('builds safe HyperFrames CLI render args for low-memory and ProRes 4444 profiles', () => {
    const lowMemArgs = buildHyperFramesRenderCliArgs({
      compositionDir: 'C:/demos/title',
      outputPath: 'C:/renders/title.webm',
      format: 'webm',
      fps: 30,
      quality: 'looks',
      lowMemoryMode: true,
      variablesFilePath: 'C:/vars.json',
    })
    expect(lowMemArgs).toContain('--low-memory-mode')
    expect(lowMemArgs).not.toContain('--workers')
    expect(lowMemArgs).toContain('--strict-variables')
    expect(lowMemArgs).toContain('--variables-file')

    const movArgs = buildHyperFramesRenderCliArgs({
      compositionDir: 'C:/demos/lt',
      outputPath: 'C:/renders/lt.mov',
      format: 'mov',
      workers: 2,
    })
    expect(movArgs).toContain('--prores-profile')
    expect(movArgs).toContain('4444')
    expect(movArgs).not.toContain('--quality')
  })
})
