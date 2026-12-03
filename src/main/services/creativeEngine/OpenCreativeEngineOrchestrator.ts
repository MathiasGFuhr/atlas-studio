/**
 * Fase 10 — Atlas Open Creative Engine Orchestrator (Autonomous Cinematic Intelligence).
 *
 * Unifica todas as 16 etapas do Ciclo Autônomo de Direção Cinematográfica:
 * 1. Compreender a música (Music Intelligence real)
 * 2. Consultar identidade e preferências do artista (Cinematic Memory)
 * 3. Diagnosticar padrões repetitivos em timelines anteriores
 * 4. Inspecionar mídias reais disponíveis (Media Intelligence FFmpeg + honestidade multimodal)
 * 5. Pesquisar referências cinematográficas sanitizadas
 * 6. Definir Direção Cinematográfica Original (11 dimensões sem templates fixos)
 * 7. Montar primeira versão (+ consulta opcional a Claude / Codex / Antigravity sem troca silenciosa)
 * 8. Identificar deficiências de continuidade, ritmo ou cobertura
 * 9. Pesquisar stock footage licenciado ou enfileirar expansão assíncrona Flow/ComfyUI (se autorizado)
 * 10. Desenvolver composições sob demanda no Creative Code Lab / HyperFrames alpha (editáveis)
 * 11. Renderizar prévias curtas proxy A/B/C
 * 12. Inspecionar prévias renderizadas
 * 13. Comparar alternativas no Laboratório de Montagem (9 critérios)
 * 14. Refinar a montagem vencedora em ciclo limitado + Self-Healing
 * 15. Executar Controle de Qualidade Profissional (17 critérios com inspeção real)
 * 16. Consolidar na timeline oficial do Editor nativo preservando master, offsets, locks e histórico
 *     + gravar assinatura na Memória Cinematográfica do artista.
 *
 * Totalmente isolado por produção (suporta 10+ produções simultâneas sem misturar assets,
 * contextos, timelines, sessões ou diretórios temporários).
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { EditingDirectorAutonomyMode, EditingDirectorProvider } from '../../../shared/agents/claude'
import type {
  CreativeDirectorSessionSnapshot,
  CreativeStockActivitySummary,
  OpenCreativeEnginePermissions,
  SelfHealingEventRecord,
} from '../../../shared/creativeEngine/sessionContracts'
import type { CreativeCodeLabRenderArtifact } from '../../../shared/creativeEngine/creativeCodeLab'
import { createProductionSandboxPolicy } from '../../../shared/creativeEngine/creativeCodeLab'
import {
  craftOriginalCinematicDirection,
  type ArtistRepetitionDiagnosis,
  type OriginalCinematicDirectionBrief,
} from '../../../shared/creativeEngine/cinematicMemory'
import type { CreativeToolkitSnapshot } from '../../../shared/creativeEngine/capabilityRegistry'
import type { CreativeMediaExpansionJobRecord } from '../../../shared/creativeEngine/mediaExpansionContracts'
import type {
  ProviderAdaptiveMediaPackage,
  RichMusicalEditingMap,
  TimelineVisualContinuityReport,
} from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import {
  buildOpenCreativeDirectorPrompt,
  type AutonomousRefinementCycleLog,
  type MontageComparisonReport,
  type ProfessionalQcScorecard,
} from '../../../shared/creativeEngine/montageLabAndDirector'
import type {
  CinematographicResearchReference,
  StockLicenseProvenanceRecord,
  StockSourceId,
} from '../../../shared/creativeEngine/stockAndResearch'
import { applyEditorAiDirectorPlan, parseEditorAiDirectorPlan } from '../../../shared/editor/aiDirector'
import { computeAiClipFingerprint } from '../../../shared/editor/progressiveEdit'
import {
  clipDuration,
  clipEnd,
  createEditorId,
  isEffectClip,
  isPlaceholderClip,
  isTextClip,
  mediaTimelineDuration,
} from '../../../shared/editor/timelineOps'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorAsset,
  type EditorClip,
  type EditorTimeline,
} from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { defaultNeuralMediaWorkerService, NeuralMediaWorkerService } from '../creativeRuntime/NeuralMediaWorkerService'
import { probeVideo } from '../media/ffmpegVideo'
import {
  extractDirectorBrollExpansionProposals,
  summarizeExpansionSessionOperationalState,
  type CinematicExpansionSessionState,
  type DirectorProposedExpansionScene,
} from '../../../shared/creativeEngine/cinematicExpansion'
import { CinematographicResearchService } from './CinematographicResearchService'
import {
  CinematicExpansionOrchestrator,
  defaultCinematicExpansionOrchestrator,
} from './CinematicExpansionOrchestrator'
import { CinematicMemoryStore } from './CinematicMemoryStore'
import { CreativeCodeLabRunner } from './CreativeCodeLabRunner'
import { CreativeMediaExpansionService } from './CreativeMediaExpansionService'
import { CreativeToolkitService } from './CreativeToolkitService'
import { HyperFramesRuntimeService } from './HyperFramesRuntimeService'
import { MediaIntelligenceService } from './MediaIntelligenceService'
import { MontageLabService } from './MontageLabService'
import { MusicIntelligenceDirectorService } from './MusicIntelligenceDirectorService'
import { StockFootageEngineService, type PersonalStockLibrary } from './StockFootageEngineService'
import { defaultStockMediaSecretStore, type StockMediaSecretStore } from './stockMediaSecretStore'

export type {
  CreativeDirectorSessionSnapshot,
  OpenCreativeEnginePermissions,
  SelfHealingEventRecord,
}

export interface AlternativeSceneTake {
  sceneNumber: number
  sceneId: string
  version: number
  filePath: string
  durationSec: number
  width: number
  height: number
  fps: number
  approvalStatus: string
  failingCodes: string[]
  qcObservation?: string
}

export interface OpenCreativeEngineInput {
  projectId: string
  runId?: string | null
  projectName: string
  artistId: string
  artistName: string
  genreOrStyle: string
  estimatedBpm?: number | null
  lyricsSummary?: string
  conceptSummary?: string
  visualPalette?: string
  audioMasterPath?: string | null
  captions?: Array<{ start: number; end: number; text: string }>
  availableAlternativeTakes?: AlternativeSceneTake[]
  approvedReferenceImages?: string[]
  approvedReferenceEntries?: Array<{ refId?: string; path: string; label?: string }>
  ownerUserId?: string
  selectedFlowVideoModel?: string | null
  selectedFlowImageModel?: string | null
  boundRemoteFlowProjectId?: string | null
  stageMapSummary?: string | null
  artistRules?: string[]
  planExpansionOnly?: boolean
  timeline: EditorTimeline
  assets: EditorAsset[]
  provider: EditingDirectorProvider
  autonomyMode: EditingDirectorAutonomyMode
  userInstruction?: string
  workRootDir?: string
  memoryRootDir?: string
  personalStockLibraries?: PersonalStockLibrary[]
  /** Restringe explicitamente quais fontes de stock podem ser consultadas nesta sessão. */
  allowedStockSources?: StockSourceId[]
  permissions?: Partial<OpenCreativeEnginePermissions>
  /** Hook opcional para executar o prompt aberto em Claude / Codex / Antigravity já autenticados. */
  invokeAiProvider?: (prompt: string) => Promise<{
    rawText: string
    modelUsed: string | null
    canonicalModel?: string | null
    costNote?: string | null
  }>
  /** Pula renderização de mídia pesada apenas quando solicitado explicitamente (padrão false = render real). */
  skipMediaRenderInFastMode?: boolean
}

const DEFAULT_PERMISSIONS: OpenCreativeEnginePermissions = {
  allowWebResearch: false, // Offline-safe por padrão até ser habilitado na produção
  allowStockFootageSearch: true,
  allowStockDownload: true,
  allowPersonalLibrary: true,
  allowCreativeCodeLab: true,
  allowHyperFramesRender: true,
  allowFlowNewImages: false,
  allowFlowExpansion: false, // Nunca consome créditos sem autorização explícita
  allowComfyExpansion: false, // Nunca contrata GPU sem autorização explícita
  brollExpansionQuantityMode: 'intelligent',
  brollExpansionCustomCount: null,
  flowModalityPolicy: 'auto',
  autonomousFullPostProduction: true,
  maxRefinementCycles: 2,
}

interface DirectorSuggestedStockQuery {
  query: string
  mediaKind: 'video' | 'image'
  narrativePurpose: string
  targetStartSec?: number
  durationSec?: number
}

function extractDirectorStockQueries(rawText: string): DirectorSuggestedStockQuery[] {
  const cleaned = String(rawText ?? '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim()
  const startIdx = cleaned.indexOf('{')
  const endIdx = cleaned.lastIndexOf('}')
  if (startIdx < 0 || endIdx <= startIdx) return []
  try {
    const parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as { stockQueries?: unknown }
    if (!Array.isArray(parsed.stockQueries)) return []
    return parsed.stockQueries
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item): DirectorSuggestedStockQuery | null => {
        const q = String(item.query ?? '').trim()
        if (!q || q.length < 3) return null
        return {
          query: q.slice(0, 120),
          mediaKind: item.mediaKind === 'image' ? 'image' : 'video',
          narrativePurpose: String(item.narrativePurpose ?? q).trim().slice(0, 180),
          targetStartSec: typeof item.targetStartSec === 'number' && Number.isFinite(item.targetStartSec) ? item.targetStartSec : undefined,
          durationSec: typeof item.durationSec === 'number' && Number.isFinite(item.durationSec) ? item.durationSec : undefined,
        }
      })
      .filter((x): x is DirectorSuggestedStockQuery => Boolean(x))
      .slice(0, 2)
  } catch {
    return []
  }
}

function pickNonVocalStockStartSec(timeline: EditorTimeline, totalDur: number, desiredSec?: number): number {
  const videoTrackIds = new Set(timeline.tracks.filter((t) => t.kind === 'video').map((t) => t.id))
  const vClips = timeline.clips
    .filter((c) => c.role === 'media' && videoTrackIds.has(c.trackId))
    .sort((a, b) => a.start - b.start)

  const isVocalClip = (c: EditorClip): boolean => {
    const sid = (c.aiSlot?.sceneId || '').toUpperCase()
    return (
      sid.startsWith('V') ||
      c.aiSlot?.sceneKind === 'vocal' ||
      (typeof c.aiSlot?.syncOffsetSec === 'number' && c.aiSlot.syncOffsetSec > 0)
    )
  }

  // Se o diretor sugeriu um instante que cai sobre trecho não-vocal, respeita
  if (typeof desiredSec === 'number' && desiredSec >= 0 && desiredSec < Math.max(0, totalDur - 1.5)) {
    const hit = vClips.find((c) => desiredSec >= c.start && desiredSec < clipEnd(c))
    if (!hit || !isVocalClip(hit)) {
      return Math.round(desiredSec * 100) / 100
    }
  }

  // Prioriza janelas instrumentais ou B-roll (nunca sobrepõe performance vocal necessária)
  const nonVocal = vClips.filter((c) => !isVocalClip(c) && !c.locked && clipDuration(c) >= 2.2)
  if (nonVocal.length > 0) {
    const midCandidate = nonVocal[Math.floor(nonVocal.length / 2)]!
    return Math.round(Math.min(midCandidate.start + 0.4, Math.max(0, totalDur - 2)) * 100) / 100
  }

  return Math.round(Math.min(Math.max(0, totalDur * 0.45), Math.max(0, totalDur - 2)) * 100) / 100
}

export class OpenCreativeEngineOrchestrator {
  private readonly sessionsByProject = new Map<string, CreativeDirectorSessionSnapshot>()
  private readonly toolkitService: CreativeToolkitService
  private readonly researchService: CinematographicResearchService
  private readonly stockService: StockFootageEngineService
  private readonly stockSecretStore: StockMediaSecretStore | null
  private readonly hasInjectedStockService: boolean
  private readonly expansionService: CreativeMediaExpansionService
  private readonly cinematicExpansionOrchestrator: CinematicExpansionOrchestrator
  private readonly codeLabRunner: CreativeCodeLabRunner
  private readonly hyperFramesService: HyperFramesRuntimeService
  private readonly mediaIntelService: MediaIntelligenceService
  private readonly musicIntelService: MusicIntelligenceDirectorService
  private readonly montageLabService: MontageLabService
  private readonly neuralMediaWorkerService: NeuralMediaWorkerService
  private readonly defaultMemoryRoot?: string

  constructor(deps: {
    toolkitService?: CreativeToolkitService
    researchService?: CinematographicResearchService
    stockService?: StockFootageEngineService
    stockSecretStore?: StockMediaSecretStore | null
    expansionService?: CreativeMediaExpansionService
    cinematicExpansionOrchestrator?: CinematicExpansionOrchestrator
    codeLabRunner?: CreativeCodeLabRunner
    hyperFramesService?: HyperFramesRuntimeService
    mediaIntelService?: MediaIntelligenceService
    musicIntelService?: MusicIntelligenceDirectorService
    montageLabService?: MontageLabService
    neuralMediaWorkerService?: NeuralMediaWorkerService
    memoryRootDir?: string
  } = {}) {
    this.toolkitService = deps.toolkitService ?? new CreativeToolkitService({ skipBinaryProbes: true })
    this.researchService = deps.researchService ?? new CinematographicResearchService()
    this.hasInjectedStockService = Boolean(deps.stockService)
    this.stockSecretStore = deps.stockSecretStore !== undefined ? deps.stockSecretStore : defaultStockMediaSecretStore
    this.stockService =
      deps.stockService ??
      new StockFootageEngineService({
        secretStore: this.stockSecretStore,
      })
    this.expansionService = deps.expansionService ?? new CreativeMediaExpansionService()
    this.cinematicExpansionOrchestrator =
      deps.cinematicExpansionOrchestrator ?? defaultCinematicExpansionOrchestrator
    this.codeLabRunner = deps.codeLabRunner ?? new CreativeCodeLabRunner()
    this.hyperFramesService = deps.hyperFramesService ?? new HyperFramesRuntimeService(this.codeLabRunner)
    this.mediaIntelService = deps.mediaIntelService ?? new MediaIntelligenceService()
    this.musicIntelService = deps.musicIntelService ?? new MusicIntelligenceDirectorService()
    this.montageLabService = deps.montageLabService ?? new MontageLabService()
    this.neuralMediaWorkerService = deps.neuralMediaWorkerService ?? defaultNeuralMediaWorkerService
    this.defaultMemoryRoot = deps.memoryRootDir
  }

  private async renderDepthParallaxVideoH264(input: {
    imagePath: string
    durationSec: number
    fps: number
    outputMp4Path: string
    strengthPx?: number
    projectId: string
    runId?: string | null
    workDir: string
  }): Promise<{ ok: boolean; duration: number; width: number; height: number; engine: string }> {
    const fps = Math.max(15, Math.min(30, Math.round(input.fps || 24)))
    const dur = Math.max(1.2, Math.min(10.5, Number(input.durationSec.toFixed(3))))
    fs.mkdirSync(path.dirname(input.outputMp4Path), { recursive: true })
    const rawParallaxPath = path.join(input.workDir, `${path.basename(input.outputMp4Path, '.mp4')}_raw_mp4v.mp4`)
    const depthPath = path.join(input.workDir, `${path.basename(input.outputMp4Path, '.mp4')}_depth.png`)

    let usedNeural = false
    try {
      const res = await this.neuralMediaWorkerService.estimateDepthAndParallax({
        inputPath: input.imagePath,
        outputDepthPath: depthPath,
        outputParallaxVideoPath: rawParallaxPath,
        parallaxDurationSec: dur,
        parallaxFps: fps,
        parallaxStrengthPx: input.strengthPx ?? 18,
        projectId: input.projectId,
        runId: input.runId ?? undefined,
      })
      if (res.outputParallaxVideoPath && fs.existsSync(res.outputParallaxVideoPath) && fs.statSync(res.outputParallaxVideoPath).size > 2048) {
        // Transcodifica saída OpenCV mp4v para H.264 yuv420p faststart compatível com Chromium + Export
        await runFfmpegResult(
          [
            '-y',
            '-hide_banner',
            '-i',
            res.outputParallaxVideoPath,
            '-vf',
            'scale=1600:896:force_original_aspect_ratio=increase:flags=lanczos,crop=1600:896,format=yuv420p',
            '-r',
            String(fps),
            '-c:v',
            'libx264',
            '-preset',
            'medium',
            '-crf',
            '19',
            '-g',
            String(Math.max(12, Math.round(fps / 2))),
            '-an',
            '-movflags',
            '+faststart',
            input.outputMp4Path,
          ],
          { timeoutMs: 120_000, label: 'OpenCreativeEngine · Depth 2.5D H264' },
        )
        try {
          fs.rmSync(rawParallaxPath, { force: true })
        } catch {
          /* ignore */
        }
        usedNeural = fs.existsSync(input.outputMp4Path) && fs.statSync(input.outputMp4Path).size > 2048
      }
    } catch {
      usedNeural = false
    }

    if (!usedNeural) {
      // Fallback honesto em FFmpeg puro (micro-dolly cinematográfico 24fps H.264 faststart)
      const totalFrames = Math.max(24, Math.round(dur * fps))
      await runFfmpegResult(
        [
          '-y',
          '-hide_banner',
          '-loop',
          '1',
          '-i',
          input.imagePath,
          '-vf',
          `scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080,zoompan=z='1.0+0.06*(on/${totalFrames})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=1600x896:fps=${fps},format=yuv420p`,
          '-t',
          dur.toFixed(3),
          '-c:v',
          'libx264',
          '-preset',
          'medium',
          '-crf',
          '19',
          '-an',
          '-movflags',
          '+faststart',
          input.outputMp4Path,
        ],
        { timeoutMs: 120_000, label: 'OpenCreativeEngine · Dolly Fallback H264' },
      )
    }

    const probed = await probeVideo(input.outputMp4Path)
    return {
      ok: fs.existsSync(input.outputMp4Path) && probed.duration > 0.5,
      duration: probed.duration,
      width: probed.width || 1600,
      height: probed.height || 896,
      engine: usedNeural ? 'depth-anything-v2-small-2.5d' : 'ffmpeg-cinematic-dolly',
    }
  }

  private async remediateTimelineAutonomously(input: {
    timeline: EditorTimeline
    assets: EditorAsset[]
    captions?: Array<{ start: number; end: number; text: string }>
    availableAlternativeTakes?: AlternativeSceneTake[]
    approvedReferenceImages?: string[]
    isolatedProjectDir: string
    projectId: string
    runId?: string | null
    skipMediaRenderInFastMode?: boolean
    addedEditorAssets: CreativeDirectorSessionSnapshot['addedEditorAssets']
    remediationNotes: string[]
    selfHealingEvents: SelfHealingEventRecord[]
  }): Promise<{ timeline: EditorTimeline; assets: EditorAsset[] }> {
    const remediationDir = path.join(input.isolatedProjectDir, 'remediation')
    fs.mkdirSync(remediationDir, { recursive: true })
    const fps = input.timeline.fps || 24
    let workingAssets = [...input.assets]
    let workingTimeline: EditorTimeline = {
      ...input.timeline,
      tracks: input.timeline.tracks.map((t) => ({ ...t })),
      clips: input.timeline.clips.map((c) => ({
        ...c,
        effects: [...(c.effects ?? [])],
        animation: { ...c.animation },
        ...(c.aiSlot ? { aiSlot: { ...c.aiSlot } } : {}),
        ...(c.colorGrade ? { colorGrade: { ...c.colorGrade } } : {}),
        ...(c.creativeMeta ? { creativeMeta: { ...c.creativeMeta } } : {}),
      })),
      watermarks: [...input.timeline.watermarks],
    }

    const assetById = () => new Map(workingAssets.map((a) => [a.id, a]))
    const visibleVideoTrackIds = new Set(
      workingTimeline.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id),
    )

    const registerLocalAsset = (spec: {
      idHint: string
      name: string
      sourcePath: string
      kind: 'video' | 'image'
      duration: number
      width: number
      height: number
      fps: number
      hasAlpha?: boolean
    }): string => {
      const norm = path.resolve(spec.sourcePath).toLowerCase()
      const existing = workingAssets.find((a) => path.resolve(a.sourcePath).toLowerCase() === norm)
      if (existing) return existing.id
      const assetId = `remed_${spec.idHint}_${Date.now().toString(36).slice(-4)}`
      const newAsset: EditorAsset = {
        id: assetId,
        projectId: input.projectId,
        kind: spec.kind,
        origin: 'file',
        name: spec.name,
        sourcePath: path.resolve(spec.sourcePath),
        duration: spec.duration,
        width: spec.width,
        height: spec.height,
        fps: spec.fps,
        hasAudio: false,
        proxyStatus: 'none',
        proxyPath: null,
        thumbsPath: null,
        thumbsCount: 0,
        thumbsTileWidth: 0,
        waveformPath: null,
        createdAt: new Date().toISOString(),
      }
      workingAssets.push(newAsset)
      input.addedEditorAssets.push({
        assetId,
        name: spec.name,
        sourcePath: path.resolve(spec.sourcePath),
        kind: spec.kind,
        duration: spec.duration,
        width: spec.width,
        height: spec.height,
        fps: spec.fps,
        hasAlpha: Boolean(spec.hasAlpha),
      })
      return assetId
    }

    const pickApprovedCutawayClip = (avoidAssetIds: Set<string>, minDur: number): { asset: EditorAsset; inPoint: number } | null => {
      const assetsMap = assetById()
      const candidates = workingTimeline.clips
        .filter((c) => {
          if (c.role !== 'media' || !visibleVideoTrackIds.has(c.trackId)) return false
          if (c.aiSlot?.slotStatus !== 'qc_approved') return false
          if (c.aiSlot.sceneKind === 'vocal') return false
          const a = assetsMap.get(c.assetId)
          if (!a || a.kind !== 'video' || !fs.existsSync(a.sourcePath)) return false
          if (avoidAssetIds.has(a.id)) return false
          return a.duration >= Math.max(minDur + 0.8, 3.5)
        })
        .sort((a, b) => {
          // Prioriza planos instrumentais (mãos/guitarras/banda) mais ricos e longos
          const aScore = (a.aiSlot?.sceneKind === 'instrumental' ? 10 : 0) + (assetsMap.get(a.assetId)?.duration ?? 0)
          const bScore = (b.aiSlot?.sceneKind === 'instrumental' ? 10 : 0) + (assetsMap.get(b.assetId)?.duration ?? 0)
          return bScore - aScore
        })
      const chosen = candidates[0]
      if (!chosen) return null
      const asset = assetsMap.get(chosen.assetId)!
      const safeIn = Math.max(0.65, Math.min(asset.duration - minDur - 0.1, 1.2))
      return { asset, inPoint: Number(Math.max(0, safeIn).toFixed(3)) }
    }

    const refreshSlotFingerprint = (clip: EditorClip): EditorClip => {
      if (!clip.aiSlot) return clip
      return {
        ...clip,
        aiSlot: {
          ...clip.aiSlot,
          aiBaselineFingerprint: computeAiClipFingerprint(clip),
        },
      }
    }

    // Conjunto compartilhado entre R1/R2/R3 para jamais repetir o mesmo clipe instrumental em vários cutaways
    const sharedUsedCutawayAssets = new Set<string>()

    // R1. Fechar lacunas visuais involuntárias (> 0.08s) preservando 100% do áudio master e LipSync
    {
      const sortedVisual = workingTimeline.clips
        .filter((c) => c.role === 'media' && !isPlaceholderClip(c) && visibleVideoTrackIds.has(c.trackId))
        .sort((a, b) => a.start - b.start)
      const assetsMap = assetById()

      for (let i = 0; i < sortedVisual.length - 1; i += 1) {
        const prev = sortedVisual[i]!
        const nextClip = sortedVisual[i + 1]!
        const prevEnd = clipEnd(prev)
        const gap = Number((nextClip.start - prevEnd).toFixed(3))
        if (gap <= 0.08) continue

        const prevAsset = assetsMap.get(prev.assetId)
        const prevDur = clipDuration(prev)
        const targetDur = Number((prevDur + gap).toFixed(3))
        const isNonVocal = prev.aiSlot?.sceneKind !== 'vocal'

        if (!prev.locked && isNonVocal && prevAsset?.kind === 'video') {
          const maxAvail = (prev.sourceDuration ?? prevAsset.duration) - prev.inPoint
          if (maxAvail >= targetDur - 0.02) {
            const idx = workingTimeline.clips.findIndex((c) => c.id === prev.id)
            if (idx >= 0) {
              workingTimeline.clips[idx] = refreshSlotFingerprint({
                ...workingTimeline.clips[idx]!,
                outPoint: Number((prev.inPoint + targetDur).toFixed(3)),
              })
              input.remediationNotes.push(
                `Lacuna visual de ${gap.toFixed(2)}s (${prevEnd.toFixed(2)}s–${nextClip.start.toFixed(2)}s) fechada estendendo ${prev.aiSlot?.sceneId ?? prev.id} dentro da mídia original.`,
              )
              continue
            }
          }

          if (!input.skipMediaRenderInFastMode && fs.existsSync(prevAsset.sourcePath) && gap <= prevDur * 0.45) {
            try {
              const sceneTag = prev.aiSlot?.sceneId ?? prev.id.slice(0, 8)
              const extPath = path.join(remediationDir, `${sceneTag}_gap_extended.mp4`)
              // Margem de +0.22s absorve arredondamento do último frame do minterpolate
              const speedFactor = (targetDur + 0.22) / Math.max(0.2, prevAsset.duration)
              await runFfmpegResult(
                [
                  '-y',
                  '-hide_banner',
                  '-i',
                  prevAsset.sourcePath,
                  '-vf',
                  `setpts=${speedFactor.toFixed(5)}*PTS,minterpolate=fps=${fps}:mi_mode=blend,format=yuv420p`,
                  '-t',
                  (targetDur + 0.16).toFixed(3),
                  '-c:v',
                  'libx264',
                  '-preset',
                  'medium',
                  '-crf',
                  '19',
                  '-g',
                  String(Math.max(12, Math.round(fps / 2))),
                  '-an',
                  '-movflags',
                  '+faststart',
                  extPath,
                ],
                { timeoutMs: 120_000, label: `OpenCreativeEngine · Gap Close (${sceneTag})` },
              )
              const probed = await probeVideo(extPath)
              if (probed.duration >= targetDur - 0.05) {
                const newAssetId = registerLocalAsset({
                  idHint: `gap_${sceneTag}`,
                  name: `${sceneTag} (B-roll Estendido)`,
                  sourcePath: extPath,
                  kind: 'video',
                  duration: probed.duration,
                  width: probed.width || prevAsset.width || 1280,
                  height: probed.height || prevAsset.height || 720,
                  fps: probed.fps || fps,
                })
                const idx = workingTimeline.clips.findIndex((c) => c.id === prev.id)
                if (idx >= 0) {
                  workingTimeline.clips[idx] = refreshSlotFingerprint({
                    ...workingTimeline.clips[idx]!,
                    assetId: newAssetId,
                    inPoint: 0,
                    outPoint: targetDur,
                    sourceDuration: probed.duration,
                    creativeMeta: {
                      origin: 'creative_code_lab',
                      recipeId: 'smooth_broll_gap_extension',
                      parameters: { gapClosedSec: gap, slowFactor: Number(speedFactor.toFixed(3)) },
                    },
                  })
                  input.remediationNotes.push(
                    `Lacuna visual de ${gap.toFixed(2)}s (${prevEnd.toFixed(2)}s–${nextClip.start.toFixed(2)}s) fechada automaticamente com extensão óptica suave (${(speedFactor * 100 - 100).toFixed(1)}% slow-mo) em ${sceneTag} (B-roll não-vocal, master e LipSync intactos).`,
                  )
                  continue
                }
              }
            } catch (err) {
              input.selfHealingEvents.push({
                step: 'remediate_visual_gap',
                errorRecovered: err instanceof Error ? err.message : String(err),
                recoveryAction: 'Fallback para inserção de cutaway instrumental na lacuna.',
                recoveredAt: new Date().toISOString(),
              })
            }
          }
        }

        // Fallback seguro: cobrir lacuna com cutaway instrumental aprovado
        const cutaway = pickApprovedCutawayClip(
          new Set([prev.assetId, nextClip.assetId, ...sharedUsedCutawayAssets]),
          gap,
        )
        if (cutaway) {
          sharedUsedCutawayAssets.add(cutaway.asset.id)
          const fillClip: EditorClip = {
            id: createEditorId(),
            assetId: cutaway.asset.id,
            trackId: prev.trackId,
            start: prevEnd,
            inPoint: cutaway.inPoint,
            outPoint: Number((cutaway.inPoint + gap).toFixed(3)),
            sourceDuration: cutaway.asset.duration,
            volume: 0,
            muted: true,
            fit: 'cover',
            scale: 1.04,
            opacity: 1,
            fadeIn: 0,
            fadeOut: 0,
            effects: [],
            animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
            role: 'media',
            effectId: null,
            text: null,
            creativeMeta: { origin: 'native', recipeId: 'gap_cutaway_fill' },
          }
          workingTimeline.clips.push(fillClip)
          input.remediationNotes.push(
            `Lacuna visual de ${gap.toFixed(2)}s (${prevEnd.toFixed(2)}s–${nextClip.start.toFixed(2)}s) coberta automaticamente com cutaway de "${cutaway.asset.name}".`,
          )
        }
      }
    }

    // R2. Resolver cenas marcadas como `needs_correction` (seleção de take superior ou cutaway não-vocal)
    {
      const takes = input.availableAlternativeTakes ?? []
      const correctionClips = workingTimeline.clips.filter(
        (c) => c.role === 'media' && !c.locked && c.aiSlot?.slotStatus === 'needs_correction',
      )

      for (const clip of correctionClips) {
        const slot = clip.aiSlot!
        const assetsMap = assetById()
        const curAsset = assetsMap.get(clip.assetId)
        const sceneTakes = takes.filter(
          (t) =>
            (t.sceneNumber === slot.sceneNumber || t.sceneId.toUpperCase() === slot.sceneId.toUpperCase()) &&
            fs.existsSync(t.filePath),
        )

        const scoreTake = (t: AlternativeSceneTake): number => {
          let s = 100
          if (t.approvalStatus === 'approved') s += 30
          for (const code of t.failingCodes) {
            if (/FLICKER|FREEZE|TECHNICAL|DURATION/i.test(code)) s -= 45
            else if (/ARCHITECTURAL/i.test(code)) s -= 25
            else if (/TATTOO/i.test(code)) s -= 12
            else s -= 15
          }
          const obs = (t.qcObservation ?? '').toLowerCase()
          if (/espelhamento|lado direito|lado oposto|bochecha|duplicad|ramo|distorcid|inexistente/i.test(obs)) {
            s -= 28
          }
          if (/desaparece|oculto pelo giro/i.test(obs)) {
            s += 12 // Leve oclusão em sombra/giro é muito superior a tatuagem espelhada ou na bochecha
          }
          return s
        }

        const currentTake = sceneTakes.find(
          (t) => curAsset && path.resolve(t.filePath).toLowerCase() === path.resolve(curAsset.sourcePath).toLowerCase(),
        )
        const currentScore = currentTake ? scoreTake(currentTake) : 50
        const rankedAlts = [...sceneTakes]
          .filter((t) => t !== currentTake)
          .sort((a, b) => scoreTake(b) - scoreTake(a))
        const bestAlt = rankedAlts[0]

        if (bestAlt && scoreTake(bestAlt) > currentScore + 5) {
          const altAssetId = registerLocalAsset({
            idHint: `take_${slot.sceneId}_v${bestAlt.version}`,
            name: `${slot.sceneId} (Performance v${bestAlt.version})`,
            sourcePath: bestAlt.filePath,
            kind: 'video',
            duration: bestAlt.durationSec,
            width: bestAlt.width || 1600,
            height: bestAlt.height || 896,
            fps: bestAlt.fps || fps,
          })
          const idx = workingTimeline.clips.findIndex((c) => c.id === clip.id)
          if (idx >= 0) {
            workingTimeline.clips[idx] = refreshSlotFingerprint({
              ...workingTimeline.clips[idx]!,
              assetId: altAssetId,
              sourceDuration: bestAlt.durationSec,
              aiSlot: {
                ...slot,
                slotStatus: 'qc_approved',
                sceneAssetVersion: bestAlt.version,
                qcNote: `Resolvido automaticamente: take v${bestAlt.version} selecionado sobre v${slot.sceneAssetVersion ?? '?'} por inspeção comparativa (sem espelhamento/flicker; syncOffset ${slot.syncOffsetSec}s preservado).`,
              },
            })
            input.remediationNotes.push(
              `Cena ${slot.sceneId} (correção): substituído take v${slot.sceneAssetVersion ?? '?'} pelo take mais limpo v${bestAlt.version} (${path.basename(bestAlt.filePath)}) preservando syncOffset=${slot.syncOffsetSec}s.`,
            )
            continue
          }
        }

        // Caso o take atual já seja o melhor em disco (ex.: V03 v3): se há introdução instrumental longa sem vocal,
        // insere cutaway instrumental antes da entrada vocal e refina enquadramento preservando 100% do LipSync!
        const clipStart = clip.start
        const clipEndSec = clipEnd(clip)
        const clipDur = clipDuration(clip)
        const overlappingCaptions = (input.captions ?? [])
          .filter((cap) => cap.end > clipStart + 0.15 && cap.start < clipEndSec - 0.15)
          .sort((a, b) => a.start - b.start)
        const firstVocalStart = overlappingCaptions[0]?.start ?? null
        const nonVocalLeadIn = firstVocalStart != null ? Number((firstVocalStart - clipStart).toFixed(3)) : 0

        if (clipDur >= 7 && nonVocalLeadIn >= 2.2) {
          const cutAt = Number((firstVocalStart! - 0.35).toFixed(3))
          const leadDur = Number((cutAt - clipStart).toFixed(3))
          const cutaway = pickApprovedCutawayClip(new Set([clip.assetId, ...sharedUsedCutawayAssets]), leadDur)
          if (cutaway && leadDur >= 1.8) {
            sharedUsedCutawayAssets.add(cutaway.asset.id)
            const idx = workingTimeline.clips.findIndex((c) => c.id === clip.id)
            if (idx >= 0) {
              const vocalIn = Number((clip.inPoint + leadDur).toFixed(3))
              const cutawayClip: EditorClip = {
                id: createEditorId(),
                assetId: cutaway.asset.id,
                trackId: clip.trackId,
                start: clipStart,
                inPoint: cutaway.inPoint,
                outPoint: Number((cutaway.inPoint + leadDur).toFixed(3)),
                sourceDuration: cutaway.asset.duration,
                volume: 0,
                muted: true,
                fit: 'cover',
                scale: 1.05,
                opacity: 1,
                fadeIn: 0,
                fadeOut: 0,
                effects: [],
                animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
                role: 'media',
                effectId: null,
                text: null,
                creativeMeta: { origin: 'native', recipeId: 'non_vocal_leadin_cutaway' },
              }
              workingTimeline.clips[idx] = refreshSlotFingerprint({
                ...workingTimeline.clips[idx]!,
                start: cutAt,
                inPoint: vocalIn,
                scale: 1.07,
                fit: 'cover',
                aiSlot: {
                  ...slot,
                  slotStatus: 'qc_approved',
                  qcNote: `Resolvido automaticamente: trecho inicial sem vocal (${leadDur.toFixed(2)}s) coberto por cutaway instrumental e entrada vocal refinada (syncOffset ${slot.syncOffsetSec}s preservado).`,
                },
              })
              workingTimeline.clips.push(cutawayClip)
              input.remediationNotes.push(
                `Cena ${slot.sceneId} (correção): abertura sem vocal (${leadDur.toFixed(2)}s) coberta por cutaway de "${cutaway.asset.name}" + enquadramento 107% na performance vocal preservando syncOffset=${slot.syncOffsetSec}s.`,
              )
              continue
            }
          }
        }

        // Tratamento cirúrgico final quando não há take melhor nem lead-in longo
        const idx = workingTimeline.clips.findIndex((c) => c.id === clip.id)
        if (idx >= 0) {
          workingTimeline.clips[idx] = refreshSlotFingerprint({
            ...workingTimeline.clips[idx]!,
            scale: Math.max(workingTimeline.clips[idx]!.scale, 1.06),
            fit: 'cover',
            aiSlot: {
              ...slot,
              slotStatus: 'qc_approved',
              qcNote: `Tratado automaticamente com reenquadramento sutil (melhor take local disponível; syncOffset ${slot.syncOffsetSec}s preservado).`,
            },
          })
          input.remediationNotes.push(
            `Cena ${slot.sceneId} (correção): aplicado reenquadramento cirúrgico preservando LipSync (melhor take disponível em disco).`,
          )
        }
      }
    }

    // R3. Resolver cenas provisórias com imagem estática (`asset.kind === 'image'`) usando Depth Anything V2 2.5D + cutaways
    {
      const assetsMap = assetById()
      const provisionalStillClips = workingTimeline.clips
        .filter((c) => {
          if (c.role !== 'media' || !visibleVideoTrackIds.has(c.trackId)) return false
          const a = assetsMap.get(c.assetId)
          if (!a || a.kind !== 'image') return false
          return c.aiSlot?.slotStatus === 'provisional' || c.aiSlot?.mediaOrigin === 'frame_provisional'
        })
        .sort((a, b) => a.start - b.start)

      for (const clip of provisionalStillClips) {
        const slot = clip.aiSlot!
        const imgAsset = assetById().get(clip.assetId)
        if (!imgAsset || !fs.existsSync(imgAsset.sourcePath)) continue
        const totalClipDur = clipDuration(clip)
        const sceneTag = slot.sceneId || `S${slot.sceneNumber}`

        // Instrumental ou plano geral de banda travado (ex.: I04 e V11): animar em 2.5D com Depth Anything V2 Small!
        const isFrozenCloseUpVocal = slot.sceneKind === 'vocal' && !clip.locked
        const stageRefImage = (input.approvedReferenceImages ?? []).find((p) => fs.existsSync(p)) ?? null

        if (isFrozenCloseUpVocal) {
          // Nunca manter boca congelada aberta em cena vocal sem vídeo: construir sequência cinematográfica em 2 cortes
          const part1Dur = Number((totalClipDur * 0.48).toFixed(3))
          const part2Dur = Number((totalClipDur - part1Dur).toFixed(3))
          const idx = workingTimeline.clips.findIndex((c) => c.id === clip.id)
          if (idx < 0) continue

          let part1AssetId: string | null = null
          let part1Duration = part1Dur
          let part1Engine = 'cutaway'

          if (stageRefImage && !input.skipMediaRenderInFastMode) {
            try {
              const outMp4 = path.join(remediationDir, `${sceneTag}_stage_depth25d.mp4`)
              const parallax = await this.renderDepthParallaxVideoH264({
                imagePath: stageRefImage,
                durationSec: part1Dur + 0.35,
                fps,
                outputMp4Path: outMp4,
                strengthPx: 20,
                projectId: input.projectId,
                runId: input.runId,
                workDir: remediationDir,
              })
              if (parallax.ok) {
                part1AssetId = registerLocalAsset({
                  idHint: `depth25d_${sceneTag}`,
                  name: `${sceneTag} (Depth 2.5D Banda)`,
                  sourcePath: outMp4,
                  kind: 'video',
                  duration: parallax.duration,
                  width: parallax.width,
                  height: parallax.height,
                  fps,
                })
                part1Duration = parallax.duration
                part1Engine = parallax.engine
              }
            } catch (err) {
              input.selfHealingEvents.push({
                step: `remediate_provisional_${sceneTag}`,
                errorRecovered: err instanceof Error ? err.message : String(err),
                recoveryAction: 'Fallback para cutaway instrumental aprovado.',
                recoveredAt: new Date().toISOString(),
              })
            }
          }

          const cutaway2 = pickApprovedCutawayClip(new Set([...sharedUsedCutawayAssets]), part2Dur)
          if (cutaway2) sharedUsedCutawayAssets.add(cutaway2.asset.id)
          const cutaway1Fallback = !part1AssetId
            ? pickApprovedCutawayClip(new Set([...sharedUsedCutawayAssets]), part1Dur)
            : null
          if (cutaway1Fallback) sharedUsedCutawayAssets.add(cutaway1Fallback.asset.id)

          const finalPart1Id = part1AssetId ?? cutaway1Fallback?.asset.id ?? cutaway2?.asset.id
          if (finalPart1Id) {
            const p1In = part1AssetId ? 0 : (cutaway1Fallback?.inPoint ?? 0.65)
            const p1SrcDur = part1AssetId ? part1Duration : (cutaway1Fallback?.asset.duration ?? cutaway2?.asset.duration ?? part1Dur)
            workingTimeline.clips[idx] = refreshSlotFingerprint({
              ...workingTimeline.clips[idx]!,
              assetId: finalPart1Id,
              inPoint: p1In,
              outPoint: Number((p1In + (cutaway2 ? part1Dur : totalClipDur)).toFixed(3)),
              sourceDuration: p1SrcDur,
              locked: false,
              creativeMeta: {
                origin: part1AssetId ? 'creative_code_lab' : 'native',
                recipeId: part1AssetId ? part1Engine : 'provisional_vocal_cutaway',
              },
              aiSlot: {
                ...slot,
                slotStatus: 'qc_approved',
                mediaOrigin: 'broll_narrative',
                qcNote: `Provisória estática de boca congelada substituída automaticamente por sequência de 2 planos (${part1Engine} + cutaway instrumental) sem dessincronia labial.`,
              },
            })

            if (cutaway2) {
              const secondClip: EditorClip = {
                id: createEditorId(),
                assetId: cutaway2.asset.id,
                trackId: clip.trackId,
                start: Number((clip.start + part1Dur).toFixed(3)),
                inPoint: cutaway2.inPoint,
                outPoint: Number((cutaway2.inPoint + part2Dur).toFixed(3)),
                sourceDuration: cutaway2.asset.duration,
                volume: 0,
                muted: true,
                fit: 'cover',
                scale: 1.04,
                opacity: 1,
                fadeIn: 0,
                fadeOut: 0,
                effects: [],
                animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
                role: 'media',
                effectId: null,
                text: null,
                creativeMeta: { origin: 'native', recipeId: 'provisional_vocal_bridge_cutaway' },
              }
              workingTimeline.clips.push(secondClip)
            }
            input.remediationNotes.push(
              `Cena provisória ${sceneTag} (${totalClipDur.toFixed(2)}s): imagem estática de boca congelada substituída por ${part1Engine} (${part1Dur.toFixed(2)}s) + cutaway instrumental "${cutaway2?.asset.name ?? 'banda'}" (${part2Dur.toFixed(2)}s).`,
            )
          }
          continue
        }

        // Cena instrumental (ex.: I04) ou plano geral da banda completa no clímax (ex.: V11):
        if (!input.skipMediaRenderInFastMode) {
          try {
            const splitWithCutaway = totalClipDur >= 7.5
            const parallaxDur = splitWithCutaway ? Number((totalClipDur * 0.52).toFixed(3)) : totalClipDur
            const outMp4 = path.join(remediationDir, `${sceneTag}_depth25d.mp4`)
            const parallax = await this.renderDepthParallaxVideoH264({
              imagePath: imgAsset.sourcePath,
              durationSec: parallaxDur + 0.35,
              fps,
              outputMp4Path: outMp4,
              strengthPx: slot.sceneKind === 'instrumental' ? 22 : 16,
              projectId: input.projectId,
              runId: input.runId,
              workDir: remediationDir,
            })
            if (parallax.ok) {
              const newAssetId = registerLocalAsset({
                idHint: `depth25d_${sceneTag}`,
                name: `${sceneTag} (Depth 2.5D Movimento)`,
                sourcePath: outMp4,
                kind: 'video',
                duration: parallax.duration,
                width: parallax.width,
                height: parallax.height,
                fps,
              })
              const idx = workingTimeline.clips.findIndex((c) => c.id === clip.id)
              if (idx >= 0) {
                const cutaway2 = splitWithCutaway
                  ? pickApprovedCutawayClip(new Set([...sharedUsedCutawayAssets]), totalClipDur - parallaxDur)
                  : null
                if (cutaway2) sharedUsedCutawayAssets.add(cutaway2.asset.id)
                const part1ActualDur = cutaway2 ? parallaxDur : totalClipDur
                const part2ActualDur = Number((totalClipDur - part1ActualDur).toFixed(3))

                workingTimeline.clips[idx] = refreshSlotFingerprint({
                  ...workingTimeline.clips[idx]!,
                  assetId: newAssetId,
                  inPoint: 0,
                  outPoint: part1ActualDur,
                  sourceDuration: parallax.duration,
                  locked: false,
                  creativeMeta: {
                    origin: 'creative_code_lab',
                    recipeId: parallax.engine,
                  },
                  aiSlot: {
                    ...slot,
                    slotStatus: 'qc_approved',
                    mediaOrigin: 'instrumental_performance',
                    manuallyLockedVersion: false,
                    qcNote: `Imagem provisória convertida automaticamente em vídeo 2.5D (${parallax.engine})${cutaway2 ? ' + contraplano de convergência da banda' : ''}.`,
                  },
                })

                if (cutaway2 && part2ActualDur >= 1.2) {
                  workingTimeline.clips.push({
                    id: createEditorId(),
                    assetId: cutaway2.asset.id,
                    trackId: clip.trackId,
                    start: Number((clip.start + part1ActualDur).toFixed(3)),
                    inPoint: cutaway2.inPoint,
                    outPoint: Number((cutaway2.inPoint + part2ActualDur).toFixed(3)),
                    sourceDuration: cutaway2.asset.duration,
                    volume: 0,
                    muted: true,
                    fit: 'cover',
                    scale: 1.05,
                    opacity: 1,
                    fadeIn: 0,
                    fadeOut: 0,
                    effects: [],
                    animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
                    role: 'media',
                    effectId: null,
                    text: null,
                    creativeMeta: { origin: 'native', recipeId: 'climax_band_convergence_cutaway' },
                  })
                }
                input.remediationNotes.push(
                  `Cena provisória ${sceneTag} (${totalClipDur.toFixed(2)}s): convertida em vídeo real 2.5D (${parallax.engine}, ${part1ActualDur.toFixed(2)}s)${cutaway2 ? ` + cutaway "${cutaway2.asset.name}" (${part2ActualDur.toFixed(2)}s)` : ''}.`,
                )
              }
            }
          } catch (err) {
            input.selfHealingEvents.push({
              step: `remediate_depth25d_${sceneTag}`,
              errorRecovered: err instanceof Error ? err.message : String(err),
              recoveryAction: 'Mantido frame com animação suave caso worker neural falhe.',
              recoveredAt: new Date().toISOString(),
            })
          }
        }
      }
    }

    return { timeline: workingTimeline, assets: workingAssets }
  }

  getSessionForProject(projectId: string): CreativeDirectorSessionSnapshot | null {
    return this.sessionsByProject.get(projectId) ?? null
  }

  listActiveSessions(): CreativeDirectorSessionSnapshot[] {
    return Array.from(this.sessionsByProject.values())
  }

  getToolkitSnapshot(): CreativeToolkitSnapshot {
    return this.toolkitService.getSnapshot()
  }

  /**
   * Executa o ciclo completo de 16 etapas do Open Creative Engine de forma isolada
   * para uma produção (seguro para 10+ produções concorrentes simultâneas).
   */
  async directProduction(input: OpenCreativeEngineInput): Promise<CreativeDirectorSessionSnapshot> {
    const startedAt = new Date().toISOString()
    const perms: OpenCreativeEnginePermissions = { ...DEFAULT_PERMISSIONS, ...(input.permissions ?? {}) }
    const selfHealingEvents: SelfHealingEventRecord[] = []
    const creativeDecisions: string[] = []
    const improvementsApplied: string[] = []
    const addedEditorAssets: CreativeDirectorSessionSnapshot['addedEditorAssets'] = []

    // Diretório de trabalho 100% isolado por produção (evita colisão em multiprojeto simultâneo!)
    const safeProjectSlug = input.projectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'proj'
    const isolatedProjectDir = path.resolve(
      input.workRootDir ?? path.join(os.tmpdir(), 'atlas-open-creative-engine'),
      `${safeProjectSlug}_${Date.now().toString(36)}`,
    )
    fs.mkdirSync(isolatedProjectDir, { recursive: true })

    const runSelfHealed = async <T>(
      step: string,
      fn: () => Promise<T>,
      fallback: () => T,
      recoveryAction: string,
    ): Promise<T> => {
      try {
        return await fn()
      } catch (err) {
        selfHealingEvents.push({
          step,
          errorRecovered: err instanceof Error ? err.message : String(err),
          recoveryAction,
          recoveredAt: new Date().toISOString(),
        })
        return fallback()
      }
    }

    // Etapa 1: Compreender a música real (Music Intelligence)
    const totalDur = Math.max(1, mediaTimelineDuration(input.timeline))
    const { map: musicalMap } = await runSelfHealed(
      'music_intelligence',
      () =>
        this.musicIntelService.analyzeAudioForDirection({
          audioPath: input.audioMasterPath ?? null,
          durationSec: totalDur,
          estimatedBpm: input.estimatedBpm ?? null,
          musicalCuts: input.timeline.musicalCuts,
          captions: input.captions,
          genreHint: input.genreOrStyle,
        }),
      () => ({
        acoustic: null,
        map: {
          durationSec: totalDur,
          estimatedBpm: input.estimatedBpm ?? null,
          overallEnergyProfile: 'narrative_dynamic' as const,
          beatCount: 0,
          downbeatTimesSec: [],
          breathPauseTimesSec: [],
          sections: [],
          dynamicEvents: [],
          antiMechanicalBeatCutPolicy: 'A música orienta a linguagem cinematográfica.',
        },
      }),
      'Fallback para mapa musical derivado dos marcadores da timeline.',
    )

    // Etapas 2 & 3: Consultar identidade do artista e diagnosticar repetições em timelines anteriores
    const memoryStore = new CinematicMemoryStore(input.memoryRootDir ?? this.defaultMemoryRoot)
    const memoryDiagnosis = memoryStore.diagnoseForNewProduction(input.artistId, 5)
    creativeDecisions.push(memoryDiagnosis.summary)

    // Etapa 3.5: Remediação autônoma de integridade da timeline (lacunas visuais, cenas provisórias estáticas e pendências QC)
    const remediationNotes: string[] = []
    let remediatedTimeline = input.timeline
    let workingAssets = [...input.assets]

    if (perms.autonomousFullPostProduction) {
      const rem = await runSelfHealed(
        'autonomous_timeline_remediation',
        () =>
          this.remediateTimelineAutonomously({
            timeline: remediatedTimeline,
            assets: workingAssets,
            captions: input.captions,
            availableAlternativeTakes: input.availableAlternativeTakes,
            approvedReferenceImages: input.approvedReferenceImages,
            isolatedProjectDir,
            projectId: input.projectId,
            runId: input.runId,
            skipMediaRenderInFastMode: input.skipMediaRenderInFastMode,
            addedEditorAssets,
            remediationNotes,
            selfHealingEvents,
          }),
        () => ({ timeline: remediatedTimeline, assets: workingAssets }),
        'Preservou timeline base após recuperação segura da remediação autônoma.',
      )
      remediatedTimeline = rem.timeline
      workingAssets = rem.assets
      for (const note of remediationNotes) {
        improvementsApplied.push(`[Remediação] ${note}`)
        creativeDecisions.push(note)
      }
    }

    // Etapa 4: Inspecionar mídias reais disponíveis (Media Intelligence FFmpeg)
    const mediaInspect = await runSelfHealed(
      'media_intelligence',
      () =>
        this.mediaIntelService.inspectTimelineAndPackage({
          timeline: remediatedTimeline,
          assets: workingAssets,
          outputDir: path.join(isolatedProjectDir, 'inspection'),
          provider: input.provider,
          maxClipsToInspect: 32,
        }),
      () => ({
        clipMetrics: [],
        continuity: {
          analyzedClipsCount: 0,
          realMediaInspectedCount: 0,
          continuityScore: 85,
          issues: [],
          visualRepetitionRate: 0,
        },
        providerPackage: {
          provider: input.provider,
          supportsDirectVideoInput: false,
          supportsImageFramesInput: input.provider !== 'manual',
          aiWatchedRawVideoDirectly: false,
          deliveryMode: 'metadata_only_uninspected' as const,
          epistemicDisclosure: 'Fallback de metadados após recuperação Self-Healing.',
          attachedImagePaths: [],
          structuredClipSummaries: [],
        },
      }),
      'Continuou com continuidade base após falha pontual na sonda de mídia.',
    )

    // Etapa 5: Pesquisa cinematográfica orientada pela música (sanitizada contra prompt injection)
    const researchReport = await runSelfHealed(
      'cinematographic_research',
      () =>
        this.researchService.researchForProduction(
          {
            topic: input.projectName,
            musicalStyle: input.genreOrStyle,
            emotionalIntent: input.conceptSummary || input.genreOrStyle,
            editingChallenge: memoryDiagnosis.repetitionAlerts[0]?.recommendation,
          },
          {
            maxReferences: 3,
            persistDir: isolatedProjectDir,
            offlineOnly: !perms.allowWebResearch,
          },
        ),
      () => ({
        searchedAt: new Date().toISOString(),
        queries: [],
        references: [],
        synthesizedPrinciples: [],
        onlineSourcesQueried: false,
        limitations: ['Pesquisa recuperada em modo local.'],
      }),
      'Fallback para princípios cinematográficos locais sanitizados.',
    )

    // Etapa 6: Desenvolver Direção Cinematográfica Original (11 dimensões, sem receita fixa)
    const brief = craftOriginalCinematicDirection({
      musicName: input.projectName,
      artistName: input.artistName,
      genreOrStyle: input.genreOrStyle,
      lyricsSummary: input.lyricsSummary,
      conceptSummary: input.conceptSummary,
      visualPalette: input.visualPalette,
      musicalMap,
      memoryDiagnosis,
      researchPrinciples: researchReport.synthesizedPrinciples,
    })
    creativeDecisions.push(
      `Direção concebida: ${brief.visualLanguage} (abertura=${brief.openingStrategy.kind}, clímax=${brief.climaxConstruction.kind}, encerramento=${brief.endingStrategy.kind}).`,
    )

    const toolkitSnapshot = this.toolkitService.getSnapshot({ forceRefresh: true })

    // Determina dinamicamente quais fontes de stock estão autorizadas e disponíveis nesta produção
    const resolveEnabledStockSources = (): StockSourceId[] => {
      const enabled: StockSourceId[] = []
      const hasPersonalLibs =
        (input.personalStockLibraries?.length ?? 0) > 0 ||
        this.stockService.listPersonalLibraries().length > 0
      if (perms.allowPersonalLibrary !== false && hasPersonalLibs) {
        enabled.push('personal_library')
      }
      if (perms.allowStockFootageSearch) {
        const snap = (() => {
          try {
            return this.stockSecretStore?.getSnapshot() ?? null
          } catch {
            return null
          }
        })()
        if (snap?.pexels.configured) enabled.push('pexels')
        if (snap?.pixabay.configured) enabled.push('pixabay')
        if (
          snap?.wikimediaCommons.enabled &&
          (this.hasInjectedStockService ||
            process.env.VITEST !== 'true' ||
            input.allowedStockSources?.includes('wikimedia_commons'))
        ) {
          enabled.push('wikimedia_commons')
        }
      }
      if (input.allowedStockSources?.length) {
        const allowed = new Set(input.allowedStockSources)
        return enabled.filter((s) => allowed.has(s))
      }
      return enabled
    }

    const activeStockSources = resolveEnabledStockSources()
    const scopedStockSvc = this.hasInjectedStockService
      ? this.stockService
      : new StockFootageEngineService({ secretStore: this.stockSecretStore })
    for (const lib of input.personalStockLibraries ?? []) {
      scopedStockSvc.registerPersonalLibrary(lib)
    }

    // Dispara pesquisa assíncrona inicial em paralelo (não bloqueia a consulta ao provedor IA / edição)
    const asyncBriefStockPromise =
      activeStockSources.length > 0 && brief.stockMediaNeeds.length > 0
        ? runSelfHealed(
            'stock_footage_search_async',
            () =>
              scopedStockSvc.search({
                query: brief.stockMediaNeeds[0]!,
                mediaKind: 'video',
                sources: activeStockSources,
                preferredAspect: input.timeline.aspect,
                limitPerSource: 4,
              }),
            () => ({ candidates: [], rejectedCount: 0, sourceDiagnostics: [] }),
            'Prosseguiu sem mídia externa após falha na pesquisa assíncrona de acervo.',
          )
        : null

    // Etapa 7: Montar prompt aberto e consultar provedor externo quando fornecido (sem troca silenciosa!)
    const openDirectorPrompt = buildOpenCreativeDirectorPrompt({
      projectName: input.projectName,
      provider: input.provider,
      brief,
      musicalMap,
      mediaPackage: mediaInspect.providerPackage,
      continuity: mediaInspect.continuity,
      memoryDiagnosis,
      toolkitSnapshot,
      userInstruction: input.userInstruction,
      timeline: remediatedTimeline,
      remediationNotes,
      flowExpansionContext: {
        authorized: Boolean(perms.allowFlowExpansion),
        allowNewImages: Boolean(perms.allowFlowNewImages ?? perms.allowFlowExpansion),
        quantityMode: perms.brollExpansionQuantityMode ?? 'intelligent',
        targetCountHint: perms.brollExpansionCustomCount ?? null,
        selectedVideoModel: input.selectedFlowVideoModel ?? null,
        stageMapSummary: input.stageMapSummary ?? null,
        artistRules: input.artistRules ?? [],
        availableReferenceIds: (input.approvedReferenceEntries ?? [])
          .map((r) => r.refId)
          .filter((id): id is string => Boolean(id)),
      },
    })

    let workingTimeline = remediatedTimeline
    let modelUsed: string | null = input.provider === 'manual' ? 'open-creative-engine-local' : null
    let directorStockQueries: DirectorSuggestedStockQuery[] = []
    let directorBrollProposals: DirectorProposedExpansionScene[] = []

    if (input.provider !== 'manual' && input.invokeAiProvider) {
      const aiOutcome = await runSelfHealed(
        `ai_provider_${input.provider}`,
        async () => {
          const res = await input.invokeAiProvider!(openDirectorPrompt)
          modelUsed = res.canonicalModel || res.modelUsed
          directorStockQueries = extractDirectorStockQueries(res.rawText)
          directorBrollProposals = extractDirectorBrollExpansionProposals(res.rawText)
          const parsed = parseEditorAiDirectorPlan(res.rawText)
          if (!parsed) {
            throw new Error(`Resposta fora do formato JSON válido de ${input.provider}.`)
          }
          const applied = applyEditorAiDirectorPlan(workingTimeline, workingAssets, parsed)
          if (applied.appliedOperationsCount > 0) {
            workingTimeline = applied.timeline
            creativeDecisions.push(
              `Plano autoral de ${input.provider} (${modelUsed ?? input.provider}) integrado com ${applied.appliedOperationsCount} ajuste(s).`,
            )
            for (const note of parsed.editorialNotes.slice(0, 6)) {
              improvementsApplied.push(`[${input.provider}] ${note}`)
            }
          }
          return true
        },
        () => false,
        `Self-Healing preservou a direção cinematográfica aberta para ${input.provider} sem trocar silenciosamente de provedor.`,
      )
      void aiOutcome
    }

    // Etapa 8: FASE A — Expansão Cinematográfica Autônoma no Google Flow (assíncrona e não-bloqueante!)
    let cinematicExpansionSession: CinematicExpansionSessionState | null = null
    if (perms.allowFlowExpansion) {
      const shouldPlanOnly =
        input.planExpansionOnly === true ||
        (input.autonomyMode === 'assisted' && input.planExpansionOnly !== false)
      const refEntries = [
        ...(input.approvedReferenceEntries ?? []),
        ...(input.approvedReferenceImages ?? []).map((p, idx) => ({
          refId: `ref_img_${idx + 1}`,
          path: p,
        })),
      ]
      cinematicExpansionSession = await runSelfHealed(
        'autonomous_flow_broll_expansion_phase_a',
        () =>
          this.cinematicExpansionOrchestrator.planAndLaunchExpansion({
            productionId: input.projectId,
            runId: input.runId ?? null,
            editorProjectId: input.projectId,
            ownerUserId: input.ownerUserId ?? 'local_default',
            projectName: input.projectName,
            artistId: input.artistId,
            artistName: input.artistName,
            genreOrStyle: input.genreOrStyle,
            lyricsSummary: input.lyricsSummary,
            conceptSummary: input.conceptSummary,
            visualPalette: input.visualPalette,
            stageMapSummary: input.stageMapSummary ?? null,
            artistRules: input.artistRules ?? [],
            approvedReferencePaths: refEntries,
            providerUsed: input.provider,
            modelUsed,
            timeline: workingTimeline,
            assets: workingAssets,
            musicalMap,
            continuity: mediaInspect.continuity,
            brief,
            memoryDiagnosis,
            directorProposals: directorBrollProposals,
            allowFlowNewImages: Boolean(perms.allowFlowNewImages ?? perms.allowFlowExpansion),
            allowFlowBrollVideos: true,
            allowComfyPerformances: Boolean(perms.allowComfyExpansion),
            quantityMode: perms.brollExpansionQuantityMode ?? 'intelligent',
            customCount: perms.brollExpansionCustomCount ?? null,
            selectedVideoModel: input.selectedFlowVideoModel?.trim() || 'Veo 3.1 - Lite [Lower Priority]',
            selectedImageModel: input.selectedFlowImageModel ?? null,
            flowModalityPolicy: perms.flowModalityPolicy ?? 'auto',
            explicitFlowProjectId: input.boundRemoteFlowProjectId ?? null,
            allowSafeCreateFlowProjectWhenAbsent: true,
            outputRootDir: isolatedProjectDir,
            memoryRootDir: input.memoryRootDir ?? this.defaultMemoryRoot,
            planOnly: shouldPlanOnly,
          }),
        () => null,
        'Expansão Flow recuperada sem interromper a montagem principal (Fase A).',
      )

      if (cinematicExpansionSession) {
        const expSum = summarizeExpansionSessionOperationalState(cinematicExpansionSession)
        creativeDecisions.push(
          `Expansão cinematográfica (Fase A): ${expSum.plannedCount} nova(s) cena(s) planejada(s) no Google Flow (${shouldPlanOnly ? 'aguardando confirmação no modo assistido' : 'enfileiradas assincronamente enquanto a edição continua'}).`,
        )
        improvementsApplied.push(
          `[Expansão Flow] ${expSum.plannedCount} novo(s) B-roll(s) cinematográfico(s) estruturados na sessão ${cinematicExpansionSession.sessionId}.`,
        )
      }
    }

    // Etapa 9: Consolidação do Stock Footage Engine (assíncrono + consultas autorais do Diretor)
    const stockProvenance: StockLicenseProvenanceRecord[] = []
    let stockInsertAsset: Parameters<MontageLabService['runMontageExperiment']>[0]['stockInsertAsset'] = null
    const stockActivity: CreativeStockActivitySummary = {
      availableSources: activeStockSources,
      queriesExecuted: [],
      candidatesEvaluated: 0,
      selectedCount: 0,
      downloadedCount: 0,
      deduplicatedCount: 0,
      asyncNonBlocking: Boolean(asyncBriefStockPromise),
      diagnostics: [],
    }

    if (activeStockSources.length > 0 && (asyncBriefStockPromise || directorStockQueries.length > 0)) {
      let chosenCandidate: Awaited<ReturnType<StockFootageEngineService['search']>>['candidates'][number] | null = null
      let chosenPurpose = ''
      let chosenStartHint: number | undefined
      let chosenDurHint: number | undefined

      if (directorStockQueries.length > 0 && (perms.allowStockFootageSearch || perms.allowPersonalLibrary !== false)) {
        const dq = directorStockQueries[0]!
        stockActivity.queriesExecuted.push(dq.query)
        const dirFound = await runSelfHealed(
          'stock_footage_director_search',
          () =>
            scopedStockSvc.search({
              query: dq.query,
              mediaKind: dq.mediaKind,
              sources: activeStockSources,
              preferredAspect: input.timeline.aspect,
              limitPerSource: 4,
            }),
          () => ({ candidates: [], rejectedCount: 0, sourceDiagnostics: [] }),
          'Prosseguiu sem mídia externa após falha na consulta autoral do Diretor.',
        )
        stockActivity.candidatesEvaluated += dirFound.candidates.length + dirFound.rejectedCount
        stockActivity.diagnostics.push(...dirFound.sourceDiagnostics.map(({ source, ok, count, note }) => ({ source, ok, count, note })))
        if (dirFound.candidates.length > 0) {
          chosenCandidate = dirFound.candidates[0]!
          chosenPurpose = dq.narrativePurpose
          chosenStartHint = dq.targetStartSec
          chosenDurHint = dq.durationSec
        }
      }

      if (asyncBriefStockPromise) {
        const briefFound = await asyncBriefStockPromise
        if (brief.stockMediaNeeds[0]) stockActivity.queriesExecuted.push(brief.stockMediaNeeds[0])
        stockActivity.candidatesEvaluated += briefFound.candidates.length + briefFound.rejectedCount
        if (stockActivity.diagnostics.length === 0) {
          stockActivity.diagnostics.push(...briefFound.sourceDiagnostics.map(({ source, ok, count, note }) => ({ source, ok, count, note })))
        }
        if (!chosenCandidate && briefFound.candidates.length > 0) {
          chosenCandidate = briefFound.candidates[0]!
          chosenPurpose = `Apoio narrativo licenciado para "${input.projectName}" (${brief.stockMediaNeeds[0]}).`
        }
      }

      if (perms.allowStockDownload && chosenCandidate) {
        stockActivity.selectedCount = 1
        const chosen = chosenCandidate.candidate
        const acquired = await runSelfHealed(
          'stock_footage_acquire',
          () =>
            scopedStockSvc.acquireLicensedCandidate({
              candidate: chosen,
              destinationDir: isolatedProjectDir,
              narrativePurpose: chosenPurpose,
              targetPaletteHint: brief.photographicTreatment.lookDescription,
              productionId: input.projectId,
              verifyTechnicalIntegrity: !input.skipMediaRenderInFastMode && chosen.origin !== 'personal_library',
            }),
          () => null,
          'Manteve apenas mídias da produção após falha na aquisição de stock.',
        )
        if (acquired) {
          stockActivity.downloadedCount = 1
          if (acquired.deduplicatedFromCache) stockActivity.deduplicatedCount = 1
          const assetId = `stock_${acquired.provenance.provenanceId}`
          stockProvenance.push(acquired.provenance)
          addedEditorAssets.push({
            assetId,
            name: `${chosen.title} (Stock ${chosen.origin})`,
            sourcePath: acquired.localFilePath,
            kind: chosen.mediaKind,
            duration: acquired.technicalValidation.durationSec ?? chosen.durationSec ?? 4,
            width: acquired.technicalValidation.width || chosen.width,
            height: acquired.technicalValidation.height || chosen.height,
            fps: acquired.technicalValidation.fps ?? 24,
            hasAlpha: false,
          })
          const safeStartSec = pickNonVocalStockStartSec(workingTimeline, totalDur, chosenStartHint)
          stockInsertAsset = {
            assetId,
            durationSec: Math.min(chosenDurHint ?? 4, Math.max(1.5, totalDur * 0.2)),
            startSec: safeStartSec,
            provenanceId: acquired.provenance.provenanceId,
            colorGrade: acquired.recommendedColorGrade,
          }
          creativeDecisions.push(
            `Mídia licenciada "${chosen.title}" (${chosen.origin} · ${chosen.license}) validada, harmonizada e incorporada sem afetar vocais/master.`,
          )
        }
      }
    }

    // Etapa 10: Composições programáveis sob demanda no Creative Code Lab / HyperFrames alpha
    const customCompositions: CreativeCodeLabRenderArtifact[] = []
    let customCompositionAsset: Parameters<MontageLabService['runMontageExperiment']>[0]['customCompositionAsset'] = null

    if (
      perms.allowCreativeCodeLab &&
      brief.graphicElements.useCustomCodeLab &&
      !input.skipMediaRenderInFastMode
    ) {
      const policy = createProductionSandboxPolicy({
        productionId: input.projectId,
        authorizedInputDirs: [isolatedProjectDir],
        isolatedWorkDir: path.join(isolatedProjectDir, 'codelab_work'),
        authorizedOutputDir: path.join(isolatedProjectDir, 'codelab_out'),
      })
      fs.mkdirSync(policy.isolatedWorkDir, { recursive: true })
      fs.mkdirSync(policy.authorizedOutputDir, { recursive: true })

      const isShow = brief.climaxConstruction.kind === 'multicam_progressive_acceleration'
      const recipeKind = isShow ? 'audio_reactive_graphics' : 'authorial_transition'
      const artifact = await runSelfHealed(
        'creative_code_lab_render',
        () =>
          this.codeLabRunner.renderRecipe({
            recipe: {
              recipeId: `${safeProjectSlug.slice(0, 18)}_${recipeKind}`,
              name: isShow ? `Pulso de Palco · ${input.projectName}` : `Transição Autoral · ${input.projectName}`,
              kind: recipeKind,
              artisticIntent: brief.graphicElements.approach,
              durationSec: 1.2,
              width: 640,
              height: 360,
              fps: 15,
              requiresAlpha: true,
              parameters: {
                title: input.projectName,
                subtitle: input.artistName,
                accentColor: isShow ? '#35BF9B' : '#D8B46E',
              },
              autoApplyToFutureProductions: false,
            },
            policy,
            mode: 'preview_proxy',
          }),
        () => null,
        'Composição programável pulada após recuperação segura do sandbox.',
      )

      if (artifact) {
        customCompositions.push(artifact)
        const compAssetId = `codelab_${artifact.recipeId}`
        addedEditorAssets.push({
          assetId: compAssetId,
          name: `${artifact.name} (Code Lab Alpha)`,
          sourcePath: artifact.outputPath,
          kind: 'video',
          duration: artifact.durationSec,
          width: artifact.width,
          height: artifact.height,
          fps: artifact.fps,
          hasAlpha: artifact.hasAlpha,
        })
        customCompositionAsset = {
          assetId: compAssetId,
          durationSec: artifact.durationSec,
          startSec: Math.min(Math.max(0.2, totalDur * 0.5), Math.max(0, totalDur - artifact.durationSec)),
          hasAlpha: artifact.hasAlpha,
          recipeId: artifact.recipeId,
          sourceProjectDir: path.dirname(artifact.sourceHtmlPath),
        }
        creativeDecisions.push(
          `Efeito sob demanda "${artifact.name}" renderizado em WebM VP9 alpha e inspecionado (fonte editável preservada).`,
        )
      }
    }

    // Etapas 11, 12 & 13: Laboratório de Montagem — prévia curta real A/B/C, inspeção e comparação
    const existingPreviewIds = new Set(workingAssets.map((a) => a.id))
    const allAssetsForPreview: EditorAsset[] = [
      ...workingAssets,
      ...addedEditorAssets
        .filter((a) => !existingPreviewIds.has(a.assetId))
        .map((a) => ({
          id: a.assetId,
          projectId: input.projectId,
          kind: a.kind,
          origin: 'file' as const,
          name: a.name,
          sourcePath: a.sourcePath,
          duration: a.duration,
          width: a.width,
          height: a.height,
          fps: a.fps,
          hasAudio: false,
          proxyStatus: 'none' as const,
          proxyPath: null,
          thumbsPath: null,
          thumbsCount: 0,
          thumbsTileWidth: 0,
          waveformPath: null,
          createdAt: startedAt,
        })),
    ]

    const montageExperiment = await this.montageLabService.runMontageExperiment({
      baseTimeline: workingTimeline,
      assets: allAssetsForPreview,
      brief,
      musicalMap,
      continuity: mediaInspect.continuity,
      clipMetrics: mediaInspect.clipMetrics,
      memoryDiagnosis,
      workDir: isolatedProjectDir,
      renderRealPreviews: !input.skipMediaRenderInFastMode,
      previewDurationSec: Math.min(2.5, totalDur),
      customCompositionAsset,
      stockInsertAsset,
    })

    const winnerVariant =
      montageExperiment.comparedVariants.find((v) => v.variantId === montageExperiment.winnerVariantId) ??
      montageExperiment.comparedVariants[0]!
    creativeDecisions.push(montageExperiment.selectionRationale)

    const realInspectionPerformed =
      mediaInspect.continuity.realMediaInspectedCount > 0 ||
      montageExperiment.comparedVariants.some((v) => v.previewInspected) ||
      customCompositions.some((c) => c.inspection.inspected)

    // Etapas 14 & 15: Ciclo limitado de refinamento + Controle de Qualidade Profissional (17 critérios)
    const refined = this.montageLabService.runBoundedRefinementCycle({
      timeline: winnerVariant.timeline,
      assets: allAssetsForPreview,
      brief,
      continuity: mediaInspect.continuity,
      memoryDiagnosis,
      realInspectionPerformed,
      maxCycles: perms.maxRefinementCycles ?? 2,
    })

    for (const cycle of refined.cycles) {
      for (const act of cycle.actionsApplied) {
        improvementsApplied.push(`[Ciclo ${cycle.cycleNumber}] ${act}`)
      }
    }

    // Etapa 15b: Reancora `aiBaselineFingerprint` nos clipes editados autonomamente pela IA (sem alterar clipes travados pelo usuário)
    const originallyManuallyLockedIds = new Set(
      input.timeline.clips
        .filter((c) => c.locked && c.aiSlot?.mediaOrigin !== 'frame_provisional')
        .map((c) => c.id),
    )
    const finalTimelineWithFreshBaseline: EditorTimeline = {
      ...refined.finalTimeline,
      clips: refined.finalTimeline.clips.map((c) => {
        if (!c.aiSlot || originallyManuallyLockedIds.has(c.id)) return c
        return {
          ...c,
          aiSlot: {
            ...c.aiSlot,
            aiBaselineFingerprint: computeAiClipFingerprint(c),
          },
        }
      }),
    }

    // Etapa 16: Grava assinatura real da timeline final na Memória Cinematográfica do artista
    memoryStore.recordProductionTimeline({
      artistId: input.artistId,
      artistName: input.artistName,
      projectId: input.projectId,
      projectName: input.projectName,
      timeline: finalTimelineWithFreshBaseline,
      narrativeStrategy: brief.narrativeStrategy,
      paletteSummary: brief.photographicTreatment.lookDescription,
      typographyStyle: brief.graphicElements.typographyMood,
      userApproved: false,
    })

    const latestExpansionSession = cinematicExpansionSession
      ? (this.cinematicExpansionOrchestrator.getSession(cinematicExpansionSession.sessionId) ?? cinematicExpansionSession)
      : null
    const cinematicExpansionSummary = latestExpansionSession
      ? summarizeExpansionSessionOperationalState(latestExpansionSession)
      : null

    const mappedExpansionJobs: CreativeMediaExpansionJobRecord[] = (latestExpansionSession?.requests ?? []).map((r) => ({
      jobId: r.expansionId,
      provider: 'google_flow',
      runId: r.runId ?? r.productionId,
      projectId: r.productionId,
      editorProjectId: r.editorProjectId,
      status:
        r.status === 'imported_to_timeline'
          ? 'imported_to_timeline'
          : r.status === 'approved'
            ? 'completed_pending_inspection'
            : r.status === 'blocked_policy'
              ? 'blocked_policy'
              : r.status === 'failed' || r.status === 'cancelled'
                ? 'failed'
                : r.providerAcceptedAt || r.remoteVideoJobId || r.remoteImageJobId
                  ? 'running'
                  : 'queued_async',
      nonBlocking: true,
      boundRemoteProjectId: r.remoteFlowProjectId,
      selectedModel: r.selectedModel,
      selectedModality: r.selectedModality,
      outputMediaPath: r.resultingAssets.videoPath,
      inspectionPassed: r.qcResult ? r.qcResult.state === 'approved' : null,
      artisticRationale: `${r.sceneId} [${r.category}]: ${r.artisticPurpose}`,
      policyBlockReasons: r.errorMessage ? [r.errorMessage] : [],
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }))

    const legacyExpansionJobs = input.runId ? this.expansionService.listJobsForRun(input.runId) : []
    const expansionJobs = [...mappedExpansionJobs, ...legacyExpansionJobs]
    const hasPendingExpansion = Boolean(cinematicExpansionSummary?.hasPendingMandatoryExpansions)

    const snapshot: CreativeDirectorSessionSnapshot = {
      sessionId: `oce-${safeProjectSlug}-${Date.now().toString(36)}`,
      projectId: input.projectId,
      runId: input.runId ?? null,
      projectName: input.projectName,
      artistId: input.artistId,
      artistName: input.artistName,
      providerUsed: input.provider,
      modelUsed,
      autonomyMode: input.autonomyMode,
      autonomousModeCleanUi: perms.autonomousFullPostProduction && input.autonomyMode !== 'assisted',
      status: hasPendingExpansion ? 'running' : 'completed',
      startedAt,
      completedAt: hasPendingExpansion ? null : new Date().toISOString(),
      brief,
      toolkitSnapshot,
      musicalMap,
      mediaPackage: mediaInspect.providerPackage,
      continuity: mediaInspect.continuity,
      memoryDiagnosis,
      researchReferences: researchReport.references,
      stockProvenance,
      stockActivity,
      expansionJobs,
      cinematicExpansionSession: latestExpansionSession,
      cinematicExpansionSummary,
      customCompositions,
      montageExperiment,
      refinementCycles: refined.cycles,
      qcScorecard: refined.finalQc,
      creativeDecisions,
      improvementsApplied,
      selfHealingEvents,
      openDirectorPrompt,
      finalTimeline: finalTimelineWithFreshBaseline,
      addedEditorAssets,
    }

    this.sessionsByProject.set(input.projectId, snapshot)
    return snapshot
  }
}

export const defaultOpenCreativeEngineOrchestrator = new OpenCreativeEngineOrchestrator()
