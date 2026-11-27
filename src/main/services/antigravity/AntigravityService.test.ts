import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let tempUserData = ''

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempUserData,
}))

vi.mock('../../repositories/settingsRepository', () => ({
  settingsRepository: {
    get: () => ({
      antigravityBinaryPath: path.join(tempUserData, 'agy.exe'),
      defaultAntigravityModel: 'gemini-4-hydrogen-high',
      defaultAntigravityEffort: 'medium',
    }),
    update: vi.fn(),
  },
}))

vi.mock('../../repositories/channelRepository', () => ({
  channelRepository: {
    updateVideo: vi.fn(),
  },
}))

vi.mock('../logging/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

import {
  AntigravityService,
  isEffortConflict,
  modelHasEmbeddedEffort,
  stripEffortFlag,
} from './AntigravityService'

describe('AntigravityService', () => {
  beforeEach(() => {
    tempUserData = mkdtempSync(path.join(os.tmpdir(), 'atlas-agy-test-'))
    writeFileSync(path.join(tempUserData, 'agy.exe'), 'fake-binary', 'utf8')
  })

  afterEach(() => {
    rmSync(tempUserData, { recursive: true, force: true })
  })

  it('detecta modelos que já embutem o nível de esforço', () => {
    expect(modelHasEmbeddedEffort('gemini-4-hydrogen-high')).toBe(true)
    expect(modelHasEmbeddedEffort('gemini-4-neon-xhigh')).toBe(true)
    expect(modelHasEmbeddedEffort('claude-sonnet-5-5-medium')).toBe(true)
    expect(modelHasEmbeddedEffort('gemini-4-pro')).toBe(false)
    expect(modelHasEmbeddedEffort(null)).toBe(false)
  })

  it('remove a flag --effort quando há conflito com --model', () => {
    expect(
      isEffortConflict(
        'error: invalid model selection (--model "gemini-4-hydrogen-high" --effort "medium"): --model gemini-4-hydrogen-high conflicts with --effort medium',
      ),
    ).toBe(true)
    expect(
      stripEffortFlag(['--output-format', 'json', '--model', 'foo', '--effort', 'medium', '-p', 'oi']),
    ).toEqual(['--output-format', 'json', '--model', 'foo', '-p', 'oi'])
  })

  it('omite --effort para modelos com sufixo de esforço e não devolve envelope de erro como structured', async () => {
    const service = new AntigravityService()
    const calls: string[][] = []
    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_binary: unknown, args: unknown) => {
        calls.push(args as string[])
        return {
          code: 1,
          stdout: JSON.stringify({
            conversation_id: 'c1',
            status: 'ERROR',
            response: '',
            error: 'falha simulada do CLI',
            finished_reason: 'error',
          }),
          stderr: '',
        }
      },
    )

    await expect(
      service.runMediaStructuredPrompt({
        schemaFile: 'test.json',
        schema: { type: 'object' },
        prompt: 'teste',
        invalidMessage: 'inválido',
      }),
    ).rejects.toThrow('falha simulada do CLI')

    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('--model')
    expect(calls[0]).toContain('gemini-4-hydrogen-high')
    expect(calls[0]).not.toContain('--effort')
  })

  it('salva a conexão em session.json e restaura como conectado ao reiniciar', async () => {
    const first = new AntigravityService()
    vi.spyOn(first as unknown as { hasStoredToken: () => boolean }, 'hasStoredToken').mockReturnValue(false)
    vi.spyOn(first as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_binary: unknown, args: unknown) => {
        const list = args as string[]
        if (list[0] === '--version') return { code: 0, stdout: '1.2.3\n', stderr: '' }
        return {
          code: 0,
          stdout: JSON.stringify({ status: 'SUCCESS', response: 'ok' }),
          stderr: '',
        }
      },
    )

    const checked = await first.healthCheck()
    expect(checked.connected).toBe(true)
    expect(checked.version).toBe('1.2.3')

    // Nova instância simula fechar e reabrir o Atlas Studio sem arquivo de token no disco
    const restarted = new AntigravityService()
    vi.spyOn(restarted as unknown as { hasStoredToken: () => boolean }, 'hasStoredToken').mockReturnValue(false)
    const runSpy = vi.spyOn(restarted as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy')

    const restored = await restarted.initialize()
    expect(restored.connected).toBe(true)
    expect(restored.authenticated).toBe(true)
    expect(restored.version).toBe('1.2.3')
    expect(runSpy).not.toHaveBeenCalled()
  })
})
