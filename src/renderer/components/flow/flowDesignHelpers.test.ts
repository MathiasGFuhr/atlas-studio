import { describe, expect, it } from 'vitest'
import { DEFAULT_VIDEO_GENERATION_SETTINGS, type FlowProviderCapabilities, type FlowVideoAsset, type FlowVideoScene } from '@shared/flowVideo'
import type { FlowDownloadTask } from '@shared/flowAssetDownload'
import { formatFlowImageDownloadStatus, resolveFlowImageDownloadFilter, getProviderConnectionBadge, reconcileSettingsWithCapabilities, resolveModelsForMode } from './flowDesignHelpers'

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

describe('status de aprovação e download da imagem no card', () => {
  const preview = {id:'image-1', projectId:'project-1', approvalStatus:'pending' as const, metadata:{previewOnly:true}}
  const approved = {...preview, approvalStatus:'approved' as const}
  const task = (status: FlowDownloadTask['status'], patch: Partial<FlowDownloadTask> = {}): FlowDownloadTask => ({
    id:'download-1', projectId:preview.projectId, assetId:preview.id, sceneNumber:21,
    kind:'image', quality:'4k', status, filePath: status === 'completed' ? 'scene-21.png' : null,
    error:status === 'failed' ? 'Falha de conexão' : null, ...patch,
  })

  it('distingue uma prévia pendente de uma imagem aprovada sem download', () => {
    expect(formatFlowImageDownloadStatus(preview)).toMatchObject({phase:'pending',label:'Prévia · Aguardando aprovação'})
    expect(formatFlowImageDownloadStatus(approved)).toMatchObject({phase:'approved',label:'Aprovada · Não baixada'})
  })

  it('mostra o pedido aceito mesmo antes de a aprovação persistida chegar ao renderer', () => {
    expect(formatFlowImageDownloadStatus(preview,[task('queued')])).toMatchObject({phase:'queued',label:'Download na fila · 4K'})
    expect(formatFlowImageDownloadStatus(preview,[task('running')])).toMatchObject({phase:'running',label:'Baixando · 4K'})
    expect(formatFlowImageDownloadStatus(preview,[task('completed')])).toMatchObject({phase:'completed',label:'Baixada · 4K'})
  })

  it('mantém o resultado e a qualidade após reiniciar o Atlas, sem inventar download legado', () => {
    expect(formatFlowImageDownloadStatus({...approved,metadata:{previewOnly:false,downloadedQuality:'4k'}})).toMatchObject({phase:'completed',label:'Baixada · 4K'})
    expect(formatFlowImageDownloadStatus({...approved,metadata:{}})).toMatchObject({phase:'approved',label:'Aprovada'})
    expect(formatFlowImageDownloadStatus({...approved,metadata:{previewOnly:false,downloadedQuality:'saved'}})).toMatchObject({phase:'completed',label:'Baixada'})
  })

  it('mostra falha recuperável sem confundir com aprovação e permite que um novo pedido substitua a falha', () => {
    expect(formatFlowImageDownloadStatus(preview,[task('failed')])).toMatchObject({phase:'failed',label:'Falha no download · 4K',detail:'Falha de conexão'})
    expect(formatFlowImageDownloadStatus(approved,[task('queued',{id:'novo'}),task('failed')])).toMatchObject({phase:'queued'})
  })

  it('prioriza o download em execução e continua mostrando a próxima qualidade quando ele termina', () => {
    const next = task('queued',{id:'next',quality:'4k'})
    const current = task('running',{id:'current',quality:'2k'})
    expect(formatFlowImageDownloadStatus(approved,[next,current])).toMatchObject({phase:'running',label:'Baixando · 2K'})
    expect(formatFlowImageDownloadStatus(approved,[next,{...current,status:'completed',filePath:'scene.png'}])).toMatchObject({phase:'queued',label:'Download na fila · 4K'})
  })

  it('isola versões, projetos, vídeos e rejeições explícitas', () => {
    expect(formatFlowImageDownloadStatus(preview,[task('queued',{assetId:'image-2'}),task('running',{projectId:'project-2'}),task('running',{kind:'video'})])).toMatchObject({phase:'pending'})
    expect(formatFlowImageDownloadStatus({...preview,approvalStatus:'rejected'},[task('queued')])).toMatchObject({phase:'rejected',label:'Rejeitada'})
  })
})

describe('filtros de downloads da galeria de imagens', () => {
  const preview: FlowVideoAsset = {
    id:'img-1', projectId:'project-1', batchId:'batch-1', sceneId:'scene-1', jobId:null,
    kind:'generated_image', version:1, filePath:'preview.png', mimeType:'image/png', fileSize:10,
    isMock:false, approvalStatus:'pending', sourceImageAssetId:null, metadata:{previewOnly:true}, createdAt:'',
  }
  const saved: FlowVideoAsset = {...preview, approvalStatus:'approved', metadata:{previewOnly:false,downloadedQuality:'4k'}}
  const scene = (assets:FlowVideoAsset[], selectedImageAssetId:string | null = null,
    mode:FlowVideoScene['mode']='image_only') => ({assets,selectedImageAssetId,mode})
  const task = (status:FlowDownloadTask['status'], patch:Partial<FlowDownloadTask>={}):FlowDownloadTask => ({
    id:'task-1',projectId:'project-1',assetId:'img-1',sceneNumber:1,kind:'image',quality:'4k',
    status,filePath:status==='completed'?'1.png':null,error:status==='failed'?'Erro':null,...patch,
  })

  it('separa prévias, aprovadas ainda não exportadas e imagens salvas', () => {
    expect(resolveFlowImageDownloadFilter(scene([preview]))).toBe('not_downloaded')
    expect(resolveFlowImageDownloadFilter(scene([{...preview,approvalStatus:'approved'}]))).toBe('not_downloaded')
    expect(resolveFlowImageDownloadFilter(scene([saved]))).toBe('downloaded')
  })

  it('move a cena automaticamente ao concluir o download sem aguardar atualização dos metadados', () => {
    for (const status of ['queued','running','failed'] as const) {
      expect(resolveFlowImageDownloadFilter(scene([preview]),[task(status)])).toBe('not_downloaded')
    }
    expect(resolveFlowImageDownloadFilter(scene([preview]),[task('completed')])).toBe('downloaded')
  })

  it('conta apenas a versão selecionada, sem confundir um download de outra versão ou projeto', () => {
    const second = {...preview,id:'img-2',version:2}
    expect(resolveFlowImageDownloadFilter(scene([saved,second],'img-2'),[task('completed')])).toBe('not_downloaded')
    expect(resolveFlowImageDownloadFilter(scene([saved,second],'img-1'))).toBe('downloaded')
    expect(resolveFlowImageDownloadFilter(scene([preview]),[task('completed',{projectId:'other'})])).toBe('not_downloaded')
  })

  it('exclui cenas ainda sem imagem, imagens rejeitadas e cenas de vídeo', () => {
    expect(resolveFlowImageDownloadFilter(scene([]))).toBeNull()
    expect(resolveFlowImageDownloadFilter(scene([{...saved,approvalStatus:'rejected'}]))).toBeNull()
    expect(resolveFlowImageDownloadFilter(scene([saved],null,'image_then_animate'))).toBeNull()
  })

  it('acompanha uma nova solicitação de qualidade mesmo quando já existe arquivo de uma exportação anterior', () => {
    expect(resolveFlowImageDownloadFilter(scene([saved]),[task('queued')])).toBe('not_downloaded')
    expect(resolveFlowImageDownloadFilter(scene([saved]),[task('failed')])).toBe('not_downloaded')
    expect(resolveFlowImageDownloadFilter(scene([saved]),[task('completed')])).toBe('downloaded')
  })
})
