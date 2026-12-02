import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-resilience-test.db'),
}))

import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import type {
  ReferenceVisualQcEvaluator,
  ReferenceVisualQcInput,
  ReferenceVisualQcResult,
} from './ReferenceVisualQcService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { FlowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import type { FlowProvider, FlowProviderJobResult } from '../flow/video/FlowProvider'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'
import { resetFlowPreflightCacheForTests } from '../flow/flowPreflightCache'
import { invalidateFlowSelftestCache } from '../flow/flowPilotIdleGate'
import { resetFlowSessionProbesForTest } from '../flow/flowSessionArbitrator'
import { sharedFlowStageTimings } from '../flow/flowStageTimings'
import type {
  VisualDependencyGraphState,
  VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { ensureAiStudioProjectLayout } from './projectWorkspaceLayout'

function makeUniquePng(tag: string): Buffer {
  // Valid 1x1 PNG + unique tEXt chunk so SHA-256 differs per image
  const base = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  )
  const payload = Buffer.from(`tag\0${tag}`, 'utf8')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(payload.length, 0)
  const type = Buffer.from('tEXt', 'ascii')
  const crc = Buffer.alloc(4)
  return Buffer.concat([base.subarray(0, base.length - 12), len, type, payload, crc, base.subarray(base.length - 12)])
}

function makeUniqueJpeg(tag: string, width = 1024, height = 576): Buffer {
  // Minimal valid JPEG with SOF0 dimensions (1024x576) + COM comment tag so SHA-256 is unique
  const soi = Buffer.from([0xff, 0xd8])
  const commentBytes = Buffer.from(tag, 'utf8')
  const comLen = Buffer.alloc(2)
  comLen.writeUInt16BE(commentBytes.length + 2, 0)
  const com = Buffer.concat([Buffer.from([0xff, 0xfe]), comLen, commentBytes])
  const sof0 = Buffer.alloc(19)
  sof0[0] = 0xff
  sof0[1] = 0xc0
  sof0.writeUInt16BE(17, 2)
  sof0[4] = 8
  sof0.writeUInt16BE(height, 5)
  sof0.writeUInt16BE(width, 7)
  sof0[9] = 3
  sof0[10] = 1
  sof0[11] = 0x11
  sof0[12] = 0
  sof0[13] = 2
  sof0[14] = 0x11
  sof0[15] = 1
  sof0[16] = 3
  sof0[17] = 0x11
  sof0[18] = 1
  const eoi = Buffer.from([0xff, 0xd9])
  return Buffer.concat([soi, com, sof0, eoi])
}

async function waitFor(predicate: () => boolean, timeoutMs = 8_000, stepMs = 20): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, stepMs))
  }
  throw new Error(`Timeout (${timeoutMs}ms) esperando condição no teste de resiliência Flow`)
}

function makeApprovingQc(opts?: {
  onEvaluate?: (input: ReferenceVisualQcInput) => Promise<void> | void
}): ReferenceVisualQcEvaluator {
  return {
    async evaluateReferenceImage(input: ReferenceVisualQcInput): Promise<ReferenceVisualQcResult> {
      await opts?.onEvaluate?.(input)
      return {
        report: {
          inspectedAt: new Date().toISOString(),
          inspectedVersion: input.node.currentVersion || 1,
          inspectedSha256: input.generatedSha256,
          decision: 'approved',
          overallScore: 95,
          summary: 'Aprovado no QC paralelo de teste.',
          rejectionReasons: [],
          checkedCriteria: [],
          recommendedPromptPatch: null,
          ...(input.node.refId.includes('cantor')
            ? {
                singerIdentityGate: {
                  passed: true,
                  identityScore: 96,
                  minLikeness: 90,
                  compositionLookScore: 94,
                  reasonShort: null,
                },
              }
            : {}),
        },
        correctedPrompt: null,
      }
    },
  }
}

function makeGraphNode(input: {
  refId: string
  label: string
  chainKind: VisualReferenceDependencyNode['chainKind']
  nodeKind: VisualReferenceDependencyNode['nodeKind']
  roleCategory: VisualReferenceDependencyNode['roleCategory']
  entityKey: string
  upstreamRefIds: string[]
  dependentRefIds?: string[]
  plannedPrompt?: string | null
  currentLocalPath?: string | null
  currentSha256?: string | null
  currentFileSize?: number | null
  status?: VisualReferenceDependencyNode['status']
}): VisualReferenceDependencyNode {
  const nowIso = new Date().toISOString()
  const isPerm = input.status === 'permanent_registered'
  return {
    refId: input.refId,
    bracketTag: `[${input.refId}]`,
    label: input.label,
    chainKind: input.chainKind,
    nodeKind: input.nodeKind,
    entityKey: input.entityKey,
    upstreamRefIds: input.upstreamRefIds,
    dependentRefIds: input.dependentRefIds ?? [],
    dependentSceneIds: [],
    status: input.status ?? 'planned',
    visuallyApprovedByHuman: isPerm,
    lockedByHuman: isPerm,
    lockedForProduction: isPerm,
    approvalSource: isPerm ? 'permanent_official' : null,
    currentVersion: isPerm ? 1 : 0,
    currentLocalPath: input.currentLocalPath ?? null,
    currentRelativePath: null,
    currentSha256: input.currentSha256 ?? null,
    currentFileSize: input.currentFileSize ?? null,
    currentMimeType: isPerm ? 'image/png' : null,
    flowImageMetaId: null,
    lastModelUsed: null,
    externalJobId: null,
    sourceOrigins: [],
    versionHistory: [],
    plannedPrompt: input.plannedPrompt ?? null,
    plannedPromptPtSummary: input.label,
    continuityRules: [],
    aspectRatio: '16:9',
    plannedModel: 'Nano Banana 2.1',
    estimatedCredits: 0,
    roleCategory: input.roleCategory,
    staleUpstream: false,
    staleNotices: [],
    updatedAt: nowIso,
  }
}

function seedSimpleTwoRefRun(opts: {
  owner: string
  flowProjectId?: string | null
  title?: string
  withPermanentSinger?: boolean
}) {
  const projDir = fs.mkdtempSync(path.join(tempRoot, 'proj-'))
  ensureAiStudioProjectLayout(projDir)
  const channel = channelRepository.create({
    name: `Canal ${opts.title ?? opts.owner}`,
    channelType: 'music',
    folderPath: projDir,
  })
  const project = projectRepository.create({
    name: opts.title ?? `Projeto ${opts.owner}`,
    projectType: 'music',
    projectFolderPath: projDir,
    channelId: channel.id,
  })

  let singerSheetPath: string | null = null
  let singerSheetBuf: Buffer | null = null
  if (opts.withPermanentSinger) {
    singerSheetPath = path.join(projDir, 'official_singer_sheet.png')
    singerSheetBuf = makeUniquePng(`official-singer-${opts.owner}`)
    fs.writeFileSync(singerSheetPath, singerSheetBuf)
    aiStudioRepository.upsertArtistProfile({
      channelId: channel.id,
      ownerUserId: opts.owner,
      stageName: 'Daniel de Jesus',
      primaryOfficialImagePath: singerSheetPath,
      basePhotoPaths: [singerSheetPath],
      bandMembers: [],
    })
  }

  const run = aiStudioRepository.createRun({
    ownerUserId: opts.owner,
    projectId: project.id,
    channelId: channel.id,
    imageModel: 'Nano Banana 2.1',
    aspectRatio: '16:9',
    autonomyLevel: 'autonomous_bounded',
    workspaceFolderPath: projDir,
  })

  const nodesMap: Record<string, VisualReferenceDependencyNode> = {}
  if (opts.withPermanentSinger && singerSheetPath && singerSheetBuf) {
    nodesMap['perm-singer-root'] = makeGraphNode({
      refId: 'perm-singer-root',
      label: 'Identidade Oficial Daniel',
      chainKind: 'singer_chain',
      nodeKind: 'permanent_singer_identity',
      roleCategory: 'permanent_identity',
      entityKey: 'artist:daniel_de_jesus',
      upstreamRefIds: [],
      dependentRefIds: ['ref-01-cantor'],
      plannedPrompt: null,
      currentLocalPath: singerSheetPath,
      currentSha256: crypto.createHash('sha256').update(singerSheetBuf).digest('hex'),
      currentFileSize: singerSheetBuf.length,
      status: 'permanent_registered',
    })
    nodesMap['ref-01-cantor'] = makeGraphNode({
      refId: 'ref-01-cantor',
      label: 'Figurino Cantor Principal',
      chainKind: 'singer_chain',
      nodeKind: 'singer_wardrobe',
      roleCategory: 'singer_look',
      entityKey: 'artist:daniel_de_jesus',
      upstreamRefIds: ['perm-singer-root'],
      plannedPrompt:
        'Photorealistic medium portrait of Daniel de Jesus in dark navy knit sweater, warm studio lighting.',
    })
  } else {
    nodesMap['ref-cenario-a'] = makeGraphNode({
      refId: 'ref-cenario-a',
      label: 'Cenário Principal A',
      chainKind: 'architecture_chain',
      nodeKind: 'primary_architecture',
      roleCategory: 'scenario_primary',
      entityKey: 'arch:cenario_a',
      upstreamRefIds: [],
      plannedPrompt:
        'Photorealistic warm freijo wood acoustic studio library under gentle rain, 35mm cinema lens.',
    })
  }

  nodesMap['ref-cenario-b'] = makeGraphNode({
    refId: 'ref-cenario-b',
    label: 'Cenário Complementar B',
    chainKind: 'architecture_chain',
    nodeKind: 'primary_architecture',
    roleCategory: 'scenario_primary',
    entityKey: 'arch:cenario_b',
    upstreamRefIds: [],
    plannedPrompt:
      'Photorealistic wooden porch at dusk overlooking calm rain garden, warm brass practical lamps.',
  })

  const graph: VisualDependencyGraphState = {
    projectId: project.id,
    runId: run.id,
    schemaVersion: '1.0.0',
    nodes: nodesMap,
    scenes: {},
    updatedAt: new Date().toISOString(),
  }
  aiStudioRepository.saveVisualDependencyGraph({
    runId: run.id,
    projectId: project.id,
    ownerUserId: opts.owner,
    graph,
    flowProjectId: opts.flowProjectId ?? null,
    flowProjectTitle: opts.flowProjectId ? `Atlas — ${opts.title ?? 'Resiliencia'}` : null,
  })

  return { project, run, projDir, channel, singerSheetPath }
}

function makeBaseMockCapabilities(opts?: {
  credits?: number
  balance?: number
  free?: boolean
  modelId?: string
}) {
  const modelId = opts?.modelId ?? 'Nano Banana 2.1'
  const credits = opts?.credits ?? 0
  return {
    providerId: 'flowpilot',
    providerKind: 'http_local' as const,
    providerLabel: 'FlowPilot Mock',
    isMock: false,
    connected: true,
    authenticated: true,
    supportsCancelJob: true,
    requiresFlowProjectSelection: false,
    requiresUploadRightsConsent: false,
    maxConcurrency: 1,
    maxReferenceImages: 4,
    maxReferenceSizeBytes: 25 * 1024 * 1024,
    supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    supportsPriority: false,
    priorities: [],
    image: {
      supported: true,
      supportsReferenceImages: true,
      models: [{ id: modelId, label: modelId, supportsImage: true, credits, aspectRatios: ['16:9', '9:16'] }],
      discoveredModels: [{ id: modelId, label: modelId, supportsImage: true, credits, aspectRatios: ['16:9', '9:16'] }],
      aspectRatios: ['16:9', '9:16'],
      maxVariants: 4,
    },
    directVideo: { supported: false, supportsReferenceImages: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
    imageToVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
    discoveredAt: new Date().toISOString(),
    error: null,
  }
}

describe('Flow Pipeline Resilience, Idempotency & Low-Latency Delivery (8 required scenarios)', () => {
  beforeEach(async () => {
    resetFlowPreflightCacheForTests()
    invalidateFlowSelftestCache()
    resetFlowSessionProbesForTest()
    sharedFlowStageTimings.resetForTests()
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-resilience-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    resetFlowPreflightCacheForTests()
    invalidateFlowSelftestCache()
    resetFlowSessionProbesForTest()
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('1. Parada no meio do lote: (a) drift de saldo global com job.creditsUsed=0 NÃO pausa lote nem descarta imagem; (b) virada real FREE_MODALITY_BECAME_PAID salva a imagem antes de pausar e Retomar continua sem duplicar', async () => {
    // 1A: Shared account balance drifts from 10001 -> 9996 while job.creditsUsed === 0
    const fxA = seedSimpleTwoRefRun({ owner: 'owner-1a', flowProjectId: 'fp-proj-1a', title: 'DriftSaldo' })
    let balanceA = 10001
    let submitCountA = 0
    const providerA = {
      id: 'flowpilot',
      kind: 'http_local' as const,
      isMock: false,
      label: 'FlowPilot Mock',
      getStatus: async () => ({ providerId: 'flowpilot', kind: 'http_local' as const, label: 'FlowPilot', isMock: false, connected: true, authenticated: true, message: 'ok' }),
      capabilities: async () => makeBaseMockCapabilities({ credits: 0 }),
      getCredits: async () => ({ flowBalance: { credits: balanceA } }),
      listFlowProjects: async () => [{ id: 'fp-proj-1a', title: 'Atlas — DriftSaldo', url: 'https://labs.google/fx/project/fp-proj-1a' }],
      listJobs: async () => [],
      submitImage: async () => {
        submitCountA += 1
        // Outro job concorrente na mesma conta reduziu o saldo global entre submit e conclusão!
        balanceA -= 5
        return { externalJobId: `job-1a-${submitCountA}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-proj-1a' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 0, // Job explicitamente reporta 0 créditos!
        flowProjectId: 'fp-proj-1a',
        finishedAt: new Date().toISOString(),
        assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeUniquePng(`1a-${path.basename(dest)}-${Date.now()}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const refServiceA = new FlowReferenceGenerationService({
      provider: providerA as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const orchA = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: refServiceA }),
      visualQcService: makeApprovingQc(),
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 1 }),
    })

    await orchA.startReferenceBatch(fxA.run.id, 'owner-1a', { approvalMode: 'autonomous' })
    await waitFor(() => orchA.getWorkspaceSnapshot(fxA.run.id, 'owner-1a').referenceBatch?.status === 'completed')
    expect(submitCountA).toBe(2) // Ambas concluíram sem falso FREE_MODALITY_BECAME_PAID!

    // 1B: Impedimento real reportado pelo Google Flow (saldo insuficiente na 2ª imagem):
    // A imagem #1 já concluída permanece salva e aprovada; o lote pausa com FLOW_INSUFFICIENT_CREDITS e,
    // ao retomar após recarga, NÃO regenera #1 e conclui #2!
    const fxB = seedSimpleTwoRefRun({ owner: 'owner-1b', flowProjectId: 'fp-proj-1b', title: 'SaldoRealFlow' })
    let submitCountB = 0
    let googleOutOfCredits = true
    const submittedRefsB: string[] = []
    const providerB = {
      ...providerA,
      listFlowProjects: async () => [{ id: 'fp-proj-1b', title: 'Atlas — SaldoRealFlow', url: 'https://labs.google/fx/project/fp-proj-1b' }],
      submitImage: async (req: { prompt: string }) => {
        if (submitCountB === 1 && googleOutOfCredits) {
          throw new Error('Google Flow reports insufficient credits on connected account')
        }
        submitCountB += 1
        submittedRefsB.push(req.prompt)
        return { externalJobId: `job-1b-${submitCountB}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-proj-1b' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 5,
        flowProjectId: 'fp-proj-1b',
        finishedAt: new Date().toISOString(),
        assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
      }),
    }

    const refServiceB = new FlowReferenceGenerationService({
      provider: providerB as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const orchB = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: refServiceB }),
      visualQcService: makeApprovingQc(),
      referenceBatchMaxParallelItems: 1,
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 1, initialCapacity: 1 }),
    })

    await orchB.startReferenceBatch(fxB.run.id, 'owner-1b', { approvalMode: 'autonomous' })
    await waitFor(() => orchB.getWorkspaceSnapshot(fxB.run.id, 'owner-1b').referenceBatch?.status === 'paused')

    const pausedSnap = orchB.getWorkspaceSnapshot(fxB.run.id, 'owner-1b')
    expect(pausedSnap.referenceBatch?.pauseReason).toBe('needs_attention')
    expect(pausedSnap.referenceBatch?.errorMessage).toContain('FLOW_INSUFFICIENT_CREDITS')
    expect(submitCountB).toBe(1)
    // CRÍTICO: A imagem #1 JÁ baixada FOI PERSISTIDA no grafo e no disco (zero descarte!)
    const nodeA = pausedSnap.dependencyGraph?.graph.nodes['ref-cenario-a']
    expect(nodeA?.currentLocalPath).toBeTruthy()
    expect(fs.existsSync(nodeA!.currentLocalPath!)).toBe(true)

    // Após o Google liberar créditos, usuário clica em Retomar -> NÃO regenera ref-cenario-a, gera só ref-cenario-b!
    googleOutOfCredits = false
    await orchB.resumeReferenceBatch(fxB.run.id, 'owner-1b')
    await waitFor(() => orchB.getWorkspaceSnapshot(fxB.run.id, 'owner-1b').referenceBatch?.status === 'completed')
    expect(submitCountB).toBe(2) // Exatamente 1 por referência — ZERO duplicação!
  })

  it('2. Retomada automática com backoff após falha transitória (provider_unavailable) e respeito estrito à pausa manual do usuário', async () => {
    const fx = seedSimpleTwoRefRun({ owner: 'owner-2', flowProjectId: 'fp-proj-2', title: 'AutoResume' })
    let submitAttempts = 0
    let transientOutageRemaining = 4 // Falha inicial força pausa transitória (provider_unavailable)

    const provider = {
      id: 'flowpilot',
      kind: 'http_local' as const,
      isMock: false,
      label: 'FlowPilot Mock',
      getStatus: async () => ({ providerId: 'flowpilot', kind: 'http_local' as const, label: 'FlowPilot', isMock: false, connected: true, authenticated: true, message: 'ok' }),
      capabilities: async () => makeBaseMockCapabilities({ credits: 0 }),
      getCredits: async () => ({ flowBalance: { credits: 1000 } }),
      listFlowProjects: async () => [{ id: 'fp-proj-2', title: 'Atlas — AutoResume', url: 'https://labs.google/fx/project/fp-proj-2' }],
      listJobs: async () => [],
      submitImage: async () => {
        submitAttempts += 1
        if (submitAttempts === 1) {
          return { externalJobId: 'job-2-first', acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-proj-2' }
        }
        if (transientOutageRemaining > 0) {
          transientOutageRemaining -= 1
          throw new Error('ECONNREFUSED 127.0.0.1:47825 FlowPilot temporariamente indisponível')
        }
        return { externalJobId: `job-2-ok-${submitAttempts}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-proj-2' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 0,
        flowProjectId: 'fp-proj-2',
        finishedAt: new Date().toISOString(),
        assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeUniquePng(`2-${path.basename(dest)}-${Date.now()}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const refService = new FlowReferenceGenerationService({
      provider: provider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })

    const orch = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: refService }),
      visualQcService: makeApprovingQc(),
      referenceBatchMaxParallelItems: 1,
      referenceBatchInfraRetry: { baseDelayMs: 10, maxDelayMs: 25, maxRetriesPerItem: 1 },
      referenceBatchAutoResume: { baseDelayMs: 40, maxAttempts: 4 },
      flowGovernor: new FlowDispatchGovernor({
        minCapacity: 1,
        maxCapacity: 1,
        initialCapacity: 1,
        cooldownMsByCategory: {
          connection_failure: 15,
          temporarily_unavailable: 15,
          rate_limit: 15,
        },
      }),
    })

    let sawScheduledAutoResume = false
    await orch.startReferenceBatch(fx.run.id, 'owner-2', { approvalMode: 'autonomous' })

    // Aguarda passar pela pausa transitória + retomada automática até completar sem nenhum clique humano!
    await waitFor(() => {
      const b = orch.getWorkspaceSnapshot(fx.run.id, 'owner-2').referenceBatch
      if (b?.status === 'paused' && b.nextAutoResumeAt) {
        sawScheduledAutoResume = true
      }
      return b?.status === 'completed'
    }, 10_000)

    const finalSnap = orch.getWorkspaceSnapshot(fx.run.id, 'owner-2')
    expect(finalSnap.referenceBatch?.status).toBe('completed')
    expect(finalSnap.referenceBatch?.approvedCount).toBe(2)
    expect(sawScheduledAutoResume || (finalSnap.referenceBatch?.autoResumeAttempts ?? 0) >= 1).toBe(true)

    // Pausa manual do usuário NUNCA dispara auto-resume:
    const fxManual = seedSimpleTwoRefRun({ owner: 'owner-2-manual', flowProjectId: 'fp-proj-2m', title: 'ManualPause' })
    await orch.startReferenceBatch(fxManual.run.id, 'owner-2-manual', { approvalMode: 'guided' })
    await orch.pauseReferenceBatch(fxManual.run.id, 'owner-2-manual')
    await new Promise((r) => setTimeout(r, 120))
    const manualSnap = orch.getWorkspaceSnapshot(fxManual.run.id, 'owner-2-manual')
    expect(manualSnap.referenceBatch?.status).toBe('paused')
    expect(manualSnap.referenceBatch?.pauseReason).toBe('user')
    expect(manualSnap.referenceBatch?.nextAutoResumeAt ?? null).toBeNull()
  })

  it('3. Item já gerado no Flow: reconcilia job concluído via GET /jobs antes do submit e baixa com ZERO novo POST /jobs', async () => {
    const fx = seedSimpleTwoRefRun({ owner: 'owner-3', flowProjectId: 'fp-proj-3', title: 'JaNoFlow' })

    // Simula ledger aberto sem providerJobId (ex.: queda logo após envio ao FlowPilot)
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'req-preexisting-flow-3',
      ownerUserId: 'owner-3',
      projectId: fx.project.id,
      runId: fx.run.id,
      toolName: 'flow_generate_image',
      referenceId: 'ref-cenario-a',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      metadata: {
        flowProjectId: 'fp-proj-3',
        referenceId: 'ref-cenario-a',
        chosenModel: 'Nano Banana 2.1',
      },
    })

    const submittedPrompts: string[] = []
    const provider = {
      id: 'flowpilot',
      kind: 'http_local' as const,
      isMock: false,
      label: 'FlowPilot Mock',
      getStatus: async () => ({ providerId: 'flowpilot', kind: 'http_local' as const, label: 'FlowPilot', isMock: false, connected: true, authenticated: true, message: 'ok' }),
      capabilities: async () => makeBaseMockCapabilities({ credits: 0 }),
      getCredits: async () => ({ flowBalance: { credits: 1000 } }),
      listFlowProjects: async () => [{ id: 'fp-proj-3', title: 'Atlas — JaNoFlow', url: 'https://labs.google/fx/project/fp-proj-3' }],
      listJobs: async (): Promise<FlowProviderJobResult[]> => [
        {
          externalJobId: 'fp-existing-done-3',
          status: 'completed',
          creditsUsed: 0,
          flowProjectId: 'fp-proj-3',
          requestType: 'image',
          createdAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          promptText: 'Photorealistic warm freijo wood acoustic studio library under gentle rain, 35mm cinema lens.',
          assets: [
            {
              id: 'media-existing-3',
              uri: '/jobs/fp-existing-done-3/files/0',
              mimeType: 'image/png',
              metadata: { mediaId: 'media-existing-3', flowpilotJobId: 'fp-existing-done-3', fileIndex: 0 },
            },
          ],
        },
      ],
      submitImage: async (req: { prompt: string }) => {
        submittedPrompts.push(req.prompt)
        return { externalJobId: `fp-new-3-${submittedPrompts.length}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-proj-3' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 0,
        flowProjectId: 'fp-proj-3',
        finishedAt: new Date().toISOString(),
        assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeUniquePng(`3-${path.basename(dest)}-${Date.now()}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const refService = new FlowReferenceGenerationService({
      provider: provider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const orch = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: refService }),
      visualQcService: makeApprovingQc(),
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 1 }),
    })

    await orch.startReferenceBatch(fx.run.id, 'owner-3', { approvalMode: 'autonomous' })
    await waitFor(() => orch.getWorkspaceSnapshot(fx.run.id, 'owner-3').referenceBatch?.status === 'completed')

    // ref-cenario-a foi recuperado do FlowPilot (0 novo POST /jobs); apenas ref-cenario-b gerou novo POST /jobs!
    expect(submittedPrompts).toHaveLength(1)
    expect(submittedPrompts[0]).toContain('wooden porch')
    const snap = orch.getWorkspaceSnapshot(fx.run.id, 'owner-3')
    expect(snap.dependencyGraph?.graph.nodes['ref-cenario-a']?.status).toBe('approved')
    expect(snap.dependencyGraph?.graph.nodes['ref-cenario-b']?.status).toBe('approved')
  })

  it('4. Item já salvo no Atlas: reaproveita imagem já aprovada e revincula arquivo órfão committed em disco com ZERO novo POST /jobs', async () => {
    const fx = seedSimpleTwoRefRun({ owner: 'owner-4', flowProjectId: 'fp-proj-4', title: 'JaNoAtlas' })

    // ref-cenario-a: JÁ aprovada no grafo e em disco
    const pathA = path.join(fx.projDir, '04_Referencias', 'ref-cenario-a_v1.png')
    fs.mkdirSync(path.dirname(pathA), { recursive: true })
    fs.writeFileSync(pathA, makeUniquePng('already-approved-a'))
    const graphRec = aiStudioRepository.getVisualDependencyGraph(fx.run.id, 'owner-4')!
    graphRec.graph.nodes['ref-cenario-a']!.status = 'approved'
    graphRec.graph.nodes['ref-cenario-a']!.currentLocalPath = pathA
    graphRec.graph.nodes['ref-cenario-a']!.currentVersion = 1
    graphRec.graph.nodes['ref-cenario-a']!.lockedByHuman = true
    aiStudioRepository.saveVisualDependencyGraph({
      runId: fx.run.id,
      projectId: fx.project.id,
      ownerUserId: 'owner-4',
      graph: graphRec.graph,
      flowProjectId: 'fp-proj-4',
    })

    // ref-cenario-b: arquivo já salvo em disco + ledger committed, porém grafo perdeu ponteiro (crash entre disco e grafo)
    const pathB = path.join(fx.projDir, '04_Referencias', 'ref-cenario-b_v1.png')
    const bufB = makeUniquePng('already-on-disk-b')
    fs.writeFileSync(pathB, bufB)
    const shaB = crypto.createHash('sha256').update(bufB).digest('hex')
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'req-committed-disk-4b',
      ownerUserId: 'owner-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      toolName: 'flow_generate_image',
      referenceId: 'ref-cenario-b',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: 'req-committed-disk-4b',
      status: 'committed',
      actualCredits: 0,
      generatedImagesCount: 1,
      providerJobId: 'fp-committed-4b',
      metadataPatch: {
        flowProjectId: 'fp-proj-4',
        chosenModel: 'Nano Banana 2.1',
        downloadedFiles: [
          {
            localPath: pathB,
            relativePath: '04_Referencias/ref-cenario-b_v1.png',
            sha256: shaB,
            remoteMediaId: 'media-4b',
          },
        ],
      },
    })

    let submitCalls = 0
    const provider = {
      id: 'flowpilot',
      kind: 'http_local' as const,
      isMock: false,
      label: 'FlowPilot Mock',
      getStatus: async () => ({ providerId: 'flowpilot', kind: 'http_local' as const, label: 'FlowPilot', isMock: false, connected: true, authenticated: true, message: 'ok' }),
      capabilities: async () => makeBaseMockCapabilities({ credits: 0 }),
      getCredits: async () => ({ flowBalance: { credits: 1000 } }),
      listFlowProjects: async () => [{ id: 'fp-proj-4', title: 'Atlas — JaNoAtlas', url: 'https://labs.google/fx/project/fp-proj-4' }],
      listJobs: async () => [],
      submitImage: async () => {
        submitCalls += 1
        throw new Error('NUNCA deveria chamar submitImage quando itens já estão salvos no Atlas!')
      },
      getJob: async () => {
        throw new Error('NUNCA deveria chamar getJob!')
      },
      downloadAsset: async () => {
        throw new Error('NUNCA deveria baixar novamente!')
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const refService = new FlowReferenceGenerationService({
      provider: provider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const orch = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: refService }),
      visualQcService: makeApprovingQc(),
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 1 }),
    })

    await orch.startReferenceBatch(fx.run.id, 'owner-4', { approvalMode: 'autonomous' })
    await waitFor(() => orch.getWorkspaceSnapshot(fx.run.id, 'owner-4').referenceBatch?.status === 'completed')

    expect(submitCalls).toBe(0)
    const snap = orch.getWorkspaceSnapshot(fx.run.id, 'owner-4')
    expect(snap.dependencyGraph?.graph.nodes['ref-cenario-a']?.status).toBe('approved')
    expect(snap.dependencyGraph?.graph.nodes['ref-cenario-b']?.status).toBe('approved')
    expect(snap.dependencyGraph?.graph.nodes['ref-cenario-b']?.currentLocalPath).toBe(pathB)
  })

  it('5. Item baixado ainda sem QC: exibido imediatamente no Atlas com status Avaliando qualidade enquanto QC roda em paralelo sem travar o próximo item', async () => {
    const fx = seedSimpleTwoRefRun({ owner: 'owner-5', flowProjectId: 'fp-proj-5', title: 'QcParalelo' })

    let releaseQcRefA!: () => void
    const qcRefAGate = new Promise<void>((resolve) => {
      releaseQcRefA = resolve
    })
    let qcRefAStarted = false
    let submitCount = 0

    const provider = {
      id: 'flowpilot',
      kind: 'http_local' as const,
      isMock: false,
      label: 'FlowPilot Mock',
      getStatus: async () => ({ providerId: 'flowpilot', kind: 'http_local' as const, label: 'FlowPilot', isMock: false, connected: true, authenticated: true, message: 'ok' }),
      capabilities: async () => makeBaseMockCapabilities({ credits: 0 }),
      getCredits: async () => ({ flowBalance: { credits: 1000 } }),
      listFlowProjects: async () => [{ id: 'fp-proj-5', title: 'Atlas — QcParalelo', url: 'https://labs.google/fx/project/fp-proj-5' }],
      listJobs: async () => [],
      submitImage: async () => {
        submitCount += 1
        return { externalJobId: `job-5-${submitCount}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-proj-5' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 0,
        flowProjectId: 'fp-proj-5',
        finishedAt: new Date().toISOString(),
        assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeUniquePng(`5-${path.basename(dest)}-${Date.now()}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const refService = new FlowReferenceGenerationService({
      provider: provider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })

    const deferredQc = makeApprovingQc({
      onEvaluate: async (input) => {
        if (input.node.refId === 'ref-cenario-a') {
          qcRefAStarted = true
          await qcRefAGate
        }
      },
    })

    const orch = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: refService }),
      visualQcService: deferredQc,
      referenceBatchMaxParallelItems: 1, // Apenas 1 slot de geração Flow — prova que QC NÃO prende o slot!
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 1, initialCapacity: 1 }),
    })

    await orch.startReferenceBatch(fx.run.id, 'owner-5', { approvalMode: 'autonomous' })

    // Aguarda QC de ref-cenario-a iniciar E ref-cenario-b já ter sido submetido enquanto QC de A ainda está bloqueado!
    await waitFor(() => qcRefAStarted && submitCount >= 2)

    const midSnap = orch.getWorkspaceSnapshot(fx.run.id, 'owner-5')
    const nodeA = midSnap.dependencyGraph?.graph.nodes['ref-cenario-a']
    const itemA = midSnap.referenceBatch?.items['ref-cenario-a']

    // Imagem A já salva no Atlas e visível na UI ANTES do QC terminar!
    expect(nodeA?.currentLocalPath).toBeTruthy()
    expect(fs.existsSync(nodeA!.currentLocalPath!)).toBe(true)
    expect(itemA?.pipelineStage).toBe('evaluating_quality')
    expect(itemA?.status).toBe('qc_reviewing')
    // E o item B já avançou no Flow sem ficar bloqueado pelo QC de A!
    expect(submitCount).toBe(2)

    // Libera QC de A -> lote conclui por completo
    releaseQcRefA()
    await waitFor(() => orch.getWorkspaceSnapshot(fx.run.id, 'owner-5').referenceBatch?.status === 'completed')
    const finalSnap = orch.getWorkspaceSnapshot(fx.run.id, 'owner-5')
    expect(finalSnap.referenceBatch?.items['ref-cenario-a']?.pipelineStage).toBe('approved')
    expect(finalSnap.referenceBatch?.approvedCount).toBe(2)
  })

  it('6. Falha transitória de polling: getJob falha 3x com ECONNRESET/503, detecta downloading (completed_in_flow) e conclui sem parar o lote', async () => {
    const fx = seedSimpleTwoRefRun({ owner: 'owner-6', flowProjectId: 'fp-proj-6', title: 'PollTransitorio' })
    const pollsByJob = new Map<string, number>()
    let submitCount = 0

    const provider = {
      id: 'flowpilot',
      kind: 'http_local' as const,
      isMock: false,
      label: 'FlowPilot Mock',
      getStatus: async () => ({ providerId: 'flowpilot', kind: 'http_local' as const, label: 'FlowPilot', isMock: false, connected: true, authenticated: true, message: 'ok' }),
      capabilities: async () => makeBaseMockCapabilities({ credits: 0 }),
      getCredits: async () => ({ flowBalance: { credits: 1000 } }),
      listFlowProjects: async () => [{ id: 'fp-proj-6', title: 'Atlas — PollTransitorio', url: 'https://labs.google/fx/project/fp-proj-6' }],
      listJobs: async () => [],
      submitImage: async () => {
        submitCount += 1
        return { externalJobId: `job-6-${submitCount}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-proj-6' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => {
        const n = (pollsByJob.get(id) ?? 0) + 1
        pollsByJob.set(id, n)
        if (n <= 3) {
          throw new Error(`503 Service Unavailable / ECONNRESET (poll #${n})`)
        }
        if (n === 4) {
          return {
            externalJobId: id,
            status: 'running',
            providerRawStatus: 'downloading',
            stageLabel: 'Baixando mídia do Flow',
            flowProjectId: 'fp-proj-6',
          }
        }
        return {
          externalJobId: id,
          status: 'completed',
          creditsUsed: 0,
          flowProjectId: 'fp-proj-6',
          finishedAt: new Date().toISOString(),
          assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
        }
      },
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeUniquePng(`6-${path.basename(dest)}-${Date.now()}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const refService = new FlowReferenceGenerationService({
      provider: provider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const orch = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: refService }),
      visualQcService: makeApprovingQc(),
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 1 }),
    })

    await orch.startReferenceBatch(fx.run.id, 'owner-6', { approvalMode: 'autonomous' })
    await waitFor(() => orch.getWorkspaceSnapshot(fx.run.id, 'owner-6').referenceBatch?.status === 'completed')

    expect(submitCount).toBe(2) // ZERO regeneração mesmo com 3 falhas consecutivas de polling por job!
    expect(pollsByJob.get('job-6-1')).toBeGreaterThanOrEqual(5)
  })

  it('7. Falha de download: (a) Referência retenta download sem regerar POST /jobs; (b) FlowVideoQueueService preserva externalJobId em reconciliation_required e Resume baixa sem duplicar', async () => {
    // 7A: Reference download fails twice then succeeds on 3rd inline attempt (1 submit only!)
    const fx = seedSimpleTwoRefRun({ owner: 'owner-7', flowProjectId: 'fp-proj-7', title: 'DlRetry' })
    let refSubmits = 0
    let dlAttempts = 0
    const providerRef = {
      id: 'flowpilot',
      kind: 'http_local' as const,
      isMock: false,
      label: 'FlowPilot Mock',
      getStatus: async () => ({ providerId: 'flowpilot', kind: 'http_local' as const, label: 'FlowPilot', isMock: false, connected: true, authenticated: true, message: 'ok' }),
      capabilities: async () => makeBaseMockCapabilities({ credits: 0 }),
      getCredits: async () => ({ flowBalance: { credits: 1000 } }),
      listFlowProjects: async () => [{ id: 'fp-proj-7', title: 'Atlas — DlRetry', url: 'https://labs.google/fx/project/fp-proj-7' }],
      listJobs: async () => [],
      submitImage: async () => {
        refSubmits += 1
        return { externalJobId: `job-7-${refSubmits}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-proj-7' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 0,
        flowProjectId: 'fp-proj-7',
        finishedAt: new Date().toISOString(),
        assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        dlAttempts += 1
        if (dlAttempts <= 2) {
          throw new Error(`ECONNRESET download stream #${dlAttempts}`)
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeUniquePng(`7a-${dlAttempts}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const refService = new FlowReferenceGenerationService({
      provider: providerRef as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })

    const res7a = await refService.executeAuthorizedReferenceGeneration({
      requestId: 'req-dl-inline-7a',
      ownerUserId: 'owner-7',
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-cenario-a',
      prompt: 'Photorealistic warm freijo wood acoustic studio library under gentle rain.',
      imageModel: 'Nano Banana 2.1',
      uploadRightsConsented: true,
    })
    expect(res7a.status).toBe('ok')
    expect(refSubmits).toBe(1) // ZERO novo POST /jobs!
    expect(dlAttempts).toBe(3)

    // 7B: FlowVideoQueueService — download falha nas 4 tentativas -> marca reconciliation_required (NÃO perde externalJobId!)
    // Depois ao clicar Retomar, reconcilia e baixa diretamente com ZERO novo POST /jobs!
    const outRoot = fs.mkdtempSync(path.join(tempRoot, 'fvq-out-'))
    const projDir7b = fs.mkdtempSync(path.join(tempRoot, 'fvq-proj-'))
    const proj7b = projectRepository.create({
      name: 'Projeto Flow Studio DL',
      projectType: 'music',
      projectFolderPath: projDir7b,
    })

    let fvqSubmits = 0
    let fvqDownloadCalls = 0
    let failAllDownloads = true

    const fakeMockProvider: FlowProvider = {
      id: 'mock',
      kind: 'mock',
      isMock: true,
      label: 'Mock DL Test',
      getStatus: async () => ({ providerId: 'mock', kind: 'mock', label: 'Mock', isMock: true, connected: true, authenticated: true, message: 'ok' }),
      capabilities: async () => ({ ...makeBaseMockCapabilities({ credits: 0 }), providerId: 'mock', providerKind: 'mock', isMock: true, requiresFlowProjectSelection: false }),
      submitImage: async () => {
        fvqSubmits += 1
        return { externalJobId: `fvq-ext-${fvqSubmits}`, acceptedAt: new Date().toISOString() }
      },
      submitVideo: async () => {
        fvqSubmits += 1
        return { externalJobId: `fvq-vid-${fvqSubmits}`, acceptedAt: new Date().toISOString() }
      },
      getJob: async (externalJobId: string): Promise<FlowProviderJobResult> => ({
        externalJobId,
        status: 'completed',
        finishedAt: new Date().toISOString(),
        assets: [{ id: 'fvq-asset-1', uri: `/jobs/${externalJobId}/files/0`, mimeType: 'image/png' }],
      }),
      downloadAsset: async (_ref, destPath) => {
        fvqDownloadCalls += 1
        if (failAllDownloads) {
          throw new Error('502 Bad Gateway during FlowPilot download')
        }
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        const buf = makeUniquePng(`7b-${fvqDownloadCalls}`)
        fs.writeFileSync(destPath, buf)
        return { filePath: destPath, mimeType: 'image/png', fileSize: buf.length }
      },
    }

    const queueService = new FlowVideoQueueService({
      mockDelayMs: 10,
      baseOutputRoot: outRoot,
      mockProvider: fakeMockProvider as never,
    })
    await queueService.updateProviderConfig({ activeProviderId: 'mock' })
    const batch7b = queueService.createBatch({
      projectId: proj7b.id,
      title: 'Lote Download Retry',
      mode: 'image_only',
      approvalPolicy: 'auto_first_valid',
      concurrency: 1,
    })
    queueService.addScene(batch7b.id, {
      mode: 'image_only',
      imagePrompt: 'Retrato cinematográfico quente',
    })

    await queueService.startBatch(batch7b.id, { confirmedPaidRun: true })
    await waitFor(() => {
      const b = flowVideoRepository.getBatch(batch7b.id)
      return b?.scenes[0]?.status === 'paused'
    })

    const paused7b = flowVideoRepository.getBatch(batch7b.id)!
    expect(fvqSubmits).toBe(1)
    expect(fvqDownloadCalls).toBe(4) // 4 tentativas com backoff antes de pausar com preservação
    expect(paused7b.scenes[0]?.jobs[0]?.reconciliationRequired).toBe(true)
    expect(paused7b.scenes[0]?.jobs[0]?.externalJobId).toBe('fvq-ext-1')

    // Download volta a funcionar -> resumeBatch reconcilia job remoto existente e baixa com ZERO novo POST /jobs!
    failAllDownloads = false
    await queueService.resumeBatch(batch7b.id)
    await waitFor(() => {
      const b = flowVideoRepository.getBatch(batch7b.id)
      return b?.scenes[0]?.status === 'completed'
    })

    expect(fvqSubmits).toBe(1) // ZERO duplicação no Flow!
    const snap7b = await queueService.getWorkspaceSnapshot(proj7b.id, batch7b.id)
    expect(snap7b?.activeBatch?.scenes[0]?.pipelineStage).toBe('saved_in_atlas')
    queueService.stop()
  })

  it('8. Reconciliação sem duplicação + isolamento multiprojeto + eliminação do gargalo de 13s-60s (listProjectMedia=0 em JPG com ingrediente)', async () => {
    // 8A: Isolamento multiprojeto — runA (fp-proj-A) e runB (fp-proj-B) têm jobs no mesmo FlowPilot GET /jobs
    const fxA = seedSimpleTwoRefRun({ owner: 'owner-8', flowProjectId: 'fp-proj-A', title: 'Projeto A', withPermanentSinger: true })
    const fxB = seedSimpleTwoRefRun({ owner: 'owner-8', flowProjectId: 'fp-proj-B', title: 'Projeto B' })

    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'req-iso-A',
      ownerUserId: 'owner-8',
      projectId: fxA.project.id,
      runId: fxA.run.id,
      toolName: 'flow_generate_image',
      referenceId: 'ref-01-cantor',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      metadata: { flowProjectId: 'fp-proj-A' },
    })
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'req-iso-B',
      ownerUserId: 'owner-8',
      projectId: fxB.project.id,
      runId: fxB.run.id,
      toolName: 'flow_generate_image',
      referenceId: 'ref-cenario-a',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      metadata: { flowProjectId: 'fp-proj-B' },
    })

    let listProjectMediaCalls = 0
    const provider8 = {
      id: 'flowpilot',
      kind: 'http_local' as const,
      isMock: false,
      label: 'FlowPilot Mock',
      getStatus: async () => ({ providerId: 'flowpilot', kind: 'http_local' as const, label: 'FlowPilot', isMock: false, connected: true, authenticated: true, message: 'ok' }),
      capabilities: async () => makeBaseMockCapabilities({ credits: 0 }),
      getCredits: async () => ({ flowBalance: { credits: 1000 } }),
      listFlowProjects: async () => [
        { id: 'fp-proj-A', title: 'Atlas — Projeto A', url: 'https://labs.google/fx/project/fp-proj-A' },
        { id: 'fp-proj-B', title: 'Atlas — Projeto B', url: 'https://labs.google/fx/project/fp-proj-B' },
      ],
      listJobs: async (): Promise<FlowProviderJobResult[]> => [
        {
          externalJobId: 'fp-remote-ONLY-B',
          status: 'completed',
          creditsUsed: 0,
          flowProjectId: 'fp-proj-B',
          requestType: 'image',
          createdAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          assets: [{ id: 'm-B', uri: '/jobs/fp-remote-ONLY-B/files/0', mimeType: 'image/jpeg', metadata: { mediaId: 'm-B' } }],
        },
        {
          externalJobId: 'fp-remote-ONLY-A',
          status: 'completed',
          creditsUsed: 0,
          flowProjectId: 'fp-proj-A',
          requestType: 'image',
          createdAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          assets: [{ id: 'm-A', uri: '/jobs/fp-remote-ONLY-A/files/0', mimeType: 'image/jpeg', metadata: { mediaId: 'm-A' } }],
        },
      ],
      listProjectMedia: async () => {
        listProjectMediaCalls += 1
        return []
      },
      submitImage: async () => {
        return { externalJobId: 'fp-submit-jpg-ing', acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-proj-A' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 0,
        flowProjectId: 'fp-proj-A',
        finishedAt: new Date().toISOString(),
        assets: [
          {
            id: 'media-jpg-single-1',
            uri: `/jobs/${id}/files/0`,
            mimeType: 'image/jpeg',
            metadata: { mediaId: 'media-jpg-single-1', flowpilotJobId: id, fileIndex: 0 },
          },
        ],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        // Simula exatamente o caso real de produção: imagem JPEG 1024x576 gerada COM ingrediente anexado!
        const jpgPath = dest.replace(/\.png$/i, '.jpg')
        const buf = makeUniqueJpeg(`generated-singer-jpg-${Date.now()}`, 1024, 576)
        fs.writeFileSync(jpgPath, buf)
        return { filePath: jpgPath, mimeType: 'image/jpeg', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const refService8 = new FlowReferenceGenerationService({
      provider: provider8 as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })

    // Reconcilia APENAS runA -> vincula SOMENTE fp-remote-ONLY-A e NÃO toca no ledger de runB!
    const recA = await refService8.reconcilePendingReferenceLedgerWithRemoteJobs(fxA.run.id, 'owner-8')
    expect(recA.linkedMissingProviderJobIds).toBe(1)
    expect(aiStudioRepository.getCostLedgerByRequestId('req-iso-A')?.providerJobId).toBe('fp-remote-ONLY-A')
    expect(aiStudioRepository.getCostLedgerByRequestId('req-iso-B')?.providerJobId ?? null).toBeNull()

    // 8B: Executa geração de ref-01-cantor (COM ingrediente oficial anexado + retorno .jpg único)
    // PROVA que listProjectMedia NÃO é chamado (eliminando os 13s-60.7s de bloqueio do Chrome!)
    const t0 = Date.now()
    const res8b = await refService8.executeAuthorizedReferenceGeneration({
      requestId: 'req-iso-A',
      ownerUserId: 'owner-8',
      projectId: fxA.project.id,
      runId: fxA.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic medium portrait of Daniel de Jesus in dark navy knit sweater, warm studio lighting.',
      imageModel: 'Nano Banana 2.1',
      uploadRightsConsented: true,
    })
    const elapsedMs = Date.now() - t0

    expect(res8b.status).toBe('ok')
    expect(listProjectMediaCalls).toBe(0) // ZERO chamada desnecessária ao Chrome!
    expect(elapsedMs).toBeLessThan(2_000)

    const timingsSnap = sharedFlowStageTimings.getSnapshot(10)
    const sample = timingsSnap.recent.find((s) => s.targetId === 'ref-01-cantor')
    expect(sample).toBeTruthy()
    expect(typeof sample?.downloadMs).toBe('number')
    expect(typeof sample?.saveToAtlasMs).toBe('number')
    expect(typeof sample?.persistMs).toBe('number')
    expect(typeof sample?.flowToAtlasVisibleMs).toBe('number')
    expect(sample!.flowToAtlasVisibleMs!).toBeLessThan(1_000)
  })
})
