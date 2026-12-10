import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let tempRoot = ''

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
}))

import { createEmptyClaudeStatus } from '../../../shared/agents/claude'
import {
  AiStudioStructuredAiRouter,
  cleanupIsolatedSessionDir,
  cleanupStaleAiStudioRouterSessionDirs,
  resolveClaudeStructuredTimeoutMs,
} from './AiStudioStructuredAiRouter'

function makeEbusyError(target: string): NodeJS.ErrnoException {
  const err = new Error(`EBUSY: resource busy or locked, rmdir '${target}'`) as NodeJS.ErrnoException
  err.code = 'EBUSY'
  return err
}

function makeConnectedClaudeService(
  runAuthorizedPrompt: ReturnType<typeof vi.fn>,
) {
  const status = {
    ...createEmptyClaudeStatus('claude_cli'),
    connected: true,
    authenticated: true,
    authState: 'connected' as const,
    activeModality: 'claude_cli' as const,
    cliInstalled: true,
    cliVersion: '2.1.335',
    message: 'Claude conectado',
  }
  return {
    getStatus: vi.fn(() => status),
    healthCheck: vi.fn(async () => status),
    runAuthorizedPrompt,
  }
}

function makeConnectedCodexService(
  runChatPrompt: ReturnType<typeof vi.fn>,
) {
  const status = {
    connected: true,
    authenticated: true,
    authState: 'connected' as const,
    account: 'codex-user',
    model: 'gpt-6.2-sol',
    message: 'Codex conectado',
    lastCheckedAt: new Date().toISOString(),
  }
  return {
    getStatus: vi.fn(() => status),
    healthCheck: vi.fn(async () => status),
    runChatPrompt,
  }
}

describe('AiStudioStructuredAiRouter — cleanup EBUSY e timeout Claude', () => {
  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-router-cleanup-'))
  })

  afterEach(() => {
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 })
    }
    tempRoot = ''
  })

  it('preserva resposta válida do Claude quando rmSync falha com EBUSY e remove o diretório de forma assíncrona', async () => {
    let capturedDir = ''
    let asyncAttempts = 0
    const rmAsyncImpl = vi.fn(async (target: string, opts: { recursive: boolean; force: boolean }) => {
      asyncAttempts += 1
      if (asyncAttempts === 1) {
        throw makeEbusyError(target)
      }
      await fs.promises.rm(target, opts)
    })

    const claudeService = makeConnectedClaudeService(
      vi.fn(async (req: Record<string, unknown>) => {
        capturedDir = String(req.cwd ?? '')
        return {
          text: '{"scenes":[{"sceneIndex":1}]}',
          structuredOutput: { scenes: [{ sceneIndex: 1 }] },
          modality: 'claude_cli' as const,
          requestedModel: 'opus',
          canonicalModel: 'claude-opus-5-5',
          durationMs: 1200,
          costNote: null,
        }
      }),
    )

    const router = new AiStudioStructuredAiRouter({
      claudeService,
      sessionDirCleanupDeps: {
        rmSyncImpl: ((target: fs.PathLike) => {
          throw makeEbusyError(String(target))
        }) as typeof fs.rmSync,
        rmAsyncImpl,
        delaysMs: [5, 10, 20],
      },
    })

    const outcome = await router.runStructuredStep({
      provider: 'claude',
      stageId: 'storyboard',
      model: 'opus',
      effort: 'high',
      schemaFile: 'storyboard-act-2.json',
      schema: { type: 'object', properties: { scenes: { type: 'array' } } },
      prompt: 'Planeje cenas',
      invalidMessage: 'Storyboard inválido',
      timeoutMs: 180_000,
      maxWallClockMs: 12 * 60_000,
    })

    expect(outcome.data).toEqual({ scenes: [{ sceneIndex: 1 }] })
    expect(capturedDir).toContain('ai-studio-router')
    expect(fs.existsSync(capturedDir)).toBe(true)

    await vi.waitFor(
      () => {
        expect(rmAsyncImpl).toHaveBeenCalledTimes(2)
        expect(fs.existsSync(capturedDir)).toBe(false)
      },
      { timeout: 1_000 },
    )
  })

  it('nunca mascara o erro real (ex.: timeout do Claude CLI) com EBUSY no finally', async () => {
    let capturedDir = ''
    const rmAsyncImpl = vi.fn(async (target: string, opts: { recursive: boolean; force: boolean }) => {
      await fs.promises.rm(target, opts)
    })

    const claudeService = makeConnectedClaudeService(
      vi.fn(async (req: Record<string, unknown>) => {
        capturedDir = String(req.cwd ?? '')
        throw new Error('Tempo limite excedido (180s) aguardando resposta do Claude Code CLI.')
      }),
    )

    const router = new AiStudioStructuredAiRouter({
      claudeService,
      sessionDirCleanupDeps: {
        rmSyncImpl: ((target: fs.PathLike) => {
          throw makeEbusyError(String(target))
        }) as typeof fs.rmSync,
        rmAsyncImpl,
        delaysMs: [5, 15],
      },
    })

    await expect(
      router.runStructuredStep({
        provider: 'claude',
        stageId: 'storyboard',
        model: 'opus',
        effort: 'high',
        schemaFile: 'storyboard-act-2.json',
        schema: { type: 'object' },
        prompt: 'Planeje cenas',
        invalidMessage: 'Storyboard inválido',
        timeoutMs: 180_000,
        enforceTimeout: true,
      }),
    ).rejects.toThrow(/Tempo limite excedido \(180s\) aguardando resposta do Claude Code CLI/)

    await vi.waitFor(
      () => {
        expect(rmAsyncImpl).toHaveBeenCalledTimes(1)
        expect(fs.existsSync(capturedDir)).toBe(false)
      },
      { timeout: 1_000 },
    )
  })

  it('preserva sucesso e erro real no Codex mesmo quando rmSync retorna EBUSY', async () => {
    const rmAsyncImpl = vi.fn(async (target: string, opts: { recursive: boolean; force: boolean }) => {
      await fs.promises.rm(target, opts)
    })

    const codexOk = makeConnectedCodexService(vi.fn(async () => '{"ok":true}'))
    const routerOk = new AiStudioStructuredAiRouter({
      codexService: codexOk,
      sessionDirCleanupDeps: {
        rmSyncImpl: ((target: fs.PathLike) => {
          throw makeEbusyError(String(target))
        }) as typeof fs.rmSync,
        rmAsyncImpl,
        delaysMs: [5],
      },
    })

    const res = await routerOk.runStructuredStep({
      provider: 'codex',
      stageId: 'visual_bible',
      schemaFile: 'vb.json',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      prompt: 'Retorne ok',
      invalidMessage: 'Inválido',
    })
    expect(res.data).toEqual({ ok: true })

    const codexFail = makeConnectedCodexService(
      vi.fn(async () => {
        throw new Error('Geração cancelada.')
      }),
    )
    const routerFail = new AiStudioStructuredAiRouter({
      codexService: codexFail,
      sessionDirCleanupDeps: {
        rmSyncImpl: ((target: fs.PathLike) => {
          throw makeEbusyError(String(target))
        }) as typeof fs.rmSync,
        rmAsyncImpl,
        delaysMs: [5],
      },
    })

    await expect(
      routerFail.runStructuredStep({
        provider: 'codex',
        stageId: 'visual_bible',
        schemaFile: 'vb.json',
        schema: { type: 'object' },
        prompt: 'Retorne ok',
        invalidMessage: 'Inválido',
      }),
    ).rejects.toThrow(/Geração cancelada/)

    await vi.waitFor(() => {
      expect(rmAsyncImpl).toHaveBeenCalledTimes(2)
    })
  })

  it('cleanupIsolatedSessionDir trata ENOENT como limpo sem agendar retry', () => {
    const rmAsyncImpl = vi.fn(async () => undefined)
    const ok = cleanupIsolatedSessionDir(path.join(tempRoot, 'nao-existe'), {
      rmSyncImpl: (() => {
        const err = new Error('ENOENT') as NodeJS.ErrnoException
        err.code = 'ENOENT'
        throw err
      }) as typeof fs.rmSync,
      rmAsyncImpl,
      delaysMs: [5],
    })
    expect(ok).toBe(true)
    expect(rmAsyncImpl).not.toHaveBeenCalled()
  })

  it('cleanupStaleAiStudioRouterSessionDirs remove apenas diretórios claude-/codex- antigos', () => {
    const routerRoot = path.join(tempRoot, 'ai-studio-router')
    const oldClaude = path.join(routerRoot, 'claude-9c278596')
    const oldCodex = path.join(routerRoot, 'codex-0dc1a411')
    const freshClaude = path.join(routerRoot, 'claude-abcdef12')
    const unrelatedDir = path.join(routerRoot, 'keep-me')
    fs.mkdirSync(oldClaude, { recursive: true })
    fs.mkdirSync(oldCodex, { recursive: true })
    fs.mkdirSync(freshClaude, { recursive: true })
    fs.mkdirSync(unrelatedDir, { recursive: true })

    const pastTime = new Date(Date.now() - 60 * 60_000)
    fs.utimesSync(oldClaude, pastTime, pastTime)
    fs.utimesSync(oldCodex, pastTime, pastTime)
    fs.utimesSync(unrelatedDir, pastTime, pastTime)

    const result = cleanupStaleAiStudioRouterSessionDirs(routerRoot, 15 * 60_000)
    expect(result.removed).toHaveLength(2)
    expect(fs.existsSync(oldClaude)).toBe(false)
    expect(fs.existsSync(oldCodex)).toBe(false)
    expect(fs.existsSync(freshClaude)).toBe(true)
    expect(fs.existsSync(unrelatedDir)).toBe(true)
  })

  it('resolveClaudeStructuredTimeoutMs respeita maxWallClockMs, protege Opus/high e obedece enforceTimeout', () => {
    // Storyboard declara timeoutMs=180s (inatividade streaming) + maxWallClockMs=12min
    expect(
      resolveClaudeStructuredTimeoutMs({
        timeoutMs: 180_000,
        maxWallClockMs: 12 * 60_000,
        model: 'opus',
        effort: 'high',
      }),
    ).toBe(12 * 60_000)

    // Direção criativa com Opus/high sem maxWallClockMs explícito ganha teto mínimo de 10 min
    expect(
      resolveClaudeStructuredTimeoutMs({
        timeoutMs: 360_000,
        model: 'opus',
        effort: 'high',
      }),
    ).toBe(10 * 60_000)

    // Chamada curta (visão/QC) não é inflada
    expect(
      resolveClaudeStructuredTimeoutMs({
        timeoutMs: 90_000,
        model: 'opus',
        effort: 'high',
      }),
    ).toBe(90_000)

    // Sonnet com effort low preserva timeout configurado
    expect(
      resolveClaudeStructuredTimeoutMs({
        timeoutMs: 300_000,
        model: 'sonnet',
        effort: 'low',
      }),
    ).toBe(300_000)

    // enforceTimeout: true obedece estritamente timeoutMs
    expect(
      resolveClaudeStructuredTimeoutMs({
        timeoutMs: 180_000,
        maxWallClockMs: 12 * 60_000,
        model: 'opus',
        effort: 'high',
        enforceTimeout: true,
      }),
    ).toBe(180_000)

    // Teto máximo de segurança de 15 min
    expect(
      resolveClaudeStructuredTimeoutMs({
        timeoutMs: 180_000,
        maxWallClockMs: 60 * 60_000,
        model: 'opus',
        effort: 'max',
      }),
    ).toBe(15 * 60_000)
  })

  it('encaminha timeout efetivo e AbortSignal ao Claude e não dispara retry de validação quando abortado', async () => {
    const controller = new AbortController()
    const capturedCalls: Array<Record<string, unknown>> = []

    const claudeService = makeConnectedClaudeService(
      vi.fn(async (req: Record<string, unknown>) => {
        capturedCalls.push(req)
        controller.abort()
        return {
          text: '{}',
          structuredOutput: {},
          modality: 'claude_cli' as const,
          requestedModel: 'opus',
          canonicalModel: 'claude-opus-5-5',
          durationMs: 50,
          costNote: null,
        }
      }),
    )

    const router = new AiStudioStructuredAiRouter({ claudeService })

    await expect(
      router.runStructuredStep({
        provider: 'claude',
        stageId: 'storyboard',
        model: 'opus',
        effort: 'high',
        schemaFile: 'storyboard.json',
        schema: { type: 'object' },
        prompt: 'Planeje cenas',
        invalidMessage: 'Inválido',
        timeoutMs: 180_000,
        maxWallClockMs: 12 * 60_000,
        signal: controller.signal,
        validateResult: () => ({ valid: false, reason: 'Incompleto' }),
      }),
    ).rejects.toThrow(/interrompida por pausa ou cancelamento/i)

    expect(capturedCalls).toHaveLength(1)
    expect(capturedCalls[0]?.timeoutMs).toBe(12 * 60_000)
    expect(capturedCalls[0]?.signal).toBe(controller.signal)
  })
})
