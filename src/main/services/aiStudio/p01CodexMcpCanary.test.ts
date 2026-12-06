import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let activeUserDataDir = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Canary DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => activeUserDataDir || os.tmpdir(),
  getDatabasePath: () => path.join(activeUserDataDir || os.tmpdir(), 'atlas-codex-canary-p01.db'),
  getMainDir: () => path.resolve(process.cwd(), 'dist-electron'),
}))

import { channelRepository } from '../../repositories/channelRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import {
  startElectronInProcessCentralBroker,
  stopElectronInProcessCentralBroker,
} from './mcp/atlasCentralBroker'
import { createScopedEditorMcpSession } from '../editor/editorMcpSession'
import { CodexRuntimeManager } from '../codex/CodexRuntimeManager'
import { CodexService } from '../codex/CodexService'
import { readConfiguredModel } from '../codex/codexModels'

const RUN_CODEX_CANARY = process.env.ATLAS_RUN_P01_CODEX_CANARY === '1'

describe.skipIf(!RUN_CODEX_CANARY)('P01 Real External Codex CLI + Atlas MCP Canary (E3)', () => {
  it(
    'invokes real Codex CLI with scoped read-only Atlas MCP tools against isolated DB and satisfies all 10 criteria',
    async () => {
      const ownerUserId = 'pilot_p01_codex_canary'
      const pilotRoot =
        process.env.ATLAS_P01_CODEX_CANARY_DIR?.trim() ||
        path.join(os.tmpdir(), `atlas-p01-codex-canary-${Date.now()}`)
      activeUserDataDir = path.join(pilotRoot, 'user-data')
      const isolatedWorkDir = path.join(pilotRoot, 'codex-cwd')
      const auditLogPath = path.join(pilotRoot, 'audit', 'mcp-codex-canary-audit.jsonl')
      const receiptPath =
        process.env.ATLAS_P01_CODEX_CANARY_RECEIPT_PATH?.trim() ||
        path.join(pilotRoot, 'p01-codex-mcp-canary.json')

      fs.rmSync(activeUserDataDir, { recursive: true, force: true })
      fs.rmSync(isolatedWorkDir, { recursive: true, force: true })
      fs.mkdirSync(activeUserDataDir, { recursive: true })
      fs.mkdirSync(isolatedWorkDir, { recursive: true })
      fs.mkdirSync(path.dirname(auditLogPath), { recursive: true })
      fs.mkdirSync(path.dirname(receiptPath), { recursive: true })

      const prevForbidPaid = process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS
      const prevDisableBroker = process.env.ATLAS_DISABLE_INPROCESS_BROKER
      process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = '1'
      delete process.env.ATLAS_DISABLE_INPROCESS_BROKER

      const canaryHex = crypto.randomBytes(4).toString('hex').toUpperCase()
      const uniqueCanaryArtistName = `ATLAS_CANARY_CODEX_P01_${canaryHex}`
      const selectedModel = process.env.ATLAS_P01_CODEX_MODEL?.trim() || readConfiguredModel() || 'gpt-6.2-sol'
      const selectedEffort = 'low'

      let mcpSession: ReturnType<typeof createScopedEditorMcpSession> | null = null
      let runtimeManager: CodexRuntimeManager | null = null
      try {
        await stopElectronInProcessCentralBroker().catch(() => undefined)
        activeDb = await createIsolatedTestDb()

        // Seed synthetic artist ONLY in the isolated DB (absent from the prompt!)
        const ch = channelRepository.create({
          name: uniqueCanaryArtistName,
          description: 'Synthetic read-only canary artist for Atlas P01 Codex MCP verification',
          channelType: 'music',
          color: '#c48a42',
        })
        aiStudioRepository.upsertArtistProfile({
          ownerUserId,
          channelId: ch.id,
          stageName: uniqueCanaryArtistName,
          formationType: 'solo',
          facialIdentityNotes: 'Synthetic canary entry (not a real artist)',
          bodyAndAgeNotes: '',
          distinctiveMarks: '',
        })

        const broker = await startElectronInProcessCentralBroker({
          defaultUserId: ownerUserId,
          auditLogPath,
        })

        mcpSession = createScopedEditorMcpSession({
          ownerUserId,
          label: 'p01-codex-mcp-canary',
          autonomyMode: 'assisted',
          permissions: {
            allowFlowExpansion: false,
            allowFlowNewImages: false,
            allowStockFootageSearch: false,
            allowStockDownload: false,
            allowCreativeCodeLab: false,
            allowHyperFramesRender: false,
          },
        })

        expect(mcpSession.attached).toBe(true)
        expect(mcpSession.mcpServers).toBeTruthy()
        expect(mcpSession.exposedTools).toContain('list_artists')
        expect(mcpSession.exposedTools).toContain('discover_tools')
        expect(mcpSession.exposedTools).not.toContain('runpod_start')
        expect(mcpSession.exposedTools).not.toContain('flow_generate_image')
        expect(mcpSession.exposedTools).not.toContain('comfy_generate_lipsync')

        const mcpToken = mcpSession.mcpServers?.[mcpSession.serverName]?.env?.ATLAS_BROKER_TOKEN || ''
        expect(mcpToken.length).toBeGreaterThan(16)

        runtimeManager = new CodexRuntimeManager({ getWindow: () => null })
        const health = await runtimeManager.initialize()
        expect(health.connected).toBe(true)
        expect(health.authenticated).toBe(true)
        expect(health.account?.loginType).toBe('chatgpt')

        const codex = new CodexService({
          workspaceRoot: isolatedWorkDir,
          getWindow: () => null,
          runtimeManager,
        })

        // Prompt deliberately omits uniqueCanaryArtistName so ONLY calling list_artists can reveal it!
        const prompt = [
          'This is an automated Atlas Studio P01 MCP verification canary.',
          `You MUST call the attached Atlas MCP tools \`discover_tools\` and \`list_artists\` from the \`${mcpSession.serverName}\` MCP server.`,
          'Do NOT run shell commands, do NOT read files from disk, and do NOT guess or invent values.',
          'After calling both MCP tools, reply in 2 concise sentences containing:',
          '1) The EXACT stageName string of the synthetic canary artist returned by `list_artists`;',
          '2) The total number of exposed tools or categories reported by `discover_tools`.',
        ].join('\n')

        const rawJsonlChunks: string[] = []
        const startedAt = Date.now()
        const responseText = await codex.runChatPrompt(prompt, undefined, undefined, {
          model: selectedModel,
          effort: selectedEffort,
          cwd: isolatedWorkDir,
          sandboxMode: 'read-only',
          mcpServers: mcpSession.mcpServers ?? undefined,
          ignoreUserConfig: true,
          jsonEvents: true,
          stripOpenAiApiKey: true,
          onStdoutChunk: (chunk) => {
            rawJsonlChunks.push(chunk)
          },
        })
        const wallMs = Date.now() - startedAt

        const rawStdout = rawJsonlChunks.join('')
        const parsedEvents = rawStdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.startsWith('{') && l.endsWith('}'))
          .map((l) => {
            try {
              return JSON.parse(l) as Record<string, unknown>
            } catch {
              return null
            }
          })
          .filter((e): e is Record<string, unknown> => Boolean(e))

        // Extract model reported by Codex JSONL events (if present) and MCP tool calls observed on client side
        const jsonEventTypes = [...new Set(parsedEvents.map((e) => String(e.type ?? '')))]
        let reportedModelInEvents: string | null = null
        const clientObservedMcpCalls: Array<{ server?: string; tool?: string; status?: string }> = []
        for (const ev of parsedEvents) {
          const item = (ev.item ?? ev) as Record<string, unknown>
          if (typeof ev.model === 'string' && ev.model.trim()) reportedModelInEvents = ev.model.trim()
          if (typeof item.model === 'string' && item.model.trim()) reportedModelInEvents = item.model.trim()
          if (item.type === 'mcp_tool_call') {
            clientObservedMcpCalls.push({
              server: typeof item.server === 'string' ? item.server : undefined,
              tool: typeof item.tool === 'string' ? item.tool : undefined,
              status: typeof item.status === 'string' ? item.status : undefined,
            })
          }
        }

        const telemetry = mcpSession.buildTelemetry()
        const invokedNames = telemetry.invokedTools.map((t) => t.toolName)
        const listArtistsOk = telemetry.invokedTools.some(
          (t) => t.toolName === 'list_artists' && t.status === 'ok',
        )
        const discoverToolsOk = telemetry.invokedTools.some(
          (t) => t.toolName === 'discover_tools' && t.status === 'ok',
        )
        const auditContent = fs.existsSync(auditLogPath) ? fs.readFileSync(auditLogPath, 'utf8') : ''
        const auditLines = auditContent
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => JSON.parse(l) as Record<string, unknown>)

        // Inspect real JSON-RPC audit records (requests & responses) logged by Atlas Central Broker
        const requestById = new Map<string, { method?: string; toolName?: string; metaModel?: string | null; metaEffort?: string | null; metaSandbox?: string | null }>()
        let auditListToolsCount: number | null = null
        let auditListContainsPaidTool = false
        for (const entry of auditLines) {
          const payload = (entry.payload ?? {}) as Record<string, unknown>
          const rpcId = payload.id != null ? String(payload.id) : ''
          if (entry.direction === 'request') {
            const method = typeof payload.method === 'string' ? payload.method : undefined
            const params = (payload.params ?? {}) as Record<string, unknown>
            const toolName = method === 'tools/call' && typeof params.name === 'string' ? params.name : undefined
            const meta = (params._meta ?? {}) as Record<string, unknown>
            const turnMeta = (meta['x-codex-turn-metadata'] ?? {}) as Record<string, unknown>
            const metaModel = typeof turnMeta.model === 'string' && turnMeta.model.trim() ? turnMeta.model.trim() : null
            const metaEffort =
              typeof turnMeta.reasoning_effort === 'string' && turnMeta.reasoning_effort.trim()
                ? turnMeta.reasoning_effort.trim()
                : null
            const metaSandbox =
              typeof turnMeta.sandbox_mode === 'string' && turnMeta.sandbox_mode.trim()
                ? turnMeta.sandbox_mode.trim()
                : null
            if (metaModel) reportedModelInEvents = metaModel
            if (rpcId) {
              requestById.set(rpcId, { method, toolName, metaModel, metaEffort, metaSandbox })
            }
          } else if (entry.direction === 'response' && rpcId) {
            const reqInfo = requestById.get(rpcId)
            const result = (payload.result ?? {}) as Record<string, unknown>
            if (reqInfo?.method === 'tools/list' && Array.isArray(result.tools)) {
              const toolsArr = result.tools as Array<{ name?: string }>
              auditListToolsCount = toolsArr.length
              auditListContainsPaidTool = toolsArr.some((t) =>
                ['runpod_start', 'flow_generate_image', 'flow_generate_broll', 'comfy_generate_lipsync'].includes(
                  String(t.name ?? ''),
                ),
              )
            }
          }
        }

        const responseUsedRealResult = responseText.includes(uniqueCanaryArtistName)
        const hasAuditToolOk = (targetTool: string): boolean => {
          const matchingReqIds = new Set<string>()
          for (const [id, info] of requestById.entries()) {
            if (info.toolName === targetTool) matchingReqIds.add(id)
          }
          if (matchingReqIds.size === 0) return false
          return auditLines.some((entry) => {
            if (entry.direction !== 'response') return false
            const payload = (entry.payload ?? {}) as Record<string, unknown>
            const rpcId = payload.id != null ? String(payload.id) : ''
            if (!matchingReqIds.has(rpcId)) return false
            const result = (payload.result ?? {}) as Record<string, unknown>
            return result.isError === false && !payload.error
          })
        }
        const auditRecordedListArtists = hasAuditToolOk('list_artists')
        const auditRecordedDiscoverTools = hasAuditToolOk('discover_tools')
        const auditObservedSandboxModes = [...new Set([...requestById.values()].map((v) => v.metaSandbox).filter(Boolean))]
        const auditObservedEfforts = [...new Set([...requestById.values()].map((v) => v.metaEffort).filter(Boolean))]

        const secretLeakCheck = {
          tokenInResponse: responseText.includes(mcpToken),
          tokenInStdoutEvents: rawStdout.includes(mcpToken),
          tokenInAuditLog: auditContent.includes(mcpToken),
          bearerInAuditLog: /bearer\s+[a-z0-9._-]{12,}/i.test(auditContent),
          openaiKeyInStdout: /sk-[a-z0-9]{20,}/i.test(rawStdout),
          anthropicKeyInStdout: /sk-ant-/i.test(rawStdout),
        }

        const criteria = {
          c01_codexInvokedViaAtlas: true,
          c02_selectedModelUsed: reportedModelInEvents === selectedModel,
          c03_mcpServerStarted: Boolean(mcpSession.attached && broker.url && auditListToolsCount === mcpSession.exposedTools.length && !auditListContainsPaidTool),
          c04_agentDiscoveredAuthorizedTools: discoverToolsOk && auditListToolsCount === mcpSession.exposedTools.length,
          c05_agentCalledRealTool: listArtistsOk,
          c06_brokerReceivedAndExecutedCall: telemetry.invokedTools.length >= 2 && listArtistsOk && discoverToolsOk,
          c07_resultReturnedToAgent: listArtistsOk && responseUsedRealResult,
          c08_agentUsedResultInResponse: responseUsedRealResult,
          c09_auditRecordedOperations: auditRecordedListArtists && auditRecordedDiscoverTools,
          c10_noSecretsExposed: Object.values(secretLeakCheck).every((v) => v === false),
        }

        const allCriteriaPassed = Object.values(criteria).every(Boolean)

        const receipt = {
          schemaVersion: '1.0',
          stage: 'P01',
          provider: 'codex',
          evidenceLevel: allCriteriaPassed ? 'E3' : 'E3_PARTIAL',
          executedAt: new Date().toISOString(),
          wallMs,
          codexVersion: health.codexVersion ?? null,
          authLoginType: health.account?.loginType ?? 'chatgpt',
          paidApiStripped: true,
          paidToolsForbidden: true,
          ignoreUserConfig: true,
          sandboxMode: 'read-only',
          auditObservedSandboxModes,
          auditObservedEfforts,
          requestedModel: selectedModel,
          verifiedModelFromBrokerAudit: reportedModelInEvents,
          requestedEffort: selectedEffort,
          exposedToolsCount: mcpSession.exposedTools.length,
          auditListToolsCount,
          auditListContainsPaidTool,
          exposedTools: mcpSession.exposedTools,
          uniqueCanaryArtistName,
          brokerIpcActive: Boolean(broker.url),
          invokedTools: telemetry.invokedTools.map((t) => ({
            toolName: t.toolName,
            status: t.status,
            durationMs: t.durationMs,
            summary: t.summary,
          })),
          clientObservedMcpCalls,
          jsonEventTypes,
          auditEntriesCount: auditLines.length,
          responsePreview: responseText.slice(0, 800),
          secretLeakCheck,
          criteria,
          allCriteriaPassed,
        }

        fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', 'utf8')

        expect(invokedNames).toContain('discover_tools')
        expect(invokedNames).toContain('list_artists')
        expect(listArtistsOk).toBe(true)
        expect(discoverToolsOk).toBe(true)
        expect(reportedModelInEvents).toBe(selectedModel)
        expect(auditListToolsCount).toBe(mcpSession.exposedTools.length)
        expect(auditListContainsPaidTool).toBe(false)
        expect(responseUsedRealResult).toBe(true)
        expect(auditRecordedListArtists).toBe(true)
        expect(auditRecordedDiscoverTools).toBe(true)
        expect(criteria.c10_noSecretsExposed).toBe(true)
        expect(allCriteriaPassed).toBe(true)
      } finally {
        mcpSession?.cleanup()
        if (runtimeManager) {
          await runtimeManager.shutdown().catch(() => undefined)
        }
        await stopElectronInProcessCentralBroker().catch(() => undefined)
        activeDb = null
        if (prevForbidPaid === undefined) delete process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS
        else process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = prevForbidPaid
        if (prevDisableBroker === undefined) delete process.env.ATLAS_DISABLE_INPROCESS_BROKER
        else process.env.ATLAS_DISABLE_INPROCESS_BROKER = prevDisableBroker
      }
    },
    180_000,
  )
})
