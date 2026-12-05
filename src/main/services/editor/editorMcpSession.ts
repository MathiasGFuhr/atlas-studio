import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import {
  getActiveElectronCentralBroker,
  type BrokerSessionToolPolicy,
  type BrokerToolExecutionRecord,
} from '../aiStudio/mcp/atlasCentralBroker'
import { defaultResolveAtlasMcpBundlePath } from '../claude/ClaudeService'
import type { EditingDirectorAutonomyMode } from '../../../shared/agents/claude'
import type {
  DirectorSessionMcpTelemetry,
  OpenCreativeEnginePermissions,
} from '../../../shared/creativeEngine/sessionContracts'

export interface ScopedEditorMcpServerSpec {
  command: string
  args: string[]
  env: Record<string, string>
}

export interface ScopedEditorMcpSession {
  attached: boolean
  serverName: string
  mcpConfigPath: string | null
  mcpServers: Record<string, ScopedEditorMcpServerSpec> | null
  exposedTools: string[]
  reason: string | null
  getToolExecutions: () => BrokerToolExecutionRecord[]
  buildTelemetry: () => DirectorSessionMcpTelemetry
  cleanup: () => void
}

/**
 * Cria uma sessão MCP efêmera e isolada apontando para o Broker Central Single-Writer
 * em execução no processo principal do Electron (`atlas-ai-studio-mcp.mjs`).
 *
 * Permite que Claude CLI, Codex CLI e Antigravity CLI descubram e executem ferramentas reais
 * do Atlas Editor / Creative Runtime / Stock / Expansão Flow sobre o banco SQLite autoritativo
 * sem duplicar processo sql.js nem vazar tokens entre sessões.
 */
export function buildEditorMcpSessionToolPolicy(opts: {
  permissions?: Partial<OpenCreativeEnginePermissions>
  autonomyMode?: EditingDirectorAutonomyMode
}): BrokerSessionToolPolicy {
  const denied = new Set<string>()
  const p = opts.permissions ?? {}
  const allowFlow = p.allowFlowExpansion === true || p.allowFlowNewImages === true
  const allowComfy = p.allowComfyExpansion === true
  const forbidPaidEnv = process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1'

  if (!allowFlow || forbidPaidEnv) {
    denied.add('expansion_request_flow_broll')
    denied.add('flow_generate_reference')
    denied.add('flow_generate_scene_frame')
    denied.add('flow_generate_broll')
    denied.add('flow_generate_scene_frames_batch')
    denied.add('flow_generate_references_batch')
  }
  if (!allowComfy || forbidPaidEnv) {
    denied.add('comfy_generate_lipsync')
    denied.add('comfy_generate_lipsync_batch')
    denied.add('comfy_launch_runpod')
  }
  if (p.allowStockDownload === false) {
    denied.add('stock_acquire_and_import')
  }
  if (p.allowStockFootageSearch === false) {
    denied.add('stock_search_media')
    denied.add('stock_acquire_and_import')
  }
  if (p.allowCreativeCodeLab === false && p.allowHyperFramesRender === false) {
    denied.add('execute_code_lab_composition')
    denied.add('render_motion_title')
    denied.add('render_blender_scene')
  }
  if (opts.autonomyMode === 'assisted') {
    // Em modo assistido, a IA propõe o plano mas não muta a timeline/editor diretamente via MCP antes de o usuário aplicar
    denied.add('timeline_apply_patch')
    denied.add('import_asset_to_editor')
    denied.add('expansion_reconcile_and_import')
  }

  return {
    deniedTools: Array.from(denied),
    allowPaidExternal: !forbidPaidEnv && (allowFlow || allowComfy),
    policyReason:
      'Ferramenta não autorizada pelas permissões de liberdade criativa / modo assistido da sessão atual do Editor.',
  }
}

export function createScopedEditorMcpSession(opts: {
  ownerUserId: string
  label?: string
  bundlePathOverride?: string | null
  permissions?: Partial<OpenCreativeEnginePermissions>
  autonomyMode?: EditingDirectorAutonomyMode
  /** Quando true (ex.: Antigravity CLI), gera nome de servidor único para evitar colisão em sessões concorrentes. */
  uniqueServerName?: boolean
}): ScopedEditorMcpSession {
  const serverName = opts.uniqueServerName
    ? `atlas_editor_${crypto.randomBytes(3).toString('hex')}`
    : 'atlas_editor'
  const broker = getActiveElectronCentralBroker()
  const bundlePath = opts.bundlePathOverride ?? defaultResolveAtlasMcpBundlePath()

  if (!broker) {
    return {
      attached: false,
      serverName,
      mcpConfigPath: null,
      mcpServers: null,
      exposedTools: [],
      reason: 'Broker Central MCP in-process inativo nesta instância.',
      getToolExecutions: () => [],
      buildTelemetry: () => ({
        attached: false,
        serverName,
        exposedToolsCount: 0,
        exposedToolsSample: [],
        invokedTools: [],
        reason: 'Broker Central MCP in-process inativo nesta instância.',
      }),
      cleanup: () => {
        /* noop */
      },
    }
  }

  if (!bundlePath || !fs.existsSync(bundlePath)) {
    return {
      attached: false,
      serverName,
      mcpConfigPath: null,
      mcpServers: null,
      exposedTools: [],
      reason: 'Bundle standalone `dist-electron/atlas-ai-studio-mcp.mjs` não encontrado.',
      getToolExecutions: () => [],
      buildTelemetry: () => ({
        attached: false,
        serverName,
        exposedToolsCount: 0,
        exposedToolsSample: [],
        invokedTools: [],
        reason: 'Bundle standalone `dist-electron/atlas-ai-studio-mcp.mjs` não encontrado.',
      }),
      cleanup: () => {
        /* noop */
      },
    }
  }

  const toolPolicy = buildEditorMcpSessionToolPolicy({
    permissions: opts.permissions,
    autonomyMode: opts.autonomyMode,
  })
  const grant = broker.issueSessionToken(
    opts.ownerUserId?.trim() || 'local_default',
    opts.label ?? 'editor-ai-director',
    toolPolicy,
  )
  const exposedTools = broker.getExposedToolNames(toolPolicy)

  let userDataDir: string | null = null
  try {
    userDataDir = getUserDataPath()
  } catch {
    userDataDir = null
  }

  const isElectronBinary = Boolean((process.versions as Record<string, string | undefined>).electron)
  const env: Record<string, string> = {
    ATLAS_BROKER_URL: broker.url,
    ATLAS_BROKER_TOKEN: grant.token,
  }
  if (userDataDir) {
    env.ATLAS_USER_DATA_DIR = userDataDir
  }
  if (isElectronBinary) {
    env.ELECTRON_RUN_AS_NODE = '1'
  }

  const serverSpec: ScopedEditorMcpServerSpec = {
    command: process.execPath,
    args: [path.resolve(bundlePath)],
    env,
  }
  const mcpServers: Record<string, ScopedEditorMcpServerSpec> = {
    [serverName]: serverSpec,
  }

  const tmpDir = path.join(os.tmpdir(), 'atlas-editor-mcp-sessions')
  fs.mkdirSync(tmpDir, { recursive: true })
  const configFileName = `mcp-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.json`
  const mcpConfigPath = path.join(tmpDir, configFileName)
  fs.writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers }, null, 2), 'utf8')

  let cleaned = false
  const getToolExecutions = () => broker.getSessionToolEvents(grant.token)

  return {
    attached: true,
    serverName,
    mcpConfigPath,
    mcpServers,
    exposedTools,
    reason: null,
    getToolExecutions,
    buildTelemetry: () => {
      const invoked = getToolExecutions()
      return {
        attached: true,
        serverName,
        exposedToolsCount: exposedTools.length,
        exposedToolsSample: exposedTools.slice(0, 20),
        invokedTools: invoked.map((ev) => ({
          toolName: ev.toolName,
          status: ev.status,
          durationMs: ev.durationMs,
          timestamp: ev.timestamp,
          summary: ev.summary,
        })),
        reason: null,
      }
    },
    cleanup: () => {
      if (cleaned) return
      cleaned = true
      try {
        broker.revokeSessionToken(grant.token)
      } catch {
        /* ignore */
      }
      try {
        if (fs.existsSync(mcpConfigPath)) {
          fs.unlinkSync(mcpConfigPath)
        }
      } catch {
        /* ignore */
      }
    },
  }
}

