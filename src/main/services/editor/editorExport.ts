import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolveCreativeRuntimePaths } from '../creativeRuntime/runtimePaths'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { runFfmpegResult } from '../audio/ffmpeg'
import { ffmpegProgressPercent, parseFfmpegProgressTime } from '../media/ffmpegParse'
import { logger } from '../logging/logger'
import { editorRepository } from '../../repositories/editorRepository'
import { buildEditorExportPlan, type EditorExportAssetInput } from '../../../shared/editor/exportPlan'
import {
  buildClipCutExportItems,
  buildClipCutFfmpegArgs,
  type ClipCutExportAssetInput,
} from '../../../shared/editor/clipCutExportPlan'
import {
  EDITOR_EFFECT_ASSET_PREFIX,
  EDITOR_PLACEHOLDER_ASSET_PREFIX,
  EDITOR_TEXT_ASSET_PREFIX,
  isEffectClip,
  isMotionTextClip,
  isPlaceholderClip,
  isTextClip,
} from '../../../shared/editor/timelineOps'
import {
  editorOutputSize,
  type EditorExportClipsResult,
  type EditorExportFormat,
  type EditorExportResolution,
  type EditorTimeline,
} from '../../../shared/editor/types'
import { renderTimelineMotionOverlays } from './motionTitleExportRenderer'
import { reserveDeliveryPath } from '../storage/editorExportStorage'

/** Acima disso o grafo vai para arquivo: a linha de comando do Windows tem limite de ~32k. */
const INLINE_FILTER_LIMIT = 6000

export function resolveDefaultDrawtextFontFile(): string | null {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'segoeui.ttf'),
          path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'arial.ttf'),
          path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'calibri.ttf'),
        ]
      : [
          '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
          '/System/Library/Fonts/Supplemental/Arial.ttf',
        ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

export function resolveDrawtextFontFiles(): Record<string, string> {
  const licensedName = 'InstrumentSerif-Regular.ttf'
  const distAssets = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist/assets')
  const appDistAssets = path.join(process.cwd(), 'dist', 'assets')
  const bundled = [distAssets, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/assets'), appDistAssets].flatMap((dir) => {
    try { return fs.readdirSync(dir).filter((file) => /^InstrumentSerif-Regular-[\w-]+\.ttf$/i.test(file)).map((file) => path.join(dir, file)) }
    catch { return [] }
  })
  const licensed = [path.join(resolveCreativeRuntimePaths().fontsDir, licensedName),
    path.join(process.cwd(), 'src', 'renderer', 'assets', 'fonts', 'instrument-serif', licensedName), ...bundled].find((file) => fs.existsSync(file))
  const prepared: Record<string, string> = licensed ? { 'instrument serif': licensed } : {}
  if (process.platform !== 'win32') return prepared
  const dir = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts')
  const files = { 'segoe ui': 'segoeui.ttf', arial: 'arial.ttf', georgia: 'georgia.ttf',
    'times new roman': 'times.ttf', 'courier new': 'cour.ttf', verdana: 'verdana.ttf', 'trebuchet ms': 'trebuc.ttf' }
  return { ...prepared, ...Object.fromEntries(Object.entries(files).map(([family, file]) => [family, path.join(dir, file)]).filter(([, file]) => fs.existsSync(file))) }
}

/** Retorna o próximo caminho disponível no formato `short 01.mp4`, `short 02.mp4`, etc. */
export function nextShortOutputPath(folderPath: string): string {
  const dir = path.resolve(folderPath)
  fs.mkdirSync(dir, { recursive: true })
  for (let index = 1; index < 10_000; index += 1) {
    const candidate = path.join(dir, `short ${String(index).padStart(2, '0')}.mp4`)
    if (!fs.existsSync(candidate)) return candidate
  }
  return path.join(dir, `short ${Date.now()}.mp4`)
}

export async function exportEditorProject(input: {
  projectId: string
  outputPath: string
  resolution: EditorExportResolution
  format?: EditorExportFormat
  onProgress: (percent: number, detailMessage?: string) => void
  timelineOverride?: EditorTimeline
  skipSetLastExport?: boolean
  videoOnly?: boolean
  maxQuality?: boolean
  /** Somente prévias parciais/proxies de draft podem ignorar placeholders não resolvidos (T40 / P11 §17.1). */
  allowPlaceholdersForPreview?: boolean
}): Promise<string> {
  const project = editorRepository.getProject(input.projectId)
  if (!project) throw new Error('Projeto de edição não encontrado.')
  const timeline = input.timelineOverride ?? project.timeline

  if (!input.allowPlaceholdersForPreview) {
    const unresolvedPlaceholders = timeline.clips.filter(
      (clip) => isPlaceholderClip(clip) || clip.assetId.startsWith(EDITOR_PLACEHOLDER_ASSET_PREFIX),
    )
    if (unresolvedPlaceholders.length > 0) {
      const sample = unresolvedPlaceholders
        .slice(0, 5)
        .map((c) => {
          const label = c.aiSlot?.editorialReservationId || c.aiSlot?.sceneId || c.assetId
          const end = Number((c.start + Math.max(0, c.outPoint - c.inPoint)).toFixed(2))
          return `${label} (${c.start.toFixed(2)}s–${end.toFixed(2)}s)`
        })
        .join(', ')
      throw new Error(
        `EXPORT_BLOCKED_UNRESOLVED_PLACEHOLDERS: A exportação final não permite placeholders/reservas editoriais não resolvidos (${unresolvedPlaceholders.length} pendente(s): ${sample}${unresolvedPlaceholders.length > 5 ? '…' : ''}). Resolva os intervalos no Editor antes de exportar.`,
      )
    }
  }

  const assets: Record<string, EditorExportAssetInput> = {}
  const missing: string[] = []
  const used = new Set(
    timeline.clips
      .filter(
        (clip) =>
          !isEffectClip(clip) &&
          !isTextClip(clip) &&
          !isPlaceholderClip(clip) &&
          !clip.assetId.startsWith(EDITOR_EFFECT_ASSET_PREFIX) &&
          !clip.assetId.startsWith(EDITOR_TEXT_ASSET_PREFIX) &&
          !clip.assetId.startsWith(EDITOR_PLACEHOLDER_ASSET_PREFIX),
      )
      .map((clip) => clip.assetId),
  )
  for (const mark of timeline.watermarks) {
    if (mark.assetId) used.add(mark.assetId)
  }
  for (const asset of editorRepository.listAssets(project.id)) {
    if (!used.has(asset.id)) continue
    if (!fs.existsSync(asset.sourcePath)) {
      missing.push(asset.name)
      continue
    }
    const isWebmAlpha =
      /\.webm$/i.test(asset.sourcePath) &&
      /alpha|hyperframes|codelab|code_lab|compositions|creative-runtime|creativeruntime/i.test(
        asset.sourcePath,
      )
    assets[asset.id] = {
      path: asset.sourcePath,
      kind: asset.kind,
      hasAudio: asset.hasAudio,
      ...(isWebmAlpha ? { hasAlpha: true } : {}),
    }
  }
  if (missing.length > 0) {
    throw new Error(`Arquivos originais não encontrados: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`)
  }

  const size = editorOutputSize(timeline.aspect, input.resolution)
  const outputPath = path.resolve(input.outputPath)
  const transparentBackground = input.format === 'mov-alpha'
  const workDir = path.join(
    path.dirname(outputPath),
    `.atlas-editor-${project.id.slice(0, 8)}-${randomUUID().slice(0, 8)}`,
  )

  const hasMotionClips = timeline.clips.some((clip) => isMotionTextClip(clip))
  const motionWeight = hasMotionClips ? 45 : 0
  let lastPercent = -1

  try {
    const motionOverlays = hasMotionClips
      ? await renderTimelineMotionOverlays({
          timeline,
          assets,
          width: size.width,
          height: size.height,
          workDir,
          onProgress: (frac, detail) => {
            const pct = Math.min(motionWeight, Math.round(frac * motionWeight))
            if (pct !== lastPercent) {
              lastPercent = pct
              input.onProgress(pct, `${detail} (${pct}%)`)
            }
          },
        })
      : {}

    const plan = buildEditorExportPlan({
      timeline,
      assets,
      motionOverlays,
      ...size,
      outputPath,
      videoOnly: input.videoOnly,
      maxQuality: input.maxQuality,
      transparentBackground,
      defaultFontFile: resolveDefaultDrawtextFontFile(),
      drawtextFontFiles: resolveDrawtextFontFiles(),
    })

    const args = ['-y', '-hide_banner', ...plan.inputArgs]
    if (plan.filterGraph.length > INLINE_FILTER_LIMIT) {
      fs.mkdirSync(workDir, { recursive: true })
      const scriptPath = path.join(workDir, 'graph.txt')
      fs.writeFileSync(scriptPath, plan.filterGraph, 'utf8')
      args.push('-filter_complex_script', scriptPath)
    } else {
      args.push('-filter_complex', plan.filterGraph)
    }
    args.push(...plan.outputArgs)

    logger.info('editor.export.start', {
      projectId: project.id,
      duration: plan.duration,
      visualClips: plan.visualClipCount,
      audioClips: plan.audioClipCount,
      motionClips: Object.keys(motionOverlays).length,
      format: input.format ?? 'mp4',
      width: size.width,
      height: size.height,
    })

    await runFfmpegResult(args, {
      timeoutMs: Math.max(15 * 60_000, Math.round(plan.duration * 15_000)),
      timeoutMessage: 'O FFmpeg demorou demais para exportar o vídeo.',
      failMessage: 'Falha ao exportar o vídeo.',
      onStderr: (chunk) => {
        const current = parseFfmpegProgressTime(chunk)
        if (current == null) return
        const rawPct = ffmpegProgressPercent(current, plan.duration)
        const percent = hasMotionClips
          ? Math.min(99, motionWeight + Math.round((rawPct / 100) * (100 - motionWeight)))
          : rawPct
        if (percent === lastPercent) return
        lastPercent = percent
        input.onProgress(percent, `Compondo vídeo final... ${percent}%`)
      },
    })
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
    } catch (cleanupErr) {
      logger.warn('editor.export.cleanup_failed', {
        workDir,
        error: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
      })
    }
  }

  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 1024) {
    throw new Error('O vídeo exportado ficou vazio.')
  }
  if (!input.skipSetLastExport) {
    editorRepository.setLastExport(project.id, outputPath)
  }
  input.onProgress(100)
  return outputPath
}

/**
 * Exporta cada clipe de vídeo da timeline como um arquivo `.mp4` separado na pasta escolhida,
 * respeitando exatamente o corte (`inPoint`..`outPoint`) de cada cena (pronto para CapCut).
 */
export async function exportEditorClipCuts(input: {
  projectId: string
  outputDir: string
  clipIds?: string[]
  stripAudio?: boolean
  maxQuality?: boolean
  onProgress: (percent: number, message: string) => void
}): Promise<EditorExportClipsResult> {
  const project = editorRepository.getProject(input.projectId)
  if (!project) throw new Error('Projeto de edição não encontrado.')
  const timeline = project.timeline

  const clipFilter =
    Array.isArray(input.clipIds) && input.clipIds.length > 0 ? new Set(input.clipIds) : null
  const visibleVideoTrackIds = new Set(
    timeline.tracks.filter((track) => track.kind === 'video' && !track.hidden).map((track) => track.id),
  )
  const neededAssetIds = new Set(
    timeline.clips
      .filter(
        (clip) =>
          !isEffectClip(clip) &&
          !isTextClip(clip) &&
          visibleVideoTrackIds.has(clip.trackId) &&
          (!clipFilter || clipFilter.has(clip.id)),
      )
      .map((clip) => clip.assetId),
  )

  const assets: Record<string, ClipCutExportAssetInput> = {}
  const missing: string[] = []
  for (const asset of editorRepository.listAssets(project.id)) {
    if (asset.kind !== 'video' || !neededAssetIds.has(asset.id)) continue
    if (!fs.existsSync(asset.sourcePath)) {
      missing.push(asset.name)
      continue
    }
    assets[asset.id] = {
      name: asset.name,
      path: asset.sourcePath,
      kind: asset.kind,
      hasAudio: asset.hasAudio,
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `Arquivos originais não encontrados: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`,
    )
  }

  const items = buildClipCutExportItems({
    timeline,
    assets,
    clipIds: input.clipIds,
  })
  if (items.length === 0) {
    throw new Error('Nenhum clipe de vídeo na timeline para exportar.')
  }

  const outputDir = path.resolve(input.outputDir)
  fs.mkdirSync(outputDir, { recursive: true })
  const stripAudio = Boolean(input.stripAudio)
  const maxQuality = Boolean(input.maxQuality)

  logger.info('editor.export_clips.start', {
    projectId: project.id,
    count: items.length,
    outputDir,
    stripAudio,
    maxQuality,
  })

  const exportedFiles: string[] = []
  let lastReportedPercent = -1

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    const tempPath = path.join(outputDir, `.atlas-cut-${randomUUID().slice(0, 8)}.tmp.mp4`)
    const args = buildClipCutFfmpegArgs({
      sourcePath: item.sourcePath,
      outputPath: tempPath,
      inPoint: item.inPoint,
      duration: item.duration,
      hasAudio: item.hasAudio,
      stripAudio,
      maxQuality,
    })

    const basePercent = Math.round((i / items.length) * 100)
    if (basePercent !== lastReportedPercent) {
      lastReportedPercent = basePercent
      input.onProgress(basePercent, `Exportando cena ${i + 1} de ${items.length}...`)
    }

    const reserved = reserveDeliveryPath(outputDir, item.fileName)
    const targetPath = reserved.filePath
    try {
      await runFfmpegResult(args, {
        timeoutMs: Math.max(2 * 60_000, Math.round(item.duration * 20_000)),
        timeoutMessage: `O FFmpeg demorou demais para exportar a cena ${item.index}.`,
        failMessage: `Falha ao exportar a cena ${item.index} (${item.fileName}).`,
        onStderr: (chunk) => {
          const current = parseFfmpegProgressTime(chunk)
          if (current == null) return
          const clipPercent = ffmpegProgressPercent(current, item.duration)
          const overall = Math.min(99, Math.round(((i + clipPercent / 100) / items.length) * 100))
          if (overall === lastReportedPercent) return
          lastReportedPercent = overall
          input.onProgress(overall, `Exportando cena ${i + 1} de ${items.length} (${overall}%)...`)
        },
      })
      if (!fs.existsSync(tempPath) || fs.statSync(tempPath).size < 256) {
        throw new Error(`O arquivo da cena ${item.index} ficou vazio.`)
      }
      fs.renameSync(tempPath, targetPath)
      exportedFiles.push(targetPath)
    } catch (error) {
      fs.rmSync(tempPath, { force: true })
      throw error
    } finally {
      reserved.release()
    }
  }

  logger.info('editor.export_clips.done', {
    projectId: project.id,
    count: exportedFiles.length,
    outputDir,
  })
  input.onProgress(100, `${exportedFiles.length} ${exportedFiles.length === 1 ? 'cena exportada' : 'cenas exportadas'}.`)
  return { directory: outputDir, files: exportedFiles }
}
