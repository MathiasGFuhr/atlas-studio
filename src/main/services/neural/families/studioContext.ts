/** Shared guards of the "Ferramentas do Atlas" family. Every fact comes from the main process:
 * the action only carries IDs and bounded text, and each ID must belong to the proven project. */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '../../../db/database'
import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { isNeuralProductionId } from '../../../../shared/neural/actions/common'
import type { NeuralStudioAction, NeuralStudioKind } from '../../../../shared/neural/actions/studio'
import type { NeuralProductionEvidence, NeuralProductionScope } from '../../../../shared/neural/productionActions'
import type { AiStudioProductionOrchestrator } from '../../aiStudio/AiStudioProductionOrchestrator'
import { ownerStationGate } from '../../security/ownerStationGate'
import { isNeuralEnabled, normalizeNeuralOwnerId, requireNeuralEnabled } from '../NeuralAccessPolicy'
import { resolveNeuralOwner } from '../NeuralIdentity'
import { listNeuralEditors, listNeuralScopeTargets, resolveNeuralTarget } from '../NeuralOwnership'

export type StudioRow = Record<string, unknown>
export type StudioProject = { id: string; name: string; description: string; folderPath: string | null; channelId: string | null }
export type StudioContext = { scope: NeuralProductionScope; project: StudioProject }
export type StudioOf<K extends NeuralStudioKind> = Extract<NeuralStudioAction, { kind: K }>
export type StudioPlan = {
  title: string
  detail: string[]
  /** Everything the person is approving that is not already in the text. */
  facts: unknown
  apply(requestId: string, orchestrator: AiStudioProductionOrchestrator | null): NeuralProductionEvidence | Promise<NeuralProductionEvidence>
}
export type StudioHandler<K extends NeuralStudioKind> = {
  orchestrator?: boolean
  prepare(ctx: StudioContext, action: StudioOf<K>): StudioPlan
}
export type StudioHandlers<K extends NeuralStudioKind> = { [P in K]: StudioHandler<P> }

export const REQUEST = /^neural-production-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_PREVIOUS = 3500
export const studioHash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value) ?? '').digest('hex')
export function refuse(message: string): never { throw new Error(message) }

/** The live UI instance. A second orchestrator would not share single-flight and pause guards. */
export async function liveOrchestrator(): Promise<AiStudioProductionOrchestrator> {
  return (await import('../../../ipc/aiStudioHandlers')).getAiStudioOrchestrator()
}

/** Synchronous re-check, safe to run immediately before a synchronous effect. */
export function studioContextNow(scope: NeuralProductionScope): StudioContext {
  if (!isNeuralProductionId(scope.projectId) || normalizeNeuralOwnerId(scope.ownerUserId) !== scope.ownerUserId ||
      !ownerStationGate.getState().allowed || !isNeuralEnabled(scope.ownerUserId)) return refuse('Sessão Neural inválida ou desativada.')
  const target = resolveNeuralTarget(listNeuralScopeTargets(scope.ownerUserId), 'project', scope.projectId)
  const row = getDb().prepare('SELECT id,name,description,folder_path,channel_id FROM projects WHERE id = ?').get(scope.projectId)
  if (!row || row.id !== scope.projectId || (row.channel_id || null) !== target.channelId) return refuse('Projeto ausente ou com vínculo alterado.')
  return { scope: { ownerUserId: scope.ownerUserId, projectId: scope.projectId }, project: {
    id: scope.projectId, name: String(row.name ?? ''), description: String(row.description ?? ''),
    folderPath: typeof row.folder_path === 'string' && row.folder_path.trim() ? row.folder_path : null, channelId: target.channelId } }
}
export async function verifyStudio(scope: NeuralProductionScope): Promise<StudioContext> {
  await ownerStationGate.assertAllowed()
  requireNeuralEnabled(await resolveNeuralOwner(), scope.ownerUserId)
  return studioContextNow(scope)
}
export function channelOf(ctx: StudioContext): string {
  return ctx.project.channelId ?? refuse('O projeto não tem cantor de propriedade comprovada.')
}

// eslint-disable-next-line no-control-regex
export const oneLine = (value: string, max = 160): string => value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, max)
/** Before/after lines for each changed field; refuses a no-op and a previous text too long to be recorded. */
export function changes(fields: Array<[label: string, before: string, after: string]>): string[] {
  const lines: string[] = []
  for (const [label, before, after] of fields) {
    if (before.trim() === after.trim()) continue
    if (before.length > MAX_PREVIOUS) refuse(`${label}: o texto atual é longo demais para ser guardado na revisão. Edite na tela do Atlas.`)
    lines.push(`${label} — antes:\n${before.trim() || '(vazio)'}`, `${label} — depois:\n${after || '(vazio)'}`)
  }
  if (!lines.length) refuse('Nenhuma alteração: ajuste ao menos um campo antes de propor.')
  return lines
}

// ——— Receipts: canonical idempotency table of the AI Studio, scoped by owner and project ———
const receiptKey = (requestId: string) => requestId + ':studio'
const receiptScope = (scope: NeuralProductionScope) => ({ ownerUserId: scope.ownerUserId, projectId: scope.projectId })
export function saveReceipt(ctx: StudioContext, action: NeuralStudioAction, requestId: string): NeuralProductionEvidence {
  aiStudioRepository.saveIdempotentResponse(receiptKey(requestId), ctx.project.id, 'neural_studio',
    { status: 'ok', action: studioHash(action) }, ctx.scope.ownerUserId)
  return { kind: 'observed', evidenceId: requestId }
}
export function hasReceipt(scope: NeuralProductionScope, action: NeuralStudioAction, requestId: string): boolean {
  if (!REQUEST.test(requestId)) return false
  const saved = aiStudioRepository.getIdempotentResponse<{ status?: unknown; action?: unknown }>(receiptKey(requestId), receiptScope(scope))
  return saved?.status === 'ok' && saved.action === studioHash(action)
}
export function hasCanonicalResponse(scope: NeuralProductionScope, requestId: string): boolean {
  return REQUEST.test(requestId) && aiStudioRepository.getIdempotentResponse<{ status?: unknown }>(requestId, receiptScope(scope))?.status === 'ok'
}
/** Read-back comparison; a mismatch leaves the plan uncertain, never "done". */
export function observed(ctx: StudioContext, action: NeuralStudioAction, requestId: string, matches: boolean): NeuralProductionEvidence {
  if (!matches) refuse('Alteração enviada, mas os valores lidos depois não conferem.')
  return saveReceipt(ctx, action, requestId)
}

// ——— Productions ———
export type StudioRun = NonNullable<ReturnType<typeof aiStudioRepository.getRun>>
export function ownedRun(ctx: StudioContext, runId: string): StudioRun {
  const run = aiStudioRepository.getRun(runId)
  if (!run || run.id !== runId || run.ownerUserId !== ctx.scope.ownerUserId || run.projectId !== ctx.project.id ||
      (run.channelId ?? null) !== ctx.project.channelId) return refuse('Produção ausente ou sem vínculo comprovado com o projeto.')
  return run
}
const BATCHES = ['ai_studio_reference_batches', 'ai_studio_scene_frame_batches', 'ai_studio_comfy_scene_batches'] as const
/** Editing under a running or paused batch could change what it is about to submit. */
export function assertIdle(ctx: StudioContext, run: StudioRun): void {
  if (run.productionState === 'generating' || run.productionState === 'analyzing' || run.status === 'analyzing') refuse('A produção está em processamento. Aguarde ela terminar.')
  const db = getDb()
  if (db.prepare("SELECT 1 FROM ai_studio_async_jobs WHERE project_id = ? AND (status IS NULL OR status NOT IN ('completed','failed','cancelled')) LIMIT 1").get(ctx.project.id)) refuse('Há tarefa de geração em aberto neste projeto.')
  for (const table of BATCHES) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(table)) continue
    if (db.prepare(`SELECT 1 FROM ${table} WHERE project_id = ? AND (status IS NULL OR status NOT IN ('completed','failed','cancelled')) LIMIT 1`).get(ctx.project.id)) refuse('Há lote de geração em aberto neste projeto.')
  }
}
/** Assembly/export change the production state: an explicit pause must survive. */
export function assertNotPaused(run: StudioRun): void {
  if (run.status === 'paused' || run.status === 'cancelled' || run.productionState === 'paused') refuse('Produção pausada ou cancelada. Retome antes de continuar.')
}
export function ownedEditor(ctx: StudioContext, run: StudioRun): string {
  const editor = run.editorProjectId && listNeuralEditors(ctx.scope.ownerUserId).find(e => e.id === run.editorProjectId && e.musicProjectId === ctx.project.id)
  return editor ? editor.id : refuse('A produção não tem projeto do Editor com vínculo comprovado.')
}
/** Never let a canonical service fall back to process.cwd() or follow a junction. */
export function projectFolder(ctx: StudioContext): string {
  const folder = ctx.project.folderPath
  if (!folder || !path.isAbsolute(folder) || /^[\\/]{2}/.test(folder)) return refuse('O projeto não tem pasta local vinculada.')
  const full = path.resolve(folder)
  try {
    const stat = fs.lstatSync(full)
    const real = fs.realpathSync(full)
    const same = process.platform === 'win32' ? real.toLowerCase() === full.toLowerCase() : real === full
    if (!stat.isDirectory() || stat.isSymbolicLink() || !same || path.parse(full).root === full) refuse('')
  } catch { return refuse('A pasta vinculada ao projeto não está disponível.') }
  return full
}
