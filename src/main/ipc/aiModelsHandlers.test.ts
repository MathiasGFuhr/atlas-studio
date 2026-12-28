import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiModelsHub } from '../services/aiModels/AiModelsHub'

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '.', getPath: () => '.' },
  safeStorage: { isEncryptionAvailable: () => false },
  ipcMain: {
    handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
      if (handlers.has(channel)) throw new Error('duplicado')
      handlers.set(channel, listener)
    },
  },
}))

const KEY = 'gsk_abcdefghijklmnop7f3a'
const groq = { provider: 'groq', apiKey: KEY, noBillingConfirmed: true }

describe('ponte dos modelos gratuitos', () => {
  const hub = { getSnapshot: vi.fn(), setEnabled: vi.fn(), setAutoRotate: vi.fn(), saveKey: vi.fn(), clearKey: vi.fn(), testProvider: vi.fn(), listUsage: vi.fn(), syncCatalog: vi.fn() }
  const call = async (name: string, ...args: unknown[]) => handlers.get(`aiModels:${name}`)!({}, ...args)

  beforeEach(async () => {
    handlers.clear()
    vi.resetModules()
    for (const mock of Object.values(hub)) mock.mockReset()
    const { registerAiModelsHandlers } = await import('./aiModelsHandlers')
    registerAiModelsHandlers(hub as unknown as AiModelsHub)
    registerAiModelsHandlers(hub as unknown as AiModelsHub)
  })

  it('recusa provedor desconhecido e entrada malformada antes do Hub', async () => {
    await expect(call('testProvider', 'gemini')).rejects.toThrow('Provedor')
    await expect(call('clearKey', { provider: 'groq' })).rejects.toThrow('Provedor')
    for (const bad of [null, { ...groq, provider: 'gemini' }, { ...groq, apiKey: 5 }, { ...groq, apiKey: 'x'.repeat(513) }, { ...groq, provider: 'cloudflare' }, { ...groq, noBillingConfirmed: 'sim' }]) {
      await expect(call('saveKey', bad)).rejects.toThrow('Confira')
    }
    await expect(call('setEnabled', 'true')).rejects.toThrow()
    for (const mock of Object.values(hub)) expect(mock).not.toHaveBeenCalled()
  })

  it('não repassa texto extra ao testar', async () => {
    hub.testProvider.mockResolvedValue({ outcome: 'ok' })
    expect(await call('testProvider', 'groq', 'texto extra')).toEqual({ outcome: 'ok' })
    expect(hub.testProvider.mock.calls).toEqual([['groq']])
  })

  it('entrega a chave ao Hub e nunca a devolve em erro', async () => {
    hub.saveKey.mockRejectedValue(new Error(`AI_MODELS_X: falhou com ${KEY}`))
    const error = await call('saveKey', groq).then(() => null, (reason: Error) => reason)
    expect(hub.saveKey).toHaveBeenCalledWith(groq)
    expect(error?.message).toBe('falhou com ***')
    expect(String(error?.stack)).not.toContain(KEY)
  })
})
