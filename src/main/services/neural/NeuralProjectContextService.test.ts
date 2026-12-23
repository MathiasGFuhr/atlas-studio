import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import type { NeuralScopeTarget } from '../../../shared/neural/contracts'
import type { forwardRpcToCentralBroker, RunningCentralBroker } from '../aiStudio/mcp/atlasCentralBroker'

let activeDb: AppDatabase
let testRoot: string
vi.mock('../../db/database', () => ({ getDb: () => activeDb, requestDatabasePersistSoon: () => true, flushDatabasePersist: () => undefined }))
vi.mock('../../paths', () => ({ getUserDataPath: () => testRoot }))
vi.mock('../aiStudio/mcp/atlasCentralBroker', () => ({
  getActiveElectronCentralBroker: () => null,
  forwardRpcToCentralBroker: vi.fn(),
}))
vi.mock('./NeuralIdentity', () => ({ resolveNeuralOwner: async () => 'owner-a' }))

import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { neuralContextConsentId, setNeuralEnabled, setNeuralFeature } from './NeuralAccessPolicy'
import { readNeuralProjectContext } from './NeuralProjectContextService'

const owner = 'owner-a'
const target: NeuralScopeTarget = { scope: 'project', id: 'project-a', label: 'Projeto A', channelId: 'channel-a' }
const rawSecret = 'PRIVATE_NOT_PROMPT_DATA'

function seedProject(projectId: string, channelId: string, ownerId: string, editorId?: string): void {
  const now = new Date().toISOString()
  activeDb.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run(channelId, channelId, now, now)
  activeDb.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(channelId+'-profile', ownerId, channelId, channelId, now, now)
  activeDb.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(projectId, projectId, channelId, now, now)
  if (editorId) {
    activeDb.prepare('INSERT INTO editor_projects(id,name,music_project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(editorId, editorId, projectId, channelId, now, now)
  }
  activeDb.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(projectId+'-run', ownerId, projectId, channelId, editorId ?? null, now, now)
}

function projectData(): Record<string, unknown> {
  return {
    project: { id: 'project-a', channelId: 'channel-a', officialLyrics: rawSecret, name: rawSecret, description: rawSecret, hasLyrics: true, lyricsLength: 123, folderLinked: true },
    tracks: [{ name: rawSecret, duration: 24.5678, cutCount: 3, captionCount: 5 }],
    aiStudioRuns: [{ id: rawSecret, status: 'draft', userCreativeNotes: rawSecret, approvedConceptId: null, activeVisualBibleVersion: 2 }],
    persistedConceptSlots: [{ title: rawSecret }], persistedResearchCount: 4,
  }
}

function timelineData(): Record<string, unknown> {
  return {
    editorProjectId: 'editor-a', detail: 'compact', offset: 0, hasMore: true, version: 3, totalClips: 21, totalAssets: 22,
    hasManualEdits: true, hasAiOriginalSnapshot: false,
    unresolvedPlaceholders: [{ note: rawSecret }],
    timeline: { tracks: [{ name: rawSecret }], clips: [{ start: 1, inPoint: 0, outPoint: 4, locked: false, muted: true, text: rawSecret }] },
    assets: [{ available: true, sourcePath: rawSecret }],
  }
}

function graphData(): Record<string, unknown> {
  return {
    graph: { projectId: 'project-a', runId: 'project-a-run', schemaVersion: '1.0.0', updatedAt: rawSecret,
      nodes: { [rawSecret]: { status: 'approved', lockedByHuman: true, currentLocalPath: rawSecret },
        planned: { status: 'planned', label: rawSecret } },
      scenes: { [rawSecret]: { staleUpstream: true, reason: rawSecret, approvedMaterialPreserved: true } },
    },
    validation: { valid: false, issues: [{ message: rawSecret }], topologicalOrder: [rawSecret] },
    flowProjectTitle: rawSecret,
  }
}

type Rpc = Parameters<typeof forwardRpcToCentralBroker>[0]
function response(input: Rpc, data: unknown) {
  return { jsonrpc: '2.0' as const, id: input.request.id ?? null, result: {
    isError: false, content: [{ type: 'text', text: rawSecret }],
    structuredContent: { status: 'ok', requestId: input.request.id, data },
  } }
}
function fakeBroker() {
  const issue = vi.fn<RunningCentralBroker['issueSessionToken']>((user, label, toolPolicy) => ({ token: rawSecret, authenticatedUserId: user, label, toolPolicy }))
  const revoke = vi.fn<RunningCentralBroker['revokeSessionToken']>()
  const expose = vi.fn<RunningCentralBroker['getExposedToolNames']>().mockReturnValue(['get_project', 'get_timeline', 'get_visual_dependency_graph', 'timeline_apply_patch', 'generate_video', 'get_music_intelligence_study'])
  const broker = {
    url: 'ipc:/tmp/test-only.sock', ownerKind: 'electron_main', issueSessionToken: issue, revokeSessionToken: revoke, getExposedToolNames: expose,
  } as unknown as RunningCentralBroker
  const forwardRpc = vi.fn<typeof forwardRpcToCentralBroker>(async input => response(input, input.request.params?.name === 'get_project' ? projectData() : input.request.params?.name === 'get_timeline' ? timelineData() : graphData()))
  const resolveOwner = vi.fn(async (): Promise<string | null> => owner)
  const options = { expectedAccountId: owner, expectedContextConsentId: neuralContextConsentId(owner)!, broker, forwardRpc, resolveOwner }
  return { broker, issue, revoke, expose, forwardRpc, resolveOwner, options }
}

describe('NeuralProjectContextService — leitura explicitamente autorizada do projeto', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-neural-context-'))
    fs.mkdirSync(path.join(testRoot, 'editor'))
    setNeuralEnabled(owner, { expectedAccountId: owner, enabled: true })
    setNeuralFeature(owner, { expectedAccountId: owner, feature: 'context', enabled: true })
    seedProject('project-a','channel-a',owner,'editor-a')
    seedProject('project-b','channel-b','owner-b','editor-b')
  })
  afterEach(() => { fs.rmSync(testRoot, { recursive: true, force: true }) })

  it('concede somente ferramentas do allowlist validado, vincula argumentos e redige a resposta', async () => {
    const { options, issue, revoke, forwardRpc } = fakeBroker()
    const result = await readNeuralProjectContext(owner, target, options)
    expect(result.status).toBe('ok')
    expect(result.receipt).toEqual({ attemptedTools: ['get_project','get_timeline','get_visual_dependency_graph'], successfulTools: ['get_project','get_timeline','get_visual_dependency_graph'], unavailableTools: [] })
    expect(issue).toHaveBeenCalledWith(owner, 'atlas-neural-project-context', expect.objectContaining({
      allowedTools: ['get_project','get_timeline','get_visual_dependency_graph'], allowPaidExternal: false, maxToolCalls: 3, maxConsecutiveIdenticalCalls: 1,
    }), { ttlMs: 30000 })
    const calls = forwardRpc.mock.calls.map(([call]) => call)
    expect(calls.every(call => call.request.method === 'tools/call' && call.brokerToken === rawSecret && call.timeoutMs === 8000)).toBe(true)
    expect(calls[0].request.params?.arguments).toEqual({ projectId: 'project-a', requestId: calls[0].request.id })
    expect(calls[1].request.params?.arguments).toEqual({ projectId: 'project-a', requestId: calls[1].request.id, editorProjectId: 'editor-a', detail: 'compact', offset: 0, limit: 8 })
    expect(calls[2].request.params?.arguments).toEqual({ projectId: 'project-a', runId: 'project-a-run', requestId: calls[2].request.id })
    expect(JSON.parse(result.text)).toMatchObject({
      get_project: { hasLyrics: true, totalTracks: 1, tracksFirstPage: [{ durationSec: 24.568, cutCount: 3 }], totalProductionRuns: 1 },
      get_timeline: { version: 3, totalClips: 21, hasMore: true, unresolvedPlaceholdersOnPage: 1, availableAssetsOnPage: 1 },
      get_visual_dependency_graph: { graphValid: false, validationIssueCount: 1, referenceCount: 2,
        plannedReferences: 1, approvedReferences: 1, humanLockedReferences: 1, staleScenes: 1, preservedSceneMaterials: 1 },
    })
    expect(result.text).not.toContain(rawSecret)
    expect(JSON.stringify(result.receipt)).not.toContain(rawSecret)
    expect(revoke).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith(rawSecret)
  })

  it('não emite token para conta incorreta, outro dono, escopo pessoal ou canal forjado', async () => {
    const { options, issue, forwardRpc } = fakeBroker()
    await expect(readNeuralProjectContext('owner-b', target, options)).rejects.toThrow()
    await expect(readNeuralProjectContext(owner, { ...target, id: 'project-b', channelId: 'channel-b' }, options)).rejects.toThrow()
    await expect(readNeuralProjectContext(owner, { ...target, channelId: 'channel-b' }, options)).rejects.toThrow()
    await expect(readNeuralProjectContext(owner, { scope: 'user', id: null, channelId: null, label: 'Eu' }, options)).rejects.toThrow()
    expect(issue).not.toHaveBeenCalled()
    expect(forwardRpc).not.toHaveBeenCalled()
  })

  it('recusa consentimento ausente ou ID anterior, sem emitir token', async () => {
    const { options, issue } = fakeBroker()
    await expect(readNeuralProjectContext(owner, target, { ...options, expectedContextConsentId: 'stale' })).rejects.toThrow()
    setNeuralFeature(owner, { expectedAccountId: owner, feature: 'context', enabled: false })
    await expect(readNeuralProjectContext(owner, target, options)).rejects.toThrow()
    expect(issue).not.toHaveBeenCalled()
  })

  it('descarta inclusive o primeiro resultado se o consentimento mudar durante RPC', async () => {
    const { options, revoke, forwardRpc } = fakeBroker()
    forwardRpc.mockImplementationOnce(async input => {
      setNeuralFeature(owner, { expectedAccountId: owner, feature: 'context', enabled: false })
      setNeuralFeature(owner, { expectedAccountId: owner, feature: 'context', enabled: true })
      return response(input, projectData())
    })
    await expect(readNeuralProjectContext(owner, target, options)).rejects.toThrow(/Consentimento/)
    expect(forwardRpc).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith(rawSecret)
  })

  it('revoga e não retorna dados se a conta mudar durante RPC', async () => {
    const { options, revoke, forwardRpc, resolveOwner } = fakeBroker()
    forwardRpc.mockImplementationOnce(async input => {
      resolveOwner.mockResolvedValue('owner-b')
      return response(input, projectData())
    })
    await expect(readNeuralProjectContext(owner, target, options)).rejects.toThrow()
    expect(revoke).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith(rawSecret)
  })

  it('retira snapshots se o ownership do projeto mudar durante uma chamada', async () => {
    const { options, revoke, forwardRpc } = fakeBroker()
    forwardRpc.mockImplementationOnce(async input => {
      activeDb.prepare('UPDATE ai_studio_runs SET owner_user_id=? WHERE project_id=?').run('owner-b','project-a')
      return response(input, projectData())
    })
    await expect(readNeuralProjectContext(owner, target, options)).rejects.toThrow()
    expect(revoke).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith(rawSecret)
  })

  it('não escolhe arbitrariamente editor ausente ou ambíguo', async () => {
    const { options, forwardRpc, issue } = fakeBroker()
    const now = new Date().toISOString()
    activeDb.prepare('INSERT INTO editor_projects(id,name,music_project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('editor-a2','editor-a2','project-a','channel-a',now,now)
    activeDb.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('run-a2',owner,'project-a','channel-a','editor-a2',now,now)
    const result = await readNeuralProjectContext(owner, target, options)
    expect(result.status).toBe('partial')
    expect(result.receipt.successfulTools).toEqual(['get_project'])
    expect(result.receipt.unavailableTools).toEqual(['get_timeline','get_visual_dependency_graph'])
    expect(issue.mock.calls[0][2]?.allowedTools).toEqual(['get_project'])
    expect(forwardRpc).toHaveBeenCalledTimes(1)
  })

  it('rejeita timeline quando o editor retornado não corresponde ao autorizado; RPC erros ficam indisponíveis', async () => {
    const { options, forwardRpc, revoke } = fakeBroker()
    forwardRpc.mockRejectedValueOnce(new Error(rawSecret))
    forwardRpc.mockImplementationOnce(async input => response(input, { ...timelineData(), editorProjectId: 'editor-b' }))
    forwardRpc.mockRejectedValueOnce(new Error(rawSecret))
    const result = await readNeuralProjectContext(owner, target, options)
    expect(result).toEqual({ status: 'unavailable', text: '', receipt: {
      attemptedTools: ['get_project','get_timeline','get_visual_dependency_graph'], successfulTools: [], unavailableTools: ['get_project','get_timeline','get_visual_dependency_graph'],
    } })
    expect(revoke).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith(rawSecret)
  })

  it('nega envelopes incompatíveis com a requisição e não consome content bruto', async () => {
    const { options, forwardRpc, revoke } = fakeBroker()
    forwardRpc.mockImplementationOnce(async input => ({ ...response(input, projectData()), id: 'wrong' }))
    forwardRpc.mockImplementationOnce(async input => ({ jsonrpc:'2.0', id: input.request.id ?? null, result: { isError: false, content: [{ type:'text', text: rawSecret }] } }))
    forwardRpc.mockImplementationOnce(async input => ({ ...response(input, graphData()), id: 'wrong-graph' }))
    const result = await readNeuralProjectContext(owner, target, options)
    expect(result.status).toBe('unavailable')
    expect(result.text).toBe('')
    expect(revoke).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith(rawSecret)
  })

  it('não concede grafo quando há duas produções do mesmo editor; timeline continua disponível', async () => {
    const { options, issue, forwardRpc } = fakeBroker()
    const now = new Date().toISOString()
    activeDb.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('another-run',owner,'project-a','channel-a','editor-a',now,now)
    const result = await readNeuralProjectContext(owner, target, options)
    expect(result.receipt.successfulTools).toEqual(['get_project','get_timeline'])
    expect(result.receipt.unavailableTools).toEqual(['get_visual_dependency_graph'])
    expect(issue.mock.calls[0][2]?.allowedTools).toEqual(['get_project','get_timeline'])
    expect(forwardRpc).toHaveBeenCalledTimes(2)
  })

  it('nega grafo devolvido com identidade de produção diferente', async () => {
    const { options, forwardRpc } = fakeBroker()
    forwardRpc.mockImplementationOnce(async input => response(input, projectData()))
    forwardRpc.mockImplementationOnce(async input => response(input, timelineData()))
    forwardRpc.mockImplementationOnce(async input => response(input, { ...graphData(), graph: { ...(graphData().graph as object), runId: 'foreign-run' } }))
    const result = await readNeuralProjectContext(owner, target, options)
    expect(result.receipt.successfulTools).toEqual(['get_project','get_timeline'])
    expect(result.receipt.unavailableTools).toEqual(['get_visual_dependency_graph'])
    expect(result.text).not.toContain('foreign-run')
  })

  it('descarta todo o contexto se vínculo da run mudar durante chamada ao grafo', async () => {
    const { options, forwardRpc, revoke } = fakeBroker()
    forwardRpc.mockImplementationOnce(async input => response(input, projectData()))
    forwardRpc.mockImplementationOnce(async input => response(input, timelineData()))
    forwardRpc.mockImplementationOnce(async input => {
      activeDb.prepare('UPDATE ai_studio_runs SET id=? WHERE id=?').run('replacement-run', 'project-a-run')
      return response(input, graphData())
    })
    await expect(readNeuralProjectContext(owner, target, options)).rejects.toThrow(/Vínculo da execução/)
    expect(revoke).toHaveBeenCalledTimes(1)
  })

  it('falha fechado se o broker não for local ou se o schema/editor ainda não puder ser lido', async () => {
    const { options, issue } = fakeBroker()
    expect((await readNeuralProjectContext(owner, target, { ...options, broker: null })).status).toBe('unavailable')
    expect((await readNeuralProjectContext(owner, target, { ...options, broker: { ...options.broker, url: 'http://127.0.0.1:1234' } })).status).toBe('unavailable')
    expect((await readNeuralProjectContext(owner, target, { ...options, broker: { ...options.broker, ownerKind: 'standalone' } as unknown as RunningCentralBroker })).status).toBe('unavailable')
    expect(issue).not.toHaveBeenCalled()
    fs.rmdirSync(path.join(testRoot, 'editor'))
    const result = await readNeuralProjectContext(owner, target, options)
    expect(result.receipt.successfulTools).toEqual(['get_project','get_visual_dependency_graph'])
    expect(fs.existsSync(path.join(testRoot, 'editor'))).toBe(false)
  })
})
