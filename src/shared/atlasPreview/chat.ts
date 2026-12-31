import { z } from 'zod'
import { PreviewVoiceSchema } from './voices'
import { VoiceAudioMetaSchema, type VoiceAudioMeta } from '../voice/voiceInput'
import {
  MotionSegmentSchema,
  PreviewAiProviderSchema,
  ShotAngleSchema,
  PreviewModeSchema,
  PreviewTrackSchema,
  STAGE_NAME_MAX_LENGTH,
  type PreviewAiProvider,
  type PreviewProject,
  type PreviewTrack,
} from './contracts'

export { PreviewAiProviderSchema, type PreviewAiProvider }

export interface PreviewAiProviderStatus {
  id: PreviewAiProvider
  label: string
  ready: boolean
  message: string
}

const ReferenceRoleFilterSchema = z.enum(['singer', 'band', 'stage', 'object', 'camera', 'audience'])
const StageEntityKindSchema = z.enum(['singer', 'musician', 'instrument', 'prop', 'audience'])
const Vec3LooseSchema = z.object({
  x: z.number().finite().min(-100).max(100),
  y: z.number().finite().min(-100).max(100),
  z: z.number().finite().min(0).max(30).optional(),
})
const CaptionItemSchema = z.object({
  start: z.number().finite().min(0),
  end: z.number().finite().positive(),
  text: z.string().trim().min(1).max(600),
})

export const PreviewAiActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('add_scene'),
    track: PreviewTrackSchema,
    title: z.string().trim().min(1).max(160),
    start: z.number().finite().min(0),
    end: z.number().finite().positive(),
    imagePrompt: z.string().max(8000),
    videoPrompt: z.string().max(8000).optional(),
    singing: z.boolean().optional(),
    /** Só no B-roll: palco inteiro de longe, com as luzes na batida. */
    stageLights: z.boolean().optional(),
    /** Dupla: quem canta na cena do cantor. */
    voice: PreviewVoiceSchema.optional(),
    /** Cantor e banda: de onde a câmera filma. */
    angle: ShotAngleSchema.optional(),
    cameraId: z.string().trim().min(1).max(128).optional(),
    cameraName: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    referenceIds: z.array(z.string().trim().min(1).max(128)).max(12).optional(),
    referenceRoles: z.array(ReferenceRoleFilterSchema).max(6).optional(),
    motion: z.array(MotionSegmentSchema).max(20).optional(),
    autoFitOverlap: z.boolean().optional(),
    requestGenerate: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('update_scene'),
    sceneId: z.string().trim().min(1).max(128),
    title: z.string().trim().min(1).max(160).optional(),
    track: PreviewTrackSchema.optional(),
    start: z.number().finite().min(0).optional(),
    end: z.number().finite().positive().optional(),
    imagePrompt: z.string().max(8000).optional(),
    videoPrompt: z.string().max(8000).optional(),
    singing: z.boolean().optional(),
    /** Só no B-roll: palco inteiro de longe, com as luzes na batida. */
    stageLights: z.boolean().optional(),
    /** Dupla: quem canta na cena do cantor. */
    voice: PreviewVoiceSchema.optional(),
    /** Cantor e banda: de onde a câmera filma. */
    angle: ShotAngleSchema.optional(),
    cameraId: z.string().trim().min(1).max(128).optional(),
    cameraName: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    referenceIds: z.array(z.string().trim().min(1).max(128)).max(12).optional(),
    referenceRoles: z.array(ReferenceRoleFilterSchema).max(6).optional(),
    motion: z.array(MotionSegmentSchema).max(20).optional(),
    locked: z.boolean().optional(),
    autoFitOverlap: z.boolean().optional(),
    requestGenerate: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('bulk_update_scenes'),
    sceneIds: z.array(z.string().trim().min(1).max(128)).max(200).optional(),
    filterTrack: PreviewTrackSchema.optional(),
    fromSec: z.number().finite().min(0).optional(),
    toSec: z.number().finite().positive().optional(),
    track: PreviewTrackSchema.optional(),
    singing: z.boolean().optional(),
    /** Só no B-roll: palco inteiro de longe, com as luzes na batida. */
    stageLights: z.boolean().optional(),
    /** Dupla: quem canta na cena do cantor. */
    voice: PreviewVoiceSchema.optional(),
    /** `vary` distribui ângulos diferentes entre as cenas de cantor e banda. */
    angle: z.union([ShotAngleSchema, z.literal('vary')]).optional(),
    titlePrefix: z.string().max(80).optional(),
    imagePrompt: z.string().max(8000).optional(),
    appendImagePrompt: z.string().max(4000).optional(),
    videoPrompt: z.string().max(8000).optional(),
    appendVideoPrompt: z.string().max(4000).optional(),
    cameraId: z.string().trim().min(1).max(128).optional(),
    cameraName: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    referenceIds: z.array(z.string().trim().min(1).max(128)).max(12).optional(),
    referenceRoles: z.array(ReferenceRoleFilterSchema).max(6).optional(),
    locked: z.boolean().optional(),
    requestGenerate: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('move_scene'),
    sceneId: z.string().trim().min(1).max(128),
    start: z.number().finite().min(0).optional(),
    end: z.number().finite().positive().optional(),
    shiftSec: z.number().finite().optional(),
    track: PreviewTrackSchema.optional(),
    autoFitOverlap: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('delete_scene'),
    sceneId: z.string().trim().min(1).max(128),
  }),
  z.object({
    kind: z.literal('split_scene'),
    sceneId: z.string().trim().min(1).max(128),
    atSec: z.number().finite().positive(),
    secondTitle: z.string().trim().min(1).max(160).optional(),
    secondImagePrompt: z.string().max(8000).optional(),
    secondVideoPrompt: z.string().max(8000).optional(),
    requestGenerateSecond: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('bridge_lipsync_seams'),
    preferredTracks: z.array(z.enum(['audience', 'band', 'broll'])).max(3).optional(),
    bridgeDurationSec: z.number().finite().min(1.2).max(4.5).optional(),
    repositionExistingMidClipOverlays: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('clear_non_vocal_singer'),
    replacementTrack: z.enum(['band', 'broll', 'audience']).optional(),
  }),
  z.object({
    kind: z.literal('mark_regenerate'),
    sceneIds: z.array(z.string().trim().min(1).max(128)).min(1).max(100),
  }),
  z.object({
    kind: z.literal('select_scene_image'),
    sceneId: z.string().trim().min(1).max(128),
    imageId: z.string().trim().min(1).max(128).optional(),
    version: z.union([z.literal('latest'), z.literal('previous'), z.number().int().positive()]).optional(),
  }),
  z.object({
    kind: z.literal('approve_displayed_frames'),
  }),
  z.object({
    kind: z.literal('repair_short_gaps'),
  }),
  z.object({
    kind: z.literal('approve_montage'),
  }),
  z.object({
    kind: z.literal('add_stage_entity'),
    name: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH),
    entityKind: StageEntityKindSchema,
    x: z.number().finite().min(-100).max(100).optional(),
    y: z.number().finite().min(-100).max(100).optional(),
    z: z.number().finite().min(0).max(30).optional(),
    rotation: z.number().finite().min(-360).max(360).optional(),
    height: z.number().finite().min(0.1).max(10).optional(),
    referenceIds: z.array(z.string().trim().min(1).max(128)).max(20).optional(),
    referenceRoles: z.array(ReferenceRoleFilterSchema).max(6).optional(),
    createDetailCamera: z.boolean().optional(),
    detailCameraName: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    applyToUnlocked: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('update_stage_entity'),
    entityId: z.string().trim().min(1).max(128).optional(),
    entityName: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    name: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    entityKind: StageEntityKindSchema.optional(),
    x: z.number().finite().min(-100).max(100).optional(),
    y: z.number().finite().min(-100).max(100).optional(),
    z: z.number().finite().min(0).max(30).optional(),
    rotation: z.number().finite().min(-360).max(360).optional(),
    height: z.number().finite().min(0.1).max(10).optional(),
    locked: z.boolean().optional(),
    referenceIds: z.array(z.string().trim().min(1).max(128)).max(20).optional(),
    applyToUnlocked: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('delete_stage_entity'),
    entityId: z.string().trim().min(1).max(128).optional(),
    entityName: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    applyToUnlocked: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('add_camera'),
    name: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH),
    position: Vec3LooseSchema,
    target: Vec3LooseSchema,
    fov: z.number().finite().min(15).max(110).optional(),
    photoRefId: z.string().trim().min(1).max(128).nullable().optional(),
    applyToUnlocked: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('update_camera'),
    cameraId: z.string().trim().min(1).max(128).optional(),
    cameraName: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    name: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    position: Vec3LooseSchema.optional(),
    target: Vec3LooseSchema.optional(),
    fov: z.number().finite().min(15).max(110).optional(),
    photoRefId: z.string().trim().min(1).max(128).nullable().optional(),
    locked: z.boolean().optional(),
    applyToUnlocked: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('delete_camera'),
    cameraId: z.string().trim().min(1).max(128).optional(),
    cameraName: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
  }),
  z.object({
    kind: z.literal('update_stage_dimensions'),
    name: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    width: z.number().finite().min(3).max(40).optional(),
    depth: z.number().finite().min(3).max(40).optional(),
    backdropRefId: z.string().trim().min(1).max(128).nullable().optional(),
    applyToUnlocked: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('update_captions'),
    mode: z.enum(['replace', 'upsert', 'delete_range', 'shift']),
    captions: z.array(CaptionItemSchema).max(500).optional(),
    fromSec: z.number().finite().min(0).optional(),
    toSec: z.number().finite().positive().optional(),
    shiftSec: z.number().finite().min(-30).max(30).optional(),
  }),
  z.object({
    kind: z.literal('update_song_lyrics'),
    lyrics: z.string().max(30000),
  }),
  z.object({
    kind: z.literal('analyze_music'),
    language: z.enum(['pt', 'en', 'es', 'de', 'fr', 'auto']).optional(),
    seedEmptyTimeline: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('update_reference_prompt'),
    key: z.string().trim().min(1).max(64),
    prompt: z.string().trim().min(1).max(8000).optional(),
    adjustment: z.string().trim().min(1).max(1500).optional(),
    includeDependents: z.boolean().optional(),
    requestRegenerate: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('select_reference_version'),
    key: z.string().trim().min(1).max(64),
    referenceId: z.string().trim().min(1).max(128).optional(),
    versionNumber: z.number().int().positive().optional(),
  }),
  z.object({
    kind: z.literal('update_automation_config'),
    brief: z.string().trim().max(2500).optional(),
    presentation: z.enum(['show', 'dvd', 'studio', 'clip', 'solo', 'acoustic', 'free']).optional(),
    formation: z.enum(['solo', 'duo']).optional(),
    withBand: z.boolean().optional(),
    audience: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('update_project_settings'),
    name: z.string().trim().min(1).max(180).optional(),
    mode: PreviewModeSchema.optional(),
    imageModel: z.string().trim().min(1).max(120).nullable().optional(),
  }),
  z.object({
    kind: z.literal('set_comfy_settings'),
    workflowPreset: z.enum(['ltx-2.3-hq-a', 'ltx-2.3-hq-b', 'ltx-2.3-hq-c', 'ltx-2.3', 'custom']).optional(),
    lipsyncRunpodAutomatic: z.boolean().optional(),
    baseUrl: z.string().trim().max(400).optional(),
    runpodAutoStopManualPod: z.boolean().optional(),
    trimToAudio: z.boolean().optional(),
    cropTo1080p: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('prepare_video_production'),
  }),
  z.object({
    kind: z.literal('control_video_production'),
    action: z.enum(['pause', 'cancel', 'deliver']),
  }),
])

export type PreviewAiAction = z.infer<typeof PreviewAiActionSchema>

export interface PreviewAiAppliedAction {
  kind: PreviewAiAction['kind']
  summary: string
  status: 'applied' | 'skipped'
  sceneId?: string
  track?: PreviewTrack
  start?: number
  end?: number
  error?: string
}

/** Cena que estava selecionada na timeline quando a mensagem foi enviada. */
export interface PreviewAiChatSceneRef {
  id: string
  title: string
  track: PreviewTrack
  start: number
  end: number
}

/** Referência visual que estava em foco quando a mensagem foi enviada. */
export interface PreviewAiChatReferenceRef {
  key: string
  title: string
}

export interface PreviewAiChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  createdAt: string
  provider?: PreviewAiProvider
  voiceAudio?: VoiceAudioMeta
  scene?: PreviewAiChatSceneRef
  reference?: PreviewAiChatReferenceRef
  actions?: PreviewAiAppliedAction[]
  recommendedGenerateSceneIds?: string[]
  recommendedRegenerateRefKeys?: string[]
  /** Regras do Atlas Neural entregues à IA nesta resposta. */
  usedMemories?: number
}

export interface PreviewAiChatSnapshot {
  previewId: string
  providers: PreviewAiProviderStatus[]
  messages: PreviewAiChatMessage[]
}

export const PreviewAiSendInputSchema = z.object({
  previewId: z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/),
  revision: z.number().int().positive(),
  text: z.string().trim().min(1).max(4000),
  provider: PreviewAiProviderSchema.nullable().optional(),
  playheadSec: z.number().finite().min(0).nullable().optional(),
  selectedSceneId: z.string().trim().min(1).max(128).nullable().optional(),
  selectedReferenceKey: z.string().trim().min(1).max(64).nullable().optional(),
  surface: z.enum(['visual', 'scenes']).optional(),
  voiceAudio: VoiceAudioMetaSchema.nullable().optional(),
}).strict()

export type PreviewAiSendInput = z.infer<typeof PreviewAiSendInputSchema>

export interface PreviewAiSendResult {
  project: PreviewProject
  snapshot: PreviewAiChatSnapshot
  appliedCount: number
  focusSceneId: string | null
  seekSec: number | null
  videoProductionUpdated?: boolean
  comfyConfigUpdated?: boolean
}
