import { z } from 'zod'
import type { PreviewCaption } from './captions'

export type { PreviewCaption } from './captions'

export const PreviewTrackSchema = z.enum(['broll', 'audience', 'band', 'singer'])
export type PreviewTrack = z.infer<typeof PreviewTrackSchema>
export const PREVIEW_TRACKS: { id: PreviewTrack; name: string }[] = [
  { id: 'broll', name: 'B-roll' }, { id: 'audience', name: 'Plateia' },
  { id: 'band', name: 'Banda' }, { id: 'singer', name: 'LipSync' },
]
export const PreviewModeSchema = z.enum(['manual', 'assisted', 'automatic'])
export const PreviewEngineSchema = z.enum(['comfy', 'flow'])
export type PreviewEngine = z.infer<typeof PreviewEngineSchema>
/** Banda always animates on ComfyUI; the chosen frame still comes from Flow. */
export const resolvePreviewVideoEngine = (track:PreviewTrack,engine:PreviewEngine):PreviewEngine => track==='band'?'comfy':engine
const id = z.string().min(1).max(128)
const vec = z.object({ x: z.number().finite().min(-100).max(100), y: z.number().finite().min(-100).max(100), z: z.number().finite().min(0).max(30) }).strict()
export const StageEntitySchema = z.object({
  id, name: z.string().min(1).max(100), kind: z.enum(['singer','musician','instrument','prop','audience']),
  position: vec, rotation: z.number().finite().min(-360).max(360), height: z.number().finite().min(.1).max(10),
  locked: z.boolean(), referenceIds: z.array(id).max(20),
}).strict()
export const StageCameraSchema = z.object({
  id, name: z.string().min(1).max(100), position: vec, target: vec,
  fov: z.number().min(15).max(110), locked: z.boolean(), photoRefId: id.nullable(),
}).strict()
export const StageLayoutSchema = z.object({
  id, name: z.string().min(1).max(100), width: z.number().min(3).max(40), depth: z.number().min(3).max(40),
  entities: z.array(StageEntitySchema).max(80), cameras: z.array(StageCameraSchema).min(1).max(32),
  backdropRefId: id.nullable(),
}).strict()
export type StageEntity = z.infer<typeof StageEntitySchema>
export type StageCamera = z.infer<typeof StageCameraSchema>
export type StageLayout = z.infer<typeof StageLayoutSchema>
export type Vec3 = z.infer<typeof vec>

export const MotionSegmentSchema = z.object({ start: z.number().finite().min(0), end: z.number().finite().positive(), camera: z.string().max(200), action: z.string().max(1000) }).strict()
export const SceneDraftSchema = z.object({
  track: PreviewTrackSchema, title: z.string().trim().min(1).max(160),
  start: z.number().finite().min(0), end: z.number().finite().positive(),
  imagePrompt: z.string().max(8000), videoPrompt: z.string().max(8000),
  engine: PreviewEngineSchema, layoutId: id, cameraId: id,
  referenceIds: z.array(id).max(20), motion: z.array(MotionSegmentSchema).max(30),
  locked: z.boolean(),
}).strict()
export type SceneDraft = z.infer<typeof SceneDraftSchema>
export interface PreviewReference {
  id: string; name: string; role: 'singer'|'band'|'stage'|'object'|'camera'; path: string; url: string
}
export interface PreviewImage {
  id: string; path: string; url: string; inputRevision: number; flowSceneId?: string; flowAssetId?: string; createdAt: string
}
export interface PreviewGeneration {
  id: string; inputRevision: number; flowSceneId: string; status: 'queued'|'running'|'ready'|'failed'|'cancelled'|'uncertain';
  error?: string
}
export interface PreviewScene extends SceneDraft {
  exactReferences?: boolean;
  id: string; inputRevision: number; images: PreviewImage[]; chosenImageId: string|null; generation: PreviewGeneration|null;
}
export const PreviewAutomaticConfigSchema = z.object({
  formation: z.enum(['solo','duo']),
  secondaryChannelId: id.nullable(),
  withBand: z.boolean(),
  presentation: z.enum(['show','studio','acoustic','clip']),
  audience: z.boolean(),
  brief: z.string().trim().max(2500),
  engine: PreviewEngineSchema,
}).strict()
export type PreviewAutomaticConfig = z.infer<typeof PreviewAutomaticConfigSchema>
export type ReferenceJobStatus = 'waiting'|'queued'|'running'|'ready'|'failed'|'uncertain'
export interface PreviewReferenceJob {
  key: string; title: string; role: PreviewReference['role']; prompt: string;
  dependencies: string[]; sourceIds: string[]; cameraId?: string;
  status: ReferenceJobStatus; flowSceneId?: string; referenceId?: string; error?: string
}
export interface PreviewAutomation {
  config: PreviewAutomaticConfig;
  status: 'analyzing'|'references'|'frames'|'review'|'paused'|'failed';
  phase: 'analyzing'|'references'|'frames';
  references: PreviewReferenceJob[];
  sceneReferences: Record<string,string[]>;
  error?: string;
  interrupted?: boolean;
}
export const automationRunning = (a: PreviewAutomation|undefined) => !!a && ['analyzing','references','frames'].includes(a.status)
export interface PreviewProject {
  schemaVersion: 1; id: string; sourceProjectId: string; trackId: string; name: string; channelName: string|null;
  masterPath: string; masterUrl: string; duration: number; mode: z.infer<typeof PreviewModeSchema>;
  revision: number; layoutId: string; layouts: StageLayout[]; references: PreviewReference[]; scenes: PreviewScene[];
  captions?: PreviewCaption[];
  automation?: PreviewAutomation; sourceChannelId?: string|null;
  approvedRevision: number|null; flowProjectId: string|null; flowBatchId: string|null; createdAt: string; updatedAt: string
}
export interface PreviewProductionManifest {
  schemaVersion: 1; previewId: string; approvedRevision: number; masterPath: string; duration: number;
  scenes: {sceneId:string;inputRevision:number;start:number;end:number;track:PreviewTrack;engine:'comfy'|'flow';framePath:string;layout:StageLayout;cameraId:string;videoPrompt:string;motion:SceneDraft['motion']}[];
}
export interface PreviewCatalogSource {
  id: string; name: string; channelId?: string | null; channelName: string | null;
  tracks: { id: string; name: string; duration: number }[]
}
export interface PreviewCatalogItem
  extends Pick<PreviewProject, 'id' | 'name' | 'channelName' | 'duration' | 'updatedAt' | 'approvedRevision'> {
  sourceProjectId?: string; sourceChannelId?: string | null; mode?: PreviewProject['mode'];
  sceneCount?: number; readySceneCount?: number; coverUrl?: string | null; automationRunning?: boolean
}
export interface PreviewCatalog {
  sources: PreviewCatalogSource[];
  previews: PreviewCatalogItem[]
}
export const PreviewEditSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('layout'), layout: StageLayoutSchema, applyToUnlocked: z.boolean() }).strict(),
  z.object({ kind: z.literal('addScene'), scene: SceneDraftSchema }).strict(),
  z.object({ kind: z.literal('updateScene'), sceneId: id, scene: SceneDraftSchema }).strict(),
  z.object({ kind: z.literal('deleteScene'), sceneId: id }).strict(),
  z.object({ kind: z.literal('selectImage'), sceneId: id, imageId: id }).strict(),
  z.object({ kind: z.literal('mode'), mode: PreviewModeSchema }).strict(),
  z.object({ kind: z.literal('approve') }).strict(),
  z.object({ kind: z.literal('approveDisplayed') }).strict(),
])
export type PreviewEdit = z.infer<typeof PreviewEditSchema>
export function toSceneDraft(scene:PreviewScene):SceneDraft {
  return structuredClone({track:scene.track,title:scene.title,start:scene.start,end:scene.end,imagePrompt:scene.imagePrompt,videoPrompt:scene.videoPrompt,engine:resolvePreviewVideoEngine(scene.track,scene.engine),layoutId:scene.layoutId,cameraId:scene.cameraId,referenceIds:scene.referenceIds,motion:scene.motion,locked:scene.locked})
}
export const trackLabel = (track: PreviewTrack) => PREVIEW_TRACKS.find(t => t.id === track)?.name ?? track
export function selectedImage(scene: PreviewScene): PreviewImage | undefined {
  return scene.images.find(i => i.id === scene.chosenImageId)
}
export function displayImage(scene: PreviewScene): PreviewImage | undefined {
  return selectedImage(scene) ?? [...scene.images].reverse().find(i => i.inputRevision === scene.inputRevision)
}
export function sceneLabel(scene: PreviewScene): string {
  if (scene.generation?.status === 'running') return 'Gerando imagem…'
  if (scene.generation?.status === 'queued') return 'Na fila'
  if (scene.generation?.status === 'uncertain') return 'Verificar no Flow'
  if (scene.generation?.status === 'failed') return 'Falhou'
  if (scene.chosenImageId && selectedImage(scene)?.inputRevision === scene.inputRevision) return 'Aprovada'
  if (displayImage(scene)) return 'Em revisão'
  return 'Sem imagem'
}
