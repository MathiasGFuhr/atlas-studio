import { readProviderTokenUsage, type ProviderTokenUsage } from '../../../shared/agents/providerTokenUsage'
import { type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { CodexStatus } from '../../../shared/types'
import { logger } from '../logging/logger'
import {
  killProcessTreeSilently,
  silentProcessManager,
} from '../process/SilentProcessManager'
import { buildSanitizedAgentCliEnv } from '../security/networkAndPathGuards'

export type CodexSandboxMode = 'read-only' | 'workspace-write'

export type CodexTransportMode = 'app-server' | 'cli-exec' | 'unavailable'

export interface CodexTransport {
  mode: CodexTransportMode
  binaryPath: string | null
}

/**
 * Localiza o Codex. Para geração real preferimos `codex exec` (estável).
 * Só considera disponível se o binário responder a `--version`.
 */
export async function detectCodexTransport(): Promise<CodexTransport> {
  const binary = await resolveCodexBinary()
  if (!binary) {
    return { mode: 'unavailable', binaryPath: null }
  }

  const probe = await runCapture(binary, ['--version'], 5000)
  const output = `${probe.stdout}\n${probe.stderr}`
  if (probe.code !== 0 && !/codex/i.test(output)) {
    logger.warn('codex.probe.failed', { binary, code: probe.code, output: output.slice(0, 200) })
    return { mode: 'unavailable', binaryPath: null }
  }

  logger.info('codex.probe.ok', { binary, version: output.trim().split(/\r?\n/)[0] })
  return { mode: 'cli-exec', binaryPath: binary }
}

async function resolveCodexBinary(): Promise<string | null> {
  const candidates = [
    process.env.CODEX_PATH,
    'codex',
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'codex', 'codex.exe'),
    path.join(process.env.USERPROFILE ?? '', '.local', 'bin', 'codex.exe'),
    path.join(process.env.USERPROFILE ?? '', '.codex', 'bin', 'codex.exe'),
  ].filter(Boolean) as string[]

  for (const candidate of candidates) {
    if (candidate === 'codex') {
      const found = await silentProcessManager.findExecutableOnPath(['codex'], { timeoutMs: 3000 })
      if (found) return found
      continue
    }
    if (existsSync(candidate)) return candidate
  }
  return null
}

export function buildStatus(partial: Partial<CodexStatus> & { connected: boolean }): CodexStatus {
  return {
    connected: partial.connected,
    authenticated: partial.authenticated ?? partial.connected,
    authState: partial.authState ?? (partial.connected ? 'connected' : 'not_authenticated'),
    account: partial.account ?? null,
    model: partial.model ?? null,
    message: partial.message ?? (partial.connected ? 'Pronto' : 'Não vinculado'),
    lastCheckedAt: new Date().toISOString(),
  }
}

export async function runCodexPrompt(options: {
  binaryPath: string
  mode: CodexTransportMode
  prompt: string
  cwd: string
  model?: string
  reasoningEffort?: string
  threadId?: string
  extraReadableDirs?: string[]
  imagePaths?: string[]
  outputSchema?: object | null
  mcpServers?: Record<string, { command: string; args?: string[]; env?: Record<string, string> }>
  sandboxMode?: CodexSandboxMode
  ignoreUserConfig?: boolean
  jsonEvents?: boolean
  stripOpenAiApiKey?: boolean
  webSearch?: boolean
  onChunk?: (text: string) => void
  onTokenUsage?: (usage: ProviderTokenUsage) => void
  signal?: AbortSignal
}): Promise<string> {
  if (options.mode === 'unavailable') {
    throw new Error('Codex não está instalado neste computador.')
  }

  // App-server permanece disponível, mas o caminho padrão real é cli-exec.
  if (options.mode === 'app-server') {
    return runAppServerTurn(options)
  }

  return runCliExec(options)
}

import { isRealCodexModelId } from './codexModels'

function isLikelyCodexModel(model?: string): boolean {
  return Boolean(model && isRealCodexModelId(model))
}

/**
 * Constrói argumentos e ambiente sanitizado do `codex exec`:
 * - NUNCA utiliza `--sandbox danger-full-access` nem `--dangerously-bypass-approvals-and-sandbox`.
 * - NUNCA injeta valores de segredos MCP (`ATLAS_BROKER_TOKEN`, etc.) em `argv`:
 *   passa apenas nomes via `-c mcp_servers.<name>.env_vars=[...]` e os valores exclusivamente no `env` filho.
 * - Sanitiza o ambiente do processo filho removendo credenciais não relacionadas do host.
 */
export function buildCodexExecInvocation(options: {
  cwd: string
  outputFile: string
  outputSchemaFile?: string | null
  model?: string
  reasoningEffort?: string
  extraReadableDirs?: string[]
  imagePaths?: string[]
  mcpServers?: Record<string, { command: string; args?: string[]; env?: Record<string, string> }>
  sandboxMode?: CodexSandboxMode
  ignoreUserConfig?: boolean
  jsonEvents?: boolean
  stripOpenAiApiKey?: boolean
  /** Pesquisa nativa do Codex. Ausente = configuração padrão do CLI, como antes. */
  webSearch?: boolean
  baseEnv?: NodeJS.ProcessEnv
}): { args: string[]; env: NodeJS.ProcessEnv; safeLogArgs: string[] } {
  const requestedSandbox = options.sandboxMode ?? 'read-only'
  if (requestedSandbox !== 'read-only' && requestedSandbox !== 'workspace-write') {
    throw new Error(`CODEX_UNSAFE_SANDBOX_BLOCKED: Modo de sandbox inválido "${String(requestedSandbox)}".`)
  }

  const args = [
    'exec',
    '--skip-git-repo-check',
    '--ephemeral',
    '--sandbox',
    requestedSandbox,
    '-C',
    options.cwd,
    '-o',
    options.outputFile,
  ]

  if (options.ignoreUserConfig) {
    args.push('--ignore-user-config')
  }

  if (options.jsonEvents) {
    args.push('--json')
  }

  if (options.webSearch) args.push('-c', 'web_search="live"')

  if (isLikelyCodexModel(options.model)) {
    args.push('--model', options.model!.trim())
  }

  const effort = options.reasoningEffort?.trim()
  if (effort) {
    args.push('-c', `model_reasoning_effort="${effort}"`)
  }

  const scopedMcpEnv: Record<string, string> = {}
  if (options.mcpServers && Object.keys(options.mcpServers).length > 0) {
    // Em `codex exec` não-interativo com sandbox `read-only`, a política real de segurança das
    // ferramentas MCP é imposta server-side pela allowlist positiva do Atlas Central Broker.
    // Sem `approval_policy="never"`, o Codex CLI bloqueia tools não-readOnly (`timeline_apply_patch`).
    args.push('-c', 'approval_policy="never"')
    for (const [rawName, cfg] of Object.entries(options.mcpServers)) {
      const serverName = rawName.replace(/[^a-zA-Z0-9_-]/g, '_')
      if (!serverName || !cfg?.command) continue
      args.push('-c', `mcp_servers.${serverName}.command=${JSON.stringify(cfg.command)}`)
      if (cfg.args && cfg.args.length > 0) {
        args.push('-c', `mcp_servers.${serverName}.args=${JSON.stringify(cfg.args)}`)
      }
      if (cfg.env && Object.keys(cfg.env).length > 0) {
        const envKeys: string[] = []
        for (const [k, v] of Object.entries(cfg.env)) {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue
          envKeys.push(k)
          scopedMcpEnv[k] = v
        }
        if (envKeys.length > 0) {
          // Passa somente os NOMES das variáveis via `env_vars` — ZERO valores/segredos em argv!
          args.push('-c', `mcp_servers.${serverName}.env_vars=${JSON.stringify(envKeys)}`)
        }
      }
    }
  }

  for (const dir of options.extraReadableDirs ?? []) {
    if (dir && existsSync(dir)) {
      args.push('--add-dir', dir)
    }
  }

  for (const imgPath of options.imagePaths ?? []) {
    if (imgPath && existsSync(imgPath)) {
      args.push('-i', imgPath)
    }
  }

  if (options.outputSchemaFile && existsSync(options.outputSchemaFile)) {
    args.push('--output-schema', options.outputSchemaFile)
  }

  // Prompt via stdin evita problemas de aspas/Unicode no Windows.
  args.push('-')

  const env = buildSanitizedAgentCliEnv(options.baseEnv ?? process.env, {
    preservePatterns: options.stripOpenAiApiKey ? [/^CODEX_/i] : [/^CODEX_/i, /^OPENAI_/i],
    stripExactCaseInsensitive: [
      'ANTHROPIC_API_KEY',
      'GEMINI_API_KEY',
      'GOOGLE_API_KEY',
      ...(options.stripOpenAiApiKey ? ['OPENAI_API_KEY'] : []),
    ],
    extraEnv: scopedMcpEnv,
  })

  const safeLogArgs = args.map((a) =>
    /^mcp_servers\.[^=]+\.env=/.test(a) ? a.replace(/=.*/, '=[redacted]') : a,
  )

  return { args, env, safeLogArgs }
}

async function runCliExec(options: {
  binaryPath: string
  prompt: string
  cwd: string
  model?: string
  reasoningEffort?: string
  threadId?: string
  extraReadableDirs?: string[]
  imagePaths?: string[]
  outputSchema?: object | null
  mcpServers?: Record<string, { command: string; args?: string[]; env?: Record<string, string> }>
  sandboxMode?: CodexSandboxMode
  ignoreUserConfig?: boolean
  jsonEvents?: boolean
  stripOpenAiApiKey?: boolean
  webSearch?: boolean
  onChunk?: (text: string) => void
  onTokenUsage?: (usage: ProviderTokenUsage) => void
  signal?: AbortSignal
}): Promise<string> {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'atlas-codex-'))
  const outputFile = path.join(tmpDir, 'last-message.txt')
  let outputSchemaFile: string | null = null
  if (options.outputSchema && typeof options.outputSchema === 'object') {
    outputSchemaFile = path.join(tmpDir, 'output-schema.json')
    writeFileSync(outputSchemaFile, JSON.stringify(options.outputSchema, null, 2), 'utf8')
  }

  const { args, env, safeLogArgs } = buildCodexExecInvocation({
    cwd: options.cwd,
    outputFile,
    outputSchemaFile,
    model: options.model,
    reasoningEffort: options.reasoningEffort,
    extraReadableDirs: options.extraReadableDirs,
    imagePaths: options.imagePaths,
    mcpServers: options.mcpServers,
    sandboxMode: options.sandboxMode,
    ignoreUserConfig: options.ignoreUserConfig,
    jsonEvents: options.jsonEvents,
    stripOpenAiApiKey: options.stripOpenAiApiKey,
    webSearch: options.webSearch,
    baseEnv: process.env,
  })

  logger.info('codex.exec.start', {
    binaryPath: options.binaryPath,
    cwd: options.cwd,
    threadId: options.threadId ?? null,
    args: safeLogArgs,
  })

  const started = Date.now()

  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      const handle = silentProcessManager.spawnManaged({
        command: options.binaryPath,
        args,
        cwd: options.cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        category: 'codex',
        label: `Codex Exec (${options.model?.trim() || 'padrão'})`,
        agentOrService: 'Codex CLI',
        stageLabel: 'Gerando resposta com Codex em segundo plano...',
      })
      const child = handle.child as ChildProcessWithoutNullStreams

      let stdoutBuf = ''
      let eventBuffer = ''
      const parseEvent = (line: string) => {
        try {
          const event = JSON.parse(line) as {type?: string; usage?: unknown; item?: {type?: string; text?: string}}
          if (event.type === 'item.completed' && event.item?.type === 'agent_message' && event.item.text) options.onChunk?.(event.item.text)
          if (event.type === 'turn.completed') {
            const usage = readProviderTokenUsage('codex', event.usage)
            if (usage) options.onTokenUsage?.(usage)
          }
        } catch { /* saída parcial/diagnóstico, nunca exibir JSON de ferramenta no chat */ }
      }
      let stderrBuf = ''
      let settled = false
      const killTree = () => {
        handle.cancel('Cancelado pelo usuário.')
      }
      const finish = (err?: Error) => {
        if (settled) return
        settled = true
        options.signal?.removeEventListener('abort', onAbort)
        if (err) reject(err)
        else resolve(stdoutBuf)
      }

      const onAbort = () => {
        killTree()
        finish(new Error('Geração cancelada.'))
      }
      if (options.signal?.aborted) {
        onAbort()
        return
      }
      options.signal?.addEventListener('abort', onAbort, { once: true })

      child.stdin.write(options.prompt, 'utf8')
      child.stdin.end()

      child.stdout.on('data', (buf: Buffer) => {
        const text = buf.toString('utf8')
        stdoutBuf += text
        if (options.onTokenUsage && options.jsonEvents) {
          options.onChunk?.('')
          eventBuffer += text
          const lines = eventBuffer.split(/\r?\n/)
          eventBuffer = lines.pop() ?? ''
          lines.forEach(parseEvent)
        } else options.onChunk?.(text)
      })
      child.stderr.on('data', (buf: Buffer) => {
        stderrBuf += buf.toString('utf8')
      })
      child.on('error', (err) => {
        finish(err)
      })
      child.on('close', (code) => {
        if (options.onTokenUsage && options.jsonEvents && eventBuffer.trim()) parseEvent(eventBuffer)
        if (options.signal?.aborted) {
          finish(new Error('Geração cancelada.'))
          return
        }
        if (code === 0 && (stdoutBuf.trim().length > 0 || existsSync(outputFile))) {
          finish()
          return
        }
        finish(new Error(formatCodexCliError(stderrBuf, code)))
      })
    })

    let finalText = ''
    if (existsSync(outputFile)) {
      finalText = readFileSync(outputFile, { encoding: 'utf8' }).trim()
    }
    if (!finalText) {
      finalText = options.onTokenUsage && options.jsonEvents
        ? stdout.split(/\r?\n/).flatMap(line => {
          try { const e = JSON.parse(line); return e.type === 'item.completed' && e.item?.type === 'agent_message' && typeof e.item.text === 'string' ? [e.item.text] : [] } catch { return [] }
        }).at(-1) ?? ''
        : extractFinalFromStdout(stdout)
    }

    logger.info('codex.exec.done', {
      cwd: options.cwd,
      threadId: options.threadId ?? null,
      durationMs: Date.now() - started,
      resultChars: finalText.length,
      status: finalText ? 'ok' : 'empty',
    })

    return finalText
  } catch (error) {
    logger.error('codex.exec.error', {
      cwd: options.cwd,
      threadId: options.threadId ?? null,
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  } finally {
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

const CODEX_NOISE_LINE_RE =
  /^(?:Reading prompt from stdin|OpenAI Codex v|-{4,}|workdir:|model:|provider:|approval:|sandbox:|reasoning |session id:|WARNING:|-\s+To (?:review|change|disable)|\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+(?:ERROR|WARN|INFO)\s+codex_skills_extension::)/i

/**
 * Extrai a causa real de erro do `stderr` do `codex exec` sem vazar o prompt inteiro
 * (que o Codex CLI ecoa no stderr em modo não-JSON) nem avisos locais de skills/permissões.
 */
export function formatCodexCliError(stderr: string, code: number | null): string {
  const lines = stderr
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const explicitErrors = lines
    .filter((line) => /^ERROR:\s*/i.test(line))
    .map((line) => line.replace(/^ERROR:\s*/i, '').trim())
    .filter(Boolean)

  const diagnosticPool = explicitErrors.length > 0 ? explicitErrors.join('\n') : stderr

  if (/you['’]ve hit your usage limit|usage limit|rate.?limit|quota exceeded|too many requests|\b429\b/i.test(diagnosticPool)) {
    const retryAt = /try again (?:at|in) ([^.\n]+)/i.exec(diagnosticPool)?.[1]?.trim()
    return retryAt
      ? `O Codex atingiu o limite de uso da sua conta. Tente novamente às ${retryAt} ou troque para outro provedor (Claude ou Antigravity).`
      : 'O Codex atingiu o limite de uso da sua conta. Aguarde a renovação da cota ou troque para outro provedor (Claude ou Antigravity).'
  }

  if (/not logged in|unauthorized|invalid api key|authentication failed|\b401\b/i.test(diagnosticPool)) {
    return 'A sessão do Codex expirou ou não está autenticada. Reconecte o Codex em Configurações.'
  }

  if (explicitErrors.length > 0) {
    const unique = [...new Set(explicitErrors)]
    return unique.join(' | ').slice(0, 400)
  }

  // Sem linha `ERROR:` explícita: ignore o banner e o eco do prompt (`user\n...`)
  const userEchoAt = lines.findIndex((line) => line === 'user')
  const tailLines = (userEchoAt >= 0 ? lines.slice(0, userEchoAt) : lines).filter(
    (line) => !CODEX_NOISE_LINE_RE.test(line),
  )
  const meaningful = tailLines.at(-1)
  if (meaningful) return meaningful.slice(0, 400)

  return `Codex encerrou com código ${code} (resposta incompleta).`
}

function extractFinalFromStdout(stdout: string): string {
  const trimmed = stdout.trim()
  if (!trimmed) return ''
  // Quando --json não é usado, o stdout pode misturar logs; preferir bloco longo final.
  const lines = trimmed.split(/\r?\n/)
  const meaningful = lines.filter((l) => l.trim() && !/^\s*\[/.test(l))
  return meaningful.join('\n').trim() || trimmed
}

async function runAppServerTurn(options: {
  binaryPath: string
  prompt: string
  cwd: string
  model?: string
  reasoningEffort?: string
  onChunk?: (text: string) => void
  signal?: AbortSignal
}): Promise<string> {
  return new Promise((resolve, reject) => {
    const handle = silentProcessManager.spawnManaged({
      command: options.binaryPath,
      args: ['app-server'],
      cwd: options.cwd,
      env: buildSanitizedAgentCliEnv(process.env, {
        preservePatterns: [/^CODEX_/i, /^OPENAI_/i],
        stripExactCaseInsensitive: ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY'],
      }),
      stdio: ['pipe', 'pipe', 'pipe'],
      category: 'codex',
      label: 'Codex App Server Turn',
      agentOrService: 'Codex CLI',
      stageLabel: 'Executando turno Codex em segundo plano...',
    })
    const child = handle.child as ChildProcessWithoutNullStreams

    let buffer = ''
    let finalText = ''
    let settled = false
    let appServerTimer: ReturnType<typeof setTimeout> | null = null

    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      if (appServerTimer) {
        clearTimeout(appServerTimer)
        appServerTimer = null
      }
      options.signal?.removeEventListener('abort', onAbort)
      killProcessTreeSilently(child.pid, child)
      if (err) reject(err)
      else resolve(finalText.trim())
    }

    const onAbort = () => finish(new Error('Geração cancelada.'))
    options.signal?.addEventListener('abort', onAbort, { once: true })

    const send = (payload: unknown) => {
      child.stdin.write(`${JSON.stringify(payload)}\n`)
    }

    const threadId = randomUUID()
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'atlas-studio', version: '1.0.0' } },
    })
    send({
      jsonrpc: '2.0',
      id: 2,
      method: 'thread/start',
      params: { threadId, cwd: options.cwd },
    })
    send({
      jsonrpc: '2.0',
      id: 3,
      method: 'turn/start',
      params: {
        threadId,
        input: [{ type: 'text', text: options.prompt }],
        model: isLikelyCodexModel(options.model) ? options.model : undefined,
        reasoning_effort: options.reasoningEffort?.trim() || undefined,
      },
    })

    child.stdout.on('data', (buf: Buffer) => {
      buffer += buf.toString('utf8')
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const msg = JSON.parse(line) as {
            method?: string
            params?: { delta?: string; text?: string; item?: { text?: string } }
            result?: { text?: string; message?: string }
            error?: { message?: string }
          }

          if (msg.error?.message) {
            finish(new Error(msg.error.message))
            return
          }

          const delta =
            msg.params?.delta ??
            msg.params?.text ??
            msg.params?.item?.text ??
            msg.result?.text ??
            msg.result?.message

          if (typeof delta === 'string' && delta.length > 0) {
            finalText += delta
            options.onChunk?.(delta)
          }

          if (msg.method === 'turn/completed' || msg.method === 'turn/complete') {
            finish()
          }
        } catch {
          finalText += `${line}\n`
          options.onChunk?.(line)
        }
      }
    })

    child.stderr.on('data', () => undefined)
    child.on('error', (err) => finish(err))
    child.on('close', (code) => {
      if (settled) return
      if (code === 0 && finalText.trim()) finish()
      else finish(new Error(`Codex app-server encerrou com código ${code} antes da conclusão do turno.`))
    })

    appServerTimer = setTimeout(() => {
      if (!settled) {
        finish(new Error('Timeout aguardando conclusão do turno no Codex (resposta parcial descartada).'))
      }
    }, 1000 * 60 * 20)
  })
}

async function runCapture(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const res = await silentProcessManager.runManaged({
    command,
    args,
    timeoutMs,
    category: 'codex',
    label: `Codex Probe (${args[0] || command})`,
    agentOrService: 'Codex CLI',
    trackInMonitor: false,
  })
  return { code: res.code, stdout: res.stdout, stderr: res.stderr }
}
