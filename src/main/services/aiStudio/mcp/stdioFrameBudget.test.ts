import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { AtlasToolsExecutor } from '../AtlasToolsExecutor'
import type { CreativeMcpExtensionProvider } from '../../creativeEngine/CreativeToolkitService'
import { startAtlasCentralBroker, type RunningCentralBroker } from './atlasCentralBroker'
import { AtlasMcpStdioServer } from './atlasMcpStdioServer'
import {
  attachBrokerStdioProxy,
  DEFAULT_MAX_STDIO_JSONRPC_LINE_BYTES,
  serializeBoundedStdioJsonRpcLine,
} from './stdioProxy'

describe('MCP stdio JSON-RPC frame budget & data URL protection', () => {
  const brokers: RunningCentralBroker[] = []

  afterEach(async () => {
    while (brokers.length > 0) {
      const b = brokers.pop()
      if (b) await b.close()
    }
  })

  it('sanitiza data URLs inline de imagem em AtlasMcpStdioServer.handleMessage preservando mcpImages', async () => {
    const giantDataUrl = `data:image/png;base64,${'A'.repeat(20_000)}`
    const mockExt: CreativeMcpExtensionProvider = {
      listDescriptors: () => [
        {
          name: 'mock_preview_leak',
          description: 'Mock tool leaking inline base64 data URL',
          readOnly: true,
          paidExternal: false,
          inputJsonSchema: { type: 'object', properties: {} },
        },
      ],
      canHandle: (name) => name === 'mock_preview_leak',
      execute: async () => ({
        status: 'ok',
        requestId: 'req-leak-1',
        data: {
          items: [{ id: 'c1', previewUrl: giantDataUrl, previewFramePath: 'D:\\tmp\\preview.png' }],
        },
        mcpImages: [{ mimeType: 'image/jpeg', dataBase64: 'AAAA', label: 'small preview' }],
      }),
    }

    const server = new AtlasMcpStdioServer(new AtlasToolsExecutor(), { extensions: [mockExt] })
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'mock_preview_leak', arguments: {} },
    })

    expect(res).toBeTruthy()
    const resultObj = res?.result as {
      content: Array<{ type: string; text?: string; data?: string }>
      structuredContent: { data: { items: Array<{ previewUrl: string; previewFramePath: string }> } }
    }
    expect(resultObj.content[0]?.text).not.toContain('data:image/png;base64,AAAA')
    expect(resultObj.structuredContent.data.items[0]?.previewUrl).toContain('omitted')
    expect(resultObj.structuredContent.data.items[0]?.previewFramePath).toBe('D:\\tmp\\preview.png')
    expect(resultObj.content[1]).toEqual({ type: 'image', data: 'AAAA', mimeType: 'image/jpeg' })
  })

  it('deduplica structuredContent em frames stdio > 32 KiB, remove imagens excedentes e evita estouro de linha', () => {
    const smallPayload = {
      jsonrpc: '2.0',
      id: 'small-1',
      result: {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify({ status: 'ok', data: { ok: true } }) }],
        structuredContent: { status: 'ok', data: { ok: true } },
      },
    }
    const smallLine = serializeBoundedStdioJsonRpcLine(smallPayload)
    expect(JSON.parse(smallLine).result.structuredContent).toEqual({ status: 'ok', data: { ok: true } })

    const mediumEnvelope = { status: 'ok', requestId: 'med-1', data: { notes: 'x'.repeat(45_000) } }
    const mediumPayload = {
      jsonrpc: '2.0',
      id: 'med-1',
      result: {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify(mediumEnvelope) }],
        structuredContent: mediumEnvelope,
      },
    }
    const mediumLine = serializeBoundedStdioJsonRpcLine(mediumPayload)
    const parsedMedium = JSON.parse(mediumLine) as { result: Record<string, unknown> }
    expect('structuredContent' in parsedMedium.result).toBe(false)
    expect(Buffer.byteLength(mediumLine, 'utf8')).toBeLessThan(60_000)

    const multiImagePayload = {
      jsonrpc: '2.0',
      id: 'img-1',
      result: {
        isError: false,
        content: [
          { type: 'text', text: JSON.stringify({ status: 'ok', data: { frames: ['a.jpg', 'b.jpg', 'c.jpg'] } }) },
          { type: 'image', mimeType: 'image/jpeg', data: 'B'.repeat(40_000) },
          { type: 'image', mimeType: 'image/jpeg', data: 'C'.repeat(40_000) },
          { type: 'image', mimeType: 'image/jpeg', data: 'D'.repeat(40_000) },
        ],
        structuredContent: { status: 'ok', data: { frames: ['a.jpg', 'b.jpg', 'c.jpg'] } },
      },
    }
    const boundedImgLine = serializeBoundedStdioJsonRpcLine(multiImagePayload, 95_000)
    expect(Buffer.byteLength(boundedImgLine, 'utf8')).toBeLessThanOrEqual(95_000)
    const parsedImg = JSON.parse(boundedImgLine) as {
      result: { isError: boolean; content: Array<{ type: string; text?: string }> }
    }
    expect(parsedImg.result.isError).toBe(false)
    expect(parsedImg.result.content.filter((b) => b.type === 'image').length).toBeLessThan(3)
    expect(parsedImg.result.content.some((b) => b.type === 'text' && b.text?.includes('mcpTransportNotice'))).toBe(true)

    const giantTextPayload = {
      jsonrpc: '2.0',
      id: 'giant-1',
      result: {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify({ status: 'ok', data: { blob: 'Z'.repeat(200_000) } }) }],
        structuredContent: { status: 'ok', data: { blob: 'Z'.repeat(200_000) } },
      },
    }
    const boundedGiantLine = serializeBoundedStdioJsonRpcLine(giantTextPayload, 80_000)
    expect(Buffer.byteLength(boundedGiantLine, 'utf8')).toBeLessThanOrEqual(80_000)
    const parsedGiant = JSON.parse(boundedGiantLine) as {
      id: string
      result: { isError: boolean; content: Array<{ type: string; text: string }> }
    }
    expect(parsedGiant.id).toBe('giant-1')
    expect(parsedGiant.result.isError).toBe(true)
    expect(parsedGiant.result.content[0]?.text).toContain('MCP_STDIO_FRAME_TOO_LARGE')
    expect(DEFAULT_MAX_STDIO_JSONRPC_LINE_BYTES).toBeLessThanOrEqual(1024 * 1024)
  })

  it('mantém a sessão stdio viva após ferramenta gigante para que chamadas paralelas e seguintes funcionem', async () => {
    const mockExt: CreativeMcpExtensionProvider = {
      listDescriptors: () => [
        {
          name: 'mock_huge_dump',
          description: 'Returns oversized response',
          readOnly: true,
          paidExternal: false,
          inputJsonSchema: { type: 'object', properties: {} },
        },
        {
          name: 'mock_healthy_tool',
          description: 'Returns small healthy response',
          readOnly: true,
          paidExternal: false,
          inputJsonSchema: { type: 'object', properties: {} },
        },
      ],
      canHandle: (name) => name === 'mock_huge_dump' || name === 'mock_healthy_tool',
      execute: async (name) => {
        if (name === 'mock_huge_dump') {
          return {
            status: 'ok',
            requestId: 'huge-1',
            data: { giantDump: 'Q'.repeat(300_000) },
          }
        }
        return {
          status: 'ok',
          requestId: 'healthy-1',
          data: { alive: true },
        }
      },
    }

    const broker = await startAtlasCentralBroker({
      executor: new AtlasToolsExecutor(),
      extensions: [mockExt],
    })
    brokers.push(broker)
    const grant = broker.issueSessionToken('user-a', 'stdio-frame-cap-test')

    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const maxLineBytes = 100_000
    const lines: string[] = []
    let buf = ''
    stdout.setEncoding('utf8')
    stdout.on('data', (chunk: string) => {
      buf += chunk
      let idx = buf.indexOf('\n')
      while (idx >= 0) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        idx = buf.indexOf('\n')
        if (line) lines.push(line)
      }
    })

    const done = new Promise<void>((resolve) => {
      attachBrokerStdioProxy({
        brokerUrl: broker.url,
        brokerToken: grant.token,
        input: stdin,
        output: stdout,
        maxLineBytes,
        onEofDrained: () => resolve(),
      })
    })

    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'mock_huge_dump', arguments: {} } })}\n`)
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'mock_healthy_tool', arguments: {} } })}\n`)
    stdin.end()

    await done

    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(maxLineBytes)
    }
    const r1 = JSON.parse(lines[0]!) as { id: number; result: { isError: boolean; content: Array<{ text: string }> } }
    const r2 = JSON.parse(lines[1]!) as { id: number; result: { isError: boolean; content: Array<{ text: string }> } }
    expect(r1.id).toBe(1)
    expect(r1.result.isError).toBe(true)
    expect(r1.result.content[0]?.text).toContain('MCP_STDIO_FRAME_TOO_LARGE')
    expect(r2.id).toBe(2)
    expect(r2.result.isError).toBe(false)
    expect(r2.result.content[0]?.text).toContain('"alive":true')
  })
})
