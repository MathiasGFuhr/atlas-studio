/** Reads the canonical facts behind a mission. Pure reads: no snapshot, reconciliation or provider call. */
import { existsSync, statSync } from 'node:fs'
import { getDb } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { isRequiredInitialReferenceNode } from '../../../shared/aiStudio/visualDependencyEngine'
import type { AiStudioSceneAssetRecord } from '../../../shared/aiStudio/types'
import type { NeuralProductionScope } from '../../../shared/neural/productionActions'
import type { NeuralMissionRun } from '../../../shared/neural/missions'
import { boundRun, flowFreeReason, gpuCap, isRunPaused, latestBatch, listQueueItems, listScopeRuns, runLabel, uncertainEntries, verifyScope } from './families/queueState'
import type { MissionCount, MissionFacts } from './NeuralMissionPlanner'

const fileReady = (p: unknown): boolean => { try { return typeof p === 'string' && !!p && existsSync(p) && statSync(p).size > 0 } catch { return false } }
export async function listMissionRuns(scope: NeuralProductionScope): Promise<NeuralMissionRun[]> {
  return listScopeRuns(scope, await verifyScope(scope), 12).map(r => ({ runId: r.id, label: runLabel(r) }))
}
export async function readMissionFacts(scope: NeuralProductionScope, runId: string): Promise<MissionFacts> {
  const run = boundRun(scope, await verifyScope(scope), runId), owner = scope.ownerUserId
  const concepts = aiStudioRepository.listConcepts(run.id).filter(c => c.ownerUserId === owner && c.projectId === scope.projectId)
  const bible = aiStudioRepository.getLatestVisualBible(run.id)
  const graph = aiStudioRepository.getVisualDependencyGraph(run.id, owner)?.graph
  const nodes = graph && graph.projectId === scope.projectId ? Object.values(graph.nodes) : []
  const refs = nodes.filter(isRequiredInitialReferenceNode)
  const scenes = aiStudioRepository.listStoryboardScenes(run.id, owner).filter(s => s.projectId === scope.projectId)
  const assets = aiStudioRepository.listSceneAssetsByRun(run.id, owner).filter(a => a.projectId === scope.projectId)
  const has = (scene: number, role: AiStudioSceneAssetRecord['assetRole'], status: string) =>
    assets.some(a => a.sceneNumber === scene && a.assetRole === role && a.approvalStatus === status && fileReady(a.localPath))
  const count = (numbers: number[], ok: (n: number) => boolean, review: (n: number) => boolean): MissionCount => {
    const approved = numbers.filter(ok)
    return { required: numbers.length, approved: approved.length, review: numbers.filter(n => !approved.includes(n) && review(n)).length }
  }
  const broll = scenes.filter(s => s.sceneKind === 'broll').map(s => s.sceneNumber)
  const vocal = scenes.filter(s => s.sceneKind !== 'broll').map(s => s.sceneNumber)
  const final = (n: number) => has(n, broll.includes(n) ? 'broll_video' : 'lipsync_video', 'approved')
  const frameBatch = latestBatch('scene_frame', scope, run.id)
  const timeline = run.editorProjectId ? aiStudioRepository.getEditorTimelineWithVersion(run.editorProjectId) : null
  const ownTimeline = timeline?.musicProjectId === scope.projectId ? timeline : null
  const exportPath = ownTimeline ? getDb().prepare('SELECT last_export_path FROM editor_projects WHERE id = ?').get(ownTimeline.editorProjectId)?.last_export_path : null
  const calendar = getDb().prepare("SELECT status FROM channel_videos WHERE project_id = ? AND channel_id IS ? AND (publication_kind = 'video' OR publication_kind IS NULL) LIMIT 2")
    .all(scope.projectId, run.channelId)
  const exported = run.lastCheckpointStep === 'final_exported' || fileReady(exportPath)
  return {
    runId: run.id, paused: isRunPaused(run),
    cancelled: !exported && (run.status === 'cancelled' || ['cancelled_by_user', 'manually_finalized'].includes(run.lastCheckpointStep ?? '')),
    concepts: concepts.length, conceptApproved: !!run.approvedConceptId && concepts.some(c => c.id === run.approvedConceptId && c.status === 'approved'),
    bible: !bible || bible.ownerUserId !== owner || bible.projectId !== scope.projectId ? 'missing'
      : bible.version === run.activeVisualBibleVersion && (bible.approvedBy === 'user' || run.autonomyLevel === 'autonomous_bounded') ? 'approved' : 'draft',
    referencesPlanned: nodes.length > 0,
    references: { required: refs.length, approved: refs.filter(n => n.status === 'approved' && fileReady(n.currentLocalPath)).length,
      review: refs.filter(n => n.status === 'generated_pending_human_review').length },
    scenes: scenes.length,
    frames: count([...vocal, ...broll], n => has(n, 'frame_image', 'approved') || final(n), n => has(n, 'frame_image', 'pending')),
    broll: count(broll, final, n => has(n, 'broll_video', 'pending')), lipsync: count(vocal, final, n => has(n, 'lipsync_video', 'pending')),
    referencesRunning: latestBatch('reference', scope, run.id)?.status === 'running', framesRunning: frameBatch?.status === 'running',
    lipsyncRunning: listQueueItems(scope, run.id, ['queued', 'waiting_retry', 'running']).some(i => i.kind === 'comfy_lipsync'),
    flowBlocked: flowFreeReason(run, frameBatch?.brollDownloadQuality), gpuCapDefined: gpuCap(run) !== null,
    timelineClips: ownTimeline?.timeline.clips.length ?? 0, exported,
    publication: calendar.length !== 1 ? 'none' : calendar[0].status === 'publicado' ? 'published' : calendar[0].status === 'agendando' ? 'scheduled' : 'none',
    uncertainCharges: uncertainEntries(scope, run.id).length,
  }
}
