import { describe, expect, it } from 'vitest'
import {
  buildCompactToolkitSummaryForDirector,
  validateCreativeAdapterSafety,
  type CreativeToolDescriptor,
} from '../../../shared/creativeEngine/capabilityRegistry'
import { AtlasMcpStdioServer } from '../aiStudio/mcp/atlasMcpStdioServer'
import { CreativeToolkitService } from './CreativeToolkitService'

describe('Fase 2 — Atlas Creative Toolkit, descoberta dinâmica, adaptadores e MCP', () => {
  it('descobre dinamicamente ferramentas, bibliotecas, motores, formatos e serviços com sonda real do FFmpeg', () => {
    const toolkit = new CreativeToolkitService({ skipBinaryProbes: false })
    const snapshot = toolkit.getSnapshot({ forceRefresh: true })

    expect(snapshot.tools.length).toBeGreaterThanOrEqual(11)
    expect(snapshot.mcps.some((m) => m.id === 'atlas-ai-studio-mcp' && m.connected)).toBe(true)
    expect(snapshot.libraries.some((l) => l.id === 'ffmpeg-static' && l.installed)).toBe(true)
    expect(snapshot.libraries.some((l) => l.id === 'hyperframes-dsl' && l.installed)).toBe(true)
    expect(snapshot.renderEngines.some((r) => r.id === 'ffmpeg_native_exporter' && r.available)).toBe(true)
    expect(snapshot.supportedFormats.alphaOverlay.some((f) => f.includes('libvpx-vp9'))).toBe(true)
    expect(snapshot.visualAnalysis.length).toBeGreaterThan(0)
    expect(snapshot.musicAnalysis.length).toBeGreaterThan(0)
    expect(snapshot.composition.length).toBeGreaterThan(0)
    expect(snapshot.mediaGeneration.length).toBeGreaterThan(0)

    // Cada ferramenta declara capacidades, entradas, saídas, dependências, permissões, limitações e custos
    for (const tool of snapshot.tools) {
      expect(tool.capabilities.length).toBeGreaterThan(0)
      expect(tool.inputSchema).toBeTruthy()
      expect(tool.outputSchema).toBeTruthy()
      expect(Array.isArray(tool.dependencies)).toBe(true)
      expect(Array.isArray(tool.permissions)).toBe(true)
      expect(tool.limitations.length).toBeGreaterThan(0)
      expect(tool.costModel.note.length).toBeGreaterThan(0)
    }

    const freeComposition = toolkit.discover({ domain: 'composition', freeOnly: true, onlyAvailable: true })
    expect(freeComposition.some((t) => t.id === 'atlas.composition.creative_code_lab')).toBe(true)

    const directorCtx = buildCompactToolkitSummaryForDirector(snapshot)
    expect(JSON.stringify(directorCtx)).toContain('creative_toolkit')
    expect(JSON.stringify(directorCtx)).toContain('available_capabilities')
  })

  it('permite registrar e remover adaptadores seguros em runtime sem reconstruir o Editor e bloqueia adaptadores inseguros/AGPL/Essentia', async () => {
    const toolkit = new CreativeToolkitService({ skipBinaryProbes: true })

    const safeDescriptor: CreativeToolDescriptor = {
      id: 'custom.lut.film_print_adapter',
      name: 'Film Print LUT Custom Adapter',
      domain: 'color_grading',
      providerKind: 'custom_adapter',
      available: true,
      capabilities: ['film_print_emulation', 'custom_cube_lut'],
      inputSchema: { type: 'object', properties: { stockName: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { lutPath: { type: 'string' } } },
      dependencies: ['ffmpeg-static'],
      permissions: ['read_project', 'write_timeline'],
      limitations: ['Somente LUTs locais validadas.'],
      costModel: { kind: 'free_local', note: 'Local gratuito.', requiresExplicitAuthorization: false },
      license: 'MIT',
    }

    toolkit.registerCustomAdapter({
      descriptor: safeDescriptor,
      execute: async (input) => ({ ok: true, stockName: input.stockName ?? 'kodak-2383' }),
    })

    expect(toolkit.discover({ capability: 'film_print_emulation' })).toHaveLength(1)
    expect(toolkit.getSnapshot().customAdaptersCount).toBe(1)

    const adapter = toolkit.registry.getAdapter('custom.lut.film_print_adapter')
    expect(await adapter!.execute({ stockName: 'vision3' }, { projectId: 'p1' })).toEqual({
      ok: true,
      stockName: 'vision3',
    })

    expect(toolkit.unregisterCustomAdapter('custom.lut.film_print_adapter')).toBe(true)
    expect(toolkit.discover({ capability: 'film_print_emulation' })).toHaveLength(0)

    // Bloqueia adaptador arbitrário de shell/execute_ffmpeg, Essentia ou custo pago sem autorização
    const unsafeShell = validateCreativeAdapterSafety({
      ...safeDescriptor,
      id: 'bad.execute_ffmpeg',
      name: 'Raw execute_ffmpeg',
    })
    expect(unsafeShell.valid).toBe(false)

    const unsafeEssentia = validateCreativeAdapterSafety({
      ...safeDescriptor,
      id: 'bad.essentia_bridge',
      name: 'Essentia Bridge',
    })
    expect(unsafeEssentia.valid).toBe(false)

    const safeRemotion = validateCreativeAdapterSafety({
      ...safeDescriptor,
      id: 'custom.remotion_preset',
      name: 'Remotion Custom Composition',
    })
    expect(safeRemotion.valid).toBe(true)

    const unsafePaid = validateCreativeAdapterSafety({
      ...safeDescriptor,
      id: 'bad.unauth_paid',
      costModel: { kind: 'metered_usd', note: 'GPU', requiresExplicitAuthorization: false },
    })
    expect(unsafePaid.valid).toBe(false)
  })

  it('expõe descoberta dinâmica de capacidades via AtlasMcpStdioServer (tools/list e tools/call)', async () => {
    const toolkit = new CreativeToolkitService({ skipBinaryProbes: true })
    const server = new AtlasMcpStdioServer(undefined, {
      extensions: [toolkit.createMcpExtension()],
    })

    const listRes = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    const tools = ((listRes?.result as { tools?: Array<{ name: string }> })?.tools ?? []).map((t) => t.name)
    expect(tools).toContain('creative_discover_capabilities')
    expect(tools).toContain('creative_validate_adapter')
    expect(tools).toContain('get_timeline')

    const callRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'creative_discover_capabilities',
        arguments: { domain: 'stock_media', onlyAvailable: true },
      },
    })
    const env = (callRes?.result as { structuredContent: { status: string; data: { matchedTools: CreativeToolDescriptor[] } } })
      .structuredContent
    expect(env.status).toBe('ok')
    expect(env.data.matchedTools.some((t) => t.id === 'atlas.stock.licensed_footage_engine')).toBe(true)
  })
})
