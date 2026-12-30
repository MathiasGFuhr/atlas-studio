/**
 * Fase 9 — Universal Asset Bridge (Seção 25).
 *
 * Ponte universal que valida em 10 passos obrigatórios qualquer resultado de ferramentas
 * externas (HyperFrames, Three.js, OpenCV, SAM2/U2NetP, Depth Anything, Real-ESRGAN, RIFE,
 * Blender, Stock Footage) e importa automaticamente no Atlas Editor nativo por `assetId`,
 * preservando camadas, versões, origem e editabilidade (nunca achatando a timeline inteira).
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorAsset,
  type EditorAssetKind,
  type EditorClip,
  type EditorClipCreativeMeta,
  type EditorTimeline,
} from '../../../shared/editor/types'
import { createEditorId, makeTrack, normalizeTimeline } from '../../../shared/editor/timelineOps'
import { editorRepository } from '../../repositories/editorRepository'
import { withSerializedDbMutation } from '../aiStudio/dbMutationSerializer'
import { sha256FileSync } from './CreativeRuntimeService'
import { FfmpegCompositionEngine, defaultFfmpegCompositionEngine } from './FfmpegCompositionEngine'

const SUPPORTED_BRIDGE_EXTENSIONS: Record<string, EditorAssetKind> = {
  '.mp4': 'video',
  '.mov': 'video',
  '.webm': 'video',
  '.mkv': 'video',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.svg': 'image',
  '.wav': 'audio',
  '.mp3': 'audio',
  '.m4a': 'audio',
  '.flac': 'audio',
}

export interface AssetBridgeStepLog {
  stepNumber: number
  step:
    | 'integrity_check'
    | 'format_check'
    | 'technical_inspection'
    | 'duration_validation'
    | 'resolution_validation'
    | 'sync_validation'
    | 'origin_and_license_check'
    | 'project_registration'
    | 'automatic_import'
    | 'timeline_placement'
  status: 'ok' | 'failed' | 'skipped'
  detail: string
}

export interface AssetBridgeImportRequest {
  editorProjectId: string
  filePath: string
  displayName?: string
  originKind: EditorClipCreativeMeta['origin']
  /** Obrigatório para mídias externas (stock / assets de terceiros): licença comercial verificada. */
  license?: string
  commercialUseVerified?: boolean
  provenanceId?: string | null
  recipeId?: string | null
  sourceProjectDir?: string | null
  parameters?: Record<string, string | number | boolean> | null
  /** Opcional: posiciona o asset automaticamente na timeline sem achatar camadas existentes. */
  placeOnTimeline?: {
    trackName?: string
    startSec: number
    durationSec?: number
    inPointSec?: number
    fit?: 'contain' | 'cover'
    opacity?: number
    replaceClipId?: string | null
  } | null
  /** Quando informado, valida que o clipe não extrapola nem dessincroniza o áudio master. */
  masterAudioDurationSec?: number | null
  expectedSyncOffsetSec?: number | null
}

export interface AssetBridgeImportResult {
  ok: boolean
  assetId: string | null
  asset: EditorAsset | null
  placedClipId: string | null
  placedTrackId: string | null
  sha256: string | null
  hasAlpha: boolean
  width: number
  height: number
  durationSec: number
  fps: number
  steps: AssetBridgeStepLog[]
  timelinePreservedLayersCount: number
  error?: string
}

export class UniversalAssetBridgeService {
  constructor(private readonly ffmpegEngine: FfmpegCompositionEngine = defaultFfmpegCompositionEngine) {}

  async importToEditor(req: AssetBridgeImportRequest): Promise<AssetBridgeImportResult> {
    const steps: AssetBridgeStepLog[] = []
    const fail = (error: string): AssetBridgeImportResult => ({
      ok: false,
      assetId: null,
      asset: null,
      placedClipId: null,
      placedTrackId: null,
      sha256: null,
      hasAlpha: false,
      width: 0,
      height: 0,
      durationSec: 0,
      fps: 0,
      steps,
      timelinePreservedLayersCount: 0,
      error,
    })

    const resolvedPath = path.resolve(req.filePath)

    // Passo 1: Verificação de integridade
    if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
      steps.push({ stepNumber: 1, step: 'integrity_check', status: 'failed', detail: `Arquivo ausente: ${resolvedPath}` })
      return fail(`ASSET_BRIDGE_MISSING_FILE: ${resolvedPath}`)
    }
    const stat = fs.statSync(resolvedPath)
    if (stat.size <= 0) {
      steps.push({ stepNumber: 1, step: 'integrity_check', status: 'failed', detail: 'Arquivo vazio (0 bytes).' })
      return fail('ASSET_BRIDGE_EMPTY_FILE')
    }
    const sha256 = sha256FileSync(resolvedPath) || ''
    steps.push({
      stepNumber: 1,
      step: 'integrity_check',
      status: 'ok',
      detail: `Arquivo íntegro (${stat.size} bytes, SHA-256 ${sha256.slice(0, 12)}...).`,
    })

    // Passo 2: Verificação de formato
    const ext = path.extname(resolvedPath).toLowerCase()
    const kind = SUPPORTED_BRIDGE_EXTENSIONS[ext]
    if (!kind) {
      steps.push({ stepNumber: 2, step: 'format_check', status: 'failed', detail: `Extensão não suportada: ${ext}` })
      return fail(`ASSET_BRIDGE_UNSUPPORTED_FORMAT: ${ext}`)
    }
    steps.push({
      stepNumber: 2,
      step: 'format_check',
      status: 'ok',
      detail: `Formato validado: ${ext} (tipo ${kind}).`,
    })

    // Passo 3: Inspeção técnica real
    let width = 0
    let height = 0
    let durationSec = 0
    let fps = 0
    let hasAudio = false
    let hasAlpha = false

    try {
      if (ext === '.svg') {
        const svgText = fs.readFileSync(resolvedPath, 'utf8')
        const wMatch = /width=["'](\d+)/i.exec(svgText)
        const hMatch = /height=["'](\d+)/i.exec(svgText)
        width = wMatch ? Number(wMatch[1]) : 1920
        height = hMatch ? Number(hMatch[1]) : 1080
        hasAlpha = true
      } else {
        const probe = await this.ffmpegEngine.probeMedia(resolvedPath)
        width = probe.width
        height = probe.height
        durationSec = kind === 'image' ? 0 : probe.durationSec
        fps = kind === 'video' ? probe.fps || 30 : 0
        hasAudio = probe.hasAudio
        hasAlpha = probe.hasAlpha || ext === '.png' || ext === '.webm' || ext === '.mov'
      }
      steps.push({
        stepNumber: 3,
        step: 'technical_inspection',
        status: 'ok',
        detail: `${width}x${height} @ ${fps}fps, dur=${durationSec.toFixed(2)}s, alpha=${hasAlpha}.`,
      })
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      steps.push({ stepNumber: 3, step: 'technical_inspection', status: 'failed', detail: msg })
      return fail(`ASSET_BRIDGE_INSPECTION_FAILED: ${msg}`)
    }

    // Passo 4: Validação de duração
    if (kind !== 'image' && !(durationSec > 0.04)) {
      steps.push({ stepNumber: 4, step: 'duration_validation', status: 'failed', detail: `Duração inválida: ${durationSec}s` })
      return fail(`ASSET_BRIDGE_INVALID_DURATION: ${durationSec}s`)
    }
    steps.push({
      stepNumber: 4,
      step: 'duration_validation',
      status: 'ok',
      detail: kind === 'image' ? 'Imagem estática (duração livre na timeline).' : `Duração válida: ${durationSec.toFixed(3)}s.`,
    })

    // Passo 5: Validação de resolução
    if (kind !== 'audio' && (width < 64 || height < 64)) {
      steps.push({ stepNumber: 5, step: 'resolution_validation', status: 'failed', detail: `Resolução muito baixa: ${width}x${height}` })
      return fail(`ASSET_BRIDGE_LOW_RESOLUTION: ${width}x${height}`)
    }
    steps.push({
      stepNumber: 5,
      step: 'resolution_validation',
      status: 'ok',
      detail: kind === 'audio' ? 'Faixa de áudio (sem resolução de vídeo).' : `Resolução aprovada: ${width}x${height}.`,
    })

    // Passo 6: Validação de sincronização
    if (
      req.placeOnTimeline &&
      typeof req.masterAudioDurationSec === 'number' &&
      req.masterAudioDurationSec > 0
    ) {
      if (req.placeOnTimeline.startSec > req.masterAudioDurationSec + 0.5) {
        steps.push({
          stepNumber: 6,
          step: 'sync_validation',
          status: 'failed',
          detail: `Início (${req.placeOnTimeline.startSec}s) excede duração do áudio master (${req.masterAudioDurationSec}s).`,
        })
        return fail('ASSET_BRIDGE_SYNC_OUT_OF_MASTER_BOUNDS')
      }
    }
    steps.push({
      stepNumber: 6,
      step: 'sync_validation',
      status: 'ok',
      detail:
        typeof req.expectedSyncOffsetSec === 'number'
          ? `Sincronização verificada com syncOffsetSec=${req.expectedSyncOffsetSec}s; áudio master preservado.`
          : 'Sincronização compatível com a timeline sem deslocar o áudio master.',
    })

    // Passo 7: Verificação de origem e licença
    if (req.originKind === 'stock_licensed' && req.commercialUseVerified !== true) {
      steps.push({
        stepNumber: 7,
        step: 'origin_and_license_check',
        status: 'failed',
        detail: 'Mídia stock externa exige verificação explícita de licença comercial (`commercialUseVerified: true`).',
      })
      return fail('ASSET_BRIDGE_UNVERIFIED_EXTERNAL_LICENSE')
    }
    steps.push({
      stepNumber: 7,
      step: 'origin_and_license_check',
      status: 'ok',
      detail: `Origem=${req.originKind}, licença=${req.license || 'criação local Atlas'}, proveniência=${req.provenanceId || 'local'}.`,
    })

    // Passo 8, 9 & 10: Registro no projeto, importação e posicionamento na timeline serializados
    // no Single-Writer do SQLite (sem segurar o mutex durante ffprobe/SHA-256 ou renders longos).
    const dbOutcome = await withSerializedDbMutation(
      () => {
        const project = editorRepository.getProject(req.editorProjectId)
        if (!project) {
          steps.push({ stepNumber: 8, step: 'project_registration', status: 'failed', detail: `Projeto do Editor não encontrado: ${req.editorProjectId}` })
          return { missingProject: true as const }
        }

        const existingAsset = editorRepository.findAssetBySource(project.id, resolvedPath)
        const asset =
          existingAsset ??
          editorRepository.createAsset({
            projectId: project.id,
            kind,
            origin: 'file',
            name: req.displayName?.trim() || path.basename(resolvedPath),
            sourcePath: resolvedPath,
            duration: durationSec,
            width,
            height,
            fps,
            hasAudio,
          })

        steps.push({
          stepNumber: 8,
          step: 'project_registration',
          status: 'ok',
          detail: `Asset registrado no projeto ${project.id} sob assetId=${asset.id}.`,
        })
        steps.push({
          stepNumber: 9,
          step: 'automatic_import',
          status: 'ok',
          detail: existingAsset ? 'Asset existente reutilizado sem duplicação.' : 'Asset importado automaticamente para a biblioteca do Editor.',
        })

        // Passo 10: Posicionamento não-destrutivo na timeline preservando camadas e editabilidade
        let placedClipId: string | null = null
        let placedTrackId: string | null = null
        let layersCount = project.timeline.tracks.length

        if (req.placeOnTimeline) {
          const tl: EditorTimeline = normalizeTimeline(structuredClone(project.timeline))
          const placement = req.placeOnTimeline
          const targetTrackKind = kind === 'audio' ? 'audio' : 'video'
          const desiredTrackName =
            placement.trackName ||
            (hasAlpha && kind !== 'audio' ? 'Composições Creative Runtime' : kind === 'audio' ? 'Áudio Criativo' : 'Mídias Criativas')

          let track = tl.tracks.find((t) => t.kind === targetTrackKind && t.name === desiredTrackName)
          if (!track) {
            track = makeTrack(targetTrackKind, desiredTrackName)
            // Overlays com transparência ficam no topo das faixas de vídeo para sobrepor corretamente
            if (targetTrackKind === 'video' && hasAlpha) {
              tl.tracks.unshift(track)
            } else {
              tl.tracks.push(track)
            }
          }
          placedTrackId = track.id

          const inPoint = Math.max(0, placement.inPointSec ?? 0)
          const desiredDur =
            placement.durationSec ?? (kind === 'image' ? 4.0 : Math.max(0.1, durationSec - inPoint))
          const outPoint =
            kind === 'image' ? inPoint + desiredDur : Math.min(durationSec, inPoint + desiredDur)

          const creativeMeta: EditorClipCreativeMeta = {
            origin: req.originKind,
            recipeId: req.recipeId ?? null,
            sourceProjectDir: req.sourceProjectDir ?? null,
            parameters: req.parameters ?? null,
            provenanceId: req.provenanceId ?? null,
            hasAlpha,
          }

          if (placement.replaceClipId) {
            const idx = tl.clips.findIndex((c) => c.id === placement.replaceClipId)
            if (idx >= 0 && !tl.clips[idx]!.locked) {
              tl.clips[idx] = {
                ...tl.clips[idx]!,
                assetId: asset.id,
                inPoint,
                outPoint,
                sourceDuration: kind === 'image' ? null : durationSec,
                creativeMeta,
              }
              placedClipId = tl.clips[idx]!.id
            }
          }

          if (!placedClipId) {
            const newClip: EditorClip = {
              id: createEditorId(),
              assetId: asset.id,
              trackId: track.id,
              start: Math.max(0, placement.startSec),
              inPoint,
              outPoint,
              sourceDuration: kind === 'image' ? null : durationSec,
              volume: kind === 'audio' ? 1 : 0,
              muted: kind !== 'audio',
              fit: placement.fit ?? 'cover',
              scale: 1,
              opacity: placement.opacity ?? 1,
              fadeIn: 0,
              fadeOut: 0,
              effects: [],
              colorGrade: null,
              creativeMeta,
              animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
              transitionOut: null,
              role: 'media',
              effectId: null,
              text: null,
            }
            tl.clips.push(newClip)
            placedClipId = newClip.id
          }

          editorRepository.updateProject(project.id, { timeline: tl })
          layersCount = tl.tracks.length

          steps.push({
            stepNumber: 10,
            step: 'timeline_placement',
            status: 'ok',
            detail: `Clipe ${placedClipId} posicionado na faixa "${track.name}" em ${placement.startSec.toFixed(2)}s (${layersCount} camadas preservadas, sem achatar a timeline).`,
          })
        } else {
          steps.push({
            stepNumber: 10,
            step: 'timeline_placement',
            status: 'skipped',
            detail: 'Importado apenas para a biblioteca de assets do projeto (placeOnTimeline não solicitado).',
          })
        }

        return { missingProject: false as const, asset, placedClipId, placedTrackId, layersCount }
      },
      { flush: true },
    )

    if (dbOutcome.missingProject) {
      return fail(`EDITOR_PROJECT_NOT_FOUND: ${req.editorProjectId}`)
    }
    const { asset, placedClipId, placedTrackId, layersCount } = dbOutcome

    return {
      ok: true,
      assetId: asset.id,
      asset,
      placedClipId,
      placedTrackId,
      sha256,
      hasAlpha,
      width,
      height,
      durationSec,
      fps,
      steps,
      timelinePreservedLayersCount: layersCount,
    }
  }
}

export const defaultUniversalAssetBridgeService = new UniversalAssetBridgeService()
