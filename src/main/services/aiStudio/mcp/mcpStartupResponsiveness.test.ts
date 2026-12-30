import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AtlasToolsExecutor } from '../AtlasToolsExecutor'
import { withSerializedDbMutation } from '../dbMutationSerializer'
import type { CreativeMcpExtensionProvider } from '../../creativeEngine/CreativeToolkitService'
import {
  forwardRpcToCentralBroker,
  startAtlasCentralBroker,
  type RunningCentralBroker,
} from './atlasCentralBroker'

describe('MCP startup responsiveness & lightweight stdio proxy', () => {
  const brokers: RunningCentralBroker[] = []

  afterEach(async () => {
    while (brokers.length > 0) {
      const b = brokers.pop()
      if (b) await b.close()
    }
  })

  it('responds to initialize, ping, and tools/list immediately even while a serialized DB mutation is in flight', async () => {
    const broker = await startAtlasCentralBroker({ executor: new AtlasToolsExecutor() })
    brokers.push(broker)
    const grant = broker.issueSessionToken('user-a', 'handshake-test')

    let releaseMutation!: () => void
    const mutationStarted = new Promise<void>((resolve) => {
      void withSerializedDbMutation(
        async () => {
          resolve()
          await new Promise<void>((r) => {
            releaseMutation = r
          })
        },
        { flush: false },
      )
    })
    await mutationStarted

    try {
      const startedAt = Date.now()
      const [initRes, pingRes, listRes] = await Promise.all([
        forwardRpcToCentralBroker({
          brokerUrl: broker.url,
          brokerToken: grant.token,
          timeoutMs: 600,
          request: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
        }),
        forwardRpcToCentralBroker({
          brokerUrl: broker.url,
          brokerToken: grant.token,
          timeoutMs: 600,
          request: { jsonrpc: '2.0', id: 2, method: 'ping' },
        }),
        forwardRpcToCentralBroker({
          brokerUrl: broker.url,
          brokerToken: grant.token,
          timeoutMs: 600,
          request: { jsonrpc: '2.0', id: 3, method: 'tools/list' },
        }),
      ])
      const elapsedMs = Date.now() - startedAt
      expect(elapsedMs).toBeLessThan(400)
      expect(initRes.error).toBeUndefined()
      expect((initRes.result as { serverInfo?: { name?: string } })?.serverInfo?.name).toBe('atlas-ai-studio-mcp')
      expect(pingRes.error).toBeUndefined()
      expect(listRes.error).toBeUndefined()
      expect(Array.isArray((listRes.result as { tools?: unknown[] })?.tools)).toBe(true)
    } finally {
      releaseMutation()
    }
  })

  it('does not block MCP handshakes or read-only tools while render_remotion_video is rendering', async () => {
    let releaseRender!: () => void
    let markRenderStarted!: () => void
    const renderStarted = new Promise<void>((resolve) => {
      markRenderStarted = resolve
    })

    const mockExtension: CreativeMcpExtensionProvider = {
      listDescriptors: () => [
        {
          name: 'render_remotion_video',
          description: 'Mock slow Remotion render',
          readOnly: false,
          paidExternal: false,
          inputJsonSchema: { type: 'object', properties: {} },
        },
        {
          name: 'discover_tools',
          description: 'Mock fast read-only discovery',
          readOnly: true,
          paidExternal: false,
          inputJsonSchema: { type: 'object', properties: {} },
        },
      ],
      canHandle: (toolName) => toolName === 'render_remotion_video' || toolName === 'discover_tools',
      execute: async (toolName) => {
        if (toolName === 'render_remotion_video') {
          markRenderStarted()
          await new Promise<void>((resolve) => {
            releaseRender = resolve
          })
          return { status: 'ok', requestId: 'remotion-ok', data: { rendered: true } }
        }
        return { status: 'ok', requestId: 'discover-ok', data: { tools: ['render_remotion_video'] } }
      },
    }

    const broker = await startAtlasCentralBroker({
      executor: new AtlasToolsExecutor(),
      extensions: [mockExtension],
    })
    brokers.push(broker)
    const grantA = broker.issueSessionToken('user-a', 'session-remotion')
    const grantB = broker.issueSessionToken('user-a', 'session-new-chat')

    const renderPromise = forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: grantA.token,
      timeoutMs: 5_000,
      request: {
        jsonrpc: '2.0',
        id: 'rem-1',
        method: 'tools/call',
        params: { name: 'render_remotion_video', arguments: {} },
      },
    })

    await renderStarted

    try {
      const startedAt = Date.now()
      const [initRes, listRes, readRes] = await Promise.all([
        forwardRpcToCentralBroker({
          brokerUrl: broker.url,
          brokerToken: grantB.token,
          timeoutMs: 600,
          request: { jsonrpc: '2.0', id: 'b-init', method: 'initialize' },
        }),
        forwardRpcToCentralBroker({
          brokerUrl: broker.url,
          brokerToken: grantB.token,
          timeoutMs: 600,
          request: { jsonrpc: '2.0', id: 'b-list', method: 'tools/list' },
        }),
        forwardRpcToCentralBroker({
          brokerUrl: broker.url,
          brokerToken: grantB.token,
          timeoutMs: 600,
          request: {
            jsonrpc: '2.0',
            id: 'b-read',
            method: 'tools/call',
            params: { name: 'discover_tools', arguments: {} },
          },
        }),
      ])
      expect(Date.now() - startedAt).toBeLessThan(400)
      expect(initRes.error).toBeUndefined()
      expect(listRes.error).toBeUndefined()
      expect(readRes.error).toBeUndefined()
      expect(broker.getMetrics().activeExternalOperationsCount).toBeGreaterThanOrEqual(1)
    } finally {
      releaseRender()
    }

    const renderRes = await renderPromise
    expect(renderRes.error).toBeUndefined()
    expect(broker.getMetrics().nonBlockingExternalOperations).toBeGreaterThanOrEqual(1)
  })

  it('allows nested withSerializedDbMutation calls without deadlocking', async () => {
    const result = await Promise.race([
      withSerializedDbMutation(
        async () => withSerializedDbMutation(() => 'nested-ok', { flush: false }),
        { flush: false },
      ),
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error('withSerializedDbMutation deadlocked on nested call')), 500),
      ),
    ])
    expect(result).toBe('nested-ok')
  })

  it('ships a lightweight stdio entry bundle (< 64 KB) that handshakes fast and exits cleanly on stdin EOF', async () => {
    const bundlePath = path.resolve(process.cwd(), 'dist-electron', 'atlas-ai-studio-mcp.mjs')
    expect(fs.existsSync(bundlePath)).toBe(true)
    const sizeBytes = fs.statSync(bundlePath).size
    expect(sizeBytes).toBeLessThan(64 * 1024)

    const broker = await startAtlasCentralBroker({ executor: new AtlasToolsExecutor() })
    brokers.push(broker)
    const grant = broker.issueSessionToken('user-a', 'stdio-lite-test')

    const child = spawn(process.execPath, [bundlePath, '--stdio'], {
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        ATLAS_BROKER_URL: broker.url,
        ATLAS_BROKER_TOKEN: grant.token,
        ATLAS_USER_DATA_DIR: os.tmpdir(),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    const responses: Array<Record<string, unknown>> = []
    let stdoutBuf = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdoutBuf += chunk
      let idx = stdoutBuf.indexOf('\n')
      while (idx >= 0) {
        const line = stdoutBuf.slice(0, idx).trim()
        stdoutBuf = stdoutBuf.slice(idx + 1)
        idx = stdoutBuf.indexOf('\n')
        if (!line) continue
        responses.push(JSON.parse(line) as Record<string, unknown>)
      }
    })

    const exitPromise = new Promise<number | null>((resolve) => {
      child.once('close', (code) => resolve(code))
    })

    const send = (obj: unknown) => child.stdin.write(`${JSON.stringify(obj)}\n`, 'utf8')
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    send({ jsonrpc: '2.0', id: 3, method: 'ping' })
    child.stdin.end()

    const exitCode = await Promise.race([
      exitPromise,
      new Promise<number | null>((_, reject) =>
        setTimeout(() => {
          child.kill('SIGTERM')
          reject(new Error('Lightweight stdio proxy did not exit cleanly after stdin EOF'))
        }, 4_000),
      ),
    ])

    expect(exitCode).toBe(0)
    expect(responses.map((r) => r.id)).toEqual([1, 2, 3])
  })
})
