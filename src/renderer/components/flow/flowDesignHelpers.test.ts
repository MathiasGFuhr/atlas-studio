import { describe, expect, it } from 'vitest'
import { DEFAULT_VIDEO_GENERATION_SETTINGS, type FlowProviderCapabilities } from '@shared/flowVideo'
import { getProviderConnectionBadge, reconcileSettingsWithCapabilities, resolveModelsForMode } from './flowDesignHelpers'

function makeEmptyFlowPilotCaps(): FlowProviderCapabilities {
  return {
    providerId: 'flowpilot',
    providerKind: 'local_http',
    providerLabel: 'FlowPilot',
    isMock: false,
    connected: false,
    authenticated: false,
    authHint: null,
    supportsCancelJob: true,
    maxConcurrency: 1,
    maxReferenceImages: 4,
    maxReferenceSizeBytes: 1024,
    supportedReferenceMimeTypes: ['image/png'],
    supportsPriority: false,
    priorities: [],
    directVideo: {
      supported: false,
      supportsReferenceImages: false,
      models: [],
      durations: [],
      aspectRatios: ['16:9', '9:16'],
      resolutions: [],
    },
    image: {
      supported: false,
      supportsReferenceImages: false,
      models: [],
      aspectRatios: ['16:9', '9:16', '1:1'],
      maxVariants: 4,
    },
    imageToVideo: {
      supported: false,
      models: [],
      durations: [],
      aspectRatios: ['16:9', '9:16'],
      resolutions: [],
    },
    discoveredAt: '',
  }
}

describe('flowDesignHelpers model resolution', () => {
  it('retorna catálogo Google Flow quando capabilities é null ou flowpilot sem modelos descobertos', () => {
    const nullImgModels = resolveModelsForMode(null, 'image_only')
    expect(nullImgModels.map((m) => m.id)).toEqual([
      'Nano Banana 3',
      'Nano Banana 2.1',
      'Nano Banana 2 Lite',
      'Nano Banana 2',
      'Imagen 4',
    ])

    const emptyFpImgModels = resolveModelsForMode(makeEmptyFlowPilotCaps(), 'image_only')
    expect(emptyFpImgModels.map((m) => m.id)).toContain('Nano Banana 2')
    expect(emptyFpImgModels.map((m) => m.id)).toContain('Imagen 4')
    const native = {...makeEmptyFlowPilotCaps(), providerId:'atlas_flow',providerKind:'mcp_local' as const}
    expect(resolveModelsForMode(native,'image_only')).toEqual(emptyFpImgModels)

    const emptyFpVidModels = resolveModelsForMode(makeEmptyFlowPilotCaps(), 'direct_video')
    expect(emptyFpVidModels.map((m) => m.id)).toContain('Veo 3.1 - Fast')
    expect(emptyFpVidModels.map((m) => m.id)).toContain('Veo 3.1 - Quality')
  })

  it('preserva modelos customizados de provedores MCP sem misturar fallback do Google Flow', () => {
    const mcpCaps: FlowProviderCapabilities = {
      ...makeEmptyFlowPilotCaps(),
      providerId: 'mcp',
      providerKind: 'mcp_stdio',
      image: {
        supported: true,
        supportsReferenceImages: true,
        models: [{ id: 'custom-flux', label: 'Custom Flux' }],
        aspectRatios: ['16:9'],
        maxVariants: 2,
      },
    }
    expect(resolveModelsForMode(mcpCaps, 'image_only').map((m) => m.id)).toEqual(['custom-flux'])
    expect(resolveModelsForMode(mcpCaps, 'direct_video')).toEqual([])
  })

  it('preserva imageModel e videoModel escolhidos ao reconciliar configurações', () => {
    const caps = makeEmptyFlowPilotCaps()
    const reconciledImg = reconcileSettingsWithCapabilities(
      { ...DEFAULT_VIDEO_GENERATION_SETTINGS, imageModel: 'Nano Banana Pro', aspectRatio: '1:1' },
      caps,
      'image_only',
    )
    expect(reconciledImg.imageModel).toBe('Nano Banana Pro')
    expect(reconciledImg.aspectRatio).toBe('1:1')

    const reconciledVid = reconcileSettingsWithCapabilities(
      { ...DEFAULT_VIDEO_GENERATION_SETTINGS, videoModel: 'Veo 3.1 - Quality', aspectRatio: '9:16' },
      caps,
      'direct_video',
    )
    expect(reconciledVid.videoModel).toBe('Veo 3.1 - Quality')
    expect(reconciledVid.aspectRatio).toBe('9:16')
  })
})

describe('getProviderConnectionBadge', () => {
  it('mostra Atlas Flow MCP em vez de FlowPilot em todos os estados da conexão', () => {
    const native: FlowProviderCapabilities = {
      ...makeEmptyFlowPilotCaps(), providerId: 'atlas_flow', providerKind: 'mcp_local',
    }
    expect(getProviderConnectionBadge(native).label).toBe('Atlas Flow MCP desconectado')
    expect(getProviderConnectionBadge({ ...native, connected: true }).label).toBe('Atlas Flow MCP · Login pendente')
    expect(getProviderConnectionBadge({ ...native, connected: true, authenticated: true }).label).toBe('Atlas Flow MCP · Conectado')
    expect(getProviderConnectionBadge(makeEmptyFlowPilotCaps()).label).toBe('FlowPilot desconectado')
  })
})
