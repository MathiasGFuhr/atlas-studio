import { observeNeuralBrokerAdmission, observeNeuralBrokerGrant, observeNeuralBrokerRevocation } from '../../neural/NeuralBrokerEffectAudit'
import { trackEditorExecution } from '../../editor/EditorExecutionFence'
import type { DirectorToolExecutionRecord } from '../../../../shared/creativeEngine/sessionContracts'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { flushDatabasePersist, requestDatabasePersistSoon } from '../../../db/database'
import { getDatabasePath } from '../../../paths'
import { AtlasToolsExecutor, type ExecutionAuthContext } from '../AtlasToolsExecutor'
import {
  drainPendingDbMutations,
  getDbMutationSerializerMetrics,
  withSerializedDbMutation,
  withTrackedExternalWait,
} from '../dbMutationSerializer'
import {
  AtlasMcpStdioServer,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type McpAuditEvent,
} from './atlasMcpStdioServer'
import {
  defaultCreativeToolkitService,
  type CreativeMcpExtensionProvider,
} from '../../creativeEngine/CreativeToolkitService'
import { createCreativeRuntimeMcpExtension } from '../../creativeRuntime/CreativeRuntimeMcpExtension'
import { bindNeuralTimelineLock, isNeuralLockId, type BoundNeuralTimelineLock, type NeuralTimelineLockAdmission } from './neuralTimelineLockAdmission'

export interface BrokerSessionToolPolicy {
  /**
   * Lista positiva (allowlist) de ferramentas autorizadas nesta sessão.
   * Quando definida, adota default-deny em `tools/list` e `tools/call` e bloqueia ferramentas desconhecidas.
   */
  allowedTools?: string[]
  /** Lista explícita de nomes de ferramentas bloqueadas nesta sessão (aplicada em tools/list e tools/call). */
  deniedTools?: string[]
  /** Se false, bloqueia automaticamente qualquer ferramenta marcada com `paidExternal: true`. */
  allowPaidExternal?: boolean
  /** Motivo legível retornado quando uma chamada violar a política da sessão. */
  policyReason?: string
  /** Limite máximo de chamadas `tools/call` por sessão/turno (proteção contra loop infinito). */
  maxToolCalls?: number
  /** Limite máximo de chamadas idênticas consecutivas (mesma tool + mesmos argumentos). */
  maxConsecutiveIdenticalCalls?: number
  editorDirectionContext?: ExecutionAuthContext['editorDirectionContext']
  /** Main-only binding to the parent staged turn for Neural evidence, not a permission. */
  neuralAuditTurnId?: string
}

export interface BrokerSessionGrant {
  token: string
  authenticatedUserId: string
  label?: string
  toolPolicy?: BrokerSessionToolPolicy
  /** Epoch ms de expiração opcional do token; quando expirado, o broker rejeita com HTTP 401 e revoga. */
  expiresAtMs?: number
}

export function isBrokerGrantCurrent(captured: BrokerSessionGrant, current: BrokerSessionGrant | undefined, now = Date.now()): boolean {
  return current === captured && (typeof captured.expiresAtMs !== 'number' || now < captured.expiresAtMs)
}

export type DbOwnerKind = 'electron_main' | 'standalone_broker'

export interface DbOwnerLockMetadata {
  pid: number
  ownerKind: DbOwnerKind
  brokerUrl: string
  dbPath: string
  startedAt: string
}

export interface StartCentralBrokerOptions {
  executor?: AtlasToolsExecutor
  extensions?: CreativeMcpExtensionProvider[]
  auditLogPath?: string
  initialGrants?: BrokerSessionGrant[]
  pipeName?: string
  /**
   * Quando habilitado, registra trava autoritativa `<dbPath>.owner.lock` impedindo que outro processo
   * (Electron vs daemon standalone vs fallback CLI) abra uma segunda instância `sql.js` não coordenada.
   */
  enforceSingleDbOwner?: boolean
  ownerKind?: DbOwnerKind
  dbPath?: string
}

/** Recibo único de ferramenta (inclui `query` de `stock_search_media` e evidências de preview/rastreabilidade). */
export type BrokerToolExecutionRecord = DirectorToolExecutionRecord

export interface RunningCentralBroker {
  /** Endpoint IPC local (`ipc:\\.\pipe\...` no Windows ou `ipc:/tmp/...` no POSIX). */
  url: string
  port: number
  ownerKind: DbOwnerKind
  dbPath: string | null
  issueSessionToken: (
    authenticatedUserId: string,
    label?: string,
    toolPolicy?: BrokerSessionToolPolicy,
    options?: { ttlMs?: number },
  ) => BrokerSessionGrant
  /** In-process main capability; no callback or broader tool grant crosses IPC. */
  issueNeuralTimelineLockToken?: (authenticatedUserId: string, admission: NeuralTimelineLockAdmission) => BrokerSessionGrant
  revokeSessionToken: (token: string) => void
  getSessionToolEvents: (token: string) => BrokerToolExecutionRecord[]
  getExposedToolNames: (toolPolicy?: BrokerSessionToolPolicy) => string[]
  getMetrics: () => {
    totalRequests: number
    serializedWriteOperations: number
    concurrentReadOperations: number
    nonBlockingExternalOperations: number
    maxQueueDepthObserved: number
    rejectedAuthRequests: number
    activeExternalOperationsCount: number
  }
  close: () => Promise<void>
}

function defaultIpcSocketPath(customName?: string): string {
  const id = customName || `atlas-aistudio-${process.pid}-${crypto.randomBytes(6).toString('hex')}`
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\${id}`
  }
  return path.join(os.tmpdir(), `${id}.sock`)
}

export function getDbOwnerLockPath(dbPath = getDatabasePath()): string {
  return `${path.resolve(dbPath)}.owner.lock`
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    // EPERM no Windows/POSIX significa que o processo existe mas pertence a outro privilégio
    return code === 'EPERM'
  }
}

export function inspectActiveDbOwnerLock(dbPath = getDatabasePath()): DbOwnerLockMetadata | null {
  const lockPath = getDbOwnerLockPath(dbPath)
  if (!fs.existsSync(lockPath)) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as Partial<DbOwnerLockMetadata>
    if (parsed.pid && isPidAlive(parsed.pid)) {
      return {
        pid: parsed.pid,
        ownerKind: parsed.ownerKind === 'electron_main' ? 'electron_main' : 'standalone_broker',
        brokerUrl: String(parsed.brokerUrl ?? ''),
        dbPath: String(parsed.dbPath ?? path.resolve(dbPath)),
        startedAt: String(parsed.startedAt ?? ''),
      }
    }
    // Processo dono já encerrou abruptamente — limpa lock órfão
    try {
      fs.unlinkSync(lockPath)
    } catch {
      /* ignore */
    }
    return null
  } catch {
    // Vazio ou corrompido (queda de energia): sem isto o Atlas não abriria mais. Um arquivo recente
    // pode estar sendo criado agora por outro processo, então só um antigo é tratado como órfão.
    try {
      if (Date.now() - fs.statSync(lockPath).mtimeMs > 5_000) fs.unlinkSync(lockPath)
    } catch {
      /* ignore */
    }
    return null
  }
}

/**
 * Garante que nenhum processo externo ou secundário inicialize uma segunda instância `sql.js` em memória
 * sobre o mesmo arquivo `atlas-studio.db` quando o Electron Main Process ou um Broker Central já estiver ativo.
 */
export function assertNoUncoordinatedCompetingDbOwner(dbPath = getDatabasePath()): void {
  const activeOwner = inspectActiveDbOwnerLock(dbPath)
  if (activeOwner && activeOwner.pid !== process.pid) {
    throw new Error(
      `UNCOORDINATED_SECOND_DB_WRITER_BLOCKED: O processo autoritativo ${activeOwner.ownerKind} (PID ${activeOwner.pid}) já detém a instância única de escrita deste banco SQLite (${activeOwner.dbPath}). Conecte-se via Broker Central IPC (${activeOwner.brokerUrl}) em vez de abrir segunda instância sql.js não coordenada.`,
    )
  }
}

function acquireDbOwnerLockOrThrow(
  dbPath: string,
  ownerKind: DbOwnerKind,
  brokerUrl: string,
): () => void {
  const resolvedDb = path.resolve(dbPath)
  fs.mkdirSync(path.dirname(resolvedDb), { recursive: true })
  assertNoUncoordinatedCompetingDbOwner(resolvedDb)

  const lockPath = getDbOwnerLockPath(resolvedDb)
  const payload: DbOwnerLockMetadata = {
    pid: process.pid,
    ownerKind,
    brokerUrl,
    dbPath: resolvedDb,
    startedAt: new Date().toISOString(),
  }

  let fd: number
  try {
    // Se já pertencer ao próprio process.pid em reentrância controlada, sobrescreve; caso contrário exige criação exclusiva
    const existing = inspectActiveDbOwnerLock(resolvedDb)
    if (existing && existing.pid === process.pid) {
      fs.writeFileSync(lockPath, JSON.stringify(payload, null, 2), 'utf8')
    } else {
      fd = fs.openSync(lockPath, 'wx')
      try {
        fs.writeFileSync(fd, JSON.stringify(payload, null, 2), 'utf8')
      } finally {
        fs.closeSync(fd)
      }
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'EEXIST') {
      assertNoUncoordinatedCompetingDbOwner(resolvedDb)
    }
    throw err
  }

  return () => {
    try {
      if (!fs.existsSync(lockPath)) return
      const current = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: number }
      if (!current.pid || current.pid === process.pid) {
        fs.unlinkSync(lockPath)
      }
    } catch {
      /* ignore */
    }
  }
}

/**
 * Escritor Central Single-Writer sobre Named Pipe / Unix Domain Socket local (zero porta TCP exposta!):
 * 1. Mantém UMA ÚNICA instância autoritativa do banco `sql.js` em memória (compartilhada com o Electron Main Process
 *    quando iniciado em-processo via `startElectronInProcessCentralBroker`).
 * 2. Serializa 100% das execuções em fila FIFO exclusiva (`singleWriterMutex`), impedindo lost-updates
 *    em transações, chaves de idempotência e reservas cumulativas no `ai_studio_cost_ledger`.
 * 3. Registra trava autoritativa `<dbPath>.owner.lock` para impedir que qualquer processo paralelo abra
 *    uma segunda instância de escrita `sql.js` não coordenada sobre o mesmo banco.
 * 4. Associa criptograficamente cada Bearer token a um `authenticatedUserId` imutável no servidor,
 *    impedindo falsificação de `ownerUserId` e acesso cruzado entre usuários.
 */
/**
 * Ferramentas locais de longa duração (renders headless Remotion/Chromium/Blender, downloads/probes
 * de mídia e workers Python/GPU) que NÃO devem segurar o mutex global `withSerializedDbMutation`
 * durante segundos/minutos; suas micro-escritas no SQLite (ex.: UniversalAssetBridgeService) são
 * serializadas pontualmente.
 */
const LONG_NON_BLOCKING_LOCAL_TOOLS = new Set([
  'render_remotion_video',
  'execute_creative_code',
  'render_blender_scene',
  'stock_acquire_and_import',
  'expansion_reconcile_and_import',
  'recommend_and_prepare_typography',
  'import_external_asset',
  'atlas_flow_import',
  'atlas_flow_download',
  'prepare_dependency',
  'segment_video',
  'estimate_depth',
  'upscale_media',
  'interpolate_video',
  'create_video_watermark',
])

/**
 * Dentro do Electron, o flush síncrono após cada ferramenta de escrita congelava a interface a cada
 * escrita dos agentes: lá usa o group commit assíncrono (o fechamento do broker grava na hora).
 * O broker avulso (CLI) mantém a gravação imediata.
 */
function persistAfterBrokerWrite(ownerKind: DbOwnerKind): void {
  if (ownerKind === 'electron_main') {
    try {
      if (requestDatabasePersistSoon()) return
    } catch {
      /* banco simulado sem o group commit: cai no flush imediato */
    }
  }
  flushDatabasePersist()
}

export async function startAtlasCentralBroker(
  opts: StartCentralBrokerOptions = {},
): Promise<RunningCentralBroker> {
  const ownerKind: DbOwnerKind = opts.ownerKind ?? 'standalone_broker'
  const targetDbPath = opts.enforceSingleDbOwner
    ? path.resolve(opts.dbPath ?? getDatabasePath())
    : opts.dbPath
      ? path.resolve(opts.dbPath)
      : null

  if (opts.enforceSingleDbOwner && targetDbPath) {
    assertNoUncoordinatedCompetingDbOwner(targetDbPath)
  }

  const executor = opts.executor ?? new AtlasToolsExecutor()
  const grantsByToken = new Map<string, BrokerSessionGrant>()
  const neuralLockAdmissions = new Map<string, BoundNeuralTimelineLock>()
  const toolEventsByToken = new Map<string, BrokerToolExecutionRecord[]>()
  const toolCallCountByToken = new Map<string, number>()
  const toolCallStreakByToken = new Map<string, { signature: string; count: number }>()

  const getActiveExtensions = (): CreativeMcpExtensionProvider[] =>
    opts.extensions ?? [
      defaultCreativeToolkitService.createMcpExtension(),
      createCreativeRuntimeMcpExtension(),
    ]

  const recordTokenToolEvent = (tok: string, entry: BrokerToolExecutionRecord) => {
    if (!grantsByToken.has(tok)) return
    const existing = toolEventsByToken.get(tok) ?? []
    existing.push(entry)
    if (existing.length > 200) {
      existing.splice(0, existing.length - 200)
    }
    toolEventsByToken.set(tok, existing)
  }

  for (const g of opts.initialGrants ?? []) {
    grantsByToken.set(g.token, g)
  }

  const auditLogPath = opts.auditLogPath?.trim() || ''
  if (auditLogPath) {
    fs.mkdirSync(path.dirname(auditLogPath), { recursive: true })
  }

  const recordAudit = (
    event: McpAuditEvent & { transport?: string; actorUserId?: string; ownerKind?: string },
  ) => {
    if (!auditLogPath) return
    try {
      const serialized = JSON.stringify(event).replace(/atk_[0-9a-f]{16,}/gi, 'atk_[redacted]')
      fs.appendFileSync(auditLogPath, `${serialized}\n`, 'utf8')
    } catch {
      /* ignore audit failure */
    }
  }

  let totalRequests = 0
  let serializedWriteOperations = 0
  let concurrentReadOperations = 0
  let nonBlockingExternalOperations = 0
  let currentQueueDepth = 0
  let maxQueueDepthObserved = 0
  let rejectedAuthRequests = 0

  const runWriteSerialized = <T>(fn: () => Promise<T>): Promise<T> => {
    currentQueueDepth += 1
    if (currentQueueDepth > maxQueueDepthObserved) {
      maxQueueDepthObserved = currentQueueDepth
    }
    return withSerializedDbMutation(fn, { flush: true }).finally(() => {
      currentQueueDepth = Math.max(0, currentQueueDepth - 1)
    })
  }

  const server = http.createServer((req, res) => {
    totalRequests += 1
    if (req.method !== 'POST' || req.url !== '/atlas-mcp-rpc') {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Not found' }))
      return
    }

    const authHeader = String(req.headers.authorization ?? '')
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    const grant = token ? grantsByToken.get(token) : undefined
    if (!grant) {
      rejectedAuthRequests += 1
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'Unauthorized broker token' },
        }),
      )
      return
    }
    if (typeof grant.expiresAtMs === 'number' && Date.now() >= grant.expiresAtMs) {
      observeNeuralBrokerRevocation(neuralLockAdmissions.get(token)?.editorProjectId ?? grant.toolPolicy?.editorDirectionContext?.editorProjectId ?? '',token)
      grantsByToken.delete(token)
      neuralLockAdmissions.delete(token)
      toolEventsByToken.delete(token)
      toolCallCountByToken.delete(token)
      toolCallStreakByToken.delete(token)
      rejectedAuthRequests += 1
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'Expired broker token' },
        }),
      )
      return
    }

    const neuralLock = neuralLockAdmissions.get(token)
    const chunks: Buffer[] = []
    let neuralBytes = 0
    req.on('data', (chunk: Buffer) => {
      if (neuralLock) {
        neuralBytes += chunk.length
        if (neuralBytes > 16_384) { req.destroy(); return }
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      // A autorização no cabeçalho não é suficiente após uma espera pelo corpo.
      // Um token revogado/expirado nesse intervalo não admite uma nova operação.
      if (!isBrokerGrantCurrent(grant, grantsByToken.get(token))) {
        rejectedAuthRequests += 1
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ jsonrpc:'2.0', id:null, error:{code:-32001,message:'Unauthorized broker token'} }))
        return
      }
      const releaseEditorExecution = trackEditorExecution(neuralLock?.editorProjectId ?? grant.toolPolicy?.editorDirectionContext?.editorProjectId ?? '', 'mcp:'+crypto.randomUUID())
      let settleNeuralEffect: ((success:boolean)=>void)|undefined
      let neuralEffectSucceeded=false
      void (async () => {
        const startedAt = Date.now()
        let rpcReq: JsonRpcRequest
        try {
          rpcReq = JSON.parse(Buffer.concat(chunks).toString('utf8')) as JsonRpcRequest
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32700, message: 'Invalid JSON' },
            }),
          )
          return
        }

        // A bound token may never call metadata, a different tool or a different payload.
        if (neuralLock && !neuralLock.matches(rpcReq)) {
          res.writeHead(403, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ jsonrpc: '2.0', id: rpcReq?.id ?? null,
            error: { code: -32003, message: 'Neural action admission denied' } }))
          return
        }
        const authContext: ExecutionAuthContext = {
          authenticatedUserId: grant.authenticatedUserId,
          authVerified: true,
          editorDirectionContext: grant.toolPolicy?.editorDirectionContext,
        }

        const activeExtensions = getActiveExtensions()
        const allDescriptors = [
          ...executor.listDescriptors(),
          ...activeExtensions.flatMap((ext) => ext.listDescriptors()),
        ]
        const calledToolName =
          rpcReq?.method === 'tools/call' && typeof rpcReq.params?.name === 'string'
            ? rpcReq.params.name.trim()
            : ''
        const toolDesc = calledToolName
          ? allDescriptors.find((d) => d.name === calledToolName)
          : undefined

        // An extension, unknown or reclassified descriptor cannot service this capability.
        if (neuralLock && (!toolDesc || toolDesc.readOnly !== false || toolDesc.paidExternal !== false ||
            activeExtensions.some(ext => ext.canHandle(calledToolName)))) {
          res.writeHead(403, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ jsonrpc: '2.0', id: rpcReq.id ?? null,
            error: { code: -32003, message: 'Neural action admission denied' } }))
          return
        }

        const forbidAllPaidEnv =
          process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1' ||
          process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === 'true'
        const policy = grant.toolPolicy
        const allowedSet = Array.isArray(policy?.allowedTools) ? new Set(policy.allowedTools) : null
        const deniedSet = policy?.deniedTools?.length ? new Set(policy.deniedTools) : null
        const isToolBlockedByPolicy = (name: string, desc?: { paidExternal?: boolean }): boolean => {
          if (deniedSet?.has(name)) return true
          if (allowedSet && !allowedSet.has(name)) return true
          if (allowedSet && !desc) return true
          if ((forbidAllPaidEnv || policy?.allowPaidExternal === false) && desc?.paidExternal) return true
          return false
        }

        if (calledToolName && isToolBlockedByPolicy(calledToolName, toolDesc)) {
          const reason =
            policy?.policyReason ||
            `Ferramenta "${calledToolName}" bloqueada pelas permissões ativas desta sessão.`
          recordTokenToolEvent(token, {
            toolName: calledToolName,
            status: 'error',
            durationMs: Date.now() - startedAt,
            timestamp: new Date().toISOString(),
            summary: reason.slice(0, 180),
          })
          const blockedEnvelope = {
            status: 'fatal_error',
            requestId: `policy_${Date.now().toString(36)}`,
            error: {
              code: 'SESSION_TOOL_POLICY_BLOCKED',
              message: reason,
            },
          }
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpcReq.id ?? null,
              result: {
                isError: true,
                content: [{ type: 'text', text: JSON.stringify(blockedEnvelope) }],
                structuredContent: blockedEnvelope,
              },
            }),
          )
          return
        }

        if (calledToolName) {
          const maxCalls =
            typeof policy?.maxToolCalls === 'number' && Number.isFinite(policy.maxToolCalls) && policy.maxToolCalls > 0
              ? Math.floor(policy.maxToolCalls)
              : null
          const currentCalls = toolCallCountByToken.get(token) ?? 0
          if (maxCalls !== null && currentCalls >= maxCalls) {
            const limitReason = `Limite de execução desta sessão atingido (${maxCalls} chamadas de ferramenta). Encerre as chamadas de ferramenta e responda diretamente ao usuário com o progresso atual.`
            recordTokenToolEvent(token, {
              toolName: calledToolName,
              status: 'error',
              durationMs: Date.now() - startedAt,
              timestamp: new Date().toISOString(),
              summary: limitReason.slice(0, 180),
            })
            const limitEnvelope = {
              status: 'fatal_error',
              requestId: `limit_${Date.now().toString(36)}`,
              error: {
                code: 'SESSION_TOOL_CALL_LIMIT_EXCEEDED',
                message: limitReason,
              },
            }
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: rpcReq.id ?? null,
                result: {
                  isError: true,
                  content: [{ type: 'text', text: JSON.stringify(limitEnvelope) }],
                  structuredContent: limitEnvelope,
                },
              }),
            )
            return
          }

          const maxStreak =
            typeof policy?.maxConsecutiveIdenticalCalls === 'number' &&
            Number.isFinite(policy.maxConsecutiveIdenticalCalls) &&
            policy.maxConsecutiveIdenticalCalls > 0
              ? Math.floor(policy.maxConsecutiveIdenticalCalls)
              : null
          if (maxStreak !== null) {
            let serializedArgs = ''
            try {
              serializedArgs = JSON.stringify((rpcReq?.params as { arguments?: unknown } | undefined)?.arguments ?? {})
            } catch {
              serializedArgs = ''
            }
            const signature = `${calledToolName}:${serializedArgs.slice(0, 600)}`
            const prevStreak = toolCallStreakByToken.get(token)
            const nextCount = prevStreak && prevStreak.signature === signature ? prevStreak.count + 1 : 1
            if (nextCount > maxStreak) {
              const loopReason = `Loop repetitivo detectado em "${calledToolName}" (${maxStreak} chamadas idênticas consecutivas). Interrompa a repetição e responda ao usuário.`
              recordTokenToolEvent(token, {
                toolName: calledToolName,
                status: 'error',
                durationMs: Date.now() - startedAt,
                timestamp: new Date().toISOString(),
                summary: loopReason.slice(0, 180),
              })
              const loopEnvelope = {
                status: 'fatal_error',
                requestId: `loop_${Date.now().toString(36)}`,
                error: {
                  code: 'SESSION_TOOL_LOOP_DETECTED',
                  message: loopReason,
                },
              }
              res.writeHead(200, { 'Content-Type': 'application/json' })
              res.end(
                JSON.stringify({
                  jsonrpc: '2.0',
                  id: rpcReq.id ?? null,
                  result: {
                    isError: true,
                    content: [{ type: 'text', text: JSON.stringify(loopEnvelope) }],
                    structuredContent: loopEnvelope,
                  },
                }),
              )
              return
            }
            toolCallStreakByToken.set(token, { signature, count: nextCount })
          }

          toolCallCountByToken.set(token, currentCalls + 1)
        }

        const isProtocolMeta =
          rpcReq?.method === 'initialize' ||
          rpcReq?.method === 'ping' ||
          rpcReq?.method === 'tools/list'
        const isMetaOrReadOnly = isProtocolMeta || Boolean(toolDesc?.readOnly)
        const isLongExternalOperation =
          Boolean(toolDesc?.paidExternal) ||
          (Boolean(calledToolName) && LONG_NON_BLOCKING_LOCAL_TOOLS.has(calledToolName))

        const scopedMcp = new AtlasMcpStdioServer(executor, {
          authContext,
          extensions: activeExtensions,
          onAfterToolCall: (toolName) => {
            const desc = allDescriptors.find((d) => d.name === toolName)
            if (!desc?.readOnly) {
              serializedWriteOperations += 1
              persistAfterBrokerWrite(ownerKind)
            }
          },
          onAuditEvent: (ev) => {
            let auditedPayload = ev.payload
            if (
              ev.direction === 'response' &&
              rpcReq?.method === 'tools/list' &&
              (policy || forbidAllPaidEnv) &&
              auditedPayload &&
              typeof auditedPayload === 'object'
            ) {
              const resObj = (auditedPayload as { result?: { tools?: Array<{ name: string }> } }).result
              if (resObj && Array.isArray(resObj.tools)) {
                const descByName = new Map(allDescriptors.map((d) => [d.name, d]))
                auditedPayload = {
                  ...(auditedPayload as Record<string, unknown>),
                  result: {
                    ...resObj,
                    tools: resObj.tools.filter((t) => !isToolBlockedByPolicy(t.name, descByName.get(t.name))),
                  },
                }
              }
            }
            recordAudit({
              ...ev,
              payload: auditedPayload,
              transport: 'central-single-writer-ipc-broker',
              actorUserId: grant.authenticatedUserId,
              ownerKind,
            })
          },
        })

        settleNeuralEffect=observeNeuralBrokerAdmission(neuralLock?.editorProjectId ?? policy?.editorDirectionContext?.editorProjectId??'',grant.authenticatedUserId,token,calledToolName,isLongExternalOperation,policy?.neuralAuditTurnId)
        let rpcRes: JsonRpcResponse | null
        if (isMetaOrReadOnly) {
          // Handshakes de protocolo (`initialize`, `ping`, `tools/list`) não tocam o SQLite e NUNCA
          // devem aguardar fila de escrita ou flush síncrono (evita `context deadline exceeded` no boot MCP).
          // Leituras reais (`readOnly`) drenam apenas micro-transações pendentes em voo.
          concurrentReadOperations += 1
          if (!isProtocolMeta) {
            await drainPendingDbMutations()
          }
          rpcRes = await scopedMcp.handleMessage(rpcReq)
          if (
            rpcReq?.method === 'tools/list' &&
            (policy || forbidAllPaidEnv) &&
            rpcRes?.result &&
            typeof rpcRes.result === 'object' &&
            Array.isArray((rpcRes.result as { tools?: unknown[] }).tools)
          ) {
            const rawTools = (rpcRes.result as { tools: Array<{ name: string }> }).tools
            const descByName = new Map(allDescriptors.map((d) => [d.name, d]))
            rpcRes = {
              ...rpcRes,
              result: {
                ...(rpcRes.result as Record<string, unknown>),
                tools: rawTools.filter((t) => !isToolBlockedByPolicy(t.name, descByName.get(t.name))),
              },
            }
          }
        } else if (isLongExternalOperation) {
          // Ferramentas externas longas (Google Flow / ComfyUI / RunPod) serializam apenas
          // suas próprias micro-mutações de banco via `withSerializedDbMutation`, liberando o Broker
          // durante todo o polling de rede/navegador!
          nonBlockingExternalOperations += 1
          rpcRes = await withTrackedExternalWait(() => scopedMcp.handleMessage(rpcReq))
        } else {
          // Mutações locais rápidas de planejamento/timeline permanecem estritamente serializadas em FIFO
          rpcRes = await runWriteSerialized(neuralLock ? async () => {
            // This executes under the existing FIFO mutation lane, NOT when the body arrives.
            // No await between final consent/ownership checks and calling the synchronous
            // timeline tool. A revoked/expired capability must never leave the queue as a write.
            await neuralLock.revalidate()
            if (!isBrokerGrantCurrent(grant, grantsByToken.get(token)) ||
                neuralLockAdmissions.get(token) !== neuralLock || !neuralLock.matches(rpcReq)) {
              throw new Error('neural_lock_admission_denied')
            }
            neuralLock.assertCurrent()
            if (!neuralLock.matches(rpcReq)) throw new Error('neural_lock_admission_denied')
            return scopedMcp.handleMessage(rpcReq)
          } : () => scopedMcp.handleMessage(rpcReq))
        }

        if (calledToolName) {
          const resultObj =
            rpcRes?.result && typeof rpcRes.result === 'object'
              ? (rpcRes.result as {
                  isError?: boolean
                  structuredContent?: {
                    requestId?: string
                    status?: BrokerToolExecutionRecord['outcome']
                    data?: Record<string, unknown>
                    imageAttachmentsCount?: number
                    error?: { message?: string; code?: string }
                  }
                })
              : null
          const isErr = Boolean(rpcRes?.error) || Boolean(resultObj?.isError)
          const errSummary =
            rpcRes?.error?.message ??
            resultObj?.structuredContent?.error?.message ??
            resultObj?.structuredContent?.error?.code
          const envelope = resultObj?.structuredContent
          neuralEffectSucceeded=!isErr&&envelope?.status==='ok'
          const preview = calledToolName === 'render_timeline_proxy' || calledToolName === 'inspect_render'
          const previewHash = preview ? envelope?.data?.previewSha256 : null
          const renderedRevision = calledToolName === 'render_timeline_proxy' ? envelope?.data?.renderedRevision : null
          const data = preview ? envelope?.data : undefined
          const technical = data?.technicalSignals as { decodeOk?: boolean; hasAudioStream?: boolean } | undefined
          const reference = calledToolName === 'inspect_public_vimeo_reference' ? envelope?.data : undefined
          const probe = data?.probe as { durationSec?: number } | undefined
          const startSec = data?.rangeStartSec
          const endSec = data?.rangeEndSec
          recordTokenToolEvent(token, {
            toolName: calledToolName,
            status: isErr ? 'error' : 'ok',
            ...(typeof envelope?.requestId === 'string' ? { requestId: envelope.requestId } : {}),
            ...(envelope?.status ? { outcome: envelope.status } : {}),
            ...(typeof renderedRevision === 'number' ? { timelineRevision: renderedRevision } : {}),
            ...(typeof data?.editorProjectId === 'string' ? { editorProjectId: data.editorProjectId } : {}),
            ...(typeof startSec === 'number' && typeof endSec === 'number' ? { previewRange: { startSec, endSec } } : {}),
            ...(Array.isArray(data?.inspectedTimesSec) ? { previewSampleTimesSec: data.inspectedTimesSec.filter((time): time is number => typeof time === 'number' && Number.isFinite(time)) } : {}),
            ...(typeof probe?.durationSec === 'number' ? { previewDurationSec: probe.durationSec } : {}),
            ...(typeof reference?.url === 'string' && typeof reference.title === 'string' && typeof reference.accessMode === 'string'
              ? { publicReference: { url: reference.url, title: reference.title, accessMode: reference.accessMode } } : {}),
            ...(technical ? { previewDecodeOk: technical.decodeOk === true, previewHasAudio: technical.hasAudioStream === true } : {}),
            ...(typeof previewHash === 'string' ? { previewSha256: previewHash, visualEvidence: (envelope?.imageAttachmentsCount ?? 0) > 0 } : {}),
            durationMs: Date.now() - startedAt,
            timestamp: new Date().toISOString(),
            ...(isErr && errSummary ? { summary: String(errSummary).slice(0, 180) } : {}),
            ...(calledToolName === 'stock_search_media' &&
            typeof (rpcReq?.params as { arguments?: { query?: unknown } } | undefined)?.arguments?.query === 'string'
              ? {
                  query: String((rpcReq!.params as { arguments: { query: string } }).arguments.query)
                    .trim()
                    .slice(0, 160),
                }
              : {}),
          })
        }

        res.writeHead(200, {
          'Content-Type': 'application/json',
          'X-Atlas-Serialized-Latency-Ms': String(Date.now() - startedAt),
          'X-Atlas-Execution-Lane': isMetaOrReadOnly
            ? 'concurrent_read'
            : isLongExternalOperation
              ? 'non_blocking_external'
              : 'serialized_db_mutation',
        })
        res.end(JSON.stringify(rpcRes ?? { jsonrpc: '2.0', id: rpcReq.id ?? null, result: null }))
      })().catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32603,
              message: err instanceof Error ? err.message : String(err),
            },
          }),
        )
      }).finally(()=>{settleNeuralEffect?.(neuralEffectSucceeded);releaseEditorExecution()})
    })
  })

  const socketPath = defaultIpcSocketPath(opts.pipeName)
  if (process.platform !== 'win32' && fs.existsSync(socketPath)) {
    try {
      fs.unlinkSync(socketPath)
    } catch {
      /* ignore */
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, () => resolve())
  })

  const brokerUrl = `ipc:${socketPath}`
  let releaseOwnerLock: (() => void) | null = null
  if (opts.enforceSingleDbOwner && targetDbPath) {
    try {
      releaseOwnerLock = acquireDbOwnerLockOrThrow(targetDbPath, ownerKind, brokerUrl)
    } catch (err) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      throw err
    }
  }

  return {
    url: brokerUrl,
    port: 0,
    ownerKind,
    dbPath: targetDbPath,
    issueSessionToken(
      authenticatedUserId: string,
      label?: string,
      toolPolicy?: BrokerSessionToolPolicy,
      options?: { ttlMs?: number },
    ): BrokerSessionGrant {
      const token = `atk_${crypto.randomBytes(24).toString('hex')}`
      const ttlMs =
        typeof options?.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
          ? options.ttlMs
          : undefined
      const grant: BrokerSessionGrant = {
        token,
        authenticatedUserId: authenticatedUserId.trim(),
        label,
        ...(toolPolicy ? { toolPolicy } : {}),
        ...(ttlMs !== undefined ? { expiresAtMs: Date.now() + ttlMs } : {}),
      }
      grantsByToken.set(token, grant)
      observeNeuralBrokerGrant(toolPolicy?.editorDirectionContext?.editorProjectId??'',grant.authenticatedUserId,token,toolPolicy?.neuralAuditTurnId)
      return grant
    },
    issueNeuralTimelineLockToken(authenticatedUserId: string, admission: NeuralTimelineLockAdmission): BrokerSessionGrant {
      if (ownerKind !== 'electron_main' || !opts.enforceSingleDbOwner || !targetDbPath || !isNeuralLockId(authenticatedUserId) || authenticatedUserId.toLowerCase() === 'local_default') {
        throw new Error('neural_lock_admission_denied')
      }
      const bound = bindNeuralTimelineLock(admission)
      const grant: BrokerSessionGrant = {
        token: `atk_${crypto.randomBytes(24).toString('hex')}`,
        authenticatedUserId,
        label: 'atlas-neural-timeline-lock',
        expiresAtMs: bound.expiresAt,
        toolPolicy: {
          allowedTools: ['timeline_apply_patch'], allowPaidExternal: false, maxToolCalls: 1,
          policyReason: 'Atlas Neural: ação local única aprovada.',
        },
      }
      Object.freeze(grant.toolPolicy!.allowedTools!)
      Object.freeze(grant.toolPolicy)
      Object.freeze(grant)
      neuralLockAdmissions.set(grant.token, bound)
      grantsByToken.set(grant.token, grant)
      observeNeuralBrokerGrant(bound.editorProjectId, grant.authenticatedUserId, grant.token)
      return grant
    },
    revokeSessionToken(token: string) {
      observeNeuralBrokerRevocation(neuralLockAdmissions.get(token)?.editorProjectId ?? grantsByToken.get(token)?.toolPolicy?.editorDirectionContext?.editorProjectId??'',token)
      grantsByToken.delete(token)
      neuralLockAdmissions.delete(token)
      toolEventsByToken.delete(token)
      toolCallCountByToken.delete(token)
      toolCallStreakByToken.delete(token)
    },
    getSessionToolEvents(token: string): BrokerToolExecutionRecord[] {
      return [...(toolEventsByToken.get(token) ?? [])]
    },
    getExposedToolNames(toolPolicy?: BrokerSessionToolPolicy): string[] {
      const forbidAllPaidEnv =
        process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1' ||
        process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === 'true'
      const allowed = Array.isArray(toolPolicy?.allowedTools) ? new Set(toolPolicy.allowedTools) : null
      const denied = toolPolicy?.deniedTools?.length ? new Set(toolPolicy.deniedTools) : null
      const names = new Set<string>()
      const collect = (d: { name: string; paidExternal?: boolean }) => {
        if (denied?.has(d.name)) return
        if (allowed && !allowed.has(d.name)) return
        if ((forbidAllPaidEnv || toolPolicy?.allowPaidExternal === false) && d.paidExternal) return
        names.add(d.name)
      }
      for (const d of executor.listDescriptors()) collect(d)
      for (const ext of getActiveExtensions()) {
        for (const d of ext.listDescriptors()) collect(d)
      }
      return Array.from(names)
    },
    getMetrics() {
      const mutMetrics = getDbMutationSerializerMetrics()
      return {
        totalRequests,
        serializedWriteOperations,
        concurrentReadOperations,
        nonBlockingExternalOperations,
        maxQueueDepthObserved: Math.max(maxQueueDepthObserved, mutMetrics.maxPendingMutationsObserved),
        rejectedAuthRequests,
        activeExternalOperationsCount: mutMetrics.activeExternalOperationsCount,
      }
    },
    async close() {
      // Invalidate queued Neural capabilities before draining existing writes.
      for (const [token, bound] of neuralLockAdmissions) {
        observeNeuralBrokerRevocation(bound.editorProjectId, token)
        grantsByToken.delete(token)
        toolEventsByToken.delete(token)
        toolCallCountByToken.delete(token)
        toolCallStreakByToken.delete(token)
      }
      neuralLockAdmissions.clear()
      await drainPendingDbMutations()
      flushDatabasePersist()
      releaseOwnerLock?.()
      releaseOwnerLock = null
      await new Promise<void>((resolve) => server.close(() => resolve()))
      if (process.platform !== 'win32' && fs.existsSync(socketPath)) {
        try {
          fs.unlinkSync(socketPath)
        } catch {
          /* ignore */
        }
      }
    },
  }
}

let activeElectronBroker: RunningCentralBroker | null = null

/**
 * Inicia o Broker Central Single-Writer DENTRO do processo principal do Electron,
 * compartilhando exatamente a mesma instância `sql.js` em memória (`getDb()`) usada pelo modo manual,
 * e registrando `.owner.lock` para impedir qualquer segundo escritor externo não coordenado!
 */
export async function startElectronInProcessCentralBroker(opts?: {
  defaultUserId?: string
  auditLogPath?: string
}): Promise<RunningCentralBroker> {
  if (activeElectronBroker) return activeElectronBroker
  const defaultUser = opts?.defaultUserId?.trim() || 'local_default'
  activeElectronBroker = await startAtlasCentralBroker({
    ownerKind: 'electron_main',
    enforceSingleDbOwner: true,
    dbPath: getDatabasePath(),
    auditLogPath: opts?.auditLogPath,
    initialGrants: [],
  })
  activeElectronBroker.issueSessionToken(defaultUser, 'electron-in-process-default')
  return activeElectronBroker
}

export function getActiveElectronCentralBroker(): RunningCentralBroker | null {
  return activeElectronBroker
}

export async function stopElectronInProcessCentralBroker(): Promise<void> {
  if (!activeElectronBroker) return
  const current = activeElectronBroker
  activeElectronBroker = null
  await current.close()
}

const DEFAULT_BROKER_RPC_TIMEOUT_MS = 360_000
const LONG_RENDER_BROKER_RPC_TIMEOUT_MS = 1_500_000

function resolveBrokerRpcTimeoutMs(request: JsonRpcRequest, explicitTimeoutMs?: number): number {
  if (typeof explicitTimeoutMs === 'number' && Number.isFinite(explicitTimeoutMs) && explicitTimeoutMs > 0) {
    return explicitTimeoutMs
  }
  if (request.method === 'tools/call' && request.params?.name === 'render_remotion_video') {
    return LONG_RENDER_BROKER_RPC_TIMEOUT_MS
  }
  return DEFAULT_BROKER_RPC_TIMEOUT_MS
}

export async function forwardRpcToCentralBroker(input: {
  brokerUrl: string
  brokerToken: string
  request: JsonRpcRequest
  timeoutMs?: number
}): Promise<JsonRpcResponse> {
  const payloadStr = JSON.stringify(input.request)
  const effectiveTimeoutMs = resolveBrokerRpcTimeoutMs(input.request, input.timeoutMs)
  const isIpc = input.brokerUrl.startsWith('ipc:')

  if (isIpc) {
    const socketPath = input.brokerUrl.slice(4)
    return new Promise<JsonRpcResponse>((resolve, reject) => {
      const req = http.request(
        {
          socketPath,
          path: '/atlas-mcp-rpc',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payloadStr, 'utf8'),
            Authorization: `Bearer ${input.brokerToken}`,
          },
          timeout: effectiveTimeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as JsonRpcResponse)
            } catch (err) {
              reject(err)
            }
          })
        },
      )
      req.on('timeout', () => {
        req.destroy(new Error('Central IPC broker request timeout'))
      })
      req.on('error', reject)
      req.write(payloadStr)
      req.end()
    })
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs)
  try {
    const res = await fetch(input.brokerUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.brokerToken}`,
      },
      body: payloadStr,
      signal: controller.signal,
    })
    return (await res.json()) as JsonRpcResponse
  } finally {
    clearTimeout(timer)
  }
}
