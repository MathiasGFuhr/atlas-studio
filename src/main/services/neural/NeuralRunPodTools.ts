import { getDb } from '../../db/database'
import { ownerStationGate } from '../security/ownerStationGate'
import { runpodHardDeadlineMs } from '../comfy/runpod/runpodLifecycleSafety'
import { resolveNeuralOwner } from './NeuralIdentity'
import { requireNeuralEnabled } from './NeuralAccessPolicy'
import { listNeuralScopeTargets, resolveNeuralTarget } from './NeuralOwnership'
import type { NeuralProductionScope, NeuralProductionStatusLine } from '../../../shared/neural/productionActions'

/**
 * Private local RunPod diagnostics. Do not call the legacy RunPod status wrapper:
 * it uses station-global credentials and may save a suggested Comfy URL.
 * Read only existing canonical tables with a verified AI Studio owner/project/run
 * association. No lazy schema creation, credential reads, network, mutations,
 * raw provider metadata or free-text project/Pod/job IDs.
 */
const MAX_ROWS = 100
const MAX_JSON_CHARS = 65_536
const ENV_STATE_LABELS = new Map<string, string>([
  ['idle', 'inativo'],
  ['waiting_gpu', 'aguardando GPU'],
  ['provisioning', 'provisionando'],
  ['preparing', 'preparando'],
  ['ready', 'pronto registrado'],
  ['rendering', 'renderizando'],
  ['recovering', 'recuperando'],
  ['paused', 'pausado'],
  ['completed', 'concluído registrado'],
  ['failed', 'falha local'],
  ['terminated', 'encerrado registrado'],
])
const TEMP_STATE_LABELS = new Map<string, string>([
  ['creating', 'criação pendente/incerta'],
  ['running', 'execução registrada'],
  ['terminating', 'encerramento pendente'],
  ['terminated', 'encerramento registrado'],
  ['orphan_terminated', 'órfão encerrado no registro'],
  ['never_created', 'não criado segundo registro'],
  ['termination_failed', 'falha no encerramento'],
])
type Row = Record<string, unknown>
type Inventory = { bindings: Row[]; tempPods: Row[] }
const SOURCE = 'Registro local do Atlas; nenhuma consulta ao provedor. Pode estar desatualizado e não confirma a situação da GPU ou da cobrança.'
const START_BLOCKED = 'Iniciar/contratar: somente pela ação de aluguel do Neural, com tarifa consultada, teto, prazo remoto e confirmação nativa, ou pelo fluxo de geração autorizado do Atlas.'
const STOP_BLOCKED = 'Parar/excluir: somente Pod temporário exclusivo desta produção, sem job ativo, com encerramento conferido no provedor. Os demais, no painel RunPod.'

function unavailable(message: string): NeuralProductionStatusLine[] {
  return [
    { label: 'Fonte RunPod', value: SOURCE },
    { label: 'Diagnóstico', value: message },
    { label: 'Iniciar/contratar', value: START_BLOCKED },
    { label: 'Parar/excluir', value: STOP_BLOCKED },
  ]
}

function saneId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
}
function usd(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1_000_000 ? value : null
}
function rate(value: unknown): number | null {
  const n = usd(value)
  return n !== null && n >= 0.0001 ? n : null
}
function stamp(value: unknown): number | null {
  if (typeof value !== 'string' || value.length > 40) return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}
function usdText(value: number): string {
  return 'US$ ' + value.toFixed(4)
}
function summarizeStates(rows: Row[], key: string, labels: ReadonlyMap<string, string>): string {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const state = typeof row[key] === 'string' ? labels.get(row[key] as string) ?? 'desconhecido' : 'desconhecido'
    counts.set(state, (counts.get(state) ?? 0) + 1)
  }
  return Array.from(counts, ([label, count]) => count + ' ' + label).join('; ') || 'Nenhum registro'
}
function jsonCount(value: unknown): number | null {
  if (typeof value !== 'string' || value.length > MAX_JSON_CHARS) return null
  try {
    const items: unknown = JSON.parse(value)
    return Array.isArray(items) && items.length <= 10_000 ? items.length : null
  } catch { return null }
}
function countTotal(rows: Row[], key: string): number | null {
  let total = 0
  for (const row of rows) {
    const count = jsonCount(row[key])
    if (count === null) return null
    total += count
  }
  return total
}
function isConflict(row: Row): boolean {
  // Canonical SQLite EXISTS must be exactly 0; unknown evidence is not clear.
  return row.shared_binding !== 0 || row.shared_registry !== 0
}
function hasOpenTempState(row: Row): boolean {
  return row.state === 'creating' || row.state === 'running' ||
    row.state === 'terminating' || row.state === 'termination_failed'
}
function isOpenEnvironment(row: Row): boolean {
  return ['waiting_gpu', 'provisioning', 'preparing', 'ready', 'rendering', 'recovering'].includes(String(row.environment_state))
}

/** Ownership must be proved by the authenticated main session and the existing
 * project/channel/run ownership policy; the supplied scope is only a selector. */
async function readInventory(scope: NeuralProductionScope): Promise<Inventory | null> {
  if (!scope || !saneId(scope.ownerUserId) || !saneId(scope.projectId)) throw new Error('Escopo RunPod inválido.')
  const { ownerUserId: expectedOwner, projectId: requestedProject } = scope
  await ownerStationGate.assertAllowed()
  const sessionOwner = await resolveNeuralOwner()
  const owner = requireNeuralEnabled(sessionOwner, expectedOwner)
  const target = resolveNeuralTarget(listNeuralScopeTargets(owner), 'project', requestedProject)
  const projectId = target.id
  const channelId = target.channelId
  try {
    const db = getDb()
    // Limit rows and JSON returned across the database adapter; join only
    // unambiguous owner/project/channel runs. Read missing schema as unavailable.
    const bindings = db.prepare(`
      SELECT b.run_id, b.pod_id, b.environment_state, b.cost_per_hr, b.vram_gb, b.storage_mode, b.updated_at, b.terminated_at,
        CASE WHEN length(b.submitted_jobs_json) <= ${MAX_JSON_CHARS} THEN b.submitted_jobs_json ELSE NULL END AS submitted_jobs_json,
        CASE WHEN length(b.pending_jobs_json) <= ${MAX_JSON_CHARS} THEN b.pending_jobs_json ELSE NULL END AS pending_jobs_json,
        EXISTS(SELECT 1 FROM ai_studio_runpod_production_bindings o
          WHERE o.pod_id = b.pod_id AND (o.owner_user_id IS NOT b.owner_user_id
            OR o.project_id IS NOT b.project_id OR o.run_id IS NOT b.run_id)) AS shared_binding,
        EXISTS(SELECT 1 FROM ai_studio_runpod_temp_pods o
          WHERE o.pod_id = b.pod_id AND (o.owner_user_id IS NOT b.owner_user_id
            OR o.project_id IS NOT b.project_id OR o.run_id IS NOT b.run_id)) AS shared_registry
      FROM ai_studio_runpod_production_bindings b
      JOIN ai_studio_runs r ON r.id = b.run_id AND r.owner_user_id = b.owner_user_id AND r.project_id = b.project_id
      WHERE b.owner_user_id = ? AND b.project_id = ? AND r.channel_id IS ?
      ORDER BY b.updated_at DESC, b.run_id ASC LIMIT ${MAX_ROWS + 1}
    `).all(owner, projectId, channelId) as Row[]
    const tempPods = db.prepare(`
      SELECT t.pod_id, t.state, t.cost_per_hr, t.estimated_usd, t.last_activity_at, t.expires_at, t.finished_at,
        EXISTS(SELECT 1 FROM ai_studio_runpod_production_bindings o
          WHERE o.pod_id = t.pod_id AND (o.owner_user_id IS NOT t.owner_user_id
            OR o.project_id IS NOT t.project_id OR o.run_id IS NOT t.run_id)) AS shared_binding,
        EXISTS(SELECT 1 FROM ai_studio_runpod_temp_pods o
          WHERE o.pod_id = t.pod_id AND o.pod_name IS NOT t.pod_name) AS shared_registry
      FROM ai_studio_runpod_temp_pods t
      JOIN ai_studio_runs r ON r.id = t.run_id AND r.owner_user_id = t.owner_user_id AND r.project_id = t.project_id
      WHERE t.owner_user_id = ? AND t.project_id = ? AND r.channel_id IS ?
      ORDER BY t.last_activity_at DESC, t.pod_name ASC LIMIT ${MAX_ROWS + 1}
    `).all(owner, projectId, channelId) as Row[]
    if (bindings.length > MAX_ROWS || tempPods.length > MAX_ROWS) return null
    return { bindings, tempPods }
  } catch { return null }
}

export async function readNeuralRunPodStatus(scope: NeuralProductionScope): Promise<NeuralProductionStatusLine[]> {
  const inventory = await readInventory(scope)
  if (!inventory) return unavailable('Registros locais ausentes, inacessíveis ou acima do limite de leitura segura.')
  const { bindings, tempPods } = inventory
  const conflict = bindings.some(isConflict) || tempPods.some(isConflict)
  const podCount = new Set(bindings.map(row => row.pod_id).filter(saneId)).size
  const active = bindings.filter(isOpenEnvironment)
  const submitted = countTotal(bindings, 'submitted_jobs_json')
  const pending = countTotal(bindings, 'pending_jobs_json')
  const recent = [...bindings.map(row => stamp(row.updated_at)), ...tempPods.map(row => stamp(row.last_activity_at))]
    .filter((x): x is number => x !== null)
  const estimates = tempPods.filter(row => row.state !== 'never_created').map(row => usd(row.estimated_usd))
  const rates = bindings.map(row => rate(row.cost_per_hr)).filter((x): x is number => x !== null)
  const possibleUnclosed = tempPods.filter(row => {
    if (typeof row.state !== 'string' || !TEMP_STATE_LABELS.has(row.state)) return true
    if (!hasOpenTempState(row)) return false
    const expiry = stamp(row.expires_at)
    return row.state !== 'running' || expiry === null || expiry <= Date.now()
  }).length
  return [
    { label: 'Fonte RunPod', value: SOURCE },
    { label: 'Vínculos locais', value: bindings.length
      ? bindings.length + ' registro(s); ' + podCount + ' Pod(s) com ID salvo; ' + active.length + ' em fases de execução registradas.'
      : 'Nenhum vínculo de GPU salvo neste projeto. Isso não comprova ausência de GPU.' },
    { label: 'Fases registradas', value: summarizeStates(bindings, 'environment_state', ENV_STATE_LABELS) },
    { label: 'Jobs nos vínculos locais', value: submitted === null || pending === null
      ? 'Contagem indisponível por metadado ausente ou inválido.'
      : submitted + ' envio(s) salvo(s); ' + pending + ' pendência(s) salva(s). Não é confirmação de execução.' },
    { label: 'Registro de temporários', value: summarizeStates(tempPods, 'state', TEMP_STATE_LABELS) },
    { label: 'Atenção para reconciliação', value: possibleUnclosed
      ? possibleUnclosed + ' registro(s) aberto(s) com transição pendente ou prazo local expirado/incerto. Verifique no RunPod; não reenviar automaticamente.'
      : 'Nenhum alerta desse tipo nos registros lidos. Não comprova encerramento remoto.' },
    { label: 'Exclusividade do vínculo', value: conflict
      ? 'Há associações sobrepostas ou duplicadas. Custos exclusivos e ações de GPU indisponíveis.'
      : 'Nenhum conflito detectado nestas tabelas locais; não comprova exclusividade nem fila remota ociosa.' },
    { label: 'Tarifa horária gravada', value: !rates.length || conflict ? 'Não disponível com escopo inequívoco.'
      : usdText(Math.min(...rates)) + '–' + usdText(Math.max(...rates)) + '/h de compute, registro histórico (não é cotação atual).' },
    { label: 'Estimativa gravada dos temporários', value: conflict || !estimates.length || estimates.some(item => item === null)
      ? 'Não disponível com escopo inequívoco.'
      : usdText(estimates.reduce<number>((sum, item) => sum + (item ?? 0), 0)) + ' acumulado localmente. Não é fatura, saldo ou custo final.' },
    { label: 'Atualização local mais recente', value: recent.length ? new Date(Math.max(...recent)).toISOString() : 'Desconhecida' },
    { label: 'Iniciar/contratar', value: START_BLOCKED },
    { label: 'Parar/excluir', value: STOP_BLOCKED },
  ]
}

/** Estimate only: reuse the canonical 0.88 budget headroom; never authorizes a
 * lease, rent, start, stop, generation or any external charge. */
export async function planNeuralRunPodBudget(
  scope: NeuralProductionScope,
  limits: { maxUsd: number; maxMinutes: number },
): Promise<NeuralProductionStatusLine[]> {
  if (!limits || typeof limits.maxUsd !== 'number' || !Number.isFinite(limits.maxUsd) ||
    limits.maxUsd < 0.01 || limits.maxUsd > 10_000 ||
    !Number.isSafeInteger(limits.maxMinutes) || limits.maxMinutes < 1 || limits.maxMinutes > 1440) {
    throw new Error('Limites inválidos: orçamento de US$ 0,01–10.000 e duração de 1–1440 min.')
  }
  const inventory = await readInventory(scope)
  if (!inventory) return unavailable('Planejamento indisponível: registros locais não verificáveis.')
  const { bindings, tempPods } = inventory
  const candidates = bindings.filter(row => saneId(row.pod_id) && isOpenEnvironment(row) && row.terminated_at === null)
  // Do not arbitrarily select among runs/GPUs or treat a historical terminated
  // pod as a quote. Any conflicting or unresolved open temp records block plan.
  if (candidates.length !== 1 || bindings.some(isConflict) || tempPods.some(isConflict) ||
    tempPods.some(row => typeof row.state !== 'string' || !TEMP_STATE_LABELS.has(row.state)) ||
    tempPods.some(row => hasOpenTempState(row) && (isConflict(row) || row.pod_id !== candidates[0].pod_id ||
      row.state !== 'running' || (stamp(row.expires_at) ?? 0) <= Date.now()))) {
    return unavailable('Planejamento requer exatamente um vínculo local de GPU em fase ativa, sem conflitos ou transições de temporários pendentes.')
  }
  const costPerHr = rate(candidates[0].cost_per_hr)
  if (costPerHr === null) return unavailable('Planejamento requer tarifa positiva já registrada no vínculo local único.')
  const initial = 0
  const deadlineMs = runpodHardDeadlineMs({ startedAtMs: initial, maxUsd: limits.maxUsd, maxMinutes: limits.maxMinutes, costPerHr })
  const seconds = Math.floor((deadlineMs - initial) / 1000)
  if (!Number.isSafeInteger(seconds) || seconds < 0) return unavailable('Planejamento indisponível: cálculo de duração não verificável.')
  const historicalTime = stamp(candidates[0].updated_at)
  return [
    { label: 'Tipo de planejamento', value: 'Projeção de compute usando tarifa histórica. Nenhuma solicitação, lease ou confirmação financeira emitida.' },
    { label: 'Tarifa local', value: usdText(costPerHr) + '/h; ' + (historicalTime === null ? 'data desconhecida' : new Date(historicalTime).toISOString()) },
    { label: 'Limites consultados', value: usdText(limits.maxUsd) + '; ' + limits.maxMinutes + ' min' },
    { label: 'Duração teórica conservadora', value: Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s; estimativa com 12% de margem no orçamento de compute (algoritmo canônico).' },
    { label: 'Compute estimado nesse intervalo', value: usdText(seconds * costPerHr / 3600) + ' à tarifa gravada, supondo que a tarifa de compute registrada se mantenha constante.' },
    { label: 'Exclusões', value: 'Não inclui storage, rede, tributos, encargos, cobranças anteriores, outras GPUs/projetos, variação de tarifa, nem latência de desligamento. Não é garantia de custo ou cotação em tempo real.' },
    { label: 'Próximo passo', value: 'Revise tarifas atuais, autorização explícita, prazo de parada no provedor, disponibilidade de GPU e isolamento das filas no fluxo RunPod/ComfyUI já existente. Este plano não permite contratação.' },
  ]
}
