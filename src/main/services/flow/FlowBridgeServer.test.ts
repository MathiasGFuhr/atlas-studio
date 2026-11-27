import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import type http from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { FlowBridgeServer } from './FlowBridgeServer'
import { moveDownloadedFileToProjectRoot } from './flowIngest'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
})

async function invoke(
  server: FlowBridgeServer,
  input: {
    method: 'GET' | 'POST' | 'OPTIONS'
    url: string
    headers?: Record<string, string>
    body?: string
  },
): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  const req = Readable.from(input.body ? [Buffer.from(input.body, 'utf8')] : []) as unknown as http.IncomingMessage
  req.method = input.method
  req.url = input.url
  req.headers = Object.fromEntries(
    Object.entries(input.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  )

  const headers: Record<string, string> = {}
  const chunks: Buffer[] = []
  let status = 200

  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value)
    },
    writeHead(code: number, hdrs?: Record<string, string>) {
      status = code
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          headers[k.toLowerCase()] = String(v)
        }
      }
      return this
    },
    write(chunk: string | Buffer) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      return true
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
      return this
    },
  } as unknown as http.ServerResponse

  await server.dispatchRequest(req, res)
  return { status, headers, body: Buffer.concat(chunks) }
}

describe('FlowBridgeServer', () => {
  it('protege endpoints com token, bloqueia origem externa, entrega ref autorizada e ingere download 4K na raiz do projeto', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-bridge-'))
    const projectDir = path.join(dir, 'projeto')
    const dlDir = path.join(dir, 'downloads')
    fs.mkdirSync(projectDir, { recursive: true })
    fs.mkdirSync(dlDir, { recursive: true })
    tempDirs.push(dir)

    const refFile = path.join(dir, 'cantor.png')
    fs.writeFileSync(refFile, Buffer.from('fake-png-bytes'))
    const dlFile = path.join(dlDir, 'flow-4k.png')
    fs.writeFileSync(dlFile, Buffer.from('4k-image-content'))

    const server = new FlowBridgeServer({
      port: 47821,
      token: 'secret-test-token',
      getActiveProjectId: () => 'proj-1',
      getSnapshot: () => ({
        projectId: 'proj-1',
        projectName: 'Música Teste',
        channelName: 'Cantor X',
        projectFolderPath: projectDir,
        folderExists: true,
        concurrency: 3,
        dispatchDelayMs: 4500,
        tags: [],
        scenes: [],
        savedSceneNumbers: [],
        updatedAt: new Date().toISOString(),
      }),
      isAllowedRefFile: (pid, p) => pid === 'proj-1' && p === refFile,
      onExtensionStatus: () => {},
      onIngest4k: ({ projectId, sceneNumber, tempFilePath, mimeType }) => {
        const moved = moveDownloadedFileToProjectRoot({
          tempFilePath,
          projectFolderPath: projectDir,
          sceneNumber,
          mimeType,
        })
        return {
          ok: true,
          projectId,
          sceneNumber,
          savedPath: moved.savedPath,
          replaced: moved.replaced,
        }
      },
    })

    // 1. Health responde sem token
    const health = await invoke(server, { method: 'GET', url: '/api/health' })
    expect(health.status).toBe(200)

    // 2. Origem web externa é rejeitada (403)
    const badOrigin = await invoke(server, {
      method: 'GET',
      url: '/api/snapshot',
      headers: { Origin: 'https://evil.example', 'X-Atlas-Token': 'secret-test-token' },
    })
    expect(badOrigin.status).toBe(403)

    // 3. Sem token retorna 401
    const noAuth = await invoke(server, { method: 'GET', url: '/api/snapshot' })
    expect(noAuth.status).toBe(401)

    // 4. Snapshot autenticado funciona
    const snap = await invoke(server, {
      method: 'GET',
      url: '/api/snapshot',
      headers: { Origin: 'chrome-extension://abcdef', 'X-Atlas-Token': 'secret-test-token' },
    })
    expect(snap.status).toBe(200)
    const snapJson = JSON.parse(snap.body.toString('utf8')) as {
      ok: boolean
      snapshot: { projectName: string }
    }
    expect(snapJson.snapshot.projectName).toBe('Música Teste')

    // 5. Ref não autorizada retorna 403, autorizada retorna bytes
    const badRef = await invoke(server, {
      method: 'GET',
      url: `/api/ref-file?projectId=proj-1&path=${encodeURIComponent(dlFile)}`,
      headers: { 'X-Atlas-Token': 'secret-test-token' },
    })
    expect(badRef.status).toBe(403)

    const okRef = await invoke(server, {
      method: 'GET',
      url: `/api/ref-file?projectId=proj-1&path=${encodeURIComponent(refFile)}`,
      headers: { 'X-Atlas-Token': 'secret-test-token' },
    })
    expect(okRef.status).toBe(200)
    expect(okRef.body.toString('utf8')).toBe('fake-png-bytes')

    // 6. Ingest 4K move o arquivo para raiz do projeto como 3.png
    const ingest = await invoke(server, {
      method: 'POST',
      url: '/api/ingest-4k',
      headers: { 'Content-Type': 'application/json', 'X-Atlas-Token': 'secret-test-token' },
      body: JSON.stringify({
        projectId: 'proj-1',
        sceneNumber: 3,
        tempFilePath: dlFile,
        mimeType: 'image/png',
      }),
    })
    expect(ingest.status).toBe(200)
    expect(fs.existsSync(path.join(projectDir, '3.png'))).toBe(true)
    expect(fs.existsSync(dlFile)).toBe(false)
  })
})
