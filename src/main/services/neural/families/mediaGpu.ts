/** RunPod cap and LipSync. The cap is enforced by the canonical service in three places:
 * assertWithinAuthorizedRunpodBudget, the budget check before the pod, and the lease/watchdog deadline. */
import { getDb } from '../../../db/database'
import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { normalizeLtxWorkflowPreset } from '../../aiStudio/ComfyMultiProjectQueueCoordinator'
import { withTrackedExternalWait } from '../../aiStudio/dbMutationSerializer'
import { persistentProductionQueueStore } from '../../aiStudio/PersistentProductionQueueStore'
import { defaultRunpodPilotWatchdog } from '../../aiStudio/RunpodPilotWatchdog'
import { defaultRunpodTempPodRegistry } from '../../aiStudio/RunpodTempPodRegistry'
import { sqliteComfyStore } from '../../comfy/comfyStore'
import { getLtxVersionSpec } from '../../../../shared/aiStudio/ltxVersionCatalog'
import { evaluateSceneFrameLtx25Eligibility } from '../../../../shared/aiStudio/sceneFrameQcGate'
import type { AiStudioRun } from '../../../../shared/aiStudio/types'
import { resolveAiStudioOwnComfyUrl } from '../../../../shared/comfy'
import { clampRunpodMaxUsdPerHour } from '../../../../shared/runpodGpuSelection'
import { NEURAL_MAX_RUNPOD_CAP_USD, NEURAL_MIN_RUNPOD_CAP_USD, type NeuralMediaAction } from '../../../../shared/neural/actions/media'
import type { NeuralProductionEvidence, NeuralProductionPreview, NeuralProductionScope } from '../../../../shared/neural/productionActions'
import { NEURAL_LEASE_POD_PREFIX, readActiveNeuralLease } from './gpuLeaseService'
import type { NeuralReconcileOutcome } from './types'
import { assertNoMediaConflict, assertRunCanGenerate, findMediaRequest, mediaHash, mediaRun, onDisk, refuse, requestTag, rethrowPrecheck, sharedOrchestrator } from './mediaScope'

export type BudgetAction = Extract<NeuralMediaAction, { kind: 'authorize_production_budget' }>
export type LipsyncAction = Extract<NeuralMediaAction, { kind: 'generate_lipsync' }>
/** The watchdog closes the pod at 88% of the cap, so a batch must fit in that share. */
const USABLE_SHARE = 0.88
const usd = (n: number): string => `US$ ${n.toFixed(2)}`
const roundUp = (n: number): number => Math.ceil(n * 100 - 1e-6) / 100

type Pod = { name: string; podId: string; runId: string; ownerUserId: string; projectId: string; state: string; costPerHr: number }
/** Counts a pod until its shutdown is confirmed, including while it is terminating. */
const openPods = (): Pod[] => getDb().prepare(`SELECT * FROM ai_studio_runpod_temp_pods
  WHERE (state IS NULL OR state NOT IN ('terminated','orphan_terminated','never_created')) ORDER BY pod_name`).all().map(r => ({
  name: String(r.pod_name), podId: String(r.pod_id ?? ''), runId: String(r.run_id ?? ''), ownerUserId: String(r.owner_user_id ?? ''),
  projectId: String(r.project_id ?? ''), state: String(r.state ?? ''), costPerHr: Number(r.cost_per_hr ?? NaN) }))

type Lease = { name: string; stopAtMs: number; gpuType: string; costPerHr: number; maxUsd: number }
/** The GPU that rent_lipsync_gpu leased for this same run and that the canonical queue will reuse.
 * It must still be supervised by this process: after an Atlas restart its password is gone and it cannot be reused. */
function ownLease(run: AiStudioRun, pods: Pod[]): Lease | null {
  if (pods.length !== 1) return null
  const pod = pods[0]
  if (pod.runId !== run.id || pod.ownerUserId !== run.ownerUserId || pod.projectId !== run.projectId || pod.state !== 'running' || !pod.podId ||
    !(pod.costPerHr > 0) || !defaultRunpodPilotWatchdog.listLeases().some(l => l.podId === pod.podId && !l.stopVerified)) return null
  const terms = readActiveNeuralLease(pod.name)
  return terms && { name: pod.name, stopAtMs: terms.stopAtMs, gpuType: terms.gpuType, costPerHr: pod.costPerHr,
    maxUsd: Math.max(0, terms.stopAtMs - terms.startedAtMs) / 3_600_000 * Math.max(terms.rate, pod.costPerHr) }
}
/** With a lease, its share is the whole approved period, counted once, instead of the amount accrued so far:
 * the value covers what is still going to be charged and does not change while the person reviews. */
function committedUsd(run: AiStudioRun, lease: Lease | null = null): number {
  const used = aiStudioRepository.getRunConsumptionSummary(run.id)
  const pods = lease
    ? lease.maxUsd + Number(getDb().prepare(`SELECT COALESCE(SUM(estimated_usd), 0) AS usd FROM ai_studio_runpod_temp_pods
        WHERE run_id = ? AND state <> 'never_created' AND pod_name <> ?`).get(run.id, lease.name)?.usd ?? 0)
    : defaultRunpodTempPodRegistry.sumEstimatedUsdByRunId(run.id).totalEstimatedUsd
  return Math.max(used.runpodUsdConsumed + used.runpodUsdReserved, pods)
}
const comfyBusy = (): boolean => !!getDb().prepare(`SELECT 1 FROM ai_studio_production_queues WHERE queue_kind = 'comfy_lipsync'
  AND (status IS NULL OR status NOT IN ('completed','failed','cancelled','partial_error')) LIMIT 1`).get()
function currentCap(run: AiStudioRun): number | null {
  const auth = run.productionConfig?.paidBudgetAuthorization
  const value = auth?.authorized === true ? auth.approvedMaxRunpodUsd : null
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export async function planBudget(scope: NeuralProductionScope, action: BudgetAction): Promise<{ run: AiStudioRun; preview: NeuralProductionPreview }> {
  const run = await mediaRun(scope, action.runId)
  if (run.autonomyLevel === 'autonomous_bounded') refuse('No Modo Autônomo o teto pode disparar GPU na hora. Autorize-o na tela da produção.')
  if (['completed', 'cancelled'].includes(run.status)) refuse('Esta produção já foi encerrada.')
  const open = openPods()
  const lease = ownLease(run, open)
  // An idle lease does not use the cap yet; any other open pod may be running under the current one.
  if (open.some(p => p.runId === run.id) && (!lease || comfyBusy())) refuse('Há GPU aberta ou em uso nesta produção. O teto vem primeiro e o aluguel depois: aguarde ou encerre a GPU, autorize o teto e só então alugue outra.')
  const committed = committedUsd(run, lease)
  if (action.maxRunpodUsd <= committed) refuse('O teto precisa ser maior que o valor já comprometido na produção.')
  const previous = currentCap(run)
  const detail = [
    `Novo teto total RunPod da produção: ${usd(action.maxRunpodUsd)}`,
    `Teto atual: ${previous === null ? 'nenhum' : usd(previous)}`,
    `Já comprometido: ${usd(roundUp(committed))} (conta dentro do teto${lease ? '; inclui a GPU alugada até o fim do prazo dela' : ''})`,
    'Vale para toda a produção, até ser alterado, e não apenas para o próximo lote.',
    'O Atlas encerra a GPU antes do teto. Volume de rede persistente da RunPod é cobrado à parte e não entra neste limite.',
    'Não contrata GPU e não gera mídia. Consulta a cotação da RunPod e pode preparar recortes de áudio locais.',
    'Se a produção estava parada por orçamento, ela deixa de estar bloqueada.',
  ]
  const fingerprint = mediaHash({ action, owner: scope.ownerUserId, project: scope.projectId, previous, committed,
    run: [run.status, run.productionState, run.lastCheckpointStep, run.autonomyLevel, run.productionConfig] })
  return { run, preview: { title: `Autorizar teto RunPod de ${usd(action.maxRunpodUsd)}`, detail, fingerprint } }
}
export async function dispatchBudget(scope: NeuralProductionScope, action: BudgetAction, fingerprint: string, requestId: string,
  assertCurrent: () => Promise<void>): Promise<NeuralProductionEvidence> {
  const orchestrator = await sharedOrchestrator()
  const { run, preview } = await planBudget(scope, action)
  if (preview.fingerprint !== fingerprint) refuse('A produção mudou depois da revisão.')
  await assertCurrent()
  await withTrackedExternalWait(() => orchestrator.authorizeProductionBudget(run.id, scope.ownerUserId, {
    approvedMaxRunpodUsd: action.maxRunpodUsd,
    // Preserved as is: no canonical service enforces this value, so it is not offered as a limit.
    approvedMaxFlowCredits: run.productionConfig?.paidBudgetAuthorization?.approvedMaxFlowCredits ?? null,
    note: requestTag(requestId),
  }))
  if (await reconcileBudget(scope, action, requestId) !== 'completed') throw new Error('O teto não foi confirmado na releitura.')
  return { kind: 'observed', evidenceId: requestId }
}
export async function reconcileBudget(scope: NeuralProductionScope, action: BudgetAction, evidenceId: string): Promise<NeuralReconcileOutcome> {
  const run = await mediaRun(scope, action.runId)
  const auth = run.productionConfig?.paidBudgetAuthorization
  if (auth?.authorized === true && auth.note === requestTag(evidenceId) && auth.approvedMaxRunpodUsd === action.maxRunpodUsd) return 'completed'
  // A later authorization may have replaced it; the audit event still proves this one.
  return findMediaRequest(scope, action.runId, requestTag(evidenceId))?.approvedMaxRunpodUsd === action.maxRunpodUsd ? 'completed' : 'unknown'
}
export async function recoverBudget(scope: NeuralProductionScope, action: BudgetAction, requestId: string): Promise<NeuralProductionEvidence | null> {
  return await reconcileBudget(scope, action, requestId) === 'completed' ? { kind: 'observed', evidenceId: requestId } : null
}

export function readyLipsyncScenes(run: AiStudioRun, ownerUserId: string) {
  const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId).filter(a => onDisk(a.localPath))
  return aiStudioRepository.listStoryboardScenes(run.id, ownerUserId).filter(s => s.sceneKind !== 'broll').flatMap(scene => {
    const own = assets.filter(a => a.sceneNumber === scene.sceneNumber)
    // The coordinator skips a scene that has any non-rejected video, so it is not "ready".
    if (own.some(a => a.assetRole === 'lipsync_video' && a.approvalStatus !== 'rejected')) return []
    const frame = own.filter(a => a.assetRole === 'frame_image' && a.approvalStatus === 'approved')
      .sort((a, b) => Number(b.lockedByHuman) - Number(a.lockedByHuman) || b.version - a.version)[0]
    return frame && evaluateSceneFrameLtx25Eligibility(frame).allowed ? [{ scene, frame }] : []
  })
}
function gpuPlan(run: AiStudioRun, count: number) {
  const preset = normalizeLtxWorkflowPreset(run.lipsyncWorkflowPreset)
  const spec = getLtxVersionSpec(preset)
  const minutes = spec.estimatedProvisioningMinutes + count * spec.estimatedRenderMinutesPerScene
  const hourly = clampRunpodMaxUsdPerHour(sqliteComfyStore.getConfig().runpodMaxUsdPerHour)
  return { preset, spec, minutes, hourly, worstUsd: roundUp(minutes / 60 * hourly) }
}
/** Suggested cap for the option: what is already committed plus the ready scenes at the hourly ceiling. */
export function suggestedCap(run: AiStudioRun, ownerUserId: string): number {
  const committed = committedUsd(run, ownLease(run, openPods()))
  const existing = currentCap(run)
  if (existing !== null && existing > committed && existing <= NEURAL_MAX_RUNPOD_CAP_USD) return roundUp(existing)
  const need = committed + gpuPlan(run, readyLipsyncScenes(run, ownerUserId).length).worstUsd / USABLE_SHARE
  return Math.min(NEURAL_MAX_RUNPOD_CAP_USD, Math.max(NEURAL_MIN_RUNPOD_CAP_USD, roundUp(need + 0.01)))
}

export async function planLipsync(scope: NeuralProductionScope, action: LipsyncAction) {
  const run = await mediaRun(scope, action.runId)
  assertRunCanGenerate(run)
  assertNoMediaConflict(scope)
  const ready = readyLipsyncScenes(run, scope.ownerUserId)
  const chosen = action.sceneNumbers.map(n => ready.find(r => r.scene.sceneNumber === n) ?? refuse(`A cena ${n} não está pronta para LipSync (exige frame aprovado e nenhum vídeo existente).`))
  const config = sqliteComfyStore.getConfig()
  const ownUrl = resolveAiStudioOwnComfyUrl(config)
  if (!ownUrl && config.aiStudioComfyMode === 'own_url') refuse('"Meu ComfyUI" está escolhido, mas nenhum link foi salvo.')
  const gpu = gpuPlan(run, chosen.length)
  const cap = currentCap(run)
  const detail = [
    'Cenas: ' + chosen.map(r => r.scene.sceneNumber).join(', '),
    `Workflow: ${gpu.spec.label}`,
    'Usa o frame aprovado, o prompt do storyboard e o recorte da faixa master de cada cena. Cada cena pode ser regerada uma vez pelo controle de qualidade.',
  ]
  let committed = 0
  let volume = false
  let lease: Lease | null = null
  if (ownUrl) {
    detail.push('Execução: o ComfyUI configurado por você, uma cena por vez. Imagens e áudio são enviados para ele.', 'O Atlas não contrata GPU neste modo. O custo do seu servidor não é controlado pelo Atlas.')
  } else {
    if (cap === null) refuse('Autorize antes um teto RunPod para esta produção.')
    const open = openPods()
    lease = ownLease(run, open)
    if (comfyBusy() || (open.length && !lease)) refuse('Há outro lote ComfyUI ou GPU temporária em aberto no Atlas. Aguarde para o teto valer só para este lote.')
    if (lease) {
      if (lease.costPerHr > gpu.hourly) refuse('A GPU alugada custa mais que a tarifa máxima configurada e não seria reaproveitada. Ajuste a tarifa máxima ou encerre a GPU.')
      if (lease.stopAtMs - Date.now() < gpu.minutes * 60_000) refuse(`O tempo restante da GPU alugada não cobre os ${gpu.minutes} min estimados. Estenda o prazo da GPU ou escolha menos cenas.`)
    }
    committed = committedUsd(run, lease)
    const usable = (cap - committed) * USABLE_SHARE
    if (gpu.worstUsd > usable) refuse(`O pior caso estimado (${usd(gpu.worstUsd)}) não cabe na parte utilizável do teto (${usd(Math.max(0, usable))}). ${lease
      ? 'A conta inclui a GPU alugada até o fim do prazo e uma possível segunda GPU. ' : ''}Escolha menos cenas ou aumente o teto.`)
    volume = run.productionConfig?.useNetworkVolume !== undefined ? Boolean(run.productionConfig.useNetworkVolume) : config.runpodUseNetworkVolume === true
    detail.push(
      ...(lease ? [
        `Reaproveita a GPU já alugada para esta produção (${lease.gpuType.replace(/^NVIDIA /, '')}, ${usd(lease.costPerHr)}/h, prazo ${new Date(lease.stopAtMs).toLocaleString('pt-BR')}). Imagens e áudio são enviados para ela.`,
        'O lote não encerra a GPU alugada: ela continua cobrando até o prazo ou até você encerrá-la.',
        `Se ela falhar na preparação, a fila pode contratar outra GPU temporária com o que sobrar do teto naquele momento, e encerra essa outra ao terminar. As duas cobrariam ao mesmo tempo; nesse caso a soma pode passar do teto em até ${usd(roundUp(lease.maxUsd))}.`,
      ] : ['Contrata uma GPU temporária na RunPod, com cobrança real, e a encerra ao terminar. Imagens e áudio são enviados para ela.']),
      `Tempo estimado: ${gpu.minutes} min. Pior caso estimado${lease ? ' de uma segunda GPU' : ''}: ${usd(gpu.worstUsd)}, na tarifa máxima de ${usd(gpu.hourly)}/h.`,
      `Teto aprovado da produção: ${usd(cap)}. Já comprometido: ${usd(roundUp(committed))}${lease ? ', com a GPU alugada até o fim do prazo' : ''}. O Atlas ${lease ? 'interrompe o lote' : 'encerra a GPU'} ao se aproximar do teto, mesmo com cenas pendentes.`,
      'A cotação é conferida ao vivo antes da contratação; sem preço conhecido, nada é iniciado.',
      volume ? 'Usa volume de rede persistente, cobrado à parte pela RunPod e fora deste teto.' : 'Sem volume de rede persistente.',
    )
  }
  detail.push('Ao confirmar, o Atlas pode preparar recortes de áudio locais antes de uma eventual recusa; isso não envia nada nem gera custo.',
    'Os vídeos ficam na produção para sua revisão.')
  const fingerprint = mediaHash({ action, owner: scope.ownerUserId, project: scope.projectId, preset: gpu.preset, minutes: gpu.minutes, worst: gpu.worstUsd,
    hourly: gpu.hourly, cap, committed, volume, lease, ownUrl: ownUrl ?? null,
    scenes: chosen.map(({ scene: s, frame: f }) => [s.sceneNumber, s.ltxPrompt, s.genStartSec, s.genEndSec, s.syncOffsetSec, s.requiresLipSync, s.attributes, f.id, f.version, f.sha256, f.qcReport]),
    run: [run.status, run.productionState, run.autonomyLevel, run.trackId, run.productionConfig] })
  return { run, ownUrl, gpu, lease, preview: { title: `Gerar LipSync de ${chosen.length} cena(s)`, detail, fingerprint } satisfies NeuralProductionPreview }
}

type LipsyncPayload = { authorization?: { authorizationId?: string | null } }
const queueItem = (runId: string, requestId: string) => persistentProductionQueueStore
  .listItems<LipsyncPayload>({ queueKind: 'comfy_lipsync', runId, limit: 200 }).find(i => i.payload.authorization?.authorizationId === requestId) ?? null

export async function dispatchLipsync(scope: NeuralProductionScope, action: LipsyncAction, fingerprint: string, requestId: string,
  assertCurrent: () => Promise<void>): Promise<NeuralProductionEvidence> {
  const first = await planLipsync(scope, action)
  if (first.preview.fingerprint !== fingerprint) refuse('A produção mudou depois da revisão.')
  const orchestrator = await sharedOrchestrator()
  // Local audio cuts plus a read-only quote; no pod is created here.
  const batch = await withTrackedExternalWait(() => orchestrator.preparePerformanceBatchPlan(first.run.id, scope.ownerUserId))
    .catch(() => refuse('Não foi possível preparar as cenas. Nenhuma GPU foi contratada.'))
  const missing = action.sceneNumbers.filter(n => !batch.ready.some(r => r.sceneNumber === n))
  if (missing.length) refuse(`Cena(s) ${missing.join(', ')} não prontas para LipSync. Nenhuma GPU foi contratada.`)
  const rate = batch.estimate.gpu?.selected?.costPerHr ?? null
  // The quote is for a new pod. A leased one already has its price, and the queue re-quotes before hiring any other.
  if (!first.ownUrl && !first.lease && (rate === null || !Number.isFinite(rate) || rate <= 0 || rate > first.gpu.hourly)) refuse('Sem cotação de GPU conhecida dentro da tarifa máxima. Nada foi contratado.')
  const plan = await planLipsync(scope, action)
  if (plan.preview.fingerprint !== fingerprint) refuse('A produção mudou depois da revisão.')
  await assertCurrent()
  const paid = !plan.ownUrl
  const queued = await withTrackedExternalWait(() => orchestrator.enqueueLipsyncBatch(plan.run.id, scope.ownerUserId, {
    authorizationId: requestId, sceneNumbers: action.sceneNumbers, allowTemporaryPodCreation: paid, confirmPaidGpuCost: paid,
    // Applies only to a pod the batch creates. The executor marks a reused lease as borrowed and leaves it running.
    terminateTemporaryPodOnFinish: true,
    estimatedGpuMinutes: paid ? plan.gpu.minutes : null,
    estimatedCostUsd: paid ? roundUp(plan.gpu.minutes / 60 * (rate ?? plan.gpu.hourly)) : null,
    gpuLabel: plan.lease ? plan.lease.gpuType : paid ? batch.estimate.gpu?.selected?.gpuId ?? null : null,
  })).catch(rethrowPrecheck)
  const item = persistentProductionQueueStore.getItem<LipsyncPayload>(queued.queuedTaskId)
  if (!item || item.payload.authorization?.authorizationId !== requestId) throw new Error('A fila não confirmou este pedido.')
  return { kind: 'submitted', evidenceId: item.id }
}
export async function reconcileLipsync(scope: NeuralProductionScope, action: LipsyncAction, evidenceId: string): Promise<NeuralReconcileOutcome> {
  const run = await mediaRun(scope, action.runId)
  const item = persistentProductionQueueStore.getItem(evidenceId)
  if (!item || item.queueKind !== 'comfy_lipsync' || item.runId !== run.id || item.ownerUserId !== scope.ownerUserId || item.projectId !== scope.projectId) return 'unknown'
  if (!['completed', 'failed', 'partial_error', 'cancelled'].includes(item.status)) return 'pending'
  // A leased GPU outlives the batch and has its own reconciliation; only pods of the batch keep it pending.
  if (openPods().some(p => p.runId === run.id && !p.name.startsWith(NEURAL_LEASE_POD_PREFIX))) return 'pending'
  if (aiStudioRepository.listCostLedgerByRun(run.id).some(l => l.toolName === 'comfy_generate_lipsync' && !['committed', 'released'].includes(l.status))) return 'unknown'
  if (item.status !== 'completed') return 'failed'
  const assets = aiStudioRepository.listSceneAssetsByRun(run.id, scope.ownerUserId)
  return action.sceneNumbers.every(n => assets.some(a => a.sceneNumber === n && a.assetRole === 'lipsync_video' && onDisk(a.localPath))) ? 'completed' : 'unknown'
}
export async function recoverLipsync(scope: NeuralProductionScope, action: LipsyncAction, requestId: string): Promise<NeuralProductionEvidence | null> {
  const run = await mediaRun(scope, action.runId)
  const item = queueItem(run.id, requestId)
  return item && item.ownerUserId === scope.ownerUserId && item.projectId === scope.projectId ? { kind: 'submitted', evidenceId: item.id } : null
}
