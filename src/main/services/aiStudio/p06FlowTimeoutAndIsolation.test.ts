import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'

let pilotActiveDb: AppDatabase | null = null
let pilotUserDataRoot: string | null = null
let pilotFlushFn: (() => void) | null = null

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!pilotActiveDb) throw new Error('Pilot DB not initialized')
      return pilotActiveDb
    },
    flushDatabasePersist: () => {
      if (pilotFlushFn) pilotFlushFn()
      else pilotActiveDb?.persist()
    },
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => pilotUserDataRoot ?? os.tmpdir(),
  getDatabasePath: () => path.join(pilotUserDataRoot ?? os.tmpdir(), 'atlas-studio.db'),
  getMainDir: () => path.resolve(process.cwd(), 'dist-electron'),
}))

import { transformFlowPilotModuleSource } from './flowPilotSelectorCompatHooks'
import { isFlowRemoteJobStagnant } from './FlowGlobalQueueWatchdogService'
import { FlowPilotHttpProvider, resolveFlowPilotToken } from '../flow/video/FlowPilotHttpProvider'
import {
  checkReferenceGenerationReadiness,
  recordPilotQcAcceptanceInGraph,
  recordVisualQcEvaluationInGraph,
  type VisualDependencyGraphState,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { SINGER_IDENTITY_QC_SCHEMA, MUSICIAN_IDENTITY_QC_SCHEMA } from '../../../shared/aiStudio/singerIdentityLock'

describe('P06 — EXT-FLOW-TIMEOUT-01, zero-credit guard, Dev Piloto isolation and strict QC schemas', () => {
  it('EXT-FLOW-TIMEOUT-01: waitForResults extends deadline and pulses heartbeat while Flow confirms inProgressCount > 0', () => {
    const fakeResultsSrc = [
      'const POLL_MS = 1500;',
      'const DEFAULT_TIMEOUT_MS = { video: 30 * 60_000, image: 15 * 60_000 };',
      '/** Records what is on the page before submitting, so only new results and banners count. */',
      'export async function snapshotResults(page, type) {',
      '    const failure = await readFailure(page);',
      '    return {',
      '        ids: new Set((await readResults(page, type)).map((r) => r.id)),',
      '        failures: new Set(failure ? [failure.code] : []),',
      '    };',
      '}',
      '/**',
      ' * Polls until the first `count` results of the grid are all new; throws on a failure banner or timeout. Only the top of',
      ' * the grid counts: Flow shows new results first, and in a large project it draws only part of the grid, so an older',
      ' * result it draws after the snapshot is not new.',
      ' */',
      'export async function waitForResults(page, type, before, count, timeoutMs = DEFAULT_TIMEOUT_MS[type]) {',
      '    const deadline = Date.now() + timeoutMs;',
      '    while (Date.now() < deadline) {',
      '        const top = (await readResults(page, type)).slice(0, count);',
      '        if (top.length === count && top.every((r) => !before.ids.has(r.id)))',
      '            return top;',
      '        const failure = await readFailure(page);',
      '        if (failure && !before.failures.has(failure.code)) {',
      '            throw new FlowPilotError(failure.code, failure.key);',
      '        }',
      '        await page.waitForTimeout(POLL_MS);',
      '    }',
      '    throw new FlowPilotError("generation_timeout", "flow.gen.timeout", {',
      '        minutes: Math.round(timeoutMs / 60_000),',
      '    });',
      '}',
    ].join('\n')

    const patchedSource = transformFlowPilotModuleSource(
      'file:///C:/Projetos/FlowPilot-v015/dist/flow/results.js',
      fakeResultsSrc,
    )
    expect(patchedSource).toContain('const DEFAULT_TIMEOUT_MS = { video: Number.POSITIVE_INFINITY, image: Number.POSITIVE_INFINITY };')
    expect(patchedSource).toContain('let deadline = Date.now() + timeoutMs;')
    expect(patchedSource).toContain('deadline = Math.max(deadline, Date.now() + activeExtendMs);')
    expect(patchedSource).toContain('globalThis.__atlasTouchActiveFlowJob?.()')
  })

  it('EXT-FLOW-TIMEOUT-01: watchdog does not mark active jobs stagnant when Flow confirms progress or recent activity', () => {
    const now = Date.parse('2026-12-07T13:00:00.000Z')
    const started40MinAgo = new Date(now - 40 * 60_000).toISOString()
    const active2MinAgo = new Date(now - 2 * 60_000).toISOString()

    expect(
      isFlowRemoteJobStagnant(
        { status: 'running', requestType: 'image', startedAt: started40MinAgo, createdAt: started40MinAgo, modelUsed: 'Nano Banana Pro' },
        now,
      ).stagnant,
    ).toBe(true)

    expect(
      isFlowRemoteJobStagnant(
        {
          status: 'running',
          requestType: 'image',
          startedAt: started40MinAgo,
          createdAt: started40MinAgo,
          lastActivityAt: active2MinAgo,
          modelUsed: 'Nano Banana Pro',
        },
        now,
      ).stagnant,
    ).toBe(false)

    expect(
      isFlowRemoteJobStagnant(
        {
          status: 'running',
          requestType: 'image',
          startedAt: started40MinAgo,
          createdAt: started40MinAgo,
          inProgressConfirmed: true,
          modelUsed: 'Nano Banana Pro',
        },
        now,
      ).stagnant,
    ).toBe(false)
  })

  it('BUG-FLOW-ZERO-CREDITS-01: FlowPilotHttpProvider preserves maxCredits: 0 in POST /jobs payload (never drops falsy 0)', async () => {
    const capturedBodies: Array<Record<string, unknown>> = []
    const origFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/config/acceptUploadRights')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      if (urlStr.endsWith('/jobs') && init?.method === 'POST') {
        capturedBodies.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>)
        return new Response(JSON.stringify({ id: 'job-zero-test', status: 'queued' }), { status: 201 })
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }) as typeof fetch

    try {
      const provider = new FlowPilotHttpProvider(() => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: 'test-token',
      }))
      await provider.submitImage({
        idempotencyKey: 'req-zero-credit-1',
        projectId: 'proj-1',
        batchId: 'batch-1',
        sceneId: 'ref-p06-teatro-frontal',
        sceneNumber: 1,
        prompt: 'Test theater prompt',
        variants: 1,
        flowProjectId: null,
        flowNewProjectTitle: 'Atlas DEV PILOTO — Seu Filho Vai Voltar',
        uploadRightsConsented: false,
        references: [],
        settings: {
          aspectRatio: '16:9',
          durationSec: 8,
          resolution: '1080p',
          videoModel: '',
          imageModel: 'Nano Banana Pro',
          priority: 'normal',
          imageVariants: 1,
          maxCreditsPerJob: 0,
        },
      })

      expect(capturedBodies).toHaveLength(1)
      expect(capturedBodies[0]).toMatchObject({
        type: 'image',
        model: 'Nano Banana Pro',
        ratio: '16:9',
        outputs: 1,
        maxCredits: 0,
        newProject: 'Atlas DEV PILOTO — Seu Filho Vai Voltar',
      })
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('pilotQcAcceptance unlocks Wave 2 ONLY when criticalDefectsCount === 0 while keeping visuallyApprovedByHuman === false', () => {
    const graph: VisualDependencyGraphState = {
      projectId: 'proj-1',
      runId: 'run-1',
      schemaVersion: '1.0.0',
      updatedAt: '2026-12-07T12:00:00.000Z',
      scenes: {},
      nodes: {
        'ref-p06-teatro-frontal': {
          refId: 'ref-p06-teatro-frontal',
          bracketTag: '[TEATRO_FRONTAL]',
          label: 'Teatro frontal',
          chainKind: 'architecture_chain',
          nodeKind: 'primary_architecture',
          entityKey: 'arch:teatro',
          upstreamRefIds: [],
          dependentRefIds: ['ref-p06-corredor-esquerdo'],
          dependentSceneIds: [],
          status: 'generated_pending_human_review',
          visuallyApprovedByHuman: false,
          lockedByHuman: false,
          currentVersion: 1,
          currentLocalPath: 'D:/fake/teatro.png',
          currentRelativePath: '04_Referencias/teatro.png',
          currentSha256: 'abc123',
          currentFileSize: 1024,
          currentMimeType: 'image/png',
          flowImageMetaId: null,
          externalJobId: 'job-1',
          sourceOrigins: [],
          versionHistory: [],
          staleUpstream: false,
          staleNotices: [],
          updatedAt: '2026-12-07T12:00:00.000Z',
        },
        'ref-p06-corredor-esquerdo': {
          refId: 'ref-p06-corredor-esquerdo',
          bracketTag: '[TEATRO_CORREDOR_ESQ]',
          label: 'Corredor esquerdo',
          chainKind: 'architecture_chain',
          nodeKind: 'complementary_architecture',
          entityKey: 'arch:corredor-esq',
          upstreamRefIds: ['ref-p06-teatro-frontal'],
          dependentRefIds: [],
          dependentSceneIds: [],
          status: 'planned',
          visuallyApprovedByHuman: false,
          lockedByHuman: false,
          currentVersion: 0,
          currentLocalPath: null,
          currentRelativePath: null,
          currentSha256: null,
          currentFileSize: null,
          currentMimeType: null,
          flowImageMetaId: null,
          externalJobId: null,
          sourceOrigins: [],
          versionHistory: [],
          staleUpstream: false,
          staleNotices: [],
          updatedAt: '2026-12-07T12:00:00.000Z',
        },
      },
    }

    const blocked = checkReferenceGenerationReadiness(graph, 'ref-p06-corredor-esquerdo', () => true, {
      requireApprovedUpstreams: true,
      allowPilotQcAcceptedUpstreams: true,
    })
    expect(blocked.ready).toBe(false)
    expect(blocked.errorCode).toBe('UPSTREAM_NOT_APPROVED')

    const accepted = recordPilotQcAcceptanceInGraph(graph, {
      refId: 'ref-p06-teatro-frontal',
      authorizationId: 'p06-codex-qc',
      qcReportPath: 'D:/fake/qc.json',
      diskSha256: 'abc123',
      criticalDefectsCount: 0,
      notes: 'QC Codex aprovado sem defeitos críticos',
    })
    expect(accepted.updatedNode.visuallyApprovedByHuman).toBe(false)
    expect(accepted.updatedNode.lockedByHuman).toBe(false)
    expect(accepted.updatedNode.status).toBe('generated_pending_human_review')

    const unlocked = checkReferenceGenerationReadiness(accepted.nextGraph, 'ref-p06-corredor-esquerdo', () => true, {
      requireApprovedUpstreams: true,
      allowPilotQcAcceptedUpstreams: true,
    })
    expect(unlocked.ready).toBe(true)
  })

  it('BUG-P06-QC-CODEX-01: singer and musician QC schemas include additionalProperties: false for Codex strict JSON Schema', () => {
    expect(SINGER_IDENTITY_QC_SCHEMA.additionalProperties).toBe(false)
    expect(SINGER_IDENTITY_QC_SCHEMA.properties.hair.additionalProperties).toBe(false)
    expect(MUSICIAN_IDENTITY_QC_SCHEMA.additionalProperties).toBe(false)
    expect(MUSICIAN_IDENTITY_QC_SCHEMA.properties.facialMatch.additionalProperties).toBe(false)
  })

  const runRealP06Flow = process.env.ATLAS_RUN_P06_FLOW_REFS === '1'
  it.skipIf(!runRealP06Flow)(
    'P06 REAL EXECUTION (env-gated): Wave 1 + Codex multimodal QC + Wave 2 controlled free Nano Banana Pro generation on pilot SQLite',
    async () => {
      const pilotRoot = 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06'
      const userDataDir = path.join(pilotRoot, 'user-data')
      const workspaceDir = path.join(pilotRoot, 'workspace')
      const evidencePath = path.join(pilotRoot, 'evidence', 'p06-flow-refs-execution.json')

      process.env.ATLAS_PILOT_ENVIRONMENT = 'dev_pilot'
      process.env.ATLAS_USER_DATA_DIR = userDataDir
      process.env.ATLAS_WORKSPACE_ROOT = workspaceDir
      process.env.ATLAS_DEV_DISABLE_FLOW_BRIDGE = '1'
      process.env.ATLAS_DEV_DISABLE_FLOWPILOT_AUTOSTART = '1'
      process.env.ATLAS_DISABLE_BOOT_QUEUE_RESTORE = '1'
      process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = '1'
      process.env.ATLAS_PILOT_ALLOW_FREE_FLOW_IMAGES = '1'
      delete process.env.OPENAI_API_KEY

      // 1. Live pre-flight check directly against FlowPilot (READ-ONLY)
      const { token } = resolveFlowPilotToken()
      expect(token).toBeTruthy()
      const authHeaders = { Authorization: `Bearer ${token}` }
      const healthLive = (await fetch('http://127.0.0.1:47820/health').then((r) => r.json())) as Record<string, unknown>
      const modelsLive = (await fetch('http://127.0.0.1:47820/models', { headers: authHeaders }).then((r) => r.json())) as Array<{
        name: string
        kind: string
        ratios?: string[]
        credits?: number | Record<string, number>
      }>
      const creditsLiveBefore = (await fetch('http://127.0.0.1:47820/credits', { headers: authHeaders }).then((r) =>
        r.json(),
      )) as Record<string, unknown>
      const configLive = (await fetch('http://127.0.0.1:47820/config', { headers: authHeaders }).then((r) =>
        r.json(),
      )) as Record<string, unknown>

      const nanoBananaPro = modelsLive.find((m) => m.kind === 'image' && m.name === 'Nano Banana Pro')
      expect(nanoBananaPro, 'Nano Banana Pro MUST be available live in Flow').toBeTruthy()
      expect(nanoBananaPro?.credits, 'Nano Banana Pro MUST be strictly 0 credits (free)').toBe(0)

      const actualDbMod = await vi.importActual<typeof import('../../db/database')>('../../db/database')
      const { aiStudioRepository } = await import('../../repositories/aiStudioRepository')
      const { projectRepository } = await import('../../repositories/projectRepository')
      const { FlowReferenceGenerationService } = await import('./FlowReferenceGenerationService')
      const { AntigravityReferenceVisualQcService } = await import('./ReferenceVisualQcService')
      const { AiStudioStructuredAiRouter } = await import('./AiStudioStructuredAiRouter')
      const { CodexService } = await import('../codex/CodexService')
      const { CodexRuntimeManager } = await import('../codex/CodexRuntimeManager')
      const { sharedFlowStageTimings } = await import('../flow/flowStageTimings')

      pilotUserDataRoot = userDataDir
      pilotFlushFn = () => actualDbMod.flushDatabasePersist()
      pilotActiveDb = await actualDbMod.initDatabase(workspaceDir)
      const runId = 'b94c31c7-4644-45c9-9343-06e90cc27883'
      const run = aiStudioRepository.getRun(runId)
      expect(run).toBeTruthy()
      const ownerUserId = run!.ownerUserId
      const projectId = run!.projectId
      const project = projectRepository.get(projectId)
      expect(project).toBeTruthy()
      const projectRootDir = project!.folderPath || path.join(workspaceDir, 'insumos-musica', 'Seu Filho Vai Voltar')

      const visualBible = aiStudioRepository.getLatestVisualBible(runId)
      const artistProfile = project!.channelId
        ? aiStudioRepository.getArtistProfileByChannel(project!.channelId, ownerUserId)
        : null
      expect(visualBible?.p06Dossier).toBeTruthy()
      expect(artistProfile).toBeTruthy()

      // Seed pixel-verified Daniel traits from P06 Visual Bible into singer-identity cache so Flow & QC use exact observed traits
      const officialSheetPath = artistProfile!.permanentCharacterSheetPath!
      const officialSheetSha = crypto.createHash('sha256').update(fs.readFileSync(officialSheetPath)).digest('hex')
      const permId = visualBible!.p06Dossier!.singerIdentity.permanentIdentity
      const traitsCacheDir = path.join(userDataDir, 'ai-studio-cache', 'singer-identity')
      fs.mkdirSync(traitsCacheDir, { recursive: true })
      const seededTraits = {
        sheetSha256: officialSheetSha,
        faceSummary: permId.facialStructure,
        hair: permId.hair,
        beard: permId.beard,
        eyes: permId.eyes,
        neckTattoo: {
          description: 'Cruz preta simples e estreita com haste inferior alongada',
          anatomicalSide: 'left' as const,
        },
        armTattoos: [
          'Antebraço interno DIREITO: nuvens, feixes, cruz em negativo distal e palavra cursiva "Faith" no trecho proximal (EXCLUSIVA no braço direito)',
          'Antebraço interno ESQUERDO: nuvens, feixes diagonais e cruz em negativo distal (sem "Faith")',
        ],
        extractedAt: visualBible!.p06Dossier!.provenance.executedAt,
        extractedBy: 'codex_p06_real_vision',
      }
      fs.writeFileSync(path.join(traitsCacheDir, `${officialSheetSha}.json`), JSON.stringify(seededTraits, null, 2))

      const codexService = new CodexService({
        workspaceRoot: projectRootDir,
        getWindow: () => null,
        runtimeManager: new CodexRuntimeManager({ getWindow: () => null }),
      })
      await codexService.healthCheck()
      const aiRouter = new AiStudioStructuredAiRouter({ codexService })
      const qcService = new AntigravityReferenceVisualQcService(undefined, { getTraits: async () => seededTraits }, aiRouter)

      const liveProvider = new FlowPilotHttpProvider(() => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: token,
        timeoutMs: 60_000,
      }))
      const flowRefService = new FlowReferenceGenerationService({
        provider: liveProvider,
        singerIdentityTraits: { getTraits: async () => seededTraits },
        pollIntervalMs: 3_000,
        maxPollTimeoutMs: 0,
        verifyDomSelectorsOnStart: false,
      })

      const approval = aiStudioRepository.ensureRunExecutionLedgerAnchor({
        ownerUserId,
        projectId,
        runId,
      })

      const existingEvidence = fs.existsSync(evidencePath)
        ? (JSON.parse(fs.readFileSync(evidencePath, 'utf8')) as Record<string, unknown>)
        : null
      const priorResults = Array.isArray(existingEvidence?.results)
        ? (existingEvidence!.results as Array<Record<string, unknown>>).filter((r) => r.generationStatus === 'ok' || r.generationStatus === 'reused_existing')
        : []
      const evidence: Record<string, unknown> = {
        startedAt: (existingEvidence?.startedAt as string | undefined) || new Date().toISOString(),
        runId,
        projectId,
        flowProjectTitlePlanned: `Atlas DEV PILOTO — ${project!.name}`,
        livePreflight: {
          health: {
            ok: healthLive.ok,
            version: healthLive.version,
            hookVersion: (healthLive.atlasCompat as Record<string, unknown> | undefined)?.hookVersion,
            maxConcurrency: (healthLive.atlasConcurrency as Record<string, unknown> | undefined)?.maxConcurrency,
          },
          nanoBananaProLive: nanoBananaPro,
          allLiveModels: modelsLive,
          creditsBefore: creditsLiveBefore,
          configLive,
        },
        results: priorResults,
      }
      const saveEvidence = () => {
        evidence.updatedAt = new Date().toISOString()
        fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2), 'utf8')
      }
      saveEvidence()

      const waveFilter = (process.env.ATLAS_P06_FLOW_REFS_FILTER || '').trim()
      const plannedSequence: Array<{ wave: 1 | 2; refId: string; requireApprovedUpstreams: boolean }> = [
        { wave: 1, refId: 'ref-p06-teatro-frontal', requireApprovedUpstreams: false },
        { wave: 1, refId: 'ref-p06-daniel-look', requireApprovedUpstreams: false },
        { wave: 1, refId: 'ref-p06-caio-look', requireApprovedUpstreams: false },
        { wave: 2, refId: 'ref-p06-corredor-esquerdo', requireApprovedUpstreams: true },
        { wave: 2, refId: 'ref-p06-corredor-direito', requireApprovedUpstreams: true },
        { wave: 2, refId: 'ref-p06-daniel-angles', requireApprovedUpstreams: true },
      ].filter((item) => (!waveFilter ? true : waveFilter.split(',').map((s) => s.trim()).includes(item.refId)))

      const resultsArr = evidence.results as Array<Record<string, unknown>>
      const qcPassedByRef = new Map<string, boolean>()

      for (const item of plannedSequence) {
        const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
        expect(graphRec).toBeTruthy()
        const node = graphRec!.graph.nodes[item.refId]
        expect(node, `Node ${item.refId} must exist in pilot graph`).toBeTruthy()

        // Gate estrito entre Onda 1 e Onda 2: se algum ancestral não permanente não passou no QC Codex, NÃO iniciar!
        if (item.requireApprovedUpstreams) {
          const readiness = checkReferenceGenerationReadiness(graphRec!.graph, item.refId, (p) => fs.existsSync(p), {
            requireApprovedUpstreams: true,
            allowPilotQcAcceptedUpstreams: true,
          })
          if (!readiness.ready) {
            resultsArr.push({
              wave: item.wave,
              refId: item.refId,
              skippedReason: readiness.message,
              errorCode: readiness.errorCode,
              missingUpstreamRefIds: readiness.missingUpstreamRefIds,
            })
            saveEvidence()
            continue
          }
        }

        // Skip re-generating if already generated on disk in this pilot (preserva resultados válidos!)
        let genEnvelope: Record<string, unknown> | null = null
        let genDurationMs = 0
        let localImagePath = node.currentLocalPath && fs.existsSync(node.currentLocalPath) ? node.currentLocalPath : null
        let imageSha256 = node.currentSha256 ?? null

        if (!localImagePath) {
          const genStartedAt = Date.now()
          let envelope: Awaited<ReturnType<typeof flowRefService.executeAuthorizedReferenceGeneration>> | null = null
          for (let preAttempt = 1; preAttempt <= 6; preAttempt += 1) {
            const reqId = `p06-real-${item.refId}-${Date.now()}-${preAttempt}`
            envelope = await flowRefService.executeAuthorizedReferenceGeneration({
              requestId: reqId,
              ownerUserId,
              projectId,
              runId,
              approval,
              referenceId: item.refId,
              prompt: node.plannedPrompt || node.label,
              variants: 1,
              aspectRatio: '16:9',
              imageModel: 'Nano Banana Pro',
              flowNewProjectTitle: `Atlas DEV PILOTO — ${project!.name}`,
              uploadRightsConsented: true,
              verifyDomSelectors: false,
              requireProviderQuotedCost: true,
              expectedFreeOnly: true,
              maxCreditsPerJob: 0,
              requireApprovedUpstreams: item.requireApprovedUpstreams,
              allowPilotQcAcceptedUpstreams: item.requireApprovedUpstreams,
            })
            // Apenas erros PRE-DISPATCH (sessão ocupada antes de POST /jobs, zero submissão) aguardam e tentam de novo.
            const isPreDispatchBusy =
              envelope.status === 'retryable_error' &&
              (envelope.error?.code === 'FLOW_SESSION_BUSY' || envelope.error?.code === 'FLOW_PREFLIGHT_TIMEOUT')
            if (!isPreDispatchBusy || preAttempt === 6) break
            await new Promise((r) => setTimeout(r, 15_000))
          }
          genDurationMs = Date.now() - genStartedAt
          genEnvelope = envelope as unknown as Record<string, unknown>

          if (!envelope || envelope.status !== 'ok') {
            resultsArr.push({
              wave: item.wave,
              refId: item.refId,
              generationStatus: envelope?.status ?? 'error',
              generationError: envelope?.error ?? null,
              genDurationMs,
              data: envelope?.data ?? null,
            })
            saveEvidence()
            if (envelope?.error?.code === 'FREE_MODALITY_BECAME_PAID' || envelope?.error?.code === 'PROVIDER_COST_NOT_IDENTIFIED') {
              break
            }
            continue
          }

          const confirmedCredits = envelope.cost?.confirmedCredits ?? 0
          expect(confirmedCredits, `${item.refId} must consume strictly 0 credits`).toBe(0)

          const freshGraphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)!
          const freshNode = freshGraphRec.graph.nodes[item.refId]!
          localImagePath = freshNode.currentLocalPath
          imageSha256 = freshNode.currentSha256
        }

        const graphBeforeQc = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)!
        const nodeBeforeQc = graphBeforeQc.graph.nodes[item.refId]!
        let qcReport = nodeBeforeQc.latestVisualQc ?? null
        let qcDurationMs = 0
        let updatedGraph = graphBeforeQc.graph
        let pilotQcAccepted = Boolean(nodeBeforeQc.pilotQcAcceptance?.accepted)

        if (!qcReport || qcReport.inspectedSha256 !== imageSha256) {
          const qcStartedAt = Date.now()
          const qcResult = await qcService.evaluateReferenceImage({
            projectRootDir,
            runId,
            node: nodeBeforeQc,
            graph: graphBeforeQc.graph,
            visualBible,
            artistProfile,
            generatedImagePath: localImagePath!,
            generatedSha256: imageSha256!,
            attemptNumber: nodeBeforeQc.currentVersion || 1,
          })
          qcDurationMs = Date.now() - qcStartedAt
          qcReport = qcResult.report

          // Persistir relatório QC no grafo SEM auto-aprovação humana (`applyAutonomousApproval: false`!)
          updatedGraph = recordVisualQcEvaluationInGraph(graphBeforeQc.graph, {
            refId: item.refId,
            report: qcReport,
            applyAutonomousApproval: false,
            correctedPrompt: null,
          }).nextGraph

          if (qcReport.decision === 'approved') {
            updatedGraph = recordPilotQcAcceptanceInGraph(updatedGraph, {
              refId: item.refId,
              authorizationId: 'p06-codex-multimodal-qc-v1',
              qcReportPath: evidencePath,
              diskSha256: imageSha256!,
              criticalDefectsCount: 0,
              notes: `Aprovado no QC multimodal Codex (${qcReport.overallScore}/100); pendente aprovação visual humana na UI.`,
            }).nextGraph
            pilotQcAccepted = true
            qcPassedByRef.set(item.refId, true)
          } else {
            qcPassedByRef.set(item.refId, false)
          }

          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId,
            projectId,
            runId,
            graph: updatedGraph,
            flowProjectId: graphBeforeQc.flowProjectId,
            flowProjectTitle: graphBeforeQc.flowProjectTitle,
          })
          actualDbMod.flushDatabasePersist()
        } else {
          qcPassedByRef.set(item.refId, qcReport.decision === 'approved')
        }

        const graphDiskPath = path.join(projectRootDir, '04_Referencias', 'DEPENDENCY_GRAPH_STATE.json')
        const existingDisk = fs.existsSync(graphDiskPath)
          ? (JSON.parse(fs.readFileSync(graphDiskPath, 'utf8')) as Record<string, unknown>)
          : {}
        fs.writeFileSync(
          graphDiskPath,
          JSON.stringify(
            {
              ...existingDisk,
              graph: updatedGraph,
              savedAt: new Date().toISOString(),
            },
            null,
            2,
          ),
          'utf8',
        )

        const stageTiming =
          sharedFlowStageTimings
            .getSnapshot(30)
            .recent.filter((t) => t.runId === runId && t.targetKind === 'reference' && t.targetId === item.refId)
            .slice(-1)[0] ?? null

        const receiptPath = nodeBeforeQc.externalJobId
          ? path.join(process.env.LOCALAPPDATA || '', 'FlowPilot', 'jobs', `${nodeBeforeQc.externalJobId}.json`)
          : ''
        const flowPilotReceipt = receiptPath && fs.existsSync(receiptPath)
          ? (JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as Record<string, unknown>)
          : null

        const existingIdx = resultsArr.findIndex((r) => r.refId === item.refId)
        const entry = {
          wave: item.wave,
          refId: item.refId,
          generationStatus: genEnvelope ? (genEnvelope.status as string) : 'reused_existing',
          genDurationMs,
          qcDurationMs,
          localImagePath,
          sha256: imageSha256,
          fileSize: localImagePath && fs.existsSync(localImagePath) ? fs.statSync(localImagePath).size : null,
          externalJobId: nodeBeforeQc.externalJobId,
          flowProjectId: graphBeforeQc.flowProjectId,
          flowProjectTitle: graphBeforeQc.flowProjectTitle,
          modelUsed: nodeBeforeQc.lastModelUsed,
          creditsUsed: (genEnvelope?.cost as Record<string, unknown> | undefined)?.confirmedCredits ?? 0,
          providerCreditAudit: (genEnvelope?.data as Record<string, unknown> | undefined)?.providerCreditAudit ?? null,
          uploadedIngredients: (genEnvelope?.data as Record<string, unknown> | undefined)?.uploadedIngredients ?? null,
          flowPilotReceipt: flowPilotReceipt
            ? {
                id: flowPilotReceipt.id,
                status: flowPilotReceipt.status,
                createdAt: flowPilotReceipt.createdAt,
                startedAt: flowPilotReceipt.startedAt,
                finishedAt: flowPilotReceipt.finishedAt,
                credits: flowPilotReceipt.credits,
                balance: flowPilotReceipt.balance,
                modelUsed: flowPilotReceipt.modelUsed,
                note: flowPilotReceipt.note,
              }
            : null,
          stageTiming,
          codexQcReport: qcReport,
          pilotQcAccepted,
          visuallyApprovedByHuman: updatedGraph.nodes[item.refId]!.visuallyApprovedByHuman,
          lockedByHuman: updatedGraph.nodes[item.refId]!.lockedByHuman,
          graphNodeStatus: updatedGraph.nodes[item.refId]!.status,
        }
        if (existingIdx >= 0) resultsArr[existingIdx] = entry
        else resultsArr.push(entry)
        saveEvidence()
      }

      const creditsLiveAfter = (await fetch('http://127.0.0.1:47820/credits', { headers: authHeaders }).then((r) =>
        r.json(),
      )) as Record<string, unknown>
      evidence.creditsAfter = creditsLiveAfter
      evidence.finishedAt = new Date().toISOString()
      saveEvidence()

      expect(resultsArr.length).toBeGreaterThan(0)
    },
    45 * 60_000,
  )
})
