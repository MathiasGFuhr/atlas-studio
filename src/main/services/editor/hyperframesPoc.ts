import type {
  EditorHyperFramesSlotContract,
  EditorHyperFramesSlotKind,
} from '../../../shared/editor/progressiveEdit'

export interface HyperFramesSrtWordTiming {
  word: string
  startSec: number
  endSec: number
}

export interface HyperFramesSrtCue {
  index: number
  originalStartSec: number
  originalEndSec: number
  startSec: number
  endSec: number
  text: string
  words: HyperFramesSrtWordTiming[]
}

export interface HyperFramesCaptionFrameState {
  activeCueIndex: number | null
  activeWordIndex: number | null
  cueProgress: number
  nextCueText: string | null
}

export interface HyperFramesAudioFeatureFrame {
  t: number
  rms: number
  dbFs: number
  subBass: number
  vocalMid: number
  onset: number
  bands: number[]
  peakHold: number[]
}

export interface HyperFramesAudioFeatures {
  sampleRate: number
  fps: number
  durationSec: number
  frameCount: number
  bandCount: number
  bandFrequenciesHz: Array<{ lo: number; hi: number }>
  stats: {
    peakRmsDb: number
    minFrameRms: number
    maxFrameRms: number
    isSilent: boolean
  }
  frames: HyperFramesAudioFeatureFrame[]
}

export type HyperFramesOutputFormat = 'mp4' | 'webm' | 'mov' | 'png-sequence'

export type HyperFramesTemplateId =
  | 'atlas-cinematic-title'
  | 'atlas-lower-third'
  | 'atlas-animated-captions'
  | 'atlas-audio-visualizer'
  | 'atlas-end-credits'

export interface HyperFramesTemplateInvocation {
  templateId: HyperFramesTemplateId
  slotId: string
  kind: EditorHyperFramesSlotKind
  durationSec: number
  fps: number
  recommendedFormat: HyperFramesOutputFormat
  requiresAlpha: boolean
  variables: Record<string, string | number | boolean>
}

export interface HyperFramesOverlayFfmpegInput {
  baseVideoPath: string
  overlayPath: string
  overlayFormat: 'webm-vp9-alpha' | 'mov-prores4444' | 'mov-qtrle'
  outputPath: string
  startSec: number
  endSec: number
  fps: number
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** Converte timestamp SRT (`HH:MM:SS,mmm` ou `.mmm`) em segundos. */
export function parseSrtTimestampSec(raw: string): number {
  const match = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/.exec(raw.trim())
  if (!match) {
    throw new Error(`Timestamp SRT inválido: ${raw}`)
  }
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000
}

/** Distribui janelas determinísticas por palavra dentro de um cue SRT ponderadas por comprimento. */
export function distributeWordTimingsInCue(
  text: string,
  startSec: number,
  endSec: number,
): HyperFramesSrtWordTiming[] {
  const words = text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return []
  const span = Math.max(0.05, endSec - startSec)
  const weights = words.map((word) => Math.max(2, word.length))
  const totalWeight = weights.reduce((acc, w) => acc + w, 0)
  let cursor = startSec
  return words.map((word, idx) => {
    const duration = (weights[idx] / totalWeight) * span
    const start = round3(cursor)
    const end = idx === words.length - 1 ? round3(endSec) : round3(cursor + duration)
    cursor += duration
    return { word, startSec: start, endSec: end }
  })
}

/** Faz parsing de SRT real com recorte opcional por janela temporal (`offsetSec` + `windowDurationSec`). */
export function parseSrtForHyperFrames(
  srtContent: string,
  options?: { offsetSec?: number; windowDurationSec?: number },
): HyperFramesSrtCue[] {
  const offsetSec = Math.max(0, options?.offsetSec ?? 0)
  const windowDurationSec = options?.windowDurationSec
  const blocks = srtContent.replace(/\r\n/g, '\n').trim().split(/\n\s*\n/)
  const cues: HyperFramesSrtCue[] = []

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    if (lines.length < 3) continue
    const index = Number(lines[0])
    if (!Number.isFinite(index)) continue
    const timeMatch = /^([^\s]+)\s*-->\s*([^\s]+)$/.exec(lines[1])
    if (!timeMatch) continue
    const originalStartSec = parseSrtTimestampSec(timeMatch[1])
    const originalEndSec = parseSrtTimestampSec(timeMatch[2])
    if (!(originalEndSec > originalStartSec)) continue

    if (windowDurationSec != null) {
      if (originalEndSec <= offsetSec || originalStartSec >= offsetSec + windowDurationSec) {
        continue
      }
    }

    const startSec = round3(Math.max(0, originalStartSec - offsetSec))
    const endSec = round3(
      windowDurationSec != null
        ? Math.min(windowDurationSec, originalEndSec - offsetSec)
        : Math.max(startSec, originalEndSec - offsetSec),
    )
    if (!(endSec > startSec)) continue

    const text = lines.slice(2).join(' ').replace(/\s+/g, ' ').trim()
    if (!text) continue
    cues.push({
      index,
      originalStartSec: round3(originalStartSec),
      originalEndSec: round3(originalEndSec),
      startSec,
      endSec,
      text,
      words: distributeWordTimingsInCue(text, startSec, endSec),
    })
  }
  return cues
}

/** Avalia exatamente qual cue e palavra estão ativos no instante `timeSec`. */
export function evaluateCaptionStateAtTime(
  cues: readonly HyperFramesSrtCue[],
  timeSec: number,
): HyperFramesCaptionFrameState {
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i]
    if (timeSec >= cue.startSec && timeSec <= cue.endSec) {
      let activeWordIndex: number | null = null
      for (let w = 0; w < cue.words.length; w++) {
        const word = cue.words[w]
        if (timeSec >= word.startSec && timeSec <= word.endSec) {
          activeWordIndex = w
          break
        }
      }
      const span = Math.max(0.001, cue.endSec - cue.startSec)
      return {
        activeCueIndex: i,
        activeWordIndex,
        cueProgress: round3(Math.max(0, Math.min(1, (timeSec - cue.startSec) / span))),
        nextCueText: cues[i + 1]?.text ?? null,
      }
    }
  }
  const upcoming = cues.find((cue) => cue.startSec > timeSec)
  return {
    activeCueIndex: null,
    activeWordIndex: null,
    cueProgress: 0,
    nextCueText: upcoming?.text ?? null,
  }
}

/** FFT radix-2 Cooley-Tukey determinística sobre janela real de tamanho potência de 2. */
function computeFftMagnitudes(windowedSamples: Float64Array): Float64Array {
  const n = windowedSamples.length
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  for (let i = 0; i < n; i++) re[i] = windowedSamples[i]

  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tmp = re[i]
      re[i] = re[j]
      re[j] = tmp
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wLenRe = Math.cos(ang)
    const wLenIm = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let wRe = 1
      let wIm = 0
      const half = len >> 1
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j]
        const uIm = im[i + j]
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe
        re[i + j] = uRe + vRe
        im[i + j] = uIm + vIm
        re[i + j + half] = uRe - vRe
        im[i + j + half] = uIm - vIm
        const nextWRe = wRe * wLenRe - wIm * wLenIm
        wIm = wRe * wLenIm + wIm * wLenRe
        wRe = nextWRe
      }
    }
  }

  const halfN = n >> 1
  const mags = new Float64Array(halfN)
  for (let k = 0; k < halfN; k++) {
    mags[k] = Math.hypot(re[k], im[k]) / (n * 0.5)
  }
  return mags
}

/**
 * Extrai envelope espectral FFT + RMS 100% determinístico a partir de amostras PCM mono reais (-1..1).
 * Zero aleatoriedade: silêncio digital produz zeros exatos em todas as bandas e RMS.
 */
export function extractDeterministicAudioFeaturesFromPcm(
  monoSamples: Float32Array | readonly number[],
  sampleRate: number,
  options?: { fps?: number; durationSec?: number; bandCount?: number; fftSize?: number },
): HyperFramesAudioFeatures {
  const fps = Math.max(1, Math.round(options?.fps ?? 30))
  const bandCount = Math.max(4, Math.min(64, Math.round(options?.bandCount ?? 32)))
  const fftSize = options?.fftSize ?? 2048
  if ((fftSize & (fftSize - 1)) !== 0) {
    throw new Error(`fftSize deve ser potência de 2 (recebido: ${fftSize})`)
  }

  const totalSamples = monoSamples.length
  const inferredDuration = totalSamples / Math.max(1, sampleRate)
  const durationSec = round3(Math.max(1 / fps, options?.durationSec ?? inferredDuration))
  const frameCount = Math.max(1, Math.round(durationSec * fps))

  const hann = new Float64Array(fftSize)
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)))
  }

  const fMin = 45
  const fMax = Math.min(11000, sampleRate * 0.45)
  const binHz = sampleRate / fftSize
  const bandBins: Array<{ loBin: number; hiBin: number; lo: number; hi: number }> = []
  for (let b = 0; b < bandCount; b++) {
    const loHz = fMin * Math.pow(fMax / fMin, b / bandCount)
    const hiHz = fMin * Math.pow(fMax / fMin, (b + 1) / bandCount)
    const loBin = Math.max(1, Math.floor(loHz / binHz))
    const hiBin = Math.min((fftSize >> 1) - 1, Math.max(loBin, Math.ceil(hiHz / binHz)))
    bandBins.push({ loBin, hiBin, lo: Math.round(loHz), hi: Math.round(hiHz) })
  }

  const rawFrames: Array<{ f: number; rms: number; dbFs: number; bands: number[] }> = []
  let maxBand = 0
  let maxRms = 0
  const win = new Float64Array(fftSize)

  for (let f = 0; f < frameCount; f++) {
    const centerSample = Math.floor(((f + 0.5) / fps) * sampleRate)
    const startSample = centerSample - (fftSize >> 1)
    let sumSq = 0
    for (let i = 0; i < fftSize; i++) {
      const idx = startSample + i
      const sample = idx >= 0 && idx < totalSamples ? Number(monoSamples[idx]) || 0 : 0
      sumSq += sample * sample
      win[i] = sample * hann[i]
    }
    const rms = Math.sqrt(sumSq / fftSize)
    if (rms > maxRms) maxRms = rms

    const mags = computeFftMagnitudes(win)
    const bands = new Array<number>(bandCount)
    for (let b = 0; b < bandCount; b++) {
      const { loBin, hiBin } = bandBins[b]
      let acc = 0
      let count = 0
      for (let k = loBin; k <= hiBin; k++) {
        acc += mags[k]
        count++
      }
      const val = acc / Math.max(1, count)
      bands[b] = val
      if (val > maxBand) maxBand = val
    }

    const dbFs = rms > 1e-6 ? Math.round(20 * Math.log10(rms) * 10) / 10 : -96
    rawFrames.push({ f, rms, dbFs, bands })
  }

  const isSilent = maxRms < 1e-6 || maxBand < 1e-9
  const prevBands = new Array<number>(bandCount).fill(0)
  const runningPeak = new Array<number>(bandCount).fill(0)
  let prevRms = 0
  let prevBass = 0

  const frames: HyperFramesAudioFeatureFrame[] = rawFrames.map((rf) => {
    if (isSilent) {
      return {
        t: round3(rf.f / fps),
        rms: 0,
        dbFs: -96,
        subBass: 0,
        vocalMid: 0,
        onset: 0,
        bands: new Array<number>(bandCount).fill(0),
        peakHold: new Array<number>(bandCount).fill(0),
      }
    }

    const normRms = Math.min(1, rf.rms / maxRms)
    const smoothRms = normRms > prevRms ? prevRms * 0.25 + normRms * 0.75 : prevRms * 0.65 + normRms * 0.35
    prevRms = smoothRms

    const bands = rf.bands.map((val, i) => {
      const compressed = Math.log1p((val / maxBand) * 9) / Math.log(10)
      const prev = prevBands[i]
      const smoothed = compressed > prev ? prev * 0.2 + compressed * 0.8 : prev * 0.62 + compressed * 0.38
      prevBands[i] = smoothed
      const clamped = round3(Math.min(1, Math.max(0, smoothed)))
      runningPeak[i] = round3(Math.max(clamped, runningPeak[i] - 0.014))
      return clamped
    })

    const lowSliceEnd = Math.max(1, Math.round(bandCount * 0.16))
    const midStart = Math.min(bandCount - 1, Math.round(bandCount * 0.3))
    const midEnd = Math.min(bandCount, Math.max(midStart + 1, Math.round(bandCount * 0.7)))
    const subBass = round3(bands.slice(0, lowSliceEnd).reduce((a, b) => a + b, 0) / lowSliceEnd)
    const vocalMid = round3(bands.slice(midStart, midEnd).reduce((a, b) => a + b, 0) / (midEnd - midStart))
    const onset = round3(Math.max(0, subBass - prevBass))
    prevBass = subBass

    return {
      t: round3(rf.f / fps),
      rms: round3(smoothRms),
      dbFs: rf.dbFs,
      subBass,
      vocalMid,
      onset,
      bands,
      peakHold: [...runningPeak],
    }
  })

  return {
    sampleRate,
    fps,
    durationSec,
    frameCount,
    bandCount,
    bandFrequenciesHz: bandBins.map((b) => ({ lo: b.lo, hi: b.hi })),
    stats: {
      peakRmsDb: isSilent ? -96 : Math.round(20 * Math.log10(maxRms) * 10) / 10,
      minFrameRms: Math.min(...frames.map((frame) => frame.rms)),
      maxFrameRms: Math.max(...frames.map((frame) => frame.rms)),
      isSilent,
    },
    frames,
  }
}

/** Mapeia um contrato declarativo `EditorHyperFramesSlotContract` para invocação parametrizada de template. */
export function mapHyperFramesSlotToTemplateInvocation(
  slot: EditorHyperFramesSlotContract,
  options?: { fps?: number; accentColor?: string; secondaryColor?: string },
): HyperFramesTemplateInvocation {
  const fps = Math.max(1, Math.round(options?.fps ?? 30))
  const durationSec = round3(Math.max(0.5, slot.endSec - slot.startSec))
  const accentColor = options?.accentColor ?? '#D8B46E'
  const secondaryColor = options?.secondaryColor ?? '#35BF9B'

  switch (slot.kind) {
    case 'cinematic_title':
    case 'bumper_vignette':
      return {
        templateId: 'atlas-cinematic-title',
        slotId: slot.slotId,
        kind: slot.kind,
        durationSec,
        fps,
        recommendedFormat: 'webm',
        requiresAlpha: true,
        variables: {
          songTitle: slot.title || 'Sem título',
          artistName: slot.artistName || slot.subtitle || '',
          kicker: 'VIDEOCLIPE OFICIAL',
          edition: slot.styleProfile && !/atlas/i.test(slot.styleProfile) ? slot.styleProfile : 'CINEMA',
          accentColor,
          bgMode: 'transparent',
        },
      }
    case 'lower_third':
    case 'artist_identification':
      return {
        templateId: 'atlas-lower-third',
        slotId: slot.slotId,
        kind: slot.kind,
        durationSec,
        fps,
        recommendedFormat: 'webm',
        requiresAlpha: true,
        variables: {
          artistName: slot.artistName || slot.title || 'Artista',
          roleLabel: (slot.subtitle || slot.title || 'EM CENA').toUpperCase(),
          badgeText: 'EM CENA',
          accentColor,
        },
      }
    case 'animated_captions':
      return {
        templateId: 'atlas-animated-captions',
        slotId: slot.slotId,
        kind: slot.kind,
        durationSec,
        fps,
        recommendedFormat: 'webm',
        requiresAlpha: true,
        variables: {
          trackTitle: slot.title || 'Música',
          artistName: slot.artistName || '',
          accentColor,
          bgMode: 'transparent',
        },
      }
    case 'motion_graphics':
      return {
        templateId: 'atlas-audio-visualizer',
        slotId: slot.slotId,
        kind: slot.kind,
        durationSec,
        fps,
        recommendedFormat: 'mp4',
        requiresAlpha: false,
        variables: {
          songTitle: slot.title || 'Música',
          artistName: slot.artistName || '',
          accentColor,
          secondaryColor,
        },
      }
    case 'custom_outro':
      return {
        templateId: 'atlas-end-credits',
        slotId: slot.slotId,
        kind: slot.kind,
        durationSec,
        fps,
        recommendedFormat: 'mp4',
        requiresAlpha: false,
        variables: {
          songTitle: slot.title || 'Sem título',
          artistName: slot.artistName || '',
          tagline: 'Toda música merece um filme.',
          accentColor,
        },
      }
  }
}

/**
 * Monta os argumentos FFmpeg para compor um overlay transparente do HyperFrames sobre um vídeo base.
 * Regra crítica validada no FFmpeg 6.1.1 (ffmpeg-static): WebM VP9 com alpha (`yuva420p`) EXIGE
 * `-c:v libvpx-vp9` ANTES do `-i` para preservar transparência; ProRes 4444 e qtrle decodificam alpha nativamente.
 */
export function buildHyperFramesOverlayFfmpegArgs(input: HyperFramesOverlayFfmpegInput): string[] {
  const start = Math.max(0, input.startSec).toFixed(3)
  const end = Math.max(input.startSec, input.endSec).toFixed(3)
  const fps = Math.max(1, Math.round(input.fps))

  const overlayInputArgs =
    input.overlayFormat === 'webm-vp9-alpha'
      ? ['-c:v', 'libvpx-vp9', '-i', input.overlayPath]
      : ['-i', input.overlayPath]

  return [
    '-hide_banner',
    '-y',
    '-i',
    input.baseVideoPath,
    ...overlayInputArgs,
    '-filter_complex',
    `[1:v]fps=${fps},format=rgba,setpts=PTS-STARTPTS+${start}/TB[hf_ov];[0:v][hf_ov]overlay=x=0:y=0:format=auto:eof_action=pass:enable='between(t,${start},${end})'[vout]`,
    '-map',
    '[vout]',
    '-map',
    '0:a?',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    input.outputPath,
  ]
}

/** Gera argumentos padronizados da CLI do HyperFrames com suporte a modo de baixa memória para PCs modestos. */
export function buildHyperFramesRenderCliArgs(spec: {
  compositionDir: string
  outputPath: string
  format: HyperFramesOutputFormat
  fps?: number
  quality?: 'draft' | 'looks' | 'delivery'
  lowMemoryMode?: boolean
  workers?: number
  variablesFilePath?: string
  strictVariables?: boolean
}): string[] {
  const args = ['render', spec.compositionDir, '-o', spec.outputPath, '--format', spec.format, '--strict']
  if (spec.fps) args.push('--fps', String(Math.max(1, Math.round(spec.fps))))
  if (spec.format === 'mov') {
    args.push('--prores-profile', '4444')
  } else if (spec.quality && spec.format !== 'png-sequence') {
    args.push('--quality', spec.quality)
  }
  if (spec.lowMemoryMode) {
    args.push('--low-memory-mode')
  } else if (spec.workers && spec.workers >= 1) {
    args.push('--workers', String(Math.min(4, Math.round(spec.workers))))
  }
  if (spec.variablesFilePath) {
    args.push('--variables-file', spec.variablesFilePath)
    if (spec.strictVariables !== false) args.push('--strict-variables')
  }
  return args
}
