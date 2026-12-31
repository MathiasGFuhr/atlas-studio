import { z } from 'zod'
import type { PreviewAutoReview } from './imageReview'
import type { PreviewCaption } from './captions'

export type { PreviewCaption } from './captions'

export const PreviewTrackSchema = z.enum(['broll', 'audience', 'band', 'singer'])
export type PreviewTrack = z.infer<typeof PreviewTrackSchema>
export const PREVIEW_TRACKS: { id: PreviewTrack; name: string }[] = [
  { id: 'broll', name: 'B-roll' }, { id: 'audience', name: 'Plateia' },
  { id: 'band', name: 'Banda' }, { id: 'singer', name: 'LipSync' },
]
export const PreviewModeSchema = z.enum(['manual', 'assisted', 'automatic'])
import { ATLAS_AI_PROVIDER_IDS } from '../ai/providers'
export const PreviewEngineSchema = z.enum(['comfy', 'flow'])
export type PreviewEngine = z.infer<typeof PreviewEngineSchema>
export const PreviewAiProviderSchema = z.enum(ATLAS_AI_PROVIDER_IDS)
export type PreviewAiProvider = z.infer<typeof PreviewAiProviderSchema>
type EngineScene = { track: PreviewTrack; singing?: boolean; stageLights?: boolean; title?: string; imagePrompt?: string; videoPrompt?: string }
/** Plateia cantando. Cenas antigas não têm a marca: o texto criado pelo Atlas revela o canto. */
export const crowdSinging = (s: EngineScene): boolean => {
  if (s.track !== 'audience') return false
  if (s.singing !== undefined) return s.singing
  const text = [s.title, s.imagePrompt, s.videoPrompt].join(' ')
  return /singing along|cantando (?:junto|em coro)/i.test(text) && !/closed mouths/i.test(text)
}
/** Palco inteiro visto de longe, com as luzes na batida: o vídeo precisa ouvir a música. */
export const beatStage = (s: EngineScene): boolean => s.track === 'broll' && s.stageLights === true
/** Regra fixa do vídeo: cantor, banda, plateia cantando e palco de longe no ComfyUI, que recebe o áudio; todo o resto no Flow. Os frames são sempre do Flow. */
export const resolvePreviewVideoEngine = (s: EngineScene): PreviewEngine => s.track === 'singer' || s.track === 'band' || crowdSinging(s) || beatStage(s) ? 'comfy' : 'flow'
/** Faixas como aparecem na tela: a plateia que canta usa LipSync no ComfyUI, a que só reage vai para o Flow. O palco com luzes na batida divide a faixa com o B-roll. Nos dados é uma faixa só. */
export interface PreviewLane { id: 'broll' | 'stage-far' | 'audience-lipsync' | 'audience-flow' | 'band' | 'singer'; track: PreviewTrack; name: string; hint: string; singing?: boolean; stageLights?: boolean }
export const PREVIEW_LANES: readonly PreviewLane[] = [
  { id: 'stage-far', track: 'broll', name: 'Palco + luzes', hint: 'Na batida', stageLights: true },
  { id: 'broll', track: 'broll', name: 'B-roll', hint: 'Lugar', stageLights: false },
  { id: 'audience-lipsync', track: 'audience', name: 'Plateia canta', hint: 'LipSync', singing: true },
  { id: 'audience-flow', track: 'audience', name: 'Plateia reage', hint: 'Flow', singing: false },
  { id: 'band', track: 'band', name: 'Banda', hint: 'Músicos' },
  { id: 'singer', track: 'singer', name: 'LipSync', hint: 'Cantor' },
]
export const sceneLane = (s: EngineScene): PreviewLane =>
  PREVIEW_LANES.find((l) => l.track === s.track && (l.singing === undefined || l.singing === crowdSinging(s)) && (l.stageLights === undefined || l.stageLights === beatStage(s)))!
const id = z.string().min(1).max(128)
export const STAGE_NAME_MAX_LENGTH = 240
const STAGE_ENTITY_FALLBACK_NAME = {
  singer: 'Cantor',
  musician: 'Músico',
  instrument: 'Instrumento',
  prop: 'Objeto',
  audience: 'Plateia',
} as const
export function normalizeStageName(raw: string, fallback = 'Item', max = STAGE_NAME_MAX_LENGTH): string {
  const clean = String(raw ?? '').replace(/[\r\n\t]+/g, ' ').trim()
  if (!clean) return fallback.slice(0, max)
  return clean.length <= max ? clean : clean.slice(0, max).trimEnd()
}
export function stageDetailCameraName(entityName: string): string {
  return normalizeStageName('Close · ' + entityName, 'Close')
}
const vec = z.object({ x: z.number().finite().min(-100).max(100), y: z.number().finite().min(-100).max(100), z: z.number().finite().min(0).max(30) }).strict()
export const StageEntitySchema = z.object({
  id, name: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH), kind: z.enum(['singer','musician','instrument','prop','audience']),
  position: vec, rotation: z.number().finite().min(-360).max(360), height: z.number().finite().min(.1).max(10),
  locked: z.boolean(), referenceIds: z.array(id).max(20),
}).strict()
export const StageCameraSchema = z.object({
  id, name: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH), position: vec, target: vec,
  fov: z.number().min(15).max(110), locked: z.boolean(), photoRefId: id.nullable(),
}).strict()
export const StageLayoutSchema = z.object({
  id, name: z.string().trim().min(1).max(STAGE_NAME_MAX_LENGTH), width: z.number().min(3).max(40), depth: z.number().min(3).max(40),
  entities: z.array(StageEntitySchema).max(80), cameras: z.array(StageCameraSchema).min(1).max(32),
  backdropRefId: id.nullable(),
}).strict()
export type StageEntity = z.infer<typeof StageEntitySchema>
export type StageCamera = z.infer<typeof StageCameraSchema>
export type StageLayout = z.infer<typeof StageLayoutSchema>
export type Vec3 = z.infer<typeof vec>
export function normalizeStageLayout(layout: StageLayout): StageLayout {
  return {
    ...layout,
    name: normalizeStageName(layout.name, 'Estúdio / palco'),
    entities: layout.entities.map(entity => ({
      ...entity,
      name: normalizeStageName(entity.name, STAGE_ENTITY_FALLBACK_NAME[entity.kind] ?? 'Item'),
    })),
    cameras: layout.cameras.map(camera => ({
      ...camera,
      name: normalizeStageName(camera.name, 'Câmera'),
    })),
  }
}

/** De onde a câmera filma o cantor ou o músico. A posição, a altura e a lente de cada um ficam em shotAngles.ts. */
export const ShotAngleSchema = z.enum(['long', 'left', 'right', 'profile', 'medium', 'low', 'detail', 'high', 'through', 'floor', 'backlight', 'turned', 'crowd', 'edge'])
export const MotionSegmentSchema = z.object({ start: z.number().finite().min(0), end: z.number().finite().positive(), camera: z.string().max(200), action: z.string().max(1000) }).strict()
export const SceneDraftSchema = z.object({
  track: PreviewTrackSchema, title: z.string().trim().min(1).max(160),
  start: z.number().finite().min(0), end: z.number().finite().positive(),
  imagePrompt: z.string().max(8000), videoPrompt: z.string().max(8000),
  engine: PreviewEngineSchema, layoutId: id, cameraId: id,
  referenceIds: z.array(id).max(20), motion: z.array(MotionSegmentSchema).max(30),
  locked: z.boolean(),
  /** Só vale na faixa Plateia: o público canta junto e o vídeo usa o áudio no ComfyUI. */
  singing: z.boolean().optional(),
  /** Só vale no B-roll: palco inteiro de longe, com as luzes na batida; o vídeo usa o áudio no ComfyUI. */
  stageLights: z.boolean().optional(),
  /** Só vale na faixa do cantor, em dupla: quem canta neste trecho. */
  voice: z.enum(['primary', 'secondary', 'both']).optional(),
  /** Só vale em cantor e banda. Ausente: a câmera do mapa, como em montagens antigas. */
  angle: ShotAngleSchema.optional(),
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
const ideaText = (max: number) => z.string().trim().max(max)
/** Ideia do clipe apresentada pela IA e editada pelo usuário antes de gerar qualquer imagem. */
export const PreviewConceptIdeaSchema = z.object({
  title: ideaText(120), story: ideaText(1500), mood: ideaText(500),
  wardrobeSinger: ideaText(1000), wardrobeSecond: ideaText(1000), wardrobeBand: ideaText(1800),
  scenery: ideaText(900), props: ideaText(500), lighting: ideaText(500), palette: ideaText(300),
  camera: ideaText(600), audience: ideaText(500),
  moments: z.array(z.object({ start: z.number().finite().min(0), end: z.number().finite().min(0), title: ideaText(80), idea: ideaText(400) }).strict()).max(16),
  /** Objetos que voltam em mais de uma cena; ausente em ideias antigas. */
  objects: z.array(z.object({ name: ideaText(60), english: ideaText(60), look: ideaText(400) }).strict()).max(6).optional(),
  /** Só no formato livre: o nome do formato que a IA inventou. */
  format: ideaText(80).optional(),
  /** Só no formato livre: cada lugar tem imagem própria, e o primeiro é o cenário principal. */
  places: z.array(z.object({ name: ideaText(60), look: ideaText(500) }).strict()).max(4).optional(),
}).strict()
export type PreviewConceptIdea = z.infer<typeof PreviewConceptIdeaSchema>
export const PreviewAutomaticConfigSchema = z.object({
  formation: z.enum(['solo','duo']),
  secondaryChannelId: id.nullable(),
  withBand: z.boolean(),
  presentation: z.enum(['show','dvd','studio','clip','solo','acoustic','free']),
  audience: z.boolean(),
  /** "IA escolhe": a IA também decide banda e plateia a cada ideia. Sai quando a pessoa escolhe uma delas. */
  autoPresentation: z.boolean().optional(),
  brief: z.string().trim().max(2500),
  engine: PreviewEngineSchema,
  imageModel: z.string().trim().min(1).max(120).nullable().optional(),
  concept: PreviewConceptIdeaSchema.optional(),
  /** A IA confere as imagens e refaz as que saíram com defeito. Ausente vale ligado. */
  autoReview: z.boolean().optional(),
}).strict()
export type PreviewAutomaticConfig = z.infer<typeof PreviewAutomaticConfigSchema>
export type ReferenceJobStatus = 'waiting'|'queued'|'running'|'ready'|'failed'|'uncertain'
export interface PreviewReferenceJob {
  key: string; title: string; role: PreviewReference['role']; prompt: string;
  dependencies: string[]; sourceIds: string[]; cameraId?: string;
  status: ReferenceJobStatus; flowSceneId?: string; referenceId?: string; error?: string;
  historyReferenceIds?: string[];
  pendingRegenerate?: boolean;
  /** Referências de origem ativas quando cada versão deste item foi gerada (detecta dependentes desatualizados). */
  versionParents?: Record<string, Record<string, string>>;
  /** Snapshot temporário das dependências enviadas no job atualmente em fila/execução. */
  pendingParents?: Record<string, string>;
  /** Verdadeiro quando o usuário substituiu/alterou esta referência após a geração inicial. */
  customOverride?: boolean;
  /** Novas tentativas automáticas já usadas depois de uma falha do Flow (volta a zero quando a imagem sai). */
  failedAttempts?: number;
  /** Quando esta referência pode ser reenviada; o Visual não fica parado esperando o Flow liberar. */
  retryAt?: number;
}
export const PreviewReferenceRegenerateInputSchema = z.object({
  key: z.string().trim().min(1).max(64),
  prompt: z.string().trim().min(1).max(8000).optional(),
  adjustment: z.string().trim().max(1500).optional(),
  includeDependents: z.boolean().default(true),
  confirmedPaidRun: z.boolean(),
  uploadConsent: z.boolean(),
}).strict()
export type PreviewReferenceRegenerateInput = z.infer<typeof PreviewReferenceRegenerateInputSchema>
export function dependentReferenceJobs(references: PreviewReferenceJob[], rootKey: string): PreviewReferenceJob[] {
  const affected = new Set<string>([rootKey])
  let changed = true
  while (changed) {
    changed = false
    for (const job of references) {
      if (!affected.has(job.key) && job.dependencies.some(dep => affected.has(dep))) {
        affected.add(job.key)
        changed = true
      }
    }
  }
  affected.delete(rootKey)
  return references.filter(job => affected.has(job.key))
}
export interface PreviewAutomation {
  config: PreviewAutomaticConfig;
  status: 'analyzing'|'references'|'frames'|'review'|'paused'|'failed';
  phase: 'analyzing'|'references'|'frames';
  references: PreviewReferenceJob[];
  sceneReferences: Record<string,string[]>;
  error?: string;
  interrupted?: boolean;
  afterReferences?: 'frames'|'paused'|'review';
  /** Quantas cenas a IA escreveu; ausente em produções anteriores a isso. */
  direction?: {total:number;written:number;writing?:boolean;provider?:string;memories?:number};
  imageReview?: PreviewAutoReview;
  /** Música de um show: qual versão do visual da principal está em uso, por item. */
  showVisual?: Record<string, string>;
  /** Chaves pedidas para regeneração pontual no Visual, para não travar em outras referências falhas. */
  regenerateTargets?: string[];
}
/** Com as referências prontas, a IA já pode mudar cenas: a criação automática lê o plano de novo a cada envio. */
export const automationBlocksAiEdits = (a: PreviewAutomation|undefined) => !!a && a.status!=='review' && a.phase!=='frames'
/** Com tantas imagens sem confirmação ao mesmo tempo, o problema é do Flow: enviar mais só aumentaria a lista. */
export const MAX_UNCONFIRMED_FRAMES = 3
/** Cenas do plano confirmado que nunca tiveram imagem e podem ser enviadas. A que espera confirmação ou já falhou fica de fora para não travar nem repetir em loop. */
export function automaticFrameQueue(p: Pick<PreviewProject,'scenes'|'automation'>): PreviewScene[] {
  if (p.scenes.filter(s => s.generation?.status==='uncertain').length >= MAX_UNCONFIRMED_FRAMES) return []
  return p.scenes.filter(s => p.automation?.sceneReferences?.[s.id] && !s.images.length && !s.locked && s.imagePrompt.trim() && !['uncertain','failed','cancelled'].includes(s.generation?.status??''))
}
export const automationRunning = (a: PreviewAutomation|undefined) => !!a && ['analyzing','references','frames'].includes(a.status)
/** Modelo de imagem do Flow numa montagem em que ninguém escolheu outro. */
export const DEFAULT_PREVIEW_IMAGE_MODEL = 'Nano Banana 2.1'
export interface PreviewProject {
  schemaVersion: 1; id: string; sourceProjectId: string; trackId: string; name: string; channelName: string|null;
  masterPath: string; masterUrl: string; duration: number; mode: z.infer<typeof PreviewModeSchema>;
  revision: number; layoutId: string; layouts: StageLayout[]; references: PreviewReference[]; scenes: PreviewScene[];
  captions?: PreviewCaption[];
  /** `null` é escolha explícita: usa o modelo ativo no Flow. */
  imageModel?: string|null;
  /** Modelo do Flow que anima os frames. Ausente/null deixa o Atlas escolher o mais econômico. */
  videoModel?: string|null;
  /** IA escolhida pelo usuário para ideia, escrita de cenas, revisão e conversa. Ausente/null usa a primeira IA conectada. */
  aiProvider?: PreviewAiProvider|null;
  /** O usuário deixou a IA criar, mover e remover câmeras do palco. Sem isso, só ele mexe. */
  aiCameras?: boolean;
  automation?: PreviewAutomation; sourceChannelId?: string|null;
  /** Segundo cantor escolhido ao criar a montagem. */
  secondaryChannelId?: string|null;
  /** Música de um show: divide o visual com as outras e é montada junto com elas. */
  showId?: string;
  approvedRevision: number|null; flowProjectId: string|null; flowBatchId: string|null; createdAt: string; updatedAt: string
}
/** Projeto criado pela música tem o nome dela: não repete. */
export function previewName(projectName: string, trackName: string): string {
  const project=projectName.trim(),track=trackName.trim()
  return project.toLowerCase()===track.toLowerCase()?project:project+' · '+track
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
  sourceProjectId?: string; sourceChannelId?: string | null; mode?: PreviewProject['mode']; showId?: string
  sceneCount?: number; readySceneCount?: number; coverUrl?: string | null; automationRunning?: boolean
  /** Presente só enquanto há vídeos desta montagem sendo gerados. */
  videoRun?: { ready: number; total: number }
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
  z.object({ kind: z.literal('secondSinger'), channelId: z.string().min(1).max(128).nullable() }).strict(),
  z.object({ kind: z.literal('imageModel'), imageModel: z.string().trim().min(1).max(120).nullable() }).strict(),
  z.object({ kind: z.literal('videoModel'), videoModel: z.string().trim().min(1).max(120).nullable() }).strict(),
  z.object({ kind: z.literal('aiProvider'), provider: PreviewAiProviderSchema.nullable() }).strict(),
  z.object({ kind: z.literal('aiCameras'), allowed: z.boolean() }).strict(),
  z.object({ kind: z.literal('restoreStage'), layoutId: id }).strict(),
  z.object({ kind: z.literal('approve') }).strict(),
  z.object({ kind: z.literal('approveDisplayed') }).strict(),
  z.object({ kind: z.literal('repairShortGaps') }).strict(),
  z.object({ kind: z.literal('trimHidden') }).strict(),
  z.object({ kind: z.literal('closeGap'), start: z.number().finite().min(0), end: z.number().finite().positive() }).strict(),
])
export type PreviewEdit = z.infer<typeof PreviewEditSchema>
export function toSceneDraft(scene:PreviewScene):SceneDraft {
  return structuredClone({track:scene.track,title:scene.title,start:scene.start,end:scene.end,imagePrompt:scene.imagePrompt,videoPrompt:scene.videoPrompt,engine:resolvePreviewVideoEngine(scene),layoutId:scene.layoutId,cameraId:scene.cameraId,referenceIds:scene.referenceIds,motion:scene.motion,locked:scene.locked,...(scene.track==='audience'?{singing:crowdSinging(scene)}:{}),...(beatStage(scene)?{stageLights:true}:{}),...(scene.track==='singer'&&scene.voice?{voice:scene.voice}:{}),...((scene.track==='singer'||scene.track==='band')&&scene.angle?{angle:scene.angle}:{})})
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

const PREVIEW_FIELD_LABELS: Record<string, string> = {
  entities: 'integrantes/itens do palco',
  cameras: 'câmeras',
  layout: 'mapa do palco',
  scene: 'cena',
  name: 'nome',
  title: 'título',
  width: 'largura',
  depth: 'profundidade',
  fov: 'campo de visão',
  height: 'altura',
  rotation: 'rotação',
  position: 'posição',
  target: 'alvo',
  brief: 'direção artística',
  imagePrompt: 'prompt da imagem',
  videoPrompt: 'direção do vídeo',
  motion: 'movimentos',
  camera: 'câmera',
  action: 'ação',
}

function formatZodIssuePath(path: unknown): string {
  if (!Array.isArray(path) || path.length === 0) return 'dados informados'
  const parts: string[] = []
  for (const segment of path) {
    if (typeof segment === 'number') {
      const prev = parts.pop()
      parts.push(prev ? `${prev} #${segment + 1}` : `#${segment + 1}`)
    } else if (typeof segment === 'string') {
      parts.push(PREVIEW_FIELD_LABELS[segment] ?? segment)
    }
  }
  return parts.join(' → ')
}

function formatZodIssueMessage(issue: Record<string, unknown>): string | null {
  if (typeof issue.code !== 'string' || typeof issue.message !== 'string') return null
  const field = formatZodIssuePath(issue.path)
  if (issue.code === 'too_big' && issue.origin === 'string' && typeof issue.maximum === 'number') {
    return `${field} excede o limite de ${issue.maximum} caracteres`
  }
  if (issue.code === 'too_small' && issue.origin === 'string') {
    return `${field} não pode ficar vazio`
  }
  if (issue.code === 'too_big' && typeof issue.maximum === 'number') {
    return `${field} excede o máximo permitido (${issue.maximum})`
  }
  if (issue.code === 'too_small' && typeof issue.minimum === 'number') {
    return `${field} está abaixo do mínimo permitido (${issue.minimum})`
  }
  return `${field}: ${issue.message}`
}

export function formatPreviewError(error: unknown): string {
  const raw = String(error instanceof Error ? error.message : error)
    .replace(/^Error invoking remote method '[^']+':\s*(?:(?:Zod)?Error:\s*)?/i, '')
    .trim()
  if (/you['’]ve hit your (?:usage )?limit|usage limit|rate.?limit|quota exceeded|credit balance is too low|overloaded_error/i.test(raw)) {
    const retryAt = /(?:try again at|resets?(?:\s+at)?)\s+([^.\n]+)/i.exec(raw)?.[1]?.trim()
    const isClaude = /\bclaude\b|anthropic/i.test(raw)
    const isCodex = /\bcodex\b|chatgpt\.com|openai/i.test(raw) || /^Reading prompt from stdin/i.test(raw)
    const isAntigravity = /\bantigravity\b|\bagy\b|\bgemini\b/i.test(raw)
    const who = isClaude ? 'O Claude' : isCodex ? 'O Codex' : isAntigravity ? 'O Antigravity' : 'A IA escolhida'
    const others = isClaude ? 'Codex ou Antigravity' : isCodex ? 'Claude ou Antigravity' : isAntigravity ? 'Codex ou Claude' : 'outra IA conectada'
    return retryAt
      ? `${who} atingiu o limite de uso da conta. Tente novamente às ${retryAt} ou troque para ${others}.`
      : `${who} atingiu o limite de uso da conta. Aguarde a renovação da cota ou troque para ${others}.`
  }
  if (/^Reading prompt from stdin/i.test(raw)) {
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    const errLine = [...lines].reverse().find((l) => /^ERROR:\s*/i.test(l))
    if (errLine) return errLine.replace(/^ERROR:\s*/i, '').trim().slice(0, 320)
  }
  if (raw.startsWith('[') && raw.endsWith(']')) {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(item => item && typeof item === 'object')) {
        const formatted = parsed
          .map(item => formatZodIssueMessage(item as Record<string, unknown>))
          .filter((msg): msg is string => Boolean(msg))
        if (formatted.length > 0) {
          const unique = [...new Set(formatted)]
          return `Dados inválidos: ${unique.slice(0, 3).join('; ')}${unique.length > 3 ? ` (+${unique.length - 3})` : ''}.`
        }
      }
    } catch {
      /* keep raw message when not a serialized ZodError array */
    }
  }
  return raw || 'Ocorreu um erro inesperado no Atlas Preview.'
}
