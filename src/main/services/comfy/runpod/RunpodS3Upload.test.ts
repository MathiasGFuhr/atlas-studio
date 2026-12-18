import { describe, it, expect, vi } from 'vitest'
import type { FileHandle } from 'node:fs/promises'
import { RunpodS3Client } from './RunpodS3Client'

function fakeFile(): FileHandle {
  return { read: async (b: Buffer, offset: number, length: number) => { b.fill(9, offset, offset + length); return { bytesRead: length, buffer: b } } } as unknown as FileHandle
}
function list(key?: string, size = 0) {
  return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${key ? `<Contents><Key>${key}</Key><Size>${size}</Size></Contents>` : ''}</ListBucketResult>`)
}
function client(fetchFn: typeof fetch) { return new RunpodS3Client({ credentials: { accessKeyId: 'test', secretAccessKey: 'secret' }, volumeId: 'volume', dataCenterId: 'US-KS-2', fetchFn }) }
const key = 'runpod-slim/ComfyUI/models/checkpoints/a.safetensors'
describe('RunPod explicit model upload', () => {
  it('skips existing files without a write', async () => {
    const f = vi.fn(async () => list(key, 1))
    await expect(client(f as typeof fetch).uploadModel(key, fakeFile(), 1, new AbortController().signal, () => {}, async () => {})).rejects.toThrow('já existe')
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('signs a conditional small PUT and verifies remote size', async () => {
    const f = vi.fn(async (_url, opt) => opt.method === 'GET' ? (f.mock.calls.length === 1 ? list() : list(key, 7)) : new Response(''))
    const progress = vi.fn()
    await client(f as typeof fetch).uploadModel(key, fakeFile(), 7, new AbortController().signal, progress, async () => {})
    expect(f.mock.calls[1]?.[1]?.headers['If-None-Match']).toBe('*')
    expect(f.mock.calls[1]?.[1].headers.Authorization).toContain('if-none-match')
    expect(progress).toHaveBeenCalledWith(7)
  })
  it('streams multipart with bounded parts, confirms completion, and verifies size', async () => {
    const size = 33 * 1024 * 1024
    let completed = false
    const f = vi.fn(async (url: string, opt: NonNullable<Parameters<typeof fetch>[1]>) => {
      if (opt.method === 'GET') return completed ? list(key, size) : list()
      if (url.includes('uploads=')) return new Response('<InitiateMultipartUploadResult><UploadId>up&amp;id</UploadId></InitiateMultipartUploadResult>')
      if (opt.method === 'PUT') return new Response('', { headers: { etag: '"etag"' } })
      if (opt.method === 'POST') { completed = true; return new Response('<CompleteMultipartUploadResult/>'.replace('/>', '></CompleteMultipartUploadResult>')) }
      throw new Error('Unexpected request')
    })
    const progress = vi.fn()
    await client(f as typeof fetch).uploadModel(key, fakeFile(), size, new AbortController().signal, progress, async () => {})
    const parts = f.mock.calls.filter(([, o]) => o.method === 'PUT')
    expect(parts).toHaveLength(2)
    expect(parts[0]?.[0]).toContain('uploadId=up%26id')
    expect(progress).toHaveBeenLastCalledWith(size)
  })
  it('aborts only its own multipart session when the source changes', async () => {
    const size = 33 * 1024 * 1024
    const f = vi.fn(async (url: string, opt: NonNullable<Parameters<typeof fetch>[1]>) => {
      if (opt.method === 'GET') return list()
      if (url.includes('uploads=')) return new Response('<InitiateMultipartUploadResult><UploadId>own</UploadId></InitiateMultipartUploadResult>')
      if (opt.method === 'PUT') return new Response('', { headers: { etag: '"etag"' } })
      if (opt.method === 'DELETE') return new Response('')
      throw new Error('Unexpected request')
    })
    await expect(client(f as typeof fetch).uploadModel(key, fakeFile(), size, new AbortController().signal, () => {}, async () => { throw new Error('changed') })).rejects.toThrow('changed')
    expect(f.mock.calls.at(-1)?.[0]).toContain('uploadId=own')
    expect(f.mock.calls.at(-1)?.[1].method).toBe('DELETE')
  })
})
