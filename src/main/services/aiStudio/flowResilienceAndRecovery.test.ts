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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-flow-resilience.db'),
}))

import {
  FlowAccountCapabilitiesService,
  computeProgressiveBackoffMs,
  isTransientProbeError,
  type FlowAccountProbeProvider,
} from './FlowAccountCapabilitiesService'
import {
  FLOWPILOT_COMPAT_HEADER_VALUE,
  evaluateFlowPilotCompatibility,
  getFlowPilotCompatRuntimeDiagnostics,
  resetFlowPilotCompatRuntimeDiagnosticsForTest,
  transformFlowPilotModuleSource,
} from './flowPilotSelectorCompatHooks'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import type { FlowProviderCapabilities } from '../flow/video/FlowProvider'

function makeVerifiedCaps(): FlowProviderCapabilities {
  return {
    providerId: 'flowpilot_http',
    providerKind: 'local_http',
    providerLabel: 'FlowPilot Local HTTP',
    isMock: false,
    connected: true,
    authenticated: true,
    authHint: 'ok',
    supportsCancelJob: true,
    chromeRunning: true,
    flowPilotVersion: '0.1.5',
    profileDir: 'C:\\Users\\Test\\AppData\\Local\\FlowPilot\\profiles\\default',
    acceptUploadRights: false,
    busyWithRunningJob: false,
    credits: {
      flowBalance: { credits: 11_801, readAt: new Date().toISOString() },
      monthTotal: 0,
      maxCreditsPerJob: 20,
      monthlyCreditLimit: 1000,
      remaining: 1000,
    },
    maxConcurrency: 1,
    maxReferenceImages: 10,
    supportsPriority: false,
    priorities: [],
    image: {
      supported: true,
      supportsReferenceImages: true,
      models: [
        {
          id: 'Nano Banana 2.1',
          label: 'Nano Banana 2.1',
          supportsImage: true,
          supportsVideo: false,
          aspectRatios: ['16:9'],
          credits: 0,
          discoveredFromProvider: true,
        },
      ],
      discoveredModels: [
        {
          id: 'Nano Banana 2.1',
          label: 'Nano Banana 2.1',
          supportsImage: true,
          supportsVideo: false,
          aspectRatios: ['16:9'],
          credits: 0,
          discoveredFromProvider: true,
        },
      ],
      aspectRatios: ['16:9'],
      maxVariants: 4,
    },
    imageToVideo: {
      supported: true,
      supportsReferenceImages: true,
      models: [
        {
          id: 'Veo 3.1 - Lite [Lower Priority]',
          label: 'Veo 3.1 - Lite [Lower Priority]',
          supportsImage: false,
          supportsVideo: true,
          durations: [4, 6, 8],
          resolutions: ['720p'],
          aspectRatios: ['16:9'],
          credits: { '4s': 0, '6s': 0, '8s': 0 },
          discoveredFromProvider: true,
        },
      ],
      discoveredModels: [
        {
          id: 'Veo 3.1 - Lite [Lower Priority]',
          label: 'Veo 3.1 - Lite [Lower Priority]',
          supportsImage: false,
          supportsVideo: true,
          durations: [4, 6, 8],
          resolutions: ['720p'],
          aspectRatios: ['16:9'],
          credits: { '4s': 0, '6s': 0, '8s': 0 },
          discoveredFromProvider: true,
        },
      ],
      durations: [4, 6, 8],
      aspectRatios: ['16:9'],
      resolutions: ['720p'],
    },
    directVideo: {
      supported: true,
      supportsReferenceImages: true,
      models: [],
      discoveredModels: [],
      durations: [4, 6, 8],
      aspectRatios: ['16:9'],
      resolutions: ['720p'],
    },
    discoveredAt: new Date().toISOString(),
  }
}

describe('Resiliência FlowPilot / Google Flow — Seletores, Timeout Configurável, Backoff, Diagnóstico por Etapa e Reconciliação', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-resilience-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
    resetFlowPilotCompatRuntimeDiagnosticsForTest()
  })

  afterEach(() => {
    try {
      activeDb?.close()
    } catch {
      /* ignore */
    }
    activeDb = null
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('1. isTransientProbeError reconhece timeouts em português ("excedeu o tempo limite"), rede e 5xx, mas rejeita desautenticação', () => {
    expect(
      isTransientProbeError(
        new Error('Consulta da conta Google Flow via FlowPilot excedeu o tempo limite (32s).'),
      ),
    ).toBe(true)
    expect(isTransientProbeError(new Error('fetch failed'))).toBe(true)
    expect(isTransientProbeError(new Error('connect ECONNREFUSED 127.0.0.1:47820'))).toBe(true)
    expect(isTransientProbeError(new Error('HTTP 503 Service Unavailable'))).toBe(true)
    expect(isTransientProbeError(new Error('job_running'))).toBe(true)

    expect(isTransientProbeError(new Error('signed_out'))).toBe(false)
    expect(isTransientProbeError(new Error('Sessão não autenticada (401)'))).toBe(false)
    expect(isTransientProbeError(new Error('HTTP 403 Forbidden'))).toBe(false)

    expect(computeProgressiveBackoffMs(1, 100, 1000)).toBe(100)
    expect(computeProgressiveBackoffMs(2, 100, 1000)).toBe(200)
    expect(computeProgressiveBackoffMs(3, 100, 1000)).toBe(400)
    expect(computeProgressiveBackoffMs(6, 100, 1000)).toBe(1000)
  })

  it('2. Recupera automaticamente após timeout em português e falha temporária de comunicação com backoff progressivo e diagnóstico por etapa', async () => {
    let healthCalls = 0
    let ensureReadyCalls = 0
    let capsCalls = 0

    const provider: FlowAccountProbeProvider = {
      getHealth: async () => {
        healthCalls += 1
        if (healthCalls === 1) {
          throw new Error('fetch failed')
        }
        return {
          ok: true,
          version: '0.1.5',
          compatHeader: FLOWPILOT_COMPAT_HEADER_VALUE,
          atlasCompat: { healthy: true, unmatchedRules: [], appliedRules: ['selectors.agentToggleFlowAgentLabel'] },
        }
      },
      capabilities: async () => {
        capsCalls += 1
        if (capsCalls === 1) {
          throw new Error('Consulta de modelos do Google Flow (/models) excedeu o tempo limite (60s).')
        }
        return makeVerifiedCaps()
      },
    }

    const service = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => provider,
      ensureServiceReady: async () => {
        ensureReadyCalls += 1
        return { ready: true, started: true }
      },
      getTimeoutConfig: () => ({
        overallTimeoutMs: 45_000,
        maxTransientRetries: 2,
        retryDelayMs: 30,
        maxRetryDelayMs: 200,
      }),
      persistCache: false,
    })

    const snap = await service.getCapabilities({
      trigger: 'pre_batch',
      forceRefresh: true,
      requireFreshLiveValidation: true,
    })

    expect(ensureReadyCalls).toBe(1)
    expect(capsCalls).toBe(2)
    expect(snap.connected).toBe(true)
    expect(snap.authenticated).toBe(true)
    expect(snap.discoveredLive).toBe(true)
    expect(snap.flowBalanceCredits).toBe(11_801)
    expect(snap.validationDiagnostics).toBeTruthy()
    expect(snap.validationDiagnostics?.attempts).toBe(2)
    expect(snap.validationDiagnostics?.recoveredFromTransientError).toBe(true)
    expect(snap.validationDiagnostics?.timeoutConfigMs).toBe(45_000)
    expect(snap.validationDiagnostics?.failedStage).toBeNull()
    expect(snap.validationDiagnostics?.stages.map((s) => s.stage)).toEqual(
      expect.arrayContaining([
        'service_health',
        'dom_compatibility',
        'browser_session',
        'authentication',
        'models_discovery',
        'credits_balance',
      ]),
    )
    expect(snap.validationDiagnostics?.stages.every((s) => s.status === 'ok')).toBe(true)
  })

  it('3. Em falha persistente na validação pré-lote, mantém fail-closed (sem bypass) e aponta exatamente qual etapa falhou', async () => {
    const provider: FlowAccountProbeProvider = {
      getHealth: async () => ({ ok: true, version: '0.1.5' }),
      capabilities: async () => {
        throw new Error('Consulta de modelos do Google Flow (/models) excedeu o tempo limite (15s).')
      },
    }

    const service = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => provider,
      persistCache: false,
      overallTimeoutMs: 12_000,
      maxTransientRetries: 1,
      retryDelayMs: 25,
    })

    const snap = await service.getCapabilities({
      trigger: 'pre_batch',
      forceRefresh: true,
      requireFreshLiveValidation: true,
    })

    expect(snap.discoveredLive).toBe(false)
    expect(snap.fromCache).toBe(false)
    expect(snap.validationDiagnostics?.attempts).toBe(2)
    expect(snap.validationDiagnostics?.failedStage).toBe('models_discovery')
    expect(snap.warning).toMatch(/Descoberta de modelos e custos/i)
  })

  it('4. evaluateFlowPilotCompatibility distingue FLOW_SESSION_BUSY e FLOW_SELFTEST_TRANSIENT_ERROR de incompatibilidade DOM real', () => {
    const base = {
      flowPilotVersion: '0.1.5',
      compatHeaderValue: FLOWPILOT_COMPAT_HEADER_VALUE,
      expectedRevision: FLOWPILOT_COMPAT_HEADER_VALUE,
      compatDiagnostics: { healthy: true, unmatchedRules: [], appliedRules: ['selectors.agentToggleFlowAgentLabel'] },
    }

    const busyEn = evaluateFlowPilotCompatibility({
      ...base,
      selftestReport: {
        passed: false,
        checks: [],
        message: 'Selftest cannot run while a job is running',
      },
    })
    expect(busyEn.compatible).toBe(false)
    expect(busyEn.errorCode).toBe('FLOW_SESSION_BUSY')

    const transient = evaluateFlowPilotCompatibility({
      ...base,
      selftestReport: {
        passed: false,
        transientError: true,
        checks: [],
        message: 'Falha temporária de comunicação ao verificar a interface do Google Flow (AbortError).',
      },
    })
    expect(transient.compatible).toBe(false)
    expect(transient.errorCode).toBe('FLOW_SELFTEST_TRANSIENT_ERROR')

    const realDomFail = evaluateFlowPilotCompatibility({
      ...base,
      selftestReport: {
        passed: false,
        checks: [{ name: 'selector:promptBox', passed: false, detail: 'Not found' }],
      },
    })
    expect(realDomFail.compatible).toBe(false)
    expect(realDomFail.errorCode).toBe('GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE')
  })

  it('5. Hook de compatibilidade injeta seletores resilientes, esperas assíncronas e limite de rail em media.js sem unmatchedRules', () => {
    const fpDir = 'C:\\Projetos\\FlowPilot-v015\\dist'
    if (!fs.existsSync(path.join(fpDir, 'flow', 'selectors.js'))) return

    const selectorsSrc = fs.readFileSync(path.join(fpDir, 'flow', 'selectors.js'), 'utf8')
    const patchedSelectors = transformFlowPilotModuleSource('file:///FP/dist/flow/selectors.js', selectorsSrc)
    expect(patchedSelectors).toContain('flow-generate-icon-button button')
    expect(patchedSelectors).toContain('flow-prompt-box [contenteditable="true"]')
    expect(patchedSelectors).toContain('flow-add-menu button')
    expect(patchedSelectors).toContain('keyboard_arrow_down|expand_more')
    expect(patchedSelectors).toContain('flow-agent-mode-switch')

    const settingsReadSrc = fs.readFileSync(path.join(fpDir, 'flow', 'settings-read.js'), 'utf8')
    const patchedSettingsRead = transformFlowPilotModuleSource('file:///FP/dist/flow/settings-read.js', settingsReadSrc)
    expect(patchedSettingsRead).toContain('attempt < 5')
    expect(patchedSettingsRead).toContain('timeout: 6000')

    const selftestSrc = fs.readFileSync(path.join(fpDir, 'flow', 'selftest.js'), 'utf8')
    const patchedSelftest = transformFlowPilotModuleSource('file:///FP/dist/flow/selftest.js', selftestSrc)
    expect(patchedSelftest).toContain('timeout: 10_000')
    expect(patchedSelftest).toContain('0 credits (image mode)')

    const mediaSrc = fs.readFileSync(path.join(fpDir, 'flow', 'media.js'), 'utf8')
    const patchedMedia = transformFlowPilotModuleSource('file:///FP/dist/flow/media.js', mediaSrc)
    expect(patchedMedia).toContain('if (media.length >= maxItems)')

    const httpSrc = fs.readFileSync(path.join(fpDir, 'server', 'http.js'), 'utf8')
    const patchedHttp = transformFlowPilotModuleSource('file:///FP/dist/server/http.js', httpSrc)
    expect(patchedHttp).toContain('url.searchParams.get("limit")')

    const diag = getFlowPilotCompatRuntimeDiagnostics()
    expect(diag.unmatchedRules).toEqual([])
    expect(diag.healthy).toBe(true)
  })

  it('6. Reconciliação prévia vincula entrada de ledger sem providerJobId ao job remoto existente em GET /jobs, evitando duplicação', async () => {
    const project = projectRepository.create({
      name: 'Teste Reconciliação',
      description: 'Teste',
      projectType: 'music',
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user-rec-1',
      projectId: project.id,
      trackId: null,
      autonomyLevel: 'autonomous_bounded',
      aspectRatio: '16:9',
      imageModel: 'Nano Banana 2.1',
      brollModel: 'Veo 3.1 - Lite [Lower Priority]',
    })
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: 'user-rec-1',
      projectId: project.id,
      runId: run.id,
    })

    const createdEntry = aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: 'user-rec-1',
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'req-lost-id-s2',
      toolName: 'flow_generate_image',
      sceneNumber: 2,
      referenceId: 'I01',
      generatedImagesCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      metadata: { sceneId: 'I01' },
    })
    expect(createdEntry.providerJobId).toBeNull()

    const mockProvider = {
      listJobs: async () => [
        {
          externalJobId: '20261130-recovered-i01',
          status: 'completed' as const,
          createdAt: createdEntry.createdAt,
          stageLabel: 'Imagem concluída',
          assets: [{ id: 'm1', uri: '/jobs/20261130-recovered-i01/files/0', mimeType: 'image/jpeg' }],
        },
      ],
    }

    const svc = new FlowSceneAndBrollService({ provider: mockProvider as never })
    const summary = await svc.reconcilePendingLedgerEntriesWithRemoteJobs(run.id)

    expect(summary.remoteReachable).toBe(true)
    expect(summary.checkedLedgerCount).toBe(1)
    expect(summary.linkedMissingProviderJobIds).toBe(1)
    expect(summary.completedRecoverableCount).toBe(1)

    const updatedLedger = aiStudioRepository
      .listCostLedgerByRun(run.id)
      .find((e) => e.requestId === 'req-lost-id-s2')
    expect(updatedLedger?.providerJobId).toBe('20261130-recovered-i01')
  })

  it('7. Quando /health informa raias ativas e /models expira, reutiliza imediatamente a última validação verificada como FLOW_SESSION_BUSY sem queimar 3 retentativas', async () => {
    let capsCalls = 0
    let busyMode = false

    const provider: FlowAccountProbeProvider = {
      getHealth: async () => ({
        ok: true,
        version: '0.1.5',
        atlasConcurrency: busyMode
          ? { maxConcurrency: 3, activeLanes: 2, activeImageGenerations: 2, gatePatched: true }
          : { maxConcurrency: 3, activeLanes: 0, activeImageGenerations: 0, gatePatched: true },
      }),
      capabilities: async () => {
        capsCalls += 1
        if (busyMode) {
          throw new Error('Consulta de modelos do Google Flow (/models) excedeu o tempo limite (60s).')
        }
        return makeVerifiedCaps()
      },
    }

    const service = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => provider,
      persistCache: false,
      preGenerationFreshTtlMs: 0,
      maxTransientRetries: 2,
      retryDelayMs: 25,
    })

    // 1. Primeira validação ao vivo com sucesso (popula lastVerifiedSnapshot)
    const live = await service.getCapabilities({
      trigger: 'startup',
      forceRefresh: true,
    })
    expect(live.discoveredLive).toBe(true)
    expect(capsCalls).toBe(1)

    // 2. FlowPilot agora está ocupado com 2 raias ativas e /models expira -> reutiliza imediatamente na 1ª tentativa
    busyMode = true
    const reused = await service.getCapabilities({
      trigger: 'pre_batch',
      forceRefresh: true,
      requireFreshLiveValidation: true,
    })
    expect(capsCalls).toBe(2) // apenas 1 tentativa, sem 3x60s retries!
    expect(reused.connected).toBe(true)
    expect(reused.authenticated).toBe(true)
    expect(reused.imageModels.length).toBeGreaterThan(0)
    expect(reused.validationDiagnostics?.attempts).toBe(1)
    expect(reused.validationDiagnostics?.stages.some((s) => s.errorCode === 'FLOW_SESSION_BUSY')).toBe(true)
  })

  it('8. Reconciliação prévia libera automaticamente ledger uncertain_needs_reconciliation quando FlowPilot confirma falha definitiva ou cancelamento', async () => {
    const project = projectRepository.create({
      name: 'Teste Auto-Release Falha Definitiva',
      description: 'Teste',
      projectType: 'music',
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user-rec-auto',
      projectId: project.id,
      trackId: null,
      autonomyLevel: 'autonomous_bounded',
      aspectRatio: '16:9',
      imageModel: 'Nano Banana 2.1',
      brollModel: 'Veo 3.1 - Lite [Lower Priority]',
    })
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: 'user-rec-auto',
      projectId: project.id,
      runId: run.id,
    })

    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: 'user-rec-auto',
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'req-failed-remote-v08',
      toolName: 'flow_generate_image',
      sceneNumber: 14,
      referenceId: 'V08',
      generatedImagesCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      providerJobId: '20261203-failed-v08',
      initialStatus: 'uncertain_needs_reconciliation',
    })

    const mockProvider = {
      listJobs: async () => [
        {
          externalJobId: '20261203-failed-v08',
          status: 'failed' as const,
          errorCode: 'internal_error',
          errorMessage: 'Internal error',
          assets: [],
        },
      ],
    }

    const svc = new FlowSceneAndBrollService({ provider: mockProvider as never })
    await svc.reconcilePendingLedgerEntriesWithRemoteJobs(run.id)

    const updated = aiStudioRepository.getCostLedgerByRequestId('req-failed-remote-v08')
    expect(updated?.status).toBe('released')
    expect(updated?.actualCredits).toBe(0)
  })
})
