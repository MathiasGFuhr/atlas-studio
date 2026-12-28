import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolveCreativeRuntimePaths } from '../creativeRuntime/runtimePaths'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { runFfmpegResult } from '../audio/ffmpeg'
import { ffmpegProgressPercent, parseFfmpegProgressTime } from '../media/ffmpegParse'
import { logger } from '../logging/logger'
import { editorRepository } from '../../repositories/editorRepository'
import { resolveEditorAssetHasAlphaSync } from './editorMediaAlpha'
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
  timelineDuration,
} from '../../../shared/editor/timelineOps'
import type { CutEndingOutroRenderPlan } from '../../../shared/shortsCutOutro'
import { generateCutOutroOverlay, type CutOutroMetadataContext } from './cutOutroGenerator'
import {
  editorOutputSize,
  type EditorExportClipsResult,
  type EditorExportFormat,
  type EditorExportResolution,
  type EditorTimeline,
} from '../../../shared/editor/types'
import { renderTimelineMotionOverlays } from './motionTitleExportRenderer'
import { exportInParts, exportNeedsParts, ffmpegArgsForPlan } from './segmentedExport'
import { reserveDeliveryPath } from '../storage/editorExportStorage'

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
    'times new roman': 'times.ttf', 'courier new': 'cour.ttf', verdana: 'verdana.ttf', 'trebuchet ms': 'trebuc.ttf',
    'segoe ui bold': 'segoeuib.ttf', 'arial bold': 'arialbd.ttf', 'georgia bold': 'georgiab.ttf', 'times new roman bold': 'timesbd.ttf',
    'courier new bold': 'courbd.ttf', 'verdana bold': 'verdanab.ttf', 'trebuchet ms bold': 'trebucbd.ttf' }
  return { ...prepared, ...Object.fromEntries(Object.entries(files).map(([family, file]) => [family, path.join(dir, file)]).filter(([, file]) => fs.existsSync(file))) }
}

/** Fontes da letra animada: iguais em qualquer computador, sem depender das instaladas. */
export function resolveShortFontsDir(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url))
  return [
    path.join((process as { resourcesPath?: string }).resourcesPath ?? '', 'short-fonts'),
    path.join(process.cwd(), 'resources', 'short-fonts'),
    path.resolve(here, '../resources/short-fonts'),
  ].find((dir) => fs.existsSync(path.join(dir, 'AtlasShortSans.ttf'))) ?? null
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
  /** Encerramento automático (fade de música + fade de imagem + cartão único para o canal) em Shorts e cortes. */
  endingOutro?: CutEndingOutroRenderPlan | CutOutroMetadataContext | null
  /** Letra e abertura animadas do Short, em ASS. */
  shortTextAss?: string | null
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
  const registered = editorRepository.listAssets(project.id)
  const orphaned = timeline.clips.filter((clip) => used.has(clip.assetId) && !registered.some((asset) => asset.id === clip.assetId))
  if (orphaned.length > 0) {
    throw new Error(
      `${orphaned.length} clipe(s) da timeline usam uma mídia que saiu do projeto (primeiro em ${orphaned[0]!.start.toFixed(1)} s). Importe a mídia de novo ou remova esses clipes antes de exportar.`,
    )
  }
  for (const asset of registered) {
    if (!used.has(asset.id)) continue
    if (!fs.existsSync(asset.sourcePath)) {
      missing.push(asset.name)
      continue
    }
    const isWebmAlpha =
      /\.webm$/i.test(asset.sourcePath) && resolveEditorAssetHasAlphaSync(asset)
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

    let resolvedEndingOutro: CutEndingOutroRenderPlan | null = null
    if (input.endingOutro && !transparentBackground) {
      if ('overlayImagePath' in input.endingOutro && 'timing' in input.endingOutro) {
        resolvedEndingOutro = input.endingOutro
      } else {
        const totalDuration = timelineDuration(timeline)
        resolvedEndingOutro = await generateCutOutroOverlay({
          ...input.endingOutro,
          width: size.width,
          height: size.height,
          durationSec: totalDuration,
          workDir,
        })
      }
    }

    // Grava ao lado e só assume o nome final quando o FFmpeg termina: falha não deixa MP4 incompleto.
    fs.mkdirSync(workDir, { recursive: true })
    const textOverlay = input.shortTextAss ? { assPath: path.join(workDir, 'letra.ass'), fontsDir: resolveShortFontsDir() } : null
    if (textOverlay) fs.writeFileSync(textOverlay.assPath, input.shortTextAss!, 'utf8')
    const partialPath = path.join(workDir, `render${path.extname(outputPath)}`)
    const planInput: Parameters<typeof buildEditorExportPlan>[0] = {
      timeline,
      assets,
      motionOverlays,
      ...size,
      outputPath: partialPath,
      videoOnly: input.videoOnly,
      maxQuality: input.maxQuality,
      transparentBackground,
      defaultFontFile: resolveDefaultDrawtextFontFile(),
      drawtextFontFiles: resolveDrawtextFontFiles(),
      endingOutro: resolvedEndingOutro,
      textOverlay,
    }
    const plan = buildEditorExportPlan(planInput)
    const inParts = exportNeedsParts(plan)

    logger.info('editor.export.start', {
      projectId: project.id,
      duration: plan.duration,
      visualClips: plan.visualClipCount,
      audioClips: plan.audioClipCount,
      inParts,
      motionClips: Object.keys(motionOverlays).length,
      format: input.format ?? 'mp4',
      width: size.width,
      height: size.height,
    })

    const report = (rawPct: number) => {
      const percent = hasMotionClips
        ? Math.min(99, motionWeight + Math.round((rawPct / 100) * (100 - motionWeight)))
        : rawPct
      if (percent === lastPercent) return
      lastPercent = percent
      input.onProgress(percent, `Compondo vídeo final... ${percent}%`)
    }
    if (inParts) {
      await exportInParts({ plan: planInput, workDir, onProgress: (fraction) => report(Math.min(99, Math.round(fraction * 100))) })
    } else {
      await runFfmpegResult(ffmpegArgsForPlan(plan, workDir), {
        timeoutMs: Math.max(15 * 60_000, Math.round(plan.duration * 15_000)),
        timeoutMessage: 'O FFmpeg demorou demais para exportar o vídeo.',
        failMessage: 'Falha ao exportar o vídeo.',
        onStderr: (chunk) => {
          const current = parseFfmpegProgressTime(chunk)
          if (current != null) report(ffmpegProgressPercent(current, plan.duration))
        },
      })
    }
    if (!fs.existsSync(partialPath) || fs.statSync(partialPath).size < 1024) {
      throw new Error('O vídeo exportado ficou vazio.')
    }
    fs.renameSync(partialPath, outputPath)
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
