import fs from 'node:fs'
import path from 'node:path'
import util from 'node:util'
import { flushDatabasePersist, initDatabase } from '../../../db/database'
import { getDatabasePath, getUserDataPath } from '../../../paths'
import { AtlasToolsExecutor } from '../AtlasToolsExecutor'
import {
  assertNoUncoordinatedCompetingDbOwner,
  forwardRpcToCentralBroker,
  startAtlasCentralBroker,
} from './atlasCentralBroker'
import { AtlasMcpStdioServer, type JsonRpcRequest } from './atlasMcpStdioServer'

function redirectConsoleToStderr(): void {
  const writeErr = (...args: unknown[]) => {
    process.stderr.write(`${util.format(...args)}\n`)
  }
  console.log = writeErr
  console.info = writeErr
  console.warn = writeErr
}

function createConfiguredMcpServer(auditTransportLabel?: string): AtlasMcpStdioServer {
  const auditPath = process.env.ATLAS_MCP_AUDIT_LOG_PATH?.trim() || ''
  if (auditPath) {
    fs.mkdirSync(path.dirname(auditPath), { recursive: true })
  }

  return new AtlasMcpStdioServer(new AtlasToolsExecutor(), {
    onAfterToolCall: () => {
      flushDatabasePersist()
    },
    onAuditEvent: (event) => {
      if (!auditPath) return
      try {
        const enriched = auditTransportLabel
          ? { ...event, transport: auditTransportLabel }
          : event
        fs.appendFileSync(auditPath, `${JSON.stringify(enriched)}\n`, 'utf8')
      } catch {
        /* ignore audit write failure */
      }
    },
  })
}

async function bootstrapIsolatedDatabase(): Promise<void> {
  redirectConsoleToStderr()
  const userDataDir = getUserDataPath()
  const workspaceRoot =
    process.env.ATLAS_WORKSPACE_ROOT?.trim() || path.join(userDataDir, 'workspace')
  fs.mkdirSync(workspaceRoot, { recursive: true })
  await initDatabase(workspaceRoot)
}

/**
 * Lock exclusivo em arquivo (`wx`) de fallback para chamadas standalone sem Broker Central ativo,
 * impedindo que dois processos independentes leiam/sobrescrevam `atlas-studio.db` simultaneamente.
 */
async function withCrossProcessDbFileLock<T>(fn: () => Promise<T>, timeoutMs = 15_000): Promise<T> {
  const dbPath = getDatabasePath()
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const lockPath = `${dbPath}.writer.lock`
  const deadline = Date.now() + timeoutMs
  let fd: number | null = null

  while (fd === null) {
    try {
      fd = fs.openSync(lockPath, 'wx')
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, acquiredAt: Date.now() }), 'utf8')
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code !== 'EEXIST') throw err
      // Limpa lock órfão de processo morto (> 20s ou PID inexistente)
      try {
        const meta = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: number; acquiredAt?: number }
        if (meta.pid) {
          try {
            process.kill(meta.pid, 0)
          } catch {
            fs.unlinkSync(lockPath)
            continue
          }
        } else if (meta.acquiredAt && Date.now() - meta.acquiredAt > 120_000) {
          fs.unlinkSync(lockPath)
          continue
        }
      } catch {
        /* wait and retry */
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timeout aguardando lock exclusivo do SQLite (${lockPath})`)
      }
      await new Promise((r) => setTimeout(r, 25))
    }
  }

  try {
    return await fn()
  } finally {
    try {
      fs.closeSync(fd)
    } catch {
      /* ignore */
    }
    try {
      fs.unlinkSync(lockPath)
    } catch {
      /* ignore */
    }
  }
}

export async function startAtlasMcpProcess(): Promise<() => void> {
  redirectConsoleToStderr()
  const brokerUrl = process.env.ATLAS_BROKER_URL?.trim() || ''
  const brokerToken = process.env.ATLAS_BROKER_TOKEN?.trim() || ''

  // Se houver Broker Central Single-Writer ativo, atua como proxy Stdio puro sem abrir instância duplicada do sql.js!
  if (brokerUrl && brokerToken) {
    process.stdin.setEncoding('utf8')
    process.stdin.resume()
    let buffer = ''
    let chain = Promise.resolve()

    const onData = (chunk: Buffer | string) => {
      buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      let idx = buffer.indexOf('\n')
      while (idx >= 0) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        idx = buffer.indexOf('\n')
        if (!line || line.startsWith('Content-Length:')) continue

        chain = chain.then(async () => {
          let parsed: JsonRpcRequest
          try {
            parsed = JSON.parse(line) as JsonRpcRequest
          } catch {
            process.stdout.write(
              `${JSON.stringify({
                jsonrpc: '2.0',
                id: null,
                error: { code: -32700, message: 'Parse error' },
              })}\n`,
            )
            return
          }
          if (parsed.id === undefined) return
          try {
            const res = await forwardRpcToCentralBroker({
              brokerUrl,
              brokerToken,
              request: parsed,
            })
            process.stdout.write(`${JSON.stringify(res)}\n`)
          } catch (err) {
            process.stdout.write(
              `${JSON.stringify({
                jsonrpc: '2.0',
                id: parsed.id ?? null,
                error: {
                  code: -32603,
                  message: err instanceof Error ? err.message : String(err),
                },
              })}\n`,
            )
          }
        })
      }
    }
    process.stdin.on('data', onData)
    return () => {
      process.stdin.off('data', onData)
    }
  }

  assertNoUncoordinatedCompetingDbOwner(getDatabasePath())
  await bootstrapIsolatedDatabase()
  const server = createConfiguredMcpServer('mcp-stdio')

  process.stdin.setEncoding('utf8')
  process.stdin.resume()
  const detach = server.attachStreams(process.stdin, process.stdout)

  const onShutdown = () => {
    try {
      flushDatabasePersist()
    } catch {
      /* ignore */
    }
  }
  process.stdin.on('end', onShutdown)
  process.on('SIGTERM', () => {
    onShutdown()
    process.exit(0)
  })
  process.on('SIGINT', () => {
    onShutdown()
    process.exit(0)
  })

  return detach
}

export async function runSingleAtlasToolCliCall(argv: string[]): Promise<void> {
  redirectConsoleToStderr()
  const brokerUrl = process.env.ATLAS_BROKER_URL?.trim() || ''
  const brokerToken = process.env.ATLAS_BROKER_TOKEN?.trim() || ''

  const isList = argv.includes('--list-tools')
  const callIdx = argv.indexOf('--call')
  const toolName = callIdx >= 0 ? (argv[callIdx + 1] ?? '').trim() : ''

  if (!isList && !toolName) {
    throw new Error('Missing tool name after --call')
  }

  let parsedArgs: Record<string, unknown> = {}
  if (!isList) {
    const argsFileIdx = argv.indexOf('--args-file')
    const argsJsonIdx = argv.indexOf('--args')
    if (argsFileIdx >= 0 && argv[argsFileIdx + 1]) {
      parsedArgs = JSON.parse(fs.readFileSync(path.resolve(argv[argsFileIdx + 1]), 'utf8'))
    } else if (argsJsonIdx >= 0 && argv[argsJsonIdx + 1]) {
      parsedArgs = JSON.parse(argv[argsJsonIdx + 1])
    }
  }

  const rpcRequest: JsonRpcRequest = isList
    ? { jsonrpc: '2.0', id: `cli-list-${Date.now()}`, method: 'tools/list' }
    : {
        jsonrpc: '2.0',
        id: `cli-call-${Date.now()}`,
        method: 'tools/call',
        params: { name: toolName, arguments: parsedArgs },
      }

  // Modo recomendado de produção/concorrência: encaminha ao Escritor Central Single-Writer em 127.0.0.1!
  if (brokerUrl && brokerToken) {
    const response = await forwardRpcToCentralBroker({
      brokerUrl,
      brokerToken,
      request: rpcRequest,
    })
    process.stdout.write(`${JSON.stringify(response)}\n`)
    return
  }

  // Fallback standalone protegido por lock exclusivo cross-process no arquivo (bloqueado se Electron/Broker já for dono!)
  assertNoUncoordinatedCompetingDbOwner(getDatabasePath())
  await withCrossProcessDbFileLock(async () => {
    assertNoUncoordinatedCompetingDbOwner(getDatabasePath())
    await bootstrapIsolatedDatabase()
    const server = createConfiguredMcpServer('cli-locked-fallback')
    const response = await server.handleMessage(rpcRequest)
    flushDatabasePersist()
    process.stdout.write(`${JSON.stringify(response)}\n`)
  })
}

async function runStandaloneBrokerDaemon(argv: string[]): Promise<void> {
  assertNoUncoordinatedCompetingDbOwner(getDatabasePath())
  await bootstrapIsolatedDatabase()
  const userIdx = argv.indexOf('--auth-user')
  const authUser = userIdx >= 0 && argv[userIdx + 1] ? argv[userIdx + 1].trim() : 'local_default'
  const tokenIdx = argv.indexOf('--token')
  const fixedToken = tokenIdx >= 0 && argv[tokenIdx + 1] ? argv[tokenIdx + 1].trim() : `atk_${Date.now()}`
  const auditPath = process.env.ATLAS_MCP_AUDIT_LOG_PATH?.trim() || undefined

  const broker = await startAtlasCentralBroker({
    auditLogPath: auditPath,
    enforceSingleDbOwner: true,
    ownerKind: 'standalone_broker',
    dbPath: getDatabasePath(),
    initialGrants: [{ token: fixedToken, authenticatedUserId: authUser, label: 'daemon-default' }],
  })
  process.stdout.write(
    `${JSON.stringify({ ready: true, url: broker.url, port: broker.port, authenticatedUserId: authUser })}\n`,
  )

  const shutdown = () => {
    void broker.close().finally(() => process.exit(0))
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

if (process.argv.includes('--broker-daemon')) {
  void runStandaloneBrokerDaemon(process.argv).catch((err) => {
    process.stderr.write(
      `[atlas-broker-fatal] ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
    )
    process.exit(1)
  })
} else if (process.argv.includes('--stdio')) {
  void startAtlasMcpProcess().catch((err) => {
    process.stderr.write(
      `[atlas-mcp-fatal] ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
    )
    process.exit(1)
  })
} else if (process.argv.includes('--call') || process.argv.includes('--list-tools')) {
  void runSingleAtlasToolCliCall(process.argv).catch((err) => {
    process.stderr.write(
      `[atlas-mcp-cli-fatal] ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
    )
    process.exit(1)
  })
}
