import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { PreviewCaption } from '../../../shared/atlasPreview/contracts'
import { getUserDataPath } from '../../paths'
import { resolveFfmpegPath, runFfmpegResult } from '../audio/ffmpeg'

const AUDIO_INTEL_VERSION = 1
const ANALYSIS_SR = 16_000
const FFT_SIZE = 1024
const HOP_SIZE = 512

export interface AudioSecondMetrics {
  sec: number
  energyDb: number
  energy0to100: number
  bass: number
  lowMid: number
  mid: number
  highMid: number
  air: number
  centroidHz: number
  tonality: number
  percussiveness: number
  melodicStringScore: number
  vocalActive: boolean
}

export interface AudioInstrumentalBreak {
  start: number
  end: number
  durationSec: number
  avgEnergy: number
  peakMelodicScore: number
  avgTonality: number
  avgPercussiveness: number
  character: string
}

export interface AudioMelodicHighlight {
  start: number
  end: number
  peakScore: number
  avgHighMid: number
  avgTonality: number
  vocalActive: boolean
  summary: string
}

export interface AudioTimelineBlock {
  start: number
  end: number
  vocalActive: boolean
  energyLevel: 'silêncio' | 'suave' | 'médio' | 'intenso' | 'clímax'
  avgEnergy: number
  melodicStringScore: number
  percussiveness: number
  dominantBand: string
  hint: string
}

export interface PreviewAudioIntelligence {
  schemaVersion: number
  sourcePath: string
  analyzedPath: string
  usedAccompanimentStem: boolean
  vocalStemPath: string | null
  accompanimentStemPath: string | null
  fileFingerprint: string
  durationSec: number
  analyzedAt: string
  instrumentalBreaks: AudioInstrumentalBreak[]
  melodicStringHighlights: AudioMelodicHighlight[]
  blocks: AudioTimelineBlock[]
  seconds: AudioSecondMetrics[]
}

function round2(v: number): number {
  return Math.round(v * 100) / 100
}

function formatClock(sec: number): string {
  const s = Math.max(0, sec)
  const mins = Math.floor(s / 60)
  const rem = (s % 60).toFixed(1).padStart(4, '0')
  return `${String(mins).padStart(2, '0')}:${rem}`
}

/** Radix-2 iterative Cooley-Tukey FFT in-place for power-of-two N. */
function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length
  let j = 0
  for (let i = 1; i < n; i += 1) {
    let bit = n >> 1
    while (j & bit) {
      j ^= bit
      bit >>= 1
    }
    j ^= bit
    if (i < j) {
      const tr = re[i]!
      re[i] = re[j]!
      re[j] = tr
      const ti = im[i]!
      im[i] = im[j]!
      im[j] = ti
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const angle = (-2 * Math.PI) / len
    const wLenRe = Math.cos(angle)
    const wLenIm = Math.sin(angle)
    for (let i = 0; i < n; i += len) {
      let wRe = 1
      let wIm = 0
      for (let k = 0; k < half; k += 1) {
        const uRe = re[i + k]!
        const uIm = im[i + k]!
        const vRe = re[i + k + half]! * wRe - im[i + k + half]! * wIm
        const vIm = re[i + k + half]! * wIm + im[i + k + half]! * wRe
        re[i + k] = uRe + vRe
        im[i + k] = uIm + vIm
        re[i + k + half] = uRe - vRe
        im[i + k + half] = uIm - vIm
        const nextWRe = wRe * wLenRe - wIm * wLenIm
        wIm = wRe * wLenIm + wIm * wLenRe
        wRe = nextWRe
      }
    }
  }
}

const HANN_WINDOW = (() => {
  const w = new Float64Array(FFT_SIZE)
  for (let i = 0; i < FFT_SIZE; i += 1) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)))
  }
  return w
})()

/**
 * Decodifica WAV PCM 16-bit mono diretamente em memória (para arquivos WAV já 16kHz ou sintéticos)
 * ou via FFmpeg bundled para qualquer formato (MP3, WAV 48kHz, FLAC, M4A, OGG).
 */
async function decodeAudioToMono16k(filePath: string): Promise<Float32Array | null> {
  // Fast path para testes/WAV PCM 16-bit mono 16kHz puro sem depender de spawn externo quando o arquivo já está no formato alvo
  try {
    const head = Buffer.alloc(44)
    const fd = fs.openSync(filePath, 'r')
    try {
      const bytesRead = fs.readSync(fd, head, 0, 44, 0)
      if (
        bytesRead === 44 &&
        head.toString('ascii', 0, 4) === 'RIFF' &&
        head.toString('ascii', 8, 12) === 'WAVE' &&
        head.readUInt16LE(20) === 1 && // PCM
        head.readUInt16LE(22) === 1 && // mono
        head.readUInt32LE(24) === ANALYSIS_SR &&
        head.readUInt16LE(34) === 16
      ) {
        const buf = fs.readFileSync(filePath)
        // localizar chunk 'data'
        let offset = 12
        while (offset + 8 <= buf.length) {
          const chunkId = buf.toString('ascii', offset, offset + 4)
          const chunkSize = buf.readUInt32LE(offset + 4)
          if (chunkId === 'data') {
            const start = offset + 8
            const end = Math.min(buf.length, start + chunkSize)
            const sampleCount = Math.floor((end - start) / 2)
            const out = new Float32Array(sampleCount)
            for (let i = 0; i < sampleCount; i += 1) {
              out[i] = buf.readInt16LE(start + i * 2) / 32768
            }
            return out
          }
          offset += 8 + chunkSize + (chunkSize % 2)
        }
      }
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    /* segue para FFmpeg */
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-audio-intel-'))
  const rawOut = path.join(tmpDir, 'mono16k.pcm')
  try {
    const res = await runFfmpegResult(
      ['-y', '-v', 'error', '-i', filePath, '-ac', '1', '-ar', String(ANALYSIS_SR), '-f', 'f32le', rawOut],
      { timeoutMs: 45_000, label: 'FFmpeg · Análise acústica Atlas Preview' },
    )
    if (res.code !== 0 || !fs.existsSync(rawOut)) return null
    const raw = fs.readFileSync(rawOut)
    const count = Math.floor(raw.byteLength / 4)
    if (count < FFT_SIZE) return null
    const out = new Float32Array(count)
    for (let i = 0; i < count; i += 1) {
      out[i] = raw.readFloatLE(i * 4)
    }
    return out
  } catch {
    return null
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      /* limpeza best-effort */
    }
  }
}

function sha256FilePrefix(filePath: string): string {
  const hash = createHash('sha256')
  const fd = fs.openSync(filePath, 'r')
  try {
    const buf = Buffer.alloc(256 * 1024)
    let read = 0
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, read))
    }
  } finally {
    fs.closeSync(fd)
  }
  return hash.digest('hex')
}

export function findCachedDemucsStems(audioPaths: Array<string | null | undefined>): {
  stemsDir: string | null
  vocalStemPath: string | null
  accompanimentStemPath: string | null
} {
  const stemsRoot = path.join(getUserDataPath(), 'music-intelligence', 'stems')
  if (!fs.existsSync(stemsRoot)) {
    return { stemsDir: null, vocalStemPath: null, accompanimentStemPath: null }
  }
  for (const candidate of audioPaths) {
    if (!candidate || !fs.existsSync(candidate)) continue
    try {
      const digest = sha256FilePrefix(candidate)
      const dir = path.join(stemsRoot, digest)
      const vocal = path.join(dir, 'vocals.wav')
      const accomp = path.join(dir, 'no_vocals.wav')
      const hasVocal = fs.existsSync(vocal) && fs.statSync(vocal).size > 44
      const hasAccomp = fs.existsSync(accomp) && fs.statSync(accomp).size > 44
      if (hasVocal || hasAccomp) {
        return {
          stemsDir: dir,
          vocalStemPath: hasVocal ? vocal : null,
          accompanimentStemPath: hasAccomp ? accomp : null,
        }
      }
    } catch {
      /* ignora erro de leitura */
    }
  }
  return { stemsDir: null, vocalStemPath: null, accompanimentStemPath: null }
}

function hasCaptionAtSecond(captions: PreviewCaption[], sec: number): boolean {
  const start = sec
  const end = sec + 1
  return captions.some((c) => c.end > start + 0.08 && c.start < end - 0.08 && c.text.trim().length > 0)
}

function energyLabel(energy: number): AudioTimelineBlock['energyLevel'] {
  if (energy < 10) return 'silêncio'
  if (energy < 34) return 'suave'
  if (energy < 62) return 'médio'
  if (energy < 82) return 'intenso'
  return 'clímax'
}

function describeCharacter(b: {
  avgEnergy: number
  peakMelodicScore: number
  avgTonality: number
  avgPercussiveness: number
}): string {
  if (b.avgEnergy < 10) return 'pausa/respiro suave'
  if (b.peakMelodicScore >= 58 && b.avgTonality >= 45 && b.avgPercussiveness < 48) {
    return 'melodia sustentada aguda/cordas (alta afinidade com violino/solo melódico)'
  }
  if (b.peakMelodicScore >= 42 && b.avgTonality >= 38) {
    return 'trecho melódico harmônico (cordas/violino/piano/guitarra solo)'
  }
  if (b.avgPercussiveness >= 55) {
    return 'ataque rítmico/percussivo forte (bateria/banda cheia)'
  }
  if (b.avgEnergy >= 72) {
    return 'banda cheia / clímax instrumental'
  }
  return 'base instrumental / transição'
}

export function analyzePcmMono16k(params: {
  samples: Float32Array
  durationSec: number
  captions: PreviewCaption[]
  sourcePath: string
  analyzedPath: string
  usedAccompanimentStem: boolean
  vocalStemPath: string | null
  accompanimentStemPath: string | null
  fileFingerprint: string
}): PreviewAudioIntelligence {
  const { samples, durationSec, captions } = params
  const totalSeconds = Math.max(1, Math.ceil(Math.min(durationSec, samples.length / ANALYSIS_SR || durationSec)))
  const halfFft = FFT_SIZE >> 1
  const binHz = ANALYSIS_SR / FFT_SIZE

  const re = new Float64Array(FFT_SIZE)
  const im = new Float64Array(FFT_SIZE)

  // Acumuladores por segundo
  const acc = Array.from({ length: totalSeconds }, () => ({
    frames: 0,
    rmsSum: 0,
    rmsPeak: 0,
    rmsOnsetSum: 0,
    bass: 0,
    lowMid: 0,
    mid: 0,
    highMid: 0,
    air: 0,
    centroid: 0,
    tonality: 0,
  }))

  let maxRms = 1e-6
  let prevRms = 0
  const numFrames = Math.max(0, Math.floor((samples.length - FFT_SIZE) / HOP_SIZE) + 1)

  for (let f = 0; f < numFrames; f += 1) {
    const startSample = f * HOP_SIZE
    const secIdx = Math.min(totalSeconds - 1, Math.floor((startSample + FFT_SIZE * 0.5) / ANALYSIS_SR))
    let energySq = 0
    for (let i = 0; i < FFT_SIZE; i += 1) {
      const s = samples[startSample + i] ?? 0
      energySq += s * s
      re[i] = s * HANN_WINDOW[i]!
      im[i] = 0
    }
    const rms = Math.sqrt(energySq / FFT_SIZE)
    if (rms > maxRms) maxRms = rms
    const rmsOnset = rms > prevRms ? (rms - prevRms) / Math.max(1e-5, rms) : 0
    prevRms = rms

    fftInPlace(re, im)

    let totalPow = 0
    let bassPow = 0
    let lowMidPow = 0
    let midPow = 0
    let highMidPow = 0
    let airPow = 0
    let weightedHz = 0
    let magSum = 0
    let logMagSum = 0
    let activeBins = 0

    for (let k = 1; k < halfFft; k += 1) {
      const hz = k * binHz
      const mag = Math.hypot(re[k]!, im[k]!)
      const pow = mag * mag
      totalPow += pow
      weightedHz += hz * mag
      magSum += mag

      if (hz >= 30 && hz < 180) bassPow += pow
      else if (hz >= 180 && hz < 500) lowMidPow += pow
      else if (hz >= 500 && hz < 1800) midPow += pow
      else if (hz >= 1800 && hz < 5200) highMidPow += pow
      else if (hz >= 5200) airPow += pow

      if (hz >= 350 && hz <= 6000) {
        logMagSum += Math.log(Math.max(1e-12, pow))
        activeBins += 1
      }
    }

    const safePow = Math.max(1e-12, totalPow)
    const bandPowMidHigh = Math.max(1e-12, midPow + highMidPow + airPow * 0.35)
    const arithMean = bandPowMidHigh / Math.max(1, activeBins)
    const geoMean = Math.exp(logMagSum / Math.max(1, activeBins))
    const flatness = Math.min(1, Math.max(0, geoMean / Math.max(1e-12, arithMean)))
    const tonality = 1 - flatness

    const bucket = acc[secIdx]!
    bucket.frames += 1
    bucket.rmsSum += rms
    if (rms > bucket.rmsPeak) bucket.rmsPeak = rms
    bucket.rmsOnsetSum += rmsOnset
    bucket.bass += bassPow / safePow
    bucket.lowMid += lowMidPow / safePow
    bucket.mid += midPow / safePow
    bucket.highMid += highMidPow / safePow
    bucket.air += airPow / safePow
    bucket.centroid += weightedHz / Math.max(1e-9, magSum)
    bucket.tonality += tonality
  }

  const seconds: AudioSecondMetrics[] = acc.map((b, sec) => {
    const n = Math.max(1, b.frames)
    const avgRms = b.rmsSum / n
    const energyDb = round2(20 * Math.log10(Math.max(1e-5, avgRms)))
    const energy0to100 = Math.round(Math.min(100, Math.max(0, (avgRms / maxRms) * 100)))
    const bass = Math.round((b.bass / n) * 100)
    const lowMid = Math.round((b.lowMid / n) * 100)
    const mid = Math.round((b.mid / n) * 100)
    const highMid = Math.round((b.highMid / n) * 100)
    const air = Math.round((b.air / n) * 100)
    const centroidHz = Math.round(b.centroid / n)
    const tonality = Math.round(Math.min(100, Math.max(0, (b.tonality / n) * 100)))
    // Percussividade baseada em saltos do envelope RMS + fator de crista + ruído espectral (imune ao vibrato de arco!)
    const avgOnset = b.rmsOnsetSum / n
    const crest = avgRms > 1e-5 ? Math.max(0, b.rmsPeak / avgRms - 1) : 0
    const noiseFactor = Math.max(0, 1 - tonality / 100)
    const percussiveness = Math.round(
      Math.min(100, Math.max(0, avgOnset * 115 + crest * 22 + noiseFactor * 42)),
    )
    const vocalActive = hasCaptionAtSecond(captions, sec)

    // Score para cordas/violino/melodia sustentada em registro médio-agudo:
    // combina energia audível + presença em highMid/mid + alta tonalidade harmônica + envelope legato sustentado.
    const upperMelodicPresence = Math.min(1, (highMid * 1.45 + mid * 0.45 + air * 0.35) / 75)
    const tonalFactor = Math.min(1, tonality / 75)
    const sustainFactor = Math.max(0.25, 1 - percussiveness / 130)
    const energyGate = energy0to100 < 10 ? 0 : Math.min(1, energy0to100 / 28)
    const melodicStringScore = Math.round(
      Math.min(100, Math.max(0, upperMelodicPresence * tonalFactor * sustainFactor * energyGate * 115)),
    )

    return {
      sec,
      energyDb,
      energy0to100,
      bass,
      lowMid,
      mid,
      highMid,
      air,
      centroidHz,
      tonality,
      percussiveness,
      melodicStringScore,
      vocalActive,
    }
  })

  // 1) Pausas e trechos instrumentais contíguos (>= 2s sem legenda vocal)
  const instrumentalBreaks: AudioInstrumentalBreak[] = []
  let brStart: number | null = null
  const flushBreak = (endSec: number) => {
    if (brStart == null) return
    const slice = seconds.slice(brStart, endSec)
    if (slice.length >= 2) {
      const avgEnergy = Math.round(slice.reduce((s, x) => s + x.energy0to100, 0) / slice.length)
      const peakMelodicScore = Math.max(...slice.map((x) => x.melodicStringScore))
      const avgTonality = Math.round(slice.reduce((s, x) => s + x.tonality, 0) / slice.length)
      const avgPercussiveness = Math.round(slice.reduce((s, x) => s + x.percussiveness, 0) / slice.length)
      instrumentalBreaks.push({
        start: brStart,
        end: Math.min(round2(durationSec), endSec),
        durationSec: round2(Math.min(durationSec, endSec) - brStart),
        avgEnergy,
        peakMelodicScore,
        avgTonality,
        avgPercussiveness,
        character: describeCharacter({ avgEnergy, peakMelodicScore, avgTonality, avgPercussiveness }),
      })
    }
    brStart = null
  }
  for (let i = 0; i < seconds.length; i += 1) {
    if (!seconds[i]!.vocalActive) {
      if (brStart == null) brStart = i
    } else {
      flushBreak(i)
    }
  }
  flushBreak(seconds.length)

  // 2) Destaques melódicos / cordas / violino (janelas contíguas com melodicStringScore >= 46)
  const melodicStringHighlights: AudioMelodicHighlight[] = []
  let hiStart: number | null = null
  const flushHighlight = (endSec: number) => {
    if (hiStart == null) return
    const slice = seconds.slice(hiStart, endSec)
    if (slice.length >= 2) {
      const peakScore = Math.max(...slice.map((x) => x.melodicStringScore))
      const avgHighMid = Math.round(slice.reduce((s, x) => s + x.highMid, 0) / slice.length)
      const avgTonality = Math.round(slice.reduce((s, x) => s + x.tonality, 0) / slice.length)
      const vocalCount = slice.filter((x) => x.vocalActive).length
      const vocalActive = vocalCount > slice.length / 2
      melodicStringHighlights.push({
        start: hiStart,
        end: Math.min(round2(durationSec), endSec),
        peakScore,
        avgHighMid,
        avgTonality,
        vocalActive,
        summary: vocalActive
          ? `contramelodia/cordas sustentadas sobre o canto (score ${peakScore}, agudos-médios ${avgHighMid}%, tonalidade ${avgTonality}%)`
          : `solo/passagem instrumental melódica sustentada (score ${peakScore}, agudos-médios ${avgHighMid}%, tonalidade ${avgTonality}%)`,
      })
    }
    hiStart = null
  }
  for (let i = 0; i < seconds.length; i += 1) {
    if (seconds[i]!.melodicStringScore >= 46) {
      if (hiStart == null) hiStart = i
    } else {
      flushHighlight(i)
    }
  }
  flushHighlight(seconds.length)
  melodicStringHighlights.sort((a, b) => b.peakScore - a.peakScore || a.start - b.start)

  // 3) Blocos resumidos de 4s cobrindo 100% da faixa
  const blockSize = durationSec > 240 ? 6 : 4
  const blocks: AudioTimelineBlock[] = []
  for (let start = 0; start < seconds.length; start += blockSize) {
    const end = Math.min(seconds.length, start + blockSize)
    const slice = seconds.slice(start, end)
    if (!slice.length) continue
    const avgEnergy = Math.round(slice.reduce((s, x) => s + x.energy0to100, 0) / slice.length)
    const melodicStringScore = Math.max(...slice.map((x) => x.melodicStringScore))
    const percussiveness = Math.round(slice.reduce((s, x) => s + x.percussiveness, 0) / slice.length)
    const vocalActive = slice.some((x) => x.vocalActive)
    const bands = [
      ['graves/baixo', slice.reduce((s, x) => s + x.bass, 0) / slice.length],
      ['médio-graves/base', slice.reduce((s, x) => s + x.lowMid, 0) / slice.length],
      ['médios/voz-melodia', slice.reduce((s, x) => s + x.mid, 0) / slice.length],
      ['médio-agudos/cordas-solo', slice.reduce((s, x) => s + x.highMid, 0) / slice.length],
      ['agudos/ar', slice.reduce((s, x) => s + x.air, 0) / slice.length],
    ] as const
    const dominantBand = [...bands].sort((a, b) => b[1] - a[1])[0]![0]
    const hint = describeCharacter({
      avgEnergy,
      peakMelodicScore: melodicStringScore,
      avgTonality: Math.round(slice.reduce((s, x) => s + x.tonality, 0) / slice.length),
      avgPercussiveness: percussiveness,
    })
    blocks.push({
      start,
      end: Math.min(round2(durationSec), end),
      vocalActive,
      energyLevel: energyLabel(avgEnergy),
      avgEnergy,
      melodicStringScore,
      percussiveness,
      dominantBand,
      hint,
    })
  }

  return {
    schemaVersion: AUDIO_INTEL_VERSION,
    sourcePath: params.sourcePath,
    analyzedPath: params.analyzedPath,
    usedAccompanimentStem: params.usedAccompanimentStem,
    vocalStemPath: params.vocalStemPath,
    accompanimentStemPath: params.accompanimentStemPath,
    fileFingerprint: params.fileFingerprint,
    durationSec: round2(durationSec),
    analyzedAt: new Date().toISOString(),
    instrumentalBreaks,
    melodicStringHighlights: melodicStringHighlights.slice(0, 18),
    blocks,
    seconds,
  }
}

export async function analyzePreviewAudioForAi(params: {
  previewDir: string
  masterPath: string
  sourceAudioPath?: string | null
  durationSec: number
  captions: PreviewCaption[]
}): Promise<{ intelligence: PreviewAudioIntelligence | null; cachePath: string; stemsDir: string | null }> {
  const cachePath = path.join(params.previewDir, 'audio-intelligence.json')
  const stems = findCachedDemucsStems([params.masterPath, params.sourceAudioPath])
  const targetPath = stems.accompanimentStemPath ?? params.masterPath
  if (!targetPath || !fs.existsSync(targetPath)) {
    return { intelligence: null, cachePath, stemsDir: stems.stemsDir }
  }

  const stat = fs.statSync(targetPath)
  const captionsHash = createHash('sha1')
    .update(JSON.stringify(params.captions.map((c) => [round2(c.start), round2(c.end), c.text.trim()])))
    .digest('hex')
    .slice(0, 12)
  const fileFingerprint = `${AUDIO_INTEL_VERSION}:${path.resolve(targetPath)}:${stat.size}:${Math.round(stat.mtimeMs)}:${captionsHash}`

  if (fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as PreviewAudioIntelligence
      if (cached.schemaVersion === AUDIO_INTEL_VERSION && cached.fileFingerprint === fileFingerprint) {
        return { intelligence: cached, cachePath, stemsDir: stems.stemsDir }
      }
    } catch {
      /* recria cache */
    }
  }

  const samples = await decodeAudioToMono16k(targetPath)
  if (!samples || samples.length < FFT_SIZE) {
    return { intelligence: null, cachePath, stemsDir: stems.stemsDir }
  }

  const intelligence = analyzePcmMono16k({
    samples,
    durationSec: params.durationSec,
    captions: params.captions,
    sourcePath: params.masterPath,
    analyzedPath: targetPath,
    usedAccompanimentStem: Boolean(stems.accompanimentStemPath),
    vocalStemPath: stems.vocalStemPath,
    accompanimentStemPath: stems.accompanimentStemPath,
    fileFingerprint,
  })

  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true })
    fs.writeFileSync(cachePath, JSON.stringify(intelligence, null, 2), 'utf8')
  } catch {
    /* não bloqueia resposta se disco estiver protegido */
  }

  return { intelligence, cachePath, stemsDir: stems.stemsDir }
}

export function formatAudioIntelligenceForPrompt(intel: PreviewAudioIntelligence | null, cachePath: string): string {
  if (!intel) {
    return `(análise espectral local indisponível — o arquivo master está acessível diretamente em disco para inspeção com FFmpeg: ${resolveFfmpegPath()})`
  }
  const lines: string[] = [
    `Fonte analisada: ${intel.usedAccompanimentStem ? 'Stem instrumental Demucs (no_vocals.wav — sem interferência da voz!)' : 'Áudio master completo'} | Duração: ${intel.durationSec.toFixed(2)}s | JSON detalhado segundo a segundo: ${cachePath}`,
  ]
  if (intel.vocalStemPath) lines.push(`Stem vocal Demucs em disco: ${intel.vocalStemPath}`)
  if (intel.accompanimentStemPath) lines.push(`Stem instrumental Demucs em disco: ${intel.accompanimentStemPath}`)

  lines.push('', 'Trechos INSTRUMENTAIS (sem canto na legenda):')
  if (intel.instrumentalBreaks.length === 0) {
    lines.push('- (nenhuma pausa instrumental >= 2s identificada)')
  } else {
    for (const br of intel.instrumentalBreaks) {
      lines.push(
        `- ${br.start.toFixed(1)}s–${br.end.toFixed(1)}s (${formatClock(br.start)}–${formatClock(br.end)}, ${br.durationSec.toFixed(1)}s) | energia ${br.avgEnergy}/100 | score melódico/cordas ${br.peakMelodicScore}/100 | tonalidade ${br.avgTonality}% | percussão ${br.avgPercussiveness}% → ${br.character}`,
      )
    }
  }

  lines.push('', 'Destaques de MELODIA SUSTENTADA / CORDAS / VIOLINO / SOLO (ordenados por força espectral 600–5200 Hz + alta tonalidade):')
  if (intel.melodicStringHighlights.length === 0) {
    lines.push('- (nenhum pico forte isolado; consulte o mapa completo por bloco abaixo ou inspecione o WAV diretamente)')
  } else {
    for (const hi of intel.melodicStringHighlights.slice(0, 12)) {
      lines.push(
        `- ${hi.start.toFixed(1)}s–${hi.end.toFixed(1)}s (${formatClock(hi.start)}–${formatClock(hi.end)}) | ${hi.vocalActive ? 'COM canto' : 'INSTRUMENTAL'} | ${hi.summary}`,
      )
    }
  }

  lines.push('', 'Mapa acústico completo da música (blocos contínuos):')
  for (const b of intel.blocks) {
    lines.push(
      `- ${b.start.toFixed(0)}s–${b.end.toFixed(0)}s (${formatClock(b.start)}–${formatClock(b.end)}) | ${b.vocalActive ? 'CANTO' : 'INSTR'} | ${b.energyLevel} (${b.avgEnergy}) | cordas/melodia=${b.melodicStringScore} | perc=${b.percussiveness} | banda=${b.dominantBand}`,
    )
  }

  return lines.join('\n')
}
