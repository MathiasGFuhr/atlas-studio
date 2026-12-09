/**
 * Guardas centrais de segurança de rede (SSRF/redirects/limites) e contenção de caminhos
 * (traversal, symlink/junction, UNC, device paths, NTFS ADS) e sanitização de env para CLIs.
 *
 * Introduzido na etapa P00 / Gate G1 do Atlas Real Production Lab.
 */

import dns from 'node:dns'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

export interface PathContainmentResult {
  allowed: boolean
  resolvedPath: string
  reason: string | null
}

const WINDOWS_RESERVED_BASENAME_RX = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

const SENSITIVE_FILENAMES = new Set([
  '.env',
  'id_rsa',
  'id_ed25519',
  'id_dsa',
  'atlas-studio.db',
  'atlas-studio.db-wal',
  'atlas-studio.db-shm',
])

/**
 * Rejeita sintaxes de caminho perigosas no Windows/POSIX antes mesmo de tocar o filesystem:
 * - vazio / null byte
 * - device namespaces (`\\?\`, `\\.\`, `//?/`, `//./`)
 * - UNC shares (`\\server\share`, `//server/share`)
 * - NTFS Alternate Data Streams (`foo.mp4:secret`)
 * - nomes de dispositivos reservados do Windows (`CON`, `NUL`, `COM1`, etc.)
 */
export function hasDangerousPathSyntax(rawPath: string): string | null {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return 'Caminho vazio rejeitado.'
  }
  const trimmed = rawPath.trim()
  if (trimmed.includes('\0')) {
    return 'Caminho contendo byte nulo rejeitado.'
  }
  if (/^(\\\\[?.]\\|\/\/[?.]\/)/.test(trimmed)) {
    return 'Caminho de dispositivo Windows (\\\\?\\ ou \\\\.\\) bloqueado.'
  }
  if (/^(\\\\|\/\/)/.test(trimmed)) {
    return 'Caminho de rede UNC (\\\\servidor\\compartilhamento) bloqueado.'
  }

  // NTFS Alternate Data Streams: dois-pontos além do prefixo de letra de unidade (`C:`)
  const withoutDrive = /^[A-Za-z]:/.test(trimmed) ? trimmed.slice(2) : trimmed
  if (withoutDrive.includes(':')) {
    return 'Caminho com NTFS Alternate Data Stream (:) bloqueado.'
  }

  const segments = withoutDrive.split(/[\\/]+/).filter(Boolean)
  for (const seg of segments) {
    if (WINDOWS_RESERVED_BASENAME_RX.test(seg)) {
      return `Segmento de caminho reservado do Windows ("${seg}") bloqueado.`
    }
  }

  return null
}

function stripExtendedPrefix(p: string): string {
  if (process.platform === 'win32' && p.startsWith('\\\\?\\')) {
    return p.slice(4)
  }
  return p
}

function realpathNativeSafe(p: string): string {
  const fn = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native : fs.realpathSync
  return stripExtendedPrefix(fn(p))
}

/**
 * Resolve caminho absoluto canônico, seguindo symlinks/junctions reais.
 * Para caminhos ainda inexistentes (ex.: arquivos de saída), canonicaliza o ancestral existente
 * mais profundo e reconstrói os segmentos pendentes sem permitir escapes via `..`.
 */
export function resolveCanonicalPath(rawPath: string): string {
  const resolved = path.resolve(rawPath)
  try {
    return realpathNativeSafe(resolved)
  } catch {
    const trailingSegments: string[] = []
    let cursor = resolved
    for (let depth = 0; depth < 32; depth += 1) {
      const parent = path.dirname(cursor)
      if (parent === cursor) break
      trailingSegments.unshift(path.basename(cursor))
      cursor = parent
      if (fs.existsSync(cursor)) {
        try {
          return path.resolve(realpathNativeSafe(cursor), ...trailingSegments)
        } catch {
          return resolved
        }
      }
    }
    return resolved
  }
}

function normalizePathKey(p: string): string {
  const cleaned = path.resolve(p).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? cleaned.toLowerCase() : cleaned
}

export function isPathInsideCanonicalRoot(candidateCanonical: string, rootCanonical: string): boolean {
  const normCand = normalizePathKey(candidateCanonical)
  const normRoot = normalizePathKey(rootCanonical)
  if (normCand === normRoot) return true
  const rel = path.relative(normRoot, normCand)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/**
 * Valida estritamente se `targetPath` está contido em ao menos uma raiz confiável de `allowedRoots`,
 * bloqueando traversal (`..`), escapes por symlink/junction, UNC, device paths, ADS e arquivos sensíveis.
 */
export function validateContainedPath(
  targetPath: string,
  allowedRoots: string[],
  opts: { rejectSensitiveFilenames?: boolean } = {},
): PathContainmentResult {
  const syntaxError = hasDangerousPathSyntax(targetPath)
  if (syntaxError) {
    return { allowed: false, resolvedPath: '', reason: syntaxError }
  }

  const resolvedPath = resolveCanonicalPath(targetPath)

  if (opts.rejectSensitiveFilenames !== false) {
    const baseName = path.basename(resolvedPath).toLowerCase()
    if (
      SENSITIVE_FILENAMES.has(baseName) ||
      baseName.startsWith('.env.') ||
      baseName.endsWith('.pem') ||
      baseName.endsWith('.key')
    ) {
      return {
        allowed: false,
        resolvedPath,
        reason: `Acesso bloqueado ao arquivo sensível "${baseName}".`,
      }
    }
  }

  const validRoots = allowedRoots
    .filter((r): r is string => typeof r === 'string' && r.trim().length > 0 && !hasDangerousPathSyntax(r))
    .map((r) => resolveCanonicalPath(r))

  if (validRoots.length === 0) {
    return {
      allowed: false,
      resolvedPath,
      reason: 'Nenhuma raiz autorizada configurada para validação de caminho.',
    }
  }

  for (const root of validRoots) {
    if (isPathInsideCanonicalRoot(resolvedPath, root)) {
      return { allowed: true, resolvedPath, reason: null }
    }
  }

  return {
    allowed: false,
    resolvedPath,
    reason: `Caminho fora das raízes autorizadas: "${path.basename(resolvedPath)}".`,
  }
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const nums = parts.map((p) => {
    if (!/^\d{1,3}$/.test(p)) return Number.NaN
    return Number(p)
  })
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!]
}

function isPrivateIpv4Octets(o: [number, number, number, number]): boolean {
  const [a, b, c] = o
  if (a === 0) return true // 0.0.0.0/8
  if (a === 10) return true // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 CGNAT
  if (a === 127) return true // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true // IETF / TEST-NET-1
  if (a === 192 && b === 168) return true // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true // TEST-NET-3
  if (a >= 224) return true // multicast, reserved, broadcast
  return false
}

/**
 * Verifica se um endereço IPv4 ou IPv6 pertence a faixa privada, loopback, link-local,
 * metadata de nuvem, multicast ou reservada.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0]!.toLowerCase()
  const v4 = parseIpv4Octets(ip)
  if (v4) {
    return isPrivateIpv4Octets(v4)
  }

  if (net.isIP(ip) !== 6) {
    // Qualquer string inválida é tratada como não-pública por precaução (fail-closed)
    return true
  }

  if (ip === '::' || ip === '::1') return true

  // IPv4-mapped IPv6 em notação decimal (::ffff:127.0.0.1)
  const v4MappedDec = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (v4MappedDec) {
    const mapped = parseIpv4Octets(v4MappedDec[1]!)
    return mapped ? isPrivateIpv4Octets(mapped) : true
  }

  // IPv4-mapped IPv6 em notação hexadecimal (::ffff:7f00:1)
  const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip)
  if (v4MappedHex) {
    const hi = parseInt(v4MappedHex[1]!, 16)
    const lo = parseInt(v4MappedHex[2]!, 16)
    return isPrivateIpv4Octets([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff])
  }

  // IPv6 ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8), unspecified/loopback
  const firstGroup = ip.split(':')[0] || '0'
  const firstWord = parseInt(firstGroup, 16)
  if (Number.isNaN(firstWord)) return true
  if ((firstWord & 0xfe00) === 0xfc00) return true // fc00::/7 ULA
  if ((firstWord & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((firstWord & 0xff00) === 0xff00) return true // ff00::/8 multicast
  if (ip.startsWith('100::')) return true // discard-only
  if (ip.startsWith('2001:db8:')) return true // documentation

  return false
}

function isBlockedHostname(hostname: string): string | null {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  if (!host) return 'Hostname vazio.'
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host === 'metadata' ||
    host === 'metadata.google.internal' ||
    host === 'instance-data'
  ) {
    return `Hostname local/interno bloqueado contra SSRF ("${host}").`
  }

  // Literal IP (IPv4 ou IPv6)
  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      return `Endereço IP privado/loopback/metadata bloqueado contra SSRF ("${host}").`
    }
    return null
  }

  // Rejeita ofuscações numéricas/hexadecimais/octais de IPv4 (ex.: 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return `Hostname numérico ofuscado bloqueado contra SSRF ("${host}").`
  }
  const dotted = host.split('.')
  if (dotted.length <= 4 && dotted.every((part) => /^(0x[0-9a-f]+|0[0-7]*|\d+)$/i.test(part))) {
    return `Hostname IP ofuscado bloqueado contra SSRF ("${host}").`
  }

  // Hostnames sem ponto (ex.: intranet/docker service name)
  if (!host.includes('.')) {
    return `Hostname sem domínio público completo bloqueado contra SSRF ("${host}").`
  }

  return null
}

export interface SafeExternalUrlOptions {
  allowedProtocols?: string[]
  skipDnsLookup?: boolean
  dnsLookup?: (hostname: string) => Promise<string[]>
}

/**
 * Valida URL externa antes de efetuar download:
 * - exige HTTPS por padrão
 * - bloqueia credenciais embutidas na URL e portas não-padrão
 * - bloqueia localhost, domínios internos, IPs privados/loopback/metadata
 * - resolve DNS e bloqueia qualquer endereço resolvido privado/reservado (proteção contra DNS rebinding)
 */
export async function validateSafeExternalDownloadUrl(
  rawUrl: string,
  opts: SafeExternalUrlOptions = {},
): Promise<{ allowed: true; url: URL } | { allowed: false; reason: string }> {
  let parsed: URL
  try {
    parsed = new URL(String(rawUrl ?? '').trim())
  } catch {
    return { allowed: false, reason: 'URL de download inválida.' }
  }

  const allowedProtocols = opts.allowedProtocols ?? ['https:']
  if (!allowedProtocols.includes(parsed.protocol)) {
    return {
      allowed: false,
      reason: `Protocolo "${parsed.protocol}" bloqueado para download externo (permitido: ${allowedProtocols.join(', ')}).`,
    }
  }

  if (parsed.username || parsed.password) {
    return { allowed: false, reason: 'URL com credenciais embutidas bloqueada.' }
  }

  if (parsed.port && parsed.port !== '443') {
    return {
      allowed: false,
      reason: `Porta não-padrão "${parsed.port}" bloqueada para download de mídia externa.`,
    }
  }

  const hostBlock = isBlockedHostname(parsed.hostname)
  if (hostBlock) {
    return { allowed: false, reason: hostBlock }
  }

  const cleanHost = parsed.hostname.replace(/^\[|\]$/g, '')
  if (!opts.skipDnsLookup && net.isIP(cleanHost) === 0) {
    try {
      const addresses = opts.dnsLookup
        ? await opts.dnsLookup(cleanHost)
        : (await dns.promises.lookup(cleanHost, { all: true })).map((entry) => entry.address)
      if (!addresses.length) {
        return { allowed: false, reason: `Falha na resolução DNS para "${cleanHost}".` }
      }
      for (const addr of addresses) {
        if (isPrivateOrReservedIp(addr)) {
          return {
            allowed: false,
            reason: `SSRF bloqueado: "${cleanHost}" resolveu para endereço IP privado/reservado (${addr}).`,
          }
        }
      }
    } catch (err) {
      return {
        allowed: false,
        reason: `Falha na validação DNS de "${cleanHost}": ${err instanceof Error ? err.message : String(err)}`,
      }
    }
  }

  return { allowed: true, url: parsed }
}

export interface MinimalDownloadResponse {
  ok: boolean
  status: number
  headers?: { get: (name: string) => string | null } | Headers
  arrayBuffer: () => Promise<ArrayBuffer>
  body?: ReadableStream<Uint8Array> | null
}

export type MinimalDownloadFetch = (url: string, init?: RequestInit) => Promise<MinimalDownloadResponse>

export interface SafeDownloadBufferOptions extends SafeExternalUrlOptions {
  fetchImpl: MinimalDownloadFetch
  headers?: Record<string, string>
  maxBytes?: number
  timeoutMs?: number
  maxRedirects?: number
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/**
 * Efetua download HTTP(S) seguro com:
 * - validação SSRF na URL inicial e em cada redirecionamento (`redirect: 'manual'`)
 * - limite de saltos de redirecionamento (`maxRedirects`, padrão 5)
 * - timeout via `AbortController` + timer de segurança (`timeoutMs`, padrão 60s)
 * - teto rígido de tamanho em bytes via `Content-Length` e leitura controlada (`maxBytes`)
 */
export async function safeDownloadBuffer(
  rawUrl: string,
  opts: SafeDownloadBufferOptions,
): Promise<{ buffer: Buffer; finalUrl: string; status: number }> {
  const maxBytes = opts.maxBytes ?? 250 * 1024 * 1024
  const timeoutMs = opts.timeoutMs ?? 60_000
  const maxRedirects = opts.maxRedirects ?? 5

  let currentUrl = rawUrl
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const check = await validateSafeExternalDownloadUrl(currentUrl, opts)
    if (!check.allowed) {
      throw new Error(`SSRF_BLOCKED: ${check.reason}`)
    }

    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | null = null
    let timedOut = false
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        controller.abort()
        reject(new Error(`DOWNLOAD_TIMEOUT: Tempo limite de ${timeoutMs}ms excedido ao baixar mídia externa.`))
      }, timeoutMs)
    })

    try {
      const res = await Promise.race([
        opts.fetchImpl(check.url.toString(), {
          method: 'GET',
          headers: opts.headers,
          redirect: 'manual',
          signal: controller.signal,
        }),
        timeoutPromise,
      ])

      if (REDIRECT_STATUSES.has(res.status)) {
        if (hop >= maxRedirects) {
          throw new Error(`REDIRECT_LIMIT_EXCEEDED: Mais de ${maxRedirects} redirecionamentos no download externo.`)
        }
        const loc = res.headers?.get('location') ?? res.headers?.get('Location')
        if (!loc || !loc.trim()) {
          throw new Error(`REDIRECT_INVALID: Resposta HTTP ${res.status} sem cabeçalho Location.`)
        }
        currentUrl = new URL(loc.trim(), check.url).toString()
        continue
      }

      if (!res.ok) {
        throw new Error(`Falha ao baixar mídia licenciada (HTTP ${res.status}).`)
      }

      const contentLengthRaw = res.headers?.get('content-length') ?? res.headers?.get('Content-Length')
      if (contentLengthRaw !== null && contentLengthRaw !== undefined) {
        const declared = Number(contentLengthRaw)
        if (Number.isFinite(declared) && declared > maxBytes) {
          throw new Error(
            `DOWNLOAD_SIZE_LIMIT_EXCEEDED: Arquivo excede o limite de segurança (${declared} > ${maxBytes} bytes).`,
          )
        }
      }

      let buffer: Buffer
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader()
        const chunks: Buffer[] = []
        let total = 0
        try {
          for (;;) {
            if (timedOut) {
              throw new Error(`DOWNLOAD_TIMEOUT: Tempo limite de ${timeoutMs}ms excedido durante a leitura do stream.`)
            }
            const { done, value } = await Promise.race([reader.read(), timeoutPromise])
            if (done) break
            if (!value) continue
            total += value.byteLength
            if (total > maxBytes) {
              await reader.cancel('DOWNLOAD_SIZE_LIMIT_EXCEEDED').catch(() => undefined)
              throw new Error(
                `DOWNLOAD_SIZE_LIMIT_EXCEEDED: Stream excedeu o limite de segurança (${total} > ${maxBytes} bytes).`,
              )
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
          }
        } finally {
          reader.releaseLock()
        }
        buffer = Buffer.concat(chunks, total)
      } else {
        const ab = await Promise.race([res.arrayBuffer(), timeoutPromise])
        if (ab.byteLength > maxBytes) {
          throw new Error(
            `DOWNLOAD_SIZE_LIMIT_EXCEEDED: Arquivo excede o limite de segurança (${ab.byteLength} > ${maxBytes} bytes).`,
          )
        }
        buffer = Buffer.from(ab)
      }

      return { buffer, finalUrl: check.url.toString(), status: res.status }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  throw new Error(`REDIRECT_LIMIT_EXCEEDED: Mais de ${maxRedirects} redirecionamentos no download externo.`)
}

const ALLOWED_VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv'])
const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp'])

/**
 * Sanitiza a extensão extraída de uma URL ou caminho contra allowlist estrita de mídias.
 */
export function sanitizeMediaExtension(rawUrlOrPath: string, mediaKind: 'video' | 'image'): string {
  const fallback = mediaKind === 'video' ? '.mp4' : '.jpg'
  let pathPart = String(rawUrlOrPath ?? '').trim()
  try {
    if (/^https?:\/\//i.test(pathPart)) {
      pathPart = new URL(pathPart).pathname
    } else {
      pathPart = pathPart.split('?')[0] ?? ''
    }
  } catch {
    pathPart = pathPart.split('?')[0] ?? ''
  }
  const ext = path.extname(pathPart).toLowerCase()
  const allow = mediaKind === 'video' ? ALLOWED_VIDEO_EXTENSIONS : ALLOWED_IMAGE_EXTENSIONS
  return allow.has(ext) ? ext : fallback
}

const SENSITIVE_HOST_SECRET_PATTERNS: RegExp[] = [
  /RUNPOD/i,
  /PEXELS/i,
  /PIXABAY/i,
  /ELEVENLABS/i,
  /REPLICATE/i,
  /SUPABASE/i,
  /STRIPE/i,
  /AWS_SECRET|AWS_ACCESS_KEY|AWS_SESSION_TOKEN/i,
  /AZURE_.*(KEY|SECRET|TOKEN)/i,
  /HF_TOKEN|HUGGINGFACE/i,
  /GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN/i,
  /ATLAS_BROKER_TOKEN|ATLAS_FLOW_BRIDGE_TOKEN|FLOW_BRIDGE_TOKEN/i,
  /(^|_)(API_KEY|SECRET|SECRET_KEY|ACCESS_TOKEN|PRIVATE_KEY|PASSWORD|PASSWD|BEARER_TOKEN)$/i,
]

/**
 * Constrói ambiente sanitizado para subprocessos de CLIs de IA (Codex, Claude, Antigravity),
 * removendo segredos de terceiros/infraestrutura do host (`RUNPOD_API_KEY`, `PEXELS_API_KEY`, etc.)
 * e mantendo estritamente as variáveis necessárias ao provedor e ao escopo explícito da sessão.
 */
export function buildSanitizedAgentCliEnv(
  baseEnv: NodeJS.ProcessEnv,
  opts: {
    preservePatterns?: RegExp[]
    stripExactCaseInsensitive?: string[]
    extraEnv?: Record<string, string>
  } = {},
): NodeJS.ProcessEnv {
  const preserve = opts.preservePatterns ?? []
  const stripSet = new Set((opts.stripExactCaseInsensitive ?? []).map((k) => k.toLowerCase()))
  const clean: NodeJS.ProcessEnv = {}

  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue
    if (stripSet.has(key.toLowerCase())) continue
    const explicitlyPreserved = preserve.some((rx) => rx.test(key))
    if (!explicitlyPreserved && SENSITIVE_HOST_SECRET_PATTERNS.some((rx) => rx.test(key))) {
      continue
    }
    clean[key] = value
  }

  if (opts.extraEnv) {
    for (const [key, value] of Object.entries(opts.extraEnv)) {
      clean[key] = value
    }
  }

  return clean
}
