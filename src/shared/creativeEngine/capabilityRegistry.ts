/**
 * Fase 2 — Atlas Creative Toolkit & Registro Dinâmico de Capacidades.
 *
 * Permite que o Diretor Criativo (Claude, Codex, Antigravity ou Orquestrador local)
 * descubra dinamicamente ferramentas, MCPs, bibliotecas, motores de renderização,
 * serviços externos autorizados e adaptadores seguros — combinando recursos livremente
 * conforme a intenção artística de cada música, sem sequências rígidas predefinidas.
 */

export type CreativeToolDomain =
  | 'timeline'
  | 'visual_analysis'
  | 'music_analysis'
  | 'research'
  | 'stock_media'
  | 'media_generation'
  | 'composition'
  | 'rendering'
  | 'color_grading'
  | 'memory_originality'
  | 'experimentation'
  | 'quality_control'
  | 'extension'

export type CreativeToolPermission =
  | 'read_project'
  | 'write_timeline'
  | 'read_media'
  | 'write_project_assets'
  | 'network_readonly'
  | 'stock_download'
  | 'paid_flow_generation'
  | 'paid_comfy_gpu'
  | 'sandboxed_code_exec'

export type CreativeToolCostKind =
  | 'free_local'
  | 'free_external_api'
  | 'metered_credits'
  | 'metered_usd'

export interface CreativeToolCostModel {
  kind: CreativeToolCostKind
  note: string
  requiresExplicitAuthorization: boolean
}

export interface CreativeToolDescriptor {
  id: string
  name: string
  domain: CreativeToolDomain
  providerKind:
    | 'atlas_native'
    | 'atlas_mcp'
    | 'external_mcp'
    | 'library_runtime'
    | 'external_service'
    | 'custom_adapter'
  available: boolean
  capabilities: string[]
  inputSchema: Record<string, unknown>
  outputSchema: Record<string, unknown>
  dependencies: string[]
  permissions: CreativeToolPermission[]
  limitations: string[]
  costModel: CreativeToolCostModel
  license: string
  version?: string
  hotPluggable?: boolean
}

export interface CreativeLibraryStatus {
  id: string
  name: string
  version: string | null
  license: string
  commercialSafe: boolean
  installed: boolean
  runtimeKind: 'node_npm' | 'binary' | 'python_optional' | 'electron_builtin' | 'spec_native'
  role: string
  limitations: string[]
}

export interface CreativeRenderEngineStatus {
  id: string
  name: string
  available: boolean
  alphaSupport: boolean
  formats: string[]
  hardwareMode: string
  notes: string
}

export interface CreativeMcpServerStatus {
  id: string
  name: string
  transport: 'stdio_jsonrpc' | 'ipc_named_pipe' | 'streamable_http'
  connected: boolean
  toolCount: number
  tools: string[]
  securityBoundary: string
}

export interface CreativeExternalServiceStatus {
  id: string
  name: string
  category: 'stock' | 'web_research' | 'media_generation' | 'ai_director'
  authorized: boolean
  configured: boolean
  requiresExplicitCostApproval: boolean
  termsNote: string
  limitations: string[]
}

export interface CreativeToolkitSnapshot {
  generatedAt: string
  tools: CreativeToolDescriptor[]
  mcps: CreativeMcpServerStatus[]
  libraries: CreativeLibraryStatus[]
  renderEngines: CreativeRenderEngineStatus[]
  externalServices: CreativeExternalServiceStatus[]
  supportedFormats: {
    videoIn: string[]
    videoOut: string[]
    alphaOverlay: string[]
    audioIn: string[]
    imageIn: string[]
    timelineInterchange: string[]
  }
  visualAnalysis: string[]
  musicAnalysis: string[]
  composition: string[]
  mediaGeneration: string[]
  customAdaptersCount: number
}

export interface CreativeToolDiscoveryQuery {
  domain?: CreativeToolDomain
  capability?: string
  onlyAvailable?: boolean
  freeOnly?: boolean
  requiredPermissions?: CreativeToolPermission[]
}

export interface CreativeToolAdapter {
  descriptor: CreativeToolDescriptor
  execute: (
    input: Record<string, unknown>,
    ctx: { projectId: string; runId?: string; authorizedRootDir?: string },
  ) => Promise<Record<string, unknown>>
}

const FORBIDDEN_ADAPTER_PATTERNS = [
  /execute_ffmpeg/i,
  /shell_exec/i,
  /arbitrary_cmd/i,
  /remotion/i,
  /essentia/i,
  /youtube_rip/i,
]

export function validateCreativeAdapterSafety(descriptor: CreativeToolDescriptor): {
  valid: boolean
  reasons: string[]
} {
  const reasons: string[] = []
  if (!descriptor.id.trim() || !/^[a-z0-9_.:-]+$/i.test(descriptor.id)) {
    reasons.push('ID do adaptador deve conter apenas caracteres alfanuméricos, ".", "_", ":" ou "-".')
  }
  if (!descriptor.name.trim()) reasons.push('Nome do adaptador é obrigatório.')
  if (!Array.isArray(descriptor.capabilities) || descriptor.capabilities.length === 0) {
    reasons.push('Adaptador deve declarar ao menos uma capacidade explícita.')
  }
  if (!descriptor.license.trim()) {
    reasons.push('Licença do adaptador deve ser declarada explicitamente.')
  }
  if (/agpl|gpl-?3.*library/i.test(descriptor.license) && descriptor.providerKind !== 'library_runtime') {
    reasons.push(`Licença incompatível para incorporação em runtime: ${descriptor.license}`)
  }
  const corpus = `${descriptor.id} ${descriptor.name} ${descriptor.capabilities.join(' ')}`
  for (const rx of FORBIDDEN_ADAPTER_PATTERNS) {
    if (rx.test(corpus)) {
      reasons.push(`Adaptador bloqueado por política de segurança/licenciamento (${rx.source}).`)
    }
  }
  if (
    (descriptor.costModel.kind === 'metered_credits' || descriptor.costModel.kind === 'metered_usd') &&
    !descriptor.costModel.requiresExplicitAuthorization
  ) {
    reasons.push('Ferramentas com custo medido devem exigir autorização explícita (`requiresExplicitAuthorization: true`).')
  }
  return { valid: reasons.length === 0, reasons }
}

export class CreativeToolkitRegistry {
  private readonly tools = new Map<string, CreativeToolDescriptor>()
  private readonly adapters = new Map<string, CreativeToolAdapter>()
  private mcps: CreativeMcpServerStatus[] = []
  private libraries: CreativeLibraryStatus[] = []
  private renderEngines: CreativeRenderEngineStatus[] = []
  private externalServices: CreativeExternalServiceStatus[] = []

  registerTool(descriptor: CreativeToolDescriptor): void {
    const check = validateCreativeAdapterSafety(descriptor)
    if (!check.valid) {
      throw new Error(`Ferramenta inválida (${descriptor.id}): ${check.reasons.join(' ')}`)
    }
    this.tools.set(descriptor.id, descriptor)
  }

  registerAdapter(adapter: CreativeToolAdapter): void {
    const descriptor: CreativeToolDescriptor = {
      ...adapter.descriptor,
      providerKind: 'custom_adapter',
      hotPluggable: true,
    }
    const check = validateCreativeAdapterSafety(descriptor)
    if (!check.valid) {
      throw new Error(`Adaptador rejeitado (${descriptor.id}): ${check.reasons.join(' ')}`)
    }
    this.tools.set(descriptor.id, descriptor)
    this.adapters.set(descriptor.id, { ...adapter, descriptor })
  }

  unregisterAdapter(id: string): boolean {
    const existed = this.adapters.delete(id)
    if (existed) this.tools.delete(id)
    return existed
  }

  getAdapter(id: string): CreativeToolAdapter | null {
    return this.adapters.get(id) ?? null
  }

  setRuntimeInventory(input: {
    mcps: CreativeMcpServerStatus[]
    libraries: CreativeLibraryStatus[]
    renderEngines: CreativeRenderEngineStatus[]
    externalServices: CreativeExternalServiceStatus[]
  }): void {
    this.mcps = [...input.mcps]
    this.libraries = [...input.libraries]
    this.renderEngines = [...input.renderEngines]
    this.externalServices = [...input.externalServices]
  }

  discover(query: CreativeToolDiscoveryQuery = {}): CreativeToolDescriptor[] {
    const capNeedle = query.capability?.trim().toLowerCase() || ''
    return Array.from(this.tools.values()).filter((tool) => {
      if (query.onlyAvailable && !tool.available) return false
      if (query.domain && tool.domain !== query.domain) return false
      if (
        query.freeOnly &&
        tool.costModel.kind !== 'free_local' &&
        tool.costModel.kind !== 'free_external_api'
      ) {
        return false
      }
      if (capNeedle) {
        const hit =
          tool.id.toLowerCase().includes(capNeedle) ||
          tool.name.toLowerCase().includes(capNeedle) ||
          tool.capabilities.some((c) => c.toLowerCase().includes(capNeedle))
        if (!hit) return false
      }
      if (query.requiredPermissions && query.requiredPermissions.length > 0) {
        if (!query.requiredPermissions.every((p) => tool.permissions.includes(p))) {
          return false
        }
      }
      return true
    })
  }

  snapshot(): CreativeToolkitSnapshot {
    const allTools = Array.from(this.tools.values()).sort((a, b) => a.id.localeCompare(b.id))
    const byDomain = (domain: CreativeToolDomain) =>
      allTools
        .filter((t) => t.domain === domain && t.available)
        .flatMap((t) => t.capabilities)

    return {
      generatedAt: new Date().toISOString(),
      tools: allTools,
      mcps: [...this.mcps],
      libraries: [...this.libraries],
      renderEngines: [...this.renderEngines],
      externalServices: [...this.externalServices],
      supportedFormats: {
        videoIn: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'],
        videoOut: ['mp4 (H.264/AAC)', 'mov (ProRes 4444 alpha)', 'webm (VP9 yuva420p alpha)'],
        alphaOverlay: ['webm (VP9 yuva420p + -c:v libvpx-vp9)', 'mov (qtrle / prores_ks 4444)'],
        audioIn: ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg'],
        imageIn: ['png', 'jpg', 'jpeg', 'webp'],
        timelineInterchange: ['Atlas Native JSON', 'OpenTimelineIO (.otio)'],
      },
      visualAnalysis: Array.from(new Set(byDomain('visual_analysis'))),
      musicAnalysis: Array.from(new Set(byDomain('music_analysis'))),
      composition: Array.from(new Set([...byDomain('composition'), ...byDomain('color_grading')])),
      mediaGeneration: Array.from(new Set([...byDomain('media_generation'), ...byDomain('stock_media')])),
      customAdaptersCount: this.adapters.size,
    }
  }
}

/**
 * Formata um resumo enxuto e não-prescritivo do Creative Toolkit para o contexto do Diretor IA,
 * incentivando combinação livre de capacidades sem impor receita fixa.
 */
export function buildCompactToolkitSummaryForDirector(snapshot: CreativeToolkitSnapshot): Record<string, unknown> {
  const availableTools = snapshot.tools.filter((t) => t.available)
  return {
    creative_toolkit: {
      availableToolsCount: availableTools.length,
      totalRegisteredTools: snapshot.tools.length,
      available_capabilities: availableTools.map((t) => ({
        id: t.id,
        domain: t.domain,
        capabilities: t.capabilities.slice(0, 6),
        cost: t.costModel.kind,
        requiresAuth: t.costModel.requiresExplicitAuthorization,
        limitations: t.limitations.slice(0, 2),
      })),
      renderEngines: snapshot.renderEngines
        .filter((r) => r.available)
        .map((r) => ({ id: r.id, alpha: r.alphaSupport, formats: r.formats })),
      mcpsConnected: snapshot.mcps
        .filter((m) => m.connected)
        .map((m) => ({ id: m.id, toolCount: m.toolCount })),
      externalServices: snapshot.externalServices.map((s) => ({
        id: s.id,
        category: s.category,
        authorized: s.authorized,
        configured: s.configured,
      })),
    },
  }
}
