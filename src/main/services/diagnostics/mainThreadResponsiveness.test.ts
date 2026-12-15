import { afterEach, describe, expect, it, vi } from 'vitest'

const warnings: Array<{ event: string; data?: Record<string, unknown> }> = []

vi.mock('../logging/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: (event: string, data?: Record<string, unknown>) => warnings.push({ event, data }),
    error: vi.fn(),
  },
}))

import {
  IPC_SLOW_SYNC_MS,
  getIpcLatencyReport,
  installIpcLatencyProbe,
  resetMainThreadResponsivenessForTests,
} from './mainThreadResponsiveness'

function busyWait(ms: number) {
  const until = performance.now() + ms
  while (performance.now() < until) {
    /* bloqueia de propósito */
  }
}

function createFakeIpcMain() {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  return {
    handlers,
    handle(channel: string, listener: (...args: any[]) => unknown) {
      handlers.set(channel, listener)
    },
  }
}

describe('mainThreadResponsiveness — sonda de latência do IPC', () => {
  afterEach(() => {
    resetMainThreadResponsivenessForTests()
    warnings.length = 0
  })

  it('mede a parte síncrona do handler e registra o canal lento no log', async () => {
    const ipc = createFakeIpcMain()
    installIpcLatencyProbe(ipc)
    ipc.handle('test:slow', async (_e: unknown, value: number) => {
      busyWait(IPC_SLOW_SYNC_MS + 20)
      return value * 2
    })
    ipc.handle('test:fast', () => 'ok')

    await expect(ipc.handlers.get('test:slow')!({}, 21)).resolves.toBe(42)
    expect(ipc.handlers.get('test:fast')!({})).toBe('ok')

    const slow = warnings.find((w) => w.event === 'ipc.slow_handler')
    expect(slow?.data?.channel).toBe('test:slow')
    expect(Number(slow?.data?.blockingMs)).toBeGreaterThanOrEqual(IPC_SLOW_SYNC_MS)
    expect(warnings.some((w) => w.data?.channel === 'test:fast')).toBe(false)

    const report = getIpcLatencyReport()
    expect(report[0]?.channel).toBe('test:slow')
    expect(report.find((r) => r.channel === 'test:fast')?.calls).toBe(1)
  })

  it('preserva erros e rejeições do handler original', async () => {
    const ipc = createFakeIpcMain()
    installIpcLatencyProbe(ipc)
    ipc.handle('test:throws', () => {
      throw new Error('falhou')
    })
    ipc.handle('test:rejects', async () => {
      throw new Error('rejeitou')
    })
    expect(() => ipc.handlers.get('test:throws')!({})).toThrow('falhou')
    await expect(ipc.handlers.get('test:rejects')!({})).rejects.toThrow('rejeitou')
  })

  it('é idempotente: instalar duas vezes não mede em dobro', async () => {
    const ipc = createFakeIpcMain()
    installIpcLatencyProbe(ipc)
    installIpcLatencyProbe(ipc)
    ipc.handle('test:once', () => 1)
    ipc.handlers.get('test:once')!({})
    expect(getIpcLatencyReport().find((r) => r.channel === 'test:once')?.calls).toBe(1)
  })
})
