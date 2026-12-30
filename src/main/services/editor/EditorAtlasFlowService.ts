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
import { getUserDataPath } from '../../paths'
import { editorRepository } from '../../repositories/editorRepository'
import { projectRepository } from '../../repositories/projectRepository'
import {
  readProductionFlowLink,
  canLinkProductionFlow,
  assertProductionFlowCanCreate,
  productionCenterRepository,
} from '../../repositories/productionCenterRepository'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowStudioRepository } from '../../repositories/flowStudioRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { lipSyncRefRepository } from '../../repositories/lipSyncRefRepository'
import { flowVideoQueueService, type EnsureRemoteFlowProjectResult } from '../flow/video/FlowVideoQueueService'
import { resolveLinkedProductionRun, resolveProductionFlowProject } from '../aiStudio/productionDossier'
import { recordCanonicalFlowProjectBinding } from '../aiStudio/flowProjectBindingManager'
import { persistentProductionQueueStore } from '../aiStudio/PersistentProductionQueueStore'
import { buildFlowProjectUrl, extractFlowProjectIdFromText } from '../aiStudio/remoteFlowReconciliation'
import {
  previewDeliveredEditorIds,
  previewFlowProjectIdsForMusic,
  previewOriginForEditor,
  type PreviewOriginForEditor,
} from '../atlasPreview/previewEditorLink'
import { runFfmpeg } from '../audio/ffmpeg'
import { defaultUniversalAssetBridgeService } from '../creativeRuntime/UniversalAssetBridgeService'
import type { ExecutionAuthContext } from '../aiStudio/AtlasToolsExecutor'
import type { AtlasMcpToolDescriptor, McpImageContentBlock, ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import { extractPromptTags, normalizeFlowTagName } from '../../../shared/flowStudio'
import {
  DEFAULT_VIDEO_GENERATION_SETTINGS,
  inferRefTypeFromText,
  type FlowImageRefType,
  type FlowProviderCapabilities,
  type FlowProviderModelOption,
  type FlowVideoGenerationSettings,
  type FlowVideoScene,
  type FlowVideoBatch,
  type FlowProjectImageItem,
  createExactReferenceSelection,
  resolveEffectiveFlowDirectVideoDuration,
  toRefSnapshot,
} from '../../../shared/flowVideo'
import { getRemainingFlowImageSelections, type FlowAssetDownloadQuality } from '../../../shared/flowAssetDownload'
import type { EditorAtlasFlowPlanSummary, EditorAtlasFlowSceneContext } from '../../../shared/editor/editorChatTurn'
import { clipEnd, createEditorId, makeTrack, normalizeTimeline, timelineDuration } from '../../../shared/editor/timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorProject, type EditorClip } from '../../../shared/editor/types'

const PREFIX = 'editor_atlas_flow_v1:'
const LINK = PREFIX + 'link:'
const REQUEST = PREFIX + 'request:'
const PLAN = PREFIX + 'plan:'
const TRACK = 'B-roll · Atlas Flow'
const ALLOWED_REF_ROLES = new Set<FlowImageRefType>(['cenario', 'cantor', 'banda', 'microfone', 'personagem', 'objeto'])
const VALID_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

type Placement = { startSec: number; durationSec: number }
type RegisterAsReferenceSpec = { role: FlowImageRefType; name: string; tagKey: string }
type SceneSpec = {
  mode: 'image_only' | 'direct_video' | 'image_then_animate'
  sceneContext: EditorAtlasFlowSceneContext
  imagePrompt: string; videoPrompt: string; referenceIds: string[]; startImageId: string | null
  settings: FlowVideoGenerationSettings; placement: Placement | null
  referenceFingerprints: Array<[string, string | null, string]>
  registerAsReference?: RegisterAsReferenceSpec | null
}
type RequestRecord = {
  editorId: string; flowId: string; batchId: string; sceneIds: string[]
  specs: SceneSpec[]
  results: Record<string, { assetId?: string; clipId?: string; referenceId?: string; error?: string }>
}
type Json = Record<string, unknown>
type SavedPlan = { summary: EditorAtlasFlowPlanSummary; owner: string; rawScenes: unknown; specs: SceneSpec[] }
type ResolvedRemoteInfo = { id: string; title: string | null; url: string; source: string }
type LiveDirectorOriginRef = { id: string; role: string; label: string; filePath: string; approved: boolean }
type EditorOriginContext = {
  kind: 'atlas_show' | 'atlas_preview' | 'ai_studio' | 'live_director' | 'music_project' | 'standalone'
  run: ReturnType<typeof resolveLinkedProductionRun>
  preview: PreviewOriginForEditor | null
  liveDirectorRefs: LiveDirectorOriginRef[]
  musicProjectId: string | null
  channelId: string | null
}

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
const safe = <T>(fn: () => T): T | null => { try { return fn() ?? null } catch { return null } }
function getSaved<T>(key: string): T | null {
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined
  return row ? JSON.parse(row.value) as T : null
}
function save(key: string, value: unknown) {
  const db = getDb()
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value))
  db.persist()
}
function effectiveEditorDuration(p: EditorProject): number {
  return Math.max(Number(p.duration) || 0, timelineDuration(p.timeline))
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
function readLiveDirectorOriginRefs(musicProjectId: string | null): LiveDirectorOriginRef[] {
  if (!musicProjectId) return []
  return safe(() => {
    const file = path.join(getUserDataPath(), 'live-director', `${musicProjectId}.json`)
    if (!fs.existsSync(file)) return []
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { references?: unknown }
    if (!Array.isArray(parsed?.references)) return []
    const out: LiveDirectorOriginRef[] = []
    for (const item of parsed.references) {
      if (!item || typeof item !== 'object') continue
      const r = item as Record<string, unknown>
      const filePath = typeof r.filePath === 'string' ? r.filePath.trim() : ''
      const role = typeof r.role === 'string' ? r.role.trim() : ''
      if (!filePath || !role) continue
      out.push({
        id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : path.basename(filePath),
        role,
        label: typeof r.label === 'string' && r.label.trim() ? r.label.trim() : role,
        filePath,
        approved: r.approved === true,
      })
    }
    return out
  }) ?? []
}
function resolveEditorOrigin(p: EditorProject, owner: string): EditorOriginContext {
  const run = safe(() => resolveLinkedProductionRun(p, owner))
  const preview = safe(() => previewOriginForEditor(p.id))
  const musicProjectId = p.musicProjectId?.trim() || preview?.sourceProjectId || run?.projectId || null
  const music = musicProjectId ? safe(() => projectRepository.get(musicProjectId)) : null
  const channelId = p.channelId?.trim() || preview?.sourceChannelId || music?.channelId || null
  const liveDirectorRefs = readLiveDirectorOriginRefs(musicProjectId)
  const kind: EditorOriginContext['kind'] = preview
    ? preview.kind
    : run
      ? 'ai_studio'
      : liveDirectorRefs.length > 0
        ? 'live_director'
        : musicProjectId
          ? 'music_project'
          : 'standalone'
  return { kind, run, preview, liveDirectorRefs, musicProjectId, channelId }
}
function remoteBinding(p: EditorProject, owner: string) {
  return safe(() => resolveProductionFlowProject(resolveLinkedProductionRun(p, owner), p))
}
function remoteIds(id: string) {
  return [...new Set(flowVideoRepository.listBatches(id).flatMap(b => b.flowProjectId?.trim() ? [b.flowProjectId.trim()] : []))]
}
function remoteInfoFromProjectBatches(projectId: string, source: string): ResolvedRemoteInfo | null {
  const batches = safe(() => flowVideoRepository.listBatches(projectId)) ?? []
  const ids = [...new Set(batches.map(b => b.flowProjectId?.trim()).filter((x): x is string => Boolean(x)))]
  if (ids.length !== 1) return null
  const id = ids[0]!
  const title = batches.find(b => b.flowProjectId?.trim() === id && b.flowProjectTitle?.trim())?.flowProjectTitle?.trim() || null
  return { id, title, url: buildFlowProjectUrl(id)!, source }
}
function resolveRemoteInfo(p: EditorProject, owner: string, linkedFlowId: string | null, origin?: EditorOriginContext): ResolvedRemoteInfo | null {
  const ctx = origin ?? resolveEditorOrigin(p, owner)
  if (linkedFlowId) {
    const linkedBatches = remoteInfoFromProjectBatches(linkedFlowId, 'linked_flow_batch')
    if (linkedBatches) return linkedBatches
  }
  const prodRemote = remoteBinding(p, owner)
  if (prodRemote?.id?.trim()) {
    return { id: prodRemote.id.trim(), title: prodRemote.title ?? null, url: prodRemote.url, source: 'production_dossier' }
  }
  if (ctx.preview?.flowProjectId && ctx.preview.flowProjectId !== linkedFlowId) {
    const previewRemote = remoteInfoFromProjectBatches(ctx.preview.flowProjectId, 'atlas_preview_flow')
    if (previewRemote) return previewRemote
  }
  if (ctx.musicProjectId && ctx.musicProjectId !== linkedFlowId) {
    const musicRemote = remoteInfoFromProjectBatches(ctx.musicProjectId, 'music_project_flow')
    if (musicRemote) return musicRemote
  }
  const bindingKeys = [ctx.run?.id, ctx.musicProjectId, p.id].filter((k): k is string => Boolean(k))
  for (const key of bindingKeys) {
    const binding = safe(() => persistentProductionQueueStore.getFlowProjectBinding(key))
    if (binding?.flowProjectId?.trim()) {
      const id = binding.flowProjectId.trim()
      return {
        id,
        title: binding.flowProjectTitle?.trim() || null,
        url: binding.flowProjectUrl?.trim() || buildFlowProjectUrl(id)!,
        source: 'canonical_binding',
      }
    }
  }
  return null
}
function canonicalBindingKey(p: EditorProject, origin: EditorOriginContext): string {
  return origin.run?.id || origin.musicProjectId || p.id
}
function sameProductionLocalFlowIds(flowId: string, origin: EditorOriginContext): string[] {
  const ids = new Set<string>([flowId])
  if (origin.preview?.flowProjectId?.trim()) ids.add(origin.preview.flowProjectId.trim())
  if (origin.musicProjectId?.trim()) {
    ids.add(origin.musicProjectId.trim())
    const musicLink = safe(() => readProductionFlowLink(origin.musicProjectId!))
    if (musicLink?.trim()) ids.add(musicLink.trim())
    if (!origin.preview) {
      const musicPreviewFlows = safe(() => previewFlowProjectIdsForMusic(origin.musicProjectId!)) ?? []
      if (musicPreviewFlows.length === 1) ids.add(musicPreviewFlows[0]!)
    }
  }
  return [...ids]
}
function sameProductionBindingKeys(p: EditorProject, origin: EditorOriginContext): Set<string> {
  const keys = new Set<string>([p.id])
  if (origin.run?.id?.trim()) keys.add(origin.run.id.trim())
  if (origin.musicProjectId?.trim()) keys.add(origin.musicProjectId.trim())
  if (origin.preview?.previewId?.trim()) {
    keys.add(origin.preview.previewId.trim())
    for (const editorId of safe(() => previewDeliveredEditorIds(origin.preview!.previewId)) ?? []) {
      if (editorId.trim()) keys.add(editorId.trim())
    }
  }
  if (origin.preview?.flowProjectId?.trim()) keys.add(origin.preview.flowProjectId.trim())
  return keys
}
function isCanonicalBindingSameProduction(
  binding: { runId: string; projectId: string },
  origin: EditorOriginContext,
  sameKeys: ReadonlySet<string>,
): boolean {
  if (sameKeys.has(binding.runId)) return true
  if (origin.musicProjectId && binding.projectId === origin.musicProjectId) return true
  return false
}
function persistAllBindings(p: EditorProject, owner: string, origin: EditorOriginContext, flowId: string, remote?: { id: string; title?: string | null } | null) {
  save(LINK + p.id, flowId)
  if (p.musicProjectId && projectRepository.get(p.musicProjectId)?.workspace !== 'flow') {
    safe(() => {
      if (!readProductionFlowLink(p.musicProjectId!) && canLinkProductionFlow(p.musicProjectId!, flowId)) {
        productionCenterRepository.mutate(p.musicProjectId!, { kind: 'link_flow', flowProjectId: flowId })
      }
    })
  }
  if (remote?.id?.trim()) {
    safe(() => {
      const cleanRemoteId = remote.id.trim()
      const defaultKey = canonicalBindingKey(p, origin)
      const sameKeys = sameProductionBindingKeys(p, origin)
      const existingBindings = typeof persistentProductionQueueStore.listBindingsForFlowProject === 'function'
        ? (safe(() => persistentProductionQueueStore.listBindingsForFlowProject(cleanRemoteId)) ?? [])
        : []
      const allExistingSameProduction =
        existingBindings.length > 0 &&
        existingBindings.every((b) => isCanonicalBindingSameProduction(b, origin, sameKeys))
      const targetRunId =
        allExistingSameProduction && !existingBindings.some((b) => b.runId === defaultKey)
          ? existingBindings[0]!.runId
          : defaultKey
      recordCanonicalFlowProjectBinding({
        runId: targetRunId,
        projectId: origin.musicProjectId || p.id,
        ownerUserId: owner,
        flowProjectId: cleanRemoteId,
        flowProjectTitle: remote.title ?? null,
        reason: 'editor_atlas_flow_bound',
      })
    })
  }
}
function findLink(p: EditorProject, owner: string, origin?: EditorOriginContext): string | null {
  const ctx = origin ?? resolveEditorOrigin(p, owner)
  const saved = getSaved<string>(LINK + p.id)
  if (saved && projectRepository.get(saved)?.workspace === 'flow' && (!p.musicProjectId || projectRepository.get(p.musicProjectId)?.workspace === 'flow' || canLinkProductionFlow(p.musicProjectId, saved))) return saved
  const musicId = ctx.musicProjectId
  const canonical = musicId ? readProductionFlowLink(musicId) : null
  if (canonical) return canonical
  const music = musicId ? projectRepository.get(musicId) : null
  if (music?.workspace === 'flow') return music.id
  if (ctx.preview?.flowProjectId) {
    const previewFlow = projectRepository.get(ctx.preview.flowProjectId)
    if (previewFlow?.workspace === 'flow' && (!music || canLinkProductionFlow(music.id, previewFlow.id))) {
      return previewFlow.id
    }
  }
  const remote = resolveRemoteInfo(p, owner, null, ctx)
  const projects = projectRepository.list({ workspace: 'flow' }).filter(item => !music || canLinkProductionFlow(music.id, item.id))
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
  reconciliationRequired: s.jobs.some(j => j.reconciliationRequired),
  assets: s.assets.map(a => ({ id: a.id, kind: a.kind, approval: a.approvalStatus, selected: a.id === selectedAsset(s)?.id, exists: fs.existsSync(a.filePath) })),
})
function batchSummary(b: FlowVideoBatch) {
  const scenes = b.scenes.map(sceneSummary)
  const completedCount = b.scenes.filter(s => s.status === 'completed').length
  const failedCount = b.scenes.filter(s => s.status === 'failed').length
  const pendingCount = b.scenes.filter(s => ['draft', 'queued', 'generating_image', 'generating_video', 'waiting_image_approval', 'paused'].includes(s.status)).length
  const reconciliationRequiredCount = b.scenes.filter(s => s.jobs.some(j => j.reconciliationRequired)).length
  const resumableSceneIds = b.scenes
    .filter(s => ['draft', 'paused', 'failed', 'cancelled'].includes(s.status) && !s.activeJobId && !s.jobs.some(j => j.reconciliationRequired))
    .map(s => s.id)
  return {
    id: b.id, title: b.title, status: b.status,
    flowProjectMode: b.flowProjectMode ?? 'unspecified',
    flowProjectId: b.flowProjectId ?? null,
    flowProjectTitle: b.flowProjectTitle ?? null,
    completedCount, failedCount, pendingCount, reconciliationRequiredCount, resumableSceneIds,
    scenes,
  }
}
const refSummary = (r: FlowProjectImageItem) => ({ id: r.id, name: r.name, tag: r.tagKey, origin: r.origin, kind: r.type, approval: r.approvalStatus, reusable: r.reusable, exists: r.exists, uploadAuthorized: r.uploadRightsConsented === true })

function defaultTagForRole(role: FlowImageRefType): string {
  switch (role) {
    case 'cenario': return 'cenario'
    case 'cantor': return 'cantor'
    case 'banda': return 'banda'
    case 'microfone': return 'microfone'
    case 'personagem': return 'personagem'
    case 'objeto': return 'objeto'
    default: return 'referencia'
  }
}
function mapAiStudioNodeToRole(node: { nodeKind?: string | null; chainKind?: string | null; bracketTag?: string | null; label?: string | null }): { type: FlowImageRefType; tagKey: string } {
  const kind = String(node.nodeKind ?? '').toLowerCase()
  const chain = String(node.chainKind ?? '').toLowerCase()
  const bracket = node.bracketTag ? normalizeFlowTagName(node.bracketTag.replace(/^\[|\]$/g, '')) : ''
  if (kind.includes('singer') || kind.includes('character_sheet') || chain === 'singer_chain' || bracket === 'cantor') {
    return { type: 'cantor', tagKey: bracket || 'cantor' }
  }
  if (kind.includes('band') || chain === 'band_chain' || bracket === 'banda') {
    return { type: 'banda', tagKey: bracket || 'banda' }
  }
  if (kind.includes('scenario') || kind.includes('stage') || kind.includes('venue') || kind.includes('environment') || kind.includes('location') || chain === 'scenario_chain' || ['cenario', 'palco', 'stage', 'venue'].includes(bracket)) {
    return { type: 'cenario', tagKey: bracket || 'cenario' }
  }
  if (kind.includes('microphone') || bracket === 'microfone') {
    return { type: 'microfone', tagKey: 'microfone' }
  }
  const inferred = inferRefTypeFromText(bracket || node.label || kind)
  return { type: inferred, tagKey: bracket || defaultTagForRole(inferred) }
}
function isValidImageFile(filePath: string): boolean {
  try {
    if (!filePath || !path.isAbsolute(filePath)) return false
    if (!VALID_IMAGE_EXTS.has(path.extname(filePath).toLowerCase())) return false
    const st = fs.statSync(filePath)
    return st.isFile() && st.size > 0
  } catch {
    return false
  }
}
function upsertFlowTagSafe(projectId: string, tagKey: string | null, label: string, localPath: string) {
  if (!tagKey || typeof flowStudioRepository.upsertTag !== 'function') return
  safe(() => {
    const existing = flowStudioRepository.listTags(projectId).find(t => t.normalizedName === tagKey)
    const merged = new Map((existing?.imagePaths ?? []).map(fp => [path.resolve(fp).toLowerCase(), fp]))
    const resolved = path.resolve(localPath)
    if (!merged.has(resolved.toLowerCase())) merged.set(resolved.toLowerCase(), resolved)
    if (!existing || merged.size !== existing.imagePaths.length) {
      flowStudioRepository.upsertTag({ projectId, name: existing?.name ?? label, alias: existing?.alias, imagePaths: [...merged.values()] })
    }
  })
}

/**
 * Recupera automaticamente referências já cadastradas no projeto original (Atlas Preview,
 * Clipe com IA / Bíblia Visual, Live Director, projeto musical e perfil oficial do artista)
 * para o projeto Flow vinculado. Nunca sobrescreve rejeições ou revogações manuais.
 */
function recoverOriginalProjectReferences(
  p: EditorProject,
  flow: { id: string },
  owner: string,
  origin?: EditorOriginContext,
): { images: FlowProjectImageItem[]; recoveredCount: number; sourcesUsed: string[] } {
  const ctx = origin ?? resolveEditorOrigin(p, owner)
  const initial = safe(() => flowImagesRegistry.syncProjectImagesIfStale(flow.id, 0))
    ?? safe(() => flowImagesRegistry.listProjectImages(flow.id))
    ?? []
  if (typeof flowImagesRegistry.registerImage !== 'function') {
    return { images: initial, recoveredCount: 0, sourcesUsed: [] }
  }
  const byPath = new Map<string, FlowProjectImageItem>()
  for (const item of initial) {
    if (item.localPath) byPath.set(path.resolve(item.localPath).toLowerCase(), item)
  }
  let recoveredCount = 0
  const sourcesUsed = new Set<string>()
  const tryRegister = (entry: {
    localPath: string
    name: string
    tagKey: string | null
    type: FlowImageRefType
    origin: FlowProjectImageItem['origin']
    uploadRightsConsented: boolean
    sourceLabel: string
  }) => {
    if (!isValidImageFile(entry.localPath)) return
    const resolved = path.resolve(entry.localPath)
    const key = resolved.toLowerCase()
    const existing = byPath.get(key)
    // Nunca reativa uma referência rejeitada nem burla revogação de consentimento já registrada.
    if (existing) return
    const created = safe(() => flowImagesRegistry.registerImage({
      projectId: flow.id,
      localPath: resolved,
      name: entry.name,
      tagKey: entry.tagKey,
      type: entry.type,
      origin: entry.origin,
      approvalStatus: 'approved',
      reusable: true,
      uploadRightsConsented: entry.uploadRightsConsented,
    }))
    if (created) {
      byPath.set(key, created)
      upsertFlowTagSafe(flow.id, entry.tagKey, entry.tagKey || entry.name, resolved)
      recoveredCount += 1
      sourcesUsed.add(entry.sourceLabel)
    }
  }

  // 1) Atlas Preview (clipe ou show)
  if (ctx.preview) {
    const superseded = new Set(ctx.preview.supersededReferenceIds)
    for (const r of ctx.preview.references) {
      if (superseded.has(r.id)) continue
      const mapped = r.role === 'singer'
        ? { type: 'cantor' as const, tagKey: 'cantor' }
        : r.role === 'band'
          ? { type: 'banda' as const, tagKey: 'banda' }
          : r.role === 'stage' || r.role === 'camera'
            ? { type: 'cenario' as const, tagKey: 'cenario' }
            : { type: 'objeto' as const, tagKey: normalizeFlowTagName(r.name) || 'objeto' }
      tryRegister({
        localPath: r.path,
        name: r.name,
        tagKey: mapped.tagKey,
        type: mapped.type,
        origin: 'project_folder',
        uploadRightsConsented: true,
        sourceLabel: ctx.preview.kind,
      })
    }
    if (ctx.preview.flowProjectId && ctx.preview.flowProjectId !== flow.id) {
      const previewFlowImgs = safe(() => flowImagesRegistry.listProjectImages(ctx.preview!.flowProjectId!)) ?? []
      for (const img of previewFlowImgs) {
        if (!img.exists || img.approvalStatus !== 'approved' || !img.reusable || !img.uploadRightsConsented) continue
        tryRegister({
          localPath: img.localPath,
          name: img.name,
          tagKey: img.tagKey,
          type: img.type,
          origin: img.origin,
          uploadRightsConsented: true,
          sourceLabel: 'atlas_preview_flow',
        })
      }
    }
  }

  // 2) Clipe com IA (Visual Dependency Graph + frames aprovados)
  if (ctx.run && typeof aiStudioRepository.getVisualDependencyGraph === 'function') {
    const graphWrap = safe(() => aiStudioRepository.getVisualDependencyGraph(ctx.run!.id, ctx.run!.ownerUserId))
    if (graphWrap?.graph?.nodes) {
      for (const node of Object.values(graphWrap.graph.nodes)) {
        if (node.status === 'rejected') continue
        const approved =
          node.status === 'approved' ||
          node.status === 'permanent_registered' ||
          Boolean(node.visuallyApprovedByHuman) ||
          Boolean(node.lockedForProduction)
        if (!approved || !node.currentLocalPath?.trim()) continue
        const mapped = mapAiStudioNodeToRole(node)
        tryRegister({
          localPath: node.currentLocalPath,
          name: node.label || node.refId,
          tagKey: mapped.tagKey,
          type: mapped.type,
          origin: 'flow_tag',
          uploadRightsConsented: true,
          sourceLabel: 'ai_studio_graph',
        })
      }
    }
  }

  // 3) Live Director
  for (const ref of ctx.liveDirectorRefs) {
    if (!ref.approved) continue
    const mapped = ref.role === 'singer'
      ? { type: 'cantor' as const, tagKey: 'cantor' }
      : ref.role === 'co_singer'
        ? { type: 'cantor' as const, tagKey: 'cantor_2' }
        : ref.role === 'band'
          ? { type: 'banda' as const, tagKey: 'banda' }
          : ref.role === 'venue' || ref.role === 'stage'
            ? { type: 'cenario' as const, tagKey: 'cenario' }
            : ref.role === 'microphone'
              ? { type: 'microfone' as const, tagKey: 'microfone' }
              : { type: 'objeto' as const, tagKey: normalizeFlowTagName(ref.label) || 'objeto' }
    tryRegister({
      localPath: ref.filePath,
      name: ref.label,
      tagKey: mapped.tagKey,
      type: mapped.type,
      origin: 'flow_tag',
      uploadRightsConsented: true,
      sourceLabel: 'live_director',
    })
  }

  // 4) Projeto musical de origem (flow_images_meta já autorizado + lipsync_refs ativas)
  if (ctx.musicProjectId && ctx.musicProjectId !== flow.id) {
    const musicImgs = safe(() => flowImagesRegistry.listProjectImages(ctx.musicProjectId!)) ?? []
    for (const img of musicImgs) {
      if (!img.exists || img.approvalStatus !== 'approved' || !img.reusable || !img.uploadRightsConsented) continue
      tryRegister({
        localPath: img.localPath,
        name: img.name,
        tagKey: img.tagKey,
        type: img.type,
        origin: img.origin,
        uploadRightsConsented: true,
        sourceLabel: 'music_project_flow',
      })
    }
    const lipRefs = safe(() => lipSyncRefRepository.list({ projectId: ctx.musicProjectId!, status: 'active' })) ?? []
    for (const lr of lipRefs) {
      if (!lr.imagePath?.trim()) continue
      const refType: FlowImageRefType = lr.subject === 'band' ? 'banda' : 'cantor'
      tryRegister({
        localPath: lr.imagePath,
        name: lr.label?.trim() || path.basename(lr.imagePath),
        tagKey: refType,
        type: refType,
        origin: 'lipsync_ref',
        uploadRightsConsented: true,
        sourceLabel: 'lipsync_refs',
      })
    }
  }

  // 5) Perfil oficial do artista (fallback apenas se cantor/banda ainda não tiverem Look próprio do projeto)
  if (ctx.channelId && typeof aiStudioRepository.getArtistProfileByChannel === 'function') {
    const currentList = [...byPath.values()]
    const hasSinger = currentList.some(r => r.exists && r.approvalStatus === 'approved' && r.uploadRightsConsented && (r.type === 'cantor' || r.tagKey === 'cantor'))
    const hasBand = currentList.some(r => r.exists && r.approvalStatus === 'approved' && r.uploadRightsConsented && (r.type === 'banda' || r.tagKey === 'banda'))
    if (!hasSinger || !hasBand) {
      const profile = safe(() => aiStudioRepository.getArtistProfileByChannel(ctx.channelId!, owner))
      if (profile) {
        if (!hasSinger && profile.permanentCharacterSheetPath?.trim()) {
          tryRegister({
            localPath: profile.permanentCharacterSheetPath,
            name: `${profile.stageName || 'Artista'} · CharacterSheet Oficial`,
            tagKey: 'cantor',
            type: 'cantor',
            origin: 'flow_tag',
            uploadRightsConsented: true,
            sourceLabel: 'artist_profile',
          })
        }
        if (!hasBand && profile.permanentBandSheetPath?.trim()) {
          tryRegister({
            localPath: profile.permanentBandSheetPath,
            name: `${profile.stageName || 'Banda'} · BandSheet Oficial`,
            tagKey: 'banda',
            type: 'banda',
            origin: 'flow_tag',
            uploadRightsConsented: true,
            sourceLabel: 'artist_profile',
          })
        }
      }
    }
  }

  const finalImages = recoveredCount > 0
    ? (safe(() => flowImagesRegistry.listProjectImages(flow.id)) ?? [...byPath.values()])
    : initial
  return { images: finalImages, recoveredCount, sourcesUsed: [...sourcesUsed] }
}

function summarizeReferences(images: FlowProjectImageItem[]) {
  const usable = images.filter(r => r.exists && r.approvalStatus === 'approved' && r.reusable && r.uploadRightsConsented === true)
  const hasScenario = usable.some(isScenario)
  const hasSinger = usable.some(r => r.type === 'cantor' || r.tagKey === 'cantor')
  const hasBand = usable.some(r => r.type === 'banda' || r.tagKey === 'banda')
  const needsConsentIds = images.filter(r => r.exists && r.approvalStatus === 'approved' && r.reusable && !r.uploadRightsConsented).map(r => r.id)
  const missingRoles = [
    ...(!hasScenario ? ['cenario'] : []),
    ...(!hasSinger ? ['cantor'] : []),
    ...(!hasBand ? ['banda'] : []),
  ]
  return {
    total: images.length,
    authorized: usable.length,
    hasScenario,
    hasSinger,
    hasBand,
    missingRoles,
    needsConsentIds,
  }
}

function listTimelineReferenceCandidates(p: EditorProject) {
  const assets = safe(() => typeof editorRepository.listAssets === 'function' ? editorRepository.listAssets(p.id) : []) ?? []
  return assets
    .filter(a => (a.kind === 'video' || a.kind === 'image') && a.sourcePath && fs.existsSync(a.sourcePath))
    .slice(0, 30)
    .map(a => {
      const clip = p.timeline.clips.find(c => c.assetId === a.id)
      return {
        assetId: a.id,
        name: a.name,
        kind: a.kind,
        durationSec: a.duration,
        timelineStartSec: clip ? Number(clip.start.toFixed(2)) : null,
      }
    })
}

async function ensureAndPersistRemoteBinding(
  p: EditorProject,
  flow: { id: string; name: string },
  owner: string,
  origin: EditorOriginContext,
  opts: { explicitRemoteId?: string | null; title?: string | null } = {},
): Promise<{
  remote: ResolvedRemoteInfo | null
  remoteStatus: 'linked' | 'deferred' | 'provider_unavailable'
  remoteCreated: boolean
  message?: string
}> {
  const discovered = resolveRemoteInfo(p, owner, flow.id, origin)
  const explicitId = opts.explicitRemoteId?.trim() || null
  if (discovered && explicitId && discovered.id !== explicitId) {
    throw new Error(`Esta produção já está vinculada ao projeto remoto ${discovered.id}. Não é permitido trocar o vínculo ativo.`)
  }
  const desiredRemoteId = explicitId || discovered?.id || null
  const desiredTitle = opts.title?.trim() || discovered?.title || flow.name || p.name
  const bindingKey = canonicalBindingKey(p, origin)

  if (typeof flowVideoQueueService.ensureRemoteFlowProject === 'function') {
    const sameLocalFlowIds = sameProductionLocalFlowIds(flow.id, origin)
    const sameKeys = sameProductionBindingKeys(p, origin)
    const res: EnsureRemoteFlowProjectResult = await flowVideoQueueService.ensureRemoteFlowProject(flow.id, {
      title: desiredTitle,
      remoteFlowProjectId: desiredRemoteId,
      remoteFlowProjectTitle: discovered?.title ?? desiredTitle,
      sameProductionLocalProjectIds: sameLocalFlowIds,
      isRemoteIdBoundElsewhere: (candidateId) => {
        const bindings = typeof persistentProductionQueueStore.listBindingsForFlowProject === 'function'
          ? (safe(() => persistentProductionQueueStore.listBindingsForFlowProject(candidateId)) ?? [])
          : []
        if (bindings.length > 0) {
          return bindings.some((b) => !isCanonicalBindingSameProduction(b, origin, sameKeys))
        }
        const conflict = safe(() => persistentProductionQueueStore.findOtherRunBoundToFlowProject(candidateId, bindingKey))
        return Boolean(conflict && !isCanonicalBindingSameProduction(conflict, origin, sameKeys))
      },
    })
    if (res.status === 'conflict' || res.status === 'review') {
      throw new Error(res.message)
    }
    if (res.status === 'linked') {
      const remote: ResolvedRemoteInfo = {
        id: res.flowProjectId,
        title: res.flowProjectTitle ?? desiredTitle,
        url: buildFlowProjectUrl(res.flowProjectId)!,
        source: res.source,
      }
      persistAllBindings(p, owner, origin, flow.id, remote)
      return { remote, remoteStatus: 'linked', remoteCreated: res.created }
    }
    persistAllBindings(p, owner, origin, flow.id, discovered)
    return {
      remote: discovered,
      remoteStatus: res.status === 'provider_unavailable' ? 'provider_unavailable' : 'deferred',
      remoteCreated: false,
      message: res.message,
    }
  }

  persistAllBindings(p, owner, origin, flow.id, discovered)
  return {
    remote: discovered,
    remoteStatus: discovered ? 'linked' : 'deferred',
    remoteCreated: false,
  }
}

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
function parseRegisterAsReference(raw: unknown, mode: SceneSpec['mode']): RegisterAsReferenceSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (mode !== 'image_only') throw new Error('registerAsReference só é permitido em cenas mode="image_only".')
  const obj = raw as Json
  const role = str(obj.role) as FlowImageRefType
  if (!ALLOWED_REF_ROLES.has(role)) throw new Error('registerAsReference.role inválido. Use: cenario, cantor, banda, microfone, personagem ou objeto.')
  const tagKey = normalizeFlowTagName(str(obj.tagKey)) || defaultTagForRole(role)
  const name = str(obj.name).slice(0, 120) || `Referência · ${tagKey}`
  return { role, name, tagKey }
}
function resolveSpecs(raw: unknown, c: FlowProviderCapabilities, images: FlowProjectImageItem[], p: EditorProject, batches: FlowVideoBatch[]): SceneSpec[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100) throw new Error('Envie de 1 a 100 cenas por chamada.')
  const available = images.filter(r => r.exists && r.approvalStatus === 'approved' && r.reusable && r.uploadRightsConsented === true)
  const ids = new Set(available.map(r => r.id))
  const totalDuration = effectiveEditorDuration(p)
  return raw.map(value => {
    const v = asObj(value)
    const mode = v.mode === 'image_only' || v.mode === 'image_then_animate' ? v.mode : v.mode === 'direct_video' ? v.mode : null
    if (!mode) throw new Error('Modo de cena inválido.')
    const sceneContext = v.sceneContext
    if (sceneContext !== 'performance' && sceneContext !== 'audience' && sceneContext !== 'venue' && sceneContext !== 'independent') throw new Error('Informe sceneContext: performance, audience, venue ou independent (outro local).')
    const registerAsReference = parseRegisterAsReference(v.registerAsReference, mode)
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
    const isScenarioBootstrap = mode === 'image_only' && registerAsReference?.role === 'cenario'
    if (sameVenue && !isScenarioBootstrap) {
      if (!scenarios.length) throw new Error('Cadastre uma referência de cenário aprovada e autorizada no Atlas Flow deste projeto antes de gerar cenas do mesmo local. Você pode usar atlas_flow_ref (action="recover" ou "from_timeline") ou gerar primeiro a referência de cenário em image_only com registerAsReference={role:"cenario"} (0 créditos).')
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
      if (!finite(v.startSec) || !Number.isFinite(durationSec) || startSec < 0 || durationSec <= 0 || startSec + durationSec > totalDuration + 0.001) throw new Error('Posição deve caber na timeline atual, sem estender o áudio master.')
      placement = { startSec, durationSec }
    }
    const referenceFingerprints = available.filter(r => referenceIds.includes(r.id) || r.id === startImageId)
      .sort((a,b) => a.id.localeCompare(b.id)).map(r => [r.id, r.fileHash, r.localPath] as [string, string | null, string])
    return {
      mode, sceneContext, imagePrompt, videoPrompt, referenceIds, startImageId, settings, placement, referenceFingerprints,
      ...(registerAsReference ? { registerAsReference } : {}),
    }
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
function isOverlayVideoTrack(tl: ReturnType<typeof normalizeTimeline>, track: ReturnType<typeof makeTrack>) {
  if (/overlay|t[íi]tulo|legenda|cr[ée]dito|watermark/i.test(track.name)) return true
  const trackClips = tl.clips.filter(c => c.trackId === track.id)
  return trackClips.length > 0 && trackClips.every(c => c.creativeMeta?.origin === 'creative_code_lab' || c.creativeMeta?.origin === 'hyperframes')
}
/** Never overwrites existing clips; preserves LipSync, audio, and subtitles; provenance makes crash recovery idempotent. */
export function placeAtlasFlowClip(p: EditorProject, assetId: string, kind: 'image' | 'video', duration: number, placement: Placement, sourceId: string) {
  const tl = normalizeTimeline(structuredClone(p.timeline))
  const prior = tl.clips.find(c => c.creativeMeta?.provenanceId === sourceId)
  if (prior) return { timeline: tl, clipId: prior.id }
  const totalDuration = effectiveEditorDuration(p)
  const length = Math.min(placement.durationSec, kind === 'video' ? duration : placement.durationSec, totalDuration - placement.startSec)
  if (!Number.isFinite(length) || length <= 0 || placement.startSec < 0 || placement.startSec + placement.durationSec > totalDuration + 0.001) throw new Error('A timeline mudou; mídia importada, posição não aplicada.')
  const overlaps = (trackId: string) => tl.clips.some(c => c.trackId === trackId && c.start < placement.startSec + length && clipEnd(c) > placement.startSec)
  let track = tl.tracks.find(t => t.kind === 'video' && t.name === TRACK && !t.locked && !t.hidden && !overlaps(t.id))
  if (!track) {
    track = makeTrack('video', TRACK); track.muted = true
    // Mantém legendas/textos e overlays gráficos (Code Lab/títulos) acima, e o B-roll acima das faixas base/LipSync.
    const baseVideoIdx = tl.tracks.findIndex(t => t.kind === 'video' && !isOverlayVideoTrack(tl, t))
    const fallbackIdx = tl.tracks.findIndex(t => t.kind === 'video')
    const insertAt = baseVideoIdx >= 0 ? baseVideoIdx : (fallbackIdx >= 0 ? fallbackIdx : tl.tracks.length)
    tl.tracks.splice(insertAt, 0, track)
  }
  const clip: EditorClip = { id:createEditorId(), assetId, trackId:track.id, start:placement.startSec, inPoint:0, outPoint:length,
    sourceDuration:kind === 'image' ? null : duration, volume:0, muted:true, fit:'cover', scale:1, opacity:1, fadeIn:0, fadeOut:0,
    effects:[], creativeMeta:{ origin:'flow_expansion', provenanceId:sourceId, recipeId:'atlas_flow_editor' },
    animation:{ ...EDITOR_DEFAULT_CLIP_ANIMATION }, role:'media', effectId:null, text:null }
  tl.clips.push(clip)
  return { timeline:tl, clipId:clip.id }
}
function persistPlacedClip(editorId: string, assetId: string, kind: 'image' | 'video', durationSec: number, placement: Placement, provenanceId: string): string {
  for (let attempt = 0; attempt < 2; attempt++) {
    const fresh = editorRepository.getProject(editorId)
    if (!fresh) throw new Error('Projeto do Editor removido.')
    const placed = placeAtlasFlowClip(fresh, assetId, kind, durationSec, placement, provenanceId)
    if (fresh.timeline.clips.some(c => c.id === placed.clipId)) return placed.clipId
    const updated = editorRepository.updateProject(fresh.id, {
      timeline: placed.timeline,
      ...(fresh.timelineVersion != null ? { expectedVersion: fresh.timelineVersion } : {}),
    })
    if (updated) return placed.clipId
  }
  throw new Error('Conflito de versão ao posicionar mídia na timeline; mídia importada na biblioteca.')
}

function registerGeneratedAsTypedReference(flowId: string, assetId: string, spec: RegisterAsReferenceSpec): FlowProjectImageItem {
  const registered = flowImagesRegistry.registerGeneratedAssetReference(flowId, assetId)
  const updated = typeof flowImagesRegistry.updateImageMeta === 'function'
    ? (flowImagesRegistry.updateImageMeta(registered.id, {
        type: spec.role,
        tagKey: spec.tagKey,
        name: spec.name,
        approvalStatus: 'approved',
        reusable: true,
        uploadRightsConsented: true,
      }) ?? registered)
    : registered
  upsertFlowTagSafe(flowId, spec.tagKey, spec.tagKey, updated.localPath)
  safe(() => flowVideoQueueService.scheduleReferencePrewarm?.(flowId))
  return updated
}

let reconciling = false
let notifyEditor: ((projectId: string, sceneNumber: number) => void) | undefined
/** Reconcile only our own persisted requests; never starts/restarts remote generation. */
export async function reconcileEditorAtlasFlow() {
  if (reconciling) return
  reconciling = true
  try {
    for (const { key, record:r } of requestRows()) {
      if (!r.sceneIds.length || r.sceneIds.every(id=>r.results[id]?.assetId || r.results[id]?.referenceId || r.results[id]?.error) || !editorRepository.getProject(r.editorId)) continue
      const batch = flowVideoRepository.getBatch(r.batchId)
      if (!batch || batch.projectId !== r.flowId) continue
      for (let i = 0; i < r.sceneIds.length; i++) {
        const scene = batch.scenes.find(s => s.id === r.sceneIds[i])
        const spec = r.specs[i]
        if (!scene || !spec || scene.status !== 'completed' || r.results[scene.id]?.assetId || r.results[scene.id]?.referenceId || r.results[scene.id]?.error) continue
        const asset = selectedAsset(scene)
        if (!asset || !fs.existsSync(asset.filePath)) continue
        if (asset.approvalStatus === 'pending' && scene.mode === 'image_only' && (spec.placement || spec.registerAsReference)) {
          try { await flowVideoQueueService.approveSceneImage(scene.id, asset.id) } catch { continue }
        } else if (asset.approvalStatus !== 'approved') continue
        try {
          const result: { assetId?: string; clipId?: string; referenceId?: string; error?: string } = {}
          if (spec.registerAsReference && asset.kind === 'generated_image') {
            const ref = registerGeneratedAsTypedReference(r.flowId, asset.id, spec.registerAsReference)
            result.referenceId = ref.id
          }
          if (!spec.registerAsReference || spec.placement) {
            const imported = await defaultUniversalAssetBridgeService.importToEditor({
              editorProjectId: r.editorId, filePath: asset.filePath,
              displayName: 'Atlas Flow · Cena ' + scene.sceneNumber,
              originKind: 'flow_expansion', provenanceId: asset.id, placeOnTimeline: null,
            })
            if (!imported.ok || !imported.assetId) throw new Error(imported.error || 'Importação recusada.')
            const latest = flowVideoRepository.getScene(scene.id)
            if (!latest || selectedAsset(latest)?.id !== asset.id || selectedAsset(latest)?.approvalStatus !== 'approved') continue
            result.assetId = imported.assetId
            if (spec.placement) {
              try {
                result.clipId = persistPlacedClip(r.editorId, imported.assetId, scene.mode === 'image_only' ? 'image' : 'video', imported.durationSec, spec.placement, asset.id)
              } catch (err) { result.error = String(err instanceof Error ? err.message : err) }
            }
          }
          r.results[scene.id] = result
          save(key, r)
          notifyEditor?.(r.editorId, scene.sceneNumber)
        } catch (err) {
          r.results[scene.id] = { error: err instanceof Error ? err.message : String(err) }
          save(key, r)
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

async function readPreviewThumbnailBlock(filePath: string): Promise<McpImageContentBlock | null> {
  try {
    const { nativeImage } = await import('electron')
    const img = nativeImage.createFromPath(filePath)
    if (!img.isEmpty()) {
      const size = img.getSize()
      const factor = Math.min(1, 768 / Math.max(size.width, size.height))
      const data = img.resize({ width: Math.max(1, Math.round(size.width * factor)), height: Math.max(1, Math.round(size.height * factor)) }).toJPEG(75).toString('base64')
      return { mimeType: 'image/jpeg', dataBase64: data }
    }
  } catch {
    /* ambiente sem Electron (ex.: testes Vitest) */
  }
  try {
    const buf = fs.readFileSync(filePath)
    if (buf.length > 0 && buf.length <= 1_500_000) {
      const ext = path.extname(filePath).toLowerCase()
      if (ext === '.jpg' || ext === '.jpeg') return { mimeType: 'image/jpeg', dataBase64: buf.toString('base64') }
      if (ext === '.png') return { mimeType: 'image/png', dataBase64: buf.toString('base64') }
    }
  } catch {
    /* opcional */
  }
  return null
}

async function captureReferenceFromTimelineAsset(
  p: EditorProject,
  flow: { id: string; projectFolderPath?: string | null },
  input: Json,
): Promise<{ ref: FlowProjectImageItem; preview: McpImageContentBlock | null }> {
  if (typeof flowImagesRegistry.registerImage !== 'function') {
    throw new Error('Registro de referências indisponível neste ambiente.')
  }
  const assetId = str(input.assetId)
  if (!assetId) throw new Error('Informe assetId pertencente a este projeto do Editor.')
  const role = str(input.role) as FlowImageRefType
  if (!ALLOWED_REF_ROLES.has(role)) throw new Error('Informe role: cenario, cantor, banda, microfone, personagem ou objeto.')
  const assets = safe(() => typeof editorRepository.listAssets === 'function' ? editorRepository.listAssets(p.id) : []) ?? []
  const asset = assets.find(a => a.id === assetId)
  if (!asset || !asset.sourcePath || !fs.existsSync(asset.sourcePath)) {
    throw new Error('Mídia não encontrada na biblioteca deste projeto do Editor.')
  }
  if (asset.kind !== 'video' && asset.kind !== 'image') {
    throw new Error('Apenas ativos de vídeo ou imagem do projeto podem gerar referência visual.')
  }
  const tagKey = normalizeFlowTagName(str(input.tagKey)) || defaultTagForRole(role)
  const name = str(input.name).slice(0, 120) || `Timeline · ${asset.name} (${tagKey})`
  const baseDir = flow.projectFolderPath && path.isAbsolute(flow.projectFolderPath)
    ? path.join(flow.projectFolderPath, 'editor-refs')
    : path.join(getUserDataPath(), 'editor-flow-refs', flow.id)
  fs.mkdirSync(baseDir, { recursive: true })

  let targetPath: string
  if (asset.kind === 'image') {
    const ext = path.extname(asset.sourcePath).toLowerCase()
    if (!VALID_IMAGE_EXTS.has(ext)) throw new Error('Formato de imagem incompatível para referência.')
    const hash = crypto.createHash('sha1').update(`${asset.id}:${asset.sourcePath}`).digest('hex').slice(0, 10)
    targetPath = path.join(baseDir, `ref-${tagKey}-${hash}${ext}`)
    fs.copyFileSync(asset.sourcePath, targetPath)
  } else {
    const clip = p.timeline.clips.find(c => c.assetId === asset.id)
    const fallbackSec = clip ? Math.max(0, clip.inPoint + Math.min(1, Math.max(0, clip.outPoint - clip.inPoint) / 2)) : Math.min(1, Math.max(0, (asset.duration || 2) / 2))
    const rawTime = finite(input.timeSec) ? Number(input.timeSec) : fallbackSec
    if (rawTime < 0) throw new Error('timeSec deve ser maior ou igual a zero.')
    const clampedSec = asset.duration > 0.1 ? Math.min(rawTime, Math.max(0, asset.duration - 0.05)) : rawTime
    const hash = crypto.createHash('sha1').update(`${asset.id}:${clampedSec.toFixed(3)}:${tagKey}`).digest('hex').slice(0, 10)
    targetPath = path.join(baseDir, `ref-${tagKey}-${hash}.png`)
    await runFfmpeg(['-y', '-ss', clampedSec.toFixed(3), '-i', asset.sourcePath, '-frames:v', '1', '-f', 'image2', targetPath], 30_000)
    if (!fs.existsSync(targetPath) || fs.statSync(targetPath).size < 64) {
      throw new Error('Não foi possível extrair um quadro válido deste vídeo.')
    }
    const sig = Buffer.alloc(8)
    const fd = fs.openSync(targetPath, 'r')
    try { fs.readSync(fd, sig, 0, 8, 0) } finally { fs.closeSync(fd) }
    if (sig[0] !== 0x89 || sig[1] !== 0x50 || sig[2] !== 0x4e || sig[3] !== 0x47) {
      throw new Error('O quadro extraído não é uma imagem PNG válida.')
    }
  }

  const ref = flowImagesRegistry.registerImage({
    projectId: flow.id,
    localPath: targetPath,
    name,
    tagKey,
    type: role,
    origin: 'project_folder',
    approvalStatus: 'approved',
    reusable: true,
    uploadRightsConsented: true,
  })
  const finalRef = typeof flowImagesRegistry.updateImageMeta === 'function' && (ref.type !== role || ref.tagKey !== tagKey || !ref.uploadRightsConsented)
    ? (flowImagesRegistry.updateImageMeta(ref.id, { type: role, tagKey, name, approvalStatus: 'approved', reusable: true, uploadRightsConsented: true }) ?? ref)
    : ref
  upsertFlowTagSafe(flow.id, tagKey, tagKey, targetPath)
  safe(() => flowVideoQueueService.scheduleReferencePrewarm?.(flow.id))
  const preview = await readPreviewThumbnailBlock(targetPath)
  return { ref: finalRef, preview }
}

const tool = (name:string, description:string, readOnly:boolean, properties:Json = {}, required:string[] = []): AtlasMcpToolDescriptor =>
  ({ name, description, readOnly, paidExternal:false, inputJsonSchema:{ type:'object', properties, required } })
const S={type:'string'}, N={type:'number'}
const REF_ROLES=['cenario','cantor','banda','microfone','personagem','objeto']
const registerRefSchema={
  type:'object',
  description:'Opcional (apenas em mode="image_only"): ao concluir a imagem, registra-a automaticamente como referência autorizada neste papel/tag (permite criar referência de cenário ausente em 0 créditos).',
  required:['role'],
  properties:{ role:{type:'string',enum:REF_ROLES}, name:S, tagKey:S },
}
const sceneSchema={type:'array',items:{type:'object',required:['mode','sceneContext'],properties:{
  mode:{type:'string',enum:['image_only','direct_video','image_then_animate']},
  sceneContext:{type:'string',enum:['performance','audience','venue','independent'],description:'Mesmo local: performance (cantor/músicos/banda/instrumentos), audience (plateia/fãs) ou venue (ambiente/detalhes do local). Independent somente para cenas fora desse local.'},
  imagePrompt:S,videoPrompt:S,imageModel:S,videoModel:S,referenceIds:{type:'array',items:S},startImageId:S,aspectRatio:S,durationSec:{type:'number',description:'Duração do vídeo gerado no Flow (em direct_video com referências/Ingredients o Veo 3.1 gera em 8s; use timelineDurationSec para recortar na timeline, ex.: 4s).'},startSec:N,timelineDurationSec:N,
  registerAsReference:registerRefSchema,
}}}
export const EDITOR_ATLAS_FLOW_TOOLS = [
  tool('atlas_flow_context','Consulta o Atlas Flow vinculado ao Editor: projeto remoto (flowProjectId), origem da produção, referências recuperadas/tags, modelos, lotes, cenas, ativos da timeline para captura de referência e downloads. Sem vínculo, retorna candidatos; jamais selecionar pelo nome sem evidência.',true),
  tool('atlas_flow_link','Vincula o projeto Atlas Flow correto por ID, cria um projeto local se inexistente (create=true) e estabelece/reutiliza automaticamente UM único projeto remoto no Google Flow (persistindo o vínculo e recuperando referências originais).',false,{projectId:S,create:{type:'boolean'},ensureRemote:{type:'boolean'},flowProjectId:S,flowProjectUrl:S,title:S}),
  tool('atlas_flow_ref','Gerencia referências locais (0 créditos) do projeto Atlas Flow vinculado: action="recover" recupera referências do projeto original/artista; action="from_timeline" captura um quadro limpo de um vídeo/imagem da timeline do projeto como referência visual (cenario/cantor/banda/objeto); action="tag" classifica papel/tag de uma referência já aprovada e autorizada.',false,{action:{type:'string',enum:['recover','from_timeline','tag']},assetId:S,timeSec:N,referenceId:S,role:{type:'string',enum:REF_ROLES},tagKey:S,name:S},['action']),
  tool('atlas_flow_plan','Salva um plano revisável de até 100 cenas no Atlas Flow sem gerar, enfileirar ou alterar a timeline. Mesmo local exige cenário aprovado (ou bootstrap image_only com registerAsReference.role="cenario"). Plateia/ambiente não recebem cantor/banda automaticamente. Use independent somente para outro local. A confirmação do usuário inicia o mesmo plano.',false,{scenes:sceneSchema},['scenes']),
  tool('atlas_flow_create','Cria e enfileira todas as cenas em UMA chamada no mesmo projeto remoto do Google Flow vinculado. Mesmo local exige cenário aprovado (ou gere primeiro a referência em image_only com registerAsReference.role="cenario"); referências explícitas por ID ou [tag]. Só modelos sem créditos. startSec+timelineDurationSec opcional: importa e insere o resultado mudo sem substituir clipes, preservando LipSync, áudio e legendas. Em modo de revisão use atlas_flow_plan.',false,{scenes:sceneSchema},['scenes']),
  tool('atlas_flow_status','Consulta cenas, status real do lote, flowProjectId e resultado da importação/posicionamento no Editor (reconciliando cenas recém-concluídas). batchId opcional: omitido lista todos os lotes do projeto vinculado. Não aguarde em loop.',true,{batchId:S}),
  tool('atlas_flow_preview','Vê a miniatura real de uma referência ou imagem de cena do projeto Flow vinculado, para avaliar continuidade antes de gerar/aprovar.',true,{referenceId:S,assetId:S}),
  tool('atlas_flow_review','Aprova/rejeita imagem de cena, registra uma imagem gerada como referência tipada (role/tagKey), tenta novamente uma cena falha (retry) ou retoma apenas cenas pendentes/pausadas/falhas de um lote (resume_batch) sem jamais regerar cenas já concluídas. Envios ficam limitados a zero créditos.',false,{action:{type:'string',enum:['approve','reject','use_ref','retry','resume_batch']},sceneId:S,assetId:S,batchId:S,role:{type:'string',enum:REF_ROLES},tagKey:S,name:S},['action']),
  tool('atlas_flow_import','Importa arquivo já gerado do projeto Flow vinculado na biblioteca do Editor pelo ID, sem repetir download; opcionalmente posiciona a mídia mudo por startSec/durationSec preservando LipSync, áudio e legendas.',false,{assetId:S,startSec:N,durationSec:N},['assetId']),
  tool('atlas_flow_download','Enfileira somente imagens restantes do lote vinculado, sem repetir arquivos. Conforme o plano/modelo, escolha saved, 2k ou 4k; as prévias selecionadas serão aprovadas quando autorizado pelo pedido. Vídeos já são baixados pela fila original.',false,{batchId:S,quality:{type:'string',enum:['saved','2k','4k']}},['batchId']),
]
export const EDITOR_ATLAS_FLOW_READ = EDITOR_ATLAS_FLOW_TOOLS.filter(t=>t.readOnly).map(t=>t.name)
export const EDITOR_ATLAS_FLOW_WRITE = EDITOR_ATLAS_FLOW_TOOLS.filter(t=>!t.readOnly).map(t=>t.name)

export async function executeEditorAtlasFlowTool(name:string, input:Json, auth?:ExecutionAuthContext):Promise<ToolResultEnvelope> {
  const requestId='eaf_'+crypto.randomUUID()
  const ok=(data:unknown,mcpImages?:McpImageContentBlock[]):ToolResultEnvelope=>({status:'ok',requestId,data,...(mcpImages?.length?{mcpImages}:{})})
  try {
    const p=projectForSession(input,auth), owner=auth!.authenticatedUserId
    const origin=resolveEditorOrigin(p,owner)
    if (name==='atlas_flow_context') {
      const id=findLink(p,owner,origin), remote=resolveRemoteInfo(p,owner,id,origin)
      const candidates=flowVideoQueueService.listProjectSummaries().map(x=>({id:x.projectId,name:x.name,flowProjectId:x.flowProjectId??null,channel:x.channelName}))
      const timelineReferenceCandidates=listTimelineReferenceCandidates(p)
      if (!id) {
        return ok({
          linked:null, remote,
          origin:{ kind:origin.kind, musicProjectId:origin.musicProjectId, runId:origin.run?.id??null, previewId:origin.preview?.previewId??null, channelId:origin.channelId },
          candidates, timelineReferenceCandidates,
          action:'Use atlas_flow_link com o projeto exato ou create=true (que já estabelece/reutiliza o projeto remoto único e recupera referências do projeto original).',
        })
      }
      const flow=localFlow(id)
      const recovered=recoverOriginalProjectReferences(p,flow,owner,origin)
      const freshRemote=resolveRemoteInfo(p,owner,id,origin)
      let caps:FlowProviderCapabilities|null=null
      try { caps=await flowVideoQueueService.getCapabilities() } catch { /* biblioteca segue consultável */ }
      const batches=flowVideoRepository.listBatches(id)
      return ok({
        linked:{
          id, name:flow.name, status:flow.flowStatus,
          flowProjectId:freshRemote?.id??null,
          flowProjectTitle:freshRemote?.title??null,
          flowProjectUrl:freshRemote?.url??null,
        },
        remote:freshRemote,
        origin:{ kind:origin.kind, musicProjectId:origin.musicProjectId, runId:origin.run?.id??null, previewId:origin.preview?.previewId??null, channelId:origin.channelId },
        provider:caps?{id:caps.providerId,connected:caps.connected,authenticated:caps.authenticated,maxRefs:caps.maxReferenceImages,plan:caps.credits?.planName??null,image:caps.image,directVideo:caps.directVideo,imageToVideo:caps.imageToVideo}:null,
        tags:flowStudioRepository.listTags(id).map(t=>({name:t.name,tag:t.normalizedName})),
        pendingPlan:getPendingEditorAtlasFlowPlan(p.id),
        references:recovered.images.map(refSummary),
        referenceSummary:summarizeReferences(recovered.images),
        recoveredReferencesCount:recovered.recoveredCount,
        timelineReferenceCandidates,
        batches:batches.map(batchSummary),
        downloads:flowVideoQueueService.listDownloadTasks(id),
        ...(!freshRemote ? { nextStep:'Chame atlas_flow_link para estabelecer e persistir o projeto remoto único no Google Flow antes de gerar cenas.' } : {}),
      })
    }
    if (name==='atlas_flow_link') {
      const existing=findLink(p,owner,origin), requested=str(input.projectId)
      const explicitRemoteId = extractFlowProjectIdFromText(str(input.flowProjectUrl) || str(input.flowProjectId)) || (str(input.flowProjectId) || null)
      const ensureRemote = input.ensureRemote !== false
      if (existing && requested && existing!==requested) throw new Error('O editor já está vinculado a outro projeto. Preserve o vínculo ativo.')
      let id=existing || requested
      let reused=Boolean(existing || requested)
      if (!existing) {
        const discoveredRemote=resolveRemoteInfo(p,owner,null,origin)
        if (id) {
          const chosen=localFlow(id)
          if(p.musicProjectId && projectRepository.get(p.musicProjectId)?.workspace !== 'flow' && !canLinkProductionFlow(p.musicProjectId,id)) throw new Error('O Flow não pertence a esta produção ou tem vínculo conflitante.')
          if (origin.channelId && chosen.channelId && origin.channelId!==chosen.channelId) throw new Error('O projeto escolhido pertence a outro artista.')
          const remotes=remoteIds(id)
          const expectedRemote=explicitRemoteId || discoveredRemote?.id || null
          if (expectedRemote && remotes.length && !remotes.includes(expectedRemote)) throw new Error('O projeto Flow escolhido não pertence ao vínculo remoto desta produção.')
          if (remotes.length>1) throw new Error('Projeto com múltiplos vínculos remotos: escolha um projeto inequívoco.')
        } else if (input.create===true) {
          if(p.musicProjectId && projectRepository.get(p.musicProjectId)?.workspace !== 'flow') assertProductionFlowCanCreate(p.musicProjectId)
          const expectedRemote=explicitRemoteId || discoveredRemote?.id || null
          if (expectedRemote && flowVideoQueueService.listProjectSummaries().some(x=>remoteIds(x.projectId).includes(expectedRemote))) {
            throw new Error('Já existe um projeto Atlas Flow para o vínculo remoto; selecione o ID correto.')
          }
          const musicProject = origin.musicProjectId ? safe(() => projectRepository.get(origin.musicProjectId!)) : null
          id=flowVideoQueueService.createFlowProject({
            name:str(input.title) || p.name,
            channelId:origin.channelId,
            projectFolderPath:musicProject?.projectFolderPath ?? null,
            flowProjectMode:expectedRemote ? 'existing' : 'create_new',
            flowProjectId:expectedRemote,
            flowProjectTitle:str(input.title) || discoveredRemote?.title || p.name,
          }).id
          reused=false
        } else throw new Error('Informe o ID do projeto existente ou create=true.')
      }
      const flow=localFlow(id)
      const remoteOutcome = ensureRemote
        ? await ensureAndPersistRemoteBinding(p, flow, owner, origin, { explicitRemoteId, title: str(input.title) || null })
        : (() => {
            const currentRemote = resolveRemoteInfo(p, owner, flow.id, origin)
            persistAllBindings(p, owner, origin, flow.id, currentRemote)
            return { remote: currentRemote, remoteStatus: (currentRemote ? 'linked' : 'deferred') as 'linked' | 'deferred', remoteCreated: false, message: undefined as string | undefined }
          })()
      const recovered = recoverOriginalProjectReferences(p, flow, owner, origin)
      return ok({
        projectId: id,
        reused,
        flowProjectId: remoteOutcome.remote?.id ?? null,
        flowProjectTitle: remoteOutcome.remote?.title ?? null,
        flowProjectUrl: remoteOutcome.remote?.url ?? null,
        remote: remoteOutcome.remote,
        remoteStatus: remoteOutcome.remoteStatus,
        remoteCreated: remoteOutcome.remoteCreated,
        ...(remoteOutcome.message ? { remoteMessage: remoteOutcome.message } : {}),
        recoveredReferencesCount: recovered.recoveredCount,
        recoveredFrom: recovered.sourcesUsed,
        references: recovered.images.map(refSummary),
        referenceSummary: summarizeReferences(recovered.images),
      })
    }
    const flow=bound(p,owner), batches=flowVideoRepository.listBatches(flow.id)
    if (name==='atlas_flow_ref') {
      const action=str(input.action)
      if (action==='recover') {
        const recovered=recoverOriginalProjectReferences(p,flow,owner,origin)
        const summary=summarizeReferences(recovered.images)
        return ok({
          recoveredCount:recovered.recoveredCount,
          sourcesUsed:recovered.sourcesUsed,
          references:recovered.images.map(refSummary),
          referenceSummary:summary,
          timelineReferenceCandidates:listTimelineReferenceCandidates(p),
          ...(!summary.hasScenario ? {
            suggestion:'Sem referência de cenário ainda. Use atlas_flow_ref(action="from_timeline", assetId, timeSec, role="cenario") para capturar de uma cena existente da timeline, ou gere uma referência de cenário em atlas_flow_create com mode="image_only", sceneContext="venue" e registerAsReference={role:"cenario"} (0 créditos).',
          } : {}),
        })
      }
      if (action==='from_timeline') {
        const captured=await captureReferenceFromTimelineAsset(p,flow,input)
        const all=safe(()=>flowImagesRegistry.listProjectImages(flow.id)) ?? [captured.ref]
        return ok(
          { reference:refSummary(captured.ref), referenceSummary:summarizeReferences(all) },
          captured.preview ? [captured.preview] : undefined,
        )
      }
      if (action==='tag') {
        const refId=str(input.referenceId)
        const role=str(input.role) as FlowImageRefType
        if (!refId || !ALLOWED_REF_ROLES.has(role)) throw new Error('Informe referenceId e role válidos (cenario, cantor, banda, microfone, personagem, objeto).')
        const existing=flowImagesRegistry.listProjectImages(flow.id).find(r=>r.id===refId)
        if (!existing || !existing.exists || existing.approvalStatus!=='approved' || !existing.reusable || !existing.uploadRightsConsented) {
          throw new Error('Somente referências já aprovadas e autorizadas deste projeto podem ser classificadas.')
        }
        if (typeof flowImagesRegistry.updateImageMeta !== 'function') throw new Error('Atualização de metadados indisponível.')
        const tagKey=normalizeFlowTagName(str(input.tagKey)) || defaultTagForRole(role)
        const nextName=str(input.name).slice(0,120) || existing.name
        const updated=flowImagesRegistry.updateImageMeta(existing.id,{ type:role, tagKey, name:nextName })
        if (!updated) throw new Error('Falha ao atualizar referência.')
        upsertFlowTagSafe(flow.id, tagKey, tagKey, updated.localPath)
        const all=flowImagesRegistry.listProjectImages(flow.id)
        return ok({ reference:refSummary(updated), referenceSummary:summarizeReferences(all) })
      }
      throw new Error('Ação inválida para atlas_flow_ref. Use recover, from_timeline ou tag.')
    }
    if (name==='atlas_flow_status') {
      const requestedBatchId=str(input.batchId)
      const targets = requestedBatchId ? batches.filter(b=>b.id===requestedBatchId) : batches
      if (requestedBatchId && !targets.length) throw new Error('Lote não pertence ao projeto vinculado.')
      const needsReconcile = targets.some(b => {
        const r = requestFor(p.id, b.id)
        return r && b.scenes.some(s => s.status === 'completed' && !r.record.results[s.id]?.assetId && !r.record.results[s.id]?.referenceId && !r.record.results[s.id]?.error)
      })
      if (needsReconcile) await reconcileEditorAtlasFlow()
      const freshBatches=flowVideoRepository.listBatches(flow.id)
      if (requestedBatchId) {
        const batch=freshBatches.find(b=>b.id===requestedBatchId)!
        const r=requestFor(p.id,batch.id)
        return ok({...batchSummary(batch),editorImports:r?.record.results??{}})
      }
      const remote=resolveRemoteInfo(p,owner,flow.id,origin)
      return ok({
        projectId:flow.id,
        flowProjectId:remote?.id??null,
        remote,
        batches:freshBatches.map(b => ({ ...batchSummary(b), editorImports: requestFor(p.id, b.id)?.record.results ?? {} })),
      })
    }
    if (name==='atlas_flow_preview') {
      const asset=batches.flatMap(b=>b.scenes).flatMap(s=>s.assets).find(a=>a.id===input.assetId && a.kind==='generated_image')
      const ref=flowImagesRegistry.listProjectImages(flow.id).find(r=>r.id===input.referenceId)
      const file=asset?.filePath??ref?.localPath
      if (!file || !fs.existsSync(file)) throw new Error('Imagem indisponível neste projeto.')
      const block = await readPreviewThumbnailBlock(file)
      if (!block) throw new Error('Não foi possível ler a miniatura.')
      return ok({assetId:asset?.id,referenceId:ref?.id},[block])
    }
    if(name==='atlas_flow_create' || name==='atlas_flow_plan') {
      if(flow.flowStatus==='paused')throw new Error('Projeto Atlas Flow pausado.')
      const planId=str(input.planId)
      const saved=planId ? getSaved<SavedPlan>(PLAN+p.id) : null
      if(planId && (!saved || saved.summary.id!==planId || saved.owner!==owner || saved.summary.flowProjectId!==flow.id))throw new Error('Plano alterado ou vínculo diferente. Revise o plano no projeto correto.')
      const rawScenes=saved?.rawScenes??input.scenes
      const c=await capabilities(name==='atlas_flow_plan')
      const recovered=recoverOriginalProjectReferences(p,flow,owner,origin)
      const images=recovered.images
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
        else if (batch.scenes.some(s=>s.status==='completed' && !old.results[s.id]?.assetId && !old.results[s.id]?.referenceId)) await reconcileEditorAtlasFlow()
        clearPlan()
        ensureReconciliationTimer()
        const latestRecord = getSaved<RequestRecord>(key) ?? old
        return ok({reused:true,references,...batchSummary(flowVideoRepository.getBatch(batch.id)!),editorImports:latestRecord.results})
      }
      // Garante UM único projeto remoto no Google Flow antes de criar o lote (jamais 1 por cena).
      const remoteEnsured = await ensureAndPersistRemoteBinding(p, flow, owner, origin)
      const freshBatches=flowVideoRepository.listBatches(flow.id)
      const remote=remoteEnsured.remote ?? resolveRemoteInfo(p,owner,flow.id,origin)
      const ids=remoteIds(flow.id)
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
      const action=str(input.action)
      if (action==='resume_batch') {
        const batchId=str(input.batchId)
        const batch=batches.find(b=>b.id===batchId)
        if (!batch) throw new Error('Lote não pertence ao projeto vinculado.')
        const r=requestFor(p.id,batch.id)
        if (!r) throw new Error('Só é possível retomar lotes criados pelo Editor com limite de zero créditos.')
        const nonZero=batch.scenes.some(s=>s.settings.maxCreditsPerJob!==0)
        if (nonZero) throw new Error('O lote contém cenas fora da política de zero créditos.')
        const completedCount=batch.scenes.filter(s=>s.status==='completed').length
        const pendingReconciliation=batch.scenes.filter(s=>s.jobs.some(j=>j.reconciliationRequired)).map(s=>s.id)
        const eligibleIds=batch.scenes
          .filter(s=>['draft','paused','failed','cancelled'].includes(s.status) && !s.activeJobId && !s.jobs.some(j=>j.reconciliationRequired))
          .map(s=>s.id)
        if (!eligibleIds.length) {
          await reconcileEditorAtlasFlow()
          return ok({resumed:0,skippedCompleted:completedCount,pendingReconciliation,...batchSummary(flowVideoRepository.getBatch(batch.id)!),editorImports:r.record.results})
        }
        await capabilities()
        const started=await flowVideoQueueService.startBatch(batch.id,{onlySceneIds:eligibleIds,confirmedPaidRun:true,bulk:eligibleIds.length>1,editorZeroCreditOnly:true})
        let dirty=false
        for (const sid of eligibleIds) {
          if (r.record.results[sid] && !r.record.results[sid]!.assetId && !r.record.results[sid]!.referenceId) {
            delete r.record.results[sid]
            dirty=true
          }
        }
        if (dirty) save(r.key, r.record)
        ensureReconciliationTimer()
        return ok({resumed:eligibleIds.length,skippedCompleted:completedCount,pendingReconciliation,...batchSummary(started),editorImports:r.record.results})
      }
      const scene=batches.flatMap(b=>b.scenes).find(s=>s.id===input.sceneId || (input.assetId && s.assets.some(a=>a.id===input.assetId)))
      if(!scene)throw new Error('Cena não pertence ao projeto vinculado.')
      const asset=scene.assets.find(a=>a.id===input.assetId)
      if(action==='use_ref') {
        if(!asset || asset.kind!=='generated_image' || asset.approvalStatus!=='approved')throw new Error('Aprove a imagem antes de registrá-la como referência.')
        const requestedRole = str(input.role) as FlowImageRefType
        let ref: FlowProjectImageItem
        if (requestedRole) {
          if (!ALLOWED_REF_ROLES.has(requestedRole)) throw new Error('role inválido. Use: cenario, cantor, banda, microfone, personagem ou objeto.')
          const tagKey = normalizeFlowTagName(str(input.tagKey)) || defaultTagForRole(requestedRole)
          const refName = str(input.name).slice(0, 120) || `Cena ${String(scene.sceneNumber).padStart(2, '0')} · ${tagKey}`
          ref = registerGeneratedAsTypedReference(flow.id, asset.id, { role: requestedRole, tagKey, name: refName })
        } else {
          ref = flowImagesRegistry.registerGeneratedAssetReference(flow.id, asset.id)
          safe(() => flowVideoQueueService.scheduleReferencePrewarm?.(flow.id))
        }
        return ok(refSummary(ref))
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
        if(scene.jobs.some(j=>j.reconciliationRequired))throw new Error('Esta cena tem tarefa anterior aguardando reconciliação no Flow; não será duplicada.')
        await capabilities()
        const started=await flowVideoQueueService.startBatch(scene.batchId,{onlySceneIds:[scene.id],confirmedPaidRun:true,editorZeroCreditOnly:true})
        if (!r.record.results[scene.id]?.assetId && !r.record.results[scene.id]?.referenceId) { delete r.record.results[scene.id]; save(r.key,r.record) }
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
        clipId=persistPlacedClip(p.id,result.assetId,asset.kind==='generated_image'?'image':'video',result.durationSec,{startSec:Number(input.startSec),durationSec:Number(input.durationSec)},asset.id)
      }
      notifyEditor?.(p.id,scene.sceneNumber);return ok({editorAssetId:result.assetId,clipId})
    }
    throw new Error('Ferramenta Atlas Flow desconhecida.')
  } catch(e) {return {status:'fatal_error',requestId,error:{code:'EDITOR_ATLAS_FLOW',message:e instanceof Error?e.message:String(e)}}}
}
