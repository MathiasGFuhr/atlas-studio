/** Storyboard, concept, captions, native editor and local exports through the live AI Studio orchestrator. */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { editorRepository } from '../../../repositories/editorRepository'
import { summarizeProgressiveTimeline } from '../../../../shared/editor/progressiveEdit'
import type { NeuralProductionEvidence } from '../../../../shared/neural/productionActions'
import type { AiStudioProductionOrchestrator } from '../../aiStudio/AiStudioProductionOrchestrator'
import { handleTimelineRollback } from '../../aiStudio/agentWorkspaceTools'
import { getRunMasterTrack } from '../../aiStudio/ltxSceneInputBinding'
import { getMusicStructureReviewState } from '../../aiStudio/musicStructureReview'
import { NeuralNoEffectError, type NeuralReconcileOutcome } from './types'
import { assertIdle, assertNotPaused, changes, observed, oneLine, ownedEditor, ownedRun, projectFolder, refuse, REQUEST, studioHash,
  type StudioContext, type StudioHandlers, type StudioOf, type StudioPlan, type StudioRun } from './studioContext'

export type EditorKind = 'update_scene_prompt' | 'approve_creative_concept' | 'export_captions_file' | 'assemble_editor_timeline' |
  'restore_ai_timeline' | 'rollback_editor_timeline' | 'export_local_preview' | 'export_final_video'
type ExportAction = StudioOf<'export_local_preview'> | StudioOf<'export_final_video'>
const live = (o: AiStudioProductionOrchestrator | null): AiStudioProductionOrchestrator => o ?? refuse('Serviço de produção indisponível.')
const ENGINES = { flow: ['flowPrompt', 'Imagem (Flow)'], ltx: ['ltxPrompt', 'LipSync (LTX)'], veo: ['veoPrompt', 'Vídeo (Veo)'] } as const

function masterTrack(ctx: StudioContext, run: StudioRun) {
  const track = getRunMasterTrack(run)
  return track && track.projectId === ctx.project.id ? track : refuse('A produção não tem faixa master vinculada ao projeto.')
}
function timelineState(editorId: string) {
  const current = aiStudioRepository.getEditorTimelineWithVersion(editorId)
  if (!current) return refuse('Projeto do Editor não encontrado.')
  const meta = editorRepository.getAiTimelineMeta(editorId)
  return { ...current, meta, summary: summarizeProgressiveTimeline(current.timeline), hash: studioHash(current.timeline) }
}
type Timeline = ReturnType<typeof timelineState>
const describe = (t: Timeline) => `Timeline atual: versão ${t.version}, ${t.timeline.clips.length} clipes, ${t.meta.hasManualEdits ? 'com edições manuais' : 'sem edições manuais'}.`
/** Canonical snapshot, so the person can undo with rollback_editor_timeline. */
function keepVersion(t: Timeline, label: string, requestId: string) {
  editorRepository.saveTimelineSnapshot({ projectId: t.editorProjectId, version: t.version, timeline: t.timeline, label, requestId, actor: 'user' })
}

// ——— Exports ———
/** Only this process knows an export is still rendering; the durable proof is the canonical metadata file. */
const rendering = new Map<string, 'running' | 'failed'>()
const QUICK_RESULT_MS = 1500
const exportName = (kind: ExportAction['kind'], requestId: string) => (kind === 'export_final_video' ? 'clipe_final-' : 'previa-') + requestId.slice('neural-production-'.length).toLowerCase()
async function fileHash(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}
async function exportOutcome(ctx: StudioContext, action: ExportAction, requestId: string): Promise<NeuralReconcileOutcome> {
  if (!REQUEST.test(requestId)) return 'unknown'
  const root = projectFolder(ctx), name = exportName(action.kind, requestId)
  const metaPath = path.join(root, '09_Exportacao', name + '-meta.json')
  let meta: Record<string, unknown> | null = null
  try {
    const stat = fs.lstatSync(metaPath)
    if (stat.isFile() && stat.size < 20_000_000) meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>
  } catch { /* no canonical metadata yet */ }
  if (!meta) return rendering.get(requestId) === 'running' ? 'pending' : rendering.get(requestId) === 'failed' ? 'failed' : 'unknown'
  const run = ownedRun(ctx, action.runId)
  if (meta.exportKind !== (action.kind === 'export_final_video' ? 'final_approved' : 'preview_experimental') ||
      meta.usedEditorTimeline !== true || !run.editorProjectId || meta.editorProjectId !== run.editorProjectId) return 'unknown'
  if (meta.verificationPassed !== true) return 'failed'
  const output = path.join(root, action.kind === 'export_final_video' ? 'Exportação' : '09_Exportacao', name + '.mp4')
  try {
    const stat = fs.lstatSync(output)
    return stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && await fileHash(output) === meta.sha256 ? 'completed' : 'unknown'
  } catch { return 'unknown' }
}
export async function reconcileExport(ctx: StudioContext, action: ExportAction, requestId: string): Promise<NeuralReconcileOutcome> {
  return exportOutcome(ctx, action, requestId)
}
export async function recoverExport(ctx: StudioContext, action: ExportAction, requestId: string): Promise<NeuralProductionEvidence | null> {
  const outcome = await exportOutcome(ctx, action, requestId)
  return outcome === 'completed' ? { kind: 'observed', evidenceId: requestId } : outcome === 'unknown' ? null : { kind: 'submitted', evidenceId: requestId }
}
async function startExport(ctx: StudioContext, action: ExportAction, requestId: string, orchestrator: AiStudioProductionOrchestrator): Promise<NeuralProductionEvidence> {
  const name = exportName(action.kind, requestId)
  rendering.set(requestId, 'running')
  const work = orchestrator.exportLocalPreview(action.runId, ctx.scope.ownerUserId, {
    exportKind: action.kind === 'export_final_video' ? 'final_approved' : 'preview_experimental', outputFileName: name + '.mp4', useEditorTimeline: true,
  }).then(result => {
    // Single-flight may hand back an export started on another screen: that is not this request.
    const mine = path.basename(result.outputPath, '.mp4') === name
    if (mine) rendering.delete(requestId); else rendering.set(requestId, 'failed')
    return mine
  }, () => { rendering.set(requestId, 'failed'); return false })
  let timer: ReturnType<typeof setTimeout> | undefined
  const quick = await Promise.race([work, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), QUICK_RESULT_MS) })])
  clearTimeout(timer)
  if (quick === null) return { kind: 'submitted', evidenceId: requestId }
  const outcome = await exportOutcome(ctx, action, requestId)
  if (outcome === 'completed') return { kind: 'observed', evidenceId: requestId }
  const root = projectFolder(ctx)
  const left = ['09_Exportacao', 'Exportação'].some(dir => fs.existsSync(path.join(root, dir, name + '.mp4')) || fs.existsSync(path.join(root, dir, name + '-meta.json')))
  if (!quick && !left) throw new NeuralNoEffectError('A exportação foi recusada antes de criar um arquivo.')
  return { kind: 'submitted', evidenceId: requestId }
}
function exportPlan(ctx: StudioContext, a: ExportAction): StudioPlan {
  const run = ownedRun(ctx, a.runId)
  assertNotPaused(run); assertIdle(ctx, run)
  projectFolder(ctx); masterTrack(ctx, run)
  const t = timelineState(ownedEditor(ctx, run)), final = a.kind === 'export_final_video'
  if (!t.timeline.clips.length) refuse('A timeline do Editor está vazia.')
  if (final && (t.summary.placeholderClipsCount > 0 || !t.summary.readyForFinalExport)) refuse('Timeline incompleta para o vídeo final: ' + (t.summary.exportBlockReasons.join('; ') || 'há cenas sem mídia aprovada') + '.')
  return { title: final ? 'Exportar vídeo final no computador' : 'Exportar prévia no computador',
    detail: [describe(t), `Formato: MP4 ${t.timeline.aspect}, 720p, duração total da timeline.`,
      ...(final ? ['O controle de qualidade do Atlas pode recusar o arquivo se faltar take ou referência aprovada.'] : ['Espaços sem mídia aparecem na prévia.']),
      final ? 'Ao terminar, a produção passa para o estado exportada.' : 'Ao terminar, a produção passa para o estado pronta para revisão.',
      'Cria um arquivo novo na pasta do projeto; nada é substituído. Custo externo: nenhum. A renderização usa este computador e pode levar vários minutos.',
      'Não publica e não envia o vídeo.'],
    facts: { run: { id: run.id, state: run.productionState, status: run.status, track: run.trackId, concept: run.approvedConceptId }, editor: t.editorProjectId, version: t.version, timeline: t.hash },
    apply: (requestId, o) => startExport(ctx, a, requestId, live(o)) }
}

export const EDITOR_HANDLERS: StudioHandlers<EditorKind> = {
  update_scene_prompt: { orchestrator: true, prepare(ctx, a) {
    const run = ownedRun(ctx, a.runId)
    assertIdle(ctx, run)
    const scenes = () => aiStudioRepository.listStoryboardScenes(run.id, ctx.scope.ownerUserId).filter(s => s.sceneNumber === a.sceneNumber && s.projectId === ctx.project.id)
    const found = scenes(), scene = found[0], [field, label] = ENGINES[a.engine]
    if (found.length !== 1 || !scene) return refuse('Cena ausente ou ambígua no storyboard.')
    return { title: `Alterar prompt da cena ${a.sceneNumber}: ${label}`,
      facts: { run: run.id, scene: scene.id, flow: scene.flowPrompt, ltx: scene.ltxPrompt, veo: scene.veoPrompt, status: scene.status },
      detail: [...changes([['Prompt', scene[field], a.prompt]]), 'Mídias já geradas para a cena continuam salvas, mas podem não corresponder ao novo prompt. Nada é gerado agora.'],
      apply(requestId, o) {
        live(o).updateScenePrompt(run.id, ctx.scope.ownerUserId, a.sceneNumber, { [field]: a.prompt })
        const now = scenes()
        return observed(ctx, a, requestId, now.length === 1 && now[0]![field] === a.prompt)
      } }
  } },
  approve_creative_concept: { orchestrator: true, prepare(ctx, a) {
    const run = ownedRun(ctx, a.runId)
    assertNotPaused(run); assertIdle(ctx, run)
    // Any other autonomy level makes approveConcept start the art direction, which spends the AI subscription.
    if (run.autonomyLevel !== 'step_by_step') refuse('Fora do modo passo a passo, aprovar o conceito inicia a direção de arte com IA. Aprove na tela da produção.')
    if (run.approvedConceptId || aiStudioRepository.getLatestVisualBible(run.id)) refuse('A produção já tem conceito aprovado. A troca pode apagar etapas prontas; faça na tela da produção.')
    if (getMusicStructureReviewState(getRunMasterTrack(run, { raw: true }), run.productionConfig?.musicStructureReview).needsConfirmation) refuse('Confirme a estrutura da música antes de aprovar o conceito.')
    const c = aiStudioRepository.listConcepts(run.id).find(x => x.id === a.conceptId)
    if (!c || c.runId !== run.id || c.projectId !== ctx.project.id || c.status !== 'proposed') return refuse('Conceito ausente ou indisponível para aprovação.')
    const concept = { ...c, updatedAt: undefined }
    return { title: 'Aprovar conceito: ' + oneLine(c.title, 120), facts: { run: run.id, status: run.status, state: run.productionState, concept },
      detail: ['Formato: ' + c.format, 'Roteiro:\n' + String(c.summaryScript ?? '').slice(0, 3000), 'Locações: ' + oneLine((c.locations ?? []).join('; '), 900),
        'Figurino: ' + oneLine((c.wardrobeLooks ?? []).join('; '), 900), 'Montagem: ' + oneLine(String(c.editingStrategy ?? ''), 900),
        'Esta é a sua decisão artística. Registra apenas a escolha: não inicia direção de arte e não autoriza geração paga.'],
      async apply(requestId, o) {
        await live(o).approveConcept(run.id, ctx.scope.ownerUserId, c.id, 'Aprovado pelo usuário na confirmação nativa do Atlas Neural.', { autoStartArtDirection: false })
        return observed(ctx, a, requestId, aiStudioRepository.getRun(run.id)?.approvedConceptId === c.id &&
          aiStudioRepository.listConcepts(run.id).find(x => x.id === c.id)?.status === 'approved')
      } }
  } },
  export_captions_file: { orchestrator: true, prepare(ctx, a) {
    const run = ownedRun(ctx, a.runId), root = projectFolder(ctx), track = masterTrack(ctx, run), file = 'legendas-revisadas.' + a.format
    if (!track.captions.length) refuse('A faixa ainda não tem legendas.')
    const exists = fs.existsSync(path.join(root, '02_Legendas', file))
    return { title: `Exportar legendas em ${a.format.toUpperCase()}`, facts: { run: run.id, track: track.id, captions: studioHash(track.captions), exists },
      detail: ['Faixa: ' + oneLine(track.name), `${track.captions.length} legendas revisadas.`, `Arquivo: ${file}, na pasta de legendas do projeto.`,
        exists ? 'Já existe um arquivo com este nome e ele será substituído pela versão atual.' : 'Cria um arquivo novo.'],
      async apply(requestId, o) {
        const done = live(o).exportCaptions(run.id, ctx.scope.ownerUserId, a.format)
        const written = await fileHash(path.join(root, '02_Legendas', file))
        return observed(ctx, a, requestId, written === createHash('sha256').update(done.content).digest('hex') || written === done.sha256)
      } }
  } },
  assemble_editor_timeline: { orchestrator: true, prepare(ctx, a) {
    const run = ownedRun(ctx, a.runId)
    assertNotPaused(run); assertIdle(ctx, run)
    projectFolder(ctx)
    const track = masterTrack(ctx, run), scenes = aiStudioRepository.listStoryboardScenes(run.id, ctx.scope.ownerUserId)
    if (!scenes.length) refuse('A produção ainda não tem storyboard.')
    // Without a binding the canonical service would adopt any editor of the project, even one nobody proved.
    if (!run.editorProjectId && editorRepository.findByMusicProjectId(ctx.project.id)) refuse('Há um projeto do Editor sem vínculo com esta produção. Abra-o e vincule antes.')
    const before = run.editorProjectId ? timelineState(ownedEditor(ctx, run)) : null
    const media = aiStudioRepository.listSceneAssetsByRun(run.id, ctx.scope.ownerUserId).map(m => [m.sceneNumber, m.assetRole, m.version, m.sha256])
    return { title: 'Montar timeline no Editor',
      facts: { run: { id: run.id, state: run.productionState, status: run.status }, track: track.id, scenes: studioHash(scenes), media: studioHash(media), before: before && [before.editorProjectId, before.version, before.hash] },
      detail: [before ? describe(before) : 'Cria um projeto no Editor para esta produção.', `${scenes.length} cenas no storyboard e ${media.length} mídias registradas.`,
        before?.meta.hasManualEdits ? 'Suas edições manuais são preservadas; só cenas ainda não editadas são atualizadas.' : 'Só entram as mídias já prontas; cenas sem mídia ficam por preencher.',
        ...(before ? ['A versão atual é salva antes, para você poder voltar.'] : []), 'A produção passa para o estado pronta para revisão. Nada é gerado e não há custo externo.'],
      apply(requestId, o) {
        if (before) keepVersion(before, 'Antes de montar pelo Atlas Neural', requestId)
        const done = live(o).assembleNativeTimeline(run.id, ctx.scope.ownerUserId, { allowOverwriteManualEdits: false })
        const now = aiStudioRepository.getRun(run.id)
        return observed(ctx, a, requestId, now?.editorProjectId === done.editorProjectId && (!before || done.editorProjectId === before.editorProjectId) &&
          aiStudioRepository.getEditorTimelineWithVersion(done.editorProjectId)?.version === done.timelineVersion)
      } }
  } },
  restore_ai_timeline: { orchestrator: true, prepare(ctx, a) {
    const run = ownedRun(ctx, a.runId)
    assertNotPaused(run); assertIdle(ctx, run)
    const t = timelineState(ownedEditor(ctx, run)), original = editorRepository.getAiOriginalTimeline(t.editorProjectId)
    if (!original) return refuse('Não há montagem original da IA salva para restaurar.')
    if (studioHash(original) === t.hash) refuse('A timeline já é a montagem original da IA.')
    return { title: 'Restaurar montagem original da IA', facts: { run: run.id, editor: t.editorProjectId, version: t.version, current: t.hash, original: studioHash(original) },
      detail: [describe(t), `Montagem original: ${original.clips.length} clipes.`,
        t.meta.hasManualEdits ? 'Suas edições manuais saem da timeline.' : 'Substitui a timeline atual.', 'A versão atual é salva antes, para você poder voltar. Nenhuma mídia é gerada ou apagada.'],
      apply(requestId, o) {
        keepVersion(t, 'Antes de restaurar a montagem da IA', requestId)
        live(o).restoreAiOriginalTimeline(run.id, ctx.scope.ownerUserId)
        const now = timelineState(t.editorProjectId)
        return observed(ctx, a, requestId, now.version === t.version + 1 && now.hash === studioHash(original))
      } }
  } },
  rollback_editor_timeline: { prepare(ctx, a) {
    const run = ownedRun(ctx, a.runId)
    assertNotPaused(run); assertIdle(ctx, run)
    const t = timelineState(ownedEditor(ctx, run)), snap = editorRepository.loadTimelineSnapshot(t.editorProjectId, a.snapshotId)
    if (!snap || snap.snapshotId !== a.snapshotId) return refuse('Versão salva não encontrada para este projeto do Editor.')
    return { title: `Voltar a timeline para a versão ${snap.version}`, facts: { run: run.id, editor: t.editorProjectId, version: t.version, current: t.hash, snapshot: a.snapshotId, target: studioHash(snap.timeline) },
      detail: [describe(t), `Versão escolhida: ${snap.version}, ${snap.timeline.clips.length} clipes, salva em ${oneLine(snap.createdAt, 16).replace('T', ' ')} (UTC).`,
        'Motivo registrado: ' + (oneLine(snap.label) || 'não informado'), 'A versão atual é salva antes, para você poder voltar. Nenhuma mídia é apagada.'],
      apply(requestId) {
        const done = handleTimelineRollback({ projectId: ctx.project.id, ownerUserId: ctx.scope.ownerUserId, requestId, editorProjectId: t.editorProjectId,
          expectedVersion: t.version, targetSnapshotId: a.snapshotId, reason: 'Rollback confirmado no Atlas Neural' })
        // The canonical handler writes nothing on conflict or on a missing snapshot.
        if (done.status !== 'ok') throw new NeuralNoEffectError('A timeline mudou antes da restauração.')
        return observed(ctx, a, requestId, timelineState(t.editorProjectId).version === t.version + 1)
      } }
  } },
  export_local_preview: { orchestrator: true, prepare: exportPlan },
  export_final_video: { orchestrator: true, prepare: exportPlan },
}
export function isExport(action: { kind: string }): action is ExportAction {
  return action.kind === 'export_local_preview' || action.kind === 'export_final_video'
}
