/** Main-only Atlas Neural generation bridge. No provider, prompt, file, cost or credential
 * supplied by renderer/model. No submission is made by listing or previewing. */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { defaultAiStudioAsyncJobManager } from '../aiStudio/AiStudioAsyncJobManager'
import { defaultFlowReferenceGenerationService } from '../aiStudio/FlowReferenceGenerationService'
import { withTrackedExternalWait } from '../aiStudio/dbMutationSerializer'
import { getActiveElectronCentralBroker } from '../aiStudio/mcp/atlasCentralBroker'
import { ownerStationGate } from '../security/ownerStationGate'
import { isNeuralEnabled, requireNeuralEnabled } from './NeuralAccessPolicy'
import { resolveNeuralOwner } from './NeuralIdentity'
import { listNeuralScopeTargets, resolveNeuralTarget } from './NeuralOwnership'
import { isAutomaticFlowGenerationEnabled } from '../../../shared/aiStudio/types'
import { validateVisualDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import type {
  NeuralProductionAction, NeuralProductionScope, NeuralProductionOption, NeuralProductionPreview,
  NeuralProductionEvidence, NeuralProductionStatusLine,
} from '../../../shared/neural/productionActions'
import { isNeuralProductionId, parseNeuralProductionAction } from '../../../shared/neural/productionActions'

type Action = Extract<NeuralProductionAction, {kind:'generate_flow_reference'}>
const TOOLS = ['flow_generate_image','flow_generate_broll','comfy_generate_lipsync'] as const
const LABELS = ['Flow · imagens','Flow · B-roll','ComfyUI · LipSync'] as const
const REQUEST = /^neural-production-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const REF_ID = /^[A-Za-z0-9_-]{1,80}$/
const JOB = /^ajob_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const HASH = /^[a-f0-9]{64}$/i
const SUBDIRS = ['01_Audio','02_Legendas','03_Direcao','04_Referencias','05_Prompts','06_Imagens','07_Videos','08_Editor','09_Exportacao','10_Controle','04_Referencias/generated']
const BATCH_TABLES = ['ai_studio_reference_batches','ai_studio_scene_frame_batches','ai_studio_comfy_scene_batches'] as const
function deny(): never { throw new Error('Geração Neural indisponível ou configuração alterada. Consulte a produção do Atlas.') }
function hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex') }
function safeText(value: unknown, max: number, min = 1): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max &&
    value === value.trim() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)
}
function checkedAction(action: unknown): Action {
  const a = parseNeuralProductionAction(action)
  if (!a || a.kind !== 'generate_flow_reference' || !REF_ID.test(a.referenceId)) deny()
  return a
}
function targetNow(scope: NeuralProductionScope) {
  if (!isNeuralProductionId(scope.ownerUserId) || scope.ownerUserId.toLowerCase() === 'local_default' ||
      !isNeuralProductionId(scope.projectId) || !ownerStationGate.getState().allowed || !isNeuralEnabled(scope.ownerUserId)) deny()
  return resolveNeuralTarget(listNeuralScopeTargets(scope.ownerUserId), 'project', scope.projectId)
}
async function verify(scope: NeuralProductionScope) {
  await ownerStationGate.assertAllowed()
  requireNeuralEnabled(await resolveNeuralOwner(), scope.ownerUserId)
  return targetNow(scope)
}
function requireElectronWriter(): void {
  const broker = getActiveElectronCentralBroker()
  if (!broker || broker.ownerKind !== 'electron_main' || !broker.url.startsWith('ipc:')) deny()
}
function prohibitEnvironment(): void {
  if (['1','true'].includes((process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS ?? '').toLowerCase()) ||
      ['1','true'].includes((process.env.ATLAS_AI_STUDIO_MOCK_EXTERNAL ?? '').toLowerCase()) ||
      !isAutomaticFlowGenerationEnabled()) deny()
}
function boundRun(scope: NeuralProductionScope, runId: string) {
  const target = targetNow(scope)
  const run = aiStudioRepository.getRun(runId)
  if (!run || run.id !== runId || run.ownerUserId !== scope.ownerUserId ||
      run.projectId !== scope.projectId || run.channelId !== target.channelId) deny()
  return run
}
function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}
function existingWorkspace(scope: NeuralProductionScope, workspaceFolderPath: string | null): string {
  const row = getDb().prepare('SELECT folder_path FROM projects WHERE id = ?').get(scope.projectId)
  const folder = row?.folder_path
  if (!safeText(folder, 2000) || !path.isAbsolute(folder)) deny()
  if (!workspaceFolderPath || !path.isAbsolute(workspaceFolderPath) ||
      !samePath(path.resolve(folder), path.resolve(workspaceFolderPath))) deny()
  const full = path.resolve(folder)
  const rootStat = fs.lstatSync(full)
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || !samePath(fs.realpathSync(full), full) ||
      samePath(path.parse(full).root, full)) deny()
  for (const dir of SUBDIRS) {
    const joined = path.join(full, dir)
    // lstat does not follow broken links. A missing path may be created by the legacy service.
    try {
      const st = fs.lstatSync(joined)
      if (st.isSymbolicLink() || !st.isDirectory() || !samePath(fs.realpathSync(joined), joined)) deny()
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  }
  return full
}
function noActiveOrUncertain(scope: NeuralProductionScope, ownRequest?: string) {
  // No mutation. Unknown states block. Incompatible/old schema throws and disables options;
  // do not lazily initialize queue tables just to report eligibility.
  const db = getDb()
  const other = ownRequest ?? ''
  if (db.prepare(`SELECT 1 FROM ai_studio_async_jobs WHERE project_id = ? AND request_id <> ?
       AND (status IS NULL OR status NOT IN ('completed','failed','cancelled')) LIMIT 1`).get(scope.projectId, other) ||
      db.prepare(`SELECT 1 FROM ai_studio_cost_ledger WHERE project_id = ? AND request_id <> ?
       AND (status IS NULL OR status NOT IN ('committed','released')) LIMIT 1`).get(scope.projectId, other)) deny()
  for (const table of BATCH_TABLES) {
    if (db.prepare(`SELECT 1 FROM ${table} WHERE project_id = ?
       AND (status IS NULL OR status NOT IN ('completed','failed','cancelled')) LIMIT 1`).get(scope.projectId)) deny()
  }
}
function canonicalGraph(scope: NeuralProductionScope, runId: string) {
  const record = aiStudioRepository.getVisualDependencyGraph(runId, scope.ownerUserId)
  if (!record || record.graph.projectId !== scope.projectId || record.graph.runId !== runId ||
      record.graph.schemaVersion !== '1.0.0' || Object.keys(record.graph.nodes).length > 256 ||
      !validateVisualDependencyGraph(record.graph).valid) deny()
  return record
}
function prepare(scope: NeuralProductionScope, given: Action, ownRequest?: string) {
  const a = checkedAction(given)
  requireElectronWriter()
  prohibitEnvironment()
  const run = boundRun(scope, a.runId)
  if (run.referenceGenerationMode !== 'automatic' || run.productionConfig?.referenceGenerationMode !== 'automatic' ||
      run.productionConfig?.flowModality !== 'free_only' || run.autonomyLevel === 'autonomous_bounded' ||
      !['planning','producing','review'].includes(run.status) || !run.approvedConceptId ||
      !Number.isSafeInteger(run.activeVisualBibleVersion) || (run.activeVisualBibleVersion ?? 0) < 1 ||
      defaultAiStudioAsyncJobManager.isNewTaskDispatchCancelledForRun(run.id)) deny()
  const folder = existingWorkspace(scope, run.workspaceFolderPath)
  noActiveOrUncertain(scope, ownRequest)
  const record = canonicalGraph(scope, a.runId)
  const n = Object.prototype.hasOwnProperty.call(record.graph.nodes, a.referenceId) ? record.graph.nodes[a.referenceId] : null
  // No approved/locked/regeneration nodes, no identity extraction, no uploaded ingredient.
  // Scope deliberately limited to a new standalone environment root; any added dependency
  // makes the review stale and legacy service itself checks there are zero ingredients.
  if (!n || n.refId !== a.referenceId || n.nodeKind !== 'primary_architecture' ||
      n.chainKind !== 'architecture_chain' || n.upstreamRefIds.length !== 0 || n.status !== 'planned' ||
      n.lockedByHuman !== false || n.visuallyApprovedByHuman !== false || n.lockedForProduction === true ||
      n.autoApprovedByVisualQc === true || n.currentVersion !== 0 || n.currentLocalPath != null ||
      n.currentSha256 != null || n.externalJobId != null || n.versionHistory.length !== 0 ||
      n.sourceOrigins.length !== 0 || n.deferredToEditor === true ||
      !safeText(n.label, 120) || !safeText(n.plannedPrompt, 3500, 15) || !safeText(n.plannedModel, 100) ||
      !['16:9','9:16','1:1'].includes(n.aspectRatio ?? '') ||
      n.plannedModel !== (run.productionConfig.referenceImageModel || run.imageModel)) deny()
  const aspect = n.aspectRatio as '16:9'|'9:16'|'1:1'
  const concepts = aiStudioRepository.listConcepts(run.id).filter(c => c.status === 'approved')
  const concept = concepts.length === 1 ? concepts[0] : null
  const bible = aiStudioRepository.getLatestVisualBible(run.id)
  if (!concept || concept.id !== run.approvedConceptId || concept.ownerUserId !== scope.ownerUserId ||
      concept.runId !== run.id || concept.projectId !== scope.projectId ||
      !bible || bible.ownerUserId !== scope.ownerUserId || bible.projectId !== scope.projectId ||
      bible.runId !== run.id || bible.version !== run.activeVisualBibleVersion ||
      bible.approvedBy !== 'user') deny()
  // Prior generation of the same target (even failed/released records) requires
  // remediation in canonical production tools. Neural is not a retry surface.
  const db = getDb()
  if (db.prepare('SELECT 1 FROM ai_studio_cost_ledger WHERE run_id = ? AND reference_id = ? AND request_id <> ? LIMIT 1')
        .get(run.id, n.refId, ownRequest ?? '') ||
      db.prepare('SELECT 1 FROM ai_studio_async_jobs WHERE run_id = ? AND target_ref_id = ? AND request_id <> ? LIMIT 1')
        .get(run.id, n.refId, ownRequest ?? '')) deny()
  const generatedDir = path.join(folder, '04_Referencias', 'generated')
  try {
    const dir=fs.opendirSync(generatedDir)
    try {
      let scanned=0
      for (let entry=dir.readSync(); entry!==null; entry=dir.readSync()) {
        if (++scanned>4096 || entry.name.toLowerCase().startsWith((n.refId + '_v').toLowerCase())) deny()
      }
    } finally { dir.closeSync() }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  const title = 'Gerar 1 referência de cenário no Flow'
  const detail = [
    'Referência: ' + n.label + ' (' + n.refId + ')',
    'Modelo escolhido: ' + n.plannedModel + ' · ' + aspect,
    'Prompt planejado (política visual canônica do Atlas será aplicada):\n' + n.plannedPrompt,
    'Uma imagem, primeira versão, sem upload de arquivos, sem regeneração, sem 4K automático.',
    'Usa a sessão Google Flow conectada. Pode criar o projeto remoto se ainda não houver vínculo.',
    'Somente cotação do provedor de 0 crédito; bloqueio de modalidade paga ou desconhecida. O provedor externo ainda pode reportar cobrança inesperada; nesse caso, exige reconciliação.',
    'A imagem entra em revisão humana; não é aprovada automaticamente.',
  ]
  const fingerprint = hash({ action:a, owner:scope.ownerUserId, project:scope.projectId, folder,
    run: { id:run.id, channelId:run.channelId, status:run.status, autonomy:run.autonomyLevel,
      config:run.productionConfig, approvedConceptId:run.approvedConceptId, bibleVersion:run.activeVisualBibleVersion,
      imageModel:run.imageModel },
    conceptHash:hash(concept), bibleHash:hash(bible), targetHash:hash(n),
  })
  const preview: NeuralProductionPreview = { title, detail, fingerprint }
  return { preview, n, aspect }
}

export async function listNeuralGenerationOptions(scope: NeuralProductionScope): Promise<NeuralProductionOption[]> {
  const target = await verify(scope)
  const rows = getDb().prepare('SELECT id FROM ai_studio_runs WHERE owner_user_id = ? AND project_id = ? AND channel_id IS ? ORDER BY updated_at DESC LIMIT 12')
    .all(scope.ownerUserId, scope.projectId, target.channelId)
  const options: NeuralProductionOption[] = []
  for (const row of rows) {
    if (!isNeuralProductionId(row.id)) continue
    const runId = row.id
    try {
      const graph = canonicalGraph(scope, runId).graph
      for (const [referenceId,node] of Object.entries(graph.nodes)) {
        if (options.length >= 12) return options
        if (node.nodeKind !== 'primary_architecture' || node.status !== 'planned') continue
        const action:Action = { kind:'generate_flow_reference',runId,referenceId }
        try {
          const plan = prepare(scope, action)
          options.push({ action, label:'Gerar cenário: ' + plan.n.label, detail:'Flow · 1 imagem · sem upload · condicionado a cotação de 0 crédito e confirmação.' })
        } catch { /* Not eligible; don't expose project paths or fail-open. */ }
      }
    } catch { /* Missing, stale or invalid run. */ }
  }
  return options
}

export async function readNeuralGenerationStatus(scope: NeuralProductionScope): Promise<NeuralProductionStatusLine[]> {
  const target = await verify(scope)
  const db = getDb()
  const jobRows = db.prepare(`SELECT j.tool_name AS tool, j.status, COUNT(*) AS n
    FROM ai_studio_async_jobs j JOIN ai_studio_runs r ON r.id = j.run_id
    WHERE j.owner_user_id = ? AND j.project_id = ? AND r.owner_user_id = j.owner_user_id
      AND r.project_id = j.project_id AND r.channel_id IS ?
      AND j.tool_name IN ('flow_generate_image','flow_generate_broll','comfy_generate_lipsync')
    GROUP BY j.tool_name,j.status`).all(scope.ownerUserId, scope.projectId, target.channelId)
  const ledgerRows = db.prepare(`SELECT l.tool_name AS tool, l.status, COUNT(*) AS n
    FROM ai_studio_cost_ledger l JOIN ai_studio_runs r ON r.id = l.run_id
    WHERE l.owner_user_id = ? AND l.project_id = ? AND r.owner_user_id = l.owner_user_id
      AND r.project_id = l.project_id AND r.channel_id IS ? AND l.is_mock = 0
      AND l.tool_name IN ('flow_generate_image','flow_generate_broll','comfy_generate_lipsync')
    GROUP BY l.tool_name,l.status`).all(scope.ownerUserId, scope.projectId, target.channelId)
  const count = (rows: Array<Record<string,unknown>>, tool:string, statuses:readonly string[]) => rows.reduce((sum,row)=>{
    if (row.tool !== tool || typeof row.status !== 'string' || !statuses.includes(row.status)) return sum
    if (typeof row.n !== 'number' || !Number.isSafeInteger(row.n) || row.n < 0) deny()
    return sum+row.n
  },0)
  const status = TOOLS.map((tool,i)=>({
    label:LABELS[i],
    value:[
      count(jobRows,tool,['queued','running','awaiting_provider','downloading','reconciling'])+' em andamento',
      count(jobRows,tool,['completed'])+' concluídos localmente',
      count(jobRows,tool,['failed','cancelled','interrupted_recoverable'])+' falhos/interrompidos',
      count(ledgerRows,tool,['reserved','uncertain_needs_reconciliation'])+' reservas/incertezas registradas',
    ].join(' · '),
  }))
  return [...status, { label:'Execução Neural', value:'Lotes de referências, imagens de cena, B-roll e LipSync disponíveis quando elegíveis, sempre com revisão, limite de custo e confirmação.' }]
}

export async function previewNeuralGeneration(scope:NeuralProductionScope, action:Action): Promise<NeuralProductionPreview> {
  await verify(scope)
  return prepare(scope, action).preview
}
function matchingEvidence(scope:NeuralProductionScope, action:Action, evidenceId:string, expectedRequest?:string) {
  if (!JOB.test(evidenceId)) return null
  const job = defaultAiStudioAsyncJobManager.getJob(evidenceId)
  if (!job || job.ownerUserId !== scope.ownerUserId || job.projectId !== scope.projectId ||
      job.runId !== action.runId || job.toolName !== 'flow_generate_image' ||
      job.targetRefId !== action.referenceId || !REQUEST.test(job.requestId) ||
      (expectedRequest && job.requestId !== expectedRequest) || !job.providerJobId || !safeText(job.providerJobId,200)) return null
  const ledger = aiStudioRepository.getCostLedgerByRequestId(job.requestId)
  if (!ledger || ledger.ownerUserId !== scope.ownerUserId || ledger.projectId !== scope.projectId ||
      ledger.runId !== action.runId || ledger.referenceId !== action.referenceId ||
      ledger.toolName !== 'flow_generate_image' || ledger.isMock || ledger.providerJobId !== job.providerJobId ||
      ledger.requestId !== job.requestId || ledger.providerQuotedCredits !== 0 || ledger.reservedCredits !== 0 || ledger.reservedUsd !== 0) return null
  return {job, ledger}
}
function classifyEvidence(scope:NeuralProductionScope, action:Action, e:NonNullable<ReturnType<typeof matchingEvidence>>): 'completed'|'failed'|'pending'|'unknown' {
  const { job,ledger } = e
  if (ledger.status === 'uncertain_needs_reconciliation' || job.status === 'interrupted_recoverable') return 'unknown'
  if (job.status === 'completed' && ledger.status === 'committed' &&
      ledger.actualCredits === 0 && ledger.actualUsd === 0 && ledger.generatedImagesCount === 1 &&
      ledger.metadata?.creditAttribution === 'confirmed_provider' && ledger.metadata?.confirmedProviderCredits === 0 &&
      job.result?.referenceId === action.referenceId && job.result?.generatedCount === 1 &&
      job.result?.actualCreditsConsumed === 0) {
    const graph = canonicalGraph(scope, action.runId).graph
    const n = graph.nodes[action.referenceId]
    const version = n?.versionHistory.find(v => v.externalJobId === job.providerJobId && v.version === 1)
    if (!version || !HASH.test(version.sha256) || !version.localPath || !path.isAbsolute(version.localPath)) return 'unknown'
    try {
      const root = existingWorkspace(scope, boundRun(scope, action.runId).workspaceFolderPath)
      const permitted = path.join(root,'04_Referencias','generated')
      const actual = fs.realpathSync(version.localPath)
      const rel = path.relative(permitted,actual)
      const st = fs.lstatSync(version.localPath)
      if (st.isSymbolicLink() || !st.isFile() || !samePath(path.resolve(version.localPath),actual) ||
          !rel || path.isAbsolute(rel) || rel.startsWith('..') || st.size <= 0 || st.size > 100*1024*1024 ||
          createHash('sha256').update(fs.readFileSync(actual)).digest('hex') !== version.sha256.toLowerCase()) return 'unknown'
    } catch { return 'unknown' }
    return 'completed'
  }
  // Terminal rejection requires provider-identified job and actual zero charges;
  // any other failed/interrupted state is not proof no spend/effect occurred.
  if (['failed','cancelled'].includes(job.status) && ledger.status === 'released' &&
      ledger.actualCredits === 0 && ledger.actualUsd === 0 && ledger.generatedImagesCount === 0 &&
      ledger.errorCode === 'RECONCILED_INTERRUPTED_WITHOUT_OUTPUT') return 'failed'
  if (['queued','running','awaiting_provider','downloading','reconciling'].includes(job.status) && ledger.status === 'reserved') return 'pending'
  return 'unknown'
}
export async function reconcileNeuralGeneration(scope:NeuralProductionScope, action:Action, evidenceId:string):Promise<'completed'|'failed'|'pending'|'unknown'> {
  await verify(scope)
  const bound = checkedAction(action)
  boundRun(scope,bound.runId)
  const evidence = matchingEvidence(scope,bound,evidenceId)
  return evidence ? classifyEvidence(scope,bound,evidence) : 'unknown'
}
export async function dispatchNeuralGeneration(
  scope:NeuralProductionScope, action:Action, expectedFingerprint:string, requestId:string,
  assertCurrent:()=>Promise<void>,
):Promise<NeuralProductionEvidence> {
  scope=structuredClone(scope)
  const a=checkedAction(action)
  if (!REQUEST.test(requestId) || !HASH.test(expectedFingerprint)) deny()
  await verify(scope)
  await assertCurrent()
  const plan=prepare(scope,a)
  if(plan.preview.fingerprint!==expectedFingerprint || aiStudioRepository.getCostLedgerByRequestId(requestId) ||
      defaultAiStudioAsyncJobManager.getJobByRequestId(requestId)) deny()
  // Exact action stays in main. Canonical service does real provider preflight and submission;
  // it cannot substitute a paid modality or upload ingredients when this guard is provided.
  try {
    await withTrackedExternalWait(() => defaultFlowReferenceGenerationService.executeAuthorizedReferenceGeneration({
      requestId, ownerUserId:scope.ownerUserId, projectId:scope.projectId, runId:a.runId,
      referenceId:a.referenceId, prompt:plan.n.plannedPrompt!, imageModel:plan.n.plannedModel!,
      aspectRatio:plan.aspect, variants:1, uploadRightsConsented:false,
      expectedFreeOnly:true, requireProviderQuotedCost:true, maxCreditsPerJob:0,
      editExistingVersion:false, requireApprovedUpstreams:true,
      neuralBeforeSubmit: async()=>{
        await verify(scope)
        await assertCurrent()
        // The service has reserved this exact request and created its canonical job.
        // Ignore only this request when checking that no other work started.
        const current=prepare(scope,a,requestId)
        if(current.preview.fingerprint!==expectedFingerprint) deny()
        const job=defaultAiStudioAsyncJobManager.getJobByRequestId(requestId)
        const ledger=aiStudioRepository.getCostLedgerByRequestId(requestId)
        if(!job || job.ownerUserId!==scope.ownerUserId || job.projectId!==scope.projectId ||
            job.runId!==a.runId || job.targetRefId!==a.referenceId || job.toolName!=='flow_generate_image' ||
            job.status!=='running' || job.cancelRequestedAt || job.providerJobId ||
            !ledger || ledger.ownerUserId!==scope.ownerUserId || ledger.projectId!==scope.projectId ||
            ledger.runId!==a.runId || ledger.referenceId!==a.referenceId || ledger.toolName!=='flow_generate_image' ||
            ledger.status!=='reserved' || ledger.isMock || ledger.providerJobId ||
            ledger.providerQuotedCredits!==0 || ledger.reservedCredits!==0 || ledger.reservedUsd!==0) deny()
      },
    }))
  } catch {
    // A provider error is not proof of non-dispatch. Only canonical evidence is inspected.
  }
  await verify(scope)
  // Submission already occurred (or may have); an expired plan is not evidence of failure.
  // Never trust an 'accepted' envelope or model/provider prose as proof.
  const persisted=defaultAiStudioAsyncJobManager.getJobByRequestId(requestId)
  const evidence=persisted && matchingEvidence(scope,a,persisted.jobId,requestId)
  if(!evidence) deny()
  return {kind:classifyEvidence(scope,a,evidence)==='completed'?'observed':'submitted',evidenceId:evidence.job.jobId}
}
