import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'
import { getUserDataPath } from '../../paths'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { getAtlasSupabase } from '../supabase/atlasSupabase'
import { getActiveElectronCentralBroker } from '../aiStudio/mcp/atlasCentralBroker'
import { ownerStationGate } from '../security/ownerStationGate'
import { requireNeuralEnabled } from './NeuralAccessPolicy'
import { listNeuralEditors } from './NeuralOwnership'
import { neuralActionSessionGrant as grant, type NeuralActionSession } from './NeuralActionSessionGrant'
import { NeuralDurableActionJournal } from './NeuralDurableActionJournal'
import { createNeuralActionBrokerPorts } from './NeuralActionBroker'
import { createNeuralActionPlanHost } from './NeuralActionPlanHost'
import { NeuralActionPlanService, type NeuralActionRecord, type NeuralActionPlan, type NeuralActionScope } from './NeuralActionPlan'
import type {
  NeuralActionAccess, NeuralActionProject, NeuralActionProjectQuery, NeuralActionClips,
  NeuralProposeLockActionInput, NeuralConfirmLockActionInput, NeuralReconcileLockActionInput,
  NeuralLockActionView, NeuralProposeEditorActionInput, NeuralProposeEditorPackageInput, NeuralUndoEditorActionInput,
} from '../../../shared/neural/contracts'
import { actionCanApplyToTimeline, parseNeuralEditorOperations, type NeuralEditorAction } from '../../../shared/neural/editorActions'
import { describeEditorActionChange, formatPackageTime } from '../../../shared/neural/editorActionPresentation'
import { buildNeuralEditorPackagePreview, simulateNeuralEditorOperations } from '../../../shared/neural/editorPackage'
import { handleTimelineRollback } from '../aiStudio/agentWorkspaceTools'
import type { ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import { countEditorExecutions } from '../editor/EditorExecutionFence'

const MAX_PROJECTS = 100
const MAX_CLIPS = 200
const MAX_DIALOG_CLIPS = 10
let journal: NeuralDurableActionJournal | null = null
let journalUnavailable = false
let showingConfirmation = false

// The renderer never supplies a fingerprint, owner identity, confirmation token or persistence path.
async function resolveActionSession(): Promise<NeuralActionSession | null> {
  try {
    const result = await getAtlasSupabase()?.auth.getSession()
    const session = result?.data.session
    if (!session || result?.error || typeof session.access_token !== 'string' || !session.access_token) return null
    return { owner: session.user.id, fingerprint: createHash('sha256').update(session.access_token).digest('hex') }
  } catch { return null }
}

async function checkedSession(expectedAccountId: string): Promise<NeuralActionSession> {
  await ownerStationGate.assertAllowed()
  const session = await resolveActionSession()
  grant.observe(session)
  if (!session) throw new Error('Sessão indisponível.')
  requireNeuralEnabled(session.owner, expectedAccountId)
  return session
}

async function assertActionsOptIn(owner: string): Promise<string> {
  return grant.assert(await checkedSession(owner))
}

/** Main-only proof for an explicit chat suggestion turn; never expose generation to the renderer/model. */
export async function assertNeuralActionSession(expectedAccountId: string): Promise<string> {
  return assertActionsOptIn(expectedAccountId)
}

function accessStatus(owner: string): NeuralActionAccess {
  return {
    enabled: !!grant.current(owner) && !journalUnavailable,
    available: !journalUnavailable,
    ...(journalUnavailable ? { reason: 'O registro durável de autorizações está indisponível; ações bloqueadas.' } : {}),
  }
}

async function durableJournal(): Promise<NeuralDurableActionJournal> {
  if (journalUnavailable) throw new Error('Registro de autorizações indisponível.')
  try {
    if (!journal) journal = new NeuralDurableActionJournal(path.join(getUserDataPath(), 'atlas-neural-action-authorization.sqlite'))
    await journal.initialize()
    return journal
  } catch {
    journalUnavailable = true
    grant.revoke()
    throw new Error('Registro durável de autorizações indisponível; nenhuma ação será iniciada.')
  }
}

export async function getNeuralActionAccess(expectedAccountId: string): Promise<NeuralActionAccess> {
  const session = await checkedSession(expectedAccountId)
  return accessStatus(session.owner)
}

export async function setNeuralActionAccess(expectedAccountId: string, enabled: boolean): Promise<NeuralActionAccess> {
  // Invalidates earlier pending enables even if this request waits on auth.
  if (!enabled) {
    grant.revoke()
    const session = await checkedSession(expectedAccountId)
    return accessStatus(session.owner)
  }
  const ticket = grant.beginEnable()
  const session = await checkedSession(expectedAccountId)
  await durableJournal()
  const latest = await checkedSession(expectedAccountId)
  if (latest.fingerprint !== session.fingerprint || latest.owner !== session.owner) {
    grant.revoke()
    throw new Error('Sessão modificada durante a autorização.')
  }
  grant.completeEnable(ticket, latest)
  return accessStatus(latest.owner)
}

type Confirmation = { scope: NeuralActionScope; hash: string; id: string; expiresAt: number; generation: string }
let confirmation: Confirmation | null = null
function sameScope(a: NeuralActionScope, b: NeuralActionScope): boolean {
  return a.ownerUserId === b.ownerUserId && a.projectId === b.projectId && a.editorProjectId === b.editorProjectId
}

async function consumeExplicitConsent(scope: NeuralActionScope, hash: string, id: string): Promise<void> {
  const c = confirmation
  confirmation = null
  if (!c || c.id !== id || c.hash !== hash || !sameScope(c.scope, scope) ||
      c.expiresAt <= Date.now() || grant.current(scope.ownerUserId) !== c.generation) {
    throw new Error('Confirmação local ausente ou expirada.')
  }
}

function host() {
  return createNeuralActionPlanHost(createNeuralActionBrokerPorts({
    assertActionsOptIn,
    currentActionConsentId: owner => grant.current(owner),
    assertExplicitConsent: consumeExplicitConsent,
  }))
}

async function actionService(): Promise<NeuralActionPlanService> {
  return new NeuralActionPlanService(await durableJournal(), host())
}

async function authorizedScope(input: NeuralActionProjectQuery): Promise<{ scope: NeuralActionScope; generation: string }> {
  const session = await checkedSession(input.expectedAccountId)
  const generation = grant.assert(session)
  const scope = { ownerUserId: session.owner, projectId: input.projectId, editorProjectId: input.editorProjectId }
  if (!listNeuralEditors(session.owner).some(e => e.id === scope.editorProjectId && e.musicProjectId === scope.projectId)) {
    throw new Error('Projeto de edição não autorizado.')
  }
  if (grant.current(session.owner) !== generation) throw new Error('Autorização alterada.')
  return { scope, generation }
}

function boundedLabel(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 150)
}

function requireLockBroker(): void {
  const broker = getActiveElectronCentralBroker()
  if (!broker || broker.ownerKind !== 'electron_main' || !broker.url.startsWith('ipc:') || !broker.issueNeuralTimelineLockToken) {
    throw new Error('Broker local de ações indisponível; nenhuma execução será iniciada.')
  }
}

function getTimeline(scope: NeuralActionScope) {
  const timeline = aiStudioRepository.getEditorTimelineWithVersion(scope.editorProjectId)
  if (!timeline || timeline.musicProjectId !== scope.projectId || !Number.isSafeInteger(timeline.version) || timeline.version < 1) {
    throw new Error('Timeline não disponível.')
  }
  return timeline
}

export async function listNeuralActionProjects(expectedAccountId: string): Promise<NeuralActionProject[]> {
  const session = await checkedSession(expectedAccountId)
  grant.assert(session)
  return listNeuralEditors(session.owner).slice(0, MAX_PROJECTS).map(e => ({
    projectId: e.musicProjectId, editorProjectId: e.id, label: boundedLabel(e.name),
  }))
}

function clipDisplay(state: ReturnType<typeof getTimeline>, clipId: string) {
  const matches = state.timeline.clips.map((clip, index) => ({ clip, index })).filter(v => v.clip.id === clipId)
  if (matches.length !== 1) return null
  const { clip, index } = matches[0]
  const startSec = clip.start, endSec = startSec + clip.outPoint - clip.inPoint
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec) return null
  return { clipId, label: `Clipe ${index + 1} · ${clip.role === 'text' ? 'texto' : clip.role === 'effect' ? 'efeito' : 'mídia'}`, startSec, endSec, locked: clip.locked === true,
    inPoint: clip.inPoint, outPoint: clip.outPoint, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut,
    scale: clip.scale, opacity: clip.opacity, fit: clip.fit,
    contrast: clip.colorGrade?.contrast, saturation: clip.colorGrade?.saturation,
  }
}

export async function listNeuralActionClips(input: NeuralActionProjectQuery): Promise<NeuralActionClips> {
  const { scope } = await authorizedScope(input)
  const state = getTimeline(scope)
  const counts = new Map<string, number>()
  for (const clip of state.timeline.clips) counts.set(clip.id, (counts.get(clip.id) ?? 0) + 1)
  const clips = []
  for (const clip of state.timeline.clips) {
    if (clips.length >= MAX_CLIPS) break
    if (counts.get(clip.id) !== 1 || !actionCanApplyToTimeline({ op: 'set_clip_lock', clipId: clip.id, locked: true }, state.timeline)) continue
    const item = clipDisplay(state, clip.id)
    if (item) {
      const { locked: _locked, contrast: _contrast, saturation: _saturation, ...view } = item
      clips.push(view)
    }
  }
  return { version: state.version, clips }
}

const undoRequestId = (planId: string) => `neural-undo-${planId}`
function undoState(record: NeuralActionRecord): NeuralLockActionView['undo'] {
  const { scope, id } = record.plan
  if (!record.receipt) return undefined
  const done = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(undoRequestId(id), { ownerUserId: scope.ownerUserId, projectId: scope.projectId })
  if (done?.status === 'ok') return 'done'
  return aiStudioRepository.getEditorTimelineWithVersion(scope.editorProjectId)?.version === record.receipt.newVersion ? 'available' : 'changed'
}

function view(plan: NeuralActionPlan, record?: NeuralActionRecord): NeuralLockActionView {
  const receipt = record?.receipt
  const undo = record && undoState(record)
  return {
    planId: plan.id, planHash: plan.hash, projectId: plan.scope.projectId, editorProjectId: plan.scope.editorProjectId,
    clipId: plan.input.operations[0].clipId, expectedVersion: plan.input.expectedVersion,
    action: plan.input.operations[0], actions: plan.input.operations,
    ...(undo ? { undo } : {}),
    createdAt: plan.createdAt, expiresAt: plan.expiresAt, state: record?.state ?? 'proposed',
    ...(receipt ? { receipt: {
      previousVersion: receipt.previousVersion, newVersion: receipt.newVersion, snapshotId: receipt.snapshotId,
      observedAt: receipt.observedAt, source: receipt.source,
    } } : {}),
  }
}

export async function proposeNeuralLockAction(input: NeuralProposeLockActionInput): Promise<NeuralLockActionView> {
  return proposeNeuralEditorAction({ expectedAccountId: input.expectedAccountId, projectId: input.projectId,
    editorProjectId: input.editorProjectId, expectedVersion: input.expectedVersion,
    action: { op: 'set_clip_lock', clipId: input.clipId, locked: true } })
}

export async function proposeNeuralEditorAction(input: NeuralProposeEditorActionInput): Promise<NeuralLockActionView> {
  const { action, ...query } = input
  return proposeOperations(query, [action])
}

export async function proposeNeuralEditorPackage(input: NeuralProposeEditorPackageInput): Promise<NeuralLockActionView> {
  const { actions, ...query } = input
  return proposeOperations(query, actions)
}

async function proposeOperations(input: NeuralActionProjectQuery & { expectedVersion: number }, requested: NeuralEditorAction[]): Promise<NeuralLockActionView> {
  const { scope, generation } = await authorizedScope(input)
  requireLockBroker()
  const operations = parseNeuralEditorOperations(requested)
  const state = getTimeline(scope)
  if (!operations || state.version !== input.expectedVersion || !simulateNeuralEditorOperations(operations, state.timeline)) {
    throw new Error('Proposta indisponível ou timeline alterada. Revise o clipe e a operação.')
  }
  const service = await actionService()
  if (grant.current(scope.ownerUserId) !== generation) throw new Error('Autorização alterada.')
  const plan = await service.proposeOperations(scope, operations, input.expectedVersion)
  const current = await authorizedScope(input)
  if (plan.actionConsentId !== generation || current.generation !== generation) throw new Error('Autorização alterada.')
  return view(plan)
}

export async function listNeuralLockActions(input: NeuralActionProjectQuery): Promise<NeuralLockActionView[]> {
  const { scope, generation } = await authorizedScope(input)
  const records = await (await durableJournal()).list(scope, 50)
  const checked = await authorizedScope(input)
  if (checked.generation !== generation) throw new Error('Autorização alterada.')
  return records.map(record => view(record.plan, record))
}

/** Texto da confirmação, calculado agora sobre a timeline real e as operações gravadas no plano. */
function confirmationText(operations: NeuralActionPlan['input']['operations'], state: ReturnType<typeof getTimeline>): { message: string; lines: string[] } | null {
  if (operations.length === 1) {
    const clip = clipDisplay(state, operations[0].clipId)
    if (!clip) return null
    const change = describeEditorActionChange(operations[0], clip)
    return { message: change.title + '?', lines: [
      `${clip.label} — ${boundedLabel(clip.clipId)}`, `Intervalo: ${clip.startSec.toFixed(2)} a ${clip.endSec.toFixed(2)} s`,
      `Antes: ${change.before}. Depois: ${change.after}.`,
    ] }
  }
  const preview = buildNeuralEditorPackagePreview(operations, state.timeline)
  if (!preview?.clips.length) return null
  const lines = preview.clips.slice(0, MAX_DIALOG_CLIPS).map(clip =>
    `${clip.label} (${formatPackageTime(clip.startSec)}): ${clip.changes.map(change => `${change.label.toLowerCase()}, de ${change.before} para ${change.after}`).join('; ')}`)
  const hidden = preview.clips.length - lines.length
  if (hidden > 0) lines.push(`E mais ${hidden} ${hidden === 1 ? 'clipe' : 'clipes'}, como mostrado no antes e depois.`)
  return { message: `Aplicar o pacote em ${preview.clips.length} ${preview.clips.length === 1 ? 'clipe' : 'clipes'}?`, lines }
}

export async function confirmNeuralLockAction(event: IpcMainInvokeEvent, input: NeuralConfirmLockActionInput): Promise<NeuralLockActionView> {
  if (showingConfirmation) throw new Error('Outra confirmação está aberta.')
  showingConfirmation = true
  try {
    const { scope, generation } = await authorizedScope(input)
    requireLockBroker()
    const service = await actionService()
    const record = await service.readForApproval(scope, input.planId)
    const plan = record.plan
    if (record.state !== 'proposed' || plan.hash !== input.planHash || plan.actionConsentId !== generation || plan.expiresAt <= Date.now()) {
      throw new Error('Plano não disponível para confirmação.')
    }
    const state = getTimeline(scope)
    const text = simulateNeuralEditorOperations(plan.input.operations, state.timeline) && confirmationText(plan.input.operations, state)
    if (!text || state.version !== plan.input.expectedVersion) {
      throw new Error('A timeline mudou ou a operação não é mais elegível. Atualize a seleção.')
    }
    if (!event.senderFrame || event.senderFrame.parent !== null || event.sender.isDestroyed()) throw new Error('Confirmação requer janela principal.')
    const parent = BrowserWindow.fromWebContents(event.sender)
    if (!parent || parent.isDestroyed()) throw new Error('Janela de confirmação indisponível.')
    const editor = listNeuralEditors(scope.ownerUserId).find(e => e.id === scope.editorProjectId && e.musicProjectId === scope.projectId)
    if (!editor) throw new Error('Projeto de edição não autorizado.')
    const result = await dialog.showMessageBox(parent, {
      type: 'question', title: 'Atlas Neural — confirmar ação local',
      message: text.message,
      detail: [
        `Projeto: ${boundedLabel(editor.name)}`, `Editor: ${boundedLabel(scope.editorProjectId)}`,
        `Revisão: ${state.version}`, ...text.lines,
        'Alteração local, sem novas gerações ou custo. Nenhum clipe é apagado, e você pode desfazer depois.',
      ].join('\n'),
      buttons: ['Cancelar', plan.input.operations.length > 1 ? 'Aplicar pacote' : 'Aplicar alteração'], defaultId: 0, cancelId: 0, noLink: true,
    })
    const current = await authorizedScope(input)
    if (current.generation !== generation || parent.isDestroyed()) throw new Error('Autorização alterada.')
    if (result.response !== 1) return view(plan, record)
    if (plan.expiresAt <= Date.now()) throw new Error('Autorização expirada.')
    requireLockBroker()
    const id = randomUUID()
    confirmation = { scope, hash: plan.hash, id, expiresAt: Math.min(plan.expiresAt, Date.now() + 30_000), generation }
    try {
      await service.approve(scope, plan.id, plan.hash, id)
      const executed = await service.execute(scope, plan.id, plan.hash)
      const latest = await authorizedScope(input)
      if (latest.generation !== generation) throw new Error('Autorização alterada; consulte o histórico.')
      return view(executed.plan, executed)
    } finally { confirmation = null }
  } finally { showingConfirmation = false }
}

export async function reconcileNeuralLockAction(input: NeuralReconcileLockActionInput): Promise<NeuralLockActionView> {
  const { scope, generation } = await authorizedScope(input)
  const record = await (await actionService()).reconcile(scope, input.planId)
  const latest = await authorizedScope(input)
  if (latest.generation !== generation) throw new Error('Autorização alterada; consulte o histórico.')
  return view(record.plan, record)
}

/** Volta para a versão salva antes da ação. O clique é a autorização: só vale para um plano concluído desta conta,
 * e só enquanto nada foi editado depois dele. A versão atual também é salva. */
export async function undoNeuralEditorAction(input: NeuralUndoEditorActionInput): Promise<NeuralLockActionView> {
  const { scope, generation } = await authorizedScope(input)
  const record = await (await durableJournal()).read(input.planId)
  if (!record?.receipt || record.state !== 'succeeded' || !sameScope(record.plan.scope, scope)) throw new Error('Alteração não disponível para desfazer.')
  if ((await authorizedScope(input)).generation !== generation) throw new Error('Autorização alterada.')
  // Daqui até a gravação não há espera: nada pode mudar a timeline entre a conferência e a volta.
  if (undoState(record) !== 'available') return view(record.plan, record)
  if (countEditorExecutions(scope.editorProjectId) !== 0) throw new Error('A IA está trabalhando neste editor. Espere terminar para desfazer.')
  const result = handleTimelineRollback({
    projectId: scope.projectId, ownerUserId: scope.ownerUserId, requestId: undoRequestId(record.plan.id),
    editorProjectId: scope.editorProjectId, expectedVersion: record.receipt.newVersion,
    targetSnapshotId: record.receipt.snapshotId, reason: 'Atlas Neural: desfazer alteração',
  })
  if (result.status !== 'ok') throw new Error('Não foi possível desfazer. A timeline continua como estava.')
  return view(record.plan, record)
}
