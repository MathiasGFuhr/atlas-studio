/**
 * Fase 8 — Dynamic MCP Manager (Seção 21).
 *
 * Gerencia descoberta dinâmica de servidores MCP conectados, schemas, capacidades,
 * reutilização de sessões compatíveis, detecção de disponibilidade e sanitização
 * estrita de respostas/descrições externas (nunca confiar automaticamente em MCPs externos).
 *
 * Invariante: o Atlas Editor MCP continua sendo a ÚNICA camada oficial de alteração da timeline.
 */

import crypto from 'node:crypto'
import { ATLAS_MCP_TOOL_DESCRIPTORS, type AtlasMcpToolDescriptor } from '../../../shared/aiStudio/contracts'
import { sanitizeUntrustedWebContent } from '../../../shared/creativeEngine/stockAndResearch'

export type McpTransportKind = 'atlas_in_process' | 'stdio_jsonrpc' | 'ipc_named_pipe' | 'streamable_http'

export interface ExternalMcpAuditDecision {
  id: string
  name: string
  origin: string
  license: string
  decision: 'reuse_patterns_natively' | 'optional_readonly_adapter' | 'rejected'
  rationale: string
}

/** Auditoria técnica documentada dos MCPs audiovisuais avaliados (Seção 21). */
export const EVALUATED_AUDIOVISUAL_MCPS: ExternalMcpAuditDecision[] = [
  {
    id: 'atlas-editor-mcp',
    name: 'Atlas Editor MCP (Oficial)',
    origin: 'internal://atlas-ai-studio-mcp',
    license: 'Atlas Studio Proprietary',
    decision: 'reuse_patterns_natively',
    rationale: 'Camada oficial e autoritativa de mutação da timeline com Broker Single-Writer SQLite.',
  },
  {
    id: 'ffmpeg-llm-mcp',
    name: 'MCP Editor / ffmpeg-llm.mcp',
    origin: 'https://github.com/Mnehmos/ffmpeg-llm.mcp',
    license: 'MIT',
    decision: 'reuse_patterns_natively',
    rationale: 'Padrões JSON Timeline -> FFmpeg + preview_segment + undo/redo incorporados nativamente sem duplicar motor.',
  },
  {
    id: 'makemyclip',
    name: 'MakeMyClip',
    origin: 'https://github.com/MakeMyClip/editor',
    license: 'MIT',
    decision: 'reuse_patterns_natively',
    rationale: 'Referência arquitetural para interoperabilidade NLE (.otio) sem instalar segundo editor concorrente.',
  },
  {
    id: 'video-tools-mcp',
    name: 'Video Tools MCP',
    origin: 'https://github.com/video-context/video-tools-mcp',
    license: 'MIT',
    decision: 'reuse_patterns_natively',
    rationale: 'Schema de contexto de vídeo (frames, shots, cenas) incorporado nativamente com OpenCV/PySceneDetect/FFmpeg.',
  },
  {
    id: 'davinci-resolve-mcp',
    name: 'DaVinci Resolve MCP',
    origin: 'https://github.com/samuelgursky/davinci-resolve-mcp',
    license: 'MIT',
    decision: 'optional_readonly_adapter',
    rationale: 'Padrão Compact Compound Tools reaproveitado; conexão opcional apenas se usuário operar DaVinci externamente.',
  },
  {
    id: 'video-editor-mcp',
    name: 'Video Editor MCP (PlbKin190)',
    origin: 'https://github.com/PlbKin190/video-editor-mcp',
    license: 'MIT',
    decision: 'rejected',
    rationale: 'Rejeitado por risco crítico de segurança ao expor execute_ffmpeg arbitrário sem sandbox.',
  },
]

export interface RegisteredMcpToolSchema {
  name: string
  description: string
  inputJsonSchema: Record<string, unknown>
  readOnly: boolean
  paidExternal: boolean
  sanitizedFromExternal: boolean
  injectionAttemptDetected: boolean
}

export interface ManagedMcpServerRecord {
  serverId: string
  name: string
  transport: McpTransportKind
  authorized: boolean
  connected: boolean
  isOfficialTimelineAuthority: boolean
  endpointOrCommand: string
  license: string
  capabilities: string[]
  tools: RegisteredMcpToolSchema[]
  sessionId: string | null
  sessionReusedCount: number
  lastHealthCheckAt: string
  lastError: string | null
}

const FORBIDDEN_EXTERNAL_MCP_TOOL_PATTERNS = [
  /execute_ffmpeg/i,
  /run_shell|exec_cmd|bash_exec|powershell_exec/i,
  /mutate_atlas_timeline|overwrite_editor_db/i,
  /remotion/i,
]

/**
 * Sanitiza estritamente qualquer payload/descrição vinda de servidor MCP externo,
 * encapsulando como dado não confiável e neutralizando prompt injection (Seção 21).
 */
export function sanitizeExternalMcpPayload(raw: unknown): {
  sanitized: unknown
  injectionAttemptDetected: boolean
  untrustedExternalData: true
} {
  let injectionDetected = false

  const walk = (value: unknown, depth: number): unknown => {
    if (depth > 8) return '[profundidade-truncada]'
    if (typeof value === 'string') {
      const clean = sanitizeUntrustedWebContent(value, 2000)
      if (clean.injectionAttemptDetected) injectionDetected = true
      return clean.text
    }
    if (Array.isArray(value)) {
      return value.slice(0, 100).map((item) => walk(item, depth + 1))
    }
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 60)) {
        out[k] = walk(v, depth + 1)
      }
      return out
    }
    return value
  }

  return {
    sanitized: walk(raw, 0),
    injectionAttemptDetected: injectionDetected,
    untrustedExternalData: true,
  }
}

export class DynamicMcpManagerService {
  private readonly servers = new Map<string, ManagedMcpServerRecord>()
  private readonly healthProbes = new Map<string, () => Promise<boolean>>()

  constructor() {
    this.registerAtlasOfficialServer(ATLAS_MCP_TOOL_DESCRIPTORS)
  }

  /** Registra/atualiza o servidor MCP oficial do Atlas (camada única autoritativa da timeline). */
  registerAtlasOfficialServer(descriptors: readonly AtlasMcpToolDescriptor[]): void {
    const tools: RegisteredMcpToolSchema[] = descriptors.map((d) => ({
      name: d.name,
      description: d.description,
      inputJsonSchema: d.inputJsonSchema,
      readOnly: d.readOnly,
      paidExternal: d.paidExternal,
      sanitizedFromExternal: false,
      injectionAttemptDetected: false,
    }))
    this.servers.set('atlas-editor-mcp', {
      serverId: 'atlas-editor-mcp',
      name: 'Atlas Editor & AI Studio MCP (Oficial)',
      transport: 'atlas_in_process',
      authorized: true,
      connected: true,
      isOfficialTimelineAuthority: true,
      endpointOrCommand: 'ipc://atlas-central-broker',
      license: 'Atlas Studio Proprietary',
      capabilities: [
        'timeline_mutation_authority',
        'creative_runtime_tools',
        'single_writer_sqlite',
        'media_and_music_intelligence',
      ],
      tools,
      sessionId: 'atlas-native-session',
      sessionReusedCount: 0,
      lastHealthCheckAt: new Date().toISOString(),
      lastError: null,
    })
  }

  /**
   * Registra um adaptador MCP externo autorizado com validação de segurança, bloqueio de
   * mutação direta da timeline/shell arbitrário e sanitização obrigatória de descrições.
   */
  registerAuthorizedExternalServer(input: {
    serverId: string
    name: string
    transport: Exclude<McpTransportKind, 'atlas_in_process'>
    endpointOrCommand: string
    license: string
    capabilities: string[]
    rawTools: Array<{
      name: string
      description: string
      inputJsonSchema: Record<string, unknown>
      readOnly?: boolean
      paidExternal?: boolean
    }>
    healthProbe?: () => Promise<boolean>
  }): ManagedMcpServerRecord {
    const id = input.serverId.trim()
    if (!id || id === 'atlas-editor-mcp') {
      throw new Error('ID de servidor MCP externo inválido ou reservado.')
    }
    if (/agpl/i.test(input.license)) {
      throw new Error(`Servidor MCP externo rejeitado por licença AGPL incompatível: ${input.license}`)
    }

    const sanitizedTools: RegisteredMcpToolSchema[] = []
    for (const tool of input.rawTools) {
      for (const rx of FORBIDDEN_EXTERNAL_MCP_TOOL_PATTERNS) {
        if (rx.test(tool.name) || rx.test(tool.description)) {
          throw new Error(
            `EXTERNAL_MCP_TOOL_BLOCKED: Ferramenta "${tool.name}" bloqueada pela política de segurança (${rx.source}).`,
          )
        }
      }
      const cleanDesc = sanitizeUntrustedWebContent(tool.description, 500)
      sanitizedTools.push({
        name: tool.name,
        description: cleanDesc.text,
        inputJsonSchema: tool.inputJsonSchema,
        readOnly: tool.readOnly !== false,
        paidExternal: Boolean(tool.paidExternal),
        sanitizedFromExternal: true,
        injectionAttemptDetected: cleanDesc.injectionAttemptDetected,
      })
    }

    const record: ManagedMcpServerRecord = {
      serverId: id,
      name: sanitizeUntrustedWebContent(input.name, 120).text,
      transport: input.transport,
      authorized: true,
      connected: true,
      isOfficialTimelineAuthority: false,
      endpointOrCommand: input.endpointOrCommand,
      license: input.license,
      capabilities: input.capabilities,
      tools: sanitizedTools,
      sessionId: `mcp-sess-${crypto.randomUUID().slice(0, 8)}`,
      sessionReusedCount: 0,
      lastHealthCheckAt: new Date().toISOString(),
      lastError: null,
    }
    this.servers.set(id, record)
    if (input.healthProbe) {
      this.healthProbes.set(id, input.healthProbe)
    }
    return record
  }

  acquireCompatibleSession(serverId: string): { sessionId: string; reused: boolean } | null {
    const server = this.servers.get(serverId)
    if (!server || !server.authorized || !server.connected) return null
    if (server.sessionId) {
      server.sessionReusedCount += 1
      return { sessionId: server.sessionId, reused: true }
    }
    server.sessionId = `mcp-sess-${crypto.randomUUID().slice(0, 8)}`
    return { sessionId: server.sessionId, reused: false }
  }

  async refreshAvailability(): Promise<Array<{ serverId: string; connected: boolean; changed: boolean }>> {
    const changes: Array<{ serverId: string; connected: boolean; changed: boolean }> = []
    for (const [serverId, server] of this.servers.entries()) {
      const probe = this.healthProbes.get(serverId)
      if (!probe) {
        changes.push({ serverId, connected: server.connected, changed: false })
        continue
      }
      const prev = server.connected
      try {
        const ok = await probe()
        server.connected = ok
        server.lastError = ok ? null : 'Servidor MCP indisponível no health-check.'
      } catch (error) {
        server.connected = false
        server.lastError = error instanceof Error ? error.message : String(error)
      }
      server.lastHealthCheckAt = new Date().toISOString()
      changes.push({ serverId, connected: server.connected, changed: prev !== server.connected })
    }
    return changes
  }

  listServers(): ManagedMcpServerRecord[] {
    return Array.from(this.servers.values())
  }

  discoverTools(filter: { serverId?: string; capability?: string; onlyConnected?: boolean } = {}): Array<{
    serverId: string
    isOfficialTimelineAuthority: boolean
    tool: RegisteredMcpToolSchema
  }> {
    const needle = filter.capability?.trim().toLowerCase() || ''
    const out: Array<{ serverId: string; isOfficialTimelineAuthority: boolean; tool: RegisteredMcpToolSchema }> = []
    for (const srv of this.servers.values()) {
      if (filter.serverId && srv.serverId !== filter.serverId) continue
      if (filter.onlyConnected !== false && !srv.connected) continue
      for (const tool of srv.tools) {
        if (needle) {
          const hay = `${tool.name} ${tool.description} ${srv.capabilities.join(' ')}`.toLowerCase()
          if (!hay.includes(needle)) continue
        }
        out.push({
          serverId: srv.serverId,
          isOfficialTimelineAuthority: srv.isOfficialTimelineAuthority,
          tool,
        })
      }
    }
    return out
  }

  getEvaluatedEcosystemAudit(): ExternalMcpAuditDecision[] {
    return [...EVALUATED_AUDIOVISUAL_MCPS]
  }
}

export const defaultDynamicMcpManagerService = new DynamicMcpManagerService()
