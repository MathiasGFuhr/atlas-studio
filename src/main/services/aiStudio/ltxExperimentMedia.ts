import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const sha256ExperimentInput = (value: string | Buffer): string =>
  createHash('sha256').update(value).digest('hex')

export interface ExperimentFile {
  path: string
  sha256: string
  bytes: number
}

export function readExperimentFile(filePath: string, expectedSha256?: string) {
  const resolved = fs.realpathSync(filePath)
  if (!fs.statSync(resolved).isFile()) throw new Error(`Arquivo do experimento inválido: ${filePath}`)
  const content = fs.readFileSync(resolved)
  const sha256 = sha256ExperimentInput(content)
  if (expectedSha256 && expectedSha256.toLowerCase() !== sha256) {
    throw new Error(`SHA-256 divergente da versão registrada: ${filePath}`)
  }
  return { ref: { path: resolved, sha256, bytes: content.length } satisfies ExperimentFile, content }
}

export function experimentPathInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

export interface ExperimentPcm {
  sampleRate: number
  channels: number
  frames: number
  durationSec: number
  pcm: Buffer
}

export function parseExperimentPcm16(buffer: Buffer): ExperimentPcm {
  if (buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('O experimento requer entradas WAV PCM16 verificáveis.')
  }
  const riffEnd = buffer.readUInt32LE(4) + 8
  if (riffEnd !== buffer.length) throw new Error('Extensão RIFF divergente do tamanho do WAV.')
  let format: Buffer | undefined
  let pcm: Buffer | undefined
  for (let offset = 12; offset + 8 <= riffEnd;) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const end = offset + 8 + size
    if (end > riffEnd) throw new Error('Chunk WAV truncado.')
    if (id === 'fmt ' && !format) format = buffer.subarray(offset + 8, end)
    if (id === 'data' && !pcm) pcm = buffer.subarray(offset + 8, end)
    offset = end + (size % 2)
  }
  if (!format || format.length < 16 || !pcm?.length) throw new Error('Cabeçalho WAV sem áudio PCM.')
  const channels = format.readUInt16LE(2)
  const sampleRate = format.readUInt32LE(4)
  const blockAlign = format.readUInt16LE(12)
  if (format.readUInt16LE(0) !== 1 || format.readUInt16LE(14) !== 16 ||
      (channels !== 1 && channels !== 2) || sampleRate <= 0 ||
      blockAlign !== channels * 2 || pcm.length % blockAlign !== 0) {
    throw new Error('Formato incompatível. Use WAV PCM16 mono ou estéreo.')
  }
  const frames = pcm.length / blockAlign
  return { sampleRate, channels, frames, durationSec: frames / sampleRate, pcm }
}

function sameAudioFormat(a: ExperimentPcm, b: ExperimentPcm): boolean {
  return a.channels === b.channels && a.sampleRate === b.sampleRate
}

const round = (value: number, places = 6) => Number(value.toFixed(places))

/** Cortes históricos do Atlas podem ter fades de 20/40ms. A prova usa a faixa toda ou o interior PCM exato. */
export function verifyExperimentMixWindow(master: ExperimentPcm, mix: ExperimentPcm, startSec: number, endSec: number) {
  if (!sameAudioFormat(master, mix)) throw new Error('Formato do WAV da cena diverge do master.')
  const from = Math.round(startSec * master.sampleRate)
  const to = Math.round(endSec * master.sampleRate)
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to > master.frames || to <= from || Math.abs(to - from - mix.frames) > 1) {
    throw new Error('A duração do WAV não corresponde à janela do master.')
  }
  const bytesPerFrame = master.channels * 2
  const reference = master.pcm.subarray(from * bytesPerFrame, (from + mix.frames) * bytesPerFrame)
  const referenceOffset = Math.round(master.sampleRate * 0.021) * bytesPerFrame
  const tailBytes = Math.round(master.sampleRate * 0.055) * bytesPerFrame
  if (reference.equals(mix.pcm)) return 'sample_exact' as const
  if (reference.length === mix.pcm.length && referenceOffset + tailBytes < reference.length) {
    const end = reference.length - tailBytes
    if (reference.subarray(referenceOffset, end).equals(mix.pcm.subarray(referenceOffset, end))) {
      return 'sample_exact_interior_legacy_boundary_fades_possible' as const
    }
  }
  throw new Error('Conteúdo do WAV diverge da janela do master. Um nome ou duração igual não comprova identidade.')
}

function envelope(wav: ExperimentPcm, startSec: number, endSec: number, windowMs = 5): number[] {
  const size = Math.max(1, Math.round(wav.sampleRate * windowMs / 1000))
  const start = Math.max(0, Math.round(startSec * wav.sampleRate))
  const end = Math.min(wav.frames, Math.round(endSec * wav.sampleRate))
  const result: number[] = []
  for (let frame = start; frame + size <= end; frame += size) {
    let squares = 0
    for (let i = frame; i < frame + size; i++) {
      const p = i * wav.channels * 2
      const left = wav.pcm.readInt16LE(p)
      const right = wav.channels === 2 ? wav.pcm.readInt16LE(p + 2) : left
      squares += ((left + right) / 65536) ** 2
    }
    result.push(Math.sqrt(squares / size))
  }
  return result
}

function rmsDb(values: number[]): number | null {
  const power = values.reduce((sum, n) => sum + n * n, 0) / values.length
  return power > 0 ? round(10 * Math.log10(power), 2) : null
}

function peakCorrelation(reference: number[], test: number[]) {
  let best: { r: number; lagMs: number } | null = null
  const size = Math.min(reference.length, test.length)
  for (let lag = -50; lag <= 50; lag++) {
    const i0 = Math.max(0, -lag)
    const i1 = Math.min(size, size - lag)
    if (i1 - i0 < 80) continue
    let sx = 0, sy = 0, xx = 0, yy = 0, xy = 0
    for (let i = i0; i < i1; i++) {
      const x = reference[i]!
      const y = test[i + lag]!
      sx += x
      sy += y
      xx += x * x
      yy += y * y
      xy += x * y
    }
    const n = i1 - i0
    const divisor = Math.sqrt((xx - sx * sx / n) * (yy - sy * sy / n))
    if (divisor > 1e-12) {
      const r = (xy - sx * sy / n) / divisor
      if (!best || r > best.r || (r === best.r && Math.abs(lag * 5) < Math.abs(best.lagMs))) best = { r, lagMs: lag * 5 }
    }
  }
  return best ? { ...best, r: round(best.r, 4) } : null
}

export function inspectExperimentWav(wav: ExperimentPcm) {
  let level = 0
  let peak = 0
  let clippedSamples = 0
  let dualMono = wav.channels === 2
  for (let i = 0; i < wav.pcm.length; i += 2) {
    const original = wav.pcm.readInt16LE(i)
    const value = Math.abs(original) / 32768
    level += value * value
    peak = Math.max(peak, value)
    if (original === -32768 || original === 32767) clippedSamples++
    if (dualMono && i % 4 === 0 && original !== wav.pcm.readInt16LE(i + 2)) dualMono = false
  }
  return {
    format: 'pcm_s16le' as const,
    sampleRate: wav.sampleRate,
    channels: wav.channels,
    frames: wav.frames,
    durationSec: round(wav.durationSec),
    rmsDbfs: level > 0 ? round(10 * Math.log10(level / (wav.pcm.length / 2)), 2) : null,
    peakDbfs: peak > 0 ? round(20 * Math.log10(peak), 2) : null,
    clippedSamples,
    dualMono,
  }
}

export function inspectVocalCandidate(mix: ExperimentPcm, stem: ExperimentPcm, captionRanges: readonly { startSec: number; endSec: number }[]) {
  const stemEnvelope = envelope(stem, 0, stem.durationSec)
  const inside: number[] = []
  const outside: number[] = []
  for (const [i, value] of stemEnvelope.entries()) {
    const sec = (i + 0.5) * Math.max(1, Math.round(stem.sampleRate * 0.005)) / stem.sampleRate
    const destination = captionRanges.some((r) => sec >= r.startSec && sec < r.endSec) ? inside : outside
    destination.push(value)
  }
  return {
    formatMatchesMix: sameAudioFormat(mix, stem),
    sampleCountMatchesMix: sameAudioFormat(mix, stem) && mix.frames === stem.frames,
    envelopeAlignmentEstimate: peakCorrelation(envelope(mix, 0, mix.durationSec), stemEnvelope),
    captionAlignedRmsDbfs: rmsDb(inside),
    outsideCaptionRmsDbfs: rmsDb(outside),
    caveat: 'Envelope mede uma estimativa de alinhamento do áudio. Energia fora de legendas pode incluir voz sem transcrição e não quantifica sozinho vazamento instrumental.',
  }
}
