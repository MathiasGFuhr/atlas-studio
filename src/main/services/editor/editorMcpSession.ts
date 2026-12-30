import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import {
  getActiveElectronCentralBroker,
  type BrokerSessionToolPolicy,
  type BrokerToolExecutionRecord,
} from '../aiStudio/mcp/atlasCentralBroker'
import type { JsonRpcRequest, JsonRpcResponse } from '../aiStudio/mcp/atlasMcpStdioServer'
import { defaultResolveAtlasMcpBundlePath } from '../claude/ClaudeService'
import type { EditingDirectorAutonomyMode } from '../../../shared/agents/claude'
import { ATLAS_MCP_TOOL_DESCRIPTORS } from '../../../shared/aiStudio/contracts'
import type {
  DirectorSessionMcpTelemetry,
  OpenCreativeEnginePermissions,
} from '../../../shared/creativeEngine/sessionContracts'
import { decideEditorToolCost, filterBackendPaidOrUnknownTools } from './editorCostPolicy'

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
  /** Chamada JSON-RPC direta ao Broker Central (usada por modelos gratuitos no processo principal). */
  callBrokerRpc?: (request: JsonRpcRequest, signal?: AbortSignal) => Promise<JsonRpcResponse>
  getToolExecutions: () => BrokerToolExecutionRecord[]
  buildTelemetry: () => DirectorSessionMcpTelemetry
  cleanup: () => void
}

function sendBrokerJsonRpc(
  brokerUrl: string,
  token: string,
  rpcRequest: JsonRpcRequest,
  signal?: AbortSignal,
): Promise<JsonRpcResponse> {
  return new Promise<JsonRpcResponse>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Execução cancelada pelo usuário.'))
      return
    }
    const payload = Buffer.from(JSON.stringify(rpcRequest), 'utf8')
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': String(payload.length),
      Authorization: `Bearer ${token}`,
    }
    const options: http.RequestOptions = brokerUrl.startsWith('ipc:')
      ? { socketPath: brokerUrl.slice(4), path: '/atlas-mcp-rpc', method: 'POST', headers }
      : (() => {
          const parsed = new URL(brokerUrl)
          return {
            hostname: parsed.hostname,
            port: parsed.port ? Number(parsed.port) : 80,
            path: '/atlas-mcp-rpc',
            method: 'POST',
            headers,
          }
        })()

    const req = http.request(options, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        try {
          const parsed = JSON.parse(raw) as JsonRpcResponse
          resolve(parsed)
        } catch {
          reject(new Error(`Resposta inválida do Broker MCP (HTTP ${res.statusCode ?? 0}).`))
        }
      })
    })
    const onAbort = () => {
      req.destroy(new Error('Execução cancelada pelo usuário.'))
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
    req.on('error', (err) => {
      if (signal) signal.removeEventListener('abort', onAbort)
      reject(err)
    })
    req.on('close', () => {
      if (signal) signal.removeEventListener('abort', onAbort)
    })
    req.write(payload)
    req.end()
  })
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
  'atlas_flow_context', 'atlas_flow_status', 'atlas_flow_preview',
  'list_remotion_compositions', 'get_remotion_composition',
] as const

const EDITOR_EDITORIAL_MUTATION_TOOLS = [
  'timeline_apply_patch',
  'timeline_rollback',
  'update_editorial_reservation_status',
  'import_external_asset',
  'recommend_and_prepare_typography',
  'create_video_watermark',
  'expansion_reconcile_and_import',
  'get_creative_job_status',
] as const

const EDITOR_CODE_LAB_TOOLS = ['execute_creative_code', 'render_remotion_video', 'render_blender_scene'] as const

/** Processamento local e gratuito de mídia (sandbox do Creative Runtime), com o que já está instalado. */
const EDITOR_LOCAL_MEDIA_TOOLS = ['segment_video', 'estimate_depth', 'upscale_media', 'interpolate_video'] as const

/** Gasto externo, instalação de programas e registros de produção que não são edição de vídeo. */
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
] as const

export const DEFAULT_EDITOR_MCP_TOKEN_TTL_MS = 3 * 60 * 60 * 1000

/**
 * Cria uma sessão MCP efêmera e isolada apontando para o Broker Central Single-Writer
 * em execução no processo principal do Electron (`atlas-ai-studio-mcp.mjs --stdio`).
 *
 * Adota allowlist positiva estrita (default-deny) + expiração finita de token.
 */
export function buildEditorMcpSessionToolPolicy(opts: {
  permissions?: Partial<OpenCreativeEnginePermissions>
  autonomyMode?: EditingDirectorAutonomyMode
  /** O chat editorial segue o pedido do usuário; assistência só controla a geração no Flow. */
  interactiveChat?: boolean
  /**
   * Sessão explicitamente somente leitura (planejamento interno ou fluxo legado).
   * Nunca deriva da intenção heurística no chat agêntico.
   */
  consultationTurn?: boolean
  /**
   * "Revisar plano antes" com pedido de execução: libera SÓ salvar o plano de B-rolls
   * (`planOnly` forçado no backend: não gera vídeo nem altera a timeline).
   */
  allowBrollPlanning?: boolean
  /** Ferramentas negadas só nesta sessão (apenas endurece; nunca libera nada). */
  extraDeniedTools?: readonly string[]
  stageToolScope?: { kind: 'planning' | 'segment' | 'refinement' | 'final_review'; visualFlow: boolean }
}): BrokerSessionToolPolicy {
  const allowed = new Set<string>(EDITOR_READ_ONLY_ALLOWED_TOOLS)
  const denied = new Set<string>([
    ...EDITOR_ALWAYS_DENIED_INFRA_AND_PAID_TOOLS,
    'expansion_plan_cinematic_brolls', 'expansion_control_session',
    ...(opts.extraDeniedTools ?? []),
  ])
  const p = opts.permissions ?? {}
  const isAssisted = opts.autonomyMode === 'assisted'
  const allowEditorialMutations = !opts.consultationTurn && (!isAssisted || opts.interactiveChat === true)
  const allowFlow = p.allowFlowExpansion === true || p.allowFlowNewImages === true
  const forbidPaidEnv = process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1'
  const atlasFlowMutationTools = ['atlas_flow_link', 'atlas_flow_ref', 'atlas_flow_plan', 'atlas_flow_create', 'atlas_flow_review', 'atlas_flow_import', 'atlas_flow_download']
  for (const name of atlasFlowMutationTools) {
    const planningMutation = opts.allowBrollPlanning && ['atlas_flow_link','atlas_flow_plan'].includes(name)
    const localReferenceTool = name === 'atlas_flow_ref'
    if (allowFlow && (planningMutation || (allowEditorialMutations && (localReferenceTool || (!forbidPaidEnv && (!isAssisted || !['atlas_flow_create', 'atlas_flow_review', 'atlas_flow_plan'].includes(name))))))) allowed.add(name)
    else denied.add(name)
  }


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

  if (allowEditorialMutations && p.allowStockFootageSearch !== false && p.allowStockDownload !== false) {
    allowed.add('stock_acquire_and_import')
  } else {
    denied.add('stock_acquire_and_import')
  }

  for (const tool of [...EDITOR_EDITORIAL_MUTATION_TOOLS, ...EDITOR_LOCAL_MEDIA_TOOLS]) {
    if (allowEditorialMutations) allowed.add(tool)
    else denied.add(tool)
  }

  if (allowEditorialMutations && !(p.allowCreativeCodeLab === false && p.allowHyperFramesRender === false)) {
    for (const tool of EDITOR_CODE_LAB_TOOLS) {
      allowed.add(tool)
    }
  } else {
    for (const tool of EDITOR_CODE_LAB_TOOLS) {
      denied.add(tool)
    }
  }

  // Microetapa 01.4 — decisão financeira do CostPolicyGate ANTES da exposição da ferramenta.
  // `expansion_request_flow_broll` está no registro canônico `KNOWN_OPERATION_COST` (01.2,
  // contrato backend `paidExternal: true`) e é classificada `paid`: bloqueio permanente em
  // qualquer modo de autonomia. A decisão entra na denylist da sessão de forma explícita
  // (endurecimento adicional); a denylist estática e as defesas vigentes permanecem intactas.
  // O gate NUNCA amplia privilégio: só pode endurecer.
  const expansionCostDecision = decideEditorToolCost('expansion_request_flow_broll', ATLAS_MCP_TOOL_DESCRIPTORS)
  if (expansionCostDecision.blockedByCost) {
    denied.add('expansion_request_flow_broll')
  }
  const allowScopedFlowExpansion =
    !isAssisted && !opts.consultationTurn && !forbidPaidEnv && allowFlow && !expansionCostDecision.blockedByCost

  // Camada de endurecimento 01.4: qualquer ferramenta de contrato do app classificada `paid`
  // pelo gate é removida da allowlist da sessão em todos os modos de autonomia.
  //
  // DECISÃO DE ESCOPO registrada no checkpoint físico: o bloqueio fail-closed de `unknown`
  // (ZC-01) NÃO é aplicado a ferramentas editoriais legítimas nesta microetapa, porque a
  // classificação canônica as trata como `unknown` (sem contrato financeiro) e removê-las
  // quebraria o modo de autonomia — violando o requisito de preservar permissões existentes.
  // A camada permanece disponível (`filterBackendPaidOrUnknownTools` inclui `unknown`) e será
  // ligada quando as mutações editoriais receberem classificação financeira de backend própria.
  const backendBlocked = new Set(
    filterBackendPaidOrUnknownTools(Array.from(allowed), ATLAS_MCP_TOOL_DESCRIPTORS).filter((tool) => {
      const desc = ATLAS_MCP_TOOL_DESCRIPTORS.find((d) => d.name === tool)
      return desc?.paidExternal === true
    }),
  )
  const scope = opts.stageToolScope
  const planningTools = new Set([
    'get_project', 'get_production_context_manifest', 'get_timeline', 'get_full_lyrics_and_captions',
    'get_music_intelligence_study', 'analyze_music_track', 'analyze_music_advanced',
    'get_storyboard_and_assets', 'get_editorial_reservations', 'get_visual_dependency_graph',
    'timeline_validate', 'preview_cut_plan', 'create_contact_sheet', 'extract_frames',
    'atlas_flow_context', 'atlas_flow_status', 'atlas_flow_preview',
    'list_remotion_compositions', 'get_remotion_composition',
    // A direção é decidida aqui: precisa conhecer o arsenal, pesquisar e saber o que outros vídeos já usaram.
    'audit_timeline_originality', 'creative_discover_capabilities', 'discover_tools', 'get_tool_capabilities',
    'search_cinematographic_references', 'inspect_public_vimeo_reference', 'stock_search_media', 'stock_contact_sheet',
  ])
  const reviewTools = new Set([
    'get_project', 'get_timeline', 'get_full_lyrics_and_captions', 'get_music_intelligence_study',
    'timeline_validate', 'timeline_list_snapshots', 'timeline_apply_patch', 'timeline_rollback',
    'render_timeline_proxy', 'inspect_render', 'extract_frames', 'create_contact_sheet',
    'inspect_video', 'detect_scenes', 'audit_timeline_originality', 'get_storyboard_and_assets',
    'update_editorial_reservation_status', 'get_editorial_reservations',
    'list_remotion_compositions', 'get_remotion_composition',
    // Um defeito em título ou abertura precisa ser corrigido na origem, não só relatado.
    ...EDITOR_CODE_LAB_TOOLS, 'import_external_asset', 'recommend_and_prepare_typography', 'create_video_watermark',
  ])
  const unrelatedSegmentTools = new Set([
    'list_artists', 'get_artist_history', 'list_memory_items', 'validate_scene_prompts',
    'creative_validate_adapter', 'list_mcp_servers', 'expansion_get_session_status',
    'expansion_reconcile_and_import', 'expansion_plan_cinematic_brolls',
  ])
  const finalAllowed: string[] = []
  for (const tool of allowed) {
    if (denied.has(tool)) continue
    if (backendBlocked.has(tool)) continue
    if (scope?.kind === 'planning' && !planningTools.has(tool)) continue
    if (scope?.kind === 'final_review' && !reviewTools.has(tool)) continue
    if ((scope?.kind === 'segment' || scope?.kind === 'refinement') && !scope.visualFlow && unrelatedSegmentTools.has(tool)) continue
    finalAllowed.push(tool)
  }

  return {
    allowedTools: finalAllowed,
    deniedTools: Array.from(denied),
    // `allowPaidExternal=false` mantém o broker barrando qualquer ferramenta com
    // `paidExternal: true` no contrato da extensão ativa; com a expansão classificada `paid`
    // pelo gate, a flag é sempre false nas sessões do editor.
    allowPaidExternal: allowScopedFlowExpansion,
    policyReason:
      'Ferramenta não autorizada pela allowlist / permissões / modo assistido / decisão financeira do CostPolicyGate da sessão atual do Editor.',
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
  /** O chat editorial segue o pedido do usuário; assistência só controla a geração no Flow. */
  interactiveChat?: boolean
  /** Sessão explicitamente somente leitura: nega mutações editoriais/Code Lab. */
  consultationTurn?: boolean
  /** "Revisar plano antes": libera só salvar o plano de B-rolls (ver `buildEditorMcpSessionToolPolicy`). */
  allowBrollPlanning?: boolean
  /** Ferramentas negadas só nesta sessão. */
  extraDeniedTools?: readonly string[]
  stageToolScope?: { kind: 'planning' | 'segment' | 'refinement' | 'final_review'; visualFlow: boolean }
  /**
   * Quando true (ex.: Antigravity CLI), gera nome de servidor único para evitar colisão em sessões concorrentes.
   * Curto de propósito: ver `AGY_MCP_PLUGIN_NAME`.
   */
  uniqueServerName?: boolean
  editorDirectionContext?: BrokerSessionToolPolicy['editorDirectionContext']
  neuralAuditTurnId?: string
  /** TTL finito do token de sessão no broker (padrão: 3h). */
  ttlMs?: number
  /** Limite de chamadas MCP por sessão/turno (proteção contra loop infinito). */
  maxToolCalls?: number
  /** Limite de chamadas idênticas consecutivas (proteção contra loop repetitivo). */
  maxConsecutiveIdenticalCalls?: number
  /** Quando false (ex.: modelos gratuitos no main process), dispensa o bundle CLI `--stdio`. */
  requireStdioBundle?: boolean
}): ScopedEditorMcpSession {
  const serverName = opts.uniqueServerName
    ? `ed_${crypto.randomBytes(3).toString('hex')}`
    : 'atlas_editor'
  const broker = getActiveElectronCentralBroker()
  const requireStdioBundle = opts.requireStdioBundle !== false
  const bundlePath = requireStdioBundle ? (opts.bundlePathOverride ?? defaultResolveAtlasMcpBundlePath()) : null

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

  if (requireStdioBundle && (!bundlePath || !fs.existsSync(bundlePath))) {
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
    consultationTurn: opts.consultationTurn,
    interactiveChat: opts.interactiveChat,
    allowBrollPlanning: opts.allowBrollPlanning,
    extraDeniedTools: opts.extraDeniedTools,
    stageToolScope: opts.stageToolScope,
  })
  const grant = broker.issueSessionToken(
    opts.ownerUserId?.trim() || 'local_default',
    opts.label ?? 'editor-ai-director',
    {
      ...toolPolicy,
      ...(typeof opts.maxToolCalls === 'number' ? { maxToolCalls: opts.maxToolCalls } : {}),
      ...(typeof opts.maxConsecutiveIdenticalCalls === 'number'
        ? { maxConsecutiveIdenticalCalls: opts.maxConsecutiveIdenticalCalls }
        : {}),
      editorDirectionContext: opts.editorDirectionContext,
      ...(opts.neuralAuditTurnId ? { neuralAuditTurnId:opts.neuralAuditTurnId } : {}),
    },
    { ttlMs: opts.ttlMs ?? DEFAULT_EDITOR_MCP_TOKEN_TTL_MS },
  )
  const exposedTools = broker.getExposedToolNames(toolPolicy)

  let mcpConfigPath: string | null = null
  let mcpServers: Record<string, ScopedEditorMcpServerSpec> | null = null
  if (requireStdioBundle && bundlePath) {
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
    mcpServers = { [serverName]: serverSpec }

    const tmpDir = path.join(os.tmpdir(), 'atlas-editor-mcp-sessions')
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 })
    const configFileName = `mcp-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.json`
    mcpConfigPath = path.join(tmpDir, configFileName)
    fs.writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers }, null, 2), { encoding: 'utf8', mode: 0o600 })
  }

  let cleaned = false
  const getToolExecutions = () => broker.getSessionToolEvents(grant.token)
  const callBrokerRpc = (request: JsonRpcRequest, signal?: AbortSignal) =>
    sendBrokerJsonRpc(broker.url, grant.token, request, signal)

  return {
    attached: true,
    serverName,
    mcpConfigPath,
    mcpServers,
    exposedTools,
    reason: null,
    callBrokerRpc,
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
        if (mcpConfigPath && fs.existsSync(mcpConfigPath)) {
          fs.unlinkSync(mcpConfigPath)
        }
      } catch {
        /* ignore */
      }
    },
  }
}

