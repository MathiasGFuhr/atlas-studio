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
  getDatabasePath: () => path.join(activeUserDataDir || os.tmpdir(), 'atlas-canary-p01.db'),
  getMainDir: () => path.resolve(process.cwd(), 'dist-electron'),
}))

import { channelRepository } from '../../repositories/channelRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import {
  startElectronInProcessCentralBroker,
  stopElectronInProcessCentralBroker,
} from './mcp/atlasCentralBroker'
import { createScopedEditorMcpSession } from '../editor/editorMcpSession'
import { ClaudeService } from '../claude/ClaudeService'

const RUN_CANARY = process.env.ATLAS_RUN_P01_CLAUDE_CANARY === '1'

describe.skipIf(!RUN_CANARY)('P01 Real External Claude Pro CLI + Atlas MCP Canary (E3)', () => {
  it('invokes real Claude Opus CLI with scoped read-only Atlas MCP tools against isolated DB', async () => {
    const ownerUserId = 'pilot_p01_canary'
    const pilotRoot =
      process.env.ATLAS_P01_CANARY_DIR?.trim() ||
      path.join(os.tmpdir(), `atlas-p01-claude-canary-${Date.now()}`)
    activeUserDataDir = path.join(pilotRoot, 'user-data')
    const auditLogPath = path.join(pilotRoot, 'audit', 'mcp-canary-audit.jsonl')
    const receiptPath =
      process.env.ATLAS_P01_CANARY_RECEIPT_PATH?.trim() ||
      path.join(pilotRoot, 'p01-claude-mcp-canary.json')

    fs.rmSync(activeUserDataDir, { recursive: true, force: true })
    fs.mkdirSync(activeUserDataDir, { recursive: true })
    fs.mkdirSync(path.dirname(auditLogPath), { recursive: true })
    fs.mkdirSync(path.dirname(receiptPath), { recursive: true })

    const prevForbidPaid = process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS
    const prevDisableBroker = process.env.ATLAS_DISABLE_INPROCESS_BROKER
    process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = '1'
    delete process.env.ATLAS_DISABLE_INPROCESS_BROKER

    const canaryHex = crypto.randomBytes(4).toString('hex').toUpperCase()
    const uniqueCanaryArtistName = `ATLAS_CANARY_ARTIST_P01_${canaryHex}`

    let mcpSession: ReturnType<typeof createScopedEditorMcpSession> | null = null
    try {
      await stopElectronInProcessCentralBroker().catch(() => undefined)
      activeDb = await createIsolatedTestDb()

      // Seed synthetic artist ONLY in the isolated DB (absent from the prompt!)
      const ch = channelRepository.create({
        name: uniqueCanaryArtistName,
        description: 'Synthetic read-only canary artist for Atlas P01 MCP verification',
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
        label: 'p01-claude-mcp-canary',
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
      expect(mcpSession.mcpConfigPath).toBeTruthy()
      expect(mcpSession.exposedTools).toContain('list_artists')
      expect(mcpSession.exposedTools).toContain('discover_tools')
      expect(mcpSession.exposedTools).not.toContain('runpod_start')
      expect(mcpSession.exposedTools).not.toContain('flow_generate_image')
      expect(mcpSession.exposedTools).not.toContain('comfy_generate_lipsync')

      const mcpToken = mcpSession.mcpServers?.[mcpSession.serverName]?.env?.ATLAS_BROKER_TOKEN || ''
      expect(mcpToken.length).toBeGreaterThan(16)

      const claude = new ClaudeService()
      const health = await claude.healthCheck({ probeApiModels: false })
      expect(health.connected).toBe(true)
      expect(health.activeModality).toBe('claude_cli')

      // Prompt deliberately omits the canary name so ONLY calling list_artists can reveal it!
      const prompt = [
        'This is an automated Atlas Studio P01 MCP verification canary.',
        'You MUST call the Atlas MCP tools `list_artists` and `discover_tools` from the attached `atlas_editor` MCP server.',
        'Do NOT guess or invent values.',
        'After calling both tools, reply in 2 concise sentences containing:',
        '1) The exact stageName/name string of the synthetic canary artist returned by `list_artists`;',
        '2) The number of discovered tools/categories reported by `discover_tools`.',
      ].join('\n')

      const startedAt = Date.now()
      const res = await claude.runAuthorizedPrompt({
        prompt,
        model: 'opus',
        effort: 'low',
        timeoutMs: 120_000,
        explicitUserAuthorization: true,
        mcpConfigPath: mcpSession.mcpConfigPath,
        strictMcpConfig: true,
        allowedTools: [`mcp__${mcpSession.serverName}__*`],
        disallowedTools: ['Bash', 'Edit', 'Write', 'NotebookEdit', 'Read', 'WebFetch', 'WebSearch'],
      })
      const wallMs = Date.now() - startedAt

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

      const criteria = {
        c1_claudeCliInvoked: res.modality === 'claude_cli',
        c2_modelMatchesOpusSelection:
          res.requestedModel === 'opus' && /opus/i.test(res.canonicalModel ?? ''),
        c3_mcpServerStartedStdio:
          mcpSession.attached &&
          Boolean(mcpSession.mcpServers?.[mcpSession.serverName]?.args.includes('--stdio')),
        c4_claudeDiscoveredAuthorizedTools:
          mcpSession.exposedTools.includes('list_artists') &&
          mcpSession.exposedTools.includes('discover_tools') &&
          !mcpSession.exposedTools.includes('runpod_start') &&
          !mcpSession.exposedTools.includes('flow_generate_image'),
        c5_claudeInvokedScopedReadOnlyTool: listArtistsOk,
        c6_brokerReceivedAndExecutedCall: telemetry.invokedTools.length >= 1,
        c7_toolExecutedAgainstIsolatedDb: listArtistsOk && res.text.includes(uniqueCanaryArtistName),
        c8_resultReturnedToClaude: listArtistsOk && res.text.length > 0,
        c9_resultInfluencedFinalResponse: res.text.includes(uniqueCanaryArtistName),
        c10_auditLoggedZeroSecrets:
          auditLines.length >= 1 &&
          auditLines.some((ev) => ev.toolName === 'list_artists' && ev.actorUserId === ownerUserId) &&
          !auditContent.includes(mcpToken) &&
          !res.text.includes(mcpToken),
      }

      const mcpConfigBeforeCleanup = mcpSession.mcpConfigPath!
      mcpSession.cleanup()
      const mcpConfigDeletedAfterCleanup = !fs.existsSync(mcpConfigBeforeCleanup)

      const receipt = {
        executedAt: new Date().toISOString(),
        evidenceLevel: 'E3',
        wallMs,
        claudeCliVersion: health.cliVersion,
        modality: res.modality,
        requestedModel: res.requestedModel,
        canonicalModel: res.canonicalModel,
        durationMs: res.durationMs ?? null,
        numTurns: res.numTurns ?? null,
        costNote: res.costNote,
        paidApiUsed: false,
        flowCreditsSpent: 0,
        runpodUsdSpent: 0,
        brokerTransport: broker.url.startsWith('ipc:') ? 'named-pipe-ipc' : 'other',
        exposedToolsCount: mcpSession.exposedTools.length,
        paidToolsExposed: mcpSession.exposedTools.filter((t) =>
          ['runpod_start', 'flow_generate_image', 'flow_generate_broll', 'comfy_generate_lipsync'].includes(t),
        ),
        invokedTools: telemetry.invokedTools,
        discoverToolsOk,
        syntheticCanaryArtistSeeded: uniqueCanaryArtistName,
        claudeFinalResponsePreview: res.text.slice(0, 600),
        auditEventsCount: auditLines.length,
        auditEventTools: auditLines.map((ev) => ({
          toolName: ev.toolName,
          status: ev.status,
          transport: ev.transport,
          actorUserId: ev.actorUserId,
          timestamp: ev.timestamp,
        })),
        mcpConfigDeletedAfterCleanup,
        criteria,
        allCriteriaPassed:
          Object.values(criteria).every(Boolean) && mcpConfigDeletedAfterCleanup,
      }

      fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2), 'utf8')

      expect(criteria.c1_claudeCliInvoked).toBe(true)
      expect(criteria.c2_modelMatchesOpusSelection).toBe(true)
      expect(criteria.c3_mcpServerStartedStdio).toBe(true)
      expect(criteria.c4_claudeDiscoveredAuthorizedTools).toBe(true)
      expect(criteria.c5_claudeInvokedScopedReadOnlyTool).toBe(true)
      expect(criteria.c6_brokerReceivedAndExecutedCall).toBe(true)
      expect(criteria.c7_toolExecutedAgainstIsolatedDb).toBe(true)
      expect(criteria.c8_resultReturnedToClaude).toBe(true)
      expect(criteria.c9_resultInfluencedFinalResponse).toBe(true)
      expect(criteria.c10_auditLoggedZeroSecrets).toBe(true)
      expect(mcpConfigDeletedAfterCleanup).toBe(true)
      expect(invokedNames).toContain('list_artists')
    } finally {
      try {
        mcpSession?.cleanup()
      } catch {
        /* ignore */
      }
      await stopElectronInProcessCentralBroker().catch(() => undefined)
      activeDb = null
      if (prevForbidPaid === undefined) delete process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS
      else process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = prevForbidPaid
      if (prevDisableBroker === undefined) delete process.env.ATLAS_DISABLE_INPROCESS_BROKER
      else process.env.ATLAS_DISABLE_INPROCESS_BROKER = prevDisableBroker
    }
  }, 150_000)
})
