import { usesAuthorialEditing } from '../../../shared/aiStudio/productionDirectorConfig'
/**
 * Serviço de Edição Automática Progressiva do Atlas Studio.
 *
 * Responsabilidades:
 * 1. Criação automática e única do projeto no Editor assim que o storyboard é concluído
 *    (áudio master travado, cortes musicais, legendas Whisper reutilizadas sem retranscrever,
 *    estrutura das cenas, espaços reservados e contratos HyperFrames).
 * 2. Importação automática e assíncrona de qualquer mídia disponível localmente
 *    (LipSync vocal, performance instrumental, B-roll Veo, regeneração individual, import manual),
 *    independente da ordem de conclusão (ex.: V05 antes de V01, B-roll antes de LipSync).
 * 3. Atualização estritamente incremental por trecho: nunca reconstrói a timeline inteira,
 *    nunca duplica clipes e preserva 100% das edições manuais do usuário (cortes, posições,
 *    durações, legendas, transições, efeitos, sincronia e versões travadas).
 * 4. Preservação paralela da montagem original da IA (`ai_original_timeline_json`) para que
 *    "Restaurar montagem da IA" continue funcionando com todas as mídias já concluídas.
 * 5. Isolamento multiprojeto e serialização por `runId` (zero race condition em importações simultâneas).
 */

import fs from 'node:fs'
import path from 'node:path'
import type { AiStudioRun, AiStudioSceneAssetRecord } from '../../../shared/aiStudio/types'
import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import { selectSceneTake } from '../../../shared/aiStudio/sceneTakeSelection'
import { validateTimelineAgainstMaster, type TimelineValidationReport } from '../../../shared/aiStudio/timelinePatchOps'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  formatTimecode,
  type EditorAsset,
  type EditorClip,
  type EditorProject,
  type EditorProjectChangedEvent,
  type EditorTimeline,
  type EditorTrack,
} from '../../../shared/editor/types'
import {
  attachDefaultArtistWatermarkIfAbsent,
  ensureArtistSignatureWatermarkAsset,
} from '../editor/artistWatermarkGenerator'
import { reserveWatermarkDesign } from '../editor/videoWatermark'
import {
  attachClosingCreditsOverlayClip,
  buildDefaultFinalMessage,
  buildProductionCreditsList,
  CLOSING_CREDITS_SLOT_ID,
  ensureClosingCreditsOverlayAsset,
} from '../editor/artistOutroCreditsGenerator'
import { isClosingSceneAttributes, readClosingSceneMessage } from '../../../shared/aiStudio/closingScene'
import {
  createEditorId,
  isPlaceholderClip,
  makeTrack,
  normalizeTimeline,
  placeholderAssetId,
  textAssetId,
} from '../../../shared/editor/timelineOps'
import {
  computeAiClipFingerprint,
  isClipManuallyEdited,
  isPlaceholderAssetId,
  repairInvoluntaryTimelineGaps,
  summarizeProgressiveTimeline,
  type EditorClipAiSlotMeta,
  type EditorClipMediaOrigin,
  type EditorSceneSlotStatus,
  type ProgressiveAssemblySummary,
} from '../../../shared/editor/progressiveEdit'
import {
  buildHyperFramesSlotContracts,
  buildMusicalCutMarkers,
  buildSongEditorialProfile,
  resolveSceneEditorialClipParams,
  type EditorialSceneDescriptor,
  type SongEditorialProfile,
} from '../../../shared/editor/audiovisualEditingIntelligence'
import {
  autoUpgradeImageClipsToVideos,
  extractSceneIdentityFromAsset,
  type SceneUpgradeHint,
} from '../../../shared/editor/autoVideoUpgrade'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'

type StoryboardSceneRecord = ReturnType<typeof aiStudioRepository.listStoryboardScenes>[number]
import { editorRepository } from '../../repositories/editorRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { logger } from '../logging/logger'
import { getRunMasterTrack } from './ltxSceneInputBinding'
import { writeAtomicJsonArtifact } from './projectWorkspaceLayout'

export const PROGRESSIVE_TRACK_NAMES = {
  TITLES: 'Títulos & Créditos',
  CAPTIONS: 'Legendas Sincronizadas',
  COLOR: 'Color Grading Base',
  BROLL: 'B-roll Veo (Mudo)',
  VOCAL: 'Cenas Principais / LipSync (Mudo)',
  MASTER_AUDIO: 'Master WAV Original (Travada)',
} as const

export interface ProgressiveEditorCallbacks {
  onEditorProjectChanged?: (event: EditorProjectChangedEvent) => void
  onRunUpdated?: (runId: string, ownerUserId: string) => void
}

export interface ProgressiveSyncResult {
  editorProjectId: string
  timelineVersion: number
  createdProject: boolean
  updatedSceneNumbers: number[]
  preservedManualScenes: number[]
  summary: ProgressiveAssemblySummary
  validation: TimelineValidationReport
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function toSceneDescriptor(scene: StoryboardSceneRecord): EditorialSceneDescriptor {
  const attrs = (scene.attributes ?? {}) as Record<string, unknown>
  const sceneId = String(attrs.sceneId || `S${String(scene.sceneNumber).padStart(2, '0')}`)
  const sceneKind: 'vocal' | 'instrumental' | 'broll' =
    scene.sceneKind === 'broll'
      ? 'broll'
      : scene.requiresLipSync === false
        ? 'instrumental'
        : 'vocal'
  return {
    sceneNumber: scene.sceneNumber,
    sceneId,
    sceneKind,
    requiresLipSync: Boolean(scene.requiresLipSync),
    editStartSec: scene.editStartSec,
    editEndSec: scene.editEndSec,
    syncOffsetSec: scene.syncOffsetSec,
    musicalSection: typeof attrs.musicalSection === 'string' ? attrs.musicalSection : null,
    emotionalIntensity: typeof attrs.emotionalIntensity === 'string' ? attrs.emotionalIntensity : null,
    cameraMotion: typeof attrs.cameraMotion === 'string' ? attrs.cameraMotion : null,
    framing: typeof attrs.framing === 'string' ? attrs.framing : null,
    editorialTransitionNote:
      typeof attrs.editorialTransitionNote === 'string' ? attrs.editorialTransitionNote : null,
  }
}

function extractQcRejectionNote(asset: AiStudioSceneAssetRecord | null): string | null {
  if (!asset) return null
  const qc = asset.qcReport as
    | {
        performanceQc?: { failingCodes?: string[]; decision?: string }
        failingCodes?: string[]
        issues?: string[]
        reason?: string
      }
    | null
  if (!qc) return asset.approvalStatus === 'rejected' ? 'Reprovado no controle de qualidade.' : null
  const codes = qc.performanceQc?.failingCodes ?? qc.failingCodes ?? qc.issues ?? []
  if (Array.isArray(codes) && codes.length > 0) {
    return `QC: ${codes.slice(0, 3).join(', ')}`
  }
  if (typeof qc.reason === 'string' && qc.reason.trim()) return qc.reason.trim()
  return asset.approvalStatus === 'rejected' ? 'Reprovado no controle de qualidade.' : null
}

function inferMediaOrigin(
  sceneKind: 'vocal' | 'instrumental' | 'broll',
  asset: AiStudioSceneAssetRecord | null,
  isPlaceholder: boolean,
): EditorClipMediaOrigin {
  if (isPlaceholder || !asset) return 'placeholder'
  if (asset.assetRole === 'frame_image') return 'frame_provisional'
  if (/manual/i.test(asset.provider)) return 'manual_import'
  if (asset.version > 1) return 'individual_regeneration'
  if (sceneKind === 'broll' || asset.assetRole === 'broll_video') return 'broll_narrative'
  if (sceneKind === 'instrumental') return 'instrumental_performance'
  return 'lipsync_vocal'
}

function ensureStandardTracks(timeline: EditorTimeline): {
  timeline: EditorTimeline
  titlesTrack: EditorTrack
  captionsTrack: EditorTrack
  colorTrack: EditorTrack
  brollTrack: EditorTrack
  vocalTrack: EditorTrack
  masterAudioTrack: EditorTrack
} {
  const tracks = timeline.tracks.map((t) => ({ ...t }))
  const findOrAdd = (
    kind: EditorTrack['kind'],
    preferredName: string,
    matcher: (t: EditorTrack) => boolean,
    opts?: { muted?: boolean; locked?: boolean; insertAt?: 'top' | 'bottom' },
  ): EditorTrack => {
    const existing = tracks.find(matcher)
    if (existing) return existing
    const created = makeTrack(kind, preferredName)
    if (opts?.muted) created.muted = true
    if (opts?.locked) created.locked = true
    if (opts?.insertAt === 'top') {
      tracks.unshift(created)
    } else {
      tracks.push(created)
    }
    return created
  }

  const titlesTrack = findOrAdd(
    'text',
    PROGRESSIVE_TRACK_NAMES.TITLES,
    (t) => t.kind === 'text' && /t[ií]tulo|cr[eé]dito/i.test(t.name),
    { insertAt: 'top' },
  )
  const captionsTrack = findOrAdd(
    'text',
    PROGRESSIVE_TRACK_NAMES.CAPTIONS,
    (t) => t.kind === 'text' && t.id !== titlesTrack.id && /legenda|caption/i.test(t.name),
  )
  const colorTrack = findOrAdd(
    'effect',
    PROGRESSIVE_TRACK_NAMES.COLOR,
    (t) => t.kind === 'effect',
  )
  const videoTracks = tracks.filter((t) => t.kind === 'video')
  let vocalTrack =
    videoTracks.find((t) => /principal|lipsync|vocal|performance/i.test(t.name)) ??
    (videoTracks.length >= 2 ? videoTracks[videoTracks.length - 1] : videoTracks[0])
  if (!vocalTrack) {
    vocalTrack = makeTrack('video', PROGRESSIVE_TRACK_NAMES.VOCAL)
    vocalTrack.muted = true
    tracks.push(vocalTrack)
  }
  let brollTrack = videoTracks.find(
    (t) => t.id !== vocalTrack!.id && /b-?roll|overlay/i.test(t.name),
  )
  if (!brollTrack) {
    brollTrack = makeTrack('video', PROGRESSIVE_TRACK_NAMES.BROLL)
    brollTrack.muted = true
    const vocalIdx = tracks.findIndex((t) => t.id === vocalTrack!.id)
    tracks.splice(Math.max(0, vocalIdx), 0, brollTrack)
  }
  const masterAudioTrack = findOrAdd(
    'audio',
    PROGRESSIVE_TRACK_NAMES.MASTER_AUDIO,
    (t) => t.kind === 'audio' && (/master/i.test(t.name) || t.locked),
    { locked: true },
  )

  // Mantém a invariante de faixas (áudio sempre no fim; B-roll acima da faixa vocal)
  const nonAudio = tracks.filter((t) => t.kind !== 'audio')
  const audioTracks = tracks.filter((t) => t.kind === 'audio')
  const bIdx = nonAudio.findIndex((t) => t.id === brollTrack!.id)
  const vIdx = nonAudio.findIndex((t) => t.id === vocalTrack!.id)
  if (bIdx > vIdx && vIdx >= 0) {
    const [b] = nonAudio.splice(bIdx, 1)
    nonAudio.splice(vIdx, 0, b!)
  }

  return {
    timeline: { ...timeline, tracks: [...nonAudio, ...audioTracks] },
    titlesTrack,
    captionsTrack,
    colorTrack,
    brollTrack,
    vocalTrack,
    masterAudioTrack,
  }
}

export class ProgressiveEditorAssemblyService {
  private readonly callbacks: ProgressiveEditorCallbacks
  /** Mutex assíncrono isolado por `runId`: serializa importações simultâneas na mesma produção sem bloquear outros projetos. */
  private readonly runLocks = new Map<string, Promise<unknown>>()

  constructor(callbacks: ProgressiveEditorCallbacks = {}) {
    this.callbacks = callbacks
  }

  private async withRunLock<T>(runId: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.runLocks.get(runId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const chained = prev.then(() => gate)
    this.runLocks.set(runId, chained)
    await prev
    try {
      return await fn()
    } finally {
      release()
      if (this.runLocks.get(runId) === chained) {
        this.runLocks.delete(runId)
      }
    }
  }

  private resolveSongEditorialContext(run: AiStudioRun, ownerUserId: string): {
    profile: SongEditorialProfile
    artistName: string
    projectName: string
    rootDir: string
    masterDurationSec: number
    track: NonNullable<ReturnType<typeof getRunMasterTrack>>
    scenes: StoryboardSceneRecord[]
  } | null {
    const project = projectRepository.get(run.projectId)
    const track = getRunMasterTrack(run)
    if (!project || !track) return null

    const masterInfo = inspectTrackMasterFirst({
      originalPath: track.originalPath,
      previewPath: track.previewPath,
      dbDurationSec: track.duration,
    })
    const masterDurationSec = Math.max(1, masterInfo.masterDurationSec)
    const scenes = aiStudioRepository
      .listStoryboardScenes(run.id, ownerUserId)
      .sort((a, b) => a.editStartSec - b.editStartSec || a.sceneNumber - b.sceneNumber)
    const concepts = aiStudioRepository.listConcepts(run.id)
    const approvedConcept =
      concepts.find((c) => c.id === run.approvedConceptId) ??
      concepts.find((c) => c.status === 'approved') ??
      null

    const rootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)

    let estimatedBpm: number | null = null
    try {
      const reportPath = path.join(rootDir, '01_Audio', `music-analysis-${track.id}.json`)
      if (fs.existsSync(reportPath)) {
        const parsed = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as {
          estimatedBpm?: number
          bpm?: number
          acoustic?: { estimatedBpm?: number; bpm?: number }
        }
        estimatedBpm =
          parsed.estimatedBpm ?? parsed.bpm ?? parsed.acoustic?.estimatedBpm ?? parsed.acoustic?.bpm ?? null
      }
    } catch {
      /* fallback sem BPM explícito */
    }

    const conceptStyleNotes = approvedConcept
      ? [
          approvedConcept.artisticConcept ?? '',
          approvedConcept.summaryScript ?? '',
          approvedConcept.cinematographyLanguage ?? '',
          approvedConcept.editingStrategy ?? '',
          approvedConcept.artistMovementDirection ?? '',
        ]
          .filter(Boolean)
          .join(' ')
      : null

    const profile = buildSongEditorialProfile({
      estimatedBpm,
      productionFormat: run.requestedFormat,
      sunoStyle: run.sunoStyle,
      conceptTitle: approvedConcept?.title ?? null,
      conceptStyleNotes,
      cuts: track.cuts,
    })

    return {
      profile,
      artistName: project.channelName?.trim() || '',
      projectName: project.name,
      rootDir,
      masterDurationSec,
      track,
      scenes,
    }
  }

  private ensureEditorAsset(
    editorProjectId: string,
    existingAssets: EditorAsset[],
    spec: {
      name: string
      kind: 'audio' | 'video' | 'image'
      sourcePath: string
      duration: number
      width: number
      height: number
      fps: number
      hasAudio: boolean
      origin: 'file' | 'lipsync'
    },
  ): EditorAsset {
    const resolvedTarget = path.resolve(spec.sourcePath).toLowerCase()
    const hit = existingAssets.find(
      (a) => path.resolve(a.sourcePath).toLowerCase() === resolvedTarget,
    )
    if (hit) return hit
    const created = editorRepository.createAsset({
      projectId: editorProjectId,
      ...spec,
    })
    existingAssets.push(created)
    return created
  }

  private getProcessingSceneNumbers(runId: string, ownerUserId: string): Set<number> {
    const active = new Set<number>()
    try {
      const comfyBatch = aiStudioRepository.getLatestComfySceneBatchByRun(runId, ownerUserId)
      if (comfyBatch && (comfyBatch.status === 'running' || comfyBatch.status === 'queued')) {
        for (const item of Object.values(comfyBatch.items)) {
          if (item.state === 'preparing' || item.state === 'generating' || item.state === 'importing') {
            active.add(item.sceneNumber)
          }
        }
      }
    } catch {
      /* ignore */
    }
    try {
      const frameBatch = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
      if (frameBatch && frameBatch.status === 'running') {
        for (const item of Object.values(frameBatch.items)) {
          if (item.status === 'generating' || item.videoStatus === 'generating') {
            active.add(item.sceneNumber)
          }
        }
      }
    } catch {
      /* ignore */
    }
    return active
  }

  private buildAiClipForScene(input: {
    runId: string
    editorProjectId: string
    existingEdAssets: EditorAsset[]
    scene: EditorialSceneDescriptor
    allSceneAssets: AiStudioSceneAssetRecord[]
    profile: SongEditorialProfile
    brollTrackId: string
    vocalTrackId: string
    isProcessing: boolean
    preferredClipId?: string | null
    explicitAssetId?: string | null
  }): { clip: EditorClip; selectedAsset: AiStudioSceneAssetRecord | null } {
    const { scene } = input
    const isBroll = scene.sceneKind === 'broll'
    const videoRole = isBroll ? 'broll_video' : 'lipsync_video'
    const targetTrackId = isBroll ? input.brollTrackId : input.vocalTrackId

    const assetsOnDisk = input.allSceneAssets.filter(
      (a) => a.sceneNumber === scene.sceneNumber && Boolean(a.localPath) && fs.existsSync(a.localPath),
    )

    // Importa TODAS as versões válidas em disco na biblioteca do Editor (preservando histórico de versões!)
    const edAssetBySceneAssetId = new Map<string, EditorAsset>()
    for (const sa of assetsOnDisk) {
      if (sa.assetRole !== 'lipsync_video' && sa.assetRole !== 'broll_video' && sa.assetRole !== 'frame_image') {
        continue
      }
      const isImg = sa.assetRole === 'frame_image'
      const edAsset = this.ensureEditorAsset(input.editorProjectId, input.existingEdAssets, {
        name: `${scene.sceneId} (${isImg ? 'Frame' : sa.assetRole === 'lipsync_video' ? 'Performance' : 'B-roll'} v${sa.version})`,
        kind: isImg ? 'image' : 'video',
        sourcePath: sa.localPath,
        duration: isImg ? round3(Math.max(0.5, scene.editEndSec - scene.editStartSec)) : (sa.durationSec ?? round3(Math.max(1, scene.editEndSec - scene.editStartSec))),
        width: sa.width ?? 1280,
        height: sa.height ?? 720,
        fps: sa.fps ?? 24,
        hasAudio: false,
        origin: sa.assetRole === 'lipsync_video' ? 'lipsync' : 'file',
      })
      edAssetBySceneAssetId.set(sa.id, edAsset)
    }

    const videoCandidates = assetsOnDisk
      .filter((a) => a.assetRole === videoRole)
      .sort((a, b) => b.version - a.version)
    const frameCandidates = assetsOnDisk
      .filter((a) => a.assetRole === 'frame_image')
      .sort((a, b) => b.version - a.version)

    const requiredEndSec = (isBroll ? 0 : Math.max(0, scene.syncOffsetSec)) + (scene.editEndSec - scene.editStartSec)
    const explicitAsset = input.explicitAssetId
      ? assetsOnDisk.find((a) => a.id === input.explicitAssetId) ?? null
      : null

    const bestNonRejectedVideo =
      selectSceneTake(videoCandidates, { requiredEndSec }) ?? selectSceneTake(videoCandidates)
    const latestRejectedVideo = videoCandidates.find((a) => a.approvalStatus === 'rejected') ?? null
    const bestFrame = selectSceneTake(frameCandidates) ?? frameCandidates[0] ?? null

    let chosenAsset: AiStudioSceneAssetRecord | null = null
    let slotStatus: EditorSceneSlotStatus = input.isProcessing ? 'processing' : 'awaiting_generation'
    let qcNote: string | null = null

    if (explicitAsset) {
      chosenAsset = explicitAsset
      slotStatus =
        explicitAsset.assetRole === 'frame_image'
          ? 'provisional'
          : explicitAsset.approvalStatus === 'approved'
            ? 'qc_approved'
            : explicitAsset.approvalStatus === 'rejected'
              ? 'needs_correction'
              : 'provisional'
      qcNote = extractQcRejectionNote(explicitAsset)
    } else if (bestNonRejectedVideo) {
      chosenAsset = bestNonRejectedVideo
      slotStatus =
        bestNonRejectedVideo.approvalStatus === 'approved' ? 'qc_approved' : 'provisional'
      // Se existe uma regeneração mais recente reprovada pelo QC, preserva o vídeo aprovado mas anota o alerta
      if (latestRejectedVideo && latestRejectedVideo.version > bestNonRejectedVideo.version) {
        qcNote = extractQcRejectionNote(latestRejectedVideo)
      }
    } else if (latestRejectedVideo) {
      // Vídeo reprovado no QC: sinaliza correção sem travar as demais cenas
      chosenAsset = latestRejectedVideo
      slotStatus = 'needs_correction'
      qcNote = extractQcRejectionNote(latestRejectedVideo)
    } else if (bestFrame) {
      chosenAsset = bestFrame
      slotStatus = input.isProcessing ? 'processing' : 'provisional'
    }

    const isPlaceholder = !chosenAsset
    const isVideo = Boolean(chosenAsset && chosenAsset.assetRole !== 'frame_image')
    const edAsset = chosenAsset ? edAssetBySceneAssetId.get(chosenAsset.id) ?? null : null
    const assetId = edAsset ? edAsset.id : placeholderAssetId(scene.sceneId)

    const timing = resolveSceneEditorialClipParams({
      scene,
      profile: input.profile,
      sourceDurationSec: isVideo ? (chosenAsset?.durationSec ?? edAsset?.duration ?? null) : null,
      isVideoAsset: isVideo,
    })

    const mediaOrigin = inferMediaOrigin(scene.sceneKind, chosenAsset, isPlaceholder)

    const draftClip: EditorClip = {
      id: input.preferredClipId || createEditorId(),
      assetId,
      trackId: targetTrackId,
      start: timing.start,
      inPoint: timing.inPoint,
      outPoint: timing.outPoint,
      sourceDuration: isVideo ? (chosenAsset?.durationSec ?? edAsset?.duration ?? timing.outPoint) : null,
      volume: 0,
      muted: true,
      fit: 'cover',
      scale: 1,
      opacity: 1,
      fadeIn: timing.fadeIn,
      fadeOut: timing.fadeOut,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      role: 'media',
      effectId: null,
      text: null,
      locked: isVideo && chosenAsset?.lockedByHuman ? true : undefined,
    }

    const aiSlot: EditorClipAiSlotMeta = {
      runId: input.runId,
      sceneNumber: scene.sceneNumber,
      sceneId: scene.sceneId,
      sceneKind: scene.sceneKind,
      slotStatus,
      mediaOrigin,
      sceneAssetId: chosenAsset?.id ?? null,
      sceneAssetVersion: chosenAsset?.version ?? null,
      aiBaselineFingerprint: computeAiClipFingerprint(draftClip),
      plannedStartSec: round3(scene.editStartSec),
      plannedEndSec: round3(scene.editEndSec),
      syncOffsetSec: round3(scene.syncOffsetSec),
      musicalSection: scene.musicalSection ?? null,
      emotionalIntensity: scene.emotionalIntensity ?? null,
      cameraMotion: scene.cameraMotion ?? null,
      qcNote,
      ...(isVideo && chosenAsset?.lockedByHuman ? { manuallyLockedVersion: true } : {}),
    }

    draftClip.aiSlot = aiSlot
    return { clip: draftClip, selectedAsset: chosenAsset }
  }

  private findClipsBelongingToScene(
    timeline: EditorTimeline,
    scene: EditorialSceneDescriptor,
    allSceneAssets: AiStudioSceneAssetRecord[],
    existingEdAssets: EditorAsset[],
  ): EditorClip[] {
    const bySlot = timeline.clips.filter((c) => c.aiSlot?.sceneNumber === scene.sceneNumber)
    if (bySlot.length > 0) return bySlot

    // Compatibilidade com timelines antigas (sem `aiSlot`): casa por placeholder, arquivo da cena ou prefixo de cena (`V01 (Frame Real v1)`)
    const phId = placeholderAssetId(scene.sceneId)
    const normalizedTargetKey = scene.sceneId.trim().toUpperCase()
    const siblingPaths = new Set(
      allSceneAssets
        .filter((a) => a.sceneNumber === scene.sceneNumber && Boolean(a.localPath))
        .map((a) => path.resolve(a.localPath).toLowerCase()),
    )
    const edAssetById = new Map(existingEdAssets.map((ea) => [ea.id, ea]))
    const siblingEdAssetIds = new Set(
      existingEdAssets
        .filter((ea) => siblingPaths.has(path.resolve(ea.sourcePath).toLowerCase()))
        .map((ea) => ea.id),
    )

    return timeline.clips.filter((c) => {
      if (c.role !== 'media') return false
      if (c.assetId === phId) return true
      if (siblingEdAssetIds.has(c.assetId) && Math.abs(c.start - scene.editStartSec) <= 0.25) {
        return true
      }
      const edAsset = edAssetById.get(c.assetId)
      if (edAsset && edAsset.kind === 'image') {
        const assetIdentity = extractSceneIdentityFromAsset(edAsset)
        if (assetIdentity && assetIdentity.canonicalKey === normalizedTargetKey) {
          return true
        }
      }
      return false
    })
  }

  private buildMasterAudioAndOverlays(input: {
    editorProjectId: string
    existingEdAssets: EditorAsset[]
    projectName: string
    artistName: string
    masterDurationSec: number
    track: NonNullable<ReturnType<typeof getRunMasterTrack>>
    profile: SongEditorialProfile
    titlesTrack: EditorTrack
    captionsTrack: EditorTrack
    masterAudioTrack: EditorTrack
  }): {
    masterClip: EditorClip
    captionClips: EditorClip[]
    openingTitleClip: EditorClip
  } {
    const masterAsset = this.ensureEditorAsset(input.editorProjectId, input.existingEdAssets, {
      name: path.basename(input.track.originalPath),
      kind: 'audio',
      sourcePath: input.track.originalPath,
      duration: input.masterDurationSec,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
      origin: 'file',
    })

    const baseClipFields = {
      fit: 'cover' as const,
      scale: 1,
      opacity: 1,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      effectId: null,
      text: null,
    }

    const masterClip: EditorClip = {
      id: createEditorId(),
      trackId: input.masterAudioTrack.id,
      assetId: masterAsset.id,
      role: 'media',
      start: 0,
      inPoint: 0,
      outPoint: round3(input.masterDurationSec),
      sourceDuration: round3(input.masterDurationSec),
      volume: 1,
      muted: false,
      locked: true,
      fadeIn: 0,
      fadeOut: 0,
      ...baseClipFields,
    }

    // Reaproveita diretamente as legendas já sincronizadas pelo Whisper + alinhamento (zero retranscrição)
    const captionClips: EditorClip[] = []
    for (const cap of input.track.captions ?? []) {
      const start = round3(Math.max(0, cap.start))
      const end = round3(Math.min(input.masterDurationSec, cap.end))
      const dur = round3(end - start)
      if (dur < 0.15 || !cap.text?.trim()) continue
      captionClips.push({
        id: createEditorId(),
        trackId: input.captionsTrack.id,
        assetId: textAssetId('classic-minimal'),
        role: 'text',
        start,
        inPoint: 0,
        outPoint: dur,
        sourceDuration: null,
        volume: 0,
        muted: true,
        locked: false,
        fadeIn: 0.1,
        fadeOut: 0.1,
        ...baseClipFields,
        text: {
          templateId: 'classic-minimal',
          title: cap.text,
          subtitle: '',
          motionId: null,
          xPercent: 50,
          yPercent: 88,
          align: 'center',
          titleStyle: { color: input.profile.captionColorHex, fontSizePercent: 4.5 },
          subtitleStyle: null,
          showPlate: true,
        },
      })
    }

    const titleDur = round3(Math.min(input.profile.openingTitleDurationSec, input.masterDurationSec))
    const openingTitleClip: EditorClip = {
      id: createEditorId(),
      trackId: input.titlesTrack.id,
      assetId: textAssetId('title-cinematic'),
      role: 'text',
      start: 0.4,
      inPoint: 0,
      outPoint: titleDur,
      sourceDuration: null,
      volume: 0,
      muted: true,
      locked: false,
      fadeIn: 0.5,
      fadeOut: 0.6,
      ...baseClipFields,
      text: {
        templateId: 'title-cinematic',
        title: input.projectName,
        subtitle: input.artistName,
        motionId: null,
        xPercent: 50,
        yPercent: 16,
        align: 'center',
        titleStyle: { color: input.profile.titleColorHex, fontSizePercent: 5.5 },
        subtitleStyle: null,
        showPlate: false,
      },
    }

    return { masterClip, captionClips, openingTitleClip }
  }

  private persistProgressiveStateArtifact(
    rootDir: string,
    editorProjectId: string,
    timelineVersion: number,
    profile: SongEditorialProfile,
    summary: ProgressiveAssemblySummary,
    validation: TimelineValidationReport,
  ): void {
    try {
      writeAtomicJsonArtifact(rootDir, '08_Editor', 'PROGRESSIVE_ASSEMBLY_STATE.json', {
        editorProjectId,
        timelineVersion,
        editorialProfile: profile,
        summary,
        validation,
        updatedAt: new Date().toISOString(),
      })
    } catch {
      /* persistência principal já está no SQLite */
    }
  }

  private buildNonVocalFallbackFrameMap(
    descriptors: EditorialSceneDescriptor[],
    allRunAssets: AiStudioSceneAssetRecord[],
    existingEdAssets: EditorAsset[],
  ): Map<number, string> {
    const map = new Map<number, string>()
    const edByPath = new Map(
      existingEdAssets
        .filter((ea) => ea.kind === 'image' && Boolean(ea.sourcePath))
        .map((ea) => [path.resolve(ea.sourcePath).toLowerCase(), ea.id]),
    )
    for (const sc of descriptors) {
      if (sc.sceneKind === 'vocal') continue
      const frames = allRunAssets
        .filter(
          (a) =>
            a.sceneNumber === sc.sceneNumber &&
            a.assetRole === 'frame_image' &&
            Boolean(a.localPath) &&
            fs.existsSync(a.localPath),
        )
        .sort((a, b) => {
          const score = (x: AiStudioSceneAssetRecord) =>
            x.approvalStatus === 'approved' ? 2 : x.approvalStatus === 'pending' ? 1 : 0
          return score(b) - score(a) || b.version - a.version
        })
      const best = frames[0]
      if (!best) continue
      const edId = edByPath.get(path.resolve(best.localPath).toLowerCase())
      if (edId) map.set(sc.sceneNumber, edId)
    }
    return map
  }

  private loadEditorialReservations(
    run: AiStudioRun,
    rootDir: string,
  ): Array<{
    resId: string
    label: string
    category: string
    startSec: number
    endSec: number
    narrativeIntent?: string
    desiredVisualContent?: string
    mediaResolutionMode?: string
    needsHumanReview?: boolean
  }> {
    const out: Array<{
      resId: string
      label: string
      category: string
      startSec: number
      endSec: number
      narrativeIntent?: string
      desiredVisualContent?: string
      mediaResolutionMode?: string
      needsHumanReview?: boolean
    }> = []
    const seen = new Set<string>()
    const ingest = (list: unknown) => {
      if (!Array.isArray(list)) return
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue
        const r = raw as Record<string, unknown>
        const resId = String(r.resId ?? r.id ?? '').trim()
        const startSec = Number(r.startSec)
        const endSec = Number(r.endSec)
        if (!resId || !Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec + 0.05) {
          continue
        }
        if (seen.has(resId)) continue
        seen.add(resId)
        out.push({
          resId,
          label: String(r.label ?? resId),
          category: String(r.category ?? 'editorial_deferred'),
          startSec: round3(Math.max(0, startSec)),
          endSec: round3(endSec),
          narrativeIntent: typeof r.narrativeIntent === 'string' ? r.narrativeIntent : undefined,
          desiredVisualContent: typeof r.desiredVisualContent === 'string' ? r.desiredVisualContent : undefined,
          mediaResolutionMode: typeof r.mediaResolutionMode === 'string' ? r.mediaResolutionMode : undefined,
          needsHumanReview: Boolean(r.needsHumanReview),
        })
      }
    }
    const cm = (run.productionConfig as Record<string, unknown> | null)?.coverageMap as
      | { editorialReservations?: unknown }
      | undefined
    ingest(cm?.editorialReservations)
    if (out.length === 0 && rootDir) {
      try {
        const planPath = path.join(rootDir, '08_Editor', 'editing-plan.json')
        if (fs.existsSync(planPath)) {
          const parsed = JSON.parse(fs.readFileSync(planPath, 'utf8')) as {
            coverageMapEditorialReservations?: unknown
          }
          ingest(parsed.coverageMapEditorialReservations)
        }
      } catch {
        /* plano editorial opcional */
      }
    }
    return out.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
  }

  /**
   * Representa reservas editoriais (`editorial_deferred` do Mapa P05) ainda descobertas como
   * placeholders explícitos no draft na trilha de B-roll, sem fabricar freezes, loops ou stock (P11 §17.1 / T40).
   */
  private syncEditorialReservationPlaceholders(
    timeline: EditorTimeline,
    opts: {
      runId: string
      brollTrackId: string
      masterDurationSec: number
      reservations: ReturnType<ProgressiveEditorAssemblyService['loadEditorialReservations']>
    },
  ): EditorTimeline {
    if (opts.reservations.length === 0) return timeline
    const trackKindById = new Map(timeline.tracks.map((t) => [t.id, t.kind]))
    // Intervalos já cobertos por mídia visual real (vídeo ou imagem não-placeholder)
    const coveredVisualSpans = timeline.clips
      .filter((c) => {
        if (c.role !== 'media') return false
        if (trackKindById.get(c.trackId) !== 'video') return false
        if (isPlaceholderClip(c) || isPlaceholderAssetId(c.assetId)) return false
        return true
      })
      .map((c) => ({
        start: round3(Math.max(0, c.start)),
        end: round3(Math.max(c.start, c.start + Math.max(0, c.outPoint - c.inPoint))),
      }))
      .filter((s) => s.end > s.start + 0.04)
      .sort((a, b) => a.start - b.start)

    const subtractCovered = (start: number, end: number): Array<{ start: number; end: number }> => {
      let pieces: Array<{ start: number; end: number }> = [{ start, end }]
      for (const cov of coveredVisualSpans) {
        const next: Array<{ start: number; end: number }> = []
        for (const piece of pieces) {
          if (cov.end <= piece.start + 0.04 || cov.start >= piece.end - 0.04) {
            next.push(piece)
            continue
          }
          if (cov.start > piece.start + 0.08) {
            next.push({ start: piece.start, end: round3(cov.start) })
          }
          if (cov.end < piece.end - 0.08) {
            next.push({ start: round3(cov.end), end: piece.end })
          }
        }
        pieces = next
      }
      return pieces.filter((p) => p.end - p.start >= 0.1)
    }

    // Remove placeholders de reserva anteriores que agora já estão cobertos por mídia real ou duplicados; preserva IDs dos ainda pendentes.
    const reservationIds = new Set(opts.reservations.map((r) => r.resId))
    const existingByResKey = new Map<string, EditorClip>()
    const keptClips: EditorClip[] = []
    for (const c of timeline.clips) {
      const isPh = isPlaceholderClip(c) || isPlaceholderAssetId(c.assetId)
      const assetResId = isPlaceholderAssetId(c.assetId) ? c.assetId.slice('placeholder:'.length) : null
      const matchedResId =
        c.aiSlot?.editorialReservationId ||
        (assetResId && reservationIds.has(assetResId) ? assetResId : null) ||
        (c.aiSlot?.sceneId && reservationIds.has(c.aiSlot.sceneId) ? c.aiSlot.sceneId : null)
      if (isPh && matchedResId) {
        const resKey = `${matchedResId}:${round3(c.start)}`
        if (!existingByResKey.has(resKey)) {
          existingByResKey.set(resKey, c)
        }
        continue
      }
      keptClips.push(c)
    }

    const reservationPlaceholders: EditorClip[] = []
    let synthNum = 1000
    for (const res of opts.reservations) {
      synthNum += 1
      const clampedStart = round3(Math.max(0, res.startSec))
      const clampedEnd = round3(Math.min(opts.masterDurationSec, res.endSec))
      if (clampedEnd <= clampedStart + 0.08) continue
      const uncoveredPieces = subtractCovered(clampedStart, clampedEnd)
      for (const piece of uncoveredPieces) {
        const key = `${res.resId}:${round3(piece.start)}`
        const prev = existingByResKey.get(key)
        const dur = round3(piece.end - piece.start)
        const clip: EditorClip = {
          id: prev?.id ?? createEditorId(),
          assetId: placeholderAssetId(res.resId),
          trackId: opts.brollTrackId,
          start: piece.start,
          inPoint: 0,
          outPoint: dur,
          sourceDuration: null,
          volume: 0,
          muted: true,
          fit: 'cover',
          scale: 1,
          opacity: 1,
          fadeIn: 0,
          fadeOut: 0,
          effects: [],
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          role: 'media',
          effectId: null,
          text: null,
          locked: false,
          aiSlot: {
            runId: opts.runId,
            sceneNumber: synthNum,
            sceneId: res.resId,
            sceneKind: 'broll',
            slotStatus: 'awaiting_generation',
            mediaOrigin: 'placeholder',
            sceneAssetId: null,
            sceneAssetVersion: null,
            aiBaselineFingerprint: null,
            plannedStartSec: piece.start,
            plannedEndSec: piece.end,
            syncOffsetSec: 0,
            editorialReservationId: res.resId,
            musicalSection: res.label,
            qcNote: [
              `Reserva editorial (${res.category})`,
              res.narrativeIntent,
              res.needsHumanReview ? '[Revisão humana sinalizada]' : null,
            ]
              .filter(Boolean)
              .join(' — '),
          },
        }
        if (clip.aiSlot) {
          clip.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(clip)
        }
        reservationPlaceholders.push(clip)
      }
    }

    return {
      ...timeline,
      clips: [...keptClips, ...reservationPlaceholders],
    }
  }

  private applyGapRepairPass(
    timeline: EditorTimeline,
    opts: {
      masterDurationSec: number
      descriptors: EditorialSceneDescriptor[]
      allRunAssets: AiStudioSceneAssetRecord[]
      existingEdAssets: EditorAsset[]
      hasEditorialReservations?: boolean
    },
  ): EditorTimeline {
    // Remove pontes de lacuna antigas geradas automaticamente antes de recalcular de forma idempotente.
    const cleaned: EditorTimeline = {
      ...timeline,
      clips: timeline.clips.filter((c) => !c.id.startsWith('gap-bridge-')),
    }
    // P11 §17.1 (T40): quando existem reservas editoriais (`editorial_deferred`), NÃO fabricar
    // pontes de congelamento/loops/extensões automáticas sobre lacunas reservadas ao Editor IA.
    if (opts.hasEditorialReservations) {
      return cleaned
    }
    const fallbackImageAssetIdByScene = this.buildNonVocalFallbackFrameMap(
      opts.descriptors,
      opts.allRunAssets,
      opts.existingEdAssets,
    )
    const repaired = repairInvoluntaryTimelineGaps(cleaned, {
      masterDurationSec: opts.masterDurationSec,
      fallbackImageAssetIdByScene,
    })
    return repaired.timeline
  }

  private validateEditorProject(
    editorProjectId: string,
    timeline: EditorTimeline,
    masterDurationSec: number,
  ): TimelineValidationReport {
    const allEdAssets = editorRepository.listAssets(editorProjectId)
    const assetsMap = new Map(
      allEdAssets.map((a) => [a.id, { ...a, available: fs.existsSync(a.sourcePath) }]),
    )
    return validateTimelineAgainstMaster({
      timeline,
      assetsById: assetsMap,
      expectedMasterDuration: round3(masterDurationSec),
    })
  }

  /**
   * Garante a existência de UM ÚNICO projeto no Editor para a produção assim que o storyboard
   * estiver concluído, preparando áudio master, cortes musicais, legendas sincronizadas,
   * espaços reservados e contratos HyperFrames.
   * Se o projeto já existir, reconcilia de forma idempotente sem destruir edições manuais.
   */
  async ensureProgressiveEditorProject(
    runId: string,
    ownerUserId: string,
    opts: { respectPause?: boolean } = {},
  ): Promise<ProgressiveSyncResult | null> {
    return this.withRunLock(runId, async () => {
      const res = this.ensureOrReconcileLocked(runId, ownerUserId, opts)
      if (res) {
        await this.attachDefaultArtistWatermarkIfNeeded(runId, ownerUserId, res.editorProjectId)
        await this.attachDefaultClosingCreditsIfNeeded(runId, ownerUserId, res.editorProjectId)
      }
      return res
    })
  }

  /**
   * Sincroniza incrementalmente UMA única cena para o Editor assim que sua mídia (vídeo LipSync,
   * instrumental, B-roll, regeneração, frame ou atualização de QC) ficar disponível localmente.
   * Nunca reconstrói a timeline inteira, nunca duplica clipes e preserva 100% das edições manuais.
   */
  async syncSceneMediaToEditor(
    runId: string,
    ownerUserId: string,
    sceneNumber: number,
    opts: {
      respectPause?: boolean
      reason?: EditorProjectChangedEvent['reason']
      explicitAssetId?: string | null
    } = {},
  ): Promise<ProgressiveSyncResult | null> {
    return this.withRunLock(runId, () => {
      const run = aiStudioRepository.getRun(runId)
      if (!run || run.ownerUserId !== ownerUserId) return null
      if (opts.respectPause && run.productionState === 'paused') return null

      const ctx = this.resolveSongEditorialContext(run, ownerUserId)
      if (!ctx || ctx.scenes.length === 0) return null

      // Se o projeto do Editor ainda não foi criado, cria uma única vez com estrutura completa
      const existingEditor = this.findSingleEditorProjectForRun(run)
      if (!existingEditor) {
        return this.ensureOrReconcileLocked(runId, ownerUserId, {
          respectPause: false,
          reasonOverride: opts.reason ?? 'progressive-sync',
        })
      }

      const sceneRec = ctx.scenes.find((s) => s.sceneNumber === sceneNumber)
      if (!sceneRec) return null

      const sceneDesc = toSceneDescriptor(sceneRec)
      const allRunAssets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
      const existingEdAssets = editorRepository.listAssets(existingEditor.id)
      const processingSet = this.getProcessingSceneNumbers(run.id, ownerUserId)

      const ensured = ensureStandardTracks(existingEditor.timeline)
      let currentTimeline = ensured.timeline

      // Garante que a timeline original paralela da IA exista para restauração fiel
      const storedOriginal = editorRepository.getAiOriginalTimeline(existingEditor.id)
      let aiOriginalTimeline = storedOriginal
        ? ensureStandardTracks(storedOriginal).timeline
        : structuredClone(currentTimeline)
      const origEnsured = ensureStandardTracks(aiOriginalTimeline)
      aiOriginalTimeline = origEnsured.timeline

      const existingSceneClips = this.findClipsBelongingToScene(
        currentTimeline,
        sceneDesc,
        allRunAssets,
        existingEdAssets,
      )
      const existingOrigSceneClips = this.findClipsBelongingToScene(
        aiOriginalTimeline,
        sceneDesc,
        allRunAssets,
        existingEdAssets,
      )

      const { clip: nextAiClip, selectedAsset } = this.buildAiClipForScene({
        runId: run.id,
        editorProjectId: existingEditor.id,
        existingEdAssets,
        scene: sceneDesc,
        allSceneAssets: allRunAssets,
        profile: ctx.profile,
        brollTrackId: ensured.brollTrack.id,
        vocalTrackId: ensured.vocalTrack.id,
        isProcessing: processingSet.has(sceneDesc.sceneNumber),
        preferredClipId: existingSceneClips.length === 1 ? existingSceneClips[0]!.id : null,
        explicitAssetId: opts.explicitAssetId,
      })

      // Atualiza SEMPRE o slot puro na montagem original da IA (usada por "Restaurar montagem da IA")
      const origClipForScene: EditorClip = {
        ...structuredClone(nextAiClip),
        id: existingOrigSceneClips[0]?.id ?? nextAiClip.id,
        trackId: sceneDesc.sceneKind === 'broll' ? origEnsured.brollTrack.id : origEnsured.vocalTrack.id,
      }
      if (origClipForScene.aiSlot) {
        origClipForScene.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(origClipForScene)
      }
      const origSceneIds = new Set(existingOrigSceneClips.map((c) => c.id))
      aiOriginalTimeline = {
        ...aiOriginalTimeline,
        clips: [
          ...aiOriginalTimeline.clips.filter((c) => !origSceneIds.has(c.id)),
          origClipForScene,
        ],
      }

      // Verifica proteção cirúrgica de edições manuais neste trecho específico (inclusive timelines legadas sem `aiSlot`)
      const projectMeta = editorRepository.getAiTimelineMeta(existingEditor.id)
      const isLegacyManualClip =
        projectMeta.hasManualEdits &&
        existingSceneClips.length > 0 &&
        existingSceneClips.every((c) => !c.aiSlot)
      const isSplitManually = existingSceneClips.length > 1
      const hasManualEditOnScene =
        isSplitManually ||
        isLegacyManualClip ||
        existingSceneClips.some((c) => isClipManuallyEdited(c))
      const preservedManualScenes: number[] = []
      const updatedSceneNumbers: number[] = []

      if (opts.explicitAssetId && existingSceneClips.length > 0) {
        // Seleção manual explícita de versão: troca apenas o `assetId` preservando cortes/posição/efeitos/transições!
        // BUG-P11-01: travar um frame provisório (`frame_provisional`) NÃO deve travar o clipe contra a chegada do vídeo real.
        const isExplicitRealVideo =
          !isPlaceholderAssetId(nextAiClip.assetId) &&
          nextAiClip.aiSlot?.mediaOrigin !== 'frame_provisional'
        const targetIds = new Set(existingSceneClips.map((c) => c.id))
        currentTimeline = {
          ...currentTimeline,
          clips: currentTimeline.clips.map((c) => {
            if (!targetIds.has(c.id)) return c
            const wasManual = isClipManuallyEdited(c)
            const upgraded: EditorClip = {
              ...c,
              assetId: nextAiClip.assetId,
              sourceDuration: nextAiClip.sourceDuration,
              locked: isExplicitRealVideo ? true : undefined,
              aiSlot: {
                ...(nextAiClip.aiSlot!),
                slotStatus: wasManual ? 'manually_edited' : nextAiClip.aiSlot!.slotStatus,
                manuallyLockedVersion: isExplicitRealVideo ? true : undefined,
              },
            }
            if (!wasManual && upgraded.aiSlot) {
              upgraded.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(upgraded)
            }
            return upgraded
          }),
        }
        updatedSceneNumbers.push(sceneDesc.sceneNumber)
      } else if (hasManualEditOnScene) {
        const edAssetById = new Map(existingEdAssets.map((ea) => [ea.id, ea]))
        const allPlaceholdersOrFrames = existingSceneClips.every(
          (c) =>
            isPlaceholderClip(c) ||
            c.aiSlot?.mediaOrigin === 'frame_provisional' ||
            c.aiSlot?.mediaOrigin === 'placeholder' ||
            edAssetById.get(c.assetId)?.kind === 'image',
        )
        const arrivedRealVideo = !isPlaceholderAssetId(nextAiClip.assetId) && nextAiClip.aiSlot?.mediaOrigin !== 'frame_provisional'
        // BUG-P11-01: um lock legado sobre frame estático provisório (`allPlaceholdersOrFrames`)
        // nunca bloqueia a promoção para o vídeo LipSync/performance real recém-gerado.
        const anyLockedOnRealVideo =
          !allPlaceholdersOrFrames &&
          existingSceneClips.some((c) => Boolean(c.locked || c.aiSlot?.manuallyLockedVersion))

        if (allPlaceholdersOrFrames && arrivedRealVideo && !anyLockedOnRealVideo && existingSceneClips.length === 1) {
          // O usuário ajustou posição/efeitos de um espaço reservado ou frame estático ainda sem vídeo: encaixa o vídeo real preservando 100% dos ajustes manuais!
          const userClip = existingSceneClips[0]!
          const userDur = round3(Math.max(0.1, userClip.outPoint - userClip.inPoint))
          const syncedIn = sceneDesc.sceneKind === 'broll' ? 0 : Math.max(0, round3(sceneDesc.syncOffsetSec))
          const srcDur = nextAiClip.sourceDuration
          const syncedOut =
            srcDur && srcDur > 0
              ? round3(Math.min(srcDur, syncedIn + userDur))
              : round3(syncedIn + userDur)
          const wasOnlyFrameLock =
            Boolean(userClip.locked || userClip.aiSlot?.manuallyLockedVersion) &&
            Math.abs(userClip.start - sceneDesc.editStartSec) < 0.05 &&
            Math.abs(userDur - (sceneDesc.editEndSec - sceneDesc.editStartSec)) < 0.05 &&
            userClip.effects.length === 0
          const wasActuallyEdited =
            !wasOnlyFrameLock && (isClipManuallyEdited(userClip) || (Boolean(userClip.aiSlot) && projectMeta.hasManualEdits))
          const mergedClip: EditorClip = {
            ...userClip,
            assetId: nextAiClip.assetId,
            inPoint: syncedIn < syncedOut - 0.1 ? syncedIn : 0,
            outPoint: syncedIn < syncedOut - 0.1 ? syncedOut : round3(Math.min(srcDur ?? userDur, userDur)),
            sourceDuration: nextAiClip.sourceDuration,
            muted: true,
            volume: 0,
            locked: nextAiClip.locked,
            aiSlot: {
              ...(nextAiClip.aiSlot!),
              slotStatus: wasActuallyEdited ? 'manually_edited' : nextAiClip.aiSlot!.slotStatus,
              aiBaselineFingerprint: userClip.aiSlot?.aiBaselineFingerprint ?? null,
            },
          }
          if (!wasActuallyEdited && mergedClip.aiSlot) {
            mergedClip.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(mergedClip)
          }
          currentTimeline = {
            ...currentTimeline,
            clips: currentTimeline.clips.map((c) => (c.id === userClip.id ? mergedClip : c)),
          }
          if (wasActuallyEdited) preservedManualScenes.push(sceneDesc.sceneNumber)
          updatedSceneNumbers.push(sceneDesc.sceneNumber)
        } else {
          // Clipe real editado manualmente (ou cortado/travado): NÃO sobrescrever! Apenas marca visualmente `manually_edited`.
          const targetIds = new Set(existingSceneClips.map((c) => c.id))
          currentTimeline = {
            ...currentTimeline,
            clips: currentTimeline.clips.map((c) => {
              if (!targetIds.has(c.id)) return c
              if (!c.aiSlot) return c
              return {
                ...c,
                aiSlot: {
                  ...c.aiSlot,
                  slotStatus: 'manually_edited',
                  qcNote: nextAiClip.aiSlot?.qcNote ?? c.aiSlot.qcNote ?? null,
                },
              }
            }),
          }
          preservedManualScenes.push(sceneDesc.sceneNumber)
        }
      } else {
        // Atualização incremental pura de apenas esta cena (remove quaisquer duplicatas não-manuais desta cena)
        const replaceIds = new Set(existingSceneClips.map((c) => c.id))
        currentTimeline = {
          ...currentTimeline,
          clips: [...currentTimeline.clips.filter((c) => !replaceIds.has(c.id)), nextAiClip],
        }
        updatedSceneNumbers.push(sceneDesc.sceneNumber)
      }

      const editorialReservations = this.loadEditorialReservations(run, ctx.rootDir)
      const descriptorsForGap = ctx.scenes.map(toSceneDescriptor)
      const latestEdAssets = editorRepository.listAssets(existingEditor.id)
      currentTimeline = this.syncEditorialReservationPlaceholders(currentTimeline, {
        runId: run.id,
        brollTrackId: ensured.brollTrack.id,
        masterDurationSec: ctx.masterDurationSec,
        reservations: editorialReservations,
      })
      aiOriginalTimeline = this.syncEditorialReservationPlaceholders(aiOriginalTimeline, {
        runId: run.id,
        brollTrackId: origEnsured.brollTrack.id,
        masterDurationSec: ctx.masterDurationSec,
        reservations: editorialReservations,
      })
      currentTimeline = this.applyGapRepairPass(currentTimeline, {
        masterDurationSec: ctx.masterDurationSec,
        descriptors: descriptorsForGap,
        allRunAssets,
        existingEdAssets: latestEdAssets,
        hasEditorialReservations: editorialReservations.length > 0,
      })
      aiOriginalTimeline = this.applyGapRepairPass(aiOriginalTimeline, {
        masterDurationSec: ctx.masterDurationSec,
        descriptors: descriptorsForGap,
        allRunAssets,
        existingEdAssets: latestEdAssets,
        hasEditorialReservations: editorialReservations.length > 0,
      })

      const committed = editorRepository.commitProgressiveTimeline(
        existingEditor.id,
        currentTimeline,
        aiOriginalTimeline,
        { preserveManualEditsFlag: true },
      )
      if (run.editorProjectId !== existingEditor.id) {
        aiStudioRepository.updateRunStatus(run.id, { editorProjectId: existingEditor.id })
      }

      const finalTimeline = committed.project?.timeline ?? normalizeTimeline(currentTimeline, currentTimeline.aspect)
      const summary = summarizeProgressiveTimeline(finalTimeline)
      const validation = this.validateEditorProject(existingEditor.id, finalTimeline, ctx.masterDurationSec)
      this.persistProgressiveStateArtifact(
        ctx.rootDir,
        existingEditor.id,
        committed.version,
        ctx.profile,
        summary,
        validation,
      )

      const timeLabel = formatTimecode(sceneDesc.editStartSec, finalTimeline.fps)
      const statusHint =
        preservedManualScenes.length > 0 && updatedSceneNumbers.length === 0
          ? `${sceneDesc.sceneId}: nova mídia importada na biblioteca (edição manual na timeline preservada)`
          : selectedAsset && selectedAsset.assetRole !== 'frame_image'
            ? `${sceneDesc.sceneId} importado na timeline em ${timeLabel} (${nextAiClip.aiSlot?.slotStatus === 'qc_approved' ? 'aprovado pelo QC' : nextAiClip.aiSlot?.slotStatus === 'needs_correction' ? 'requer correção' : 'provisório'})`
            : `${sceneDesc.sceneId} atualizado na timeline em ${timeLabel}`

      this.callbacks.onEditorProjectChanged?.({
        projectId: existingEditor.id,
        reason: opts.reason ?? 'progressive-sync',
        sceneNumber: sceneDesc.sceneNumber,
        message: statusHint,
      })
      this.callbacks.onRunUpdated?.(run.id, ownerUserId)

      return {
        editorProjectId: existingEditor.id,
        timelineVersion: committed.version,
        createdProject: false,
        updatedSceneNumbers,
        preservedManualScenes,
        summary,
        validation,
      }
    })
  }

  /**
   * Atualiza apenas o estado visual `processing` / `awaiting_generation` de cenas em andamento
   * no Editor sem alterar nenhuma mídia já posicionada nem edições manuais.
   */
  async syncProcessingStateToEditor(
    runId: string,
    ownerUserId: string,
    processingSceneNumbers: number[],
  ): Promise<void> {
    await this.withRunLock(runId, () => {
      const run = aiStudioRepository.getRun(runId)
      if (!run || run.ownerUserId !== ownerUserId) return
      if (run.productionState === 'paused') return
      const existingEditor = this.findSingleEditorProjectForRun(run)
      if (!existingEditor) return

      const processingSet = new Set(processingSceneNumbers)
      let changed = false
      const nextClips = existingEditor.timeline.clips.map((clip) => {
        const slot = clip.aiSlot
        if (!slot || isClipManuallyEdited(clip)) return clip
        const isPendingOrFrame =
          isPlaceholderClip(clip) ||
          slot.mediaOrigin === 'placeholder' ||
          slot.mediaOrigin === 'frame_provisional'
        if (!isPendingOrFrame) return clip
        const shouldBeProcessing = processingSet.has(slot.sceneNumber)
        const targetStatus: EditorSceneSlotStatus = shouldBeProcessing
          ? 'processing'
          : slot.mediaOrigin === 'frame_provisional'
            ? 'provisional'
            : 'awaiting_generation'
        if (slot.slotStatus === targetStatus) return clip
        changed = true
        return {
          ...clip,
          aiSlot: { ...slot, slotStatus: targetStatus },
        }
      })

      if (!changed) return
      const nextTimeline: EditorTimeline = { ...existingEditor.timeline, clips: nextClips }
      const aiOriginal = editorRepository.getAiOriginalTimeline(existingEditor.id) ?? nextTimeline
      editorRepository.commitProgressiveTimeline(existingEditor.id, nextTimeline, aiOriginal, {
        preserveManualEditsFlag: true,
      })
      this.callbacks.onEditorProjectChanged?.({
        projectId: existingEditor.id,
        reason: 'progressive-sync',
        sceneNumber: processingSceneNumbers[0] ?? null,
        message: `Montagem progressiva atualizada (${processingSceneNumbers.length} cena(s) em processamento).`,
      })
    })
  }

  /**
   * Reconcilia integralmente todas as cenas da produção com o Editor (útil após reinicialização,
   * retomada de pausa ou atualização solicitada), preservando 100% das edições manuais existentes.
   */
  async reconcileRunTimeline(
    runId: string,
    ownerUserId: string,
    opts: { respectPause?: boolean; forceRebuildAiBaseline?: boolean } = {},
  ): Promise<ProgressiveSyncResult | null> {
    return this.withRunLock(runId, async () => {
      const res = this.ensureOrReconcileLocked(runId, ownerUserId, opts)
      if (res && (res.createdProject || opts.forceRebuildAiBaseline)) {
        await this.attachDefaultArtistWatermarkIfNeeded(runId, ownerUserId, res.editorProjectId)
        await this.attachDefaultClosingCreditsIfNeeded(runId, ownerUserId, res.editorProjectId)
      }
      return res
    })
  }

  /**
   * Anexa automaticamente a marca d'água profissional de assinatura do artista no canto do vídeo
   * quando o projeto ainda não possui marca d'água configurada (preserva customizações manuais).
   */
  private async attachDefaultArtistWatermarkIfNeeded(
    runId: string,
    ownerUserId: string,
    editorProjectId: string,
  ): Promise<void> {
    const run = aiStudioRepository.getRun(runId)
    if (!run || run.ownerUserId !== ownerUserId) return
    const edProject = editorRepository.getProject(editorProjectId)
    if (!edProject || edProject.timeline.watermarks.length > 0) return
    const ctx = this.resolveSongEditorialContext(run, ownerUserId)
    const artistName = ctx?.artistName?.trim()
    if (!ctx || !artistName) return

    try {
      const wmOutDir = path.join(ctx.rootDir, '08_Editor', 'watermarks')
      const wmRes = await ensureArtistSignatureWatermarkAsset({
        editorProjectId,
        artistName,
        subtitle: ctx.projectName?.trim() || null,
        design: reserveWatermarkDesign(editorProjectId),
        outputDir: wmOutDir,
        corner: 'top-right',
        scale: 0.19,
        opacity: 0.84,
        margin: 0.03,
      })
      const fresh = editorRepository.getProject(editorProjectId)
      if (!fresh || fresh.timeline.watermarks.length > 0) return
      const nextTimeline = attachDefaultArtistWatermarkIfAbsent(fresh.timeline, wmRes.watermark)
      const storedOriginal = editorRepository.getAiOriginalTimeline(editorProjectId)
      const nextAiOriginal = storedOriginal
        ? attachDefaultArtistWatermarkIfAbsent(storedOriginal, wmRes.watermark)
        : nextTimeline
      editorRepository.commitProgressiveTimeline(editorProjectId, nextTimeline, nextAiOriginal, {
        preserveManualEditsFlag: true,
      })
    } catch (wmErr) {
      logger.warn('ai_studio.progressive_editor.artist_watermark_skipped', {
        runId,
        artistName,
        error: wmErr instanceof Error ? wmErr.message : String(wmErr),
      })
    }
  }

  /**
   * Anexa automaticamente o encerramento cinematográfico profissional (mensagem final,
   * ficha técnica com artista + banda cadastrada e assinatura com fade-out para preto)
   * em produções musicais reais (>= 45 s) quando ainda não existe overlay de encerramento.
   */
  private async attachDefaultClosingCreditsIfNeeded(
    runId: string,
    ownerUserId: string,
    editorProjectId: string,
  ): Promise<void> {
    const run = aiStudioRepository.getRun(runId)
    if (!run || run.ownerUserId !== ownerUserId || usesAuthorialEditing(run.productionConfig)) return
    const edProject = editorRepository.getProject(editorProjectId)
    if (!edProject) return
    const alreadyHasClosing = edProject.timeline.clips.some(
      (c) =>
        c.creativeMeta?.recipeId === CLOSING_CREDITS_SLOT_ID ||
        c.aiSlot?.sceneId === CLOSING_CREDITS_SLOT_ID,
    )
    if (alreadyHasClosing) return

    const ctx = this.resolveSongEditorialContext(run, ownerUserId)
    if (!ctx || ctx.masterDurationSec < 45) return
    const artistName = ctx.artistName?.trim()
    const songTitle = ctx.projectName?.trim()
    if (!artistName || !songTitle) return

    try {
      const project = projectRepository.get(run.projectId)
      const artistProfile = project?.channelId
        ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
        : null
      const concepts = aiStudioRepository.listConcepts(run.id)
      const approvedConcept =
        concepts.find((c) => c.id === run.approvedConceptId) ??
        concepts.find((c) => c.status === 'approved') ??
        null
      const credits = buildProductionCreditsList({
        artistName,
        bandMembers: (artistProfile?.bandMembers ?? []).map((m) => ({
          name: m.name,
          instrument: m.instrument,
        })),
        productionCredit: 'Atlas Studio',
      })
      // A cena final própria do clipe (criada pela IA no storyboard) traz a frase escrita para esta
      // música; os créditos entram por cima dela, sem emblema nem fundo preto fixos.
      const closingScene = ctx.scenes.find((sc) => isClosingSceneAttributes(sc.attributes)) ?? null
      const closingMessage = closingScene ? readClosingSceneMessage(closingScene.attributes) : null
      const defaultMsg =
        closingMessage ??
        buildDefaultFinalMessage({
          songTitle,
          conceptTitle: approvedConcept?.title ?? null,
        })
      const closingDurationSec = closingScene
        ? Math.max(4, Number((ctx.masterDurationSec - closingScene.editStartSec).toFixed(3)))
        : undefined

      const outDir = path.join(ctx.rootDir, '08_Editor', 'compositions')
      const outroRes = await ensureClosingCreditsOverlayAsset({
        editorProjectId,
        artistName,
        songTitle,
        finalMessage: defaultMsg.finalMessage,
        finalSubMessage: defaultMsg.finalSubMessage,
        credits,
        outputDir: outDir,
        masterDurationSec: ctx.masterDurationSec,
        projectIdForSandbox: editorProjectId,
        ...(closingScene ? { overClosingScene: true, durationSec: closingDurationSec } : {}),
      })

      const fresh = editorRepository.getProject(editorProjectId)
      if (!fresh) return
      const nextTimeline = attachClosingCreditsOverlayClip(fresh.timeline, {
        assetId: outroRes.asset.id,
        startSec: outroRes.startSec,
        durationSec: outroRes.durationSec,
        songTitle,
        sourcePath: outroRes.generated.filePath,
      })
      const storedOriginal = editorRepository.getAiOriginalTimeline(editorProjectId)
      const nextAiOriginal = storedOriginal
        ? attachClosingCreditsOverlayClip(storedOriginal, {
            assetId: outroRes.asset.id,
            startSec: outroRes.startSec,
            durationSec: outroRes.durationSec,
            songTitle,
            sourcePath: outroRes.generated.filePath,
          })
        : nextTimeline
      editorRepository.commitProgressiveTimeline(editorProjectId, nextTimeline, nextAiOriginal, {
        preserveManualEditsFlag: true,
      })
    } catch (outroErr) {
      logger.warn('ai_studio.progressive_editor.closing_credits_skipped', {
        runId,
        songTitle,
        error: outroErr instanceof Error ? outroErr.message : String(outroErr),
      })
    }
  }

  /**
   * Versão síncrona para reconciliação incremental segura chamada a partir de fluxos síncronos
   * (ex.: `executeAssembleNativeTimeline` com `hasManualEdits` preservando edições manuais).
   */
  reconcileRunTimelineSync(
    runId: string,
    ownerUserId: string,
    opts: { respectPause?: boolean; forceRebuildAiBaseline?: boolean } = {},
  ): ProgressiveSyncResult | null {
    return this.ensureOrReconcileLocked(runId, ownerUserId, opts)
  }

  private findSingleEditorProjectForRun(run: AiStudioRun): EditorProject | null {
    if (run.editorProjectId) {
      const byId = editorRepository.getProject(run.editorProjectId)
      if (byId) return byId
    }
    return editorRepository.findByMusicProjectId(run.projectId)
  }

  private ensureOrReconcileLocked(
    runId: string,
    ownerUserId: string,
    opts: {
      respectPause?: boolean
      forceRebuildAiBaseline?: boolean
      reasonOverride?: EditorProjectChangedEvent['reason']
    } = {},
  ): ProgressiveSyncResult | null {
    const run = aiStudioRepository.getRun(runId)
    if (!run || run.ownerUserId !== ownerUserId) return null
    if (opts.respectPause && run.productionState === 'paused') return null

    const ctx = this.resolveSongEditorialContext(run, ownerUserId)
    if (!ctx || ctx.scenes.length === 0) return null

    const descriptors = ctx.scenes.map(toSceneDescriptor)
    const allRunAssets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
    const processingSet = this.getProcessingSceneNumbers(run.id, ownerUserId)

    let editorProject = this.findSingleEditorProjectForRun(run)
    let createdProject = false
    if (!editorProject) {
      editorProject = editorRepository.createProject({
        name: `${ctx.projectName} · Montagem Progressiva`,
        aspect: run.aspectRatio === '9:16' ? '9:16' : '16:9',
        channelId: projectRepository.get(run.projectId)?.channelId ?? null,
        musicProjectId: run.projectId,
        musicTrackId: ctx.track.id,
      })
      createdProject = true
    }

    const existingEdAssets = editorRepository.listAssets(editorProject.id)
    const musicalCuts = buildMusicalCutMarkers({
      cuts: ctx.track.cuts,
      captions: ctx.track.captions,
      scenes: descriptors,
      masterDurationSec: ctx.masterDurationSec,
    })

    // Caso 1: Projeto recém-criado ou timeline ainda vazia -> monta estrutura completa inicial (1 vez!)
    if (createdProject || editorProject.timeline.clips.length === 0 || opts.forceRebuildAiBaseline) {
      const titlesTrack = makeTrack('text', PROGRESSIVE_TRACK_NAMES.TITLES)
      const captionsTrack = makeTrack('text', PROGRESSIVE_TRACK_NAMES.CAPTIONS)
      const colorTrack = makeTrack('effect', PROGRESSIVE_TRACK_NAMES.COLOR)
      const brollTrack = makeTrack('video', PROGRESSIVE_TRACK_NAMES.BROLL)
      brollTrack.muted = true
      const vocalTrack = makeTrack('video', PROGRESSIVE_TRACK_NAMES.VOCAL)
      vocalTrack.muted = true
      const masterAudioTrack = makeTrack('audio', PROGRESSIVE_TRACK_NAMES.MASTER_AUDIO)
      masterAudioTrack.locked = true

      const { masterClip, captionClips, openingTitleClip } = this.buildMasterAudioAndOverlays({
        editorProjectId: editorProject.id,
        existingEdAssets,
        projectName: ctx.projectName,
        artistName: ctx.artistName,
        masterDurationSec: ctx.masterDurationSec,
        track: ctx.track,
        profile: ctx.profile,
        titlesTrack,
        captionsTrack,
        masterAudioTrack,
      })

      const sceneClips: EditorClip[] = []
      const updatedSceneNumbers: number[] = []
      for (const sc of descriptors) {
        const { clip } = this.buildAiClipForScene({
          runId: run.id,
          editorProjectId: editorProject.id,
          existingEdAssets,
          scene: sc,
          allSceneAssets: allRunAssets,
          profile: ctx.profile,
          brollTrackId: brollTrack.id,
          vocalTrackId: vocalTrack.id,
          isProcessing: processingSet.has(sc.sceneNumber),
        })
        sceneClips.push(clip)
        updatedSceneNumbers.push(sc.sceneNumber)
      }

      const hyperFramesSlots = buildHyperFramesSlotContracts({
        projectName: ctx.projectName,
        artistName: ctx.artistName,
        masterDurationSec: ctx.masterDurationSec,
        profile: ctx.profile,
        titlesTrackId: titlesTrack.id,
        captionsTrackId: captionsTrack.id,
        openingTitleClipId: usesAuthorialEditing(run.productionConfig) ? null : openingTitleClip.id,
        captions: ctx.track.captions,
      }).filter((slot) => !usesAuthorialEditing(run.productionConfig) || slot.kind === 'animated_captions')

      const initialTimelineBase: EditorTimeline = {
        aspect: run.aspectRatio === '9:16' ? '9:16' : '16:9',
        fps: 24,
        tracks: [titlesTrack, captionsTrack, colorTrack, brollTrack, vocalTrack, masterAudioTrack],
        clips: [masterClip, ...sceneClips, ...captionClips, ...(usesAuthorialEditing(run.productionConfig) ? [] : [openingTitleClip])],
        watermarks: [],
        musicalCuts,
        hyperFramesSlots,
      }
      const editorialReservations = this.loadEditorialReservations(run, ctx.rootDir)
      const initialTimelineWithReservations = this.syncEditorialReservationPlaceholders(initialTimelineBase, {
        runId: run.id,
        brollTrackId: brollTrack.id,
        masterDurationSec: ctx.masterDurationSec,
        reservations: editorialReservations,
      })
      const initialTimeline = this.applyGapRepairPass(initialTimelineWithReservations, {
        masterDurationSec: ctx.masterDurationSec,
        descriptors,
        allRunAssets,
        existingEdAssets: editorRepository.listAssets(editorProject.id),
        hasEditorialReservations: editorialReservations.length > 0,
      })

      const committed = editorRepository.commitProgressiveTimeline(
        editorProject.id,
        initialTimeline,
        initialTimeline,
        { preserveManualEditsFlag: false },
      )

      try {
        writeAtomicJsonArtifact(ctx.rootDir, '08_Editor', 'AI_ORIGINAL_TIMELINE.json', {
          editorProjectId: editorProject.id,
          timelineVersion: committed.version,
          assembledAt: new Date().toISOString(),
          timeline: initialTimeline,
        })
      } catch {
        /* snapshot já salvo no SQLite */
      }

      if (run.editorProjectId !== editorProject.id) {
        aiStudioRepository.updateRunStatus(run.id, { editorProjectId: editorProject.id })
      }

      const finalTimeline = committed.project?.timeline ?? initialTimeline
      const summary = summarizeProgressiveTimeline(finalTimeline)
      const validation = this.validateEditorProject(editorProject.id, finalTimeline, ctx.masterDurationSec)
      this.persistProgressiveStateArtifact(
        ctx.rootDir,
        editorProject.id,
        committed.version,
        ctx.profile,
        summary,
        validation,
      )

      logger.info('ai_studio.progressive_editor.initialized', {
        runId: run.id,
        editorProjectId: editorProject.id,
        scenes: descriptors.length,
        realVideos: summary.realVideoClipsCount,
        placeholders: summary.placeholderClipsCount,
        musicalCuts: musicalCuts.length,
        hyperFramesSlots: hyperFramesSlots.length,
      })

      this.callbacks.onEditorProjectChanged?.({
        projectId: editorProject.id,
        reason: opts.reasonOverride ?? 'storyboard-init',
        sceneNumber: null,
        message: `Projeto no Editor preparado automaticamente (${descriptors.length} cenas, áudio master, legendas e cortes musicais).`,
      })
      this.callbacks.onRunUpdated?.(run.id, ownerUserId)

      return {
        editorProjectId: editorProject.id,
        timelineVersion: committed.version,
        createdProject,
        updatedSceneNumbers,
        preservedManualScenes: [],
        summary,
        validation,
      }
    }

    // Caso 2: Projeto já existe -> reconcilia incrementalmente cena a cena sem sobrescrever edições manuais!
    const ensured = ensureStandardTracks(editorProject.timeline)
    let currentTimeline = ensured.timeline
    const storedOriginal = editorRepository.getAiOriginalTimeline(editorProject.id)
    const origEnsured = ensureStandardTracks(storedOriginal ?? structuredClone(currentTimeline))
    let aiOriginalTimeline = origEnsured.timeline

    // Garante áudio master presente caso ausente
    const hasMasterAudioClip = currentTimeline.clips.some(
      (c) => c.trackId === ensured.masterAudioTrack.id && !c.muted,
    )
    if (!hasMasterAudioClip) {
      const { masterClip } = this.buildMasterAudioAndOverlays({
        editorProjectId: editorProject.id,
        existingEdAssets,
        projectName: ctx.projectName,
        artistName: ctx.artistName,
        masterDurationSec: ctx.masterDurationSec,
        track: ctx.track,
        profile: ctx.profile,
        titlesTrack: ensured.titlesTrack,
        captionsTrack: ensured.captionsTrack,
        masterAudioTrack: ensured.masterAudioTrack,
      })
      currentTimeline = { ...currentTimeline, clips: [masterClip, ...currentTimeline.clips] }
    }

    const updatedSceneNumbers: number[] = []
    const preservedManualScenes: number[] = []

    for (const sc of descriptors) {
      const existingSceneClips = this.findClipsBelongingToScene(
        currentTimeline,
        sc,
        allRunAssets,
        existingEdAssets,
      )
      const existingOrigClips = this.findClipsBelongingToScene(
        aiOriginalTimeline,
        sc,
        allRunAssets,
        existingEdAssets,
      )

      const { clip: nextAiClip } = this.buildAiClipForScene({
        runId: run.id,
        editorProjectId: editorProject.id,
        existingEdAssets,
        scene: sc,
        allSceneAssets: allRunAssets,
        profile: ctx.profile,
        brollTrackId: ensured.brollTrack.id,
        vocalTrackId: ensured.vocalTrack.id,
        isProcessing: processingSet.has(sc.sceneNumber),
        preferredClipId: existingSceneClips.length === 1 ? existingSceneClips[0]!.id : null,
      })

      // Atualiza montagem original paralela da IA
      const origClip: EditorClip = {
        ...structuredClone(nextAiClip),
        id: existingOrigClips[0]?.id ?? nextAiClip.id,
        trackId: sc.sceneKind === 'broll' ? origEnsured.brollTrack.id : origEnsured.vocalTrack.id,
      }
      if (origClip.aiSlot) {
        origClip.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(origClip)
      }
      const origIds = new Set(existingOrigClips.map((c) => c.id))
      aiOriginalTimeline = {
        ...aiOriginalTimeline,
        clips: [...aiOriginalTimeline.clips.filter((c) => !origIds.has(c.id)), origClip],
      }

      const projectMeta = editorRepository.getAiTimelineMeta(editorProject.id)
      const isLegacyManualClip =
        projectMeta.hasManualEdits &&
        existingSceneClips.length > 0 &&
        existingSceneClips.every((c) => !c.aiSlot)
      const isManual =
        existingSceneClips.length > 1 ||
        isLegacyManualClip ||
        existingSceneClips.some((c) => isClipManuallyEdited(c))
      if (isManual) {
        // Mesmo com edição manual ou timeline legada sem `aiSlot`, se o trecho ainda contém apenas
        // imagem provisória (`Frame Real`) ou placeholder e o vídeo real chegou, troca automaticamente
        // preservando posição, cortes, efeitos e transições!
        const edAssetById = new Map(existingEdAssets.map((ea) => [ea.id, ea]))
        const allPlaceholdersOrFrames =
          existingSceneClips.length > 0 &&
          existingSceneClips.every(
            (c) =>
              isPlaceholderClip(c) ||
              c.aiSlot?.mediaOrigin === 'frame_provisional' ||
              c.aiSlot?.mediaOrigin === 'placeholder' ||
              edAssetById.get(c.assetId)?.kind === 'image',
          )
        const arrivedRealVideo =
          !isPlaceholderAssetId(nextAiClip.assetId) &&
          nextAiClip.aiSlot?.mediaOrigin !== 'frame_provisional'
        const anyLockedOnRealVideo =
          !allPlaceholdersOrFrames &&
          existingSceneClips.some((c) => Boolean(c.locked || c.aiSlot?.manuallyLockedVersion))

        if (allPlaceholdersOrFrames && arrivedRealVideo && !anyLockedOnRealVideo && existingSceneClips.length === 1) {
          const userClip = existingSceneClips[0]!
          const userDur = round3(Math.max(0.1, userClip.outPoint - userClip.inPoint))
          const syncedIn = sc.sceneKind === 'broll' ? 0 : Math.max(0, round3(sc.syncOffsetSec))
          const srcDur = nextAiClip.sourceDuration
          const syncedOut =
            srcDur && srcDur > 0
              ? round3(Math.min(srcDur, syncedIn + userDur))
              : round3(syncedIn + userDur)
          const wasOnlyFrameLock =
            Boolean(userClip.locked || userClip.aiSlot?.manuallyLockedVersion) &&
            Math.abs(userClip.start - sc.editStartSec) < 0.05 &&
            Math.abs(userDur - (sc.editEndSec - sc.editStartSec)) < 0.05 &&
            userClip.effects.length === 0
          const wasActuallyEdited = !wasOnlyFrameLock && isClipManuallyEdited(userClip)
          const mergedClip: EditorClip = {
            ...userClip,
            assetId: nextAiClip.assetId,
            inPoint: syncedIn < syncedOut - 0.1 ? syncedIn : 0,
            outPoint:
              syncedIn < syncedOut - 0.1
                ? syncedOut
                : round3(Math.min(srcDur ?? userDur, userDur)),
            sourceDuration: nextAiClip.sourceDuration,
            muted: true,
            volume: 0,
            locked: nextAiClip.locked,
            aiSlot: {
              ...(nextAiClip.aiSlot!),
              slotStatus: wasActuallyEdited ? 'manually_edited' : nextAiClip.aiSlot!.slotStatus,
              aiBaselineFingerprint: userClip.aiSlot?.aiBaselineFingerprint ?? null,
            },
          }
          if (!wasActuallyEdited && mergedClip.aiSlot) {
            mergedClip.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(mergedClip)
          }
          currentTimeline = {
            ...currentTimeline,
            clips: currentTimeline.clips.map((c) => (c.id === userClip.id ? mergedClip : c)),
          }
          if (wasActuallyEdited) preservedManualScenes.push(sc.sceneNumber)
          updatedSceneNumbers.push(sc.sceneNumber)
          continue
        }

        preservedManualScenes.push(sc.sceneNumber)
        continue
      }

      const prevSingle = existingSceneClips[0]
      const unchanged =
        existingSceneClips.length === 1 &&
        prevSingle &&
        prevSingle.assetId === nextAiClip.assetId &&
        Boolean(prevSingle.locked) === Boolean(nextAiClip.locked) &&
        prevSingle.aiSlot?.slotStatus === nextAiClip.aiSlot?.slotStatus &&
        prevSingle.aiSlot?.sceneAssetId === nextAiClip.aiSlot?.sceneAssetId &&
        prevSingle.aiSlot?.qcNote === nextAiClip.aiSlot?.qcNote

      if (!unchanged) {
        const replaceIds = new Set(existingSceneClips.map((c) => c.id))
        currentTimeline = {
          ...currentTimeline,
          clips: [...currentTimeline.clips.filter((c) => !replaceIds.has(c.id)), nextAiClip],
        }
        updatedSceneNumbers.push(sc.sceneNumber)
      }
    }

    // Varredura final: garante que qualquer imagem provisória remanescente cujo vídeo já está na biblioteca seja trocada
    const finalSceneHints = new Map<string, SceneUpgradeHint>()
    for (const sc of ctx.scenes) {
      const scDesc = toSceneDescriptor(sc)
      finalSceneHints.set(scDesc.sceneId.trim().toUpperCase(), {
        runId: run.id,
        sceneId: scDesc.sceneId,
        sceneNumber: scDesc.sceneNumber,
        syncOffsetSec: scDesc.sceneKind === 'broll' ? 0 : scDesc.syncOffsetSec,
        expectedDurationSec: Math.max(0.1, scDesc.editEndSec - scDesc.editStartSec),
      })
    }
    const finalAutoUpgrade = autoUpgradeImageClipsToVideos(currentTimeline, existingEdAssets, {
      sceneHints: finalSceneHints,
    })
    if (finalAutoUpgrade.upgradedCount > 0) {
      currentTimeline = finalAutoUpgrade.timeline
      for (const item of finalAutoUpgrade.upgraded) {
        const matchedScene = ctx.scenes.find(
          (sc) => toSceneDescriptor(sc).sceneId.trim().toUpperCase() === item.sceneKey,
        )
        if (matchedScene && !updatedSceneNumbers.includes(matchedScene.sceneNumber)) {
          updatedSceneNumbers.push(matchedScene.sceneNumber)
        }
      }
    }

    const existingHyperFrames = currentTimeline.hyperFramesSlots ?? []
    const hyperFramesSlots =
      existingHyperFrames.length > 0
        ? existingHyperFrames
        : buildHyperFramesSlotContracts({
            projectName: ctx.projectName,
            artistName: ctx.artistName,
            masterDurationSec: ctx.masterDurationSec,
            profile: ctx.profile,
            titlesTrackId: ensured.titlesTrack.id,
            captionsTrackId: ensured.captionsTrack.id,
            openingTitleClipId:
              currentTimeline.clips.find((c) => c.trackId === ensured.titlesTrack.id)?.id ?? null,
            captions: ctx.track.captions,
          }).filter((slot) => !usesAuthorialEditing(run.productionConfig) || slot.kind === 'animated_captions')

    const editorialReservations = this.loadEditorialReservations(run, ctx.rootDir)
    const refreshedEdAssets = editorRepository.listAssets(editorProject.id)
    currentTimeline = this.syncEditorialReservationPlaceholders(
      {
        ...currentTimeline,
        musicalCuts,
        hyperFramesSlots,
      },
      {
        runId: run.id,
        brollTrackId: ensured.brollTrack.id,
        masterDurationSec: ctx.masterDurationSec,
        reservations: editorialReservations,
      },
    )
    aiOriginalTimeline = this.syncEditorialReservationPlaceholders(
      {
        ...aiOriginalTimeline,
        musicalCuts,
        hyperFramesSlots,
      },
      {
        runId: run.id,
        brollTrackId: origEnsured.brollTrack.id,
        masterDurationSec: ctx.masterDurationSec,
        reservations: editorialReservations,
      },
    )
    currentTimeline = this.applyGapRepairPass(currentTimeline, {
      masterDurationSec: ctx.masterDurationSec,
      descriptors,
      allRunAssets,
      existingEdAssets: refreshedEdAssets,
      hasEditorialReservations: editorialReservations.length > 0,
    })
    aiOriginalTimeline = this.applyGapRepairPass(aiOriginalTimeline, {
      masterDurationSec: ctx.masterDurationSec,
      descriptors,
      allRunAssets,
      existingEdAssets: refreshedEdAssets,
      hasEditorialReservations: editorialReservations.length > 0,
    })

    const committed = editorRepository.commitProgressiveTimeline(
      editorProject.id,
      currentTimeline,
      aiOriginalTimeline,
      { preserveManualEditsFlag: true },
    )
    if (run.editorProjectId !== editorProject.id) {
      aiStudioRepository.updateRunStatus(run.id, { editorProjectId: editorProject.id })
    }

    const finalTimeline = committed.project?.timeline ?? currentTimeline
    const summary = summarizeProgressiveTimeline(finalTimeline)
    const validation = this.validateEditorProject(editorProject.id, finalTimeline, ctx.masterDurationSec)
    this.persistProgressiveStateArtifact(
      ctx.rootDir,
      editorProject.id,
      committed.version,
      ctx.profile,
      summary,
      validation,
    )

    if (updatedSceneNumbers.length > 0) {
      this.callbacks.onEditorProjectChanged?.({
        projectId: editorProject.id,
        reason: opts.reasonOverride ?? 'progressive-sync',
        sceneNumber: updatedSceneNumbers[0] ?? null,
        message: `${updatedSceneNumbers.length} cena(s) sincronizada(s) na montagem progressiva do Editor.`,
      })
      this.callbacks.onRunUpdated?.(run.id, ownerUserId)
    }

    return {
      editorProjectId: editorProject.id,
      timelineVersion: committed.version,
      createdProject: false,
      updatedSceneNumbers,
      preservedManualScenes,
      summary,
      validation,
    }
  }
}
