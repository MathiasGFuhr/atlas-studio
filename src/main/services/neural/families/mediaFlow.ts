/** Google Flow batches and single scenes. Images are free only: FlowPilot treats a missing price as 0
 * for images, so a positive cap could not be guaranteed. Videos may be paid within the owner's caps,
 * checked against the cost ledger before each submission and by FlowPilot before it generates. */
import fs from 'node:fs'
import { getDb } from '../../../db/database'
import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { defaultAiStudioAsyncJobManager } from '../../aiStudio/AiStudioAsyncJobManager'
import { withTrackedExternalWait } from '../../aiStudio/dbMutationSerializer'
import { auditArtistIdentityReadiness } from '../../../../shared/aiStudio/artistIdentityContinuity'
import { matchFlowModelOption, resolveVariantCreditQuote } from '../../../../shared/aiStudio/flowAccountCapabilities'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '../../../../shared/aiStudio/flowImageModels'
import { manualFlowBlockReason } from '../../../../shared/aiStudio/manualFlowMode'
import { resolveStoryboardSceneCategory } from '../../../../shared/aiStudio/storyboardEngine'
import { isFrameAssetValidForBarrier } from '../../../../shared/aiStudio/storyboardPhaseMachine'
import {
  isAutomaticFlowGenerationEnabled, resolveRunBrollModel, resolveRunReferenceImageModel, resolveRunSceneImageModel,
  type AiStudioCostLedgerEntry, type AiStudioRun, type AiStudioSceneAssetRecord,
} from '../../../../shared/aiStudio/types'
import { validateVisualDependencyGraph } from '../../../../shared/aiStudio/visualDependencyEngine'
import type { NeuralMediaAction } from '../../../../shared/neural/actions/media'
import type { NeuralProductionEvidence, NeuralProductionPreview, NeuralProductionScope } from '../../../../shared/neural/productionActions'
import { NeuralNoEffectError, type NeuralReconcileOutcome } from './types'
import { assertNoMediaConflict, assertRunCanGenerate, mediaHash, mediaRun, onDisk, refuse, rethrowPrecheck, sharedOrchestrator } from './mediaScope'

export type FlowAction = Extract<NeuralMediaAction, { kind: 'generate_reference_batch' | 'generate_scene_frames' | 'generate_broll' }>
type Plan = { run: AiStudioRun; preview: NeuralProductionPreview; imageModel: string | null; videoModel: string | null; paid: boolean; framePath?: string; prompt?: string }
export const FLOW_ATTEMPTS = 2

const latest = (assets: AiStudioSceneAssetRecord[], scene: number, role: AiStudioSceneAssetRecord['assetRole']) =>
  assets.filter(a => a.sceneNumber === scene && a.assetRole === role).sort((a, b) => b.version - a.version)[0] ?? null
const fileSize = (file: string): number => { try { return fs.statSync(file).size } catch { return 0 } }
const usableFrame = (a: AiStudioSceneAssetRecord | null): boolean => isFrameAssetValidForBarrier(a, onDisk, fileSize)
function nameList(names: string[]): string {
  const shown = names.slice(0, 30).map(n => n.slice(0, 60))
  return shown.join(', ') + (names.length > shown.length ? ` e mais ${names.length - shown.length}` : '')
}

type Scene = ReturnType<typeof aiStudioRepository.listStoryboardScenes>[number]
const chargeConfirmed = (l: AiStudioCostLedgerEntry): boolean => l.status === 'committed' && l.metadata?.creditAttribution === 'confirmed_provider' &&
  l.actualCredits !== null && l.actualCredits <= l.reservedCredits

export function flowState(run: AiStudioRun, ownerUserId: string) {
  const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
  const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
  const rows = scenes.map(scene => {
    const frame = latest(assets, scene.sceneNumber, 'frame_image')
    const video = assets.some(a => a.sceneNumber === scene.sceneNumber && a.assetRole === 'broll_video' &&
      a.approvalStatus !== 'rejected' && onDisk(a.localPath))
    return {
      scene, frame, video, broll: resolveStoryboardSceneCategory(scene) === 'NARRATIVE_BROLL', frameReady: usableFrame(frame),
      frameWaiting: !!frame && frame.approvalStatus === 'pending' && onDisk(frame.localPath),
    }
  })
  return { rows, frames: rows.filter(r => !r.frameReady && !r.frameWaiting), videos: rows.filter(r => r.broll && r.frameReady && !r.video) }
}
function pendingReferences(run: AiStudioRun, ownerUserId: string) {
  const record = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
  if (!record || record.graph.runId !== run.id || !validateVisualDependencyGraph(record.graph).valid) refuse('A árvore de referências visuais não está pronta.')
  const nodes = Object.values(record.graph.nodes)
  return {
    nodes,
    pending: nodes.filter(n => !['permanent_singer_identity', 'permanent_band_identity'].includes(n.nodeKind) &&
      n.status !== 'permanent_registered' &&
      !(['approved', 'generated_pending_human_review'].includes(n.status) && onDisk(n.currentLocalPath))),
  }
}

const liveAccount = async () => {
  const orchestrator = await sharedOrchestrator()
  const account = await withTrackedExternalWait(() => orchestrator.getFlowAccountCapabilities({ trigger: 'pre_generation', forceRefresh: false, requireFreshLiveValidation: true }))
    .catch(() => refuse('Não foi possível confirmar ao vivo os modelos da conta Google Flow.'))
  if (!account.connected || !account.authenticated || !account.discoveredLive) refuse('A conta Google Flow não está conectada e validada.')
  return account
}
/** Same length that the canonical services request: the batch derives it from the scene, a single request uses 8 s. */
const requestedSeconds = (s: Scene, single: boolean): number => single ? 8
  : Math.max(4, Math.min(8, Math.round(Math.max(s.genEndSec - s.genStartSec, s.editEndSec - s.editStartSec) || 6)))
/** Reads the current price, without generating anything, and refuses whatever does not fit the approved caps. */
async function paidTerms(action: Extract<FlowAction, { kind: 'generate_broll' }>, model: string, scenes: Scene[]) {
  const single = action.sceneNumber !== null
  const account = await liveAccount()
  const option = matchFlowModelOption<(typeof account.videoModels)[number]>(model, account.videoModels)
  if (!option?.availableInAccount || option.pricingStatus === 'unknown') refuse('O preço atual do modelo de vídeo não está confirmado. Nada foi enviado.')
  const prices = scenes.map(scene => {
    const wanted = requestedSeconds(scene, single)
    const offered = option.durations.length ? option.durations : [8]
    const seconds = offered.includes(wanted) ? wanted : offered.includes(8) ? 8 : offered[0]
    return resolveVariantCreditQuote(option.confirmedCredits ?? option.creditsByVariant, { durationSec: seconds }) ?? refuse('O preço atual do modelo de vídeo não está confirmado. Nada foi enviado.')
  })
  const unit = Math.max(...prices)
  const attempts = single ? 1 : FLOW_ATTEMPTS
  const worst = unit * scenes.length * attempts
  if (unit > action.maxCreditsPerJob) refuse(`O preço atual (${unit} créditos por vídeo) passa do limite informado por vídeo.`)
  const ownLimit = account.limits?.maxCreditsPerJob
  if (typeof ownLimit === 'number' && unit > ownLimit) refuse('O preço atual passa do limite por pedido configurado no FlowPilot.')
  if (worst > action.maxCreditsTotal) refuse(`O pior caso (${worst} créditos) passa do teto total informado. Aumente o teto ou gere uma cena por vez.`)
  return { unit, attempts, worst }
}

/** draft: used only by the options list, which stays local. It shows an eligible paid production before the
 * person fills the caps; the real preview and the dispatch never use it. */
export async function planFlow(scope: NeuralProductionScope, action: FlowAction, draft = false): Promise<Plan> {
  const run = await mediaRun(scope, action.runId)
  assertRunCanGenerate(run)
  if (!isAutomaticFlowGenerationEnabled()) refuse('A geração automática no Google Flow está desativada.')
  const freeOnly = run.productionConfig?.flowModality === 'free_only'
  const paid = action.kind === 'generate_broll' && (action.maxCreditsPerJob > 0 || action.maxCreditsTotal > 0)
  if (action.kind !== 'generate_broll') {
    if (!freeOnly) refuse('Imagens pelo Neural exigem a produção na modalidade gratuita do Flow: o FlowPilot ainda não garante um teto de créditos para imagens.')
  } else if (paid) {
    if (freeOnly) refuse('Esta produção está na modalidade gratuita do Flow. Deixe os dois tetos em 0.')
    if (action.maxCreditsPerJob < 1 || action.maxCreditsTotal < action.maxCreditsPerJob) refuse('Informe os dois tetos de créditos; o total não pode ser menor que o limite por vídeo.')
  } else if (!freeOnly && !draft) refuse('Esta produção não está na modalidade gratuita do Flow. Informe o limite de créditos por vídeo e o teto total.')
  const manual = manualFlowBlockReason(run, action.kind === 'generate_reference_batch' ? 'reference_image' : action.kind === 'generate_broll' ? 'broll_video' : 'scene_frame')
  if (manual) refuse('Esta mídia está configurada para geração manual no Flow.')
  assertNoMediaConflict(scope)

  let title: string
  let facts: unknown
  let imageModel: string | null = null
  let videoModel: string | null = null
  let framePath: string | undefined
  let prompt: string | undefined
  let terms: Awaited<ReturnType<typeof paidTerms>> | null = null
  const detail: string[] = []
  if (action.kind === 'generate_reference_batch') {
    const { nodes, pending } = pendingReferences(run, scope.ownerUserId)
    if (!pending.length) refuse('Todas as referências já foram geradas ou aguardam sua revisão.')
    imageModel = resolveRunReferenceImageModel(run, DEFAULT_AI_STUDIO_IMAGE_MODEL)
    title = `Gerar ${pending.length} referência(s) visual(is) no Flow`
    detail.push('Referências pendentes: ' + nameList(pending.map(n => n.label)), `Modelo de imagem: ${imageModel}`,
      `Até ${FLOW_ATTEMPTS} tentativas por referência. As que dependem de outra só avançam depois da aprovação dela.`,
      'Quando todas estiverem aprovadas, o Atlas pode iniciar o planejamento do storyboard com a IA configurada.')
    facts = nodes.map(n => [n.refId, n.label, n.status, n.plannedPrompt, n.plannedModel, n.aspectRatio, n.currentVersion, n.currentSha256, n.upstreamRefIds])
  } else {
    const state = flowState(run, scope.ownerUserId)
    const one = action.sceneNumber === null ? null : state.rows.find(r => r.scene.sceneNumber === action.sceneNumber)
    if (action.sceneNumber !== null && !one) refuse('Cena não encontrada no storyboard.')
    if (action.kind === 'generate_scene_frames') {
      if (run.channelId && !auditArtistIdentityReadiness(aiStudioRepository.getArtistProfileByChannel(run.channelId, scope.ownerUserId), onDisk).readyForPaidGeneration) refuse('A identidade visual do artista está incompleta.')
      const targets = one ? state.frames.filter(r => r === one) : state.frames
      if (!targets.length) refuse('Não há frame pendente: já aprovado ou aguardando sua revisão.')
      imageModel = resolveRunSceneImageModel(run, DEFAULT_AI_STUDIO_IMAGE_MODEL)
      title = one ? `Gerar o frame da cena ${one.scene.sceneNumber} no Flow` : `Gerar até ${targets.length} frame(s) do storyboard no Flow`
      detail.push('Cenas: ' + targets.map(r => r.scene.sceneNumber).join(', '), `Modelo de imagem: ${imageModel}`)
      if (one) {
        prompt = one.scene.flowPrompt?.trim()
        if (!prompt || prompt.length > 3500) refuse('O prompt do frame está ausente ou é longo demais para revisão.')
        detail.push('Prompt do frame (o Atlas aplica a política visual canônica):\n' + prompt)
      } else detail.push(`Até ${FLOW_ATTEMPTS} tentativas por cena. Os vídeos não são iniciados por este lote.`)
    } else {
      const targets = one ? state.videos.filter(r => r === one) : state.videos
      if (!targets.length) refuse('Não há B-roll com frame aprovado e sem vídeo.')
      if (!one && state.rows.some(r => r.broll && !r.frameReady && !r.video)) refuse('Ainda há cenas B-roll sem frame aprovado. Aprove os frames ou gere uma cena por vez.')
      videoModel = resolveRunBrollModel(run)
      if (!videoModel) refuse('Escolha o modelo de vídeo B-roll na produção.')
      title = one ? `Gerar o vídeo B-roll da cena ${one.scene.sceneNumber} no Flow` : `Gerar ${targets.length} vídeo(s) B-roll no Flow`
      detail.push('Cenas: ' + targets.map(r => r.scene.sceneNumber).join(', '), `Modelo de vídeo: ${videoModel}`,
        'Download na qualidade original, sem upscale pago.')
      if (one) {
        prompt = one.scene.veoPrompt?.trim()
        framePath = one.frame?.localPath
        if (!prompt || prompt.length > 3500 || !framePath) refuse('O prompt do vídeo está ausente ou é longo demais para revisão.')
        detail.push('Prompt do vídeo:\n' + prompt)
      }
      if (paid) {
        terms = await paidTerms(action, videoModel, targets.map(r => r.scene))
        detail.push(
          `Preço atual confirmado: até ${terms.unit} crédito(s) por vídeo. Quantidade: ${targets.length}. Tentativas por vídeo: até ${terms.attempts}.`,
          `Pior caso: ${terms.worst} créditos. Limites aprovados: ${action.maxCreditsPerJob} por vídeo e ${action.maxCreditsTotal} no total.`,
          'Um vídeo por vez. Antes de cada envio o Atlas soma consumido, reservado e incerto. Preço desconhecido, cobrança não confirmada ou acima do cotado param o pedido, inclusive após pausa ou reinício.',
          'Se o Flow não informar os créditos de um vídeo, o lote para depois dele.',
        )
      } else if (!one) detail.push(`Até ${FLOW_ATTEMPTS} tentativas por vídeo.`)
    }
    facts = state.rows.map(r => [r.scene.sceneNumber, r.scene.flowPrompt, r.scene.veoPrompt, r.scene.attributes,
      r.frame && [r.frame.id, r.frame.version, r.frame.sha256, r.frame.approvalStatus], r.video])
  }
  detail.push(
    'Envia ao Google Flow, como ingredientes, as imagens locais do artista, das referências e das cenas necessárias.',
    paid ? 'Pago com os créditos da conta Google Flow conectada. O FlowPilot recebe o preço cotado como limite de cada pedido e recusa se ele subir.'
      : 'Somente modelos confirmados como gratuitos na conta conectada, com limite de 0 crédito por pedido. O provedor externo ainda pode reportar cobrança inesperada.',
    'Respeita a concorrência já configurada no Atlas. O controle de qualidade visual usa a IA configurada.',
    'O resultado fica na produção para sua revisão.',
  )
  const fingerprint = mediaHash({ action, owner: scope.ownerUserId, project: scope.projectId, facts, imageModel, videoModel, attempts: FLOW_ATTEMPTS, terms,
    run: [run.status, run.productionState, run.autonomyLevel, run.aspectRatio, run.productionConfig, run.activeVisualBibleVersion] })
  return { run, preview: { title, detail, fingerprint }, imageModel, videoModel, paid, framePath, prompt }
}

export async function dispatchFlow(scope: NeuralProductionScope, action: FlowAction, fingerprint: string, requestId: string,
  assertCurrent: () => Promise<void>): Promise<NeuralProductionEvidence> {
  const first = await planFlow(scope, action)
  if (first.preview.fingerprint !== fingerprint) refuse('A produção mudou depois da revisão.')
  const orchestrator = await sharedOrchestrator()
  const account = await liveAccount()
  const free = (name: string | null, models: typeof account.imageModels | typeof account.videoModels): boolean =>
    name === null || matchFlowModelOption<{ id: string; label?: string; pricingStatus?: string }>(name, models)?.pricingStatus === 'confirmed_free'
  // A paid plan confirmed the price against the caps itself, and does so again in the plan below.
  if (!first.paid && (!free(first.imageModel, account.imageModels) || !free(first.videoModel, account.videoModels))) refuse('O modelo escolhido não está confirmado como gratuito agora. Nada foi enviado.')
  const plan = await planFlow(scope, action)
  if (plan.preview.fingerprint !== fingerprint) refuse('A produção mudou depois da revisão.')
  await assertCurrent()

  const { run } = plan
  const budget = plan.paid && action.kind === 'generate_broll'
    ? { videoCreditBudget: { maxCreditsPerJob: action.maxCreditsPerJob, maxCreditsTotal: action.maxCreditsTotal } } : {}
  let evidenceId: string
  if (action.kind !== 'generate_reference_batch' && action.sceneNumber !== null) {
    const sceneNumber = action.sceneNumber
    const queued = await withTrackedExternalWait(() => orchestrator.enqueueGeneration(run.id, scope.ownerUserId, action.kind === 'generate_broll'
      ? { kind: 'broll_video', sceneNumber, prompt: plan.prompt, initialFramePath: plan.framePath, downloadQuality: 'original', authorizePaidUpscale: false, requestId, ...budget }
      : { kind: 'scene_frame', sceneNumber, requestId })).catch(rethrowPrecheck)
    if (queued.attachedToExisting) refuse('Já havia uma geração em andamento para esta cena; nenhuma nova foi criada.')
    evidenceId = queued.queuedTaskId
  } else {
    let failure: unknown = null
    try {
      await withTrackedExternalWait<unknown>(() => action.kind === 'generate_reference_batch'
        ? orchestrator.startReferenceBatch(run.id, scope.ownerUserId, { approvalMode: 'guided', maxRetriesPerRef: FLOW_ATTEMPTS, autonomousAdvancerOwned: false, clientRequestId: requestId })
        : orchestrator.startSceneFrameBatch(run.id, scope.ownerUserId, {
          approvalMode: 'guided', maxRetriesPerScene: FLOW_ATTEMPTS, autonomousAdvancerOwned: false, brollDownloadQuality: 'original',
          scope: action.kind === 'generate_broll' ? 'broll_only' : 'all_scenes', autoChainBrollVideos: action.kind === 'generate_broll', clientRequestId: requestId, ...budget,
        }))
    } catch (err) { failure = err ?? new Error('Falha ao iniciar o lote.') }
    const after = findBatch(scope, action, requestId)
    // Both services persist the batch, with this request id, before launching its runner: no record means nothing was submitted.
    if (!after) throw failure ? new NeuralNoEffectError('O Atlas recusou o lote antes de iniciar. Verifique a produção.') : new Error('Lote sem registro canônico.')
    evidenceId = after
  }
  return { kind: 'submitted', evidenceId }
}

/** Exact lookup by the request id stored in the canonical batch record. */
function findBatch(scope: NeuralProductionScope, action: FlowAction, requestId: string): string | null {
  const table = action.kind === 'generate_reference_batch' ? 'ai_studio_reference_batches' : 'ai_studio_scene_frame_batches'
  for (const row of getDb().prepare(`SELECT batch_id, payload_json FROM ${table} WHERE owner_user_id = ? AND project_id = ? AND run_id = ? ORDER BY started_at DESC`)
    .all(scope.ownerUserId, scope.projectId, action.runId)) {
    try { if ((JSON.parse(String(row.payload_json)) as { clientRequestId?: string }).clientRequestId === requestId) return String(row.batch_id) } catch { /* registro ilegível */ }
  }
  return null
}

type BatchView = { ownerUserId: string; projectId: string; runId: string; status: string; errorMessage?: string | null; items: Record<string, { status: string; videoStatus?: string }> }
export async function reconcileFlow(scope: NeuralProductionScope, action: FlowAction, evidenceId: string): Promise<NeuralReconcileOutcome> {
  await mediaRun(scope, action.runId)
  const paid = action.kind === 'generate_broll' && action.maxCreditsPerJob > 0
  const mine = (x: { ownerUserId: string; projectId: string; runId: string }) =>
    x.ownerUserId === scope.ownerUserId && x.projectId === scope.projectId && x.runId === action.runId
  if (action.kind !== 'generate_reference_batch' && action.sceneNumber !== null) {
    const job = defaultAiStudioAsyncJobManager.getJob(evidenceId)
    if (!job || !mine(job) || job.sceneNumber !== action.sceneNumber ||
        job.toolName !== (action.kind === 'generate_broll' ? 'flow_generate_broll' : 'flow_generate_image')) return 'unknown'
    const ledger = aiStudioRepository.getCostLedgerByRequestId(job.requestId)
    if (ledger?.status === 'uncertain_needs_reconciliation' || job.status === 'interrupted_recoverable') return 'unknown'
    if (job.status === 'completed') return ledger?.status === 'committed' && (!paid || chargeConfirmed(ledger)) ? 'completed' : 'unknown'
    // Accepted by Flow and then failed: a paid request may have been charged although the ledger released it.
    if (paid && ledger?.providerJobId) return 'unknown'
    if (job.status === 'failed' || job.status === 'cancelled') return !ledger || ledger.status === 'released' ? 'failed' : 'unknown'
    return 'pending'
  }
  const batch: BatchView | null = action.kind === 'generate_reference_batch'
    ? aiStudioRepository.getReferenceBatch(evidenceId) : aiStudioRepository.getSceneFrameBatch(evidenceId)
  if (!batch || !mine(batch)) return 'unknown'
  // Stopped by the credit cap: it does not resume by itself, so it needs the person instead of waiting.
  if (batch.status === 'paused' && batch.errorMessage?.startsWith('[CREDIT_BUDGET_')) return 'unknown'
  if (['running', 'paused'].includes(batch.status)) return 'pending'
  if (paid && aiStudioRepository.listCostLedgerByRun(action.runId).some(l => l.metadata?.creditBudgetId === evidenceId &&
    (l.status === 'released' ? !!l.providerJobId : !chargeConfirmed(l)))) return 'unknown'
  if (['cancelled', 'failed', 'budget_exhausted'].includes(batch.status)) return 'failed'
  if (!['completed', 'waiting_human_approval'].includes(batch.status)) return 'unknown'
  const items = Object.values(batch.items)
  if (items.some(i => ['failed', 'rejected'].includes(i.status) || ['error', 'paused_needs_intervention', 'cancelled'].includes(i.videoStatus ?? ''))) return 'failed'
  if (items.some(i => ['generating', 'qc_reviewing', 'evaluating_existing'].includes(i.status) || i.videoStatus === 'generating')) return 'pending'
  // References may still be blocked by an approval that only the person can give.
  if (items.some(i => ['pending', 'waiting_dependencies'].includes(i.status))) return batch.status === 'completed' ? 'unknown' : 'pending'
  if (action.kind === 'generate_broll' && !items.every(i => ['completed', 'skipped_already_completed'].includes(i.videoStatus ?? ''))) return batch.status === 'completed' ? 'unknown' : 'pending'
  return 'completed'
}
/** Finds the exact request by its stored id. Without it the result stays uncertain; it is never resubmitted. */
export async function recoverFlow(scope: NeuralProductionScope, action: FlowAction, requestId: string): Promise<NeuralProductionEvidence | null> {
  await mediaRun(scope, action.runId)
  if (action.kind === 'generate_reference_batch' || action.sceneNumber === null) {
    const batchId = findBatch(scope, action, requestId)
    return batchId ? { kind: 'submitted', evidenceId: batchId } : null
  }
  const job = defaultAiStudioAsyncJobManager.getJobByRequestId(requestId)
  return job && job.runId === action.runId && job.ownerUserId === scope.ownerUserId && job.projectId === scope.projectId && job.sceneNumber === action.sceneNumber
    ? { kind: 'submitted', evidenceId: job.jobId } : null
}
