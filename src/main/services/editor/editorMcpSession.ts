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
 * Catálogo positivo (allowlist) de ferramentas reais permitidas em sessões MCP do Editor.
 * Qualquer ferramenta fora desta lista (ex.: `runpod_start`, `flow_generate_image`,
 * `comfy_generate_lipsync`, `prepare_dependency`, aprovações de produção, etc.) é negada por padrão.
 */
const EDITOR_READ_ONLY_ALLOWED_TOOLS = [
  'get_project',
  'list_artists',
  'get_artist_references',
  'get_artist_history',
  'analyze_music_track',
  'list_memory_items',
  'align_lyrics',
  'preview_cut_plan',
  'check_creative_originality',
  'validate_scene_prompts',
  'get_production_context_manifest',
  'get_editorial_reservations',
  'get_storyboard_and_assets',
  'get_full_lyrics_and_captions',
  'get_timeline',
  'timeline_list_snapshots',
  'timeline_validate',
  'audit_timeline_originality',
  'extract_frames',
  'create_contact_sheet',
  'render_timeline_proxy',
  'inspect_render',
  'get_visual_dependency_graph',
  'get_music_intelligence_study',
  'validate_music_segments',
  'creative_discover_capabilities',
  'creative_validate_adapter',
  'discover_tools',
  'get_tool_capabilities',
  'inspect_video',
  'compare_takes',
  'detect_scenes',
  'track_subject',
  'analyze_music_advanced',
  'list_mcp_servers',
  'stock_list_sources',
  'stock_get_provenance_ledger',
  'expansion_get_session_status',
] as const

const EDITOR_EDITORIAL_MUTATION_TOOLS = [
  'timeline_apply_patch',
  'timeline_rollback',
  'update_editorial_reservation_status',
  'import_external_asset',
  'recommend_and_prepare_typography',
  'expansion_plan_cinematic_brolls',
  'expansion_reconcile_and_import',
  'expansion_control_session',
  'get_creative_job_status',
] as const

const EDITOR_CODE_LAB_TOOLS = ['execute_creative_code', 'render_blender_scene'] as const

const EDITOR_ALWAYS_DENIED_INFRA_AND_PAID_TOOLS = [
  'runpod_start',
  'comfy_generate_lipsync',
  'flow_generate_image',
  'flow_generate_broll',
  'prepare_dependency',
  'approve_concept_for_planning',
  'lock_reference',
  'record_pilot_qc_acceptance',
  'save_research_sources',
  'record_feedback_memory',
  'review_memory_item',
  'save_text_artifact',
  'save_storyboard_scenes',
  'prepare_editor_placeholder_timeline',
  'create_audio_cuts',
  'save_creative_concept',
  'save_visual_bible',
  'save_control_artifact',
  'init_visual_dependency_graph',
  'reconcile_external_job',
  'reanalyze_music_segment',
  'segment_video',
  'estimate_depth',
  'upscale_media',
  'interpolate_video',
] as const

export const DEFAULT_EDITOR_MCP_TOKEN_TTL_MS = 2 * 60 * 60 * 1000

/**
 * Cria uma sessão MCP efêmera e isolada apontando para o Broker Central Single-Writer
 * em execução no processo principal do Electron (`atlas-ai-studio-mcp.mjs --stdio`).
 *
 * Adota allowlist positiva estrita (default-deny) + expiração finita de token.
 */
export function buildEditorMcpSessionToolPolicy(opts: {
  permissions?: Partial<OpenCreativeEnginePermissions>
  autonomyMode?: EditingDirectorAutonomyMode
}): BrokerSessionToolPolicy {
  const allowed = new Set<string>(EDITOR_READ_ONLY_ALLOWED_TOOLS)
  const denied = new Set<string>(EDITOR_ALWAYS_DENIED_INFRA_AND_PAID_TOOLS)
  const p = opts.permissions ?? {}
  const isAssisted = opts.autonomyMode === 'assisted'
  const allowFlow = p.allowFlowExpansion === true || p.allowFlowNewImages === true
  const forbidPaidEnv = process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1'

  if (p.allowWebResearch !== false) {
    allowed.add('search_cinematographic_references')
    allowed.add('inspect_public_vimeo_reference')
  } else {
    denied.add('search_cinematographic_references')
    denied.add('inspect_public_vimeo_reference')
  }

  if (p.allowStockFootageSearch !== false) {
    allowed.add('stock_search_media')
    allowed.add('stock_preview')
    allowed.add('stock_contact_sheet')
  } else {
    denied.add('stock_search_media')
    denied.add('stock_preview')
    denied.add('stock_contact_sheet')
  }

  if (!isAssisted && p.allowStockFootageSearch !== false && p.allowStockDownload !== false) {
    allowed.add('stock_acquire_and_import')
  } else {
    denied.add('stock_acquire_and_import')
  }

  if (!isAssisted) {
    for (const tool of EDITOR_EDITORIAL_MUTATION_TOOLS) {
      allowed.add(tool)
    }
  } else {
    for (const tool of EDITOR_EDITORIAL_MUTATION_TOOLS) {
      denied.add(tool)
    }
  }

  if (!isAssisted && !(p.allowCreativeCodeLab === false && p.allowHyperFramesRender === false)) {
    for (const tool of EDITOR_CODE_LAB_TOOLS) {
      allowed.add(tool)
    }
  } else {
    for (const tool of EDITOR_CODE_LAB_TOOLS) {
      denied.add(tool)
    }
  }

  const allowScopedFlowExpansion = !isAssisted && !forbidPaidEnv && allowFlow
  if (allowScopedFlowExpansion) {
    allowed.add('expansion_request_flow_broll')
  } else {
    denied.add('expansion_request_flow_broll')
  }

  return {
    allowedTools: Array.from(allowed),
    deniedTools: Array.from(denied),
    // Apenas `expansion_request_flow_broll` está na allowlist quando `allowScopedFlowExpansion === true`.
    // Ferramentas pagas de produção (`runpod_start`, `flow_generate_image`, `flow_generate_broll`, `comfy_generate_lipsync`) permanecem sempre bloqueadas.
    allowPaidExternal: allowScopedFlowExpansion,
    policyReason:
      'Ferramenta não autorizada pela allowlist / permissões / modo assistido da sessão atual do Editor.',
  }
}

/**
 * Remove arquivos efêmeros `mcp-*.json` antigos de sessões encerradas/órfãs em `%TEMP%/atlas-editor-mcp-sessions`.
 */
export function cleanupStaleEditorMcpConfigFiles(
  tmpDir = path.join(os.tmpdir(), 'atlas-editor-mcp-sessions'),
  maxAgeMs = 12 * 60 * 60 * 1000,
): { removed: string[]; kept: string[] } {
  const removed: string[] = []
  const kept: string[] = []
  if (!fs.existsSync(tmpDir)) return { removed, kept }
  const now = Date.now()
  for (const name of fs.readdirSync(tmpDir)) {
    if (!/^mcp-[a-z0-9]+-[a-f0-9]+\.json$/i.test(name)) continue
    const full = path.join(tmpDir, name)
    try {
      const st = fs.statSync(full)
      if (!st.isFile()) continue
      if (now - st.mtimeMs >= maxAgeMs) {
        fs.unlinkSync(full)
        removed.push(full)
      } else {
        kept.push(full)
      }
    } catch {
      /* ignora erro pontual de limpeza */
    }
  }
  return { removed, kept }
}

export function createScopedEditorMcpSession(opts: {
  ownerUserId: string
  label?: string
  bundlePathOverride?: string | null
  permissions?: Partial<OpenCreativeEnginePermissions>
  autonomyMode?: EditingDirectorAutonomyMode
  /** Quando true (ex.: Antigravity CLI), gera nome de servidor único para evitar colisão em sessões concorrentes. */
  uniqueServerName?: boolean
  editorDirectionContext?: BrokerSessionToolPolicy['editorDirectionContext']
  /** TTL finito do token de sessão no broker (padrão: 2h). */
  ttlMs?: number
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
    { ...toolPolicy, editorDirectionContext: opts.editorDirectionContext },
    { ttlMs: opts.ttlMs ?? DEFAULT_EDITOR_MCP_TOKEN_TTL_MS },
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
    args: [path.resolve(bundlePath), '--stdio'],
    env,
  }
  const mcpServers: Record<string, ScopedEditorMcpServerSpec> = {
    [serverName]: serverSpec,
  }

  const tmpDir = path.join(os.tmpdir(), 'atlas-editor-mcp-sessions')
  fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 })
  const configFileName = `mcp-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.json`
  const mcpConfigPath = path.join(tmpDir, configFileName)
  fs.writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers }, null, 2), { encoding: 'utf8', mode: 0o600 })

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
          ...(ev.query ? { query: ev.query } : {}),
          requestId: ev.requestId,
          outcome: ev.outcome,
          timelineRevision: ev.timelineRevision,
          previewSha256: ev.previewSha256,
          visualEvidence: ev.visualEvidence,
          editorProjectId: ev.editorProjectId,
          previewRange: ev.previewRange,
          previewSampleTimesSec: ev.previewSampleTimesSec,
          previewDurationSec: ev.previewDurationSec,
          previewDecodeOk: ev.previewDecodeOk,
          previewHasAudio: ev.previewHasAudio,
          publicReference: ev.publicReference,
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

