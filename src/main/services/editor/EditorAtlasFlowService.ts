/**
 * Editor ↔ Atlas Flow. Only the existing Flow workspace queue may submit jobs.
 * Local binding/placement records are persisted in app_settings; they are not a second queue.
 * The editor can dispatch zero-credit jobs through FlowPilot's maxCredits=0 contract,
 * without exposing the legacy paid MCP tools or arbitrary file paths.
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { getDb } from '../../db/database'
import { editorRepository } from '../../repositories/editorRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { readProductionFlowLink, canLinkProductionFlow, assertProductionFlowCanCreate } from '../../repositories/productionCenterRepository'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowStudioRepository } from '../../repositories/flowStudioRepository'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { resolveLinkedProductionRun, resolveProductionFlowProject } from '../aiStudio/productionDossier'
import { defaultUniversalAssetBridgeService } from '../creativeRuntime/UniversalAssetBridgeService'
import type { ExecutionAuthContext } from '../aiStudio/AtlasToolsExecutor'
import type { AtlasMcpToolDescriptor, McpImageContentBlock, ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import { extractPromptTags, normalizeFlowTagName } from '../../../shared/flowStudio'
import { DEFAULT_VIDEO_GENERATION_SETTINGS, type FlowProviderCapabilities, type FlowProviderModelOption, type FlowVideoGenerationSettings, type FlowVideoScene, type FlowVideoBatch, type FlowProjectImageItem, createExactReferenceSelection, resolveEffectiveFlowDirectVideoDuration, toRefSnapshot } from '../../../shared/flowVideo'
import { getRemainingFlowImageSelections, type FlowAssetDownloadQuality } from '../../../shared/flowAssetDownload'
import type { EditorAtlasFlowPlanSummary, EditorAtlasFlowSceneContext } from '../../../shared/editor/editorChatTurn'
import { clipEnd, createEditorId, makeTrack, normalizeTimeline } from '../../../shared/editor/timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorProject, type EditorClip } from '../../../shared/editor/types'

const PREFIX = 'editor_atlas_flow_v1:'
const LINK = PREFIX + 'link:'
const REQUEST = PREFIX + 'request:'
const PLAN = PREFIX + 'plan:'
const TRACK = 'B-roll · Atlas Flow'
type Placement = { startSec: number; durationSec: number }
type SceneSpec = {
  mode: 'image_only' | 'direct_video' | 'image_then_animate'
  sceneContext: EditorAtlasFlowSceneContext
  imagePrompt: string; videoPrompt: string; referenceIds: string[]; startImageId: string | null
  settings: FlowVideoGenerationSettings; placement: Placement | null
  referenceFingerprints: Array<[string, string | null, string]>
}
type RequestRecord = {
  editorId: string; flowId: string; batchId: string; sceneIds: string[]
  specs: SceneSpec[]; results: Record<string, { assetId?: string; clipId?: string; error?: string }>
}
type Json = Record<string, unknown>
type SavedPlan = { summary: EditorAtlasFlowPlanSummary; owner: string; rawScenes: unknown; specs: SceneSpec[] }
export function getPendingEditorAtlasFlowPlan(editorId: string): EditorAtlasFlowPlanSummary | null {
  if (!editorId) return null
  try { return getSaved<SavedPlan>(PLAN + editorId)?.summary ?? null } catch { return null }
}
export async function confirmPendingEditorAtlasFlowPlan(editorId: string, planId: string): Promise<ToolResultEnvelope> {
  const plan = getSaved<SavedPlan>(PLAN + editorId)
  if (!plan || plan.summary.id !== planId) return { status:'fatal_error',requestId:'eaf_'+crypto.randomUUID(),error:{code:'EDITOR_ATLAS_FLOW',message:'Plano inexistente ou alterado. Planeje novamente no Atlas Flow.'} }
  return executeEditorAtlasFlowTool('atlas_flow_create', { planId }, {
    authVerified:true, authenticatedUserId:plan.owner, editorDirectionContext:{editorProjectId:editorId,getAudiovisualFormat:()=>undefined},
  })
}
const str = (x: unknown) => typeof x === 'string' ? x.trim() : ''
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const asObj = (x: unknown): Json => x && typeof x === 'object' && !Array.isArray(x) ? x as Json : {}
function getSaved<T>(key: string): T | null {
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined
  return row ? JSON.parse(row.value) as T : null
}
function save(key: string, value: unknown) {
  const db = getDb()
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value))
  db.persist()
}
function projectForSession(input: Json, auth?: ExecutionAuthContext): EditorProject {
  const id = auth?.authVerified ? auth.editorDirectionContext?.editorProjectId : null
  if (!id || (input.editorProjectId && input.editorProjectId !== id)) throw new Error('Use apenas o projeto do Editor associado à sessão autenticada.')
  const editor = editorRepository.getProject(id)
  if (!editor) throw new Error('Projeto do Editor não encontrado.')
  return editor
}
function localFlow(id: string) {
  const p = projectRepository.get(id)
  if (!p || p.workspace !== 'flow') throw new Error('Projeto do Atlas Flow não encontrado.')
  return p
}
function remoteBinding(p: EditorProject, owner: string) {
  return resolveProductionFlowProject(resolveLinkedProductionRun(p, owner), p)
}
function remoteIds(id: string) {
  return [...new Set(flowVideoRepository.listBatches(id).flatMap(b => b.flowProjectId ? [b.flowProjectId] : []))]
}
function findLink(p: EditorProject, owner: string): string | null {
  const saved = getSaved<string>(LINK + p.id)
  if (saved && projectRepository.get(saved)?.workspace === 'flow' && (!p.musicProjectId || projectRepository.get(p.musicProjectId)?.workspace === 'flow' || canLinkProductionFlow(p.musicProjectId,saved))) return saved
  const canonical = p.musicProjectId ? readProductionFlowLink(p.musicProjectId) : null
  if (canonical) return canonical
  const music = p.musicProjectId ? projectRepository.get(p.musicProjectId) : null
  if (music?.workspace === 'flow') return music.id
  const remote = remoteBinding(p, owner)
  const projects = projectRepository.list({ workspace: 'flow' }).filter(item => !music || music.workspace === 'flow' || canLinkProductionFlow(music.id,item.id))
  if (remote) {
    const matches = projects.filter(item => remoteIds(item.id).includes(remote.id))
    if (matches.length === 1) return matches[0]!.id
    if (matches.length > 1) return null
  }
  // Exact directory, never a fuzzy match by artist or song title.
  const folder = music?.projectFolderPath
  if (folder) {
    const matches = projects.filter(item => item.projectFolderPath && path.resolve(item.projectFolderPath).toLowerCase() === path.resolve(folder).toLowerCase() &&
      (!remote || remoteIds(item.id).length === 0 || remoteIds(item.id).includes(remote.id)))
    if (matches.length === 1) return matches[0]!.id
  }
  return null
}
function bound(p: EditorProject, owner: string) {
  const id = findLink(p, owner)
  if (!id) throw new Error('Vincule o projeto correto com atlas_flow_link antes de operar. Não escolha somente pela semelhança do nome.')
  return localFlow(id)
}
function selectedAsset(scene: FlowVideoScene) {
  const id = scene.mode === 'image_only' ? scene.selectedImageAssetId : scene.selectedVideoAssetId
  return scene.assets.find(a => a.id === id && a.approvalStatus !== 'rejected')
}
const sceneSummary = (s: FlowVideoScene) => ({
  id: s.id, number: s.sceneNumber, mode: s.mode, status: s.status, error: s.errorMessage,
  prompt: s.mode === 'image_only' ? s.imagePrompt : s.mode === 'direct_video' ? s.videoPrompt : s.motionPrompt,
  assets: s.assets.map(a => ({ id: a.id, kind: a.kind, approval: a.approvalStatus, selected: a.id === selectedAsset(s)?.id, exists: fs.existsSync(a.filePath) })),
})
function batchSummary(b: FlowVideoBatch) {
  return { id: b.id, title: b.title, status: b.status, flowProjectId: b.flowProjectId ?? null, scenes: b.scenes.map(sceneSummary) }
}
const refSummary = (r: FlowProjectImageItem) => ({ id: r.id, name: r.name, tag: r.tagKey, origin: r.origin, kind: r.type, approval: r.approvalStatus, reusable: r.reusable, exists: r.exists, uploadAuthorized: r.uploadRightsConsented === true })
async function capabilities(planningOnly = false): Promise<FlowProviderCapabilities> {
  const c = await flowVideoQueueService.getCapabilities()
  if (!c.connected || (!c.isMock && !c.authenticated)) throw new Error(c.error || c.authHint || 'Atlas Flow desconectado.')
  if (!c.isMock && !['atlas_flow', 'flowpilot'].includes(c.providerId)) throw new Error('Selecione Atlas Flow MCP ou FlowPilot HTTP, que aplicam o limite real de zero créditos.')
  if (['1', 'true'].includes(process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS ?? '') && !c.isMock && !planningOnly) throw new Error('Geração externa desativada neste perfil de teste.')
  return c
}

/** Accept explicit zero, including resolution/duration-specific zero; never infer from unrelated tiers. */
export function flowModelZeroCredit(model: FlowProviderModelOption, duration: number | null, resolution: string | null): boolean {
  if (typeof model.credits === 'number') return model.credits === 0
  if (!model.credits || typeof model.credits !== 'object') return false
  const keys = [resolution && duration ? resolution + '-' + duration + 's' : '', duration ? duration + 's' : '', resolution ?? ''].filter(Boolean)
  for (const key of keys) if (Object.prototype.hasOwnProperty.call(model.credits, key)) return model.credits[key] === 0
  return Object.values(model.credits).length > 0 && Object.values(model.credits).every(v => v === 0)
}
function chooseModel(c: FlowProviderCapabilities, kind: 'image' | 'directVideo' | 'imageToVideo', requested: string, duration: number | null, res: string | null, ratio: string, needsRefs: boolean) {
  const group = c[kind]
  if (!group.supported) throw new Error('Modalidade indisponível: ' + kind)
  const models = c.isMock ? group.models : group.discoveredModels ?? group.models.filter(m => m.discoveredFromProvider)
  const usable = models.filter(m => (!m.aspectRatios?.length || m.aspectRatios.includes(ratio)) &&
    (!duration || !m.durations?.length || m.durations.includes(duration)) &&
    (!res || !m.resolutions?.length || m.resolutions.includes(res)) && (!needsRefs || m.supportsReferenceImages === true) &&
    (c.isMock || flowModelZeroCredit(m, duration, res) ||
      // Native image generation may omit credit prices. The provider still receives maxCredits=0.
      (kind === 'image' && m.credits == null && /^(nano banana|imagen)\b/i.test(m.id))))
  const model = requested ? usable.find(m => m.id.toLowerCase() === requested.toLowerCase()) :
    usable.find(m => /lower priority/i.test(m.id)) ?? usable[0]
  if (!model) throw new Error('Não há modelo compatível confirmado para geração sem créditos: ' + (requested || kind))
  return model.id
}
function isScenario(r: FlowProjectImageItem) {
  return r.type === 'cenario' || [r.tagKey, r.name].some(value => value && ['cenario','scenario','palco','stage','venue'].includes(normalizeFlowTagName(value)))
}
function frameHasScenario(frame: FlowProjectImageItem, scenarios: FlowProjectImageItem[], batches: FlowVideoBatch[]) {
  if (isScenario(frame)) return true
  // Match an approved output by file, then check the actual input snapshot of its own image job.
  if (!frame.localPath) return false
  return batches.some(b => b.scenes.some(s => s.assets.some(a =>
    a.kind === 'generated_image' && a.approvalStatus === 'approved' && a.filePath &&
    path.resolve(a.filePath).toLowerCase() === path.resolve(frame.localPath).toLowerCase() &&
    s.jobs.some(j => j.id === a.jobId && j.step === 'image' && j.refsSnapshot.some(r =>
      scenarios.some(v => v.id === r.id && v.fileHash === r.fileHash))))))
}
function resolveSpecs(raw: unknown, c: FlowProviderCapabilities, images: FlowProjectImageItem[], p: EditorProject, batches: FlowVideoBatch[]): SceneSpec[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100) throw new Error('Envie de 1 a 100 cenas por chamada.')
  const available = images.filter(r => r.exists && r.approvalStatus === 'approved' && r.reusable && r.uploadRightsConsented === true)
  const ids = new Set(available.map(r => r.id))
  return raw.map(value => {
    const v = asObj(value)
    const mode = v.mode === 'image_only' || v.mode === 'image_then_animate' ? v.mode : v.mode === 'direct_video' ? v.mode : null
    if (!mode) throw new Error('Modo de cena inválido.')
    const sceneContext = v.sceneContext
    if (sceneContext !== 'performance' && sceneContext !== 'audience' && sceneContext !== 'venue' && sceneContext !== 'independent') throw new Error('Informe sceneContext: performance, audience, venue ou independent (outro local).')
    const sameVenue = sceneContext !== 'independent'
    const scenarios = available.filter(isScenario).sort((a,b) => Number(b.tagKey === 'cenario') - Number(a.tagKey === 'cenario') || a.id.localeCompare(b.id))
    const imagePrompt = str(v.imagePrompt), videoPrompt = str(v.videoPrompt)
    const startImageId = str(v.startImageId) || null
    if ((mode !== 'direct_video' && !startImageId && !imagePrompt) || (mode !== 'image_only' && !videoPrompt) || (startImageId && mode !== 'image_then_animate')) throw new Error('Informe os prompts exigidos para cada modo.')
    if (imagePrompt.length > 12000 || videoPrompt.length > 12000) throw new Error('Prompt muito longo.')
    if (startImageId && !ids.has(startImageId)) throw new Error('Quadro inicial não aprovado/autorizado neste projeto.')
    if (v.referenceIds !== undefined && (!Array.isArray(v.referenceIds) || v.referenceIds.some(id => typeof id !== 'string'))) throw new Error('referenceIds precisa conter somente IDs.')
    const explicitIds = Array.isArray(v.referenceIds) ? v.referenceIds.map(String) : []
    const tagIds: string[] = []
    for (const prompt of [imagePrompt, videoPrompt]) for (const tag of extractPromptTags(prompt)) {
      const refs = available.filter(r => r.tagKey === tag || normalizeFlowTagName(r.name) === tag || r.type === tag || (tag === 'cenario' && isScenario(r)))
      if (!refs.length) throw new Error('Tag sem referência aprovada e autorizada: [' + tag + ']')
      tagIds.push(...refs.map(r => r.id))
    }
    const referenceIds = [...new Set([...explicitIds, ...tagIds])]
    if (referenceIds.some(id => !ids.has(id))) throw new Error('Referência indisponível, não autorizada ou de outro projeto.')
    if (startImageId && referenceIds.length) throw new Error('Use quadro inicial OU ingredientes, sem misturar os dois.')
    if (sameVenue) {
      if (!scenarios.length) throw new Error('Cadastre uma referência de cenário aprovada e autorizada no Atlas Flow deste projeto antes de gerar cenas do mesmo local.')
      if (startImageId) {
        const frame = available.find(r => r.id === startImageId)!
        if (!frameHasScenario(frame, scenarios, batches)) throw new Error('O quadro inicial não tem vínculo verificável com o cenário aprovado. Use Imagem + Animar com a referência de cenário para criar um quadro novo.')
      } else if (!scenarios.some(r => referenceIds.includes(r.id))) {
        referenceIds.push(scenarios[0]!.id)
      }
    }
    if (referenceIds.length > c.maxReferenceImages) throw new Error('Excesso de referências para o provedor.')
    const ratio = str(v.aspectRatio) || '16:9'
    if (!['16:9','9:16','4:3','1:1','3:4'].includes(ratio)) throw new Error('Proporção inválida.')
    const requestedDuration = mode === 'image_only' ? null : finite(v.durationSec) ? Number(v.durationSec) : 8
    if (requestedDuration !== null && (requestedDuration <= 0 || requestedDuration > 30)) throw new Error('Duração inválida.')
    const resolution = mode === 'image_only' ? null : '720p'
    const directVideoDurations = Array.from(
      new Set([
        ...(c.directVideo.durations ?? []),
        ...((c.isMock ? c.directVideo.models : c.directVideo.discoveredModels ?? c.directVideo.models).flatMap(
          (m) => m.durations ?? [],
        )),
      ]),
    )
    const duration = resolveEffectiveFlowDirectVideoDuration({
      mode,
      hasIngredients: referenceIds.length > 0,
      videoModel: str(v.videoModel) || null,
      durationSec: requestedDuration,
      availableDurations: directVideoDurations,
    })
    const settings: FlowVideoGenerationSettings = { ...DEFAULT_VIDEO_GENERATION_SETTINGS,
      aspectRatio: ratio, resolution, durationSec: duration, imageVariants: 1, priority: 'normal',
      videoDownloadQuality: 'original', maxCreditsPerJob: 0,
      imageModel: mode !== 'direct_video' && !startImageId ? chooseModel(c, 'image', str(v.imageModel), null, null, ratio, referenceIds.length > 0) : null,
      videoModel: mode !== 'image_only' ? chooseModel(c, mode === 'direct_video' ? 'directVideo' : 'imageToVideo', str(v.videoModel), duration, resolution, ratio, mode === 'direct_video' && referenceIds.length > 0) : null,
    }
    let placement: Placement | null = null
    if (v.startSec != null) {
      const startSec = Number(v.startSec), durationSec = Number(v.timelineDurationSec ?? requestedDuration ?? 4)
      if (!finite(v.startSec) || !Number.isFinite(durationSec) || startSec < 0 || durationSec <= 0 || startSec + durationSec > p.duration + 0.001) throw new Error('Posição deve caber na timeline atual, sem estender o áudio master.')
      placement = { startSec, durationSec }
    }
    const referenceFingerprints = available.filter(r => referenceIds.includes(r.id) || r.id === startImageId)
      .sort((a,b) => a.id.localeCompare(b.id)).map(r => [r.id, r.fileHash, r.localPath] as [string, string | null, string])
    return { mode, sceneContext, imagePrompt, videoPrompt, referenceIds, startImageId, settings, placement, referenceFingerprints }
  })
}
function requestKey(editorId: string, flowId: string, specs: SceneSpec[]) {
  return REQUEST + crypto.createHash('sha256').update(JSON.stringify([editorId, flowId, specs])).digest('hex')
}
function requestRows(): Array<{ key: string; record: RequestRecord }> {
  const rows = getDb().prepare('SELECT key, value FROM app_settings WHERE key LIKE ?').all(REQUEST + '%') as { key: string; value: string }[]
  return rows.filter(r=>r.key.startsWith(REQUEST)).flatMap(r => { try { return [{ key:r.key, record:JSON.parse(r.value) as RequestRecord }] } catch { return [] } })
}
function requestFor(editorId: string, batchId: string) {
  return requestRows().find(r => r.record.editorId === editorId && r.record.batchId === batchId)
}
/** Never overwrites existing clips; provenance makes crash recovery idempotent. */
export function placeAtlasFlowClip(p: EditorProject, assetId: string, kind: 'image' | 'video', duration: number, placement: Placement, sourceId: string) {
  const tl = normalizeTimeline(structuredClone(p.timeline))
  const prior = tl.clips.find(c => c.creativeMeta?.provenanceId === sourceId)
  if (prior) return { timeline: tl, clipId: prior.id }
  const length = Math.min(placement.durationSec, kind === 'video' ? duration : placement.durationSec, p.duration - placement.startSec)
  if (!Number.isFinite(length) || length <= 0 || placement.startSec < 0 || placement.startSec + placement.durationSec > p.duration + 0.001) throw new Error('A timeline mudou; mídia importada, posição não aplicada.')
  const overlaps = (trackId: string) => tl.clips.some(c => c.trackId === trackId && c.start < placement.startSec + length && clipEnd(c) > placement.startSec)
  let track = tl.tracks.find(t => t.kind === 'video' && t.name === TRACK && !t.locked && !t.hidden && !overlaps(t.id))
  if (!track) {
    track = makeTrack('video', TRACK); track.muted = true
    const idx = tl.tracks.findIndex(t => t.kind === 'video')
    tl.tracks.splice(idx < 0 ? 0 : idx, 0, track)
  }
  const clip: EditorClip = { id:createEditorId(), assetId, trackId:track.id, start:placement.startSec, inPoint:0, outPoint:length,
    sourceDuration:kind === 'image' ? null : duration, volume:0, muted:true, fit:'cover', scale:1, opacity:1, fadeIn:0, fadeOut:0,
    effects:[], creativeMeta:{ origin:'flow_expansion', provenanceId:sourceId, recipeId:'atlas_flow_editor' },
    animation:{ ...EDITOR_DEFAULT_CLIP_ANIMATION }, role:'media', effectId:null, text:null }
  tl.clips.push(clip)
  return { timeline:tl, clipId:clip.id }
}

let reconciling = false
let notifyEditor: ((projectId: string, sceneNumber: number) => void) | undefined
/** Reconcile only our own persisted requests; never starts/restarts remote generation. */
export async function reconcileEditorAtlasFlow() {
  if (reconciling) return
  reconciling = true
  try {
    for (const { key, record:r } of requestRows()) {
      if (!r.sceneIds.length || r.sceneIds.every(id=>r.results[id]?.assetId || r.results[id]?.error) || !editorRepository.getProject(r.editorId)) continue
      const batch = flowVideoRepository.getBatch(r.batchId)
      if (!batch || batch.projectId !== r.flowId) continue
      for (let i = 0; i < r.sceneIds.length; i++) {
        const scene = batch.scenes.find(s => s.id === r.sceneIds[i])
        const spec = r.specs[i]
        if (!scene || !spec || scene.status !== 'completed' || r.results[scene.id]?.assetId || r.results[scene.id]?.error) continue
        const asset = selectedAsset(scene)
        if (!asset || !fs.existsSync(asset.filePath)) continue
        if (asset.approvalStatus === 'pending' && scene.mode === 'image_only' && spec.placement) {
          try { await flowVideoQueueService.approveSceneImage(scene.id,asset.id) } catch { continue }
        } else if (asset.approvalStatus !== 'approved') continue
        // Image-only previews are imported after explicit approval; video results have already been downloaded by Flow.
        try {
          const imported = await defaultUniversalAssetBridgeService.importToEditor({ editorProjectId:r.editorId, filePath:asset.filePath,
            displayName:'Atlas Flow · Cena ' + scene.sceneNumber, originKind:'flow_expansion', provenanceId:asset.id, placeOnTimeline:null })
          if (!imported.ok || !imported.assetId) throw new Error(imported.error || 'Importação recusada.')
          const fresh = editorRepository.getProject(r.editorId)
          const latest = flowVideoRepository.getScene(scene.id)
          if (!fresh || !latest || selectedAsset(latest)?.id !== asset.id || selectedAsset(latest)?.approvalStatus !== 'approved') continue
          const result: { assetId?: string; clipId?: string; error?: string } = { assetId: imported.assetId }
          if (spec.placement) {
            try {
              const placed = placeAtlasFlowClip(fresh, imported.assetId, scene.mode === 'image_only' ? 'image' : 'video', imported.durationSec, spec.placement, asset.id)
              if (!fresh.timeline.clips.some(c=>c.id===placed.clipId)) editorRepository.updateProject(fresh.id, { timeline: placed.timeline })
              result.clipId = placed.clipId
            } catch (err) { result.error = String(err instanceof Error ? err.message : err) }
          }
          r.results[scene.id] = result
          save(key,r)
          notifyEditor?.(r.editorId, scene.sceneNumber)
        } catch (err) {
          r.results[scene.id] = { error: err instanceof Error ? err.message : String(err) }
          save(key,r)
        }
      }
    }
  } finally { reconciling = false }
}
let reconcileTimer: ReturnType<typeof setInterval> | null = null
export function startEditorAtlasFlowReconciliation(notify: (projectId:string, sceneNumber:number) => void, recoverOnBoot = true) {
  notifyEditor = notify
  if (recoverOnBoot) ensureReconciliationTimer()
}
function ensureReconciliationTimer() {
  if (reconcileTimer || process.env.VITEST === 'true') return
  reconcileTimer = setInterval(() => { void reconcileEditorAtlasFlow().catch(() => undefined) }, 2500)
  reconcileTimer.unref?.()
  void reconcileEditorAtlasFlow().catch(() => undefined)
}

const tool = (name:string, description:string, readOnly:boolean, properties:Json = {}, required:string[] = []): AtlasMcpToolDescriptor =>
  ({ name, description, readOnly, paidExternal:false, inputJsonSchema:{ type:'object', properties, required } })
const S={type:'string'}, N={type:'number'}
const sceneSchema={type:'array',items:{type:'object',required:['mode','sceneContext'],properties:{
  mode:{type:'string',enum:['image_only','direct_video','image_then_animate']},
  sceneContext:{type:'string',enum:['performance','audience','venue','independent'],description:'Mesmo local: performance, plateia (audience) ou ambiente (venue). Independent somente para cenas fora desse local.'},
  imagePrompt:S,videoPrompt:S,imageModel:S,videoModel:S,referenceIds:{type:'array',items:S},startImageId:S,aspectRatio:S,durationSec:{type:'number',description:'Duração do vídeo gerado no Flow (em direct_video com referências/Ingredients o Veo 3.1 gera em 8s; use timelineDurationSec para recortar na timeline, ex.: 4s).'},startSec:N,timelineDurationSec:N
}}}
export const EDITOR_ATLAS_FLOW_TOOLS = [
  tool('atlas_flow_context','Consulta o Atlas Flow vinculado ao Editor: referências/tags, modelos, lotes, cenas, biblioteca e downloads. Sem vínculo, retorna candidatos; jamais selecionar pelo nome sem evidência.',true),
  tool('atlas_flow_link','Vincula o projeto Atlas Flow correto por ID explicitamente identificado, ou cria um projeto local se inexistente; reaproveita o vínculo remoto da produção.',false,{projectId:S,create:{type:'boolean'}}),
  tool('atlas_flow_plan','Salva um plano revisável de até 100 cenas no Atlas Flow sem gerar, enfileirar ou alterar a timeline. Mesmo local exige cenário aprovado automaticamente. Plateia/ambiente não recebem cantor/banda automaticamente. Use independent somente para outro local. A confirmação do usuário inicia o mesmo plano.',false,{scenes:sceneSchema},['scenes']),
  tool('atlas_flow_create','Cria e enfileira as cenas na galeria Atlas Flow do projeto vinculado. Mesmo local exige cenário aprovado automaticamente; referências explícitas por ID ou [tag]. Só modelos sem créditos. startSec+timelineDurationSec opcional: importa e insere o resultado mudo sem substituir clipes. Nunca use expansão legada. Em modo de revisão use atlas_flow_plan.',false,{scenes:sceneSchema},['scenes']),
  tool('atlas_flow_status','Consulta cenas, status real do lote e resultado da importação no Editor. Não aguarde em loop: trabalhos continuam em segundo plano.',true,{batchId:S},['batchId']),
  tool('atlas_flow_preview','Vê a miniatura real de uma referência ou imagem de cena do projeto Flow vinculado, para avaliar continuidade antes de gerar/aprovar.',true,{referenceId:S,assetId:S}),
  tool('atlas_flow_review','Aprova/rejeita imagem de cena, registra uma imagem gerada como referência, ou tenta novamente uma cena criada pelo Editor; preserva os jobs anteriores. Envios de geração ficam limitados a zero créditos.',false,{action:{type:'string',enum:['approve','reject','use_ref','retry']},sceneId:S,assetId:S},['action']),
  tool('atlas_flow_import','Importa arquivo já gerado do projeto Flow vinculado na biblioteca do Editor pelo ID, sem repetir download; opcionalmente posiciona a mídia por startSec/durationSec.',false,{assetId:S,startSec:N,durationSec:N},['assetId']),
  tool('atlas_flow_download','Enfileira somente imagens restantes do lote vinculado, sem repetir arquivos. Conforme o plano/modelo, escolha saved, 2k ou 4k; as prévias selecionadas serão aprovadas quando autorizado pelo pedido. Vídeos já são baixados pela fila original.',false,{batchId:S,quality:{type:'string',enum:['saved','2k','4k']}},['batchId']),
]
export const EDITOR_ATLAS_FLOW_READ = EDITOR_ATLAS_FLOW_TOOLS.filter(t=>t.readOnly).map(t=>t.name)
export const EDITOR_ATLAS_FLOW_WRITE = EDITOR_ATLAS_FLOW_TOOLS.filter(t=>!t.readOnly).map(t=>t.name)

export async function executeEditorAtlasFlowTool(name:string, input:Json, auth?:ExecutionAuthContext):Promise<ToolResultEnvelope> {
  const requestId='eaf_'+crypto.randomUUID()
  const ok=(data:unknown,mcpImages?:McpImageContentBlock[]):ToolResultEnvelope=>({status:'ok',requestId,data,...(mcpImages?.length?{mcpImages}:{})})
  try {
    const p=projectForSession(input,auth), owner=auth!.authenticatedUserId
    if (name==='atlas_flow_context') {
      const id=findLink(p,owner), remote=remoteBinding(p,owner)
      const candidates=flowVideoQueueService.listProjectSummaries().map(x=>({id:x.projectId,name:x.name,flowProjectId:x.flowProjectId,channel:x.channelName}))
      if (!id) return ok({linked:null,remote,candidates,action:'Use atlas_flow_link com o projeto exato ou create=true se não existe.'})
      const flow=localFlow(id)
      let caps:FlowProviderCapabilities|null=null
      try { caps=await flowVideoQueueService.getCapabilities() } catch { /* biblioteca segue consultável */ }
      return ok({linked:{id,name:flow.name,status:flow.flowStatus},remote,provider:caps?{id:caps.providerId,connected:caps.connected,authenticated:caps.authenticated,maxRefs:caps.maxReferenceImages,plan:caps.credits?.planName??null,image:caps.image,directVideo:caps.directVideo,imageToVideo:caps.imageToVideo}:null,
        tags:flowStudioRepository.listTags(id).map(t=>({name:t.name,tag:t.normalizedName})),
        pendingPlan:getPendingEditorAtlasFlowPlan(p.id),references:flowImagesRegistry.listProjectImages(id).map(refSummary),batches:flowVideoRepository.listBatches(id).map(batchSummary),downloads:flowVideoQueueService.listDownloadTasks(id)})
    }
    if (name==='atlas_flow_link') {
      const existing=findLink(p,owner), requested=str(input.projectId), remote=remoteBinding(p,owner)
      if (existing && requested && existing!==requested) throw new Error('O editor já está vinculado a outro projeto. Preserve o vínculo ativo.')
      if (existing) { save(LINK+p.id,existing); return ok({projectId:existing,reused:true}) }
      let id=requested
      if (id) {
        const chosen=localFlow(id)
        if(p.musicProjectId && projectRepository.get(p.musicProjectId)?.workspace !== 'flow' && !canLinkProductionFlow(p.musicProjectId,id)) throw new Error('O Flow não pertence a esta produção ou tem vínculo conflitante.')
        if (p.channelId && chosen.channelId && p.channelId!==chosen.channelId) throw new Error('O projeto escolhido pertence a outro artista.')
        const remotes=remoteIds(id)
        if (remote && remotes.length && !remotes.includes(remote.id)) throw new Error('O projeto Flow escolhido não pertence ao vínculo remoto desta produção.')
        if (remotes.length>1) throw new Error('Projeto com múltiplos vínculos remotos: escolha um projeto inequívoco.')
      } else if (input.create===true) {
        if(p.musicProjectId && projectRepository.get(p.musicProjectId)?.workspace !== 'flow') assertProductionFlowCanCreate(p.musicProjectId)
        if (remote && flowVideoQueueService.listProjectSummaries().some(x=>remoteIds(x.projectId).includes(remote.id))) throw new Error('Já existe um projeto Atlas Flow para o vínculo remoto; selecione o ID correto.')
        id=flowVideoQueueService.createFlowProject({name:p.name,projectFolderPath:p.musicProjectId?projectRepository.get(p.musicProjectId)?.projectFolderPath??null:null,flowProjectMode:remote?'existing':'create_new',flowProjectId:remote?.id??null,flowProjectTitle:remote?.title??p.name}).id
      } else throw new Error('Informe o ID do projeto existente ou create=true.')
      save(LINK+p.id,id); return ok({projectId:id,reused:Boolean(requested)})
    }
    const flow=bound(p,owner), batches=flowVideoRepository.listBatches(flow.id)
    if (name==='atlas_flow_status') {
      const batch=batches.find(b=>b.id===input.batchId)
      if (!batch) throw new Error('Lote não pertence ao projeto vinculado.')
      const r=requestFor(p.id,batch.id)
      return ok({...batchSummary(batch),editorImports:r?.record.results??{}})
    }
    if (name==='atlas_flow_preview') {
      const asset=batches.flatMap(b=>b.scenes).flatMap(s=>s.assets).find(a=>a.id===input.assetId && a.kind==='generated_image')
      const ref=flowImagesRegistry.listProjectImages(flow.id).find(r=>r.id===input.referenceId)
      const file=asset?.filePath??ref?.localPath
      if (!file || !fs.existsSync(file)) throw new Error('Imagem indisponível neste projeto.')
      const { nativeImage } = await import('electron')
      const img=nativeImage.createFromPath(file)
      if(img.isEmpty())throw new Error('Não foi possível ler a miniatura.')
      const size=img.getSize(), factor=Math.min(1,768/Math.max(size.width,size.height))
      const data=img.resize({width:Math.max(1,Math.round(size.width*factor)),height:Math.max(1,Math.round(size.height*factor))}).toJPEG(75).toString('base64')
      return ok({assetId:asset?.id,referenceId:ref?.id},[{mimeType:'image/jpeg',dataBase64:data}])
    }
    if(name==='atlas_flow_create' || name==='atlas_flow_plan') {
      if(flow.flowStatus==='paused')throw new Error('Projeto Atlas Flow pausado.')
      const planId=str(input.planId)
      const saved=planId ? getSaved<SavedPlan>(PLAN+p.id) : null
      if(planId && (!saved || saved.summary.id!==planId || saved.owner!==owner || saved.summary.flowProjectId!==flow.id))throw new Error('Plano alterado ou vínculo diferente. Revise o plano no projeto correto.')
      const rawScenes=saved?.rawScenes??input.scenes
      const c=await capabilities(name==='atlas_flow_plan'), images=flowImagesRegistry.syncProjectImagesIfStale(flow.id,0)
      const specs=resolveSpecs(rawScenes,c,images,p,batches)
      if(saved && (JSON.stringify(saved.specs)!==JSON.stringify(specs) || getPendingEditorAtlasFlowPlan(p.id)?.id!==planId))throw new Error('Referências, modelos ou plano mudaram. Planeje novamente antes de gerar.')
      if(name==='atlas_flow_plan') {
        const summary:EditorAtlasFlowPlanSummary={id:crypto.randomUUID(),editorProjectId:p.id,flowProjectId:flow.id,sceneCount:specs.length,createdAt:new Date().toISOString(),
          scenes:specs.map(s=>({mode:s.mode,sceneContext:s.sceneContext,imagePrompt:s.imagePrompt,videoPrompt:s.videoPrompt,
            references:images.filter(r=>s.referenceIds.includes(r.id)||s.startImageId===r.id).map(r=>({id:r.id,name:r.name})),
            startSec:s.placement?.startSec??null,durationSec:s.placement?.durationSec??s.settings.durationSec}))}
        save(PLAN+p.id,{summary,owner,rawScenes,specs} satisfies SavedPlan)
        return ok(summary)
      }
      const references=images.filter(r=>specs.some(s=>s.referenceIds.includes(r.id)||s.startImageId===r.id)).map(r=>({id:r.id,name:r.name}))
      const priorPlanId=getPendingEditorAtlasFlowPlan(p.id)?.id
      const clearPlan=()=>{ if(priorPlanId && getPendingEditorAtlasFlowPlan(p.id)?.id===priorPlanId)save(PLAN+p.id,null) }
      const key=requestKey(p.id,flow.id,specs)
      const old=getSaved<RequestRecord>(key)
      if(old) {
        const batch=flowVideoRepository.getBatch(old.batchId)
        if(!batch || batch.projectId!==flow.id)throw new Error('O pedido anterior foi removido; não será duplicado automaticamente.')
        if(batch.scenes.length!==old.sceneIds.length || old.sceneIds.length!==specs.length)throw new Error('Pedido anterior incompleto; revise o lote existente sem duplicá-lo.')
        if(batch.scenes.every(s=>s.status==='draft')) await flowVideoQueueService.startBatch(batch.id,{confirmedPaidRun:true,bulk:true,editorZeroCreditOnly:true})
        clearPlan()
        ensureReconciliationTimer()
        return ok({reused:true,references,...batchSummary(flowVideoRepository.getBatch(batch.id)!),editorImports:old.results})
      }
      const freshBatches=flowVideoRepository.listBatches(flow.id)
      const remote=remoteBinding(p,owner), ids=remoteIds(flow.id)
      if(ids.length>1 || (remote && ids.length && !ids.includes(remote.id)))throw new Error('Vínculo remoto ambíguo; não será criado outro projeto.')
      if(!ids.length && !remote && freshBatches.some(b=>b.flowProjectMode==='create_new' && b.scenes.some(s=>s.jobs.length>0 || ['queued','generating_image','generating_video'].includes(s.status))))throw new Error('Primeiro lote ainda está criando o projeto remoto. Consulte seu status antes de outro envio.')
      const remoteId=ids[0]??remote?.id??null
      const batch=flowVideoQueueService.createBatch({projectId:flow.id,title:'Editor IA · '+p.name,mode:'mixed',approvalPolicy:'auto_first_valid',batchWaitPolicy:'continue_others',
        flowProjectMode:remoteId?'existing':'create_new',flowProjectId:remoteId,flowProjectTitle:remote?.title??flow.name})
      const record:RequestRecord={editorId:p.id,flowId:flow.id,batchId:batch.id,sceneIds:[],specs,results:{}}
      save(key,record)
      const base=Math.max(0,...freshBatches.flatMap(b=>b.scenes.map(s=>s.sceneNumber)))
      const created=flowVideoQueueService.importScenes(batch.id,specs.map((s,i)=>({sceneNumber:base+i+1,mode:s.mode,imagePrompt:s.imagePrompt,videoPrompt:s.videoPrompt,motionPrompt:s.videoPrompt,
        refOverrides:{...createExactReferenceSelection(s.referenceIds.map(id=>images.find(r=>r.id===id)!)),editorReferenceLock:true,...(s.startImageId?{editorStartFrameSnapshot:toRefSnapshot(images.find(r=>r.id===s.startImageId)!)}:{})}})),false,true)
      if(!created || created.scenes.length!==specs.length)throw new Error('Não foi possível criar o lote.')
      for(let i=0;i<created.scenes.length;i++) {
        const scene=created.scenes[i]!,spec=specs[i]!
        flowVideoRepository.updateScene(scene.id,{settings:spec.settings,useApprovedImageId:spec.startImageId})
        record.sceneIds.push(scene.id)
      }
      save(key,record)
      const started=await flowVideoQueueService.startBatch(batch.id,{confirmedPaidRun:true,bulk:true,editorZeroCreditOnly:true})
      clearPlan()
      ensureReconciliationTimer()
      return ok({reused:false,references,...batchSummary(started),editorImports:record.results})
    }
    if(name==='atlas_flow_review') {
      const action=str(input.action), scene=batches.flatMap(b=>b.scenes).find(s=>s.id===input.sceneId || (input.assetId && s.assets.some(a=>a.id===input.assetId)))
      if(!scene)throw new Error('Cena não pertence ao projeto vinculado.')
      const asset=scene.assets.find(a=>a.id===input.assetId)
      if(action==='use_ref') {
        if(!asset || asset.kind!=='generated_image' || asset.approvalStatus!=='approved')throw new Error('Aprove a imagem antes de registrá-la como referência.')
        const ref=flowImagesRegistry.registerGeneratedAssetReference(flow.id,asset.id)
        flowVideoQueueService.scheduleReferencePrewarm(flow.id); return ok(refSummary(ref))
      }
      if(action==='approve') {
        if(!asset || asset.kind!=='generated_image' || scene.activeJobId)throw new Error('Selecione uma imagem de cena sem job ativo.')
        // In image_then_animate, approval launches a provider job. Only editor-owned zero-credit scenes may proceed.
        if(scene.mode==='image_then_animate') {
          if(!requestFor(p.id,scene.batchId)?.record.sceneIds.includes(scene.id) || scene.settings.maxCreditsPerJob!==0 || !['flowpilot','atlas_flow','mock'].includes(batches.find(b=>b.id===scene.batchId)?.providerId??''))throw new Error('A aprovação iniciaria uma geração não autorizada.')
          await capabilities()
        }
        await flowVideoQueueService.approveSceneImage(scene.id,asset.id)
        return ok({sceneId:scene.id,approved:asset.id})
      }
      if(action==='reject') {
        if(!asset || asset.kind!=='generated_image' || scene.activeJobId)throw new Error('Selecione uma imagem sem job ativo.')
        await flowVideoQueueService.rejectSceneImage(scene.id,asset.id)
        return ok({sceneId:scene.id,rejected:asset.id})
      }
      if(action==='retry') {
        const r=requestFor(p.id,scene.batchId)
        if(!r || scene.settings.maxCreditsPerJob!==0 || !['failed','paused','draft'].includes(scene.status) || scene.activeJobId)throw new Error('Só é possível retomar/repetir cenas do Editor que falharam sem job ativo.')
        await capabilities()
        const started=await flowVideoQueueService.startBatch(scene.batchId,{onlySceneIds:[scene.id],confirmedPaidRun:true,editorZeroCreditOnly:true})
        if (!r.record.results[scene.id]?.assetId) { delete r.record.results[scene.id]; save(r.key,r.record) }
        ensureReconciliationTimer()
        return ok(batchSummary(started))
      }
      throw new Error('Ação inválida.')
    }
    if(name==='atlas_flow_download') {
      const batch=batches.find(b=>b.id===input.batchId)
      if(!batch)throw new Error('Lote não pertence ao projeto vinculado.')
      const quality=str(input.quality)||'saved'
      if(!['saved','2k','4k'].includes(quality))throw new Error('Qualidade inválida.')
      const selections=getRemainingFlowImageSelections(batch,flowVideoQueueService.listDownloadTasks(flow.id))
      if(!selections.length)return ok({queued:0,alreadyQueued:0})
      const options=await flowVideoQueueService.getAssetDownloadOptions(selections.map(s=>s.assetId))
      const items=options.items.filter(i=>!i.existingFiles.length)
      if(items.some(i=>!i.choices.some(choice=>choice.quality===quality && !choice.requiresCreditConfirmation)))throw new Error('Qualidade indisponível no plano/modelo real, nenhum download foi enviado.')
      if(!items.length)return ok({queued:0,alreadyQueued:0,skippedExisting:options.items.length})
      const ids=items.map(i=>i.assetId)
      return ok(flowVideoQueueService.enqueueProjectDownloads({projectId:flow.id,assetIds:ids,imageQuality:quality as FlowAssetDownloadQuality,videoQuality:'saved',remainingImagesOnly:true,replaceExisting:false,approvePendingImageIds:selections.filter(s=>s.pending && ids.includes(s.assetId)).map(s=>s.assetId)}))
    }
    if(name==='atlas_flow_import') {
      const scene=batches.flatMap(b=>b.scenes).find(s=>s.assets.some(a=>a.id===input.assetId))
      const asset=scene?.assets.find(a=>a.id===input.assetId)
      if(!scene || !asset || asset.approvalStatus!=='approved' || !fs.existsSync(asset.filePath))throw new Error('Mídia aprovada indisponível neste projeto.')
      const result=await defaultUniversalAssetBridgeService.importToEditor({editorProjectId:p.id,filePath:asset.filePath,originKind:'flow_expansion',provenanceId:asset.id,placeOnTimeline:null})
      if(!result.ok || !result.assetId)throw new Error(result.error || 'Importação falhou.')
      let clipId:string|null=null
      if(input.startSec!==undefined) {
        if(!finite(input.startSec) || !finite(input.durationSec) || Number(input.durationSec)<=0)throw new Error('Posicionamento inválido.')
        const fresh=editorRepository.getProject(p.id)
        if(!fresh)throw new Error('Editor removido.')
        const placed=placeAtlasFlowClip(fresh,result.assetId,asset.kind==='generated_image'?'image':'video',result.durationSec,{startSec:Number(input.startSec),durationSec:Number(input.durationSec)},asset.id)
        if (!fresh.timeline.clips.some(c=>c.id===placed.clipId)) editorRepository.updateProject(p.id,{timeline:placed.timeline}); clipId=placed.clipId
      }
      notifyEditor?.(p.id,scene.sceneNumber);return ok({editorAssetId:result.assetId,clipId})
    }
    throw new Error('Ferramenta Atlas Flow desconhecida.')
  } catch(e) {return {status:'fatal_error',requestId,error:{code:'EDITOR_ATLAS_FLOW',message:e instanceof Error?e.message:String(e)}}}
}
