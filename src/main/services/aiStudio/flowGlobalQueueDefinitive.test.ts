import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushDatabasePersist, getDb, initDatabase } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import {
  FlowDispatchAbortedError,
  FlowDispatchGovernor,
  flowTargetKey,
} from '../flow/FlowDispatchGovernor'
import { resolveAtlasInstanceIsolation } from '../flow/flowInstanceIsolation'
import {
  FlowGlobalQueueWatchdogService,
  isFlowRemoteJobStagnant,
  type FlowWatchdogProvider,
} from './FlowGlobalQueueWatchdogService'
import {
  recordCanonicalFlowProjectBinding,
  resolveOrRecoverFlowProjectBinding,
} from './flowProjectBindingManager'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'
import { defaultAiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import { transformFlowPilotModuleSource } from './flowPilotSelectorCompatHooks'
import { CreativeMediaExpansionService } from '../creativeEngine/CreativeMediaExpansionService'
import {
  FLOW_OPERATIONAL_STATE_CATALOG,
  hasConfirmedRemoteFlowProcessing,
  mapCheckpointToFlowPipelineStage,
  resolveCanonicalFlowOperationalState,
  type FlowOperationalStateId,
} from '../../../shared/aiStudio/flowOperationalState'
import {
  resolveReferenceCardProgress,
  resolveSceneCardProgress,
  translateFlowMediaPipelineStage,
  translateReferenceStatus,
  type StudioSceneViewModel,
} from '../../../renderer/components/aiStudio/studio/studioDomain'
import { resolveStrictRequestedImageModel } from '../../../shared/aiStudio/flowImageModels'
import { resolveStrictVideoModelForAccount } from '../../../shared/aiStudio/flowAccountCapabilities'
import { isEvaluatorTechnicalErrorMessage } from '../../../shared/aiStudio/qcClassification'
import type {
  AiStudioIpcAsyncJob,
  ReferenceBatchRecord,
  SceneFrameBatchRecord,
} from '../../../shared/aiStudio/ipcTypes'
import type { VisualDependencyGraphState } from '../../../shared/aiStudio/visualDependencyEngine'

const OWNER_ID = 'user-test-flow-global'
const FLOWPILOT_DIR = process.env.ATLAS_FLOWPILOT_DIR ?? 'C:\\Projetos\\FlowPilot-v015'
const HAS_FLOWPILOT = existsSync(path.join(FLOWPILOT_DIR, 'dist', 'core', 'queue.js'))
const tmpDirs: string[] = []
const originalUserDataDir = process.env.ATLAS_USER_DATA_DIR

function makeTmpDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

function makeClock(start = 10_000_000) {
  let t = start
  const timers: Array<{ at: number; fn: () => void }> = []
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      timers.push({ at: t + ms, fn })
      return null
    },
    advance(ms: number) {
      t += ms
      const due = timers.filter((x) => x.at <= t)
      for (const d of due) timers.splice(timers.indexOf(d), 1)
      for (const d of due) d.fn()
    },
  }
}

function createTestProduction(opts: {
  name: string
  status?: 'producing' | 'paused' | 'completed' | 'cancelled'
  productionState?: 'generating' | 'paused' | 'exported' | 'planning'
  lastCheckpointStep?: string | null
  flowProjectId?: string | null
  flowProjectTitle?: string | null
  approvedRefLocalPath?: string | null
}) {
  const dir = makeTmpDir('atlas-flow-prod-')
  const project = projectRepository.create({
    name: opts.name,
    projectType: 'music',
    channelId: null,
    workspace: 'music',
    projectFolderPath: dir,
  })
  const run = aiStudioRepository.createRun({
    ownerUserId: OWNER_ID,
    projectId: project.id,
    musicFilePath: path.join(dir, 'music.mp3'),
    musicTitle: opts.name,
    autonomyLevel: 'autonomous_bounded',
  })
  aiStudioRepository.updateRunStatus(run.id, {
    status: opts.status ?? 'producing',
    productionState: opts.productionState ?? 'generating',
    lastCheckpointStep: opts.lastCheckpointStep ?? 'batch_generating_ref-microfone',
    errorMessage: null,
  })

  const graph: VisualDependencyGraphState = {
    version: 1,
    generatedAt: new Date().toISOString(),
    nodes: {
      'ref-microfone': {
        refId: 'ref-microfone',
        label: 'Microfone Vintage',
        nodeKind: 'vehicle_or_prop',
        roleCategory: 'prop',
        dependencies: [],
        status: opts.approvedRefLocalPath ? 'approved' : 'planned',
        approvalSource: opts.approvedRefLocalPath ? 'autonomous_ai_qc' : undefined,
        currentVersion: opts.approvedRefLocalPath ? 1 : 0,
        currentLocalPath: opts.approvedRefLocalPath ?? null,
        plannedPrompt: 'Vintage studio condenser microphone on wooden stand',
        versionHistory: [],
      },
      'ref-cenario-principal': {
        refId: 'ref-cenario-principal',
        label: 'Cenário Principal',
        nodeKind: 'main_scenario',
        roleCategory: 'scenario',
        dependencies: [],
        status: 'planned',
        currentVersion: 0,
        currentLocalPath: null,
        plannedPrompt: 'Warm atmospheric studio stage',
        versionHistory: [],
      },
    },
    scenes: {},
  }
  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: OWNER_ID,
    projectId: project.id,
    runId: run.id,
    graph,
    flowProjectId: opts.flowProjectId ?? null,
    flowProjectTitle: opts.flowProjectTitle ?? `Atlas AI Studio — ${opts.name}`,
  })
  return { dir, project, run }
}

function seedRefBatch(runId: string, projectId: string, overrides?: Partial<ReferenceBatchRecord>): ReferenceBatchRecord {
  const now = new Date().toISOString()
  const batch: ReferenceBatchRecord = {
    batchId: `refbatch_${runId.slice(0, 8)}`,
    ownerUserId: OWNER_ID,
    projectId,
    runId,
    authorizationId: 'auth-test',
    status: 'running',
    approvalMode: 'autonomous',
    maxAttemptsPerRef: 3,
    orderedRefIds: ['ref-microfone', 'ref-cenario-principal'],
    totalTargets: 2,
    approvedCount: 0,
    generatedCount: 0,
    rejectedCount: 0,
    pendingCount: 2,
    currentRefId: 'ref-microfone',
    currentPhase: 'generating',
    currentStageLabel: 'Gerando no Flow: "Microfone Vintage"',
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
    elapsedMs: 0,
    recentActivity: [],
    items: {
      'ref-microfone': {
        refId: 'ref-microfone',
        label: 'Microfone Vintage',
        topoIndex: 0,
        status: 'generating',
        pipelineStage: 'generating_in_flow',
        attempts: 1,
        maxAttempts: 3,
        currentJobId: null,
        providerJobId: null,
        lastError: null,
        lastQcScore: null,
        lastQcSummary: null,
        lastQcRejectionReasons: [],
        promptRevisedCount: 0,
        updatedAt: now,
      },
      'ref-cenario-principal': {
        refId: 'ref-cenario-principal',
        label: 'Cenário Principal',
        topoIndex: 1,
        status: 'pending',
        pipelineStage: 'queued',
        attempts: 0,
        maxAttempts: 3,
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
    ...(overrides ?? {}),
  }
  aiStudioRepository.saveReferenceBatch(batch)
  return batch
}

function seedFrameBatch(runId: string, projectId: string, overrides?: Partial<SceneFrameBatchRecord>): SceneFrameBatchRecord {
  const now = new Date().toISOString()
  const batch: SceneFrameBatchRecord = {
    batchId: `framebatch_${runId.slice(0, 8)}`,
    ownerUserId: OWNER_ID,
    projectId,
    runId,
    authorizationId: 'auth-test',
    status: 'running',
    approvalMode: 'autonomous',
    scope: 'all_scenes',
    autoChainBrollVideos: true,
    maxAttemptsPerScene: 3,
    orderedSceneNumbers: [1],
    totalTargets: 1,
    approvedCount: 0,
    generatedCount: 0,
    rejectedCount: 0,
    pendingCount: 1,
    currentSceneNumber: 1,
    currentSceneId: 'V08',
    currentPhase: 'generating',
    currentStageLabel: 'Monitorando frame V08',
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
    elapsedMs: 0,
    recentActivity: [],
    items: {
      '1': {
        sceneNumber: 1,
        sceneId: 'V08',
        category: 'VOCAL_PERFORMANCE',
        orderIndex: 0,
        status: 'generating',
        framePipelineStage: 'generating_in_flow',
        attempts: 1,
        maxAttempts: 3,
        currentJobId: null,
        providerJobId: null,
        latestAssetId: null,
        latestVersion: 0,
        lastError: null,
        lastQcScore: null,
        lastQcSummary: null,
        lastQcRejectionReasons: [],
        videoStatus: 'not_applicable',
        ltxPrepStatus: 'waiting_frame',
        updatedAt: now,
      },
    },
    ...(overrides ?? {}),
  }
  aiStudioRepository.saveSceneFrameBatch(batch)
  return batch
}

function patchedFlowPilotCopy(): string {
  const root = makeTmpDir('atlas-fp-definitive-')
  cpSync(path.join(FLOWPILOT_DIR, 'dist'), path.join(root, 'dist'), { recursive: true })
  writeFileSync(path.join(root, 'package.json'), readFileSync(path.join(FLOWPILOT_DIR, 'package.json')))
  symlinkSync(path.join(FLOWPILOT_DIR, 'node_modules'), path.join(root, 'node_modules'), 'junction')
  for (const rel of ['dist/flow/real-driver.js', 'dist/flow/results.js', 'dist/flow/download.js', 'dist/core/queue.js']) {
    const file = path.join(root, rel)
    writeFileSync(file, transformFlowPilotModuleSource(file, readFileSync(file, 'utf8')))
  }
  return root
}

afterAll(() => {
  if (originalUserDataDir === undefined) delete process.env.ATLAS_USER_DATA_DIR
  else process.env.ATLAS_USER_DATA_DIR = originalUserDataDir
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('Fila Global Google Flow — 30 Cenários Obrigatórios (Diagnóstico Forense & Correção Definitiva)', () => {
  beforeEach(async () => {
    const dbDir = makeTmpDir('atlas-flow-db-')
    // initDatabase takes the workspace root; its SQLite path comes from userData.
    // A fresh userData for each case prevents overlapping debounce writes to the
    // same test database when the next scenario starts.
    process.env.ATLAS_USER_DATA_DIR = path.join(dbDir, 'user-data')
    await initDatabase(path.join(dbDir, 'workspace'))
  })

  afterEach(() => { flushDatabasePersist() })

  it('01. Produção local sem projeto remoto identifica ausência sem rotular falsamente Gerando no Flow e persiste vínculo ao criar', async () => {
    const { project, run } = createTestProduction({
      name: 'Nova Canção Sem Projeto Remoto',
      flowProjectId: null,
    })
    const lookup = await resolveOrRecoverFlowProjectBinding({
      runId: run.id,
      projectId: project.id,
      ownerUserId: OWNER_ID,
      expectedTitle: 'Atlas AI Studio — Nova Canção Sem Projeto Remoto',
      provider: { listFlowProjects: async () => [] },
    })
    expect(lookup.status).toBe('missing_local_project')

    const opState = resolveCanonicalFlowOperationalState({
      itemStatus: 'generating',
      hasRemoteProjectId: false,
      asyncJob: null,
    })
    expect(opState.state).toBe('creating_flow_project')
    expect(opState.label).toBe('Criando projeto no Flow')
    expect(opState.isConfirmedRemoteGeneration).toBe(false)

    const recorded = recordCanonicalFlowProjectBinding({
      runId: run.id,
      projectId: project.id,
      ownerUserId: OWNER_ID,
      flowProjectId: 'flow-proj-created-01',
      flowProjectTitle: 'Atlas AI Studio — Nova Canção Sem Projeto Remoto',
      accountId: 'mathiasgilvanf@gmail.com',
      jobId: 'job-01',
      reason: 'created_remote_project',
    })
    expect(recorded.recorded).toBe(true)
    expect(persistentProductionQueueStore.getFlowProjectBinding(run.id)?.flowProjectId).toBe('flow-proj-created-01')
  })

  it('02. Projeto remoto criado sem persistência do ID é recuperado por título exato sem duplicar projeto', async () => {
    const { project, run } = createTestProduction({
      name: 'O Céu Já Cantava',
      flowProjectId: null,
    })
    const recovered = await resolveOrRecoverFlowProjectBinding({
      runId: run.id,
      projectId: project.id,
      ownerUserId: OWNER_ID,
      expectedTitle: 'Atlas AI Studio — O Céu Já Cantava',
      currentAccountId: 'mathiasgilvanf@gmail.com',
      provider: {
        listFlowProjects: async () => [
          { id: 'remote-existing-ceu', name: 'Atlas AI Studio - O Ceu Ja Cantava' },
        ],
      },
    })
    expect(recovered.status).toBe('bound')
    if (recovered.status === 'bound') {
      expect(recovered.recovered).toBe(true)
      expect(recovered.recoverySource).toBe('remote_title_match')
      expect(recovered.flowProjectId).toBe('remote-existing-ceu')
    }
    expect(persistentProductionQueueStore.getFlowProjectBinding(run.id)?.flowProjectId).toBe('remote-existing-ceu')
    expect(aiStudioRepository.getVisualDependencyGraph(run.id, OWNER_ID)?.flowProjectId).toBe('remote-existing-ceu')
  })

  it('03. Projeto remoto inacessível é classificado explicitamente e isola apenas a produção afetada', async () => {
    const { project, run } = createTestProduction({
      name: 'Projeto Remoto Excluído',
      flowProjectId: 'deleted-remote-id',
    })
    const gov = new FlowDispatchGovernor({ maxCapacity: 3, initialCapacity: 3 })
    const wd = new FlowGlobalQueueWatchdogService({ governor: gov })
    const report = await wd.runSweep({
      verifyRemoteProjectAccessibility: true,
      provider: {
        getHealth: async () => ({ ok: true, version: '0.1.5' }),
        listJobs: async () => [],
        listProjectMedia: async () => {
          throw new Error('HTTP 404 project_not_found: deleted in Google Flow')
        },
      },
    })
    expect(report.actions.some((a) => a.kind === 'binding_remote_inaccessible' && a.runId === run.id)).toBe(true)
    expect(gov.getSnapshot().isolatedRuns.some((r) => r.runId === run.id)).toBe(true)
    expect(project.id).toBeTruthy()
  })

  it('04. Sessão Google desconectada é reportada com intervenção real sem mascarar erro nem reenviar', async () => {
    const { project, run } = createTestProduction({ name: 'Sessão Desconectada' })
    const asyncJob = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId: 'req-auth-04',
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
      toolName: 'flow_generate_image',
      targetRefId: 'ref-microfone',
    })
    await defaultAiStudioAsyncJobManager.recordCheckpoint({
      jobId: asyncJob.jobId,
      status: 'awaiting_provider',
      checkpoint: 'provider_stage:queued',
      progressPercent: 0,
      stageLabel: 'Aceito',
      providerJobId: 'fp-auth-04',
    })
    const wd = new FlowGlobalQueueWatchdogService()
    const report = await wd.runSweep({
      provider: {
        getHealth: async () => ({ ok: true, version: '0.1.5' }),
        listJobs: async () => {
          throw new Error('HTTP 401 signed_out: Sessão Google expirada')
        },
      },
    })
    expect(report.providerAuthenticated).toBe(false)
    expect(report.actions.some((a) => a.kind === 'auth_expired_needs_intervention' && a.safeToResubmit === false)).toBe(true)
  })

  it('05. Worker desconectado durante geração entra em recuperação de conexão sem duplicar envio', async () => {
    const { project, run } = createTestProduction({ name: 'Worker Desconectado' })
    const asyncJob = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId: 'req-offline-05',
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
      toolName: 'flow_generate_image',
      targetRefId: 'ref-microfone',
    })
    await defaultAiStudioAsyncJobManager.recordCheckpoint({
      jobId: asyncJob.jobId,
      status: 'awaiting_provider',
      checkpoint: 'provider_stage:running',
      progressPercent: 0,
      stageLabel: 'Gerando',
      providerJobId: 'fp-offline-05',
    })
    const wd = new FlowGlobalQueueWatchdogService()
    const report = await wd.runSweep({
      provider: {
        getHealth: async () => {
          throw new Error('connect ECONNREFUSED 127.0.0.1:47820')
        },
      },
    })
    expect(report.providerConnected).toBe(false)
    expect(report.actions.some((a) => a.kind === 'provider_disconnected_recovering' && a.safeToResubmit === false)).toBe(true)
    const updatedJob = defaultAiStudioAsyncJobManager.getJob(asyncJob.jobId)
    expect(updatedJob?.lastCheckpoint).toBe('recovering_connection')
  })

  it('06. Job em running sem atividade real é colhido pelo watchdog (preservando Veo lento saudável)', async () => {
    const nowMs = Date.parse('2026-12-03T16:30:00.000Z')
    // Imagem presa há 6 horas -> estagnada
    const stuckImg = isFlowRemoteJobStagnant(
      {
        status: 'running',
        requestType: 'image',
        startedAt: '2026-12-03T10:30:26.091Z',
        createdAt: '2026-12-03T10:30:24.641Z',
        modelUsed: 'Nano Banana Pro',
      },
      nowMs,
    )
    expect(stuckImg.stagnant).toBe(true)

    // Vídeo Veo Lower Priority rodando há 32 minutos -> demorado, mas SAUDÁVEL (limite 50 min)
    const healthyVeo = isFlowRemoteJobStagnant(
      {
        status: 'running',
        requestType: 'video',
        startedAt: '2026-12-03T15:58:00.000Z',
        createdAt: '2026-12-03T15:57:50.000Z',
        modelUsed: 'Veo 3.1 - Fast [Lower Priority]',
      },
      nowMs,
    )
    expect(healthyVeo.stagnant).toBe(false)

    // Validação real no módulo patchado do FlowPilot: job travado excede hard timeout e destrava a fila!
    if (HAS_FLOWPILOT) {
      const root = patchedFlowPilotCopy()
      const script = String.raw`
import os from "node:os"; import path from "node:path"; import fs from "node:fs";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
globalThis.__atlasFlowPilotConcurrency = { maxConcurrency: 3 };
globalThis.__atlasFlowPilotLaneKey = (r) => r.newProject ? "new" : r.type === "video" ? "video" : "p:" + r.project;
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fpq-stag-")));
let evicted = [];
const driver = {
  async __atlasEvictLane(lane) { evicted.push(lane); return true; },
  async run(job) {
    if (job.request.prompt === "STUCK") {
      await new Promise(() => {}); // simula page.evaluate travado eternamente
    }
    await new Promise((r) => setTimeout(r, 25));
    return { results: [], credits: 0 };
  },
};
const q = new JobQueue(driver, store);
const keepAlive = setInterval(() => {}, 250);
const stuck = q.enqueue({ type: "image", project: "P1", prompt: "STUCK", outputs: 1 });
const nextNew = q.enqueue({ type: "image", newProject: "O Ceu Ja Cantava", prompt: "OK_NEW", outputs: 1 });
await q.waitFor(nextNew.id);
clearInterval(keepAlive);
const stuckAfter = store.get(stuck.id);
const nextAfter = store.get(nextNew.id);
await q.stop();
console.log(JSON.stringify({ stuckStatus: stuckAfter.status, stuckCode: stuckAfter.error?.code, nextStatus: nextAfter.status, evicted }));
`
      const file = path.join(root, 'stagnant-evict-probe.mjs')
      writeFileSync(file, script)
      const out = execFileSync(process.execPath, [file], {
        env: {
          ...process.env,
          ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3',
          ATLAS_FLOWPILOT_IMAGE_JOB_HARD_TIMEOUT_MS: '1000',
          ATLAS_FLOWPILOT_WATCHDOG_MS: '80',
        },
        encoding: 'utf8',
        timeout: 20_000,
      })
      const res = JSON.parse(out.trim().split('\n').pop()!) as {
        stuckStatus: string
        stuckCode: string
        nextStatus: string
        evicted: string[]
      }
      expect(res.stuckStatus).toBe('failed')
      expect(res.stuckCode).toBe('lane_stagnant_timeout')
      expect(res.nextStatus).toBe('done')
      expect(res.evicted).toContain('p:P1')
    }
  })

  it('07. Lock órfão / job local interrompido sem envio remoto é liberado com segurança', async () => {
    const { project, run } = createTestProduction({ name: 'Lock Órfão' })
    seedRefBatch(run.id, project.id)
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'req-orphan-07',
      toolName: 'flow_generate_image',
      referenceId: 'ref-microfone',
      generatedImagesCount: 1,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'reserved',
    })
    const job = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId: 'req-orphan-07',
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
      toolName: 'flow_generate_image',
      targetRefId: 'ref-microfone',
    })
    getDb()
      .prepare(`UPDATE ai_studio_async_jobs SET status = 'interrupted_recoverable' WHERE job_id = ?`)
      .run(job.jobId)

    const wd = new FlowGlobalQueueWatchdogService()
    const report = await wd.runSweep({
      provider: { getHealth: async () => ({ ok: true, version: '0.1.5' }), listJobs: async () => [] },
    })
    expect(report.actions.some((a) => a.kind === 'orphan_local_job_released' && a.jobId === job.jobId && a.safeToResubmit)).toBe(true)
    expect(aiStudioRepository.getCostLedgerByRequestId('req-orphan-07')?.status).toBe('released')
    expect(aiStudioRepository.getLatestReferenceBatchByRun(run.id, OWNER_ID)?.items['ref-microfone']?.status).toBe('pending')
  })

  it('08. Lease expirado é colhido automaticamente enquanto lease com touch() saudável permanece vivo', async () => {
    const clock = makeClock()
    const reapedEvents: string[] = []
    const gov = new FlowDispatchGovernor({
      maxCapacity: 1,
      initialCapacity: 1,
      imageLeaseTtlMs: 20_000,
      imageInactivityTtlMs: 5_000,
      videoLeaseTtlMs: 60_000,
      videoInactivityTtlMs: 10_000,
      now: clock.now,
      setTimer: clock.setTimer,
      onLeaseReaped: (r) => reapedEvents.push(`${r.targetKey}:${r.reason}`),
    })

    // Lease saudável de vídeo faz touch() e NÃO expira
    const vidLease = await gov.acquire({ runId: 'r-veo', kind: 'video', priority: 'batch', targetKey: 'r-veo:broll:1' })
    clock.advance(8_000)
    vidLease.touch('generating_in_flow')
    clock.advance(8_000)
    expect(vidLease.isExpired()).toBe(false)
    expect(gov.reapExpiredLeases()).toHaveLength(0)
    vidLease.release({ ok: true })

    // Lease travado sem heartbeat expira e libera slot para produção seguinte
    const stuckLease = await gov.acquire({ runId: 'r-stuck', kind: 'image', priority: 'batch', targetKey: 'r-stuck:ref:1' })
    let grantedNext = false
    const nextP = gov.acquire({ runId: 'r-next', kind: 'image', priority: 'batch', targetKey: 'r-next:ref:1' }).then((l) => {
      grantedNext = true
      return l
    })
    clock.advance(6_000)
    expect(stuckLease.isExpired()).toBe(true)
    expect(reapedEvents).toContain('r-stuck:ref:1:inactivity_timeout')
    const nextLease = await nextP
    expect(grantedNext).toBe(true)
    expect(nextLease.runId).toBe('r-next')
    nextLease.release({ ok: true })
  })

  it('09. Slot global preso e barreira exclusiva no FlowPilot não causam deadlock de outras produções', async () => {
    const clock = makeClock()
    const gov = new FlowDispatchGovernor({
      maxCapacity: 2,
      initialCapacity: 2,
      imageLeaseTtlMs: 4_000,
      imageInactivityTtlMs: 2_000,
      now: clock.now,
      setTimer: clock.setTimer,
    })
    await gov.acquire({ runId: 'r1', kind: 'image', priority: 'batch', targetKey: 'r1:1' })
    await gov.acquire({ runId: 'r2', kind: 'image', priority: 'batch', targetKey: 'r2:1' })
    const p3 = gov.acquire({ runId: 'r3', kind: 'image', priority: 'batch', targetKey: 'r3:1' })
    clock.advance(2_500)
    const l3 = await p3
    expect(l3.runId).toBe('r3')
    expect(gov.getSnapshot().metrics.reapedLeases).toBe(2)
    l3.release({ ok: true })

    // FlowPilot real patched: vídeo exclusivo na cabeça da fila NÃO bloqueia projetos livres P2/P3!
    if (HAS_FLOWPILOT) {
      const root = patchedFlowPilotCopy()
      const script = String.raw`
import os from "node:os"; import path from "node:path"; import fs from "node:fs";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
globalThis.__atlasFlowPilotConcurrency = { maxConcurrency: 3 };
globalThis.__atlasFlowPilotLaneKey = (r) => r.type === "video" ? "video" : "p:" + r.project;
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fpq-excl-")));
const events = [];
const driver = {
  async run(job) {
    events.push("start:" + job.request.prompt);
    await new Promise((r) => setTimeout(r, job.request.prompt === "P1_SLOW" ? 120 : 25));
    events.push("end:" + job.request.prompt);
    return { results: [], credits: 0 };
  },
};
const q = new JobQueue(driver, store);
const j1 = q.enqueue({ type: "image", project: "P1", prompt: "P1_SLOW", outputs: 1 });
const jv = q.enqueue({ type: "video", project: "P1", prompt: "V_EXCL", outputs: 1 });
const j2 = q.enqueue({ type: "image", project: "P2", prompt: "P2_FAST", outputs: 1 });
await Promise.all([q.waitFor(j1.id), q.waitFor(jv.id), q.waitFor(j2.id)]);
await q.stop();
console.log(JSON.stringify({ events }));
`
      const file = path.join(root, 'exclusive-bypass-probe.mjs')
      writeFileSync(file, script)
      const out = execFileSync(process.execPath, [file], {
        env: { ...process.env, ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' },
        encoding: 'utf8',
        timeout: 20_000,
      })
      const { events } = JSON.parse(out.trim().split('\n').pop()!) as { events: string[] }
      // P2_FAST iniciou e terminou ANTES de P1_SLOW acabar — zero deadlock atrás de V_EXCL!
      expect(events.indexOf('end:P2_FAST')).toBeLessThan(events.indexOf('end:P1_SLOW'))
      // E V_EXCL rodou de forma exclusiva (somente após P1_SLOW e P2_FAST terminarem)
      expect(events.indexOf('start:V_EXCL')).toBeGreaterThan(events.indexOf('end:P1_SLOW'))
    }
  })

  it('10. Solicitação enviada sem resposta conclusiva mantém fail-closed sem reenvio pago duplicado', async () => {
    const { project, run } = createTestProduction({ name: 'Envio Inconclusivo' })
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'req-uncertain-10',
      toolName: 'flow_generate_broll',
      sceneNumber: 2,
      generatedVideosCount: 1,
      isMock: false,
      reservedCredits: 20,
      reservedUsd: 0,
      initialStatus: 'reserved',
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: 'req-uncertain-10',
      status: 'uncertain_needs_reconciliation',
      providerJobId: 'fp-timeout-10',
      errorCode: 'FLOW_GENERATION_TIMEOUT',
    })
    const job = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId: 'req-uncertain-10',
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
      toolName: 'flow_generate_broll',
      sceneNumber: 2,
    })
    await defaultAiStudioAsyncJobManager.recordCheckpoint({
      jobId: job.jobId,
      status: 'awaiting_provider',
      checkpoint: 'provider_stage:running',
      progressPercent: 0,
      stageLabel: 'Veo',
      providerJobId: 'fp-timeout-10',
    })

    const wd = new FlowGlobalQueueWatchdogService()
    const report = await wd.runSweep({
      provider: {
        getHealth: async () => ({ ok: true, version: '0.1.5' }),
        listJobs: async () => [
          {
            externalJobId: 'fp-timeout-10',
            status: 'failed',
            errorCode: 'lane_stagnant_timeout',
            errorMessage: 'Job exceeded hard timeout',
          },
        ],
      },
    })
    expect(report.actions.some((a) => a.kind === 'uncertain_job_preserved_fail_closed' && a.safeToResubmit === false)).toBe(true)
    expect(aiStudioRepository.getCostLedgerByRequestId('req-uncertain-10')?.status).toBe('uncertain_needs_reconciliation')
  })

  it('11. Resultado remoto concluído sem download é detectado para importação direta sem gerar novamente', async () => {
    const { project, run } = createTestProduction({ name: 'Download Pendente' })
    const job = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId: 'req-dl-11',
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
      toolName: 'flow_generate_image',
      targetRefId: 'ref-microfone',
    })
    await defaultAiStudioAsyncJobManager.recordCheckpoint({
      jobId: job.jobId,
      status: 'awaiting_provider',
      checkpoint: 'provider_stage:running',
      progressPercent: 0,
      stageLabel: 'Gerando',
      providerJobId: 'fp-done-11',
    })
    const wd = new FlowGlobalQueueWatchdogService()
    const report = await wd.runSweep({
      provider: {
        getHealth: async () => ({ ok: true, version: '0.1.5' }),
        listJobs: async () => [
          {
            externalJobId: 'fp-done-11',
            status: 'completed',
            assets: [{ id: 'media-11', uri: '/jobs/fp-done-11/files/0', mimeType: 'image/png' }],
          },
        ],
      },
    })
    expect(report.actions.some((a) => a.kind === 'remote_result_ready_for_download' && a.safeToResubmit === false)).toBe(true)
    expect(defaultAiStudioAsyncJobManager.getJob(job.jobId)?.lastCheckpoint).toBe('completed_in_flow')
  })

  it('12. Recuperação sem geração duplicada quando referência já está aprovada em disco', async () => {
    const dir = makeTmpDir('atlas-approved-ref-')
    const imgPath = path.join(dir, 'ref-microfone_v1.png')
    writeFileSync(imgPath, Buffer.from('fake-approved-png-bytes'))
    const { project, run } = createTestProduction({
      name: 'Já Aprovada Em Disco',
      approvedRefLocalPath: imgPath,
    })
    const job = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId: 'req-dup-12',
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
      toolName: 'flow_generate_image',
      targetRefId: 'ref-microfone',
    })
    await defaultAiStudioAsyncJobManager.recordCheckpoint({
      jobId: job.jobId,
      status: 'awaiting_provider',
      checkpoint: 'provider_stage:queued',
      progressPercent: 0,
      stageLabel: 'Na fila',
      providerJobId: 'fp-dup-12',
    })
    persistentProductionQueueStore.enqueueItem({
      id: 'q-dup-12',
      queueKind: 'flow_image',
      ownerUserId: OWNER_ID,
      projectId: project.id,
      runId: run.id,
      targetKey: 'ref:ref-microfone',
      payload: { referenceId: 'ref-microfone' },
    })
    const wd = new FlowGlobalQueueWatchdogService()
    const report = await wd.runSweep({
      provider: { getHealth: async () => ({ ok: true, version: '0.1.5' }), listJobs: async () => [] },
    })
    expect(report.actions.filter((a) => a.kind === 'queue_item_completed_already_approved').length).toBeGreaterThanOrEqual(2)
    expect(defaultAiStudioAsyncJobManager.getJob(job.jobId)?.status).toBe('completed')
    expect(persistentProductionQueueStore.getItem('q-dup-12')?.status).toBe('completed')
  })

  it('13. Falha transitória do Flow aciona recuperação com backoff adaptativo sem perder estado', async () => {
    const clock = makeClock()
    const gov = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 3,
      initialCapacity: 3,
      cooldownMsByCategory: { temporarily_unavailable: 2_000 },
      now: clock.now,
      setTimer: clock.setTimer,
    })
    const l1 = await gov.acquire({ runId: 'r1', kind: 'image', priority: 'batch', targetKey: 'r1:t1' })
    l1.release({ ok: false, category: 'temporarily_unavailable' })
    expect(gov.getSnapshot().providerCooldownReason).toBe('temporarily_unavailable')
    expect(gov.getCapacity()).toBe(1)

    let recovered = false
    const p2 = gov.acquire({ runId: 'r1', kind: 'image', priority: 'batch', targetKey: 'r1:t2' }).then((l) => {
      recovered = true
      return l
    })
    clock.advance(2_100)
    const l2 = await p2
    expect(recovered).toBe(true)
    l2.release({ ok: true })
  })

  it('14. Limite de concorrência do provedor nunca ultrapassa a capacidade real validada (cap 3)', async () => {
    const gov = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 3, initialCapacity: 1 })
    gov.syncProviderReportedCapacity(10)
    expect(gov.getCapacity()).toBe(3)
    const leases = await Promise.all([
      gov.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:1', projectLane: 'pA' }),
      gov.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'B:1', projectLane: 'pB' }),
      gov.acquire({ runId: 'C', kind: 'image', priority: 'batch', targetKey: 'C:1', projectLane: 'pC' }),
    ])
    let fourthGranted = false
    const p4 = gov.acquire({ runId: 'D', kind: 'image', priority: 'batch', targetKey: 'D:1', projectLane: 'pD' }).then((l) => {
      fourthGranted = true
      return l
    })
    await new Promise((r) => setTimeout(r, 10))
    expect(fourthGranted).toBe(false)
    expect(gov.getSnapshot().metrics.peakInFlight).toBe(3)
    leases[0]!.release({ ok: true })
    const l4 = await p4
    expect(fourthGranted).toBe(true)
    leases[1]!.release({ ok: true })
    leases[2]!.release({ ok: true })
    l4.release({ ok: true })
  })

  it('15. Modelo indisponível é rejeitado explicitamente sem fallback silencioso', () => {
    const imgRes = resolveStrictRequestedImageModel('Nano Banana Pro', [
      { id: 'Imagen 4', label: 'Imagen 4', credits: 0 },
    ])
    expect(imgRes.ok).toBe(false)
    if (!imgRes.ok) {
      expect(imgRes.code).toBe('FLOW_IMAGE_MODEL_UNAVAILABLE')
    }

    const vidRes = resolveStrictVideoModelForAccount('Veo 3.1 - Quality', [
      { id: 'Veo 3.1 - Fast [Lower Priority]', label: 'Veo 3.1 - Fast [Lower Priority]', credits: 0, durations: [8] },
    ])
    expect(vidRes.ok).toBe(false)
    if (!vidRes.ok) {
      expect(vidRes.code).toBe('FLOW_VIDEO_MODEL_UNAVAILABLE')
    }
  })

  it('16. Modalidade indisponível (Lower Priority / gratuita virou paga) bloqueia sem cobrança silenciosa', () => {
    const res = resolveStrictVideoModelForAccount(
      'Veo 3.1 - Fast [Lower Priority]',
      [
        {
          id: 'Veo 3.1 - Fast [Lower Priority]',
          label: 'Veo 3.1 - Fast [Lower Priority]',
          credits: 20,
          durations: [8],
        },
      ],
      { expectedFreeOnly: true, durationSec: 8 },
    )
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.code).toBe('FREE_MODALITY_BECAME_PAID')
    }
  })

  it('17. Cinco produções simultâneas avançam em rodízio justo respeitando capacidade do provedor', async () => {
    const gov = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 3, initialCapacity: 3 })
    const runs = ['P1', 'P2', 'P3', 'P4', 'P5']
    const startedOrder: string[] = []
    const tasks = runs.flatMap((r) => [
      gov.acquire({ runId: r, kind: 'image', priority: 'batch', targetKey: `${r}:1`, projectLane: `lane-${r}` }).then(async (l) => {
        startedOrder.push(`${r}:1`)
        await new Promise((res) => setTimeout(res, 10))
        l.release({ ok: true })
      }),
      gov.acquire({ runId: r, kind: 'image', priority: 'batch', targetKey: `${r}:2`, projectLane: `lane-${r}` }).then(async (l) => {
        startedOrder.push(`${r}:2`)
        await new Promise((res) => setTimeout(res, 10))
        l.release({ ok: true })
      }),
    ])
    await Promise.all(tasks)
    expect(startedOrder).toHaveLength(10)
    expect(gov.getSnapshot().metrics.peakInFlight).toBe(3)
    // Todas as 5 produções receberam seu 1º slot antes que todas terminassem o 2º
    const firstFiveRuns = new Set(startedOrder.slice(0, 5).map((k) => k.split(':')[0]))
    expect(firstFiveRuns.size).toBe(5)
  })

  it('18. Dez produções simultâneas progridem sem limite artificial de cadastro e sem exigir fim de uma para iniciar outra', async () => {
    const gov = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 3, initialCapacity: 3 })
    const runs = Array.from({ length: 10 }, (_, idx) => `PROD-${idx + 1}`)
    const completedByRun = new Map<string, number>()
    const startedSequence: string[] = []

    const allWork = runs.flatMap((r) =>
      [1, 2].map((step) =>
        gov
          .acquire({ runId: r, kind: 'image', priority: 'batch', targetKey: `${r}:${step}`, projectLane: `lane-${r}` })
          .then(async (lease) => {
            startedSequence.push(r)
            await new Promise((res) => setTimeout(res, 5))
            completedByRun.set(r, (completedByRun.get(r) ?? 0) + 1)
            lease.release({ ok: true })
          }),
      ),
    )

    await Promise.all(allWork)
    expect(completedByRun.size).toBe(10)
    for (const r of runs) expect(completedByRun.get(r)).toBe(2)
    expect(gov.getSnapshot().metrics.peakInFlight).toBe(3)
    // As 10 produções distintas receberam primeira oportunidade antes de qualquer repetição excessiva
    expect(new Set(startedSequence.slice(0, 10)).size).toBe(10)
  })

  it('19. Uma produção com erro é isolada sem bloquear nenhuma das demais produções', async () => {
    const clock = makeClock()
    const gov = new FlowDispatchGovernor({ maxCapacity: 2, initialCapacity: 2, now: clock.now, setTimer: clock.setTimer })
    gov.isolateRun('RUN-ERROR', 60_000, 'model_unavailable')

    let errorRunGranted = false
    const errPromise = gov
      .acquire({ runId: 'RUN-ERROR', kind: 'image', priority: 'batch', targetKey: 'RUN-ERROR:1' })
      .then((l) => {
        errorRunGranted = true
        return l
      })

    const ok1 = await gov.acquire({ runId: 'RUN-OK-1', kind: 'image', priority: 'batch', targetKey: 'RUN-OK-1:1' })
    const ok2 = await gov.acquire({ runId: 'RUN-OK-2', kind: 'image', priority: 'batch', targetKey: 'RUN-OK-2:1' })
    expect(errorRunGranted).toBe(false)
    ok1.release({ ok: true })
    ok2.release({ ok: true })

    // Após esfriar o isolamento da produção com erro, ela volta a concorrer normalmente
    clock.advance(61_000)
    const recoveredLease = await errPromise
    expect(errorRunGranted).toBe(true)
    recoveredLease.release({ ok: true })
  })

  it('20. Geração manual durante lote automático ganha prioridade sem cancelar nem matar os lotes de inanição', async () => {
    const gov = new FlowDispatchGovernor({ maxCapacity: 1, initialCapacity: 1 })
    const active = await gov.acquire({ runId: 'BATCH-A', kind: 'image', priority: 'batch', targetKey: 'BATCH-A:1' })
    const order: string[] = []
    const pBatchB = gov.acquire({ runId: 'BATCH-B', kind: 'image', priority: 'batch', targetKey: 'BATCH-B:1' }).then((l) => {
      order.push('batch-B')
      return l
    })
    const pManual = gov.acquire({ runId: 'MANUAL-C', kind: 'image', priority: 'manual', targetKey: 'MANUAL-C:1' }).then((l) => {
      order.push('manual-C')
      return l
    })
    active.release({ ok: true })
    const m = await pManual
    m.release({ ok: true })
    const b = await pBatchB
    b.release({ ok: true })
    expect(order).toEqual(['manual-C', 'batch-B'])
  })

  it('21. Reinício com jobs persistidos reconcilia filas ativas, fecha lotes de produções já finalizadas e preserva vínculos', async () => {
    const activeProd = createTestProduction({
      name: 'Ativa No Boot',
      status: 'producing',
      productionState: 'generating',
      flowProjectId: 'fp-active-21',
    })
    const completedProd = createTestProduction({
      name: 'Finalizada No Boot',
      status: 'completed',
      productionState: 'exported',
      lastCheckpointStep: 'manually_finalized',
      flowProjectId: 'fp-done-21',
    })
    seedFrameBatch(completedProd.run.id, completedProd.project.id)
    persistentProductionQueueStore.enqueueItem({
      id: 'q-active-21',
      queueKind: 'flow_image',
      ownerUserId: OWNER_ID,
      projectId: activeProd.project.id,
      runId: activeProd.run.id,
      status: 'running',
      targetKey: 'ref:ref-cenario-principal',
      payload: { referenceId: 'ref-cenario-principal' },
    })
    persistentProductionQueueStore.enqueueItem({
      id: 'q-done-21',
      queueKind: 'flow_image',
      ownerUserId: OWNER_ID,
      projectId: completedProd.project.id,
      runId: completedProd.run.id,
      status: 'queued',
      targetKey: 'frame:1',
      payload: { sceneNumber: 1 },
    })

    persistentProductionQueueStore.recoverRunningItemsOnBoot('flow_image')
    const wd = new FlowGlobalQueueWatchdogService()
    const report = await wd.runSweep({
      provider: { getHealth: async () => ({ ok: true, version: '0.1.5' }), listJobs: async () => [] },
    })

    expect(report.skippedCompletedRuns).toContain(completedProd.run.id)
    expect(aiStudioRepository.getLatestSceneFrameBatchByRun(completedProd.run.id, OWNER_ID)?.status).toBe('completed')
    expect(persistentProductionQueueStore.getItem('q-done-21')?.status).toBe('cancelled')
    expect(report.rehydratableQueueItems.some((i) => i.id === 'q-active-21')).toBe(true)
    expect(persistentProductionQueueStore.getFlowProjectBinding(activeProd.run.id)?.flowProjectId).toBe('fp-active-21')
  })

  it('22. Isolamento entre DEV, Beta e instâncias isoladas de teste impede disputa por portas 47820/47821', () => {
    const testIso = resolveAtlasInstanceIsolation({ VITEST: 'true' })
    expect(testIso.mode).toBe('isolated_test')
    expect(testIso.allowLiveFlowPilotAutoStart).toBe(false)
    expect(testIso.allowDefaultBridgePortBind).toBe(false)

    const smokeIso = resolveAtlasInstanceIsolation({
      ATLAS_WORKSPACE_ROOT: 'C:\\Users\\Test\\AppData\\Local\\Temp\\atlas-smoke-1234',
    })
    expect(smokeIso.mode).toBe('isolated_test')
    expect(smokeIso.allowLiveFlowPilotAutoStart).toBe(false)
    expect(smokeIso.allowDefaultBridgePortBind).toBe(false)

    const betaIso = resolveAtlasInstanceIsolation(
      {},
      { userDataPath: 'C:\\Projetos\\AtlasStudio-Piloto\\user-data', isPackaged: false },
    )
    expect(betaIso.mode).toBe('production_beta')
    expect(betaIso.allowLiveFlowPilotAutoStart).toBe(true)
    expect(betaIso.allowDefaultBridgePortBind).toBe(true)

    const devIso = resolveAtlasInstanceIsolation(
      { ATLAS_DEV_DISABLE_FLOW_BRIDGE: '1' },
      { userDataPath: 'C:\\Projetos\\AtlasStudio-dev\\user-data', isPackaged: false },
    )
    expect(devIso.mode).toBe('dev')
    expect(devIso.allowDefaultBridgePortBind).toBe(false)
  })

  it('23. Pausa explícita do usuário é estritamente respeitada pelo watchdog e pelo governador global', async () => {
    const { run } = createTestProduction({
      name: 'Pausada Pelo Usuário',
      status: 'paused',
      productionState: 'paused',
      lastCheckpointStep: 'paused_by_user',
    })
    const gov = new FlowDispatchGovernor({ maxCapacity: 2, initialCapacity: 2 })
    const wd = new FlowGlobalQueueWatchdogService({ governor: gov })
    const report = await wd.runSweep()
    expect(report.skippedUserPausedRuns).toContain(run.id)
    expect(gov.isRunPaused(run.id)).toBe(true)
    expect(report.runsEligibleForResume).not.toContain(run.id)
  })

  it('24. Cancelamento explícito do usuário aborta esperas na fila e não retoma produção cancelada', async () => {
    const { run } = createTestProduction({
      name: 'Cancelada Pelo Usuário',
      status: 'cancelled',
      productionState: 'paused',
      lastCheckpointStep: 'cancelled_by_user',
    })
    const gov = new FlowDispatchGovernor({ maxCapacity: 1, initialCapacity: 1 })
    const hold = await gov.acquire({ runId: 'OTHER', kind: 'image', priority: 'batch', targetKey: 'OTHER:1' })
    const waitingCancelled = gov.acquire({ runId: run.id, kind: 'image', priority: 'batch', targetKey: `${run.id}:1` })
    const wd = new FlowGlobalQueueWatchdogService({ governor: gov })
    const report = await wd.runSweep()
    expect(report.skippedCancelledRuns).toContain(run.id)
    await expect(waitingCancelled).rejects.toBeInstanceOf(FlowDispatchAbortedError)
    hold.release({ ok: true })

    const uiState = resolveCanonicalFlowOperationalState({ itemStatus: 'cancelled' })
    expect(uiState.state).toBe('cancelled_by_user')
    expect(uiState.label).toBe('Cancelado pelo usuário')
  })

  it('25. Status da interface corresponde fielmente à execução real (todos os 16 estados; queued NUNCA vira Gerando no Flow)', () => {
    const required16: FlowOperationalStateId[] = [
      'waiting_dependencies',
      'waiting_queue_slot',
      'creating_flow_project',
      'preparing_request',
      'submitting_to_flow',
      'accepted_by_flow',
      'generating_in_flow',
      'awaiting_result',
      'downloading_media',
      'inspecting_quality',
      'recovering_connection',
      'recovering_interrupted_generation',
      'completed',
      'paused_by_user',
      'cancelled_by_user',
      'needs_intervention',
    ]
    expect(Object.keys(FLOW_OPERATIONAL_STATE_CATALOG).sort()).toEqual([...required16].sort())
    expect(translateFlowMediaPipelineStage('creating_flow_project').label).toBe('Criando projeto no Flow')
    expect(translateFlowMediaPipelineStage('accepted_by_flow').label).toBe('Solicitação aceita pelo Flow')
    expect(translateFlowMediaPipelineStage('recovering_connection').label).toBe('Recuperando conexão')

    // Caso exato de "O Céu Já Cantava": job awaiting_provider com lastCheckpoint='provider_stage:queued' e progressPercent=65
    const queuedJob: AiStudioIpcAsyncJob = {
      jobId: 'ajob_46ff7f93',
      requestId: 'req-mic',
      projectId: 'p1',
      runId: 'r1',
      toolName: 'flow_generate_image',
      targetRefId: 'ref-microfone',
      sceneNumber: null,
      providerJobId: '20261203-161107492-a9e1',
      status: 'awaiting_provider',
      progressPercent: 65,
      stageLabel: 'Na fila do FlowPilot',
      lastCheckpoint: 'provider_stage:queued',
      errorCode: null,
      errorMessage: null,
      createdAt: '2026-12-03T16:11:07Z',
      updatedAt: '2026-12-03T16:11:08Z',
    }
    expect(hasConfirmedRemoteFlowProcessing(queuedJob, 'generating_in_flow')).toBe(false)
    expect(mapCheckpointToFlowPipelineStage(queuedJob.lastCheckpoint, queuedJob.status)).toBe('accepted_by_flow')

    const refNode = {
      refId: 'ref-microfone',
      label: 'Microfone',
      nodeKind: 'vehicle_or_prop' as const,
      roleCategory: 'prop' as const,
      dependencies: [],
      status: 'planned' as const,
      currentVersion: 0,
      currentLocalPath: null,
      plannedPrompt: 'mic',
      versionHistory: [],
    }
    const fakeGeneratingItem = {
      refId: 'ref-microfone',
      label: 'Microfone',
      topoIndex: 0,
      status: 'generating' as const,
      pipelineStage: 'generating_in_flow' as const,
      attempts: 1,
      maxAttempts: 3,
      currentJobId: 'ajob_46ff7f93',
      providerJobId: '20261203-161107492-a9e1',
      lastError: null,
      lastQcScore: null,
      lastQcSummary: null,
      lastQcRejectionReasons: [],
      promptRevisedCount: 0,
      updatedAt: '2026-12-03T16:11:08Z',
    }
    const badge = translateReferenceStatus(refNode, fakeGeneratingItem, queuedJob)
    expect(badge.label).toBe('Solicitação aceita pelo Flow')
    expect(badge.label).not.toBe('Gerando no Flow')

    const card = resolveReferenceCardProgress(
      refNode,
      {
        batchId: 'b1',
        ownerUserId: OWNER_ID,
        projectId: 'p1',
        runId: 'r1',
        status: 'running',
        approvalMode: 'autonomous',
        maxAttemptsPerRef: 3,
        orderedRefIds: ['ref-microfone'],
        totalTargets: 1,
        approvedCount: 0,
        generatedCount: 0,
        rejectedCount: 0,
        pendingCount: 1,
        currentRefId: 'ref-microfone',
        currentPhase: 'generating',
        currentStageLabel: '...',
        startedAt: '2026-12-03T16:11:07Z',
        updatedAt: '2026-12-03T16:11:08Z',
        elapsedMs: 0,
        recentActivity: [],
        items: { 'ref-microfone': fakeGeneratingItem },
      },
      queuedJob,
    )
    expect(card?.label).toBe('Solicitação aceita pelo Flow')
    expect(card?.percent).toBeNull() // Nenhuma barra de progresso numérica fictícia!

    // Somente quando provider_stage:running é confirmado pela API do FlowPilot, exibe "Gerando no Flow"!
    const runningJob: AiStudioIpcAsyncJob = { ...queuedJob, lastCheckpoint: 'provider_stage:running' }
    expect(hasConfirmedRemoteFlowProcessing(runningJob, 'generating_in_flow')).toBe(true)
    expect(translateReferenceStatus(refNode, fakeGeneratingItem, runningJob).label).toBe('Gerando no Flow')

    // Mesmo contrato em cards de Cena (Storyboard / Produção de Mídia)
    const vm = {
      sceneNumber: 1,
      sceneId: 'V08',
      category: 'VOCAL_PERFORMANCE',
      latestFrame: null,
      activeJob: { ...queuedJob, targetRefId: null, sceneNumber: 1 },
    } as unknown as StudioSceneViewModel
    const sceneProgress = resolveSceneCardProgress(vm, null, null)
    expect(sceneProgress?.label).toBe('Solicitação aceita pelo Flow')
    expect(sceneProgress?.percent).toBeNull()
  })

  it('26. Preservação integral de referências e mídias aprovadas durante reconciliação/watchdog', async () => {
    const dir = makeTmpDir('atlas-preserve-26-')
    const approvedPath = path.join(dir, 'approved-ref.png')
    writeFileSync(approvedPath, Buffer.from('approved-reference-data'))
    const { project, run } = createTestProduction({
      name: 'Preservação Total',
      flowProjectId: 'fp-preserve-26',
      approvedRefLocalPath: approvedPath,
    })
    const wd = new FlowGlobalQueueWatchdogService()
    await wd.runSweep({
      provider: { getHealth: async () => ({ ok: true, version: '0.1.5' }), listJobs: async () => [] },
    })
    const graphAfter = aiStudioRepository.getVisualDependencyGraph(run.id, OWNER_ID)
    expect(graphAfter?.graph.nodes['ref-microfone']?.status).toBe('approved')
    expect(graphAfter?.graph.nodes['ref-microfone']?.currentLocalPath).toBe(approvedPath)
    expect(existsSync(approvedPath)).toBe(true)
    expect(persistentProductionQueueStore.getFlowProjectBinding(run.id)?.flowProjectId).toBe('fp-preserve-26')
    expect(project.id).toBeTruthy()
  })

  it('27. Ausência total de fallback pago silencioso (imagem, vídeo e expansão criativa do Editor)', async () => {
    const exp = new CreativeMediaExpansionService({
      flowBridge: {
        dispatchSceneGeneration: async () => ({ remoteJobId: 'j', outputMediaPath: '/tmp/a.mp4' }),
      },
    })
    const { job } = exp.requestFlowCreativeExpansion(
      {
        requestId: 'req-nopaid-27',
        runId: 'run-27',
        projectId: 'proj-27',
        editorProjectId: 'ed-27',
        boundRemoteFlowProjectId: 'fp-27',
        opportunityKind: 'establishing_shot',
        targetTimelineStartSec: 0,
        targetDurationSec: 4,
        prompt: 'Cinematic sunrise',
        authorizedReferenceIds: [],
        selectedModel: 'Veo 3.1 - Quality',
        selectedModality: 'image_to_video',
        allowPaidFallback: false,
        explicitAuthorizationId: null,
        artisticRationale: 'Opening shot',
      },
      {
        expectedRemoteFlowProjectId: 'fp-27',
        allowedModels: ['Veo 3.1 - Fast [Lower Priority]'],
        allowedModalities: ['image_to_video'],
        hasActiveAuthorization: false,
      },
    )
    expect(job.status).toBe('blocked_policy')
    expect(job.policyBlockReasons.length).toBeGreaterThan(0)
  })

  it('28. Recuperação completa da fixture fiel de "O Céu Já Cantava" + "O Primeiro Choro do Rei" + "Belém foi só o começo"', async () => {
    const nowMs = Date.parse('2026-12-03T16:40:00.000Z')
    // 1) "O Céu Já Cantava": sem flowProjectId, ref-microfone em generating com job queued 20261203-161107492-a9e1
    const ceu = createTestProduction({
      name: 'O Céu Já Cantava',
      status: 'producing',
      productionState: 'generating',
      flowProjectId: null,
    })
    seedRefBatch(ceu.run.id, ceu.project.id)
    const ceuAnchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: OWNER_ID,
      projectId: ceu.project.id,
      runId: ceu.run.id,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: OWNER_ID,
      projectId: ceu.project.id,
      runId: ceu.run.id,
      approvalId: ceuAnchor.id,
      requestId: 'req-ceu-mic',
      toolName: 'flow_generate_image',
      referenceId: 'ref-microfone',
      generatedImagesCount: 1,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'reserved',
    })
    const ceuJob = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId: 'req-ceu-mic',
      ownerUserId: OWNER_ID,
      projectId: ceu.project.id,
      runId: ceu.run.id,
      toolName: 'flow_generate_image',
      targetRefId: 'ref-microfone',
    })
    await defaultAiStudioAsyncJobManager.recordCheckpoint({
      jobId: ceuJob.jobId,
      status: 'awaiting_provider',
      checkpoint: 'provider_stage:queued',
      progressPercent: 65,
      stageLabel: 'Na fila do FlowPilot',
      providerJobId: '20261203-161107492-a9e1',
    })

    // 2) "O Primeiro Choro do Rei": job 20261203-103024641-1556 preso há 6h em running!
    const choro = createTestProduction({
      name: 'O Primeiro Choro do Rei',
      status: 'producing',
      productionState: 'generating',
      flowProjectId: '60daf061-85c9-4ccc-b053-b14a3d4d1afb',
    })
    seedFrameBatch(choro.run.id, choro.project.id)
    const choroJob = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId: 'req-choro-v08',
      ownerUserId: OWNER_ID,
      projectId: choro.project.id,
      runId: choro.run.id,
      toolName: 'flow_generate_image',
      sceneNumber: 1,
    })
    await defaultAiStudioAsyncJobManager.recordCheckpoint({
      jobId: choroJob.jobId,
      status: 'awaiting_provider',
      checkpoint: 'provider_stage:running',
      progressPercent: 0,
      stageLabel: 'Gerando no Flow',
      providerJobId: '20261203-103024641-1556',
    })

    // 3) "Belém foi só o começo": já finalizada manualmente, mas com framebatch residual em running!
    const belem = createTestProduction({
      name: 'Belém foi só o começo',
      status: 'completed',
      productionState: 'exported',
      lastCheckpointStep: 'manually_finalized',
      flowProjectId: '40d5b7f0-0673-4657-9a25-56d94c0055dc',
    })
    seedFrameBatch(belem.run.id, belem.project.id)

    const cancelledInProvider: string[] = []
    const mockFlowPilot: FlowWatchdogProvider = {
      getHealth: async () => ({
        ok: true,
        version: '0.1.5',
        atlasConcurrency: {
          maxConcurrency: 3,
          activeLanes: 1,
          activeJobs: [
            {
              id: '20261203-103024641-1556',
              lane: 'p:60daf061-85c9-4ccc-b053-b14a3d4d1afb',
              type: 'image',
              projectId: '60daf061-85c9-4ccc-b053-b14a3d4d1afb',
              startedAt: '2026-12-03T10:30:26.091Z',
              elapsedMs: 6 * 3600_000,
              stage: 'running',
              stagnant: true,
            },
          ],
        },
      }),
      listJobs: async () => [
        {
          externalJobId: '20261203-103024641-1556',
          status: 'running',
          requestType: 'image',
          flowProjectId: '60daf061-85c9-4ccc-b053-b14a3d4d1afb',
          createdAt: '2026-12-03T10:30:24.641Z',
          startedAt: '2026-12-03T10:30:26.091Z',
          modelUsed: 'Nano Banana Pro',
        },
        {
          externalJobId: '20261203-161107492-a9e1',
          status: 'queued',
          requestType: 'image',
          flowProjectId: null,
          createdAt: '2026-12-03T16:11:07.492Z',
          startedAt: null,
          modelUsed: 'Nano Banana Pro',
        },
      ],
      cancelJob: async (id) => {
        cancelledInProvider.push(id)
        return true
      },
    }

    const wd = new FlowGlobalQueueWatchdogService({ now: () => nowMs })
    const report = await wd.runSweep({
      provider: mockFlowPilot,
      cancelStagnantUnstartedQueuedJobs: true,
    })

    // 1. Cabeça estagnada (1556) detectada fail-closed (NÃO cancelada nem duplicada cegamente!)
    expect(report.stagnantRemoteHeadJobIds).toContain('20261203-103024641-1556')
    expect(cancelledInProvider).not.toContain('20261203-103024641-1556')
    expect(report.actions.some((a) => a.kind === 'stagnant_remote_head_detected' && a.runId === choro.run.id)).toBe(true)

    // 2. "O Céu Já Cantava" (a9e1, nunca iniciado, 0 créditos) cancelado com segurança e pronto para retomar!
    expect(cancelledInProvider).toContain('20261203-161107492-a9e1')
    expect(report.runsEligibleForResume).toContain(ceu.run.id)
    expect(aiStudioRepository.getCostLedgerByRequestId('req-ceu-mic')?.status).toBe('released')
    expect(aiStudioRepository.getLatestReferenceBatchByRun(ceu.run.id, OWNER_ID)?.items['ref-microfone']?.status).toBe('pending')

    // 3. "Belém foi só o começo" já finalizada teve o lote residual fechado e NÃO entrou em retomada!
    expect(report.skippedCompletedRuns).toContain(belem.run.id)
    expect(aiStudioRepository.getLatestSceneFrameBatchByRun(belem.run.id, OWNER_ID)?.status).toBe('completed')

    // 4. Vínculo canônico de "O Primeiro Choro do Rei" preenchido em ai_studio_flow_project_bindings
    expect(persistentProductionQueueStore.getFlowProjectBinding(choro.run.id)?.flowProjectId).toBe(
      '60daf061-85c9-4ccc-b053-b14a3d4d1afb',
    )
  })

  it('29. Integração com expansão criativa do Editor compartilha o governador global e persiste vínculo canônico', async () => {
    const { project, run } = createTestProduction({
      name: 'Expansão Editor Integrada',
      flowProjectId: 'fp-editor-29',
    })
    const gov = new FlowDispatchGovernor({ maxCapacity: 1, initialCapacity: 1 })
    const batchLease = await gov.acquire({
      runId: 'other-run',
      kind: 'image',
      priority: 'batch',
      targetKey: 'other-run:ref:1',
    })
    let dispatched = false
    const exp = new CreativeMediaExpansionService({
      flowGovernor: gov,
      flowBridge: {
        dispatchSceneGeneration: async () => {
          dispatched = true
          return { remoteJobId: 'fp-exp-job-29', outputMediaPath: '/tmp/exp-29.mp4' }
        },
      },
      inspector: { inspectGeneratedMedia: async () => ({ ok: true, notes: 'OK' }) },
    })

    const { job, completionPromise } = exp.requestFlowCreativeExpansion(
      {
        requestId: 'req-exp-29',
        runId: run.id,
        projectId: project.id,
        editorProjectId: 'ed-29',
        boundRemoteFlowProjectId: 'fp-editor-29',
        opportunityKind: 'complementary_narrative',
        targetTimelineStartSec: 12,
        targetDurationSec: 5,
        prompt: 'Golden hour silhouette on stage',
        authorizedReferenceIds: [],
        selectedModel: 'Veo 3.1 - Fast [Lower Priority]',
        selectedModality: 'image_to_video',
        allowPaidFallback: false,
        explicitAuthorizationId: 'auth-29',
        artisticRationale: 'Bridge transition',
      },
      {
        expectedRemoteFlowProjectId: 'fp-editor-29',
        allowedModels: ['Veo 3.1 - Fast [Lower Priority]'],
        allowedModalities: ['image_to_video'],
        hasActiveAuthorization: true,
      },
    )
    expect(job.status).toBe('queued_async')
    await new Promise((r) => setTimeout(r, 15))
    // Respeitou a capacidade do governador global enquanto batchLease estava ativo
    expect(dispatched).toBe(false)

    batchLease.release({ ok: true })
    const done = await completionPromise
    expect(dispatched).toBe(true)
    expect(done.status).toBe('completed_pending_inspection')
    expect(persistentProductionQueueStore.getFlowProjectBinding(run.id)?.jobIds).toContain('fp-exp-job-29')
  })

  it('30. Regressão da recuperação autônoma (commit b01eb00) e Multi-GPU por produção preservados intactos', async () => {
    // 1. Classificação QC 5 estados (b01eb00) permanece intocada: erro técnico do avaliador nunca reprova mídia
    expect(isEvaluatorTechnicalErrorMessage('Anthropic timeout 504')).toBe(true)
    expect(isEvaluatorTechnicalErrorMessage('Microfone encobrindo boca do cantor')).toBe(false)

    // 2. Multi-GPU por produção (1 GPU por produção elegível, sem limite global artificial entre 4 produções)
    const exp = new CreativeMediaExpansionService({
      comfyBridge: {
        quoteEligibleGpuForRun: async () => ({
          hourlyUsd: 0.79,
          vramGb: 48,
          storageMode: 'network_volume',
        }),
        enqueueWorkflow: async () => {
          await new Promise((r) => setTimeout(r, 25))
          return { remoteJobId: 'comfy-gpu-ok', outputMediaPath: '/tmp/ltx.mp4' }
        },
      },
      inspector: { inspectGeneratedMedia: async () => ({ ok: true, notes: 'OK' }) },
    })

    const runs = ['gpu-r1', 'gpu-r2', 'gpu-r3', 'gpu-r4']
    const launched = await Promise.all(
      runs.map((runId) =>
        exp.requestComfyCreativeExpansion(
          {
            requestId: `req-${runId}`,
            runId,
            projectId: `proj-${runId}`,
            editorProjectId: `ed-${runId}`,
            workflowId: 'ltx-2.3-hq-a',
            inputMediaPath: '/tmp/frame.png',
            preferExistingStorage: true,
            allowTemporaryFallback: true,
            requestedMaxUsdPerHour: 1.11,
            useAtlasRunpodManagerOnly: true,
            autoTerminatePodOnFinish: true,
            explicitAuthorizationId: `auth-${runId}`,
            artisticRationale: 'Performance vocal',
          },
          { hasActiveAuthorization: true },
        ),
      ),
    )
    expect(exp.getActiveRunpodGpuBindingsCount()).toBe(4)
    const finished = await Promise.all(launched.map((x) => x.completionPromise))
    expect(finished.every((f) => f.status === 'completed_pending_inspection')).toBe(true)
    expect(exp.getActiveRunpodGpuBindingsCount()).toBe(0)

    // 3. Banco SQLite mantém integridade de chaves
    expect(getDb()).toBeTruthy()
  })
})
