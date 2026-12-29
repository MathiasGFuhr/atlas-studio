import { createHash } from 'node:crypto'
import path from 'node:path'
import { isAtlasAiProviderId } from '../../../shared/ai/providers'
import { getUserDataPath } from '../../paths'
import { captureNeuralContinuityMedia, type NeuralMediaEvidence } from './NeuralContinuityMediaEvidence'
import { readNeuralExternalEvidence, type NeuralExternalEvidence } from './NeuralContinuityExternalEvidence'
import { beginNeuralBrokerAudit, type NeuralBrokerEffectEvidence } from './NeuralBrokerEffectAudit'
import type { StagedEditJob } from '../../../shared/editor/stagedEdit'
import type { NeuralContinuityHandoff, NeuralContinuityProject, NeuralContinuityRequest, NeuralContinuitySnapshot } from '../../../shared/neural/contracts'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { countEditorExecutions } from '../editor/EditorExecutionFence'
import { StagedEditJobStore } from '../editor/StagedEditJobStore'
import { continuityConsentId, continuityMediaConsentId, hasAnyNeuralContinuityOptIn, isNeuralContinuityEnabled, requireNeuralEnabled } from './NeuralAccessPolicy'
import { resolveNeuralOwner } from './NeuralIdentity'
import { listNeuralEditors } from './NeuralOwnership'

type Boundary = 'working' | 'terminal'
interface Checkpoint {
  schemaVersion: 1
  consentId: string
  jobId: string
  turnId: string
  jobHash: string
  version: number
  timelineHash: string
  assetHash?: string
  assetCount?: number
  provider: string
  boundary: Boundary
  updatedAt: string
  brokerEvidence?: NeuralBrokerEffectEvidence
  mediaEvidence?: NeuralMediaEvidence & { consentId: string }
  externalEvidence?: NeuralExternalEvidence
}
type JobReader = Pick<StagedEditJobStore, 'get'>
const defaultStore = new StagedEditJobStore()
const hash = (data: string) => createHash('sha256').update(data).digest('hex')
const key = (owner: string, id: string) => 'atlas_neural:v1:checkpoint:' + encodeURIComponent(owner) + ':' + encodeURIComponent(id)
const jobHash = (job: StagedEditJob) => hash(JSON.stringify(job))
const inventory = (id: string) => getDb().prepare('SELECT id,kind,origin,source_path,duration,width,height,fps,has_audio FROM editor_assets WHERE project_id=? ORDER BY id LIMIT 501').all(id)
const mediaInputs = (id: string) => inventory(id).map(row => ({id: row.id, kind: row.kind, source_path: row.source_path}))
function writeCheckpoint(owner: string, projectId: string, data: Checkpoint) {
  const db = getDb()
  db.prepare('INSERT INTO app_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key(owner, projectId), JSON.stringify(data))
  if (!requestDatabasePersistSoon()) db.persist()
}
function mediaEvidence(owner: string, saved: Checkpoint): NeuralMediaEvidence | null {
  const evidence = saved.mediaEvidence, consent = continuityMediaConsentId(owner)
  if (!consent || !evidence || evidence.consentId !== consent || !Number.isSafeInteger(evidence.assetCount) ||
      evidence.assetCount !== saved.assetCount || evidence.assetCount < 0) return null
  if (evidence.status === 'captured' && evidence.assetCount > 0 && /^[a-f0-9]{64}$/.test(evidence.digest ?? '')) return {status: 'captured', assetCount: evidence.assetCount, digest: evidence.digest}
  if ((evidence.status === 'empty' && evidence.assetCount === 0) || evidence.status === 'unavailable') return {status: evidence.status, assetCount: evidence.assetCount}
  return null
}
const validId = (id: string) => /^[a-zA-Z0-9_-]{1,96}$/.test(id)

interface TimelineEvidence { version:number; timelineHash:string; assetHash:string; assetCount:number }
function timeline(id: string): TimelineEvidence | null {
  const row = getDb().prepare('SELECT timeline_version, timeline_json FROM editor_projects WHERE id = ?').get(id)
  if (!row || typeof row.timeline_json !== 'string') return null
  const version = Number(row.timeline_version)
  if (!Number.isSafeInteger(version) || version < 1) return null
  // Inventário canônico, sem abrir arquivos nem reproduzir mídia. Alteração de mídia
  // registrada exige reconciliação mesmo se a revisão da timeline não mudou.
  const assets=inventory(id)
  if(assets.length>500) return null
  return { version, timelineHash: hash(row.timeline_json), assetHash:hash(JSON.stringify(assets)),assetCount:assets.length }
}
function checkpoint(owner: string, id: string): Checkpoint | null {
  try {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key(owner,id))
    const p = JSON.parse(String(row?.value ?? 'null')) as Checkpoint | null
    return p?.schemaVersion === 1 && p.consentId === continuityConsentId(owner) && typeof p.jobId === 'string' && typeof p.turnId === 'string' &&
      typeof p.jobHash === 'string' && typeof p.timelineHash === 'string' &&
      Number.isSafeInteger(p.version) && p.version > 0 && typeof p.provider === 'string' &&
      ['working','terminal'].includes(p.boundary) && typeof p.updatedAt === 'string' ? p : null
  } catch { return null }
}
function safeText(value: unknown, limit: number): string {
  return String(value ?? '').replace(/\p{Cc}/gu, ' ')
    .replace(/(?:https?:\/\/|file:\/\/|[a-zA-Z]:[\\/]|\\\\|\/(?:home|Users|workspace)\/)[^\s"'<>]+/g, '[referência omitida]')
    .replace(/(?:Bearer\s+|(?:sk|atk|eyJ)[-_])[A-Za-z0-9._-]{12,}/gi, '[segredo omitido]')
    .replace(/(?:token|secret|password|api[_ -]?key|senha)\s*[:=]\s*[^\s,;]+/gi, '[segredo omitido]')
    .trim().slice(0, limit)
}
function requireContinuity(authenticatedOwner: unknown, expected: string): string {
  const owner = requireNeuralEnabled(authenticatedOwner, expected)
  if (!isNeuralContinuityEnabled(owner)) throw new Error('Neural Continuity está desativado.')
  return owner
}

/** Guarda somente referências e hashes, derivados do job e timeline canônicos.
 * Uma tarefa legada sem checkpoint do dono não é adotada automaticamente.
 * Nunca grava prompt, payload de ferramenta, sessão externa ou mídia. */
export function recordNeuralContinuityCheckpoint(owner: string, job: StagedEditJob, provider: string, boundary: Boundary, store: JobReader = defaultStore, expectedTimeline?: Pick<TimelineEvidence,'version'|'timelineHash'> & Partial<Pick<TimelineEvidence,'assetHash'|'assetCount'>>, expectedConsent?: string, brokerEvidence?: NeuralBrokerEffectEvidence): boolean {
  const consentId = continuityConsentId(owner)
  if (!consentId || (expectedConsent && consentId !== expectedConsent) || !job.lastTurnId || !validId(job.projectId) ||
      !listNeuralEditors(owner).some(p => p.id === job.projectId)) return false
  const actual = store.get(job.projectId)
  if (!actual || jobHash(actual) !== jobHash(job)) return false
  const currentTimeline = timeline(job.projectId)
  if (!currentTimeline || (expectedTimeline && (currentTimeline.version !== expectedTimeline.version || currentTimeline.timelineHash !== expectedTimeline.timelineHash || (expectedTimeline.assetHash!==undefined && currentTimeline.assetHash!==expectedTimeline.assetHash) || (expectedTimeline.assetCount!==undefined && currentTimeline.assetCount!==expectedTimeline.assetCount)))) return false
  const existing = checkpoint(owner, job.projectId)
  if (existing?.turnId === job.lastTurnId && existing.boundary === 'terminal' && boundary === 'working') return false
  const data: Checkpoint = { schemaVersion: 1, consentId, jobId: job.jobId, turnId: job.lastTurnId, jobHash: jobHash(job),
    ...currentTimeline, provider: isAtlasAiProviderId(provider) ? provider : 'desconhecido',
    boundary, updatedAt: job.updatedAt, ...(boundary === 'terminal' ? {externalEvidence:readNeuralExternalEvidence(owner,job.projectId)} : {}), ...(brokerEvidence ? {brokerEvidence}: {}) }
  // Repeated observations of the same terminal frontier must not replace the original evidence.
  if (boundary === 'terminal' && existing?.boundary === 'terminal' && existing.jobHash === data.jobHash &&
      existing.timelineHash === data.timelineHash && existing.version === data.version && existing.assetHash === data.assetHash) return false
  writeCheckpoint(owner, job.projectId, data)
  return true
}

async function captureTerminalMedia(owner: string, projectId: string, store: JobReader, consent: string) {
  const original = checkpoint(owner, projectId)
  if (!original || original.boundary !== 'terminal' || original.mediaEvidence || continuityMediaConsentId(owner) !== consent) return
  const originalHash = hash(JSON.stringify(original))
  const stillCurrent = () => {
    if (continuityMediaConsentId(owner) !== consent || !listNeuralEditors(owner).some(p => p.id === projectId) ||
        countEditorExecutions(projectId,original.turnId)>0) return false
    const current = checkpoint(owner, projectId), job = store.get(projectId), state = timeline(projectId)
    return !!current && !!job && !!state && hash(JSON.stringify(current)) === originalHash &&
      jobHash(job) === original.jobHash && state.version === original.version && state.timelineHash === original.timelineHash &&
      state.assetHash === original.assetHash
  }
  const authorized = async () => await resolveNeuralOwner() === owner && stillCurrent()
  if (!await authorized() || !stillCurrent()) return
  const assets = mediaInputs(projectId)
  const evidence = await captureNeuralContinuityMedia(path.join(getUserDataPath(), 'editor'), projectId, assets, authorized)
  if (!await authorized()) return
  // No async boundary between the final synchronous preconditions and the write:
  // authorization can be revoked while awaiting a session resolution.
  if (!stillCurrent()) return
  writeCheckpoint(owner, projectId, { ...original, mediaEvidence: { ...evidence, consentId: consent } })
}

/** Ativação automática do observador somente para job NOVO autorizado ou job já marcado pelo mesmo dono.
 * A autenticação é revalidada em cada fronteira persistida; o callback não bloqueia o runner.
 * Falhas nesta projeção nunca interrompem o Editor. */
export type NeuralContinuityRecorder = ((job:StagedEditJob,boundary:Boundary)=>void) & {dispose:()=>void}
export async function createContinuityRecorder(projectId: string, provider: string, resumeJobId: string | null, store: JobReader = defaultStore, turnId?:string): Promise<NeuralContinuityRecorder | undefined> {
  try {
    if (!hasAnyNeuralContinuityOptIn()) return
    const owner = await resolveNeuralOwner()
    if (!owner) return
    const consentId = continuityConsentId(owner)
    if (!consentId || !listNeuralEditors(owner).some(p => p.id === projectId)) return
    if (resumeJobId) {
      const previous = checkpoint(owner,projectId)
      const currentJob = store.get(projectId)
      if (!previous || !currentJob || previous.jobId !== resumeJobId || currentJob.jobId !== resumeJobId || previous.turnId !== currentJob.lastTurnId || previous.jobHash !== jobHash(currentJob)) return
    }
    const mediaConsent = continuityMediaConsentId(owner)
    const audit=turnId ? beginNeuralBrokerAudit(projectId,owner,turnId):null
    const observe=(job:StagedEditJob,boundary:Boundary)=>{
      // Clonar imediatamente: o runner reutiliza e altera a estrutura de cada etapa.
      const immutable = JSON.parse(JSON.stringify(job)) as StagedEditJob
      const atBoundary = timeline(projectId)
      if (!atBoundary || (turnId && immutable.lastTurnId!==turnId)) return
      const evidence=audit?.snapshot()
      void resolveNeuralOwner().then(async currentOwner => {
        if (currentOwner !== owner || immutable.projectId !== projectId) return
        const recorded = recordNeuralContinuityCheckpoint(owner, immutable, provider, boundary, store, atBoundary, consentId,evidence)
        if (recorded && boundary === 'terminal' && mediaConsent && continuityMediaConsentId(owner) === mediaConsent) {
          await captureTerminalMedia(owner, projectId, store, mediaConsent)
        }
      }).catch(() => undefined)
    }
    return Object.assign(observe,{dispose:()=>audit?.close()})
  } catch { return undefined }
}


/** Gate fail-closed para retomada staged opt-in. Não confundir a ausência de
 * observador (legado, revogado, stale) com autorização de execução. O fluxo OFF
 * não resolve sessão nem lê checkpoint. O handoff continua somente leitura até
 * que a evidência de efeitos externos e mídia física possa ser comprovada. */
export async function neuralResumeBlockReason(projectId: string, requestedJob: StagedEditJob, currentTurnId: string, targetProvider: string, store: JobReader = defaultStore): Promise<string | null> {
  try {
    if (!hasAnyNeuralContinuityOptIn()) return null
    const owner = await resolveNeuralOwner()
    if (!owner) return 'Neural Continuity: não foi possível verificar a sessão. Confira a conta antes de retomar.'
    if (!isNeuralContinuityEnabled(owner)) return null
    const project = listNeuralEditors(owner).find(p => p.id === projectId)
    if (!project || requestedJob.projectId !== projectId) return 'Neural Continuity: vínculo do Editor não comprovado.'
    const actual = store.get(projectId)
    if (!actual || jobHash(actual) !== jobHash(requestedJob)) return 'Neural Continuity: tarefa alterada; atualize o checkpoint.'
    if (countEditorExecutions(projectId,currentTurnId)>0) return 'Neural Continuity: ainda há execução anterior em voo neste projeto.'
    const saved = checkpoint(owner,projectId), current = timeline(projectId)
    if (!saved || !current || saved.jobId !== actual.jobId || saved.turnId !== actual.lastTurnId ||
        saved.jobHash !== jobHash(actual) || saved.version !== current.version || saved.timelineHash !== current.timelineHash ||
        saved.assetHash !== current.assetHash || saved.assetCount !== current.assetCount) return 'Neural Continuity: checkpoint ausente ou obsoleto. Confira a timeline, a tarefa e as mídias antes de retomar.'
    if (actual.status !== 'paused' || saved.boundary !== 'terminal') return 'Neural Continuity: fronteira interrompida ou não terminal. Reconcilie os efeitos anteriores.'
    const external = readNeuralExternalEvidence(owner, projectId)
    if (external.status === 'unavailable') return 'Neural Continuity: não foi possível consultar registros locais de jobs e reservas.'
    if (external.status === 'pending' || external.status === 'uncertain') return 'Neural Continuity: registros locais de jobs ou reservas ainda pendentes/incertos. Reconcilie pelo motor original; não reenvie.'
    if (saved.externalEvidence?.digest && saved.externalEvidence.digest !== external.digest) return 'Neural Continuity: registros locais de jobs ou reservas mudaram desde o checkpoint. Revise os efeitos antes de retomar.'
    let physicalRechecked = false
    const priorMedia = mediaEvidence(owner, saved)
    if (priorMedia?.status === 'captured') {
      const consent = continuityMediaConsentId(owner)
      const savedHash = hash(JSON.stringify(saved))
      const authorized = async () => {
        if (await resolveNeuralOwner() !== owner || continuityMediaConsentId(owner) !== consent ||
            !listNeuralEditors(owner).some(p => p.id === projectId) || countEditorExecutions(projectId,currentTurnId)>0) return false
        const latest = checkpoint(owner, projectId), job = store.get(projectId), state = timeline(projectId)
        return !!latest && !!job && !!state && hash(JSON.stringify(latest)) === savedHash && jobHash(job) === saved.jobHash &&
          state.version === saved.version && state.timelineHash === saved.timelineHash && state.assetHash === saved.assetHash
      }
      if (!await authorized()) return 'Neural Continuity: autorização ou checkpoint alterado.'
      const verified = await captureNeuralContinuityMedia(path.join(getUserDataPath(), 'editor'), projectId, mediaInputs(projectId), authorized)
      if (!await authorized() || verified.status !== 'captured' || verified.digest !== priorMedia.digest) {
        return 'Neural Continuity: arquivo físico alterado ou indisponível. Reconcilie a mídia antes de retomar.'
      }
      physicalRechecked = true
    }
    if (saved.provider !== targetProvider) return 'Neural Continuity: troca de provedor requer reconciliação de efeitos e autorização explícita de handoff; por enquanto, somente revisão.'
    return physicalRechecked ? 'Neural Continuity: hashes locais conferidos; efeitos externos ainda não comprovados. Consulte a central antes de retomar.' :
      'Neural Continuity: efeitos externos e integridade física da mídia ainda não comprovados. Consulte a central antes de retomar.'
  } catch {
    return 'Neural Continuity: não foi possível verificar a segurança da retomada.'
  }
}

function projectCard(owner: string, p: { id: string; name: string }, store: JobReader): NeuralContinuityProject {
  const current = timeline(p.id)
  const base: NeuralContinuityProject = { editorProjectId: p.id, name: p.name, state: 'unavailable',
    reason: 'Nenhum checkpoint Neural de trabalho pertencente a esta conta. Inicie uma nova edição em etapas com Continuity ativo.',
    token: null, timelineVersion: current?.version ?? 0, checkpointVersion: null, provider: null, updatedAt: null, stages: [] }
  if (!current || !validId(p.id)) return base
  const saved = checkpoint(owner,p.id)
  if (!saved) return base // nem abrir job legado sem vínculo de proveniência
  const job = store.get(p.id)
  if (!job || job.jobId !== saved.jobId || job.lastTurnId !== saved.turnId) return { ...base, state: 'stale', reason: 'A tarefa ou turno mudou; checkpoint anterior não pode ser reutilizado.' }
  const actualJobHash = jobHash(job)
  const same = saved.jobHash === actualJobHash && saved.version === current.version && saved.timelineHash === current.timelineHash && saved.assetHash===current.assetHash && saved.assetCount===current.assetCount
  const stages = job.stages.slice(0,100).filter(s => Number.isSafeInteger(s.index) && Number.isFinite(s.startSec) && Number.isFinite(s.endSec) && ['pending','running','done','failed'].includes(s.status))
    .map(s => ({ index: s.index, title: safeText(s.title,120), startSec:s.startSec, endSec:s.endSec, status:s.status, fromVersion:s.fromVersion, toVersion:s.toVersion }))
  const inFlight = countEditorExecutions(p.id) > 0
  const evidence=saved.brokerEvidence
  const brokerEvidence=evidence&&['no_evidence','uncertain','local_broker_only'].includes(evidence.status)&&[evidence.sessions,evidence.openSessions,evidence.admitted,evidence.outstanding,evidence.uncertain].every(n=>Number.isSafeInteger(n)&&n>=0)
    ? {status:evidence.status,sessions:evidence.sessions,openSessions:evidence.openSessions,admitted:evidence.admitted,outstanding:evidence.outstanding,uncertain:evidence.uncertain}:undefined
  const external = readNeuralExternalEvidence(owner,p.id)
  const changedSinceCheckpoint = saved.externalEvidence?.digest && external.digest ? saved.externalEvidence.digest !== external.digest : null
  const externalSummary = {status:external.status,asyncCount:external.asyncCount,ledgerCount:external.ledgerCount,
    pendingCount:external.pendingCount,uncertainCount:external.uncertainCount}
  const physical = mediaEvidence(owner, saved)
  const state = !same || changedSinceCheckpoint === true ? 'stale' : inFlight || saved.boundary !== 'terminal' || job.status === 'running' ? 'working' : job.status === 'completed' ? 'completed' : 'review'
  return { ...base, state, checkpointVersion:saved.version, provider:saved.provider, updatedAt:saved.updatedAt, stages, assetCount:current.assetCount, checkpointAssetCount:saved.assetCount??null, externalEvidence: { ...externalSummary, changedSinceCheckpoint }, ...(brokerEvidence?{brokerEvidence}:{}), ...(physical ? { mediaEvidence: { status: physical.status, assetCount: physical.assetCount } } : {}),
    token: hash(JSON.stringify([saved, current, actualJobHash, inFlight, continuityMediaConsentId(owner), external])),
    reason: state === 'stale' ? 'Timeline, inventário registrado, job ou registros locais de efeitos mudaram (ou falta evidência). Reconcilie antes de executar.' :
      state === 'working' ? (inFlight ? 'Há executor local ou chamada MCP ainda em voo. Não retome.' : 'Última fronteira em andamento/interrompida; efeito anterior não comprovadamente encerrado.') :
      state === 'completed' ? 'Job registrado como concluído; não significa aprovação artística.' :
      'Job pausado em fronteira terminal. O mapa é factual; etapas registradas não garantem qualidade nem ausência de efeitos externos.' }
}
export function listNeuralContinuity(authenticatedOwner: unknown, expectedAccountId: string, store: JobReader = defaultStore): NeuralContinuitySnapshot {
  const owner = requireNeuralEnabled(authenticatedOwner, expectedAccountId)
  if (!isNeuralContinuityEnabled(owner)) return { enabled:false, projects:[] }
  return { enabled:true, ...(continuityMediaConsentId(owner) ? {verifyManagedMedia:true}:{}), projects:listNeuralEditors(owner).map(p => projectCard(owner,p,store)) }
}

/** Handoff determinístico e explícito: contexto compacto SOMENTE para consulta/reconciliação,
 * nunca dispara ferramentas, troca provedor, restaura timeline ou reenvia trabalho incerto. */
export function prepareNeuralHandoff(authenticatedOwner: unknown, input: NeuralContinuityRequest, store: JobReader = defaultStore): NeuralContinuityHandoff {
  const owner = requireContinuity(authenticatedOwner,input.expectedAccountId)
  const project = listNeuralEditors(owner).find(p=>p.id===input.editorProjectId)
  if (!project) throw new Error('Projeto de continuidade não autorizado.')
  const card = projectCard(owner,project,store)
  if (!card.token || card.token !== input.expectedToken || card.state === 'unavailable') throw new Error('Checkpoint alterado ou indisponível. Atualize a central.')
  const done = card.stages.filter(s=>s.status==='done')
  const next = card.stages.find(s=>s.status!=='done')
  const lines = [
    'Neural Continuity — analise SOMENTE em modo consulta; não execute alterações, gerações ou retomadas automáticas.',
    'Valide no Atlas o estado atual e efeitos pendentes; não repita trabalhos nem trate status de etapa como aprovação.',
    `Projeto: ${safeText(project.name,120)}. Revisão atual: ${card.timelineVersion}; checkpoint: ${card.checkpointVersion}. Origem: ${card.provider}.`,
    `Estado: ${card.state}. ${card.reason}`,
    `Inventário registrado: ${card.assetCount??'desconhecido'} mídias; checkpoint: ${card.checkpointAssetCount??'desconhecido'}. Estado atual de arquivos físicos e efeitos remotos não comprovado.`,
    card.externalEvidence ? `Registros locais AI Studio: ${card.externalEvidence.status}; jobs: ${card.externalEvidence.asyncCount??'indisponível'}; reservas: ${card.externalEvidence.ledgerCount??'indisponível'}; pendentes: ${card.externalEvidence.pendingCount??'indisponível'}; incertos: ${card.externalEvidence.uncertainCount??'indisponível'}. Não abrange todas as rotas externas e não comprova término remoto.` : 'Sem projeção de jobs e reservas.',
    card.mediaEvidence ? `Evidência física local capturada após a fronteira: ${card.mediaEvidence.status}; ${card.mediaEvidence.assetCount} mídias. A captura não certifica o estado presente nem quiescência externa.` : 'Sem captura física autorizada nesta fronteira.',
    card.brokerEvidence ? `Evidência do broker local: ${card.brokerEvidence.status}; ${card.brokerEvidence.admitted} chamadas admitidas; ${card.brokerEvidence.outstanding} não encerradas na fronteira; ${card.brokerEvidence.uncertain} incertas. Não prova quiescência externa.` : 'Sem evidência de chamadas admitidas pelo broker nesta fronteira.',
    `Etapas registradas como concluídas: ${done.length}/${card.stages.length}.`,
    next ? `Próxima pendência registrada: ${safeText(next.title,100)}, ${next.startSec}–${next.endSec}s; estado ${next.status}. Verifique antes de agir.` : 'Sem próxima etapa registrada; verifique a revisão atual.',
    'Preserve áudio master, LipSync, locks e alterações manuais. Após a análise, aguarde autorização explícita para qualquer execução.',
  ]
  return { editorProjectId:project.id, text:lines.join('\n'), readOnly:true }
}
