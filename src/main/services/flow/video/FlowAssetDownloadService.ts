import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildFlowDownloadChoices, resolveFlowDownloadPlan, identifyMediaDownloadQuality,
  type FlowDeclaredPlan,
  type FlowAssetDownloadInfo, type FlowDownloadKind, type FlowProjectDownloadOptions,
  type FlowProjectDownloadRequest, type FlowProjectDownloadResult,
} from '../../../../shared/flowAssetDownload'
import type { FlowVideoAsset } from '../../../../shared/flowVideo'
import { flowVideoRepository } from '../../../repositories/flowVideoRepository'
import { projectRepository } from '../../../repositories/projectRepository'
import { extractBinaryImageDimensions } from '../../aiStudio/referenceTransportOptimizer'
import { probeVideo } from '../../media/ffmpegVideo'
import type { FlowPilotHttpProvider } from './FlowPilotHttpProvider'

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.bmp', '.tif', '.tiff'])
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.avi', '.mkv'])
const MIME_EXTENSIONS: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/avif': '.avif', 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' }

export function numberedMediaFiles(folder: string, sceneNumber: number, kind: FlowDownloadKind): string[] {
  if (!fs.existsSync(folder)) return []
  const extensions = kind === 'image' ? IMAGE_EXTENSIONS : VIDEO_EXTENSIONS
  return fs.readdirSync(folder).filter((name) => {
    const parsed = path.parse(name)
    return parsed.name === String(sceneNumber) && extensions.has(parsed.ext.toLowerCase())
  }).map((name) => path.join(folder, name))
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b)
}

/** Nunca remove a cópia interna da cena nem substitui arquivos do usuário sem confirmação. */
export function saveNumberedFlowMedia(input: {
  source: string; mimeType: string; projectRoot: string; sceneNumber: number; kind: FlowDownloadKind; replaceExisting?: boolean
  onBackupsCommitted?: (moved: ReadonlyArray<{ from: string; to: string }>) => void
}): string {
  if (!Number.isSafeInteger(input.sceneNumber) || input.sceneNumber < 1) throw new Error('Número de cena inválido.')
  const folder = input.kind === 'video' ? path.join(input.projectRoot, 'videos') : input.projectRoot
  fs.mkdirSync(folder, { recursive: true })
  const ext = MIME_EXTENSIONS[input.mimeType.toLowerCase().split(';')[0]!] ?? path.extname(input.source).toLowerCase()
  if (!(input.kind === 'image' ? IMAGE_EXTENSIONS : VIDEO_EXTENSIONS).has(ext)) throw new Error('Formato de mídia não suportado para download.')
  const dest = path.join(folder, `${input.sceneNumber}${ext}`)
  const collisions = numberedMediaFiles(folder, input.sceneNumber, input.kind).filter((file) => !samePath(file, input.source))
  if (samePath(input.source, dest) && collisions.length === 0) return dest
  if (collisions.length && !input.replaceExisting) throw new Error(`Já existe mídia com o número ${input.sceneNumber}. Confirme a substituição para continuar.`)
  if (collisions.some((file) => !fs.lstatSync(file).isFile())) throw new Error('O destino contém um arquivo especial. Renomeie-o manualmente antes de baixar.')
  const staging = path.join(folder, `.atlas-download-${randomUUID()}.part`)
  const moved: Array<{ from: string; to: string }> = []
  const backupFolder = path.join(input.projectRoot, 'flow-videos', 'download-backups', randomUUID())
  try {
    fs.copyFileSync(input.source, staging, fs.constants.COPYFILE_EXCL)
    // Guardamos versões substituídas, inclusive se o formato anterior era diferente.
    if (collisions.length) {
      fs.mkdirSync(backupFolder, { recursive: true })
      for (const file of collisions) {
        const backup = path.join(backupFolder, path.basename(file))
        fs.renameSync(file, backup)
        moved.push({ from: file, to: backup })
      }
    }
    if (!samePath(input.source, dest)) {
      // Link de um arquivo completo, no mesmo disco, falha caso outro processo tenha criado o destino.
      try { fs.linkSync(staging, dest) }
      catch (error) {
        // Unidades externas sem suporte a hard links (FAT/exFAT).
        if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
        fs.copyFileSync(staging, dest, fs.constants.COPYFILE_EXCL)
      }
    }
  } catch (error) {
    for (const file of moved.reverse()) {
      if (!fs.existsSync(file.from)) fs.renameSync(file.to, file.from)
    }
    throw error
  } finally {
    fs.rmSync(staging, { force: true })
  }
  input.onBackupsCommitted?.(moved)
  return dest
}

async function readDimensions(filePath: string, kind: FlowDownloadKind): Promise<{ width: number | null; height: number | null }> {
  try {
    if (kind === 'image') return extractBinaryImageDimensions(fs.readFileSync(filePath))
    const video = await probeVideo(filePath)
    return { width: video.width, height: video.height }
  } catch { return { width: null, height: null } }
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

type DownloadRecord = {
  asset: FlowVideoAsset; info: FlowAssetDownloadInfo; projectRoot: string; mediaId: string | null; flowProjectId: string | null
}

export class FlowAssetDownloadService {
  private activeDestinations = new Set<string>()
  constructor(private readonly provider: FlowPilotHttpProvider) {}

  private async load(assetIds: string[], declaredPlan?: FlowDeclaredPlan | null): Promise<{ planName: string | null; planSource: FlowProjectDownloadOptions['planSource']; records: DownloadRecord[] }> {
    if (!Array.isArray(assetIds) || !assetIds.length || assetIds.length > 500 || assetIds.some((id) => typeof id !== 'string' || !id.trim())) throw new Error('Selecione os arquivos do projeto para baixar.')
    const assets = [...new Set(assetIds)].map((assetId) => {
      const asset = flowVideoRepository.getAsset(assetId)
      if (!asset || !fs.existsSync(asset.filePath)) throw new Error('Arquivo da cena não encontrado no Atlas.')
      const scene = flowVideoRepository.getScene(asset.sceneId)
      const batch = flowVideoRepository.getBatch(asset.batchId)
      const project = projectRepository.get(asset.projectId)
      if (!scene || !batch || !project?.projectFolderPath || !fs.existsSync(project.projectFolderPath) || !fs.statSync(project.projectFolderPath).isDirectory()) throw new Error('Configure a pasta do projeto do Flow antes de baixar.')
      const job = scene.jobs.find((candidate) => candidate.id === asset.jobId)
      const kind: FlowDownloadKind = asset.kind === 'generated_image' ? 'image' : 'video'
      const mediaId = !asset.isMock && (job?.providerId === 'flowpilot' || job?.providerId === 'atlas_flow') ? stringValue(asset.metadata.mediaId) : null
      const flowProjectId = stringValue(asset.metadata.flowProjectId) ?? stringValue(asset.metadata.downloadFromProject) ?? stringValue(batch.flowProjectId)
      const model = stringValue(asset.metadata.modelUsed) ?? (kind === 'image' ? scene.settings.imageModel : scene.settings.videoModel)
      return { asset, sceneNumber: scene.sceneNumber, kind, projectRoot: project.projectFolderPath, mediaId, flowProjectId, model }
    })
    if (new Set(assets.map((item) => item.asset.projectId)).size !== 1) throw new Error('Selecione mídias de apenas um projeto por vez.')
    if (new Set(assets.map((item) => `${item.kind}:${item.sceneNumber}`)).size !== assets.length) throw new Error('Selecione apenas uma versão de imagem e de vídeo por cena.')
    if (assets.some((item) => item.mediaId && item.flowProjectId)) await this.provider.getCredits(false).catch(() => null)
    const { plan, planName, planSource } = resolveFlowDownloadPlan(this.provider.getKnownAccountPlanName(), declaredPlan)
    const records: DownloadRecord[] = []
    for (const item of assets) {
      const dims = await readDimensions(item.asset.filePath, item.kind)
      const savedQuality = identifyMediaDownloadQuality(item.kind, dims.width, dims.height)
      const nativeWidth = typeof item.asset.metadata.nativeWidth === 'number' ? item.asset.metadata.nativeWidth : null
      const nativeHeight = typeof item.asset.metadata.nativeHeight === 'number' ? item.asset.metadata.nativeHeight : null
      const nativeQuality = identifyMediaDownloadQuality(item.kind, nativeWidth, nativeHeight) ??
        (item.asset.metadata.upgradedTo4k || savedQuality === '8k' || savedQuality === '4k' || (item.kind === 'video' && savedQuality === '1080p') ? null : savedQuality)
      const folder = item.kind === 'image' ? item.projectRoot : path.join(item.projectRoot, 'videos')
      const existingPaths = numberedMediaFiles(folder, item.sceneNumber, item.kind)
      records.push({ ...item, info: {
        assetId: item.asset.id, sceneNumber: item.sceneNumber, kind: item.kind, model: item.model,
        resolution: dims.width && dims.height ? `${dims.width} × ${dims.height}` : null,
        destinationFolder: folder, existingFiles: existingPaths.map((file) => path.basename(file)),
        currentNumberedFile: existingPaths.filter(file => samePath(file, item.asset.filePath)).map(file => path.basename(file))[0] ?? null,
        approvalStatus: item.asset.approvalStatus,
        previewOnly: item.asset.metadata.previewOnly === true,
        choices: buildFlowDownloadChoices({ kind: item.kind, model: item.model, plan,
          savedQuality, nativeQuality, previewOnly: item.asset.metadata.previewOnly === true, remoteAvailable: Boolean(item.mediaId && item.flowProjectId) }),
      } })
    }
    return { planName, planSource, records }
  }

  async getOptions(assetIds: string[], declaredPlan?: FlowDeclaredPlan | null): Promise<FlowProjectDownloadOptions> {
    const { planName, planSource, records } = await this.load(assetIds, declaredPlan)
    return { planName, planSource, items: records.map((record) => record.info) }
  }

  async download(input: FlowProjectDownloadRequest): Promise<FlowProjectDownloadResult> {
    const { records, planName } = await this.load(input.assetIds, input.declaredPlan)
    if (input.requireUltra && resolveFlowDownloadPlan(planName, input.declaredPlan).plan !== 'ultra') throw new Error('O download de lote em 4K requer Google AI Ultra.')
    const jobs = records.map((record) => {
      if (record.info.kind === 'image' && record.asset.approvalStatus !== 'approved') throw new Error(`Aprove a imagem da cena ${record.info.sceneNumber} antes de baixar.`)
      const quality = record.info.kind === 'image' ? input.imageQuality : input.videoQuality
      const option = record.info.choices.find((choice) => choice.quality === quality)
      if (!option) throw new Error(`Resolução indisponível para a cena ${record.info.sceneNumber} no modelo/plano atual.`)
      if (option.requiresCreditConfirmation && input.confirmedPaidUpscale !== true) throw new Error('Confirme o possível consumo de créditos antes de ampliar o vídeo.')
      if (numberedMediaFiles(record.info.destinationFolder, record.info.sceneNumber, record.info.kind).some(file => !samePath(file, record.asset.filePath) || Boolean(option.remoteQuality)) && input.replaceExisting !== true) throw new Error(`Já existe mídia com o número ${record.info.sceneNumber}. Confirme a substituição.`)
      const key = `${path.resolve(record.info.destinationFolder).toLowerCase()}:${record.info.sceneNumber}`
      if (this.activeDestinations.has(key)) throw new Error('Já existe um download em andamento para este número.')
      return { record, option, key }
    })
    for (const job of jobs) this.activeDestinations.add(job.key)
    const exportedFiles: string[] = []
    try {
      for (const { record, option } of jobs) {
        let downloadedPath = record.asset.filePath
        let mimeType = record.asset.mimeType
        const tempDir = option.remoteQuality ? fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-download-')) : null
        try {
          if (option.remoteQuality && tempDir) {
            const result = await this.provider.downloadExistingMedia(record.mediaId!, record.flowProjectId!, path.join(tempDir, 'media'), option.remoteQuality, { timeoutMs: 600_000 })
            downloadedPath = result.filePath
            mimeType = result.mimeType
            if (option.quality !== 'original') {
              const dims = await readDimensions(downloadedPath, record.info.kind)
              if (identifyMediaDownloadQuality(record.info.kind, dims.width, dims.height) !== option.quality) {
                throw new Error(`O Flow não retornou ${option.label}. Nenhum arquivo foi substituído; confira a disponibilidade no Flow/FlowPilot.`)
              }
            }
          }
          if (record.info.kind === 'image' && flowVideoRepository.getAsset(record.asset.id)?.approvalStatus !== 'approved') {
            throw new Error('A aprovação da imagem foi alterada durante o download. Nenhum arquivo final será salvo.')
          }
          const finalPath = saveNumberedFlowMedia({ source: downloadedPath, mimeType, projectRoot: record.projectRoot,
            sceneNumber: record.info.sceneNumber, kind: record.info.kind, replaceExisting: input.replaceExisting === true,
            onBackupsCommitted: moved => {
              // A mídia arquivada continua acessível pela versão original no Atlas.
              for (const asset of flowVideoRepository.listProjectAssets(record.asset.projectId)) {
                const archived = moved.find(file => samePath(file.from, asset.filePath))
                if (archived) flowVideoRepository.updateAssetMediaFile({
                  assetId: asset.id, filePath: archived.to, mimeType: asset.mimeType, fileSize: asset.fileSize ?? fs.statSync(archived.to).size,
                })
              }
            },
          })
          exportedFiles.push(finalPath)
          if (record.info.kind === 'image') {
            flowVideoRepository.updateAssetMediaFile({
              assetId: record.asset.id, filePath: finalPath, mimeType, fileSize: fs.statSync(finalPath).size,
              metadataPatch: { previewOnly: false, downloadedQuality: option.quality, finalDownloadedAt: new Date().toISOString() },
            })
          }
        } finally { if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true }) }
      }
      return { exportedFiles }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`${exportedFiles.length ? `${exportedFiles.length} arquivo(s) já salvo(s). ` : ''}${message}`)
    } finally { for (const job of jobs) this.activeDestinations.delete(job.key) }
  }
}
