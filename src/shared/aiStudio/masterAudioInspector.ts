import fs from 'node:fs'
import path from 'node:path'
import { analyzeMusic, type MusicAnalysis } from '../musicAnalysis'

export interface MasterWavInspectionResult {
  measuredFromMasterFile: string | null
  measuredFromPreviewFile: string | null
  isMeasuredMasterPcm: boolean
  masterDurationSec: number
  previewDurationSec: number | null
  truncationAvoidedSec: number
  masterSampleRateHz: number
  masterChannels: number
  masterBitsPerSample: number
  analysis: MusicAnalysis
  samples: Float32Array | null
}

interface DecodedWavInfo {
  sampleRate: number
  channels: number
  bitsPerSample: number
  audioFormat: number
  exactDurationSec: number
  monoSamples22k: Float32Array
  analysisSampleRate: number
}

function decodeAnyWavForMasterAnalysis(bytes: Uint8Array): DecodedWavInfo {
  if (bytes.byteLength < 44) {
    throw new Error('WAV inválido (< 44 bytes).')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const riff = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!)
  const wave = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!)
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Cabeçalho RIFF/WAVE ausente.')
  }

  let offset = 12
  let audioFormat = 1
  let channels = 1
  let sampleRate = 44100
  let bitsPerSample = 16
  let dataOffset = 0
  let dataSize = 0

  while (offset + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(
      bytes[offset]!,
      bytes[offset + 1]!,
      bytes[offset + 2]!,
      bytes[offset + 3]!,
    )
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (id === 'fmt ') {
      audioFormat = view.getUint16(start, true)
      channels = Math.max(1, view.getUint16(start + 2, true))
      sampleRate = Math.max(8000, view.getUint32(start + 4, true))
      bitsPerSample = view.getUint16(start + 14, true)
    } else if (id === 'data') {
      dataOffset = start
      dataSize = Math.min(size, bytes.byteLength - start)
      break
    }
    offset = start + size + (size % 2)
  }

  if (!dataSize) {
    throw new Error('Chunk data não encontrado no WAV.')
  }
  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8))
  const frameStrideBytes = bytesPerSample * channels
  const totalFrames = Math.floor(dataSize / frameStrideBytes)
  const exactDurationSec = Number((totalFrames / sampleRate).toFixed(6))

  // Decima de forma determinística para ~22050–24000 Hz mantendo envelope RMS e transientes fiéis
  const step = sampleRate > 28000 ? Math.max(1, Math.floor(sampleRate / 22050)) : 1
  const outFrames = Math.max(1, Math.ceil(totalFrames / step))
  const mono = new Float32Array(outFrames)

  const readSampleNormalized = (bytePos: number): number => {
    if (bytePos + bytesPerSample > bytes.byteLength) return 0
    if (audioFormat === 3 && bitsPerSample === 32) {
      return Math.max(-1, Math.min(1, view.getFloat32(bytePos, true)))
    }
    if (bitsPerSample === 16) {
      return view.getInt16(bytePos, true) / 32768
    }
    if (bitsPerSample === 24) {
      const b0 = bytes[bytePos]!
      const b1 = bytes[bytePos + 1]!
      const b2 = bytes[bytePos + 2]!
      let val = b0 | (b1 << 8) | (b2 << 16)
      if (val & 0x800000) val |= ~0xffffff
      return val / 8388608
    }
    if (bitsPerSample === 32) {
      return view.getInt32(bytePos, true) / 2147483648
    }
    if (bitsPerSample === 8) {
      return (bytes[bytePos]! - 128) / 128
    }
    return 0
  }

  let outIdx = 0
  for (let frame = 0; frame < totalFrames && outIdx < outFrames; frame += step) {
    let sum = 0
    const base = dataOffset + frame * frameStrideBytes
    for (let ch = 0; ch < channels; ch += 1) {
      sum += readSampleNormalized(base + ch * bytesPerSample)
    }
    mono[outIdx] = sum / channels
    outIdx += 1
  }

  return {
    sampleRate,
    channels,
    bitsPerSample,
    audioFormat,
    exactDurationSec,
    monoSamples22k: mono,
    analysisSampleRate: Math.round(sampleRate / step),
  }
}

function tryReadWavExactDurationOnly(filePath: string): number | null {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null
    const buf = fs.readFileSync(filePath)
    if (buf.byteLength < 44) return null
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
    const riff = String.fromCharCode(buf[0]!, buf[1]!, buf[2]!, buf[3]!)
    const wave = String.fromCharCode(buf[8]!, buf[9]!, buf[10]!, buf[11]!)
    if (riff !== 'RIFF' || wave !== 'WAVE') return null
    let offset = 12
    let channels = 1
    let sampleRate = 44100
    let bitsPerSample = 16
    while (offset + 8 <= buf.byteLength) {
      const id = String.fromCharCode(
        buf[offset]!,
        buf[offset + 1]!,
        buf[offset + 2]!,
        buf[offset + 3]!,
      )
      const size = view.getUint32(offset + 4, true)
      const start = offset + 8
      if (id === 'fmt ') {
        channels = Math.max(1, view.getUint16(start + 2, true))
        sampleRate = Math.max(8000, view.getUint32(start + 4, true))
        bitsPerSample = Math.max(8, view.getUint16(start + 14, true))
      } else if (id === 'data') {
        const usable = Math.min(size, buf.byteLength - start)
        const bytesPerFrame = Math.max(1, Math.floor(bitsPerSample / 8)) * channels
        return Number((Math.floor(usable / bytesPerFrame) / sampleRate).toFixed(6))
      }
      offset = start + size + (size % 2)
    }
    return null
  } catch {
    return null
  }
}

/**
 * Inspeciona SEMPRE o arquivo master (`originalPath`) em primeiro lugar para evitar truncamento
 * causado por diferenças de amostragem/arredondamento entre `preview.wav` e o áudio master original.
 */
export function inspectTrackMasterFirst(input: {
  originalPath: string
  previewPath: string
  dbDurationSec: number
}): MasterWavInspectionResult {
  const previewDur = tryReadWavExactDurationOnly(input.previewPath)

  // 1. Tenta decodificar diretamente o master WAV (16/24/32-bit, mono ou estéreo)
  if (input.originalPath && fs.existsSync(input.originalPath)) {
    try {
      const buf = fs.readFileSync(input.originalPath)
      const decoded = decodeAnyWavForMasterAnalysis(buf)
      const authoritativeMasterDuration = Number(
        Math.max(decoded.exactDurationSec, Number(input.dbDurationSec) || 0).toFixed(3),
      )
      const rawAnalysis = analyzeMusic(decoded.monoSamples22k, decoded.analysisSampleRate)
      const analysis: MusicAnalysis = {
        ...rawAnalysis,
        duration: authoritativeMasterDuration,
      }
      const trunc =
        previewDur != null
          ? Number(Math.max(0, authoritativeMasterDuration - previewDur).toFixed(4))
          : 0
      return {
        measuredFromMasterFile: path.basename(input.originalPath),
        measuredFromPreviewFile: previewDur != null ? path.basename(input.previewPath) : null,
        isMeasuredMasterPcm: true,
        masterDurationSec: authoritativeMasterDuration,
        previewDurationSec: previewDur != null ? Number(previewDur.toFixed(3)) : null,
        truncationAvoidedSec: trunc,
        masterSampleRateHz: decoded.sampleRate,
        masterChannels: decoded.channels,
        masterBitsPerSample: decoded.bitsPerSample,
        analysis,
        samples: decoded.monoSamples22k,
      }
    } catch {
      /* master pode ser MP3/FLAC — usa preview PCM mas preserva duração real do master! */
    }
  }

  // 2. Fallback quando master é comprimido (MP3/FLAC/M4A): mede PCM da preview, mas estende duration à duração real do master!
  if (input.previewPath && fs.existsSync(input.previewPath)) {
    try {
      const buf = fs.readFileSync(input.previewPath)
      const decoded = decodeAnyWavForMasterAnalysis(buf)
      const authoritativeMasterDuration = Number(
        Math.max(Number(input.dbDurationSec) || 0, decoded.exactDurationSec).toFixed(3),
      )
      const rawAnalysis = analyzeMusic(decoded.monoSamples22k, decoded.analysisSampleRate)
      const analysis: MusicAnalysis = {
        ...rawAnalysis,
        duration: authoritativeMasterDuration,
      }
      const trunc = Number(Math.max(0, authoritativeMasterDuration - decoded.exactDurationSec).toFixed(4))
      return {
        measuredFromMasterFile: input.originalPath ? path.basename(input.originalPath) : null,
        measuredFromPreviewFile: path.basename(input.previewPath),
        isMeasuredMasterPcm: false,
        masterDurationSec: authoritativeMasterDuration,
        previewDurationSec: Number(decoded.exactDurationSec.toFixed(3)),
        truncationAvoidedSec: trunc,
        masterSampleRateHz: decoded.sampleRate,
        masterChannels: decoded.channels,
        masterBitsPerSample: decoded.bitsPerSample,
        analysis,
        samples: decoded.monoSamples22k,
      }
    } catch {
      /* fallback sintético apenas se ambos ausentes em testes unitários em memória */
    }
  }

  const dur = Number(Math.max(0, Number(input.dbDurationSec) || 0).toFixed(3))
  return {
    measuredFromMasterFile: null,
    measuredFromPreviewFile: null,
    isMeasuredMasterPcm: false,
    masterDurationSec: dur,
    previewDurationSec: null,
    truncationAvoidedSec: 0,
    masterSampleRateHz: 48000,
    masterChannels: 2,
    masterBitsPerSample: 16,
    analysis: {
      duration: dur,
      sampleRate: 22050,
      energy: dur > 0 ? new Array(Math.max(1, Math.ceil(dur / 0.046))).fill(0.18) : [],
      frameDuration: 0.046,
      silence: [],
      onsets: [],
    },
    samples: null,
  }
}
