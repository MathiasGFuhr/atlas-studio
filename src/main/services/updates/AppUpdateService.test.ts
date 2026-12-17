import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'

const fake = vi.hoisted(() => {
  const listeners = new Map<string, (...args: any[]) => void>()
  const updater = {
    autoDownload: true, autoInstallOnAppQuit: false, allowPrerelease: false, allowDowngrade: true,
    channel: '', setFeedURL: vi.fn(), on: vi.fn((name: string, callback: (...args: any[]) => void) => listeners.set(name, callback)),
    checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), quitAndInstall: vi.fn(),
  }
  return { updater, listeners, app: { isPackaged: true, getVersion: vi.fn(), on: vi.fn() } }
})
vi.mock('electron', () => ({ app: fake.app }))
vi.mock('node:module', async original => {
  const actual = await original<typeof import('node:module')>()
  return { ...actual, createRequire: () => () => ({ autoUpdater: fake.updater }) }
})
vi.mock('../../repositories/settingsRepository', () => ({ settingsRepository: { get: () => ({ autoCheckUpdates: false }) } }))

const version = '2.0.42-dev.2'
const path = 'AtlasStudioDev-Setup-' + version + '.exe'
const sha512 = createHash('sha512').update('synthetic installer').digest('base64')
const info = { version, tag: 'v' + version, path, sha512, files: [{ url: path, sha512, size: 25 }] }
let service: typeof import('./AppUpdateService')
beforeEach(async () => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.stubEnv('ATLAS_ISOLATED_TEST_INSTANCE', '')
  vi.stubEnv('ATLAS_UPDATE_FEED_URL', '')
  fake.listeners.clear()
  fake.app.getVersion.mockReturnValue('2.0.42-dev.1')
  fake.updater.checkForUpdates.mockImplementation(async () => {
    fake.listeners.get('update-available')?.(info)
    return { updateInfo: info }
  })
  fake.updater.downloadUpdate.mockImplementation(async () => {
    fake.listeners.get('update-downloaded')?.(info)
    return []
  })
  service = await import('./AppUpdateService')
})
afterEach(() => { service.stopAutoCheckTimers(); vi.useRealTimers(); vi.unstubAllEnvs() })

describe('Dev automatic updater', () => {
  it('checks after startup despite legacy opt-out, downloads and installs only on ordinary quit', async () => {
    vi.stubEnv('ATLAS_UPDATE_FEED_URL', 'https://example.invalid')
    service.startAppUpdateService({ getWindow: () => null })
    expect(fake.updater.setFeedURL).toHaveBeenCalledWith({ provider: 'github', owner: 'MathiasGFuhr', repo: 'atlas-studio', channel: 'dev' })
    expect(fake.updater.allowDowngrade).toBe(false)
    expect(fake.updater.autoInstallOnAppQuit).toBe(true)
    expect(service.getAppUpdateStatus().autoCheckEnabled).toBe(true)
    await vi.advanceTimersByTimeAsync(10000)
    expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(fake.updater.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(service.getAppUpdateStatus().state).toBe('ready')
    expect(fake.updater.quitAndInstall).not.toHaveBeenCalled()
    await service.checkForAppUpdates()
    expect(fake.updater.downloadUpdate).toHaveBeenCalledTimes(1)
  })
  it('rejects a stable manifest before any download', async () => {
    fake.updater.checkForUpdates.mockResolvedValue({ updateInfo: { ...info, version: '2.0.99' } })
    service.startAppUpdateService({ getWindow: () => null })
    await service.checkForAppUpdates()
    await service.downloadAppUpdate()
    expect(fake.updater.downloadUpdate).not.toHaveBeenCalled()
    expect(service.getAppUpdateStatus().state).toBe('error')
  })
  it('does not enable Dev automatic behavior for the official stable build', async () => {
    fake.app.getVersion.mockReturnValue('2.0.41')
    fake.updater.checkForUpdates.mockResolvedValue({ updateInfo: { version: '2.0.42' } })
    service.startAppUpdateService({ getWindow: () => null })
    expect(fake.updater.allowPrerelease).toBe(false)
    expect(fake.updater.autoInstallOnAppQuit).toBe(false)
    expect(service.getAppUpdateStatus().autoCheckEnabled).toBe(false)
    await service.checkForAppUpdates()
    expect(fake.updater.downloadUpdate).not.toHaveBeenCalled()
  })
})
