/**
 * Testes SIMULADOS de integração da Fábrica Multiprojeto (Seção 22 — cenários 1–23).
 *
 * Usa bancos SQLite em memória isolados (`createIsolatedTestDb`) e provedores simulados (sem rede real,
 * sem créditos pagos, sem alterar banco de produção nem interromper instâncias ativas).
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'
import type { RunpodV2Pod } from '../comfy/runpod/RunpodClientV2'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
  getUserDataPath: () => tempRoot,
}))

import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'
import {
  ComfyMultiProjectQueueCoordinator,
  buildComfyCompatibilityKey,
  type ComfyBatchRunnerLike,
} from './ComfyMultiProjectQueueCoordinator'
import type { ActiveLipsyncGpuSession, ComfyLipsyncBatchResult, ExecuteLipsyncBatchInput } from './ComfyLipsyncExecutionService'
import { RunpodTempPodRegistry, type RunpodTempPodClient } from './RunpodTempPodRegistry'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'
import { defaultAiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import {
  recordGeneratedReferenceInGraph,
  type VisualDependencyGraphState,
} from '../../../shared/aiStudio/visualDependencyEngine'
import type { ReferenceVisualQcEvaluator } from './ReferenceVisualQcService'

function writeDummyPng(filePath: string, tag: string): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = Buffer.from(`PNG-SIM-${tag}-${crypto.randomUUID()}`)
  fs.writeFileSync(filePath, buf)
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function makeFakeGraph(
  projectId: string,
  runId: string,
  ownerUserId: string,
  artistName: string,
  charSheetPath: string,
  charSheetSha: string,
  refIds: string[],
  flowProjectId: string,
): VisualDependencyGraphState {
  const now = new Date().toISOString()
  const nodes: VisualDependencyGraphState['nodes'] = {
    'perm-singer': {
      refId: 'perm-singer',
      entityKey: 'perm-singer',
      label: `CharacterSheet Oficial — ${artistName}`,
      nodeKind: 'permanent_singer_identity',
      roleCategory: 'singer_identity',
      status: 'permanent_registered',
      upstreamRefIds: [],
      dependentRefIds: refIds.filter((id) => id.includes('cantor')),
      dependentSceneIds: [],
      plannedPrompt: '',
      plannedPromptPtSummary: '',
      plannedModel: 'Nano Banana 2.1',
      aspectRatio: '16:9',
      continuityRules: [],
      currentVersion: 1,
      currentLocalPath: charSheetPath,
      currentSha256: charSheetSha,
      versionHistory: [],
      qcHistory: [],
      lockedByHuman: true,
      visuallyApprovedByHuman: true,
      createdAt: now,
      updatedAt: now,
    } as unknown as VisualDependencyGraphState['nodes'][string],
  }
  for (const id of refIds) {
    const isSinger = id.includes('cantor')
    const isDependent = id.includes('persp')
    const upstreams = isDependent ? ['ref-cenario-principal'] : isSinger ? ['perm-singer'] : []
    nodes[id] = {
      refId: id,
      entityKey: id,
      label: `${artistName} · ${id}`,
      nodeKind: isSinger ? 'singer_wardrobe' : isDependent ? 'complementary_architecture' : id.includes('microfone') ? 'custom_microphone' : 'primary_architecture',
      roleCategory: isDependent ? 'scenario_perspective' : isSinger ? 'singer_wardrobe' : id.includes('microfone') ? 'microphone' : 'scenario_main',
      status: 'planned',
      upstreamRefIds: upstreams,
      dependentRefIds: id === 'ref-cenario-principal' ? refIds.filter((x) => x.includes('persp')) : [],
      dependentSceneIds: [],
      plannedPrompt: `Photorealistic cinematic shot for ${artistName} (${id}) in warm architectural setting with strict continuity and high fidelity.`,
      plannedPromptPtSummary: `Referência ${id} de ${artistName}`,
      plannedModel: 'Nano Banana 2.1',
      aspectRatio: '16:9',
      continuityRules: [`Preservar identidade de ${artistName}`],
      currentVersion: 0,
      currentLocalPath: null,
      currentSha256: null,
      versionHistory: [],
      qcHistory: [],
      lockedByHuman: false,
      visuallyApprovedByHuman: false,
      createdAt: now,
      updatedAt: now,
    } as unknown as VisualDependencyGraphState['nodes'][string]
  }
  const graph: VisualDependencyGraphState = {
    schemaVersion: 2,
    projectId,
    runId,
    generatedAt: now,
    nodes,
  } as unknown as VisualDependencyGraphState
  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId,
    projectId,
    runId,
    graph,
    flowProjectId,
    flowProjectTitle: `Atlas AI Studio — ${artistName}`,
  })
  return graph
}

function seedArtistRun(
  root: string,
  owner: string,
  artistName: string,
  refIds: string[],
  flowProjectId: string,
  lipsyncPreset: 'ltx-2.3' | 'ltx-2.5' = 'ltx-2.5',
) {
  const dir = path.join(root, artistName.replace(/[^a-z0-9]/gi, '_'))
  const charSheetPath = path.join(dir, 'official', `${artistName}-sheet.png`)
  const charSheetSha = writeDummyPng(charSheetPath, `${artistName}-sheet`)
  const channel = channelRepository.create({
    name: artistName,
    description: `Canal de ${artistName}`,
  })
  aiStudioRepository.upsertArtistProfile({
    ownerUserId: owner,
    channelId: channel.id,
    artistName,
    stageName: artistName,
    characterSheetPath: charSheetPath,
    singerFacePhotos: [charSheetPath],
    singerBodyPhotos: [charSheetPath],
    permanentIdentityNotes: `Identidade oficial imutável de ${artistName}`,
  })
  const project = projectRepository.create({
    name: `Clipe ${artistName}`,
    description: `Produção ${artistName}`,
    projectType: 'music',
    channelId: channel.id,
    projectFolderPath: dir,
  })
  const run = aiStudioRepository.createRun({
    ownerUserId: owner,
    projectId: project.id,
    channelId: channel.id,
    aspectRatio: '16:9',
    imageModel: 'Nano Banana 2.1',
    autonomyLevel: 'autonomous_bounded',
    lipsyncWorkflowPreset: lipsyncPreset,
  })
  makeFakeGraph(project.id, run.id, owner, artistName, charSheetPath, charSheetSha, refIds, flowProjectId)
  return { channel, project, run, dir, charSheetPath, charSheetSha }
}

async function waitFor(fn: () => boolean, timeoutMs = 10_000, label = 'condição') {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (fn()) return
    await new Promise((r) => setTimeout(r, 15))
  }
  throw new Error(`Timeout aguardando ${label} após ${timeoutMs}ms`)
}

function makeFakeSession(podId: string, podName: string): ActiveLipsyncGpuSession {
  return {
    comfyUrl: `https://${podId}-8188.proxy.runpod.net`,
    authToken: 'test-token',
    selectedPod: {
      id: podId,
      name: podName,
      status: 'RUNNING',
      gpuType: 'RTX PRO 4500',
      vramGb: 32,
      costPerHr: 0.64,
      comfyUrl: `https://${podId}-8188.proxy.runpod.net`,
    },
    runpodClient: null,
    startedPodId: podId,
    createdTempPodId: podId,
    createdTempPodName: podName,
    provisioningReport: null,
    leaseAccruedUsdAtStart: 0,
  }
}

describe('Fábrica Multiprojeto Atlas Studio — Validação (Cenários 1–23, simulados)', { timeout: 25_000 }, () => {
  const owner = 'owner-factory-test'

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-factory-test-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('Cenários 1, 2, 15, 16, 17: dois projetos de artistas diferentes geram referências disputando o mesmo Flow sem referências cruzadas nem duplicações', async () => {
    const daniel = seedArtistRun(tempRoot, owner, 'Daniel de Jesus', ['ref-01-cantor', 'ref-cenario-principal', 'ref-cenario-persp-1'], 'flow-proj-daniel')
    const livia = seedArtistRun(tempRoot, owner, 'Livia Serafim', ['ref-01-cantor', 'ref-cenario-principal'], 'flow-proj-livia')

    const gov = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 1, successesToGrow: 2 })
    const executions: Array<{ runId: string; refId: string; flowProjectId: string | null }> = []

    const fakeExecutor = {
      getInjectedFlowProvider: () => null,
      getFlowSceneService: () => ({}),
      async execute(toolName: string, input: { runId: string; projectId: string; ownerUserId: string; referenceId?: string; requestId: string }) {
        expect(toolName).toBe('flow_generate_image')
        const rec = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)!
        const refId = input.referenceId!
        executions.push({ runId: input.runId, refId, flowProjectId: rec.flowProjectId })
        await new Promise((r) => setTimeout(r, 15))
        const proj = projectRepository.get(input.projectId)!
        const outPath = path.join(proj.projectFolderPath!, '04_Referencias', `${refId}_v${Date.now()}.png`)
        const sha = writeDummyPng(outPath, `${input.runId}-${refId}`)
        // Sempre relê o grafo fresco ao gravar (invariante anti-stale)
        const fresh = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)!
        const next = recordGeneratedReferenceInGraph(fresh.graph, {
          refId,
          localPath: outPath,
          relativePath: path.relative(proj.projectFolderPath!, outPath),
          sha256: sha,
          fileSize: 64,
          mimeType: 'image/png',
          flowImageMetaId: `meta-${refId}`,
          externalJobId: `fp-${input.requestId}`,
          flowProjectId: fresh.flowProjectId,
          modelUsed: 'Nano Banana 2.1',
          promptUsed: fresh.graph.nodes[refId]!.plannedPrompt || '',
          creditsUsed: 0,
          sourceOrigins: [],
        })
        aiStudioRepository.saveVisualDependencyGraph({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          graph: next.nextGraph,
          flowProjectId: fresh.flowProjectId,
          flowProjectTitle: fresh.flowProjectTitle,
        })
        return { status: 'ok' as const, requestId: input.requestId, jobId: `fp-${input.requestId}`, cost: { confirmedCredits: 0 }, data: { ok: true } }
      },
    } as unknown as AtlasToolsExecutor

    const approveQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(inp) {
        await new Promise((r) => setTimeout(r, 15))
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: inp.node.currentVersion,
            inspectedSha256: inp.generatedSha256,
            decision: 'approved',
            overallScore: 95,
            summary: `Aprovado fielmente para ${inp.artistProfile?.stageName}`,
            rejectionReasons: [],
            checkedCriteria: [],
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: inp.attemptNumber,
          },
          correctedPrompt: null,
        }
      },
    }

    const orch = new AiStudioProductionOrchestrator({
      executor: fakeExecutor,
      visualQcService: approveQc,
      flowGovernor: gov,
    })

    await Promise.all([
      orch.startReferenceBatch(daniel.run.id, owner, { approvalMode: 'autonomous' }),
      orch.startReferenceBatch(livia.run.id, owner, { approvalMode: 'autonomous' }),
    ])

    await waitFor(() => {
      const s1 = orch.getWorkspaceSnapshot(daniel.run.id, owner).referenceBatch
      const s2 = orch.getWorkspaceSnapshot(livia.run.id, owner).referenceBatch
      return s1?.status === 'completed' && s2?.status === 'completed'
    })

    // Zero duplicações: cada refId de cada projeto gerado exatamente 1 vez
    const pairs = executions.map((e) => `${e.runId}:${e.refId}`)
    expect(new Set(pairs).size).toBe(pairs.length)
    expect(pairs).toHaveLength(5)
    // Isolamento total entre projetos no Flow: Daniel nunca recebeu projeto da Lívia e vice-versa
    expect(executions.filter((e) => e.runId === daniel.run.id).every((e) => e.flowProjectId === 'flow-proj-daniel')).toBe(true)
    expect(executions.filter((e) => e.runId === livia.run.id).every((e) => e.flowProjectId === 'flow-proj-livia')).toBe(true)
    // Identidades permanentes intactas byte a byte
    expect(crypto.createHash('sha256').update(fs.readFileSync(daniel.charSheetPath)).digest('hex')).toBe(daniel.charSheetSha)
    expect(crypto.createHash('sha256').update(fs.readFileSync(livia.charSheetPath)).digest('hex')).toBe(livia.charSheetSha)
    // Capacidade adaptativa subiu após sucessos estáveis
    expect(gov.getCapacity()).toBe(2)
  })

  it('Cenários 4, 5, 17, 18: solicitação manual durante lote automático NÃO bloqueia, associa múltiplos cliques no mesmo alvo, agenda nova versão distinta e prioriza manual sem interromper o lote', async () => {
    const daniel = seedArtistRun(tempRoot, owner, 'Daniel Manual', ['ref-01-cantor', 'ref-cenario-principal', 'ref-microfone'], 'flow-proj-m1')
    const gov = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 1 })
    const dispatchOrder: string[] = []
    let releaseFirst!: () => void
    let firstRefId = ''
    let firstStarted!: () => void
    const firstStartedPromise = new Promise<void>((r) => { firstStarted = r })
    const firstGate = new Promise<void>((r) => { releaseFirst = r })

    const fakeExecutor = {
      getInjectedFlowProvider: () => null,
      getFlowSceneService: () => ({}),
      async execute(_tool: string, input: { runId: string; projectId: string; ownerUserId: string; referenceId?: string; requestId: string }) {
        const refId = input.referenceId!
        dispatchOrder.push(`${input.requestId.startsWith('ui-') ? 'MANUAL' : 'BATCH'}:${refId}`)
        if (dispatchOrder.length === 1) {
          firstRefId = refId
          firstStarted()
          await firstGate
        }
        const proj = projectRepository.get(input.projectId)!
        const outPath = path.join(proj.projectFolderPath!, '04_Referencias', `${refId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.png`)
        const sha = writeDummyPng(outPath, `${refId}-${input.requestId}`)
        const fresh = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)!
        const next = recordGeneratedReferenceInGraph(fresh.graph, {
          refId,
          localPath: outPath,
          relativePath: path.relative(proj.projectFolderPath!, outPath),
          sha256: sha,
          fileSize: 64,
          mimeType: 'image/png',
          flowImageMetaId: `m-${refId}`,
          externalJobId: `fp-${input.requestId}`,
          flowProjectId: fresh.flowProjectId,
          modelUsed: 'Nano Banana 2.1',
          promptUsed: fresh.graph.nodes[refId]!.plannedPrompt || '',
          creditsUsed: 0,
          sourceOrigins: [],
        })
        aiStudioRepository.saveVisualDependencyGraph({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          graph: next.nextGraph,
          flowProjectId: fresh.flowProjectId,
          flowProjectTitle: fresh.flowProjectTitle,
        })
        return { status: 'ok' as const, requestId: input.requestId, jobId: `fp-${input.requestId}`, cost: { confirmedCredits: 0 }, data: { ok: true } }
      },
    } as unknown as AtlasToolsExecutor

    const orch = new AiStudioProductionOrchestrator({
      executor: fakeExecutor,
      flowGovernor: gov,
      referenceBatchMaxParallelItems: 1,
      visualQcService: {
        async evaluateReferenceImage(inp) {
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: inp.node.currentVersion,
              inspectedSha256: inp.generatedSha256,
              decision: 'approved',
              overallScore: 94,
              summary: 'OK',
              rejectionReasons: [],
              checkedCriteria: [],
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: inp.attemptNumber,
            },
            correctedPrompt: null,
          }
        },
      },
    })

    await orch.startReferenceBatch(daniel.run.id, owner, { approvalMode: 'autonomous' })
    await firstStartedPromise

    // Escolhe um alvo diferente do que o lote está executando agora (garante coexistência sem pausa)
    const manualRefId = ['ref-microfone', 'ref-01-cantor', 'ref-cenario-principal'].find((id) => id !== firstRefId)!

    // 1. Solicitação manual para OUTRO alvo ENQUANTO o lote automático roda → NÃO bloqueia!
    const manualOther = await orch.enqueueGeneration(daniel.run.id, owner, {
      kind: 'reference_image',
      referenceId: manualRefId,
    })
    expect(manualOther.attachedToExisting).toBe(false)
    expect(manualOther.status).toBe('queued')
    expect(manualOther.coexistingWithBatch).toBe(true)
    expect(manualOther.priority).toBe('manual')

    // 2. Múltiplos cliques no MESMO alvo → associa ao job existente sem duplicar!
    const secondClick = await orch.enqueueGeneration(daniel.run.id, owner, {
      kind: 'reference_image',
      referenceId: manualRefId,
    })
    expect(secondClick.attachedToExisting).toBe(true)
    expect(secondClick.status).toBe('already_in_progress')
    expect(secondClick.queuedTaskId).toBe(manualOther.queuedTaskId)

    // 3. Solicitação explícita de NOVA VERSÃO para o mesmo alvo → cria regeneração distinta sem sobrescrever!
    const explicitNewVersion = await orch.enqueueGeneration(daniel.run.id, owner, {
      kind: 'reference_image',
      referenceId: manualRefId,
      requestNewVersion: true,
    })
    expect(explicitNewVersion.attachedToExisting).toBe(false)
    expect(explicitNewVersion.status).toBe('scheduled_new_version')
    expect(explicitNewVersion.queuedTaskId).not.toBe(manualOther.queuedTaskId)

    releaseFirst()

    await waitFor(() => {
      const snap = orch.getWorkspaceSnapshot(daniel.run.id, owner)
      const job2 = defaultAiStudioAsyncJobManager.getJob(explicitNewVersion.queuedTaskId)
      return snap.referenceBatch?.status === 'completed' && job2?.status === 'completed'
    }, 3_000, `batch=${orch.getWorkspaceSnapshot(daniel.run.id, owner).referenceBatch?.status} job2=${defaultAiStudioAsyncJobManager.getJob(explicitNewVersion.queuedTaskId)?.status}`).catch((err) => {
      const snap = orch.getWorkspaceSnapshot(daniel.run.id, owner)
      const job1 = defaultAiStudioAsyncJobManager.getJob(manualOther.queuedTaskId)
      const job2 = defaultAiStudioAsyncJobManager.getJob(explicitNewVersion.queuedTaskId)
      throw new Error(`${err.message} | batch=${JSON.stringify({ status: snap.referenceBatch?.status, stage: snap.referenceBatch?.currentStageLabel, items: snap.referenceBatch?.items })} | job1=${job1?.status}:${job1?.errorMessage} | job2=${job2?.status}:${job2?.errorMessage} | order=${JSON.stringify(dispatchOrder)}`)
    })

    // Prioridade manual rodou à frente dos próximos itens do lote, sem interromper o lote!
    expect(dispatchOrder[1]).toBe(`MANUAL:${manualRefId}`)
    // Nova versão distinta preservou a versão anterior no histórico do nó (currentVersion >= 2)
    const manualNode = orch.getWorkspaceSnapshot(daniel.run.id, owner).dependencyGraph!.graph.nodes[manualRefId]!
    expect(manualNode.currentVersion).toBeGreaterThanOrEqual(2)
  })

  it('Cenários 6, 7, 8, 9, 10, 11, 19: recupera erros transitórios (rate limit, upload, download, FlowPilot indisponível), reconcilia timeout sem duplicar e não consome tentativa em falha do avaliador QC', async () => {
    const artist = seedArtistRun(tempRoot, owner, 'Marcio Recovery', ['ref-cenario-principal'], 'flow-proj-rec')
    const gov = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 1,
      cooldownMsByCategory: { rate_limit: 15, temporarily_unavailable: 10, connection_failure: 10 },
    })

    const sequence = [
      'FLOWPILOT_SERVICE_UNAVAILABLE',
      'FLOW_RATE_LIMITED',
      'FLOW_INGREDIENTS_ATTACHMENT_FAILED',
      'FLOW_DOWNLOAD_FAILED',
      'FLOWPILOT_POLL_TIMEOUT',
      'OK',
    ]
    let step = 0
    const seenRequestIds: string[] = []
    let qcCall = 0

    const fakeExecutor = {
      getInjectedFlowProvider: () => null,
      getFlowSceneService: () => ({}),
      async execute(_tool: string, input: { runId: string; projectId: string; ownerUserId: string; referenceId?: string; requestId: string }) {
        seenRequestIds.push(input.requestId)
        const mode = sequence[Math.min(step++, sequence.length - 1)]!
        if (mode === 'FLOWPILOT_SERVICE_UNAVAILABLE') {
          return { status: 'retryable_error' as const, requestId: input.requestId, error: { code: mode, message: 'FlowPilot offline' } }
        }
        if (mode === 'FLOW_RATE_LIMITED') {
          return { status: 'retryable_error' as const, requestId: input.requestId, error: { code: mode, message: '429 rate limit' } }
        }
        if (mode === 'FLOW_INGREDIENTS_ATTACHMENT_FAILED') {
          return { status: 'retryable_error' as const, requestId: input.requestId, error: { code: mode, message: 'upload falhou' } }
        }
        if (mode === 'FLOW_DOWNLOAD_FAILED') {
          // Simula job remoto concluído cujo download falhou → ledger registra providerJobId para reconciliar pelo MESMO requestId
          const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({ ownerUserId: input.ownerUserId, projectId: input.projectId, runId: input.runId })
          aiStudioRepository.reserveCostLedgerEntry({
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            approvalId: anchor.id,
            requestId: input.requestId,
            toolName: 'flow_generate_image',
            referenceId: input.referenceId!,
            sceneNumber: null,
            isMock: false,
            reservedCredits: 0,
            reservedUsd: 0,
            initialStatus: 'uncertain_needs_reconciliation',
            providerJobId: 'fp-dl-job-1',
            errorCode: 'FLOW_DOWNLOAD_FAILED',
          })
          return { status: 'retryable_error' as const, requestId: input.requestId, jobId: 'fp-dl-job-1', error: { code: mode, message: 'download falhou' } }
        }
        if (mode === 'FLOWPILOT_POLL_TIMEOUT') {
          return { status: 'retryable_error' as const, requestId: input.requestId, jobId: 'fp-dl-job-1', error: { code: mode, message: 'timeout remoto' } }
        }
        // Sucesso (recuperação da mídia já gerada)
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.requestId,
          status: 'committed',
          actualCredits: 0,
          generatedImagesCount: 1,
          providerJobId: 'fp-dl-job-1',
        })
        const proj = projectRepository.get(input.projectId)!
        const outPath = path.join(proj.projectFolderPath!, '04_Referencias', `ref_v${step}.png`)
        const sha = writeDummyPng(outPath, `ok-${step}`)
        const fresh = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)!
        const next = recordGeneratedReferenceInGraph(fresh.graph, {
          refId: input.referenceId!,
          localPath: outPath,
          relativePath: path.relative(proj.projectFolderPath!, outPath),
          sha256: sha,
          fileSize: 64,
          mimeType: 'image/png',
          flowImageMetaId: 'meta-ok',
          externalJobId: 'fp-dl-job-1',
          flowProjectId: fresh.flowProjectId,
          modelUsed: 'Nano Banana 2.1',
          promptUsed: fresh.graph.nodes[input.referenceId!]!.plannedPrompt || '',
          creditsUsed: 0,
          sourceOrigins: [],
        })
        aiStudioRepository.saveVisualDependencyGraph({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          graph: next.nextGraph,
          flowProjectId: fresh.flowProjectId,
          flowProjectTitle: fresh.flowProjectTitle,
        })
        return { status: 'ok' as const, requestId: input.requestId, jobId: 'fp-dl-job-1', cost: { confirmedCredits: 0 }, data: { ok: true } }
      },
    } as unknown as AtlasToolsExecutor

    const qc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(inp) {
        qcCall += 1
        if (qcCall === 1) {
          // 1ª chamada: falha do AVALIADOR (infraestrutura) → NÃO deve regenerar a imagem nem consumir tentativa artística!
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: inp.node.currentVersion,
              inspectedSha256: inp.generatedSha256,
              decision: 'rejected',
              overallScore: 0,
              summary: 'Timeout do avaliador',
              rejectionReasons: ['Antigravity indisponível'],
              checkedCriteria: [],
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: inp.attemptNumber,
              evaluatorFailure: true,
            },
            correctedPrompt: null,
          }
        }
        if (qcCall === 2) {
          // 2ª chamada (reavaliação da MESMA imagem): reprovação real do QC → regenera 1 vez com prompt corrigido!
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: inp.node.currentVersion,
              inspectedSha256: inp.generatedSha256,
              decision: 'rejected',
              overallScore: 52,
              summary: 'Iluminação incorreta',
              rejectionReasons: ['Iluminação fria divergente da Bíblia Visual'],
              checkedCriteria: [],
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: inp.attemptNumber,
            },
            correctedPrompt: 'Photorealistic warm 2700K golden cinema scenario matching the Visual Bible with zero cold cast.',
          }
        }
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: inp.node.currentVersion,
            inspectedSha256: inp.generatedSha256,
            decision: 'approved',
            overallScore: 93,
            summary: 'Corrigido e aprovado',
            rejectionReasons: [],
            checkedCriteria: [],
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: inp.attemptNumber,
          },
          correctedPrompt: null,
        }
      },
    }

    const orch = new AiStudioProductionOrchestrator({
      executor: fakeExecutor,
      visualQcService: qc,
      flowGovernor: gov,
      referenceBatchInfraRetry: { baseDelayMs: 5, maxDelayMs: 25, maxRetriesPerItem: 6 },
    })

    await orch.startReferenceBatch(artist.run.id, owner, { approvalMode: 'autonomous', maxRetriesPerRef: 2 })
    await waitFor(() => orch.getWorkspaceSnapshot(artist.run.id, owner).referenceBatch?.status === 'completed', 3_000).catch((err) => {
      const b = orch.getWorkspaceSnapshot(artist.run.id, owner).referenceBatch
      throw new Error(`${err.message} | batch=${JSON.stringify({ status: b?.status, stage: b?.currentStageLabel, item: b?.items['ref-cenario-principal'] })} | step=${step} | qcCall=${qcCall} | reqs=${JSON.stringify(seenRequestIds)}`)
    })

    // Reconciliação após FLOW_DOWNLOAD_FAILED e FLOWPILOT_POLL_TIMEOUT reutilizou o MESMO requestId (sem duplicar pedido)!
    expect(seenRequestIds[4]).toBe(seenRequestIds[3])
    expect(seenRequestIds[5]).toBe(seenRequestIds[3])
    // Avaliador QC foi chamado 3x (falha infra → reavalia mesma imagem → reprovação real → nova versão → aprovação)
    expect(qcCall).toBe(3)
    const finalBatch = orch.getWorkspaceSnapshot(artist.run.id, owner).referenceBatch!
    expect(finalBatch.items['ref-cenario-principal']?.status).toBe('approved')
    expect(finalBatch.transientFailuresRecovered ?? 0).toBeGreaterThanOrEqual(5)
    // Versões anteriores preservadas no grafo (v1 reprovada + v2 aprovada)
    const node = orch.getWorkspaceSnapshot(artist.run.id, owner).dependencyGraph!.graph.nodes['ref-cenario-principal']!
    expect(node.currentVersion).toBe(2)
  })

  it('Cenários 3, 13, 14, 20, 21, 22, 23: ComfyUI multiprojeto (reaproveita Pod compatível, isola LTX-2.3 vs LTX-2.5, encerra GPU sem trabalho, recupera órfão, projeto pausado não bloqueia, e roda em paralelo com Flow)', async () => {
    const p1 = seedArtistRun(tempRoot, owner, 'Daniel Comfy 25A', ['ref-cenario-principal'], 'flow-p1', 'ltx-2.5')
    const p2 = seedArtistRun(tempRoot, owner, 'Livia Comfy 25B', ['ref-cenario-principal'], 'flow-p2', 'ltx-2.5')
    const p3 = seedArtistRun(tempRoot, owner, 'Matthew Comfy 23', ['ref-cenario-principal'], 'flow-p3', 'ltx-2.3')
    const pPaused = seedArtistRun(tempRoot, owner, 'Maggie Paused', ['ref-cenario-principal'], 'flow-p4', 'ltx-2.5')

    // Verifica chaves de compatibilidade LTX-2.5 vs LTX-2.3 (jamais compatíveis entre si)
    const k25a = buildComfyCompatibilityKey({
      workflowPreset: 'ltx-2.5',
      workflowProfileId: 'ltx25-default',
      dockerImage: 'img:2.5',
      gpuAllowlist: ['RTX PRO 4500'],
      useNetworkVolume: true,
      networkVolumeId: 'vol-1',
      dataCenterIds: ['US-TX-3'],
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
    })
    const k23 = buildComfyCompatibilityKey({
      workflowPreset: 'ltx-2.3',
      workflowProfileId: 'ltx23-default',
      dockerImage: 'img:2.3',
      gpuAllowlist: ['RTX PRO 4500'],
      useNetworkVolume: true,
      networkVolumeId: 'vol-1',
      dataCenterIds: ['US-TX-3'],
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
    })
    expect(k25a).not.toBe(k23)

    // Simula RunPod registry + runner ComfyUI rastreando criações, reaproveitamentos e encerramentos de Pod
    const nowMs = Date.parse('2026-11-30T20:00:00Z')
    const registry = new RunpodTempPodRegistry(() => nowMs)
    const createdPods: string[] = []
    const reusedPodCalls: Array<{ runId: string; podId: string; preset: string }> = []
    const tornDownPods: Array<{ podId: string; reason: string }> = []
    const completedRunOrder: string[] = []
    let podSeq = 0

    const fakeRunner: ComfyBatchRunnerLike = {
      async executeLipsyncBatch(input: ExecuteLipsyncBatchInput): Promise<ComfyLipsyncBatchResult> {
        const preset = input.workflowSelection?.preset ?? 'ltx-2.5'
        let sess = input.initialSession ?? null
        if (!sess) {
          podSeq += 1
          const podId = `pod-${podSeq}`
          const podName = `atlas-pilot-temp-${preset.replace(/[^a-z0-9]/g, '')}-${podSeq}`
          createdPods.push(`${podId}:${preset}`)
          registry.recordCreating({
            podName,
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            batchRequestId: input.batchRequestId,
            gpuType: 'RTX PRO 4500',
            costPerHr: 0.64,
            maxLifetimeMinutes: 180,
          })
          registry.markRunning(podName, { podId, gpuType: 'RTX PRO 4500', costPerHr: 0.64 })
          sess = makeFakeSession(podId, podName)
        } else {
          reusedPodCalls.push({ runId: input.runId, podId: sess.createdTempPodId!, preset })
        }
        await new Promise((r) => setTimeout(r, 25))
        completedRunOrder.push(`${input.runId}:${preset}`)
        const keep = Boolean(input.shouldKeepSessionAlive?.(sess))
        if (!keep) {
          tornDownPods.push({ podId: sess.createdTempPodId!, reason: `batch_${input.batchRequestId}_finished` })
          registry.markFinished(sess.createdTempPodId!, { verified: true, detail: 'Terminated' })
        }
        return {
          status: 'ok',
          batchRequestId: input.batchRequestId,
          workflowProfileId: `profile-${preset}`,
          totalRequested: input.scenes.length,
          completedCount: input.scenes.length,
          failedCount: 0,
          skippedCount: 0,
          reusedSingleGpuSession: Boolean(input.initialSession),
          podId: sess.createdTempPodId,
          podName: sess.createdTempPodName,
          gpuType: 'RTX PRO 4500',
          stopVerified: !keep,
          tempPodTerminated: !keep,
          totalEstimatedUsd: 0.42,
          sceneResults: input.scenes.map((s) => ({
            sceneNumber: s.sceneNumber,
            sceneId: s.sceneId,
            requestId: s.requestId,
            status: 'ok',
          })),
          retainedSession: keep ? sess : null,
        }
      },
      async teardownRetainedSession(sess, opts) {
        tornDownPods.push({ podId: sess.createdTempPodId!, reason: opts.reason })
        registry.markFinished(sess.createdTempPodId!, { verified: true, detail: opts.reason })
        return { stopReport: null, tempPodCleanup: { podId: sess.createdTempPodId!, podName: sess.createdTempPodName!, terminated: true, verified: true, detail: opts.reason }, runpodBillingSnapshot: null }
      },
    }

    // Validação de regressão do modo handoff sequencial (capacidade de 1 GPU; multi-GPU paralelo ilimitado é validado em runpodMultiGpuPerProduction.test.ts)
    const coordinator = new ComfyMultiProjectQueueCoordinator({ runner: fakeRunner, tempPodRegistry: registry, singlePodHandoffMode: true })
    // Pausa o projeto Maggie ANTES — não deve bloquear Daniel, Lívia nem Matthew (Cenário 20)!
    coordinator.pauseRun(pPaused.run.id)

    const mkScene = (tag: string) => [
      {
        requestId: `req-${tag}`,
        sceneNumber: 1,
        sceneId: 'V01',
        prompt: 'Singer performing',
        imagePath: path.join(tempRoot, `${tag}.png`),
        audioPath: path.join(tempRoot, `${tag}.wav`),
        audioDurationSec: 5,
      },
    ]

    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: pPaused.project.id,
      runId: pPaused.run.id,
      projectName: pPaused.project.name,
      workflowPreset: 'ltx-2.5',
      gpuAllowlist: ['RTX PRO 4500'],
      networkVolumeId: 'vol-shared',
      dataCenterIds: ['US-TX-3'],
      allowTemporaryPodCreation: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: mkScene('paused'),
      priority: 10,
    })
    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: p1.project.id,
      runId: p1.run.id,
      projectName: p1.project.name,
      workflowPreset: 'ltx-2.5',
      gpuAllowlist: ['RTX PRO 4500'],
      networkVolumeId: 'vol-shared',
      dataCenterIds: ['US-TX-3'],
      allowTemporaryPodCreation: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: mkScene('p1'),
    })
    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: p2.project.id,
      runId: p2.run.id,
      projectName: p2.project.name,
      workflowPreset: 'ltx-2.5',
      gpuAllowlist: ['RTX PRO 4500'],
      networkVolumeId: 'vol-shared',
      dataCenterIds: ['US-TX-3'],
      allowTemporaryPodCreation: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: mkScene('p2'),
    })
    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: p3.project.id,
      runId: p3.run.id,
      projectName: p3.project.name,
      workflowPreset: 'ltx-2.3',
      gpuAllowlist: ['RTX PRO 4500'],
      networkVolumeId: 'vol-shared',
      dataCenterIds: ['US-TX-3'],
      allowTemporaryPodCreation: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: mkScene('p3'),
    })

    // Enquanto ComfyUI renderiza p1/p2/p3, outro projeto gera imagem no Flow simultaneamente (Cenário 3)!
    let flowRanConcurrentlyWithComfy = false
    const gov = new FlowDispatchGovernor({ maxCapacity: 1 })
    const lease = await gov.acquire({ runId: 'run-flow-other', kind: 'image', priority: 'batch', targetKey: 'other:ref:1' })
    flowRanConcurrentlyWithComfy = coordinator.isRunning()
    lease.release({ ok: true })
    expect(flowRanConcurrentlyWithComfy).toBe(true)

    await waitFor(() => !coordinator.isRunning() && completedRunOrder.length === 3, 10_000)

    // 1. Daniel (ltx-2.5) criou pod-1; Lívia (ltx-2.5 compatível) REAPROVEITOU pod-1 sem criar novo Pod (Cenário 21)!
    expect(reusedPodCalls).toEqual([{ runId: p2.run.id, podId: 'pod-1', preset: 'ltx-2.5' }])
    // 2. Antes de Matthew (ltx-2.3 incompatível), pod-1 foi encerrado e pod-2 foi criado para ltx-2.3 (sem misturar versões)!
    expect(createdPods).toEqual(['pod-1:ltx-2.5', 'pod-2:ltx-2.3'])
    // 3. Ao terminar Matthew sem mais projetos elegíveis (Maggie continua pausada), pod-2 foi encerrado imediatamente (Cenário 22)!
    expect(tornDownPods.map((t) => t.podId)).toEqual(['pod-1', 'pod-2'])
    expect(registry.listOpen()).toHaveLength(0)
    // 4. Projeto pausado (Maggie) não rodou e não bloqueou ninguém (Cenário 20)
    expect(completedRunOrder.some((x) => x.startsWith(pPaused.run.id))).toBe(false)

    // 5. Cenário 23: recuperação de Pod temporário órfão após falha do Atlas preservando Pod manual
    registry.recordCreating({
      podName: 'atlas-pilot-temp-ltx25-crash',
      ownerUserId: owner,
      projectId: p1.project.id,
      runId: p1.run.id,
      batchRequestId: 'crash-batch',
      maxLifetimeMinutes: 180,
    })
    registry.markRunning('atlas-pilot-temp-ltx25-crash', { podId: 'pod-orphan-99' })
    const terminatedIds: string[] = []
    const rpClient: RunpodTempPodClient = {
      async getPod(id) {
        return { id, name: id === 'pod-orphan-99' ? 'atlas-pilot-temp-ltx25-crash' : 'manual-pod', status: terminatedIds.includes(id) ? 'TERMINATED' : 'RUNNING' } as RunpodV2Pod
      },
      async listPods() {
        return [
          { id: 'pod-orphan-99', name: 'atlas-pilot-temp-ltx25-crash', status: 'RUNNING' } as RunpodV2Pod,
          { id: 'pod-manual-user', name: 'meu-pod-manual-estavel', status: 'RUNNING' } as RunpodV2Pod,
        ]
      },
      async terminatePod(id) {
        terminatedIds.push(id)
        return { id, status: 'TERMINATED' } as RunpodV2Pod
      },
    }
    const orphanRes = await registry.recoverOrphans({ client: rpClient, reason: 'boot', verifyDelayMs: 1 })
    expect(terminatedIds).toEqual(['pod-orphan-99'])
    expect(orphanRes.some((r) => r.podId === 'pod-orphan-99' && r.outcome === 'orphan_terminated')).toBe(true)

    // 6. Cenários 13 & 14: persistência da fila sobrevive à reinicialização e restaura itens interrompidos
    persistentProductionQueueStore.enqueueItem({
      id: 'sim-restart-item',
      queueKind: 'comfy_lipsync',
      ownerUserId: owner,
      projectId: p1.project.id,
      runId: p1.run.id,
      status: 'running',
      workflowPreset: 'ltx-2.5',
      payload: {
        batchRequestId: 'sim-restart-batch',
        ownerUserId: owner,
        projectId: p1.project.id,
        runId: p1.run.id,
        spec: {
          workflowPreset: 'ltx-2.5',
          workflowProfileId: 'ltx25',
          dockerImage: 'img:2.5',
          gpuAllowlist: ['RTX PRO 4500'],
          useNetworkVolume: true,
          networkVolumeId: null,
          dataCenterIds: [],
          allowTemporaryPodCreation: true,
          terminateTemporaryPodOnFinish: true,
        },
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        autonomousApproval: true,
        maxQcRegenerationsPerScene: 1,
        scenes: mkScene('restart'),
      },
    })
    const recovered = coordinator.recoverOnBoot({ autoStart: false })
    expect(recovered.map((r) => r.id)).toContain('sim-restart-item')
    expect(persistentProductionQueueStore.getItem('sim-restart-item')?.status).toBe('queued')
  })

  it('Cenários 13, 14, 20 (Boot Recovery no Orquestrador): retoma lotes interrompidos por reinício e IGNORA produções pausadas explicitamente pelo usuário', async () => {
    const runInterrupted = seedArtistRun(tempRoot, owner, 'Projeto Interrompido', ['ref-cenario-principal'], 'flow-int')
    const runUserPaused = seedArtistRun(tempRoot, owner, 'Projeto Pausado Usuario', ['ref-cenario-principal'], 'flow-usr')

    // Simula 2 lotes salvos no SQLite antes da reinicialização: um `running` (interrompido) e outro pausado pelo usuário
    const now = new Date().toISOString()
    aiStudioRepository.saveReferenceBatch({
      batchId: 'rb-interrupted',
      ownerUserId: owner,
      projectId: runInterrupted.project.id,
      runId: runInterrupted.run.id,
      approvalMode: 'autonomous',
      status: 'running',
      currentRefId: 'ref-cenario-principal',
      currentStageLabel: 'Gerando...',
      maxRetriesPerRef: 2,
      orderedRefIds: ['ref-cenario-principal'],
      items: {
        'ref-cenario-principal': {
          refId: 'ref-cenario-principal',
          label: 'Cenário',
          topoIndex: 0,
          status: 'generating',
          attempts: 0,
          maxAttempts: 2,
          currentJobId: null,
          providerJobId: null,
          lastError: null,
          lastQcScore: null,
          lastQcSummary: null,
          lastQcRejectionReasons: [],
          promptRevisedCount: 0,
          updatedAt: now,
        },
      },
      totalTargets: 1,
      completedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      pendingCount: 1,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 0,
      startedAt: now,
      elapsedMs: 0,
      lastResumedAt: now,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      updatedAt: now,
    })

    aiStudioRepository.saveReferenceBatch({
      batchId: 'rb-user-paused',
      ownerUserId: owner,
      projectId: runUserPaused.project.id,
      runId: runUserPaused.run.id,
      approvalMode: 'autonomous',
      status: 'paused',
      pauseReason: 'user',
      currentRefId: null,
      currentStageLabel: 'Lote pausado pelo usuário.',
      maxRetriesPerRef: 2,
      orderedRefIds: ['ref-cenario-principal'],
      items: {
        'ref-cenario-principal': {
          refId: 'ref-cenario-principal',
          label: 'Cenário',
          topoIndex: 0,
          status: 'pending',
          attempts: 0,
          maxAttempts: 2,
          currentJobId: null,
          providerJobId: null,
          lastError: null,
          lastQcScore: null,
          lastQcSummary: null,
          lastQcRejectionReasons: [],
          promptRevisedCount: 0,
          updatedAt: now,
        },
      },
      totalTargets: 1,
      completedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      pendingCount: 1,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 0,
      startedAt: now,
      elapsedMs: 0,
      lastResumedAt: now,
      pausedAt: now,
      finishedAt: null,
      errorMessage: null,
      updatedAt: now,
    })
    aiStudioRepository.updateRunStatus(runUserPaused.run.id, { productionState: 'paused', lastCheckpointStep: 'paused_by_user' })

    const ranRunIds: string[] = []
    const fakeExecutor = {
      getInjectedFlowProvider: () => null,
      getFlowSceneService: () => ({}),
      async execute(_tool: string, input: { runId: string; projectId: string; ownerUserId: string; referenceId?: string; requestId: string }) {
        ranRunIds.push(input.runId)
        const proj = projectRepository.get(input.projectId)!
        const outPath = path.join(proj.projectFolderPath!, '04_Referencias', `boot_${Date.now()}.png`)
        const sha = writeDummyPng(outPath, 'boot')
        const fresh = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)!
        const next = recordGeneratedReferenceInGraph(fresh.graph, {
          refId: input.referenceId!,
          localPath: outPath,
          relativePath: path.relative(proj.projectFolderPath!, outPath),
          sha256: sha,
          fileSize: 64,
          mimeType: 'image/png',
          flowImageMetaId: 'meta-boot',
          externalJobId: `fp-${input.requestId}`,
          flowProjectId: fresh.flowProjectId,
          modelUsed: 'Nano Banana 2.1',
          promptUsed: fresh.graph.nodes[input.referenceId!]!.plannedPrompt || '',
          creditsUsed: 0,
          sourceOrigins: [],
        })
        aiStudioRepository.saveVisualDependencyGraph({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          graph: next.nextGraph,
          flowProjectId: fresh.flowProjectId,
          flowProjectTitle: fresh.flowProjectTitle,
        })
        return { status: 'ok' as const, requestId: input.requestId, jobId: `fp-${input.requestId}`, cost: { confirmedCredits: 0 }, data: { ok: true } }
      },
    } as unknown as AtlasToolsExecutor

    const orch = new AiStudioProductionOrchestrator({
      executor: fakeExecutor,
      flowGovernor: new FlowDispatchGovernor({ maxCapacity: 1 }),
      visualQcService: {
        async evaluateReferenceImage(inp) {
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: inp.node.currentVersion,
              inspectedSha256: inp.generatedSha256,
              decision: 'approved',
              overallScore: 95,
              summary: 'OK',
              rejectionReasons: [],
              checkedCriteria: [],
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: inp.attemptNumber,
            },
            correctedPrompt: null,
          }
        },
      },
    })

    const boot = await orch.restorePersistedQueuesOnBoot()
    expect(boot.resumedReferenceBatches).toEqual([runInterrupted.run.id])
    expect(boot.skippedUserPausedRuns).toContain(runUserPaused.run.id)

    await waitFor(() => orch.getWorkspaceSnapshot(runInterrupted.run.id, owner).referenceBatch?.status === 'completed')
    expect(ranRunIds).toEqual([runInterrupted.run.id])
    expect(orch.getWorkspaceSnapshot(runUserPaused.run.id, owner).referenceBatch?.status).toBe('paused')
  })

  it('Benchmark SIMULADO (Antes serial vs Depois pipeline paralela): sobreposição Geração × QC reduz tempo total de referências independentes sem aumentar concorrência do FlowPilot', async () => {
    // 1 ms ≈ 1 s em escala reduzida: FlowPilot serial = 120 ms/img, QC paralelo = 120 ms/img, 4 referências independentes.
    const FLOW_MS = 120
    const QC_MS = 120
    const runBenchmark = async (mode: 'serial_legacy' | 'parallel_decoupled') => {
      const maxParallelItems = mode === 'serial_legacy' ? 1 : 3
      const fx = seedArtistRun(
        tempRoot,
        owner,
        `Bench-${mode}`,
        ['ref-cenario-principal', 'ref-microfone', 'ref-01-cantor', 'ref-prop-01'],
        `flow-bench-${mode}`,
      )
      // FlowPilot 0.1.5 real: estritamente 1 geração por vez (maxCapacity: 1)
      const gov = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 1, initialCapacity: 1 })
      let peakFlowInFlight = 0
      let curFlowInFlight = 0
      let peakQcInFlight = 0
      let curQcInFlight = 0
      let qcOverlappedWithFlow = false
      let totalStageWorkMs = 0

      const fakeExecutor = {
        getInjectedFlowProvider: () => null,
        getFlowSceneService: () => ({}),
        async execute(_t: string, input: { runId: string; projectId: string; ownerUserId: string; referenceId?: string; requestId: string }) {
          const flowT0 = Date.now()
          curFlowInFlight += 1
          peakFlowInFlight = Math.max(peakFlowInFlight, curFlowInFlight)
          if (curQcInFlight > 0) qcOverlappedWithFlow = true
          await new Promise((r) => setTimeout(r, FLOW_MS))
          curFlowInFlight -= 1
          totalStageWorkMs += Date.now() - flowT0
          if (mode === 'serial_legacy') {
            // Simula arquitetura serial antiga onde o QC prendia o slot de geração antes de liberar o próximo item
            const qcSerialT0 = Date.now()
            await new Promise((r) => setTimeout(r, QC_MS))
            totalStageWorkMs += Date.now() - qcSerialT0
          }
          const proj = projectRepository.get(input.projectId)!
          const outPath = path.join(proj.projectFolderPath!, '04_Referencias', `${input.referenceId}_b.png`)
          const sha = writeDummyPng(outPath, `${input.referenceId}`)
          const fresh = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)!
          const next = recordGeneratedReferenceInGraph(fresh.graph, {
            refId: input.referenceId!,
            localPath: outPath,
            relativePath: path.relative(proj.projectFolderPath!, outPath),
            sha256: sha,
            fileSize: 64,
            mimeType: 'image/png',
            flowImageMetaId: `m-${input.referenceId}`,
            externalJobId: `fp-${input.requestId}`,
            flowProjectId: fresh.flowProjectId,
            modelUsed: 'Nano Banana 2.1',
            promptUsed: fresh.graph.nodes[input.referenceId!]!.plannedPrompt || '',
            creditsUsed: 0,
            sourceOrigins: [],
          })
          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            graph: next.nextGraph,
            flowProjectId: fresh.flowProjectId,
            flowProjectTitle: fresh.flowProjectTitle,
          })
          return { status: 'ok' as const, requestId: input.requestId, jobId: `fp-${input.requestId}`, cost: { confirmedCredits: 0 }, data: { ok: true } }
        },
      } as unknown as AtlasToolsExecutor

      const qc: ReferenceVisualQcEvaluator = {
        async evaluateReferenceImage(inp) {
          if (mode === 'parallel_decoupled') {
            const qcT0 = Date.now()
            curQcInFlight += 1
            peakQcInFlight = Math.max(peakQcInFlight, curQcInFlight)
            if (curFlowInFlight > 0) qcOverlappedWithFlow = true
            await new Promise((r) => setTimeout(r, QC_MS))
            curQcInFlight -= 1
            totalStageWorkMs += Date.now() - qcT0
          }
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: inp.node.currentVersion,
              inspectedSha256: inp.generatedSha256,
              decision: 'approved',
              overallScore: 95,
              summary: 'OK',
              rejectionReasons: [],
              checkedCriteria: [],
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: inp.attemptNumber,
            },
            correctedPrompt: null,
          }
        },
      }

      const orch = new AiStudioProductionOrchestrator({
        executor: fakeExecutor,
        visualQcService: qc,
        flowGovernor: gov,
        referenceBatchMaxParallelItems: maxParallelItems,
      })

      const t0 = Date.now()
      const startedSnap = await orch.startReferenceBatch(fx.run.id, owner, { approvalMode: 'autonomous' })
      const batchId = startedSnap.referenceBatch!.batchId
      await waitFor(() => aiStudioRepository.getReferenceBatch(batchId)?.status === 'completed', 5_000)
      return {
        elapsedMs: Date.now() - t0,
        totalStageWorkMs,
        peakFlowInFlight,
        peakQcInFlight,
        qcOverlappedWithFlow,
      }
    }

    const serialBefore = await runBenchmark('serial_legacy')
    const parallelAfter = await runBenchmark('parallel_decoupled')

    console.log('[SIMULATED PIPELINE BENCHMARK — 4 refs, 120ms Flow + 120ms QC, FlowPilot capacity=1]', {
      serialBeforeMs: serialBefore.elapsedMs,
      serialStageWorkMs: serialBefore.totalStageWorkMs,
      parallelAfterMs: parallelAfter.elapsedMs,
      parallelStageWorkMs: parallelAfter.totalStageWorkMs,
      speedupVsOwnSerialWorkPct: Number(
        (((parallelAfter.totalStageWorkMs - parallelAfter.elapsedMs) / parallelAfter.totalStageWorkMs) * 100).toFixed(1),
      ),
      qcOverlappedWithFlow: parallelAfter.qcOverlappedWithFlow,
      peakFlowInFlight: parallelAfter.peakFlowInFlight,
    })

    // Concorrência real do FlowPilot (1) estritamente respeitada em ambos
    expect(serialBefore.peakFlowInFlight).toBe(1)
    expect(parallelAfter.peakFlowInFlight).toBe(1)
    // No modo serial antigo não há sobreposição (tempo de parede >= soma dos tempos de etapa)
    expect(serialBefore.qcOverlappedWithFlow).toBe(false)
    expect(serialBefore.elapsedMs).toBeGreaterThanOrEqual(serialBefore.totalStageWorkMs)
    // Na pipeline paralela o QC se sobrepõe à próxima geração e o tempo total cai abaixo da soma serial das suas próprias etapas
    expect(parallelAfter.qcOverlappedWithFlow).toBe(true)
    expect(parallelAfter.elapsedMs).toBeLessThan(parallelAfter.totalStageWorkMs)
  })
})
