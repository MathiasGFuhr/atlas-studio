/** Production and queue control: pause, resume, cancel, reconcile. */
import { exactKeys, isNeuralProductionId, type NeuralActionSpec } from './common'

type RunKind = 'pause_production' | 'resume_production' | 'cancel_pending_jobs'
export type NeuralBatchKind = 'pause_reference_batch' | 'resume_reference_batch' | 'cancel_reference_batch' |
  'pause_scene_frame_batch' | 'resume_scene_frame_batch' | 'cancel_scene_frame_batch'
/** Closed set of levels: the numeric priority of the canonical queue is never supplied by a model. */
export const NEURAL_QUEUE_LEVELS = { urgent: 10, high: 50, normal: 100, background: 200 } as const
export type NeuralQueueLevel = keyof typeof NEURAL_QUEUE_LEVELS
export type NeuralQueueAction =
  | { [K in RunKind]: { kind: K; runId: string } }[RunKind]
  | { [K in NeuralBatchKind]: { kind: K; runId: string; batchId: string } }[NeuralBatchKind]
  | { kind: 'set_comfy_queue_priority'; runId: string; itemId: string; level: NeuralQueueLevel }
  | { kind: 'cancel_comfy_queue_item'; runId: string; itemId: string }
  | { kind: 'reconcile_external_job'; runId: string; targetRequestId: string }
type Of<K extends NeuralQueueAction['kind']> = Extract<NeuralQueueAction, { kind: K }>
type Catalog = NeuralActionSpec['catalog']

function runSpec<K extends RunKind>(kind: K, catalog: Catalog): NeuralActionSpec<{ kind: K; runId: string }> {
  return { kind, lane: 'control', fields: [], catalog,
    parse: x => x.kind === kind && exactKeys(x, ['kind', 'runId']) && isNeuralProductionId(x.runId) ? { kind, runId: x.runId } : null }
}
function batchSpec<K extends NeuralBatchKind>(kind: K, catalog: Catalog): NeuralActionSpec<{ kind: K; runId: string; batchId: string }> {
  return { kind, lane: 'control', fields: [], catalog,
    parse: x => x.kind === kind && exactKeys(x, ['kind', 'runId', 'batchId']) && isNeuralProductionId(x.runId) && isNeuralProductionId(x.batchId)
      ? { kind, runId: x.runId, batchId: x.batchId } : null }
}
const free = (reason: string): Catalog => ({ effect: 'write', cost: 'local_free', reason })
const priority: NeuralActionSpec<Of<'set_comfy_queue_priority'>> = {
  kind: 'set_comfy_queue_priority', lane: 'control',
  fields: [{ name: 'level', label: 'Prioridade na fila do ComfyUI', type: 'choice', choices: [
    { value: 'urgent', label: 'Urgente' }, { value: 'high', label: 'Alta' },
    { value: 'normal', label: 'Normal' }, { value: 'background', label: 'Segundo plano' }] }],
  parse: x => exactKeys(x, ['kind', 'runId', 'itemId', 'level']) && isNeuralProductionId(x.runId) && isNeuralProductionId(x.itemId) &&
    typeof x.level === 'string' && Object.prototype.hasOwnProperty.call(NEURAL_QUEUE_LEVELS, x.level)
    ? { kind: 'set_comfy_queue_priority', runId: x.runId, itemId: x.itemId, level: x.level as NeuralQueueLevel } : null,
  catalog: free('Muda somente a ordem de um lote que ainda aguarda na fila do ComfyUI; não inicia GPU.'),
}
const cancelItem: NeuralActionSpec<Of<'cancel_comfy_queue_item'>> = {
  kind: 'cancel_comfy_queue_item', lane: 'control', fields: [],
  parse: x => exactKeys(x, ['kind', 'runId', 'itemId']) && isNeuralProductionId(x.runId) && isNeuralProductionId(x.itemId)
    ? { kind: 'cancel_comfy_queue_item', runId: x.runId, itemId: x.itemId } : null,
  catalog: free('Cancela um lote do ComfyUI que ainda não começou, com produção e dono comprovados.'),
}
const reconcile: NeuralActionSpec<Of<'reconcile_external_job'>> = {
  kind: 'reconcile_external_job', lane: 'control', fields: [],
  parse: x => exactKeys(x, ['kind', 'runId', 'targetRequestId']) && isNeuralProductionId(x.runId) && isNeuralProductionId(x.targetRequestId)
    ? { kind: 'reconcile_external_job', runId: x.runId, targetRequestId: x.targetRequestId } : null,
  catalog: free('Registra o desfecho de um envio incerto apenas com mídia, job e custo já comprovados no Atlas; nunca aceita desfecho informado.'),
}
export const NEURAL_QUEUE_SPECS = [
  runSpec('pause_production', free('Pausa a produção e suas filas; o que já foi enviado ao provedor pode terminar e ser cobrado.')),
  runSpec('resume_production', { effect: 'write', cost: 'paid', reason: 'Retoma lotes e filas pausados. Exige teto de GPU já autorizado quando há trabalho de GPU, e Flow restrito a modalidades gratuitas.' }),
  runSpec('cancel_pending_jobs', free('Cancela o que aguarda nas filas da produção; o que já foi enviado pode terminar e ser cobrado.')),
  batchSpec('pause_reference_batch', free('Pausa novos envios do lote de referências.')),
  batchSpec('resume_reference_batch', { effect: 'write', cost: 'free_metered', reason: 'Retoma o lote de referências pausado, somente com Flow restrito a modalidades gratuitas.' }),
  batchSpec('cancel_reference_batch', free('Cancela o restante do lote de referências; as aprovadas ficam.')),
  batchSpec('pause_scene_frame_batch', free('Pausa novos envios do lote de frames e B-roll.')),
  batchSpec('resume_scene_frame_batch', { effect: 'write', cost: 'free_metered', reason: 'Retoma o lote de frames e B-roll pausado, somente com Flow restrito a modalidades gratuitas.' }),
  batchSpec('cancel_scene_frame_batch', free('Cancela o restante do lote de frames e B-roll; as mídias aprovadas ficam.')),
  priority, cancelItem, reconcile,
] as unknown as readonly NeuralActionSpec<NeuralQueueAction>[]
