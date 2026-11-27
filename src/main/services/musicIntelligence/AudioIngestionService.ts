import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { AudioMetadata } from '../../../shared/musicIntelligence/types'
import { sampleToMs } from '../../../shared/musicIntelligence/types'
import { runFfmpegResult } from '../audio/ffmpeg'

/**
 * Audio Ingestion Service (Seção 4.1 e Seção 5).
 *
 * - Valida o arquivo original sem modificá-lo.
 * - Calcula SHA-256 em streaming para chaveamento de cache em camadas.
 * - Inspeciona metadados reais (formato, codec, sampleRate, canais, bit depth, duração).
 * - Decodifica PCM canônico a partir do áudio original (nunca substitui o original!)
 *   para obter `totalSamplesPerChannel` exato e buffers mono + estéreo para análise acústica.
 */

export interface IngestedAudio {
  sourcePath: string
  audioHash: string
  metadata: AudioMetadata
  monoAnalysis: Float32Array
  leftAnalysis: Float32Array | null
  rightAnalysis: Float32Array | null
  analysisSampleRate: number
  /** Caminho do WAV canônico temporário decodificado do original (quando necessário para exportação exata). */
  canonicalWavPath: string | null
  cleanup: () => void
}

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

export function parseFfmpegAudioHeader(stderr: string): {
  codec: string
  sampleRate: number | null
  channels: number | null
  bitDepth: number | null
} {
  const streamMatch = stderr.match(/Stream #[^\n]*Audio:\s*([^\n]+)/i)
  const line = streamMatch?.[1] ?? ''
  const codec = line.split(/[,\s(]/)[0]?.trim() || 'unknown'
  const srMatch = line.match(/(\d{4,6})\s*Hz/i)
  const sampleRate = srMatch ? Number(srMatch[1]) : null
  let channels: number | null = null
  if (/\bmono\b|\b1 channels\b/i.test(line)) channels = 1
  else if (/\bstereo\b|\b2 channels\b/i.test(line)) channels = 2
  else {
    const chMatch = line.match(/(\d+)\s*channels/i)
    if (chMatch) channels = Number(chMatch[1])
  }
  let bitDepth: number | null = null
  if (/pcm_s24|s24/i.test(line)) bitDepth = 24
  else if (/pcm_s32|pcm_f32|s32|flt/i.test(line)) bitDepth = 32
  else if (/pcm_s16|s16/i.test(line)) bitDepth = 16
  else if (/pcm_u8|u8/i.test(line)) bitDepth = 8
  return { codec, sampleRate, channels, bitDepth }
}

export interface DecodedWavResult {
  sampleRate: number
  channels: number
  bitsPerSample: number
  totalSamplesPerChannel: number
  mono: Float32Array
  left: Float32Array | null
  right: Float32Array | null
  analysisSampleRate: number
}

/** Decodifica WAV PCM (8/16/24/32-bit int ou 32-bit float) gerando mono + L/R na taxa de análise. */
export function decodeWavPcmStereoAndMono(bytes: Uint8Array, targetAnalysisSr = 22050): DecodedWavResult {
  if (bytes.byteLength < 44) throw new Error('Arquivo WAV inválido (< 44 bytes).')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const riff = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!)
  const wave = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!)
  if (riff !== 'RIFF' || wave !== 'WAVE') throw new Error('Cabeçalho RIFF/WAVE ausente.')

  let offset = 12
  let audioFormat = 1
  let channels = 1
  let sampleRate = 44100
  let bitsPerSample = 16
  let dataOffset = 0
  let dataSize = 0

  while (offset + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!)
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (id === 'fmt ') {
      audioFormat = view.getUint16(start, true)
      channels = Math.max(1, view.getUint16(start + 2, true))
      sampleRate = Math.max(8000, view.getUint32(start + 4, true))
      bitsPerSample = Math.max(8, view.getUint16(start + 14, true))
    } else if (id === 'data') {
      dataOffset = start
      dataSize = Math.min(size, bytes.byteLength - start)
      break
    }
    offset = start + size + (size % 2)
  }

  if (!dataSize) throw new Error('Chunk de áudio (data) não encontrado no WAV.')
  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8))
  const frameStride = bytesPerSample * channels
  const totalSamplesPerChannel = Math.floor(dataSize / frameStride)

  const step = sampleRate > targetAnalysisSr * 1.35 ? Math.max(1, Math.round(sampleRate / targetAnalysisSr)) : 1
  const outLen = Math.max(1, Math.ceil(totalSamplesPerChannel / step))
  const mono = new Float32Array(outLen)
  const keepStereo = channels >= 2
  const left = keepStereo ? new Float32Array(outLen) : null
  const right = keepStereo ? new Float32Array(outLen) : null

  const readNorm = (pos: number): number => {
    if (pos + bytesPerSample > bytes.byteLength) return 0
    if (audioFormat === 3 && bitsPerSample === 32) {
      return Math.max(-1, Math.min(1, view.getFloat32(pos, true)))
    }
    if (bitsPerSample === 16) return view.getInt16(pos, true) / 32768
    if (bitsPerSample === 24) {
      let val = bytes[pos]! | (bytes[pos + 1]! << 8) | (bytes[pos + 2]! << 16)
      if (val & 0x800000) val |= ~0xffffff
      return val / 8388608
    }
    if (bitsPerSample === 32) return view.getInt32(pos, true) / 2147483648
    if (bitsPerSample === 8) return (bytes[pos]! - 128) / 128
    return 0
  }

  let outIdx = 0
  for (let frame = 0; frame < totalSamplesPerChannel && outIdx < outLen; frame += step) {
    const base = dataOffset + frame * frameStride
    if (keepStereo) {
      const l = readNorm(base)
      const r = readNorm(base + bytesPerSample)
      left![outIdx] = l
      right![outIdx] = r
      mono[outIdx] = (l + r) * 0.5
    } else {
      mono[outIdx] = readNorm(base)
    }
    outIdx += 1
  }

  return {
    sampleRate,
    channels,
    bitsPerSample,
    totalSamplesPerChannel,
    mono,
    left,
    right,
    analysisSampleRate: Math.max(8000, Math.round(sampleRate / step)),
  }
}

export async function ingestAudioFile(input: {
  sourcePath: string
  keepCanonicalWav?: boolean
  signal?: AbortSignal
}): Promise<IngestedAudio> {
  const resolved = path.resolve(input.sourcePath)
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error('Arquivo de áudio original não encontrado.')
  }
  const stat = fs.statSync(resolved)
  if (stat.size < 64) {
    throw new Error('Arquivo de áudio vazio ou corrompido.')
  }
  if (input.signal?.aborted) throw new Error('Análise cancelada pelo usuário.')

  const ext = path.extname(resolved).replace(/^\./, '').toLowerCase() || 'unknown'
  const [audioHash, probe] = await Promise.all([
    sha256File(resolved),
    runFfmpegResult(['-hide_banner', '-i', resolved], {
      timeoutMs: 30_000,
      allowNonZero: true,
      timeoutMessage: 'FFmpeg demorou demais para inspecionar os metadados do áudio.',
    }),
  ])
  if (input.signal?.aborted) throw new Error('Análise cancelada pelo usuário.')

  const header = parseFfmpegAudioHeader(`${probe.stderr}\n${probe.stdout}`)
  const tempFiles: string[] = []
  const cleanup = () => {
    for (const f of tempFiles) {
      try {
        if (fs.existsSync(f)) fs.rmSync(f, { force: true })
      } catch {
        /* ignore */
      }
    }
  }

  // Se o original já for WAV PCM legível diretamente, evita cópia redundante
  let decoded: DecodedWavResult | null = null
  let canonicalWavPath: string | null = null
  if (ext === 'wav') {
    try {
      const bytes = fs.readFileSync(resolved)
      decoded = decodeWavPcmStereoAndMono(bytes)
      canonicalWavPath = resolved
    } catch {
      decoded = null
    }
  }

  if (!decoded) {
    // Decodifica para WAV PCM temporário preservando sampleRate e canais originais (sem alteração de velocidade/tom)
    const tmpDir = path.join(os.tmpdir(), 'atlas-music-intel')
    fs.mkdirSync(tmpDir, { recursive: true })
    const wavPath = path.join(tmpDir, `canonical-${randomUUID().slice(0, 10)}.wav`)
    tempFiles.push(wavPath)
    const targetSr = header.sampleRate ?? 44100
    const targetCh = Math.min(2, Math.max(1, header.channels ?? 2))

    await runFfmpegResult(
      [
        '-y',
        '-i',
        resolved,
        '-vn',
        '-ar',
        String(targetSr),
        '-ac',
        String(targetCh),
        '-c:a',
        'pcm_s16le',
        wavPath,
      ],
      {
        timeoutMs: 180_000,
        failMessage: 'Falha ao decodificar o áudio original para análise PCM.',
      },
    )
    if (input.signal?.aborted) {
      cleanup()
      throw new Error('Análise cancelada pelo usuário.')
    }
    const bytes = fs.readFileSync(wavPath)
    decoded = decodeWavPcmStereoAndMono(bytes)
    canonicalWavPath = input.keepCanonicalWav ? wavPath : null
    if (!input.keepCanonicalWav) cleanup()
  }

  const metadata: AudioMetadata = {
    durationMs: sampleToMs(decoded.totalSamplesPerChannel, decoded.sampleRate),
    sampleRate: decoded.sampleRate,
    channels: decoded.channels,
    totalSamplesPerChannel: decoded.totalSamplesPerChannel,
    format: ext,
    codec: header.codec !== 'unknown' ? header.codec : `pcm_s${decoded.bitsPerSample}le`,
    bitDepth: header.bitDepth ?? decoded.bitsPerSample,
    fileSizeBytes: stat.size,
  }

  return {
    sourcePath: resolved,
    audioHash,
    metadata,
    monoAnalysis: decoded.mono,
    leftAnalysis: decoded.left,
    rightAnalysis: decoded.right,
    analysisSampleRate: decoded.analysisSampleRate,
    canonicalWavPath,
    cleanup,
  }
}
