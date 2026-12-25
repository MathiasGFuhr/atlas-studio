import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''
let flushPersistCalls = 0
let diskFull = false

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => {
    flushPersistCalls += 1
    if (diskFull) throw new Error('ENOSPC: no space left on device')
  },
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-factory-hardening.db'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import { buildBarulhoQueEleFezDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import {
  getDbMutationSerializerMetrics,
  resetDbMutationSerializerMetricsForTests,
} from './dbMutationSerializer'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { FlowAccountCapabilitiesService, type FlowAccountProbeProvider } from './FlowAccountCapabilitiesService'
import { classifyRemoteFlowJobFromProjectInspection } from './remoteFlowReconciliation'
import { ensureAiStudioProjectLayout } from './projectWorkspaceLayout'
import {
  buildIngredientUploadCacheKey,
  getFlowPreflightCacheStats,
  invalidateFlowPreflightForError,
  resetFlowPreflightCacheForTests,
} from '../flow/flowPreflightCache'
import {
  invalidateFlowSelftestCache,
  isFlowSelftestPassCached,
  markFlowSelftestPass,
} from '../flow/flowPilotIdleGate'
import { resetFlowSessionProbesForTest } from '../flow/flowSessionArbitrator'
import {
  FlowPilotHttpError,
  FlowPilotHttpProvider,
  resetSharedConsentedFlowJobsForTests,
} from '../flow/video/FlowPilotHttpProvider'

function makeTinyPng(tag: string, width = 1280, height = 720): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(width, 0)
  ihdrData.writeUInt32BE(height, 4)
  ihdrData[8] = 8
  ihdrData[9] = 2
  const ihdrLen = Buffer.alloc(4)
  ihdrLen.writeUInt32BE(13, 0)
  const ihdrType = Buffer.from('IHDR', 'ascii')
  const ihdrCrc = Buffer.alloc(4)
  const iend = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, iend, Buffer.from(tag, 'utf8')])
}

function seedRefProduction(opts: {
  owner?: string
  boundFlowProjectId?: string | null
  projectName?: string
} = {}) {
  const owner = opts.owner ?? 'user-factory-test'
  const artistDir = path.join(tempRoot, `artist-${owner}`)
  const projDir = path.join(tempRoot, `proj-${owner}`)
  fs.mkdirSync(artistDir, { recursive: true })
  ensureAiStudioProjectLayout(projDir)

  const singerPath = path.join(artistDir, 'daniel-sheet.png')
  const bandPath = path.join(artistDir, 'banda-sheet.png')
  const singerBuf = makeTinyPng(`singer-${owner}`)
  const bandBuf = makeTinyPng(`band-${owner}`)
  fs.writeFileSync(singerPath, singerBuf)
  fs.writeFileSync(bandPath, bandBuf)

  const channel = channelRepository.create({
    name: `Daniel ${owner}`,
    channelType: 'music',
    folderPath: artistDir,
  })
  aiStudioRepository.upsertArtistProfile({
    ownerUserId: owner,
    channelId: channel.id,
    stageName: 'Daniel de Jesus',
    primaryOfficialImagePath: singerPath,
    basePhotoPaths: [singerPath],
    bandMembers: [
      { id: 'bm-1', name: 'Caio', instrument: 'Violão', basePhotoPaths: [bandPath] },
    ],
  })

  const project = projectRepository.create({
    name: opts.projectName ?? 'Fabrica Hardening Test',
    projectType: 'music',
    channelId: channel.id,
    projectFolderPath: projDir,
  })
  const run = aiStudioRepository.createRun({
    ownerUserId: owner,
    projectId: project.id,
    channelId: channel.id,
    imageModel: 'Nano Banana 2.1',
    workspaceFolderPath: projDir,
  })

  const graph = buildBarulhoQueEleFezDependencyGraph({
    projectId: project.id,
    runId: run.id,
    permanentSingerAsset: {
      localPath: singerPath,
      sha256: crypto.createHash('sha256').update(singerBuf).digest('hex'),
      fileSize: singerBuf.length,
    },
    permanentBandAsset: {
      localPath: bandPath,
      sha256: crypto.createHash('sha256').update(bandBuf).digest('hex'),
      fileSize: bandBuf.length,
    },
  })

  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: owner,
    projectId: project.id,
    runId: run.id,
    graph,
    flowProjectId: opts.boundFlowProjectId ?? null,
    flowProjectTitle: `Atlas AI Studio — ${project.name}`,
  })

  return { owner, project, run, projDir, graph, singerPath }
}

describe('Flow Factory Hardening — Preflight Cache, Isolamento, Classificação de Erros e Reconciliação', () => {
  beforeEach(async () => {
    flushPersistCalls = 0
    resetFlowPreflightCacheForTests()
    invalidateFlowSelftestCache()
    resetFlowSessionProbesForTest()
    resetSharedConsentedFlowJobsForTests()
    resetDbMutationSerializerMetricsForTests()
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-factory-hardening-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    resetFlowPreflightCacheForTests()
    invalidateFlowSelftestCache()
    resetFlowSessionProbesForTest()
    resetSharedConsentedFlowJobsForTests()
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('1. Preflight cache hit pula doctor/capabilities/credits/idle-wait e reduz drasticamente chamadas HTTP por imagem (1ª vs 2ª imagem) + immediate flush na reserva', async () => {
    const fx = seedRefProduction({ boundFlowProjectId: 'flow-proj-bound-01' })
    const activeRev = getDefaultFlowCompatStore().getActiveRevision()
    const httpCalls: Array<{ method: string; path: string }> = []
    let jobCounter = 0

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      const method = init?.method ?? 'GET'
      httpCalls.push({ method, path: url.pathname + url.search })

      if (url.pathname === '/health') {
        return new Response(
          JSON.stringify({
            ok: true,
            version: '0.1.5',
            atlasCompat: {
              hookVersion: '6.3.0',
              headerValue: activeRev,
              appliedRules: ['r1'],
              unmatchedRules: [],
              healthy: true,
            },
          }),
          { status: 200, headers: { 'x-atlas-flowpilot-compat': activeRev } },
        )
      }
      if (url.pathname === '/selftest') {
        return new Response(JSON.stringify({ ok: true, passed: true, checks: [{ name: 'dom', passed: true }] }), {
          status: 200,
        })
      }
      if (url.pathname === '/config') {
        return new Response(JSON.stringify({ acceptUploadRights: false }), { status: 200 })
      }
      if (url.pathname === '/config/acceptUploadRights' && method === 'PUT') {
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      if (url.pathname === '/doctor') {
        return new Response(
          JSON.stringify({
            chromeRunning: true,
            connected: true,
            signedIn: true,
            profileDir: 'C:\\FlowPilot\\profile-main',
            message: 'OK',
          }),
          { status: 200 },
        )
      }
      if (url.pathname === '/models') {
        return new Response(
          JSON.stringify([
            { name: 'Nano Banana 2.1', kind: 'image', ratios: ['16:9', '1:1'], credits: 0 },
          ]),
          { status: 200 },
        )
      }
      if (url.pathname === '/credits') {
        return new Response(
          JSON.stringify({ flowBalance: { credits: 12000, readAt: new Date().toISOString() } }),
          { status: 200 },
        )
      }
      if (url.pathname === '/jobs' && method === 'POST') {
        jobCounter += 1
        return new Response(JSON.stringify({ id: `fp-job-${jobCounter}`, status: 'queued' }), { status: 201 })
      }
      if (url.pathname.startsWith('/jobs/fp-job-') && !url.pathname.includes('/files/')) {
        const jid = url.pathname.split('/')[2]!
        return new Response(
          JSON.stringify({
            id: jid,
            status: 'done',
            credits: 0,
            modelUsed: 'Nano Banana 2.1',
            request: { project: 'flow-proj-bound-01', type: 'image' },
            results: [{ type: 'image', path: `${jid}.png`, mediaId: `media-${jid}` }],
          }),
          { status: 200 },
        )
      }
      if (url.pathname.includes('/files/0')) {
        return new Response(makeTinyPng(url.pathname), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        })
      }
      return new Response('[]', { status: 200 })
    }

    let authToken = 'test-token'
    const provider = new FlowPilotHttpProvider(
      () => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken,
        isAllowedLocalFile: () => true,
      }),
      { fetchImpl: mockFetch },
    )

    const refService = new FlowReferenceGenerationService({
      provider: provider as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: true,
    })

    // 1ª imagem (preflight cache miss -> executa 1x health, 1x selftest, 1x doctor, 1x models, 1x credits)
    const res1 = await refService.executeAuthorizedReferenceGeneration({
      requestId: 'req-http-img-1',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic medium portrait of Daniel de Jesus in warm studio lighting.',
      imageModel: 'Nano Banana 2.1',
      expectedFreeOnly: true,
      uploadRightsConsented: true,
    })
    expect(res1.status).toBe('ok')
    const img1Calls = [...httpCalls]
    const img1Count = img1Calls.length

    // Verificar immediate flush na reserva antes de submitImage
    const metricsAfter1 = getDbMutationSerializerMetrics()
    expect(metricsAfter1.flushesImmediate).toBeGreaterThanOrEqual(2) // reservation + providerJobId
    expect(flushPersistCalls).toBeGreaterThanOrEqual(2)

    // 2ª imagem (preflight cache HIT -> PULA selftest, doctor, models, pre-submit credits, idle-wait!)
    httpCalls.length = 0
    const res2 = await refService.executeAuthorizedReferenceGeneration({
      requestId: 'req-http-img-2',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-09-cenario-alpendre-a',
      prompt: 'Photorealistic architectural establishing shot of rustic porch at golden hour.',
      imageModel: 'Nano Banana 2.1',
      expectedFreeOnly: true,
      uploadRightsConsented: true,
    })
    expect(res2.status).toBe('ok')
    const img2Calls = [...httpCalls]
    const img2Count = img2Calls.length

    console.log(
      `[HTTP_CALLS_BENCHMARK] 1st image (cold preflight): ${img1Count} calls (${img1Calls.map((c) => `${c.method} ${c.path}`).join(', ')}) | 2nd image (preflight cache HIT): ${img2Count} calls (${img2Calls.map((c) => `${c.method} ${c.path}`).join(', ')})`,
    )

    // 1ª imagem: no máximo 1x /health, 1x /doctor (nunca 2º doctor dentro de capabilities!), 0x /credits?flow=1 pós-job
    expect(img1Calls.filter((c) => c.path === '/health')).toHaveLength(1)
    expect(img1Calls.filter((c) => c.path === '/doctor')).toHaveLength(1)
    expect(img1Calls.filter((c) => c.path === '/credits?flow=1')).toHaveLength(0)

    // 2ª imagem (cache HIT): ZERO /doctor, ZERO /selftest, ZERO /models, ZERO /credits, ZERO GET /jobs (idle wait)!
    expect(img2Calls.filter((c) => c.path === '/doctor')).toHaveLength(0)
    expect(img2Calls.filter((c) => c.path === '/selftest')).toHaveLength(0)
    expect(img2Calls.filter((c) => c.path === '/models')).toHaveLength(0)
    expect(img2Calls.filter((c) => c.path.startsWith('/credits'))).toHaveLength(0)
    expect(img2Calls.filter((c) => c.method === 'GET' && c.path.startsWith('/jobs?'))).toHaveLength(0)
    expect(img2Count).toBeLessThan(img1Count)
    expect(img2Count).toBeLessThanOrEqual(6)

    const stats = getFlowPreflightCacheStats()
    expect(stats.hits).toBeGreaterThanOrEqual(1)
    // Selftest cache unificado via GATE
    expect(isFlowSelftestPassCached(`0.1.5|${activeRev}`)).toBe(true)

    // Disco cheio na hora da reserva: nada é enviado ao Flow e a reserva não fica presa.
    const thirdImage = {
      requestId: 'req-http-img-3',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic close portrait of Daniel de Jesus at dusk.',
      imageModel: 'Nano Banana 2.1',
      expectedFreeOnly: true,
      uploadRightsConsented: true,
    }
    const jobsBeforeDiskFull = jobCounter
    diskFull = true
    try {
      const refused = await refService.executeAuthorizedReferenceGeneration(thirdImage)
      expect(jobCounter).toBe(jobsBeforeDiskFull)
      expect(refused.error?.code).toBe('LOCAL_PERSIST_FAILED')
      expect(aiStudioRepository.getCostLedgerByRequestId('req-http-img-3')?.status).toBe('released')
    } finally {
      diskFull = false
    }
    expect((await refService.executeAuthorizedReferenceGeneration(thirdImage)).status).toBe('ok')
    expect(jobCounter).toBe(jobsBeforeDiskFull + 1)

    // A new token must never inherit the prior doctor's profile or result.
    expect(provider.getLastKnownProfileDir()).toBeTruthy()
    authToken = 'test-token-switched'
    expect(provider.getLastKnownProfileDir()).toBeNull()
    expect(provider.getCachedCapabilities()).toBeNull()
    httpCalls.length = 0
    await provider.capabilities({ skipDoctor: true, skipProjects: true })
    expect(httpCalls.filter((c) => c.path === '/doctor')).toHaveLength(1)
  })

  it('2. Invalidação do preflight cache em erros de auth, modelo indisponível e modalidade gratuita que passou a cobrar (pós-job)', async () => {
    const fx = seedRefProduction({ boundFlowProjectId: 'flow-proj-inv-1' })
    let doctorCalls = 0
    let jobCreditsToReport = 0
    let seq = 0

    const mockProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'Mock',
      async getStatus() {
        return { providerId: 'flowpilot', kind: 'local_http' as const, label: 'Mock', isMock: false, connected: true, authenticated: true, message: 'OK' }
      },
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { healthy: true, unmatchedRules: [] } }
      },
      async runDoctor() {
        doctorCalls += 1
        return { chromeRunning: true, connected: true, signedIn: true, profileDir: 'C:\\P1', message: 'OK' }
      },
      async capabilities() {
        return {
          connected: true,
          authenticated: true,
          flowPilotVersion: '0.1.5',
          profileDir: 'C:\\P1',
          credits: { flowBalance: { credits: 1000 } },
          maxReferenceImages: 10,
          image: {
            supported: true,
            models: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            discoveredModels: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            aspectRatios: ['16:9'],
            maxVariants: 4,
          },
          directVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
          imageToVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
        }
      },
      async submitImage() {
        seq += 1
        return { externalJobId: `inv-job-${seq}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'flow-proj-inv-1' }
      },
      async getJob(id: string) {
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: jobCreditsToReport,
          flowProjectId: 'flow-proj-inv-1',
          assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
        }
      },
      async downloadAsset(_a: unknown, dest: string) {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeTinyPng(dest)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      async cancelJob() { return true },
      async ensureSafeAcceptUploadRightsFalse() { return false },
    }

    const service = new FlowReferenceGenerationService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })

    // 1ª imagem gratuita popula o cache (doctorCalls = 1)
    const r1 = await service.executeAuthorizedReferenceGeneration({
      requestId: 'req-inv-1',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic medium portrait of Daniel de Jesus in warm studio lighting.',
      imageModel: 'Nano Banana 2.1',
      expectedFreeOnly: true,
      uploadRightsConsented: true,
    })
    expect(r1.status).toBe('ok')
    expect(doctorCalls).toBe(1)
    expect(getFlowPreflightCacheStats().entries).toBe(1)

    // 2ª imagem usa cache HIT e conclui normalmente sem pausa artificial mesmo se o job reportar créditos (política simplificada)
    jobCreditsToReport = 5
    const r2 = await service.executeAuthorizedReferenceGeneration({
      requestId: 'req-inv-2',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-09-cenario-alpendre-a',
      prompt: 'Photorealistic architectural establishing shot of rustic porch at golden hour.',
      imageModel: 'Nano Banana 2.1',
      expectedFreeOnly: true,
      uploadRightsConsented: true,
    })
    expect(r2.status).toBe('ok')
    expect(doctorCalls).toBe(1) // usou cache na ida

    // Invalidação explícita por erro real do provedor (auth, modelo indisponível, saldo insuficiente no Flow, benefício esgotado)
    expect(invalidateFlowPreflightForError('FLOW_SESSION_NOT_AUTHENTICATED')).toBe(true)
    expect(invalidateFlowPreflightForError('FLOW_IMAGE_MODEL_UNAVAILABLE')).toBe(true)
    expect(invalidateFlowPreflightForError('FLOW_INSUFFICIENT_CREDITS')).toBe(true)
    expect(invalidateFlowPreflightForError('FLOW_PLAN_BENEFIT_EXHAUSTED')).toBe(true)
    expect(invalidateFlowPreflightForError('CREDITS_OVER_JOB_LIMIT')).toBe(true)
    expect(invalidateFlowPreflightForError('FLOW_RATE_LIMITED')).toBe(false) // transitório não limpa cache
  })

  it('3. Doctor 409 / job_running retorna FLOW_SESSION_BUSY (retryable_error) e NÃO lança exceção fatal EXECUTION_ERROR', async () => {
    const fx = seedRefProduction({ boundFlowProjectId: 'flow-proj-409' })
    const busyProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'BusyMock',
      async getStatus() {
        return { providerId: 'flowpilot', kind: 'local_http' as const, label: 'BusyMock', isMock: false, connected: true, authenticated: true, message: 'OK' }
      },
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { healthy: true, unmatchedRules: [] } }
      },
      async runDoctor() {
        throw new FlowPilotHttpError(409, 'job_running', 'A job is using Flow')
      },
      async capabilities() {
        throw new Error('should not be called after doctor 409')
      },
      async submitImage() {
        throw new Error('should not submit when busy')
      },
      async getJob() {
        throw new Error('should not poll')
      },
      async downloadAsset() {
        throw new Error('should not download')
      },
      async cancelJob() { return true },
      async ensureSafeAcceptUploadRightsFalse() { return false },
    }

    const service = new FlowReferenceGenerationService({
      provider: busyProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      verifyDomSelectorsOnStart: false,
    })

    const res = await service.executeAuthorizedReferenceGeneration({
      requestId: 'req-doctor-409',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic medium portrait of Daniel de Jesus in warm studio lighting.',
      imageModel: 'Nano Banana 2.1',
      uploadRightsConsented: true,
    })

    expect(res.status).toBe('retryable_error')
    expect(res.error?.code).toBe('FLOW_SESSION_BUSY')
  })

  it('4. Escrita de grafo fresco dentro de withSerializedDbMutation NÃO sobrescreve aprovação humana concorrente em outra referência', async () => {
    const fx = seedRefProduction({ boundFlowProjectId: 'flow-proj-stale-graph' })
    const concurrentApprovalApplied = { done: false }

    const mockProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'StaleGraphMock',
      async getStatus() {
        return { providerId: 'flowpilot', kind: 'local_http' as const, label: 'Mock', isMock: false, connected: true, authenticated: true, message: 'OK' }
      },
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { healthy: true, unmatchedRules: [] } }
      },
      async runDoctor() {
        return { chromeRunning: true, connected: true, signedIn: true, message: 'OK' }
      },
      async capabilities() {
        return {
          connected: true,
          authenticated: true,
          flowPilotVersion: '0.1.5',
          credits: { flowBalance: { credits: 1000 } },
          maxReferenceImages: 10,
          image: {
            supported: true,
            models: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            discoveredModels: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            aspectRatios: ['16:9'],
            maxVariants: 4,
          },
          directVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
          imageToVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
        }
      },
      async submitImage() {
        // Simula o usuário aprovando OUTRA referência (`ref-09-cenario-alpendre-a`) enquanto `ref-01-cantor` está gerando!
        const rec = aiStudioRepository.getVisualDependencyGraph(fx.run.id, fx.owner)!
        rec.graph.nodes['ref-09-cenario-alpendre-a'] = {
          ...rec.graph.nodes['ref-09-cenario-alpendre-a']!,
          status: 'approved',
          visuallyApprovedByHuman: true,
          lockedByHuman: true,
          currentVersion: 1,
          currentLocalPath: path.join(fx.projDir, '04_Referencias', 'generated', 'ref-09_v1.png'),
        }
        aiStudioRepository.saveVisualDependencyGraph({
          ownerUserId: fx.owner,
          projectId: fx.project.id,
          runId: fx.run.id,
          graph: rec.graph,
          flowProjectId: rec.flowProjectId,
          flowProjectTitle: rec.flowProjectTitle,
        })
        concurrentApprovalApplied.done = true
        return { externalJobId: 'job-stale-1', acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'flow-proj-stale-graph' }
      },
      async getJob(id: string) {
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: 0,
          flowProjectId: 'flow-proj-stale-graph',
          assets: [{ id: 'm-stale-1', uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: 'm-stale-1' } }],
        }
      },
      async downloadAsset(_a: unknown, dest: string) {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeTinyPng('stale-test')
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      async cancelJob() { return true },
      async ensureSafeAcceptUploadRightsFalse() { return false },
    }

    const service = new FlowReferenceGenerationService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })

    const res = await service.executeAuthorizedReferenceGeneration({
      requestId: 'req-stale-graph-1',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic medium portrait of Daniel de Jesus in warm studio lighting.',
      imageModel: 'Nano Banana 2.1',
      uploadRightsConsented: true,
    })

    expect(res.status).toBe('ok')
    expect(concurrentApprovalApplied.done).toBe(true)

    // Verifica que TANTO SQLite quanto DEPENDENCY_GRAPH_STATE.json preservaram a aprovação humana concorrente!
    const persisted = aiStudioRepository.getVisualDependencyGraph(fx.run.id, fx.owner)!
    expect(persisted.graph.nodes['ref-01-cantor']?.currentVersion).toBe(1)
    expect(persisted.graph.nodes['ref-09-cenario-alpendre-a']?.status).toBe('approved')
    expect(persisted.graph.nodes['ref-09-cenario-alpendre-a']?.visuallyApprovedByHuman).toBe(true)
    expect(persisted.graph.nodes['ref-09-cenario-alpendre-a']?.lockedByHuman).toBe(true)

    const diskJson = JSON.parse(
      fs.readFileSync(path.join(fx.projDir, '04_Referencias', 'DEPENDENCY_GRAPH_STATE.json'), 'utf8'),
    )
    expect(diskJson.graph.nodes['ref-09-cenario-alpendre-a'].visuallyApprovedByHuman).toBe(true)
    expect(diskJson.graph.nodes['ref-01-cantor'].currentVersion).toBe(1)
  })

  it('5. Isolamento: FLOW_PROJECT_MISMATCH rejeita mídia de projeto estrangeiro e fallback afterProjects[0] foi removido', async () => {
    const fx = seedRefProduction({ boundFlowProjectId: 'flow-proj-mine-111' })
    let downloadCalled = false

    const mismatchProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'MismatchMock',
      async getStatus() {
        return { providerId: 'flowpilot', kind: 'local_http' as const, label: 'Mock', isMock: false, connected: true, authenticated: true, message: 'OK' }
      },
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { healthy: true, unmatchedRules: [] } }
      },
      async runDoctor() { return { chromeRunning: true, connected: true, signedIn: true, message: 'OK' } },
      async capabilities() {
        return {
          connected: true, authenticated: true, flowPilotVersion: '0.1.5',
          credits: { flowBalance: { credits: 1000 } }, maxReferenceImages: 10,
          image: {
            supported: true,
            models: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            discoveredModels: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            aspectRatios: ['16:9'], maxVariants: 4,
          },
          directVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
          imageToVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
        }
      },
      async submitImage() {
        return { externalJobId: 'job-mismatch-1', acceptedAt: new Date().toISOString() }
      },
      async getJob(id: string) {
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: 0,
          flowProjectId: 'flow-proj-FOREIGN-999',
          assets: [{ id: 'foreign-media', uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: 'foreign-media' } }],
        }
      },
      async downloadAsset() {
        downloadCalled = true
        throw new Error('must not download foreign media')
      },
      async cancelJob() { return true },
      async ensureSafeAcceptUploadRightsFalse() { return false },
    }

    const service = new FlowReferenceGenerationService({
      provider: mismatchProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })

    const mismatchRes = await service.executeAuthorizedReferenceGeneration({
      requestId: 'req-mismatch-1',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic medium portrait of Daniel de Jesus in warm studio lighting.',
      imageModel: 'Nano Banana 2.1',
      uploadRightsConsented: true,
    })

    expect(mismatchRes.status).toBe('fatal_error')
    expect(mismatchRes.error?.code).toBe('FLOW_PROJECT_MISMATCH')
    expect(downloadCalled).toBe(false)

    // Sem projeto vinculado e apenas um projeto antigo de OUTRA produção listado -> não faz fallback para afterProjects[0]!
    const fx2 = seedRefProduction({ owner: 'user-no-fallback', boundFlowProjectId: null, projectName: 'Nova Producao Isolada' })
    const noFallbackProvider = {
      ...mismatchProvider,
      async listFlowProjects() {
        return [{ id: 'other-production-proj-000', title: 'Outra Producao Totalmente Diferente' }]
      },
      async getJob(id: string) {
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: 0,
          flowProjectId: null,
          assets: [{ id: 'own-media-1', uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: 'own-media-1' } }],
        }
      },
      async downloadAsset(_a: unknown, dest: string) {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeTinyPng('no-fallback')
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
    }
    const service2 = new FlowReferenceGenerationService({
      provider: noFallbackProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const res2 = await service2.executeAuthorizedReferenceGeneration({
      requestId: 'req-no-fallback-1',
      ownerUserId: fx2.owner,
      projectId: fx2.project.id,
      runId: fx2.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic medium portrait of Daniel de Jesus in warm studio lighting.',
      imageModel: 'Nano Banana 2.1',
      uploadRightsConsented: true,
    })
    expect(res2.status).toBe('ok')
    expect((res2.data as { flowProjectId: string | null }).flowProjectId).toBeNull()
  })

  it('6. Recuperação por contagem removida: in-flight sem evidência de mediaId NÃO reivindica mídia estrangeira e mantém uncertain_needs_reconciliation', async () => {
    const fx = seedRefProduction({ boundFlowProjectId: 'flow-proj-rec-1' })
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      approvalId: anchor.id,
      requestId: 'req-inflight-no-evidence',
      toolName: 'flow_generate_image',
      referenceId: 'ref-01-cantor',
      generatedImagesCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: 'job-interrupted-no-ev',
      metadata: { flowProjectId: 'flow-proj-rec-1', chosenModel: 'Nano Banana 2.1' },
    })

    let downloadExistingCalled = false
    const mockProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'RecMock',
      async getStatus() {
        return { providerId: 'flowpilot', kind: 'local_http' as const, label: 'Mock', isMock: false, connected: true, authenticated: true, message: 'OK' }
      },
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { healthy: true, unmatchedRules: [] } }
      },
      async runDoctor() { return { chromeRunning: true, connected: true, signedIn: true, message: 'OK' } },
      async capabilities() {
        return {
          connected: true, authenticated: true, flowPilotVersion: '0.1.5',
          credits: { flowBalance: { credits: 1000 } }, maxReferenceImages: 10,
          image: {
            supported: true,
            models: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            discoveredModels: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            aspectRatios: ['16:9'], maxVariants: 4,
          },
          directVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
          imageToVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
        }
      },
      async getJob(id: string) {
        return {
          externalJobId: id,
          status: 'failed' as const,
          errorCode: 'interrupted',
          errorMessage: 'Daemon restarted (interrupted)',
        }
      },
      async listProjectMedia() {
        // Mídia estrangeira no mesmo projeto que o código antigo reivindicaria por contagem!
        return [{ mediaId: 'foreign-unclaimed-img-999', id: 'foreign-unclaimed-img-999', type: 'image' as const, title: 'Other job image' }]
      },
      async downloadExistingMedia() {
        downloadExistingCalled = true
        throw new Error('must not claim foreign media by count')
      },
      async submitImage() { throw new Error('must not resubmit in-flight request') },
      async downloadAsset() { throw new Error('must not download') },
      async cancelJob() { return true },
      async ensureSafeAcceptUploadRightsFalse() { return false },
    }

    const service = new FlowReferenceGenerationService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })

    const res = await service.executeAuthorizedReferenceGeneration({
      requestId: 'req-inflight-no-evidence',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic medium portrait of Daniel de Jesus in warm studio lighting.',
      imageModel: 'Nano Banana 2.1',
      uploadRightsConsented: true,
    })

    expect(downloadExistingCalled).toBe(false)
    expect(res.status).toBe('retryable_error')
    expect(res.error?.code).toBe('FLOW_REMOTE_RESULT_UNCERTAIN')
    const ledgerAfter = aiStudioRepository.getCostLedgerByRequestId('req-inflight-no-evidence')
    expect(ledgerAfter?.status).toBe('uncertain_needs_reconciliation')
  })

  it('7. remoteFlowReconciliation: mídia única sem âncora e sem match de prompt -> indeterminate; failedTileCount sozinho NÃO libera canSafelyResubmit', () => {
    const flowProjectId = '11111111-2222-3333-4444-555555555555'
    const submittedOld = '2026-11-30T01:00:00.000Z'
    const nowAfter3Hours = Date.parse('2026-11-30T04:00:00.000Z')
    const timeoutJob = {
      externalJobId: 'job-timeout-1',
      status: 'failed' as const,
      errorCode: 'generation_timeout',
      errorMessage: 'Flow did not finish the generation in 30 minutes',
      flowProjectId,
    }

    // 7A: Sem âncora (sem startFrame e sem priorMediaIds) + 1 mídia não vinculada SEM correspondência de prompt -> indeterminate!
    const noAnchorNoPromptMatch = classifyRemoteFlowJobFromProjectInspection({
      expectedKind: 'image',
      providerJobId: timeoutJob.externalJobId,
      submittedAtIso: submittedOld,
      nowMs: nowAfter3Hours,
      remoteJob: timeoutJob,
      flowProjectId,
      scenePrompt: 'Astronaut floating above neon futuristic metropolis skyline',
      claimedMediaIds: new Set(),
      priorMediaIds: new Set(),
      inspection: {
        projectId: flowProjectId,
        media: [{ mediaId: 'mystery-media-1', type: 'image', title: 'Rustic wooden barn in countryside' }],
        reachedEnd: true,
        queued: false,
        gridState: { inProgressCount: 0, failedTileCount: 0, failedMessages: [], videoTileCount: 0, checkedAt: new Date(nowAfter3Hours).toISOString() },
      },
    })
    expect(noAnchorNoPromptMatch.state).toBe('indeterminate')
    expect(noAnchorNoPromptMatch.canSafelyResubmit).toBe(false)

    // 7B: failedTileCount > 0 sozinho (global do projeto) NÃO define canSafelyResubmit = true!
    const failedTileOnly = classifyRemoteFlowJobFromProjectInspection({
      expectedKind: 'video',
      providerJobId: timeoutJob.externalJobId,
      submittedAtIso: submittedOld,
      nowMs: nowAfter3Hours,
      isLowerPriority: true,
      remoteJob: timeoutJob,
      flowProjectId,
      scenePrompt: 'Singer in acoustic room',
      claimedMediaIds: new Set(),
      priorMediaIds: new Set(),
      inspection: {
        projectId: flowProjectId,
        media: [],
        reachedEnd: true,
        queued: false,
        gridState: {
          inProgressCount: 0,
          failedTileCount: 2,
          failedMessages: ['Something went wrong'],
          videoTileCount: 0,
          checkedAt: new Date(nowAfter3Hours).toISOString(),
        },
      },
    })
    expect(failedTileOnly.state).toBe('indeterminate')
    expect(failedTileOnly.canSafelyResubmit).toBe(false)
  })

  it('8. Classificação via flowErrorTaxonomy: rate_limited, credits_over_job_limit, option_not_available, references_not_attached e generation_timeout', async () => {
    const fx = seedRefProduction({ boundFlowProjectId: 'flow-proj-tax-1' })
    let nextJobError: { code: string; message: string } = { code: 'rate_limited', message: 'Too many requests' }
    let seq = 0

    const mockProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'TaxMock',
      async getStatus() {
        return { providerId: 'flowpilot', kind: 'local_http' as const, label: 'Mock', isMock: false, connected: true, authenticated: true, message: 'OK' }
      },
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { healthy: true, unmatchedRules: [] } }
      },
      async runDoctor() { return { chromeRunning: true, connected: true, signedIn: true, message: 'OK' } },
      async capabilities() {
        return {
          connected: true, authenticated: true, flowPilotVersion: '0.1.5',
          credits: { flowBalance: { credits: 1000 } }, maxReferenceImages: 10,
          image: {
            supported: true,
            models: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            discoveredModels: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            aspectRatios: ['16:9'], maxVariants: 4,
          },
          directVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
          imageToVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
        }
      },
      async submitImage() {
        seq += 1
        return { externalJobId: `tax-job-${seq}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'flow-proj-tax-1' }
      },
      async getJob(id: string) {
        return {
          externalJobId: id,
          status: 'failed' as const,
          errorCode: nextJobError.code,
          errorMessage: nextJobError.message,
          flowProjectId: 'flow-proj-tax-1',
        }
      },
      async downloadAsset() { throw new Error('unused') },
      async cancelJob() { return true },
      async ensureSafeAcceptUploadRightsFalse() { return false },
    }

    const service = new FlowReferenceGenerationService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })

    const runCase = (reqId: string) =>
      service.executeAuthorizedReferenceGeneration({
        requestId: reqId,
        ownerUserId: fx.owner,
        projectId: fx.project.id,
        runId: fx.run.id,
        referenceId: 'ref-01-cantor',
        prompt: 'Photorealistic medium portrait of Daniel de Jesus in warm studio lighting.',
        imageModel: 'Nano Banana 2.1',
        uploadRightsConsented: true,
      })

    nextJobError = { code: 'rate_limited', message: 'Too many requests' }
    const rRate = await runCase('req-tax-rate')
    expect(rRate.status).toBe('retryable_error')
    expect(rRate.error?.code).toBe('FLOW_RATE_LIMITED')

    nextJobError = { code: 'references_not_attached', message: 'Could not attach ingredients' }
    const rAttach = await runCase('req-tax-attach')
    expect(rAttach.status).toBe('retryable_error')
    expect(rAttach.error?.code).toBe('FLOW_INGREDIENTS_ATTACHMENT_FAILED')

    nextJobError = { code: 'credits_over_job_limit', message: 'Over limit' }
    const rLimit = await runCase('req-tax-limit')
    expect(rLimit.status).toBe('fatal_error')
    expect(rLimit.error?.code).toBe('CREDITS_OVER_JOB_LIMIT')
    expect(getFlowPreflightCacheStats().entries).toBe(0)

    nextJobError = { code: 'option_not_available', message: 'Model not in menu' }
    const rOpt = await runCase('req-tax-opt')
    expect(rOpt.status).toBe('fatal_error')
    expect(rOpt.error?.code).toBe('FLOW_IMAGE_MODEL_UNAVAILABLE')
    expect(getFlowPreflightCacheStats().entries).toBe(0)

    nextJobError = { code: 'generation_timeout', message: 'Flow did not finish in 30 minutes' }
    const rTimeout = await runCase('req-tax-timeout')
    expect(rTimeout.status).toBe('retryable_error')
    expect(rTimeout.error?.code).toBe('FLOWPILOT_POLL_TIMEOUT')
    expect(aiStudioRepository.getCostLedgerByRequestId('req-tax-timeout')?.status).toBe(
      'uncertain_needs_reconciliation',
    )
  })

  it('9. Falha no download após geração concluída -> retry com mesmo requestId rebaixa diretamente SEM criar novo POST /jobs', async () => {
    const fx = seedRefProduction({ boundFlowProjectId: 'flow-proj-dl-retry' })
    let submitCalls = 0
    let downloadAttempts = 0

    const mockProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'DlRetryMock',
      async getStatus() {
        return { providerId: 'flowpilot', kind: 'local_http' as const, label: 'Mock', isMock: false, connected: true, authenticated: true, message: 'OK' }
      },
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { healthy: true, unmatchedRules: [] } }
      },
      async runDoctor() { return { chromeRunning: true, connected: true, signedIn: true, message: 'OK' } },
      async capabilities() {
        return {
          connected: true, authenticated: true, flowPilotVersion: '0.1.5',
          credits: { flowBalance: { credits: 1000 } }, maxReferenceImages: 10,
          image: {
            supported: true,
            models: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            discoveredModels: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] }],
            aspectRatios: ['16:9'], maxVariants: 4,
          },
          directVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
          imageToVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
        }
      },
      async submitImage() {
        submitCalls += 1
        return { externalJobId: 'job-dl-once', acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'flow-proj-dl-retry' }
      },
      async getJob(id: string) {
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: 0,
          flowProjectId: 'flow-proj-dl-retry',
          assets: [
            {
              id: 'media-dl-001',
              uri: `/jobs/${id}/files/0`,
              mimeType: 'image/png',
              metadata: { mediaId: 'media-dl-001', flowpilotJobId: id, fileIndex: 0 },
            },
          ],
        }
      },
      async downloadAsset(_a: unknown, dest: string) {
        downloadAttempts += 1
        // Falha todas as 3 retentativas inline de download na 1ª chamada para exercitar a recuperação persistida no ledger
        if (downloadAttempts <= 3) {
          throw new Error('ECONNRESET during file stream download')
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeTinyPng('recovered-dl-image')
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      async cancelJob() { return true },
      async ensureSafeAcceptUploadRightsFalse() { return false },
    }

    const service = new FlowReferenceGenerationService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })

    // 1ª tentativa: geração conclui mas download falha -> FLOW_DOWNLOAD_FAILED (retryable), preserva remoteMediaIds e completedRemoteJob!
    const failRes = await service.executeAuthorizedReferenceGeneration({
      requestId: 'req-dl-retry-same',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic medium portrait of Daniel de Jesus in warm studio lighting.',
      imageModel: 'Nano Banana 2.1',
      uploadRightsConsented: true,
    })
    expect(failRes.status).toBe('retryable_error')
    expect(failRes.error?.code).toBe('FLOW_DOWNLOAD_FAILED')
    expect(submitCalls).toBe(1)

    const ledgerMid = aiStudioRepository.getCostLedgerByRequestId('req-dl-retry-same')
    expect(ledgerMid?.status).toBe('uncertain_needs_reconciliation')
    expect(ledgerMid?.providerJobId).toBe('job-dl-once')
    expect(ledgerMid?.metadata?.remoteMediaIds).toEqual(['media-dl-001'])

    // 2ª tentativa com MESMO requestId: rebaixa diretamente SEM chamar submitImage (POST /jobs)!
    const okRes = await service.executeAuthorizedReferenceGeneration({
      requestId: 'req-dl-retry-same',
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Photorealistic medium portrait of Daniel de Jesus in warm studio lighting.',
      imageModel: 'Nano Banana 2.1',
      uploadRightsConsented: true,
    })
    expect(okRes.status).toBe('ok')
    expect(submitCalls).toBe(1) // ZERO novo POST /jobs!
    expect(downloadAttempts).toBe(4) // 3 tentativas inline na 1ª chamada + 1 recuperação direta na 2ª
    expect(aiStudioRepository.getCostLedgerByRequestId('req-dl-retry-same')?.status).toBe('committed')
  })

  it('10. SB coleta metadata.downloadedFiles[].remoteMediaId de REF, chaves de transporte isolam projeto/conta, e FAS evita probes redundantes', async () => {
    // 10A. Chave de transporte inclui sha256, refId, version, flowProjectId e accountId
    const k1 = buildIngredientUploadCacheKey({
      sha256: 'abc123',
      refId: 'ref-01',
      version: 1,
      flowProjectId: 'proj-A',
      accountId: 'acct-1',
    })
    const kDiffProj = buildIngredientUploadCacheKey({
      sha256: 'abc123',
      refId: 'ref-01',
      version: 1,
      flowProjectId: 'proj-B',
      accountId: 'acct-1',
    })
    const kDiffAcct = buildIngredientUploadCacheKey({
      sha256: 'abc123',
      refId: 'ref-01',
      version: 1,
      flowProjectId: 'proj-A',
      accountId: 'acct-2',
    })
    expect(k1).not.toBe(kDiffProj)
    expect(k1).not.toBe(kDiffAcct)
    expect(k1).toContain('sha=abc123')
    expect(k1).toContain('ref=ref-01')
    expect(k1).toContain('v=1')
    expect(k1).toContain('proj=proj-A')
    expect(k1).toContain('acct=acct-1')

    // 10B. SB claimed-media collector inclui `metadata.downloadedFiles[].remoteMediaId` gravado por REF
    const fx = seedRefProduction({ owner: 'user-sb-claim', boundFlowProjectId: 'flow-proj-sb-claim' })
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      approvalId: anchor.id,
      requestId: 'req-ref-completed-1',
      toolName: 'flow_generate_image',
      referenceId: 'ref-01-cantor',
      generatedImagesCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'committed',
      providerJobId: 'ref-job-1',
      metadata: {
        downloadedFiles: [{ remoteMediaId: 'ref-media-id-777' }],
      },
    })
    const sceneLedger = aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: fx.owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      approvalId: anchor.id,
      requestId: 'req-scene-uncertain-1',
      toolName: 'flow_generate_image',
      sceneNumber: 1,
      referenceId: 'V01',
      generatedImagesCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: 'scene-job-timeout',
      metadata: { flowProjectId: 'flow-proj-sb-claim', submittedAt: '2026-11-30T01:00:00.000Z' },
    })

    const sb = new FlowSceneAndBrollService({
      provider: {
        async getJob(id: string) {
          return {
            externalJobId: id,
            status: 'failed' as const,
            errorCode: 'generation_timeout',
            errorMessage: 'Flow did not finish in 30 minutes',
            flowProjectId: 'flow-proj-sb-claim',
            createdAt: '2026-11-30T01:00:00.000Z',
          }
        },
        async listJobs() { return [] },
        async inspectProjectMedia() {
          // A única mídia no projeto é a imagem de referência `ref-media-id-777` já gravada por REF!
          return {
            projectId: 'flow-proj-sb-claim',
            media: [{ mediaId: 'ref-media-id-777', type: 'image' as const, title: 'Ref 01 cantor' }],
            reachedEnd: true,
            queued: false,
            gridState: { inProgressCount: 0, failedTileCount: 0, failedMessages: [], videoTileCount: 0, checkedAt: new Date().toISOString() },
          }
        },
      } as never,
      remoteReconciliationGraceOverrideMs: { imageMs: 0 },
    })

    const reconciled = await sb.recoverOrReconcileLedgerFlowJob({ ledgerEntry: sceneLedger })
    // Como `ref-media-id-777` foi coletado como já reivindicado, NÃO é classificado como frame recuperado!
    expect(reconciled.outcome).not.toBe('ready_for_download')
    expect(reconciled.reconciliationState).toBe('not_found')

    // 10C. FAS reutiliza snapshot ao vivo fresco (< 5 min) em pre_generation/pre_batch sem sondar /models,
    // e retorna imediatamente na 1ª tentativa quando ocupado (409) com snapshot <= 6h
    let capsCalls = 0
    let busy = false
    const fasProvider: FlowAccountProbeProvider = {
      getHealth: async () => ({ ok: true, version: '0.1.5' }),
      capabilities: async () => {
        capsCalls += 1
        if (busy) {
          throw new FlowPilotHttpError(409, 'job_running', 'A job is using Flow')
        }
        return {
          providerId: 'flowpilot',
          providerKind: 'local_http',
          providerLabel: 'Mock',
          isMock: false,
          connected: true,
          authenticated: true,
          chromeRunning: true,
          flowPilotVersion: '0.1.5',
          profileDir: 'C:\\ProfileFAS',
          acceptUploadRights: false,
          busyWithRunningJob: false,
          credits: { flowBalance: { credits: 5000 } },
          maxConcurrency: 1,
          maxReferenceImages: 10,
          supportsPriority: false,
          priorities: [],
          image: {
            supported: true,
            supportsReferenceImages: true,
            models: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'], discoveredFromProvider: true }],
            discoveredModels: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'], discoveredFromProvider: true }],
            aspectRatios: ['16:9'],
            maxVariants: 4,
          },
          imageToVideo: { supported: false, models: [], discoveredModels: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
          directVideo: { supported: false, models: [], discoveredModels: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
          discoveredAt: new Date().toISOString(),
        } as never
      },
    }

    const fasFresh = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => fasProvider,
      persistCache: false,
      preGenerationFreshTtlMs: 5 * 60_000,
      maxTransientRetries: 2,
      retryDelayMs: 50,
    })
    await fasFresh.getCapabilities({ trigger: 'startup', forceRefresh: true })
    expect(capsCalls).toBe(1)
    // Clique em pre_generation / pre_batch dentro de 5 min reutiliza snapshot sem chamar capabilities()!
    const preGenFresh = await fasFresh.getCapabilities({
      trigger: 'pre_generation',
      forceRefresh: true,
      requireFreshLiveValidation: true,
    })
    expect(preGenFresh.discoveredLive).toBe(true)
    expect(preGenFresh.fromCache).toBe(false)
    expect(capsCalls).toBe(1)

    // Agora com janela de 5 min expirada (0) e FlowPilot retornando 409/busy: retorna na 1ª tentativa (0 retries)!
    const fasBusy = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => fasProvider,
      persistCache: false,
      preGenerationFreshTtlMs: 0,
      maxTransientRetries: 2,
      retryDelayMs: 50,
    })
    capsCalls = 0
    await fasBusy.getCapabilities({ trigger: 'startup', forceRefresh: true })
    expect(capsCalls).toBe(1)
    busy = true
    const preBatchBusy = await fasBusy.getCapabilities({
      trigger: 'pre_batch',
      forceRefresh: true,
      requireFreshLiveValidation: true,
    })
    expect(preBatchBusy.fromCache).toBe(true)
    expect(preBatchBusy.validationDiagnostics?.attempts).toBe(1) // ZERO retries queimados!
    expect(capsCalls).toBe(2) // apenas 1 tentativa durante busy!
    // invalidateCache() também invalida flowPreflightCache
    markFlowSelftestPass('0.1.5|v6')
    fasBusy.invalidateCache('account_switch')
    expect(getFlowPreflightCacheStats().lastInvalidations.at(-1)?.reason).toBe('account_capabilities:account_switch')
  })
})
