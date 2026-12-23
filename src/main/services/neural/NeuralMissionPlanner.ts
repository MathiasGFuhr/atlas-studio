/** Deterministic planner: same observed facts and options, same plan. No I/O and no execution. */
import { NEURAL_MISSION_STAGES, NEURAL_MISSION_STAGE_LABELS, type NeuralMissionPlan, type NeuralMissionStage, type NeuralMissionStageId,
  type NeuralMissionTarget } from '../../../shared/neural/missions'
import { neuralActionLane, neuralActionSpec, type NeuralProductionOption, type NeuralProductionPlanView } from '../../../shared/neural/productionActions'

export type MissionCount = { required: number; approved: number; review: number }
export type MissionFacts = {
  runId: string; paused: boolean; cancelled: boolean; concepts: number; conceptApproved: boolean
  bible: 'missing' | 'draft' | 'approved'; referencesPlanned: boolean; references: MissionCount; scenes: number
  frames: MissionCount; broll: MissionCount; lipsync: MissionCount
  referencesRunning: boolean; framesRunning: boolean; lipsyncRunning: boolean
  flowBlocked: string | null; gpuCapDefined: boolean; timelineClips: number; exported: boolean
  publication: 'none' | 'scheduled' | 'published'; uncertainCharges: number
}
const complete = (c: MissionCount) => c.approved >= c.required

export function deriveMissionStages(f: MissionFacts, target: NeuralMissionTarget): NeuralMissionStage[] {
  const out = new Map<NeuralMissionStageId, NeuralMissionStage>()
  const done = (id: NeuralMissionStageId) => out.get(id)?.state === 'done'
  function put(id: NeuralMissionStageId, isDone: boolean, doneReason: string, needs: NeuralMissionStageId[], ready: string, stop?: [NonNullable<NeuralMissionStage['cause']>, string] | null) {
    const missing = needs.filter(n => !done(n))
    out.set(id, isDone ? { id, state: 'done', reason: doneReason }
      : missing.length ? { id, state: 'blocked', cause: 'previous', reason: 'Depende de: ' + missing.map(n => NEURAL_MISSION_STAGE_LABELS[n]).join(', ') + '.' }
      : f.paused ? { id, state: 'blocked', cause: 'paused', reason: 'A produção está pausada.' }
      : stop ? { id, state: 'blocked', cause: stop[0], reason: stop[1] } : { id, state: 'ready', reason: ready })
  }
  const progress = (c: MissionCount, what: string) => `${c.approved} de ${c.required} ${what} aprovados${c.review ? `; ${c.review} aguardando sua revisão` : ''}.`
  const media = (running: boolean, c: MissionCount, what: string, budget: string | null): [NonNullable<NeuralMissionStage['cause']>, string] | null =>
    running ? ['in_progress', 'Em andamento: ' + progress(c, what)] : budget && c.approved + c.review < c.required ? ['budget', budget] : null

  put('concept', f.conceptApproved, 'Conceito aprovado.', [], f.concepts ? `${f.concepts} proposta(s) aguardam sua escolha.` : 'Ainda não há propostas de conceito.')
  put('visual_bible', f.bible === 'approved', 'Bíblia visual aprovada.', ['concept'], f.bible === 'draft' ? 'A bíblia visual aguarda sua aprovação.' : 'A bíblia visual ainda não foi criada.')
  put('references', f.referencesPlanned && complete(f.references), f.references.required ? progress(f.references, 'itens obrigatórios') : 'Todas as referências obrigatórias já estão registradas.', ['visual_bible'],
    f.referencesPlanned ? progress(f.references, 'itens obrigatórios') : 'As referências ainda não foram planejadas.', media(f.referencesRunning, f.references, 'itens', f.flowBlocked))
  put('storyboard', f.scenes > 0, `${f.scenes} cenas planejadas.`, ['references'], 'O storyboard ainda não foi planejado.')
  const planned = f.scenes > 0
  put('frames', planned && complete(f.frames), progress(f.frames, 'frames'), ['storyboard'], progress(f.frames, 'frames'), media(f.framesRunning, f.frames, 'frames', f.flowBlocked))
  put('broll', planned && complete(f.broll), f.broll.required ? progress(f.broll, 'vídeos') : 'Este storyboard não tem B-roll.', ['frames'], progress(f.broll, 'vídeos'), media(f.framesRunning, f.broll, 'vídeos', f.flowBlocked))
  put('lipsync', planned && complete(f.lipsync), f.lipsync.required ? progress(f.lipsync, 'vídeos') : 'Este storyboard não tem LipSync.', ['frames'], progress(f.lipsync, 'vídeos'),
    media(f.lipsyncRunning, f.lipsync, 'vídeos', f.gpuCapDefined ? null : 'Defina um teto de GPU em US$ na produção.'))
  put('timeline', f.timelineClips > 0 && done('broll') && done('lipsync'), `Montagem com ${f.timelineClips} clipes.`, ['broll', 'lipsync'], 'As cenas estão prontas para montar.')
  put('export', f.exported, 'Exportação final registrada. Alterações posteriores na montagem exigem exportar de novo.', ['timeline'], 'A montagem está pronta para sua revisão e exportação.')
  if (target === 'publication') put('publication', f.publication !== 'none',
    f.publication === 'published' ? 'Marcada como publicada na agenda do Atlas. Isso não comprova a publicação no YouTube.' : 'Data registrada na agenda do Atlas. Isso não comprova envio ao YouTube.',
    ['export'], 'Falta registrar a data de publicação.')
  return NEURAL_MISSION_STAGES.flatMap(id => out.get(id) ?? [])
}

/** Which typed actions move each stage. Unknown kinds are never recommended. */
export const MISSION_STAGE_ACTIONS: Partial<Record<NeuralMissionStageId, readonly string[]>> = {
  // Concept approval is the owner's artistic decision: the planner never picks a proposal.
  references: ['resume_reference_batch', 'generate_reference_batch', 'generate_flow_reference'],
  frames: ['resume_scene_frame_batch', 'generate_scene_frames'],
  broll: ['resume_scene_frame_batch', 'generate_broll'],
  lipsync: ['generate_lipsync', 'authorize_production_budget'],
  timeline: ['assemble_editor_timeline'],
  export: ['export_final_video'],
  publication: ['schedule_video'],
}
const WHERE: Record<NeuralMissionStageId, string> = {
  concept: 'Escolha o conceito na produção.', visual_bible: 'Crie ou aprove a bíblia visual na produção.', references: 'Gere ou revise as referências na produção.',
  storyboard: 'Planeje o storyboard na produção.', frames: 'Gere ou revise os frames na produção.', broll: 'Gere ou revise os B-rolls na produção.',
  lipsync: 'Gere ou revise as performances na produção.', timeline: 'Monte a timeline na produção.', export: 'Revise e exporte no Editor.', publication: 'Registre a data na Central de Produção.',
}
/** Actions without an internal ID are not listed as options: the owner fills them in from the blank contract. */
function blankOption(kinds: readonly string[]): NeuralProductionOption | null {
  const blank = kinds.map(k => neuralActionSpec(k)?.blank).find(Boolean)
  return blank ? { action: structuredClone(blank.action) as NeuralProductionOption['action'], label: blank.label, detail: 'Preencha os campos antes de gerar o plano.' } : null
}
const belongs = (o: NeuralProductionOption, runId: string) => !('runId' in o.action) || o.action.runId === runId

export function planMission(facts: MissionFacts, target: NeuralMissionTarget, options: NeuralProductionOption[], pending: NeuralProductionPlanView[],
  historyAvailable: boolean): NeuralMissionPlan {
  const stages = deriveMissionStages(facts, target)
  const open = stages.find(s => s.state !== 'done') ?? null
  const result = (status: NeuralMissionPlan['status'], message: string, option: NeuralProductionOption | null = null, stage = open): NeuralMissionPlan =>
    ({ status, stages, next: { stage: stage?.id ?? null, message, option: option && { action: option.action, label: option.label, detail: option.detail } } })
  const usable = options.filter(o => belongs(o, facts.runId))
  const pick = (...kinds: string[]) => { for (const k of kinds) { const o = usable.find(x => x.action.kind === k); if (o) return o } return null }
  if (!historyAvailable) return result('stopped', 'O histórico durável de ações não pôde ser lido. A missão não recomenda novas ações.')
  if (pending.some(p => p.state === 'started' || p.state === 'uncertain')) return result('stopped', 'Há uma ação com resultado incerto. Verifique-a antes de continuar; ela não será repetida.')
  if (facts.uncertainCharges) return result('stopped', `Há ${facts.uncertainCharges} envio(s) com cobrança incerta. Concilie antes de gerar mais.`, pending.some(p => p.lane === 'control') ? null : pick('reconcile_external_job'))
  if (facts.cancelled) return result('stopped', 'A produção foi cancelada ou encerrada sem exportação comprovada.')
  if (!open) return result('completed', 'Todas as etapas desta missão estão comprovadas.')
  const waiting = (kind: string) => pending.some(p => p.lane === neuralActionLane({ kind } as NeuralProductionOption['action']))
  if (facts.paused) {
    const resume = pick('resume_production')
    if (resume && waiting(resume.action.kind)) return result('waiting', 'Uma ação de controle ainda aguarda verificação.')
    return resume ? result('actionable', 'A produção está pausada. Retomá-la libera as próximas etapas.', resume)
      : result('stopped', 'A produção está pausada e não atende às condições para retomar pelo Neural. Confira o teto de GPU, a modalidade do Flow e as filas.')
  }
  const active = stages.filter(s => s.state === 'ready' || s.cause === 'budget')
  let held = false
  for (const stage of active) {
    // Without a production cap, only an action whose own limit is filled in by the owner may be suggested.
    const kinds = (MISSION_STAGE_ACTIONS[stage.id] ?? []).filter(k => stage.cause !== 'budget' || neuralActionSpec(k)?.fields.some(f => f.ownerOnly))
    const option = pick(...kinds) ?? blankOption(kinds)
    if (!option) continue
    if (waiting(option.action.kind)) { held = true; continue }
    return result('actionable', NEURAL_MISSION_STAGE_LABELS[stage.id] + ': ' + stage.reason, option, stage)
  }
  if (held) return result('waiting', 'Uma ação já enviada ainda aguarda verificação antes do próximo passo.')
  const ready = active.find(s => s.state === 'ready')
  if (ready) return result('manual', ready.reason + ' ' + WHERE[ready.id], null, ready)
  const running = stages.find(s => s.cause === 'in_progress')
  if (running) return result('waiting', running.reason, null, running)
  const budget = active.find(s => s.cause === 'budget')
  return budget ? result('stopped', budget.reason, null, budget) : result('stopped', open.reason)
}
