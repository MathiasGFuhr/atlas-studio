import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../db/migrations'
import {
  buildBarulhoQueEleFezDependencyGraph,
  approveAndLockReferenceInGraph,
  checkReferenceGenerationReadiness,
  checkSceneGenerationReadiness,
  flagReferenceForRevisionInGraph,
  recordGeneratedReferenceInGraph,
} from '../../../shared/aiStudio/visualDependencyEngine'
import {
  buildPoc4bSceneV03PreparationPlan,
  buildPoc4cLipsyncV03PreparationPlan,
} from '../../../shared/aiStudio/poc4bAnd4cPreparation'
import {
  resolveLipsyncWorkflowProfile,
  resolveWorkflowFrameMath,
  verifyWorkflowCompilationPreservesFixedParameters,
} from '../../../shared/aiStudio/lipsyncWorkflowProfiles'
import { getBuiltInComfyWorkflowTemplate } from '../../../shared/comfyWorkflows'
import {
  DEFAULT_LIPSYNC_DOMAIN_CAVEAT,
  buildMandatoryVideoInspectionPlanTimestamps,
  buildMotionInspectionSegmentsPlan,
  computeRgbSequenceStabilityMetrics,
  evaluateCompleteVideoQualityReport,
  type AutomatedVideoTechnicalMetrics,
  type StructuredMultimodalVideoAssessment,
} from '../../../shared/aiStudio/videoQualityInspection'
import {
  estimateEnvelopeCorrelationAndDriftMs,
} from './videoQualityInspectionEngine'
import {
  evaluateFlowPilotCompatibility,
  FLOWPILOT_COMPAT_HEADER_NAME,
  FLOWPILOT_COMPAT_HEADER_VALUE,
  FLOWPILOT_COMPAT_HOOK_VERSION,
  getFlowPilotCompatRuntimeDiagnostics,
  resetFlowPilotCompatRuntimeDiagnosticsForTest,
  transformFlowPilotModuleSource,
} from './flowPilotSelectorCompatHooks'
import {
  prepareAuditedReferenceTransport,
  REFERENCE_TRANSPORT_ALGORITHM_VERSION,
} from './referenceTransportOptimizer'

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js') as typeof import('sql.js')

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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test.db'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import { resetFlowSessionProbesForTest } from '../flow/flowSessionArbitrator'
import { FlowPilotHttpProvider } from '../flow/video/FlowPilotHttpProvider'
import { AiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import { createIsolatedTestDb } from './aiStudioTestDb'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { FlowReferenceGenerationService, type FlowReferenceGenerationDeps } from './FlowReferenceGenerationService'
import {
  forwardRpcToCentralBroker,
  startAtlasCentralBroker,
} from './mcp/atlasCentralBroker'
import { ensureAiStudioProjectLayout } from './projectWorkspaceLayout'

const BASE_TABLES = `
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    project_type TEXT NOT NULL DEFAULT 'music',
    folder_path TEXT,
    channel_id TEXT,
    workspace TEXT NOT NULL DEFAULT 'music',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    avatar_path TEXT NOT NULL DEFAULT '', niche_id TEXT, youtube_url TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#35e58b', active INTEGER NOT NULL DEFAULT 1,
    folder_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS channel_videos (
    id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', thumbnail_path TEXT NOT NULL DEFAULT '',
    scheduled_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'colocando',
    script_id TEXT, title_score REAL, title_analysis TEXT, title_analyzed_at TEXT,
    project_folder_path TEXT, project_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS niches (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, default_language TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', skill_path TEXT NOT NULL,
    scripts_path TEXT NOT NULL DEFAULT '', memory_path TEXT NOT NULL,
    thumbnail TEXT, active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS scripts (
    id TEXT PRIMARY KEY, niche_id TEXT NOT NULL, title TEXT NOT NULL,
    topic TEXT NOT NULL, language TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL, folder_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS music_tracks (
    id TEXT PRIMARY KEY, project_id TEXT, channel_id TEXT, name TEXT NOT NULL,
    original_path TEXT NOT NULL, preview_path TEXT NOT NULL, duration REAL NOT NULL DEFAULT 0,
    cut_mode TEXT NOT NULL DEFAULT 'automatico', cuts_json TEXT NOT NULL DEFAULT '[]',
    captions_json TEXT NOT NULL DEFAULT '[]', captions_language TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS quick_prompts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'custom',
    text TEXT NOT NULL, tab_id TEXT, project_id TEXT, is_public INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

function makeTinyPng(width = 1920, height = 1080): Buffer {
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
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, iend])
}

function buildMockFlowProvider(opts: {
  creditsPerImage: number | undefined
  submits: Array<{ references: Array<{ name: string; localPath: string }>; prompt: string }>
  pngWidth?: number
  pngHeight?: number
}): FlowReferenceGenerationDeps['provider'] {
  let counter = 0
  const png = makeTinyPng(opts.pngWidth ?? 1920, opts.pngHeight ?? 1080)
  const provider = {
    id: 'flowpilot_http',
    kind: 'flowpilot_http',
    label: 'FlowPilot',
    isMock: false,
    getStatus: async () => ({
      providerId: 'flowpilot_http',
      kind: 'flowpilot_http',
      label: 'FP',
      isMock: false,
      connected: true,
      authenticated: true,
      message: 'OK',
    }),
    capabilities: async () => ({
      providerId: 'flowpilot_http',
      providerKind: 'flowpilot_http',
      providerLabel: 'FP',
      isMock: false,
      connected: true,
      authenticated: true,
      supportsPriority: false,
      priorities: [],
      directVideo: {
        supported: false,
        supportsReferenceImages: false,
        models: [],
        durations: [],
        aspectRatios: [],
        resolutions: [],
      },
      image: {
        supported: true,
        supportsReferenceImages: true,
        models: [
          {
            id: 'Nano Banana Pro',
            label: 'Nano Banana Pro',
            supportsImage: true,
            supportsVideo: false,
            supportsDirectVideo: false,
            supportsImageToVideo: false,
            supportsReferenceImages: true,
            durations: [],
            aspectRatios: ['16:9'],
            resolutions: [],
            maxImageVariants: 4,
            credits: opts.creditsPerImage,
          },
        ],
        aspectRatios: ['16:9'],
        maxVariants: 4,
      },
      imageToVideo: { supported: false, models: [], durations: [], aspectRatios: [], resolutions: [] },
      discoveredAt: new Date().toISOString(),
    }),
    submitImage: async (req: {
      prompt: string
      references: Array<{ name: string; localPath: string }>
    }) => {
      counter += 1
      opts.submits.push({
        prompt: req.prompt,
        references: req.references.map((r) => ({ name: r.name, localPath: r.localPath })),
      })
      return { externalJobId: `ext-mock-${counter}`, acceptedAt: new Date().toISOString() }
    },
    submitVideo: async () => {
      throw new Error('Not used')
    },
    getJob: async (externalJobId: string) => ({
      externalJobId,
      status: 'completed',
      creditsUsed: 0,
      assets: [
        {
          id: `asset-${externalJobId}`,
          kind: 'image',
          mimeType: 'image/png',
          downloadUrlOrToken: `/jobs/${externalJobId}/files/0`,
        },
      ],
    }),
    cancelJob: async () => undefined,
    downloadAsset: async (_ref: unknown, destPath: string) => {
      fs.mkdirSync(path.dirname(destPath), { recursive: true })
      fs.writeFileSync(destPath, png)
      return { filePath: destPath, mimeType: 'image/png', fileSize: png.length }
    },
  }
  return provider as unknown as FlowReferenceGenerationDeps['provider']
}

describe('Pós-PoC-4A: Linhagem de Figurino, Estabilidade FlowPilot v5, Transporte Auditado, PoC-4B/4C, QC de Vídeo e Broker Não-Bloqueante', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-poc4b-prep-'))
    activeDb = await createIsolatedTestDb()
    resetFlowSessionProbesForTest()
    resetFlowPilotCompatRuntimeDiagnosticsForTest()
  })

  afterEach(() => {
    resetFlowSessionProbesForTest()
    resetFlowPilotCompatRuntimeDiagnosticsForTest()
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('Seção 1 & 4: preserva v1 ao sinalizar revisão de figurino em ref-01-cantor e marca Character Sheet e V03 como staleUpstream; prepara PoC-4B apenas com referências pertinentes', () => {
    const singerPermPath = path.join(tempRoot, 'daniel_perm.jpg')
    const bandPermPath = path.join(tempRoot, 'band_perm.jpg')
    const ref01Path = path.join(tempRoot, 'ref-01-cantor_v1.png')
    const ref02Path = path.join(tempRoot, 'ref-02-cantor-character-sheet_v1.png')
    const ref09Path = path.join(tempRoot, 'ref-09-cenario-alpendre-a_v1.png')

    for (const p of [singerPermPath, bandPermPath, ref01Path, ref02Path, ref09Path]) {
      fs.writeFileSync(p, makeTinyPng(5376, 3024))
    }
    const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')

    let graph = buildBarulhoQueEleFezDependencyGraph({
      projectId: 'proj-v03',
      runId: 'run-v03',
      permanentSingerAsset: {
        localPath: singerPermPath,
        sha256: sha(singerPermPath),
        fileSize: fs.statSync(singerPermPath).size,
      },
      permanentBandAsset: {
        localPath: bandPermPath,
        sha256: sha(bandPermPath),
        fileSize: fs.statSync(bandPermPath).size,
      },
      storyboardScenes: [
        { sceneId: 'V03', plannedReferences: ['[cantor]', '[cenario_alpendre_a]'] },
      ],
    })

    graph = recordGeneratedReferenceInGraph(graph, {
      refId: 'ref-09-cenario-alpendre-a',
      localPath: ref09Path,
      relativePath: '04_Referencias/generated/ref-09-cenario-alpendre-a_v1.png',
      sha256: sha(ref09Path),
      fileSize: fs.statSync(ref09Path).size,
      mimeType: 'image/png',
      externalJobId: 'job-09',
      promptUsed: 'Porch architecture',
      creditsUsed: 0,
      sourceOrigins: [],
    }).nextGraph

    graph = recordGeneratedReferenceInGraph(graph, {
      refId: 'ref-01-cantor',
      localPath: ref01Path,
      relativePath: '04_Referencias/generated/ref-01-cantor_v1.png',
      sha256: sha(ref01Path),
      fileSize: fs.statSync(ref01Path).size,
      mimeType: 'image/png',
      externalJobId: 'job-01',
      promptUsed: 'Singer portrait v1',
      creditsUsed: 0,
      sourceOrigins: [],
    }).nextGraph

    graph = recordGeneratedReferenceInGraph(graph, {
      refId: 'ref-02-cantor-character-sheet',
      localPath: ref02Path,
      relativePath: '04_Referencias/generated/ref-02-cantor-character-sheet_v1.png',
      sha256: sha(ref02Path),
      fileSize: fs.statSync(ref02Path).size,
      mimeType: 'image/png',
      externalJobId: 'job-02',
      promptUsed: 'Character sheet v1',
      creditsUsed: 0,
      sourceOrigins: [],
    }).nextGraph

    // Enquanto pendente de aprovação visual humana, V03 bloqueia com REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL
    // e exclui as outras 15 referências irrelevantes à cena!
    const poc4bPending = buildPoc4bSceneV03PreparationPlan({ graph })
    expect(poc4bPending.executionAuthorized).toBe(false)
    expect(poc4bPending.readinessStatus.readyForImmediateDispatch).toBe(false)
    expect(poc4bPending.readinessStatus.blockerCode).toBe(
      'REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL',
    )
    expect(poc4bPending.boundReferences.map((r) => r.refId)).toEqual([
      'ref-01-cantor',
      'ref-02-cantor-character-sheet',
      'ref-09-cenario-alpendre-a',
    ])
    expect(poc4bPending.excludedIrrelevantRefIds).toContain('ref-03-banda')
    expect(poc4bPending.excludedIrrelevantRefIds).toContain('ref-13-osvaldo')
    expect(poc4bPending.finalFlowPromptWithBoundTokens).toContain('[cantor]')
    expect(poc4bPending.finalFlowPromptWithBoundTokens).toContain('[cantor_character_sheet]')
    expect(poc4bPending.finalFlowPromptWithBoundTokens).toContain('[cenario_alpendre_a]')
    expect(poc4bPending.finalFlowPromptWithBoundTokens).toContain(
      'full-length unrolled long sleeves buttoned neatly at the wrist cuffs',
    )

    // Se o usuário solicitar ajuste do figurino em ref-01-cantor (mangas compridas cobrindo antebraços),
    // v1 permanece 100% preservada e ref-02-cantor-character-sheet + V03 são sinalizados!
    const revision = flagReferenceForRevisionInGraph(graph, {
      refId: 'ref-01-cantor',
      reason: 'Ajustar mangas compridas até o punho cobrindo tatuagens dos antebraços.',
    })
    expect(revision.updatedNode.status).toBe('revision_required')
    expect(revision.updatedNode.currentVersion).toBe(1)
    expect(revision.updatedNode.versionHistory).toHaveLength(1)
    expect(revision.updatedNode.versionHistory[0]!.localPath).toBe(ref01Path)
    expect(fs.existsSync(ref01Path)).toBe(true)
    expect(revision.flaggedDownstreamRefIds).toContain('ref-02-cantor-character-sheet')
    expect(revision.nextGraph.nodes['ref-02-cantor-character-sheet']!.staleUpstream).toBe(true)
    expect(revision.flaggedDependentSceneIds).toContain('V03')

    const readinessAfterFlag = checkSceneGenerationReadiness(revision.nextGraph, {
      sceneId: 'V03',
      pertinentRefIds: ['ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-09-cenario-alpendre-a'],
    })
    expect(readinessAfterFlag.ready).toBe(false)
    expect(readinessAfterFlag.errorCode).toBe('UPSTREAM_REFERENCE_STALE_OR_REVISION_REQUIRED')
  })

  it('Seção 2: aplica todos os hooks selector-v5 (selectors, references, overlays, cleanup, http), baixa mídia recuperada assincronamente e aborta com diagnóstico claro e 0 créditos em incompatibilidades', async () => {
    const patchedSelectors = transformFlowPilotModuleSource(
      'file:///FlowPilot/dist/flow/selectors.js',
      `    agentToggle: {
        describe: 'Composer button named exactly "Agent"',
        locate: (page) => page.locator("flow-prompt-box").getByRole("button", { name: "Agent", exact: true }),
    },
    ingredientChips: { locate: (page) => page.locator("flow-prompt-box").getByRole("button", { name: /ingredient/i }) }`,
    )
    expect(patchedSelectors).toContain('(?!add\\s+ingredients?\\b)')
    // selector-v6: interruptor "Flow Agent" reconhecido por estrutura OU nome semântico
    expect(patchedSelectors).toContain('flow-agent-mode-switch')
    expect(patchedSelectors).not.toContain('{ name: "Agent", exact: true }')

    const patchedSettingsApply = transformFlowPilotModuleSource(
      'file:///FlowPilot/dist/flow/settings-apply.js',
      `export async function ensureClassicComposer(page) {
    const toggle = selectors.agentToggle.locate(page).first();
    const pressed = () => toggle.getAttribute("aria-pressed", { timeout: 1000 }).catch(() => null);
    if ((await pressed()) !== "true")
        return;
    await clickRobust(toggle);
}`,
    )
    expect(patchedSettingsApply).toContain('flow-creative-agent-prompt-box')
    expect(patchedSettingsApply).toContain('agent_mode_on')

    const sampleRefs = `
    await chooser.setFiles(file);
    if (!target) {
        const beforeTileCount = await panel.getByRole("option").count().catch(() => 0);
    }
            if (!(await panel.isVisible().catch(() => false)) || (await countAttached(page)) > beforeAttached) {
                return;
            }
    if (await panel.isVisible().catch(() => false)) {
        const confirm = framePanelConfirm(page).first();
        const shown = await confirm
            .waitFor({ state: "visible", timeout: 2000 })
            .then(() => true)
            .catch(() => false);
        if (shown)
            await clickRobust(confirm);
    }
    await panel.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {
        throw new FlowPilotError("references_not_attached", "flow.refs.framePanelNotOpen");
    });`
    const patchedRefs = transformFlowPilotModuleSource(
      'file:///FlowPilot/dist/flow/references.js',
      sampleRefs,
    )
    expect(patchedRefs).toContain('{ timeout: 60_000 }')
    expect(patchedRefs).toContain('await closeFramePanel(page);')

    const sampleOverlays = `export async function dismissOverlays(page) {
    for (let i = 0; i < 3; i += 1) {
        const backdrop = selectors.cdkBackdrop.locate(page).last();
        if (!(await backdrop.isVisible().catch(() => false)))
            return;
        await backdrop.click({ force: true, position: { x: 1, y: 1 } }).catch(() => undefined);
        await page.waitForTimeout(300);
    }
}`
    const patchedOverlays = transformFlowPilotModuleSource(
      'file:///FlowPilot/dist/flow/overlays.js',
      sampleOverlays,
    )
    expect(patchedOverlays).toContain('div.add-menu-popover-container')
    expect(patchedOverlays).toContain('selectors.mediaDialog.locate(page)')

    const sampleCleanup = `export async function clearComposer(page) {
    await removeAttachedReferences(page);
    await clearPrompt(page);
}`
    const patchedCleanup = transformFlowPilotModuleSource(
      'file:///FlowPilot/dist/flow/cleanup.js',
      sampleCleanup,
    )
    expect(patchedCleanup).toContain('residualText.length > 0')
    expect(patchedCleanup).toContain('Backspace')

    const sampleHttp = `function send(res, status, body) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
}
export function createHandler(deps) {
        if (is("GET", 1, "health"))
            return send(res, 200, { ok: true, version: deps.version });
}`
    const patchedHttp = transformFlowPilotModuleSource(
      'file:///FlowPilot/dist/server/http.js',
      sampleHttp,
    )
    expect(patchedHttp).toContain(`"${FLOWPILOT_COMPAT_HEADER_NAME}": "${FLOWPILOT_COMPAT_HEADER_VALUE}"`)
    expect(patchedHttp).toContain('atlasCompat: globalThis.__atlasFlowPilotCompatDiag?.() ?? null')

    const diag = getFlowPilotCompatRuntimeDiagnostics()
    expect(diag.hookVersion).toBe(FLOWPILOT_COMPAT_HOOK_VERSION)
    expect(diag.healthy).toBe(true)
    expect(diag.unmatchedRules).toEqual([])

    // Testar evaluateFlowPilotCompatibility fail-fast
    expect(
      evaluateFlowPilotCompatibility({
        flowPilotVersion: '0.2.0',
        compatHeaderValue: FLOWPILOT_COMPAT_HEADER_VALUE,
      }),
    ).toMatchObject({
      compatible: false,
      errorCode: 'FLOWPILOT_VERSION_UNSUPPORTED',
    })

    expect(
      evaluateFlowPilotCompatibility({
        flowPilotVersion: '0.1.5',
        compatHeaderValue: 'selector-v4',
      }),
    ).toMatchObject({
      compatible: false,
      errorCode: 'FLOWPILOT_COMPAT_HOOK_INACTIVE',
    })

    expect(
      evaluateFlowPilotCompatibility({
        flowPilotVersion: '0.1.5',
        compatHeaderValue: FLOWPILOT_COMPAT_HEADER_VALUE,
      }),
    ).toMatchObject({
      compatible: false,
      errorCode: 'FLOWPILOT_COMPAT_HOOK_INACTIVE',
    })

    expect(
      evaluateFlowPilotCompatibility({
        flowPilotVersion: '0.1.5',
        compatHeaderValue: FLOWPILOT_COMPAT_HEADER_VALUE,
        compatDiagnostics: { healthy: true, unmatchedRules: [], appliedRules: ['selectors.ingredientChipsNoPlusCollision'] },
        selftestReport: {
          passed: false,
          checks: [{ name: 'promptBox', passed: false, detail: 'selector missing after Google Flow UI update' }],
        },
      }),
    ).toMatchObject({
      compatible: false,
      errorCode: 'GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE',
    })

    // Testar interrupção limpa no FlowReferenceGenerationService com ZERO cliques e ZERO créditos gastos
    const ch = channelRepository.create({ name: 'Canal Compat', description: '' })
    const projRoot = path.join(tempRoot, 'proj-compat')
    ensureAiStudioProjectLayout(projRoot)
    const proj = projectRepository.create({
      name: 'Compat Test',
      projectType: 'music',
      channelId: ch.id,
      projectFolderPath: projRoot,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user-1',
      projectId: proj.id,
      autonomyMode: 'step_by_step',
    })
    const singerPath = path.join(tempRoot, 'singer.jpg')
    fs.writeFileSync(singerPath, makeTinyPng(1280, 720))
    const singerSha = crypto.createHash('sha256').update(fs.readFileSync(singerPath)).digest('hex')
    const graph = buildBarulhoQueEleFezDependencyGraph({
      projectId: proj.id,
      runId: run.id,
      permanentSingerAsset: {
        localPath: singerPath,
        sha256: singerSha,
        fileSize: fs.statSync(singerPath).size,
      },
      permanentBandAsset: {
        localPath: singerPath,
        sha256: singerSha,
        fileSize: fs.statSync(singerPath).size,
      },
      storyboardScenes: [
        { sceneId: 'V03', plannedReferences: ['[cantor]', '[cenario_alpendre_a]'] },
      ],
    })
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: 'user-1',
      projectId: proj.id,
      runId: run.id,
      graph,
    })
    const approval = aiStudioRepository.createApproval({
      ownerUserId: 'user-1',
      runId: run.id,
      projectId: proj.id,
      scope: 'paid_references',
      allowPaidGeneration: true,
      maxFlowCredits: 20,
      maxRunpodUsd: 0,
      maxReferences: 3,
      maxGeneratedImages: 6,
      allowedReferenceIds: ['ref-09-cenario-alpendre-a'],
      allowedTools: ['flow_generate_image'],
      approvedBy: 'user',
    })

    // O registro versionado precisa ter a revisão v6 ativada COM evidência de validação (aqui, simulada em teste)
    getDefaultFlowCompatStore().activateRevision('selector-v6', {
      revision: 'selector-v6',
      validatedAt: new Date().toISOString(),
      selftestPassed: true,
      allRequiredCapabilitiesAvailable: true,
      requiredMissing: [],
      noGenerationSubmitted: true,
      creditsSpent: 0,
      appliedRules: ['selectors.agentToggleFlowAgentLabel'],
      unmatchedRules: [],
    })

    let submitClicked = false
    let healthCalls = 0
    const svc = new FlowReferenceGenerationService({
      verifyDomSelectorsOnStart: true,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: {
        id: 'flowpilot_http',
        kind: 'flowpilot_http',
        label: 'FlowPilot',
        isMock: false,
        getHealth: async () => {
          healthCalls += 1
          return {
            ok: true,
            version: '0.1.5',
            compatHeader: FLOWPILOT_COMPAT_HEADER_VALUE,
            atlasCompat: { healthy: true, unmatchedRules: [], appliedRules: ['selectors.agentToggleFlowAgentLabel'] },
          }
        },
        runSelftest: async () => ({
          passed: false,
          checks: [{ name: 'addIngredientsButton', passed: false, detail: 'DOM button changed' }],
        }),
        getStatus: async () => ({ providerId: 'flowpilot_http', kind: 'flowpilot_http', label: 'FP', isMock: false, connected: true, authenticated: true, message: 'OK' }),
        capabilities: async () => ({ providerId: 'flowpilot_http', providerKind: 'flowpilot_http', providerLabel: 'FP', isMock: false, connected: true, authenticated: true, supportsPriority: false, priorities: [], directVideo: { supported: false, supportsReferenceImages: false, models: [], durations: [], aspectRatios: [], resolutions: [] }, image: { supported: true, supportsReferenceImages: true, models: [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, supportsVideo: false, supportsDirectVideo: false, supportsImageToVideo: false, supportsReferenceImages: true, durations: [], aspectRatios: ['16:9'], resolutions: [], maxImageVariants: 4, credits: 0 }], aspectRatios: ['16:9'], maxVariants: 4 }, imageToVideo: { supported: false, models: [], durations: [], aspectRatios: [], resolutions: [] }, discoveredAt: new Date().toISOString() }),
        submitImage: async () => {
          submitClicked = true
          throw new Error('Should never submit on DOM incompatibility')
        },
        submitVideo: async () => { throw new Error('Not used') },
        getJob: async () => { throw new Error('Not used') },
        cancelJob: async () => undefined,
        downloadAsset: async () => { throw new Error('Not used') },
      },
    })

    const aborted = await svc.executeAuthorizedReferenceGeneration({
      requestId: 'req-dom-incompat',
      ownerUserId: 'user-1',
      projectId: proj.id,
      runId: run.id,
      approval,
      referenceId: 'ref-09-cenario-alpendre-a',
      prompt: 'Photorealistic 16:9 porch architecture test prompt.',
    })
    expect(aborted.status).toBe('fatal_error')
    expect(aborted.error?.code).toBe('GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE')
    expect(submitClicked).toBe(false)
    expect(aiStudioRepository.getApprovalLedgerSummary(approval.id).committedOrReservedCredits).toBe(0)
    expect(healthCalls).toBe(1)

    // 2ª falha consecutiva => bloqueio PERSISTENTE; 3ª tentativa nem toca no FlowPilot
    const second = await svc.executeAuthorizedReferenceGeneration({
      requestId: 'req-dom-incompat-2',
      ownerUserId: 'user-1',
      projectId: proj.id,
      runId: run.id,
      approval,
      referenceId: 'ref-09-cenario-alpendre-a',
      prompt: 'Photorealistic 16:9 porch architecture test prompt.',
    })
    expect(second.error?.code).toBe('GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE')
    expect(getDefaultFlowCompatStore().isBlocked()).not.toBeNull()
    expect((second.data as { antigravityBriefPath: string | null }).antigravityBriefPath).toBeTruthy()
    const third = await svc.executeAuthorizedReferenceGeneration({
      requestId: 'req-dom-incompat-3',
      ownerUserId: 'user-1',
      projectId: proj.id,
      runId: run.id,
      approval,
      referenceId: 'ref-09-cenario-alpendre-a',
      prompt: 'Photorealistic 16:9 porch architecture test prompt.',
    })
    expect(third.status).toBe('fatal_error')
    expect(third.error?.code).toBe('FLOW_COMPAT_BLOCKED_PERSISTENT')
    expect(healthCalls).toBe(2)
    expect(submitClicked).toBe(false)

    // Testar download assíncrono de mídia existente no FlowPilot v0.1.5 (`POST /media/download` -> HTTP 201 `{ id }`)
    const pngBytes = makeTinyPng(1920, 1080)
    const tokenFile = path.join(tempRoot, 'fp_token')
    fs.writeFileSync(tokenFile, 'tok-secret-123', 'utf8')
    const httpProv = new FlowPilotHttpProvider(
      () => ({ httpUrl: 'http://127.0.0.1:47820' }),
      {
        tokenFilePath: tokenFile,
        fetchImpl: (async (url: string | URL) => {
          const u = String(url)
          if (u.endsWith('/media/download')) {
            return new Response(JSON.stringify({ id: 'dl-job-99', status: 'queued' }), {
              status: 201,
              headers: { 'content-type': 'application/json' },
            })
          }
          if (u.endsWith('/jobs/dl-job-99')) {
            return new Response(
              JSON.stringify({
                id: 'dl-job-99',
                status: 'done',
                results: [{ path: path.join(tempRoot, 'remote.png'), type: 'image', mediaId: 'm-99' }],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            )
          }
          if (u.endsWith('/config')) {
            return new Response(JSON.stringify({ acceptUploadRights: false }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          }
          if (u.endsWith('/jobs/dl-job-99/files/0')) {
            return new Response(pngBytes, {
              status: 200,
              headers: { 'content-type': 'image/png' },
            })
          }
          throw new Error(`Unexpected URL: ${u}`)
        }) as typeof fetch,
      },
    )
    const destRecovered = path.join(tempRoot, 'recovered_cloud.png')
    const dlRes = await httpProv.downloadExistingMedia('m-99', 'flow-proj-1', destRecovered)
    expect(dlRes.filePath).toBe(destRecovered)
    expect(fs.readFileSync(destRecovered)).toEqual(pngBytes)
  })

  it(
    'Seção 3: preserva PNG soberano intacto em disco e registra auditoria completa do derivado JPEG com resolução configurável',
    async () => {
      const projectRoot = path.join(tempRoot, 'proj-transport')
      ensureAiStudioProjectLayout(projectRoot)

      const { runFfmpegResult } = await import('../audio/ffmpeg')
      const sovereignPngPath = path.join(projectRoot, '04_Referencias', 'sovereign_4k.png')
      fs.mkdirSync(path.dirname(sovereignPngPath), { recursive: true })
      await runFfmpegResult([
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=2048x1152:rate=1:duration=1',
        '-frames:v',
        '1',
        sovereignPngPath,
      ])

      const sovereignBeforeBuf = fs.readFileSync(sovereignPngPath)
      const sovereignBeforeSha = crypto
        .createHash('sha256')
        .update(sovereignBeforeBuf)
        .digest('hex')

      const audit = await prepareAuditedReferenceTransport({
        sourceRefId: 'ref-02-cantor-character-sheet',
        sourceNodeKind: 'singer_character_sheet',
        canonicalPath: sovereignPngPath,
        expectedCanonicalSha256: sovereignBeforeSha,
        projectRootDir: projectRoot,
        transportConfig: {
          visualComplexity: 'custom',
          maxLongEdgePx: 1280,
          optimizeThresholdBytes: 1024,
          ffmpegQscale: 2,
        },
      })

      const sovereignAfterSha = crypto
        .createHash('sha256')
        .update(fs.readFileSync(sovereignPngPath))
        .digest('hex')
      expect(sovereignAfterSha).toBe(sovereignBeforeSha)
      expect(audit.sovereignOriginalPreserved).toBe(true)
      expect(audit.algorithmVersion).toBe(REFERENCE_TRANSPORT_ALGORITHM_VERSION)
      expect(audit.originalSha256).toBe(sovereignBeforeSha)
      expect(audit.originalDimensions).toMatchObject({
        width: 2048,
        height: 1152,
        format: 'png',
      })
      expect(audit.derivativeGenerated).toBe(true)
      expect(audit.derivativeSha256).toHaveLength(64)
      expect(audit.derivativeSha256).not.toBe(sovereignBeforeSha)
      expect(audit.derivativeDimensions).toMatchObject({
        width: 1280,
        height: 720,
        format: 'jpeg',
      })
      expect(audit.compressionQuality).toEqual({
        mode: 'ffmpeg_mjpeg_lanczos',
        visualComplexity: 'custom',
        targetMaxLongEdgePx: 1280,
        ffmpegQscale: 2,
        estimatedJpegQualityPercent: 92,
      })
      expect(audit.dispatchedToProvider.usedDerivative).toBe(true)
      expect(audit.dispatchedToProvider.filePath).toBe(audit.derivativeFilePath)
      expect(audit.dispatchedToProvider.sha256).toBe(audit.derivativeSha256)
    },
    25_000,
  )

  it('Seção 5: prepara PoC-4C para V03 sem alterar o workflow LTX-2.3 original e valida compatibilidade real de duração e frames (9,960s -> 10s -> 241 frames = 8×30+1)', () => {
    const poc4c = buildPoc4cLipsyncV03PreparationPlan({
      audioSha256: 'bbe93fc9975343d27ea3cd89835ce696a9c0f22cfb057a5f326debbd93ee645e',
    })

    expect(poc4c.executionAuthorized).toBe(false)
    expect(poc4c.runpodStartAuthorized).toBe(false)
    expect(poc4c.comfyRemoteDispatchAuthorized).toBe(false)
    expect(poc4c.audioSpec.pcmDurationSec).toBe(9.96)
    expect(poc4c.audioSpec.editorialDurationSec).toBe(7.66)
    expect(poc4c.audioSpec.syncOffsetSec).toBe(1.15)

    const compat = poc4c.workflowCompatibility
    expect(compat.totalNodesCount).toBe(55)
    expect(compat.originalParametersPreservedUnchanged).toBe(true)
    expect(compat.immutableHyperparameters).toMatchObject({
      checkpoint: 'ltx-2.3-22b-dev-fp8.safetensors',
      textEncoder: 'gemma_3_12B_it_fp4_mixed.safetensors',
      spatialUpscaler: 'ltx-2.3-spatial-upscaler-x2-1.1.safetensors',
      outputResolution: '1280x720',
      stage1LatentResolution: '640x360',
      fps: 24,
      sampler: 'euler',
      cfg: 1,
    })

    expect(compat.durationAndFrameMath).toMatchObject({
      inputAudioGenDurationSec: 9.96,
      injectedDurationSec: 10,
      computedLatentFrames: 241,
      satisfies8nPlus1Rule: true,
      eightNDecomposition: '8 × 30 + 1 = 241 frames',
      fitsWithinVaeTemporalLimit: true,
      postDownloadTrimToAudioSec: 9.96,
      requiredSpanWithSyncOffsetSec: 8.81,
      editorialWindowFullyCovered: true,
    })
    expect(poc4c.structuralAuditDisclaimer).toContain('NÃO constitui comprovação de desempenho')
  })

  it('Seção 6: bloqueia avaliação de vídeo por único frame (SINGLE_FRAME_EVALUATION_FORBIDDEN), detecta flickering/drift determinístico e separa métricas automatizadas de avaliação subjetiva da IA', () => {
    const planTimestamps = buildMandatoryVideoInspectionPlanTimestamps({
      videoDurationSec: 9.96,
      syncOffsetSec: 1.15,
      editDurationSec: 7.66,
      masterEditStartSec: 13.96,
      vocalPeakOffsetsInClipSec: [2.4, 5.9],
    })
    expect(planTimestamps.length).toBeGreaterThanOrEqual(6)
    expect(planTimestamps.map((p) => p.role)).toEqual(
      expect.arrayContaining(['edit_start', 'edit_middle_50pct', 'edit_end', 'vocal_peak']),
    )

    // Simular flickering luminoso alternado em buffer RGB
    const frameBytes = 16 * 9 * 3
    const flickerBuf = Buffer.alloc(frameBytes * 8)
    for (let f = 0; f < 8; f += 1) {
      flickerBuf.fill(f % 2 === 0 ? 30 : 210, f * frameBytes, (f + 1) * frameBytes)
    }
    const flickerStats = computeRgbSequenceStabilityMetrics({
      timesSec: [0, 1, 2, 3, 4, 5, 6, 7],
      rgbBuffer: flickerBuf,
      frameSizeBytes: frameBytes,
    })
    expect(flickerStats.automatedFlickerDetected).toBe(true)

    // Testar correlação e deslocamento temporal do envelope RMS frente ao master
    const refRms = Array.from({ length: 40 }, (_, i) =>
      i >= 8 && i <= 30 ? Number((0.4 + 0.3 * Math.sin(i * 0.6)).toFixed(4)) : 0.02,
    )
    // Vídeo deslocado em +1 janela (40ms): o evento que estava em j=8 aparece em i=7 -> lag +1 (+40ms)
    const videoRms = refRms.slice(1).concat([0.02])
    const driftRes = estimateEnvelopeCorrelationAndDriftMs(videoRms, refRms, 0.04, 6)
    expect(driftRes.correlation).not.toBeNull()
    expect(driftRes.correlation!).toBeGreaterThan(0.95)
    expect(driftRes.driftMs).toBe(40)

    // Provar que inspeção com apenas 1 frame é rejeitada com SINGLE_FRAME_EVALUATION_FORBIDDEN
    const singleFrameMetrics: AutomatedVideoTechnicalMetrics = {
      measurementKind: 'deterministic_automated',
      fileExists: true,
      sha256: 'a'.repeat(64),
      fileSizeBytes: 1_000_000,
      width: 1280,
      height: 720,
      aspectRatioLabel: '16:9',
      realDurationSec: 9.96,
      nominalFps: 24,
      estimatedTotalFrames: 239,
      fpsDriftFromTarget: 0,
      hasAudioStream: true,
      audioDurationSec: 9.96,
      audioVideoDurationDeltaSec: 0,
      masterAlignment: {
        audioAlignmentOnly: true,
        expectedGenStartSec: 12.81,
        expectedGenEndSec: 22.77,
        expectedGenDurationSec: 9.96,
        expectedEditStartSec: 13.96,
        expectedEditEndSec: 21.62,
        expectedEditDurationSec: 7.66,
        expectedSyncOffsetSec: 1.15,
        coversEditorialWindowWithSyncOffset: true,
        durationShortfallSec: 0,
        masterEnvelopeCorrelation: 0.98,
        estimatedMasterTemporalDriftMs: 0,
      },
      temporalSignalStability: {
        sampledFramesCount: 1,
        sampledTimestampsSec: [0],
        frameMeanLumaSeries: [120],
        maxFrameToFrameLumaJump: 0,
        alternatingFlickerIndex: 0,
        frozenFrameRatio: 0,
        automatedFlickerDetected: false,
        automatedFreezeDetected: false,
      },
      extractedInspectionFrames: [
        {
          role: 'gen_start',
          timestampSec: 0,
          masterTimestampSec: 12.81,
          framePath: '/tmp/f0.png',
          sha256: 'b'.repeat(64),
        },
      ],
      extractedMotionClips: [],
    }

    const rejectedReport = evaluateCompleteVideoQualityReport({
      sceneId: 'V03',
      sceneNumber: 3,
      automatedMetrics: singleFrameMetrics,
    })
    expect(rejectedReport.overallGateStatus).toBe('failed_automated_metrics')
    expect(rejectedReport.issues.map((i) => i.code)).toContain('SINGLE_FRAME_EVALUATION_FORBIDDEN')
    expect(rejectedReport.issues.map((i) => i.code)).toContain('MOTION_CLIPS_REQUIRED')
    // A correlação RMS é apenas alinhamento de áudio: nunca vira prova de lipsync nem de qualidade artística
    expect(rejectedReport.automatedMetrics.masterAlignment.audioAlignmentOnly).toBe(true)
    expect(rejectedReport.lipSyncEvaluation.status).toBe('not_evaluated')
    expect(rejectedReport.qualityClaimsPolicy.lipSyncProvenByAudioEnvelope).toBe(false)
    expect(rejectedReport.qualityClaimsPolicy.artisticQualityEstablished).toBe(false)
    expect(rejectedReport.qualityClaimsPolicy.technicalIntegrityOnly).toBe(true)

    // Provar aprovação limpa com 6 frames distribuídos + avaliação subjetiva explícita nos 13 critérios visuais
    const passCrit = {
      verdict: 'pass' as const,
      isSubjectiveAiAssessment: true as const,
      inspectedTimestampsSec: [1.15, 4.98, 8.77],
      observation: 'Consistente ao longo de toda a tomada.',
    }
    const subjective: StructuredMultimodalVideoAssessment = {
      assessmentKind: 'subjective_multimodal_ai_inspection',
      inspectorModelLabel: 'Especialista 07 Multimodal',
      inspectedAtIso: new Date().toISOString(),
      inspectedFrameCount: 6,
      inspectedMotionSegments: [
        { startSec: 1.15, endSec: 3.15, observation: 'Início: caminhada e articulação contínuas.' },
        { startSec: 4.0, endSec: 6.0, observation: 'Meio: identidade estável.' },
        { startSec: 6.8, endSec: 8.8, observation: 'Fim: sem deformações.' },
      ],
      facialIdentityStartMidEnd: passCrit,
      temporalIdentityDrift: passCrit,
      voiceMouthSynchrony: passCrit,
      labialArticulation: passCrit,
      teethAnatomy: passCrit,
      eyeMovement: passCrit,
      walkNaturalness: passCrit,
      tattooStability: passCrit,
      wardrobeConsistency: passCrit,
      architecturalContinuity: passCrit,
      cameraMotion: passCrit,
      absenceOfDeformations: passCrit,
      absenceOfVisualFlickering: passCrit,
    }

    const validMetrics: AutomatedVideoTechnicalMetrics = {
      ...singleFrameMetrics,
      temporalSignalStability: {
        sampledFramesCount: 12,
        sampledTimestampsSec: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
        frameMeanLumaSeries: [118, 119, 120, 120, 121, 120, 119, 120, 121, 120],
        maxFrameToFrameLumaJump: 1,
        alternatingFlickerIndex: 0,
        frozenFrameRatio: 0.1,
        automatedFlickerDetected: false,
        automatedFreezeDetected: false,
      },
      extractedInspectionFrames: planTimestamps.map((p, idx) => ({
        ...p,
        framePath: `/tmp/f${idx}.png`,
        sha256: String(idx % 10).repeat(64),
      })),
      extractedMotionClips: buildMotionInspectionSegmentsPlan({
        videoDurationSec: 9.96,
        syncOffsetSec: 1.15,
        editDurationSec: 7.66,
      }).map((seg, idx) => ({
        ...seg,
        clipPath: `/tmp/m${idx}.mp4`,
        sha256: String(idx + 1).repeat(64),
      })),
    }

    const approvedForHuman = evaluateCompleteVideoQualityReport({
      sceneId: 'V03',
      sceneNumber: 3,
      automatedMetrics: validMetrics,
      subjectiveAiAssessment: subjective,
    })
    expect(approvedForHuman.overallGateStatus).toBe('ready_for_human_review')
    expect(approvedForHuman.automatedMetrics.measurementKind).toBe('deterministic_automated')
    expect(approvedForHuman.subjectiveAiAssessment?.assessmentKind).toBe(
      'subjective_multimodal_ai_inspection',
    )
    // Mesmo "pronto para revisão humana", sem avaliador de lipsync a qualidade artística NÃO é estabelecida
    expect(approvedForHuman.lipSyncEvaluation.status).toBe('not_evaluated')
    expect(approvedForHuman.qualityClaimsPolicy.technicalIntegrityOnly).toBe(true)
    expect(approvedForHuman.qualityClaimsPolicy.artisticQualityEstablished).toBe(false)
    expect(approvedForHuman.qualityClaimsPolicy.limitations.join(' ')).toContain('integridade técnica')

    // Avaliação qualitativa sem trechos de vídeo em movimento é violação de protocolo
    const staticOnly = evaluateCompleteVideoQualityReport({
      sceneId: 'V03',
      sceneNumber: 3,
      automatedMetrics: validMetrics,
      subjectiveAiAssessment: { ...subjective, inspectedMotionSegments: [] },
    })
    expect(staticOnly.overallGateStatus).toBe('failed_automated_metrics')
    expect(staticOnly.issues.map((i) => i.code)).toContain('MOTION_EVIDENCE_REQUIRED')

    // Com avaliador especializado registrado, o relatório deixa de afirmar "apenas integridade técnica"
    const withSyncEvaluator = evaluateCompleteVideoQualityReport({
      sceneId: 'V03',
      sceneNumber: 3,
      automatedMetrics: validMetrics,
      subjectiveAiAssessment: subjective,
      lipSyncEvaluation: {
        status: 'evaluated',
        evaluatorKind: 'syncnet',
        evaluatorVersion: 'syncnet-v2',
        domainCaveat: DEFAULT_LIPSYNC_DOMAIN_CAVEAT,
        metrics: { syncConfidence: 5.1, avOffsetFrames: 0, minDistance: 7.2 },
        evidenceClipPaths: ['/tmp/m0.mp4'],
      },
    })
    expect(withSyncEvaluator.qualityClaimsPolicy.technicalIntegrityOnly).toBe(false)
    expect(withSyncEvaluator.qualityClaimsPolicy.artisticQualityEstablished).toBe(false)
  })

  it('Seção 7: mantém Broker Central e leituras responsivos (< 100ms) durante espera externa longa (timeout IPC 360s) e persiste ciclo completo de jobs assíncronos + recuperação pós-restart', async () => {
    const ch = channelRepository.create({ name: 'Canal Async', description: '' })
    const projRoot = path.join(tempRoot, 'proj-async')
    ensureAiStudioProjectLayout(projRoot)
    const proj = projectRepository.create({
      name: 'Projeto Responsividade',
      projectType: 'music',
      channelId: ch.id,
      projectFolderPath: projRoot,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user-resp',
      projectId: proj.id,
      autonomyMode: 'step_by_step',
    })
    const singerPath = path.join(tempRoot, 'singer_resp.jpg')
    fs.writeFileSync(singerPath, makeTinyPng(1280, 720))
    const singerRespSha = crypto
      .createHash('sha256')
      .update(fs.readFileSync(singerPath))
      .digest('hex')
    const graph = buildBarulhoQueEleFezDependencyGraph({
      projectId: proj.id,
      runId: run.id,
      permanentSingerAsset: {
        localPath: singerPath,
        sha256: singerRespSha,
        fileSize: fs.statSync(singerPath).size,
      },
      permanentBandAsset: {
        localPath: singerPath,
        sha256: singerRespSha,
        fileSize: fs.statSync(singerPath).size,
      },
      storyboardScenes: [
        { sceneId: 'V03', plannedReferences: ['[cantor]', '[cenario_alpendre_a]'] },
      ],
    })
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: 'user-resp',
      projectId: proj.id,
      runId: run.id,
      graph,
    })
    const approval = aiStudioRepository.createApproval({
      ownerUserId: 'user-resp',
      runId: run.id,
      projectId: proj.id,
      scope: 'paid_references',
      allowPaidGeneration: true,
      maxFlowCredits: 20,
      maxRunpodUsd: 0,
      maxReferences: 3,
      maxGeneratedImages: 6,
      allowedReferenceIds: ['ref-09-cenario-alpendre-a'],
      allowedTools: ['flow_generate_image'],
      approvedBy: 'user',
    })

    const asyncManager = new AiStudioAsyncJobManager()
    const observedEvents: string[] = []
    const unsub = asyncManager.subscribe((j) => {
      observedEvents.push(`${j.status}:${j.lastCheckpoint}`)
    })

    let releaseExternalProvider!: () => void
    const externalWaitPromise = new Promise<void>((resolve) => {
      releaseExternalProvider = resolve
    })

    const generatedPng = makeTinyPng(1920, 1080)
    const slowFlowService = new FlowReferenceGenerationService({
      asyncJobManager: asyncManager,
      pollIntervalMs: 15,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: {
        id: 'flowpilot_http',
        kind: 'flowpilot_http',
        label: 'FlowPilot',
        isMock: false,
        getStatus: async () => ({ providerId: 'flowpilot_http', kind: 'flowpilot_http', label: 'FP', isMock: false, connected: true, authenticated: true, message: 'OK' }),
        capabilities: async () => ({ providerId: 'flowpilot_http', providerKind: 'flowpilot_http', providerLabel: 'FP', isMock: false, connected: true, authenticated: true, supportsPriority: false, priorities: [], directVideo: { supported: false, supportsReferenceImages: false, models: [], durations: [], aspectRatios: [], resolutions: [] }, image: { supported: true, supportsReferenceImages: true, models: [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, supportsVideo: false, supportsDirectVideo: false, supportsImageToVideo: false, supportsReferenceImages: true, durations: [], aspectRatios: ['16:9'], resolutions: [], maxImageVariants: 4, credits: 0 }], aspectRatios: ['16:9'], maxVariants: 4 }, imageToVideo: { supported: false, models: [], durations: [], aspectRatios: [], resolutions: [] }, discoveredAt: new Date().toISOString() }),
        submitImage: async () => ({
          externalJobId: 'ext-slow-job-1',
          acceptedAt: new Date().toISOString(),
        }),
        submitVideo: async () => { throw new Error('Not used') },
        getJob: async () => {
          await externalWaitPromise
          return {
            externalJobId: 'ext-slow-job-1',
            status: 'completed',
            creditsUsed: 0,
            assets: [
              {
                id: 'asset-slow-1',
                kind: 'image',
                mimeType: 'image/png',
                downloadUrlOrToken: '/jobs/ext-slow-job-1/files/0',
              },
            ],
          }
        },
        cancelJob: async () => undefined,
        downloadAsset: async (_ref, destPath) => {
          fs.mkdirSync(path.dirname(destPath), { recursive: true })
          fs.writeFileSync(destPath, generatedPng)
          return { filePath: destPath, mimeType: 'image/png', fileSize: generatedPng.length }
        },
      },
    })

    const executor = new AtlasToolsExecutor({ flowRefService: slowFlowService })
    const broker = await startAtlasCentralBroker({ executor })
    const grant = broker.issueSessionToken('user-resp', 'test-client')

    try {
      // Disparar geração externa longa (com timeout IPC de 360_000ms) sem aguardar imediatamente
      const longExternalRpcPromise = forwardRpcToCentralBroker({
        brokerUrl: broker.url,
        brokerToken: grant.token,
        timeoutMs: 360_000,
        request: {
          jsonrpc: '2.0',
          id: 'rpc-long-gen',
          method: 'tools/call',
          params: {
            name: 'flow_generate_image',
            arguments: {
              projectId: proj.id,
              requestId: 'req-long-gen-1',
              runId: run.id,
              authorizationId: approval.id,
              referenceId: 'ref-09-cenario-alpendre-a',
              payload: {
                prompt: 'Photorealistic 16:9 covered porch in overcast daylight.',
                variants: 1,
              },
            },
          },
        },
      })

      // Aguardar até que o job externo esteja em estado awaiting_provider
      await new Promise((r) => setTimeout(r, 60))
      expect(broker.getMetrics().activeExternalOperationsCount).toBe(1)

      // Enquanto o provedor externo ainda está aguardando (simulando espera longa de até 360s),
      // uma leitura concorrente no Broker (`get_project`) deve responder IMEDIATAMENTE sem bloqueio!
      const readStartMs = Date.now()
      const concurrentReadRes = await forwardRpcToCentralBroker({
        brokerUrl: broker.url,
        brokerToken: grant.token,
        timeoutMs: 5_000,
        request: {
          jsonrpc: '2.0',
          id: 'rpc-fast-read',
          method: 'tools/call',
          params: {
            name: 'get_project',
            arguments: { projectId: proj.id },
          },
        },
      })
      const readElapsedMs = Date.now() - readStartMs
      expect(readElapsedMs).toBeLessThan(150)
      expect(concurrentReadRes.error).toBeUndefined()

      // Verificar cancelamento seletivo de novas tarefas na fila preservando o job em voo no provedor
      const queuedExtra = await asyncManager.createOrResumeJob({
        requestId: 'req-queued-future',
        ownerUserId: 'user-resp',
        projectId: proj.id,
        runId: run.id,
        toolName: 'flow_generate_image',
        targetRefId: 'ref-01-cantor',
      })
      const cancelReport = await asyncManager.cancelNewAndQueuedTasksForRun(run.id)
      expect(cancelReport.cancelledJobIds).toContain(queuedExtra.jobId)
      expect(cancelReport.inFlightProtectedJobIds).toHaveLength(1)

      // Liberar o provedor externo e verificar conclusão limpa do job em voo
      releaseExternalProvider()
      const longRes = await longExternalRpcPromise
      expect(longRes.error).toBeUndefined()
      expect(broker.getMetrics().nonBlockingExternalOperations).toBe(1)
      expect(broker.getMetrics().concurrentReadOperations).toBeGreaterThanOrEqual(1)

      const finishedJob = asyncManager.getJobByRequestId('req-long-gen-1')
      expect(finishedJob?.status).toBe('completed')
      expect(finishedJob?.progressPercent).toBe(100)
      expect(observedEvents.some((e) => e.startsWith('awaiting_provider:'))).toBe(true)
      expect(observedEvents.some((e) => e.startsWith('completed:'))).toBe(true)

      // Testar recuperação automática na inicialização após reinício abrupto do Atlas
      asyncManager.clearRunCancellationFlag(run.id)
      const interruptedSim = await asyncManager.createOrResumeJob({
        requestId: 'req-crash-sim',
        ownerUserId: 'user-resp',
        projectId: proj.id,
        runId: run.id,
        toolName: 'flow_generate_image',
        targetRefId: 'ref-01-cantor',
      })
      await asyncManager.recordCheckpoint({
        jobId: interruptedSim.jobId,
        status: 'awaiting_provider',
        checkpoint: 'provider_polling',
        progressPercent: 60,
        stageLabel: 'Gerando no Flow',
        providerJobId: 'ext-crash-77',
      })
      aiStudioRepository.reserveCostLedgerEntry({
        ownerUserId: 'user-resp',
        projectId: proj.id,
        runId: run.id,
        approvalId: approval.id,
        requestId: 'req-crash-sim',
        toolName: 'flow_generate_image',
        referenceId: 'ref-01-cantor',
        isMock: false,
        reservedCredits: 5,
        reservedUsd: 0,
        initialStatus: 'reserved',
        providerJobId: 'ext-crash-77',
      })

      const bootRec = await asyncManager.recoverInterruptedJobsOnBoot()
      expect(bootRec.recoveredJobIds).toContain(interruptedSim.jobId)
      expect(bootRec.flaggedLedgerEntriesCount).toBe(1)
      expect(asyncManager.getJob(interruptedSim.jobId)?.status).toBe('interrupted_recoverable')
      expect(aiStudioRepository.getCostLedgerByRequestId('req-crash-sim')?.status).toBe(
        'uncertain_needs_reconciliation',
      )
    } finally {
      unsub()
      await broker.close()
    }
  })

  it('Arquitetura de workflows: LTX-2.3, LTX-2.5 e personalizado são selecionáveis sobre os mesmos templates, preservam parâmetros fixos e detectam adulteração', () => {
    const p23 = resolveLipsyncWorkflowProfile({ preset: 'ltx-2.3' })
    const p25 = resolveLipsyncWorkflowProfile({ preset: 'ltx-2.5' })
    expect(p23.profileId).toBe('ltx-2.3')
    expect(p25.profileId).toBe('ltx-2.5')
    expect(p23.nodeCount).toBe(55)
    expect(p25.nodeCount).toBe(56)
    expect(p23.templateSha256).not.toBe(p25.templateSha256)

    const scene = {
      imageName: 'a.png',
      audioName: 'a.wav',
      prompt: 'prompt de teste',
      duration: 10,
      seed: 7,
      outputPrefix: 'x/y',
    }
    for (const profile of [p23, p25]) {
      const verification = verifyWorkflowCompilationPreservesFixedParameters(profile, scene)
      expect(verification.fixedParametersPreserved).toBe(true)
      expect(verification.unexpectedChangedFieldPaths).toEqual([])
      expect(verification.changedFieldPaths.length).toBeGreaterThan(0)
      expect(verification.fixedParametersDigestCompiled).toBe(profile.fixedParametersDigest)
      expect(verification.topologyDigestCompiled).toBe(profile.topologyDigest)
    }

    // Matemática de frames resolvida estruturalmente (sem IDs fixos) em ambos os workflows
    const fm23 = resolveWorkflowFrameMath(p23, 10)
    expect(fm23).toMatchObject({ resolved: true, computedFrames: 241, satisfies8nPlus1Rule: true, fps: 24 })
    const fm25 = resolveWorkflowFrameMath(p25, 10)
    expect(fm25).toMatchObject({ resolved: true, computedFrames: 241, satisfies8nPlus1Rule: true })

    // Workflow personalizado exige a definição e mantém digests distintos quando um parâmetro fixo muda
    expect(() => resolveLipsyncWorkflowProfile({ preset: 'custom' })).toThrow(/CUSTOM_WORKFLOW_REQUIRED/)
    const tampered = getBuiltInComfyWorkflowTemplate('ltx-2.3').workflow
    const cfgNodeId = Object.keys(tampered).find((id) => tampered[id]!.class_type === 'CFGGuider')!
    tampered[cfgNodeId]!.inputs.cfg = 3
    const pc = resolveLipsyncWorkflowProfile(
      { preset: 'custom', customWorkflowId: 'meu-fluxo' },
      { customWorkflow: tampered },
    )
    expect(pc.profileId).toBe('custom:meu-fluxo')
    expect(pc.fixedParametersDigest).not.toBe(p23.fixedParametersDigest)
    expect(pc.topologyDigest).toBe(p23.topologyDigest)

    // O plano da PoC-4C usa LTX-2.3 explicitamente, mas aceita outra seleção sem duplicar lógica
    const planDefault = buildPoc4cLipsyncV03PreparationPlan()
    expect(planDefault.workflowCompatibility.profileId).toBe('ltx-2.3')
    expect(planDefault.workflowCompatibility.originalParametersPreservedUnchanged).toBe(true)
    expect(planDefault.workflowCompatibility.selectionPolicy.aiStudioLockedToSingleWorkflow).toBe(false)
    expect(planDefault.workflowCompatibility.selectionPolicy.manualUserConfigurationTouched).toBe(false)
    const plan25 = buildPoc4cLipsyncV03PreparationPlan({ workflowSelection: { preset: 'ltx-2.5' } })
    expect(plan25.workflowCompatibility.profileId).toBe('ltx-2.5')
    expect(plan25.workflowCompatibility.originalParametersPreservedUnchanged).toBe(true)
    expect(plan25.workflowCompatibility.durationAndFrameMath.computedLatentFrames).toBe(241)
  })

  it('Edição seletiva: ref-01 v1 -> v2 envia só a v1 como base, preserva v1, sinaliza Character Sheet e V03; ref-02 v2 usa foto permanente + ref-01 v2; custo não identificado e teto cumulativo interrompem', async () => {
    const ch = channelRepository.create({ name: 'Canal Edit', description: '' })
    const projRoot = path.join(tempRoot, 'proj-edit')
    ensureAiStudioProjectLayout(projRoot)
    const proj = projectRepository.create({
      name: 'Projeto Edição Seletiva',
      projectType: 'music',
      channelId: ch.id,
      projectFolderPath: projRoot,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user-edit',
      projectId: proj.id,
      autonomyMode: 'step_by_step',
    })
    const genDir = path.join(projRoot, '04_Referencias', 'generated')
    fs.mkdirSync(genDir, { recursive: true })
    const permPath = path.join(tempRoot, 'perm_edit.jpg')
    const ref01v1 = path.join(genDir, 'ref-01-cantor_v1.png')
    const ref02v1 = path.join(genDir, 'ref-02-cantor-character-sheet_v1.png')
    fs.writeFileSync(permPath, makeTinyPng(1280, 720))
    fs.writeFileSync(ref01v1, makeTinyPng(2048, 1152))
    fs.writeFileSync(ref02v1, makeTinyPng(1920, 1080))
    const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
    const ref01v1Sha = sha(ref01v1)

    let graph = buildBarulhoQueEleFezDependencyGraph({
      projectId: proj.id,
      runId: run.id,
      permanentSingerAsset: { localPath: permPath, sha256: sha(permPath), fileSize: fs.statSync(permPath).size },
      permanentBandAsset: { localPath: permPath, sha256: sha(permPath), fileSize: fs.statSync(permPath).size },
      storyboardScenes: [{ sceneId: 'V03', plannedReferences: ['[cantor]', '[cenario_alpendre_a]'] }],
    })
    for (const [refId, file] of [
      ['ref-01-cantor', ref01v1],
      ['ref-02-cantor-character-sheet', ref02v1],
    ] as const) {
      graph = recordGeneratedReferenceInGraph(graph, {
        refId,
        localPath: file,
        relativePath: path.relative(projRoot, file),
        sha256: sha(file),
        fileSize: fs.statSync(file).size,
        mimeType: 'image/png',
        promptUsed: `${refId} v1`,
        creditsUsed: 0,
        sourceOrigins: [],
      }).nextGraph
    }
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: 'user-edit',
      projectId: proj.id,
      runId: run.id,
      graph,
    })

    const readinessEdit = checkReferenceGenerationReadiness(graph, 'ref-01-cantor', () => true, {
      editExistingVersion: true,
      includeUpstreamIngredients: false,
    })
    expect(readinessEdit.ready).toBe(true)
    expect(readinessEdit.requiredIngredientSources.map((s) => `${s.sourceRefId}@v${s.version}`)).toEqual([
      'ref-01-cantor@v1',
    ])

    const approval = aiStudioRepository.createApproval({
      ownerUserId: 'user-edit',
      runId: run.id,
      projectId: proj.id,
      scope: 'references_only',
      allowPaidGeneration: true,
      maxFlowCredits: 20,
      maxRunpodUsd: 0,
      maxReferences: 2,
      maxGeneratedImages: 2,
      allowedReferenceIds: ['ref-01-cantor', 'ref-02-cantor-character-sheet'],
      allowedTools: ['flow_generate_image'],
      approvedBy: 'user',
    })

    const managerStub = {
      isHealthy: async () => true,
      ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
    }
    const baseInput = {
      ownerUserId: 'user-edit',
      projectId: proj.id,
      runId: run.id,
      approval,
      referenceId: 'ref-01-cantor',
      prompt: 'Edit the provided photograph keeping everything identical except the sleeves.',
      variants: 1,
      aspectRatio: '16:9' as const,
      imageModel: 'Nano Banana Pro',
      uploadRightsConsented: true,
      editExistingVersion: true,
      includeUpstreamIngredients: false,
      requireProviderQuotedCost: true,
    }

    // 1) Custo não identificado: interrompe ANTES de reservar créditos e de submeter
    const submitsUnknown: Array<{ references: Array<{ name: string; localPath: string }>; prompt: string }> = []
    const svcUnknown = new FlowReferenceGenerationService({
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
      serviceManager: managerStub,
      provider: buildMockFlowProvider({ creditsPerImage: undefined, submits: submitsUnknown }),
    })
    const unknownCost = await svcUnknown.executeAuthorizedReferenceGeneration({
      ...baseInput,
      requestId: 'req-edit-cost-unknown',
    })
    expect(unknownCost.status).toBe('fatal_error')
    expect(unknownCost.error?.code).toBe('PROVIDER_COST_NOT_IDENTIFIED')
    expect(submitsUnknown).toHaveLength(0)
    expect(aiStudioRepository.getApprovalLedgerSummary(approval.id).committedOrReservedCredits).toBe(0)
    expect(aiStudioRepository.getCostLedgerByRequestId('req-edit-cost-unknown')).toBeNull()

    // 2) Custo cotado (0 créditos): edição seletiva envia somente a v1 como base
    const submits: Array<{ references: Array<{ name: string; localPath: string }>; prompt: string }> = []
    const svc = new FlowReferenceGenerationService({
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
      serviceManager: managerStub,
      provider: buildMockFlowProvider({ creditsPerImage: 0, submits }),
    })
    const v2 = await svc.executeAuthorizedReferenceGeneration({
      ...baseInput,
      requestId: 'req-edit-ref01-v2',
      revisionReason: 'Mangas compridas até o punho cobrindo as tatuagens dos antebraços.',
      transportConfig: { visualComplexity: 'high_detail_character_sheet' },
    })
    expect(v2.status).toBe('ok')
    expect(submits).toHaveLength(1)
    expect(submits[0]!.references.map((r) => r.name)).toEqual(['ref-01-cantor'])
    const v2Data = v2.data as {
      uploadedIngredients: Array<{ sourceRefId: string; version: number; sha256: string }>
      generatedImages: Array<{ relativePath: string }>
    }
    expect(v2Data.uploadedIngredients).toHaveLength(1)
    expect(v2Data.uploadedIngredients[0]).toMatchObject({ sourceRefId: 'ref-01-cantor', version: 1, sha256: ref01v1Sha })
    expect(v2Data.generatedImages[0]!.relativePath).toContain('ref-01-cantor_v2.png')

    // v1 intacta em disco e no histórico; dependentes sinalizados; revisão registrada
    expect(sha(ref01v1)).toBe(ref01v1Sha)
    const afterV2 = aiStudioRepository.getVisualDependencyGraph(run.id, 'user-edit')!.graph
    const node01 = afterV2.nodes['ref-01-cantor']!
    expect(node01.currentVersion).toBe(2)
    expect(node01.status).toBe('generated_pending_human_review')
    expect(node01.visuallyApprovedByHuman).toBe(false)
    expect(node01.versionHistory.map((h) => h.version)).toEqual([1, 2])
    expect(node01.versionHistory[0]!.localPath).toBe(ref01v1)
    expect(node01.sourceOrigins.map((s) => `${s.sourceRefId}@v${s.version}`)).toEqual(['ref-01-cantor@v1'])
    expect(afterV2.nodes['ref-02-cantor-character-sheet']!.staleUpstream).toBe(true)
    expect(afterV2.scenes.V03!.staleUpstream).toBe(true)
    const events = activeDb!
      .prepare('SELECT decision, target_id FROM ai_studio_decision_events WHERE run_id = ?')
      .all(run.id) as Array<{ decision: string; target_id: string }>
    expect(events).toContainEqual({ decision: 'revision_requested', target_id: 'ref-01-cantor' })

    // 3) Character Sheet v2: foto permanente + ref-01 v2 (nunca o Character Sheet v1 como base)
    const v2Sha = node01.currentSha256!
    const sheetV2 = await svc.executeAuthorizedReferenceGeneration({
      ...baseInput,
      requestId: 'req-edit-ref02-v2',
      referenceId: 'ref-02-cantor-character-sheet',
      prompt: 'Clean photorealistic three-angle character turnaround reference sheet of Daniel de Jesus.',
      editExistingVersion: false,
      includeUpstreamIngredients: true,
    })
    expect(sheetV2.status).toBe('ok')
    expect(submits).toHaveLength(2)
    expect(submits[1]!.references.map((r) => r.name)).toEqual(['perm-cantor-daniel', 'ref-01-cantor'])
    const sheetData = sheetV2.data as { uploadedIngredients: Array<{ sourceRefId: string; version: number; sha256: string }> }
    expect(sheetData.uploadedIngredients.find((i) => i.sourceRefId === 'ref-01-cantor')).toMatchObject({
      version: 2,
      sha256: v2Sha,
    })
    const afterSheet = aiStudioRepository.getVisualDependencyGraph(run.id, 'user-edit')!.graph
    expect(afterSheet.nodes['ref-02-cantor-character-sheet']!.currentVersion).toBe(2)
    expect(afterSheet.nodes['ref-02-cantor-character-sheet']!.staleUpstream).toBe(false)
    expect(afterSheet.nodes['ref-02-cantor-character-sheet']!.visuallyApprovedByHuman).toBe(false)

    // 4) Teto cumulativo de imagens respeitado (2 de 2): nova submissão é bloqueada sem chamar o provedor
    const blocked = await svc.executeAuthorizedReferenceGeneration({
      ...baseInput,
      requestId: 'req-edit-over-limit',
      editExistingVersion: false,
    })
    expect(blocked.status).toBe('needs_approval')
    expect(blocked.error?.code).toBe('MAX_GENERATED_IMAGES_LIMIT_REACHED')
    expect(submits).toHaveLength(2)
  })

  it('lock_reference com approveInDependencyGraph exige nota humana, trava a âncora preservando hash e bloqueia regeneração', async () => {
    const ch = channelRepository.create({ name: 'Canal Lock', description: '' })
    const projRoot = path.join(tempRoot, 'proj-lock')
    ensureAiStudioProjectLayout(projRoot)
    const proj = projectRepository.create({
      name: 'Projeto Lock',
      projectType: 'music',
      channelId: ch.id,
      projectFolderPath: projRoot,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user-lock',
      projectId: proj.id,
      autonomyMode: 'step_by_step',
    })
    const genDir = path.join(projRoot, '04_Referencias', 'generated')
    fs.mkdirSync(genDir, { recursive: true })
    const permPath = path.join(tempRoot, 'perm_lock.jpg')
    const ref09 = path.join(genDir, 'ref-09-cenario-alpendre-a_v1.png')
    fs.writeFileSync(permPath, makeTinyPng(1280, 720))
    fs.writeFileSync(ref09, makeTinyPng(2048, 1152))
    const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
    const registered = flowImagesRegistry.registerImage({
      projectId: proj.id,
      localPath: ref09,
      name: 'ref-09 v1',
      origin: 'video_generated',
      approvalStatus: 'pending',
      reusable: false,
    })

    let graph = buildBarulhoQueEleFezDependencyGraph({
      projectId: proj.id,
      runId: run.id,
      permanentSingerAsset: { localPath: permPath, sha256: sha(permPath), fileSize: fs.statSync(permPath).size },
      permanentBandAsset: { localPath: permPath, sha256: sha(permPath), fileSize: fs.statSync(permPath).size },
      storyboardScenes: [],
    })
    graph = recordGeneratedReferenceInGraph(graph, {
      refId: 'ref-09-cenario-alpendre-a',
      localPath: ref09,
      relativePath: '04_Referencias/generated/ref-09-cenario-alpendre-a_v1.png',
      sha256: sha(ref09),
      fileSize: fs.statSync(ref09).size,
      mimeType: 'image/png',
      flowImageMetaId: registered.id,
      promptUsed: 'ref-09 v1',
      creditsUsed: 0,
      sourceOrigins: [],
    }).nextGraph
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: 'user-lock',
      projectId: proj.id,
      runId: run.id,
      graph,
    })

    const executor = new AtlasToolsExecutor()
    const authCtx = { authenticatedUserId: 'user-lock', authVerified: true }
    const shaBefore = sha(ref09)

    const withoutNote = await executor.execute(
      'lock_reference',
      {
        projectId: proj.id,
        requestId: 'req-lock-no-note',
        referenceId: 'ref-09-cenario-alpendre-a',
        approveInDependencyGraph: true,
        runId: run.id,
      },
      authCtx,
    )
    expect(withoutNote.status).toBe('needs_approval')
    expect(withoutNote.error?.code).toBe('HUMAN_APPROVAL_NOTE_REQUIRED')
    expect(aiStudioRepository.isReferenceLocked(proj.id, registered.id)).toBe(false)

    const approved = await executor.execute(
      'lock_reference',
      {
        projectId: proj.id,
        requestId: 'req-lock-with-note',
        referenceId: 'ref-09-cenario-alpendre-a',
        approveInDependencyGraph: true,
        runId: run.id,
        humanApprovalNote: 'Aprovado visualmente pelo usuário como âncora arquitetônica principal.',
      },
      authCtx,
    )
    expect(approved.status).toBe('ok')
    const lockedGraph = aiStudioRepository.getVisualDependencyGraph(run.id, 'user-lock')!.graph
    const lockedNode = lockedGraph.nodes['ref-09-cenario-alpendre-a']!
    expect(lockedNode).toMatchObject({
      status: 'approved',
      visuallyApprovedByHuman: true,
      lockedByHuman: true,
      currentVersion: 1,
      currentSha256: shaBefore,
    })
    expect(sha(ref09)).toBe(shaBefore)
    expect(aiStudioRepository.isReferenceLocked(proj.id, registered.id)).toBe(true)
    const meta = flowImagesRegistry.listProjectImages(proj.id).find((i) => i.id === registered.id)!
    expect(meta.approvalStatus).toBe('approved')
    expect(checkReferenceGenerationReadiness(lockedGraph, 'ref-09-cenario-alpendre-a').errorCode).toBe(
      'LOCKED_BY_HUMAN',
    )

    // A função pura recusa hash divergente e referência já sinalizada para revisão
    expect(() =>
      approveAndLockReferenceInGraph(graph, {
        refId: 'ref-09-cenario-alpendre-a',
        humanAuthorizationNote: 'Aprovado pelo usuário.',
        diskSha256: 'f'.repeat(64),
      }),
    ).toThrow(/REFERENCE_HASH_MISMATCH/)
    const flagged = flagReferenceForRevisionInGraph(graph, {
      refId: 'ref-09-cenario-alpendre-a',
      reason: 'teste',
    }).nextGraph
    expect(() =>
      approveAndLockReferenceInGraph(flagged, {
        refId: 'ref-09-cenario-alpendre-a',
        humanAuthorizationNote: 'Aprovado pelo usuário.',
        diskSha256: shaBefore,
      }),
    ).toThrow(/REFERENCE_STALE_OR_REVISION_REQUIRED/)
  })
})
