import { z } from 'zod'
import {
  MotionSegmentSchema,
  PreviewEngineSchema,
  PreviewTrackSchema,
  STAGE_NAME_MAX_LENGTH,
  type PreviewProject,
  type PreviewTrack,
} from './contracts'

export const PreviewAiProviderSchema = z.enum(['codex', 'claude', 'antigravity'])
export type PreviewAiProvider = z.infer<typeof PreviewAiProviderSchema>

export interface PreviewAiProviderStatus {
  id: PreviewAiProvider
  label: string
  ready: boolean
  message: string
}

export const PreviewAiActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('add_scene'),
    track: PreviewTrackSchema,
    title: z.string().trim().min(1).max(160),
    start: z.number().finite().min(0),
    end: z.number().finite().positive(),
    imagePrompt: z.string().max(8000),
    videoPrompt: z.string().max(8000).optional(),
    engine: PreviewEngineSchema.optional(),
    cameraId: z.string().trim().min(1).max(128).optional(),
    cameraName: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    referenceIds: z.array(z.string().trim().min(1).max(128)).max(12).optional(),
    referenceRoles: z.array(z.enum(['singer', 'band', 'stage', 'object', 'camera', 'audience'])).max(6).optional(),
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
    engine: PreviewEngineSchema.optional(),
    cameraId: z.string().trim().min(1).max(128).optional(),
    cameraName: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH).optional(),
    referenceIds: z.array(z.string().trim().min(1).max(128)).max(12).optional(),
    referenceRoles: z.array(z.enum(['singer', 'band', 'stage', 'object', 'camera', 'audience'])).max(6).optional(),
    motion: z.array(MotionSegmentSchema).max(20).optional(),
    locked: z.boolean().optional(),
    autoFitOverlap: z.boolean().optional(),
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
    sceneIds: z.array(z.string().trim().min(1).max(128)).min(1).max(30),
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

export interface PreviewAiChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  createdAt: string
  provider?: PreviewAiProvider
  actions?: PreviewAiAppliedAction[]
  recommendedGenerateSceneIds?: string[]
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
}).strict()

export type PreviewAiSendInput = z.infer<typeof PreviewAiSendInputSchema>

export interface PreviewAiSendResult {
  project: PreviewProject
  snapshot: PreviewAiChatSnapshot
  appliedCount: number
  focusSceneId: string | null
  seekSec: number | null
}
