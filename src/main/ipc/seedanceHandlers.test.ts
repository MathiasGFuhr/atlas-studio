import { describe, expect, it, vi } from 'vitest'

const spies = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  assertAllowed: vi.fn(async () => {}),
  service: vi.fn(() => ({ plan: null, references: [], progress: null })),
  openPath: vi.fn(async () => ''),
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => spies.handlers.set(channel, handler) },
  shell: { openPath: spies.openPath },
}))
vi.mock('../services/security/ownerStationGate', () => ({ ownerStationGate: { assertAllowed: spies.assertAllowed } }))
vi.mock('../services/seedance/SeedanceDirectorService', () => ({
  getSeedanceWorkspace: spies.service, analyzeSeedanceMusic: spies.service, updateSeedanceConfig: spies.service, importSeedanceReference: spies.service,
  generateSeedanceReference: spies.service, sendSeedanceReferencesToFlow: spies.service, syncSeedanceFlowApproved: spies.service,
  approveSeedanceReference: spies.service, importSeedanceVideo: spies.service, updateSeedanceScene: spies.service,
}))
import { registerSeedanceHandlers } from './seedanceHandlers'
import { IPC } from '../../shared/types'

describe('Seedance IPC owner station enforcement', () => {
  it('rejects all actions on an unauthorized station before parsing or accessing media', async () => {
    registerSeedanceHandlers()
    spies.assertAllowed.mockRejectedValue(new Error('denied'))
    expect(spies.handlers.size).toBe(Object.keys(IPC.seedance).length)
    for (const channel of Object.values(IPC.seedance)) {
      await expect(spies.handlers.get(channel)!(null, 'invalid')).rejects.toThrow('denied')
    }
    expect(spies.service).not.toHaveBeenCalled()
    expect(spies.openPath).not.toHaveBeenCalled()
  })
  it('requires explicit confirmation and validates project ID', async () => {
    spies.assertAllowed.mockResolvedValue(undefined)
    await expect(spies.handlers.get(IPC.seedance.generateReference)!(null, { projectId: 'test', role: 'stage' })).rejects.toThrow()
    await expect(spies.handlers.get(IPC.seedance.getWorkspace)!(null, '../test')).rejects.toThrow()
    await spies.handlers.get(IPC.seedance.getWorkspace)!(null, 'test')
    expect(spies.service).toHaveBeenCalledWith('test')
  })
  it('accepts acoustic format, duo formation, co_singer role and vocalist focus while rejecting invalid values', async () => {
    spies.assertAllowed.mockResolvedValue(undefined)
    spies.service.mockClear()
    await spies.handlers.get(IPC.seedance.analyze)!(null, {
      projectId: 'proj-1', audioPath: 'C:/audio/song.wav', brief: 'acústico intimista', language: 'pt',
      audience: false, withBand: false, duo: true, format: 'acoustic', secondaryChannelId: 'partner_2',
    })
    expect(spies.service).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'proj-1', duo: true, withBand: false, audience: false, format: 'acoustic', secondaryChannelId: 'partner_2',
    }))
    await expect(spies.handlers.get(IPC.seedance.analyze)!(null, {
      projectId: 'proj-1', audioPath: 'C:/audio/song.wav', brief: '', language: 'pt', format: 'invalid',
    })).rejects.toThrow()
    await expect(spies.handlers.get(IPC.seedance.analyze)!(null, {
      projectId: 'proj-1', audioPath: 'C:/audio/song.wav', brief: '', language: 'pt', secondaryChannelId: '../bad',
    })).rejects.toThrow()
    await spies.handlers.get(IPC.seedance.updateConfig)!(null, {
      projectId: 'proj-1', brief: 'acústico intimista', audience: false, withBand: false, duo: true, format: 'acoustic', secondaryChannelId: 'partner_2',
    })
    expect(spies.service).toHaveBeenCalledWith({
      projectId: 'proj-1', brief: 'acústico intimista', audience: false, withBand: false, duo: true, format: 'acoustic', secondaryChannelId: 'partner_2',
    })
    await expect(spies.handlers.get(IPC.seedance.updateConfig)!(null, {
      projectId: 'proj-1', brief: '', audience: false, withBand: false, duo: true, format: 'invalid',
    })).rejects.toThrow()
    await spies.handlers.get(IPC.seedance.generateReference)!(null, { projectId: 'proj-1', role: 'co_singer', confirmed: true })
    expect(spies.service).toHaveBeenCalledWith('proj-1', 'co_singer')
    await spies.handlers.get(IPC.seedance.sendToFlow)!(null, { projectId: 'proj-1', role: 'band', autoStart: true })
    expect(spies.service).toHaveBeenCalledWith({ projectId: 'proj-1', role: 'band', autoStart: true })
    await spies.handlers.get(IPC.seedance.sendToFlow)!(null, { projectId: 'proj-1' })
    expect(spies.service).toHaveBeenCalledWith({ projectId: 'proj-1' })
    await expect(spies.handlers.get(IPC.seedance.sendToFlow)!(null, { projectId: 'proj-1', role: 'invalid' })).rejects.toThrow()
    await spies.handlers.get(IPC.seedance.syncFlow)!(null, 'proj-1')
    expect(spies.service).toHaveBeenCalledWith('proj-1')
    await expect(spies.handlers.get(IPC.seedance.syncFlow)!(null, '../bad')).rejects.toThrow()
    await spies.handlers.get(IPC.seedance.updateScene)!(null, { projectId: 'proj-1', sceneId: '001', shot: 'vocal', vocalist: 'secondary' })
    expect(spies.service).toHaveBeenCalledWith('proj-1', '001', { shot: 'vocal', vocalist: 'secondary', prompt: undefined })
    await expect(spies.handlers.get(IPC.seedance.updateScene)!(null, { projectId: 'proj-1', sceneId: '001', vocalist: 'third' })).rejects.toThrow()
  })
})
