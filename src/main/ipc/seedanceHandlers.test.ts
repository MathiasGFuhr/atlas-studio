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
  getSeedanceWorkspace: spies.service, analyzeSeedanceMusic: spies.service, importSeedanceReference: spies.service,
  generateSeedanceReference: spies.service, approveSeedanceReference: spies.service, importSeedanceVideo: spies.service, updateSeedanceScene: spies.service,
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
})
