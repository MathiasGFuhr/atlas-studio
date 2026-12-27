import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
    getUserDataPath: () => tempRoot,
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
  getDatabasePath: () => path.join(tempRoot, 'atlas-studio.db'),
}))
import type { EditingDirectorAutonomyMode } from '../../../shared/agents/claude'
import { AtlasToolsExecutor } from '../aiStudio/AtlasToolsExecutor'
import { forwardRpcToCentralBroker, startAtlasCentralBroker, type RunningCentralBroker } from '../aiStudio/mcp/atlasCentralBroker'
import { createCreativeRuntimeMcpExtension } from '../creativeRuntime/CreativeRuntimeMcpExtension'
import { buildEditorMcpSessionToolPolicy } from './editorMcpSession'

/** Operações pagas conhecidas. As marcadas `paidExternal` nos contratos entram sozinhas no teste. */
const KNOWN_PAID = ['flow_generate_image', 'flow_generate_broll', 'comfy_generate_lipsync', 'runpod_start', 'expansion_request_flow_broll']
const MODES: EditingDirectorAutonomyMode[] = ['manual', 'assisted', 'autonomous_direction', 'full_creative_director']
const BOOLS = [true, false]

/**
 * Broker real (HTTP local → política da sessão → despacho). O despacho só anota a chegada: nada é executado.
 * `atlas_flow_create` fica de fora de propósito: é liberada e limitada a zero créditos (EditorAtlasFlowService.test.ts).
 */
describe('operações pagas nas sessões da IA do editor', () => {
  let broker: RunningCentralBroker
  let paid: string[] = []
  const reached: string[] = []

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-broker-paid-'))
    activeDb = await createIsolatedTestDb()
    reached.length = 0
    const arrive = async (name: string) => { reached.push(name); return { status: 'ok' as const, requestId: 'test' } }
    vi.spyOn(AtlasToolsExecutor.prototype, 'execute').mockImplementation(arrive)
    const executor = new AtlasToolsExecutor()
    const extension = { ...createCreativeRuntimeMcpExtension(), execute: arrive }
    paid = [...new Set([...KNOWN_PAID, ...[...executor.listDescriptors(), ...extension.listDescriptors()].filter(d => d.paidExternal).map(d => d.name)])]
    broker = await startAtlasCentralBroker({ executor, extensions: [extension] })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await broker.close()
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  })

  async function call(token: string, name: string): Promise<string | undefined> {
    const res = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: token,
      request: { jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: { projectId: 'p', confirmedPaidRun: true } } },
    })
    return (res.result as { structuredContent?: { error?: { code?: string } } }).structuredContent?.error?.code
  }

  it('nenhuma chega à execução, em qualquer modo e com qualquer permissão', async () => {
    const leaks: string[] = []
    for (const autonomyMode of MODES) for (const flow of BOOLS) for (const interactiveChat of BOOLS) for (const consultationTurn of BOOLS) for (const allowBrollPlanning of BOOLS) {
      const session = JSON.stringify({ autonomyMode, flow, interactiveChat, consultationTurn, allowBrollPlanning })
      const { token } = broker.issueSessionToken('user', session, buildEditorMcpSessionToolPolicy({
        autonomyMode, interactiveChat, consultationTurn, allowBrollPlanning,
        permissions: { allowFlowExpansion: flow, allowFlowNewImages: flow },
      }))
      for (const name of paid) {
        const before = reached.length, code = await call(token, name)
        if (reached.length !== before || code !== 'SESSION_TOOL_POLICY_BLOCKED') leaks.push(`${name} ${session} → ${code ?? 'executou'}`)
      }
    }
    expect(leaks).toEqual([])
  })

  it('controle: sem a política do editor, todas chegam à execução', async () => {
    const { token } = broker.issueSessionToken('user', 'sem-politica')
    for (const name of paid) await call(token, name)
    expect(reached).toEqual(paid)
  })
})
