import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../../shared/types'

const spies = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  assertAllowed: vi.fn<() => Promise<void>>(async () => {}),
  service: vi.fn(),
  openDialog: vi.fn(),
  create: vi.fn(),
  listen: vi.fn(),
  cancel: vi.fn(),
  remove: vi.fn(),
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => spies.handlers.set(channel, handler) },
  dialog: { showOpenDialog: spies.openDialog },
}))
vi.mock('../services/security/ownerStationGate', () => ({ ownerStationGate: { assertAllowed: spies.assertAllowed } }))
vi.mock('../services/atlasPreview/AtlasPreviewService', () => ({
  catalogPreview: spies.service, createPreview: spies.create, deletePreview: spies.remove, setPreviewSceneWriter: vi.fn(), setPreviewImageReviewer: vi.fn(), syncPreview: spies.service,
  patchPreview: spies.service, importPreviewReference: spies.service, seedMusicCuts: spies.service,
  previewGuide: spies.service, previewWaveform: spies.service, generatePreviewImages: spies.service,
  startAutomaticPreview: spies.service, pauseAutomaticPreview: spies.service, resumeAutomaticPreview: spies.service, finishAutomaticPreview: spies.service,
  regenerateAutomaticReference: spies.service, selectAutomaticReferenceVersion: spies.service, importAutomaticReference: spies.service, reconcilePreviewFlow: spies.service, readPreviewPlan: vi.fn(() => ({ sourceProjectId: 'p1' })),
}))
vi.mock('../services/atlasPreview/previewImageReview', () => ({ createPreviewImageReviewer: vi.fn(), reviewPreviewImages: spies.service }))
vi.mock('../services/atlasPreview/AtlasPreviewChatService', () => ({
  getPreviewChat: spies.service, sendPreviewChat: spies.service, clearPreviewChat: spies.service,
}))
vi.mock('../services/atlasPreview/previewConceptService', () => ({ getPreviewConcept: spies.service, savePreviewConcept: spies.service, askPreviewConcept: spies.service, assertPreviewConceptIdle: spies.service }))
vi.mock('../services/atlasPreview/previewVoiceService', () => ({ getPreviewVoices: spies.service, savePreviewVoices: spies.service, startManualVoices: spies.service, allTogether: spies.service, listenPreviewVoices: spies.listen, cancelPreviewVoices: spies.cancel }))
vi.mock('../services/atlasPreview/AtlasPreviewVideoProductionService', () => ({getPreviewVideos:spies.service,preparePreviewVideos:spies.service,controlPreviewVideos:spies.service,onPreviewDelivered:vi.fn(),withPreviewVideoActivity:(catalog:unknown)=>catalog}))
import { registerAtlasPreviewHandlers } from './atlasPreviewHandlers'

describe('Atlas Preview – todos os IPCs restritos à estação autorizada', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    spies.handlers.clear()
    spies.assertAllowed.mockResolvedValue(undefined)
    registerAtlasPreviewHandlers()
  })
  it('nega todos os canais antes de acessar arquivos, abrir janelas ou chamar o Flow', async () => {
    spies.assertAllowed.mockRejectedValue(new Error('Estação não autorizada'))
    const channels = Object.values(IPC.atlasPreview)
    expect(channels).toHaveLength(34)
    expect([...spies.handlers.keys()].sort()).toEqual([...channels].sort())
    for (const channel of channels) {
      await expect(spies.handlers.get(channel)!(null)).rejects.toThrow('Estação não autorizada')
    }
    expect(spies.assertAllowed).toHaveBeenCalledTimes(channels.length)
    expect(spies.service).not.toHaveBeenCalled()
    expect(spies.openDialog).not.toHaveBeenCalled()
    for (const spy of [spies.create, spies.listen, spies.cancel, spies.remove]) expect(spy).not.toHaveBeenCalled()
  })
  it('criar já começa a ouvir, no solo e na dupla; falha ao ouvir não impede a criação', async () => {
    const create = spies.handlers.get(IPC.atlasPreview.create)!
    const input = { projectId: 'p', trackId: 't', mode: 'automatic', importLive: false }
    spies.create.mockResolvedValue({ id: 'novo' })
    await create(null, { ...input, mode: 'manual' })
    expect(spies.listen).not.toHaveBeenCalled()
    await create(null, input)
    expect(spies.listen).toHaveBeenCalledWith('novo', null, expect.anything())
    spies.listen.mockImplementation(() => { throw new Error('sem Antigravity') })
    expect(await create(null, { ...input, secondaryChannelId: 'c2' })).toEqual({ id: 'novo' })
    expect(spies.listen).toHaveBeenCalledWith('novo', 'c2', expect.anything())
  })
  it('excluir a montagem para a escuta antes', async () => {
    await spies.handlers.get(IPC.atlasPreview.remove)!(null, 'preview_1')
    expect(spies.cancel.mock.invocationCallOrder[0]).toBeLessThan(spies.remove.mock.invocationCallOrder[0])
  })
  it('permite catálogo e consulta apenas depois da autorização', async () => {
    await spies.handlers.get(IPC.atlasPreview.catalog)!(null)
    await spies.handlers.get(IPC.atlasPreview.get)!(null, 'preview_1')
    expect(spies.service).toHaveBeenNthCalledWith(1)
    expect(spies.service).toHaveBeenNthCalledWith(2, 'preview_1')
    await expect(spies.handlers.get(IPC.atlasPreview.get)!(null, '../fora')).rejects.toThrow()
    expect(spies.service).toHaveBeenCalledTimes(2)
  })
})
