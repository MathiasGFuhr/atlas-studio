/**
 * Cliente S3 compatível RunPod: inventário e upload explícito de modelos.
 */

import { createHash } from 'node:crypto'
import type { FileHandle } from 'node:fs/promises'
import type { RunpodS3Object } from '../../../../shared/runpodS3'
import { runpodS3EndpointForDataCenter } from '../../../../shared/runpodS3'
import { signAwsV4Request } from './awsSigV4'

export type RunpodS3Credentials = {
  accessKeyId: string
  secretAccessKey: string
}

export type RunpodS3ClientOptions = {
  credentials: RunpodS3Credentials
  dataCenterId: string
  volumeId: string
  fetchFn?: typeof fetch
  timeoutMs?: number
}

function parseListObjectsXml(xml: string): {
  objects: RunpodS3Object[]
  isTruncated: boolean
  nextContinuationToken: string | null
} {
  const objects: RunpodS3Object[] = []
  const contentsRe = /<Contents>([\s\S]*?)<\/Contents>/g
  let match: RegExpExecArray | null
  while ((match = contentsRe.exec(xml))) {
    const block = match[1] ?? ''
    const key = block.match(/<Key>([\s\S]*?)<\/Key>/)?.[1] ?? ''
    const sizeRaw = block.match(/<Size>([\s\S]*?)<\/Size>/)?.[1]?.trim() ?? '0'
    if (!key) continue
    objects.push({ key: decodeXml(key), sizeBytes: Number(sizeRaw) || 0 })
  }
  const isTruncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml)
  const nextContinuationToken =
    xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/)?.[1]?.trim() ?? null
  return {
    objects,
    isTruncated,
    nextContinuationToken: nextContinuationToken ? decodeXml(nextContinuationToken) : null,
  }
}

function decodeXml(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|apos|#39|#\d+|#x[0-9a-fA-F]+);/g, entity => {
    const named: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'" }
    if (named[entity]) return named[entity]!
    const cp = entity.startsWith('&#x') ? parseInt(entity.slice(3, -1), 16) : Number(entity.slice(2, -1))
    return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : entity
  })
}

export class RunpodS3Client {
  private readonly credentials: RunpodS3Credentials
  private readonly dataCenterId: string
  private readonly volumeId: string
  private readonly fetchFn: typeof fetch
  private readonly timeoutMs: number
  private readonly endpoint: string
  private readonly host: string

  constructor(options: RunpodS3ClientOptions) {
    const accessKeyId = options.credentials.accessKeyId.trim()
    const secretAccessKey = options.credentials.secretAccessKey.trim()
    if (!accessKeyId || !secretAccessKey) {
      throw new Error('Informe as credenciais S3 do Runpod (Access Key + Secret).')
    }
    const endpoint = runpodS3EndpointForDataCenter(options.dataCenterId)
    if (!endpoint) {
      throw new Error(
        `Datacenter ${options.dataCenterId} sem endpoint S3 conhecido na documentação Runpod.`,
      )
    }
    const volumeId = options.volumeId.trim()
    if (!volumeId) throw new Error('Informe o ID do Network Volume.')

    this.credentials = { accessKeyId, secretAccessKey }
    this.dataCenterId = options.dataCenterId.trim()
    this.volumeId = volumeId
    this.fetchFn = options.fetchFn ?? fetch
    this.timeoutMs = options.timeoutMs ?? 60_000
    this.endpoint = endpoint.replace(/\/+$/, '')
    this.host = new URL(this.endpoint).host
  }

  get endpointUrl(): string {
    return this.endpoint
  }

  /** Lista todos os objetos (paginado). Somente leitura. */
  async listAllObjects(prefix = '', signal?: AbortSignal): Promise<RunpodS3Object[]> {
    const out: RunpodS3Object[] = []
    let token: string | null = null
    for (let page = 0; page < 50; page += 1) {
      const batch = await this.listObjectsPage(prefix, token, signal)
      out.push(...batch.objects)
      if (!batch.isTruncated) return out
      if (!batch.nextContinuationToken || batch.nextContinuationToken === token) throw new Error('Inventário S3 incompleto; nenhuma transferência iniciada.')
      token = batch.nextContinuationToken
    }
    throw new Error('Inventário S3 excedeu o limite seguro de páginas.')
  }

  async listObjectsPage(
    prefix = '',
    continuationToken: string | null = null,
    signal?: AbortSignal,
  ): Promise<{
    objects: RunpodS3Object[]
    isTruncated: boolean
    nextContinuationToken: string | null
  }> {
    const query: Record<string, string> = {
      'list-type': '2',
      'max-keys': '1000',
    }
    if (prefix) query.prefix = prefix
    if (continuationToken) query['continuation-token'] = continuationToken

    const signed = signAwsV4Request({
      method: 'GET',
      host: this.host,
      canonicalUri: `/${encodeURIComponent(this.volumeId).replace(/%2F/gi, '/')}`,
      query,
      region: this.dataCenterId,
      accessKeyId: this.credentials.accessKeyId,
      secretAccessKey: this.credentials.secretAccessKey,
    })

    const response = await this.fetchFn(signed.url, {
      method: 'GET',
      redirect: 'error',
      headers: signed.headers,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs),
    })
    const text = await response.text()
    if (!response.ok) {
      const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 180)
      throw new Error(
        `S3 ListObjects ${response.status}${snippet ? `: ${snippet}` : ''} (volume ${this.volumeId}).`,
      )
    }
    if (!/<ListBucketResult(?:\s|>)/.test(text)) throw new Error('Resposta S3 de inventário inválida.')
    return parseListObjectsXml(text)
  }
  /** Upload parts remain bounded in memory even for multi-gigabyte checkpoints. */
  async uploadModel(key: string, file: FileHandle, size: number, signal: AbortSignal, onBytes: (n: number) => void, beforeComplete: () => Promise<void>): Promise<void> {
    const partSize = Math.max(32 * 1024 * 1024, Math.ceil(size / 9999))
    const read = async (offset: number, length: number) => {
      const buffer = Buffer.allocUnsafe(length)
      let done = 0
      while (done < length) {
        signal.throwIfAborted()
        const result = await file.read(buffer, done, length - done, offset + done)
        if (!result.bytesRead) throw new Error('O arquivo local mudou durante o envio.')
        done += result.bytesRead
      }
      return buffer
    }
    const ensureAbsent = async () => {
      if ((await this.listAllObjects(key, signal)).some(o => o.key === key)) throw new Error('O modelo já existe no destino; envio interrompido para evitar sobrescrita.')
    }
    await ensureAbsent()
    signal.throwIfAborted()
    if (size <= partSize) {
      const body = await read(0, size)
      await beforeComplete()
      await this.writeRequest('PUT', key, {}, body, signal, true)
      onBytes(size)
    } else {
      const initiated = await this.writeRequest('POST', key, { uploads: '' }, Buffer.alloc(0), signal)
      const xml = await initiated.text()
      const rawId = xml.match(/<UploadId>([\s\S]*?)<\/UploadId>/)?.[1]
      if (!rawId) throw new Error('RunPod não retornou o identificador do upload multipart.')
      const uploadId = decodeXml(rawId)
      const parts: string[] = []
      let completed = false
      try {
        for (let offset = 0, number = 1; offset < size; offset += partSize, number += 1) {
          const body = await read(offset, Math.min(partSize, size - offset))
          const query = { uploadId, partNumber: String(number) }
          let response: Response | undefined
          for (let attempt = 0; attempt < 3; attempt++) {
            signal.throwIfAborted()
            try { response = await this.writeRequest('PUT', key, query, body, signal); break }
            catch (error) { if (attempt === 2 || signal.aborted || (error instanceof S3HttpError && error.status < 500 && error.status !== 429)) throw error }
          }
          const etag = response?.headers.get('etag')
          if (!etag) throw new Error('RunPod não confirmou uma parte do modelo.')
          parts.push(`<Part><PartNumber>${number}</PartNumber><ETag>${escapeXml(etag)}</ETag></Part>`)
          onBytes(offset + body.length)
        }
        await beforeComplete()
        await ensureAbsent()
        const result = await this.writeRequest('POST', key, { uploadId }, Buffer.from(`<CompleteMultipartUpload>${parts.join('')}</CompleteMultipartUpload>`), signal, true)
        const resultText = await result.text()
        if (/<Error(?:\s|>)/.test(resultText) || !/<CompleteMultipartUploadResult(?:\s|>)/.test(resultText)) throw new Error('O volume não confirmou a conclusão do upload.')
        completed = true
      } finally {
        if (!completed) {
          try { await this.writeRequest('DELETE', key, { uploadId }, Buffer.alloc(0)) } catch { /* never delete an existing object */ }
        }
      }
    }
    const uploaded = (await this.listAllObjects(key)).find(o => o.key === key)
    if (!uploaded || uploaded.sizeBytes !== size) throw new Error('O tamanho do modelo no volume não foi confirmado. Verifique o inventário.')
  }

  private async writeRequest(method: 'PUT' | 'POST' | 'DELETE', key: string, query: Record<string, string>, body: Buffer, signal?: AbortSignal, ifNoneMatch = false): Promise<Response> {
    const encode = (v: string) => encodeURIComponent(v).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    const canonicalUri = '/' + encode(this.volumeId) + '/' + key.split('/').map(encode).join('/')
    const signed = signAwsV4Request({ method, host: this.host, canonicalUri, query, region: this.dataCenterId,
      accessKeyId: this.credentials.accessKeyId, secretAccessKey: this.credentials.secretAccessKey,
      payloadHash: createHash('sha256').update(body).digest('hex'), ifNoneMatch })
    const timeout = AbortSignal.timeout(Math.max(this.timeoutMs, query.uploadId && method === 'POST' ? 30 * 60_000 : 5 * 60_000))
    const response = await this.fetchFn(signed.url, { method, headers: signed.headers, redirect: 'error',
      ...(method !== 'DELETE' ? { body: body as unknown as NonNullable<Parameters<typeof fetch>[1]>["body"] } : {}),
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout })
    if (!response.ok) throw new S3HttpError(response.status)
    return response
  }

}


class S3HttpError extends Error {
  constructor(readonly status: number) { super(`RunPod S3 recusou a transferência (HTTP ${status}). Nenhum arquivo existente será substituído intencionalmente.`) }
}
function escapeXml(s: string) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }
