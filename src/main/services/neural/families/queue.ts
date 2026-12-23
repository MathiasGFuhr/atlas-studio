/** Queue and production control over the canonical AI Studio orchestrator. */
import { createReadStream, realpathSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { defaultAiStudioAsyncJobManager } from '../../aiStudio/AiStudioAsyncJobManager'
import { getActiveElectronCentralBroker } from '../../aiStudio/mcp/atlasCentralBroker'
import { NEURAL_QUEUE_LEVELS, type NeuralQueueAction } from '../../../../shared/neural/actions/queue'
import type { AiStudioCostLedgerEntry, AiStudioRun } from '../../../../shared/aiStudio/types'
import { isNeuralProductionId, parseNeuralProductionAction, type NeuralProductionEvidence, type NeuralProductionOption,
  type NeuralProductionPreview, type NeuralProductionScope, type NeuralProductionStatusLine } from '../../../../shared/neural/productionActions'
import { NeuralNoEffectError, type NeuralActionFamily } from './types'
import { WAITING, boundRun, deny, digest, flowFreeReason, gpuCap, gpuSpending, hasOtherWaitingComfy, isRunClosed, isRunPaused,
  latestBatch, listQueueItems, listScopeRuns, runLabel, uncertainEntries, verifyScope, type BatchSide, type QueueItem } from './queueState'

const usd = (n: number) => 'US$ ' + n.toFixed(2)
const MAY_FINISH = 'O que já foi enviado ao provedor não é desfeito: pode terminar e ser cobrado.'
const BATCH_STATE: Record<string, string> = { running: 'em execução', paused: 'pausado', waiting_human_approval: 'aguardando aprovação',
  failed: 'com falha', completed: 'concluído', cancelled: 'cancelado', idle: 'parado', budget_exhausted: 'sem orçamento' }
const SIDE_LABEL: Record<BatchSide, string> = { reference: 'lote de referências', scene_frame: 'lote de frames e B-roll' }
const LEVEL_LABEL = { urgent: 'urgente', high: 'alta', normal: 'normal', background: 'segundo plano' } as const

/** The app runs its own orchestrator instance (IPC singleton). The exported default is another one with separate
 * runners and pause state: controlling it would not stop live work and could start a second runner. */
async function liveOrchestrator() {
  return (await import('../../../ipc/aiStudioHandlers')).getAiStudioOrchestrator()
}
function requireWriter(): void {
  const broker = getActiveElectronCentralBroker()
  if (!broker || broker.ownerKind !== 'electron_main' || !broker.url.startsWith('ipc:')) deny('O Atlas principal não está pronto para controlar as filas.')
}
type Live = Awaited<ReturnType<typeof liveOrchestrator>>
type Prepared = {
  preview: NeuralProductionPreview
  /** Runs the canonical call. */
  effect(live: Live): Promise<unknown> | unknown
  /** Reads canonical state back. Null means the effect is not proven. */
  observe(): 'observed' | 'submitted' | null
  /** After an exception: true only when canonical state proves that nothing was started. */
  provenIdle?(): boolean
}
const evidenceFor = (action: NeuralQueueAction) => 'queue-' + digest(action).slice(0, 40)
const batchKind = /^(pause|resume|cancel)_(reference|scene_frame)_batch$/

/** Every rule that must hold before stopped work may start again. */
function resumeGuard(run: AiStudioRun, comfy: QueueItem[], hasFlow: boolean, brollQuality?: string): string[] {
  if (['1', 'true'].includes((process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS ?? '').toLowerCase())) deny('Ferramentas pagas estão bloqueadas nesta execução do Atlas.')
  const autonomous = run.autonomyLevel === 'autonomous_bounded'
  const lines: string[] = []
  const gpuItems = comfy.filter(i => !i.comfy?.ownEndpoint)
  if (gpuItems.length > 0 || autonomous) {
    const cap = gpuCap(run)
    if (cap === null) return deny('Há trabalho de GPU possível nesta produção sem teto em US$ autorizado. Defina o teto na produção antes de retomar.')
    // The dispatcher enforces the cap frozen in each queued batch, not the current production setting.
    if (gpuItems.some(i => !i.comfy?.capUsd || i.comfy.capUsd > cap)) deny('Há lote de GPU na fila sem teto próprio aplicável, ou com teto maior que o autorizado. Cancele e reenvie pela produção.')
    const spent = gpuSpending(run.id)
    if (spent.effectiveUsd >= cap) deny('O teto de GPU autorizado para esta produção já foi atingido.')
    lines.push(`Teto de GPU autorizado: ${usd(cap)} no total da produção · já registrado: ${usd(spent.registeredUsd)}. O gasto pode chegar ao teto.`)
  } else lines.push('Nenhum trabalho de GPU da RunPod será retomado.')
  if (hasFlow || autonomous) {
    const reason = flowFreeReason(run, brollQuality)
    if (reason) deny(reason)
    lines.push('Google Flow: somente modalidades gratuitas (0 crédito por envio), sem ampliação paga.')
  }
  lines.push(autonomous
    ? 'Modo autônomo: o Atlas pode seguir sozinho para as próximas etapas (direção, imagens, B-roll, LipSync em GPU, montagem e exportação), dentro dos limites acima.'
    : 'Modo guiado: o Atlas não inicia novas etapas por conta própria além do que está listado aqui.')
  return lines
}
function batchLine(side: BatchSide, batch: { status: string; approvedCount: number; totalTargets: number }): string {
  return `${side === 'reference' ? 'Lote de referências' : 'Lote de frames e B-roll'}: ${batch.approvedCount} de ${batch.totalTargets} aprovados; o restante volta à geração.`
}
const comfyLine = (i: QueueItem) => i.comfy
  ? `Lote ComfyUI: ${i.comfy.scenes} cena(s) · ${i.comfy.preset} · ${i.comfy.ownEndpoint ? 'no ComfyUI informado por você' : i.comfy.estimateUsd ? 'estimativa registrada ' + usd(i.comfy.estimateUsd) : 'sem estimativa de custo registrada'}`
  : 'Tarefa ComfyUI avulsa, sem teto próprio.'

type Billing = { entry: AiStudioCostLedgerEntry; providerJobId: string; credits: number; usd: number; sha256: string; file: string }
/** Billing and output must already be canonical. Absence of a job ID or file never proves the provider did not charge. */
function completedEvidence(scope: NeuralProductionScope, run: AiStudioRun, targetRequestId: string): Billing {
  const entry = uncertainEntries(scope, run.id).find(e => e.requestId === targetRequestId)
  if (!entry) return deny('Este envio não está mais incerto.')
  const job = defaultAiStudioAsyncJobManager.getJobByRequestId(targetRequestId)
  if (job && (job.runId !== run.id || job.ownerUserId !== scope.ownerUserId || job.projectId !== scope.projectId)) deny('O job deste envio pertence a outra produção.')
  if (job && !['completed', 'failed', 'cancelled', 'interrupted_recoverable'].includes(job.status)) deny('O envio ainda está em andamento.')
  const providerJobId = entry.providerJobId ?? job?.providerJobId ?? null
  if (!providerJobId || (job?.providerJobId && job.providerJobId !== providerJobId)) return deny('Não há identificação única do job no provedor.')
  const ledger = aiStudioRepository.listCostLedgerByRun(run.id)
  if (ledger.some(e => e.requestId !== targetRequestId && e.providerJobId === providerJobId)) deny('O mesmo job aparece em mais de um registro de custo.')
  const isFlow = entry.toolName === 'flow_generate_image' || entry.toolName === 'flow_generate_broll'
  const confirmed = entry.metadata?.creditAttribution === 'confirmed_provider' ? entry.metadata.confirmedProviderCredits : null
  const credits = isFlow ? confirmed : entry.reservedCredits === 0 ? entry.actualCredits ?? 0 : entry.actualCredits
  const cost = isFlow && entry.reservedUsd === 0 ? entry.actualUsd ?? 0 : entry.actualUsd
  if (typeof credits !== 'number' || typeof cost !== 'number' || !(credits >= 0) || !(cost >= 0) || !Number.isFinite(credits + cost)) return deny('O valor cobrado ainda não foi confirmado no Atlas.')
  const role = { flow_generate_image: 'frame_image', flow_generate_broll: 'broll_video', comfy_generate_lipsync: 'lipsync_video' }[entry.toolName]
  const found = entry.referenceId
    ? aiStudioRepository.getVisualDependencyGraph(run.id, scope.ownerUserId)?.graph.nodes[entry.referenceId]?.versionHistory
      .filter(v => v.externalJobId === providerJobId).map(v => ({ file: v.localPath, sha256: v.sha256 })) ?? []
    : aiStudioRepository.listSceneAssetsByRun(run.id, scope.ownerUserId)
      .filter(a => a.projectId === scope.projectId && a.externalJobId === providerJobId && a.assetRole === role && a.sceneNumber === entry.sceneNumber)
      .map(a => ({ file: a.localPath, sha256: a.sha256 }))
  const media = found.length === 1 ? found[0] : null
  if (!media?.file || !/^[a-f0-9]{64}$/i.test(media.sha256 ?? '') || !run.workspaceFolderPath) return deny('Não há mídia única importada que comprove a conclusão deste envio.')
  try {
    const rel = path.relative(realpathSync(run.workspaceFolderPath), realpathSync(media.file))
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !statSync(media.file).isFile() || statSync(media.file).size === 0) throw Error()
  } catch { return deny('A mídia que comprovaria este envio não está disponível na pasta da produção.') }
  return { entry, providerJobId, credits, usd: cost, sha256: media.sha256.toLowerCase(), file: media.file }
}
async function verifyHash(b: Billing): Promise<void> {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(b.file)) h.update(chunk as Buffer)
  if (h.digest('hex') !== b.sha256) deny('A mídia importada foi alterada; não serve como comprovação.')
}
const TOOL_LABEL: Record<string, string> = { flow_generate_image: 'imagem no Flow', flow_generate_broll: 'vídeo B-roll no Flow', comfy_generate_lipsync: 'LipSync no ComfyUI' }

async function prepare(scope: NeuralProductionScope, given: NeuralQueueAction, deep = true, verifiedChannel?: string | null): Promise<Prepared> {
  const action = parseNeuralProductionAction(given) as NeuralQueueAction | null
  if (!action || !queueFamily.kinds.includes(action.kind)) return deny('Operação de fila não reconhecida.')
  const channelId = verifiedChannel === undefined ? await verifyScope(scope) : verifiedChannel
  requireWriter()
  const run = boundRun(scope, channelId, action.runId)
  const make = (title: string, detail: string[], facts: unknown, rest: Omit<Prepared, 'preview'>): Prepared => {
    const lines = [runLabel(run), ...detail]
    return { ...rest, preview: { title, detail: lines, fingerprint: digest(['queue-v1', scope.ownerUserId, scope.projectId, action, title, lines, facts]) } }
  }
  const rerun = () => boundRun(scope, channelId, run.id)
  const autonomy = [run.autonomyLevel, run.productionConfig?.flowModality ?? null]

  if (action.kind === 'pause_production') {
    if (isRunPaused(run)) deny('A produção já está pausada.')
    if (isRunClosed(run)) deny('A produção já foi encerrada.')
    return make('Pausar produção', [
      'Interrompe novos envios das filas do Flow e do ComfyUI, os lotes de referências e de frames e o avanço autônomo.',
      'Se a GPU ainda estiver em preparação, a preparação é cancelada. Uma cena já em renderização pode terminar.',
      MAY_FINISH, 'As mídias prontas ficam. A produção só volta quando você retomar.',
    ], autonomy, { effect: o => o.pauseRun(run.id, scope.ownerUserId), observe: () => isRunPaused(rerun()) ? 'observed' : null })
  }
  if (action.kind === 'resume_production') {
    if (!isRunPaused(run) || isRunClosed(run)) deny('A produção não está pausada.')
    const items = listQueueItems(scope, run.id)
    if (items.length >= 200) deny('Há itens demais na fila para uma retomada verificável.')
    const comfy = items.filter(i => i.kind === 'comfy_lipsync'), flow = items.length - comfy.length
    if (hasOtherWaitingComfy(run.id)) deny('Há um lote do ComfyUI de outra produção aguardando na fila compartilhada, que também poderia iniciar. Resolva-o antes.')
    const ref = latestBatch('reference', scope, run.id), frames = latestBatch('scene_frame', scope, run.id)
    const auto = run.autonomyLevel === 'autonomous_bounded'
    const resumes = (b: { status: string } | null) => !!b && (b.status === 'paused' || b.status === 'running' || (auto && b.status === 'waiting_human_approval'))
    const list: string[] = []
    if (resumes(ref)) list.push(batchLine('reference', ref!))
    if (resumes(frames)) list.push(batchLine('scene_frame', frames!))
    if (flow) list.push(`Tarefas avulsas do Flow na fila: ${flow}.`)
    if (comfy.length > 5) list.push(`Lotes ComfyUI na fila: ${comfy.length}, com ${comfy.reduce((n, i) => n + (i.comfy?.scenes ?? 1), 0)} cena(s).`)
    else list.push(...comfy.map(comfyLine))
    if (!list.length) list.push('Não há lote ou item de fila pausado registrado.')
    const guard = resumeGuard(run, comfy, !!flow || resumes(ref) || resumes(frames), frames?.brollDownloadQuality)
    const uncertain = uncertainEntries(scope, run.id).length
    const early = !run.approvedConceptId ? ['Se a análise musical ou os conceitos estavam incompletos, a IA conectada pode voltar a trabalhar neles.'] : []
    return make('Retomar produção', ['Será retomado:', ...list, ...guard, ...early,
      ...(uncertain ? [`Há ${uncertain} envio(s) com cobrança incerta. Ao retomar, o Atlas concilia sozinho os que já têm mídia aprovada.`] : [])],
    [autonomy, run.lastCheckpointStep, ref?.batchId, ref?.status, frames?.batchId, frames?.status, items.map(i => [i.id, i.status, i.comfy])], {
      effect: o => o.resumeRun(run.id, scope.ownerUserId), observe: () => isRunPaused(rerun()) ? null : 'observed',
    })
  }
  if (action.kind === 'cancel_pending_jobs') {
    const items = listQueueItems(scope, run.id)
    const ref = latestBatch('reference', scope, run.id), frames = latestBatch('scene_frame', scope, run.id)
    const active = [ref, frames].filter(b => b?.status === 'running').length
    if (!items.length && !active) deny('Não há trabalho pendente para cancelar.')
    const count = (kind: string) => items.filter(i => i.kind === kind).length
    return make('Cancelar trabalhos pendentes', [
      `Itens registrados na fila: ${count('flow_image')} de imagem, ${count('flow_video')} de vídeo e ${count('comfy_lipsync')} do ComfyUI.`,
      `Lote de referências: ${ref ? BATCH_STATE[ref.status] ?? 'estado desconhecido' : 'não existe'}. Se estiver em execução, será pausado, não cancelado.`,
      `Lote de frames e B-roll: ${frames ? BATCH_STATE[frames.status] ?? 'estado desconhecido' : 'não existe'}. Se estiver em execução, será cancelado.`,
      'A preparação de GPU em andamento é cancelada. Uma cena já em renderização pode terminar.', MAY_FINISH,
      'Lotes cancelados não podem ser retomados; será preciso criar outro. As mídias aprovadas ficam.',
    ], [ref?.batchId, frames?.batchId, items.map(i => [i.id, i.kind])], {
      effect: o => o.cancelPendingJobs(run.id, scope.ownerUserId),
      observe: () => listQueueItems(scope, run.id, WAITING).length === 0 && latestBatch('scene_frame', scope, run.id)?.status !== 'running' ? 'observed' : null,
    })
  }
  const parts = batchKind.exec(action.kind)
  if (parts && 'batchId' in action) {
    const verb = parts[1] as 'pause' | 'resume' | 'cancel', side = parts[2] as BatchSide
    const batch = latestBatch(side, scope, run.id)
    if (!batch || batch.batchId !== action.batchId) return deny('Este lote não é mais o atual da produção.')
    const now = () => { const b = latestBatch(side, scope, run.id); return b?.batchId === batch.batchId ? b : null }
    const name = SIDE_LABEL[side]
    if (verb === 'pause') {
      if (!['running', 'waiting_human_approval'].includes(batch.status)) deny('O lote não está em andamento.')
      return make('Pausar ' + name, ['Novos envios deste lote param. O que está em andamento termina antes de a pausa se completar.', MAY_FINISH,
        'O restante da produção não é pausado.'], [batch.batchId], {
        effect: o => side === 'reference' ? o.pauseReferenceBatch(run.id, scope.ownerUserId) : o.pauseSceneFrameBatch(run.id, scope.ownerUserId),
        observe: () => { const b = now(); return b?.status === 'paused' ? 'observed' : b?.status === 'running' && b.pauseReason === 'user' ? 'submitted' : null },
      })
    }
    if (verb === 'cancel') {
      if (!['running', 'waiting_human_approval', 'paused', 'failed'].includes(batch.status)) deny('O lote já foi encerrado.')
      return make('Cancelar ' + name, ['O que falta neste lote é cancelado e não pode ser retomado; será preciso criar outro lote.', MAY_FINISH,
        'As mídias aprovadas ficam.'], [batch.batchId], {
        effect: o => side === 'reference' ? o.cancelReferenceBatch(run.id, scope.ownerUserId) : o.cancelSceneFrameBatch(run.id, scope.ownerUserId),
        observe: () => now()?.status === 'cancelled' ? 'observed' : null,
      })
    }
    if (isRunPaused(run) || isRunClosed(run)) deny('A produção está pausada ou encerrada. Retome a produção antes do lote.')
    if (batch.status !== 'paused') deny('O lote não está pausado.')
    if ((side === 'reference' ? run.referenceGenerationMode : run.sceneGenerationMode) === 'manual_flow') deny('Esta etapa está no modo manual do Flow.')
    if (latestBatch(side === 'reference' ? 'scene_frame' : 'reference', scope, run.id)?.status === 'running') deny('Há outro lote do Flow em execução nesta produção. Pause-o antes.')
    const guard = resumeGuard(run, [], true, side === 'scene_frame' ? latestBatch('scene_frame', scope, run.id)?.brollDownloadQuality : undefined)
    const chains = side === 'scene_frame' && latestBatch('scene_frame', scope, run.id)?.autoChainBrollVideos !== false
    return make('Retomar ' + name, [batchLine(side, batch), ...(chains ? ['Cenas de B-roll com frame aprovado seguem para a geração de vídeo no Flow.'] : []),
      'Itens reprovados ou com falha podem ser gerados de novo.', ...guard], [batch.batchId, batch.status, batch.lastResumedAt, autonomy], {
      effect: o => side === 'reference' ? o.resumeReferenceBatch(run.id, scope.ownerUserId) : o.resumeSceneFrameBatch(run.id, scope.ownerUserId),
      // lastResumedAt is persisted by the canonical service immediately before its runner starts.
      observe: () => { const b = now(); return b && b.lastResumedAt !== batch.lastResumedAt ? 'observed' : null },
      provenIdle: () => { const b = now(); return !!b && b.status !== 'running' && b.lastResumedAt === batch.lastResumedAt },
    })
  }
  if (action.kind === 'set_comfy_queue_priority' || action.kind === 'cancel_comfy_queue_item') {
    const find = () => listQueueItems(scope, run.id, [...WAITING, 'running', 'cancelled']).find(i => i.id === action.itemId && i.kind === 'comfy_lipsync')
    const item = find()
    if (!item || !(WAITING as readonly string[]).includes(item.status)) return deny('O lote não está mais aguardando na fila do ComfyUI.')
    const facts = [item.id, item.status, item.comfy]
    if (action.kind === 'cancel_comfy_queue_item') return make('Cancelar lote do ComfyUI', [comfyLine(item),
      'O lote ainda não começou. Ele sai da fila e não pode ser retomado; será preciso enviar outro.',
      ...(run.autonomyLevel === 'autonomous_bounded' && !isRunPaused(run) ? ['Modo autônomo ativo: o Atlas pode criar outro lote. Pause a produção se não quiser isso.'] : [])], [facts, autonomy], {
      effect: o => o.cancelComfyQueueItem(item.id), observe: () => find()?.status === 'cancelled' ? 'observed' : null,
    })
    const priority = NEURAL_QUEUE_LEVELS[action.level]
    if (item.priority === priority) deny('O lote já está com esta prioridade.')
    return make('Mudar prioridade no ComfyUI', [comfyLine(item), `Nova prioridade: ${LEVEL_LABEL[action.level]}.`,
      'A fila é compartilhada: a mudança pode adiantar ou atrasar lotes de outras produções. Não inicia GPU nem altera limites.'], [facts, item.priority], {
      effect: o => o.setComfyQueuePriority(item.id, priority), observe: () => find()?.priority === priority ? 'observed' : null,
    })
  }
  if (action.kind !== 'reconcile_external_job') return deny('Operação de fila não reconhecida.')
  const b = completedEvidence(scope, run, action.targetRequestId)
  if (deep) await verifyHash(b)
  return make('Conciliar envio incerto', [
    `Envio: ${TOOL_LABEL[b.entry.toolName] ?? 'geração externa'}${b.entry.sceneNumber != null ? ' · cena ' + b.entry.sceneNumber : ''}.`,
    'Comprovação: a mídia importada existe, está íntegra e corresponde ao job do provedor.',
    `Custo já registrado: ${b.credits} crédito(s) e US$ ${b.usd.toFixed(4)}.`,
    'O registro passa de incerto para concluído e cobrado. Nada é gerado ou reenviado.',
  ], [b.entry.id, b.entry.updatedAt, b.providerJobId, b.credits, b.usd, b.sha256], {
    effect: o => o.reconcileExternalJob(run.id, scope.ownerUserId, { targetRequestId: action.targetRequestId, providerOutcome: 'completed_and_billed',
      actualCredits: b.credits, actualUsd: b.usd, providerJobId: b.providerJobId, reconciliationNote: 'Atlas Neural: mídia, job e custo canônicos comprovados.' }),
    observe: () => aiStudioRepository.getCostLedgerByRequestId(action.targetRequestId)?.status === 'committed' ? 'observed' : null,
  })
}

export async function dispatchQueue(scope: NeuralProductionScope, action: NeuralQueueAction, fingerprint: string,
  _requestId: string, assertCurrent: () => Promise<void>): Promise<NeuralProductionEvidence> {
  let plan: Prepared, live: Live
  try {
    live = await liveOrchestrator()
    plan = await prepare(scope, action)
    if (plan.preview.fingerprint !== fingerprint) deny('Os dados da fila mudaram.')
    await assertCurrent()
    // Hashing the media can take time: compare the cheap facts once more, then the authorization last.
    plan = await prepare(scope, action, false)
    if (plan.preview.fingerprint !== fingerprint) deny('Os dados da fila mudaram.')
    await assertCurrent()
  } catch (error) {
    throw new NeuralNoEffectError(error instanceof Error ? error.message : 'Verificação não concluída.')
  }
  try { await plan.effect(live) } catch (error) {
    if (plan.provenIdle?.()) throw new NeuralNoEffectError('O lote não foi retomado: ' + (error instanceof Error ? error.message : 'falha antes do início.'))
    throw error
  }
  const kind = plan.observe()
  if (!kind) throw Error('O estado canônico não comprova o efeito.')
  return { kind, evidenceId: evidenceFor(action) }
}

/** Only a batch pause can remain 'submitted' (in-flight items finishing). */
export async function reconcileQueue(scope: NeuralProductionScope, action: NeuralQueueAction, evidenceId: string) {
  const run = boundRun(scope, await verifyScope(scope), action.runId)
  const parts = batchKind.exec(action.kind)
  if (evidenceId !== evidenceFor(action) || parts?.[1] !== 'pause' || !('batchId' in action)) return 'unknown' as const
  const batch = parts[2] === 'reference' ? aiStudioRepository.getReferenceBatch(action.batchId) : aiStudioRepository.getSceneFrameBatch(action.batchId)
  if (!batch || batch.runId !== run.id || batch.ownerUserId !== scope.ownerUserId || batch.projectId !== scope.projectId) return 'unknown' as const
  if (batch.status === 'paused') return 'completed' as const
  if (batch.status === 'running') return batch.pauseReason === 'user' ? 'pending' as const : 'unknown' as const
  // The batch ended by itself before the pause took effect: the pause did not happen, and nothing is running.
  return ['completed', 'cancelled', 'failed'].includes(batch.status) ? 'failed' as const : 'unknown' as const
}

const NAMES: Record<NeuralQueueAction['kind'], string> = {
  pause_production: 'Pausar produção', resume_production: 'Retomar produção', cancel_pending_jobs: 'Cancelar pendentes',
  pause_reference_batch: 'Pausar lote de referências', resume_reference_batch: 'Retomar lote de referências', cancel_reference_batch: 'Cancelar lote de referências',
  pause_scene_frame_batch: 'Pausar lote de frames e B-roll', resume_scene_frame_batch: 'Retomar lote de frames e B-roll', cancel_scene_frame_batch: 'Cancelar lote de frames e B-roll',
  set_comfy_queue_priority: 'Mudar prioridade no ComfyUI', cancel_comfy_queue_item: 'Cancelar lote do ComfyUI', reconcile_external_job: 'Conciliar envio incerto',
}
async function options(scope: NeuralProductionScope): Promise<NeuralProductionOption[]> {
  const channelId = await verifyScope(scope)
  const found: NeuralProductionOption[] = []
  const add = async (action: NeuralQueueAction) => {
    if (found.length >= 12) return
    try {
      const { preview } = await prepare(scope, action, false, channelId)
      found.push({ action, label: NAMES[action.kind] + ' · ' + preview.detail[0], detail: preview.detail.slice(1).join(' ').slice(0, 480) })
    } catch { /* not eligible */ }
  }
  for (const { id: runId } of listScopeRuns(scope, channelId)) {
    for (const kind of ['pause_production', 'resume_production', 'cancel_pending_jobs'] as const) await add({ kind, runId })
    for (const e of uncertainEntries(scope, runId).slice(0, 3)) if (isNeuralProductionId(e.requestId)) await add({ kind: 'reconcile_external_job', runId, targetRequestId: e.requestId })
    for (const side of ['reference', 'scene_frame'] as const) {
      const batch = latestBatch(side, scope, runId)
      if (batch) for (const verb of ['pause', 'resume', 'cancel'] as const) await add({ kind: `${verb}_${side}_batch`, runId, batchId: batch.batchId })
    }
    for (const item of listQueueItems(scope, runId, WAITING).filter(i => i.kind === 'comfy_lipsync').slice(0, 3)) {
      await add({ kind: 'set_comfy_queue_priority', runId, itemId: item.id, level: item.priority === NEURAL_QUEUE_LEVELS.high ? 'normal' : 'high' })
      await add({ kind: 'cancel_comfy_queue_item', runId, itemId: item.id })
    }
  }
  return found
}
async function status(scope: NeuralProductionScope): Promise<NeuralProductionStatusLine[]> {
  const channelId = await verifyScope(scope)
  return listScopeRuns(scope, channelId).flatMap(run => {
    const label = runLabel(run), lines: NeuralProductionStatusLine[] = []
    lines.push({ label, value: `${isRunClosed(run) ? 'encerrada ou exportada' : isRunPaused(run) ? 'pausada' : 'ativa'} · ${run.autonomyLevel === 'autonomous_bounded' ? 'modo autônomo' : 'modo guiado'}` })
    for (const side of ['reference', 'scene_frame'] as const) {
      const b = latestBatch(side, scope, run.id)
      if (b) lines.push({ label: side === 'reference' ? 'Referências' : 'Frames e B-roll', value: `${BATCH_STATE[b.status] ?? 'estado desconhecido'} · ${b.approvedCount} de ${b.totalTargets} aprovados` })
    }
    const items = listQueueItems(scope, run.id)
    if (items.length) lines.push({ label: 'Filas', value: `${items.filter(i => i.status !== 'running').length} aguardando ou pausado(s) · ${items.filter(i => i.status === 'running').length} em execução` })
    const uncertain = uncertainEntries(scope, run.id).length
    if (uncertain) lines.push({ label: 'Cobranças incertas', value: `${uncertain} envio(s) a conciliar` })
    if (!gpuCap(run) && !isRunClosed(run)) lines.push({ label: 'Teto de GPU', value: 'não definido; a retomada de trabalho de GPU fica bloqueada' })
    return lines
  })
}

export const queueFamily: NeuralActionFamily<NeuralQueueAction> = {
  id: 'queue', label: 'Filas e produção',
  kinds: ['pause_production', 'resume_production', 'cancel_pending_jobs', 'pause_reference_batch', 'resume_reference_batch', 'cancel_reference_batch',
    'pause_scene_frame_batch', 'resume_scene_frame_batch', 'cancel_scene_frame_batch', 'set_comfy_queue_priority', 'cancel_comfy_queue_item', 'reconcile_external_job'],
  preview: async (scope, action) => (await prepare(scope, action)).preview,
  dispatch: dispatchQueue, reconcile: reconcileQueue,
  // The orchestrator controls accept no request ID, so a lost receipt cannot be attributed to one request.
  recover: async () => null,
  options, status,
}
