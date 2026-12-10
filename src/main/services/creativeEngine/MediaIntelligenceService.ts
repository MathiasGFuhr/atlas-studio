/**
 * Fase 7 — Serviço de Media Intelligence Avançada (100% FFmpeg Empacotado, sem ffprobe).
 *
 * Analisa vídeos reais em disco:
 * - Extração de frames + contact sheet (`tile` com timestamps desenhados)
 * - Métricas reais via `signalstats` (exposição, contraste, saturação, temperatura cromática)
 * - Nitidez via `blurdetect`, congelamento via `freezedetect`, cortes internos via `gt(scene,0.28)`
 * - Comparação de takes e auditoria de continuidade visual entre planos da timeline
 * - Empacotamento epistemologicamente honesto conforme as capacidades multimodais do provedor
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { EditingDirectorProvider } from '../../../shared/agents/claude'
import {
  analyzeTimelineVisualContinuity,
  compareSceneTakes,
  packageMediaIntelligenceForProvider,
  parseFfmpegBlurdetectOutput,
  parseFfmpegFreezedetectOutput,
  parseFfmpegSignalstatsOutput,
  type ClipVisualAnalysisMetrics,
  type ProviderAdaptiveMediaPackage,
  type SceneTakeComparisonResult,
  type TimelineVisualContinuityReport,
} from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import { isEffectClip, isPlaceholderClip, isTextClip } from '../../../shared/editor/timelineOps'
import type { EditorAsset, EditorTimeline } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { extractKeyframe, parseSceneTimes, probeVideo } from '../media/ffmpegVideo'

export interface InspectVideoOptions {
  assetId: string
  videoPath: string
  outputDir: string
  generateContactSheet?: boolean
  extractFramesCount?: number
  lipSyncStatus?: ClipVisualAnalysisMetrics['lipSyncStatus']
}

export class MediaIntelligenceService {
  private readonly cache = new Map<string, ClipVisualAnalysisMetrics>()

  async inspectVideoFile(input: InspectVideoOptions): Promise<ClipVisualAnalysisMetrics> {
    const resolved = path.resolve(input.videoPath)
    if (!fs.existsSync(resolved)) {
      return {
        assetId: input.assetId,
        filePath: resolved,
        inspectedRealMedia: false,
        inspectionModality: 'metadata_only_uninspected',
        durationSec: 0,
        width: 0,
        height: 0,
        fps: 0,
        meanLuma: null,
        contrastSpread: null,
        meanSaturation: null,
        colorTemperatureTendency: 'unknown',
        sharpnessScore: null,
        frozenIntervals: [],
        internalCutTimesSec: [],
        motionIntensity: null,
        lightingProfile: 'unknown',
        lipSyncStatus: input.lipSyncStatus ?? 'not_evaluated',
        extractedFramePaths: [],
        contactSheetPath: null,
        artifactsDetected: ['arquivo_ausente_em_disco'],
      }
    }

    const stat = fs.statSync(resolved)
    const baseCacheKey = `${resolved.toLowerCase()}|${stat.size}|${Math.round(stat.mtimeMs)}`
    const cached = this.cache.get(baseCacheKey)
    if (cached && (input.generateContactSheet === false || cached.contactSheetPath !== null)) {
      return {
        ...cached,
        assetId: input.assetId,
        lipSyncStatus: input.lipSyncStatus ?? cached.lipSyncStatus,
      }
    }

    const probe = await probeVideo(resolved)
    const workDir = path.resolve(input.outputDir)
    fs.mkdirSync(workDir, { recursive: true })
    const hashPrefix = crypto
      .createHash('sha1')
      .update(`${resolved}|${stat.size}`)
      .digest('hex')
      .slice(0, 10)

    const frameCount = Math.max(1, Math.min(5, input.extractFramesCount ?? 3))
    const frameJobs = Array.from({ length: frameCount }, (_, i) => {
      const frac = frameCount === 1 ? 0.5 : (i + 0.5) / frameCount
      const ts = Math.max(0.05, Math.min(Math.max(0.05, probe.duration - 0.05), probe.duration * frac))
      const framePath = path.join(workDir, `frame_${hashPrefix}_${i + 1}.jpg`)
      return extractKeyframe({ sourcePath: resolved, outputPath: framePath, atSeconds: ts })
        .then(() => (fs.existsSync(framePath) && fs.statSync(framePath).size > 100 ? framePath : null))
        .catch(() => null)
    })

    const contactSheetPromise: Promise<string | null> =
      input.generateContactSheet !== false && probe.duration > 0.2
        ? (() => {
            const sheetOut = path.join(workDir, `contact_sheet_${hashPrefix}.jpg`)
            const rate = (6 / Math.max(0.5, probe.duration)).toFixed(4)
            return runFfmpegResult(
              [
                '-y',
                '-hide_banner',
                '-i',
                resolved,
                '-an',
                '-vf',
                `fps=${rate},scale=320:-2,drawtext=text='%{pts\\:hms}':x=8:y=8:fontsize=16:fontcolor=white:box=1:boxcolor=black@0.55,tile=3x2`,
                '-frames:v',
                '1',
                '-q:v',
                '4',
                sheetOut,
              ],
              { timeoutMs: 45_000, label: 'MediaIntel · contact sheet' },
            )
              .then(() => (fs.existsSync(sheetOut) && fs.statSync(sheetOut).size > 256 ? sheetOut : null))
              .catch(() => null)
          })()
        : Promise.resolve(null)

    // 1. Análise combinada em passagem única (signalstats + freezedetect + blurdetect) em paralelo com cortes e frames
    const [combinedStatsRes, sceneRes, rawFrames, contactSheetPath] = await Promise.all([
      runFfmpegResult(
        [
          '-hide_banner',
          '-i',
          resolved,
          '-an',
          '-vf',
          'fps=4,scale=240:-2,freezedetect=n=0.003:d=0.5,blurdetect,signalstats,metadata=print:file=-',
          '-f',
          'null',
          '-',
        ],
        { timeoutMs: 45_000, allowNonZero: true, label: 'MediaIntel · signal+freeze+blur' },
      ),
      runFfmpegResult(
        [
          '-hide_banner',
          '-i',
          resolved,
          '-an',
          '-vf',
          "fps=2,scale=240:-2,select='gt(scene,0.28)',showinfo",
          '-f',
          'null',
          '-',
        ],
        { timeoutMs: 45_000, allowNonZero: true, label: 'MediaIntel · scene cuts' },
      ),
      Promise.all(frameJobs),
      contactSheetPromise,
    ])

    const combinedOutput = `${combinedStatsRes.stdout}\n${combinedStatsRes.stderr}`
    const sigStats = parseFfmpegSignalstatsOutput(combinedOutput)
    const frozenIntervals = parseFfmpegFreezedetectOutput(combinedOutput, probe.duration)
    const sharpnessScore = parseFfmpegBlurdetectOutput(combinedOutput)
    const internalCutTimesSec = parseSceneTimes(`${sceneRes.stdout}\n${sceneRes.stderr}`)
    const extractedFramePaths = rawFrames.filter((p): p is string => Boolean(p))

    const totalFrozenSec = frozenIntervals.reduce((acc, f) => acc + f.durationSec, 0)
    const motionIntensity =
      probe.duration > 0
        ? Number(Math.max(0, Math.min(1, 1 - totalFrozenSec / probe.duration)).toFixed(3))
        : null

    const artifactsDetected: string[] = []
    if (frozenIntervals.some((f) => f.durationSec >= 0.6)) artifactsDetected.push('frozen_frames')
    if (sharpnessScore != null && sharpnessScore < 18) artifactsDetected.push('low_sharpness_blur')
    if (sigStats.meanLuma != null && sigStats.meanLuma < 22) artifactsDetected.push('underexposed_black_risk')

    const metrics: ClipVisualAnalysisMetrics = {
      assetId: input.assetId,
      filePath: resolved,
      inspectedRealMedia: true,
      inspectionModality:
        contactSheetPath || extractedFramePaths.length > 0
          ? 'frames_contact_sheet_and_metrics'
          : 'structured_metrics_only',
      durationSec: Number(probe.duration.toFixed(3)),
      width: probe.width,
      height: probe.height,
      fps: probe.fps,
      meanLuma: sigStats.meanLuma,
      contrastSpread: sigStats.contrastSpread,
      meanSaturation: sigStats.meanSaturation,
      colorTemperatureTendency: sigStats.colorTemperatureTendency,
      sharpnessScore,
      frozenIntervals,
      internalCutTimesSec,
      motionIntensity,
      lightingProfile: sigStats.lightingProfile,
      lipSyncStatus: input.lipSyncStatus ?? 'not_evaluated',
      extractedFramePaths,
      contactSheetPath,
      artifactsDetected,
    }

    this.cache.set(baseCacheKey, metrics)
    return metrics
  }

  async inspectTimelineAndPackage(input: {
    timeline: EditorTimeline
    assets: readonly EditorAsset[]
    outputDir: string
    provider: EditingDirectorProvider
    maxClipsToInspect?: number
  }): Promise<{
    clipMetrics: ClipVisualAnalysisMetrics[]
    continuity: TimelineVisualContinuityReport
    providerPackage: ProviderAdaptiveMediaPackage
  }> {
    const assetById = new Map(input.assets.map((a) => [a.id, a]))
    const videoTrackIds = new Set(
      input.timeline.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id),
    )

    const isIntentionalGraphicOrOutroOverlay = (clip: EditorTimeline['clips'][number], asset: EditorAsset): boolean => {
      const recipe = String(clip.creativeMeta?.recipeId ?? '').toLowerCase()
      const origin = String(clip.creativeMeta?.origin ?? '').toLowerCase()
      if (recipe === 'closing-credits-outro' || /outro|credits|watermark|signature/i.test(recipe)) return true
      if (origin === 'creative_code_lab' || origin === 'hyperframes') return true
      const name = `${asset.name ?? ''} ${path.basename(asset.sourcePath ?? '')}`.toLowerCase()
      if (/(?:closing[_ -]?credits|outro[_ -]?credits|encerramento|cr[eé]ditos\s+finais|watermark|marca\s+d['’]?[aá]gua)/i.test(name)) {
        return true
      }
      const track = input.timeline.tracks.find((t) => t.id === clip.trackId)
      if (track && /overlay\s+gr[aá]fico|code\s*lab|cr[eé]ditos/i.test(track.name) && !clip.aiSlot) {
        return true
      }
      return false
    }

    const orderedVisualClips = input.timeline.clips
      .filter((c) => !isEffectClip(c) && !isTextClip(c) && !isPlaceholderClip(c) && videoTrackIds.has(c.trackId))
      .sort((a, b) => a.start - b.start)
      .slice(0, input.maxClipsToInspect ?? 24)

    const inspectedPairs: Array<{ startSec: number; metrics: ClipVisualAnalysisMetrics }> = []
    const continuityPairs: Array<{ startSec: number; metrics: ClipVisualAnalysisMetrics }> = []
    for (const clip of orderedVisualClips) {
      const asset = assetById.get(clip.assetId)
      if (!asset || asset.kind !== 'video') continue
      const metrics = await this.inspectVideoFile({
        assetId: asset.id,
        videoPath: asset.sourcePath,
        outputDir: input.outputDir,
        generateContactSheet: true,
        extractFramesCount: 2,
        lipSyncStatus:
          clip.aiSlot?.slotStatus === 'qc_approved'
            ? 'approved'
            : clip.aiSlot?.slotStatus === 'needs_correction'
              ? 'rejected'
              : 'not_evaluated',
      })
      const pair = { startSec: clip.start, metrics }
      inspectedPairs.push(pair)
      if (!isIntentionalGraphicOrOutroOverlay(clip, asset)) {
        continuityPairs.push(pair)
      }
    }

    const clipMetrics = inspectedPairs.map((p) => p.metrics)
    const continuity = analyzeTimelineVisualContinuity(continuityPairs.length > 0 ? continuityPairs : inspectedPairs)
    const providerPackage = packageMediaIntelligenceForProvider({
      provider: input.provider,
      clips: clipMetrics,
    })

    return { clipMetrics, continuity, providerPackage }
  }

  async compareTakesOnDisk(input: {
    sceneId: string
    takes: Array<{ assetId: string; videoPath: string; lipSyncStatus?: ClipVisualAnalysisMetrics['lipSyncStatus'] }>
    outputDir: string
  }): Promise<SceneTakeComparisonResult> {
    const metricsList: ClipVisualAnalysisMetrics[] = []
    for (const take of input.takes) {
      metricsList.push(
        await this.inspectVideoFile({
          assetId: take.assetId,
          videoPath: take.videoPath,
          outputDir: input.outputDir,
          generateContactSheet: false,
          extractFramesCount: 1,
          lipSyncStatus: take.lipSyncStatus,
        }),
      )
    }
    return compareSceneTakes(input.sceneId, metricsList)
  }
}
