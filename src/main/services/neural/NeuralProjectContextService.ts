import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { getDb } from '../../db/database'
import { getUserDataPath } from '../../paths'
import { ATLAS_MCP_TOOL_DESCRIPTORS } from '../../../shared/aiStudio/contracts'
import type { NeuralScopeTarget } from '../../../shared/neural/contracts'
import {
  forwardRpcToCentralBroker, getActiveElectronCentralBroker,
  type BrokerSessionToolPolicy, type RunningCentralBroker,
} from '../aiStudio/mcp/atlasCentralBroker'
import { neuralContextConsentId, requireNeuralEnabled } from './NeuralAccessPolicy'
import { resolveNeuralOwner } from './NeuralIdentity'
import { listNeuralEditors, listNeuralScopeTargets, resolveNeuralTarget } from './NeuralOwnership'

/** Deliberately NOT all readOnly descriptors: some legacy reads initialize schema or write files. */
import { NEURAL_PROJECT_READ_TOOLS as TOOLS, type NeuralProjectReadTool as NeuralProjectTool, isSafeNeuralReadDescriptor } from './NeuralCapabilityPolicy'
const PAGE_LIMIT = 8
const CALL_TIMEOUT_MS = 8_000
const GRANT_TTL_MS = 30_000

export interface NeuralProjectContextSnapshot {
  status: 'ok' | 'partial' | 'unavailable'
  /** Data only: bounded, numeric/boolean summary, no raw broker results or free-text strings. */
  text: string
  receipt: {
    attemptedTools: string[]
    successfulTools: string[]
    unavailableTools: string[]
  }
}

export interface NeuralProjectContextOptions {
  expectedAccountId: string
  /** Optional earlier consent captured by the turn; must still match if provided. */
  expectedContextConsentId?: string
  /** Main-only dependency overrides (tests). NEVER accepted from renderer or provider. */
  resolveOwner?: () => Promise<string | null>
  broker?: RunningCentralBroker | null
  forwardRpc?: typeof forwardRpcToCentralBroker
}

type Rec = Record<string, unknown>
function object(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Rec : null
}
function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}
function seconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER / 1000
    ? Math.round(value * 1000) / 1000 : null
}
function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}
function literal(value: unknown, allowed: readonly string[]): string | null {
  return typeof value === 'string' && allowed.includes(value) ? value : null
}

/** Avoid musicRepository.ensureMusicColumns() doing lazy ALTER TABLE on a legacy DB. */
function musicSchemaReady(): boolean {
  const columns = new Set(getDb().prepare('PRAGMA table_info(music_tracks)').all().map(row => row.name))
  return ['captions_json', 'captions_language', 'channel_id'].every(column => columns.has(column))
}

/** getEditorRoot() uses recursive mkdir; don't call timeline if that root hasn't been created. */
function editorRootReady(): boolean {
  try { return fs.statSync(path.join(getUserDataPath(), 'editor')).isDirectory() } catch { return false }
}

function projectSummary(data: Rec, target: NeuralScopeTarget): Rec | null {
  const project = object(data.project)
  if (!project || project.id !== target.id || project.channelId !== target.channelId ||
      !Array.isArray(data.tracks) || !Array.isArray(data.aiStudioRuns) || !Array.isArray(data.persistedConceptSlots)) return null
  return {
    hasLyrics: bool(project.hasLyrics),
    lyricsLength: count(project.lyricsLength),
    hasLinkedFolder: bool(project.folderLinked),
    totalTracks: data.tracks.length,
    tracksFirstPage: data.tracks.slice(0, PAGE_LIMIT).map(value => {
      const row = object(value)
      return { durationSec: seconds(row?.duration), cutCount: count(row?.cutCount), captionCount: count(row?.captionCount) }
    }),
    totalProductionRuns: data.aiStudioRuns.length,
    runsFirstPage: data.aiStudioRuns.slice(0, PAGE_LIMIT).map(value => {
      const row = object(value)
      return {
        // No arbitrary strings: statuses outside the known set are unknown, not prompt data.
        status: literal(row?.status, ['draft','analyzing','proposals_ready','awaiting_approval','planning','producing','review','completed','paused','cancelled','recoverable_error']),
        hasApprovedConcept: typeof row?.approvedConceptId === 'string' && row.approvedConceptId.length > 0,
        visualBibleVersion: count(row?.activeVisualBibleVersion),
      }
    }),
    persistedConceptSlots: data.persistedConceptSlots.length,
    persistedResearchCount: count(data.persistedResearchCount),
  }
}

function timelineSummary(data: Rec, editorId: string): Rec | null {
  const timeline = object(data.timeline)
  if (data.editorProjectId !== editorId || data.detail !== 'compact' || data.offset !== 0 ||
      !timeline || !Array.isArray(timeline.clips) || !Array.isArray(timeline.tracks) ||
      !Array.isArray(data.unresolvedPlaceholders) || !Array.isArray(data.assets) ||
      timeline.clips.length > PAGE_LIMIT) return null
  return {
    version: count(data.version),
    totalClips: count(data.totalClips),
    totalTracks: timeline.tracks.length,
    totalAssets: count(data.totalAssets),
    hasManualEdits: bool(data.hasManualEdits),
    hasAiOriginalSnapshot: bool(data.hasAiOriginalSnapshot),
    pageSize: timeline.clips.length,
    hasMore: bool(data.hasMore),
    unresolvedPlaceholdersOnPage: data.unresolvedPlaceholders.length,
    assetsOnPage: data.assets.length,
    availableAssetsOnPage: data.assets.filter(value => object(value)?.available === true).length,
    clipsFirstPage: timeline.clips.map(value => {
      const row = object(value)
      return {
        startSec: seconds(row?.start), inPointSec: seconds(row?.inPoint), outPointSec: seconds(row?.outPoint),
        locked: bool(row?.locked), muted: bool(row?.muted),
      }
    }),
  }
}

/**
 * A run ID is resolved in main: never accepted from the model, target payload or a
 * broker result. Scope ownership is independently checked by assertAccess().
 * Reject multiple runs instead of choosing an arbitrary or recent production.
 */
function uniqueProjectRun(owner: string, projectId: string, channelId: string | null): string | undefined {
  const rows = getDb().prepare(
    'SELECT id FROM ai_studio_runs WHERE owner_user_id = ? AND project_id = ? AND channel_id IS ? LIMIT 2',
  ).all(owner, projectId, channelId)
  const id = rows[0]?.id
  return rows.length === 1 && typeof id === 'string' && id.length > 0 && id.trim() === id ? id : undefined
}

function graphSummary(data: Rec, projectId: string, runId: string): Rec | null {
  const graph = object(data.graph)
  const validation = object(data.validation)
  const nodes = object(graph?.nodes)
  const scenes = object(graph?.scenes)
  if (!graph || graph.projectId !== projectId || graph.runId !== runId ||
      graph.schemaVersion !== '1.0.0' || !nodes || !scenes || !validation ||
      typeof validation.valid !== 'boolean' || !Array.isArray(validation.issues) ||
      !Array.isArray(validation.topologicalOrder)) return null
  const references = Object.values(nodes)
  const sceneValues = Object.values(scenes)
  const statusCount = (status: string) => references.filter(value => object(value)?.status === status).length
  return {
    graphValid: validation.valid,
    validationIssueCount: validation.issues.length,
    referenceCount: references.length,
    approvedReferences: statusCount('approved'),
    permanentReferences: statusCount('permanent_registered'),
    plannedReferences: statusCount('planned'),
    pendingHumanReviewReferences: statusCount('generated_pending_human_review'),
    revisionRequiredReferences: statusCount('revision_required'),
    rejectedReferences: statusCount('rejected'),
    humanLockedReferences: references.filter(value => object(value)?.lockedByHuman === true).length,
    sceneCount: sceneValues.length,
    staleScenes: sceneValues.filter(value => object(value)?.staleUpstream === true).length,
    preservedSceneMaterials: sceneValues.filter(value => object(value)?.approvedMaterialPreserved === true).length,
  }
}

/**
 * Explicit, project-scoped snapshot for an opted-in Neural AI turn.
 * Call only behind the existing authenticated/main owner-station IPC guard.
 * Neither renderer nor model can supply tool names, broker URLs, tool arguments or grants.
 */
export async function readNeuralProjectContext(
  authenticatedOwner: unknown,
  target: NeuralScopeTarget,
  options: NeuralProjectContextOptions,
): Promise<NeuralProjectContextSnapshot> {
  const owner = requireNeuralEnabled(authenticatedOwner, options.expectedAccountId)
  const consentId = neuralContextConsentId(owner)
  if (!consentId || (options.expectedContextConsentId !== undefined && options.expectedContextConsentId !== consentId)) {
    throw new Error('Consentimento de contexto do Atlas Neural ausente ou alterado.')
  }
  if (target.scope !== 'project' || typeof target.id !== 'string' || !target.id) {
    throw new Error('A leitura de produção requer um projeto autorizado.')
  }
  const bound = resolveNeuralTarget(listNeuralScopeTargets(owner), 'project', target.id)
  if (bound.channelId !== target.channelId) throw new Error('Vínculo de produção alterado.')
  const projectId = target.id
  const channelId = bound.channelId
  const resolveOwner = options.resolveOwner ?? resolveNeuralOwner
  const matchingEditors = () => listNeuralEditors(owner).filter(e => e.musicProjectId === projectId && e.channelId === channelId)

  async function assertAccess(editorId?: string, runId?: string): Promise<void> {
    requireNeuralEnabled(await resolveOwner(), owner)
    if (neuralContextConsentId(owner) !== consentId) throw new Error('Consentimento de contexto do Atlas Neural alterado.')
    const current = resolveNeuralTarget(listNeuralScopeTargets(owner), 'project', projectId)
    if (current.channelId !== channelId) throw new Error('Vínculo de produção alterado.')
    if (editorId) {
      const editors = matchingEditors()
      if (editors.length !== 1 || editors[0].id !== editorId) throw new Error('Vínculo de edição alterado.')
    }
    if (runId && uniqueProjectRun(owner, projectId, channelId) !== runId) {
      throw new Error('Vínculo da execução de produção alterado.')
    }
  }

  const receipt: NeuralProjectContextSnapshot['receipt'] = { attemptedTools: [], successfulTools: [], unavailableTools: [] }
  const summaries: Record<string, Rec> = {}
  function unavailable(tool: NeuralProjectTool): void { if (!receipt.unavailableTools.includes(tool)) receipt.unavailableTools.push(tool) }
  function snapshot(): NeuralProjectContextSnapshot {
    return {
      status: receipt.successfulTools.length === TOOLS.length ? 'ok' : receipt.successfulTools.length ? 'partial' : 'unavailable',
      text: receipt.successfulTools.length ? JSON.stringify(summaries) : '',
      receipt,
    }
  }

  await assertAccess()
  const broker = options.broker === undefined ? getActiveElectronCentralBroker() : options.broker
  const forwardRpc = options.forwardRpc ?? forwardRpcToCentralBroker
  if (!broker || broker.ownerKind !== 'electron_main' || !broker.url.startsWith('ipc:') || !musicSchemaReady()) {
    TOOLS.forEach(unavailable)
    return snapshot()
  }
  const editorCandidates = matchingEditors()
  const editorId = editorCandidates.length === 1 && editorRootReady() ? editorCandidates[0].id : undefined
  const runId = uniqueProjectRun(owner, projectId, channelId)
  const descriptorNames = new Set(ATLAS_MCP_TOOL_DESCRIPTORS.filter(isSafeNeuralReadDescriptor).map(d => d.name))
  const eligible = TOOLS.filter(tool => descriptorNames.has(tool) && (tool !== 'get_timeline' || !!editorId) &&
    (tool !== 'get_visual_dependency_graph' || !!runId))
  const policy: BrokerSessionToolPolicy = { allowedTools: [...eligible], allowPaidExternal: false,
    policyReason: 'Atlas Neural: contexto de produção somente leitura, por turno.',
    maxToolCalls: eligible.length, maxConsecutiveIdenticalCalls: 1 }
  let exposed: string[]
  try { exposed = broker.getExposedToolNames(policy) } catch {
    TOOLS.forEach(unavailable)
    return snapshot()
  }
  const allowed = eligible.filter(tool => exposed.includes(tool))
  for (const tool of TOOLS) if (!allowed.includes(tool)) unavailable(tool)
  if (!allowed.length) return snapshot()
  const grantPolicy = { ...policy, allowedTools: [...allowed], maxToolCalls: allowed.length }
  let grant: ReturnType<RunningCentralBroker['issueSessionToken']>
  try { grant = broker.issueSessionToken(owner, 'atlas-neural-project-context', grantPolicy, { ttlMs: GRANT_TTL_MS }) } catch {
    allowed.forEach(unavailable)
    return snapshot()
  }
  try {
    if (grant.authenticatedUserId !== owner || !grant.token) {
      allowed.forEach(unavailable)
      return snapshot()
    }
    for (const tool of allowed) {
      const selectedEditorId = tool === 'get_timeline' ? editorId : undefined
      const selectedRunId = tool === 'get_visual_dependency_graph' ? runId : undefined
      await assertAccess(selectedEditorId, selectedRunId)
      // Recheck local preconditions; avoid known implicit schema/filesystem initialization.
      if (!musicSchemaReady() || (selectedEditorId && !editorRootReady())) {
        unavailable(tool)
        continue
      }
      const requestId = randomUUID()
      const args: Rec = { projectId, requestId }
      if (selectedEditorId) Object.assign(args, { editorProjectId: selectedEditorId, detail: 'compact', offset: 0, limit: PAGE_LIMIT })
      if (selectedRunId) args.runId = selectedRunId
      receipt.attemptedTools.push(tool)
      let data: Rec | null = null
      try {
        const reply = await forwardRpc({
          brokerUrl: broker.url, brokerToken: grant.token, timeoutMs: CALL_TIMEOUT_MS,
          request: { jsonrpc: '2.0', id: requestId, method: 'tools/call', params: { name: tool, arguments: args } },
        })
        const result = object(reply.result)
        const envelope = object(result?.structuredContent)
        if (reply.jsonrpc === '2.0' && reply.id === requestId && !reply.error &&
            result?.isError === false && envelope?.status === 'ok' && envelope.requestId === requestId && !envelope.error) {
          data = object(envelope.data)
        }
      } catch { /* Broker failures are unavailable, never raw provider context. */ }
      // Do not hide access revocation behind a tool failure or return partial stale data.
      await assertAccess(selectedEditorId, selectedRunId)
      const summary = data && (tool === 'get_project' ? projectSummary(data, bound)
        : tool === 'get_timeline' ? timelineSummary(data, selectedEditorId!)
          : graphSummary(data, projectId, selectedRunId!))
      if (!summary) unavailable(tool)
      else {
        summaries[tool] = summary
        receipt.successfulTools.push(tool)
      }
    }
    await assertAccess(receipt.successfulTools.includes('get_timeline') ? editorId : undefined,
      receipt.successfulTools.includes('get_visual_dependency_graph') ? runId : undefined)
    return snapshot()
  } finally {
    broker.revokeSessionToken(grant.token)
  }
}
