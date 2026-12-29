import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import {
  createExactReferenceSelection,
  type FlowBatchImportEntry,
  type FlowImageRefType,
  type FlowProjectImageItem,
  type FlowVideoBatch,
} from '../../../shared/flowVideo'
import type { FlowMusicPlan } from '../../../shared/flowMusic'
import { buildFfmpegExportArgs } from '../../../shared/audio/audioExport'
import { COMFY_DOWNLOAD_SUBDIR, isComfyBatchInProgress } from '../../../shared/comfy'
import { toAtlasMediaUrl } from '../media/localImageUrl'
import type {
  LiveDirectorAnalyzeMusicInput,
  LiveDirectorArtistCast,
  LiveDirectorAssembleEditorResult,
  LiveDirectorSceneTakes,
  LiveDirectorSelectTakeResult,
  LiveDirectorAudioSource,
  LiveDirectorBrollEngine,
  LiveDirectorBrollKind,
  LiveDirectorCameraStation,
  LiveDirectorConceptProposal,
  LiveDirectorContinuityContext,
  LiveDirectorDeleteShowResult,
  LiveDirectorExportDualAudioInput,
  LiveDirectorExportDualAudioResult,
  LiveDirectorFlowBatchMap,
  LiveDirectorGalleryImageOption,
  LiveDirectorGenerateDirectionInput,
  LiveDirectorImportTrackInput,
  LiveDirectorImportTrackResult,
  LiveDirectorInstrumentalTrack,
  LiveDirectorLayerAScene,
  LiveDirectorLayerBScene,
  LiveDirectorLtxReferenceSheet,
  LiveDirectorMicRig,
  LiveDirectorNeuralPanelSnapshot,
  LiveDirectorNeuralRuleCard,
  LiveDirectorPrepareInstrumentalInput,
  LiveDirectorPrepareLipSyncInput,
  LiveDirectorPrepareLipSyncResult,
  LiveDirectorProjectPlan,
  LiveDirectorProposeConceptsInput,
  LiveDirectorReference,
  LiveDirectorReferenceRole,
  LiveDirectorRefineSceneInput,
  LiveDirectorReviewNeuralRuleInput,
  LiveDirectorSaveNeuralRuleInput,
  LiveDirectorSendToFlowInput,
  LiveDirectorSendToFlowResult,
  LiveDirectorSingerInstrument,
  LiveDirectorSyncFlowResult,
  LiveDirectorVocalistSlot,
  LiveDirectorWorkspaceSnapshot,
} from '../../../shared/liveDirector/contracts'
import {
  assembleLiveDirectorLtxPrompt,
  buildLiveDirectorLipSyncFaceLock,
  extractLiveDirectorTargetDescription,
  inferLiveDirectorCutVocalists,
  isLiveDirectorDistantWideCamera,
  isLiveDirectorDistantWideText,
  LIVE_DIRECTOR_BROLL_LABELS,
  LIVE_DIRECTOR_MIC_RIG_LABELS,
  LIVE_DIRECTOR_ROLE_LABELS,
  LIVE_DIRECTOR_SINGER_INSTRUMENT_LABELS,
  LIVE_DIRECTOR_VOCALIST_LABELS,
  resolveLiveDirectorPerformanceRig,
  sanitizeLiveDirectorSingleFrameVideoPrompt,
  tightenLiveDirectionForLipSync,
  validateLiveDirectionPlan,
} from '../../../shared/liveDirector/contracts'
import {
  detectUsedCreativeMotifs,
  selectFreshShowInspirations,
} from '../../../shared/liveDirector/creativeRepertoire'
import { isFreeAtlasAiProvider } from '../../../shared/ai/providers'
import type { NeuralChatProvider } from '../../../shared/neural/contracts'
import { runReleaseAi } from '../production/releaseAi'
import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'
import { isMusicQcBlocking } from '../../../shared/aiStudio/musicQualityControl'
import { getDb } from '../../db/database'
import { getUserDataPath } from '../../paths'
import { normalizeJsonSchemaForCodexStrict } from '../aiStudio/AiStudioStructuredAiRouter'
import { prepareVisionImageBatch } from '../aiStudio/visionDerivativeHelper'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { lipSyncRefRepository } from '../../repositories/lipSyncRefRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { resolveEnvironmentRoot, sanitizeWindowsFolderName } from '../storage/projectFolders'
import { runRobustMusicTranscriptionAndAlignment } from '../aiStudio/MusicAnalysisPipelineService'
import { probeAudioDuration } from '../audio/audioProbe'
import { runFfmpeg } from '../audio/ffmpeg'
import { listComfyViews } from '../comfy'
import { seedEditorForMusicProject } from '../editor/editorComfyIngest'
import { importEditorMedia } from '../editor/editorMedia'
import { sceneNumberFromAsset } from '../../../shared/editor/syncToMusic'
import type { EditorAsset } from '../../../shared/editor/types'
import {
  classifyLiveDirectorLayerATrack,
  classifyLiveDirectorLayerBTrack,
  ensureLiveDirectorEditorTracks,
  upsertLiveDirectorEditorClip,
} from './liveDirectorEditorTracks'
import { activeSceneTake, listSceneTakeFiles } from './liveDirectorTakes'
import { swapSceneTake } from '../../../shared/editor/swapSceneTake'
import { LIVE_TAKE_OPTIONS, applyLiveTakeOption, liveTakeOptionId, offersLiveTakeOptions } from '../../../shared/liveDirector/takeOptions'
import { listComfyOutputs } from '../comfy/comfyStore'
import {
  listLiveDirectorActiveTasks,
  runLiveDirectorTrackedTask,
} from './liveDirectorTaskRegistry'
import { classifiedMusicPlan, getFlowMusicSnapshot } from '../flow/FlowMusicPlanService'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { diagnoseMusicEnvironment, separateAudioSources } from '../musicIntelligence/SourceSeparationService'
import { isNeuralEnabled } from '../neural/NeuralAccessPolicy'
import { listNeuralChatProviders, type NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { recordExternalPlanningCallMetric } from '../neural/NeuralCinematographyMetrics'
import { planMusicCinematographyLocal } from '../neural/NeuralCinematographyPlanner'
import { recordCinematographyDecisionFeedback } from '../neural/NeuralFeedbackService'
import { resolveNeuralOwner } from '../neural/NeuralIdentity'
import { neuralMemoryCard } from '../neural/NeuralMemoryLibrary'

export interface LiveDirectorRuntimeDeps extends NeuralChatRuntimeDeps {
  getUserDataDir?: () => string
  readMusicPlan?: (projectId: string, trackId: string) => FlowMusicPlan | null
  sendToFlowBatch?: (input: {
    projectId: string
    title: string
    entries: FlowBatchImportEntry[]
  }) => { batchId: string; sceneCount: number }
  startFlowBatch?: (
    batchId: string,
    options: { onlySceneIds?: string[]; confirmedPaidRun?: boolean; bulk?: boolean },
  ) => Promise<unknown>
  listFlowBatches?: (projectId: string) => FlowVideoBatch[]
  probeDuration?: (filePath: string) => Promise<number | null>
  separateSources?: typeof separateAudioSources
  checkDemucsAvailable?: () => Promise<boolean>
  exportWavSlice?: (input: { sourcePath: string; targetPath: string; startSec: number; endSec: number }) => Promise<void>
  importEditorVideo?: (input: {
    editorProjectId: string
    filePath: string
    origin: 'file' | 'lipsync'
  }) => Promise<EditorAsset | null>
  /** Envia os takes à fila do ComfyUI (substituído nos testes). */
  startSceneTakes?: (projectId: string, refId: string, prompts: string[]) => void | Promise<void>
}

const VALID_ROLES = new Set<LiveDirectorReferenceRole>([
  'singer',
  'co_singer',
  'band',
  'microphone',
  'venue',
  'stage',
  'instrument',
  'audience',
  'other',
])
const VALID_BROLL_KINDS = new Set<LiveDirectorBrollKind>([
  'guitar_solo',
  'band_interaction',
  'audience_singing',
  'fan_reaction',
  'stage_wide',
  'lighting_beat',
  'instrument_close',
])

const AI_TIMEOUT_MS = 300_000

const CONCEPT_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['proposals'],
  properties: {
    proposals: {
      type: 'array',
      minItems: 1,
      maxItems: 3,
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'title',
          'venue',
          'atmosphere',
          'wardrobeSummary',
          'bandLineup',
          'lightingPalette',
          'micRig',
          'singerInstrument',
          'suggestedReferences',
        ],
        properties: {
          title: { type: 'string' },
          venue: { type: 'string' },
          atmosphere: { type: 'string' },
          wardrobeSummary: { type: 'string' },
          bandLineup: { type: 'string' },
          lightingPalette: { type: 'string' },
          micRig: { type: 'string', enum: ['stand_fixed', 'handheld_wireless'] },
          singerInstrument: { type: 'string', enum: ['none', 'acoustic_guitar', 'electric_guitar'] },
          suggestedReferences: {
            type: 'array',
            maxItems: 7,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['role', 'label', 'prompt'],
              properties: {
                role: { type: 'string' },
                label: { type: 'string' },
                prompt: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
} as const

const DIRECTION_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['showArcSummary', 'stageBlockingSummary', 'cameraRig', 'ltxReferenceSheet', 'layerA', 'layerB'],
  properties: {
    showArcSummary: { type: 'string' },
    stageBlockingSummary: { type: 'string' },
    ltxReferenceSheet: {
      type: 'object',
      additionalProperties: false,
      required: ['leftSinger', 'leftCoSinger', 'topRightBand', 'bottomRightStage', 'audioLine'],
      properties: {
        leftSinger: { type: 'string' },
        leftCoSinger: { type: 'string' },
        topRightBand: { type: 'string' },
        bottomRightStage: { type: 'string' },
        audioLine: { type: 'string' },
      },
    },
    cameraRig: {
      type: 'array',
      minItems: 4,
      maxItems: 7,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'lensAndFraming', 'angleAndBackground'],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          lensAndFraming: { type: 'string' },
          angleAndBackground: { type: 'string' },
        },
      },
    },
    layerA: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['cutNumber', 'vocalist', 'cameraId', 'framing', 'cameraAngle', 'cameraMotion', 'performerAction', 'stageState', 'lightingCue', 'referenceIds', 'imagePrompt', 'videoPrompt'],
        properties: {
          cutNumber: { type: 'number' },
          vocalist: { type: 'string', enum: ['primary', 'secondary', 'both', 'instrumental'] },
          cameraId: { type: 'string' },
          framing: { type: 'string' },
          cameraAngle: { type: 'string' },
          cameraMotion: { type: 'string' },
          performerAction: { type: 'string' },
          stageState: { type: 'string' },
          lightingCue: { type: 'string' },
          referenceIds: { type: 'array', items: { type: 'string' } },
          imagePrompt: { type: 'string' },
          videoPrompt: { type: 'string' },
        },
      },
    },
    layerB: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['startSec', 'endSec', 'kind', 'title', 'actionDescription', 'cameraMotion', 'stageStateSync', 'lightingCueSync', 'engine', 'referenceIds', 'imagePrompt', 'videoPrompt'],
        properties: {
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          kind: { type: 'string' },
          title: { type: 'string' },
          actionDescription: { type: 'string' },
          cameraMotion: { type: 'string' },
          stageStateSync: { type: 'string' },
          lightingCueSync: { type: 'string' },
          engine: { type: 'string' },
          referenceIds: { type: 'array', items: { type: 'string' } },
          imagePrompt: { type: 'string' },
          videoPrompt: { type: 'string' },
        },
      },
    },
  },
} as const

const REFINE_SCENE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['imagePrompt', 'videoPrompt'],
  properties: {
    title: { type: 'string' },
    kind: { type: 'string' },
    cameraId: { type: 'string' },
    framing: { type: 'string' },
    cameraAngle: { type: 'string' },
    cameraMotion: { type: 'string' },
    performerAction: { type: 'string' },
    actionDescription: { type: 'string' },
    stageState: { type: 'string' },
    lightingCue: { type: 'string' },
    imagePrompt: { type: 'string' },
    videoPrompt: { type: 'string' },
  },
} as const

function safeId(projectId: string): string {
  const clean = projectId.trim()
  if (!/^[a-zA-Z0-9_-]{1,96}$/.test(clean)) throw new Error('ID de projeto inválido para Live Director.')
  return clean
}

function storeDir(deps: LiveDirectorRuntimeDeps): string {
  const base = deps.getUserDataDir ? deps.getUserDataDir() : getUserDataPath()
  return path.join(base, 'live-director')
}

function planPath(projectId: string, deps: LiveDirectorRuntimeDeps): string {
  return path.join(storeDir(deps), `${safeId(projectId)}.json`)
}

function readPersistedPlan(projectId: string, deps: LiveDirectorRuntimeDeps): LiveDirectorProjectPlan | null {
  try {
    const file = planPath(projectId, deps)
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<LiveDirectorProjectPlan>
    if (parsed?.schemaVersion !== 1 || parsed.projectId !== projectId) return null
    return parsed as LiveDirectorProjectPlan
  } catch {
    return null
  }
}

/**
 * Indica se o projeto possui um plano ativo gerenciado pelo Live Director.
 * Evita que o auto-importador de pasta da aba LipSync legada puxe folhas de referência
 * (1.jpg..5.jpg, fundo branco) ou frames soltos para dentro da fila RunPod do show.
 */
export function isLiveDirectorManagedProject(
  projectId: string,
  deps: LiveDirectorRuntimeDeps = {},
): boolean {
  const cleanId = projectId?.trim()
  if (!cleanId) return false
  const plan = readPersistedPlan(cleanId, deps)
  if (!plan) return false
  return Boolean(
    plan.concept ||
      plan.direction ||
      plan.references.length > 0 ||
      plan.flowLinks?.referencesBatchId ||
      plan.flowLinks?.framesBatchId ||
      plan.flowLinks?.videosBatchId,
  )
}

function writePersistedPlan(plan: LiveDirectorProjectPlan, deps: LiveDirectorRuntimeDeps): LiveDirectorProjectPlan {
  const dir = storeDir(deps)
  fs.mkdirSync(dir, { recursive: true })
  const target = planPath(plan.projectId, deps)
  const stamped: LiveDirectorProjectPlan = { ...plan, updatedAt: new Date().toISOString() }
  const tmp = `${target}.${randomUUID().slice(0, 8)}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(stamped, null, 2), 'utf8')
  fs.renameSync(tmp, target)
  return stamped
}

function emptyInstrumentalTrack(): LiveDirectorInstrumentalTrack {
  return {
    status: 'missing',
    source: 'none',
    filePath: null,
    fileName: null,
    durationSec: null,
    durationDeltaSec: null,
    detail: 'Ainda sem faixa instrumental (sem vocal). Separe via Demucs ou suba um arquivo instrumental.',
  }
}

function sha256FileSync(filePath: string): string | null {
  try {
    return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
  } catch {
    return null
  }
}

function demucsNoVocalsPath(audioHash: string, deps: LiveDirectorRuntimeDeps): string {
  const base = deps.getUserDataDir ? deps.getUserDataDir() : getUserDataPath()
  return path.join(base, 'music-intelligence', 'stems', audioHash, 'no_vocals.wav')
}

async function probeDurationSafe(filePath: string, deps: LiveDirectorRuntimeDeps): Promise<number | null> {
  try {
    return deps.probeDuration ? await deps.probeDuration(filePath) : await probeAudioDuration(filePath)
  } catch {
    return null
  }
}

async function resolveInstrumentalState(
  existing: LiveDirectorInstrumentalTrack | undefined,
  masterPath: string | null,
  masterDurationSec: number,
  deps: LiveDirectorRuntimeDeps,
  trackId?: string | null,
): Promise<LiveDirectorInstrumentalTrack> {
  // 1) Se usuário subiu instrumental manual para ESTA faixa e o arquivo ainda existe no disco, preserva.
  const sameTrack = !existing?.trackId || !trackId || existing.trackId === trackId
  if (sameTrack && existing?.source === 'uploaded' && existing.filePath && fs.existsSync(existing.filePath)) {
    return existing
  }
  // 2) Se já existe `no_vocals.wav` em cache Demucs para este master, detecta automaticamente.
  if (masterPath && fs.existsSync(masterPath)) {
    const hash = sha256FileSync(masterPath)
    if (hash) {
      const cached = demucsNoVocalsPath(hash, deps)
      if (fs.existsSync(cached)) {
        const dur = existing?.filePath === cached && existing.durationSec ? existing.durationSec : await probeDurationSafe(cached, deps)
        const delta = dur !== null && masterDurationSec > 0 ? Math.round(Math.abs(dur - masterDurationSec) * 100) / 100 : null
        return {
          status: 'ready',
          source: existing?.source === 'demucs_generated' && existing.filePath === cached ? 'demucs_generated' : 'demucs_cache',
          trackId: trackId ?? null,
          filePath: cached,
          fileName: path.basename(cached),
          durationSec: dur,
          durationDeltaSec: delta,
          detail: 'Instrumental sem vocal (Demucs htdemucs) pronto para a Camada B.',
        }
      }
    }
  }
  return emptyInstrumentalTrack()
}

function defaultPlanForProject(projectId: string): LiveDirectorProjectPlan {
  const project = projectRepository.get(projectId)
  if (!project) throw new Error('Projeto musical não encontrado.')
  const tracks = musicRepository.list({ projectId })
  const primaryTrack = tracks[0] ?? null
  return {
    schemaVersion: 1,
    projectId: project.id,
    projectName: project.name,
    channelId: project.channelId ?? null,
    trackId: primaryTrack?.id ?? null,
    trackName: primaryTrack?.name ?? null,
    durationSec: primaryTrack?.duration ?? 0,
    bpm: null,
    musicPlanId: null,
    musicFingerprint: null,
    lipSyncCoverageMode: 'full_100',
    instrumentalAudio: emptyInstrumentalTrack(),
    concept: null,
    conceptProposals: [],
    references: [],
    direction: null,
    flowLinks: { referencesBatchId: null, framesBatchId: null },
    updatedAt: new Date().toISOString(),
  }
}

function musicPlanPath(projectId: string, trackId: string, deps: LiveDirectorRuntimeDeps): string {
  const key = createHash('sha256').update(JSON.stringify([projectId, trackId])).digest('hex')
  return path.join(storeDir(deps), 'music-plans', `${key}.json`)
}

function sourceFingerprintOf(projectId: string, trackId: string): { fingerprint: string; originalPath: string; previewPath: string; trackName: string; lyrics: string } | null {
  const project = projectRepository.get(projectId)
  const track = musicRepository.get(trackId)
  if (!project || !track || track.projectId !== projectId || !fs.existsSync(track.originalPath)) return null
  const stat = fs.statSync(track.originalPath)
  if (!stat.isFile()) return null
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([track.originalPath, stat.size, stat.mtimeMs, project.songLyrics ?? '']))
    .digest('hex')
  return {
    fingerprint,
    originalPath: track.originalPath,
    previewPath: track.previewPath,
    trackName: track.name,
    lyrics: project.songLyrics ?? '',
  }
}

function readLiveMusicPlan(projectId: string, trackId: string, deps: LiveDirectorRuntimeDeps): FlowMusicPlan | null {
  try {
    const file = musicPlanPath(projectId, trackId, deps)
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as FlowMusicPlan
    const src = sourceFingerprintOf(projectId, trackId)
    if (src && parsed.sourceFingerprint !== src.fingerprint) return null
    return parsed.projectId === projectId && parsed.trackId === trackId ? classifiedMusicPlan(parsed, trackId) : null
  } catch {
    return null
  }
}

function existingFile(candidate: unknown): string | null {
  if (typeof candidate !== 'string' || !candidate.trim()) return null
  return fs.existsSync(candidate) ? candidate : null
}

/** Lê o perfil oficial do cantor/banda (`artist_profiles` + `channels`) vinculado ao canal escolhido. */
export function readArtistCastForChannel(channelId: string | null): LiveDirectorArtistCast | null {
  if (!channelId) return null
  try {
    const db = getDb()
    const channelRow = db.prepare('SELECT id, name FROM channels WHERE id = ?').get(channelId) as
      | { id: string; name: string }
      | undefined
    const profileRow = db
      .prepare(
        `SELECT stage_name, facial_identity_notes, body_and_age_notes, distinctive_marks, base_photo_paths_json, band_members_json, identity_payload_json
         FROM artist_profiles
         WHERE channel_id = ?
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .get(channelId) as
      | {
          stage_name?: string
          facial_identity_notes?: string
          body_and_age_notes?: string
          distinctive_marks?: string
          base_photo_paths_json?: string
          band_members_json?: string
          identity_payload_json?: string
        }
      | undefined

    if (!channelRow && !profileRow) return null

    const stageName = (profileRow?.stage_name || channelRow?.name || 'Artista').trim()
    let characterSheetPath: string | null = null
    let primaryPhotoPath: string | null = null
    let bandSheetPath: string | null = null
    let formationType: 'solo' | 'band' = 'solo'
    let immutableTraits = [profileRow?.facial_identity_notes, profileRow?.body_and_age_notes].filter(Boolean).join(' ').trim()
    let distinctiveMarks = String(profileRow?.distinctive_marks ?? '').trim()
    let wardrobeNotes = ''
    let musicalStyleNotes = ''
    let singerSheetSummary = ''
    let bandSheetSummary = ''
    let officialEquipmentNotes = ''

    const summarizeSheetAnalysis = (raw: unknown): string => {
      if (!raw || typeof raw !== 'object') return ''
      const rec = raw as Record<string, unknown>
      const parts: string[] = []
      for (const key of ['summary', 'overview', 'visualSummary', 'notes', 'faceSummary', 'appearanceSummary']) {
        if (typeof rec[key] === 'string' && rec[key]!.trim()) parts.push(rec[key]!.trim())
      }
      if (Array.isArray(rec.detectedMembers)) {
        const mems = rec.detectedMembers
          .map((item) => {
            if (!item || typeof item !== 'object') return ''
            const m = item as Record<string, unknown>
            return [m.label || m.name, m.instrument || m.role, m.appearance || m.summary || m.visualNotes]
              .filter((v) => typeof v === 'string' && v.trim())
              .join(' — ')
          })
          .filter(Boolean)
        if (mems.length > 0) parts.push(mems.join('; '))
      }
      return parts.join(' · ').trim()
    }

    const extractBandMembersFromList = (
      rawList: unknown[],
    ): Array<{ name: string; instrument: string; appearanceNotes?: string }> => {
      const out: Array<{ name: string; instrument: string; appearanceNotes?: string }> = []
      for (const entry of rawList) {
        if (!entry || typeof entry !== 'object') continue
        const m = entry as Record<string, unknown>
        const name = String(m.name ?? '').trim()
        const instrument = String(m.instrument ?? m.role ?? '').trim()
        const appearanceParts = [
          typeof m.role === 'string' && m.role.trim() && m.role.trim().toLowerCase() !== instrument.toLowerCase()
            ? `função: ${m.role.trim()}`
            : '',
          typeof m.appearanceNotes === 'string' ? m.appearanceNotes.trim() : '',
          typeof m.visualNotes === 'string' ? m.visualNotes.trim() : '',
          typeof m.facialNotes === 'string' ? m.facialNotes.trim() : '',
          typeof m.facialIdentityNotes === 'string' ? m.facialIdentityNotes.trim() : '',
          typeof m.bodyAndAgeNotes === 'string' ? m.bodyAndAgeNotes.trim() : '',
          typeof m.distinctiveMarks === 'string' ? m.distinctiveMarks.trim() : '',
          typeof m.wardrobeNotes === 'string' ? m.wardrobeNotes.trim() : '',
          typeof m.instrumentDetails === 'string' ? m.instrumentDetails.trim() : '',
          typeof m.notes === 'string' ? m.notes.trim() : '',
          typeof m.stagePosition === 'string' ? `posição habitual: ${m.stagePosition.trim()}` : '',
        ].filter(Boolean)
        const appearanceNotes = appearanceParts.join(' · ').slice(0, 320) || undefined
        if (name || instrument) {
          out.push({
            name: name || 'Músico',
            instrument: instrument || 'Instrumento',
            ...(appearanceNotes ? { appearanceNotes } : {}),
          })
        }
      }
      return out
    }

    let payloadBandMembers: Array<{ name: string; instrument: string; appearanceNotes?: string }> = []

    if (profileRow?.identity_payload_json) {
      try {
        const payload = JSON.parse(profileRow.identity_payload_json) as Record<string, unknown>
        if (payload.formationType === 'band') formationType = 'band'
        characterSheetPath = existingFile(payload.permanentCharacterSheetPath)
        primaryPhotoPath = existingFile(payload.primaryOfficialImagePath)
        bandSheetPath = existingFile(payload.permanentBandSheetPath)
        if (!bandSheetPath && Array.isArray(payload.bandGroupReferencePaths)) {
          for (const candidate of payload.bandGroupReferencePaths) {
            const found = existingFile(candidate)
            if (found) {
              bandSheetPath = found
              break
            }
          }
        }
        if (!immutableTraits) {
          if (Array.isArray(payload.immutablePhysicalTraits)) {
            immutableTraits = payload.immutablePhysicalTraits.map(String).filter(Boolean).join('; ')
          } else if (typeof payload.immutablePhysicalTraits === 'string') {
            immutableTraits = payload.immutablePhysicalTraits.trim()
          }
        }
        if (!distinctiveMarks && Array.isArray(payload.tattoos)) {
          distinctiveMarks = payload.tattoos
            .map((t) => {
              if (!t || typeof t !== 'object') return ''
              const rec = t as Record<string, unknown>
              return [rec.description, rec.anatomicalLocation, rec.neverMirror ? '(NUNCA espelhar)' : ''].filter(Boolean).join(' — ')
            })
            .filter(Boolean)
            .join(' | ')
        }
        if (payload.wardrobePreferences && typeof payload.wardrobePreferences === 'object') {
          const wp = payload.wardrobePreferences as Record<string, unknown>
          wardrobeNotes = [
            Array.isArray(wp.preferredStyles) ? wp.preferredStyles.join(', ') : '',
            Array.isArray(wp.preferredFabricsAndPalette) ? wp.preferredFabricsAndPalette.join(', ') : '',
            typeof wp.notes === 'string' ? wp.notes : '',
          ]
            .filter(Boolean)
            .join(' · ')
        }
        if (payload.musicalIdentity && typeof payload.musicalIdentity === 'object') {
          const mi = payload.musicalIdentity as Record<string, unknown>
          musicalStyleNotes = [
            Array.isArray(mi.genres) ? mi.genres.join(', ') : '',
            typeof mi.artisticPersona === 'string' ? mi.artisticPersona : '',
            typeof mi.visualSignature === 'string' ? mi.visualSignature : '',
          ]
            .filter(Boolean)
            .join(' · ')
        }
        singerSheetSummary = summarizeSheetAnalysis(payload.characterSheetAnalysis)
        bandSheetSummary = summarizeSheetAnalysis(payload.bandSheetAnalysis)
        const eqParts: string[] = []
        for (const listKey of ['referenceInstruments', 'referenceMicrophones'] as const) {
          if (Array.isArray(payload[listKey])) {
            for (const item of payload[listKey] as unknown[]) {
              if (!item || typeof item !== 'object') continue
              const rec = item as Record<string, unknown>
              const label = [rec.name || rec.label, rec.description || rec.notes]
                .filter((v) => typeof v === 'string' && v.trim())
                .join(': ')
              if (label) eqParts.push(label)
            }
          }
        }
        officialEquipmentNotes = eqParts.join(' | ')
        if (Array.isArray(payload.bandMembers)) {
          payloadBandMembers = extractBandMembersFromList(payload.bandMembers)
        }
      } catch {
        /* payload opcional */
      }
    }

    if (!characterSheetPath && !primaryPhotoPath && profileRow?.base_photo_paths_json) {
      try {
        const photos = JSON.parse(profileRow.base_photo_paths_json) as unknown[]
        for (const candidate of photos) {
          const found = existingFile(candidate)
          if (found) {
            primaryPhotoPath = found
            break
          }
        }
      } catch {
        /* lista opcional */
      }
    }

    let bandMembers: Array<{ name: string; instrument: string; appearanceNotes?: string }> = []
    if (profileRow?.band_members_json) {
      try {
        const rawMembers = JSON.parse(profileRow.band_members_json) as unknown[]
        bandMembers = extractBandMembersFromList(rawMembers)
      } catch {
        /* lista opcional */
      }
    }
    if (payloadBandMembers.length > 0) {
      // Mescla notas visuais ricas do identity_payload_json quando presentes
      if (bandMembers.length === 0) {
        bandMembers = payloadBandMembers
      } else {
        bandMembers = bandMembers.map((m, idx) => {
          const match =
            payloadBandMembers.find((p) => p.name.toLowerCase() === m.name.toLowerCase()) ??
            payloadBandMembers[idx]
          return {
            ...m,
            appearanceNotes: m.appearanceNotes || match?.appearanceNotes,
          }
        })
      }
    }
    if (bandMembers.length > 0 || bandSheetPath) formationType = 'band'

    return {
      channelId,
      stageName,
      hasProfile: Boolean(profileRow),
      formationType,
      characterSheetPath,
      primaryPhotoPath,
      bandSheetPath,
      bandMembers,
      immutableTraits: immutableTraits.slice(0, 800),
      distinctiveMarks: distinctiveMarks.slice(0, 900),
      wardrobeNotes: wardrobeNotes.slice(0, 500),
      musicalStyleNotes: musicalStyleNotes.slice(0, 500),
      ...(singerSheetSummary ? { singerSheetSummary: singerSheetSummary.slice(0, 700) } : {}),
      ...(bandSheetSummary ? { bandSheetSummary: bandSheetSummary.slice(0, 900) } : {}),
      ...(officialEquipmentNotes ? { officialEquipmentNotes: officialEquipmentNotes.slice(0, 500) } : {}),
    }
  } catch {
    return null
  }
}

function normalizeSecondaryChannelId(
  primaryChannelId: string | null | undefined,
  secondaryChannelId: string | null | undefined,
): string | null {
  const sec = typeof secondaryChannelId === 'string' ? secondaryChannelId.trim() : ''
  if (!sec) return null
  const pri = typeof primaryChannelId === 'string' ? primaryChannelId.trim() : ''
  if (pri && sec === pri) return null
  return sec
}

function normalizeVocalistSlot(raw: unknown): LiveDirectorVocalistSlot | undefined {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'primary' || s === 'singer_1' || s === 'cantor_1' || s === 'lead') return 'primary'
  if (s === 'secondary' || s === 'singer_2' || s === 'cantor_2' || s === 'co_singer' || s === 'feat') return 'secondary'
  if (s === 'both' || s === 'duet' || s === 'dueto' || s === 'together' || s === 'juntos') return 'both'
  if (s === 'instrumental' || s === 'band' || s === 'none') return 'instrumental'
  return undefined
}

function formatSingleSingerLines(label: string, cast: LiveDirectorArtistCast): string[] {
  return [
    `${label}: ${cast.stageName}`,
    ...(cast.immutableTraits ? [`  - Traços físicos imutáveis: ${cast.immutableTraits}`] : []),
    ...(cast.distinctiveMarks
      ? [`  - Marcas e tatuagens oficiais (preservar fielmente e NUNCA espelhar): ${cast.distinctiveMarks}`]
      : []),
    ...(cast.singerSheetSummary ? [`  - Análise visual oficial (CharacterSheet): ${cast.singerSheetSummary}`] : []),
    ...(cast.wardrobeNotes ? [`  - Preferências de figurino: ${cast.wardrobeNotes}`] : []),
    ...(cast.musicalStyleNotes ? [`  - Identidade musical/visual: ${cast.musicalStyleNotes}`] : []),
    ...(cast.officialEquipmentNotes ? [`  - Equipamentos / instrumentos oficiais: ${cast.officialEquipmentNotes}`] : []),
    cast.characterSheetPath || cast.primaryPhotoPath
      ? `  - Ficha visual oficial (CharacterSheet): DISPONÍVEL, ANEXADA PARA SUA INSPEÇÃO VISUAL E PARA O ATLAS FLOW. Preserve exatamente o rosto, barba/cabelo, idade, porte e tatuagens vistos na CharacterSheet oficial de ${cast.stageName}.`
      : `  - Sem ficha fotográfica oficial cadastrada para ${cast.stageName}.`,
  ]
}

function formatArtistCastForPrompt(
  cast: LiveDirectorArtistCast | null,
  secondaryCast: LiveDirectorArtistCast | null = null,
): string[] {
  if (!cast && !secondaryCast) return []
  const primary = cast ?? secondaryCast!
  const secondary = cast ? secondaryCast : null
  const lines: string[] = ['']

  if (secondary) {
    lines.push(
      '=== DUETO / PARTICIPAÇÃO OFICIAL CADASTRADA (2 CANTORES — OBRIGATÓRIO RESPEITAR — ZERO INVENÇÃO) ===',
      `Este show é um DUETO OFICIAL entre "${primary.stageName}" (Cantor 1 / Principal) e "${secondary.stageName}" (Cantor 2 / Participação).`,
      `JAMAIS escreva outro nome de cantor além de "${primary.stageName}" e "${secondary.stageName}" nos prompts ou no conceito, e JAMAIS misture rostos, cabelos, figurinos ou tatuagens entre os dois cantores.`,
      `POSIÇÃO FIXA DE PALCO (NUNCA TROCAR DE LADO): "${primary.stageName}" (Cantor 1) ocupa a marca frontal à ESQUERDA DO QUADRO (viewer-left / stage-right), e "${secondary.stageName}" (Cantor 2) ocupa a marca frontal à DIREITA DO QUADRO (viewer-right / stage-left).`,
      ...formatSingleSingerLines('CANTOR(A) 1 (Principal — marca esquerda do quadro)', primary),
      ...formatSingleSingerLines('CANTOR(A) 2 (Participação / Dueto — marca direita do quadro)', secondary),
    )
  } else {
    lines.push(
      '=== CANTOR E BANDA OFICIAL CADASTRADA (OBRIGATÓRIO RESPEITAR — ZERO INVENÇÃO) ===',
      `Cantor(a) principal deste show: ${primary.stageName} (JAMAIS escreva outro nome de cantor nos prompts ou no conceito).`,
      ...(primary.immutableTraits ? [`Traços físicos imutáveis: ${primary.immutableTraits}`] : []),
      ...(primary.distinctiveMarks ? [`Marcas e tatuagens oficiais (preservar fielmente e NUNCA espelhar): ${primary.distinctiveMarks}`] : []),
      ...(primary.singerSheetSummary ? [`Análise visual oficial do cantor (CharacterSheet): ${primary.singerSheetSummary}`] : []),
      ...(primary.wardrobeNotes ? [`Preferências de figurino do artista: ${primary.wardrobeNotes}`] : []),
      ...(primary.musicalStyleNotes ? [`Identidade musical/visual: ${primary.musicalStyleNotes}`] : []),
      ...(primary.officialEquipmentNotes ? [`Equipamentos / instrumentos oficiais cadastrados: ${primary.officialEquipmentNotes}`] : []),
      primary.characterSheetPath || primary.primaryPhotoPath
        ? 'Ficha visual oficial do cantor(a) (CharacterSheet): DISPONÍVEL, ANEXADA PARA SUA INSPEÇÃO VISUAL E PARA O ATLAS FLOW. Preserve exatamente o rosto, barba/cabelo, idade, porte e tatuagens vistos na CharacterSheet oficial.'
        : 'Sem ficha fotográfica oficial cadastrada para o cantor.',
    )
  }

  if (primary.bandMembers.length > 0) {
    lines.push(
      `BANDA OFICIAL (${primary.bandMembers.length} integrantes — USE EXCLUSIVAMENTE ESTES MÚSICOS E INSTRUMENTOS; NUNCA invente violoncelistas, tecladistas ou instrumentos fora desta lista):`,
      ...primary.bandMembers.map(
        (m) => `- ${m.name}: ${m.instrument}${m.appearanceNotes ? ` (${m.appearanceNotes})` : ''}`,
      ),
    )
    if (primary.bandSheetSummary) {
      lines.push(`Análise visual oficial da banda (BandSheet): ${primary.bandSheetSummary}`)
    }
    if (primary.bandSheetPath) {
      lines.push('Ficha visual oficial da banda (BandSheet): DISPONÍVEL E ANEXADA PARA SUA INSPEÇÃO VISUAL.')
    }
  } else if (primary.formationType === 'band' || primary.bandSheetPath) {
    lines.push(
      'Formação oficial: BANDA COM BANDSHEET OFICIAL ANEXADA. Inspecione a BandSheet anexada e descreva EXCLUSIVAMENTE os músicos, aparência real e instrumentos visíveis na BandSheet oficial (NUNCA invente músicos extras nem instrumentos que não existam na foto).',
    )
    if (primary.bandSheetSummary) {
      lines.push(`Análise visual oficial da banda (BandSheet): ${primary.bandSheetSummary}`)
    }
  } else {
    lines.push('Formação cadastrada: artista solo (sem integrantes fixos de banda cadastrados; só inclua músicos extras se o usuário pedir).')
  }
  return lines
}

function readMusicPlanSafe(projectId: string, trackId: string | null, deps: LiveDirectorRuntimeDeps): FlowMusicPlan | null {
  if (!trackId) return null
  if (deps.readMusicPlan) return deps.readMusicPlan(projectId, trackId)
  const livePlan = readLiveMusicPlan(projectId, trackId, deps)
  if (livePlan) return livePlan
  try {
    return getFlowMusicSnapshot(projectId, trackId).plan
  } catch {
    return null
  }
}

function redactForPrompt(value: string): string {
  return value
    .replace(/\p{Cc}/gu, ' ')
    .replace(/(?:https?:\/\/|file:\/\/|[a-zA-Z]:[\\/]|\\\\|\/(?:home|Users|workspace)\/)[^\s"'<>]+/g, '[referência omitida]')
    .replace(/(?:Bearer\s+|(?:sk|atk|eyJ)[-_])[A-Za-z0-9._-]{12,}/gi, '[segredo omitido]')
    .trim()
}

function normalizeNameToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function listOtherArtistNames(
  activeChannelId: string | null,
  extraActiveChannelIds: Array<string | null | undefined> = [],
): string[] {
  const activeIds = Array.from(
    new Set([activeChannelId, ...extraActiveChannelIds].filter((id): id is string => Boolean(id?.trim()))),
  )
  if (activeIds.length === 0) return []
  try {
    const db = getDb()
    const activeIdSet = new Set(activeIds)
    const activeTokens: string[] = []
    for (const id of activeIds) {
      const activeChannel = db
        .prepare('SELECT name FROM channels WHERE id = ?')
        .get(id) as { name?: string } | undefined
      const activeProfile = db
        .prepare('SELECT stage_name FROM artist_profiles WHERE channel_id = ? ORDER BY updated_at DESC LIMIT 1')
        .get(id) as { stage_name?: string } | undefined
      for (const candidate of [activeChannel?.name, activeProfile?.stage_name]) {
        const tok = normalizeNameToken(candidate || '')
        if (tok) activeTokens.push(tok)
      }
    }

    const rows = db.prepare('SELECT id, name FROM channels').all() as Array<{ id: string; name: string }>
    const profileRows = db
      .prepare('SELECT channel_id, stage_name FROM artist_profiles')
      .all() as Array<{ channel_id: string; stage_name: string }>
    const names = new Set<string>()
    for (const r of rows) {
      if (activeIdSet.has(r.id)) continue
      const n = normalizeNameToken(r.name || '')
      if (n.length >= 4 && !activeTokens.some((active) => active.includes(n))) names.add(n)
    }
    for (const r of profileRows) {
      if (activeIdSet.has(r.channel_id)) continue
      const n = normalizeNameToken(r.stage_name || '')
      if (n.length >= 4 && !activeTokens.some((active) => active.includes(n))) names.add(n)
    }
    return [...names]
  } catch {
    return []
  }
}

function isAntiErrorMemory(category: string, title: string, text: string): boolean {
  const cat = normalizeNameToken(category)
  if (/anti.?erro|erro evitado|continuidade|palco|proibid/.test(cat)) return true
  const body = normalizeNameToken(`${title} ${text}`)
  return /\b(nunca|jamais|proibid|evite|evitar|fora do palco|de costas|costas pro palco|costas para o palco|plateia de costas|publico de costas|back to stage|backs to the stage|nao mostrar|nao invent|sem violao|sem guitarra|sem pedestal|de longe|muito longe|muito distante|plano distante|plano geral repetid|menos planos abertos|evitar plano aberto)\b/.test(body)
}

interface ShowNeuralMemoriesResult {
  enabled: boolean
  accountId: string | null
  count: number
  candidateCount: number
  antiErrorBlock: string
  preferencesBlock: string
  block: string
  /** Só as regras que a pessoa escreveu ou salvou como erro a evitar, com as palavras dela. */
  fixedRules: string[]
  negativeVisionExamples: LiveDirectorVisionInput[]
}

function formatNeuralPromptSection(neural: ShowNeuralMemoriesResult): string[] {
  if (!neural.enabled || neural.count === 0) return []
  const out: string[] = []
  if (neural.antiErrorBlock) {
    out.push(
      '',
      '=== REGRAS INVIOLÁVEIS E ERROS PROIBIDOS (ATLAS NEURAL — PRIORIDADE MÁXIMA) ===',
      'OBRIGATÓRIO: As regras abaixo vêm de decisões e correções reais do diretor humano. Respeite 100% delas e JAMAIS repita estes erros:',
      neural.antiErrorBlock,
    )
  }
  if (neural.preferencesBlock) {
    out.push(
      '',
      '=== PREFERÊNCIAS DO DIRETOR E ESTILO DO ARTISTA (ATLAS NEURAL) ===',
      neural.preferencesBlock,
    )
  }
  return out
}

/** Regras salvas pela pessoa. Vêm antes das dicas de estilo, que são dezenas e ocupavam todo o limite de leitura. */
const FIXED_RULE_SQL = "(category LIKE 'Erro %' OR category = 'Direção no Atlas Preview')"
const isFixedRule = (category: string): boolean => /^erro /i.test(category) || category === 'Direção no Atlas Preview'

/** Lê memórias confirmadas (e conta candidatas) do Atlas Neural com prioridade para regras anti-erro. */
export async function readNeuralMemoriesForShow(
  projectId: string,
  channelId: string | null,
  deps: LiveDirectorRuntimeDeps,
  secondaryChannelId: string | null = null,
): Promise<ShowNeuralMemoriesResult> {
  try {
    const owner = deps.resolveOwner ? await deps.resolveOwner() : await resolveNeuralOwner()
    if (!owner) {
      return { enabled: false, accountId: null, count: 0, candidateCount: 0, antiErrorBlock: '', preferencesBlock: '', block: '', fixedRules: [], negativeVisionExamples: [] }
    }
    if (!isNeuralEnabled(owner)) {
      return { enabled: false, accountId: owner, count: 0, candidateCount: 0, antiErrorBlock: '', preferencesBlock: '', block: '', fixedRules: [], negativeVisionExamples: [] }
    }
    const db = getDb()
    const cleanSecondaryId = normalizeSecondaryChannelId(channelId, secondaryChannelId)
    const otherArtists = listOtherArtistNames(channelId, [cleanSecondaryId])
    const filters: Array<{ sql: string; args: unknown[]; tag: string }> = [
      { sql: "scope = 'project' AND project_id = ?", args: [projectId], tag: 'projeto' },
      ...(channelId ? [{ sql: "scope = 'artist' AND channel_id = ? AND project_id IS NULL", args: [channelId], tag: 'cantor' }] : []),
      ...(cleanSecondaryId
        ? [{ sql: "scope = 'artist' AND channel_id = ? AND project_id IS NULL", args: [cleanSecondaryId], tag: 'cantor 2' }]
        : []),
      { sql: "scope = 'user' AND channel_id IS NULL AND project_id IS NULL", args: [], tag: 'pessoal' },
    ]
    const antiErrorLines: string[] = []
    const preferenceLines: string[] = []
    const fixedRules: string[] = []
    const negativeVisionExamples: LiveDirectorVisionInput[] = []
    const seenNegPaths = new Set<string>()
    let candidateCount = 0
    let chars = 0
    for (const filter of filters) {
      const rows = db
        .prepare(
          `SELECT id, status FROM ai_studio_memory_items
           WHERE owner_user_id = ? AND status IN ('confirmed', 'candidate') AND deleted_at IS NULL AND ${filter.sql}
           ORDER BY ${FIXED_RULE_SQL} DESC, updated_at DESC, id LIMIT 40`,
        )
        .all(owner, ...filter.args) as Array<{ id: string; status: string }>
      for (const row of rows) {
        const item = aiStudioRepository.getMemoryItem(String(row.id), owner, true)
        if (!item || item.ownerUserId !== owner) continue
        const card = neuralMemoryCard(item)
        if (!card.text) continue
        // Evita vazar memórias pessoais que falam especificamente de OUTRO cantor cadastrado.
        if (filter.tag === 'pessoal' && otherArtists.length > 0) {
          const hay = normalizeNameToken(`${card.title} ${card.text}`)
          if (otherArtists.some((other) => hay.includes(other))) continue
        }
        if (item.status === 'candidate') {
          candidateCount++
          continue
        }
        if (item.status !== 'confirmed') continue
        if (antiErrorLines.length + preferenceLines.length >= 28) continue
        const line = `- [${filter.tag} · ${redactForPrompt(card.category)}] ${redactForPrompt(card.title)}: ${redactForPrompt(card.text).slice(0, 280)}`
        if (chars + line.length + 1 > 5600) continue
        if (isAntiErrorMemory(card.category, card.title, card.text)) {
          antiErrorLines.push(line)
        } else {
          preferenceLines.push(line)
        }
        if (isFixedRule(card.category)) fixedRules.push(redactForPrompt(card.text).slice(0, 280))
        // Anexa até 2 imagens marcadas como erro proibido (exemplo negativo visual) para a IA enxergar o que NÃO repetir.
        const val = item.memoryValue && typeof item.memoryValue === 'object' ? (item.memoryValue as Record<string, unknown>) : null
        const rejPath = typeof val?.rejectedImagePath === 'string' && val.rejectedImagePath.trim() ? val.rejectedImagePath.trim() : null
        if (rejPath && negativeVisionExamples.length < 2 && !seenNegPaths.has(rejPath.toLowerCase()) && fs.existsSync(rejPath)) {
          seenNegPaths.add(rejPath.toLowerCase())
          negativeVisionExamples.push({
            label: `EXEMPLO NEGATIVO PROIBIDO (NÃO REPETIR ESTE ERRO) — ${redactForPrompt(card.title)}: ${redactForPrompt(card.text).slice(0, 140)}`,
            filePath: rejPath,
          })
        }
        chars += line.length + 1
      }
    }
    const antiErrorBlock = antiErrorLines.join('\n')
    const preferencesBlock = preferenceLines.join('\n')
    const block = [antiErrorBlock, preferencesBlock].filter(Boolean).join('\n')
    return {
      enabled: true,
      accountId: owner,
      count: antiErrorLines.length + preferenceLines.length,
      candidateCount,
      antiErrorBlock,
      preferencesBlock,
      block,
      fixedRules,
      negativeVisionExamples,
    }
  } catch {
    return { enabled: false, accountId: null, count: 0, candidateCount: 0, antiErrorBlock: '', preferencesBlock: '', block: '', fixedRules: [], negativeVisionExamples: [] }
  }
}

/**
 * Registra automaticamente um aprendizado local (0 tokens) como memória CANDIDATA no Atlas Neural.
 * Nunca auto-confirma sem clique humano e nunca recria uma memória previamente rejeitada ou excluída.
 */
async function captureLiveDirectorLearningCandidate(
  input: {
    projectId: string
    channelId: string | null
    scope: 'artist' | 'project'
    category: string
    title: string
    text: string
    sourceRefId: string
  },
  deps: LiveDirectorRuntimeDeps,
): Promise<void> {
  try {
    const owner = deps.resolveOwner ? await deps.resolveOwner() : await resolveNeuralOwner()
    if (!owner || !isNeuralEnabled(owner)) return
    const scope = input.scope === 'artist' && !input.channelId ? 'project' : input.scope
    const title = input.title.trim().slice(0, 120)
    const text = input.text.trim().slice(0, 600)
    if (!title || text.length < 12) return

    const db = getDb()
    const existing = db
      .prepare(
        `SELECT id FROM ai_studio_memory_items
         WHERE owner_user_id = ? AND scope = ?
           AND (LOWER(memory_key) = LOWER(?) OR source_ref_id = ?)
           AND (project_id IS ? OR ? IS NULL)
           AND (channel_id IS ? OR ? IS NULL)
         LIMIT 1`,
      )
      .get(
        owner,
        scope,
        title,
        input.sourceRefId,
        scope === 'project' ? input.projectId : null,
        scope === 'project' ? input.projectId : null,
        input.channelId,
        input.channelId,
      )
    if (existing) return

    aiStudioRepository.recordMemoryItem({
      ownerUserId: owner,
      scope,
      channelId: input.channelId,
      projectId: scope === 'project' ? input.projectId : null,
      category: input.category.trim().slice(0, 80),
      memoryKey: title,
      memoryValue: {
        rule: text,
        neuralOrigin: 'manual_correction',
        liveDirectorAutoCandidate: true,
      },
      sourceKind: 'manual_edit',
      sourceRefId: input.sourceRefId,
      status: 'candidate',
    })
  } catch {
    /* captura automática é best-effort e nunca bloqueia o fluxo do show */
  }
}

function assertNeuralTargetOwnedOrUnclaimed(owner: string, projectId: string, channelId: string | null): void {
  const db = getDb()
  const otherProjRun = db
    .prepare(
      `SELECT 1 FROM ai_studio_runs WHERE project_id = ? AND owner_user_id IS NOT NULL AND owner_user_id <> ? LIMIT 1`,
    )
    .get(projectId, owner)
  if (otherProjRun) throw new Error('Este projeto está vinculado a outra conta no Atlas Neural.')
  if (channelId) {
    const otherArtistRun = db
      .prepare(
        `SELECT 1 FROM ai_studio_runs WHERE channel_id = ? AND owner_user_id IS NOT NULL AND owner_user_id <> ? LIMIT 1`,
      )
      .get(channelId, owner)
    if (otherArtistRun) throw new Error('Este cantor está vinculado a outra conta no Atlas Neural.')
  }
}

export async function getLiveDirectorNeuralPanel(
  projectId: string,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorNeuralPanelSnapshot> {
  const project = projectRepository.get(projectId)
  if (!project) throw new Error('Projeto musical não encontrado.')
  const owner = deps.resolveOwner ? await deps.resolveOwner() : await resolveNeuralOwner()
  if (!owner) {
    return { enabled: false, accountId: null, confirmedCount: 0, candidateCount: 0, rules: [] }
  }
  if (!isNeuralEnabled(owner)) {
    return { enabled: false, accountId: owner, confirmedCount: 0, candidateCount: 0, rules: [] }
  }

  const persistedPlan = readPersistedPlan(projectId, deps)
  const channelId = project.channelId ?? null
  const secondaryChannelId = normalizeSecondaryChannelId(channelId, persistedPlan?.secondaryChannelId)
  const db = getDb()
  const otherArtists = listOtherArtistNames(channelId, [secondaryChannelId])
  const filters: Array<{ sql: string; args: unknown[]; scope: 'project' | 'artist' | 'user' }> = [
    { sql: "scope = 'project' AND project_id = ?", args: [projectId], scope: 'project' },
    ...(channelId ? [{ sql: "scope = 'artist' AND channel_id = ? AND project_id IS NULL", args: [channelId], scope: 'artist' as const }] : []),
    ...(secondaryChannelId
      ? [{ sql: "scope = 'artist' AND channel_id = ? AND project_id IS NULL", args: [secondaryChannelId], scope: 'artist' as const }]
      : []),
    { sql: "scope = 'user' AND channel_id IS NULL AND project_id IS NULL", args: [], scope: 'user' },
  ]

  const rules: LiveDirectorNeuralRuleCard[] = []
  const seen = new Set<string>()
  for (const filter of filters) {
    const rows = db
      .prepare(
        `SELECT id FROM ai_studio_memory_items
         WHERE owner_user_id = ? AND status IN ('confirmed', 'candidate') AND deleted_at IS NULL AND ${filter.sql}
         ORDER BY updated_at DESC, id LIMIT 25`,
      )
      .all(owner, ...filter.args) as Array<{ id: string }>
    for (const row of rows) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      const item = aiStudioRepository.getMemoryItem(String(row.id), owner, true)
      if (!item || item.ownerUserId !== owner) continue
      if (item.status !== 'confirmed' && item.status !== 'candidate') continue
      const card = neuralMemoryCard(item)
      if (!card.text) continue
      if (filter.scope === 'user' && otherArtists.length > 0) {
        const hay = normalizeNameToken(`${card.title} ${card.text}`)
        if (otherArtists.some((other) => hay.includes(other))) continue
      }
      const rawRejectedPath =
        typeof item.memoryValue?.rejectedImagePath === 'string' ? item.memoryValue.rejectedImagePath.trim() : null
      const rejectedImagePath = rawRejectedPath && fs.existsSync(rawRejectedPath) ? rawRejectedPath : null
      const rejectedSceneNumber =
        typeof item.memoryValue?.rejectedSceneNumber === 'number' && Number.isFinite(item.memoryValue.rejectedSceneNumber)
          ? item.memoryValue.rejectedSceneNumber
          : null
      rules.push({
        id: card.id,
        scope: filter.scope,
        status: item.status,
        category: card.category,
        title: card.title,
        text: card.text,
        revision: card.revision,
        updatedAt: card.updatedAt,
        isAntiError: isAntiErrorMemory(card.category, card.title, card.text) || Boolean(rejectedImagePath),
        ...(rejectedImagePath ? { rejectedImagePath } : {}),
        ...(rejectedSceneNumber ? { rejectedSceneNumber } : {}),
      })
    }
  }

  const scopeRank = { project: 0, artist: 1, user: 2 } as const
  rules.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'candidate' ? -1 : 1
    if (a.isAntiError !== b.isAntiError) return a.isAntiError ? -1 : 1
    if (scopeRank[a.scope] !== scopeRank[b.scope]) return scopeRank[a.scope] - scopeRank[b.scope]
    return b.updatedAt.localeCompare(a.updatedAt)
  })

  // Lista miniaturas reais geradas no Estúdio Flow deste show para o usuário marcar qualquer imagem e ensinar o Neural.
  const galleryImages: LiveDirectorGalleryImageOption[] = []
  try {
    const batches = flowVideoRepository.listBatches(projectId).filter((b) => b.mode === 'image_only')
    const seenAssets = new Set<string>()
    for (const batch of batches) {
      for (const scene of batch.scenes) {
        for (const asset of scene.assets) {
          if (asset.kind !== 'generated_image' || !asset.filePath || seenAssets.has(asset.id)) continue
          if (!fs.existsSync(asset.filePath)) continue
          seenAssets.add(asset.id)
          const st =
            asset.approvalStatus === 'approved' || asset.approvalStatus === 'rejected'
              ? asset.approvalStatus
              : 'pending'
          galleryImages.push({
            sceneNumber: scene.sceneNumber,
            assetId: asset.id,
            version: asset.version,
            filePath: asset.filePath,
            approvalStatus: st,
            promptSnippet: scene.imagePrompt.slice(0, 140),
          })
        }
      }
    }
    const statusRank = { rejected: 0, pending: 1, approved: 2 } as const
    galleryImages.sort(
      (a, b) =>
        statusRank[a.approvalStatus] - statusRank[b.approvalStatus] ||
        a.sceneNumber - b.sceneNumber ||
        b.version - a.version,
    )
  } catch {
    /* galeria opcional */
  }

  return {
    enabled: true,
    accountId: owner,
    confirmedCount: rules.filter((r) => r.status === 'confirmed').length,
    candidateCount: rules.filter((r) => r.status === 'candidate').length,
    rules,
    galleryImages: galleryImages.slice(0, 60),
  }
}

export async function saveLiveDirectorNeuralRule(
  input: LiveDirectorSaveNeuralRuleInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorNeuralPanelSnapshot> {
  const project = projectRepository.get(input.projectId)
  if (!project) throw new Error('Projeto musical não encontrado.')
  const owner = deps.resolveOwner ? await deps.resolveOwner() : await resolveNeuralOwner()
  if (!owner || !isNeuralEnabled(owner)) {
    throw new Error('Ative o Atlas Neural antes de salvar regras de memória.')
  }
  const channelId = project.channelId ?? null
  if (input.scope === 'artist' && !channelId) {
    throw new Error('Vincule um cantor a este show antes de salvar uma regra no escopo do cantor.')
  }
  assertNeuralTargetOwnedOrUnclaimed(owner, project.id, input.scope === 'user' ? null : channelId)

  const title = input.title.trim().slice(0, 120)
  const category = input.category.trim().slice(0, 80)
  const text = input.text.trim().slice(0, 900)
  if (!title || !category || text.length < 3) {
    throw new Error('Informe título, categoria e conteúdo válidos para a regra Neural.')
  }

  const safeRejectedPath =
    input.rejectedImagePath?.trim() && fs.existsSync(input.rejectedImagePath.trim())
      ? path.resolve(input.rejectedImagePath.trim())
      : null
  const safeRejectedScene =
    typeof input.rejectedSceneNumber === 'number' && Number.isFinite(input.rejectedSceneNumber)
      ? Math.round(input.rejectedSceneNumber)
      : null

  const created = aiStudioRepository.recordMemoryItem({
    ownerUserId: owner,
    scope: input.scope,
    channelId: input.scope === 'user' ? null : channelId,
    projectId: input.scope === 'project' ? project.id : null,
    category,
    memoryKey: title,
    memoryValue: {
      rule: text,
      neuralOrigin: 'manual_library',
      ...(safeRejectedPath ? { rejectedImagePath: safeRejectedPath } : {}),
      ...(safeRejectedScene ? { rejectedSceneNumber: safeRejectedScene } : {}),
    },
    sourceKind: 'explicit_feedback',
    status: 'candidate',
  })

  if (input.confirmImmediately !== false) {
    aiStudioRepository.reviewMemoryItem({
      ownerUserId: owner,
      memoryId: created.id,
      decision: 'confirmed',
      origin: 'live_director_neural_panel',
      humanAuthorization: 'Regra criada e confirmada explicitamente pelo diretor no Live Director',
      ...(input.scope === 'project' ? { projectId: project.id } : {}),
      ...(input.scope !== 'user' && channelId ? { channelId } : {}),
    })
  }

  if (safeRejectedPath || isAntiErrorMemory(category, title, text)) {
    try {
      recordCinematographyDecisionFeedback(owner, {
        expectedAccountId: owner,
        projectId: project.id,
        channelId,
        decision: 'rejected',
        tier: input.scope === 'artist' ? 'artist_identity' : input.scope === 'project' ? 'project_rule' : 'user_preference',
        note: `${title}: ${text.slice(0, 200)}`,
      })
    } catch {
      /* telemetria/feedback é best-effort */
    }
  }

  return getLiveDirectorNeuralPanel(project.id, deps)
}

export async function reviewLiveDirectorNeuralRule(
  input: LiveDirectorReviewNeuralRuleInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorNeuralPanelSnapshot> {
  const project = projectRepository.get(input.projectId)
  if (!project) throw new Error('Projeto musical não encontrado.')
  const owner = deps.resolveOwner ? await deps.resolveOwner() : await resolveNeuralOwner()
  if (!owner || !isNeuralEnabled(owner)) {
    throw new Error('Ative o Atlas Neural antes de revisar memórias.')
  }

  const item = aiStudioRepository.getMemoryItem(input.memoryId, owner, true)
  if (!item || item.ownerUserId !== owner || item.deletedAt) {
    throw new Error('Memória não encontrada ou indisponível. Atualize o painel.')
  }
  const card = neuralMemoryCard(item)
  if (card.revision !== input.expectedRevision) {
    throw new Error('Esta memória foi alterada recentemente. Atualize o painel e tente novamente.')
  }
  if (input.decision === 'dismissed' && item.status !== 'candidate') {
    throw new Error('Somente memórias candidatas podem ser descartadas; use excluir para regras confirmadas.')
  }

  aiStudioRepository.reviewMemoryItem({
    ownerUserId: owner,
    memoryId: item.id,
    decision: input.decision,
    origin: 'live_director_neural_panel',
    humanAuthorization: 'Revisão explícita pelo diretor no Live Director',
    ...(item.projectId ? { projectId: item.projectId } : {}),
    ...(item.channelId ? { channelId: item.channelId } : {}),
  })

  return getLiveDirectorNeuralPanel(project.id, deps)
}

/** Lê resumos compactos e motivos criativos já usados nos últimos shows para evitar repetição entre clipes. */
function readArtistAntiRepetitionHistory(
  currentProjectId: string,
  channelId: string | null,
  deps: LiveDirectorRuntimeDeps,
): {
  count: number
  summary: string
  usedIdeaIds: string[]
  workspaceRecentSignatureIds: string[]
} {
  try {
    const dir = storeDir(deps)
    if (!fs.existsSync(dir)) {
      return { count: 0, summary: '', usedIdeaIds: [], workspaceRecentSignatureIds: [] }
    }
    const artistEntries: Array<{ updatedAt: string; line: string; corpus: string[] }> = []
    const otherEntries: Array<{ updatedAt: string; corpus: string[] }> = []
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as Partial<LiveDirectorProjectPlan>
        if (parsed.schemaVersion !== 1 || parsed.projectId === currentProjectId) continue
        if (!parsed.concept && !parsed.direction) continue
        const layerB = parsed.direction?.layerB ?? []
        const layerA = parsed.direction?.layerA ?? []
        const corpus = [
          ...layerB.flatMap((item) => [item.title, item.actionDescription, item.imagePrompt, item.videoPrompt]),
          ...layerA.map((item) => item.performerAction),
        ].filter(Boolean)
        if (channelId && parsed.channelId === channelId) {
          const highlights = layerB
            .slice(0, 8)
            .map((item) => item.title)
            .filter(Boolean)
            .join(', ')
          const line = `- "${parsed.projectName ?? parsed.projectId}": local=${parsed.concept?.venue ?? 'n/d'}; luz=${parsed.concept?.lightingPalette ?? 'n/d'}${highlights ? `; cenas B-roll usadas=${highlights}` : ''}`
          artistEntries.push({ updatedAt: parsed.updatedAt ?? '', line, corpus })
        } else if (corpus.length > 0) {
          otherEntries.push({ updatedAt: parsed.updatedAt ?? '', corpus })
        }
      } catch {
        /* ignora arquivo corrompido */
      }
    }
    const recentArtist = artistEntries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8)
    const recentOthers = otherEntries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4)
    const usedIdeaIds = detectUsedCreativeMotifs(recentArtist.flatMap((e) => e.corpus))
    const workspaceRecentSignatureIds = detectUsedCreativeMotifs(recentOthers.flatMap((e) => e.corpus))
    return {
      count: recentArtist.length,
      summary: recentArtist
        .slice(0, 5)
        .map((e) => e.line)
        .join('\n'),
      usedIdeaIds,
      workspaceRecentSignatureIds,
    }
  } catch {
    return { count: 0, summary: '', usedIdeaIds: [], workspaceRecentSignatureIds: [] }
  }
}

function extractJsonObject(raw: string | Record<string, unknown>): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  const text = String(raw ?? '').trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1]?.trim()
  const candidates = [fenced, text].filter((v): v is string => Boolean(v))
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      const start = candidate.indexOf('{')
      const end = candidate.lastIndexOf('}')
      if (start >= 0 && end > start) {
        try {
          const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
        } catch {
          /* tenta próximo */
        }
      }
    }
  }
  throw new Error('A IA não retornou JSON estruturado válido para o Live Director.')
}

interface LiveDirectorVisionInput {
  label: string
  filePath: string
}

const VISION_SUPPORTED_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

async function prepareLiveDirectorVisionImages(
  inputs: LiveDirectorVisionInput[],
  deps: LiveDirectorRuntimeDeps,
): Promise<Array<{ label: string; visionPath: string }>> {
  const seen = new Set<string>()
  const valid: LiveDirectorVisionInput[] = []
  for (const item of inputs) {
    const raw = String(item.filePath ?? '').trim()
    if (!raw) continue
    const resolved = path.resolve(raw)
    const key = resolved.toLowerCase()
    if (seen.has(key)) continue
    if (!VISION_SUPPORTED_EXTS.has(path.extname(resolved).toLowerCase())) continue
    if (!fs.existsSync(resolved)) continue
    seen.add(key)
    valid.push({ label: item.label, filePath: resolved })
    if (valid.length >= 8) break
  }
  if (valid.length === 0) return []

  try {
    const cacheDir = path.join(storeDir(deps), '_vision_cache')
    const prepared = await prepareVisionImageBatch(
      valid.map((v) => v.filePath),
      { cacheDir, maxLongEdgePx: 1440, qscale: 4 },
    )
    return valid.map((item, idx) => ({
      label: item.label,
      visionPath: prepared[idx]?.visionPath ?? item.filePath,
    }))
  } catch {
    return valid.map((item) => ({ label: item.label, visionPath: item.filePath }))
  }
}

function buildVisionGroundingDirective(
  images: Array<{ label: string; visionPath: string }>,
  mode: 'attached' | 'read_tool',
): string {
  if (images.length === 0) return ''
  const header =
    mode === 'attached'
      ? '=== IMAGENS REAIS ANEXADAS PARA INSPEÇÃO VISUAL (VERDADE VISUAL ABSOLUTA — NÃO INVENTE NADA!) ==='
      : '=== IMAGENS REAIS AUTORIZADAS PARA INSPEÇÃO VISUAL (USE A FERRAMENTA Read PARA VER TODAS ANTES DE RESPONDER — NÃO INVENTE NADA!) ==='
  return [
    '',
    header,
    'OBRIGATÓRIO: Observe cada imagem real abaixo ANTES de redigir qualquer prompt. Tudo o que está visível nas fotos reais (rosto, cabelo, barba, tatuagens, quantidade e aparência exata de cada músico da banda, instrumentos reais, roupas reais, arquitetura do palco, posições esquerda/centro/direita e iluminação real) é a FONTE DE VERDADE ABSOLUTA. JAMAIS invente músicos extras, instrumentos ausentes, cores diferentes, cenários fora da foto ou objetos que não existam nas imagens e fichas.',
    ...images.map((img, idx) =>
      mode === 'attached'
        ? `Imagem ${idx + 1}: ${img.label} (${path.basename(img.visionPath)})`
        : `${idx + 1}. ${img.label} → ${img.visionPath}`,
    ),
  ].join('\n')
}

async function callDirectorAi(
  provider: NeuralChatProvider,
  prompt: string,
  schemaFile: string,
  schema: object,
  deps: LiveDirectorRuntimeDeps,
  visionInputs: LiveDirectorVisionInput[] = [],
): Promise<Record<string, unknown>> {
  const status = listNeuralChatProviders(deps).find((item) => item.id === provider)
  if (!status?.ready) {
    throw new Error(`${status?.label ?? provider} não está conectado. Conecte em Configurações ou escolha outro provedor.`)
  }
  const visionImages = await prepareLiveDirectorVisionImages(visionInputs, deps)
  const visionPaths = visionImages.map((v) => v.visionPath)
  const visionDirs = Array.from(new Set(visionPaths.map((p) => path.dirname(p))))

  if (isFreeAtlasAiProvider(provider)) {
    const promptWithVision =
      visionImages.length > 0 ? `${prompt}\n${buildVisionGroundingDirective(visionImages, 'attached')}` : prompt
    const res = await runReleaseAi(deps, {
      name: schemaFile.replace(/\.json$/i, ''),
      schema,
      prompt: promptWithVision,
      images: visionPaths,
      provider,
      taskId: 'atlas.live_director',
    })
    return res.data
  }

  if (provider === 'codex') {
    const promptWithVision =
      visionImages.length > 0 ? `${prompt}\n${buildVisionGroundingDirective(visionImages, 'attached')}` : prompt
    const codexStrictSchema = normalizeJsonSchemaForCodexStrict(schema)
    const raw = await deps.codexService!.runChatPrompt(
      promptWithVision,
      undefined,
      visionDirs.length > 0 ? visionDirs : undefined,
      {
        sandboxMode: 'read-only',
        ignoreUserConfig: true,
        stripOpenAiApiKey: true,
        ...(visionPaths.length > 0 ? { imagePaths: visionPaths } : {}),
        outputSchema: codexStrictSchema,
      },
    )
    return extractJsonObject(raw)
  }
  if (provider === 'claude') {
    const promptWithVision =
      visionImages.length > 0 ? `${prompt}\n${buildVisionGroundingDirective(visionImages, 'read_tool')}` : prompt
    const res = await deps.claudeService!.runAuthorizedPrompt({
      prompt: promptWithVision,
      explicitUserAuthorization: true,
      jsonSchema: schema,
      ...(visionDirs.length > 0 ? { addDirs: visionDirs, allowedTools: ['Read'] } : {}),
      disallowedTools: ['Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'],
      timeoutMs: AI_TIMEOUT_MS,
    })
    return extractJsonObject(res.structuredOutput ?? res.text)
  }
  const promptWithVision =
    visionImages.length > 0 ? `${prompt}\n${buildVisionGroundingDirective(visionImages, 'read_tool')}` : prompt
  return deps.antigravityService!.runAiStudioStructuredStep({
    schemaFile,
    schema,
    prompt: promptWithVision,
    ...(visionDirs.length > 0 ? { allowedImageDirs: visionDirs } : {}),
    invalidMessage: 'O Antigravity não devolveu um plano estruturado válido para o Live Director.',
    timeoutMs: AI_TIMEOUT_MS,
    enforceTimeout: true,
  })
}

function summarizeMusicForPrompt(
  plan: FlowMusicPlan,
  projectMeta?: { description?: string | null; songLyrics?: string | null } | null,
  duetOpts?: {
    isDuet: boolean
    primarySingerName?: string
    secondarySingerName?: string
    cutVocalAssignments?: Record<number, LiveDirectorVocalistSlot>
  } | null,
): string {
  const vocalCuts = plan.cuts.filter((c) => c.requiresLipSync).length
  const instrumentalCuts = plan.cuts.length - vocalCuts
  const pName = duetOpts?.primarySingerName || 'Cantor 1'
  const sName = duetOpts?.secondarySingerName || 'Cantor 2'
  const formatVocalistTag = (sceneNumber: number, requiresLipSync: boolean): string => {
    if (!duetOpts?.isDuet) return requiresLipSync ? 'LIPSYNC' : 'INSTRUMENTAL'
    if (!requiresLipSync) return 'INSTRUMENTAL'
    const assigned = duetOpts.cutVocalAssignments?.[sceneNumber]
    if (assigned === 'primary') return `LIPSYNC · CANTOR 1 (${pName})`
    if (assigned === 'secondary') return `LIPSYNC · CANTOR 2 (${sName})`
    if (assigned === 'both') return `LIPSYNC · DUETO (${pName} + ${sName} JUNTOS)`
    return `LIPSYNC · DUETO (definir entre ${pName}, ${sName} ou ambos pela letra)`
  }
  const lines = plan.cuts.map(
    (c) =>
      `#${c.sceneNumber} [${c.editStartSec.toFixed(2)}s–${c.editEndSec.toFixed(2)}s | ${c.editDurationSec.toFixed(1)}s] ${c.section || c.label} | ${c.intervalClass} | ${formatVocalistTag(c.sceneNumber, c.requiresLipSync)}${c.editorialLyricExcerpt ? ` | "${c.editorialLyricExcerpt.slice(0, 240)}"` : ''}`,
  )
  const fullLyrics = String(projectMeta?.songLyrics ?? '').trim().slice(0, 4000)
  const desc = String(projectMeta?.description ?? '').trim().slice(0, 600)
  return [
    `Faixa: ${plan.trackName} · Duração: ${plan.durationSec.toFixed(2)}s · BPM: ${plan.bpm ?? 'n/d'} · Idioma: ${plan.language}`,
    ...(desc ? [`Descrição do projeto: ${desc}`] : []),
    `Cortes totais: ${plan.cuts.length} (${vocalCuts} vocais LipSync, ${instrumentalCuts} instrumentais/transição)`,
    ...(plan.qcWarning ? [`Aviso de análise: ${plan.qcWarning}`] : []),
    ...(fullLyrics ? ['', '=== LETRA OFICIAL COMPLETA DA MÚSICA (USE PARA CLIMA, EMOÇÃO E ARCO REAL DO SHOW) ===', fullLyrics, ''] : []),
    'Mapa temporal exato dos cortes:',
    ...lines,
  ].join('\n')
}

function normalizeRole(raw: unknown): LiveDirectorReferenceRole {
  const s = String(raw ?? '').trim().toLowerCase() as LiveDirectorReferenceRole
  return VALID_ROLES.has(s) ? s : 'other'
}

function normalizeBrollKind(raw: unknown, fallbackText = ''): LiveDirectorBrollKind {
  const s = String(raw ?? '').trim().toLowerCase() as LiveDirectorBrollKind
  if (VALID_BROLL_KINDS.has(s)) return s
  const combined = `${s} ${fallbackText}`.toLowerCase()
  if (/\b(guitar|solo|riff|fretboard|viol[aã]o|picking)\b/.test(combined)) return 'guitar_solo'
  if (/\b(band|musician|drummer|bassist|keyboard|baterista|baixista|banda|integrante|players?)\b/.test(combined)) {
    return 'band_interaction'
  }
  if (/\b(instrument|strings|cymbal|drumkit|snare|amp|pedal|cordas|instrumento)\b/.test(combined)) {
    return 'instrument_close'
  }
  if (/\b(fan|heart|kiss|cora[cç][aã]o|beijo|spectator|f[aã])\b/.test(combined)) return 'fan_reaction'
  if (/\b(stage|wide|aerial|venue|aisle|runway|platform|palco|plano aberto|passarela)\b/.test(combined)) {
    return 'stage_wide'
  }
  if (/\b(light|strobe|beam|pulse|backlight|luz|ilumina[cç][aã]o)\b/.test(combined)) return 'lighting_beat'
  return 'audience_singing'
}

function normalizeEngine(raw: unknown): LiveDirectorBrollEngine {
  return String(raw ?? '').trim() === 'comfy_music_broll' ? 'comfy_music_broll' : 'atlas_flow'
}

function findCloseBandCamera(rig: LiveDirectorCameraStation[]): LiveDirectorCameraStation | null {
  return (
    rig.find((c) => !isLiveDirectorDistantWideCamera(c) && /\bcam\s*6\b/i.test(c.id)) ??
    rig.find(
      (c) =>
        !isLiveDirectorDistantWideCamera(c) &&
        /\b(?:banda\s+de\s+perto|lateral|instrument|musician|guitarr|bater)\b/i.test(`${c.name} ${c.lensAndFraming}`),
    ) ??
    null
  )
}

function normalizeMicRig(raw: unknown): LiveDirectorMicRig | undefined {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'stand_fixed' || s === 'stand' || s === 'pedestal') return 'stand_fixed'
  if (s === 'handheld_wireless' || s === 'handheld' || s === 'wireless') return 'handheld_wireless'
  return undefined
}

function normalizeSingerInstrument(raw: unknown): LiveDirectorSingerInstrument | undefined {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'none' || s === 'vocals_only' || s === 'mic_only') return 'none'
  if (s === 'acoustic_guitar' || s === 'violao') return 'acoustic_guitar'
  if (s === 'electric_guitar' || s === 'guitarra') return 'electric_guitar'
  return undefined
}

function resolveContinuityContext(
  plan: Pick<LiveDirectorProjectPlan, 'concept' | 'references'> & { secondaryChannelId?: string | null },
  cast: LiveDirectorArtistCast | null,
  secondaryCast: LiveDirectorArtistCast | null = null,
): LiveDirectorContinuityContext {
  const stagePrompt = plan.references.find((r) => r.role === 'stage')?.prompt ?? ''
  const rig = resolveLiveDirectorPerformanceRig(plan.concept, stagePrompt)
  const hasBand = Boolean(
    cast?.formationType === 'band' ||
      cast?.bandSheetPath ||
      (cast?.bandMembers.length ?? 0) > 0 ||
      plan.references.some((r) => r.role === 'band'),
  )
  const isDuet = Boolean(secondaryCast || plan.secondaryChannelId || plan.references.some((r) => r.role === 'co_singer'))
  return {
    ...rig,
    hasBand,
    ...(isDuet ? { isDuet: true } : {}),
    ...(cast?.stageName ? { primarySingerName: cast.stageName } : {}),
    ...(secondaryCast?.stageName ? { secondarySingerName: secondaryCast.stageName } : {}),
  }
}

export type LiveDirectorCrowdGeometry = 'not_crowd' | 'reverse_angle_faces' | 'stage_in_background_rear'

export interface LiveDirectorBrollContinuityContext {
  kind?: LiveDirectorBrollKind | null
  actionDescription?: string
  venue?: string
  lightingPalette?: string
}

/**
 * Classifica a geometria óptica de cenas de plateia para eliminar fisicamente "plateia de costas pro palco":
 * - `reverse_angle_faces`: mostra rostos/reações da plateia -> câmera está NO palco olhando para fora
 *   (palco/banda atrás da câmera, 100% fora do quadro; NUNCA anexar "Palco com Todos" atrás dos rostos).
 * - `stage_in_background_rear`: mostra o palco ao fundo por trás do público -> 100% da plateia vista
 *   apenas por trás (nuca, ombros, silhuetas e mãos viradas para o palco).
 */
export function classifyLiveDirectorCrowdGeometry(input: {
  kind?: LiveDirectorBrollKind | null
  imagePrompt?: string
  actionDescription?: string
}): LiveDirectorCrowdGeometry {
  const kind = input.kind ?? null
  if (
    kind === 'guitar_solo' ||
    kind === 'instrument_close' ||
    kind === 'band_interaction' ||
    kind === 'stage_wide' ||
    kind === 'lighting_beat'
  ) {
    return 'not_crowd'
  }
  const strippedPrompt = (input.imagePrompt ?? '')
    .replace(/^MULTICAM STATION \[[^\]]+\]:[^\n]*\n\n/i, '')
    .replace(/^LIVE CONCERT CONTINUITY LOCK(?:\s*\([^)]*\))?:[\s\S]*?\n\n/i, '')
    .replace(/^Atlas\s+(?:physical|conditional)\s+stage\s+continuity:[\s\S]*?\n\n/i, '')
    .trim()
  const text = `${strippedPrompt} ${input.actionDescription ?? ''}`
  const isCrowd =
    kind === 'audience_singing' ||
    kind === 'fan_reaction' ||
    /\b(?:audience|crowd|fans?|spectators?|concertgoers?|plateia|p[úu]blico|f[ãa]s?)\b/i.test(text)
  if (!isCrowd) return 'not_crowd'

  const explicitlyExcludesStage =
    /\b(?:stage\s+(?:behind\s+the\s+camera|outside\s+the\s+frame|off[- ]?camera|not\s+visible)|reverse\s+angle\s+from\s+(?:the\s+)?stage|palco\s+(?:atr[áa]s\s+da\s+c[âa]mera|fora\s+do\s+quadro))\b/i.test(
      text,
    )
  if (explicitlyExcludesStage) return 'reverse_angle_faces'

  // Somente quando a câmera está explicitamente ATRÁS / POR CIMA da plateia olhando PARA o palco.
  // "looking at the stage" / "facing the stage" sozinho descreve para onde o fã olha (contra-plano), NUNCA palco atrás dele.
  const explicitlyBehindCrowdLookingAtStage =
    /\b(?:over[- ]the[- ]shoulder\s+(?:of\s+)?(?:the\s+)?(?:audience|crowd|fans?)|behind\s+the\s+(?:crowd|audience|fans?)|from\s+behind\s+(?:the\s+)?(?:crowd|audience|fans?)|over\s+the\s+(?:crowd|audience)|backs?\s+of\s+(?:their\s+)?heads?|rear\s+silhouettes?|stage\s+(?:in\s+the\s+background|ahead|visible\s+ahead|with\s+(?:singer|band|musicians))|singer\s+and\s+band\s+(?:performing\s+)?ahead|proscenium|por\s+tr[áa]s\s+da\s+plateia|atr[áa]s\s+da\s+plateia|plateia\s+de\s+costas\s+(?:com\s+m[ãa]os|olhando\s+para\s+o\s+palco)|palco\s+(?:ao\s+fundo|[àa]\s+frente\s+com\s+(?:cantor|banda)))\b/i.test(
      text,
    )

  const asksForFrontFaces =
    /\b(?:close[- ]?up\s+of\s+(?:a\s+|an\s+|the\s+|two\s+|three\s+)?(?:smiling|emotional|cheering|clapping|singing|young|older|man|woman|fan|fans|friends|couple|person|face|eyes)|smiling|smile|laughing|tears?|crying|eyes|faces|face\s+(?:illuminated|glowing|lit|in\s+profile|expression)|(?:their|his|her|fan(?:'s)?|emotional|joyful|lit)\s+face|portrait|profile|expression|expressions|wearing\s+glasses|front[- ]facing|clapping\s+and\s+smiling|rosto|rostos|sorrindo|sorriso|express[ãa]o|olhos|perfil|l[áa]grima)\b/i.test(
      text,
    )

  if (explicitlyBehindCrowdLookingAtStage && !asksForFrontFaces) {
    return 'stage_in_background_rear'
  }
  return 'reverse_angle_faces'
}

function sanitizeReverseAngleCrowdBody(body: string): string {
  return body
    .replace(
      /\bwith\s+(?:the\s+)?(?:lit\s+|blue\s+|warm\s+|bright\s+|glowing\s+|distant\s+|concert\s+)?(?:stage(?:\s+and\s+band)?|band\s+(?:playing\s+)?on\s+stage)\s+(?:visible\s+)?(?:in\s+the\s+background|behind\s+(?:them|him|her|the\s+(?:crowd|audience|fans?)))\b/gi,
      'with concert stage light illuminating their faces from the front and deeper rows of fans in soft bokeh behind them',
    )
    .replace(
      /(?:,\s*|\b)(?:the\s+)?(?:lit\s+|blue\s+|warm\s+|bright\s+|glowing\s+|distant\s+|concert\s+)?(?:stage(?:\s+and\s+band)?|band\s+(?:playing\s+)?on\s+stage)\s+(?:visible\s+)?(?:in\s+the\s+background|behind\s+(?:them|him|her|the\s+(?:crowd|audience|fans?)))\b/gi,
      ', illuminated from the front by concert stage light with deeper rows of fans in soft bokeh behind them',
    )
    .trim()
}

/**
 * Cabeçalho de continuidade exclusivo do Live Director:
 * trava palco mestre ("Palco com Todos"), presença real da banda (sem "not its cast"),
 * geometria óptica da plateia (NUNCA plateia de costas pro palco),
 * tipo físico de microfone (pedestal fixo vs sem fio na mão) e instrumento do cantor.
 */
export function applyLiveDirectorContinuityLock(
  prompt: string,
  continuity: LiveDirectorContinuityContext,
  mode: 'stage_required' | 'broll',
  camera?: LiveDirectorCameraStation | null,
  brollContext?: LiveDirectorBrollContinuityContext | null,
): string {
  const clean = prompt
    .replace(/^MULTICAM STATION \[[^\]]+\]:[^\n]*\n\n/i, '')
    .replace(/^LIVE CONCERT CONTINUITY LOCK(?:\s*\([^)]*\))?:[\s\S]*?\n\n/i, '')
    .replace(/^Atlas\s+(?:physical|conditional)\s+stage\s+continuity:[\s\S]*?\n\n/i, '')
    .trim()
  if (!clean) return ''

  if (mode === 'broll') {
    const crowdGeometry = classifyLiveDirectorCrowdGeometry({
      kind: brollContext?.kind,
      imagePrompt: clean,
      actionDescription: brollContext?.actionDescription,
    })
    if (crowdGeometry === 'reverse_angle_faces') {
      const compactVenue = (brollContext?.venue ?? '')
        .split(/(?<=[.!?;])\s+/)
        .map((s) => s.trim())
        .filter(
          (s) =>
            s &&
            !/\b(?:palco\s+de\s+ch[ãa]o|cinco\s+lugares|bateria|tapete|amplificador|microfone|pedestal|m[úu]sicos|banda|truss)\b/i.test(
              s,
            ),
        )
        .join(' ')
        .trim()
        .slice(0, 140)
        .trim()
      const compactLight = (brollContext?.lightingPalette ?? '').trim().slice(0, 140).trim()
      const venueNote = [
        compactVenue ? `Venue: ${compactVenue}` : '',
        compactLight ? `stage spill: ${compactLight}` : '',
      ]
        .filter(Boolean)
        .join('; ')
      const reverseHeader =
        `LIVE CONCERT CONTINUITY LOCK (AUDIENCE REVERSE-ANGLE — STAGE BEHIND CAMERA): Camera at stage front looking OUT into the audience. Stage, trusses, singer, and band are strictly BEHIND the camera and OUTSIDE the frame — NEVER draw any stage or band behind the crowd. Every fan faces the SAME direction toward the camera/stage (zero backs to stage). Front/side stage light spill on faces${venueNote ? ` (${venueNote})` : ''}; behind fans show only deeper forward-facing crowd rows, dark venue backdrop, and soft bokeh.`
      return `${reverseHeader}\n\n${sanitizeReverseAngleCrowdBody(clean)}`
    }
    if (crowdGeometry === 'stage_in_background_rear') {
      const rearHeader =
        'LIVE CONCERT CONTINUITY LOCK (AUDIENCE FACING STAGE — ZERO BACKS TO STAGE): Match the exact venue, lighting palette, and stage architecture from the attached Master Stage reference ("Palco com Todos"). Camera is positioned BEHIND the crowd looking TOWARD the stage. EVERY single audience member in foreground, midground, and background MUST face strictly TOWARD the stage — seen ONLY from behind (backs of heads, shoulders, rear silhouettes, raised hands or phones aimed toward the stage). NEVER show any audience member facing the camera or standing with their back turned to the stage. Any visible performer or band member remains physically ON the approved stage deck in their established position and show outfit.'
      return `${rearHeader}\n\n${clean}`
    }
    const brollHeader =
      'LIVE CONCERT CONTINUITY LOCK: Match the exact venue, lighting palette, and stage architecture from the attached Master Stage reference ("Palco com Todos"). Any visible performer or band member remains physically ON the approved stage deck in their established position and show outfit (never unmanned instruments or off-stage performers). If any audience members appear while the stage is visible in frame, 100% of them MUST face strictly TOWARD the stage (seen from behind — NEVER facing away or standing with their backs turned to the stage). Do not add performers into audience-only shots.'
    return `${brollHeader}\n\n${clean}`
  }

  const isDuet = Boolean(continuity.isDuet)
  const isLipSyncVocal = Boolean(continuity.requiresLipSync)
  const isDuetTwoShot = isDuet && continuity.activeVocalist === 'both'
  const pName = continuity.primarySingerName || 'the primary lead singer'
  const sName = continuity.secondarySingerName || 'the featured co-singer'

  const lipSyncFaceLock = isLipSyncVocal
    ? buildLiveDirectorLipSyncFaceLock({ isDuetTwoShot })
    : ''

  const parts: string[] = [
    isLipSyncVocal
      ? isDuet
        ? continuity.hasBand
          ? `LIVE CONCERT CONTINUITY LOCK (DUET SHOW): ${lipSyncFaceLock} Match ONLY venue backdrop color, lighting palette, and locked side-of-frame marks (${pName} on viewer-left front mark, ${sName} on viewer-right front mark — NEVER swap sides or blend their faces/outfits/tattoos) from the attached Master Stage ("Palco com Todos") and approved CharacterSheets — DO NOT copy the wide full-stage framing of "Palco com Todos" or zoom out to fit all musicians. Any band member visible in soft bokeh behind the shoulders is actively playing ON the stage deck — NEVER leave unmanned drums or an empty stage.`
          : `LIVE CONCERT CONTINUITY LOCK (DUET SHOW): ${lipSyncFaceLock} Match ONLY venue backdrop color, lighting palette, and locked side-of-frame marks (${pName} on viewer-left front mark, ${sName} on viewer-right front mark — NEVER swap sides or blend their faces/outfits/tattoos) from the attached Master Stage ("Palco com Todos") and approved CharacterSheets — DO NOT copy its wide full-stage framing. Keep performers physically ON the approved stage deck — never off-stage.`
        : continuity.hasBand
          ? `LIVE CONCERT CONTINUITY LOCK: ${lipSyncFaceLock} The singer and every band member ALWAYS face forward toward the audience in front of the stage — NEVER place audience, crowd, spectators, bleachers or stadium seating behind the singer or band, and NEVER depict them with their backs to the audience; behind their backs show ONLY the rear stage backdrop, band equipment and stage lighting. Match ONLY venue backdrop color, lighting palette, and stage continuity from the attached Master Stage ("Palco com Todos") and Singer/Band Look CharacterSheets — DO NOT copy the wide full-stage framing of "Palco com Todos" or zoom out to fit every band member. Any musician visible in soft bokeh behind the singer is actively playing ON the stage deck at their established side (outer band wings stay cropped off-frame) — NEVER leave unmanned drums, empty amps, or an empty stage behind the singer.`
          : `LIVE CONCERT CONTINUITY LOCK: ${lipSyncFaceLock} Match ONLY venue backdrop color, lighting palette, and singer identity from the attached Master Stage ("Palco com Todos") and Singer Look CharacterSheet — DO NOT copy its wide full-stage framing. Keep the singer physically ON the approved stage deck — never off-stage.`
      : isDuet
        ? continuity.hasBand
          ? `LIVE CONCERT CONTINUITY LOCK (DUET SHOW): Anchor exact stage architecture, deck height, lighting, BOTH singers’ locked side-by-side marks (${pName} on viewer-left front mark, ${sName} on viewer-right front mark — NEVER swap sides or blend their faces/outfits/tattoos), and EVERY official band member’s fixed stage position strictly to the attached Master Stage ("Palco com Todos") and approved CharacterSheets. Every visible band member is actively playing ON the stage deck — NEVER leave unmanned drums or an empty stage.`
          : `LIVE CONCERT CONTINUITY LOCK (DUET SHOW): Anchor exact stage architecture, deck height, lighting, and BOTH singers’ locked side-by-side marks (${pName} on viewer-left front mark, ${sName} on viewer-right front mark — NEVER swap sides or blend their faces/outfits/tattoos) strictly to the attached Master Stage ("Palco com Todos") and approved CharacterSheets. Keep performers physically ON the approved stage deck — never off-stage.`
        : continuity.hasBand
          ? 'LIVE CONCERT CONTINUITY LOCK: The singer and every band member ALWAYS face forward toward the audience in front of the stage — NEVER place audience, crowd, spectators, bleachers or stadium seating behind the singer or band, and NEVER depict them with their backs to the audience; behind them show ONLY the rear stage backdrop, equipment and concert lighting. Anchor exact stage architecture, deck height, lighting, and EVERY band member’s fixed stage position strictly to the attached Master Stage ("Palco com Todos") and Band Look CharacterSheet. Every visible band member is actively playing ON the stage deck at their established mark — NEVER leave unmanned drums, empty amps, or an empty stage behind the singer. Never relocate any performer off the approved stage.'
          : 'LIVE CONCERT CONTINUITY LOCK: Anchor exact stage architecture, deck height, lighting, and singer placement strictly to the attached Master Stage ("Palco com Todos") and Singer Look CharacterSheet. Keep the singer physically ON the approved stage deck — never off-stage.',
  ]

  if (isDuet && continuity.activeVocalist) {
    if (continuity.activeVocalist === 'primary') {
      parts.push(
        `DUET VOCAL FOCUS (SINGER 1 SOLO): Frame ONLY ${pName} (matching Singer 1 Look CharacterSheet strictly) in a tight chest-up/shoulders-up portrait actively singing into their custom microphone on their viewer-left stage mark (${sName} stays completely outside the crop; do NOT confuse identities).`,
      )
    } else if (continuity.activeVocalist === 'secondary') {
      parts.push(
        `DUET VOCAL FOCUS (SINGER 2 SOLO): Frame ONLY ${sName} (matching Singer 2 Look CharacterSheet strictly) in a tight chest-up/shoulders-up portrait actively singing into their custom microphone on their viewer-right stage mark (${pName} stays completely outside the crop; do NOT confuse identities).`,
      )
    } else if (continuity.activeVocalist === 'both') {
      parts.push(
        `DUET VOCAL FOCUS (TWO-SHOT TOGETHER): Frame BOTH ${pName} (viewer-left) and ${sName} (viewer-right) tightly from upper chest/sternum up (never waist, knees, or full body), each matching their own exact approved CharacterSheet (distinct faces, hairstyles, outfits, and tattoos — NEVER merge or swap), both faces large and sharp while singing into their matching custom microphones with live duet chemistry.`,
      )
    }
  }

  if (continuity.micRig === 'stand_fixed') {
    parts.push(
      isDuet
        ? 'MIC STAND LOCK: Each singer uses their own matching custom stage microphone mounted on a fixed mic stand at their locked stage mark across every cut — ONLY the camera angle and lens change (NEVER switch to handheld mics or swap singer positions).'
        : 'MIC STAND LOCK: The exact custom microphone stays mounted on the same fixed mic stand at the singer’s locked stage mark across every cut — ONLY the camera angle and lens change (NEVER relocate the singer to another spot or switch to a handheld mic).',
    )
  } else {
    parts.push(
      isDuet
        ? 'WIRELESS MIC LOCK: Each singer holds ONLY their matching custom wireless handheld microphone in hand (NO mic stands anywhere on stage, NO cables). Natural motivated stage interaction stays strictly ON the approved stage deck.'
        : 'WIRELESS MIC LOCK: The singer holds ONLY the exact custom wireless handheld microphone in hand (NO mic stand anywhere on stage, NO cables). Natural motivated stage movement stays strictly ON the approved stage/runway matching this cut’s position.',
    )
  }

  if (continuity.singerInstrument === 'none') {
    parts.push(
      'NO INSTRUMENT ON SINGER: Vocals only — the singer holds ONLY the custom microphone, NEVER an acoustic guitar, electric guitar, or instrument strap.',
    )
  } else if (continuity.singerInstrument === 'acoustic_guitar') {
    parts.push(
      'SINGER INSTRUMENT LOCK: The singer continuously wears and plays the exact same acoustic guitar on the same strap in every performance cut (never disappearing between cuts).',
    )
  } else {
    parts.push(
      'SINGER INSTRUMENT LOCK: The singer continuously wears and plays the exact same electric guitar on the same strap in every performance cut (never disappearing between cuts).',
    )
  }

  const framingContext = `${camera?.name ?? ''} ${camera?.lensAndFraming ?? ''} ${clean.slice(0, 260)}`.toLowerCase()
  const isWideFullStage =
    !isLipSyncVocal &&
    (isLiveDirectorDistantWideCamera(camera) ||
      /\bwide\b|\bfull[- ]?stage\b|\bestablishing\b|\bgeral\b|\belevated\b|\bproscenium\b|\b24mm\b|\b28mm\b/.test(
        framingContext,
      )) &&
    !/\bclose[- ]?up\b|\bwaist[- ]?up\b|\bchest[- ]?up\b|\bhead[- ]?and[- ]?shoulders\b|\bband\s+close\b/.test(
      framingContext,
    )

  parts.push(
    isWideFullStage
      ? 'STAGE DECK & PERSPECTIVE LOCK (WIDE): Whenever the raised front stage edge/apron is visible, frame the singer FULL-BODY from head to boots standing firmly ON TOP OF the stage deck well behind the front edge (same floor elevation as the band) — NEVER cut the singer off at the waist or hips overlapping the stage front lip.'
      : isLipSyncVocal
        ? 'STAGE DECK & PERSPECTIVE LOCK (MEDIUM/CLOSE): Crop tightly at upper chest/collarbones so the waist, hips, knees, stage floor, overhead ceiling lighting rig, and raised front stage lip/apron stay completely BELOW and OUTSIDE the frame — NEVER show the horizontal front edge/drop-off of the stage (and NEVER place the singer down off-stage in front of the stage!).'
        : 'STAGE DECK & PERSPECTIVE LOCK (MEDIUM/CLOSE): The singer stands firmly ON TOP OF the raised stage deck at the exact same floor height as the band behind him. Crop tightly on the stage so the raised front stage lip/apron and auditorium floor stay BELOW and OUTSIDE the bottom frame edge — NEVER show the horizontal front edge/drop-off of the stage passing behind the singer’s waist, hips, or thighs (NEVER place the singer down off-stage in front of the stage!).',
  )

  const camLine = camera
    ? continuity.micRig === 'stand_fixed'
      ? `MULTICAM STATION [${camera.id} — ${camera.name}]: Fixed concert camera (${camera.lensAndFraming}). Exact angle & background: ${camera.angleAndBackground}. Only the camera switches — keep the exact same stage, locked singer mark, outfit, fixed mic stand, and band positions.\n\n`
      : `MULTICAM STATION [${camera.id} — ${camera.name}]: Concert camera (${camera.lensAndFraming}). Exact angle & background: ${camera.angleAndBackground}. Keep the exact same stage, venue, band positions, outfit, and wireless handheld mic while following the singer’s continuous on-stage position for this cut.\n\n`
    : ''

  return `${camLine}${parts.join(' ')}\n\n${clean}`
}

function defaultRefsForLayerA(
  references: LiveDirectorReference[],
  requiresLipSync: boolean,
  vocalist?: LiveDirectorVocalistSlot,
): string[] {
  const stage = references.find((r) => r.role === 'stage')?.id
  const venue = stage ? undefined : references.find((r) => r.role === 'venue')?.id
  const singer = references.find((r) => r.role === 'singer')?.id
  const coSinger = references.find((r) => r.role === 'co_singer')?.id
  const band = references.find((r) => r.role === 'band')?.id
  const mic = references.find((r) => r.role === 'microphone')?.id
  const master = stage ?? venue
  const effectiveVocalist = vocalist ?? (requiresLipSync ? 'primary' : 'instrumental')
  const ids =
    effectiveVocalist === 'secondary'
      ? [master, coSinger ?? singer, band, mic]
      : effectiveVocalist === 'both'
        ? [singer, coSinger, mic, master, band]
        : effectiveVocalist === 'primary'
          ? [master, singer, band, mic]
          : [master, band, singer, coSinger, mic]
  return ids.filter((id): id is string => Boolean(id)).slice(0, 4)
}

function defaultRefsForLayerB(references: LiveDirectorReference[], kind: LiveDirectorBrollKind): string[] {
  const stage = references.find((r) => r.role === 'stage')?.id
  const venue = stage ? undefined : references.find((r) => r.role === 'venue')?.id
  const band = references.find((r) => r.role === 'band')?.id
  const singer = references.find((r) => r.role === 'singer')?.id
  const coSinger = references.find((r) => r.role === 'co_singer')?.id
  const inst = references.find((r) => r.role === 'instrument')?.id
  const aud = references.find((r) => r.role === 'audience')?.id
  const master = stage ?? venue
  const picked =
    kind === 'guitar_solo' || kind === 'instrument_close'
      ? [master, band, inst, singer]
      : kind === 'band_interaction'
        ? [master, band, singer, coSinger]
        : kind === 'audience_singing' || kind === 'fan_reaction'
          ? [aud]
          : [master, singer, coSinger, band]
  return picked.filter((id): id is string => Boolean(id)).slice(0, 4)
}

export async function getLiveDirectorWorkspace(
  projectId: string,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  const base = readPersistedPlan(projectId, deps) ?? defaultPlanForProject(projectId)
  const project = projectRepository.get(projectId)
  if (!project) throw new Error('Projeto musical não encontrado.')
  const tracks = musicRepository.list({ projectId })
  const activeTrack = tracks.find((t) => t.id === base.trackId) ?? tracks[0] ?? null
  const musicPlan = readMusicPlanSafe(projectId, activeTrack?.id ?? null, deps)
  const durationSec = musicPlan?.durationSec ?? activeTrack?.duration ?? base.durationSec
  const instrumentalAudio = await resolveInstrumentalState(
    base.instrumentalAudio,
    activeTrack?.originalPath ?? null,
    durationSec,
    deps,
    activeTrack?.id ?? base.trackId,
  )
  const demucsAvailable = deps.checkDemucsAvailable
    ? await deps.checkDemucsAvailable()
    : Boolean((await diagnoseMusicEnvironment(null).catch(() => null))?.demucsAvailable)

  const resolvedChannelId = project.channelId ?? base.channelId
  const resolvedSecondaryChannelId = normalizeSecondaryChannelId(resolvedChannelId, base.secondaryChannelId)

  const plan: LiveDirectorProjectPlan = {
    ...base,
    projectName: project.name,
    channelId: resolvedChannelId,
    secondaryChannelId: resolvedSecondaryChannelId,
    trackId: activeTrack?.id ?? base.trackId,
    trackName: activeTrack?.name ?? base.trackName,
    durationSec,
    bpm: musicPlan?.bpm ?? base.bpm,
    musicPlanId: musicPlan?.id ?? base.musicPlanId,
    musicFingerprint: musicPlan?.sourceFingerprint ?? base.musicFingerprint,
    instrumentalAudio,
  }

  const neural = await readNeuralMemoriesForShow(project.id, plan.channelId, deps, resolvedSecondaryChannelId)
  const history = readArtistAntiRepetitionHistory(project.id, plan.channelId, deps)
  const artistCast = readArtistCastForChannel(plan.channelId)
  const secondaryArtistCast = readArtistCastForChannel(resolvedSecondaryChannelId)
  if (!deps.sendToFlowBatch) {
    ensureLiveDirectorFlowBatchTargets(project.id, project.name)
    const canonical = findCanonicalLiveDirectorImageBatch(project.id, [
      plan.flowLinks.framesBatchId,
      plan.flowLinks.referencesBatchId,
      plan.flowLinks.videosBatchId,
    ])
    if (canonical) {
      const consolidated = consolidateLiveDirectorVideoBatchesIntoCanonical(project.id, canonical, plan, deps)
      plan.flowLinks.referencesBatchId = canonical.id
      if (plan.direction) plan.flowLinks.framesBatchId = canonical.id
      if (consolidated.hasVideosInCanonical || plan.flowLinks.videosBatchId === canonical.id) {
        plan.flowLinks.videosBatchId = canonical.id
      }
      if (consolidated.updatedMaps) {
        plan.flowLinks.batchMaps = consolidated.updatedMaps
      }
    }
  }
  if (!deps.getUserDataDir) {
    resolveExistingLiveDirectorProjectFolder(project.id)
  }

  return {
    plan,
    musicPlan,
    artistCast,
    secondaryArtistCast,
    providers: listNeuralChatProviders(deps),
    neuralContextAvailable: neural.enabled,
    neuralConfirmedCount: neural.count,
    neuralCandidateCount: neural.candidateCount,
    artistHistoryCount: history.count,
    demucsAvailable,
    activeTasks: listLiveDirectorActiveTasks(project.id),
  }
}

/**
 * Importa a música master no Live Director e vincula automaticamente a PRÓPRIA pasta de origem do arquivo
 * como pasta do show (para baixar imagens/vídeos no mesmo lugar sem nunca criar pasta duplicada).
 */
export async function importLiveDirectorTrack(
  input: LiveDirectorImportTrackInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorImportTrackResult> {
  const project = projectRepository.get(input.projectId)
  if (!project) throw new Error('Projeto musical não encontrado.')
  const resolved = path.resolve(input.filePath)
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error('Arquivo de áudio não encontrado no disco.')
  }
  const sourceFolder = path.dirname(resolved)
  const genericUserRoots = new Set(
    [os.homedir(), path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Documents')]
      .map((p) => path.resolve(p).toLowerCase()),
  )
  const canAutoLinkFolder =
    !project.projectFolderPath?.trim() &&
    fs.existsSync(sourceFolder) &&
    fs.statSync(sourceFolder).isDirectory() &&
    !genericUserRoots.has(path.resolve(sourceFolder).toLowerCase()) &&
    !projectRepository.getByFolderPath(path.resolve(sourceFolder), { excludeId: project.id, musicOnly: true })
  if (canAutoLinkFolder) {
    projectRepository.update(project.id, { projectFolderPath: path.resolve(sourceFolder) })
  }
  const track = await musicRepository.importFromFile(resolved, project.id, project.channelId ?? null)
  const ws = await getLiveDirectorWorkspace(project.id, deps)
  const freshMusicPlan = readMusicPlanSafe(project.id, track.id, deps)
  const freshInstrumental = await resolveInstrumentalState(
    ws.plan.instrumentalAudio,
    track.originalPath,
    track.duration,
    deps,
    track.id,
  )
  const updated = writePersistedPlan(
    {
      ...ws.plan,
      trackId: track.id,
      trackName: track.name,
      durationSec: freshMusicPlan?.durationSec ?? track.duration,
      bpm: freshMusicPlan?.bpm ?? null,
      musicPlanId: freshMusicPlan?.id ?? null,
      musicFingerprint: freshMusicPlan?.sourceFingerprint ?? null,
      instrumentalAudio: freshInstrumental,
    },
    deps,
  )
  if (input.autoSeparateInstrumental && ws.demucsAvailable && updated.instrumentalAudio.status !== 'ready') {
    void prepareLiveDirectorInstrumental({ projectId: project.id, trackId: track.id }, deps).catch(() => undefined)
  }
  return {
    trackId: track.id,
    trackName: track.name,
    folderPath: projectRepository.get(project.id)?.projectFolderPath ?? sourceFolder,
    workspace: {
      ...ws,
      plan: updated,
      musicPlan: freshMusicPlan,
      activeTasks: listLiveDirectorActiveTasks(project.id),
    },
  }
}

/** Análise musical própria do Live Director com teto por corte de 4s até 25s (ideal para LipSync LTX-2.3). */
export async function analyzeLiveDirectorMusic(
  input: LiveDirectorAnalyzeMusicInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  return runLiveDirectorTrackedTask({
    projectId: input.projectId,
    kind: 'analyze',
    busyKey: 'analyze',
    label: `Analisando áudio original e cortes (até ${Math.round(input.maxCutSec)}s)…`,
    run: () => analyzeLiveDirectorMusicImpl(input, deps),
    summarize: (res) =>
      res.musicPlan
        ? `Análise concluída (teto ${res.musicPlan.maxCutSec}s): ${res.musicPlan.cuts.length} cortes naturais (${res.musicPlan.bpm ? `${res.musicPlan.bpm} BPM` : 'BPM estimado'}).`
        : 'Análise musical concluída.',
  })
}

async function analyzeLiveDirectorMusicImpl(
  input: LiveDirectorAnalyzeMusicInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  const maxCutSec = Math.round(input.maxCutSec)
  if (!Number.isInteger(maxCutSec) || maxCutSec < 4 || maxCutSec > 25) {
    throw new Error('Escolha um teto por corte entre 4s e 25s.')
  }
  if (!['pt', 'en', 'es', 'de', 'fr', 'auto'].includes(input.language)) {
    throw new Error('Idioma de análise inválido.')
  }
  const src = sourceFingerprintOf(input.projectId, input.trackId)
  if (!src) throw new Error('Selecione uma música válida com arquivo acessível neste projeto.')

  const cached = readLiveMusicPlan(input.projectId, input.trackId, deps)
  if (cached && cached.language === input.language && cached.maxCutSec === maxCutSec) {
    const ws = await getLiveDirectorWorkspace(input.projectId, deps)
    const updated = writePersistedPlan(
      {
        ...ws.plan,
        trackId: input.trackId,
        trackName: cached.trackName,
        durationSec: cached.durationSec,
        bpm: cached.bpm,
        musicPlanId: cached.id,
        musicFingerprint: cached.sourceFingerprint,
      },
      deps,
    )
    if (input.autoSeparateInstrumental && ws.demucsAvailable && updated.instrumentalAudio.status !== 'ready') {
      void prepareLiveDirectorInstrumental({ projectId: input.projectId, trackId: input.trackId }, deps).catch(
        () => undefined,
      )
    }
    return { ...ws, plan: updated, musicPlan: cached, activeTasks: listLiveDirectorActiveTasks(input.projectId) }
  }

  const probed = await probeDurationSafe(src.originalPath, deps)
  if (!probed || probed <= 0) throw new Error('Não foi possível medir a duração do áudio original.')
  const inspection = inspectTrackMasterFirst({
    originalPath: src.originalPath,
    previewPath: src.previewPath,
    dbDurationSec: 0,
  })
  const duration = inspection.isMeasuredMasterPcm ? inspection.masterDurationSec : probed
  const workDir = path.join(storeDir(deps), 'music-work', createHash('sha256').update(src.fingerprint).digest('hex').slice(0, 16))
  fs.mkdirSync(workDir, { recursive: true })

  const analysis = await runRobustMusicTranscriptionAndAlignment({
    projectId: input.projectId,
    trackId: input.trackId,
    audioPath: src.originalPath,
    masterDurationSec: duration,
    officialLyrics: src.lyrics,
    language: input.language,
    captionsDir: path.join(workDir, 'captions'),
    workspaceRootDir: workDir,
  })

  const acoustic = analysis.acousticSnapshot
  const measured =
    !inspection.isMeasuredMasterPcm && acoustic && Math.abs(acoustic.durationSec - duration) < 0.25
      ? {
          duration,
          sampleRate: acoustic.sampleRate,
          energy: acoustic.rmsEnvelope,
          frameDuration: acoustic.frameDurationSec,
          silence: acoustic.silences.map((s) => ({ start: s.startSec, end: s.endSec })),
          onsets: acoustic.onsets.map((o) => o.timeSec),
        }
      : { ...inspection.analysis, duration }

  const minCutSec = Math.min(5, Math.max(3, Math.floor(maxCutSec / 3)))
  const targetCutSec = Math.max(minCutSec + 1, Math.round(maxCutSec * 0.78))
  const result = planNaturalMusicCuts({
    analysis: measured,
    masterDurationSec: duration,
    captions: analysis.alignment.captions.length ? analysis.alignment.captions : analysis.cues,
    alignedLines: analysis.alignment.lines,
    acousticVocalRegions: analysis.acousticVocalRegions,
    samples: inspection.isMeasuredMasterPcm ? inspection.samples : null,
    minCutSec,
    targetCutSec,
    maxCutSec,
    cutDurationMode: 'custom',
    generationMarginSec: 0,
  })
  if (!result.cuts.length || result.coverageGapSec > 0.005) {
    throw new Error('A análise não produziu cortes com cobertura integral.')
  }

  const flowPlan: FlowMusicPlan = {
    id: randomUUID(),
    projectId: input.projectId,
    trackId: input.trackId,
    trackName: src.trackName,
    durationSec: duration,
    cuts: result.cuts,
    bpm: analysis.estimatedBpm,
    language: input.language,
    maxCutSec,
    sourceFingerprint: src.fingerprint,
    createdAt: new Date().toISOString(),
    modelUsed: analysis.modelUsed,
    detail: analysis.detail,
    ...(inspection.isMeasuredMasterPcm ? { sampleRate: inspection.masterSampleRateHz } : {}),
    qcWarning: isMusicQcBlocking(analysis.qualityReport)
      ? 'O alinhamento da letra não passou na verificação de qualidade. Confira o áudio e todos os trechos antes de gerar cenas.'
      : null,
  }

  const targetFile = musicPlanPath(input.projectId, input.trackId, deps)
  fs.mkdirSync(path.dirname(targetFile), { recursive: true })
  const tmp = `${targetFile}.${randomUUID().slice(0, 6)}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(flowPlan, null, 2), 'utf8')
  fs.renameSync(tmp, targetFile)

  const ws = await getLiveDirectorWorkspace(input.projectId, deps)
  const plan = classifiedMusicPlan(flowPlan, input.trackId)
  const autoVocalAssignments =
    ws.secondaryArtistCast && src.lyrics.trim()
      ? inferLiveDirectorCutVocalists({
          lyrics: src.lyrics,
          cuts: plan.cuts,
          primarySingerName: ws.artistCast?.stageName,
          secondarySingerName: ws.secondaryArtistCast.stageName,
          existingAssignments: ws.plan.cutVocalAssignments,
        }).assignments
      : ws.plan.cutVocalAssignments
  const updated = writePersistedPlan(
    {
      ...ws.plan,
      trackId: input.trackId,
      trackName: flowPlan.trackName,
      durationSec: flowPlan.durationSec,
      bpm: flowPlan.bpm,
      musicPlanId: flowPlan.id,
      musicFingerprint: flowPlan.sourceFingerprint,
      ...(autoVocalAssignments ? { cutVocalAssignments: autoVocalAssignments } : {}),
    },
    deps,
  )
  if (input.autoSeparateInstrumental && ws.demucsAvailable && updated.instrumentalAudio.status !== 'ready') {
    void prepareLiveDirectorInstrumental({ projectId: input.projectId, trackId: input.trackId }, deps).catch(
      () => undefined,
    )
  }
  return { ...ws, plan: updated, musicPlan: plan, activeTasks: listLiveDirectorActiveTasks(input.projectId) }
}

export function saveLiveDirectorPlan(
  projectId: string,
  planInput: LiveDirectorProjectPlan,
  deps: LiveDirectorRuntimeDeps = {},
): LiveDirectorProjectPlan {
  if (planInput.projectId !== projectId) throw new Error('Projeto divergente ao salvar plano do Live Director.')
  const project = projectRepository.get(projectId)
  if (!project) throw new Error('Projeto musical não encontrado.')
  const refIds = new Set(planInput.references.map((r) => r.id))
  const resolvedChannelId = planInput.channelId ?? project.channelId ?? null
  const resolvedSecondaryChannelId = normalizeSecondaryChannelId(resolvedChannelId, planInput.secondaryChannelId)
  const cast = readArtistCastForChannel(resolvedChannelId)
  const secondaryCast = readArtistCastForChannel(resolvedSecondaryChannelId)
  const continuity = resolveContinuityContext(
    { ...planInput, secondaryChannelId: resolvedSecondaryChannelId },
    cast,
    secondaryCast,
  )
  const direction = planInput.direction
    ? {
        ...planInput.direction,
        validation: validateLiveDirectionPlan(
          planInput.durationSec || 1,
          planInput.direction.layerA,
          planInput.direction.layerB,
          refIds,
          continuity,
          planInput.direction.cameraRig,
        ),
      }
    : null
  const prevPlan = readPersistedPlan(projectId, deps)
  const saved = writePersistedPlan(
    {
      ...planInput,
      schemaVersion: 1,
      channelId: resolvedChannelId,
      secondaryChannelId: resolvedSecondaryChannelId,
      lipSyncCoverageMode: 'full_100',
      direction,
    },
    deps,
  )
  // Aprendizado automático local (0 tokens): quando o diretor aprova um conceito/rig físico, propõe candidata para o cantor.
  const conceptNow = saved.concept
  const rigChanged =
    Boolean(conceptNow?.approved) &&
    (prevPlan?.concept?.id !== conceptNow?.id ||
      prevPlan?.concept?.micRig !== conceptNow?.micRig ||
      prevPlan?.concept?.singerInstrument !== conceptNow?.singerInstrument)
  if (rigChanged && conceptNow && saved.channelId) {
    const artistLabel = cast?.stageName || 'este cantor'
    const micLabel = LIVE_DIRECTOR_MIC_RIG_LABELS[continuity.micRig]
    const instLabel = LIVE_DIRECTOR_SINGER_INSTRUMENT_LABELS[continuity.singerInstrument]
    void captureLiveDirectorLearningCandidate(
      {
        projectId,
        channelId: saved.channelId,
        scope: 'artist',
        category: 'Continuidade de palco',
        title: `Padrão de palco de ${artistLabel}: ${micLabel}`,
        text: `Para ${artistLabel}, manter por padrão "${micLabel}" e "${instLabel}" em shows ao vivo (estética de referência: ${conceptNow.lightingPalette || conceptNow.atmosphere}).`,
        sourceRefId: `live_director_rig:${saved.channelId}:${continuity.micRig}:${continuity.singerInstrument}`,
      },
      deps,
    )
  }
  return saved
}

export async function proposeLiveDirectorConcepts(
  input: LiveDirectorProposeConceptsInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  return runLiveDirectorTrackedTask({
    projectId: input.projectId,
    kind: 'concepts',
    busyKey: 'concepts',
    label: 'Propondo 3 conceitos de show com IA…',
    run: () => proposeLiveDirectorConceptsImpl(input, deps),
    summarize: (res) =>
      `${res.plan.conceptProposals.length} conceitos de show sugeridos. Escolha um para montar o palco e as referências.`,
  })
}

async function proposeLiveDirectorConceptsImpl(
  input: LiveDirectorProposeConceptsInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  const workspace = await getLiveDirectorWorkspace(input.projectId, deps)
  const musicPlan = readMusicPlanSafe(input.projectId, input.trackId, deps)
  if (!musicPlan) throw new Error('Analise a música primeiro para propor conceitos de show.')
  const projectMeta = projectRepository.get(input.projectId)

  const neural = await readNeuralMemoriesForShow(
    input.projectId,
    workspace.plan.channelId,
    deps,
    workspace.plan.secondaryChannelId ?? null,
  )
  const history = readArtistAntiRepetitionHistory(input.projectId, workspace.plan.channelId, deps)
  const cast = workspace.artistCast
  const secondaryCast = workspace.secondaryArtistCast ?? null
  const isDuet = Boolean(secondaryCast)
  const conceptVisionInputs: LiveDirectorVisionInput[] = []
  if (cast?.characterSheetPath) {
    conceptVisionInputs.push({
      label: `CharacterSheet oficial do cantor(a) 1 ${cast.stageName} (rosto, cabelo/barba, idade, porte e tatuagens reais)`,
      filePath: cast.characterSheetPath,
    })
  } else if (cast?.primaryPhotoPath) {
    conceptVisionInputs.push({
      label: `Foto oficial do cantor(a) 1 ${cast.stageName}`,
      filePath: cast.primaryPhotoPath,
    })
  }
  if (secondaryCast?.characterSheetPath) {
    conceptVisionInputs.push({
      label: `CharacterSheet oficial do cantor(a) 2 (Participação / Dueto) ${secondaryCast.stageName} (rosto, cabelo/barba, idade, porte e tatuagens reais)`,
      filePath: secondaryCast.characterSheetPath,
    })
  } else if (secondaryCast?.primaryPhotoPath) {
    conceptVisionInputs.push({
      label: `Foto oficial do cantor(a) 2 (Participação / Dueto) ${secondaryCast.stageName}`,
      filePath: secondaryCast.primaryPhotoPath,
    })
  }
  if (cast?.bandSheetPath) {
    conceptVisionInputs.push({
      label: `BandSheet oficial da banda de ${cast.stageName} (quantidade, aparência e instrumentos reais de cada músico)`,
      filePath: cast.bandSheetPath,
    })
  }
  for (const ref of workspace.plan.references) {
    if (ref.filePath) {
      conceptVisionInputs.push({
        label: `Referência já enviada pelo diretor (${LIVE_DIRECTOR_ROLE_LABELS[ref.role]} — ${ref.label})`,
        filePath: ref.filePath,
      })
    }
  }

  const prompt = [
    'Você é um diretor criativo de shows musicais ao vivo no Atlas Studio.',
    isDuet
      ? `Este show é um DUETO OFICIAL entre "${cast?.stageName ?? 'Cantor 1'}" e "${secondaryCast!.stageName}". Com base na análise real desta música, na letra oficial completa e nas fotos reais anexadas dos DOIS cantores e da banda, proponha EXATAMENTE 3 conceitos distintos de show ao vivo em dueto (cada um com identidade própria, local/palco diferente, figurinos coordenados porém distintos para cada cantor e microfones personalizados coerentes com o universo do show).`
      : 'Com base na análise real desta música, na letra oficial completa e nas fotos reais anexadas do cantor e da banda, proponha EXATAMENTE 3 conceitos distintos de show ao vivo (cada um com identidade própria, local/palco diferente, figurino marcante e microfone personalizado coerente com o universo do show).',
    isDuet
      ? 'REGRA ANTI-INVENÇÃO (DUETO): use EXCLUSIVAMENTE os DOIS cantores oficiais cadastrados, suas tatuagens individuais, os músicos e os instrumentos vistos nas fichas oficiais e listados abaixo. JAMAIS misture rostos/tatuagens entre os dois cantores nem invente músicos extras.'
      : 'REGRA ANTI-INVENÇÃO: use EXCLUSIVAMENTE o cantor, as tatuagens, os músicos e os instrumentos vistos nas fichas oficiais e listados abaixo. JAMAIS invente músicos extras, instrumentos ausentes ou traços físicos diferentes.',
    'DIREÇÃO DE FIGURINO (AUTORAL, MARCANTE E FIEL AO ARTISTA — ZERO GENÉRICO, ZERO RIDÍCULO): estude as fotos oficiais, os instrumentos e o gênero musical para criar figurinos INÉDITOS e de presença cênica forte (nível DVD oficial / grande turnê) 100% dentro do DNA visual do artista e da banda. Proibido look genérico ("camiseta básica + jeans comum") e proibido figurino caricato/fora do personagem (cores neon/primárias artificiais, tecidos sintéticos deslocados como neoprene/tafetá/faille engomado, roupas corporativas ou peças ridículas que contradigam o artista). Priorize cortes imponentes, camadas bem pensadas, tecidos naturais táteis com patina real (couro, camurça, lã, linho, veludo, sarja, jeans encorpado), calçados e acessórios icônicos coerentes com o universo do artista.',
    isDuet
      ? 'OBRIGATÓRIO: para CADA conceito de DUETO, gere em suggestedReferences o kit completo de 6 referências-base cinematográficas EM INGLÊS nesta ordem:'
      : 'OBRIGATÓRIO: para CADA conceito, gere em suggestedReferences o kit completo de 5 referências-base cinematográficas EM INGLÊS nesta ordem:',
    `1) role="singer" — CharacterSheet do Cantor 1 (${cast?.stageName ?? 'Cantor 1'}) com o Look do Show: photorealistic multi-view studio CharacterSheet turnaround (full-body front, 3/4 view, side profile, and close-up portrait) on a clean neutral white studio background (#FFFFFF), matching the attached official CharacterSheet of ${cast?.stageName ?? 'the lead singer'} for exact facial identity, beard/hair, age, build, and tattoos (NEVER mirror tattoos), wearing the exact show outfit/look designed for this concert.`,
    ...(isDuet
      ? [
          `2) role="co_singer" — CharacterSheet do Cantor 2 (${secondaryCast!.stageName}) com o Look do Show: photorealistic multi-view studio CharacterSheet turnaround (full-body front, 3/4 view, side profile, and close-up portrait) on a clean neutral white studio background (#FFFFFF), matching the attached official CharacterSheet of ${secondaryCast!.stageName} for exact facial identity, hair/beard, age, build, and tattoos (NEVER mirror tattoos), wearing a coordinated yet distinct show outfit/look designed for this duet concert.`,
        ]
      : []),
    `${isDuet ? '3' : '2'}) role="band" — CharacterSheet da Banda com o Look do Show (sempre que o artista tiver banda/BandSheet): photorealistic studio Band CharacterSheet on a clean neutral white studio background (#FFFFFF) showing the exact band members and instruments from the attached official BandSheet wearing the coordinated show outfits/looks designed for this concert.`,
    `${isDuet ? '4' : '3'}) role="microphone" — CharacterSheet do Microfone Personalizado (Fundo Branco): isolated photorealistic product CharacterSheet showing ONLY the custom stage microphone designed for this show (multiple clean angles: front, 3/4, side profile, and close-up grille/capsule detail) on a PURE SOLID WHITE STUDIO BACKGROUND (#FFFFFF). ONLY the microphone — NO hands, NO people, NO stage, NO cluttered props.`,
    `${isDuet ? '5' : '4'}) role="venue" — Cenário / Local do Show (Base Arquitetônica): wide photorealistic establishing photograph of the concert venue and stage architecture/landscape with the exact lighting palette and time of day (EMPTY stage ready for the show — NO singers, NO band, NO crowd, establishing pure stage geometry, set design, lighting fixtures, and environment).`,
    isDuet
      ? `6) role="stage" — Palco Completo com Todos (Mapa Espacial Mestre do Dueto): wide establishing photorealistic live concert photograph placing EVERYONE together ON the approved stage inside the approved venue — BOTH lead singers standing side-by-side at front stage with clearly locked positions (${cast?.stageName ?? 'Singer 1'} on viewer-left front mark and ${secondaryCast!.stageName} on viewer-right front mark, each matching their own CharacterSheet Look with their matching custom stage microphone), EVERY official band member actively playing behind them in fixed, clearly readable stage positions, and the live audience facing the stage under the exact show lighting. This master stage photo locks exact spatial blocking of BOTH singers and band and will be attached as the primary reference to every frame of the show.`
      : '5) role="stage" — Palco Completo com Todos (Mapa Espacial Mestre do Show): wide establishing photorealistic live concert photograph placing EVERYONE together ON the approved stage inside the approved venue — lead singer at center stage with the exact custom microphone (and exact instrument if the singer plays one in this concept), EVERY official band member actively playing in fixed, clearly readable stage positions (drummer, guitarists, bassist, etc. matching the Band Look CharacterSheet), and the live audience facing the stage under the exact show lighting. This master stage photo locks exact spatial blocking (who stands where on the stage) and will be attached as the primary reference to every frame of the show.',
    '',
    `Projeto: ${workspace.plan.projectName}`,
    ...formatArtistCastForPrompt(workspace.artistCast, secondaryCast),
    ...(input.userBrief?.trim() ? [`Direção / pedido do usuário (PRIORIDADE MÁXIMA): ${input.userBrief.trim()}`] : []),
    '',
    summarizeMusicForPrompt(musicPlan, projectMeta, isDuet ? {
      isDuet: true,
      primarySingerName: cast?.stageName,
      secondarySingerName: secondaryCast?.stageName,
      cutVocalAssignments: workspace.plan.cutVocalAssignments,
    } : null),
    ...formatNeuralPromptSection(neural),
    ...(history.summary ? ['', 'Shows anteriores deste mesmo artista (EVITE repetir mesmo local/luz/clichês):', history.summary] : []),
    '',
    `Responda SOMENTE com JSON válido no formato {"proposals":[{"title":"...","venue":"...","atmosphere":"...","wardrobeSummary":"...","bandLineup":"...","lightingPalette":"...","micRig":"handheld_wireless|stand_fixed","singerInstrument":"none|acoustic_guitar|electric_guitar","suggestedReferences":[{"role":"${isDuet ? 'singer|co_singer|band|microphone|venue|stage|instrument|audience' : 'singer|band|microphone|venue|stage|instrument|audience'}","label":"...","prompt":"English photorealistic prompt..."}]}]}.`,
  ].join('\n')

  const data = await callDirectorAi(
    input.provider,
    prompt,
    'live-director-concepts.json',
    CONCEPT_RESPONSE_SCHEMA,
    deps,
    conceptVisionInputs,
  )
  const rawList = Array.isArray(data.proposals) ? data.proposals : []
  const proposals: LiveDirectorConceptProposal[] = rawList
    .slice(0, 3)
    .map((entry, index) => {
      const rec = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
      const rawRefs = Array.isArray(rec.suggestedReferences) ? rec.suggestedReferences : []
      const suggestedReferences = rawRefs
        .slice(0, 7)
        .map((r) => {
          const rr = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
          const role = normalizeRole(rr.role)
          const promptText = String(rr.prompt ?? '').trim()
          if (!promptText) return null
          return {
            role,
            label: String(rr.label ?? LIVE_DIRECTOR_ROLE_LABELS[role]).trim().slice(0, 120),
            prompt: promptText.slice(0, 1800),
          }
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
      const stagePrompt = suggestedReferences.find((r) => r.role === 'stage')?.prompt ?? ''
      const inferredRig = resolveLiveDirectorPerformanceRig(
        {
          atmosphere: String(rec.atmosphere ?? ''),
          wardrobeSummary: String(rec.wardrobeSummary ?? ''),
          micRig: normalizeMicRig(rec.micRig),
          singerInstrument: normalizeSingerInstrument(rec.singerInstrument),
        },
        stagePrompt,
      )
      return {
        id: randomUUID(),
        title: String(rec.title ?? `Conceito de Show ${index + 1}`).trim().slice(0, 140),
        venue: String(rec.venue ?? '').trim().slice(0, 500),
        atmosphere: String(rec.atmosphere ?? '').trim().slice(0, 500),
        wardrobeSummary: String(rec.wardrobeSummary ?? '').trim().slice(0, 500),
        bandLineup: String(rec.bandLineup ?? '').trim().slice(0, 400),
        lightingPalette: String(rec.lightingPalette ?? '').trim().slice(0, 400),
        micRig: inferredRig.micRig,
        singerInstrument: inferredRig.singerInstrument,
        suggestedReferences,
      }
    })
    .filter((p) => p.venue || p.title)

  if (!proposals.length) throw new Error('A IA não devolveu conceitos válidos de show.')

  const latestPlan = readPersistedPlan(input.projectId, deps) ?? workspace.plan
  const updated = writePersistedPlan(
    {
      ...latestPlan,
      trackId: input.trackId,
      trackName: musicPlan.trackName,
      durationSec: musicPlan.durationSec,
      bpm: musicPlan.bpm,
      musicPlanId: musicPlan.id,
      musicFingerprint: musicPlan.sourceFingerprint,
      conceptProposals: proposals,
    },
    deps,
  )
  return { ...workspace, plan: updated }
}

export async function generateLiveDirectorDirection(
  input: LiveDirectorGenerateDirectionInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  return runLiveDirectorTrackedTask({
    projectId: input.projectId,
    kind: 'direction',
    busyKey: 'direction',
    label: 'Gerando direção em duas camadas (A + B)…',
    run: () => generateLiveDirectorDirectionImpl(input, deps),
    summarize: (res) =>
      `Direção criada: ${res.plan.direction?.layerA.length ?? 0} cortes na Camada A (100% LipSync) + ${res.plan.direction?.layerB.length ?? 0} cenas de show na Camada B.`,
  })
}

async function generateLiveDirectorDirectionImpl(
  input: LiveDirectorGenerateDirectionInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  const workspace = await getLiveDirectorWorkspace(input.projectId, deps)
  const musicPlan = readMusicPlanSafe(input.projectId, input.trackId, deps)
  if (!musicPlan) throw new Error('Analise a música primeiro antes de gerar a direção em duas camadas.')
  if (!workspace.plan.concept) {
    throw new Error('Defina ou escolha o conceito do show (palco, clima e formação) antes de planejar as cenas.')
  }
  const projectMeta = projectRepository.get(input.projectId)

  const secondaryCast = workspace.secondaryArtistCast ?? null
  const isDuet = Boolean(secondaryCast || workspace.plan.secondaryChannelId || workspace.plan.references.some((r) => r.role === 'co_singer'))
  const primarySingerName = workspace.artistCast?.stageName || 'Cantor 1'
  const secondarySingerName = secondaryCast?.stageName || 'Cantor 2'
  const effectiveCutVocalAssignments: Record<number, LiveDirectorVocalistSlot> = isDuet
    ? inferLiveDirectorCutVocalists({
        lyrics: projectMeta?.songLyrics ?? '',
        cuts: musicPlan.cuts,
        primarySingerName,
        secondarySingerName,
        existingAssignments: workspace.plan.cutVocalAssignments,
      }).assignments
    : {}

  const neural = await readNeuralMemoriesForShow(
    input.projectId,
    workspace.plan.channelId,
    deps,
    workspace.plan.secondaryChannelId ?? null,
  )
  const history = readArtistAntiRepetitionHistory(input.projectId, workspace.plan.channelId, deps)
  const bandInstruments = workspace.plan.concept.bandLineup
    ? workspace.plan.concept.bandLineup.split(/[,;+/]+/).map((s) => s.trim()).filter(Boolean)
    : []
  const localCinemaPlan =
    neural.enabled && neural.accountId
      ? planMusicCinematographyLocal({
          owner: neural.accountId,
          projectId: input.projectId,
          channelId: workspace.plan.channelId,
          trackId: input.trackId,
          bpm: musicPlan.bpm ?? null,
          durationSec: musicPlan.durationSec,
          cuts: musicPlan.cuts.map((c) => ({
            sceneNumber: c.sceneNumber,
            startSec: c.editStartSec,
            endSec: c.editEndSec,
            requiresLipSync: c.requiresLipSync,
            intervalClass: c.intervalClass,
            lyricText: c.lyricExcerpt || c.editorialLyricExcerpt || '',
            sectionLabel: c.section ?? null,
          })),
          artistStyleHint: workspace.artistCast?.musicalStyleNotes ?? projectMeta?.name ?? null,
          bandInstruments,
          hasInstrumentalAudio2: workspace.plan.instrumentalAudio.status === 'ready',
          persistHistoryAndMetrics: true,
        })
      : null
  const refs = workspace.plan.references
  const refIds = new Set(refs.map((r) => r.id))
  const stageMasterRef = refs.find((r) => r.role === 'stage') ?? null
  const venueOnlyRef = refs.find((r) => r.role === 'venue') ?? null
  const continuity = resolveContinuityContext(workspace.plan, workspace.artistCast, secondaryCast)
  const { hasBand, micRig, singerInstrument } = continuity
  const previousTakeIdeaIds = workspace.plan.direction
    ? detectUsedCreativeMotifs([
        ...workspace.plan.direction.layerB.flatMap((item) => [
          item.title,
          item.actionDescription,
          item.imagePrompt,
          item.videoPrompt,
        ]),
        ...workspace.plan.direction.layerA.map((item) => item.performerAction),
      ])
    : []
  const freshInspirations = selectFreshShowInspirations({
    seed: `${input.projectId}:${input.trackId}:${workspace.plan.direction?.generatedAt ?? 'first'}`,
    hasBand,
    bandLineup: workspace.plan.concept.bandLineup,
    venue: workspace.plan.concept.venue,
    atmosphere: workspace.plan.concept.atmosphere,
    artistStyle: workspace.artistCast?.musicalStyleNotes ?? projectMeta?.description ?? projectMeta?.name ?? null,
    lyricsSnippet: (projectMeta?.songLyrics ?? '').slice(0, 1200),
    bpm: musicPlan.bpm ?? null,
    hasVocalChorus: musicPlan.cuts.some((c) => c.requiresLipSync),
    recentlyUsedIdeaIds: history.usedIdeaIds,
    workspaceRecentSignatureIds: history.workspaceRecentSignatureIds,
    previousTakeIdeaIds,
  })

  // Coleta TODAS as imagens reais aprovadas do show (Palco com Todos em 1º lugar!) para a IA enxergar de verdade.
  const directionVisionInputs: LiveDirectorVisionInput[] = []
  const roleOrder: LiveDirectorReferenceRole[] = [
    'stage',
    'singer',
    'co_singer',
    'band',
    'microphone',
    'venue',
    'instrument',
    'audience',
    'other',
  ]
  for (const role of roleOrder) {
    const ref = refs.find((r) => r.role === role && r.filePath)
    if (ref?.filePath) {
      const roleNote =
        role === 'stage'
          ? 'MAPA ESPACIAL MESTRE — PALCO COM TODOS APROVADO (FONTE DE VERDADE ABSOLUTA das posições dos cantores, cada músico, cenário, luz e plateia)'
          : `${LIVE_DIRECTOR_ROLE_LABELS[role]} aprovado do show — "${ref.label}"`
      directionVisionInputs.push({ label: roleNote, filePath: ref.filePath })
    }
  }
  // Fallback para CharacterSheet/BandSheet oficiais caso as pranchas de look ainda não tenham imagem aprovada.
  if (!refs.some((r) => r.role === 'singer' && r.filePath)) {
    const singerOfficial = workspace.artistCast?.characterSheetPath || workspace.artistCast?.primaryPhotoPath
    if (singerOfficial) {
      directionVisionInputs.push({
        label: `CharacterSheet oficial do cantor(a) 1 ${workspace.artistCast?.stageName ?? ''}`.trim(),
        filePath: singerOfficial,
      })
    }
  }
  if (isDuet && !refs.some((r) => r.role === 'co_singer' && r.filePath)) {
    const coSingerOfficial = secondaryCast?.characterSheetPath || secondaryCast?.primaryPhotoPath
    if (coSingerOfficial) {
      directionVisionInputs.push({
        label: `CharacterSheet oficial do cantor(a) 2 (Dueto) ${secondaryCast?.stageName ?? ''}`.trim(),
        filePath: coSingerOfficial,
      })
    }
  }
  if (hasBand && !refs.some((r) => r.role === 'band' && r.filePath) && workspace.artistCast?.bandSheetPath) {
    directionVisionInputs.push({
      label: `BandSheet oficial da banda de ${workspace.artistCast.stageName}`,
      filePath: workspace.artistCast.bandSheetPath,
    })
  }
  if (neural.negativeVisionExamples.length > 0) {
    directionVisionInputs.push(...neural.negativeVisionExamples)
  }

  const refsText =
    refs.length > 0
      ? refs
          .map(
            (r) =>
              `- id=${r.id} | papel=${LIVE_DIRECTOR_ROLE_LABELS[r.role]} | nome="${r.label}" | status=${r.filePath ? 'IMAGEM REAL APROVADA E ANEXADA À SUA VISÃO' : 'prompt planejado'}${r.role === 'venue' && stageMasterRef ? ' [SOMENTE base vazia — NÃO incluir em referenceIds dos frames do show; use o Palco com Todos]' : ''}${r.prompt.trim() ? `\n  Descrição oficial desta prancha: ${r.prompt.trim().slice(0, 900)}` : ''}`,
          )
          .join('\n')
      : '(sem referências cadastradas ainda — use descrições consistentes com o conceito do palco)'

  const prompt = [
    'Você é um verdadeiro DIRETOR DE SHOWS AO VIVO multicâmera de nível cinema/DVD profissional no Atlas Studio.',
    'Crie a direção cinematográfica completa em DUAS CAMADAS SINCRONIZADAS sobre a mesma música original, com LÓGICA REAL DE CONTINUIDADE FÍSICA DE UM SHOW AO VIVO:',
    '',
    '=== LEIS FÍSICAS INVIOLÁVEIS DESTE SHOW (ZERO TELETRANSPORTE, ZERO OBJETO APARECENDO/SUMINDO) ===',
    `- MICROFONE TRAVADO: ${LIVE_DIRECTOR_MIC_RIG_LABELS[micRig]}`,
    micRig === 'stand_fixed'
      ? '  * REGRA DO PEDESTAL FIXO: O microfone personalizado está preso em UM ÚNICO PEDESTAL FIXO na marca do cantor no centro do palco durante TODOS os cortes vocais! O cantor NÃO pode aparecer em outro lugar do palco/passarela de um corte para o outro nem passar a segurar microfone sem fio. A variedade visual vem EXCLUSIVAMENTE de múltiplas câmeras reais em ângulos coerentes (frontal média, close 3/4 esquerda, close 3/4 direita, lateral, plano aberto com banda e plateia).'
      : '  * REGRA DO MICROFONE SEM FIO NA MÃO: O cantor segura SEMPRE o microfone personalizado sem fio na mão — NUNCA desenhe ou mencione pedestal de microfone nem cabo! Por ser sem fio, o cantor PODE e DEVE se movimentar de forma natural e CONTÍNUA sobre o palco/passarela aprovado: o corte #N DEVE continuar exatamente da posição onde o corte #(N-1) terminou (ou dar um passo motivado visível), NUNCA teletransportando aleatoriamente de um extremo ao outro.',
    `- INSTRUMENTO DO CANTOR TRAVADO: ${LIVE_DIRECTOR_SINGER_INSTRUMENT_LABELS[singerInstrument]}`,
    singerInstrument === 'none'
      ? '  * PROIBIDO VIOLÃO/GUITARRA NO CANTOR: Em 100% dos cortes da Camada A, o cantor canta APENAS com o microfone personalizado — NUNCA coloque violão, guitarra ou correia no cantor em nenhuma cena!'
      : singerInstrument === 'acoustic_guitar'
        ? '  * VIOLÃO CONTÍNUO EM 100% DAS CENAS: O cantor veste e toca o MESMO violão acústico com a mesma correia em TODAS as cenas da Camada A — o violão NUNCA pode sumir em um corte e reaparecer no próximo!'
        : '  * GUITARRA CONTÍNUA EM 100% DAS CENAS: O cantor veste e toca a MESMA guitarra elétrica com a mesma correia em TODAS as cenas da Camada A — a guitarra NUNCA pode sumir em um corte e reaparecer no próximo!',
    stageMasterRef
      ? `- TRAVA ESPACIAL MESTRE ("Palco com Todos", id=${stageMasterRef.id}): Define a geografia fixa do show — formato do tablado/passarela, onde fica o cantor, onde fica CADA integrante da banda e onde fica a plateia. Coerência geométrica obrigatória: se a câmera olha de frente para o cantor, o fundo MOSTRA o palco e a banda atrás dele (NUNCA gramado vazio aleatório). NUNCA anexe o cenário vazio (${venueOnlyRef?.id ?? 'venue'}) nos frames do show.`
      : '- Respeite rigorosamente a geografia do palco definido no conceito — nunca coloque o cantor ou músicos fora do palco aprovado.',
    ...(hasBand
      ? [
          '- REGRA OBRIGATÓRIA DA BANDA OFICIAL: Este artista tem BANDA OFICIAL tocando ao vivo no palco! A banda PRECISA APARECER nas cenas do show!',
          '- NUNCA descreva nem permita palco vazio com bateria, amplificadores ou teclados sem músicos atrás do cantor!',
          '- REGRA DE BANDA EM CORTES LIPSYNC (NÃO AFASTAR A CÂMERA PRA CABER A BANDA TODA!): Em cortes vocais LipSync da Camada A, mostre APENAS 1 ou 2 músicos próximos em bokeh cinematográfico suave atrás dos ombros do cantor — os demais músicos das alas externas ficam FORA DO RECORTE ("beyond the crop")! JAMAIS tente listar/enquadrar todos os 4+ músicos da extrema esquerda à extrema direita num corte vocal LipSync, pois isso obriga o gerador de imagem a recuar para plano geral onde os rostos ficam minúsculos e os olhos deformam no LTX-2.3!',
          '- Coerência de ângulo com a banda: câmera 3/4 esquerda mostra em bokeh suave apenas 1–2 músicos da ala oposta; câmera 3/4 direita mostra apenas 1–2 músicos da ala oposta; câmera frontal fechada mostra apenas o miolo central atrás dos ombros em bokeh (os músicos das pontas ficam fora do quadro e aparecem de perto na CAM 6 instrumental e nos B-rolls da Camada B).',
        ]
      : []),
    '- REGRA CRÍTICA DE PROXIMIDADE FACIAL PARA LIPSYNC LTX-2.3 (EVITAR OLHOS DEFORMADOS E ROSTO PEQUENO):',
    '  * O modelo de vídeo LipSync LTX-2.3 HQ-A (1600×896) EXIGE rosto, olhos e boca GRANDES e NÍTIDOS no primeiro frame. Sempre que a imagem sai de longe (cintura/joelhos, corpo inteiro, teto/truss ou todos os músicos de ponta a ponta), o rosto fica pequeno e os olhos deformam na animação!',
    '  * Portanto, em 100% dos cortes VOCAIS (LIPSYNC) da Camada A: enquadre SEMPRE do PEITO/OMBROS PARA CIMA ("tight chest-up" / "head-and-shoulders close-up", lentes 75–135mm), com a cabeça ocupando 25% a 40% da altura do quadro!',
    '  * PROIBIDO em cortes vocais LipSync: "waist-up" (cintura para cima), "full-length", joelhos/pernas/pés, borda do palco, teto/truss, lentes abertas (24–55mm) ou tentar encaixar todos os músicos da extrema esquerda à extrema direita no mesmo frame!',
    '- MESA DE CÂMERAS FIXAS (IGUAL A GRAVAÇÃO REAL DE DVD/YOUTUBE AO VIVO — SÓ A CÂMERA MUDA! FOCO DE PERTO E CINEMATOGRÁFICO):',
    '  * Primeiro fixe o mapa imutável do palco em "stageBlockingSummary": posição fixa do cantor, posição fixa de CADA músico da banda (esquerda, centro-fundo, direita) e fundo exato do cenário conforme o Palco com Todos.',
    '  * Em seguida defina em "cameraRig" 6 CÂMERAS FIXAS REAIS priorizando ROSTO GRANDE/NÍTIDO para LipSync e DETALHE DOS MÚSICOS (evite lentes abertas de longe!):',
    '    - CAM 1 (Frontal Fechada Peito/Ombros 75–85mm): teleobjetiva ao nível dos olhos enquadrando estritamente do PEITO/ESTERNUM PARA CIMA (NUNCA waist-up/cintura nem corpo inteiro!), deixando rosto, olhos e boca grandes e nítidos. Fundo em bokeh f/2.0 suave mostrando apenas o miolo central atrás dos ombros — alas externas da banda, borda frontal do palco, chão e teto ficam 100% FORA do quadro!',
    '    - CAM 2 (Close 3/4 Esquerda 85–105mm): câmera ~35° à esquerda em close fechado do peito/ombros para cima; fundo mostra em bokeh suave apenas 1–2 músicos da ala DIREITA (alas distantes fora do quadro).',
    '    - CAM 3 (Close 3/4 Direita 85–105mm): câmera ~35° à direita em close fechado do peito/ombros para cima; fundo mostra em bokeh suave apenas 1–2 músicos da ala ESQUERDA (alas distantes fora do quadro).',
    '    - CAM 4 (Close Íntimo / Perfil 100–135mm): close fechado no rosto, olhos e microfone (boca e olhos muito nítidos com textura real de pele, funcionando para o cantor ativo do corte — em dueto, pode enquadrar tanto o Cantor 1 quanto o Cantor 2 conforme quem canta!) com fundo em bokeh cremoso.',
    '    - CAM 5 (Plano Médio-Aberto da Boca do Palco 35mm — USO RARO, MÁXIMO 1 VEZ NO SHOW): câmera próxima às primeiras fileiras (35–40mm — NÃO usar 24mm longínqua com pessoas minúsculas no fundo da plateia!) mostrando o palco inteiro. Use NO MÁXIMO 1 vez no show inteiro (ou 0 se o clima for intimista) e JAMAIS em corte vocal LipSync!',
    '    - CAM 6 (Banda de Perto / Lateral de Palco 75–85mm): câmera DENTRO ou na lateral imediata do palco bem próxima dos músicos oficiais (guitarrista, baterista, baixista/cajón em plano médio/close cheio de energia) como câmera PRINCIPAL para cortes instrumentais, intros, solos, viradas e pontes! Em dueto, se usada num corte vocal "both", DEVE ser uma diagonal teleobjetiva comprimida 85mm do PEITO PARA CIMA que aproxima visualmente os dois rostos em primeiro/segundo plano (com olhos grandes e nítidos e alas externas da banda cortadas FORA do quadro — NUNCA 50mm waist-up com todos os 6 integrantes!).',
    '  * REGRA INVIOLÁVEL CONTRA EXCESSO DE CENAS DE LONGE (SHOW DE PERTO — CANTOR, BANDA E PLATEIA):',
    '    - PROIBIDO repetir planos gerais/distantes lá de trás na plateia (24–28mm) e PROIBIDO usar planos de cintura/corpo inteiro (waist-up / 35–55mm abertos) em cortes vocais LipSync!',
    '    - Em 100% dos cortes VOCAIS (LIPSYNC) da Camada A: use EXCLUSIVAMENTE câmeras fechadas do peito/ombros para cima (CAM 1 75–85mm, CAM 2 85–105mm, CAM 3 85–105mm, CAM 4 100–135mm ou diagonal comprimida 85mm CAM 6) — ZERO planos gerais distantes (CAM 5) e ZERO enquadramentos waist-up durante LipSync!',
    '    - Em cortes INSTRUMENTAIS da Camada A (intro, riffs, solos, viradas, pontes, encerramento): NÃO jogue a câmera para longe atrás da plateia! Priorize planos DE PERTO da banda tocando em CAM 6 (guitarrista, baterista, baixista, mãos nos instrumentos, interação próxima entre cantor e banda). Se usar CAM 5 para situar o palco, use NO MÁXIMO 1 única vez no show inteiro!',
    '  * Em CADA corte da layerA, atribua uma dessas câmeras fixas em "cameraId" ("CAM 1".."CAM 6") alternando com ritmo musical profissional (sem repetir o mesmo ângulo sem motivo).',
    micRig === 'stand_fixed'
      ? '  * SEMPRE que voltar à mesma câmera (ex.: Corte #3 = CAM 2, Corte #7 = CAM 2), reproduza a MESMA posição de câmera, lente, lado do rosto e os MESMOS elementos/músicos de fundo — o cenário e a posição do cantor permanecem idênticos, SÓ A CÂMERA MUDA!'
      : '  * MODO SEM FIO EM MOVIMENTO CONTÍNUO: o cenário, o palco e a posição de CADA integrante da banda permanecem 100% fixos nas mesmas marcas do Palco com Todos, enquanto o cantor (com microfone sem fio na mão, ZERO pedestal) caminha em trajetória contínua por zonas reais do palco/passarela (ex.: Cortes 1–4 Centro → Corte 5 caminha à frente/passarela → Cortes 6–8 ponta da passarela → Corte 9 aproxima-se do guitarrista → Refrão final volta ao Centro). Nunca teletransporte entre cortes consecutivos e mantenha o fundo sempre coerente com a zona atual do cantor e a câmera!',
    '',
    '=== CAMADA A (100% LIPSYNC / PERFORMANCE BASE CONTÍNUA) ===',
    '- Deve existir EXATAMENTE 1 cena na layerA para CADA cutNumber listado no Mapa Musical (cobertura 100% da música, sem buracos).',
    '- Quando o corte for vocal (LIPSYNC), enquadre o cantor/a DE PERTO (estritamente do peito/ombros para cima em 75–135mm) com rosto e olhos grandes e nítidos para sincronia labial limpa no LTX-2.3 (PROIBIDO waist-up, corpo inteiro, 24–55mm aberto, costas ou tentar encaixar toda a banda de ponta a ponta).',
    ...(isDuet
      ? [
          `- DIREÇÃO DE DUETO NA CAMADA A (CRÍTICO PARA FLOW E LIPSYNC LTX-2.3):`,
          `  * Preencha "vocalist" em CADA corte da layerA com EXATAMENTE: "primary" (${primarySingerName}), "secondary" (${secondarySingerName}), "both" (os dois cantando juntos) ou "instrumental".`,
          `  * Se o Mapa Musical já indica CANTOR 1, CANTOR 2 ou DUETO num corte, OBEDEÇA 100% essa marcação! Caso um refrão em dueto não esteja rígido em todos os cortes, alterne plano duplo fechado ("both") com closes individuais de ${primarySingerName} ("primary") e ${secondarySingerName} ("secondary") para manter rostos grandes e ritmo real de DVD.`,
          `  * REGRA DE OURO PARA LIPSYNC LIMPO EM DUETO (ROSTOS E OLHOS GRANDES — ZERO PLANO LONGE):`,
          `    - Corte "primary" (só ${primarySingerName} canta): enquadre EXCLUSIVAMENTE ${primarySingerName} em close fechado do peito/ombros para cima (CAM 2 85mm ou CAM 4 105mm na marca esquerda), com ${secondarySingerName} fora do quadro, usando a referência do Cantor 1 + Palco com Todos.`,
          `    - Corte "secondary" (só ${secondarySingerName} canta): enquadre EXCLUSIVAMENTE ${secondarySingerName} em close fechado do peito/ombros para cima (CAM 3 85mm ou CAM 4 105mm na marca direita), com ${primarySingerName} fora do quadro, usando a referência do Cantor 2 + Palco com Todos.`,
          `    - Corte "both" (os dois cantam juntos): use EXCLUSIVAMENTE plano duplo FECHADO do PEITO/ESTERNUM PARA CIMA (CAM 1 teleobjetiva 75–85mm ou CAM 6 diagonal comprimida 85mm ~35–40° que aproxima visualmente os dois rostos), com ${primarySingerName} à esquerda e ${secondarySingerName} à direita bem GRANDES no quadro (cabeças grandes com olhos e bocas nítidos para LipSync)! PROIBIDO ABSOLUTO usar 50–55mm waist-up, corpo inteiro, mostrar chão/borda do palco/teto ou listar todos os 4 músicos da extrema esquerda à extrema direita no mesmo frame — deixe as alas externas da banda FORA do recorte (apenas bokeh suave no miolo entre os ombros)!`,
          `    - NUNCA troque o lado dos cantores no palco (${primarySingerName} SEMPRE à esquerda do quadro, ${secondarySingerName} SEMPRE à direita do quadro).`,
        ]
      : [
          '- Em shows solo, preencha "vocalist" com "primary" nos cortes vocais (LIPSYNC) e "instrumental" nos cortes instrumentais.',
        ]),
    '- Propague continuidade real em stageState e lightingCue de corte para corte.',
    '- PRESENÇA VIVA E REALISMO DE DVD NA CAMADA A (NUNCA PARECER ESTÁTICO OU ROBÓTICO):',
    '  * Mesmo com pedestal fixo (stand_fixed), dê VIDA real ao cantor em performerAction e videoPrompt: puxar o ar antes da frase forte, fechar os olhos na nota rasgada, segurar o pedestal com emoção, abrir a mão livre convidando a plateia a cantar, trocar um olhar cúmplice/sorriso com o guitarrista ou baterista na virada, dar um aceno grato para a primeira fileira no respiro entre frases.',
    '  * Use linguagem de câmera viva e documental em cameraMotion (push-in sutil na frase íntima, arco lateral curto de 15–20° fazendo feixes de luz girarem atrás no refrão, handheld respirando no groove, rack-focus leve de instrumento desfocado em 1º plano pro rosto do cantor) sem nunca violar o bloqueio físico do palco.',
    '',
    '=== CAMADA B (B-ROLLS DE SHOW SOBREPOSTOS À CAMADA A — ÁUDIO 2 SEM VOCAL + FLOW VÍDEO) ===',
    '- A Camada B utiliza o ÁUDIO 2 INSTRUMENTAL (SEM VOCAL — apenas bateria, baixo, guitarra, teclados e batida) para cenas rítmicas (engine="comfy_music_broll") OU o Atlas Flow Vídeo / Veo 3 (engine="atlas_flow") para B-rolls cinematográficos emocionais/atmosféricos/plateia cantando sem necessidade de batida rígida.',
    '- Planeje uma cobertura cinematográfica DINÂMICA, VIVA, HUMANA e NÃO REPETITIVA de show real (tipicamente 14 a 24 cenas na layerB, entre 2s e 6s cada, sem sobrepor dois B-rolls entre si), priorizando BANDA DE PERTO, PLATEIA CANTANDO DE VERDADE e INTERAÇÃO REAL PALCO ↔ PLATEIA:',
    '  * 7 a 11 cenas variadas de PLATEIA DE PERTO (NUNCA repetir o mesmo enquadramento ou gesto — divida entre: 2 a 4 cenas OBRIGATÓRIAS de PLATEIA CANTANDO EM CORO kind="audience_singing" nos refrões/clímax com bocas abertas cantando juntas, amigos abraçados cantando, casal cantando e 1ª fileira em uníssono; 2 a 3 cenas de INTERAÇÃO ESPONTÂNEA PALCO ↔ PLATEIA como tchau animado, beijo soprado no ar ou coração com as mãos pro cantor/banda — nunca repetindo gesto assinatura no mesmo show nem copiando o show anterior; e 3 a 5 MICRO-HISTÓRIAS HUMANAS espontâneas variadas como lágrima discreta, amigos admirados após solo, casal balançando, riso genuíno — sempre em contra-plano limpo com palco fora do quadro e sem vistas aéreas distantes!).',
    '  * 5 a 8 cenas de BANDA / INSTRUMENTOS DE PERTO (química real entre músicos: baterista sorrindo ao explodir na virada através dos pratos, over-the-shoulder no braço da guitarra/violão, guitarrista e baixista trocando sorriso no groove, olhar de contagem com o baterista, integrante da banda sorrindo e acenando de volta pra 1ª fileira sem parar de tocar, close nas mãos do baixista/tecladista conforme a formação real da banda oficial!).',
    '  * NO MÁXIMO 0 a 1 cena de SHOW DE LUZES / PLANO ABERTO DO PALCO (prefira ângulo próximo de contra-plongée nos feixes de luz atravessando os músicos ou ângulo de coxia/1ª fileira perto do palco — PROIBIDO repetir planos distantes de longe atrás da plateia!).',
    '- ZERO PLATEIA GENÉRICA: Adapte 100% o público (idades, figurinos, postura sentada ou em pé, gestos e emoção) ao gênero real deste artista, à letra desta música e à arquitetura/iluminação do Palco com Todos aprovado (ex.: teatro gospel/acústico ≠ festival rock ≠ celeiro country).',
    '- REGRA INVIOLÁVEL DE GEOMETRIA DA PLATEIA (ZERO PLATEIA DE COSTAS PRO PALCO — PROIBIÇÃO ABSOLUTA):',
    '  * JAMAIS gere ou permita qualquer fã ou pessoa da plateia de costas para o palco ou olhando para a câmera enquanto o palco/banda aparecem atrás dela!',
    '  * Regra 1 — Close ou reação mostrando ROSTOS da plateia (cantando, sorrindo, dando tchau, mandando beijo, batendo palmas, chorando, com celular, amigos juntos): a câmera está NO PALCO olhando PARA FORA em direção ao público (contra-plano / reverse angle). O palco e a banda ficam ATRÁS DA CÂMERA (100% FORA DO QUADRO). No imagePrompt, escreva EXPLICITAMENTE "reverse angle from the stage looking out into the crowd, stage behind the camera and completely outside the frame, concert stage light spilling onto fans’ faces from camera direction, background showing only deeper rows of audience facing the same direction, dark venue seating/walls and bokeh lights — NEVER any stage, trusses, or band behind the audience". NÃO coloque o ID do Palco com Todos em referenceIds desses closes de rosto!',
    '  * Regra 2 — Plano da plateia COM O PALCO AO FUNDO (plano aberto por trás do público, silhuetas, show de luzes): a câmera está ATRÁS DA PLATEIA olhando PARA O PALCO. 100% das pessoas no quadro DEVEM estar viradas PARA O PALCO, vistas APENAS POR TRÁS (nuca, ombros, silhuetas de costas e mãos/celulares apontados para o palco) — ZERO pessoas olhando para a câmera ou de costas pro palco!',
    '- REGRA DE OURO DO ROTEAMENTO DE MOTOR (Flow sem batida × ComfyUI na batida):',
    '  * Use engine="atlas_flow" (Veo 3 — SEM precisar bater com a música) para plateia cantando de perto com emoção, gestos espontâneos e micro-histórias humanas (amigos abraçados cantando o refrão, fã de olhos fechados cantando com a mão no peito, fã dando tchau ou mandando beijo soprado pro palco, casal trocando olhar enquanto canta, lágrima discreta, amigos se olhando impressionados após o solo, riso espontâneo, lanternas suaves na ponte).',
    '  * Use engine="comfy_music_broll" (Áudio 2 SEM VOCAL — QUANDO PRECISA DA BATIDA E DO MOVIMENTO DA MÚSICA) para:',
    '    - BATERISTA (quando houver bateria na banda): câmera cinética através dos pratos/chimbal acompanhando baquetas cravando caixa, tons e pratos no tempo exato da batida;',
    '    - GUITARRISTA / VIOLONISTA / BAIXISTA / TECLADISTA: over-the-shoulder nos dedos no braço, química entre músicos no groove, troca de olhar de contagem com o baterista, músico sorrindo/acenando pra primeira fileira sem parar de tocar;',
    '    - PLATEIA PULSANDO NO BEAT: primeira fileira cantando em uníssono com braços no pulso do refrão, palmas acima da cabeça no ritmo, mãos marcando o compasso na grade;',
    '    - SHOW DE LUZES NO RITMO (NO MÁXIMO 1 NO SHOW): contra-plongée próximo no palco ou feixes volumétricos cruzando a neblina rente aos músicos na batida (NUNCA repetir planos distantes lá do fundo da plateia)!',
    '- Cada cena da layerB DEVE respeitar a iluminação (lightingCueSync) e a geografia do palco (stageStateSync) do exato segundo em que acontece na Camada A.',
    '- Todos os imagePrompt e videoPrompt devem ser escritos EM INGLÊS cinematográfico, específicos ao palco real abaixo.',
    '',
    '=== FORMATO OBRIGATÓRIO DE videoPrompt PARA COMFYUI LTX-2.3 HQ-A (IA2V — FRAME ÚNICO + ÁUDIO REAL) ===',
    '- ATENÇÃO CRÍTICA: O ComfyUI LTX-2.3 HQ-A anima UM ÚNICO FRAME APROVADO (start frame) + O ÁUDIO WAV REAL. Ele NÃO usa LoRA de folha dividida em 3 painéis!',
    '- PROIBIDO ABSOLUTO no videoPrompt: NUNCA escreva "### Reference Sheet Description", "### Target Description", "Left", "Top Right", "Bottom Right", "reference sheet", "CharacterSheet", "split screen", "grid", "panel", "collage" ou "the audio is the song:" — esses termos fazem o LTX-2.3 desenhar telas divididas e folhas de personagem cartoon dentro do vídeo!',
    '- Preencha "ltxReferenceSheet" no topo do JSON apenas como ficha de continuidade interna (resumo do cantor, banda, palco e gênero musical — usada só como referência de texto no painel, NÃO colada nos prompts de vídeo).',
    '- Escreva cada layerA[].videoPrompt e layerB[].videoPrompt como UM ÚNICO PARÁGRAFO CINEMATOGRÁFICO CONTÍNUO em INGLÊS, NO PRESENTE, descrevendo EXCLUSIVAMENTE o movimento real daquele ÚNICO PLANO já visto no primeiro frame, nesta ordem:',
    '  1) Onde e quem está neste plano contínuo (ex.: "Single continuous live concert shot inside the warm wooden theater: the lead singer stands center stage behind the fixed brass microphone...");',
    '  2) Ação e biomecânica real conforme o tipo da cena:',
    '     - Corte vocal LIPSYNC da Camada A: SEMPRE inclua sincronia labial clara ("his/her jaw and mouth open and close precisely in sync with the vocals, facial expression and breathing moving naturally with each phrase");',
    '     - Cortes INSTRUMENTAIS da Camada A e B-rolls de BANDA/INSTRUMENTOS/PALCO/LUZES (guitar_solo, instrument_close, band_interaction, stage_wide, lighting_beat): SEMPRE diga lábios fechados silenciosos ("musicians play on beat with authentic hand and wrist motion and naturally closed silent lips, no singing");',
    '     - B-rolls de PLATEIA CANTANDO (kind="audience_singing"): PROIBIDO escrever "closed silent lips" ou "no singing"! Descreva explicitamente os fãs CANTANDO JUNTO com bocas abrindo em coro, cabeças balançando, braços/ombros acompanhando o refrão e emoção verdadeira ("fans sing along passionately to the chorus with open expressive mouths, swaying heads, natural breathing, and genuine concert joy");',
    '     - B-rolls de REAÇÃO/INTERAÇÃO DE FÃ (kind="fan_reaction"): PROIBIDO travar lábios fechados artificiais! Descreva o gesto humano natural e vivo (sorriso aberto, riso espontâneo, dar tchau animado, soprar um beijo no ar pro palco, formar coração com as mãos, enxugar lágrima, cantarolar suavemente);',
    '  3) Movimento suave e realista da câmera (coerente com o cameraId ou movimento orgânico do B-roll);',
    '  4) Iluminação, textura natural de pele, fotografia cinematográfica 35mm fotorrealista, sem pessoas extras.',
    '',
    '=== CONCEITO DO SHOW ===',
    `Título: ${workspace.plan.concept.title}`,
    `Local / Palco: ${workspace.plan.concept.venue}`,
    `Atmosfera: ${workspace.plan.concept.atmosphere}`,
    `Figurino e Microfone: ${workspace.plan.concept.wardrobeSummary}`,
    `Banda: ${workspace.plan.concept.bandLineup}`,
    `Paleta de luz: ${workspace.plan.concept.lightingPalette}`,
    ...formatArtistCastForPrompt(workspace.artistCast, secondaryCast),
    ...(stageMasterRef?.prompt ? [`Descrição exata do Palco com Todos aprovado: ${stageMasterRef.prompt}`] : []),
    ...(workspace.plan.concept.userBrief ? [`Briefing do diretor: ${workspace.plan.concept.userBrief}`] : []),
    ...(input.extraNotes?.trim() ? [`Observações extras para esta direção: ${input.extraNotes.trim()}`] : []),
    '',
    '=== REFERÊNCIAS DO SHOW (use os IDs exatos em referenceIds) ===',
    refsText,
    '',
    '=== MAPA MUSICAL E LETRA COMPLETA ===',
    summarizeMusicForPrompt(
      musicPlan,
      projectMeta,
      isDuet
        ? {
            isDuet: true,
            primarySingerName,
            secondarySingerName,
            cutVocalAssignments: effectiveCutVocalAssignments,
          }
        : null,
    ),
    ...formatNeuralPromptSection(neural),
    ...(localCinemaPlan?.compactPromptBrief
      ? [
          '',
          '=== DIREÇÃO CINEMATOGRÁFICA LOCAL (ATLAS NEURAL — ÍNDICE DE MEMÓRIAS & VARIEDADE) ===',
          'Aplique as técnicas selecionadas abaixo adaptando 100% à continuidade física, rosto, banda, microfone e Palco com Todos deste show (sem copiar elementos das fotos originais):',
          localCinemaPlan.compactPromptBrief,
        ]
      : []),
    '',
    '=== CADERNO DE INSPIRAÇÕES FRESCAS E DINÂMICAS DESTE SHOW (REALISMO DE SHOW AO VIVO & ANTI-CLICHÊ) ===',
    freshInspirations.promptBrief,
    ...(history.summary ? ['', '=== SHOWS ANTERIORES DESTE ARTISTA (NÃO REPETIR AS MESMAS CENAS) ===', history.summary] : []),
    '',
    'Responda SOMENTE com JSON válido usando EXATAMENTE estas chaves em cada item:',
    '{"showArcSummary":"resumo em português do arco do show","stageBlockingSummary":"mapa fixo em PT: onde fica cada cantor, cada músico da banda da esquerda para a direita e o fundo oficial do palco","ltxReferenceSheet":{"leftSinger":"English continuity summary of primary singer look/tattoos/features","leftCoSinger":"English continuity summary of secondary singer look/tattoos/features (or empty string if solo)","topRightBand":"English continuity summary of each official band member and instrument","bottomRightStage":"English continuity summary of the approved stage/venue/lighting","audioLine":"genre, mood, vocal timbre and real instruments of this song in English"},"cameraRig":[{"id":"CAM 1","name":"Frontal Fechada","lensAndFraming":"80mm eye-level tight chest-up shot","angleAndBackground":"English description of exact camera position and only 1-2 immediate center-back musicians in soft bokeh behind shoulders (outer band wings cropped outside frame)"}],"layerA":[{"cutNumber":1,"vocalist":"primary|secondary|both|instrumental","cameraId":"CAM 1","framing":"Tight chest-up close-up (80mm)","cameraAngle":"Eye-level front on stage","cameraMotion":"Smooth push-in","performerAction":"ação viva e humana do(s) cantor(es) e banda em PT","stageState":"posição exata no palco em PT (idêntica ao mapa fixo)","lightingCue":"iluminação exata em PT","referenceIds":["..."],"imagePrompt":"English photorealistic first-frame prompt from this exact fixed camera station...","videoPrompt":"Single continuous live concert shot motion prompt in English present tense for single-frame LTX-2.3 IA2V (where/who in this shot -> chronological action with precise lip-sync kinematics if vocal, or closed silent lips if instrumental -> smooth organic camera motion -> lighting & realistic 35mm footage; NEVER mention reference sheet, CharacterSheet, Left, Top Right, Bottom Right, split screen, or audio line)"}],"layerB":[{"startSec":12.0,"endSec":16.0,"kind":"guitar_solo|band_interaction|audience_singing|fan_reaction|stage_wide|lighting_beat|instrument_close","title":"Título curto em PT","actionDescription":"ação em PT","cameraMotion":"movimento de câmera","stageStateSync":"estado do palco sincronizado","lightingCueSync":"iluminação sincronizada","engine":"comfy_music_broll|atlas_flow","referenceIds":["..."],"imagePrompt":"English photorealistic first-frame prompt...","videoPrompt":"Single continuous live concert shot motion prompt in English present tense (where/who -> for audience_singing: fans singing along passionately with open expressive mouths, NEVER closed silent lips; for fan_reaction: spontaneous natural human expressions/gestures like waving, blowing a kiss, smiling, cheering; for band/instrument/lighting: musicians playing rhythmically on beat with closed silent lips -> camera -> lighting & realistic 35mm footage; NEVER mention reference sheet, CharacterSheet, Left, Top Right, Bottom Right, or audio line)"}]}',
  ].join('\n')

  const data = await callDirectorAi(
    input.provider,
    prompt,
    'live-director-direction.json',
    DIRECTION_RESPONSE_SCHEMA,
    deps,
    directionVisionInputs,
  )
  if (neural.enabled && neural.accountId) {
    recordExternalPlanningCallMetric(neural.accountId, null)
  }
  const rawA = Array.isArray(data.layerA) ? data.layerA : []
  const rawB = Array.isArray(data.layerB) ? data.layerB : []
  const rawSheet = (data.ltxReferenceSheet && typeof data.ltxReferenceSheet === 'object'
    ? data.ltxReferenceSheet
    : {}) as Record<string, unknown>
  const cast = workspace.artistCast
  const defaultLeftSinger = [
    cast?.stageName ? `${cast.stageName}` : 'the lead singer',
    cast?.immutableTraits,
    cast?.distinctiveMarks ? `permanent tattoos/marks: ${cast.distinctiveMarks}` : '',
    workspace.plan.concept.wardrobeSummary ? `wearing ${workspace.plan.concept.wardrobeSummary}` : '',
  ]
    .filter(Boolean)
    .join(', ')
    .slice(0, 700)
  const defaultLeftCoSinger = secondaryCast
    ? [
        `${secondaryCast.stageName}`,
        secondaryCast.immutableTraits,
        secondaryCast.distinctiveMarks ? `permanent tattoos/marks: ${secondaryCast.distinctiveMarks}` : '',
        workspace.plan.concept.wardrobeSummary ? `wearing coordinated duet outfit (${workspace.plan.concept.wardrobeSummary})` : '',
      ]
        .filter(Boolean)
        .join(', ')
        .slice(0, 700)
    : ''
  const defaultTopRightBand = hasBand
    ? (workspace.plan.concept.bandLineup || 'the complete official live backing band in coordinated concert outfits playing their assigned instruments').slice(0, 800)
    : ''
  const defaultBottomRightStage = [
    workspace.plan.concept.venue,
    workspace.plan.concept.lightingPalette ? `lighting: ${workspace.plan.concept.lightingPalette}` : '',
  ]
    .filter(Boolean)
    .join('; ')
    .slice(0, 700)
  const defaultAudioLine = [
    cast?.musicalStyleNotes || 'emotional live concert song',
    musicPlan.bpm ? `around ${Math.round(musicPlan.bpm)} BPM` : '',
    isDuet
      ? hasBand
        ? 'with expressive duet vocals and full live band'
        : 'with expressive duet vocals'
      : hasBand
        ? 'with expressive lead vocals and full live band'
        : 'with expressive lead vocals',
  ]
    .filter(Boolean)
    .join(', ')
    .slice(0, 260)

  const parsedLeftCoSinger = String(rawSheet.leftCoSinger ?? rawSheet.left_co_singer ?? '').trim().slice(0, 800) || defaultLeftCoSinger
  const ltxReferenceSheet: LiveDirectorLtxReferenceSheet = {
    leftSinger: String(rawSheet.leftSinger ?? rawSheet.left_singer ?? '').trim().slice(0, 800) || defaultLeftSinger,
    ...(parsedLeftCoSinger ? { leftCoSinger: parsedLeftCoSinger } : {}),
    topRightBand: String(rawSheet.topRightBand ?? rawSheet.top_right_band ?? '').trim().slice(0, 900) || defaultTopRightBand,
    bottomRightStage: String(rawSheet.bottomRightStage ?? rawSheet.bottom_right_stage ?? '').trim().slice(0, 800) || defaultBottomRightStage,
    audioLine:
      String(rawSheet.audioLine ?? rawSheet.audio_line ?? '')
        .trim()
        .replace(/^the audio is the song:\s*/i, '')
        .replace(/\.+$/, '')
        .slice(0, 280) || defaultAudioLine,
  }
  const rawRig = Array.isArray(data.cameraRig) ? data.cameraRig : []
  const parsedCameraRig: LiveDirectorCameraStation[] = rawRig
    .slice(0, 7)
    .map((entry, idx) => {
      const rec = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
      const id = String(rec.id ?? `CAM ${idx + 1}`).trim().toUpperCase().slice(0, 24)
      const name = String(rec.name ?? `Câmera ${idx + 1}`).trim().slice(0, 80)
      const lensAndFraming = String(rec.lensAndFraming ?? rec.lens ?? rec.framing ?? '50mm eye-level').trim().slice(0, 160)
      const angleAndBackground = String(rec.angleAndBackground ?? rec.background ?? rec.angle ?? '').trim().slice(0, 320)
      if (!angleAndBackground && !name) return null
      return { id, name, lensAndFraming, angleAndBackground: angleAndBackground || name }
    })
    .filter((c): c is LiveDirectorCameraStation => Boolean(c))

  const cameraRig: LiveDirectorCameraStation[] =
    parsedCameraRig.length >= 3
      ? parsedCameraRig
      : isDuet
        ? [
            {
              id: 'CAM 1',
              name: 'Plano Duplo Fechado (Dueto)',
              lensAndFraming: '80mm eye-level tight chest-up two-shot framing both singers from upper chest to just above heads with large sharp faces',
              angleAndBackground: `Close front-center telephoto facing duet: ${primarySingerName} viewer-left and ${secondarySingerName} viewer-right${hasBand ? ', soft center-back bokeh behind shoulders (outer band wings cropped outside frame)' : ''}, ${workspace.plan.concept.venue}`,
            },
            {
              id: 'CAM 2',
              name: `Close 3/4 · ${primarySingerName}`,
              lensAndFraming: `85mm tight chest-up 3/4 shot focused cleanly on ${primarySingerName} (viewer-left mark, large sharp face and eyes)`,
              angleAndBackground: `Angled onto ${primarySingerName} on viewer-left front mark with 1-2 background musicians in creamy bokeh (${secondarySingerName} outside crop)`,
            },
            {
              id: 'CAM 3',
              name: `Close 3/4 · ${secondarySingerName}`,
              lensAndFraming: `85mm tight chest-up 3/4 shot focused cleanly on ${secondarySingerName} (viewer-right mark, large sharp face and eyes)`,
              angleAndBackground: `Angled onto ${secondarySingerName} on viewer-right front mark with 1-2 background musicians in creamy bokeh (${primarySingerName} outside crop)`,
            },
            {
              id: 'CAM 4',
              name: 'Close Íntimo 105mm',
              lensAndFraming: '105mm tight emotional head-and-shoulders close-up on the active singer’s face, eyes, and microphone',
              angleAndBackground: 'Tight front-slight-angle close-up on the active singer at their locked mark with stage lighting and venue backdrop in creamy bokeh',
            },
            {
              id: 'CAM 5',
              name: 'Boca do Palco 35mm (Uso Raro)',
              lensAndFraming: '35mm front-row medium-wide shot framing singers and stage closely (instrumental only, never LipSync)',
              angleAndBackground: `Close front-row stage view matching Palco com Todos: ${primarySingerName} on viewer-left and ${secondarySingerName} on viewer-right${hasBand ? ', official band clearly visible playing behind in fixed positions' : ''}, tight first-row silhouettes in soft foreground`,
            },
            {
              id: 'CAM 6',
              name: 'Banda de Perto / Diagonal Comprimida 85mm',
              lensAndFraming: '75–85mm close on-stage camera for band instrumentals, or compressed oblique 85mm chest-up two-shot bringing both singers’ faces large and close',
              angleAndBackground: `On-stage close angle to ${hasBand ? 'official band musicians actively playing in instrumentals, or 35–40° compressed chest-up duet angle keeping outer band wings cropped off-frame' : 'both singers close chest-up with warm concert lighting'}`,
            },
          ]
        : [
            {
              id: 'CAM 1',
              name: 'Frontal Fechada (Peito/Ombros)',
              lensAndFraming: '80mm eye-level tight chest-up medium close-up, singer center from upper chest to just above head with large sharp face',
              angleAndBackground: `Close front-center telephoto facing stage: singer at locked center mark${hasBand ? ', 1-2 immediate center-back musicians in soft f/2.0 bokeh (outer wings outside crop)' : ''}, ${workspace.plan.concept.venue}`,
            },
            {
              id: 'CAM 2',
              name: 'Close 3/4 Esquerda',
              lensAndFraming: '85mm tight chest-up 3/4 shot from 35° viewer-left with sharp eyes and mouth',
              angleAndBackground: `Angled from viewer-left looking slightly right across singer: 1-2 stage-right musicians and right side of stage backdrop in creamy bokeh`,
            },
            {
              id: 'CAM 3',
              name: 'Close 3/4 Direita',
              lensAndFraming: '85mm tight chest-up 3/4 shot from 35° viewer-right with sharp eyes and mouth',
              angleAndBackground: `Angled from viewer-right looking slightly left across singer: 1-2 stage-left musicians and left side of stage backdrop in creamy bokeh`,
            },
            {
              id: 'CAM 4',
              name: 'Close Íntimo 105mm',
              lensAndFraming: '105mm tight emotional head-and-shoulders close-up on face, eyes, and microphone',
              angleAndBackground: `Tight front-slight-angle close-up on singer at locked mark with stage lighting and venue backdrop in creamy bokeh`,
            },
            {
              id: 'CAM 5',
              name: 'Boca do Palco 35mm (Uso Raro)',
              lensAndFraming: '35mm front-row medium-wide shot framing singer and band closely (instrumental only, never LipSync)',
              angleAndBackground: `Close front-row stage view matching Palco com Todos: singer at center mark${hasBand ? ', official band clearly visible playing behind in fixed positions' : ''}, tight first-row silhouettes in soft foreground`,
            },
            {
              id: 'CAM 6',
              name: 'Banda de Perto / Lateral de Palco',
              lensAndFraming: '50–85mm dynamic close-to-medium on-stage camera focused closely on band musicians and close stage energy',
              angleAndBackground: `On-stage side angle close to ${hasBand ? 'official band musicians actively playing their instruments with stage lights flaring behind' : 'the singer on stage with warm concert lighting'}`,
            },
          ]
  const cameraById = new Map(cameraRig.map((c) => [c.id.toUpperCase(), c]))
  const closeBandCamera =
    findCloseBandCamera(cameraRig) ??
    cameraRig.find((c) => !isLiveDirectorDistantWideCamera(c)) ??
    cameraRig[0]
  const closeVocalCameras = cameraRig.filter((c) => !isLiveDirectorDistantWideCamera(c))
  const vocalFallbackPool = closeVocalCameras.length > 0 ? closeVocalCameras : cameraRig

  const byCut = new Map<number, Record<string, unknown>>()
  for (const entry of rawA) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const cutNum = Number(rec.cutNumber ?? rec.cut_number ?? rec.sceneNumber)
    if (Number.isInteger(cutNum) && cutNum >= 1 && !byCut.has(cutNum)) byCut.set(cutNum, rec)
  }

  // Normalização determinística 1-para-1 na Camada A: garante cobertura 100% contínua, mesa multicâmera e trava física.
  const nextCutVocalAssignments: Record<number, LiveDirectorVocalistSlot> = { ...effectiveCutVocalAssignments }
  const layerA: LiveDirectorLayerAScene[] = musicPlan.cuts.map((cut, cutIdx) => {
    const rec = byCut.get(cut.sceneNumber) ?? {}
    const explicitVocalist = effectiveCutVocalAssignments[cut.sceneNumber]
    const aiVocalist = normalizeVocalistSlot(rec.vocalist ?? rec.singerSlot ?? rec.singer)
    const vocalist: LiveDirectorVocalistSlot = !cut.requiresLipSync
      ? 'instrumental'
      : !isDuet
        ? 'primary'
        : explicitVocalist && explicitVocalist !== 'instrumental'
          ? explicitVocalist
          : aiVocalist && aiVocalist !== 'instrumental'
            ? aiVocalist
            : 'primary'
    if (isDuet && cut.requiresLipSync) {
      nextCutVocalAssignments[cut.sceneNumber] = vocalist
    }
    const rawCamId = String(rec.cameraId ?? rec.camera_id ?? rec.camera ?? '').trim().toUpperCase()
    const pickCloseVocalFallback = () =>
      isDuet
        ? vocalist === 'both'
          ? vocalFallbackPool[0]
          : vocalist === 'secondary'
            ? vocalFallbackPool[Math.min(2, vocalFallbackPool.length - 1)]
            : vocalFallbackPool[Math.min(1, vocalFallbackPool.length - 1)]
        : vocalFallbackPool[cutIdx % Math.min(4, vocalFallbackPool.length)]
    const candidateCamera = cameraById.get(rawCamId)
    // Proteção determinística: jamais permite câmera geral/distante (ex.: CAM 5 24–28mm) num corte vocal LipSync!
    const assignedCamera =
      (candidateCamera && !(cut.requiresLipSync && isLiveDirectorDistantWideCamera(candidateCamera))
        ? candidateCamera
        : cut.requiresLipSync
          ? pickCloseVocalFallback()
          : closeBandCamera) ?? cameraRig[0]
    const pickedRefs = Array.isArray(rec.referenceIds)
      ? rec.referenceIds
          .map(String)
          .filter((id) => refIds.has(id) && !(stageMasterRef && id === venueOnlyRef?.id))
      : []
    const finalRefs = pickedRefs.length > 0 ? pickedRefs : defaultRefsForLayerA(refs, cut.requiresLipSync, vocalist)
    const fallbackMic =
      micRig === 'stand_fixed'
        ? 'singing into the custom microphone mounted on a fixed stage stand'
        : 'singing into the custom wireless handheld microphone in hand (no mic stand)'
    const fallbackInst =
      singerInstrument === 'acoustic_guitar'
        ? ' playing acoustic guitar on a leather strap'
        : singerInstrument === 'electric_guitar'
          ? ' playing electric guitar on a strap'
          : ' (vocals only, no guitar)'
    const activeWhoEn =
      !isDuet
        ? 'expressive lead singer'
        : vocalist === 'both'
          ? `${primarySingerName} (viewer-left) and ${secondarySingerName} (viewer-right) singing together in live duet`
          : vocalist === 'secondary'
            ? `${secondarySingerName} (featured co-singer)`
            : `${primarySingerName} (primary singer)`
    const rawImg =
      String(rec.imagePrompt ?? rec.image_prompt ?? '').trim() ||
      `Photorealistic live concert still on the approved stage (${workspace.plan.concept!.venue}), ${cut.requiresLipSync ? `${activeWhoEn} ${fallbackMic}${fallbackInst}, clear face for lipsync` : 'dynamic close-to-medium on-stage shot of the official band musicians actively playing their instruments with expressive energy'}${hasBand ? ', official band members actively playing on the stage deck behind in their exact approved master-stage positions (never unmanned instruments)' : ''}, ${workspace.plan.concept!.lightingPalette}, cinematic 35mm film photography.`
    const cutContinuity: LiveDirectorContinuityContext = {
      ...continuity,
      requiresLipSync: cut.requiresLipSync,
      ...(isDuet ? { activeVocalist: vocalist } : {}),
    }
    const safeImg = applyLiveDirectorContinuityLock(rawImg, cutContinuity, 'stage_required', assignedCamera)
    const rawTargetVideo =
      String(rec.videoPrompt ?? rec.video_prompt ?? '').trim() ||
      `On the approved concert stage (${workspace.plan.concept!.venue}), ${cut.requiresLipSync ? (isDuet && vocalist === 'both' ? `${primarySingerName} and ${secondarySingerName} sing together with power and emotion into their custom microphones` : `${isDuet && vocalist === 'secondary' ? secondarySingerName : isDuet ? primarySingerName : 'the lead singer'} sings with power and emotion into the custom microphone`) : 'the musicians perform live to the rhythm of the song with natural hand motion and closed silent lips (no singing)'}.${hasBand && cut.requiresLipSync ? ' Behind on the stage deck, the backing band musicians play steadily on beat; no extra people appear on stage.' : ''} The camera moves with ${String(rec.cameraMotion ?? rec.camera_motion ?? 'a steady eye-level slow push in').trim()}. Realistic, sharp, photorealistic 35mm live concert footage with natural skin texture.`
    const videoPrompt = assembleLiveDirectorLtxPrompt(ltxReferenceSheet, rawTargetVideo, {
      requiresLipSync: cut.requiresLipSync,
      hasBand,
      vocalist,
      isDuet,
      primarySingerName: isDuet ? primarySingerName : undefined,
      secondarySingerName: isDuet ? secondarySingerName : undefined,
    })
    return {
      id: `layerA-${cut.sceneNumber}`,
      cutNumber: cut.sceneNumber,
      startSec: cut.editStartSec,
      endSec: cut.editEndSec,
      durationSec: cut.editDurationSec,
      section: cut.section || cut.label,
      intervalClass: cut.intervalClass,
      requiresLipSync: cut.requiresLipSync,
      ...(isDuet ? { vocalist } : {}),
      lyricExcerpt: cut.editorialLyricExcerpt || '',
      cameraId: assignedCamera?.id,
      framing: String(rec.framing ?? assignedCamera?.lensAndFraming ?? (cut.requiresLipSync ? 'Medium close-up' : 'Medium close-up on band')).trim().slice(0, 120),
      cameraAngle: String(rec.cameraAngle ?? rec.camera_angle ?? assignedCamera?.name ?? 'Eye-level front-angle').trim().slice(0, 120),
      cameraMotion: String(rec.cameraMotion ?? rec.camera_motion ?? 'Subtle handheld tracking').trim().slice(0, 160),
      performerAction: String(rec.performerAction ?? rec.performer_action ?? (cut.requiresLipSync ? 'Cantando com expressão conectada à letra' : 'Performance instrumental no palco')).trim().slice(0, 320),
      stageState: String(
        rec.stageState ??
          rec.stage_state ??
          (isDuet
            ? `${primarySingerName} à esquerda e ${secondarySingerName} à direita no palco, banda nas posições aprovadas`
            : 'Cantor(a) no centro do palco, banda nas posições aprovadas'),
      )
        .trim()
        .slice(0, 320),
      lightingCue: String(rec.lightingCue ?? rec.lighting_cue ?? workspace.plan.concept!.lightingPalette).trim().slice(0, 240),
      referenceIds: finalRefs,
      imagePrompt: safeImg.slice(0, 3800),
      videoPrompt: videoPrompt.slice(0, 4200),
      audioSource: 'original_master',
      frameStatus: 'pending',
      approved: false,
    }
  })

  // Normalização determinística da Camada B: limita ao master, evita overlap entre B-rolls e sincroniza luz/palco.
  const rawParsedB: LiveDirectorLayerBScene[] = []
  for (const entry of rawB) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const startSec = Math.max(0, Math.min(musicPlan.durationSec, Number(rec.startSec ?? rec.start_sec)))
    const endSec = Math.max(startSec, Math.min(musicPlan.durationSec, Number(rec.endSec ?? rec.end_sec)))
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec - startSec < 1) continue
    const rawTitle = String(rec.title ?? rec.name ?? '').trim()
    const rawAction = String(rec.actionDescription ?? rec.action_description ?? rec.action ?? rec.description ?? '').trim()
    const rawImgInput = String(rec.imagePrompt ?? rec.image_prompt ?? '').trim()
    const rawVidInput = String(rec.videoPrompt ?? rec.video_prompt ?? '').trim()
    const kind = normalizeBrollKind(rec.kind ?? rec.type, `${rawTitle} ${rawAction} ${rawImgInput} ${rawVidInput}`)
    const underlying = layerA.find((a) => a.endSec > startSec && a.startSec < endSec) ?? layerA[0]
    const pickedRefs = Array.isArray(rec.referenceIds)
      ? rec.referenceIds
          .map(String)
          .filter((id) => refIds.has(id) && !(stageMasterRef && id === venueOnlyRef?.id))
      : []
    const rawImg =
      rawImgInput ||
      `Photorealistic live concert ${LIVE_DIRECTOR_BROLL_LABELS[kind].toLowerCase()}, ${workspace.plan.concept!.venue}, matching ${underlying?.lightingCue ?? workspace.plan.concept!.lightingPalette}, cinematic 35mm concert film.`
    const brollGeometry = classifyLiveDirectorCrowdGeometry({
      kind,
      imagePrompt: rawImg,
      actionDescription: rawAction,
    })
    const stageExcludedRefIds =
      brollGeometry === 'reverse_angle_faces'
        ? new Set(
            refs
              .filter(
                (r) =>
                  r.role === 'stage' ||
                  r.role === 'venue' ||
                  r.role === 'band' ||
                  r.role === 'singer' ||
                  r.role === 'co_singer' ||
                  r.role === 'microphone',
              )
              .map((r) => r.id),
          )
        : null
    const finalRefs =
      brollGeometry === 'reverse_angle_faces'
        ? pickedRefs.filter((id) => !stageExcludedRefIds?.has(id))
        : pickedRefs.length > 0
          ? pickedRefs
          : defaultRefsForLayerB(refs, kind)
    const safeImg = applyLiveDirectorContinuityLock(rawImg, continuity, 'broll', null, {
      kind,
      actionDescription: rawAction,
      venue: workspace.plan.concept!.venue,
      lightingPalette: String(rec.lightingCueSync ?? rec.lighting_cue_sync ?? underlying?.lightingCue ?? workspace.plan.concept!.lightingPalette).trim(),
    })
    const engine = normalizeEngine(rec.engine)
    const audioSource: LiveDirectorAudioSource =
      engine === 'comfy_music_broll' ? 'instrumental_no_vocals' : 'none'
    rawParsedB.push({
      id: `layerB-${randomUUID().slice(0, 8)}`,
      index: 0,
      startSec: Math.round(startSec * 100) / 100,
      endSec: Math.round(endSec * 100) / 100,
      durationSec: Math.round((endSec - startSec) * 100) / 100,
      kind,
      title: (rawTitle || LIVE_DIRECTOR_BROLL_LABELS[kind]).slice(0, 120),
      actionDescription: rawAction.slice(0, 360),
      cameraMotion: String(rec.cameraMotion ?? rec.camera_motion ?? 'Dynamic concert camera sweep').trim().slice(0, 160),
      stageStateSync: String(rec.stageStateSync ?? rec.stage_state_sync ?? underlying?.stageState ?? '').trim().slice(0, 320),
      lightingCueSync: String(rec.lightingCueSync ?? rec.lighting_cue_sync ?? underlying?.lightingCue ?? workspace.plan.concept!.lightingPalette).trim().slice(0, 240),
      engine,
      audioSource,
      referenceIds: finalRefs,
      imagePrompt: safeImg.slice(0, 3800),
      videoPrompt: assembleLiveDirectorLtxPrompt(
        ltxReferenceSheet,
        rawVidInput ||
          (kind === 'audience_singing'
            ? `Reverse angle from the concert stage looking into the audience (${workspace.plan.concept!.venue}), ${rawAction || 'fans singing along passionately to the chorus with open expressive mouths, swaying heads, and raised arms under the stage light'}. Realistic, sharp, photorealistic 35mm live concert footage.`
            : kind === 'fan_reaction'
              ? `Reverse angle from the concert stage looking into the audience (${workspace.plan.concept!.venue}), ${rawAction || 'fans smiling warmly and reacting spontaneously to the live performance under concert stage light'}. Realistic, sharp, photorealistic 35mm live concert footage.`
              : `On the approved concert venue (${workspace.plan.concept!.venue}), ${rawAction || LIVE_DIRECTOR_BROLL_LABELS[kind].toLowerCase()}, moving rhythmically on beat with closed silent lips (no singing). Realistic, sharp, photorealistic 35mm live concert footage.`),
        { requiresLipSync: false, hasBand, brollKind: kind },
      ).slice(0, 4200),
      frameStatus: 'pending',
      approved: false,
    })
  }

  rawParsedB.sort((a, b) => a.startSec - b.startSec)
  const layerB: LiveDirectorLayerBScene[] = []
  let lastEndB = 0
  for (const scene of rawParsedB) {
    const start = Math.max(scene.startSec, lastEndB)
    const end = scene.endSec
    if (end - start < 1) continue
    layerB.push({
      ...scene,
      index: layerB.length + 1,
      startSec: Math.round(start * 100) / 100,
      endSec: Math.round(end * 100) / 100,
      durationSec: Math.round((end - start) * 100) / 100,
    })
    lastEndB = end
  }

  const validation = validateLiveDirectionPlan(musicPlan.durationSec, layerA, layerB, refIds, continuity, cameraRig)
  const latestPlan = readPersistedPlan(input.projectId, deps) ?? workspace.plan
  // Remove mapeamentos antigos de Camada A/B ao regerar a direção para não reaproveitar frames v1 velhos.
  const keptRefBatchMaps = (latestPlan.flowLinks.batchMaps ?? [])
    .map((m) => ({ ...m, items: m.items.filter((item) => item.target === 'ref') }))
    .filter((m) => m.items.length > 0)
  const draftPlan: LiveDirectorProjectPlan = {
    ...latestPlan,
    trackId: input.trackId,
    trackName: musicPlan.trackName,
    durationSec: musicPlan.durationSec,
    bpm: musicPlan.bpm,
    musicPlanId: musicPlan.id,
    musicFingerprint: musicPlan.sourceFingerprint,
    ...(isDuet ? { cutVocalAssignments: nextCutVocalAssignments } : {}),
    flowLinks: {
      ...latestPlan.flowLinks,
      batchMaps: keptRefBatchMaps,
    },
    direction: {
      generatedAt: new Date().toISOString(),
      provider: input.provider,
      showArcSummary: String(data.showArcSummary ?? 'Direção completa do show em duas camadas sincronizadas.').trim().slice(0, 1400),
      stageBlockingSummary: String(data.stageBlockingSummary ?? '').trim().slice(0, 800) || undefined,
      cameraRig,
      ltxReferenceSheet,
      neuralMemoriesUsed: neural.count,
      antiRepetitionNote:
        history.count > 0
          ? `Consultados ${history.count} show(s) anteriores deste artista${freshInspirations.avoidedRecentlyUsed.length > 0 ? `; evitados ${freshInspirations.avoidedRecentlyUsed.length} motivo(s) recentes` : ''} e injetadas ${freshInspirations.selected.length} inspirações frescas.`
          : `Primeiro show registrado deste artista no Live Director · ${freshInspirations.selected.length} inspirações frescas aplicadas.`,
      approved: false,
      layerA,
      layerB,
      validation,
    },
  }
  // Trava determinística final (0 tokens): se a IA ainda escapou com algum corte LipSync waist-up/50–55mm/banda toda de ponta a ponta,
  // aproxima automaticamente para peito/ombros para cima (75–105mm) antes mesmo de enviar ao Flow!
  const autoTightened = tightenLiveDirectionForLipSync(draftPlan, {
    includeApproved: true,
    primarySingerName: workspace.artistCast?.stageName,
    secondarySingerName: secondaryCast?.stageName,
  })
  const updated = writePersistedPlan(autoTightened.plan, deps)
  return { ...workspace, plan: updated }
}

export async function refineLiveDirectorScene(
  input: LiveDirectorRefineSceneInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  return runLiveDirectorTrackedTask({
    projectId: input.projectId,
    kind: 'refine',
    busyKey: 'refine',
    label: 'Ajustando cena selecionada com IA…',
    run: () => refineLiveDirectorSceneImpl(input, deps),
    summarize: () => 'Cena ajustada cirurgicamente sem alterar o restante do show.',
  })
}

async function refineLiveDirectorSceneImpl(
  input: LiveDirectorRefineSceneInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  const workspace = await getLiveDirectorWorkspace(input.projectId, deps)
  const direction = workspace.plan.direction
  if (!direction) throw new Error('Gere a direção do show antes de ajustar uma cena isolada.')
  const instruction = input.instruction.trim()
  if (!instruction) throw new Error('Descreva o ajuste desejado para esta cena.')

  const concept = workspace.plan.concept
  const refIds = new Set(workspace.plan.references.map((r) => r.id))
  const secondaryCast = workspace.secondaryArtistCast ?? null
  const isDuet = Boolean(secondaryCast || workspace.plan.secondaryChannelId || workspace.plan.references.some((r) => r.role === 'co_singer'))
  const continuity = resolveContinuityContext(workspace.plan, workspace.artistCast, secondaryCast)
  const neural = await readNeuralMemoriesForShow(
    input.projectId,
    workspace.plan.channelId,
    deps,
    workspace.plan.secondaryChannelId ?? null,
  )
  const maybeCaptureRefineCandidate = async (layerLabel: string) => {
    if (instruction.length < 18) return
    const isErrorFix = isAntiErrorMemory('Ajuste de direção', instruction, instruction)
    const slug = createHash('sha256').update(normalizeNameToken(instruction)).digest('hex').slice(0, 12)
    if (neural.enabled && neural.accountId) {
      try {
        recordCinematographyDecisionFeedback(neural.accountId, {
          expectedAccountId: neural.accountId,
          projectId: input.projectId,
          channelId: workspace.plan.channelId,
          decision: 'replaced',
          // Ajuste cirúrgico em uma cena isolada é registrado como correção pontual (ou regra do projeto se for erro crítico),
          // evitando alterar indiscriminadamente todo o sistema com uma única correção.
          tier: isErrorFix ? 'project_rule' : 'one_off_correction',
          note: `[${layerLabel}] ${instruction.slice(0, 220)}`,
        })
      } catch {
        /* feedback best-effort */
      }
    }
    await captureLiveDirectorLearningCandidate(
      {
        projectId: input.projectId,
        channelId: workspace.plan.channelId,
        scope: workspace.plan.channelId ? 'artist' : 'project',
        category: isErrorFix ? 'Erro evitado' : 'Ajuste de direção',
        title: `${isErrorFix ? 'Evitar: ' : 'Ajuste (' + layerLabel + '): '}${instruction.slice(0, 80)}`,
        text: instruction,
        sourceRefId: `live_director_refine:${input.projectId}:${slug}`,
      },
      deps,
    )
  }
  const buildRefineVisionInputs = (sceneFramePath?: string | null): LiveDirectorVisionInput[] => {
    const list: LiveDirectorVisionInput[] = []
    const stageRef = workspace.plan.references.find((r) => r.role === 'stage' && r.filePath)
    if (stageRef?.filePath) {
      list.push({ label: 'Palco com Todos aprovado (mapa espacial mestre)', filePath: stageRef.filePath })
    }
    if (sceneFramePath) {
      list.push({ label: 'Frame atual desta cena (para ajuste cirúrgico)', filePath: sceneFramePath })
    }
    const singerRef = workspace.plan.references.find((r) => r.role === 'singer' && r.filePath)
    if (singerRef?.filePath) {
      list.push({ label: 'Singer 1 Look CharacterSheet aprovado', filePath: singerRef.filePath })
    } else if (workspace.artistCast?.characterSheetPath || workspace.artistCast?.primaryPhotoPath) {
      list.push({
        label: `CharacterSheet oficial do cantor 1 (${workspace.artistCast.stageName})`,
        filePath: (workspace.artistCast.characterSheetPath || workspace.artistCast.primaryPhotoPath)!,
      })
    }
    const coSingerRef = workspace.plan.references.find((r) => r.role === 'co_singer' && r.filePath)
    if (coSingerRef?.filePath) {
      list.push({ label: 'Singer 2 (Dueto) Look CharacterSheet aprovado', filePath: coSingerRef.filePath })
    } else if (secondaryCast?.characterSheetPath || secondaryCast?.primaryPhotoPath) {
      list.push({
        label: `CharacterSheet oficial do cantor 2 (${secondaryCast.stageName})`,
        filePath: (secondaryCast.characterSheetPath || secondaryCast.primaryPhotoPath)!,
      })
    }
    const bandRef = workspace.plan.references.find((r) => r.role === 'band' && r.filePath)
    if (bandRef?.filePath) {
      list.push({ label: 'Band Look CharacterSheet aprovado', filePath: bandRef.filePath })
    }
    const micRef = workspace.plan.references.find((r) => r.role === 'microphone' && r.filePath)
    if (micRef?.filePath) {
      list.push({ label: 'Microfone personalizado aprovado', filePath: micRef.filePath })
    }
    if (neural.negativeVisionExamples.length > 0) {
      list.push(...neural.negativeVisionExamples)
    }
    return list
  }
  const sheetContext = direction.ltxReferenceSheet
    ? [
        'Continuidade visual fixa deste show (NÃO contradizer e NUNCA mencionar "reference sheet", "Left", "Top Right", "Bottom Right" no videoPrompt):',
        `- Cantor 1: ${direction.ltxReferenceSheet.leftSinger}`,
        ...(direction.ltxReferenceSheet.leftCoSinger ? [`- Cantor 2 (Dueto): ${direction.ltxReferenceSheet.leftCoSinger}`] : []),
        ...(direction.ltxReferenceSheet.topRightBand ? [`- Banda: ${direction.ltxReferenceSheet.topRightBand}`] : []),
        `- Palco: ${direction.ltxReferenceSheet.bottomRightStage}`,
      ]
    : []

  if (input.layer === 'A') {
    const idx = direction.layerA.findIndex((s) => s.id === input.sceneId)
    if (idx < 0) throw new Error('Cena da Camada A não encontrada.')
    const scene = direction.layerA[idx]!
    const prev = idx > 0 ? direction.layerA[idx - 1] : null
    const next = idx < direction.layerA.length - 1 ? direction.layerA[idx + 1] : null

    const rigSummaryLines =
      (direction.cameraRig ?? []).length > 0
        ? [
            'Mesa de câmeras fixas deste show (você PODE e DEVE trocar "cameraId" se o pedido mudar a distância/enquadramento, por exemplo saindo de Plano Geral/longe para perto no cantor ou banda, ou usar "" para um ângulo livre de close na banda/plateia):',
            ...(direction.cameraRig ?? []).map((c) => `  - ${c.id} (${c.name}): ${c.lensAndFraming} — ${c.angleAndBackground}`),
          ]
        : []

    const prompt = [
      'Ajuste CIRÚRGICO de uma única cena da Camada A (100% LipSync / Performance) de um show ao vivo.',
      'NÃO altere a duração nem o tempo da cena. Preserve 100% da identidade real do cantor, banda, figurino e palco vistos nas imagens anexadas — NÃO invente nada fora delas.',
      `TRAVA DE MICROFONE: ${LIVE_DIRECTOR_MIC_RIG_LABELS[continuity.micRig]}`,
      `TRAVA DE INSTRUMENTO DO CANTOR: ${LIVE_DIRECTOR_SINGER_INSTRUMENT_LABELS[continuity.singerInstrument]}`,
      continuity.hasBand ? 'BANDA OFICIAL: mantenha a banda oficial tocando ativamente nas posições do palco atrás do cantor (nunca instrumentos vazios), porém em cortes vocais LipSync mostre apenas 1–2 músicos próximos em bokeh suave sem recuar a câmera para caber a banda inteira.' : '',
      scene.requiresLipSync
        ? 'PROXIMIDADE FACIAL LIPSYNC (LTX-2.3): corte vocal LipSync DEVE enquadrar estritamente do PEITO/OMBROS PARA CIMA (75–105mm) com rosto, olhos e boca GRANDES e NÍTIDOS (nunca waist-up, corpo inteiro, borda do palco, teto ou plano aberto com toda a banda, pois deforma olhos no LipSync).'
        : '',
      'REGRA INVIOLÁVEL DE PLATEIA (se o usuário pedir plateia em corte instrumental): JAMAIS gere fãs de costas para o palco. Para mostrar rostos da plateia, use contra-plano a partir do palco olhando para fora (palco atrás da câmera, 100% fora do quadro).',
      concept ? `Show: ${concept.title} · Local: ${concept.venue} · Luz base: ${concept.lightingPalette}` : '',
      direction.stageBlockingSummary ? `Mapa fixo do palco: ${direction.stageBlockingSummary}` : '',
      ...rigSummaryLines,
      ...sheetContext,
      ...formatArtistCastForPrompt(workspace.artistCast, secondaryCast),
      ...formatNeuralPromptSection(neural),
      isDuet && scene.requiresLipSync
        ? `VOCALISTA ATIVO NESTE CORTE: ${LIVE_DIRECTOR_VOCALIST_LABELS[scene.vocalist ?? 'primary']} (Cantor 1 = ${workspace.artistCast?.stageName ?? 'Cantor 1'}, Cantor 2 = ${secondaryCast?.stageName ?? 'Cantor 2'}). Preserve a identidade exata do(s) cantor(es) deste corte.`
        : '',
      prev ? `Cena anterior (#${prev.cutNumber}): palco="${prev.stageState}" | luz="${prev.lightingCue}"` : '',
      `Cena atual (#${scene.cutNumber} · ${scene.startSec.toFixed(1)}–${scene.endSec.toFixed(1)}s · ${scene.requiresLipSync ? 'LIPSYNC' : 'INSTRUMENTAL'}${scene.cameraId ? ` · Câmera atual: ${scene.cameraId}` : ''}${scene.lyricExcerpt ? ` · Letra: "${scene.lyricExcerpt}"` : ''}):`,
      JSON.stringify({
        cameraId: scene.cameraId ?? '',
        framing: scene.framing,
        cameraAngle: scene.cameraAngle,
        cameraMotion: scene.cameraMotion,
        performerAction: scene.performerAction,
        stageState: scene.stageState,
        lightingCue: scene.lightingCue,
        imagePrompt: scene.imagePrompt,
        videoPromptTargetOnly: extractLiveDirectorTargetDescription(scene.videoPrompt),
      }),
      next ? `Próxima cena (#${next.cutNumber}): palco="${next.stageState}" | luz="${next.lightingCue}"` : '',
      `Pedido de ajuste do usuário: ${instruction}`,
      'Responda SOMENTE em JSON com: cameraId (ID de uma câmera da mesa acima — TROQUE obrigatoriamente se o pedido sair de Plano Geral/longe para plano de perto, ou use "" para ângulo livre de banda/plateia), framing, cameraAngle, cameraMotion, performerAction, stageState, lightingCue, imagePrompt (inglês), videoPrompt (parágrafo contínuo em inglês no presente para LTX-2.3 IA2V de frame único: ação/movimento + sincronia labial precisa se vocal ou lábios fechados se instrumental + câmera + luz; NUNCA mencionar reference sheet, CharacterSheet, Left, Top Right, Bottom Right ou linha de áudio).',
    ]
      .filter(Boolean)
      .join('\n')

    const currentCam = scene.cameraId
      ? (direction.cameraRig ?? []).find((c) => c.id.toUpperCase() === scene.cameraId!.toUpperCase()) ?? null
      : null
    const data = await callDirectorAi(
      input.provider,
      prompt,
      'live-director-refine-a.json',
      REFINE_SCENE_SCHEMA,
      deps,
      buildRefineVisionInputs(scene.frameImagePath),
    )
    const nextFraming = String(data.framing ?? scene.framing).trim().slice(0, 120)
    const nextRawImg = String(data.imagePrompt ?? scene.imagePrompt).trim()
    const nextAction = String(data.performerAction ?? scene.performerAction).trim().slice(0, 320)
    const refinedIsCrowdReverse =
      !scene.requiresLipSync &&
      classifyLiveDirectorCrowdGeometry({
        imagePrompt: nextRawImg,
        actionDescription: `${instruction} ${nextAction}`,
      }) === 'reverse_angle_faces'

    let assignedCam: LiveDirectorCameraStation | null = currentCam
    const hasExplicitCamField = typeof data.cameraId === 'string'
    if (hasExplicitCamField) {
      const requestedId = String(data.cameraId).trim().toUpperCase()
      if (!requestedId) {
        assignedCam = null
      } else {
        const matched = (direction.cameraRig ?? []).find((c) => c.id.toUpperCase() === requestedId)
        if (matched) assignedCam = matched
      }
    }
    // Se a cena anterior estava travada em câmera distante (ex.: CAM 5 — Plano Geral) e o usuário/IA pediu mais de perto, banda ou plateia,
    // nunca restampa o cabeçalho MULTICAM STATION distante sobre o novo prompt!
    const wantsCloserOrBandOrCrowd =
      /\b(perto|pr[oó]xim|close|banda|m[uú]sic|guitarr|bateri|baix|teclad|plateia|p[úu]blico|f[ãa]s?|rosto|menos\s+longe|tirar.*longe|n[aã]o\s+longe|aproxim)\b/i.test(
        instruction,
      )
    if (refinedIsCrowdReverse) {
      assignedCam = null
    } else if (
      assignedCam &&
      isLiveDirectorDistantWideCamera(assignedCam) &&
      (wantsCloserOrBandOrCrowd || !isLiveDirectorDistantWideText(`${nextFraming} ${nextRawImg.slice(0, 260)}`))
    ) {
      const rig = direction.cameraRig ?? []
      const prefersBand =
        !scene.requiresLipSync || /\b(banda|m[uú]sic|guitarr|bateri|baix|teclad|instrument)\b/i.test(instruction)
      const replacementCam = prefersBand
        ? findCloseBandCamera(rig)
        : rig.find((c) => !isLiveDirectorDistantWideCamera(c)) ?? null
      assignedCam = replacementCam
    }

    const updatedLayerA = direction.layerA.map((item) =>
      item.id !== scene.id
        ? item
        : {
            ...item,
            cameraId: assignedCam?.id,
            framing: nextFraming,
            cameraAngle: String(data.cameraAngle ?? (assignedCam && assignedCam.id !== currentCam?.id ? assignedCam.name : item.cameraAngle)).trim().slice(0, 120),
            cameraMotion: String(data.cameraMotion ?? item.cameraMotion).trim().slice(0, 160),
            performerAction: nextAction,
            stageState: String(data.stageState ?? item.stageState).trim().slice(0, 320),
            lightingCue: String(data.lightingCue ?? item.lightingCue).trim().slice(0, 240),
            imagePrompt: applyLiveDirectorContinuityLock(
              nextRawImg,
              {
                ...continuity,
                requiresLipSync: item.requiresLipSync,
                ...(isDuet ? { activeVocalist: item.vocalist ?? (item.requiresLipSync ? 'primary' : 'instrumental') } : {}),
              },
              refinedIsCrowdReverse ? 'broll' : 'stage_required',
              refinedIsCrowdReverse ? null : assignedCam,
              refinedIsCrowdReverse
                ? {
                    kind: 'fan_reaction',
                    actionDescription: nextAction,
                    venue: concept?.venue,
                    lightingPalette: String(data.lightingCue ?? item.lightingCue ?? concept?.lightingPalette ?? '').trim(),
                  }
                : null,
            ).slice(0, 3800),
            videoPrompt: (direction.ltxReferenceSheet
              ? assembleLiveDirectorLtxPrompt(
                  direction.ltxReferenceSheet,
                  String(data.videoPrompt ?? extractLiveDirectorTargetDescription(item.videoPrompt)).trim(),
                  {
                    requiresLipSync: item.requiresLipSync,
                    hasBand: continuity.hasBand,
                    vocalist: item.vocalist,
                    isDuet,
                    primarySingerName: isDuet ? workspace.artistCast?.stageName : undefined,
                    secondarySingerName: isDuet ? secondaryCast?.stageName : undefined,
                  },
                )
              : String(data.videoPrompt ?? item.videoPrompt).trim()
            ).slice(0, 4200),
            frameImagePath: null,
            videoPath: null,
            frameStatus: 'pending' as const,
            approved: false,
          },
    )
    const updated = writePersistedPlan(
      {
        ...workspace.plan,
        direction: {
          ...direction,
          layerA: updatedLayerA,
          validation: validateLiveDirectionPlan(
            workspace.plan.durationSec || 1,
            updatedLayerA,
            direction.layerB,
            refIds,
            continuity,
            direction.cameraRig,
          ),
        },
      },
      deps,
    )
    await maybeCaptureRefineCandidate('Camada A')
    const refreshedNeural = await readNeuralMemoriesForShow(
      input.projectId,
      workspace.plan.channelId,
      deps,
      workspace.plan.secondaryChannelId ?? null,
    )
    return {
      ...workspace,
      plan: updated,
      neuralContextAvailable: refreshedNeural.enabled,
      neuralConfirmedCount: refreshedNeural.count,
      neuralCandidateCount: refreshedNeural.candidateCount,
    }
  }

  const idx = direction.layerB.findIndex((s) => s.id === input.sceneId)
  if (idx < 0) throw new Error('Cena da Camada B não encontrada.')
  const scene = direction.layerB[idx]!
  const underlying = direction.layerA.find((a) => a.endSec > scene.startSec && a.startSec < scene.endSec)

  const prompt = [
    'Ajuste CIRÚRGICO de uma única cena B-roll da Camada B de um show ao vivo.',
    'Preserve 100% da coerência com o palco, banda, figurino e iluminação vistos nas imagens reais anexadas e na Camada A no mesmo instante — NÃO invente nada fora delas.',
    'REGRA INVIOLÁVEL DE PLATEIA: JAMAIS gere fãs ou público de costas para o palco. Se mostrar rostos/reações da plateia, use contra-plano a partir do palco olhando para o público (palco atrás da câmera e 100% fora do quadro, só luz do palco no rosto e mais plateia/arquibancada ao fundo). Se o palco aparecer ao fundo, 100% da plateia deve estar vista por trás virada PARA o palco.',
    concept ? `Show: ${concept.title} · Local: ${concept.venue} · Luz base: ${concept.lightingPalette}` : '',
    direction.stageBlockingSummary ? `Mapa fixo do palco: ${direction.stageBlockingSummary}` : '',
    ...sheetContext,
    ...formatArtistCastForPrompt(workspace.artistCast, secondaryCast),
    ...formatNeuralPromptSection(neural),
    underlying ? `Camada A nesse instante: palco="${underlying.stageState}" | luz="${underlying.lightingCue}"` : '',
    `Cena B-roll atual (#${scene.index} · ${scene.startSec.toFixed(1)}–${scene.endSec.toFixed(1)}s · ${scene.kind}):`,
    JSON.stringify({
      title: scene.title,
      actionDescription: scene.actionDescription,
      cameraMotion: scene.cameraMotion,
      stageState: scene.stageStateSync,
      lightingCue: scene.lightingCueSync,
      imagePrompt: scene.imagePrompt,
      videoPromptTargetOnly: extractLiveDirectorTargetDescription(scene.videoPrompt),
    }),
    `Pedido de ajuste do usuário: ${instruction}`,
    'Responda SOMENTE em JSON com: title, kind (guitar_solo|band_interaction|audience_singing|fan_reaction|stage_wide|lighting_beat|instrument_close — TROQUE se o pedido mudar a natureza da cena, ex.: para audience_singing se pedir plateia cantando ou fan_reaction se pedir fã dando tchau/beijo/reação), actionDescription, cameraMotion, stageState, lightingCue, imagePrompt (inglês), videoPrompt (parágrafo contínuo em inglês no presente para animação de frame único + movimento natural + câmera + luz; para audience_singing use fãs cantando com bocas abertas em coro e NUNCA "closed silent lips"; para fan_reaction use expressão humana espontânea sem travar boca fechada; apenas para banda/instrumentos/palco mantenha lábios fechados sem cantar; NUNCA mencionar reference sheet, CharacterSheet, Left, Top Right, Bottom Right ou linha de áudio).',
  ]
    .filter(Boolean)
    .join('\n')

  const data = await callDirectorAi(
    input.provider,
    prompt,
    'live-director-refine-b.json',
    REFINE_SCENE_SCHEMA,
    deps,
    buildRefineVisionInputs(scene.frameImagePath),
  )
  const refinedAction = String(data.actionDescription ?? scene.actionDescription).trim()
  const refinedRawImg = String(data.imagePrompt ?? scene.imagePrompt).trim()
  const refinedRawVid = String(data.videoPrompt ?? extractLiveDirectorTargetDescription(scene.videoPrompt)).trim()
  const nextKind = data.kind
    ? normalizeBrollKind(data.kind, `${instruction} ${refinedAction} ${refinedRawImg}`)
    : /\b(?:plateia\s+cantando|f[ãa]s?\s+cantando|p[úu]blico\s+cantando|cantando\s+junto|sing(?:ing)?\s+along|chorus\s+sing)\b/i.test(
          `${instruction} ${refinedAction}`,
        )
      ? 'audience_singing'
      : /\b(?:tchau|beijo|cora[cç][aã]o|f[ãa]\s+(?:sorrindo|acenando|mandando|chorando)|waving|blowing\s+a\s+kiss|hand\s+heart)\b/i.test(
            `${instruction} ${refinedAction}`,
          )
        ? 'fan_reaction'
        : scene.kind
  const refinedGeometry = classifyLiveDirectorCrowdGeometry({
    kind: nextKind,
    imagePrompt: refinedRawImg,
    actionDescription: refinedAction,
  })
  const stageExcludedOnRefine = new Set(
    workspace.plan.references
      .filter(
        (r) =>
          r.role === 'stage' ||
          r.role === 'venue' ||
          r.role === 'band' ||
          r.role === 'singer' ||
          r.role === 'co_singer' ||
          r.role === 'microphone',
      )
      .map((r) => r.id),
  )
  const nextRefIds =
    refinedGeometry === 'reverse_angle_faces'
      ? scene.referenceIds.filter((id) => !stageExcludedOnRefine.has(id))
      : nextKind !== scene.kind
        ? defaultRefsForLayerB(workspace.plan.references, nextKind)
        : scene.referenceIds
  const updatedLayerB = direction.layerB.map((item) =>
    item.id !== scene.id
      ? item
      : {
          ...item,
          kind: nextKind,
          title: String(data.title ?? item.title).trim().slice(0, 120),
          actionDescription: refinedAction.slice(0, 360),
          cameraMotion: String(data.cameraMotion ?? item.cameraMotion).trim().slice(0, 160),
          stageStateSync: String(data.stageState ?? item.stageStateSync).trim().slice(0, 320),
          lightingCueSync: String(data.lightingCue ?? item.lightingCueSync).trim().slice(0, 240),
          referenceIds: nextRefIds,
          imagePrompt: applyLiveDirectorContinuityLock(
            refinedRawImg,
            continuity,
            'broll',
            null,
            {
              kind: nextKind,
              actionDescription: refinedAction,
              venue: concept?.venue,
              lightingPalette: String(data.lightingCue ?? item.lightingCueSync ?? concept?.lightingPalette ?? '').trim(),
            },
          ).slice(0, 3800),
          videoPrompt: (direction.ltxReferenceSheet
            ? assembleLiveDirectorLtxPrompt(
                direction.ltxReferenceSheet,
                refinedRawVid,
                { requiresLipSync: false, hasBand: continuity.hasBand, brollKind: nextKind },
              )
            : sanitizeLiveDirectorSingleFrameVideoPrompt(refinedRawVid, {
                requiresLipSync: false,
                includeSingleShotAnchor: true,
                brollKind: nextKind,
              }) || refinedRawVid
          ).slice(0, 4200),
          frameImagePath: null,
          videoPath: null,
          frameStatus: 'pending' as const,
          approved: false,
        },
  )
  const updated = writePersistedPlan(
    {
      ...workspace.plan,
      direction: {
        ...direction,
        layerB: updatedLayerB,
        validation: validateLiveDirectionPlan(
          workspace.plan.durationSec || 1,
          direction.layerA,
          updatedLayerB,
          refIds,
          continuity,
          direction.cameraRig,
        ),
      },
    },
    deps,
  )
  await maybeCaptureRefineCandidate('Camada B')
  const refreshedNeural = await readNeuralMemoriesForShow(
    input.projectId,
    workspace.plan.channelId,
    deps,
    workspace.plan.secondaryChannelId ?? null,
  )
  return {
    ...workspace,
    plan: updated,
    neuralContextAvailable: refreshedNeural.enabled,
    neuralConfirmedCount: refreshedNeural.count,
    neuralCandidateCount: refreshedNeural.candidateCount,
  }
}

/**
 * Localiza e vincula a pasta existente do show sem NUNCA criar uma pasta duplicada "(2)".
 * Prioridade: 1) pasta já vinculada no projeto (ex.: pasta de onde veio a música);
 * 2) pasta já existente com o mesmo nome dentro da pasta do canal/artista ou raiz de Música.
 */
function resolveExistingLiveDirectorProjectFolder(projectId: string): string | null {
  try {
    const project = projectRepository.get(projectId)
    if (!project) return null
    if (project.projectFolderPath && fs.existsSync(project.projectFolderPath) && fs.statSync(project.projectFolderPath).isDirectory()) {
      return path.resolve(project.projectFolderPath)
    }
    const safeName = sanitizeWindowsFolderName(project.name)
    const candidates: string[] = []
    if (project.channelId) {
      const chFolder = channelRepository.get(project.channelId)?.folderPath?.trim()
      if (chFolder) candidates.push(path.join(chFolder, safeName))
    }
    candidates.push(path.join(resolveEnvironmentRoot('music'), safeName))
    for (const candidate of candidates) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        const resolved = path.resolve(candidate)
        // Nunca reaproveita automaticamente uma pasta que já pertence a outro show musical.
        const owner = projectRepository.getByFolderPath(resolved, { excludeId: projectId, musicOnly: true })
        if (owner) continue
        projectRepository.update(projectId, { projectFolderPath: resolved })
        return resolved
      }
    }
    return null
  } catch {
    return null
  }
}

function ensureLiveDirectorFlowBatchTargets(
  projectId: string,
  fallbackTitle: string,
): {
  flowProjectMode: 'existing' | 'create_new'
  flowProjectId: string | null
  flowProjectTitle: string
} {
  try {
    const batches = flowVideoRepository.listBatches(projectId)
    const linked = batches.find((b) => b.flowProjectMode === 'existing' && Boolean(b.flowProjectId?.trim()))
    const target = linked
      ? {
          flowProjectMode: 'existing' as const,
          flowProjectId: linked.flowProjectId!,
          flowProjectTitle: linked.flowProjectTitle?.trim() || fallbackTitle,
        }
      : {
          flowProjectMode: 'create_new' as const,
          flowProjectId: null,
          flowProjectTitle: fallbackTitle,
        }

    for (const batch of batches) {
      if (
        !batch.flowProjectId &&
        (batch.flowProjectMode === 'automatic' ||
          batch.flowProjectMode === 'automatic_review' ||
          batch.flowProjectMode === 'unspecified' ||
          (batch.flowProjectMode === 'create_new' && target.flowProjectMode === 'existing'))
      ) {
        flowVideoRepository.updateBatch(batch.id, target)
      }
    }
    return target
  } catch {
    return {
      flowProjectMode: 'create_new',
      flowProjectId: null,
      flowProjectTitle: fallbackTitle,
    }
  }
}

function normalizePromptKey(value: string | null | undefined): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function scoreImageBatch(batch: FlowVideoBatch, preferredIds: ReadonlySet<string>): number {
  let approvedCount = 0
  let assetCount = 0
  for (const scene of batch.scenes) {
    for (const asset of scene.assets) {
      if (asset.kind !== 'generated_image') continue
      if (asset.approvalStatus === 'rejected') continue
      if (asset.filePath && fs.existsSync(asset.filePath)) {
        assetCount++
        if (asset.approvalStatus === 'approved') approvedCount++
      }
    }
  }
  return approvedCount * 10000 + assetCount * 100 + (preferredIds.has(batch.id) ? 10 : 0)
}

/**
 * Seleciona o lote canônico único do show no Live Director (unificando Imagens + Vídeos B-roll
 * no mesmo workspace para que o sidebar do Flow mostre `Imagens` e `Vídeos` juntos).
 */
function findCanonicalLiveDirectorImageBatch(
  projectId: string,
  preferredIds: Array<string | null | undefined> = [],
): FlowVideoBatch | null {
  try {
    const all = flowVideoRepository.listBatches(projectId)
    if (all.length === 0) return null
    const imageBatches = all.filter(
      (b) => b.mode === 'image_only' || b.scenes.some((s) => s.mode === 'image_only'),
    )
    const pool = imageBatches.length > 0 ? imageBatches : all.filter((b) => /^Live Director/i.test(b.title))
    if (pool.length === 0) return null
    const prefSet = new Set(preferredIds.filter((id): id is string => Boolean(id)))
    let best = pool[0]!
    let bestScore = scoreImageBatch(best, prefSet)
    for (let i = 1; i < pool.length; i++) {
      const candidate = pool[i]!
      const score = scoreImageBatch(candidate, prefSet)
      if (score > bestScore) {
        best = candidate
        bestScore = score
      }
    }
    return best
  } catch {
    return null
  }
}

/**
 * Consolida automaticamente qualquer lote separado legado de `Vídeos Camada B` dentro do lote
 * canônico único do show (somente se não houver tarefa em andamento), para que as abas
 * `Imagens` e `Vídeos` apareçam sempre juntas na barra lateral do Estúdio Flow.
 */
function consolidateLiveDirectorVideoBatchesIntoCanonical(
  projectId: string,
  canonical: FlowVideoBatch,
  plan: LiveDirectorProjectPlan,
  deps: LiveDirectorRuntimeDeps = {},
): { movedCount: number; hasVideosInCanonical: boolean; updatedMaps?: LiveDirectorFlowBatchMap[] } {
  try {
    const allBatches = flowVideoRepository.listBatches(projectId)
    const legacyVideoBatches = allBatches.filter(
      (b) =>
        b.id !== canonical.id &&
        (b.id === plan.flowLinks.videosBatchId || /^Live Director — Vídeos/i.test(b.title)),
    )
    const initialHasVideos = canonical.scenes.some((s) => s.mode !== 'image_only')
    if (legacyVideoBatches.length === 0) {
      return { movedCount: 0, hasVideosInCanonical: initialHasVideos }
    }

    const db = getDb()
    const now = new Date().toISOString()
    let maxSortOrder = canonical.scenes.reduce((m, s) => Math.max(m, s.sortOrder), -1)
    let maxVideoSceneNum = canonical.scenes
      .filter((s) => s.mode !== 'image_only')
      .reduce((m, s) => Math.max(m, s.sceneNumber), 0)
    let movedCount = 0
    const movedBatchIds = new Set<string>()
    const renumberedSceneNumbers = new Map<string, number>()

    for (const other of legacyVideoBatches) {
      const hasInFlight = other.scenes.some(
        (s) =>
          s.status === 'queued' ||
          s.status === 'generating_image' ||
          s.status === 'generating_video' ||
          s.jobs.some((j) => j.status === 'running' || j.status === 'queued' || j.reconciliationRequired),
      )
      if (hasInFlight) continue
      // Nunca misturar lote legado que contenha imagens próprias não pertencentes a vídeo
      if (other.scenes.some((s) => s.mode === 'image_only')) continue

      const sortedScenes = [...other.scenes].sort((a, b) => a.sortOrder - b.sortOrder || a.sceneNumber - b.sceneNumber)
      for (const scene of sortedScenes) {
        maxSortOrder += 1
        maxVideoSceneNum += 1
        renumberedSceneNumbers.set(scene.id, maxVideoSceneNum)
        db.prepare(
          `UPDATE flow_video_scenes SET batch_id = ?, sort_order = ?, scene_number = ?, updated_at = ? WHERE id = ?`,
        ).run(canonical.id, maxSortOrder, maxVideoSceneNum, now, scene.id)
        movedCount += 1
      }
      // Move também cenas na lixeira, assets e histórico de jobs do lote antigo para respeitar FKs antes de apagar o lote vazio.
      db.prepare(`UPDATE flow_video_scenes SET batch_id = ?, updated_at = ? WHERE batch_id = ?`).run(
        canonical.id,
        now,
        other.id,
      )
      db.prepare(`UPDATE flow_video_assets SET batch_id = ? WHERE batch_id = ?`).run(canonical.id, other.id)
      db.prepare(`UPDATE flow_video_jobs SET batch_id = ? WHERE batch_id = ?`).run(canonical.id, other.id)
      db.prepare(`DELETE FROM flow_video_batches WHERE id = ?`).run(other.id)
      movedBatchIds.add(other.id)
    }

    if (movedBatchIds.size === 0) {
      return { movedCount: 0, hasVideosInCanonical: initialHasVideos }
    }
    db.prepare(`UPDATE flow_video_batches SET updated_at = ? WHERE id = ?`).run(now, canonical.id)
    db.persist()

    const mergedByKey = new Map<string, LiveDirectorFlowBatchMap['items'][number]>()
    const existingCanonicalMap = (plan.flowLinks.batchMaps ?? []).find((m) => m.batchId === canonical.id)
    for (const item of existingCanonicalMap?.items ?? []) {
      const surface = item.surface ?? (existingCanonicalMap?.kind === 'layerB_videos' ? 'videos' : 'images')
      mergedByKey.set(`${surface}:${item.target}:${item.itemId}`, { ...item, surface })
    }
    for (const oldMap of (plan.flowLinks.batchMaps ?? []).filter((m) => movedBatchIds.has(m.batchId))) {
      for (const item of oldMap.items) {
        const nextNum = item.sceneId ? renumberedSceneNumbers.get(item.sceneId) ?? item.sceneNumber : item.sceneNumber
        mergedByKey.set(`videos:${item.target}:${item.itemId}`, {
          ...item,
          sceneNumber: nextNum,
          surface: 'videos',
        })
      }
    }
    const nextMaps: LiveDirectorFlowBatchMap[] = [
      ...(plan.flowLinks.batchMaps ?? []).filter((m) => m.batchId !== canonical.id && !movedBatchIds.has(m.batchId)),
      {
        batchId: canonical.id,
        kind: existingCanonicalMap?.kind ?? 'all_frames',
        items: [...mergedByKey.values()],
      },
    ].slice(-24)

    writePersistedPlan(
      {
        ...plan,
        flowLinks: {
          ...plan.flowLinks,
          referencesBatchId: plan.flowLinks.referencesBatchId ?? canonical.id,
          framesBatchId: plan.flowLinks.framesBatchId ?? canonical.id,
          videosBatchId: canonical.id,
          batchMaps: nextMaps,
        },
      },
      deps,
    )

    return {
      movedCount,
      hasVideosInCanonical: initialHasVideos || movedCount > 0,
      updatedMaps: nextMaps,
    }
  } catch {
    return { movedCount: 0, hasVideosInCanonical: canonical.scenes.some((s) => s.mode !== 'image_only') }
  }
}

/** Envia prompts de referências ou frames (somente imagem) acumulando no lote único do show (sem esconder imagens anteriores). */
export async function sendLiveDirectorToFlow(
  input: LiveDirectorSendToFlowInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorSendToFlowResult> {
  const isVideoTarget = input.target === 'layerB_videos'
  return runLiveDirectorTrackedTask({
    projectId: input.projectId,
    kind: 'flow_send',
    busyKey: `flow_${input.target}`,
    label: isVideoTarget
      ? 'Enviando B-rolls para o Estúdio Flow (Vídeos)…'
      : 'Enviando cenas para o Estúdio Flow…',
    run: () => sendLiveDirectorToFlowImpl(input, deps),
    summarize: (res) => {
      if ((res.startedCount ?? 0) > 0) {
        return isVideoTarget
          ? `Animação iniciada automaticamente no Estúdio Flow (aba Vídeos) para ${res.startedCount} B-roll(s)!`
          : `Geração iniciada automaticamente no Google Flow para ${res.startedCount} imagem(ns)!`
      }
      return isVideoTarget
        ? `${res.sceneCount} B-roll(s) da Camada B enviados para o Estúdio Flow (aba Vídeos).`
        : `${res.sceneCount} cena(s) adicionada(s) à galeria única do Estúdio Flow.`
    },
  })
}

async function sendLiveDirectorToFlowImpl(
  input: LiveDirectorSendToFlowInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorSendToFlowResult> {
  // Sincroniza imagens recém-aprovadas antes de calcular o que falta enviar.
  const workspace = deps.sendToFlowBatch
    ? await getLiveDirectorWorkspace(input.projectId, deps)
    : (await syncLiveDirectorFlowOutputs(input.projectId, deps)).workspace
  const plan = workspace.plan
  const entries: FlowBatchImportEntry[] = []
  const mappedItems: LiveDirectorFlowBatchMap['items'] = []
  const approvedStartFrameBySceneNum = new Map<number, string>()
  let title = 'Live Director — Imagens'
  const isVideoTarget = input.target === 'layerB_videos'

  // Registra fotos oficiais permanentes do cantor/banda e referências aprovadas deste show no Atlas Flow
  // para que cada cena receba exatamente os ingredientes corretos (`refOverrides`).
  const permanentByRole = new Map<string, FlowProjectImageItem>()
  const registeredByRole = new Map<string, FlowProjectImageItem>()
  const registeredByRefId = new Map<string, FlowProjectImageItem>()
  if (!deps.sendToFlowBatch) {
    const cast = workspace.artistCast
    const secondaryCast = workspace.secondaryArtistCast ?? null
    const singerFile = cast?.characterSheetPath ?? cast?.primaryPhotoPath ?? null
    const coSingerFile = secondaryCast?.characterSheetPath ?? secondaryCast?.primaryPhotoPath ?? null
    const bandFile = cast?.bandSheetPath ?? null
    const tagEntries: Array<{ name: string; normalizedName: string; imagePaths: string[] }> = []
    if (singerFile && fs.existsSync(singerFile)) {
      const item = flowImagesRegistry.registerImage({
        projectId: plan.projectId,
        localPath: singerFile,
        name: `${cast?.stageName ?? 'Cantor'} · Ficha Oficial`,
        tagKey: 'cantor',
        type: 'cantor',
        origin: 'flow_tag',
        approvalStatus: 'approved',
        reusable: true,
        uploadRightsConsented: true,
      })
      permanentByRole.set('singer', item)
      registeredByRole.set('singer', item)
      tagEntries.push({ name: 'Cantor', normalizedName: 'cantor', imagePaths: [singerFile] })
    }
    if (coSingerFile && fs.existsSync(coSingerFile)) {
      const item = flowImagesRegistry.registerImage({
        projectId: plan.projectId,
        localPath: coSingerFile,
        name: `${secondaryCast?.stageName ?? '2º Cantor'} · Ficha Oficial`,
        tagKey: 'cantor_2',
        type: 'cantor',
        origin: 'flow_tag',
        approvalStatus: 'approved',
        reusable: true,
        uploadRightsConsented: true,
      })
      permanentByRole.set('co_singer', item)
      registeredByRole.set('co_singer', item)
      tagEntries.push({ name: '2º Cantor', normalizedName: 'cantor_2', imagePaths: [coSingerFile] })
    }
    if (bandFile && fs.existsSync(bandFile)) {
      const item = flowImagesRegistry.registerImage({
        projectId: plan.projectId,
        localPath: bandFile,
        name: `${cast?.stageName ?? 'Banda'} · BandSheet Oficial`,
        tagKey: 'banda',
        type: 'banda',
        origin: 'flow_tag',
        approvalStatus: 'approved',
        reusable: true,
        uploadRightsConsented: true,
      })
      permanentByRole.set('band', item)
      registeredByRole.set('band', item)
      tagEntries.push({ name: 'Banda', normalizedName: 'banda', imagePaths: [bandFile] })
    }
    const roleToFlowType = (role: LiveDirectorReferenceRole): { type: FlowImageRefType; tagKey: string; label: string } => {
      if (role === 'singer') return { type: 'cantor', tagKey: 'cantor', label: 'Cantor' }
      if (role === 'co_singer') return { type: 'cantor', tagKey: 'cantor_2', label: '2º Cantor' }
      if (role === 'band') return { type: 'banda', tagKey: 'banda', label: 'Banda' }
      if (role === 'microphone') return { type: 'microfone', tagKey: 'microfone', label: 'Microfone' }
      if (role === 'venue' || role === 'stage') return { type: 'cenario', tagKey: 'cenario', label: 'Cenário' }
      if (role === 'instrument') return { type: 'outro', tagKey: 'instrumento', label: 'Instrumento' }
      return { type: 'outro', tagKey: 'plateia', label: 'Plateia' }
    }
    for (const ref of plan.references) {
      if (!ref.filePath || !fs.existsSync(ref.filePath)) continue
      const mapped = roleToFlowType(ref.role)
      const item = flowImagesRegistry.registerImage({
        projectId: plan.projectId,
        localPath: ref.filePath,
        name: ref.label || mapped.label,
        tagKey: mapped.tagKey,
        type: mapped.type,
        origin: 'flow_tag',
        approvalStatus: 'approved',
        reusable: true,
        uploadRightsConsented: true,
      })
      registeredByRefId.set(ref.id, item)
      // CharacterSheet aprovada do show (com look) passa a ter prioridade sobre a ficha permanente crua
      // ao compor o Cenário/Palco com Todos e os frames das Camadas A e B.
      registeredByRole.set(ref.role, item)
      tagEntries.push({ name: mapped.label, normalizedName: mapped.tagKey, imagePaths: [ref.filePath] })
    }
    if (tagEntries.length > 0) {
      try {
        flowImagesRegistry.registerExplicitTagReferences(plan.projectId, tagEntries)
      } catch {
        /* registro auxiliar na aba Referências do Flow */
      }
    }
  }

  const refRoleById = new Map<string, LiveDirectorReferenceRole>(plan.references.map((r) => [r.id, r.role]))
  const pickRefsFor = (
    roles: LiveDirectorReferenceRole[],
    refIds: string[] = [],
    opts: { excludeEmptyVenueIfStageReady?: boolean; excludeRoles?: LiveDirectorReferenceRole[] } = {},
  ): FlowProjectImageItem[] => {
    const hasStageMaster = registeredByRole.has('stage')
    const excluded = new Set(opts.excludeRoles ?? [])
    const picked = new Map<string, FlowProjectImageItem>()
    // 1) Papéis prioritários na ordem certa (ex.: Palco com Todos -> Cantor -> Banda -> Microfone)
    for (const role of roles) {
      if (excluded.has(role)) continue
      if (opts.excludeEmptyVenueIfStageReady && hasStageMaster && role === 'venue') continue
      const item = registeredByRole.get(role)
      if (item) picked.set(item.id, item)
    }
    // 2) Complementa com IDs explícitos da cena sem nunca deixar cenário vazio ou papéis proibidos entrarem
    for (const id of refIds) {
      const role = refRoleById.get(id)
      if (role && excluded.has(role)) continue
      if (opts.excludeEmptyVenueIfStageReady && hasStageMaster && role === 'venue') continue
      const item = registeredByRefId.get(id)
      if (item) picked.set(item.id, item)
    }
    return [...picked.values()].slice(0, 4)
  }

  const isReferenceTarget =
    input.target === 'references' || input.target === 'references_sheets' || input.target === 'references_stage'
  const reLockedLayerBPrompts = new Map<string, string>()

  if (isReferenceTarget) {
    const sheetRoles = new Set<LiveDirectorReferenceRole>(['singer', 'co_singer', 'band', 'microphone', 'venue', 'instrument'])
    const plannedRefs = plan.references.filter((r) => {
      if (r.filePath || !r.prompt.trim()) return false
      if (input.target === 'references_sheets') return sheetRoles.has(r.role)
      if (input.target === 'references_stage') return !sheetRoles.has(r.role)
      return true
    })
    if (plannedRefs.length === 0) {
      throw new Error(
        input.target === 'references_sheets'
          ? 'As bases (CharacterSheets de Cantor, Banda, Microfone e Cenário) já possuem imagem ou não têm prompt pendente.'
          : input.target === 'references_stage'
            ? 'O Palco com Todos já possui imagem ou não tem prompt pendente.'
            : 'Não há referências com prompt pendente de geração. Todas já possuem imagem ou estão vazias.',
      )
    }
    const shortConcept = plan.concept?.title?.slice(0, 36) || plan.projectName
    title =
      input.target === 'references_sheets'
        ? `Live Director — Sheets + Cenário (${shortConcept})`
        : input.target === 'references_stage'
          ? `Live Director — Palco com Todos (${shortConcept})`
          : `Live Director — Referências (${shortConcept})`

    plannedRefs.forEach((ref, idx) => {
      const sceneNumber = idx + 1
      let attached: FlowProjectImageItem[] = []
      if (ref.role === 'singer') {
        const perm = permanentByRole.get('singer')
        attached = perm ? [perm] : []
      } else if (ref.role === 'co_singer') {
        const perm = permanentByRole.get('co_singer')
        attached = perm ? [perm] : []
      } else if (ref.role === 'band') {
        const perm = permanentByRole.get('band')
        attached = perm ? [perm] : []
      } else if (ref.role === 'microphone' || ref.role === 'venue') {
        // Microfone (fundo branco) e Cenário base (local vazio): NUNCA anexar rostos/pessoas.
        attached = []
      } else if (ref.role === 'stage') {
        // Palco com Todos: no dueto prioriza Cantor 1 + Cantor 2 + Banda + Cenário (e Microfone se sem banda, dentro do teto de 4 refs);
        // no show solo mantém Cantor + Banda + Microfone + Cenário.
        attached = registeredByRole.has('co_singer')
          ? pickRefsFor(['singer', 'co_singer', 'band', 'venue', 'microphone'])
          : pickRefsFor(['singer', 'band', 'microphone', 'venue'])
        // Proteção contra duplicata real de arquivo (ex.: Flow baixou a mesma imagem em 2 pranchas paralelas).
        const seenHash = new Map<string, string>()
        for (const item of attached) {
          const h = item.fileHash?.trim()
          if (!h) continue
          const prevName = seenHash.get(h)
          if (prevName) {
            throw new Error(
              `As pranchas "${prevName}" e "${item.name}" estão com exatamente a mesma imagem duplicada. Clique em ↻ Gerar na prancha incorreta, aprove a v2 e clique em Sincronizar aprovadas antes de gerar o Palco com Todos.`,
            )
          }
          seenHash.set(h, item.name)
        }
      } else if (ref.role === 'instrument') {
        attached = pickRefsFor(['instrument', 'band'])
      } else if (ref.role === 'audience') {
        const refGeo = classifyLiveDirectorCrowdGeometry({
          kind: 'audience_singing',
          imagePrompt: ref.prompt,
          actionDescription: ref.label,
        })
        attached =
          refGeo === 'stage_in_background_rear'
            ? pickRefsFor(['stage', 'venue', 'audience'], [], { excludeEmptyVenueIfStageReady: true })
            : pickRefsFor(['audience'])
      } else {
        attached = pickRefsFor(['stage', 'venue'])
      }
      mappedItems.push({ sceneNumber, target: 'ref', itemId: ref.id })
      entries.push({
        sceneNumber,
        mode: 'image_only',
        imagePrompt: ref.prompt.trim(),
        refOverrides: createExactReferenceSelection(attached),
      })
    })
  } else if (input.target === 'layerB_videos') {
    const direction = plan.direction
    if (!direction) throw new Error('Gere a direção em duas camadas antes de enviar B-rolls para o Flow Vídeo.')
    title = `Live Director — Vídeos Camada B (${plan.projectName})`
    let num = 1
    for (const scene of direction.layerB) {
      if (scene.engine !== 'atlas_flow') continue
      if (!scene.frameImagePath || !fs.existsSync(scene.frameImagePath)) continue
      const sceneNumber = num++
      if (!deps.sendToFlowBatch) {
        const frameItem = flowImagesRegistry.registerImage({
          projectId: plan.projectId,
          localPath: scene.frameImagePath,
          name: `B${String(scene.index).padStart(2, '0')} · ${scene.title}`,
          type: 'imagem_aprovada',
          origin: 'video_generated',
          approvalStatus: 'approved',
          reusable: false,
          uploadRightsConsented: true,
        })
        const consentedFrame =
          !frameItem.uploadRightsConsented || frameItem.approvalStatus !== 'approved'
            ? (flowImagesRegistry.updateImageMeta(frameItem.id, {
                approvalStatus: 'approved',
                reusable: false,
                uploadRightsConsented: true,
              }) ?? frameItem)
            : frameItem
        approvedStartFrameBySceneNum.set(sceneNumber, consentedFrame.id)
      }
      const cleanVeoMotion =
        sanitizeLiveDirectorSingleFrameVideoPrompt(scene.videoPrompt, {
          requiresLipSync: false,
          includeSingleShotAnchor: false,
          brollKind: scene.kind,
        }) || scene.imagePrompt.trim()
      mappedItems.push({ sceneNumber, target: 'B', itemId: scene.id })
      entries.push({
        sceneNumber,
        mode: 'image_then_animate',
        imagePrompt: scene.imagePrompt.trim(),
        motionPrompt: cleanVeoMotion,
        videoPrompt: cleanVeoMotion,
        // Google Flow Veo 3 exige duração inteira nativa do modelo (ex.: 8s); nunca enviar duração fracionada de corte (3.36s, 4.32s)
        durationSec: null,
        refOverrides: createExactReferenceSelection([]),
      })
    }
    if (entries.length === 0) {
      throw new Error('Aprove primeiro os frames das cenas Atlas Flow da Camada B e clique em Sincronizar Aprovadas.')
    }
  } else {
    const direction = plan.direction
    if (!direction) throw new Error('Gere a direção em duas camadas antes de enviar os frames para o Atlas Flow.')
    const includeA = input.target === 'layerA_frames' || input.target === 'all_frames'
    const includeB = input.target === 'layerB_frames' || input.target === 'all_frames'
    title =
      input.target === 'layerA_frames'
        ? `Live Director — Frames Camada A (${plan.projectName})`
        : input.target === 'layerB_frames'
          ? `Live Director — Frames Camada B (${plan.projectName})`
          : `Live Director — Todos os Frames (${plan.projectName})`

    let num = 1
    const stageOrVenue: LiveDirectorReferenceRole = registeredByRole.has('stage') ? 'stage' : 'venue'
    const isDuetFlow = Boolean(workspace.secondaryArtistCast || plan.secondaryChannelId || registeredByRole.has('co_singer'))
    if (includeA) {
      for (const scene of direction.layerA) {
        if ((scene.approved && scene.frameImagePath && fs.existsSync(scene.frameImagePath)) || !scene.imagePrompt.trim()) continue
        const sceneNumber = num++
        const effectiveVocalist: LiveDirectorVocalistSlot =
          scene.vocalist ?? (scene.requiresLipSync ? 'primary' : 'instrumental')
        const isInstrumentalReverseCrowd =
          !scene.requiresLipSync &&
          classifyLiveDirectorCrowdGeometry({
            imagePrompt: scene.imagePrompt,
            actionDescription: scene.performerAction,
          }) === 'reverse_angle_faces'
        // Trava espacial mestre: Palco com Todos SEMPRE em 1º no solo (exceto contra-plano de plateia).
        // Em dueto: isola a ficha do cantor certo no corte solo; nos cortes vocais 'both' (LipSync),
        // prioriza Cantor 1 + Cantor 2 + Microfone + Palco com Todos (nesta ordem, removendo BandSheet de 4 músicos
        // quando Palco com Todos existe) para que o retrato facial e o microfone comandem a composição sem puxar plano geral!
        const hasStageMasterImg = registeredByRole.has(stageOrVenue)
        const aRoles: LiveDirectorReferenceRole[] = isInstrumentalReverseCrowd
          ? ['audience']
          : !isDuetFlow
            ? scene.requiresLipSync
              ? [stageOrVenue, 'singer', 'band', 'microphone']
              : [stageOrVenue, 'band', 'singer', 'microphone']
            : effectiveVocalist === 'secondary'
              ? [stageOrVenue, 'co_singer', 'band', 'microphone']
              : effectiveVocalist === 'both'
                ? scene.requiresLipSync
                  ? ['singer', 'co_singer', 'microphone', stageOrVenue, 'band']
                  : [stageOrVenue, 'singer', 'co_singer', 'band', 'microphone']
                : effectiveVocalist === 'primary'
                  ? [stageOrVenue, 'singer', 'band', 'microphone']
                  : [stageOrVenue, 'band', 'singer', 'co_singer', 'microphone']
        const excludeRoles: LiveDirectorReferenceRole[] = isInstrumentalReverseCrowd
          ? ['stage', 'venue', 'band', 'singer', 'co_singer', 'microphone']
          : isDuetFlow && effectiveVocalist === 'secondary'
            ? ['singer']
            : isDuetFlow && effectiveVocalist === 'primary'
              ? ['co_singer']
              : isDuetFlow && effectiveVocalist === 'both' && scene.requiresLipSync && hasStageMasterImg
                ? ['band']
                : []
        const attached = pickRefsFor(aRoles, scene.referenceIds, {
          excludeEmptyVenueIfStageReady: true,
          ...(excludeRoles.length > 0 ? { excludeRoles } : {}),
        })
        mappedItems.push({ sceneNumber, target: 'A', itemId: scene.id })
        entries.push({
          sceneNumber,
          mode: 'image_only',
          imagePrompt: scene.imagePrompt.trim(),
          ...(attached.length > 0 || isInstrumentalReverseCrowd
            ? { refOverrides: createExactReferenceSelection(attached) }
            : {}),
          ...(plan.trackId && plan.musicPlanId
            ? {
                musicTiming: {
                  trackId: plan.trackId,
                  planId: plan.musicPlanId,
                  cutNumber: scene.cutNumber,
                  startSec: scene.startSec,
                  endSec: scene.endSec,
                  intervalClass: scene.intervalClass,
                },
              }
            : {}),
        })
      }
    }
    if (includeB) {
      const continuity = resolveContinuityContext(plan, workspace.artistCast, workspace.secondaryArtistCast ?? null)
      for (const scene of direction.layerB) {
        if ((scene.approved && scene.frameImagePath && fs.existsSync(scene.frameImagePath)) || !scene.imagePrompt.trim()) continue
        const sceneNumber = num++
        const crowdGeometry = classifyLiveDirectorCrowdGeometry({
          kind: scene.kind,
          imagePrompt: scene.imagePrompt,
          actionDescription: scene.actionDescription,
        })
        const isReverseAngleCrowd = crowdGeometry === 'reverse_angle_faces'
        const isRearCrowdFacingStage = crowdGeometry === 'stage_in_background_rear'
        const bRoles: LiveDirectorReferenceRole[] =
          scene.kind === 'guitar_solo' || scene.kind === 'instrument_close'
            ? [stageOrVenue, 'band', 'singer', 'instrument']
            : scene.kind === 'band_interaction'
              ? isDuetFlow
                ? [stageOrVenue, 'band', 'singer', 'co_singer']
                : [stageOrVenue, 'band', 'singer']
              : isReverseAngleCrowd
                ? ['audience']
                : isRearCrowdFacingStage
                  ? isDuetFlow
                    ? [stageOrVenue, 'audience', 'singer', 'co_singer']
                    : [stageOrVenue, 'audience', 'singer', 'band']
                  : isDuetFlow
                    ? [stageOrVenue, 'singer', 'co_singer', 'band']
                    : [stageOrVenue, 'band', 'singer']
        const attached = pickRefsFor(bRoles, scene.referenceIds, {
          excludeEmptyVenueIfStageReady: true,
          ...(isReverseAngleCrowd
            ? { excludeRoles: ['stage', 'venue', 'band', 'singer', 'co_singer', 'microphone'] }
            : {}),
        })
        const lockedImagePrompt = applyLiveDirectorContinuityLock(
          scene.imagePrompt,
          continuity,
          'broll',
          null,
          {
            kind: scene.kind,
            actionDescription: scene.actionDescription,
            venue: plan.concept?.venue,
            lightingPalette: scene.lightingCueSync || plan.concept?.lightingPalette,
          },
        )
        const lockedTrimmed = lockedImagePrompt.trim()
        if (lockedTrimmed && lockedTrimmed !== scene.imagePrompt.trim()) {
          reLockedLayerBPrompts.set(scene.id, lockedTrimmed)
        }
        mappedItems.push({ sceneNumber, target: 'B', itemId: scene.id })
        entries.push({
          sceneNumber,
          mode: 'image_only',
          imagePrompt: lockedTrimmed,
          ...(attached.length > 0 || isReverseAngleCrowd
            ? { refOverrides: createExactReferenceSelection(attached) }
            : {}),
        })
      }
    }
    if (entries.length === 0) {
      throw new Error('Todos os frames selecionados já estão aprovados ou sem prompt.')
    }
  }

  let batchId: string
  let sceneCount: number
  const affectedSceneIds = new Set<string>()
  const finalMappedItems: LiveDirectorFlowBatchMap['items'] = []
  if (deps.sendToFlowBatch) {
    const res = deps.sendToFlowBatch({ projectId: plan.projectId, title, entries })
    batchId = res.batchId
    sceneCount = res.sceneCount
    finalMappedItems.push(...mappedItems)
  } else {
    const project = projectRepository.get(plan.projectId)
    resolveExistingLiveDirectorProjectFolder(plan.projectId)
    const targetFlow = ensureLiveDirectorFlowBatchTargets(plan.projectId, project?.name ?? plan.projectName)

    // SEMPRE unifica Imagens (aba Imagens) e B-rolls Veo 3 (aba Vídeos) no MESMO lote canônico
    // do show para que o sidebar do Estúdio Flow mostre `Imagens` e `Vídeos` lado a lado!
    let reusableBatch = findCanonicalLiveDirectorImageBatch(plan.projectId, [
      plan.flowLinks.framesBatchId,
      plan.flowLinks.referencesBatchId,
      plan.flowLinks.videosBatchId,
    ])
    if (reusableBatch) {
      const consolidated = consolidateLiveDirectorVideoBatchesIntoCanonical(plan.projectId, reusableBatch, plan, deps)
      if (consolidated.movedCount > 0) {
        reusableBatch = flowVideoRepository.getBatch(reusableBatch.id) ?? reusableBatch
        if (consolidated.updatedMaps) {
          plan.flowLinks.batchMaps = consolidated.updatedMaps
        }
      }
    }

    const batch =
      reusableBatch ??
      flowVideoQueueService.createBatch({
        projectId: plan.projectId,
        title: `Live Director — ${project?.name ?? plan.projectName}`,
        mode: isVideoTarget ? 'image_then_animate' : 'image_only',
        approvalPolicy: 'manual',
        flowProjectMode: targetFlow.flowProjectMode,
        flowProjectId: targetFlow.flowProjectId,
        flowProjectTitle: targetFlow.flowProjectTitle,
      })

    if (isVideoTarget && reusableBatch) {
      const videoScenes = reusableBatch.scenes.filter((s) => s.mode !== 'image_only')
      const existingSceneById = new Map<string, FlowVideoBatch['scenes'][number]>()
      const existingSceneByNumber = new Map<number, FlowVideoBatch['scenes'][number]>()
      for (const s of videoScenes) {
        existingSceneById.set(s.id, s)
        existingSceneByNumber.set(s.sceneNumber, s)
      }
      const prevMap = (plan.flowLinks.batchMaps ?? []).find((m) => m.batchId === reusableBatch.id)
      const existingByItemKey = new Map<string, FlowVideoBatch['scenes'][number]>()
      for (const item of prevMap?.items ?? []) {
        const itemSurface = item.surface ?? (prevMap?.kind === 'layerB_videos' ? 'videos' : 'images')
        if (itemSurface !== 'videos') continue
        const sc = (item.sceneId ? existingSceneById.get(item.sceneId) : undefined) ?? existingSceneByNumber.get(item.sceneNumber)
        if (sc) existingByItemKey.set(`${item.target}:${item.itemId}`, sc)
      }
      const toAppend: Array<{ entry: FlowBatchImportEntry; mapped?: LiveDirectorFlowBatchMap['items'][number]; startFrameId?: string }> = []
      let updatedInPlaceCount = 0
      entries.forEach((entry, idx) => {
        const mapped = mappedItems[idx]
        const itemKey = mapped ? `${mapped.target}:${mapped.itemId}` : null
        const startFrameId = approvedStartFrameBySceneNum.get(entry.sceneNumber)
        const existingScene = itemKey ? existingByItemKey.get(itemKey) : undefined
        if (existingScene) {
          const canUpdate =
            existingScene.status !== 'completed' &&
            !existingScene.jobs.some((j) => j.status === 'running' || j.status === 'queued' || j.reconciliationRequired)
          if (canUpdate) {
            flowVideoRepository.updateScene(existingScene.id, {
              imagePrompt: entry.imagePrompt,
              motionPrompt: entry.motionPrompt ?? entry.videoPrompt ?? '',
              videoPrompt: entry.videoPrompt ?? entry.motionPrompt ?? '',
              ...(startFrameId ? { useApprovedImageId: startFrameId } : {}),
              refOverrides: createExactReferenceSelection([]),
              settings: { ...existingScene.settings, durationSec: null },
              status: 'draft',
              errorMessage: null,
            })
            updatedInPlaceCount++
            affectedSceneIds.add(existingScene.id)
          }
          if (mapped) {
            finalMappedItems.push({ ...mapped, sceneNumber: existingScene.sceneNumber, sceneId: existingScene.id, surface: 'videos' })
          }
          return
        }
        toAppend.push({ entry, mapped, startFrameId })
      })
      if (toAppend.length > 0) {
        const beforeIds = new Set(reusableBatch.scenes.map((s) => s.id))
        const imported = flowVideoQueueService.importScenes(
          batch.id,
          toAppend.map((t) => t.entry),
          false,
          false,
          'videos',
        )
        const createdScenes = (imported?.scenes ?? []).filter((s) => !beforeIds.has(s.id))
        toAppend.forEach((item, idx) => {
          const created = createdScenes[idx]
          if (!created) return
          if (item.startFrameId) {
            flowVideoRepository.updateScene(created.id, { useApprovedImageId: item.startFrameId })
          }
          affectedSceneIds.add(created.id)
          if (item.mapped) {
            finalMappedItems.push({ ...item.mapped, sceneNumber: created.sceneNumber, sceneId: created.id, surface: 'videos' })
          }
        })
      }
      batchId = batch.id
      sceneCount = toAppend.length + updatedInPlaceCount
    } else if (!isVideoTarget && reusableBatch) {
      const imageScenes = reusableBatch.scenes.filter((s) => s.mode === 'image_only')
      const existingByPrompt = new Map<string, FlowVideoBatch['scenes'][number]>()
      const existingSceneById = new Map<string, FlowVideoBatch['scenes'][number]>()
      const existingSceneByNumber = new Map<number, FlowVideoBatch['scenes'][number]>()
      for (const s of imageScenes) {
        existingSceneById.set(s.id, s)
        existingSceneByNumber.set(s.sceneNumber, s)
        const key = normalizePromptKey(s.imagePrompt)
        if (key && !existingByPrompt.has(key)) existingByPrompt.set(key, s)
      }
      // Mapeia cenas já enviadas deste mesmo lote pelo ID estável (ref / A / B) para atualizar o MESMO card quando o prompt ou refs mudarem!
      const prevMap = (plan.flowLinks.batchMaps ?? []).find((m) => m.batchId === reusableBatch.id)
      const existingByItemKey = new Map<string, FlowVideoBatch['scenes'][number]>()
      for (const item of prevMap?.items ?? []) {
        const itemSurface = item.surface ?? (prevMap?.kind === 'layerB_videos' ? 'videos' : 'images')
        if (itemSurface !== 'images') continue
        const sc = (item.sceneId ? existingSceneById.get(item.sceneId) : undefined) ?? existingSceneByNumber.get(item.sceneNumber)
        if (sc) existingByItemKey.set(`${item.target}:${item.itemId}`, sc)
      }

      const toAppend: Array<{ entry: FlowBatchImportEntry; mapped?: LiveDirectorFlowBatchMap['items'][number] }> = []
      let updatedInPlaceCount = 0
      entries.forEach((entry, idx) => {
        const mapped = mappedItems[idx]
        const itemKey = mapped ? `${mapped.target}:${mapped.itemId}` : null
        const existingScene = itemKey ? existingByItemKey.get(itemKey) : undefined
        if (existingScene) {
          const promptChanged = normalizePromptKey(existingScene.imagePrompt) !== normalizePromptKey(entry.imagePrompt)
          const existingRefSig = (existingScene.refOverrides?.includeIds ?? []).join(',')
          const nextRefSig = (entry.refOverrides?.includeIds ?? []).join(',')
          const existingRefMode = existingScene.refOverrides?.selectionMode ?? 'auto'
          const nextRefMode = entry.refOverrides?.selectionMode ?? 'auto'
          const refsChanged =
            Boolean(entry.refOverrides) && (existingRefSig !== nextRefSig || existingRefMode !== nextRefMode)
          const needsReset = promptChanged || refsChanged || existingScene.status === 'failed'
          const canResetToDraft =
            !existingScene.jobs.some((j) => j.status === 'running' || j.status === 'queued' || j.reconciliationRequired)
          if (needsReset && canResetToDraft) {
            // Rebaixa eventuais versões antigas aprovadas para 'pending' para a próxima sincronização não puxar a v1 velha.
            for (const asset of existingScene.assets) {
              if (asset.kind === 'generated_image' && asset.approvalStatus === 'approved') {
                flowVideoRepository.updateAssetApproval(asset.id, 'pending')
              }
            }
            flowVideoRepository.updateScene(existingScene.id, {
              imagePrompt: entry.imagePrompt,
              ...(entry.refOverrides ? { refOverrides: entry.refOverrides } : {}),
              useApprovedImageId: null,
              selectedImageAssetId: null,
              selectedVideoAssetId: null,
              status: 'draft',
              errorMessage: null,
            })
            updatedInPlaceCount++
            affectedSceneIds.add(existingScene.id)
          } else if (existingScene.status === 'draft') {
            affectedSceneIds.add(existingScene.id)
          }
          if (mapped) finalMappedItems.push({ ...mapped, sceneNumber: existingScene.sceneNumber, sceneId: existingScene.id, surface: 'images' })
          return
        }
        const key = normalizePromptKey(entry.imagePrompt)
        const existingByP = key ? existingByPrompt.get(key) : undefined
        if (existingByP) {
          if (existingByP.status === 'draft' || existingByP.status === 'failed') {
            affectedSceneIds.add(existingByP.id)
          }
          if (mapped) finalMappedItems.push({ ...mapped, sceneNumber: existingByP.sceneNumber, sceneId: existingByP.id, surface: 'images' })
          return
        }
        toAppend.push({ entry, mapped })
      })

      if (toAppend.length > 0) {
        const beforeIds = new Set(reusableBatch.scenes.map((s) => s.id))
        const imported = flowVideoQueueService.importScenes(
          batch.id,
          toAppend.map((t) => t.entry),
          false,
          false,
          'images',
        )
        const createdScenes = (imported?.scenes ?? []).filter((s) => !beforeIds.has(s.id))
        toAppend.forEach((item, idx) => {
          const created = createdScenes[idx]
          if (!created) return
          affectedSceneIds.add(created.id)
          if (item.mapped) finalMappedItems.push({ ...item.mapped, sceneNumber: created.sceneNumber, sceneId: created.id, surface: 'images' })
        })
      }
      batchId = batch.id
      sceneCount = toAppend.length + updatedInPlaceCount
    } else {
      const imported = flowVideoQueueService.importScenes(
        batch.id,
        entries,
        false,
        false,
        isVideoTarget ? 'videos' : 'images',
      )
      const createdScenes = imported?.scenes ?? []
      createdScenes.forEach((scene, idx) => {
        if (isVideoTarget && approvedStartFrameBySceneNum.size > 0) {
          const startFrameId = approvedStartFrameBySceneNum.get(entries[idx]?.sceneNumber ?? scene.sceneNumber)
          if (startFrameId) {
            flowVideoRepository.updateScene(scene.id, { useApprovedImageId: startFrameId })
          }
        }
        affectedSceneIds.add(scene.id)
        const mapped = mappedItems[idx]
        if (mapped) {
          finalMappedItems.push({
            ...mapped,
            sceneNumber: scene.sceneNumber,
            sceneId: scene.id,
            surface: isVideoTarget ? 'videos' : 'images',
          })
        }
      })
      batchId = batch.id
      sceneCount = entries.length
    }
  }

  const nextDirection = plan.direction
    ? {
        ...plan.direction,
        layerA:
          input.target === 'layerA_frames' || input.target === 'all_frames'
            ? plan.direction.layerA.map((s) => (s.approved ? s : { ...s, frameStatus: 'sent_to_flow' as const }))
            : plan.direction.layerA,
        layerB:
          input.target === 'layerB_frames' || input.target === 'all_frames'
            ? plan.direction.layerB.map((s) => {
                if (s.approved) return s
                const updatedPrompt = reLockedLayerBPrompts.get(s.id)
                return {
                  ...s,
                  ...(updatedPrompt ? { imagePrompt: updatedPrompt } : {}),
                  frameStatus: 'sent_to_flow' as const,
                }
              })
            : plan.direction.layerB,
      }
    : null

  const refIds = new Set(plan.references.map((r) => r.id))
  const prevMapForBatch = (plan.flowLinks.batchMaps ?? []).find((m) => m.batchId === batchId)
  const mergedItemsByKey = new Map<string, LiveDirectorFlowBatchMap['items'][number]>()
  for (const item of prevMapForBatch?.items ?? []) {
    const surface = item.surface ?? (prevMapForBatch?.kind === 'layerB_videos' ? 'videos' : 'images')
    mergedItemsByKey.set(`${surface}:${item.target}:${item.itemId}`, { ...item, surface })
  }
  for (const item of finalMappedItems) {
    const surface = item.surface ?? (isVideoTarget ? 'videos' : 'images')
    mergedItemsByKey.set(`${surface}:${item.target}:${item.itemId}`, { ...item, surface })
  }
  const otherMaps = (plan.flowLinks.batchMaps ?? []).filter((m) => m.batchId !== batchId)
  const nextMaps: LiveDirectorFlowBatchMap[] = [
    ...otherMaps,
    { batchId, kind: input.target, items: [...mergedItemsByKey.values()] },
  ].slice(-24)

  const continuity = resolveContinuityContext(plan, workspace.artistCast, workspace.secondaryArtistCast ?? null)
  const updated = writePersistedPlan(
    {
      ...plan,
      direction: nextDirection
        ? {
            ...nextDirection,
            validation: validateLiveDirectionPlan(
              plan.durationSec || 1,
              nextDirection.layerA,
              nextDirection.layerB,
              refIds,
              continuity,
              nextDirection.cameraRig,
            ),
          }
        : null,
      flowLinks: {
        referencesBatchId: !isVideoTarget ? batchId : plan.flowLinks.referencesBatchId,
        framesBatchId:
          !isVideoTarget && (input.target === 'layerA_frames' || input.target === 'layerB_frames' || input.target === 'all_frames' || Boolean(plan.flowLinks.framesBatchId))
            ? batchId
            : plan.flowLinks.framesBatchId,
        videosBatchId: isVideoTarget ? batchId : plan.flowLinks.videosBatchId ?? null,
        batchMaps: nextMaps,
      },
    },
    deps,
  )

  let startedCount = 0
  let autoStartError: string | null = null
  if (input.autoStart && (!deps.sendToFlowBatch || deps.startFlowBatch)) {
    try {
      const freshBatch = flowVideoRepository.getBatch(batchId)
      const expectedMode = isVideoTarget ? 'image_then_animate' : 'image_only'
      const eligibleStatuses = new Set(['draft', 'paused', 'failed', 'cancelled'])
      const affectedSet = affectedSceneIds.size > 0 ? affectedSceneIds : null
      const pendingIds = (freshBatch?.scenes ?? [])
        .filter(
          (s) =>
            s.mode === expectedMode &&
            eligibleStatuses.has(s.status) &&
            (!affectedSet || affectedSet.has(s.id)),
        )
        .map((s) => s.id)
      if (pendingIds.length > 0) {
        const startFn = deps.startFlowBatch ?? ((id, opts) => flowVideoQueueService.startBatch(id, opts))
        await startFn(batchId, {
          onlySceneIds: pendingIds,
          confirmedPaidRun: true,
          bulk: pendingIds.length > 1,
        })
        startedCount = pendingIds.length
      }
    } catch (startErr) {
      autoStartError =
        startErr instanceof Error && startErr.message
          ? startErr.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim()
          : 'Cenas adicionadas ao Estúdio Flow, mas não foi possível iniciar a geração automática agora.'
    }
  }

  return {
    batchId,
    sceneCount,
    affectedSceneIds: [...affectedSceneIds],
    startedCount,
    autoStartError,
    plan: updated,
  }
}

/** Sincroniza imagens e vídeos aprovados no Estúdio Flow embutido de volta para o plano do Live Director. */
export async function syncLiveDirectorFlowOutputs(
  projectId: string,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorSyncFlowResult> {
  const workspace = await getLiveDirectorWorkspace(projectId, deps)
  const plan = workspace.plan
  const rawBatches = deps.listFlowBatches ? deps.listFlowBatches(projectId) : flowVideoRepository.listBatches(projectId)
  const prefSet = new Set([plan.flowLinks.framesBatchId, plan.flowLinks.referencesBatchId].filter((id): id is string => Boolean(id)))
  const batches = [...rawBatches].sort((a, b) => scoreImageBatch(b, prefSet) - scoreImageBatch(a, prefSet))
  const batchById = new Map(batches.map((b) => [b.id, b]))

  const maps: LiveDirectorFlowBatchMap[] = [...(plan.flowLinks.batchMaps ?? [])]
  // Fallback para lotes legados criados antes do batchMaps
  if (plan.flowLinks.referencesBatchId && !maps.some((m) => m.batchId === plan.flowLinks.referencesBatchId)) {
    const plannedRefs = plan.references.filter((r) => r.source !== 'uploaded')
    maps.push({
      batchId: plan.flowLinks.referencesBatchId,
      kind: 'references',
      items: plannedRefs.map((ref, idx) => ({ sceneNumber: idx + 1, target: 'ref' as const, itemId: ref.id })),
    })
  }

  let syncedReferences = 0
  let syncedLayerA = 0
  let syncedLayerB = 0
  let syncedVideos = 0

  const nextRefs = plan.references.map((r) => ({ ...r }))
  const nextLayerA = plan.direction ? plan.direction.layerA.map((s) => ({ ...s })) : []
  const nextLayerB = plan.direction ? plan.direction.layerB.map((s) => ({ ...s })) : []

  const refById = new Map(nextRefs.map((r) => [r.id, r]))
  const layerAById = new Map(nextLayerA.map((s) => [s.id, s]))
  const layerBById = new Map(nextLayerB.map((s) => [s.id, s]))

  // Exige aprovação explícita (`approvalStatus === 'approved'`), priorizando a versão atualmente selecionada (v2 > v1).
  const pickApprovedImage = (scene: FlowVideoBatch['scenes'][number]) => {
    const selected = scene.selectedImageAssetId
      ? scene.assets.find(
          (a) =>
            a.id === scene.selectedImageAssetId &&
            a.kind === 'generated_image' &&
            a.approvalStatus === 'approved' &&
            Boolean(a.filePath) &&
            fs.existsSync(a.filePath),
        )
      : undefined
    if (selected) return selected
    return [...scene.assets]
      .reverse()
      .find(
        (a) =>
          a.kind === 'generated_image' &&
          a.approvalStatus === 'approved' &&
          Boolean(a.filePath) &&
          fs.existsSync(a.filePath),
      )
  }

  const isVideoAsset = (kind: string) => kind === 'animated_video' || kind === 'direct_video'
  // Prioriza a versão de vídeo selecionada (ex.: v2) antes de cair na versão mais recente aprovada/válida.
  const pickApprovedVideo = (scene: FlowVideoBatch['scenes'][number]) => {
    const selected = scene.selectedVideoAssetId
      ? scene.assets.find(
          (a) =>
            a.id === scene.selectedVideoAssetId &&
            isVideoAsset(a.kind) &&
            a.approvalStatus !== 'rejected' &&
            Boolean(a.filePath) &&
            fs.existsSync(a.filePath),
        )
      : undefined
    if (selected) return selected
    return [...scene.assets]
      .reverse()
      .find((a) => isVideoAsset(a.kind) && a.approvalStatus !== 'rejected' && Boolean(a.filePath) && fs.existsSync(a.filePath))
  }

  const hasRejectedMatch = (scene: FlowVideoBatch['scenes'][number], currentPath: string | null | undefined) => {
    if (!currentPath) return false
    const norm = path.resolve(currentPath).toLowerCase()
    return scene.assets.some(
      (a) =>
        a.kind === 'generated_image' &&
        a.approvalStatus === 'rejected' &&
        Boolean(a.filePath) &&
        path.resolve(a.filePath).toLowerCase() === norm,
    )
  }

  // Passo 1: sincronização exata via batchMaps (prioriza sceneId imutável; fallback sceneNumber filtrado por superfície Imagens vs Vídeos)
  for (const mapEntry of maps) {
    const batch = batchById.get(mapEntry.batchId)
    if (!batch) continue
    for (const item of mapEntry.items) {
      const itemSurface = item.surface ?? (mapEntry.kind === 'layerB_videos' ? 'videos' : 'images')
      const matchesSurface = (s: FlowVideoBatch['scenes'][number]) => {
        if (!s.mode) return true
        return itemSurface === 'videos' ? s.mode !== 'image_only' : s.mode === 'image_only'
      }
      const scene =
        (item.sceneId ? batch.scenes.find((s) => s.id === item.sceneId) : undefined) ??
        batch.scenes.find((s) => s.sceneNumber === item.sceneNumber && matchesSurface(s))
      if (!scene) continue
      const isVideoScene = scene.mode === 'image_then_animate' || scene.mode === 'direct_video' || itemSurface === 'videos'
      const approvedImg = isVideoScene ? undefined : pickApprovedImage(scene)
      const approvedVid = pickApprovedVideo(scene)

      if (item.target === 'ref') {
        const targetRef = refById.get(item.itemId)
        if (!targetRef || targetRef.source === 'uploaded') continue
        const promptDiverged =
          Boolean((targetRef.prompt ?? '').trim()) &&
          Boolean((scene.imagePrompt ?? '').trim()) &&
          normalizePromptKey(scene.imagePrompt ?? '') !== normalizePromptKey(targetRef.prompt ?? '')
        if (approvedImg && !promptDiverged) {
          if (targetRef.filePath !== approvedImg.filePath || !targetRef.approved) {
            targetRef.filePath = approvedImg.filePath
            targetRef.source = 'flow_generated'
            targetRef.approved = true
            syncedReferences++
          }
        } else if (!approvedImg && hasRejectedMatch(scene, targetRef.filePath)) {
          targetRef.filePath = null
          targetRef.source = 'flow_planned'
          targetRef.approved = false
        }
      } else if (item.target === 'A') {
        const targetA = layerAById.get(item.itemId)
        if (!targetA) continue
        const promptDiverged =
          Boolean((targetA.imagePrompt ?? '').trim()) &&
          Boolean((scene.imagePrompt ?? '').trim()) &&
          normalizePromptKey(scene.imagePrompt ?? '') !== normalizePromptKey(targetA.imagePrompt ?? '')
        if (approvedImg && !promptDiverged) {
          if (targetA.frameImagePath !== approvedImg.filePath || !targetA.approved) {
            targetA.frameImagePath = approvedImg.filePath
            targetA.frameStatus = 'approved'
            targetA.approved = true
            syncedLayerA++
          }
        } else if (!approvedImg && hasRejectedMatch(scene, targetA.frameImagePath)) {
          targetA.frameImagePath = null
          targetA.frameStatus = 'pending'
          targetA.approved = false
        }
      } else if (item.target === 'B') {
        const targetB = layerBById.get(item.itemId)
        if (!targetB) continue
        if (!isVideoScene) {
          const promptDiverged =
            Boolean((targetB.imagePrompt ?? '').trim()) &&
            Boolean((scene.imagePrompt ?? '').trim()) &&
            normalizePromptKey(scene.imagePrompt ?? '') !== normalizePromptKey(targetB.imagePrompt ?? '')
          if (approvedImg && !promptDiverged) {
            if (targetB.frameImagePath !== approvedImg.filePath || !targetB.approved) {
              targetB.frameImagePath = approvedImg.filePath
              targetB.frameStatus = 'approved'
              targetB.approved = true
              syncedLayerB++
            }
          } else if (!approvedImg && hasRejectedMatch(scene, targetB.frameImagePath)) {
            targetB.frameImagePath = null
            targetB.frameStatus = 'pending'
            targetB.approved = false
          }
        }
        if (approvedVid && targetB.videoPath !== approvedVid.filePath) {
          targetB.videoPath = approvedVid.filePath
          syncedVideos++
        }
      }
    }
  }

  const canonicalImageBatch = deps.listFlowBatches
    ? batches.find((b) => b.mode === 'image_only') ?? null
    : findCanonicalLiveDirectorImageBatch(projectId, [plan.flowLinks.framesBatchId, plan.flowLinks.referencesBatchId])

  // Passo 2: recuperação resiliente apenas no lote canônico ativo (evita ressuscitar imagens de cantores/conceitos antigos)
  const fallbackBatches = canonicalImageBatch ? [canonicalImageBatch] : batches
  const approvedScenesAcrossBatches: Array<{ promptKey: string; rawPrompt: string; filePath: string }> = []
  for (const batch of fallbackBatches) {
    for (const scene of batch.scenes) {
      if (scene.mode && scene.mode !== 'image_only') continue
      const approvedImg = pickApprovedImage(scene)
      if (!approvedImg) continue
      approvedScenesAcrossBatches.push({
        promptKey: normalizePromptKey(scene.imagePrompt),
        rawPrompt: scene.imagePrompt || '',
        filePath: approvedImg.filePath,
      })
    }
  }

  const activeArtistToken = workspace.artistCast ? normalizeNameToken(workspace.artistCast.stageName) : ''
  const secondaryArtistToken = workspace.secondaryArtistCast ? normalizeNameToken(workspace.secondaryArtistCast.stageName) : ''
  const matchesRoleSignature = (role: LiveDirectorReferenceRole, rawPrompt: string): boolean => {
    const lower = rawPrompt.toLowerCase()
    const normPrompt = normalizeNameToken(rawPrompt)
    if (role === 'singer') {
      const hasSheet = lower.includes('charactersheet turnaround') || lower.includes('studio charactersheet')
      if (!hasSheet) return false
      if (
        secondaryArtistToken &&
        normPrompt.includes(secondaryArtistToken) &&
        (!activeArtistToken || !normPrompt.includes(activeArtistToken))
      ) {
        return false
      }
      return !activeArtistToken || normPrompt.includes(activeArtistToken)
    }
    if (role === 'co_singer') {
      const hasSheet = lower.includes('charactersheet turnaround') || lower.includes('studio charactersheet')
      if (!hasSheet || !secondaryArtistToken) return false
      return normPrompt.includes(secondaryArtistToken) && (!activeArtistToken || !normPrompt.includes(activeArtistToken))
    }
    if (role === 'band') return lower.includes('band charactersheet')
    if (role === 'microphone') return lower.includes('product charactersheet') && lower.includes('microphone')
    if (role === 'venue') return lower.includes('empty stage set') || lower.includes('architectural establishing photograph')
    if (role === 'stage') return lower.includes('placing everyone together')
    return false
  }

  for (const ref of nextRefs) {
    if (ref.filePath && fs.existsSync(ref.filePath)) continue
    const refKey = normalizePromptKey(ref.prompt)
    const found =
      (refKey ? approvedScenesAcrossBatches.find((s) => s.promptKey === refKey) : undefined) ??
      approvedScenesAcrossBatches.find((s) => matchesRoleSignature(ref.role, s.rawPrompt))
    if (found) {
      ref.filePath = found.filePath
      ref.source = 'flow_generated'
      ref.approved = true
      syncedReferences++
    }
  }

  for (const sceneA of nextLayerA) {
    if (sceneA.frameImagePath && fs.existsSync(sceneA.frameImagePath)) continue
    const key = normalizePromptKey(sceneA.imagePrompt)
    if (!key) continue
    const found = approvedScenesAcrossBatches.find((s) => s.promptKey === key)
    if (found) {
      sceneA.frameImagePath = found.filePath
      sceneA.frameStatus = 'approved'
      sceneA.approved = true
      syncedLayerA++
    }
  }

  for (const sceneB of nextLayerB) {
    if (sceneB.frameImagePath && fs.existsSync(sceneB.frameImagePath)) continue
    const key = normalizePromptKey(sceneB.imagePrompt)
    if (!key) continue
    const found = approvedScenesAcrossBatches.find((s) => s.promptKey === key)
    if (found) {
      sceneB.frameImagePath = found.filePath
      sceneB.frameStatus = 'approved'
      sceneB.approved = true
      syncedLayerB++
    }
  }

  const refIds = new Set(nextRefs.map((r) => r.id))
  const continuity = resolveContinuityContext(
    { concept: plan.concept, references: nextRefs, secondaryChannelId: plan.secondaryChannelId },
    workspace.artistCast,
    workspace.secondaryArtistCast ?? null,
  )
  const nextDirection = plan.direction
    ? {
        ...plan.direction,
        layerA: nextLayerA,
        layerB: nextLayerB,
        validation: validateLiveDirectionPlan(plan.durationSec || 1, nextLayerA, nextLayerB, refIds, continuity, plan.direction.cameraRig),
      }
    : null

  const updated = writePersistedPlan(
    {
      ...plan,
      references: nextRefs,
      direction: nextDirection,
      flowLinks: {
        ...plan.flowLinks,
        ...(canonicalImageBatch ? { referencesBatchId: canonicalImageBatch.id } : {}),
        ...(canonicalImageBatch && nextDirection ? { framesBatchId: canonicalImageBatch.id } : {}),
      },
    },
    deps,
  )

  return {
    workspace: { ...workspace, plan: updated },
    syncedReferences,
    syncedLayerA,
    syncedLayerB,
    syncedVideos,
  }
}

/** Prepara a fila real do ComfyUI / RunPod (LipSync LTX-2.3) diretamente para o Live Director (Camada A = Áudio 1; Camada B = Áudio 2 sem vocal). */
export async function prepareLiveDirectorLipSyncQueue(
  input: LiveDirectorPrepareLipSyncInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorPrepareLipSyncResult> {
  const layerLabel =
    input.layer === 'AB'
      ? 'Preparando fila unificada A + B (ComfyUI / RunPod)…'
      : input.layer === 'A'
        ? 'Preparando fila Camada A · LipSync (ComfyUI / RunPod)…'
        : 'Preparando fila Camada B · Áudio 2 (ComfyUI / RunPod)…'
  return runLiveDirectorTrackedTask({
    projectId: input.projectId,
    kind: 'lipsync_prepare',
    busyKey: `prep_${input.layer}`,
    label: layerLabel,
    run: () => prepareLiveDirectorLipSyncQueueImpl(input, deps),
    summarize: (res) => `Fila RunPod/ComfyUI pronta com ${res.preparedCount} cena(s).`,
  })
}

async function prepareLiveDirectorLipSyncQueueImpl(
  input: LiveDirectorPrepareLipSyncInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorPrepareLipSyncResult> {
  const synced = await syncLiveDirectorFlowOutputs(input.projectId, deps)
  const plan = synced.workspace.plan
  const direction = plan.direction
  if (!direction) throw new Error('Gere a direção em duas camadas antes de preparar a fila de LipSync/Vídeos.')

  const activeComfy = listComfyViews().some(
    (v) => v.batch.projectId === input.projectId && isComfyBatchInProgress(v.batch.status),
  )
  if (activeComfy) {
    throw new Error('Já existe uma geração ComfyUI/RunPod em andamento para este show. Aguarde ou cancele antes de substituir a fila.')
  }

  const track = musicRepository.get(input.trackId)
  if (!track || track.projectId !== input.projectId || !fs.existsSync(track.originalPath)) {
    throw new Error('O Áudio 1 (master original) não foi encontrado no disco.')
  }

  const includesLayerA = input.layer === 'A' || input.layer === 'AB'
  const includesLayerB = input.layer === 'B' || input.layer === 'AB'
  const hasLayerBBeatScenes = direction.layerB.some((s) => s.audioSource === 'instrumental_no_vocals')

  if (includesLayerB && (input.layer === 'B' || hasLayerBBeatScenes)) {
    if (
      plan.instrumentalAudio.status !== 'ready' ||
      !plan.instrumentalAudio.filePath ||
      !fs.existsSync(plan.instrumentalAudio.filePath)
    ) {
      throw new Error('Prepare o Áudio 2 sem vocal (Demucs ou upload) na Etapa 1 antes de preparar B-rolls no beat para ComfyUI.')
    }
  }

  const projectFolder = resolveExistingLiveDirectorProjectFolder(input.projectId)
  if (!projectFolder) {
    throw new Error('Defina a pasta do show (suba a música ou clique em "Trocar pasta" no topo) antes de preparar o LipSync.')
  }
  const audioOutDirA = path.join(projectFolder, 'live-director-lipsync', 'camada-a-audio-1')
  const audioOutDirB = path.join(projectFolder, 'live-director-lipsync', 'camada-b-audio-2-sem-vocal')
  if (includesLayerA) fs.mkdirSync(audioOutDirA, { recursive: true })
  if (includesLayerB) fs.mkdirSync(audioOutDirB, { recursive: true })

  const sliceWav =
    deps.exportWavSlice ??
    (async ({ sourcePath, targetPath, startSec, endSec }) => {
      const args = buildFfmpegExportArgs({
        sourcePath,
        targetPath,
        start: startSec,
        end: endSec,
        format: 'wav',
        applyFade: false,
      })
      await runFfmpeg(args)
    })

  type PreparedScene = {
    layer: 'A' | 'B'
    sceneId: string
    label: string
    prompt: string
    lyrics: string
    imagePath: string
    subject: 'singer' | 'band'
    sourceAudio: string
    startSec: number
    endSec: number
    wavFile: string
  }

  const ready: PreparedScene[] = []
  let missingFrameCount = 0
  let layerACount = 0
  let layerBCount = 0

  const isDuetLipSync = Boolean(synced.workspace.secondaryArtistCast || plan.secondaryChannelId)
  const primarySingerName = synced.workspace.artistCast?.stageName
  const secondarySingerName = synced.workspace.secondaryArtistCast?.stageName

  let sanitizedAnyPrompt = false
  if (includesLayerA) {
    for (const scene of direction.layerA) {
      if (!scene.frameImagePath || !fs.existsSync(scene.frameImagePath)) {
        missingFrameCount++
        continue
      }
      const cleanPrompt =
        sanitizeLiveDirectorSingleFrameVideoPrompt(scene.videoPrompt, {
          requiresLipSync: scene.requiresLipSync,
          includeSingleShotAnchor: true,
          vocalist: scene.vocalist,
          isDuet: isDuetLipSync,
          primarySingerName: isDuetLipSync ? primarySingerName : undefined,
          secondarySingerName: isDuetLipSync ? secondarySingerName : undefined,
        }) || scene.videoPrompt.trim()
      if (cleanPrompt !== scene.videoPrompt) sanitizedAnyPrompt = true
      layerACount++
      const vocalistSuffix =
        isDuetLipSync && scene.requiresLipSync
          ? scene.vocalist === 'secondary'
            ? ` · ${secondarySingerName ?? 'Cantor 2'}`
            : scene.vocalist === 'both'
              ? ' · Dueto'
              : ` · ${primarySingerName ?? 'Cantor 1'}`
          : ''
      ready.push({
        layer: 'A',
        sceneId: scene.id,
        label: `A${String(scene.cutNumber).padStart(2, '0')} · ${scene.section}${vocalistSuffix}`,
        prompt: cleanPrompt,
        lyrics: scene.lyricExcerpt,
        imagePath: scene.frameImagePath,
        subject: scene.requiresLipSync ? 'singer' : 'band',
        sourceAudio: track.originalPath,
        startSec: scene.startSec,
        endSec: scene.endSec,
        wavFile: path.join(audioOutDirA, `A${String(scene.cutNumber).padStart(3, '0')}.wav`),
      })
    }
  }
  if (includesLayerB && plan.instrumentalAudio.filePath && fs.existsSync(plan.instrumentalAudio.filePath)) {
    for (const scene of direction.layerB) {
      if (scene.audioSource !== 'instrumental_no_vocals') continue
      if (!scene.frameImagePath || !fs.existsSync(scene.frameImagePath)) {
        missingFrameCount++
        continue
      }
      const cleanPrompt =
        sanitizeLiveDirectorSingleFrameVideoPrompt(scene.videoPrompt, {
          requiresLipSync: false,
          includeSingleShotAnchor: true,
          brollKind: scene.kind,
        }) || scene.videoPrompt.trim()
      if (cleanPrompt !== scene.videoPrompt) sanitizedAnyPrompt = true
      layerBCount++
      ready.push({
        layer: 'B',
        sceneId: scene.id,
        label: `B${String(scene.index).padStart(2, '0')} · ${scene.title}`,
        prompt: cleanPrompt,
        lyrics: '',
        imagePath: scene.frameImagePath,
        subject: 'band',
        sourceAudio: plan.instrumentalAudio.filePath,
        startSec: scene.startSec,
        endSec: scene.endSec,
        wavFile: path.join(audioOutDirB, `B${String(scene.index).padStart(3, '0')}.wav`),
      })
    }
  }

  if (ready.length === 0) {
    throw new Error(
      input.layer === 'A'
        ? 'Nenhum frame da Camada A foi aprovado ainda no Estúdio Flow (Etapa 4). Gere e aprove as imagens primeiro.'
        : input.layer === 'B'
          ? 'Nenhum frame da Camada B (modo Áudio 2 sem vocal) foi aprovado ainda no Estúdio Flow (Etapa 4).'
          : 'Nenhum frame aprovado encontrado nas Camadas A e B ainda no Estúdio Flow (Etapa 4).',
    )
  }

  // Mapeia o número exato (1..N) de cada cena na fila RunPod para o roteamento automático nas 4 faixas do Editor.
  const runpodNumberByAId = new Map<string, number>()
  const runpodNumberByBId = new Map<string, number>()
  ready.forEach((item, idx) => {
    const num = idx + 1
    if (item.layer === 'A') runpodNumberByAId.set(item.sceneId, num)
    else runpodNumberByBId.set(item.sceneId, num)
  })

  // Recorta TODOS os WAVs primeiro antes de substituir a fila ativa (evita perder a fila anterior se o FFmpeg falhar no meio).
  for (const item of ready) {
    await sliceWav({
      sourcePath: item.sourceAudio,
      targetPath: item.wavFile,
      startSec: item.startSec,
      endSec: item.endSec,
    })
  }

  // Substitui a fila LipSync ativa de forma ATÔMICA: cria todos os novos itens antes de apagar os anteriores,
  // e faz rollback em caso de erro no meio (evita deixar a fila quebrada com apenas 1/24 cenas).
  const existing = lipSyncRefRepository.list({ projectId: input.projectId, status: 'active' })
  const refIds: string[] = []
  try {
    for (const item of ready) {
      try {
        const created = lipSyncRefRepository.create({
          projectId: input.projectId,
          label: item.label,
          prompt: item.prompt,
          lyrics: item.lyrics,
          imagePath: item.imagePath,
          subject: item.subject,
        })
        refIds.push(created.id)
        await lipSyncRefRepository.setAudio(created.id, item.wavFile)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        throw new Error(`Falha ao carregar cena ${item.label} (${path.basename(item.imagePath)}): ${msg}`)
      }
    }
  } catch (err) {
    for (const createdId of refIds) {
      try {
        lipSyncRefRepository.remove(createdId)
      } catch {
        /* melhor esforço no rollback */
      }
    }
    throw err
  }

  for (const old of existing) {
    lipSyncRefRepository.remove(old.id)
  }

  // Persiste os prompts higienizados + numeração exata do lote RunPod (1..N) no plano salvo após commit da fila.
  const cleanedPlan = writePersistedPlan(
    {
      ...plan,
      direction: {
        ...direction,
        layerA: direction.layerA.map((s) => ({
          ...s,
          videoPrompt: sanitizedAnyPrompt
            ? sanitizeLiveDirectorSingleFrameVideoPrompt(s.videoPrompt, {
                requiresLipSync: s.requiresLipSync,
                includeSingleShotAnchor: true,
                vocalist: s.vocalist,
                isDuet: isDuetLipSync,
                primarySingerName: isDuetLipSync ? primarySingerName : undefined,
                secondarySingerName: isDuetLipSync ? secondarySingerName : undefined,
              }) || s.videoPrompt
            : s.videoPrompt,
          runpodSceneNumber: includesLayerA ? (runpodNumberByAId.get(s.id) ?? null) : (s.runpodSceneNumber ?? null),
        })),
        layerB: direction.layerB.map((s) => ({
          ...s,
          videoPrompt: sanitizedAnyPrompt
            ? sanitizeLiveDirectorSingleFrameVideoPrompt(s.videoPrompt, {
                requiresLipSync: false,
                includeSingleShotAnchor: true,
                brollKind: s.kind,
              }) || s.videoPrompt
            : s.videoPrompt,
          // Em `AB`, guarda o número combinado na pasta `lipsync/` (ex.: 25..34).
          // Em `A` ou `B` separado, limpa o número combinado para não confundir com `lipsync-broll/`.
          runpodSceneNumber: input.layer === 'AB' ? (runpodNumberByBId.get(s.id) ?? null) : null,
        })),
      },
    },
    deps,
  )
  const finalWorkspace = { ...synced.workspace, plan: cleanedPlan }

  return {
    workspace: finalWorkspace,
    layer: input.layer,
    preparedCount: refIds.length,
    layerACount,
    layerBCount,
    missingFrameCount,
    refIds,
    outputDir: path.join(projectFolder, input.layer === 'B' ? 'lipsync-broll' : COMFY_DOWNLOAD_SUBDIR),
  }
}

/** Prepara ou vincula o Áudio 2 (Instrumental sem vocal) para a Camada B via Demucs ou upload manual. */
export async function prepareLiveDirectorInstrumental(
  input: LiveDirectorPrepareInstrumentalInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  return runLiveDirectorTrackedTask({
    projectId: input.projectId,
    kind: 'instrumental',
    busyKey: 'instrumental',
    label: input.clearUploaded
      ? 'Removendo instrumental vinculado…'
      : input.uploadedFilePath
        ? 'Vinculando Áudio 2 instrumental…'
        : 'Separando Áudio 2 sem vocal (Demucs)…',
    run: () => prepareLiveDirectorInstrumentalImpl(input, deps),
    summarize: (res) => res.plan.instrumentalAudio.detail || 'Áudio 2 (sem vocal) pronto para a Camada B.',
  })
}

async function prepareLiveDirectorInstrumentalImpl(
  input: LiveDirectorPrepareInstrumentalInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorWorkspaceSnapshot> {
  const workspace = await getLiveDirectorWorkspace(input.projectId, deps)
  const track = musicRepository.get(input.trackId)
  if (!track || track.projectId !== input.projectId) {
    throw new Error('Selecione uma música válida deste projeto antes de preparar o Áudio 2 sem vocal.')
  }
  const masterDuration = workspace.plan.durationSec || track.duration || 0

  if (input.clearUploaded) {
    const resolved = await resolveInstrumentalState(undefined, track.originalPath, masterDuration, deps, track.id)
    const updated = writePersistedPlan({ ...workspace.plan, trackId: track.id, instrumentalAudio: resolved }, deps)
    return { ...workspace, plan: updated }
  }

  if (input.uploadedFilePath) {
    const resolvedPath = path.resolve(input.uploadedFilePath)
    if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
      throw new Error('O arquivo instrumental selecionado não foi encontrado no disco.')
    }
    // Copia o instrumental importado para a pasta permitida de stems (music-intelligence/stems/uploaded)
    // para o player local (`atlas-media://`) tocar normalmente mesmo vindo de Downloads/Desktop.
    const uploadedDir = path.join(
      deps.getUserDataDir ? deps.getUserDataDir() : getUserDataPath(),
      'music-intelligence',
      'stems',
      'uploaded',
      input.projectId,
    )
    let storedPath = resolvedPath
    try {
      fs.mkdirSync(uploadedDir, { recursive: true })
      const ext = path.extname(resolvedPath) || '.wav'
      const baseName = sanitizeWindowsFolderName(path.basename(resolvedPath, ext)) || 'instrumental'
      const dest = path.join(uploadedDir, `${baseName}${ext}`)
      if (path.resolve(dest).toLowerCase() !== resolvedPath.toLowerCase()) {
        fs.copyFileSync(resolvedPath, dest)
      }
      storedPath = dest
    } catch {
      storedPath = resolvedPath
    }
    const dur = await probeDurationSafe(storedPath, deps)
    const delta = dur !== null && masterDuration > 0 ? Math.round(Math.abs(dur - masterDuration) * 100) / 100 : null
    const instrumentalAudio: LiveDirectorInstrumentalTrack = {
      status: 'ready',
      source: 'uploaded',
      trackId: track.id,
      filePath: storedPath,
      fileName: path.basename(resolvedPath),
      durationSec: dur,
      durationDeltaSec: delta,
      detail:
        delta !== null && delta > 1
          ? `Instrumental importado (${path.basename(resolvedPath)}). Atenção: diferença de ${delta.toFixed(1)}s em relação ao Áudio 1 original.`
          : `Instrumental sem vocal importado (${path.basename(resolvedPath)}), pronto para a Camada B.`,
    }
    const freshWs = await getLiveDirectorWorkspace(input.projectId, deps)
    const updated = writePersistedPlan({ ...freshWs.plan, trackId: track.id, instrumentalAudio }, deps)
    return { ...freshWs, plan: updated }
  }

  // Separação local via Demucs (htdemucs --two-stems=vocals -> no_vocals.wav).
  if (!fs.existsSync(track.originalPath)) {
    throw new Error('O arquivo de áudio original não está acessível no disco.')
  }
  const hash = sha256FileSync(track.originalPath)
  if (!hash) throw new Error('Não foi possível calcular o hash do áudio original.')

  const separate = deps.separateSources ?? separateAudioSources
  if (!deps.separateSources) {
    await diagnoseMusicEnvironment(null, true).catch(() => undefined)
  }
  const result = await separate({
    sourcePath: track.originalPath,
    audioHash: hash,
    channels: 2,
    analysisSampleRate: 22050,
  })
  const noVocalsPath = demucsNoVocalsPath(hash, deps)
  if (result.mode !== 'demucs_stems' || !fs.existsSync(noVocalsPath)) {
    throw new Error(
      'Demucs não está instalado neste computador para separar o instrumental automaticamente. Você pode subir um arquivo instrumental pronto pelo botão "Subir instrumental sem vocal".',
    )
  }

  // Re-lê o plano MAIS RECENTE do disco após o Demucs concluir (evita apagar análise, conceito, refs ou direção criados durante a separação em segundo plano!).
  const latestWorkspace = await getLiveDirectorWorkspace(input.projectId, deps)
  if (latestWorkspace.plan.trackId && latestWorkspace.plan.trackId !== track.id) {
    return latestWorkspace
  }
  const latestDuration = latestWorkspace.plan.durationSec || track.duration || masterDuration
  const dur = await probeDurationSafe(noVocalsPath, deps)
  const delta = dur !== null && latestDuration > 0 ? Math.round(Math.abs(dur - latestDuration) * 100) / 100 : null
  const instrumentalAudio: LiveDirectorInstrumentalTrack = {
    status: 'ready',
    source: result.cacheHit ? 'demucs_cache' : 'demucs_generated',
    trackId: track.id,
    filePath: noVocalsPath,
    fileName: path.basename(noVocalsPath),
    durationSec: dur,
    durationDeltaSec: delta,
    detail: result.cacheHit
      ? 'Instrumental sem vocal (Demucs) reaproveitado do cache local.'
      : 'Instrumental sem vocal separado via Demucs (no_vocals.wav).',
  }
  const updated = writePersistedPlan({ ...latestWorkspace.plan, trackId: track.id, instrumentalAudio }, deps)
  return { ...latestWorkspace, plan: updated }
}

/** Exporta os recortes WAV sincronizados das duas camadas: Áudio 1 Original (Camada A) + Áudio 2 Sem Vocal (Camada B). */
export async function exportLiveDirectorDualAudios(
  input: LiveDirectorExportDualAudioInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorExportDualAudioResult> {
  return runLiveDirectorTrackedTask({
    projectId: input.projectId,
    kind: 'export_audios',
    busyKey: 'export_wav',
    label: 'Exportando recortes WAV (Camadas A + B)…',
    run: () => exportLiveDirectorDualAudiosImpl(input, deps),
    summarize: (res) =>
      res.usedInstrumental
        ? `WAVs exportados: ${res.layerACount} cortes Áudio 1 + ${res.layerBCount} cortes Áudio 2 em ${res.exportDir}`
        : `Exportados ${res.layerACount} cortes do Áudio 1 em ${res.exportDir}.`,
  })
}

async function exportLiveDirectorDualAudiosImpl(
  input: LiveDirectorExportDualAudioInput,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorExportDualAudioResult> {
  const workspace = await getLiveDirectorWorkspace(input.projectId, deps)
  const plan = workspace.plan
  const direction = plan.direction
  if (!direction) throw new Error('Gere a direção em duas camadas antes de exportar os áudios.')
  const folderPath = resolveExistingLiveDirectorProjectFolder(input.projectId)
  if (!folderPath) {
    throw new Error('Defina a pasta do show (suba a música ou clique em "Trocar pasta" no topo) antes de exportar os áudios.')
  }
  const track = musicRepository.get(input.trackId)
  if (!track || track.projectId !== input.projectId || !fs.existsSync(track.originalPath)) {
    throw new Error('O Áudio 1 (master original) não foi encontrado no disco.')
  }

  const sliceWav =
    deps.exportWavSlice ??
    (async ({ sourcePath, targetPath, startSec, endSec }) => {
      const args = buildFfmpegExportArgs({
        sourcePath,
        targetPath,
        start: startSec,
        end: endSec,
        format: 'wav',
        applyFade: false,
      })
      await runFfmpeg(args)
    })

  const baseDir = path.join(folderPath, 'live-director-audios')
  fs.mkdirSync(baseDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const exportDir = path.join(baseDir, `lote-${stamp}-${randomUUID().slice(0, 6)}`)
  const layerADir = path.join(exportDir, 'audio-1-camada-a-lipsync')
  fs.mkdirSync(layerADir, { recursive: true })

  const manifestLayerA: Array<Record<string, unknown>> = []
  for (const scene of direction.layerA) {
    const file = `${String(scene.cutNumber).padStart(3, '0')}-camada-a-${scene.requiresLipSync ? 'lipsync' : 'inst'}.wav`
    await sliceWav({
      sourcePath: track.originalPath,
      targetPath: path.join(layerADir, file),
      startSec: scene.startSec,
      endSec: scene.endSec,
    })
    manifestLayerA.push({
      sceneId: scene.id,
      cutNumber: scene.cutNumber,
      startSec: scene.startSec,
      endSec: scene.endSec,
      requiresLipSync: scene.requiresLipSync,
      audioSource: 'original_master',
      file: path.join('audio-1-camada-a-lipsync', file),
    })
  }

  const hasInstrumental = Boolean(
    plan.instrumentalAudio.status === 'ready' &&
      plan.instrumentalAudio.filePath &&
      fs.existsSync(plan.instrumentalAudio.filePath),
  )
  const layerBScenesWithAudio = direction.layerB.filter((s) => s.audioSource === 'instrumental_no_vocals')
  let layerBDir: string | null = null
  const manifestLayerB: Array<Record<string, unknown>> = []

  // Nunca usar o áudio vocal na Camada B: só exporta recortes B se o Áudio 2 sem vocal estiver pronto.
  if (hasInstrumental && layerBScenesWithAudio.length > 0) {
    layerBDir = path.join(exportDir, 'audio-2-camada-b-sem-vocal')
    fs.mkdirSync(layerBDir, { recursive: true })
    for (const scene of layerBScenesWithAudio) {
      const safeKind = scene.kind.replace(/[^a-z0-9_-]/gi, '')
      const file = `${String(scene.index).padStart(3, '0')}-camada-b-${safeKind}.wav`
      await sliceWav({
        sourcePath: plan.instrumentalAudio.filePath!,
        targetPath: path.join(layerBDir, file),
        startSec: scene.startSec,
        endSec: scene.endSec,
      })
      manifestLayerB.push({
        sceneId: scene.id,
        index: scene.index,
        kind: scene.kind,
        title: scene.title,
        startSec: scene.startSec,
        endSec: scene.endSec,
        engine: scene.engine,
        audioSource: 'instrumental_no_vocals',
        file: path.join('audio-2-camada-b-sem-vocal', file),
      })
    }
  }

  fs.writeFileSync(
    path.join(exportDir, 'manifesto.json'),
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        projectId: plan.projectId,
        trackId: track.id,
        audio1OriginalPath: track.originalPath,
        audio2InstrumentalPath: hasInstrumental ? plan.instrumentalAudio.filePath : null,
        audio2InstrumentalSource: plan.instrumentalAudio.source,
        layerA: manifestLayerA,
        layerB: manifestLayerB,
      },
      null,
      2,
    ),
    'utf8',
  )

  return {
    exportDir,
    layerADir,
    layerBDir,
    layerACount: manifestLayerA.length,
    layerBCount: manifestLayerB.length,
    usedInstrumental: hasInstrumental,
  }
}

const LIVE_DIRECTOR_PROTECTED_AUDIO_EXTS = new Set([
  '.mp3',
  '.wav',
  '.flac',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.wma',
  '.aiff',
  '.aif',
])

const LIVE_DIRECTOR_ATLAS_SUBDIRS = [
  'lipsync',
  'lipsync-broll',
  'live-director-lipsync',
  'live-director-audios',
  'videos',
  'Exportação',
  'Exportacao',
  'Shorts',
]

function isStrictlyInsideDir(rootDir: string, candidatePath: string): boolean {
  const rel = path.relative(path.resolve(rootDir), path.resolve(candidatePath))
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/**
 * Exclui completamente um show do Live Director (cadastro, plano, lotes/imagens/vídeos do Flow,
 * previews em AppData, fila LipSync, projeto vinculado no Editor e arquivos/subpastas gerados
 * pelo Atlas dentro da pasta do show), preservando SEMPRE a pasta do show e o arquivo original da música.
 */
export async function deleteLiveDirectorShow(
  projectId: string,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorDeleteShowResult> {
  const project = projectRepository.get(projectId)
  if (!project) throw new Error('Show não encontrado.')

  const activeComfy = listComfyViews().some(
    (v) => v.batch.projectId === projectId && isComfyBatchInProgress(v.batch.status),
  )
  if (activeComfy) {
    throw new Error('Este show está gerando vídeos no RunPod/ComfyUI agora. Cancele ou aguarde concluir antes de excluir.')
  }

  const flowBatches = flowVideoRepository.listBatches(projectId)
  // Bloqueia apenas quando há geração realmente ativa em andamento neste show —
  // filas pausadas/antigas (`queued` parado ou `reconciliationRequired` antigo) não impedem a exclusão.
  const activeFlow = flowBatches.some(
    (b) =>
      b.status === 'running' &&
      b.scenes.some(
        (s) =>
          s.status === 'generating_image' ||
          s.status === 'generating_video' ||
          s.jobs.some((j) => j.status === 'running'),
      ),
  )
  if (activeFlow) {
    throw new Error('Este show tem imagens ou vídeos em geração no Estúdio Flow agora. Pause ou cancele antes de excluir.')
  }
  // Pausa qualquer lote remanescente deste show antes de remover do banco para interromper timers pendentes.
  for (const b of flowBatches) {
    try {
      flowVideoQueueService.pauseBatch(b.id)
    } catch {
      /* best-effort */
    }
  }

  const db = getDb()
  const tracks = musicRepository.list({ projectId })
  const rawFolder = project.projectFolderPath?.trim() || null
  const resolvedFolder = rawFolder && fs.existsSync(rawFolder) && fs.statSync(rawFolder).isDirectory()
    ? path.resolve(rawFolder)
    : null

  const protectedPaths = new Set<string>()
  const preservedMusicFiles: string[] = []
  for (const t of tracks) {
    if (t.originalPath?.trim()) {
      const rp = path.resolve(t.originalPath)
      protectedPaths.add(rp.toLowerCase())
      if (fs.existsSync(rp)) preservedMusicFiles.push(path.basename(rp))
    }
    if (t.previewPath?.trim() && resolvedFolder && isStrictlyInsideDir(resolvedFolder, t.previewPath)) {
      protectedPaths.add(path.resolve(t.previewPath).toLowerCase())
    }
  }

  // Coleta caminhos conhecidos de mídias geradas pelo Atlas para este show antes de limpar o banco
  const knownAtlasFiles = new Set<string>()
  for (const img of flowImagesRegistry.listProjectImages(projectId)) {
    if (img.localPath) knownAtlasFiles.add(path.resolve(img.localPath))
  }
  for (const batch of flowBatches) {
    for (const scene of batch.scenes) {
      for (const asset of scene.assets) {
        if (asset.filePath) knownAtlasFiles.add(path.resolve(asset.filePath))
      }
    }
  }
  const savedPlan = readPersistedPlan(projectId, deps)
  if (savedPlan) {
    for (const ref of savedPlan.references) {
      if (ref.filePath) knownAtlasFiles.add(path.resolve(ref.filePath))
    }
    for (const s of savedPlan.direction?.layerA ?? []) {
      if (s.frameImagePath) knownAtlasFiles.add(path.resolve(s.frameImagePath))
    }
    for (const s of savedPlan.direction?.layerB ?? []) {
      if (s.frameImagePath) knownAtlasFiles.add(path.resolve(s.frameImagePath))
      if (s.videoPath) knownAtlasFiles.add(path.resolve(s.videoPath))
    }
  }
  const comfyBatchRows = db
    .prepare('SELECT id FROM comfy_batches WHERE project_id = ?')
    .all(projectId) as Array<{ id: string }>
  for (const b of comfyBatchRows) {
    const jobRows = db
      .prepare('SELECT output_path FROM comfy_jobs WHERE batch_id = ? AND output_path IS NOT NULL')
      .all(b.id) as Array<{ output_path: string }>
    for (const j of jobRows) {
      if (j.output_path) knownAtlasFiles.add(path.resolve(j.output_path))
    }
  }
  const editorProjectRows = db
    .prepare('SELECT id, last_export_path FROM editor_projects WHERE music_project_id = ?')
    .all(projectId) as Array<{ id: string; last_export_path: string | null }>
  for (const ep of editorProjectRows) {
    if (ep.last_export_path) knownAtlasFiles.add(path.resolve(ep.last_export_path))
  }

  // 1) Limpa arquivos e subpastas gerados pelo Atlas dentro da pasta do show, preservando SEMPRE a pasta e a música original
  let removedFolderFiles = 0
  let removedFolderDirs = 0
  const genericRoots = new Set(
    [
      os.homedir(),
      path.join(os.homedir(), 'Downloads'),
      path.join(os.homedir(), 'Desktop'),
      path.join(os.homedir(), 'Documents'),
    ].map((p) => path.resolve(p).toLowerCase()),
  )
  const canCleanFolder =
    Boolean(resolvedFolder) &&
    path.parse(resolvedFolder!).root !== resolvedFolder &&
    !genericRoots.has(resolvedFolder!.toLowerCase()) &&
    !projectRepository.getByFolderPath(resolvedFolder!, { excludeId: projectId })

  if (canCleanFolder && resolvedFolder) {
    const isProtectedAudio = (candidate: string): boolean => {
      const resolved = path.resolve(candidate)
      if (protectedPaths.has(resolved.toLowerCase())) return true
      const ext = path.extname(resolved).toLowerCase()
      const inRoot = path.dirname(resolved).toLowerCase() === resolvedFolder.toLowerCase()
      return inRoot && LIVE_DIRECTOR_PROTECTED_AUDIO_EXTS.has(ext)
    }

    // 1a) Remove subpastas criadas pelo Atlas (lipsync, lipsync-broll, videos, live-director-*, Exportação, Shorts)
    for (const sub of LIVE_DIRECTOR_ATLAS_SUBDIRS) {
      const subPath = path.join(resolvedFolder, sub)
      if (!fs.existsSync(subPath)) continue
      try {
        if (!fs.statSync(subPath).isDirectory()) continue
        const containsProtected = [...protectedPaths].some((p) => isStrictlyInsideDir(subPath, p))
        if (containsProtected) continue
        fs.rmSync(subPath, { recursive: true, force: true })
        removedFolderDirs++
      } catch {
        /* best-effort */
      }
    }

    // 1b) Remove arquivos conhecidos gerados pelo Atlas dentro da pasta (ex.: referências e frames baixados)
    for (const filePath of knownAtlasFiles) {
      if (!isStrictlyInsideDir(resolvedFolder, filePath)) continue
      if (isProtectedAudio(filePath)) continue
      try {
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          fs.rmSync(filePath, { force: true })
          removedFolderFiles++
        }
      } catch {
        /* best-effort */
      }
    }

    // 1c) Remove imagens/vídeos numerados gerados pelo Atlas Flow na raiz da pasta (ex.: 1.jpg..43.jpg, 1.mp4)
    const atlasMediaNamePattern =
      /^(?:\d+(?:[\s_-](?:v\d+|\d+))?|cena[-_\s]?\d+.*|scene[-_\s]?\d+.*)\.(?:png|jpe?g|webp|mp4|mov|mkv|webm)$/i
    try {
      for (const entry of fs.readdirSync(resolvedFolder, { withFileTypes: true })) {
        if (!entry.isFile()) continue
        const full = path.join(resolvedFolder, entry.name)
        if (isProtectedAudio(full)) continue
        if (atlasMediaNamePattern.test(entry.name)) {
          try {
            fs.rmSync(full, { force: true })
            removedFolderFiles++
          } catch {
            /* best-effort */
          }
        }
      }
    } catch {
      /* best-effort */
    }
  }

  // 2) Limpa todos os arquivos internos deste show em userData (plano Live Director, planos musicais, previews Flow, instrumental importado)
  const userData = deps.getUserDataDir ? deps.getUserDataDir() : getUserDataPath()
  const removeIfExists = (targetPath: string, recursive = false) => {
    try {
      if (fs.existsSync(targetPath)) fs.rmSync(targetPath, { recursive, force: true })
    } catch {
      /* best-effort */
    }
  }
  removeIfExists(planPath(projectId, deps))
  const plansDir = path.join(storeDir(deps), 'music-plans')
  try {
    if (fs.existsSync(plansDir)) {
      for (const name of fs.readdirSync(plansDir)) {
        if (name.startsWith(`${projectId}-`) && name.endsWith('.json')) {
          removeIfExists(path.join(plansDir, name))
        }
      }
    }
  } catch {
    /* best-effort */
  }
  removeIfExists(path.join(userData, 'flow-videos', projectId), true)
  removeIfExists(path.join(userData, 'music-intelligence', 'stems', 'uploaded', projectId), true)

  // 3) Remove referências LipSync (também limpa cópias em <userData>/lipsync-refs)
  const lipRows = db
    .prepare('SELECT id FROM lipsync_refs WHERE project_id = ?')
    .all(projectId) as Array<{ id: string }>
  for (const row of lipRows) {
    try {
      lipSyncRefRepository.remove(row.id)
    } catch {
      /* best-effort */
    }
  }

  // 4) Remove todos os registros no SQLite vinculados a este show (mantendo memórias globais/de artista do Neural e a música no disco)
  for (const ep of editorProjectRows) {
    try {
      db.prepare('DELETE FROM editor_assets WHERE project_id = ?').run(ep.id)
      db.prepare('DELETE FROM editor_projects WHERE id = ?').run(ep.id)
    } catch {
      /* tabela opcional */
    }
  }
  for (const b of comfyBatchRows) {
    try {
      db.prepare('DELETE FROM comfy_jobs WHERE batch_id = ?').run(b.id)
      db.prepare('DELETE FROM comfy_batches WHERE id = ?').run(b.id)
      db.prepare('DELETE FROM settings WHERE key IN (?, ?)').run(`comfyBatchSetup:${b.id}`, `comfyBatchAuth:${b.id}`)
    } catch {
      /* tabela opcional */
    }
  }

  const optionalDeletes: Array<[string, unknown[]]> = [
    ['DELETE FROM lipsync_refs WHERE project_id = ?', [projectId]],
    ['DELETE FROM flow_ref_tags WHERE project_id = ?', [projectId]],
    ['DELETE FROM flow_lipsync_scenes WHERE project_id = ?', [projectId]],
    ['DELETE FROM flow_images_meta WHERE project_id = ?', [projectId]],
    ['DELETE FROM flow_video_batches WHERE project_id = ?', [projectId]],
    ['DELETE FROM music_tracks WHERE project_id = ?', [projectId]],
    ['UPDATE scripts SET project_id = NULL WHERE project_id = ?', [projectId]],
    ['UPDATE quick_prompts SET project_id = NULL WHERE project_id = ?', [projectId]],
    ['UPDATE channel_videos SET project_id = NULL WHERE project_id = ?', [projectId]],
    ["DELETE FROM ai_studio_memory_items WHERE scope = 'project' AND project_id = ?", [projectId]],
    ['DELETE FROM ai_studio_flow_project_bindings WHERE project_id = ?', [projectId]],
    ['DELETE FROM ai_studio_production_queues WHERE project_id = ?', [projectId]],
    ['DELETE FROM ai_studio_runs WHERE project_id = ?', [projectId]],
    ['DELETE FROM music_intelligence_reports WHERE project_id = ?', [projectId]],
    ['DELETE FROM app_settings WHERE key = ?', [`flow_reference_folder_consent:${projectId}`]],
  ]
  for (const [sql, args] of optionalDeletes) {
    try {
      db.prepare(sql).run(...args)
    } catch {
      /* tabela opcional em bancos reduzidos de teste */
    }
  }

  db.prepare('DELETE FROM projects WHERE id = ?').run(projectId)
  db.persist()

  return {
    deleted: true,
    projectId,
    projectName: project.name,
    removedFolderFiles,
    removedFolderDirs,
    preservedMusicFiles: [...new Set(preservedMusicFiles)],
    folderPreserved: resolvedFolder,
  }
}

const VIDEO_FILE_EXTS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.m4v'])

function findNumberedVideoInDir(dirPath: string, sceneNumber: number): string | null {
  if (!dirPath || !fs.existsSync(dirPath)) return null
  const direct = path.join(dirPath, `${sceneNumber}.mp4`)
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct
  try {
    const candidates: Array<{ full: string; mtimeMs: number }> = []
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (!entry.isFile()) continue
      if (!VIDEO_FILE_EXTS.has(path.extname(entry.name).toLowerCase())) continue
      const full = path.join(dirPath, entry.name)
      if (sceneNumberFromAsset({ name: entry.name, sourcePath: full }) === sceneNumber) {
        candidates.push({ full, mtimeMs: fs.statSync(full).mtimeMs })
      }
    }
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
    return candidates[0]?.full ?? null
  } catch {
    return null
  }
}

/** Arquivos gerados para uma cena da Camada A: pelo número do lote ou, sem ele, pelo do corte. */
function layerATakes(lipsyncDir: string, cut: { runpodSceneNumber?: number | null; cutNumber: number }) {
  const byBatch = cut.runpodSceneNumber ? listSceneTakeFiles(lipsyncDir, cut.runpodSceneNumber) : []
  return byBatch.length ? byBatch : listSceneTakeFiles(lipsyncDir, cut.cutNumber)
}

function sameFileContent(a: string, b: string): boolean | null {
  if (!fs.existsSync(a) || !fs.existsSync(b)) return null
  return fs.statSync(a).size === fs.statSync(b).size && fs.readFileSync(a).equals(fs.readFileSync(b))
}

/** Takes já gerados de cada cena da Camada A, para comparar lado a lado. */
export async function listLiveDirectorSceneTakes(
  projectId: string,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorSceneTakes[]> {
  const { plan } = await getLiveDirectorWorkspace(projectId, deps)
  const folder = resolveExistingLiveDirectorProjectFolder(projectId)
  if (!plan.direction || !folder) return []
  const jobs = new Map(listComfyOutputs(projectId).map((job) => [path.resolve(job.outputPath), job]))
  return plan.direction.layerA.map((cut) => {
    const takes = layerATakes(path.join(folder, COMFY_DOWNLOAD_SUBDIR), cut)
    const active = activeSceneTake(takes, cut.videoPath)
    return {
      sceneId: cut.id,
      cutNumber: cut.cutNumber,
      section: cut.section,
      sceneNumber: cut.runpodSceneNumber ?? null,
      canGenerate: Boolean(cut.runpodSceneNumber) && offersLiveTakeOptions(cut),
      takes: takes.map((take) => {
        const job = jobs.get(path.resolve(take.path))
        return {
          path: take.path,
          url: toAtlasMediaUrl(take.path),
          createdAt: new Date(take.createdAtMs).toISOString(),
          optionId: job ? liveTakeOptionId(job.prompt) : null,
          sameBaseImage: job && cut.frameImagePath ? sameFileContent(job.imagePath, cut.frameImagePath) : null,
          inUse: take.path === active,
        }
      }),
    }
  })
}

/** Três takes da mesma cena: mesma imagem e mesmo áudio, uma direção de câmera para cada. São 3 gerações na GPU. */
export async function generateLiveDirectorSceneTakes(
  projectId: string,
  sceneId: string,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<void> {
  const { plan } = await getLiveDirectorWorkspace(projectId, deps)
  const cut = plan.direction?.layerA.find((scene) => scene.id === sceneId)
  if (!cut) throw new Error('Cena não encontrada neste show.')
  if (!offersLiveTakeOptions(cut)) throw new Error('Três takes valem para cenas cantadas a partir de 15 segundos.')
  const ref = cut.runpodSceneNumber
    ? lipSyncRefRepository.list({ projectId, status: 'active' })[cut.runpodSceneNumber - 1]
    : undefined
  if (!ref || !ref.label.startsWith(`A${String(cut.cutNumber).padStart(2, '0')} ·`)) {
    throw new Error('A fila ativa não contém esta cena. Prepare a Camada A antes de gerar os takes.')
  }
  const prompts = LIVE_TAKE_OPTIONS.map((option) => applyLiveTakeOption(ref.prompt, option.id))
  const start =
    deps.startSceneTakes ??
    (async (project: string, refId: string, list: string[]) => {
      const { startComfySceneTakes } = await import('../comfy')
      startComfySceneTakes(project, refId, list)
    })
  await start(projectId, ref.id, prompts)
}

/** Guarda o take escolhido e já o coloca na timeline do Editor, quando ela existe. */
export async function selectLiveDirectorSceneTake(
  projectId: string,
  sceneId: string,
  takePath: string,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorSelectTakeResult> {
  const { plan } = await getLiveDirectorWorkspace(projectId, deps)
  const folder = resolveExistingLiveDirectorProjectFolder(projectId)
  const direction = plan.direction
  const cut = direction?.layerA.find((scene) => scene.id === sceneId)
  if (!direction || !cut || !folder) throw new Error('Cena não encontrada neste show.')
  const takes = layerATakes(path.join(folder, COMFY_DOWNLOAD_SUBDIR), cut)
  const chosen = takes.find((take) => path.resolve(take.path) === path.resolve(takePath))?.path
  if (!chosen) throw new Error('Esse vídeo não pertence a esta cena.')
  saveLiveDirectorPlan(
    projectId,
    { ...plan, direction: { ...direction, layerA: direction.layerA.map((scene) => (scene.id === sceneId ? { ...scene, videoPath: chosen } : scene)) } },
    deps,
  )

  const editorProject = editorRepository.findByMusicProjectId(projectId)
  if (!editorProject) return { timelineUpdated: 0, timelineBlocked: 0 }
  const files = new Set(takes.map((take) => path.resolve(take.path).toLowerCase()))
  const takeAssets = editorRepository
    .listAssets(editorProject.id)
    .filter((asset) => asset.sourcePath && files.has(path.resolve(asset.sourcePath).toLowerCase()))
  if (!editorProject.timeline.clips.some((clip) => takeAssets.some((asset) => asset.id === clip.assetId))) {
    return { timelineUpdated: 0, timelineBlocked: 0 }
  }
  let asset = takeAssets.find((item) => path.resolve(item.sourcePath!) === path.resolve(chosen)) ?? null
  if (!asset) {
    asset = deps.importEditorVideo
      ? await deps.importEditorVideo({ editorProjectId: editorProject.id, filePath: chosen, origin: 'lipsync' })
      : (await importEditorMedia({ projectId: editorProject.id, paths: [chosen], origin: 'lipsync' })).assets[0] ?? null
  }
  if (!asset) throw new Error('Não foi possível importar o take escolhido para o Editor.')
  // Relê depois do import assíncrono para não sobrescrever edições feitas nesse intervalo.
  const current = editorRepository.getProject(editorProject.id) ?? editorProject
  const swapped = swapSceneTake(current.timeline, { takeAssetIds: takeAssets.map((item) => item.id), assetId: asset.id })
  editorRepository.updateProject(current.id, { timeline: swapped.timeline })
  return { timelineUpdated: swapped.swapped, timelineBlocked: swapped.blocked }
}

/**
 * Monta ou atualiza a timeline do Editor em 4 faixas de vídeo organizadas + trilha master:
 *   - Faixa 1 (topo): B-Roll · Palco e Luzes
 *   - Faixa 2: Plateia · Fãs
 *   - Faixa 3: Banda · Instrumentos (cortes instrumentais da Camada A + B-rolls de banda/guitarra)
 *   - Faixa 4 (base): LipSync · Cantor (cortes vocais da Camada A, preservando sincronia PCM já aplicada)
 *   - Áudio: Música Master original (todos os clipes de vídeo entram mutados).
 */
export async function assembleLiveDirectorEditorTimeline(
  projectId: string,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorAssembleEditorResult> {
  return runLiveDirectorTrackedTask({
    projectId,
    kind: 'assemble_editor',
    busyKey: 'assemble_editor',
    label: 'Montando timeline em 4 faixas no Editor…',
    run: () => assembleLiveDirectorEditorTimelineImpl(projectId, deps),
    summarize: (res) =>
      res.totalPlaced > 0
        ? `Timeline montada no Editor em 4 faixas (${res.totalPlaced} clipe(s)).`
        : 'Projeto do Editor sincronizado.',
  })
}

async function assembleLiveDirectorEditorTimelineImpl(
  projectId: string,
  deps: LiveDirectorRuntimeDeps = {},
): Promise<LiveDirectorAssembleEditorResult> {
  // 1) Sincroniza eventuais B-rolls Veo 3 recém-concluídos no Estúdio Flow antes de montar a timeline.
  const synced = await syncLiveDirectorFlowOutputs(projectId, deps)
  const plan = synced.workspace.plan
  const direction = plan.direction
  if (!direction) {
    throw new Error('Gere a direção em duas camadas (Etapa 3) antes de montar a timeline no Editor.')
  }

  // 2) Garante o projeto do Editor vinculado ao show + faixa master original na timeline.
  const seeded = await seedEditorForMusicProject(projectId, plan.trackId)
  if (!seeded) {
    throw new Error('Não foi possível criar ou abrir o projeto vinculado no Editor.')
  }

  let editorProject = editorRepository.getProject(seeded.id) ?? seeded
  const ensured = ensureLiveDirectorEditorTracks(editorProject.timeline)
  let timeline = ensured.timeline
  const trackIds = ensured.trackIds

  const projectFolder = resolveExistingLiveDirectorProjectFolder(projectId)
  const lipsyncDir = projectFolder ? path.join(projectFolder, COMFY_DOWNLOAD_SUBDIR) : null
  const lipsyncBrollDir = projectFolder ? path.join(projectFolder, 'lipsync-broll') : null

  const assetCache = new Map<string, EditorAsset>()
  for (const existing of editorRepository.listAssets(editorProject.id)) {
    if (existing.sourcePath) {
      assetCache.set(path.resolve(existing.sourcePath).toLowerCase(), existing)
    }
  }

  const ensureVideoAsset = async (
    filePath: string,
    origin: 'file' | 'lipsync',
  ): Promise<EditorAsset | null> => {
    const resolved = path.resolve(filePath)
    if (!fs.existsSync(resolved)) return null
    const key = resolved.toLowerCase()
    const cached = assetCache.get(key)
    if (cached && cached.kind === 'video') return cached
    if (deps.importEditorVideo) {
      const imported = await deps.importEditorVideo({ editorProjectId: editorProject.id, filePath: resolved, origin })
      if (imported) assetCache.set(key, imported)
      return imported
    }
    const imported = await importEditorMedia({
      projectId: editorProject.id,
      paths: [resolved],
      origin,
    })
    const asset = imported.assets[0] ?? null
    if (asset) assetCache.set(key, asset)
    return asset
  }

  const placedCounts = { singer: 0, band: 0, audience: 0, broll: 0 }
  let missingLayerACount = 0
  let missingLayerBCount = 0

  // Outros takes da mesma cena saem de cena antes de o escolhido entrar (mesmo lugar, mesmos cortes).
  const placeTake = (assetId: string, takes: ReadonlyArray<{ path: string }>) => {
    if (takes.length < 2) return
    const files = new Set(takes.map((take) => path.resolve(take.path).toLowerCase()))
    const takeAssetIds = editorRepository
      .listAssets(editorProject.id)
      .filter((item) => item.sourcePath && files.has(path.resolve(item.sourcePath).toLowerCase()))
      .map((item) => item.id)
    timeline = swapSceneTake(timeline, { takeAssetIds, assetId }).timeline
  }

  // 3) Camada A (lipsync/): vocais -> `LipSync · Cantor`; instrumentais -> `Banda · Instrumentos`
  for (const cut of direction.layerA) {
    const takes = lipsyncDir ? layerATakes(lipsyncDir, cut) : []
    const videoFile =
      activeSceneTake(takes, cut.videoPath) ??
      (lipsyncDir
        ? (cut.runpodSceneNumber ? findNumberedVideoInDir(lipsyncDir, cut.runpodSceneNumber) : null) ??
          findNumberedVideoInDir(lipsyncDir, cut.cutNumber)
        : null)
    if (!videoFile) {
      missingLayerACount++
      continue
    }
    const asset = await ensureVideoAsset(videoFile, 'lipsync')
    if (!asset) {
      missingLayerACount++
      continue
    }
    const slot = classifyLiveDirectorLayerATrack(cut)
    placeTake(asset.id, takes)
    const alreadyOnTimeline = timeline.clips.some((c) => c.assetId === asset.id)
    const placed = upsertLiveDirectorEditorClip(timeline, {
      asset,
      trackId: trackIds[slot],
      start: cut.startSec,
      duration: Math.max(0.1, cut.durationSec || cut.endSec - cut.startSec),
      // Preserva o timestamp fino alinhado por PCM se o clipe já entrou automaticamente pelo ingest do RunPod!
      preserveExistingStart: alreadyOnTimeline,
    })
    if (placed) {
      timeline = placed.timeline
      placedCounts[slot]++
    }
  }

  // 4) Camada B: B-rolls do Atlas Flow Vídeo (Veo 3) + B-rolls do RunPod (lote A+B em lipsync/ ou separado em lipsync-broll/)
  const runpodBrolls = direction.layerB.filter((s) => s.audioSource === 'instrumental_no_vocals')
  for (const scene of direction.layerB) {
    let videoFile: string | null =
      scene.videoPath && fs.existsSync(scene.videoPath) ? path.resolve(scene.videoPath) : null
    if (!videoFile && scene.audioSource === 'instrumental_no_vocals') {
      const combinedFile =
        scene.runpodSceneNumber && lipsyncDir
          ? findNumberedVideoInDir(lipsyncDir, scene.runpodSceneNumber)
          : null
      const runpodIdx = runpodBrolls.findIndex((s) => s.id === scene.id) + 1
      const separateFile = lipsyncBrollDir
        ? (runpodIdx > 0 ? findNumberedVideoInDir(lipsyncBrollDir, runpodIdx) : null) ??
          findNumberedVideoInDir(lipsyncBrollDir, scene.index)
        : null
      videoFile = combinedFile ?? separateFile
    }
    // Uma cena da Camada B regerada vira `N 1.mp4`: usa o take mais novo.
    const bTakes = videoFile && !scene.videoPath ? listSceneTakeFiles(path.dirname(videoFile), Number.parseInt(path.basename(videoFile), 10)) : []
    videoFile = activeSceneTake(bTakes, null) ?? videoFile
    if (!videoFile) {
      missingLayerBCount++
      continue
    }
    const asset = await ensureVideoAsset(videoFile, 'file')
    if (!asset) {
      missingLayerBCount++
      continue
    }
    const slot = classifyLiveDirectorLayerBTrack(scene.kind)
    placeTake(asset.id, bTakes)
    const placed = upsertLiveDirectorEditorClip(timeline, {
      asset,
      trackId: trackIds[slot],
      start: scene.startSec,
      duration: Math.max(0.1, scene.durationSec || scene.endSec - scene.startSec),
    })
    if (placed) {
      timeline = placed.timeline
      placedCounts[slot]++
    }
  }

  editorProject = editorRepository.updateProject(editorProject.id, { timeline }) ?? editorProject
  const totalPlaced = placedCounts.singer + placedCounts.band + placedCounts.audience + placedCounts.broll

  return {
    editorProjectId: editorProject.id,
    editorProjectName: editorProject.name,
    placedCounts,
    totalPlaced,
    missingLayerACount,
    missingLayerBCount,
  }
}
