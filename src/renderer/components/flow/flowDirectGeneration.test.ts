import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_VIDEO_GENERATION_SETTINGS,
  EMPTY_REF_OVERRIDE,
  type FlowProjectImageItem,
  type FlowProviderCapabilities,
  type FlowVideoBatch,
  type FlowVideoScene,
} from '@shared/flowVideo'
import { DirectFlowGenerationQueue, executeDirectFlowGeneration, getFlowGenerationBlocker } from './flowDirectGeneration'

const caps: FlowProviderCapabilities = {
  providerId: 'atlas_flow', providerKind: 'mcp_local', providerLabel: 'Atlas Flow MCP',
  isMock: false, connected: true, authenticated: true, authHint: null,
  requiresFlowProjectSelection: true, requiresUploadRightsConsent: true,
  supportsCancelJob: true, maxConcurrency: 1, maxReferenceImages: 10,
  maxReferenceSizeBytes: 25 * 1024 * 1024, supportedReferenceMimeTypes: ['image/png'],
  supportsPriority: false, priorities: [],
  directVideo: { supported: true, supportsReferenceImages: true, models: [], durations: [8], aspectRatios: ['16:9'], resolutions: ['720p'] },
  image: { supported: true, supportsReferenceImages: true, models: [], aspectRatios: ['16:9'], maxVariants: 4 },
  imageToVideo: { supported: true, models: [], durations: [8], aspectRatios: ['16:9'], resolutions: ['720p'] },
  discoveredAt: '',
}
const scene: FlowVideoScene = {
  id: 'scene-1', batchId: 'batch-1', projectId: 'project-1', sceneNumber: 1, sortOrder: 0,
  mode: 'image_only', imagePrompt: 'Cantor no palco [cantor]', motionPrompt: '', videoPrompt: '',
  status: 'draft', useApprovedImageId: null,
  selectedImageAssetId: null, selectedVideoAssetId: null,
  refOverrides: EMPTY_REF_OVERRIDE, settings: DEFAULT_VIDEO_GENERATION_SETTINGS,
  activeJobId: null, errorMessage: null, assets: [], jobs: [], createdAt: '', updatedAt: '',
}
const batch: FlowVideoBatch = {
  id: 'batch-1', projectId: 'project-1', title: 'Teste', mode: 'image_only',
  approvalPolicy: 'manual', batchWaitPolicy: 'continue_others', concurrency: 1, providerId: 'atlas_flow',
  flowProjectMode: 'existing', flowProjectId: 'flow-project-1',
  batchRefOverrides: EMPTY_REF_OVERRIDE, defaultSettings: DEFAULT_VIDEO_GENERATION_SETTINGS,
  status: 'idle', scenes: [scene], createdAt: '', updatedAt: '',
}
const image: FlowProjectImageItem = {
  id: 'image-1', projectId: 'project-1', name: 'Cantor', tagKey: 'cantor', type: 'cantor',
  origin: 'flow_tag', localPath: 'D:\\refs\\cantor.png', exists: true, uploadRightsConsented: true,
  approvalStatus: 'approved', reusable: true, sceneNumber: null, fileHash: 'abc',
  fileSize: 1024, mimeType: 'image/png', createdAt: '', updatedAt: '',
}

describe('Geração direta no Atlas Flow', () => {
  it('autoriza uma execução real no clique de gerar, usando o mesmo IPC e o mesmo lote', async () => {
    const api = { startBatch: vi.fn(async () => batch), regenerateScene: vi.fn(async () => batch) }
    const request = { kind: 'start' as const, onlySceneIds: [scene.id] }
    expect(getFlowGenerationBlocker(batch, caps, [image], request)).toBeNull()
    await expect(executeDirectFlowGeneration(api, batch.id, request, caps)).resolves.toBe(batch)
    expect(api.startBatch).toHaveBeenCalledExactlyOnceWith({ batchId: batch.id, onlySceneIds: [scene.id], confirmedPaidRun: true })
    expect(api.regenerateScene).not.toHaveBeenCalled()
  })

  it('regenera a cena explicitamente escolhida e não autoriza gastos no modo simulado', async () => {
    const api = { startBatch: vi.fn(async () => batch), regenerateScene: vi.fn(async () => batch) }
    await executeDirectFlowGeneration(api, batch.id, { kind: 'regenerate', sceneId: scene.id, target: 'image' }, { isMock: false })
    expect(api.regenerateScene).toHaveBeenCalledExactlyOnceWith({ sceneId: scene.id, target: 'image', confirmedPaidRun: true })
    await executeDirectFlowGeneration(api, batch.id, { kind: 'start' }, { isMock: true })
    expect(api.startBatch).toHaveBeenCalledExactlyOnceWith({ batchId: batch.id, onlySceneIds: undefined, confirmedPaidRun: false })
  })

  it('preserva validações de direitos, conexão, login, destino e prompt', () => {
    const request = { kind: 'start' } as const
    expect(getFlowGenerationBlocker(batch, { ...caps, connected: false }, [image], request)).toMatch(/Conecte/)
    expect(getFlowGenerationBlocker(batch, { ...caps, authenticated: false }, [image], request)).toMatch(/login/)
    expect(getFlowGenerationBlocker({ ...batch, flowProjectId: null }, caps, [image], request)).toMatch(/destino/)
    expect(getFlowGenerationBlocker(batch, caps, [{ ...image, uploadRightsConsented: false }], request)).toMatch(/direitos de upload.*Referências/)
    expect(getFlowGenerationBlocker({ ...batch, scenes: [{ ...scene, imagePrompt: '' }] }, caps, [image], request)).toMatch(/prompt da imagem/)
  })

  it('não inicia uma seleção vazia e permite regenerar uma cena concluída', () => {
    expect(getFlowGenerationBlocker(batch, caps, [image], { kind: 'start', onlySceneIds: [] })).toMatch(/Nenhuma cena/)
    const completedBatch = { ...batch, scenes: [{ ...scene, status: 'completed' as const }] }
    expect(getFlowGenerationBlocker(completedBatch, caps, [image], { kind: 'start' })).toMatch(/Nenhuma cena/)
    expect(getFlowGenerationBlocker(completedBatch, caps, [image], { kind: 'regenerate', sceneId: scene.id, target: 'image' })).toBeNull()
  })

  it('evita cliques duplicados no aceite e serializa cenas diferentes do mesmo lote, sem travar outros lotes', async () => {
    const queue = new DirectFlowGenerationQueue()
    const order: string[] = []
    let release!: () => void
    const firstWait = new Promise<void>((resolve) => { release = resolve })
    const first = queue.enqueue('batch-1', { kind: 'start', onlySceneIds: ['1'] }, async () => {
      order.push('first')
      await firstWait
    })
    const duplicate = vi.fn(async () => {})
    await queue.enqueue('batch-1', { kind: 'start', onlySceneIds: ['1'] }, duplicate)
    const second = queue.enqueue('batch-1', { kind: 'start', onlySceneIds: ['2'] }, async () => { order.push('second') })
    await queue.enqueue('batch-2', { kind: 'start' }, async () => { order.push('other') })
    expect(order).toEqual(['first', 'other'])
    expect(duplicate).not.toHaveBeenCalled()
    release()
    await Promise.all([first, second])
    expect(order).toEqual(['first', 'other', 'second'])
  })

  it('uma falha de aceite não bloqueia a próxima solicitação', async () => {
    const queue = new DirectFlowGenerationQueue()
    const bad = queue.enqueue('batch-1', { kind: 'start', onlySceneIds: ['1'] }, async () => { throw Error('falha') })
    const next = vi.fn(async () => {})
    const good = queue.enqueue('batch-1', { kind: 'start', onlySceneIds: ['2'] }, next)
    await expect(bad).rejects.toThrow('falha')
    await good
    expect(next).toHaveBeenCalledOnce()
  })
})
