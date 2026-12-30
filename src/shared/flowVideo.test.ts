import { describe, expect, it } from 'vitest'
import {
  DEFAULT_VIDEO_GENERATION_SETTINGS,
  EMPTY_REF_OVERRIDE,
  GOOGLE_FLOW_FALLBACK_VIDEO_MODELS,
  filterVideoScenes,
  findAccountFlowVideoModel,
  formatFlowVideoModelMeta,
  parseVideoBatchPrompts,
  pickNextVideoQueueAction,
  resolveAccountFlowVideoModels,
  resolveFlowImageOnlyConcurrency,
  resolveFlowVideoConcurrency,
  resolveScopedReferences,
  resolveVideoSceneReferences,
  createExactReferenceSelection,
  validateSceneBeforeSubmit,
  validateLockedEditorReferences,
  type FlowProjectImageItem,
  type FlowProviderCapabilities,
  type FlowVideoScene,
} from './flowVideo'

function makeImage(overrides: Partial<FlowProjectImageItem> = {}): FlowProjectImageItem {
  return {
    id: 'img-1',
    projectId: 'proj-1',
    name: 'cantor · principal',
    tagKey: 'cantor',
    type: 'cantor',
    origin: 'flow_tag',
    localPath: 'D:\\refs\\cantor.png',
    exists: true,
    approvalStatus: 'approved',
    reusable: true,
    sceneNumber: null,
    fileHash: 'abc123',
    fileSize: 1024,
    mimeType: 'image/png',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  }
}

function makeCapabilities(overrides: Partial<FlowProviderCapabilities> = {}): FlowProviderCapabilities {
  return {
    providerId: 'mock',
    providerKind: 'mock',
    providerLabel: 'Mock',
    isMock: true,
    connected: true,
    authenticated: true,
    authHint: null,
    supportsCancelJob: true,
    maxConcurrency: 1,
    maxReferenceImages: 4,
    maxReferenceSizeBytes: 10 * 1024 * 1024,
    supportedReferenceMimeTypes: ['image/png', 'image/jpeg'],
    supportsPriority: false,
    priorities: ['normal'],
    directVideo: {
      supported: true,
      supportsReferenceImages: true,
      models: [{ id: 'veo-fast', label: 'Veo Fast' }],
      durations: [5, 8],
      aspectRatios: ['16:9', '9:16'],
      resolutions: ['720p', '1080p'],
    },
    image: {
      supported: true,
      supportsReferenceImages: true,
      models: [{ id: 'imagen', label: 'Imagen' }],
      aspectRatios: ['16:9'],
      maxVariants: 4,
    },
    imageToVideo: {
      supported: true,
      models: [{ id: 'i2v', label: 'I2V' }],
      durations: [5, 8],
      aspectRatios: ['16:9'],
      resolutions: ['720p'],
    },
    discoveredAt: '',
    ...overrides,
  }
}

function makeScene(overrides: Partial<FlowVideoScene> = {}): FlowVideoScene {
  return {
    id: 'sc-1',
    batchId: 'batch-1',
    projectId: 'proj-1',
    sceneNumber: 1,
    sortOrder: 0,
    mode: 'image_then_animate',
    imagePrompt: 'Frame inicial [cantor]',
    motionPrompt: 'Câmera aproxima devagar',
    videoPrompt: '',
    status: 'queued',
    useApprovedImageId: null,
    selectedImageAssetId: null,
    selectedVideoAssetId: null,
    refOverrides: EMPTY_REF_OVERRIDE,
    settings: DEFAULT_VIDEO_GENERATION_SETTINGS,
    activeJobId: null,
    errorMessage: null,
    assets: [],
    jobs: [],
    createdAt: '',
    updatedAt: '',
    ...overrides,
  }
}

describe('flowVideo shared rules', () => {
  it('aplica precedência Cena > Lote > Projeto, ignora não-aprovadas no automático e preserva snapshot se removida', () => {
    const singer = makeImage({ id: 'img-cantor', name: 'Cantor', tagKey: 'cantor', localPath: 'D:\\refs\\cantor.png' })
    const band = makeImage({
      id: 'img-banda',
      name: 'Banda',
      tagKey: 'banda',
      type: 'banda',
      localPath: 'D:\\refs\\banda.png',
    })
    const pendingImg = makeImage({
      id: 'img-pending',
      name: 'Rascunho',
      tagKey: 'cenario',
      type: 'cenario',
      approvalStatus: 'pending',
      reusable: false,
      localPath: 'D:\\refs\\rascunho.png',
    })

    // Projeto traz cantor + banda (pendente NÃO entra automaticamente)
    const batchOverride = {
      includeIds: [],
      excludeIds: ['img-banda'], // lote excluiu banda
      snapshots: {
        'img-deleted': {
          id: 'img-deleted',
          name: 'Microfone Antigo',
          type: 'microfone' as const,
          origin: 'flow_tag' as const,
          localPath: 'D:\\refs\\mic-old.png',
          fileHash: 'deadbeef',
          approvalStatus: 'approved' as const,
          reusable: true,
        },
      },
    }
    const sceneOverride = {
      includeIds: ['img-pending', 'img-deleted'], // cena incluiu conscientemente a pendente e mantém snapshot da removida
      excludeIds: [],
      snapshots: batchOverride.snapshots,
    }

    const res = resolveScopedReferences({
      projectImages: [singer, band, pendingImg],
      batchOverride,
      sceneOverride,
      promptTexts: ['[cantor] cantando no [violao]'],
    })

    expect(res.effective.map((e) => e.item.id)).toEqual(['img-cantor', 'img-pending', 'img-deleted'])
    expect(res.effective.find((e) => e.item.id === 'img-deleted')?.item.missingFromSource).toBe(true)
    expect(res.unresolvedPromptTags).toEqual(['violao'])
  })

  it('exclui referência rejeitada do reúso automático ainda que esteja marcada como reutilizável', () => {
    const rejected = makeImage({ id: 'img-rejected', tagKey: 'cantor', approvalStatus: 'rejected', reusable: true })
    const approved = makeImage({ id: 'img-approved', tagKey: 'banda', type: 'banda' })
    const resolved = resolveScopedReferences({ projectImages: [rejected, approved], promptTexts: ['[cantor] [banda]'] })
    expect(resolved.effective.map(e => e.item.id)).toEqual(['img-approved'])
    expect(resolved.unresolvedPromptTags).toEqual(['cantor'])
  })

  it('anexa apenas as tags citadas no prompt ([cantor]) em vez de todas as tags do projeto', () => {
    const singer = makeImage({ id: 'img-cantor', name: 'Cantor', tagKey: 'cantor', localPath: 'D:\\refs\\cantor.png' })
    const band = makeImage({ id: 'img-banda', name: 'Banda', tagKey: 'banda', type: 'banda', localPath: 'D:\\refs\\banda.png' })
    const stage = makeImage({ id: 'img-cenario', name: 'Cenário', tagKey: 'cenario', type: 'cenario', localPath: 'D:\\refs\\cenario.png' })

    const res = resolveScopedReferences({
      projectImages: [singer, band, stage],
      promptTexts: ['[cantor] cantando na praia'],
    })

    expect(res.effective.map((e) => e.item.id)).toEqual(['img-cantor'])
    expect(res.promptTagMatches).toEqual(['cantor'])
  })

  it('vídeo sem tags não insere elenco, e o modo imagem mantém o comportamento anterior', () => {
    const singer = makeImage({ id: 'singer' })
    const band = makeImage({ id: 'band', tagKey: 'banda', type: 'banda', localPath: '/refs/band.png' })
    const images = [singer, band]
    const scene = makeScene({ mode: 'direct_video', videoPrompt: 'Pessoas chegando ao festival', imagePrompt: '[cantor]' })
    expect(resolveVideoSceneReferences({ projectImages: images, scene }).effective).toEqual([])
    expect(resolveVideoSceneReferences({ projectImages: images, scene: { ...scene, videoPrompt: '[banda] ensaiando' } }).effective.map(ref => ref.item.id)).toEqual(['band'])
    expect(resolveVideoSceneReferences({ projectImages: images, scene: { ...scene, mode: 'image_only', imagePrompt: 'Festival' } }).effective.map(ref => ref.item.id)).toEqual(['singer', 'band'])
  })

  it('seleção manual substitui o lote, mas tags explícitas continuam sendo anexadas aos vídeos', () => {
    const singer = makeImage({ id: 'singer' })
    const band = makeImage({ id: 'band', tagKey: 'banda', type: 'banda', localPath: '/refs/band.png' })
    const stage = makeImage({ id: 'stage', tagKey: 'cenario', type: 'cenario', localPath: '/refs/stage.png' })
    const projectImages = [singer, band, stage]
    const batchOverride = createExactReferenceSelection([singer])
    const scene = makeScene({ mode: 'direct_video', videoPrompt: '[cantor] e [banda]', refOverrides: createExactReferenceSelection([]) })
    expect(resolveVideoSceneReferences({ projectImages, batchOverride, scene }).effective.map(ref => ref.item.id)).toEqual(['singer', 'band'])
    expect(resolveVideoSceneReferences({ projectImages, batchOverride, scene: { ...scene, videoPrompt: 'Plateia' } }).effective).toEqual([])
    const custom = { ...scene, refOverrides: createExactReferenceSelection([band, stage]) }
    expect(resolveVideoSceneReferences({ projectImages, batchOverride, scene: custom }).effective.map(ref => ref.item.id)).toEqual(['singer', 'band', 'stage'])
    expect(resolveVideoSceneReferences({ projectImages, batchOverride, scene: { ...scene, refOverrides: EMPTY_REF_OVERRIDE } }).effective.map(ref => ref.item.id)).toEqual(['singer', 'band'])
  })

  it('trava IDs do Editor e falha se o cenário mudar durante a espera, sem reexpandir tags',()=>{
    const stage=makeImage({id:'stage',tagKey:'cenario',type:'cenario',uploadRightsConsented:true})
    const newStage=makeImage({id:'stage2',tagKey:'cenario',type:'cenario',localPath:'/new-stage.png',uploadRightsConsented:true})
    const scene=makeScene({mode:'direct_video',videoPrompt:'Plateia [cenario]',refOverrides:{...createExactReferenceSelection([stage]),editorReferenceLock:true}})
    expect(resolveVideoSceneReferences({projectImages:[stage,newStage],scene}).effective.map(r=>r.item.id)).toEqual(['stage'])
    expect(validateLockedEditorReferences(scene,[stage,newStage])).toBeNull()
    expect(validateLockedEditorReferences(scene,[newStage])).toMatch(/referência/i)
    expect(validateLockedEditorReferences(scene,[{...stage,fileHash:'different'}])).toMatch(/referência/i)
    expect(validateLockedEditorReferences(scene,[{...stage,uploadRightsConsented:false}])).toMatch(/referência/i)
    expect(validateLockedEditorReferences(scene,[{...stage,approvalStatus:'pending'}])).toMatch(/referência/i)
  })

  it('valida compatibilidade de referências e limites antes do envio sem descartar arquivos silenciosamente', () => {
    const caps = makeCapabilities({
      maxReferenceImages: 1,
      directVideo: {
        supported: true,
        supportsReferenceImages: false,
        models: [{ id: 'veo-fast', label: 'Veo Fast' }],
        durations: [5],
        aspectRatios: ['16:9'],
        resolutions: ['720p'],
      },
    })
    const scene = makeScene({ mode: 'direct_video', videoPrompt: 'Cantor no palco' })
    const refA = { item: makeImage({ id: 'a' }), sourceScope: 'project' as const, availableOnDisk: true }
    const refB = { item: makeImage({ id: 'b', localPath: 'D:\\refs\\b.png' }), sourceScope: 'scene' as const, availableOnDisk: true }

    const issuesDirect = validateSceneBeforeSubmit({
      scene,
      effectiveRefs: [refA],
      approvedImagesById: new Map(),
      capabilities: caps,
    })
    expect(issuesDirect.some((i) => i.code === 'refs_unsupported_direct_video')).toBe(true)

    const issuesMax = validateSceneBeforeSubmit({
      scene: makeScene({ mode: 'image_then_animate' }),
      effectiveRefs: [refA, refB],
      approvedImagesById: new Map(),
      capabilities: caps,
    })
    expect(issuesMax.some((i) => i.code === 'too_many_refs')).toBe(true)
  })

  it('converte prompts em lote de lista numerada, direção CENA e JSON preservando imagem e movimento', () => {
    const dirDoc = `CENA 01
FLOW — IMAGEM:
[cantor] sob luz quente
VEO — MOVIMENTO:
Zoom lento aproximando

CENA 02
FLOW — IMAGEM:
[banda] no palco
VEO — MOVIMENTO:
Panorâmica lateral`

    const parsedDir = parseVideoBatchPrompts(dirDoc, 'direct_video')
    expect(parsedDir).toHaveLength(2)
    expect(parsedDir[0]).toMatchObject({
      sceneNumber: 1,
      mode: 'image_then_animate',
      imagePrompt: '[cantor] sob luz quente',
      motionPrompt: 'Zoom lento aproximando',
    })

    const jsonDoc = JSON.stringify([
      { sceneNumber: 1, mode: 'direct_video', videoPrompt: 'Cena direta 1' },
      { sceneNumber: 2, mode: 'image_then_animate', imagePrompt: 'Img 2', motionPrompt: 'Mot 2' },
    ])
    const parsedJson = parseVideoBatchPrompts(jsonDoc, 'direct_video')
    expect(parsedJson).toHaveLength(2)
    expect(parsedJson[0]?.mode).toBe('direct_video')
    expect(parsedJson[1]?.mode).toBe('image_then_animate')

    const blankLines = '3-piece band on stage\n   \nClose-up of singer at the mic'
    const parsedImgOnly = parseVideoBatchPrompts(blankLines, 'image_only')
    expect(parsedImgOnly).toEqual([
      {
        sceneNumber: 1,
        mode: 'image_only',
        imagePrompt: '3-piece band on stage',
        motionPrompt: '',
        videoPrompt: '',
      },
      {
        sceneNumber: 2,
        mode: 'image_only',
        imagePrompt: 'Close-up of singer at the mic',
        motionPrompt: '',
        videoPrompt: '',
      },
    ])
  })

  it('planeja fila sequencial respeitando aprovação manual (nunca anima não-aprovada) e atalho de imagem aprovada', () => {
    const pendingAsset = {
      id: 'ast-1',
      projectId: 'proj-1',
      batchId: 'batch-1',
      sceneId: 'sc-1',
      jobId: 'job-1',
      kind: 'generated_image' as const,
      version: 1,
      filePath: 'D:\\out\\1.png',
      mimeType: 'image/png',
      fileSize: 100,
      isMock: true,
      approvalStatus: 'pending' as const,
      sourceImageAssetId: null,
      metadata: {},
      createdAt: '',
    }

    // Cena 1 aguardando aprovação manual + wait_batch -> Cena 2 espera
    const waitAction = pickNextVideoQueueAction({
      scenes: [
        makeScene({ id: 'sc-1', sceneNumber: 1, sortOrder: 0, status: 'waiting_image_approval', assets: [pendingAsset] }),
        makeScene({ id: 'sc-2', sceneNumber: 2, sortOrder: 1, status: 'queued', mode: 'direct_video', videoPrompt: 'ok' }),
      ],
      batchStatus: 'running',
      approvalPolicy: 'manual',
      batchWaitPolicy: 'wait_batch',
      maxConcurrency: 1,
    })
    expect(waitAction).toEqual({ type: 'wait', reason: 'waiting_approval' })

    // Cena 1 com imagem já aprovada selecionada da aba Images -> pula Fase 1 e anima direto!
    const skipImgAction = pickNextVideoQueueAction({
      scenes: [
        makeScene({
          id: 'sc-1',
          sceneNumber: 1,
          sortOrder: 0,
          status: 'queued',
          mode: 'image_then_animate',
          useApprovedImageId: 'img-approved-99',
        }),
      ],
      batchStatus: 'running',
      approvalPolicy: 'manual',
      batchWaitPolicy: 'wait_batch',
      maxConcurrency: 1,
    })
    expect(skipImgAction).toEqual({
      type: 'submit_video',
      sceneId: 'sc-1',
      sceneNumber: 1,
      sourceImageAssetId: 'img-approved-99',
    })
  })

  it('limita imagens avulsas a três e respeita a capacidade segura do projeto no Flow', () => {
    const batch = { flowProjectMode: 'existing' as const, flowProjectId: 'flow-1' }
    expect(resolveFlowImageOnlyConcurrency({ maxConcurrency: 5, sameProjectImageConcurrency: 5 }, batch)).toBe(3)
    expect(resolveFlowImageOnlyConcurrency({ maxConcurrency: 5, sameProjectImageConcurrency: 2 }, batch)).toBe(2)
    expect(resolveFlowImageOnlyConcurrency({ maxConcurrency: 2, sameProjectImageConcurrency: 5 }, batch)).toBe(2)
    expect(resolveFlowImageOnlyConcurrency({ maxConcurrency: 5 }, batch)).toBe(1)
    expect(resolveFlowImageOnlyConcurrency(null, batch)).toBe(1)
    expect(resolveFlowImageOnlyConcurrency({ maxConcurrency: 3, sameProjectImageConcurrency: 3 }, {
      flowProjectMode: 'create_new', flowProjectId: null,
    })).toBe(1)
  })

  it('limita vídeos simultâneos a três e exige suporte declarado do conector', () => {
    const batch = { flowProjectMode: 'existing' as const, flowProjectId: 'flow-1', concurrency: 3 }
    expect(resolveFlowVideoConcurrency({ maxConcurrency: 5, sameProjectVideoConcurrency: 5 }, batch)).toBe(3)
    expect(resolveFlowVideoConcurrency({ maxConcurrency: 5, sameProjectVideoConcurrency: 2 }, batch)).toBe(2)
    expect(resolveFlowVideoConcurrency({ maxConcurrency: 5 }, batch)).toBe(1)
    expect(resolveFlowVideoConcurrency({ maxConcurrency: 3, sameProjectVideoConcurrency: 3 }, { ...batch, flowProjectMode: 'create_new', flowProjectId: null })).toBe(1)
  })

  it('a capacidade extra das imagens não libera vídeos/animações nem ignora pausa ou aprovação', () => {
    const active = makeScene({ status: 'generating_image', mode: 'image_only' })
    const queued = makeScene({ id: 'sc-2', sceneNumber: 2, sortOrder: 1, mode: 'image_only' })
    const options = {
      batchStatus: 'running' as const,
      approvalPolicy: 'manual' as const,
      batchWaitPolicy: 'wait_batch' as const,
      maxConcurrency: 1,
      maxImageOnlyConcurrency: 3,
    }
    expect(pickNextVideoQueueAction({ ...options, scenes: [active, queued] })).toMatchObject({
      type: 'submit_image', sceneId: 'sc-2',
    })
    expect(pickNextVideoQueueAction({ ...options, scenes: [active, { ...queued, mode: 'direct_video' }] }))
      .toEqual({ type: 'wait', reason: 'capacity' })
    expect(pickNextVideoQueueAction({ ...options, scenes: [{ ...active, mode: 'image_then_animate' }, queued] }))
      .toEqual({ type: 'wait', reason: 'capacity' })
    expect(pickNextVideoQueueAction({ ...options, scenes: [active, queued], batchStatus: 'paused' }))
      .toEqual({ type: 'wait', reason: 'paused' })
    expect(pickNextVideoQueueAction({ ...options, scenes: [{ ...active, status: 'waiting_image_approval' }, queued] }))
      .toEqual({ type: 'wait', reason: 'waiting_approval' })
  })


  it('nunca despacha uma quarta geração, mesmo se o provedor ou um lote antigo declarar cinco vagas', () => {
    const active = Array.from({ length: 3 }, (_, i) => makeScene({
      id: `active-${i}`, sceneNumber: i + 1, sortOrder: i, status: 'generating_video', mode: 'direct_video',
    }))
    const queued = makeScene({ id: 'next', sceneNumber: 4, sortOrder: 3, mode: 'direct_video', status: 'queued' })
    const opts = {
      scenes: [...active, queued], batchStatus: 'running' as const, approvalPolicy: 'auto_first_valid' as const,
      batchWaitPolicy: 'continue_others' as const, maxConcurrency: 5, maxImageOnlyConcurrency: 5,
    }
    expect(pickNextVideoQueueAction(opts)).toEqual({ type: 'wait', reason: 'capacity' })
    expect(pickNextVideoQueueAction({ ...opts, scenes: [{ ...active[0]!, status: 'completed' }, ...active.slice(1), queued] }))
      .toMatchObject({ type: 'submit_video', sceneId: 'next' })
    expect(pickNextVideoQueueAction({ ...opts, scenes: [active[0]!, queued], maxConcurrency: 1, maxImageOnlyConcurrency: 1 }))
      .toEqual({ type: 'wait', reason: 'capacity' })
  })

  it('filtra corretamente cenas por status', () => {
    const scenes = [
      makeScene({ id: '1', status: 'draft' }),
      makeScene({ id: '2', status: 'generating_video' }),
      makeScene({ id: '3', status: 'waiting_image_approval' }),
      makeScene({ id: '4', status: 'completed' }),
      makeScene({ id: '5', status: 'failed' }),
    ]
    expect(filterVideoScenes(scenes, 'pending').map((s) => s.id)).toEqual(['1'])
    expect(filterVideoScenes(scenes, 'generating').map((s) => s.id)).toEqual(['2'])
    expect(filterVideoScenes(scenes, 'waiting_approval').map((s) => s.id)).toEqual(['3'])
    expect(filterVideoScenes(scenes, 'completed').map((s) => s.id)).toEqual(['4'])
    expect(filterVideoScenes(scenes, 'failed').map((s) => s.id)).toEqual(['5'])
  })

  it('suporta modo image_only e bloqueia startFrame misturado com ingredients explícitos', () => {
    const caps = makeCapabilities()
    const approvedImg = makeImage({ id: 'img-aprovada', approvalStatus: 'approved' })
    const approvedMap = new Map([[approvedImg.id, approvedImg]])

    const imgOnlyScene = makeScene({
      mode: 'image_only',
      imagePrompt: 'Retrato [cantor]',
      motionPrompt: '',
    })
    const imgAction = pickNextVideoQueueAction({
      scenes: [imgOnlyScene],
      batchStatus: 'running',
      approvalPolicy: 'manual',
      batchWaitPolicy: 'wait_batch',
      maxConcurrency: 1,
    })
    expect(imgAction).toEqual({
      type: 'submit_image',
      sceneId: 'sc-1',
      sceneNumber: 1,
    })

    const imgIssues = validateSceneBeforeSubmit({
      scene: imgOnlyScene,
      effectiveRefs: [],
      approvedImagesById: approvedMap,
      capabilities: caps,
    })
    expect(imgIssues.filter((i) => i.severity === 'error')).toHaveLength(0)

    const mixedStartFrameScene = makeScene({
      mode: 'image_then_animate',
      useApprovedImageId: 'img-aprovada',
      motionPrompt: 'Zoom suave',
      refOverrides: { includeIds: ['img-cantor'], excludeIds: [] },
    })
    const startFrameIssues = validateSceneBeforeSubmit({
      scene: mixedStartFrameScene,
      effectiveRefs: [],
      approvedImagesById: approvedMap,
      capabilities: caps,
    })
    expect(
      startFrameIssues.some((i) => i.code === 'startframe_with_ingredients_forbidden'),
    ).toBe(true)
  })

  it('resolveAccountFlowVideoModels retorna apenas modelos reais da conta e ignora fallback Lower Priority em contas sem acesso', () => {
    const nonAdminDiscovered = [
      { id: 'Veo 3.1 - Lite', label: 'Veo 3.1 - Lite (com áudio)', supportsVideo: true, supportsImageToVideo: true, durations: [4, 6, 8], credits: 10, discoveredFromProvider: true },
      { id: 'Veo 3.1 - Fast', label: 'Veo 3.1 - Fast (com áudio)', supportsVideo: true, supportsImageToVideo: true, durations: [8], credits: 20, discoveredFromProvider: true },
    ]
    const caps = makeCapabilities({
      providerId: 'flowpilot',
      providerKind: 'local_http',
      isMock: false,
      imageToVideo: {
        supported: true,
        discoveredModels: nonAdminDiscovered,
        models: [...nonAdminDiscovered, ...GOOGLE_FLOW_FALLBACK_VIDEO_MODELS],
        durations: [4, 6, 8],
        aspectRatios: ['16:9', '9:16'],
        resolutions: ['720p', '1080p'],
      },
    })

    const resolved = resolveAccountFlowVideoModels(caps)
    expect(resolved.discoveredLive).toBe(true)
    expect(resolved.models.map((m) => m.id)).toEqual(['Veo 3.1 - Lite', 'Veo 3.1 - Fast'])
    expect(findAccountFlowVideoModel('Veo 3.1 - Lite [Lower Priority]', resolved.models)).toBeUndefined()
    expect(findAccountFlowVideoModel('Veo 3.1 - Fast', resolved.models)?.id).toBe('Veo 3.1 - Fast')

    // Quando o provedor só tem a lista estática de fallback (sem descoberta ao vivo), não inventa modelos.
    const fallbackOnly = resolveAccountFlowVideoModels(
      makeCapabilities({
        providerId: 'flowpilot',
        providerKind: 'local_http',
        isMock: false,
        imageToVideo: {
          supported: true,
          discoveredModels: [],
          models: GOOGLE_FLOW_FALLBACK_VIDEO_MODELS,
          durations: [4, 6, 8],
          aspectRatios: ['16:9'],
          resolutions: ['720p'],
        },
      }),
    )
    expect(fallbackOnly.discoveredLive).toBe(false)
    expect(fallbackOnly.models).toEqual([])
    expect(GOOGLE_FLOW_FALLBACK_VIDEO_MODELS.every((m) => m.discoveredFromProvider === false)).toBe(true)
  })

  it('findAccountFlowVideoModel distingue Lower Priority do modelo padrão e formatFlowVideoModelMeta formata apenas dados reais', () => {
    const adminModels = [
      { id: 'Veo 3.1 - Lite [Lower Priority]', label: 'Veo 3.1 - Lite [Lower Priority]', credits: 0, durations: [4, 6, 8] },
      { id: 'Veo 3.1 - Lite', label: 'Veo 3.1 - Lite (com áudio)', credits: { '4s': 10, '8s': 20 }, durations: [4, 6, 8] },
      { id: 'Veo 3.1 - Quality', label: 'Veo 3.1 - Quality', durations: [8] },
    ]
    expect(findAccountFlowVideoModel('Veo 3.1 - Lite (Lower Priority)', adminModels)?.id).toBe(
      'Veo 3.1 - Lite [Lower Priority]',
    )
    expect(findAccountFlowVideoModel('Veo 3.1 - Lite', adminModels)?.id).toBe('Veo 3.1 - Lite')
    expect(formatFlowVideoModelMeta(adminModels[0]!)).toBe('0 créd. · 4, 6 ou 8 s')
    expect(formatFlowVideoModelMeta(adminModels[1]!)).toBe('10–20 créd. · 4, 6 ou 8 s')
    expect(formatFlowVideoModelMeta(adminModels[2]!)).toBe('8 s')
  })
})
