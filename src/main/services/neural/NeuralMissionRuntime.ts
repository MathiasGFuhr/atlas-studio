/** Main-only entry points for missions and for recovering unresolved actions. Nothing here dispatches an action:
 * the only write is the mission record, and recovery only reads canonical evidence. */
import { randomUUID } from 'node:crypto'
import { boundedText, isNeuralProductionId } from '../../../shared/neural/actions/common'
import { NEURAL_FENCED_STATES, type NeuralProductionOption, type NeuralProductionPlanView, type NeuralProductionProjectQuery,
  type NeuralProductionScope } from '../../../shared/neural/productionActions'
import { NEURAL_MISSION_STAGE_LABELS, type NeuralCheckAllResult, type NeuralMissionEndInput, type NeuralMissionPlan, type NeuralMissionStage,
  type NeuralMissionStartInput, type NeuralMissionView, type NeuralUnresolvedList } from '../../../shared/neural/missions'
import { planMission } from './NeuralMissionPlanner'
import { listMissionRuns, readMissionFacts } from './NeuralMissionState'
import { readMission, removeMission, writeMission, type StoredMission } from './NeuralMissionStore'
import { authorizeNeuralProduction, listNeuralProductionProjects, readNeuralProductionHistory, readNeuralProductionOptions,
  reconcileNeuralProductionAction } from './NeuralProductionRuntime'

const isPending = (p: NeuralProductionPlanView) => NEURAL_FENCED_STATES.includes(p.state)
async function readHistory(scope: NeuralProductionScope): Promise<{ history: NeuralProductionPlanView[]; available: boolean }> {
  try { return { history: await readNeuralProductionHistory(scope), available: true } } catch { return { history: [], available: false } }
}
async function derive(scope: NeuralProductionScope, mission: StoredMission, options: NeuralProductionOption[],
  pending: NeuralProductionPlanView[], available: boolean): Promise<NeuralMissionPlan> {
  try { return planMission(await readMissionFacts(scope, mission.runId), mission.target, options, pending, available) } catch {
    return { status: 'stopped', stages: [], next: { stage: null, option: null, message: 'A produção desta missão não está disponível ou mudou de vínculo. Encerre a missão e crie outra.' } }
  }
}
/** Records only what changed since the last observation, on the mission as it is stored now. */
function observe(scope: NeuralProductionScope, missionId: string, stages: NeuralMissionStage[]): StoredMission | null {
  const current = readMission(scope)
  if (!current || current.id !== missionId || stages.length === 0) return current
  const at = Date.now()
  const changes = stages.flatMap(s => { const from = current.observed[s.id]; return from && from !== s.state ? [{ at, stage: s.id, from, to: s.state }] : [] })
  if (!changes.length && stages.every(s => current.observed[s.id] === s.state)) return current
  const next: StoredMission = { ...current, updatedAt: at, log: [...current.log, ...changes].slice(-30), observed: Object.fromEntries(stages.map(s => [s.id, s.state])) }
  writeMission(scope, next)
  return next
}
export async function getNeuralMission(input: NeuralProductionProjectQuery): Promise<NeuralMissionView> {
  const scope = await authorizeNeuralProduction(input)
  const runs = await listMissionRuns(scope)
  const { history, available } = await readHistory(scope)
  const pending = history.filter(isPending)
  const stored = readMission(scope)
  const plan = stored ? await derive(scope, stored, available ? await readNeuralProductionOptions(scope) : [], pending, available) : null
  await authorizeNeuralProduction(input)
  const saved = stored && plan ? observe(scope, stored.id, plan.stages) : null
  // Ended or replaced while this read was in progress: never show a plan for another mission.
  const same = !!stored && saved?.id === stored.id
  return { projectId: scope.projectId, runs, pending, historyAvailable: available, plan: same ? plan : null,
    mission: same ? { id: saved.id, target: saved.target, note: saved.note, createdAt: saved.createdAt, updatedAt: saved.updatedAt, log: saved.log } : null }
}
export async function startNeuralMission(input: NeuralMissionStartInput): Promise<NeuralMissionView> {
  const scope = await authorizeNeuralProduction(input)
  if ((input.target !== 'export' && input.target !== 'publication') || !boundedText(input.note, 300) || (input.runId !== null && !isNeuralProductionId(input.runId)))
    throw Error('Dados da missão inválidos.')
  const runs = await listMissionRuns(scope)
  const run = input.runId === null ? (runs.length === 1 ? runs[0] : null) : runs.find(r => r.runId === input.runId) ?? null
  if (!run) throw Error('Escolha a produção desta missão.')
  if (readMission(scope)) throw Error('Este projeto já tem uma missão. Encerre-a antes de criar outra.')
  const now = Date.now()
  writeMission(scope, { id: randomUUID(), ownerUserId: scope.ownerUserId, projectId: scope.projectId, runId: run.runId, target: input.target,
    note: input.note.trim(), createdAt: now, updatedAt: now, log: [], observed: {} })
  return getNeuralMission({ expectedAccountId: input.expectedAccountId, projectId: input.projectId })
}
/** Removes only the goal. The production, its queues and the journal are untouched. */
export async function endNeuralMission(input: NeuralMissionEndInput): Promise<NeuralMissionView> {
  const scope = await authorizeNeuralProduction(input)
  removeMission(scope, input.missionId)
  return getNeuralMission({ expectedAccountId: input.expectedAccountId, projectId: input.projectId })
}
/** Text for the proposal prompt, built from data the caller has already read under consent. */
export async function describeNeuralMission(scope: NeuralProductionScope, options: NeuralProductionOption[]): Promise<{ text: string; next: NeuralProductionOption | null } | null> {
  const stored = readMission(scope)
  if (!stored) return null
  const { history, available } = await readHistory(scope)
  const plan = await derive(scope, stored, options, history.filter(isPending), available)
  return { next: plan.next.option, text: [`Objetivo: levar o clipe até ${stored.target === 'export' ? 'a exportação final' : 'a agenda de publicação'}.${stored.note ? ' Nota do usuário: ' + stored.note : ''}`,
    ...plan.stages.map(s => `${NEURAL_MISSION_STAGE_LABELS[s.id]}: ${{ done: 'pronta', ready: 'liberada', blocked: 'bloqueada' }[s.state]} — ${s.reason}`),
    'Próximo passo calculado pelo Atlas: ' + plan.next.message].join('\n').slice(0, 2_000) }
}

/** Unresolved actions in every project this account can prove to own, including those left by a restart. */
export async function listNeuralUnresolvedActions(input: { expectedAccountId: string }): Promise<NeuralUnresolvedList> {
  const result: NeuralUnresolvedList = { items: [], unreadableProjects: 0 }
  for (const project of await listNeuralProductionProjects(input.expectedAccountId)) {
    try {
      const scope = await authorizeNeuralProduction({ expectedAccountId: input.expectedAccountId, projectId: project.projectId })
      result.items.push(...(await readNeuralProductionHistory(scope)).filter(isPending).map(plan => ({ projectId: project.projectId, projectLabel: project.label, plan })))
    } catch { result.unreadableProjects++ }
  }
  return result
}
let checking: Promise<NeuralCheckAllResult> | null = null
/** Sequential evidence lookup. It calls the engine's reconcile only, which never dispatches. */
export async function checkAllNeuralUnresolvedActions(input: { expectedAccountId: string }): Promise<NeuralCheckAllResult> {
  if (checking) throw Error('Uma verificação já está em andamento.')
  checking = (async () => {
    const before = await listNeuralUnresolvedActions(input)
    let notVerified = 0
    for (const item of before.items) {
      try { await reconcileNeuralProductionAction({ expectedAccountId: input.expectedAccountId, projectId: item.projectId, planId: item.plan.id }) } catch { notVerified++ }
    }
    const after = await listNeuralUnresolvedActions(input)
    // Unreadable projects are not counted as resolved: only records that were read before and are proven now.
    const still = new Set(after.items.map(i => i.plan.id))
    const resolved = after.unreadableProjects > before.unreadableProjects ? 0 : before.items.filter(i => !still.has(i.plan.id)).length
    return { ...after, checked: before.items.length, resolved, notVerified }
  })()
  try { return await checking } finally { checking = null }
}
