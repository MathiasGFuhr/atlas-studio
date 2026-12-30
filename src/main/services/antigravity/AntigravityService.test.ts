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
import {
  AiTurnExecutionError,
  AiTurnPausedError,
  parseAgyStreamOrJsonOutput,
  type AiTurnProgressEvent,
} from '../agents/aiTurnTracker'
import { SilentProcessManager } from '../process/SilentProcessManager'

describe('AntigravityService', () => {
  beforeEach(() => {
    tempUserData = mkdtempSync(path.join(os.tmpdir(), 'atlas-agy-test-'))
    writeFileSync(path.join(tempUserData, 'agy.exe'), 'fake-binary', 'utf8')
  })

  afterEach(() => {
    rmSync(tempUserData, { recursive: true, force: true })
  })

  it('ouve a música só com a pasta do áudio liberada e obedece ao cancelamento', async () => {
    const service = new AntigravityService()
    const run = vi.spyOn(service as unknown as { runAgyPromptWithEffortFallback: (...a: unknown[]) => Promise<unknown> }, 'runAgyPromptWithEffortFallback')
      .mockResolvedValue({ code: 0, stdout: JSON.stringify({ status: 'SUCCESS', response: '{"ouviu_audio":true}' }), stderr: '' })
    const controller = new AbortController()
    expect(await service.listenToMusic({ prompt: 'ouça', audioDir: 'C:/tmp/audio', signal: controller.signal })).toBe('{"ouviu_audio":true}')
    const [, args, , , options] = run.mock.calls[0] as [string, string[], number, unknown, { signal: AbortSignal }]
    expect(args.join(' ')).toContain('--add-dir C:/tmp/audio')
    expect(args).not.toContain('--dangerously-skip-permissions')
    expect(options.signal).toBe(controller.signal)
    controller.abort()
    await expect(service.listenToMusic({ prompt: 'ouça', audioDir: 'C:/tmp/audio', signal: controller.signal })).rejects.toThrow('Escuta cancelada.')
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

  it('resposta demorada com atividade real (stream-json) não é encerrada prematuramente e informa que a IA continua processando', async () => {
    const manager = new SilentProcessManager()
    const stillRunningEvents: Array<{ elapsedMs: number; alive: boolean }> = []
    const script = `
      const write = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
      write({ type: "init", conversation_id: "conv-slow-1" });
      let count = 0;
      const timer = setInterval(() => {
        count += 1;
        write({ type: "step_update", conversation_id: "conv-slow-1", step_type: "thinking", index: count });
        if (count >= 6) {
          clearInterval(timer);
          write({
            type: "result",
            conversation_id: "conv-slow-1",
            status: "SUCCESS",
            structured_output: { ok: true, count },
          });
          process.exit(0);
        }
      }, 180);
    `
    // Inatividade de 750ms seria estourada se fosse timeout fixo (6 * 180ms ≈ 1080ms+), mas atividade contínua reseta o watchdog
    const res = await manager.runManaged({
      command: process.execPath,
      args: ['-e', script],
      category: 'antigravity',
      label: 'Teste Resposta Demorada Ativa',
      inactivityTimeoutMs: 750,
      maxWallClockMs: 10_000,
      softStillRunningMs: 250,
      heartbeatIntervalMs: 200,
      onStillRunning: (info) => {
        stillRunningEvents.push({ elapsedMs: info.elapsedMs, alive: info.alive })
      },
    })

    expect(res.code).toBe(0)
    expect(res.timedOut).toBe(false)
    expect(stillRunningEvents.length).toBeGreaterThanOrEqual(1)
    expect(stillRunningEvents.every((e) => e.alive)).toBe(true)

    const parsed = parseAgyStreamOrJsonOutput(res.stdout)
    expect(parsed.isStreamFormat).toBe(true)
    expect(parsed.conversationId).toBe('conv-slow-1')
    expect(parsed.hasTerminalResult).toBe(true)
    expect(parsed.terminalEnvelope?.structured_output).toEqual({ ok: true, count: 6 })
  })

  it('encerra por inatividade apenas quando o processo realmente trava sem nenhuma saída', async () => {
    const manager = new SilentProcessManager()
    const res = await manager.runManaged({
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
      category: 'antigravity',
      label: 'Teste Processo Travado',
      inactivityTimeoutMs: 150,
      maxWallClockMs: 5_000,
    })
    expect(res.timedOut).toBe(true)
    expect(res.timedOutReason).toBe('inactivity')
  })

  it('nunca aceita resposta parcial (print timeout with turn still in progress) e recupera via --resume na mesma sessão', async () => {
    const service = new AntigravityService()
    const calls: Array<{ args: string[]; cwd?: string }> = []
    const statuses: AiTurnProgressEvent[] = []
    let inFlight = 0
    let maxConcurrent = 0

    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_binary: unknown, args: unknown, _timeoutMs: unknown, cwd: unknown) => {
        inFlight += 1
        maxConcurrent = Math.max(maxConcurrent, inFlight)
        const argList = args as string[]
        calls.push({ args: argList, cwd: cwd as string | undefined })
        try {
          if (calls.length === 1) {
            // Simula o erro exato observado em produção, inclusive com structured_output parcial que JAMAIS deve ser aceito
            return {
              code: 3,
              stdout: JSON.stringify({
                conversation_id: 'conv-partial-3m',
                status: 'ERROR',
                finished_reason: 'print_timeout',
                error: 'print timeout after 3m0s with the turn still in progress; the response is partial.',
                structured_output: { concepts: [{ slotIndex: 1, title: 'Parcial' }] },
              }),
              stderr: '[agy] print timeout after 3m0s with the turn still in progress; the response is partial.',
            }
          }
          // Segunda chamada deve ser --resume na mesma conversa e mesmo diretório de trabalho
          return {
            code: 0,
            stdout: [
              JSON.stringify({ type: 'init', conversation_id: 'conv-partial-3m' }),
              JSON.stringify({
                type: 'result',
                conversation_id: 'conv-partial-3m',
                status: 'SUCCESS',
                structured_output: { concepts: [{ slotIndex: 1 }, { slotIndex: 2 }, { slotIndex: 3 }] },
              }),
            ].join('\n'),
            stderr: '',
          }
        } finally {
          inFlight -= 1
        }
      },
    )

    const result = await service.runAiStudioStructuredStep({
      schemaFile: 'concepts.json',
      schema: { type: 'object' },
      prompt: 'gere 3 conceitos',
      invalidMessage: 'inválido',
      requestKey: 'test-recover-partial',
      retryBackoffMs: 5,
      onStatus: (ev) => statuses.push(ev),
    })

    expect(result).toEqual({ concepts: [{ slotIndex: 1 }, { slotIndex: 2 }, { slotIndex: 3 }] })
    expect(maxConcurrent).toBe(1)
    expect(calls).toHaveLength(2)
    // Primeiro disparo usa stream-json com --print-timeout 0 (supervisão ativa no Atlas)
    expect(calls[0]!.args).toContain('stream-json')
    expect(calls[0]!.args).toContain('0')
    // Segunda chamada usa --resume com o conversation_id retornado e o MESMO sessionWorkdir
    const resumeIdx = calls[1]!.args.indexOf('--resume')
    expect(resumeIdx).toBeGreaterThan(-1)
    expect(calls[1]!.args[resumeIdx + 1]).toBe('conv-partial-3m')
    expect(calls[1]!.cwd).toBe(calls[0]!.cwd)
    expect(statuses.some((s) => s.phase === 'recovering' && s.conversationId === 'conv-partial-3m')).toBe(true)
    expect(statuses.some((s) => s.phase === 'completed')).toBe(true)
  })

  it('rejeita stream-json truncado sem evento terminal result e falha definitivamente após esgotar recuperação', async () => {
    const service = new AntigravityService()
    const calls: string[][] = []
    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_binary: unknown, args: unknown) => {
        calls.push(args as string[])
        return {
          code: 0,
          stdout: [
            JSON.stringify({ type: 'init', conversation_id: 'conv-trunc' }),
            JSON.stringify({ type: 'step_update', conversation_id: 'conv-trunc', step_type: 'thinking' }),
          ].join('\n'),
          stderr: '',
        }
      },
    )

    let caught: unknown = null
    try {
      await service.runAiStudioStructuredStep({
        schemaFile: 'concepts.json',
        schema: { type: 'object' },
        prompt: 'gere 3 conceitos',
        invalidMessage: 'inválido',
        maxResumeAttempts: 1,
        maxFreshRetries: 1,
        retryBackoffMs: 5,
      })
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(AiTurnExecutionError)
    expect((caught as AiTurnExecutionError).code).toBe('PARTIAL_RESPONSE_UNRECOVERED')
    expect((caught as AiTurnExecutionError).recoveryExhausted).toBe(true)
    // 1 inicial + 1 resume + 1 retry controlado = 3 tentativas sequenciais
    expect(calls).toHaveLength(3)
    expect(calls[1]).toContain('--resume')
    expect(calls[2]).not.toContain('--resume')
  })

  it('impede solicitações duplicadas quando duas chamadas concorrentes usam o mesmo requestKey', async () => {
    const service = new AntigravityService()
    let invocations = 0
    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async () => {
        invocations += 1
        await new Promise((r) => setTimeout(r, 30))
        return {
          code: 0,
          stdout: JSON.stringify({
            conversation_id: 'conv-dedup',
            status: 'SUCCESS',
            structured_output: { ok: true },
          }),
          stderr: '',
        }
      },
    )

    const [a, b] = await Promise.all([
      service.runAiStudioStructuredStep({
        schemaFile: 'dedup.json',
        schema: { type: 'object' },
        prompt: 'p',
        invalidMessage: 'err',
        requestKey: 'same-run-concepts',
      }),
      service.runAiStudioStructuredStep({
        schemaFile: 'dedup.json',
        schema: { type: 'object' },
        prompt: 'p',
        invalidMessage: 'err',
        requestKey: 'same-run-concepts',
      }),
    ])

    expect(invocations).toBe(1)
    expect(a).toEqual({ ok: true })
    expect(b).toEqual({ ok: true })
  })

  it('respeita AbortSignal de pausa sem fazer retentativa nem mascarar como erro do provedor', async () => {
    const service = new AntigravityService()
    const controller = new AbortController()
    let calls = 0

    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async () => {
        calls += 1
        controller.abort()
        return {
          code: 1,
          stdout: '',
          stderr: 'cancelled',
          cancelled: true,
        }
      },
    )

    await expect(
      service.runAiStudioStructuredStep({
        schemaFile: 'pause.json',
        schema: { type: 'object' },
        prompt: 'p',
        invalidMessage: 'err',
        signal: controller.signal,
        retryBackoffMs: 5,
      }),
    ).rejects.toBeInstanceOf(AiTurnPausedError)
    expect(calls).toBe(1)
  })

  it('interpreta corretamente o NDJSON real do agy 1.5.22 (event="init"/"step_update"/"result" com payloads aninhados) e recupera print_timeout via --resume', async () => {
    const service = new AntigravityService()
    const calls: string[][] = []
    const statuses: string[] = []

    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_bin: unknown, args: unknown, _t: unknown, _cwd: unknown, execOpts?: unknown) => {
        const argList = args as string[]
        calls.push(argList)
        const opts = execOpts as { onStdoutChunk?: (chunk: string) => void } | undefined

        if (calls.length === 1) {
          // 1ª chamada: formato REAL de timeout do agy 1.5.22 (exit code 3 + {"event":"result","result":{...}})
          const timeoutLines = [
            JSON.stringify({
              event: 'init',
              conversation_id: '6df6644c-real-agy-1522',
              init: { cwd: 'C:\\tmp', permission_mode: 'request-review' },
            }),
            JSON.stringify({
              event: 'step_update',
              step_update: {
                conversation_id: '6df6644c-real-agy-1522',
                step_index: 0,
                state: 'DONE',
                step_type: 'user_input',
              },
            }),
            JSON.stringify({
              event: 'result',
              result: {
                conversation_id: '6df6644c-real-agy-1522',
                status: 'ERROR',
                response: '',
                error: 'print timeout after 1s with the turn still in progress; the response is partial',
                finished_reason: 'print_timeout',
              },
            }),
          ].join('\n')
          opts?.onStdoutChunk?.(`${timeoutLines}\n`)
          return {
            code: 3,
            stdout: timeoutLines,
            stderr: '[agy] print timeout after 1s with turn in progress; returning partial output',
          }
        }

        // 2ª chamada (--resume): formato REAL de sucesso do agy 1.5.22 com structured_output dentro de event.result
        const okLines = [
          JSON.stringify({
            event: 'init',
            conversation_id: '6df6644c-real-agy-1522',
            init: { cwd: 'C:\\tmp' },
          }),
          JSON.stringify({
            event: 'step_update',
            step_update: {
              conversation_id: '6df6644c-real-agy-1522',
              step_index: 1,
              state: 'ACTIVE',
              step_type: 'agent_response',
              text_delta: '{"editingStrategySummary":"OK"',
            },
          }),
          JSON.stringify({
            event: 'result',
            result: {
              conversation_id: '6df6644c-real-agy-1522',
              status: 'SUCCESS',
              response: '{"editingStrategySummary":"OK","scenes":[{"segmentIndex":1,"category":"VOCAL_PERFORMANCE","framing":"Medium Close-Up"}]}',
              structured_output: {
                editingStrategySummary: 'OK',
                scenes: [
                  { segmentIndex: 1, category: 'VOCAL_PERFORMANCE', framing: 'Medium Close-Up' },
                ],
              },
            },
          }),
        ].join('\n')
        opts?.onStdoutChunk?.(`${okLines}\n`)
        return { code: 0, stdout: okLines, stderr: '' }
      },
    )

    const result = await service.runAiStudioStructuredStep({
      schemaFile: 'etapa5-storyboard-architecture-act-1.json',
      schema: { type: 'object' },
      prompt: 'Planejar ato 1',
      invalidMessage: 'Os especialistas não retornaram a arquitetura estruturada do storyboard (ato 1/3).',
      trackLiveness: true,
      retryBackoffMs: 5,
      onStatus: (ev) => statuses.push(`${ev.phase}:${ev.activeStepLabel ?? ''}`),
    })

    expect(calls).toHaveLength(2)
    expect(calls[1]).toContain('--resume')
    expect(calls[1]).toContain('6df6644c-real-agy-1522')
    expect(result).toEqual({
      editingStrategySummary: 'OK',
      scenes: [{ segmentIndex: 1, category: 'VOCAL_PERFORMANCE', framing: 'Medium Close-Up' }],
    })
    expect(statuses.some((s) => s.startsWith('recovering:'))).toBe(true)
  })

  it('envia prompts extensos (> 40 KB) exclusivamente via stdin sem -p no argv e sem limitador de tempo (previne spawn ENAMETOOLONG)', async () => {
    const service = new AntigravityService()
    const captured: Array<{ args: string[]; timeoutMs: number; inputStdin?: string }> = []

    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_bin: unknown, args: unknown, timeoutMs: unknown, _cwd: unknown, execOpts?: unknown) => {
        const opts = execOpts as { inputStdin?: string } | undefined
        captured.push({
          args: args as string[],
          timeoutMs: timeoutMs as number,
          inputStdin: opts?.inputStdin,
        })
        return {
          code: 0,
          stdout: JSON.stringify({
            conversation_id: 'conv-huge-prompt',
            status: 'SUCCESS',
            structured_output: { ok: true },
          }),
          stderr: '',
        }
      },
    )

    const hugePrompt = `Planejar storyboard completo com 33 cenas.\n${'detalhe-visual '.repeat(3500)}`
    expect(hugePrompt.length).toBeGreaterThan(40_000)

    const result = await service.runAiStudioStructuredStep({
      schemaFile: 'etapa5-storyboard-huge.json',
      schema: { type: 'object' },
      prompt: hugePrompt,
      invalidMessage: 'falhou',
      timeoutMs: 180_000,
      printTimeout: '3m',
      trackLiveness: true,
    })

    expect(result).toEqual({ ok: true })
    expect(captured).toHaveLength(1)
    expect(captured[0]!.args).not.toContain('-p')
    expect(captured[0]!.args.join(' ').length).toBeLessThan(1_000)
    expect(captured[0]!.args).toContain('--print-timeout')
    const ptIdx = captured[0]!.args.indexOf('--print-timeout')
    expect(captured[0]!.args[ptIdx + 1]).toBe('0')
    expect(captured[0]!.timeoutMs).toBe(0)
    expect(captured[0]!.inputStdin).toBe(hugePrompt)
  })

  it('não classifica timeout de stream-json com "não encontrado" ou "sign in" no stdout como erro não-retentável e recupera via --resume', async () => {
    const service = new AntigravityService()
    const calls: string[][] = []

    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_bin: unknown, args: unknown) => {
        calls.push(args as string[])
        if (calls.length === 1) {
          // Simula sessão MCP longa atingindo timeout com transcrição contendo substrings que antes disparavam falso positivo
          const timedOutStream = [
            JSON.stringify({ event: 'init', conversation_id: 'conv-mcp-timeout-1' }),
            JSON.stringify({
              event: 'step_update',
              step_update: {
                conversation_id: 'conv-mcp-timeout-1',
                step_type: 'tool_result',
                text: 'Asset opcional não encontrado; cena tem a wooden sign in the river mist.',
              },
            }),
          ].join('\n')
          return {
            code: 1,
            stdout: timedOutStream,
            stderr: '',
            timedOut: true,
            timedOutReason: 'wall_clock' as const,
          }
        }
        return {
          code: 0,
          stdout: [
            JSON.stringify({ event: 'init', conversation_id: 'conv-mcp-timeout-1' }),
            JSON.stringify({
              event: 'result',
              result: {
                conversation_id: 'conv-mcp-timeout-1',
                status: 'SUCCESS',
                response:
                  'Ajustei {V01} (nenhum problema não encontrado, wooden sign in background preservado).\n\n```json\n{"summary":"Direção finalizada","operations":[]}\n```',
              },
            }),
          ].join('\n'),
          stderr: '',
        }
      },
    )

    const res = await service.runAiStudioStructuredStep({
      schemaFile: 'editor-open-creative-director-v2-schema.json',
      schema: { type: 'object' },
      prompt: 'Edite o videoclipe via MCP',
      invalidMessage: 'O Antigravity retornou um plano fora do formato JSON.',
      retryBackoffMs: 5,
    })

    expect(calls).toHaveLength(2)
    expect(calls[1]).toContain('--resume')
    expect(calls[1]).toContain('conv-mcp-timeout-1')
    expect(res).toEqual({ summary: 'Direção finalizada', operations: [] })
  })

  it('quando o agente encerra em prosa limpa após ferramentas MCP, tenta --resume na mesma conversa e aceita fallbackOnProseAfterExhausted', async () => {
    const service = new AntigravityService()
    const calls: string[][] = []

    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_bin: unknown, args: unknown) => {
        calls.push(args as string[])
        return {
          code: 0,
          stdout: [
            JSON.stringify({ event: 'init', conversation_id: 'conv-mcp-prose-1' }),
            JSON.stringify({
              event: 'result',
              result: {
                conversation_id: 'conv-mcp-prose-1',
                status: 'SUCCESS',
                response: 'Apliquei as edições via timeline_apply_patch e validei a prévia visual.',
              },
            }),
          ].join('\n'),
          stderr: '',
        }
      },
    )

    const fallbackSpy = vi.fn(({ rawText, conversationId }) => ({
      summary: rawText,
      conversationId,
      operations: [],
    }))

    const res = await service.runAiStudioStructuredStep({
      schemaFile: 'editor-open-creative-director-v2-schema.json',
      schema: { type: 'object' },
      prompt: 'Edite o videoclipe via MCP',
      invalidMessage: 'O Antigravity retornou um plano fora do formato JSON.',
      maxResumeAttempts: 1,
      maxFreshRetries: 0,
      retryBackoffMs: 5,
      fallbackOnProseAfterExhausted: fallbackSpy,
    })

    expect(calls).toHaveLength(2)
    expect(calls[1]).toContain('--resume')
    expect(calls[1]).toContain('conv-mcp-prose-1')
    expect(fallbackSpy).toHaveBeenCalledWith({
      rawText: 'Apliquei as edições via timeline_apply_patch e validei a prévia visual.',
      conversationId: 'conv-mcp-prose-1',
    })
    expect(res).toEqual({
      summary: 'Apliquei as edições via timeline_apply_patch e validei a prévia visual.',
      conversationId: 'conv-mcp-prose-1',
      operations: [],
    })
  })

  it('runAgenticChatTurn supervisiona inatividade/teto com --print-timeout 0 e retoma automaticamente via --resume na mesma sessão após timeout', async () => {
    const service = new AntigravityService()
    const calls: Array<{
      args: string[]
      cwd?: string
      execOpts?: { inactivityTimeoutMs?: number; maxWallClockMs?: number; inputStdin?: string }
    }> = []
    const stepLabels: string[] = []

    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_bin: unknown, args: unknown, _timeoutMs: unknown, cwd: unknown, execOpts?: unknown) => {
        const optsObj = execOpts as {
          inactivityTimeoutMs?: number
          maxWallClockMs?: number
          inputStdin?: string
          onStdoutChunk?: (chunk: string) => void
        }
        calls.push({ args: args as string[], cwd: cwd as string | undefined, execOpts: optsObj })
        if (calls.length === 1) {
          const line1 = `${JSON.stringify({ event: 'init', conversation_id: 'conv-editor-timeout-1' })}\n`
          const line2 = `${JSON.stringify({
            event: 'step_update',
            step_update: {
              conversation_id: 'conv-editor-timeout-1',
              tool_info: { name: 'execute_creative_code' },
            },
          })}\n`
          optsObj.onStdoutChunk?.(line1)
          optsObj.onStdoutChunk?.(line2)
          return {
            code: 1,
            stdout: `${line1}${line2}`,
            stderr: '',
            timedOut: true,
            timedOutReason: 'wall_clock' as const,
            elapsedMs: 900_000,
          }
        }
        const okOut = [
          JSON.stringify({ event: 'init', conversation_id: 'conv-editor-timeout-1' }),
          JSON.stringify({
            event: 'result',
            result: {
              conversation_id: 'conv-editor-timeout-1',
              status: 'SUCCESS',
              response: 'Apliquei a abertura na timeline aproveitando os renders já prontos.',
            },
          }),
        ].join('\n')
        return { code: 0, stdout: okOut, stderr: '', timedOut: false, elapsedMs: 12_000 }
      },
    )

    const res = await service.runAgenticChatTurn({
      prompt: 'faz uma edição de nivel absurdo para a intro desse video',
      mcpServers: { atlas_editor: { command: 'node', args: ['mcp.mjs'] } },
      timeoutMs: 30 * 60 * 1000,
      inactivityTimeoutMs: 12 * 60 * 1000,
      maxWallClockMs: 30 * 60 * 1000,
      maxResumeAttempts: 1,
      onStepLabel: (label) => stepLabels.push(label),
    })

    expect(calls).toHaveLength(2)
    expect(calls[0]!.args).toContain('--print-timeout')
    expect(calls[0]!.args[calls[0]!.args.indexOf('--print-timeout') + 1]).toBe('0')
    expect(calls[0]!.execOpts?.inactivityTimeoutMs).toBe(12 * 60 * 1000)
    expect(calls[0]!.execOpts?.maxWallClockMs).toBe(30 * 60 * 1000)
    expect(calls[1]!.cwd).toBe(calls[0]!.cwd)
    expect(calls[1]!.args).toContain('--resume')
    expect(calls[1]!.args).toContain('conv-editor-timeout-1')
    expect(stepLabels).toContain('Retomando resposta do Antigravity na mesma sessão...')
    expect(res.conversationId).toBe('conv-editor-timeout-1')
    expect(res.text).toContain('Apliquei a abertura na timeline')
  })

  it('runAgenticChatTurn relata erro explícito de timeout (wall_clock e inatividade) em vez de "não retornou resposta textual (código 1)"', async () => {
    const service = new AntigravityService()
    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockResolvedValueOnce({
      code: 1,
      stdout: '',
      stderr: '',
      timedOut: true,
      timedOutReason: 'wall_clock' as const,
      elapsedMs: 900_000,
    })

    await expect(
      service.runAgenticChatTurn({
        prompt: 'edite a intro',
        timeoutMs: 15 * 60 * 1000,
        maxResumeAttempts: 0,
      }),
    ).rejects.toThrow(/Tempo limite excedido \(15 min\)/)

    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockResolvedValueOnce({
      code: 1,
      stdout: '',
      stderr: '',
      timedOut: true,
      timedOutReason: 'inactivity' as const,
      elapsedMs: 720_000,
    })

    await expect(
      service.runAgenticChatTurn({
        prompt: 'edite a intro',
        timeoutMs: 30 * 60 * 1000,
        inactivityTimeoutMs: 12 * 60 * 1000,
        maxResumeAttempts: 0,
      }),
    ).rejects.toThrow(/Tempo limite de inatividade excedido \(12 min\)/)
  })

  it('runAgenticChatTurn retoma via --resume quando o turno MCP conclui com código 0 mas sem texto final', async () => {
    const service = new AntigravityService()
    const calls: string[][] = []

    vi.spyOn(service as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_bin: unknown, args: unknown) => {
        calls.push(args as string[])
        if (calls.length === 1) {
          return {
            code: 0,
            stdout: [
              JSON.stringify({ event: 'init', conversation_id: 'conv-empty-final-1' }),
              JSON.stringify({
                event: 'result',
                result: { conversation_id: 'conv-empty-final-1', status: 'SUCCESS', response: '' },
              }),
            ].join('\n'),
            stderr: '',
          }
        }
        return {
          code: 0,
          stdout: [
            JSON.stringify({ event: 'init', conversation_id: 'conv-empty-final-1' }),
            JSON.stringify({
              event: 'result',
              result: {
                conversation_id: 'conv-empty-final-1',
                status: 'SUCCESS',
                response: 'Resumo final da edição concluída na timeline.',
              },
            }),
          ].join('\n'),
          stderr: '',
        }
      },
    )

    const res = await service.runAgenticChatTurn({
      prompt: 'edite a intro',
      mcpServers: { atlas_editor: { command: 'node', args: ['mcp.mjs'] } },
      timeoutMs: 60_000,
    })

    expect(calls).toHaveLength(2)
    expect(calls[1]).toContain('--resume')
    expect(calls[1]).toContain('conv-empty-final-1')
    expect(res.text).toBe('Resumo final da edição concluída na timeline.')
  })
})
