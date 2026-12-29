import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../../shared/types'

const m = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), call: vi.fn(), create: vi.fn(), start: vi.fn(), wake: vi.fn(), listen: vi.fn(), cancel: vi.fn(), remove: vi.fn(), restore: vi.fn(), deps: vi.fn(), videos: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: (c: string, h: (...args: any[]) => Promise<any>) => m.handlers.set(c, h) }, shell: { trashItem: vi.fn() } }))
vi.mock('../services/logging/logger', () => ({ logger: { warn: vi.fn() } }))
vi.mock('../services/atlasPreview/PreviewShowStore', () => ({ listShows: () => [], readShow: () => ({ songs: ['a', 'b'] }) }))
vi.mock('../services/atlasPreview/PreviewShowService', () => ({ createShow: m.create, getShow: m.call, reorderShow: m.call, deleteShow: m.remove, showView: m.call }))
vi.mock('../services/atlasPreview/showVisual', () => ({ startShow: m.start, applyShowVisual: m.call }))
vi.mock('../services/atlasPreview/showRunner', () => ({ setShowRunnerDeps: m.deps, restoreShows: m.restore, wakeShow: m.wake, pauseShowImages: m.call, resumeShowImages: m.call, startShowProof: m.call, approveShowProof: m.call, startShowVideos: m.videos, pauseShowVideos: m.call }))
vi.mock('../services/atlasPreview/showAssembly', () => ({ assembleShow: m.call }))
vi.mock('../services/atlasPreview/previewVideoReview', () => ({ acceptVideo: m.call }))
vi.mock('../services/atlasPreview/previewVoiceService', () => ({ listenPreviewVoices: m.listen, cancelPreviewVoices: m.cancel }))
vi.mock('../services/atlasPreview/previewConceptService', () => ({ assertPreviewConceptIdle: m.call }))
import { registerAtlasPreviewShowHandlers } from './atlasPreviewShowHandlers'

const c = IPC.atlasPreviewShows, call = (channel: string, ...args: unknown[]) => m.handlers.get(channel)!(null, ...args)
beforeEach(() => { vi.resetAllMocks(); m.handlers.clear(); registerAtlasPreviewShowHandlers({}) })

describe('canais do show', () => {
  it('todo canal tem quem responda; ao registrar, o que estava rodando volta pausado', () => {
    expect([...m.handlers.keys()].sort()).toEqual(Object.values(c).sort())
    expect(m.deps).toHaveBeenCalled(); expect(m.restore).toHaveBeenCalledTimes(1)
  })
  it('abrir o show retoma a conferência que ficou pela metade, sem gerar nada', async () => {
    m.call.mockReturnValue({ show: { id: 'show' }, songs: [{ pending: 0 }, { pending: 2 }] }); await call(c.get, 'show')
    expect(m.wake).toHaveBeenCalledWith('show'); m.wake.mockClear()
    m.call.mockReturnValue({ show: { id: 'show' }, songs: [{ pending: 0 }] }); await call(c.get, 'show')
    expect(m.wake).not.toHaveBeenCalled()
  })
  it('recusa identificador fora da pasta e campo que não existe', async () => {
    for (const channel of [c.get, c.pauseImages, c.assemble, c.remove]) await expect(call(channel, '../fora')).rejects.toThrow()
    await expect(call(c.create, { name: 'x', songs: [], secondaryChannelId: null, extra: 1 })).rejects.toThrow()
    await expect(call(c.approveProof, 'show', 'custom')).rejects.toThrow()
    expect(m.call).not.toHaveBeenCalled(); expect(m.remove).not.toHaveBeenCalled()
  })
  it('gerar sem confirmação é recusado na entrada', async () => {
    for (const confirmed of [undefined, false]) {
      await expect(call(c.startVideos, 'show', confirmed)).rejects.toThrow()
      await expect(call(c.startProof, 'show', confirmed)).rejects.toThrow()
      await expect(call(c.start, 'show', 1, {}, confirmed, confirmed)).rejects.toThrow()
    }
    expect(m.videos).not.toHaveBeenCalled(); expect(m.start).not.toHaveBeenCalled()
  })
  it('criar começa a ouvir cada música; falha na escuta não impede a criação', async () => {
    m.create.mockResolvedValue({ show: { id: 'show', songs: ['a', 'b'] } })
    m.listen.mockImplementationOnce(() => { throw new Error('sem IA') })
    const input = { name: '', songs: [{ projectId: 'p', trackId: 't' }, { projectId: 'p', trackId: 'u' }], secondaryChannelId: 'c2' }
    expect(await call(c.create, input)).toMatchObject({ show: { id: 'show' } })
    expect(m.listen.mock.calls.map((x) => x.slice(0, 2))).toEqual([['a', 'c2'], ['b', 'c2']])
  })
  it('excluir para a escuta de todas antes de mandar para a Lixeira', async () => {
    await call(c.remove, 'show')
    expect(m.cancel.mock.calls.map((x) => x[0])).toEqual(['a', 'b'])
    expect(m.cancel.mock.invocationCallOrder[1]).toBeLessThan(m.remove.mock.invocationCallOrder[0]!)
  })
})
