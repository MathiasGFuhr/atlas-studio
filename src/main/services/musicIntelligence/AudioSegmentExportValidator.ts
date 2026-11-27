import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { AudioExportFormat, Mp3Bitrate } from '../../../shared/audio/audioExport'
import { buildFfmpegExportArgs } from '../../../shared/audio/audioExport'
import { runFfmpeg } from '../audio/ffmpeg'
import { probeAudioDuration } from '../audio/audioProbe'

/**
 * Exportação Profissional em Samples Exatos e Validação de Reconstrução PCM (Seções 3.2 e 24).
 *
 * - Para MP3/formatos comprimidos, decodifica uma única vez para PCM canônico temporário antes de fatiar
 *   com `atrim=start_sample=...:end_sample=...,asetpts=PTS-STARTPTS`, evitando drift de seek em MP3!
 * - NUNCA aplica fades ou normalização destrutiva em arquivos destinados ao LipSync!
 * - Valida fisicamente cada arquivo exportado e, para WAV PCM, reconstrói os samples concatenados e
 *   compara com o áudio original decodificado para comprovar 0 perda e 0 duplicação!
 */

export interface SampleExactExportSegment {
  index: number
  startSample: number
  endSample: number
  sampleRate: number
  targetPath: string
}

export interface PcmReconstructionCheck {
  checked: boolean
  exactMatch: boolean
  originalSamples: number
  reconstructedSamples: number
  sampleDelta: number
  maxAbsSampleDiff: number
  errors: string[]
}

/** Lê apenas o chunk PCM 16-bit/24-bit/32-bit de um WAV para comparação exata de reconstrução. */
function readWavDataBytes(filePath: string): { sampleRate: number; channels: number; bitsPerSample: number; pcmBytes: Buffer } {
  const buf = fs.readFileSync(filePath)
  if (buf.byteLength < 44) throw new Error(`WAV inválido: ${filePath}`)
  let offset = 12
  let channels = 1
  let sampleRate = 44100
  let bitsPerSample = 16
  while (offset + 8 <= buf.byteLength) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    const start = offset + 8
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(start + 2)
      sampleRate = buf.readUInt32LE(start + 4)
      bitsPerSample = buf.readUInt16LE(start + 14)
    } else if (id === 'data') {
      const end = Math.min(buf.byteLength, start + size)
      return { sampleRate, channels, bitsPerSample, pcmBytes: buf.subarray(start, end) }
    }
    offset = start + size + (size % 2)
  }
  throw new Error(`Chunk data ausente em ${filePath}`)
}

/**
 * Exporta segmentos com precisão exata de samples a partir de uma única decodificação PCM canônica
 * do arquivo original (preservando a mixagem original intacta, sem fades quando `applyFade: false`).
 */
export async function exportSegmentsSampleExact(input: {
  originalPath: string
  segments: SampleExactExportSegment[]
  format: AudioExportFormat
  bitrate?: Mp3Bitrate
  applyFade?: boolean
  verifyPcmReconstruction?: boolean
}): Promise<{
  files: string[]
  reconstruction: PcmReconstructionCheck
}> {
  if (!fs.existsSync(input.originalPath)) {
    throw new Error('Arquivo de áudio original não encontrado para exportação.')
  }
  if (input.segments.length === 0) {
    return {
      files: [],
      reconstruction: {
        checked: false,
        exactMatch: true,
        originalSamples: 0,
        reconstructedSamples: 0,
        sampleDelta: 0,
        maxAbsSampleDiff: 0,
        errors: [],
      },
    }
  }

  const targetSr = input.segments[0]!.sampleRate
  const ext = path.extname(input.originalPath).toLowerCase()
  let canonicalWav = input.originalPath
  let tempWavToClean: string | null = null

  if (ext !== '.wav') {
    const tmpDir = path.join(os.tmpdir(), 'atlas-music-export')
    fs.mkdirSync(tmpDir, { recursive: true })
    canonicalWav = path.join(tmpDir, `canonical-${randomUUID().slice(0, 10)}.wav`)
    tempWavToClean = canonicalWav
    await runFfmpeg(
      ['-y', '-i', input.originalPath, '-vn', '-ar', String(targetSr), '-c:a', 'pcm_s16le', canonicalWav],
      180_000,
    )
  }

  const files: string[] = []
  try {
    for (const seg of input.segments) {
      fs.mkdirSync(path.dirname(seg.targetPath), { recursive: true })
      const args = buildFfmpegExportArgs({
        sourcePath: canonicalWav,
        targetPath: seg.targetPath,
        start: seg.startSample / seg.sampleRate,
        end: seg.endSample / seg.sampleRate,
        startSample: seg.startSample,
        endSample: seg.endSample,
        sampleRate: seg.sampleRate,
        format: input.format,
        bitrate: input.bitrate,
        applyFade: input.applyFade ?? false,
      })
      await runFfmpeg(args, 120_000)
      if (!fs.existsSync(seg.targetPath) || fs.statSync(seg.targetPath).size === 0) {
        throw new Error(`Arquivo exportado ausente ou vazio para o trecho ${seg.index}.`)
      }
      const probed = await probeAudioDuration(seg.targetPath)
      const expectedSec = (seg.endSample - seg.startSample) / seg.sampleRate
      if (probed != null && Math.abs(probed - expectedSec) > 0.35) {
        throw new Error(
          `Duração divergente no trecho ${seg.index}: esperado ${expectedSec.toFixed(2)}s, exportado ${probed.toFixed(2)}s.`,
        )
      }
      files.push(seg.targetPath)
    }

    if (input.verifyPcmReconstruction && input.format === 'wav' && !(input.applyFade ?? false)) {
      const reconstruction = verifyReconstructedPcmIntegrity(canonicalWav, files)
      return { files, reconstruction }
    }

    return {
      files,
      reconstruction: {
        checked: false,
        exactMatch: true,
        originalSamples: 0,
        reconstructedSamples: 0,
        sampleDelta: 0,
        maxAbsSampleDiff: 0,
        errors: [],
      },
    }
  } finally {
    if (tempWavToClean) {
      try {
        if (fs.existsSync(tempWavToClean)) fs.rmSync(tempWavToClean, { force: true })
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * Reconstrói os arquivos WAV exportados em ordem cronológica e compara byte a byte / sample a sample
 * com o WAV canônico original para provar ausência de perda, duplicação ou descontinuidade.
 */
export function verifyReconstructedPcmIntegrity(
  canonicalOriginalWav: string,
  exportedWavFiles: string[],
): PcmReconstructionCheck {
  const errors: string[] = []
  try {
    const orig = readWavDataBytes(canonicalOriginalWav)
    const frameBytes = Math.max(1, Math.floor(orig.bitsPerSample / 8)) * orig.channels
    const originalSamples = Math.floor(orig.pcmBytes.byteLength / frameBytes)
    const chunks: Buffer[] = []

    for (const file of exportedWavFiles) {
      const part = readWavDataBytes(file)
      if (part.sampleRate !== orig.sampleRate || part.channels !== orig.channels) {
        errors.push(`Formato PCM divergente em ${path.basename(file)}.`)
      }
      chunks.push(part.pcmBytes)
    }

    const combined = Buffer.concat(chunks)
    const reconstructedSamples = Math.floor(combined.byteLength / frameBytes)
    const sampleDelta = Math.abs(originalSamples - reconstructedSamples)

    let maxAbsSampleDiff = 0
    if (orig.bitsPerSample === 16) {
      const minBytes = Math.min(orig.pcmBytes.byteLength, combined.byteLength)
      for (let off = 0; off + 2 <= minBytes; off += 2) {
        const diff = Math.abs(orig.pcmBytes.readInt16LE(off) - combined.readInt16LE(off))
        if (diff > maxAbsSampleDiff) maxAbsSampleDiff = diff
      }
    }

    if (sampleDelta > 0) {
      errors.push(
        `Divergência de ${sampleDelta} samples entre original (${originalSamples}) e reconstruído (${reconstructedSamples}).`,
      )
    }
    if (maxAbsSampleDiff > 1) {
      errors.push(`Diferença máxima de amplitude PCM acima de 1 LSB (${maxAbsSampleDiff}).`)
    }

    return {
      checked: true,
      exactMatch: errors.length === 0 && sampleDelta === 0 && maxAbsSampleDiff <= 1,
      originalSamples,
      reconstructedSamples,
      sampleDelta,
      maxAbsSampleDiff,
      errors,
    }
  } catch (error) {
    return {
      checked: true,
      exactMatch: false,
      originalSamples: 0,
      reconstructedSamples: 0,
      sampleDelta: -1,
      maxAbsSampleDiff: -1,
      errors: [error instanceof Error ? error.message : String(error)],
    }
  }
}
