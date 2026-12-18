import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import type { FlowProviderCapabilities } from '../../../../shared/flowVideo'
import { runFfmpegResult } from '../../audio/ffmpeg'
import type {
  FlowDownloadedAssetInfo,
  FlowImageSubmitRequest,
  FlowJobSubmission,
  FlowProvider,
  FlowProviderConnectionStatus,
  FlowProviderJobResult,
  FlowRemoteAssetRef,
  FlowVideoSubmitRequest,
} from './FlowProvider'

type MockJobRecord = {
  externalJobId: string
  kind: 'image' | 'video'
  sceneNumber: number
  prompt: string
  variants: number
  durationSec: number
  aspectRatio: string
  createdAtMs: number
  readyAtMs: number
  shouldFail: boolean
  cancelled: boolean
  sourceImagePath: string | null
  mode: 'image' | 'direct_video' | 'image_to_video'
}

/** Cria um PNG válido mínimo (RGBA) com cor determinística por cena/variante para testes locais sem depender de rede. */
function buildSyntheticPngBuffer(sceneNumber: number, variantIndex: number): Buffer {
  const width = 320
  const height = 180
  const r = (45 + sceneNumber * 47 + variantIndex * 60) % 255
  const g = (90 + sceneNumber * 73 + variantIndex * 35) % 255
  const b = (135 + sceneNumber * 29 + variantIndex * 80) % 255

  const raw = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (1 + width * 4)
    raw[rowOffset] = 0
    for (let x = 0; x < width; x += 1) {
      const px = rowOffset + 1 + x * 4
      const stripe = ((x + y) % 40 < 6) ? 28 : 0
      raw[px] = Math.min(255, r + stripe)
      raw[px + 1] = Math.min(255, g + stripe)
      raw[px + 2] = Math.min(255, b + stripe)
      raw[px + 3] = 255
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const compressed = zlib.deflateSync(raw)

  const makeChunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const typeBuf = Buffer.from(type, 'ascii')
    const crc = zlib.crc32(Buffer.concat([typeBuf, data]))
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc >>> 0, 0)
    return Buffer.concat([len, typeBuf, data, crcBuf])
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ])
}

async function generateSyntheticMp4(
  destPath: string,
  sceneNumber: number,
  durationSec: number,
  sourceImagePath: string | null,
): Promise<boolean> {
  const sec = Math.max(1, Math.min(5, Math.round(durationSec || 2)))
  const colorHex = ['0x18382f', '0x1a3045', '0x3a3020', '0x25313c'][sceneNumber % 4] ?? '0x18382f'
  try {
    const args =
      sourceImagePath && fs.existsSync(sourceImagePath)
        ? [
            '-y',
            '-loop',
            '1',
            '-i',
            sourceImagePath,
            '-t',
            String(sec),
            '-vf',
            'scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2',
            '-c:v',
            'libx264',
            '-pix_fmt',
            'yuv420p',
            '-movflags',
            '+faststart',
            destPath,
          ]
        : [
            '-y',
            '-f',
            'lavfi',
            '-i',
            `color=c=${colorHex}:s=640x360:d=${sec}`,
            '-c:v',
            'libx264',
            '-pix_fmt',
            'yuv420p',
            '-movflags',
            '+faststart',
            destPath,
          ]
    const res = await runFfmpegResult(args, { timeoutMs: 20_000, allowNonZero: true })
    return res.code === 0 && fs.existsSync(destPath) && fs.statSync(destPath).size > 0
  } catch {
    return false
  }
}

/**
 * Provedor de desenvolvimento claramente rotulado como SIMULADO.
 * Nunca se passa por geração real do Google Flow; serve para validar lote,
 * aprovação manual/automática, referências, player e retomada sem consumir créditos.
 */
export class MockFlowProvider implements FlowProvider {
  readonly id = 'mock'
  readonly kind = 'mock' as const
  readonly isMock = true
  readonly label = 'Modo Simulado (Desenvolvimento · Sem créditos)'

  private readonly jobs = new Map<string, MockJobRecord>()
  private readonly delayMs: number
  private readonly skipFfmpeg: boolean

  constructor(options: { delayMs?: number; skipFfmpeg?: boolean } = {}) {
    this.delayMs = Math.max(0, options.delayMs ?? 250)
    this.skipFfmpeg = Boolean(options.skipFfmpeg)
  }

  async getStatus(): Promise<FlowProviderConnectionStatus> {
    return {
      providerId: this.id,
      kind: 'mock',
      label: this.label,
      isMock: true,
      connected: true,
      authenticated: true,
      message: 'Modo de desenvolvimento simulado ativo. Arquivos gerados são apenas protótipos locais.',
    }
  }

  async capabilities(): Promise<FlowProviderCapabilities> {
    return {
      providerId: this.id,
      providerKind: 'mock',
      providerLabel: this.label,
      isMock: true,
      connected: true,
      authenticated: true,
      authHint: 'Modo Simulado (Dev): não consome créditos reais do Google Flow.',
      supportsCancelJob: true,
      maxConcurrency: 3,
      sameProjectImageConcurrency: 3,
      sameProjectVideoConcurrency: 3,
      maxReferenceImages: 6,
      maxReferenceSizeBytes: 20 * 1024 * 1024,
      supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
      supportsPriority: false,
      priorities: ['normal'],
      directVideo: {
        supported: true,
        supportsReferenceImages: true,
        models: [
          {
            id: 'sim-veo-fast',
            label: 'Simulado · Veo 3.1 Fast',
            supportsDirectVideo: true,
            supportsReferenceImages: true,
            durations: [5, 8],
            aspectRatios: ['16:9', '9:16'],
            resolutions: ['720p', '1080p'],
          },
          {
            id: 'sim-veo-quality',
            label: 'Simulado · Veo 3.1 Quality',
            supportsDirectVideo: true,
            supportsReferenceImages: true,
            durations: [5, 8],
            aspectRatios: ['16:9', '9:16'],
            resolutions: ['720p', '1080p'],
          },
        ],
        durations: [5, 8],
        aspectRatios: ['16:9', '9:16'],
        resolutions: ['720p', '1080p'],
      },
      image: {
        supported: true,
        supportsReferenceImages: true,
        models: [
          {
            id: 'sim-imagen',
            label: 'Simulado · Nano Banana 2',
            supportsImage: true,
            supportsReferenceImages: true,
            aspectRatios: ['16:9', '9:16', '1:1'],
            maxImageVariants: 4,
          },
          {
            id: 'sim-nano-banana-pro',
            label: 'Simulado · Nano Banana Pro',
            supportsImage: true,
            supportsReferenceImages: true,
            aspectRatios: ['16:9', '9:16', '1:1'],
            maxImageVariants: 4,
          },
          {
            id: 'sim-imagen-4',
            label: 'Simulado · Imagen 4',
            supportsImage: true,
            supportsReferenceImages: true,
            aspectRatios: ['16:9', '9:16', '1:1'],
            maxImageVariants: 4,
          },
        ],
        aspectRatios: ['16:9', '9:16', '1:1'],
        maxVariants: 4,
      },
      imageToVideo: {
        supported: true,
        models: [
          {
            id: 'sim-i2v',
            label: 'Simulado · Veo 3.1 (Animar Imagem)',
            supportsImageToVideo: true,
            durations: [5, 8],
            aspectRatios: ['16:9', '9:16'],
            resolutions: ['720p', '1080p'],
          },
          {
            id: 'sim-i2v-quality',
            label: 'Simulado · Veo 3.1 Quality (Animar)',
            supportsImageToVideo: true,
            durations: [5, 8],
            aspectRatios: ['16:9', '9:16'],
            resolutions: ['720p', '1080p'],
          },
        ],
        durations: [5, 8],
        aspectRatios: ['16:9', '9:16'],
        resolutions: ['720p', '1080p'],
      },
      discoveredAt: new Date().toISOString(),
      error: null,
    }
  }

  async submitImage(req: FlowImageSubmitRequest): Promise<FlowJobSubmission> {
    const externalJobId = `mock-img-${randomUUID().slice(0, 8)}`
    const now = Date.now()
    this.jobs.set(externalJobId, {
      externalJobId,
      kind: 'image',
      sceneNumber: req.sceneNumber,
      prompt: req.prompt,
      variants: Math.max(1, Math.min(4, req.variants || 1)),
      durationSec: 0,
      aspectRatio: req.settings.aspectRatio || '16:9',
      createdAtMs: now,
      readyAtMs: now + this.delayMs,
      shouldFail: req.prompt.includes('SIMULAR_ERRO'),
      cancelled: false,
      sourceImagePath: null,
      mode: 'image',
    })
    return { externalJobId, acceptedAt: new Date(now).toISOString() }
  }

  async submitVideo(req: FlowVideoSubmitRequest): Promise<FlowJobSubmission> {
    const externalJobId = `mock-vid-${randomUUID().slice(0, 8)}`
    const now = Date.now()
    this.jobs.set(externalJobId, {
      externalJobId,
      kind: 'video',
      sceneNumber: req.sceneNumber,
      prompt: req.prompt,
      variants: 1,
      durationSec: req.settings.durationSec || 5,
      aspectRatio: req.settings.aspectRatio || '16:9',
      createdAtMs: now,
      readyAtMs: now + this.delayMs,
      shouldFail: req.prompt.includes('SIMULAR_ERRO'),
      cancelled: false,
      sourceImagePath: req.sourceImagePath,
      mode: req.mode,
    })
    return { externalJobId, acceptedAt: new Date(now).toISOString() }
  }

  async getJob(externalJobId: string): Promise<FlowProviderJobResult> {
    const job = this.jobs.get(externalJobId)
    if (!job) {
      return {
        externalJobId,
        status: 'failed',
        errorMessage:
          'Job simulado não está mais na memória da sessão (reinício detectado). Confirme para reenviar ou revisar.',
      }
    }
    if (job.cancelled) {
      return { externalJobId, status: 'cancelled' }
    }
    if (Date.now() < job.readyAtMs) {
      return {
        externalJobId,
        status: 'running',
        stageLabel: job.kind === 'image' ? 'Simulando geração de imagem...' : 'Simulando renderização de vídeo...',
      }
    }
    if (job.shouldFail) {
      return {
        externalJobId,
        status: 'failed',
        errorMessage: 'Falha simulada pelo marcador [SIMULAR_ERRO] no prompt.',
      }
    }

    const assets: FlowRemoteAssetRef[] = []
    if (job.kind === 'image') {
      for (let i = 1; i <= job.variants; i += 1) {
        assets.push({
          id: `${externalJobId}-v${i}`,
          uri: `mock://image/${job.sceneNumber}/${i}`,
          mimeType: 'image/png',
          fileName: `sim-cena-${job.sceneNumber}-v${i}.png`,
          metadata: { simulated: true, sceneNumber: job.sceneNumber, variant: i },
        })
      }
    } else {
      assets.push({
        id: `${externalJobId}-v1`,
        uri: `mock://video/${job.sceneNumber}/${job.mode}`,
        mimeType: 'video/mp4',
        fileName: `sim-cena-${job.sceneNumber}.mp4`,
        metadata: {
          simulated: true,
          sceneNumber: job.sceneNumber,
          mode: job.mode,
          sourceImagePath: job.sourceImagePath,
          durationSec: job.durationSec,
        },
      })
    }

    return {
      externalJobId,
      status: 'completed',
      assets,
      creditsUsed: null,
    }
  }

  async downloadAsset(assetRef: FlowRemoteAssetRef, destPath: string): Promise<FlowDownloadedAssetInfo> {
    fs.mkdirSync(path.dirname(destPath), { recursive: true })
    const meta = (assetRef.metadata ?? {}) as Record<string, unknown>
    const sceneNumber = Number(meta.sceneNumber) || 1
    const variant = Number(meta.variant) || 1

    if (assetRef.mimeType.startsWith('image/')) {
      const png = buildSyntheticPngBuffer(sceneNumber, variant)
      fs.writeFileSync(destPath, png)
      return { filePath: destPath, mimeType: 'image/png', fileSize: png.length }
    }

    const sourceImagePath = typeof meta.sourceImagePath === 'string' ? meta.sourceImagePath : null
    const durationSec = Number(meta.durationSec) || 2
    const ok = this.skipFfmpeg
      ? false
      : await generateSyntheticMp4(destPath, sceneNumber, durationSec, sourceImagePath)
    if (!ok) {
      // Fallback mínimo determinístico caso ffmpeg não esteja disponível no ambiente de teste unitário
      const marker = Buffer.from(
        `ATLAS_MOCK_VIDEO_SIMULATED|scene=${sceneNumber}|mode=${String(meta.mode ?? 'direct')}`,
        'utf8',
      )
      fs.writeFileSync(destPath, marker)
    }
    const stat = fs.statSync(destPath)
    return {
      filePath: destPath,
      mimeType: 'video/mp4',
      fileSize: stat.size,
    }
  }

  async cancelJob(externalJobId: string): Promise<boolean> {
    const job = this.jobs.get(externalJobId)
    if (!job) return false
    job.cancelled = true
    return true
  }
}
