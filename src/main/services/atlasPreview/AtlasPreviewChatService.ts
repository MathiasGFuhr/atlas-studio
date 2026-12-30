import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type {
  PreviewAiAction,
  PreviewAiAppliedAction,
  PreviewAiChatMessage,
  PreviewAiChatSnapshot,
  PreviewAiProvider,
  PreviewAiProviderStatus,
  PreviewAiSendInput,
  PreviewAiSendResult,
} from '../../../shared/atlasPreview/chat'
import { isObjectReferenceKey, MAX_SCENE_OBJECTS } from '../../../shared/atlasPreview/storyObjects'
import {
  applyReferenceRevisionNote,
  isReferenceDependentStale,
  replaceSupersededReferences,
  stripWardrobeAndIdentityDescriptions,
} from '../../../shared/atlasPreview/referenceConsistency'
import { PreviewAiActionSchema } from '../../../shared/atlasPreview/chat'
import { usableVoiceTurns, voiceFromText, voiceTakes, type PreviewVoice } from '../../../shared/atlasPreview/voices'
import { readPreviewVoices } from './previewVoiceStore'
import {
  StageLayoutSchema,
  normalizeStageLayout,
  normalizeStageName,
  beatStage,
  automationBlocksAiEdits,
  automationRunning,
  crowdSinging,
  resolvePreviewVideoEngine,
  stageDetailCameraName,
  toSceneDraft,
  trackLabel,
  type PreviewCaption,
  type PreviewProject,
  type PreviewReference,
  type PreviewScene,
  type PreviewTrack,
  type SceneDraft,
  type StageCamera,
  type StageEntity,
  type StageLayout,
} from '../../../shared/atlasPreview/contracts'
import { fitPresentation, PRESENTATIONS, showCameras } from '../../../shared/atlasPreview/presentations'
import { freshAngle, sceneAngle, SHOT_ANGLES, spreadAngles, type ShotAngle } from '../../../shared/atlasPreview/shotAngles'
import { retimeMotion, splitMotion } from '../../../shared/atlasPreview/timeline'
import { captionsInRange, filterHallucinatedPreviewCaptions } from '../../../shared/atlasPreview/captions'
import { projectRepository } from '../../repositories/projectRepository'
import type { AiModelsHub } from '../aiModels/AiModelsHub'
import type { AntigravityService } from '../antigravity/AntigravityService'
import { isFreeAtlasAiProvider } from '../../../shared/ai/providers'
import { listAtlasAiProviders, readDefaultAtlasAiProvider } from '../production/atlasAiCatalog'
import { runReleaseAi } from '../production/releaseAi'
import type { ClaudeService } from '../claude/ClaudeService'
import type { CodexRuntimeManager } from '../codex/CodexRuntimeManager'
import type { CodexService } from '../codex/CodexService'
import { saveComfyConfig } from '../comfy'
import { analyzeFlowMusic } from '../flow/FlowMusicPlanService'
import {
  applyPreviewBatchMutation,
  assertVideosIdle,
  generatePreviewImages,
  waitForPreviewIdle,
  openingsFromOtherPreviews,
  shotsFromOtherPreviews,
  getPreviewProjectDir,
  patchPreview,
  regenerateAutomaticReference,
  seedMusicCuts,
  selectAutomaticReferenceVersion,
  syncPreview,
  updateAutomaticReferencePrompt,
} from './AtlasPreviewService'
import {
  controlPreviewVideos,
  getPreviewVideos,
  preparePreviewVideos,
} from './AtlasPreviewVideoProductionService'
import { previewNeuralMemories } from './previewNeuralMemories'
import { analyzePreviewAudioForAi } from './previewAudioIntelligence'
import {
  buildFullPreviewDirectorPrompt,
  collectFullPreviewSystemContext,
  type FullPreviewSystemContext,
} from './previewChatContext'
import { sanitizeVoiceAudioMeta } from '../../../shared/voice/voiceInput'
import { isVoiceNotePath } from '../audio/VoiceTranscriptionService'

export interface PreviewChatRuntimeDeps {
  claudeService?: Pick<ClaudeService, 'getStatus' | 'runAuthorizedPrompt'> | null
  codexService?: Pick<CodexService, 'runChatPrompt'> | null
  runtimeManager?: Pick<CodexRuntimeManager, 'getStatus'> | null
  antigravityService?: Pick<AntigravityService, 'getStatus' | 'runAiStudioStructuredStep'> | null
  aiModelsHub?: Pick<AiModelsHub, 'getSnapshot' | 'getEditorReadiness' | 'getAutoPoolReadiness' | 'completeChatWithFailover'> | null
}

const MAX_MESSAGES = 40
const MAX_ACTIONS_PER_TURN = 80
const AI_TIMEOUT_MS = 180_000
const ROUND2 = (v: number) => Math.round(v * 100) / 100

function formatClock(sec: number): string {
  const s = Math.max(0, sec)
  const mins = Math.floor(s / 60)
  const rem = (s % 60).toFixed(2).padStart(5, '0')
  return `${String(mins).padStart(2, '0')}:${rem}`
}

function norm(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

import { hasDurableJson, readJsonDurable, writeJsonDurable } from './durableJson'

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

function chatFile(previewId: string): string {
  return path.join(getPreviewProjectDir(previewId), 'chat.json')
}

function readMessages(previewId: string): PreviewAiChatMessage[] {
  try {
    const file = chatFile(previewId)
    if (!hasDurableJson(file)) return []
    const parsed = readJsonDurable<unknown[]>(file, Array.isArray)
    return parsed
      .filter((item): item is PreviewAiChatMessage => {
        if (!item || typeof item !== 'object') return false
        const m = item as Partial<PreviewAiChatMessage>
        return (
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.text === 'string' &&
          typeof m.createdAt === 'string'
        )
      })
      .slice(-MAX_MESSAGES)
  } catch {
    return []
  }
}

function writeMessages(previewId: string, messages: PreviewAiChatMessage[]): void {
  writeJsonDurable(chatFile(previewId), messages.slice(-MAX_MESSAGES))
}

export function listPreviewAiProviders(deps: PreviewChatRuntimeDeps = {}): PreviewAiProviderStatus[] {
  return listAtlasAiProviders(deps).map((item) => ({
    id: item.id,
    label: item.label,
    ready: item.ready,
    message: item.detail,
  }))
}

export function getPreviewChat(
  previewId: string,
  deps: PreviewChatRuntimeDeps = {},
): PreviewAiChatSnapshot {
  syncPreview(previewId)
  return {
    previewId,
    providers: listPreviewAiProviders(deps),
    messages: readMessages(previewId),
  }
}

export function clearPreviewChat(
  previewId: string,
  deps: PreviewChatRuntimeDeps = {},
): PreviewAiChatSnapshot {
  syncPreview(previewId)
  writeMessages(previewId, [])
  return {
    previewId,
    providers: listPreviewAiProviders(deps),
    messages: [],
  }
}

const PREVIEW_AI_ACTION_KINDS = [
  'add_scene',
  'update_scene',
  'bulk_update_scenes',
  'move_scene',
  'delete_scene',
  'split_scene',
  'bridge_lipsync_seams',
  'clear_non_vocal_singer',
  'mark_regenerate',
  'select_scene_image',
  'approve_displayed_frames',
  'repair_short_gaps',
  'approve_montage',
  'add_stage_entity',
  'update_stage_entity',
  'delete_stage_entity',
  'add_camera',
  'update_camera',
  'delete_camera',
  'update_stage_dimensions',
  'update_captions',
  'update_song_lyrics',
  'analyze_music',
  'update_reference_prompt',
  'select_reference_version',
  'update_automation_config',
  'update_project_settings',
  'set_comfy_settings',
  'prepare_video_production',
  'control_video_production',
] as const

const PREVIEW_AI_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'actions'],
  properties: {
    reply: { type: 'string' },
    actions: {
      type: 'array',
      maxItems: MAX_ACTIONS_PER_TURN,
      items: {
        type: 'object',
        additionalProperties: true,
        required: ['kind'],
        properties: {
          kind: {
            type: 'string',
            enum: [...PREVIEW_AI_ACTION_KINDS],
          },
        },
      },
    },
  },
} as const

/** Nestes campos `null` é um valor de verdade ("voltar ao padrão"). Nos demais a IA só quis dizer "sem mudança". */
const NULLABLE_FIELDS = new Set(['imageModel', 'backdropRefId'])

function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, item]) => item !== null || NULLABLE_FIELDS.has(key))
      .map(([key, item]) => [key, withoutNulls(item)]),
  )
}

export function parsePreviewAiReply(raw: string | Record<string, unknown>): {
  reply: string
  actions: PreviewAiAction[]
  /** Pedidos que a IA montou errado e por isso não foram executados. */
  rejected: Array<{ kind: PreviewAiAction['kind']; field: string }>
} {
  let obj: Record<string, unknown> | null = null
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim()
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1]?.trim()
    const candidates = [fenced, trimmed].filter((v): v is string => Boolean(v))
    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          obj = parsed as Record<string, unknown>
          break
        }
      } catch {
        const start = candidate.indexOf('{')
        const end = candidate.lastIndexOf('}')
        if (start >= 0 && end > start) {
          try {
            const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              obj = parsed as Record<string, unknown>
              break
            }
          } catch {
            /* fallback para texto puro */
          }
        }
      }
    }
  }

  const rawText = typeof raw === 'string' ? raw.trim() : ''
  const replyCandidate =
    typeof obj?.reply === 'string'
      ? obj.reply.trim()
      : typeof obj?.message === 'string'
        ? obj.message.trim()
        : ''
  // JSON cortado no meio: mostrar o código cru pareceria uma edição feita.
  const brokenJson = !obj && /^(?:```(?:json)?\s*)?\{/i.test(rawText)
  const reply = (brokenJson ? 'A resposta da IA chegou incompleta e nada foi alterado. Envie o pedido de novo.' : replyCandidate || rawText || 'Não recebi resposta da IA nesta tentativa.').slice(0, 6000)

  const rawActions = Array.isArray(obj?.actions) ? obj.actions.slice(0, MAX_ACTIONS_PER_TURN) : []
  const actions: PreviewAiAction[] = []
  const rejected: Array<{ kind: PreviewAiAction['kind']; field: string }> = []
  for (const item of rawActions) {
    const parsed = PreviewAiActionSchema.safeParse(withoutNulls(item))
    if (parsed.success) {
      actions.push(parsed.data)
    } else {
      const kind = (item as { kind?: unknown } | null)?.kind
      rejected.push({
        kind: PREVIEW_AI_ACTION_KINDS.find((known) => known === kind) ?? 'update_scene',
        field: parsed.error.issues[0]?.path.join('.') || 'tipo',
      })
    }
  }
  return { reply, actions, rejected }
}

async function runPreviewAiProvider(
  provider: PreviewAiProvider,
  prompt: string,
  context: FullPreviewSystemContext,
  deps: PreviewChatRuntimeDeps,
): Promise<string | Record<string, unknown>> {
  const status = listPreviewAiProviders(deps).find((item) => item.id === provider)
  if (!status?.ready) {
    throw new Error(`${status?.label ?? provider} não está conectado. Conecte em Configurações antes de usar o Chat IA.`)
  }
  if (isFreeAtlasAiProvider(provider)) {
    const res = await runReleaseAi(deps, {
      name: 'preview-chat',
      schema: PREVIEW_AI_RESPONSE_SCHEMA,
      prompt,
      images: context.imagePaths,
      provider,
      taskId: 'atlas.preview',
    })
    return res.data
  }
  if (provider === 'codex') {
    return deps.codexService!.runChatPrompt(prompt, undefined, context.readableDirs, {
      cwd: context.previewDir,
      sandboxMode: 'read-only',
      ignoreUserConfig: true,
      ...(context.imagePaths.length > 0 ? { imagePaths: context.imagePaths } : {}),
    })
  }
  if (provider === 'claude') {
    const result = await deps.claudeService!.runAuthorizedPrompt({
      prompt,
      cwd: context.previewDir,
      addDirs: context.readableDirs,
      explicitUserAuthorization: true,
      disallowedTools: ['Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'],
      timeoutMs: AI_TIMEOUT_MS,
    })
    return result.structuredOutput ?? result.text
  }
  return deps.antigravityService!.runAiStudioStructuredStep({
    schemaFile: 'atlas-preview-chat-schema.json',
    schema: PREVIEW_AI_RESPONSE_SCHEMA,
    prompt,
    allowedProjectRoot: context.previewDir,
    allowedImageDirs: context.readableDirs,
    invalidMessage: 'O Antigravity não devolveu uma resposta válida para o Chat do Atlas Preview.',
    timeoutMs: AI_TIMEOUT_MS,
    enforceTimeout: true,
    fallbackOnProseAfterExhausted: ({ rawText }) => ({ reply: rawText.trim(), actions: [] }),
  })
}

function resolveCameraId(
  layout: StageLayout,
  track: PreviewTrack,
  cameraId?: string,
  cameraName?: string,
  fallbackCameraId?: string,
): string {
  if (cameraId && layout.cameras.some((c) => c.id === cameraId)) return cameraId
  if (cameraName) {
    const q = norm(cameraName)
    const exact = layout.cameras.find((c) => norm(c.name) === q)
    if (exact) return exact.id
    const partial = layout.cameras.find((c) => norm(c.name).includes(q) || q.includes(norm(c.name)))
    if (partial) return partial.id
  }
  if (fallbackCameraId && layout.cameras.some((c) => c.id === fallbackCameraId)) return fallbackCameraId
  if (track === 'audience') {
    const aud = layout.cameras.find((c) => /plateia|audience|revers/i.test(c.name))
    if (aud) return aud.id
  }
  if (track === 'singer') {
    const singerEnt = layout.entities.find((e) => e.kind === 'singer')
    if (singerEnt) {
      const close = layout.cameras.find((c) => norm(c.name).includes(norm(singerEnt.name)))
      if (close) return close.id
    }
  }
  return layout.cameras[0]!.id
}

/** Ângulo depois da ação. Câmera do mapa escolhida pelo nome manda, a não ser que a ação também traga um ângulo. */
function nextSceneAngle(track: PreviewTrack, action: { angle?: ShotAngle; cameraId?: string; cameraName?: string }, current: ShotAngle | undefined, showCamera = false): ShotAngle | undefined {
  if (track !== 'singer' && track !== 'band') return undefined
  const usable = (angle: ShotAngle | undefined) => (angle && (track === 'singer' ? angle === 'detail' || (SHOT_ANGLES[angle].audience && !showCamera) : SHOT_ANGLES[angle].special) ? undefined : angle)
  if (usable(action.angle)) return action.angle
  return action.cameraId || action.cameraName ? undefined : usable(current)
}

const CAMERA_REFERENCE_KEYS = ['front', 'left', 'right', 'rear'] as const

/** Referências de um papel. Dupla e foto de câmera têm chaves próprias na produção automática. */
function findReferences(
  project: PreviewProject,
  want: 'singer' | 'band' | 'stage' | 'object' | 'camera' | 'audience',
  cameraId?: string,
): PreviewReference[] {
  const byId = (id: string | null | undefined) => (id ? project.references.find((r) => r.id === id) : undefined)
  const byKey = (key: string) => byId(project.automation?.references.find((r) => r.key === key)?.referenceId)
  const present = (list: Array<PreviewReference | undefined>) => list.filter((r): r is PreviewReference => Boolean(r))
  const layout = project.layouts.find((l) => l.id === project.layoutId) ?? project.layouts[0]
  if (want === 'singer') {
    const duo = byKey('duo')
    if (duo) return [duo]
    const generated = present([byKey('singer'), byKey('singer2')])
    if (generated.length) return generated
    const singers = layout?.entities.filter((e) => e.kind === 'singer') ?? []
    if (singers.length > 1) {
      const each = present(singers.map((e) => present(e.referenceIds.map(byId)).find((r) => r.role === 'singer')))
      if (each.length > 1) return each
    }
  }
  if (want === 'object') {
    const microphone = byKey('microphone')
    if (microphone) return [microphone]
  }
  if (want === 'camera') {
    const index = layout?.cameras.findIndex((c) => c.id === cameraId) ?? -1
    const autoRefs = project.automation?.references ?? []
    const freshCameraKey = (key: string) => {
      const job = autoRefs.find((r) => r.key === key)
      return job?.referenceId && !isReferenceDependentStale(autoRefs, job) ? byId(job.referenceId) : undefined
    }
    const camPhotoId = layout?.cameras[index]?.photoRefId
    const camPhotoJob = camPhotoId ? autoRefs.find((r) => r.referenceId === camPhotoId || r.historyReferenceIds?.includes(camPhotoId)) : undefined
    const camPhoto = camPhotoId && (!camPhotoJob || !isReferenceDependentStale(autoRefs, camPhotoJob))
      ? byId(camPhotoJob?.referenceId ?? camPhotoId)
      : undefined
    const photo = camPhoto ?? freshCameraKey(CAMERA_REFERENCE_KEYS[index] ?? 'front') ?? freshCameraKey('front')
    if (photo) return [photo]
    const stageFallback = byKey('stage')
    return stageFallback ? [stageFallback] : []
  }
  return present([findReferenceByRoleOrName(project, want)])
}

/** Imagens (de qualquer versão) dos objetos que voltam no clipe: valem em toda faixa, ao contrário do microfone. */
function storyObjectIds(project: PreviewProject): Set<string> {
  return new Set((project.automation?.references ?? []).filter((j) => isObjectReferenceKey(j.key)).flatMap((j) => [j.referenceId, ...(j.historyReferenceIds ?? [])]).filter((id): id is string => Boolean(id)))
}

function findReferenceByRoleOrName(
  project: PreviewProject,
  want: 'singer' | 'band' | 'stage' | 'object' | 'camera' | 'audience',
): PreviewReference | undefined {
  if (want === 'audience') {
    const byAuto = project.automation?.references.find((r) => r.key === 'audience')?.referenceId
    if (byAuto) return project.references.find((r) => r.id === byAuto)
    return project.references.find((r) => /plateia|audience/i.test(r.name))
  }
  if (want === 'stage') {
    const byAuto = project.automation?.references.find((r) => r.key === 'stage')?.referenceId
    if (byAuto) return project.references.find((r) => r.id === byAuto)
    return (
      project.references.find((r) => r.role === 'stage' && !/plateia|audience/i.test(r.name)) ??
      project.references.find((r) => r.role === 'stage')
    )
  }
  const byAuto = project.automation?.references.find((r) => r.key === want)?.referenceId
  if (byAuto) return project.references.find((r) => r.id === byAuto)
  const story = storyObjectIds(project)
  return project.references.find((r) => r.role === want && !story.has(r.id))
}

/** Referências dependentes já desatualizadas (ex.: Palco completo de antes da troca de roupa) não devem ser anexadas. */
function staleDependentReferenceIds(project: PreviewProject): Set<string> {
  const autoRefs = project.automation?.references ?? []
  return new Set(
    autoRefs
      .filter((j) => j.referenceId && isReferenceDependentStale(autoRefs, j))
      .map((j) => j.referenceId!),
  )
}

function resolveReferenceIds(
  project: PreviewProject,
  track: PreviewTrack,
  explicitIds?: string[],
  roles?: Array<'singer' | 'band' | 'stage' | 'object' | 'camera' | 'audience'>,
  fallbackIds?: string[],
  cameraId?: string,
  pinnedUserIds?: ReadonlySet<string>,
): string[] {
  const validSet = new Set(project.references.map((r) => r.id))
  const story = storyObjectIds(project)
  const staleDeps = staleDependentReferenceIds(project)
  const isForbiddenForNonVocal = (refId: string) => {
    if (track === 'singer' || story.has(refId) || pinnedUserIds?.has(refId)) return false
    const ref = project.references.find((r) => r.id === refId)
    if (!ref) return true
    if (ref.role === 'singer' || ref.role === 'object' || ref.role === 'camera') return true
    return /character\s*sheet|cantor|dupla|microfone|palco completo/i.test(ref.name)
  }

  let picked: string[] = []
  if (explicitIds && explicitIds.length > 0) {
    picked = replaceSupersededReferences(project.automation, explicitIds, validSet)
      .filter((id) => validSet.has(id) && !staleDeps.has(id) && !isForbiddenForNonVocal(id))
  } else if (roles && roles.length > 0) {
    picked = roles
      .flatMap((r) => findReferences(project, r, cameraId).map((ref) => ref.id))
      .filter((id) => !staleDeps.has(id) && !isForbiddenForNonVocal(id))
    if (pinnedUserIds?.size) {
      picked = [...picked, ...[...pinnedUserIds].filter((id) => validSet.has(id) && !staleDeps.has(id))]
    }
  } else if (fallbackIds && fallbackIds.length > 0) {
    picked = replaceSupersededReferences(project.automation, fallbackIds, validSet)
      .filter((id) => validSet.has(id) && !staleDeps.has(id) && !isForbiddenForNonVocal(id))
  }

  if (picked.length === 0) {
    const defaultRoles: Array<'singer' | 'band' | 'stage' | 'object' | 'camera' | 'audience'> =
      track === 'singer'
        ? ['singer', 'camera', 'object']
        : track === 'audience'
          ? ['audience', 'stage']
          : track === 'band'
            ? ['band', 'stage']
            : ['stage']
    picked = defaultRoles
      .flatMap((r) => findReferences(project, r, cameraId).map((ref) => ref.id))
      .filter((id) => !staleDeps.has(id) && !isForbiddenForNonVocal(id))
  }

  const all = replaceSupersededReferences(project.automation, picked, validSet).filter((id) => !staleDeps.has(id))
  const nonStoryLimit = Math.max(3, pinnedUserIds?.size ?? 0)
  return [...all.filter((id) => !story.has(id)).slice(0, nonStoryLimit), ...all.filter((id) => story.has(id)).slice(0, MAX_SCENE_OBJECTS)]
}

const CROWD_SINGING_RULE = 'AUDIENCE SINGING SHOT: the crowd sings along with open mouths; DO NOT depict the lead singer at a vocal microphone and no oversized floating props.'
const NON_VOCAL_RULE = /\s*STRICT NON-VOCAL SHOT:.*?oversized floating props\./gis
const CROWD_RULE = /\s*AUDIENCE SINGING SHOT:.*?oversized floating props\./gis

/** Dupla: quem canta na cena depois do pedido. Sem dupla no mapa ou fora da faixa do cantor, não há o que marcar. */
function nextSceneVoice(layout: StageLayout, track: PreviewTrack, asked: PreviewVoice | undefined, current: PreviewVoice | undefined, newText: string | null): PreviewVoice | undefined {
  const [primary, secondary] = layout.entities.filter((e) => e.kind === 'singer').map((e) => e.name)
  if (track !== 'singer' || !secondary) return undefined
  if (asked || !current || newText === null) return asked ?? current
  return voiceFromText(newText, { primary, secondary }, current)
}

/** Trocou o cantor sem escolher fotos: a referência acompanha. */
function referencesForVoice(project: PreviewProject, ids: string[], voice: PreviewVoice | undefined): string[] {
  const ref = (key: string) => project.automation?.references.find((r) => r.key === key)?.referenceId
  const wanted = voice && ref({ primary: 'singer', secondary: 'singer2', both: 'duo' }[voice])
  if (!wanted) return ids
  const singers = ['singer', 'singer2', 'duo'].map(ref)
  return [...new Set(ids.map((id) => (singers.includes(id) ? wanted : id)))]
}

function enforceVocalPromptSafety(track: PreviewTrack, imagePrompt: string, singing = false): string {
  const crowd = track === 'audience' && singing
  const trimmed = imagePrompt.replace(CROWD_RULE, '').replace(crowd ? NON_VOCAL_RULE : /$^/, '').trim()
  if (!trimmed) return ''
  if (crowd) return `${trimmed} ${CROWD_SINGING_RULE}`.slice(0, 8000)
  if (track !== 'singer' && !/STRICT NON-VOCAL SHOT/i.test(trimmed)) {
    return `${trimmed} STRICT NON-VOCAL SHOT: DO NOT depict the lead singer singing or speaking at a vocal microphone in this frame; no singing lips and no oversized floating props.`.slice(0, 8000)
  }
  return trimmed.slice(0, 8000)
}

function fitNonOverlappingInterval(
  scenes: PreviewScene[],
  track: PreviewTrack,
  rawStart: number,
  rawEnd: number,
  duration: number,
  excludeId?: string,
  autoFit = true,
): { start: number; end: number } | null {
  // Os cortes musicais têm milésimos: arredondar criava lacunas e falsas sobreposições entre cenas vizinhas.
  const edges = [0, duration, ...scenes.flatMap((s) => [s.start, s.end])]
  const snap = (v: number) => {
    const near = edges.reduce((best, e) => (Math.abs(e - v) < Math.abs(best - v) ? e : best))
    return Math.abs(near - v) <= 0.02 ? near : ROUND2(v)
  }
  const clampedStart = snap(Math.max(0, Math.min(duration - 0.1, rawStart)))
  const snappedEnd = snap(Math.min(duration, rawEnd))
  const clampedEnd = snappedEnd - clampedStart >= 0.05 ? snappedEnd : Math.min(duration, clampedStart + 0.1)
  const sameTrack = scenes
    .filter((s) => s.track === track && s.id !== excludeId)
    .sort((a, b) => a.start - b.start)

  const overlaps = (a: number, b: number) =>
    sameTrack.some((s) => s.start < b - 0.0001 && s.end > a + 0.0001)

  if (!overlaps(clampedStart, clampedEnd)) {
    return { start: clampedStart, end: clampedEnd }
  }
  if (!autoFit) return null

  const wantDur = clampedEnd - clampedStart
  let start = clampedStart
  let end = clampedEnd
  for (const s of sameTrack) {
    if (s.end <= start + 0.001) continue
    if (s.start >= end - 0.001) break
    if (s.start <= start && s.end > start) {
      start = s.end
    } else if (s.start > start && s.start < end) {
      end = s.start
    }
  }
  if (end - start >= 0.4 && !overlaps(start, end)) {
    return { start, end }
  }

  const gaps: Array<{ start: number; end: number }> = []
  let cursor = 0
  for (const s of sameTrack) {
    if (s.start - cursor >= 0.5) gaps.push({ start: cursor, end: s.start })
    cursor = Math.max(cursor, s.end)
  }
  if (duration - cursor >= 0.5) gaps.push({ start: cursor, end: duration })

  let best: { start: number; end: number; dist: number } | null = null
  for (const g of gaps) {
    const len = Math.min(wantDur, g.end - g.start)
    if (len < 0.5) continue
    const candidateStart = Math.max(g.start, Math.min(g.end - len, clampedStart))
    const candidateEnd = Math.min(g.end, candidateStart + len)
    const dist = Math.abs(candidateStart - clampedStart)
    if (dist <= 6 && (!best || dist < best.dist)) {
      best = { start: candidateStart, end: candidateEnd, dist }
    }
  }
  return best ? { start: best.start, end: best.end } : null
}

/** Faixas de cobertura coerentes com a apresentação aprovada: sem plateia num estúdio, sem banda num voz e violão. */
function allowedCoverTracks(project: PreviewProject, tracks: readonly PreviewTrack[]): PreviewTrack[] {
  const config = project.automation?.config
  const allowed = tracks.filter((t) => !(config && ((t === 'audience' && !config.audience) || (t === 'band' && !config.withBand))))
  return allowed.length ? allowed : ['broll']
}

const coverSetting = (project: PreviewProject) => PRESENTATIONS[project.automation?.config.presentation ?? 'show'].cover
const EMPTY_COVER = 'Real photographic cutaway of the surroundings of this same location, at the same time of day and in the same natural light: architecture, vegetation, street or sky, whichever truly belongs there, with gentle natural movement. No people, no silhouettes, no musical instruments, no microphones, no stage equipment.'

const sameDraft = (a: SceneDraft, b: SceneDraft) => JSON.stringify(a) === JSON.stringify(b)

/** A IA às vezes manda os movimentos no tempo da música, fora de ordem ou maiores que a cena. Isso não pode recusar a edição inteira. */
function fitAiMotion(motion: SceneDraft['motion'], sceneStart: number, length: number): SceneDraft['motion'] {
  const inSongTime = motion.length > 0 && sceneStart > 0 && motion.every((m) => m.start >= sceneStart - 0.05) && motion.some((m) => m.end > length + 0.05)
  const offset = inSongTime ? sceneStart : 0
  const fitted: SceneDraft['motion'] = []
  for (const m of [...motion].sort((a, b) => a.start - b.start)) {
    const start = Math.max(fitted.at(-1)?.end ?? 0, m.start - offset)
    const end = Math.min(length, m.end - offset)
    if (end - start > 0.01) fitted.push({ ...m, start, end })
  }
  return fitted
}

function motionPreserveProps(project: PreviewProject, track: PreviewTrack, referenceIds: readonly string[]): boolean {
  if (track !== 'broll') return false
  return !referenceIds.some((rid) => {
    const role = project.references.find((r) => r.id === rid)?.role
    return role === 'singer' || role === 'band'
  })
}

function sanitizeMotionSegments(segments: SceneDraft['motion'], preserveProps: boolean): SceneDraft['motion'] {
  return segments.map((m) => ({
    ...m,
    action: stripWardrobeAndIdentityDescriptions(m.action, { preserveProps }).slice(0, 1000),
  }))
}

function isSceneBusy(scene: PreviewScene): boolean {
  return ['queued', 'running', 'uncertain'].includes(scene.generation?.status ?? '')
}

function resolveTargetScene(
  project: PreviewProject,
  rawId: string,
  selectedSceneId: string | null,
): PreviewScene | undefined {
  const direct = project.scenes.find((s) => s.id === rawId)
  if (direct) return direct
  if (/^(selected|atual|selecionada|current)$/i.test(rawId.trim()) && selectedSceneId) {
    return project.scenes.find((s) => s.id === selectedSceneId)
  }
  const indexMatch = /^#?(\d+)$/.exec(rawId.trim())
  if (indexMatch) {
    const sorted = [...project.scenes].sort((a, b) => a.start - b.start || a.track.localeCompare(b.track))
    return sorted[Number(indexMatch[1]) - 1]
  }
  const q = norm(rawId)
  // Títulos se repetem entre cenas: se a selecionada tem esse título, é dela que o usuário está falando.
  const selected = selectedSceneId ? project.scenes.find((s) => s.id === selectedSceneId) : undefined
  if (selected && norm(selected.title) === q) return selected
  return project.scenes.find((s) => norm(s.title) === q || norm(s.title).includes(q))
}

function findStageEntity(layout: StageLayout, entityId?: string, entityName?: string): StageEntity | undefined {
  if (entityId) {
    const byId = layout.entities.find((e) => e.id === entityId)
    if (byId) return byId
  }
  if (entityName) {
    const q = norm(entityName)
    return (
      layout.entities.find((e) => norm(e.name) === q) ??
      layout.entities.find((e) => norm(e.name).includes(q) || q.includes(norm(e.name)))
    )
  }
  return undefined
}

function findStageCamera(layout: StageLayout, cameraId?: string, cameraName?: string): StageCamera | undefined {
  if (cameraId) {
    const byId = layout.cameras.find((c) => c.id === cameraId)
    if (byId) return byId
  }
  if (cameraName) {
    const q = norm(cameraName)
    return (
      layout.cameras.find((c) => norm(c.name) === q) ??
      layout.cameras.find((c) => norm(c.name).includes(q) || q.includes(norm(c.name)))
    )
  }
  return undefined
}

function commitStageLayoutMutation(
  project: PreviewProject,
  mutator: (draft: StageLayout) => void,
  validateLayout: (l: StageLayout) => void,
  applyToUnlocked = false,
): StageLayout {
  const current = project.layouts.find((l) => l.id === project.layoutId) ?? project.layouts[0]!
  const next = structuredClone(current)
  next.id = randomUUID()
  mutator(next)
  const validated = StageLayoutSchema.parse(normalizeStageLayout(next))
  validateLayout(validated)
  project.layouts.push(validated)
  project.layoutId = validated.id
  for (const s of project.scenes) {
    if (s.locked) continue
    if (!validated.cameras.some((c) => c.id === s.cameraId)) {
      s.cameraId = validated.cameras[0]!.id
    }
    if (applyToUnlocked) {
      s.layoutId = validated.id
      s.inputRevision += 1
    } else if (s.layoutId === current.id) {
      s.layoutId = validated.id
    }
  }
  return validated
}

export function executePreviewAiActions(params: {
  project: PreviewProject
  actions: PreviewAiAction[]
  selectedSceneId: string | null
  helpers: {
    validateScene: (d: SceneDraft, excludeId?: string) => void
    validateLayout?: (l: StageLayout) => void
    makeScene: (d: SceneDraft) => PreviewScene
    stage: (layoutId: string) => StageLayout
  }
}): {
  changed: boolean
  /** false quando só mudaram nome, modo ou textos de direção: a aprovação da montagem continua valendo. */
  montageChanged: boolean
  applied: PreviewAiAppliedAction[]
  recommendedGenerateSceneIds: string[]
  recommendedRegenerateRefKeys: string[]
  focusSceneId: string | null
  seekSec: number | null
} {
  const { project, actions, selectedSceneId, helpers } = params
  const validateLayout = helpers.validateLayout ?? (() => undefined)
  const applied: PreviewAiAppliedAction[] = []
  const regenIds = new Set<string>()
  const regenRefKeys = new Set<string>()
  let changed = false
  let detailsChanged = false
  let focusSceneId: string | null = null
  let seekSec: number | null = null

  for (const action of actions) {
    const layout = helpers.stage(project.layoutId)
    try {
      if (!project.aiCameras && (action.kind === 'add_camera' || action.kind === 'update_camera' || action.kind === 'delete_camera')) {
        applied.push({ kind: action.kind, status: 'skipped', summary: 'As câmeras não mudaram: ligue "A IA pode mexer nas câmeras" em Palco e câmeras.', error: 'Sem permissão para mexer nas câmeras.' })
        continue
      }
      if (action.kind === 'add_scene') {
        const fitted = fitNonOverlappingInterval(
          project.scenes,
          action.track,
          action.start,
          action.end,
          project.duration,
          undefined,
          action.autoFitOverlap ?? true,
        )
        if (!fitted) {
          applied.push({
            kind: action.kind,
            status: 'skipped',
            summary: `Sem espaço livre em ${trackLabel(action.track)} entre ${formatClock(action.start)} e ${formatClock(action.end)}.`,
            error: 'Intervalo ocupado nessa faixa.',
          })
          continue
        }
        const singing = action.track === 'audience' && action.singing === true
        const cameraId = resolveCameraId(layout, action.track, action.cameraId, action.cameraName)
        const referenceIds = resolveReferenceIds(project, action.track, action.referenceIds, action.referenceRoles, undefined, cameraId)
        const imagePrompt = enforceVocalPromptSafety(action.track, action.imagePrompt, singing)
        const videoPrompt =
          action.videoPrompt?.trim() ||
          (action.track === 'singer'
            ? 'Slow controlled dolly-in gliding forward a few centimeters during the phrase, keeping the full head, face and shoulders comfortably framed. Sing precisely in sync with the original audio; keep mouth clearly visible.'
            : singing
              ? 'Smooth cinematic camera motion. The crowd sings along naturally with the vocals.'
              : 'Smooth cinematic camera motion. Pure non-vocal cutaway; no singing, no vocal lip movement.')
        const draft: SceneDraft = {
          track: action.track,
          title: action.title.slice(0, 160),
          start: fitted.start,
          end: fitted.end,
          imagePrompt,
          videoPrompt: videoPrompt.slice(0, 8000),
          engine: resolvePreviewVideoEngine({ track: action.track, singing, stageLights: action.stageLights }),
          ...(action.track === 'audience' ? { singing } : {}),
          ...(action.track === 'broll' && action.stageLights ? { stageLights: true } : {}),
          voice: nextSceneVoice(layout, action.track, action.voice, undefined, null),
          angle: nextSceneAngle(action.track, action, action.track === 'singer' || action.track === 'band' ? freshAngle(project.scenes, action.track, fitted.start) : undefined, showCameras(project.automation?.config)),
          layoutId: layout.id,
          cameraId,
          referenceIds,
          motion: sanitizeMotionSegments(
            retimeMotion(fitAiMotion(action.motion ?? [], action.start, action.end - action.start), action.end - action.start, fitted.end - fitted.start),
            motionPreserveProps(project, action.track, referenceIds),
          ),
          locked: false,
        }
        helpers.validateScene(draft)
        const created = helpers.makeScene(draft)
        created.exactReferences = referenceIds.length > 0
        project.scenes.push(created)
        changed = true
        focusSceneId = created.id
        seekSec = created.start
        if (action.requestGenerate !== false && imagePrompt) {
          regenIds.add(created.id)
        }
        applied.push({
          kind: action.kind,
          status: 'applied',
          sceneId: created.id,
          track: created.track,
          start: created.start,
          end: created.end,
          summary: `Criada "${created.title}" em ${trackLabel(created.track)} (${formatClock(created.start)}–${formatClock(created.end)})`,
        })
      } else if (action.kind === 'update_scene') {
        const target = resolveTargetScene(project, action.sceneId, selectedSceneId)
        if (!target) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Cena "${action.sceneId}" não encontrada.`, error: 'Cena inexistente.' })
          continue
        }
        if (isSceneBusy(target)) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" está gerando no Flow; aguarde terminar.`, error: 'Cena em geração.' })
          continue
        }
        const unlocking = target.locked && action.locked === false
        if (target.locked && !unlocking) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" está travada; destrave antes de editar.`, error: 'Cena travada.' })
          continue
        }
        const nextTrack = action.track ?? target.track
        const wantStart = action.start ?? target.start
        const wantEnd = action.end ?? target.end
        const fitted =
          nextTrack === target.track && wantStart === target.start && wantEnd === target.end
            ? { start: target.start, end: target.end }
            : fitNonOverlappingInterval(
                project.scenes,
                nextTrack,
                wantStart,
                wantEnd,
                project.duration,
                target.id,
                action.autoFitOverlap ?? true,
              )
        if (!fitted) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `Sem espaço livre para "${target.title}" em ${trackLabel(nextTrack)}.`, error: 'Conflito de intervalo.' })
          continue
        }
        const nextLayout = helpers.stage(target.layoutId)
        const nextCameraId =
          action.cameraId || action.cameraName
            ? resolveCameraId(nextLayout, nextTrack, action.cameraId, action.cameraName, target.cameraId)
            : target.cameraId
        const validRefIds = new Set(project.references.map((r) => r.id))
        const staleDeps = staleDependentReferenceIds(project)
        const currentPinned =
          target.exactReferences && target.referenceIds.length > 0
            ? new Set(replaceSupersededReferences(project.automation, target.referenceIds, validRefIds).filter((id) => validRefIds.has(id) && !staleDeps.has(id)))
            : undefined
        const nextRefIds =
          action.referenceIds || action.referenceRoles || nextTrack !== target.track || target.referenceIds.length === 0
            ? resolveReferenceIds(project, nextTrack, action.referenceIds, action.referenceRoles, target.referenceIds, nextCameraId, nextTrack === target.track ? currentPinned : undefined)
            : replaceSupersededReferences(project.automation, target.referenceIds, validRefIds).filter((id) => validRefIds.has(id) && !staleDeps.has(id))
        const wasSinging = crowdSinging(target)
        const singing = nextTrack === 'audience' && (action.singing ?? wasSinging)
        const nextImagePrompt =
          action.imagePrompt != null
            ? enforceVocalPromptSafety(nextTrack, action.imagePrompt, singing)
            : nextTrack !== target.track || singing !== wasSinging
              ? enforceVocalPromptSafety(nextTrack, target.imagePrompt, singing)
              : target.imagePrompt
        const voice = nextSceneVoice(nextLayout, nextTrack, action.voice, target.voice, action.imagePrompt ?? null)
        const nextVideoPrompt = (action.videoPrompt ?? target.videoPrompt).slice(0, 8000)
        const finalRefIds = voice !== target.voice && !action.referenceIds ? referencesForVoice(project, nextRefIds, voice) : nextRefIds
        const preserveProps = motionPreserveProps(project, nextTrack, finalRefIds)
        const baseRetimed = retimeMotion(target.motion, target.end - target.start, fitted.end - fitted.start)
        const imagePromptChanged = action.imagePrompt != null && nextImagePrompt.trim() !== target.imagePrompt.trim()
        const trackChanged = nextTrack !== target.track
        const refsChanged = JSON.stringify(finalRefIds) !== JSON.stringify(target.referenceIds)
        const videoCameraSynced =
          action.videoPrompt != null && nextVideoPrompt.trim() !== target.videoPrompt.trim() && baseRetimed.length === 1
            ? [{ ...baseRetimed[0], camera: (nextVideoPrompt.split(/(?<=[.!?])\s+/)[0] ?? nextVideoPrompt).replace(/[.!?]+$/, '').trim().slice(0, 200) }]
            : baseRetimed
        const syncedMotion = action.motion
          ? sanitizeMotionSegments(
              retimeMotion(fitAiMotion(action.motion, wantStart, wantEnd - wantStart), wantEnd - wantStart, fitted.end - fitted.start),
              preserveProps,
            )
          : imagePromptChanged || trackChanged
            ? videoCameraSynced.map((m) =>
                videoCameraSynced.length === 1 || trackChanged
                  ? { ...m, action: '' }
                  : { ...m, action: stripWardrobeAndIdentityDescriptions(m.action, { preserveProps }).slice(0, 1000) },
              )
            : refsChanged
              ? sanitizeMotionSegments(videoCameraSynced, preserveProps)
              : videoCameraSynced
        const nextDraft: SceneDraft = {
          ...toSceneDraft(target),
          track: nextTrack,
          title: (action.title ?? target.title).slice(0, 160),
          start: fitted.start,
          end: fitted.end,
          imagePrompt: nextImagePrompt,
          videoPrompt: nextVideoPrompt,
          engine: resolvePreviewVideoEngine({ track: nextTrack, singing, stageLights: action.stageLights ?? target.stageLights }),
          stageLights: nextTrack === 'broll' ? action.stageLights ?? target.stageLights : undefined,
          singing: nextTrack === 'audience' ? singing : undefined,
          voice,
          angle: nextSceneAngle(nextTrack, action, target.angle, showCameras(project.automation?.config)),
          cameraId: nextCameraId,
          referenceIds: finalRefIds,
          motion: syncedMotion,
          locked: action.locked ?? target.locked,
        }
        helpers.validateScene(nextDraft, target.id)
        const before = toSceneDraft(target)
        if (sameDraft(before, toSceneDraft({ ...target, ...nextDraft }))) {
          const wantsImage = action.requestGenerate === true && Boolean(target.imagePrompt.trim())
          if (wantsImage) regenIds.add(target.id)
          applied.push({
            kind: action.kind,
            status: wantsImage ? 'applied' : 'skipped',
            sceneId: target.id,
            summary: wantsImage ? `"${target.title}" vai ganhar uma nova imagem` : `"${target.title}" já estava assim; nada mudou.`,
          })
          continue
        }
        const visualChanged =
          nextDraft.track !== target.track ||
          nextDraft.imagePrompt !== target.imagePrompt ||
          Boolean(nextDraft.stageLights) !== beatStage(target) ||
          nextDraft.cameraId !== target.cameraId ||
          nextDraft.angle !== target.angle ||
          JSON.stringify(nextDraft.referenceIds) !== JSON.stringify(target.referenceIds)
        Object.assign(target, nextDraft)
        if (visualChanged) {
          target.inputRevision += 1
          target.exactReferences = nextRefIds.length > 0
          if (action.requestGenerate !== false && nextDraft.imagePrompt) {
            regenIds.add(target.id)
          }
        } else if (action.requestGenerate === true && nextDraft.imagePrompt) {
          regenIds.add(target.id)
        }
        changed = true
        focusSceneId = target.id
        seekSec = target.start
        applied.push({
          kind: action.kind,
          status: 'applied',
          sceneId: target.id,
          track: target.track,
          start: target.start,
          end: target.end,
          summary: `Atualizada "${target.title}" (${trackLabel(target.track)} · ${formatClock(target.start)}–${formatClock(target.end)})`,
        })
      } else if (action.kind === 'bulk_update_scenes') {
        const wantedIds = action.sceneIds?.length
          ? new Set(
              action.sceneIds
                .map((raw) => resolveTargetScene(project, raw, selectedSceneId)?.id)
                .filter((id): id is string => Boolean(id)),
            )
          : null
        const candidates = project.scenes.filter((s) => {
          if (wantedIds && !wantedIds.has(s.id)) return false
          if (action.filterTrack && s.track !== action.filterTrack) return false
          if (typeof action.fromSec === 'number' && s.end <= action.fromSec + 0.001) return false
          if (typeof action.toSec === 'number' && s.start >= action.toSec - 0.001) return false
          return true
        })
        const varied = new Map((['singer', 'band'] as const).flatMap((track) => {
          const list = candidates.filter((s) => (action.track ?? s.track) === track).sort((a, b) => a.start - b.start)
          // Começa por outro ponto quando a primeira cena já usa o primeiro ângulo: pedir de novo muda todas.
          const angles = spreadAngles(track, list.length, spreadAngles(track, 1)[0] === list[0]?.angle ? 1 : 0)
          return list.map((s, i): [string, ShotAngle] => [s.id, angles[i]])
        }))
        let updatedCount = 0
        for (const target of candidates) try {
          if (isSceneBusy(target)) continue
          if (target.locked && action.locked !== false) continue
          const nextTrack = action.track ?? target.track
          const fitted =
            nextTrack !== target.track
              ? fitNonOverlappingInterval(project.scenes, nextTrack, target.start, target.end, project.duration, target.id, true)
              : { start: target.start, end: target.end }
          if (!fitted) continue
          const nextLayout = helpers.stage(target.layoutId)
          const nextCameraId =
            action.cameraId || action.cameraName
              ? resolveCameraId(nextLayout, nextTrack, action.cameraId, action.cameraName, target.cameraId)
              : target.cameraId
          const validRefIds = new Set(project.references.map((r) => r.id))
          const staleDeps = staleDependentReferenceIds(project)
          const currentPinned =
            target.exactReferences && target.referenceIds.length > 0
              ? new Set(replaceSupersededReferences(project.automation, target.referenceIds, validRefIds).filter((id) => validRefIds.has(id) && !staleDeps.has(id)))
              : undefined
          const nextRefIds =
            action.referenceIds || action.referenceRoles || nextTrack !== target.track || target.referenceIds.length === 0
              ? resolveReferenceIds(project, nextTrack, action.referenceIds, action.referenceRoles, target.referenceIds, nextCameraId, nextTrack === target.track ? currentPinned : undefined)
              : replaceSupersededReferences(project.automation, target.referenceIds, validRefIds).filter((id) => validRefIds.has(id) && !staleDeps.has(id))
          const rawImgPrompt =
            action.imagePrompt != null
              ? action.imagePrompt
              : action.appendImagePrompt
                ? `${target.imagePrompt.trim()} ${action.appendImagePrompt.trim()}`.trim()
                : target.imagePrompt
          const singing = nextTrack === 'audience' && (action.singing ?? crowdSinging(target))
          const nextImagePrompt =
            rawImgPrompt === target.imagePrompt && nextTrack === target.track && singing === crowdSinging(target)
              ? target.imagePrompt
              : enforceVocalPromptSafety(nextTrack, rawImgPrompt, singing)
          const nextVideoPrompt = (
            action.videoPrompt != null
              ? action.videoPrompt
              : action.appendVideoPrompt
                ? `${target.videoPrompt.trim()} ${action.appendVideoPrompt.trim()}`.trim()
                : target.videoPrompt
          ).slice(0, 8000)
          const nextTitle = action.titlePrefix
            ? `${action.titlePrefix}${target.title}`.slice(0, 160)
            : target.title
          const voice = nextSceneVoice(nextLayout, nextTrack, action.voice, target.voice, action.imagePrompt ?? action.appendImagePrompt ?? null)
          const finalRefIds = voice !== target.voice && !action.referenceIds ? referencesForVoice(project, nextRefIds, voice) : nextRefIds
          const preserveProps = motionPreserveProps(project, nextTrack, finalRefIds)
          const bulkRetimed = retimeMotion(
            action.videoPrompt != null && nextVideoPrompt.trim() !== target.videoPrompt.trim() && target.motion.length === 1
              ? [{ ...target.motion[0], camera: (nextVideoPrompt.split(/(?<=[.!?])\s+/)[0] ?? nextVideoPrompt).replace(/[.!?]+$/, '').trim().slice(0, 200) }]
              : target.motion,
            target.end - target.start,
            fitted.end - fitted.start,
          )
          const bulkFullRewrite = action.imagePrompt != null && nextImagePrompt.trim() !== target.imagePrompt.trim()
          const bulkTrackChanged = nextTrack !== target.track
          const bulkRefsOrAppend =
            JSON.stringify(finalRefIds) !== JSON.stringify(target.referenceIds) ||
            (Boolean(action.appendImagePrompt) && nextImagePrompt.trim() !== target.imagePrompt.trim())
          const bulkMotion =
            bulkFullRewrite || bulkTrackChanged
              ? bulkRetimed.map((m) =>
                  bulkRetimed.length === 1 || bulkTrackChanged
                    ? { ...m, action: '' }
                    : { ...m, action: stripWardrobeAndIdentityDescriptions(m.action, { preserveProps }).slice(0, 1000) },
                )
              : bulkRefsOrAppend
                ? sanitizeMotionSegments(bulkRetimed, preserveProps)
                : bulkRetimed
          const nextDraft: SceneDraft = {
            ...toSceneDraft(target),
            track: nextTrack,
            title: nextTitle,
            start: fitted.start,
            end: fitted.end,
            imagePrompt: nextImagePrompt,
            videoPrompt: nextVideoPrompt,
            engine: resolvePreviewVideoEngine({ track: nextTrack, singing, stageLights: action.stageLights ?? target.stageLights }),
            stageLights: nextTrack === 'broll' ? action.stageLights ?? target.stageLights : undefined,
            singing: nextTrack === 'audience' ? singing : undefined,
            voice,
            angle: nextSceneAngle(nextTrack, { ...action, angle: action.angle === 'vary' ? varied.get(target.id) : action.angle }, target.angle, showCameras(project.automation?.config)),
            cameraId: nextCameraId,
            referenceIds: finalRefIds,
            motion: bulkMotion,
            locked: action.locked ?? target.locked,
          }
          helpers.validateScene(nextDraft, target.id)
          if (sameDraft(toSceneDraft(target), toSceneDraft({ ...target, ...nextDraft }))) {
            if (action.requestGenerate === true && target.imagePrompt.trim()) {
              regenIds.add(target.id)
              updatedCount += 1
            }
            continue
          }
          const visualChanged =
            nextDraft.track !== target.track ||
            nextDraft.imagePrompt !== target.imagePrompt ||
            Boolean(nextDraft.stageLights) !== beatStage(target) ||
            nextDraft.cameraId !== target.cameraId ||
            nextDraft.angle !== target.angle ||
            JSON.stringify(nextDraft.referenceIds) !== JSON.stringify(target.referenceIds)
          Object.assign(target, nextDraft)
          if (visualChanged) {
            target.inputRevision += 1
            target.exactReferences = nextRefIds.length > 0
            if (action.requestGenerate !== false && nextDraft.imagePrompt) regenIds.add(target.id)
          } else if (action.requestGenerate === true && nextDraft.imagePrompt) {
            regenIds.add(target.id)
          }
          updatedCount += 1
          changed = true
          focusSceneId = target.id
          seekSec = target.start
        } catch {
          /* uma cena incompatível não impede as outras; a contagem mostra só as que mudaram */
        }
        applied.push({
          kind: action.kind,
          status: updatedCount > 0 ? 'applied' : 'skipped',
          summary:
            updatedCount > 0
              ? `${updatedCount} cena(s) atualizada(s) em lote`
              : 'Nenhuma cena elegível encontrada para atualização em lote.',
        })
      } else if (action.kind === 'move_scene') {
        const target = resolveTargetScene(project, action.sceneId, selectedSceneId)
        if (!target) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Cena "${action.sceneId}" não encontrada.`, error: 'Cena inexistente.' })
          continue
        }
        if (target.locked || isSceneBusy(target)) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" está travada ou gerando.`, error: 'Bloqueada.' })
          continue
        }
        const dur = target.end - target.start
        let wantStart = target.start
        let wantEnd = target.end
        if (typeof action.shiftSec === 'number') {
          wantStart = target.start + action.shiftSec
          wantEnd = target.end + action.shiftSec
        } else {
          if (typeof action.start === 'number') wantStart = action.start
          wantEnd = typeof action.end === 'number' ? action.end : wantStart + dur
        }
        const nextTrack = action.track ?? target.track
        const fitted = fitNonOverlappingInterval(
          project.scenes,
          nextTrack,
          wantStart,
          wantEnd,
          project.duration,
          target.id,
          action.autoFitOverlap ?? true,
        )
        if (!fitted) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `Sem espaço livre para mover "${target.title}" em ${trackLabel(nextTrack)}.`, error: 'Conflito de intervalo.' })
          continue
        }
        const trackChanged = nextTrack !== target.track
        const nextDraft: SceneDraft = {
          ...toSceneDraft(target),
          track: nextTrack,
          engine: resolvePreviewVideoEngine({ track: nextTrack, singing: crowdSinging(target), stageLights: target.stageLights }),
          singing: nextTrack === 'audience' ? crowdSinging(target) : undefined,
          start: fitted.start,
          end: fitted.end,
          motion: retimeMotion(target.motion, target.end - target.start, fitted.end - fitted.start),
          ...(trackChanged
            ? {
                referenceIds: resolveReferenceIds(project, nextTrack, undefined, undefined, target.referenceIds),
                imagePrompt: enforceVocalPromptSafety(nextTrack, target.imagePrompt),
              }
            : {}),
        }
        helpers.validateScene(nextDraft, target.id)
        if (sameDraft(toSceneDraft(target), toSceneDraft({ ...target, ...nextDraft }))) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" já estava nesse ponto.` })
          continue
        }
        Object.assign(target, nextDraft)
        if (trackChanged) {
          target.inputRevision += 1
          target.exactReferences = target.referenceIds.length > 0
        }
        changed = true
        focusSceneId = target.id
        seekSec = target.start
        applied.push({
          kind: action.kind,
          status: 'applied',
          sceneId: target.id,
          track: target.track,
          start: target.start,
          end: target.end,
          summary: `Reposicionada "${target.title}" para ${formatClock(target.start)}–${formatClock(target.end)} (${trackLabel(target.track)})`,
        })
      } else if (action.kind === 'delete_scene') {
        const target = resolveTargetScene(project, action.sceneId, selectedSceneId)
        if (!target) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Cena "${action.sceneId}" não encontrada.`, error: 'Cena inexistente.' })
          continue
        }
        if (target.locked || isSceneBusy(target)) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" está travada ou gerando e não foi excluída.`, error: 'Bloqueada.' })
          continue
        }
        project.scenes = project.scenes.filter((s) => s.id !== target.id)
        regenIds.delete(target.id)
        changed = true
        seekSec = target.start
        applied.push({
          kind: action.kind,
          status: 'applied',
          track: target.track,
          start: target.start,
          end: target.end,
          summary: `Excluída "${target.title}" (${formatClock(target.start)}–${formatClock(target.end)})`,
        })
      } else if (action.kind === 'split_scene') {
        const target = resolveTargetScene(project, action.sceneId, selectedSceneId)
        if (!target) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Cena "${action.sceneId}" não encontrada.`, error: 'Cena inexistente.' })
          continue
        }
        if (target.locked || isSceneBusy(target)) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" está travada ou gerando.`, error: 'Bloqueada.' })
          continue
        }
        const splitAt = ROUND2(action.atSec)
        if (splitAt <= target.start + 0.25 || splitAt >= target.end - 0.25) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `Ponto de corte ${formatClock(splitAt)} fora do intervalo de "${target.title}".`, error: 'Fora do intervalo.' })
          continue
        }
        const origEnd = target.end
        const [firstMotion, secondMotion] = splitMotion(target.motion, splitAt - target.start)
        const firstDraft: SceneDraft = { ...toSceneDraft(target), end: splitAt, motion: firstMotion }
        helpers.validateScene(firstDraft, target.id)
        const secondDraft: SceneDraft = {
          ...firstDraft,
          title: (action.secondTitle ?? `${target.title} (parte 2)`).slice(0, 160),
          start: splitAt,
          end: origEnd,
          imagePrompt: action.secondImagePrompt
            ? enforceVocalPromptSafety(target.track, action.secondImagePrompt, crowdSinging(target))
            : target.imagePrompt,
          videoPrompt: action.secondVideoPrompt ?? target.videoPrompt,
          motion: secondMotion,
          locked: false,
        }
        helpers.validateScene(secondDraft, target.id)
        Object.assign(target, firstDraft)
        const second = helpers.makeScene(secondDraft)
        second.exactReferences = target.exactReferences
        project.scenes.push(second)
        changed = true
        focusSceneId = second.id
        seekSec = splitAt
        if (action.requestGenerateSecond !== false && secondDraft.imagePrompt) {
          regenIds.add(second.id)
        }
        applied.push({
          kind: action.kind,
          status: 'applied',
          sceneId: second.id,
          track: second.track,
          start: second.start,
          end: second.end,
          summary: `Dividida "${target.title}" em ${formatClock(splitAt)}`,
        })
      } else if (action.kind === 'bridge_lipsync_seams') {
        const singers = project.scenes
          .filter((s) => s.track === 'singer')
          .sort((a, b) => a.start - b.start)
        const seams: Array<{ seam: number; left: PreviewScene; right: PreviewScene }> = []
        for (let i = 0; i < singers.length - 1; i += 1) {
          const left = singers[i]!
          const right = singers[i + 1]!
          if (Math.abs(right.start - left.end) <= 0.35) {
            seams.push({ seam: ROUND2(left.end), left, right })
          }
        }
        const bridgeDur = action.bridgeDurationSec ?? 2.8
        const movedOrAdded: string[] = []

        if (action.repositionExistingMidClipOverlays !== false) {
          const overlays = project.scenes
            .filter((s) => s.track !== 'singer' && !s.locked && !isSceneBusy(s))
            .filter((ov) =>
              singers.some((sg) => ov.start >= sg.start - 0.05 && ov.end <= sg.end + 0.05),
            )
          for (const ov of overlays) {
            const ovMid = (ov.start + ov.end) / 2
            const nearest = seams
              .map((item) => ({ item, dist: Math.abs(item.seam - ovMid) }))
              .sort((a, b) => a.dist - b.dist)[0]
            if (!nearest || nearest.dist > 6) continue
            const half = Math.min((ov.end - ov.start) / 2, bridgeDur / 2)
            const targetStart = ROUND2(Math.max(0, nearest.item.seam - half))
            const targetEnd = ROUND2(Math.min(project.duration, nearest.item.seam + half))
            const fitted = fitNonOverlappingInterval(project.scenes, ov.track, targetStart, targetEnd, project.duration, ov.id, false)
            if (fitted && (fitted.start !== ov.start || fitted.end !== ov.end) && fitted.start < nearest.item.seam - 0.2 && fitted.end > nearest.item.seam + 0.2) {
              ov.motion = retimeMotion(ov.motion, ov.end - ov.start, fitted.end - fitted.start)
              ov.start = fitted.start
              ov.end = fitted.end
              changed = true
              movedOrAdded.push(ov.id)
              focusSceneId = ov.id
              seekSec = ov.start
            }
          }
        }

        const preferred = allowedCoverTracks(project, action.preferredTracks?.length ? action.preferredTracks : ['audience', 'band', 'broll'])
        let createdIdx = 0
        for (const item of seams) {
          const alreadyBridged = project.scenes.some(
            (s) => s.track !== 'singer' && s.start < item.seam - 0.15 && s.end > item.seam + 0.15,
          )
          if (alreadyBridged) continue
          const halfBefore = Math.min(bridgeDur / 2, Math.max(0.55, (item.left.end - item.left.start) * 0.35))
          const halfAfter = Math.min(bridgeDur / 2, Math.max(0.55, (item.right.end - item.right.start) * 0.35))
          const a = ROUND2(Math.max(0, item.seam - halfBefore))
          const b = ROUND2(Math.min(project.duration, item.seam + halfAfter))
          const track = preferred[createdIdx % preferred.length]!
          const fitted = fitNonOverlappingInterval(project.scenes, track, a, b, project.duration, undefined, false)
          if (!fitted) continue
          const cameraId = resolveCameraId(layout, track)
          const referenceIds = resolveReferenceIds(project, track)
          const title = track === 'audience' ? 'Plateia · transição' : track === 'band' ? 'Banda · transição' : 'Arredores · transição'
          const imagePrompt = enforceVocalPromptSafety(
            track,
            track === 'audience'
              ? `Photorealistic cinematic ${coverSetting(project)} audience cutaway facing the stage, emotionally engaged and applauding under warm stage spill lights.`
              : track === 'band'
                ? `Photorealistic cinematic ${coverSetting(project)} band performance close-up on musician and instrument in the same light, excluding the lead singer.`
                : EMPTY_COVER,
          )
          const draft: SceneDraft = {
            track,
            title,
            start: fitted.start,
            end: fitted.end,
            imagePrompt,
            videoPrompt: 'Smooth cinematic cutaway motion bridging the transition. Pure non-vocal cutaway; no singing, no vocal lip movement.',
            engine: resolvePreviewVideoEngine({ track }),
            layoutId: layout.id,
            cameraId,
            ...(track === 'band' ? { angle: freshAngle(project.scenes, track, fitted.start) } : {}),
            referenceIds,
            motion: [],
            locked: false,
          }
          helpers.validateScene(draft)
          const created = helpers.makeScene(draft)
          created.exactReferences = referenceIds.length > 0
          project.scenes.push(created)
          regenIds.add(created.id)
          movedOrAdded.push(created.id)
          createdIdx += 1
          changed = true
          focusSceneId = created.id
          seekSec = created.start
        }

        applied.push({
          kind: action.kind,
          status: movedOrAdded.length > 0 ? 'applied' : 'skipped',
          summary:
            movedOrAdded.length > 0
              ? `${movedOrAdded.length} cena(s) de cobertura posicionada(s) sobre as trocas de LipSync`
              : 'Todas as trocas de LipSync já possuem cobertura.',
        })
      } else if (action.kind === 'clear_non_vocal_singer') {
        const captions = project.captions ?? []
        if (captions.length === 0) {
          applied.push({
            kind: action.kind,
            status: 'skipped',
            summary: 'Sem legenda sincronizada carregada para conferir trechos sem canto.',
          })
          continue
        }
        const replacement = allowedCoverTracks(project, [action.replacementTrack ?? 'band'])[0]!
        let converted = 0
        for (const s of project.scenes) {
          if (s.track !== 'singer' || s.locked || isSceneBusy(s)) continue
          const hasLyrics = captionsInRange(captions, s.start, s.end).length > 0
          if (hasLyrics) continue
          const fitted = fitNonOverlappingInterval(project.scenes, replacement, s.start, s.end, project.duration, s.id, false)
          const targetTrack: PreviewTrack = fitted ? replacement : 'broll'
          const finalFit = fitNonOverlappingInterval(project.scenes, targetTrack, s.start, s.end, project.duration, s.id, false)
          if (!finalFit) continue
          s.track = targetTrack
          s.title = targetTrack === 'band' ? 'Banda · instrumental' : targetTrack === 'audience' ? 'Plateia · instrumental' : 'B-roll · instrumental'
          s.referenceIds = resolveReferenceIds(project, targetTrack)
          s.exactReferences = s.referenceIds.length > 0
          s.cameraId = resolveCameraId(helpers.stage(s.layoutId), targetTrack)
          s.imagePrompt = enforceVocalPromptSafety(
            targetTrack,
            targetTrack === 'band'
              ? `Photorealistic cinematic ${coverSetting(project)} band performance shot focused on musicians playing instruments, excluding the lead singer.`
              : targetTrack === 'audience'
                ? `Photorealistic cinematic ${coverSetting(project)} audience reacting emotionally to instrumental music, closed mouths and NO singing, facing the stage.`
                : EMPTY_COVER,
          )
          s.videoPrompt = 'Smooth cinematic motion during instrumental passage. Pure non-vocal cutaway; no singing, no vocal lip movement.'
          s.engine = resolvePreviewVideoEngine({ track: targetTrack })
          s.singing = targetTrack === 'audience' ? false : undefined
          s.inputRevision += 1
          regenIds.add(s.id)
          converted += 1
          changed = true
          focusSceneId = s.id
          seekSec = s.start
        }
        applied.push({
          kind: action.kind,
          status: converted > 0 ? 'applied' : 'skipped',
          summary:
            converted > 0
              ? `${converted} cena(s) de LipSync sem canto convertida(s) para ${trackLabel(replacement)}`
              : 'Nenhuma cena de LipSync sem canto encontrada.',
        })
      } else if (action.kind === 'mark_regenerate') {
        const matched: string[] = []
        for (const rawId of action.sceneIds) {
          const target = resolveTargetScene(project, rawId, selectedSceneId)
          if (target && !target.locked && !isSceneBusy(target) && target.imagePrompt.trim()) {
            regenIds.add(target.id)
            matched.push(target.title)
          }
        }
        applied.push({
          kind: action.kind,
          status: matched.length > 0 ? 'applied' : 'skipped',
          summary:
            matched.length > 0
              ? `Pronta(s) para gerar imagem no Flow: ${matched.join(', ')}`
              : 'Nenhuma cena elegível para regeneração encontrada.',
        })
      } else if (action.kind === 'add_stage_entity') {
        const validRefIds = new Set(project.references.map((r) => r.id))
        const refIds = (
          action.referenceIds?.filter((id) => validRefIds.has(id)) ??
          (action.referenceRoles
            ?.flatMap((r) => findReferences(project, r).map((ref) => ref.id)) ??
            (action.entityKind === 'musician'
              ? [findReferenceByRoleOrName(project, 'band')?.id].filter((id): id is string => Boolean(id))
              : []))
        ).slice(0, 20)
        const entityName = normalizeStageName(action.name, 'Integrante')
        const pos = {
          x: clamp(action.x ?? 2.2, -100, 100),
          y: clamp(action.y ?? 1.4, -100, 100),
          z: clamp(action.z ?? 0, 0, 30),
        }
        const height = clamp(action.height ?? (action.entityKind === 'prop' || action.entityKind === 'instrument' ? 1.1 : 1.72), 0.1, 10)
        let addedCameraName: string | null = null
        commitStageLayoutMutation(
          project,
          (draft) => {
            const entity: StageEntity = {
              id: randomUUID(),
              name: entityName,
              kind: action.entityKind,
              position: pos,
              rotation: clamp(action.rotation ?? 0, -360, 360),
              height,
              locked: false,
              referenceIds: [...new Set(refIds)],
            }
            draft.entities.push(entity)
            if (action.createDetailCamera && project.aiCameras && draft.cameras.length < 32) {
              const camName = normalizeStageName(
                action.detailCameraName ?? stageDetailCameraName(entityName),
                'Close',
              )
              const targetZ = clamp(pos.z + height * 0.72, 0.2, 29)
              const camPos = {
                x: clamp(pos.x * 0.85, -100, 100),
                y: clamp(pos.y - 2.3, -100, 100),
                z: clamp(targetZ + 0.12, 0.2, 29),
              }
              draft.cameras.push({
                id: randomUUID(),
                name: camName,
                position: camPos,
                target: { x: pos.x, y: pos.y, z: targetZ },
                fov: 38,
                locked: false,
                photoRefId: null,
              })
              addedCameraName = camName
            }
          },
          validateLayout,
          action.applyToUnlocked ?? false,
        )
        changed = true
        applied.push({
          kind: action.kind,
          status: 'applied',
          summary: addedCameraName
            ? `Adicionado "${entityName}" no StageSheet + câmera "${addedCameraName}"`
            : `Adicionado "${entityName}" no StageSheet`,
        })
      } else if (action.kind === 'update_stage_entity') {
        const existing = findStageEntity(layout, action.entityId, action.entityName)
        if (!existing) {
          applied.push({
            kind: action.kind,
            status: 'skipped',
            summary: `Integrante/item "${action.entityName ?? action.entityId ?? '?'}" não encontrado no StageSheet.`,
            error: 'Item inexistente.',
          })
          continue
        }
        if (existing.locked && action.locked !== false) {
          applied.push({
            kind: action.kind,
            status: 'skipped',
            summary: `"${existing.name}" está travado no StageSheet.`,
            error: 'Item travado.',
          })
          continue
        }
        const validRefIds = new Set(project.references.map((r) => r.id))
        let updatedName = existing.name
        commitStageLayoutMutation(
          project,
          (draft) => {
            const target = draft.entities.find((e) => e.id === existing.id)!
            if (action.name) target.name = normalizeStageName(action.name, target.name)
            if (action.entityKind) target.kind = action.entityKind
            if (typeof action.x === 'number') target.position.x = clamp(action.x, -100, 100)
            if (typeof action.y === 'number') target.position.y = clamp(action.y, -100, 100)
            if (typeof action.z === 'number') target.position.z = clamp(action.z, 0, 30)
            if (typeof action.rotation === 'number') target.rotation = clamp(action.rotation, -360, 360)
            if (typeof action.height === 'number') target.height = clamp(action.height, 0.1, 10)
            if (typeof action.locked === 'boolean') target.locked = action.locked
            if (action.referenceIds) target.referenceIds = action.referenceIds.filter((id) => validRefIds.has(id))
            updatedName = target.name
          },
          validateLayout,
          action.applyToUnlocked ?? false,
        )
        changed = true
        applied.push({
          kind: action.kind,
          status: 'applied',
          summary: `Atualizado "${updatedName}" no StageSheet`,
        })
      } else if (action.kind === 'delete_stage_entity') {
        const existing = findStageEntity(layout, action.entityId, action.entityName)
        if (!existing) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Item não encontrado no StageSheet.`, error: 'Item inexistente.' })
          continue
        }
        if (existing.locked) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `"${existing.name}" está travado no StageSheet.`, error: 'Item travado.' })
          continue
        }
        commitStageLayoutMutation(
          project,
          (draft) => {
            draft.entities = draft.entities.filter((e) => e.id !== existing.id)
          },
          validateLayout,
          action.applyToUnlocked ?? false,
        )
        changed = true
        applied.push({
          kind: action.kind,
          status: 'applied',
          summary: `Removido "${existing.name}" do StageSheet`,
        })
      } else if (action.kind === 'add_camera') {
        if (layout.cameras.length >= 32) {
          applied.push({ kind: action.kind, status: 'skipped', summary: 'Limite máximo de 32 câmeras atingido no StageSheet.', error: 'Limite atingido.' })
          continue
        }
        const camName = normalizeStageName(action.name, 'Câmera')
        const validPhoto = action.photoRefId && project.references.some((r) => r.id === action.photoRefId) ? action.photoRefId : null
        commitStageLayoutMutation(
          project,
          (draft) => {
            draft.cameras.push({
              id: randomUUID(),
              name: camName,
              position: { x: action.position.x, y: action.position.y, z: action.position.z ?? 1.55 },
              target: { x: action.target.x, y: action.target.y, z: action.target.z ?? 1.35 },
              fov: clamp(action.fov ?? 45, 15, 110),
              locked: false,
              photoRefId: validPhoto,
            })
          },
          validateLayout,
          action.applyToUnlocked ?? false,
        )
        changed = true
        applied.push({
          kind: action.kind,
          status: 'applied',
          summary: `Adicionada câmera "${camName}" no StageSheet`,
        })
      } else if (action.kind === 'update_camera') {
        const existing = findStageCamera(layout, action.cameraId, action.cameraName)
        if (!existing) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Câmera "${action.cameraName ?? action.cameraId ?? '?'}" não encontrada.`, error: 'Câmera inexistente.' })
          continue
        }
        // O cadeado é a garantia do usuário: só ele destrava.
        if (existing.locked) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Câmera "${existing.name}" está travada. Destrave em Palco e câmeras.`, error: 'Câmera travada.' })
          continue
        }
        let nextName = existing.name
        commitStageLayoutMutation(
          project,
          (draft) => {
            const target = draft.cameras.find((c) => c.id === existing.id)!
            if (action.name) target.name = normalizeStageName(action.name, target.name)
            if (action.position) target.position = { x: action.position.x, y: action.position.y, z: action.position.z ?? target.position.z }
            if (action.target) target.target = { x: action.target.x, y: action.target.y, z: action.target.z ?? target.target.z }
            if (typeof action.fov === 'number') target.fov = clamp(action.fov, 15, 110)
            if (action.photoRefId !== undefined) {
              target.photoRefId = action.photoRefId && project.references.some((r) => r.id === action.photoRefId) ? action.photoRefId : null
            }
            if (typeof action.locked === 'boolean') target.locked = action.locked
            nextName = target.name
          },
          validateLayout,
          action.applyToUnlocked ?? false,
        )
        changed = true
        applied.push({
          kind: action.kind,
          status: 'applied',
          summary: `Atualizada câmera "${nextName}" no StageSheet`,
        })
      } else if (action.kind === 'delete_camera') {
        if (layout.cameras.length <= 1) {
          applied.push({ kind: action.kind, status: 'skipped', summary: 'O StageSheet precisa manter pelo menos uma câmera.', error: 'Última câmera.' })
          continue
        }
        const existing = findStageCamera(layout, action.cameraId, action.cameraName)
        if (!existing || existing.locked) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Câmera não encontrada ou travada.`, error: 'Bloqueada.' })
          continue
        }
        commitStageLayoutMutation(
          project,
          (draft) => {
            draft.cameras = draft.cameras.filter((c) => c.id !== existing.id)
          },
          validateLayout,
          false,
        )
        changed = true
        applied.push({
          kind: action.kind,
          status: 'applied',
          summary: `Removida câmera "${existing.name}" do StageSheet`,
        })
      } else if (action.kind === 'update_stage_dimensions') {
        commitStageLayoutMutation(
          project,
          (draft) => {
            if (action.name) draft.name = normalizeStageName(action.name, draft.name)
            if (typeof action.width === 'number') draft.width = clamp(action.width, 3, 40)
            if (typeof action.depth === 'number') draft.depth = clamp(action.depth, 3, 40)
            if (action.backdropRefId !== undefined) {
              draft.backdropRefId = action.backdropRefId && project.references.some((r) => r.id === action.backdropRefId) ? action.backdropRefId : null
            }
          },
          validateLayout,
          action.applyToUnlocked ?? false,
        )
        changed = true
        applied.push({
          kind: action.kind,
          status: 'applied',
          summary: `StageSheet atualizado (${action.width ?? layout.width}m × ${action.depth ?? layout.depth}m)`,
        })
      } else if (action.kind === 'update_captions') {
        const currentCaps: PreviewCaption[] = [...(project.captions ?? [])]
        let nextCaps: PreviewCaption[] = currentCaps
        if (action.mode === 'replace') {
          nextCaps = (action.captions ?? [])
            .filter((c) => c.end > c.start && c.start < project.duration)
            .map((c) => ({ start: ROUND2(c.start), end: ROUND2(Math.min(project.duration, c.end)), text: c.text.trim() }))
            .sort((a, b) => a.start - b.start)
        } else if (action.mode === 'upsert') {
          const incoming = (action.captions ?? [])
            .filter((c) => c.end > c.start && c.start < project.duration)
            .map((c) => ({ start: ROUND2(c.start), end: ROUND2(Math.min(project.duration, c.end)), text: c.text.trim() }))
          const kept = currentCaps.filter(
            (existing) => !incoming.some((inc) => existing.start < inc.end - 0.05 && existing.end > inc.start + 0.05),
          )
          nextCaps = [...kept, ...incoming].sort((a, b) => a.start - b.start)
        } else if (action.mode === 'delete_range') {
          const from = action.fromSec ?? 0
          const to = action.toSec ?? project.duration
          nextCaps = currentCaps.filter((c) => c.end <= from + 0.05 || c.start >= to - 0.05)
        } else if (action.mode === 'shift' && typeof action.shiftSec === 'number') {
          const d = action.shiftSec
          nextCaps = currentCaps
            .map((c) => ({
              start: ROUND2(clamp(c.start + d, 0, Math.max(0, project.duration - 0.1))),
              end: ROUND2(clamp(c.end + d, 0.1, project.duration)),
              text: c.text,
            }))
            .filter((c) => c.end > c.start + 0.05)
        }
        project.captions = nextCaps
        changed = true
        applied.push({
          kind: action.kind,
          status: 'applied',
          summary: `Legenda sincronizada atualizada (${nextCaps.length} trecho(s))`,
        })
      } else if (action.kind === 'update_reference_prompt') {
        const job = project.automation?.references.find((j) => j.key === action.key)
        if (!job) {
          applied.push({
            kind: action.kind,
            status: 'skipped',
            summary: `Referência "${action.key}" não encontrada na produção automática.`,
            error: 'Referência inexistente.',
          })
          continue
        }
        if (action.prompt?.trim()) {
          job.prompt = action.prompt.trim().slice(0, 8000)
          job.customOverride = true
        } else if (action.adjustment?.trim()) {
          job.prompt = applyReferenceRevisionNote(job.prompt, job.key, action.adjustment)
          job.customOverride = true
        } else {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Nenhum texto informado para "${job.title}".`, error: 'Prompt vazio.' })
          continue
        }
        detailsChanged = true
        if (action.requestRegenerate !== false) regenRefKeys.add(job.key)
        applied.push({
          kind: action.kind,
          status: 'applied',
          summary: `Prompt da referência "${job.title}" atualizado${action.requestRegenerate !== false ? ' (pronta para regenerar)' : ''}`,
        })
      } else if (action.kind === 'update_automation_config') {
        if (!project.automation) {
          applied.push({ kind: action.kind, status: 'skipped', summary: 'Este Preview não possui bloco de produção automática configurado.', error: 'Sem automação.' })
          continue
        }
        if (action.brief !== undefined) project.automation.config.brief = action.brief
        if (action.presentation !== undefined) project.automation.config.presentation = action.presentation
        if (action.formation !== undefined) project.automation.config.formation = action.formation
        if (action.withBand !== undefined) project.automation.config.withBand = action.withBand
        if (action.audience !== undefined) project.automation.config.audience = action.audience
        project.automation.config = fitPresentation(project.automation.config)
        detailsChanged = true
        applied.push({
          kind: action.kind,
          status: 'applied',
          summary: 'Configuração de direção automática atualizada',
        })
      } else if (action.kind === 'update_project_settings') {
        const parts: string[] = []
        if (action.name?.trim()) {
          project.name = action.name.trim().slice(0, 180)
          parts.push(`nome="${project.name}"`)
        }
        if (action.mode) {
          project.mode = action.mode
          parts.push(`modo=${action.mode}`)
        }
        if (action.imageModel !== undefined) {
          project.imageModel = action.imageModel
          parts.push(`modelo Flow=${action.imageModel ?? 'padrão'}`)
        }
        if (parts.length > 0) {
          detailsChanged = true
          applied.push({
            kind: action.kind,
            status: 'applied',
            summary: `Configurações do projeto atualizadas (${parts.join(', ')})`,
          })
        } else {
          applied.push({ kind: action.kind, status: 'skipped', summary: 'Nenhuma configuração alterada.' })
        }
      }
    } catch (err) {
      applied.push({
        kind: action.kind,
        status: 'skipped',
        summary: `Ação "${action.kind}" não aplicada.`,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return {
    changed: changed || detailsChanged,
    montageChanged: changed,
    applied,
    recommendedGenerateSceneIds: [...regenIds],
    recommendedRegenerateRefKeys: [...regenRefKeys],
    focusSceneId,
    seekSec,
  }
}

const ASYNC_OR_EXTERNAL_KINDS = new Set<PreviewAiAction['kind']>([
  'analyze_music',
  'update_song_lyrics',
  'select_scene_image',
  'approve_displayed_frames',
  'repair_short_gaps',
  'approve_montage',
  'update_reference_prompt',
  'select_reference_version',
  'set_comfy_settings',
  'prepare_video_production',
  'control_video_production',
])

/** Na tela, estas ações pedem um clique de confirmação. Uma mensagem de voz não substitui esse clique. */
const CLICK_ONLY_KINDS = new Set<PreviewAiAction['kind']>(['approve_displayed_frames', 'approve_montage'])

function needsClickInsteadOfVoice(action: PreviewAiAction): boolean {
  return CLICK_ONLY_KINDS.has(action.kind) || (action.kind === 'control_video_production' && action.action === 'cancel')
}

function isAsyncOrExternalAction(action: PreviewAiAction): boolean {
  if (ASYNC_OR_EXTERNAL_KINDS.has(action.kind)) return true
  if (action.kind === 'update_project_settings' && action.imageModel !== undefined && !action.name && !action.mode) {
    return true
  }
  return false
}

export async function sendPreviewChat(
  input: PreviewAiSendInput,
  deps: PreviewChatRuntimeDeps = {},
): Promise<PreviewAiSendResult> {
  const currentProject = syncPreview(input.previewId)
  // Pedido de uma cena ou referência vale sobre a montagem de agora: outros pedidos podem ter respondido antes deste sair.
  if (input.selectedSceneId && !currentProject.scenes.some((s) => s.id === input.selectedSceneId)) {
    throw new Error('A cena deste pedido não existe mais.')
  }
  if (input.selectedReferenceKey && !currentProject.automation?.references.some((r) => r.key === input.selectedReferenceKey)) {
    throw new Error('A referência deste pedido não existe mais.')
  }
  if (!input.selectedSceneId && !input.selectedReferenceKey && currentProject.revision !== input.revision) {
    throw new Error('A montagem mudou antes do envio. Tente novamente.')
  }
  const providers = listPreviewAiProviders(deps)
  const requestedProvider = input.provider ?? currentProject.aiProvider ?? undefined
  const configuredDefault = !requestedProvider ? readDefaultAtlasAiProvider() : null
  const chosenProvider: PreviewAiProvider | undefined = requestedProvider
    ? providers.find((p) => p.id === requestedProvider && p.ready)?.id
    : (configuredDefault ? providers.find((p) => p.id === configuredDefault && p.ready)?.id : undefined) ??
      providers.find((p) => p.id === 'antigravity' && p.ready)?.id ??
      providers.find((p) => p.ready)?.id
  if (!chosenProvider) {
    if (requestedProvider) {
      const status = providers.find((p) => p.id === requestedProvider)
      throw new Error(`${status?.label ?? requestedProvider} não está conectado. Conecte em Configurações ou escolha outra IA.`)
    }
    throw new Error(
      'Nenhum provedor de IA (Codex, Claude ou Antigravity) está conectado. Conecte em Configurações para usar o Chat do Atlas Preview.',
    )
  }

  const history = readMessages(input.previewId)
  const voiceAudio = sanitizeVoiceAudioMeta(input.voiceAudio, isVoiceNotePath)
  const targetScene = input.selectedSceneId
    ? currentProject.scenes.find((s) => s.id === input.selectedSceneId)
    : undefined
  const targetReference = input.selectedReferenceKey
    ? currentProject.automation?.references.find((r) => r.key === input.selectedReferenceKey)
    : undefined
  const userMessage: PreviewAiChatMessage = {
    id: randomUUID(),
    role: 'user',
    text: input.text.trim(),
    createdAt: new Date().toISOString(),
    ...(voiceAudio ? { voiceAudio } : {}),
    ...(targetScene
      ? {
          scene: {
            id: targetScene.id,
            title: targetScene.title,
            track: targetScene.track,
            start: targetScene.start,
            end: targetScene.end,
          },
        }
      : {}),
    ...(targetReference
      ? {
          reference: {
            key: targetReference.key,
            title: targetReference.title,
          },
        }
      : {}),
  }

  const context = await collectFullPreviewSystemContext({
    project: currentProject,
    previewDir: getPreviewProjectDir(input.previewId),
    selectedSceneId: input.selectedSceneId ?? null,
    selectedReferenceKey: input.selectedReferenceKey ?? null,
  })

  const memories = await previewNeuralMemories(currentProject)

  const prompt = buildFullPreviewDirectorPrompt({
    project: currentProject,
    context,
    memories: memories.block,
    usedElsewhere: shotsFromOtherPreviews(input.previewId, 50),
    openings: openingsFromOtherPreviews(input.previewId),
    crowdTakes: currentProject.automation?.config.audience === false ? [] : voiceTakes(usableVoiceTurns(readPreviewVoices(getPreviewProjectDir(input.previewId), input.previewId))).filter((t) => t.voice === 'crowd'),
    history,
    userText: userMessage.text,
    playheadSec: input.playheadSec ?? null,
    selectedSceneId: input.selectedSceneId ?? null,
    selectedReferenceKey: input.selectedReferenceKey ?? null,
    surface: input.surface ?? (input.selectedReferenceKey ? 'visual' : 'scenes'),
  })

  const first = parsePreviewAiReply(await runPreviewAiProvider(chosenProvider, prompt, context, deps))
  const parsed = input.selectedSceneId
    ? await insistOnScene(input.previewId, input.selectedSceneId, userMessage.text, first, (note) =>
        runPreviewAiProvider(chosenProvider, `${prompt}\n\n${note}`, context, deps))
    : first
  return inApplyOrder(input.previewId, () => applyPreviewReply(input, deps, { parsed, userMessage, chosenProvider, voiceAudio, memoryCount: memories.count }))
}

type ParsedReply = ReturnType<typeof parsePreviewAiReply>

/** Mexem no cenário ou nas referências: sozinhas, não mudam a imagem da cena pedida. */
const AROUND_SCENE_KINDS = new Set<PreviewAiAction['kind']>([
  'update_reference_prompt',
  'add_stage_entity',
  'update_stage_entity',
  'delete_stage_entity',
  'update_stage_dimensions',
])

/** A ação muda a cena pedida, ou a pessoa pediu outra coisa e foi atendida. */
function answersScene(project: PreviewProject, scene: PreviewScene, action: PreviewAiAction): boolean {
  if (AROUND_SCENE_KINDS.has(action.kind)) return false
  if (action.kind !== 'update_scene') return true
  const target = resolveTargetScene(project, action.sceneId, scene.id)
  if (!target) return false
  if (target.id !== scene.id || action.requestGenerate === true) return true
  const current = target as unknown as Record<string, unknown>
  const same = (a: unknown, b: unknown) => (typeof a === 'string' && typeof b === 'string' ? a.trim() === b.trim() : JSON.stringify(a) === JSON.stringify(b))
  return Object.entries(action).some(
    ([key, value]) => !['kind', 'sceneId', 'autoFitOverlap', 'requestGenerate'].includes(key) && value !== undefined && !same(value, current[key]),
  )
}

/** "Gere de novo essa cena": pedido completo, que não depende de a IA escrever nada. */
const REDO_ONLY = /^(?:por favor |pode )?(?:ger[ae]r?|refa[zç]a?|refazer|cri[ae]r?|fa[zç]a?|fazer|tent[ae]r?)(?: (?:de novo|novamente|outra vez|outra|mais uma|ess[ae]|est[ae]|a|cena|imagem|foto|vez|por favor))*$/
const isRedoOnly = (text: string) => {
  const plain = text.toLowerCase().replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim()
  return REDO_ONLY.test(plain) && /^(?:por favor |pode )?refa|de novo|novamente|outra|mais uma/.test(plain)
}
const isQuestion = (text: string) =>
  /^(?:por ?qu[eê]|pq|qual|quais|quem|quando|onde|quantos?|quantas?)(?![\p{L}])/iu.test(text) ||
  (/\?\s*$/.test(text) && !/^(?:voc[eê] )?(?:pode|consegue|d[aá] (?:pra|para)|tem como|bora|vamos)(?![\p{L}])/iu.test(text))

/**
 * Quem pede uma mudança na cena quer a cena mudada. Se a IA só explicou, só mexeu nas referências ou montou a
 * mudança errada, o Atlas cobra dela uma vez, em vez de pedir que a pessoa escreva de outro jeito.
 */
async function insistOnScene(
  previewId: string,
  sceneId: string,
  text: string,
  first: ParsedReply,
  askAgain: (note: string) => Promise<string | Record<string, unknown>>,
): Promise<ParsedReply> {
  const project = syncPreview(previewId)
  const scene = project.scenes.find((s) => s.id === sceneId)
  const done = (reply: ParsedReply) => !scene || reply.actions.some((action) => answersScene(project, scene, action))
  if (!scene || done(first) || isQuestion(text)) return first
  // Aqui nada mudaria mesmo com a resposta certa; o motivo do bloqueio aparece para a pessoa.
  const blocked = scene.locked || isSceneBusy(scene) || automationBlocksAiEdits(project.automation) || videosBusy(previewId)
  const around = first.actions.filter((action) => AROUND_SCENE_KINDS.has(action.kind))
  if (isRedoOnly(text)) {
    return { reply: 'Vou criar outra imagem desta cena com o mesmo texto.', actions: [...around, { kind: 'mark_regenerate', sceneIds: [sceneId] }], rejected: [] }
  }
  if (blocked) return first
  try {
    const second = parsePreviewAiReply(await askAgain([
      'A CENA EM FOCO NÃO MUDOU com a sua primeira resposta, e o usuário pediu uma mudança nela.',
      `Pedido: ${text}`,
      `Sua primeira resposta foi: ${first.reply.slice(0, 1500)}`,
      ...(around.length ? ['As mudanças que você pediu no cenário e nas referências já foram guardadas: não as repita.'] : []),
      ...(first.rejected.length ? [`Ações recusadas por dados inválidos: ${first.rejected.map((r) => `${r.kind} (campo ${r.field})`).join(', ')}.`] : []),
      `Agora faça a mudança: devolva \`update_scene\` com "sceneId":"${sceneId}", o \`imagePrompt\` completo em inglês já corrigido e "requestGenerate":true.`,
      'Se o defeito vem de uma referência anexada, descreva no `imagePrompt` como deve ficar e troque as referências desta cena por `referenceRoles` sem ela.',
      'Não peça para o usuário escrever de outro jeito nem explique o problema de novo. Só devolva "actions": [] se o texto dele for mesmo uma pergunta, sem nenhuma mudança pedida.',
      'Responda somente com o JSON {"reply":"...","actions":[...]}.',
    ].join('\n')))
    return done(second) ? { reply: second.reply, actions: [...around, ...second.actions], rejected: second.rejected } : first
  } catch {
    // A primeira resposta já existe e vale: a segunda chamada é só uma nova chance.
    return first
  }
}

function videosBusy(previewId: string): boolean {
  try {
    assertVideosIdle(previewId)
    return false
  } catch {
    return true
  }
}

/** Várias respostas podem chegar juntas: cada uma altera a montagem e grava a conversa só depois da anterior. */
const applyTails = new Map<string, Promise<unknown>>()
function inApplyOrder<T>(previewId: string, apply: () => Promise<T>): Promise<T> {
  const turn = (applyTails.get(previewId) ?? Promise.resolve()).then(apply, apply)
  applyTails.set(previewId, turn)
  void turn.catch(() => undefined).then(() => { if (applyTails.get(previewId) === turn) applyTails.delete(previewId) })
  return turn
}

/**
 * Pedir a mudança numa cena já é o pedido da imagem: ela é enviada sem outro clique (imagens não têm custo).
 * Devolve null quando não há o que enviar daqui, porque a criação automática ainda vai fazer esta cena com o texto novo.
 */
async function generateAskedScene(previewId: string, sceneId: string): Promise<{ project: PreviewProject; action: PreviewAiAppliedAction } | null> {
  await waitForPreviewIdle(previewId)
  const current = syncPreview(previewId)
  const scene = current.scenes.find((s) => s.id === sceneId)
  if (!scene) return null
  if (!scene.images.length && automationRunning(current.automation) && current.automation?.sceneReferences[sceneId]) return null
  const base = { kind: 'mark_regenerate' as const, sceneId, start: scene.start }
  try {
    assertVideosIdle(previewId)
    const project = await generatePreviewImages(previewId, current.revision, [sceneId], true, true)
    return { project, action: { ...base, status: 'applied', summary: `Criando a nova imagem de "${scene.title}"` } }
  } catch (err) {
    return {
      project: syncPreview(previewId),
      action: { ...base, status: 'skipped', summary: 'O texto novo está salvo, mas a imagem não começou.', error: err instanceof Error ? err.message : String(err) },
    }
  }
}

/**
 * No Visual, pedir a troca de uma referência já dispara a geração dela no Flow (imagens não têm custo).
 * Se algum bloqueio impedir o envio imediato, o novo texto continua salvo e o botão de regenerar aparece no chat.
 */
async function regenerateAskedReference(
  previewId: string,
  key: string,
  includeDependents: boolean,
): Promise<{ project: PreviewProject; action: PreviewAiAppliedAction } | null> {
  await waitForPreviewIdle(previewId)
  const current = syncPreview(previewId)
  const job = current.automation?.references.find((j) => j.key === key)
  if (!job) return null
  try {
    assertVideosIdle(previewId)
    const project = await regenerateAutomaticReference(previewId, current.revision, {
      key,
      includeDependents,
      confirmedPaidRun: true,
      uploadConsent: true,
    })
    return {
      project,
      action: {
        kind: 'update_reference_prompt',
        status: 'applied',
        summary: `Criando a nova imagem de "${job.title}" no Flow`,
      },
    }
  } catch (err) {
    return {
      project: syncPreview(previewId),
      action: {
        kind: 'update_reference_prompt',
        status: 'skipped',
        summary: `O novo texto de "${job.title}" está salvo, mas a imagem não começou.`,
        error: err instanceof Error ? err.message : String(err),
      },
    }
  }
}

async function applyPreviewReply(
  input: PreviewAiSendInput,
  deps: PreviewChatRuntimeDeps,
  { parsed, userMessage, chosenProvider, voiceAudio, memoryCount }: {
    parsed: ParsedReply
    userMessage: PreviewAiChatMessage
    chosenProvider: PreviewAiProvider
    voiceAudio: PreviewAiChatMessage['voiceAudio'] | null
    memoryCount: number
  },
): Promise<PreviewAiSendResult> {
  let updatedProject = syncPreview(input.previewId)
  const appliedActions: PreviewAiAppliedAction[] = parsed.rejected.map(({ kind, field }) => ({
    kind,
    status: 'skipped',
    summary: 'A IA montou um dos pedidos com dados inválidos; ele não foi aplicado.',
    error: `campo ${field}`,
  }))
  const regenSceneIds = new Set<string>()
  const regenRefKeys = new Set<string>()
  const regenRefIncludeDeps = new Map<string, boolean>()
  let focusSceneId: string | null = null
  let seekSec: number | null = null
  let videoProductionUpdated = false
  let comfyConfigUpdated = false
  let blockedByVoice = false

  // Executa ações em ordem exata, agrupando mutações síncronas consecutivas do plan.json numa única transação atômica.
  let idx = 0
  while (idx < parsed.actions.length) {
    if (!isAsyncOrExternalAction(parsed.actions[idx]!)) {
      const batch: PreviewAiAction[] = []
      while (idx < parsed.actions.length && !isAsyncOrExternalAction(parsed.actions[idx]!)) {
        batch.push(parsed.actions[idx]!)
        idx += 1
      }
      let mutated
      try {
        await waitForPreviewIdle(input.previewId)
        mutated = applyPreviewBatchMutation(
          input.previewId,
          syncPreview(input.previewId).revision,
          (working, helpers) => {
            const res = executePreviewAiActions({
              project: working,
              actions: batch,
              selectedSceneId: input.selectedSceneId ?? null,
              helpers,
            })
            return { changed: res.changed, montageChanged: res.montageChanged, result: res }
          },
        )
      } catch (err) {
        // A resposta da IA não pode se perder porque a montagem está bloqueada agora.
        appliedActions.push({
          kind: batch[0]!.kind,
          status: 'skipped',
          summary: batch.length === 1 ? 'A alteração não foi aplicada.' : `${batch.length} alterações não foram aplicadas.`,
          error: err instanceof Error ? err.message : String(err),
        })
        continue
      }
      updatedProject = mutated.project
      appliedActions.push(...mutated.result.applied)
      for (const id of mutated.result.recommendedGenerateSceneIds) regenSceneIds.add(id)
      for (const key of mutated.result.recommendedRegenerateRefKeys) regenRefKeys.add(key)
      if (mutated.result.focusSceneId) focusSceneId = mutated.result.focusSceneId
      if (mutated.result.seekSec != null) seekSec = mutated.result.seekSec
      continue
    }

    const action = parsed.actions[idx]!
    idx += 1
    if (voiceAudio && needsClickInsteadOfVoice(action)) {
      blockedByVoice = true
      appliedActions.push({
        kind: action.kind,
        status: 'skipped',
        summary: 'Aguardando o seu clique na tela.',
        error: 'Aprovações e cancelamentos não são feitos por voz.',
      })
      continue
    }
    try {
      updatedProject = syncPreview(input.previewId)
      if (action.kind === 'update_project_settings' && action.imageModel !== undefined) {
        updatedProject = await patchPreview(input.previewId, updatedProject.revision, {
          kind: 'imageModel',
          imageModel: action.imageModel,
        })
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          summary: `Modelo de imagem Flow atualizado para ${action.imageModel ?? 'Padrão do Flow'}`,
        })
      } else if (action.kind === 'select_scene_image') {
        const target = resolveTargetScene(updatedProject, action.sceneId, input.selectedSceneId ?? null)
        if (!target) {
          appliedActions.push({ kind: action.kind, status: 'skipped', summary: `Cena "${action.sceneId}" não encontrada.`, error: 'Cena inexistente.' })
          continue
        }
        const candidates = target.images.filter((img) => img.inputRevision === target.inputRevision)
        let chosen = action.imageId ? target.images.find((i) => i.id === action.imageId) : undefined
        if (!chosen && typeof action.version === 'number') {
          chosen = candidates[action.version - 1]
        } else if (!chosen && action.version === 'previous') {
          chosen = candidates.length >= 2 ? candidates[candidates.length - 2] : candidates[0]
        } else if (!chosen) {
          chosen = candidates.at(-1)
        }
        if (!chosen) {
          appliedActions.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `Sem frame candidato disponível em "${target.title}".`, error: 'Sem candidatos.' })
          continue
        }
        updatedProject = await patchPreview(input.previewId, updatedProject.revision, {
          kind: 'selectImage',
          sceneId: target.id,
          imageId: chosen.id,
        })
        focusSceneId = target.id
        seekSec = target.start
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          sceneId: target.id,
          summary: `Frame aprovado selecionado em "${target.title}"`,
        })
      } else if (action.kind === 'approve_displayed_frames') {
        updatedProject = await patchPreview(input.previewId, updatedProject.revision, { kind: 'approveDisplayed' })
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          summary: 'Todos os frames exibidos na revisão atual foram aprovados',
        })
      } else if (action.kind === 'repair_short_gaps') {
        updatedProject = await patchPreview(input.previewId, updatedProject.revision, { kind: 'repairShortGaps' })
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          summary: 'Lacunas curtas (até 0,25 s) reparadas na timeline',
        })
      } else if (action.kind === 'approve_montage') {
        updatedProject = await patchPreview(input.previewId, updatedProject.revision, { kind: 'approve' })
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          summary: `Montagem aprovada na revisão ${updatedProject.revision}`,
        })
      } else if (action.kind === 'update_song_lyrics') {
        const updatedSource = projectRepository.update(updatedProject.sourceProjectId, { songLyrics: action.lyrics })
        if (!updatedSource) {
          appliedActions.push({ kind: action.kind, status: 'skipped', summary: 'Projeto musical vinculado não encontrado.', error: 'Projeto ausente.' })
        } else {
          appliedActions.push({
            kind: action.kind,
            status: 'applied',
            summary: `Letra oficial da música atualizada (${action.lyrics.trim().length} caracteres)`,
          })
        }
      } else if (action.kind === 'analyze_music') {
        const plan = await analyzeFlowMusic({
          projectId: updatedProject.sourceProjectId,
          trackId: updatedProject.trackId,
          language: action.language ?? 'auto',
          maxCutSec: 8,
        })
        const cleaned = filterHallucinatedPreviewCaptions(plan.captions ?? [], updatedProject.duration)
        if (cleaned.length > 0) {
          const mutated = applyPreviewBatchMutation(input.previewId, updatedProject.revision, (working) => {
            working.captions = cleaned
            return { changed: true, result: null }
          })
          updatedProject = mutated.project
        }
        await analyzePreviewAudioForAi({
          previewDir: getPreviewProjectDir(input.previewId),
          masterPath: updatedProject.masterPath,
          durationSec: updatedProject.duration,
          captions: updatedProject.captions ?? [],
        }).catch(() => undefined)
        if (action.seedEmptyTimeline && updatedProject.scenes.length === 0) {
          updatedProject = await seedMusicCuts(input.previewId, updatedProject.revision, false)
        }
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          summary: `Música analisada (${plan.bpm ? `${Math.round(plan.bpm)} BPM · ` : ''}${cleaned.length} trechos de legenda · ${plan.cuts.length} cortes)`,
        })
      } else if (action.kind === 'update_reference_prompt') {
        await waitForPreviewIdle(input.previewId)
        updatedProject = syncPreview(input.previewId)
        const updated = updateAutomaticReferencePrompt(input.previewId, updatedProject.revision, {
          key: action.key,
          ...(action.prompt !== undefined ? { prompt: action.prompt } : {}),
          ...(action.adjustment !== undefined ? { adjustment: action.adjustment } : {}),
        })
        updatedProject = updated.project
        if (action.requestRegenerate !== false) {
          regenRefKeys.add(action.key)
          regenRefIncludeDeps.set(action.key, action.includeDependents ?? true)
        }
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          summary: `Prompt da referência "${updated.title}" atualizado${action.requestRegenerate !== false ? ' (pronta para regenerar)' : ''}`,
        })
      } else if (action.kind === 'select_reference_version') {
        const job = updatedProject.automation?.references.find((j) => j.key === action.key)
        const historyIds = job?.historyReferenceIds ?? []
        const targetRefId =
          action.referenceId ??
          (typeof action.versionNumber === 'number' ? historyIds[action.versionNumber - 1] : undefined)
        if (!job || !targetRefId) {
          appliedActions.push({ kind: action.kind, status: 'skipped', summary: `Versão de referência "${action.key}" indisponível.`, error: 'Versão inexistente.' })
          continue
        }
        updatedProject = selectAutomaticReferenceVersion(input.previewId, updatedProject.revision, action.key, targetRefId)
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          summary: `Referência "${job.title}" restaurada para a versão escolhida`,
        })
      } else if (action.kind === 'set_comfy_settings') {
        const saved = saveComfyConfig({
          ...(action.workflowPreset !== undefined ? { workflowPreset: action.workflowPreset } : {}),
          ...(action.lipsyncRunpodAutomatic !== undefined ? { lipsyncRunpodAutomatic: action.lipsyncRunpodAutomatic } : {}),
          ...(action.baseUrl !== undefined ? { baseUrl: action.baseUrl } : {}),
          ...(action.runpodAutoStopManualPod !== undefined ? { runpodAutoStopManualPod: action.runpodAutoStopManualPod } : {}),
          ...(action.trimToAudio !== undefined ? { trimToAudio: action.trimToAudio } : {}),
          ...(action.cropTo1080p !== undefined ? { cropTo1080p: action.cropTo1080p } : {}),
        })
        comfyConfigUpdated = true
        const modeDesc = saved.lipsyncRunpodAutomatic ? 'GPU automática' : 'URL manual'
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          summary: `ComfyUI/RunPod atualizado (${saved.workflowPreset} · ${modeDesc})`,
        })
      } else if (action.kind === 'prepare_video_production') {
        const prepared = await preparePreviewVideos(input.previewId, updatedProject.revision)
        videoProductionUpdated = true
        const total = prepared.scenes.filter((s) => s.status !== 'skipped').length
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          summary: `Plano de produção de vídeos preparado (revisão ${prepared.revision} · ${total} cena(s))`,
        })
      } else if (action.kind === 'control_video_production') {
        const existingVid = await getPreviewVideos(input.previewId)
        const targetRev = existingVid?.revision ?? updatedProject.revision
        const res = await controlPreviewVideos(input.previewId, targetRev, action.action, false)
        videoProductionUpdated = true
        const label =
          action.action === 'pause'
            ? 'Produção de vídeos pausada'
            : action.action === 'cancel'
              ? 'Lote de vídeos encerrado'
              : `${res.delivered ? 'Montagem de vídeos entregue' : `${res.editorSceneIds?.length ?? 0} cena(s) pronta(s) enviada(s)`} ao Editor${res.editorProjectId ? ` (${res.editorProjectId})` : ''}`
        appliedActions.push({
          kind: action.kind,
          status: 'applied',
          summary: label,
        })
      }
    } catch (err) {
      appliedActions.push({
        kind: action.kind,
        status: 'skipped',
        summary: `Ação "${action.kind}" não aplicada.`,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const askedSceneId = input.selectedSceneId
  if (askedSceneId && regenSceneIds.has(askedSceneId)) {
    const sent = await generateAskedScene(input.previewId, askedSceneId)
    if (sent) {
      updatedProject = sent.project
      appliedActions.push(sent.action)
    }
    // Se o envio falhou, o botão de gerar continua disponível para tentar de novo.
    if (sent?.action.status !== 'skipped') regenSceneIds.delete(askedSceneId)
  }

  const autoRefKey =
    input.selectedReferenceKey && regenRefKeys.has(input.selectedReferenceKey)
      ? input.selectedReferenceKey
      : input.surface === 'visual' && regenRefKeys.size === 1
        ? [...regenRefKeys][0]!
        : null
  if (autoRefKey) {
    const sent = await regenerateAskedReference(
      input.previewId,
      autoRefKey,
      regenRefIncludeDeps.get(autoRefKey) ?? true,
    )
    if (sent) {
      updatedProject = sent.project
      appliedActions.push(sent.action)
    }
    if (sent?.action.status !== 'skipped') regenRefKeys.delete(autoRefKey)
  }

  const recommendedGenerateSceneIds = [...regenSceneIds]
  const recommendedRegenerateRefKeys = [...regenRefKeys]

  // A IA escreve a resposta antes de o Atlas executar: se tudo falhou, "Ajustei a cena" seria mentira.
  const allFailed = appliedActions.length > 0 && appliedActions.every((a) => a.status === 'skipped' && a.error)

  const assistantMessage: PreviewAiChatMessage = {
    id: randomUUID(),
    role: 'assistant',
    text: blockedByVoice
      ? 'Por segurança, eu não aprovo nem cancelo por voz. Faça isso com um clique no botão da tela.'
      : allFailed
        ? 'Não consegui aplicar esse pedido e nada foi alterado. O motivo está logo abaixo.'
        : parsed.reply,
    createdAt: new Date().toISOString(),
    provider: chosenProvider,
    ...(memoryCount > 0 ? { usedMemories: memoryCount } : {}),
    ...(appliedActions.length > 0 ? { actions: appliedActions } : {}),
    ...(recommendedGenerateSceneIds.length > 0 ? { recommendedGenerateSceneIds } : {}),
    ...(recommendedRegenerateRefKeys.length > 0 ? { recommendedRegenerateRefKeys } : {}),
  }

  const nextMessages = [...readMessages(input.previewId), userMessage, assistantMessage].slice(-MAX_MESSAGES)
  writeMessages(input.previewId, nextMessages)

  return {
    project: updatedProject,
    snapshot: {
      previewId: input.previewId,
      providers: listPreviewAiProviders(deps),
      messages: nextMessages,
    },
    appliedCount: appliedActions.filter((a) => a.status === 'applied').length,
    focusSceneId,
    seekSec,
    ...(videoProductionUpdated ? { videoProductionUpdated: true } : {}),
    ...(comfyConfigUpdated ? { comfyConfigUpdated: true } : {}),
  }
}
