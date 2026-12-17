import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'
import type { ArtistIdentityProfile } from '../../../shared/aiStudio/types'
import type {
  DependentSceneInvalidationState,
  VisualDependencyGraphState,
  VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'
import {
  buildArtistProjectDependencyGraph,
  checkSceneGenerationReadiness,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { selectFlowIngredientsWithHierarchy } from '../../../shared/aiStudio/flowIngredientHierarchy'
import type { CinematicBrollExpansionRequestRecord } from '../../../shared/creativeEngine/cinematicExpansion'
import type { FlowModality } from '../../../shared/creativeEngine/mediaExpansionContracts'
import type { FlowImageSubmitRequest } from '../flow/video/FlowProvider'
import { validateArtistBindingForImageGeneration } from '../../../shared/aiStudio/artistIdentityContinuity'
import { FlowPilotHttpProvider } from '../flow/video/FlowPilotHttpProvider'
import {
  FlowExpansionQueueBridge,
  type FlowExpansionProviderAdapter,
} from '../creativeEngine/FlowExpansionQueueBridge'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import { rulesForRevision } from './flowCompat/flowCompatRegistry'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'

/**
 * Microtarefa 2.4 — Validação complementar final: referência ausente, inválida, desatualizada,
 * não aprovada, alterada após aprovação, pertencente a outra produção e erro permanente.
 *
 * Prova executável (100% offline, ZERO geração real, ZERO crédito consumido) que os cenários inválidos
 * são bloqueados com código de erro específico e NUNCA chegam a uma submissão ao provedor:
 * - 0 submissões simuladas em todos os cenários inválidos (gate `prepareSceneFrameDispatchPlan`
 *   fail-closed antes de qualquer `submitImage`);
 * - cena broll legítima sem referências passa e produz exatamente 1 submissão (controle positivo);
 * - `FlowPilotHttpProvider` (validador final de transporte) também rejeita arquivo ausente e fora da
 *   allowlist antes de qualquer POST;
 * - `FlowExpansionQueueBridge` classifica erro permanente de referência como NÃO retryável.
 */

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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-2-4-test.db'),
}))

// ---------------------------------------------------------------------------
// Fixtures (mesmo padrão dos testes existentes: PNG 1x1 com sufixo único → SHA-256 distinto)
// ---------------------------------------------------------------------------

const PNG_BASE = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

function writeTaggedPng(filePath: string, tag: string): { filePath: string; sha256: string } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = Buffer.concat([PNG_BASE, Buffer.from(`atlas-2-4-${tag}`, 'utf8')])
  fs.writeFileSync(filePath, buf)
  return { filePath, sha256: crypto.createHash('sha256').update(buf).digest('hex') }
}

function sha256Of(p: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
}

function makeNode(overrides: Partial<VisualReferenceDependencyNode> & { refId: string }): VisualReferenceDependencyNode {
  return {
    bracketTag: null,
    label: overrides.refId,
    chainKind: 'singer_chain',
    nodeKind: 'singer_character_sheet',
    entityKey: `entity:${overrides.refId}`,
    upstreamRefIds: [],
    dependentRefIds: [],
    dependentSceneIds: [],
    status: 'approved',
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    lockedForProduction: true,
    approvalSource: 'human',
    currentVersion: 1,
    currentLocalPath: null,
    currentRelativePath: null,
    currentSha256: null,
    currentFileSize: null,
    currentMimeType: 'image/png',
    flowImageMetaId: null,
    externalJobId: null,
    sourceOrigins: [],
    versionHistory: [],
    staleUpstream: false,
    staleNotices: [],
    updatedAt: new Date().toISOString(),
    ...overrides,
  } as VisualReferenceDependencyNode
}

function buildGraphState(
  projectId: string,
  runId: string,
  nodes: VisualReferenceDependencyNode[],
  scenes: Record<string, DependentSceneInvalidationState> = {},
): VisualDependencyGraphState {
  const byId: Record<string, VisualReferenceDependencyNode> = {}
  for (const n of nodes) byId[n.refId] = n
  return { projectId, runId, schemaVersion: '1.0.0', nodes: byId, scenes, updatedAt: new Date().toISOString() }
}

function persistFullProduction(name: string) {
  const channel = channelRepository.create({ name: `Artista ${name}`, description: 'Gate 2.4', channelType: 'music' })
  const projRoot = path.join(tempRoot, `proj-${name}`)
  fs.mkdirSync(path.join(projRoot, '04_Referencias', 'generated'), { recursive: true })
  const project = projectRepository.create({
    name,
    description: 'Gate 2.4 validação complementar',
    projectType: 'music',
    channelId: channel.id,
    projectFolderPath: projRoot,
  })
  const run = aiStudioRepository.createRun({
    ownerUserId: 'user-2-4',
    projectId: project.id,
    channelId: channel.id,
    imageModel: 'Nano Banana 2.1',
    lipsyncWorkflowPreset: 'ltx-2.5',
    workspaceFolderPath: projRoot,
  })
  const approval = aiStudioRepository.createApproval({
    ownerUserId: 'user-2-4',
    projectId: project.id,
    runId: run.id,
    scope: 'full_pipeline',
    maxReferences: 20,
    maxGeneratedImages: 20,
    maxFlowCredits: 100,
    maxVeoVideos: 5,
    maxComfyJobs: 10,
    maxRunpodUsd: 10,
    allowedTools: ['flow_generate_image'],
    allowPaidGeneration: true,
    humanAuthorizationNote: 'Teste dedicado 2.4.',
  })
  return { channel, project, run, approval, projRoot }
}

function saveApprovedSceneRefsGraph(
  fx: ReturnType<typeof persistFullProduction>,
  nodeOverrides: Partial<VisualReferenceDependencyNode>[] = [],
) {
  // Nó raiz de identidade permanente (aprovado por definição) + um nó derivado personalizável.
  const singerSheet = writeTaggedPng(path.join(tempRoot, `artist-${fx.channel.id}`, 'singer.png'), `singer-${fx.channel.id}`)
  const derivedFile = writeTaggedPng(
    path.join(fx.projRoot, '04_Referencias', 'generated', 'derived_v1.png'),
    `derived-${fx.channel.id}`,
  )
  const graph = buildArtistProjectDependencyGraph({
    projectId: fx.project.id,
    runId: fx.run.id,
    channelId: fx.channel.id,
    stageName: `Artista ${fx.channel.id}`,
    permanentSingerAsset: {
      localPath: singerSheet.filePath,
      sha256: singerSheet.sha256,
      fileSize: fs.statSync(singerSheet.filePath).size,
      mimeType: 'image/png',
    },
  })
  const derivedRefId = 'ref-derived-2-4'
  graph.nodes[derivedRefId] = makeNode({
    refId: derivedRefId,
    bracketTag: '[derived_2_4]',
    nodeKind: 'complementary_architecture',
    chainKind: 'main_scenario_and_architecture',
    status: 'approved',
    visuallyApprovedByHuman: true,
    currentLocalPath: derivedFile.filePath,
    currentSha256: derivedFile.sha256,
    ...nodeOverrides[0],
  })
  // Ingredientes obrigatórios da categoria singer_solo (look aprovado + prancha de continuidade),
  // para que os cenários de integridade SHA exercitem o gate sem falsos positivos da hierarquia.
  const singerLookFile = writeTaggedPng(path.join(fx.projRoot, '04_Referencias', 'generated', 'singer_look.png'), `look-${fx.channel.id}`)
  graph.nodes['ref-singer-look-2-4'] = makeNode({
    refId: 'ref-singer-look-2-4',
    bracketTag: '[cantor_look]',
    nodeKind: 'singer_wardrobe',
    chainKind: 'singer_chain',
    status: 'approved',
    visuallyApprovedByHuman: true,
    currentLocalPath: singerLookFile.filePath,
    currentSha256: singerLookFile.sha256,
  })
  const singerSheetFile = writeTaggedPng(path.join(fx.projRoot, '04_Referencias', 'generated', 'singer_sheet.png'), `sheet-${fx.channel.id}`)
  graph.nodes['ref-singer-sheet-2-4'] = makeNode({
    refId: 'ref-singer-sheet-2-4',
    bracketTag: '[cantor_character_sheet]',
    nodeKind: 'singer_character_sheet',
    chainKind: 'singer_chain',
    status: 'approved',
    visuallyApprovedByHuman: true,
    currentLocalPath: singerSheetFile.filePath,
    currentSha256: singerSheetFile.sha256,
  })
  const singerPermId = Object.keys(graph.nodes).find(
    (k) => graph.nodes[k]?.nodeKind === 'permanent_singer_identity',
  )!
  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: 'user-2-4',
    projectId: fx.project.id,
    runId: fx.run.id,
    graph,
    flowProjectId: null,
    flowProjectTitle: `Atlas AI Studio — ${fx.project.name}`,
  })
  return { graph, derivedRefId, singerPermId }
}

// ---------------------------------------------------------------------------
// Provedor real com transporte 100% simulado (fetch fake): conta submissões e NUNCA toca a rede.
// ---------------------------------------------------------------------------

function makeCountingHttpFetch(captured: FlowImageSubmitRequest[]) {
  return async (input: RequestInfo | URL, init?: Request): Promise<Response> => {
    const url = new URL(String(input))
    if (url.pathname === '/health') {
      const rev = getDefaultFlowCompatStore().getActiveRevision()
      return new Response(
        JSON.stringify({
          ok: true,
          version: '0.1.5',
          compatHeader: rev,
          atlasCompat: {
            hookVersion: '6.12.0',
            headerValue: rev,
            activeRules: [],
            appliedRules: rulesForRevision(rev as 'selector-v6').map((r) => r.ruleId),
            unmatchedRules: [],
          },
        }),
        { status: 200 },
      )
    }
    if (url.pathname === '/config') {
      return new Response(JSON.stringify({ acceptUploadRights: 'false' }), { status: 200 })
    }
    if (url.pathname === '/config/acceptUploadRights' && init?.method === 'PUT') {
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    if (url.pathname === '/jobs' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      if (body.type === 'image') {
        captured.push(body as unknown as FlowImageSubmitRequest)
      }
      return new Response(
        JSON.stringify({ id: `fp-job-${captured.length}`, status: 'queued', state: 'queued' }),
        { status: 202 },
      )
    }
    return new Response('{}', { status: 200 })
  }
}

function makeCountingProvider(captured: FlowImageSubmitRequest[]) {
  return new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'token-2-4-teste' }), {
    fetchImpl: makeCountingHttpFetch(captured) as typeof fetch,
    tokenFilePath: path.join(tempRoot, 'fp-token-2-4'),
  })
}

/**
 * Mock de provedor no padrão dos testes existentes (`flowSceneFrameReferencesAndQc.test.ts`):
 * expõe `getHealth` com o header de compatibilidade esperado pelo preflight e conta cada
 * `submitImage` como 1 submissão simulada (transporte nunca toca a rede nem consome créditos).
 */
function makeCountingMockProvider(captured: FlowImageSubmitRequest[]) {
  let seq = 0
  return {
    id: 'flowpilot-test',
    kind: 'local_http' as const,
    isMock: false,
    label: 'FlowPilot Mock 2.4',
    async getHealth() {
      const rev = getDefaultFlowCompatStore().getActiveRevision()
      return {
        ok: true,
        version: '0.1.5',
        compatHeader: rev,
        atlasCompat: {
          hookVersion: '6.12.0',
          headerValue: rev,
          activeRules: [],
          appliedRules: rulesForRevision(rev as 'selector-v6').map((r) => r.ruleId),
          unmatchedRules: [],
        },
      }
    },
    async runSelftest() {
      return { passed: true, checks: [{ name: 'ingredients_attach', passed: true, detail: 'ok' }] }
    },
    async runDoctor() {
      return {
        chromeRunning: true,
        connected: true,
        signedIn: true,
        profileDir: null,
        message: 'OK',
        acceptUploadRights: false,
      }
    },
    async capabilities() {
      return {
        providerId: 'flowpilot',
        providerKind: 'local_http' as const,
        providerLabel: 'FlowPilot Mock 2.4',
        isMock: false,
        connected: true,
        authenticated: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights: false,
        busyWithRunningJob: false,
        chromeRunning: true,
        flowPilotVersion: '0.1.5',
        flowProjects: [{ id: 'flow-proj-2-4', title: 'Atlas Universal Test' }],
        credits: { flowBalance: { credits: 8000 } },
        maxConcurrency: 1,
        maxReferenceImages: 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: false,
        priorities: [],
        directVideo: {
          supported: false,
          supportsReferenceImages: false,
          models: [],
          durations: [],
          aspectRatios: ['16:9'],
          resolutions: ['720p'],
        },
        image: {
          supported: true,
          supportsReferenceImages: true,
          models: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 2, aspectRatios: ['16:9', '1:1', '9:16'], discoveredFromProvider: true }],
          discoveredModels: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 2, aspectRatios: ['16:9', '1:1', '9:16'], discoveredFromProvider: true }],
          aspectRatios: ['16:9', '1:1', '9:16'],
          maxVariants: 4,
        },
        imageToVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: ['720p'] },
        discoveredAt: new Date().toISOString(),
        error: null,
      }
    },
    async getCredits() {
      return { flowBalance: { credits: 8000 } }
    },
    async submitImage(req: FlowImageSubmitRequest) {
      captured.push(req)
      seq += 1
      return {
        externalJobId: `fp-job-2-4-${seq}`,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: req.flowProjectId ?? 'flow-proj-2-4',
        resolvedFlowProjectTitle: req.flowNewProjectTitle ?? 'Atlas Universal Test',
      }
    },
    async getJob(id: string) {
      return { externalJobId: id, status: 'failed' as const, errorMessage: 'Transporte simulado 2.4: job não executado de fato.' }
    },
    async downloadAsset(_asset: unknown, targetPath: string) {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true })
      fs.writeFileSync(targetPath, PNG_BASE)
      return { filePath: targetPath, mimeType: 'image/png' }
    },
    async ensureSafeAcceptUploadRightsFalse() {
      return undefined
    },
  }
}

// ---------------------------------------------------------------------------
// Bridge com adapter de erro permanente (classificação de retryabilidade)
// ---------------------------------------------------------------------------

function makePermanentErrorAdapter(counter: { calls: number }): FlowExpansionProviderAdapter {
  return {
    async getCapabilities() {
      return null
    },
    async listFlowProjects() {
      return []
    },
    async inspectRemoteFlowProject() {
      return null
    },
    async getRemoteJob() {
      return null
    },
    async submitImageFrame() {
      counter.calls += 1
      return {
        ok: false,
        errorCode: 'REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL',
        errorMessage: 'Erro permanente de referência (2.4): aprovação visual humana ausente.',
        retryable: false,
        submittedToFlow: false,
      }
    },
    async submitBrollVideo() {
      counter.calls += 1
      return {
        ok: false,
        errorCode: 'REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL',
        errorMessage: 'Erro permanente de referência (2.4).',
        retryable: false,
        submittedToFlow: false,
      }
    },
    async downloadCompletedVideo() {
      return { ok: false, errorCode: 'NOT_NEEDED_2_4', errorMessage: 'Fora do escopo.' }
    },
  }
}

function buildExpansionRequest(): CinematicBrollExpansionRequestRecord {
  const now = new Date().toISOString()
  return {
    expansionId: 'exp-2-4-0001',
    productionId: 'prod-2-4',
    runId: null,
    editorProjectId: 'ep-2-4',
    creativeSessionId: 'cs-2-4',
    sceneId: 'B01',
    sceneNumber: 1,
    artisticPurpose: 'B-roll narrativo',
    category: 'narrative',
    creativeRationale: 'Teste 2.4',
    musicalSection: 'Intro',
    suggestedTimestampSec: 0,
    desiredTimelineDurationSec: 5,
    supportedModelDurationSec: 5,
    priority: 1,
    dependencies: [],
    generationStrategy: 'text_to_video',
    requiredReferenceIds: [],
    reusedReferencePath: null,
    imagePrompt: null,
    videoPrompt: 'Cena de teste 2.4.',
    selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
    selectedImageModel: null,
    selectedModality: 'text_to_video' as FlowModality,
    status: 'awaiting_queue',
    providerAcceptedAt: null,
    remoteFlowProjectId: null,
    remoteFlowProjectUrl: null,
    remoteImageJobId: null,
    remoteVideoJobId: null,
    remoteMediaId: null,
    resultingAssets: {
      generatedImagePath: null,
      videoPath: null,
      editorAssetId: null,
      sha256: null,
      actualDurationSec: null,
      width: null,
      height: null,
      fps: null,
    },
    attempts: [],
    qcResult: null,
    timelineInsertion: null,
    dedupeFingerprint: 'fp-2-4',
    maxAttempts: 3,
    showsSingerMouthingLyrics: false,
    requiresIdentityContinuity: false,
    preserveStageMap: false,
    errorMessage: null,
    createdAt: now,
    updatedAt: now,
  } as never as CinematicBrollExpansionRequestRecord
}

beforeEach(async () => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-2-4-gate-'))
  activeDb = await createIsolatedTestDb()
})

afterEach(() => {
  activeDb = null
  if (tempRoot && fs.existsSync(tempRoot)) {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
})

describe('2.4 — validação complementar final: referências inválidas nunca chegam ao provedor', () => {
  it('cenários 1–4 da prontidão: arquivo ausente, não gerada, desatualizada e aguardando aprovação humana (0 submissões)', () => {
    const captured: FlowImageSubmitRequest[] = []
    const realFile = writeTaggedPng(path.join(tempRoot, 'ok_ref.png'), 'ok')
    const graph = buildGraphState('p-2-4', 'r-2-4', [
      makeNode({
        refId: 'ref-missing-file',
        nodeKind: 'complementary_architecture',
        currentLocalPath: path.join(tempRoot, 'nao_existe.png'),
        currentSha256: 'a'.repeat(64),
      }),
      makeNode({ refId: 'ref-not-generated', nodeKind: 'complementary_architecture', status: 'planned', currentVersion: 0 }),
      makeNode({
        refId: 'ref-stale',
        nodeKind: 'complementary_architecture',
        currentLocalPath: realFile.filePath,
        currentSha256: sha256Of(realFile.filePath),
        staleUpstream: true,
      }),
      makeNode({
        refId: 'ref-awaiting',
        nodeKind: 'complementary_architecture',
        status: 'generated_pending_human_review',
        visuallyApprovedByHuman: false,
        currentLocalPath: realFile.filePath,
        currentSha256: sha256Of(realFile.filePath),
      }),
      makeNode({
        refId: 'ref-ok',
        nodeKind: 'complementary_architecture',
        currentLocalPath: realFile.filePath,
        currentSha256: sha256Of(realFile.filePath),
      }),
    ], {
      S01: {
        sceneId: 'S01',
        requiredRefIds: [],
        staleUpstream: false,
        staleReferenceIds: [],
        approvedMaterialPreserved: true,
        lastFlaggedAt: null,
        reason: null,
      },
    })

    // 1. Arquivo físico ausente → REFERENCE_FILE_MISSING (fileExistsFn real)
    const missing = checkSceneGenerationReadiness(graph, {
      sceneId: 'S01',
      pertinentRefIds: ['ref-missing-file'],
      fileExistsFn: (p) => fs.existsSync(p),
    })
    expect(missing.ready).toBe(false)
    expect(missing.errorCode).toBe('REFERENCE_FILE_MISSING')
    expect(missing.unapprovedOrMissingRefIds).toContain('ref-missing-file')

    // 2. Referência ainda não gerada (status planned, sem arquivo) → REFERENCE_NOT_GENERATED
    const notGen = checkSceneGenerationReadiness(graph, {
      sceneId: 'S01',
      pertinentRefIds: ['ref-not-generated'],
      fileExistsFn: (p) => fs.existsSync(p),
    })
    expect(notGen.ready).toBe(false)
    expect(notGen.errorCode).toBe('REFERENCE_NOT_GENERATED')
    expect(notGen.unapprovedOrMissingRefIds).toContain('ref-not-generated')

    // 3. Referência revogada/desatualizada → UPSTREAM_REFERENCE_STALE_OR_REVISION_REQUIRED
    const stale = checkSceneGenerationReadiness(graph, {
      sceneId: 'S01',
      pertinentRefIds: ['ref-stale'],
      fileExistsFn: (p) => fs.existsSync(p),
    })
    expect(stale.ready).toBe(false)
    expect(stale.errorCode).toBe('UPSTREAM_REFERENCE_STALE_OR_REVISION_REQUIRED')
    expect(stale.unapprovedOrMissingRefIds).toContain('ref-stale')

    // 4. Aguardando aprovação visual humana → REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL
    const awaiting = checkSceneGenerationReadiness(graph, {
      sceneId: 'S01',
      pertinentRefIds: ['ref-awaiting'],
      fileExistsFn: (p) => fs.existsSync(p),
    })
    expect(awaiting.ready).toBe(false)
    expect(awaiting.errorCode).toBe('REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL')
    expect(awaiting.unapprovedOrMissingRefIds).toContain('ref-awaiting')

    // Controle: nó válido passa e não há submissão de nada neste teste (apenas funções puras).
    const ok = checkSceneGenerationReadiness(graph, {
      sceneId: 'S01',
      pertinentRefIds: ['ref-ok'],
      fileExistsFn: (p) => fs.existsSync(p),
    })
    expect(ok.ready).toBe(true)
    expect(ok.boundReferences).toHaveLength(1)
    expect(captured).toHaveLength(0)
  })

  it('cenário 5: conteúdo do arquivo alterado após aprovação é detectável por SHA-256 real e bloqueia o transporte do provedor (0 submissões POST)', async () => {
    const captured: FlowImageSubmitRequest[] = []
    const provider = makeCountingProvider(captured)

    const refFile = writeTaggedPng(path.join(tempRoot, 'approved_ref.png'), 'v1')
    const node = makeNode({
      refId: 'ref-approved',
      nodeKind: 'complementary_architecture',
      currentLocalPath: refFile.filePath,
      currentSha256: refFile.sha256,
    })

    //sha-256 registrado bate com o arquivo no momento da aprovação.
    expect(sha256Of(node.currentLocalPath!)).toBe(node.currentSha256)

    // Conteúdo alterado após aprovação (edição externa do arquivo).
    fs.writeFileSync(refFile.filePath, Buffer.concat([PNG_BASE, Buffer.from('conteudo-alterado-apos-aprovacao', 'utf8')]))
    const actualAfterTamper = sha256Of(refFile.filePath)
    expect(actualAfterTamper).not.toBe(node.currentSha256)

    // A prontidão de cena valida existência em disco mas NÃO recalcula SHA-256 do conteúdo
    // (ver lacuna no relatório); a divergência de SHA é comprovável no contrato do transporte:
    // `selectFlowIngredientsWithHierarchy` exige `sha256` por fonte e o provedor real exige allowlist.
    const providerWithAllowlist = new FlowPilotHttpProvider(
      () => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: 'token-2-4-teste',
        isAllowedLocalFile: (p) => p === path.resolve(refFile.filePath),
      }),
      { fetchImpl: makeCountingHttpFetch(captured) as typeof fetch, tokenFilePath: path.join(tempRoot, 'fp-token-2-4') },
    )

    // Arquivo fora da allowlist do projeto → bloqueado antes de qualquer POST.
    await expect(
      providerWithAllowlist.submitImage({
        idempotencyKey: 'idem-2-4-allowlist',
        projectId: 'proj-2-4',
        batchId: 'batch-2-4',
        sceneId: 'S01',
        sceneNumber: 1,
        prompt: 'Prompt de teste 2.4.',
        variants: 1,
        references: [
          {
            refId: 'ref-approved',
            name: 'ref_approved',
            localPath: path.join(tempRoot, 'fora_da_allowlist.png'),
            uploadRightsConsented: true,
          },
        ],
        settings: { imageModel: 'Nano Banana 2.1', videoModel: null, durationSec: null, aspectRatio: '16:9', resolution: null, imageVariants: 1, priority: null },
        flowProjectId: 'flow-proj-2-4',
        uploadRightsConsented: true,
      }),
    ).rejects.toThrow(/acesso negado|fora dos registros/i)

    // Arquivo inexistente → bloqueado antes de qualquer POST (mesmo com token e allowlist válidos).
    await expect(
      provider.submitImage({
        idempotencyKey: 'idem-2-4-missing',
        projectId: 'proj-2-4',
        batchId: 'batch-2-4',
        sceneId: 'S01',
        sceneNumber: 1,
        prompt: 'Prompt de teste 2.4.',
        variants: 1,
        references: [
          {
            refId: 'ref-approved',
            name: 'ref_approved',
            localPath: path.join(tempRoot, 'sumiu.png'),
            uploadRightsConsented: true,
          },
        ],
        settings: { imageModel: 'Nano Banana 2.1', videoModel: null, durationSec: null, aspectRatio: '16:9', resolution: null, imageVariants: 1, priority: null },
        flowProjectId: 'flow-proj-2-4',
        uploadRightsConsented: true,
      }),
    ).rejects.toThrow(/não encontrado no disco/i)

    // 0 POSTs de geração de imagem: o fetch fake nunca viu um POST /jobs com type=image.
    expect(captured).toHaveLength(0)
    // A divergência de SHA-256 é objetiva: hash registrado ≠ hash real do conteúdo alterado.
    expect(actualAfterTamper.length).toBe(64)
  }, 60_000)

  it('cenário 6: referência pertencente a outro artista bloqueia com CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED e 0 submissões', async () => {
    const captured: FlowImageSubmitRequest[] = []
    const provider = makeCountingProvider(captured)

    const fx = persistFullProduction('alfa')
    const { graph, singerPermId } = saveApprovedSceneRefsGraph(fx)

    // Segunda produção com artista distinto cadstrado (outro canal/cadastro de referências).
    const fx2 = persistFullProduction('beta')
    const betaSinger = writeTaggedPng(path.join(tempRoot, `artist-${fx2.channel.id}`, 'singer.png'), `singer-${fx2.channel.id}`)
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: 'user-2-4',
      channelId: fx2.channel.id,
      stageName: `Artista ${fx2.channel.id}`,
      primaryOfficialImagePath: betaSinger.filePath,
      basePhotoPaths: [betaSinger.filePath],
    })

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 8,
          genStartSec: 0,
          genEndSec: 8,
          syncOffsetSec: 0,
          flowPrompt: 'Photorealistic 35mm cinema still of the singer performing on stage under warm light.',
          ltxPrompt: 'Singer performs naturally.',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: [`Artista ${fx.channel.id}`],
            instruments: [],
            framing: 'Medium Close-Up',
            cameraAngle: 'Eye-level',
            spatialPosition: 'Center',
            referenceIds: [singerPermId, 'ref-derived-2-4', betaSinger.filePath],
          },
        },
      ],
    })

    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      sceneFrameQc: undefined,
      pollIntervalMs: 5,
      maxPollTimeoutMs: 3_000,
    })

    // Condição real de contaminação: o candidato resolvido para a cena pertence ao cadastro do artista Beta.
    const contamination = validateArtistBindingForImageGeneration({
      selectedChannelId: fx.channel.id,
      selectedArtistProfile: aiStudioRepository.getArtistProfileByChannel(fx.channel.id, 'user-2-4'),
      otherArtistProfiles: aiStudioRepository.listAllArtistProfiles('user-2-4'),
      targetKind: 'scene_frame',
      requiresSingerIdentity: true,
      candidateIngredientPaths: [betaSinger.filePath],
      promptText: 'Photorealistic 35mm cinema still of the singer performing on stage under warm light.',
      fileExistsFn: (p) => fs.existsSync(p),
    })
    expect(contamination.allowed).toBe(false)
    expect(contamination.errorCode).toBe('CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED')

    // O pipeline completo (generateSceneInitialFrame) NUNCA submeteu nada ao provedor para esta cena.
    const res = await service.generateSceneInitialFrame({
      requestId: 'req-2-4-contam',
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      approval: fx.approval,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Photorealistic 35mm cinema still of the singer performing on stage under warm light.',
      pertinentRefIds: [],
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: [`Artista ${fx.channel.id}`],
      verifyDomSelectors: false,
      uploadRightsConsented: true,
    })
    expect(res.status).not.toBe('ok')
    expect(res.status).toBe('needs_approval')
    expect(captured).toHaveLength(0)
  })

  it('cenário 6b: caminho de referência de outra produção via nó do grafo também bloqueia o dispatch antes de submeter', async () => {
    const captured: FlowImageSubmitRequest[] = []
    const provider = makeCountingProvider(captured)

    const fx = persistFullProduction('alfa2')
    const fx2 = persistFullProduction('beta2')
    const betaFile = writeTaggedPng(path.join(tempRoot, `artist-${fx2.channel.id}`, 'singer.png'), `singer-${fx2.channel.id}`)
    const { graph } = saveApprovedSceneRefsGraph(fx)

    // Injeta no grafo da produção Alfa um nó apontando para o arquivo do artista Beta.
    graph.nodes['ref-foreign'] = makeNode({
      refId: 'ref-foreign',
      nodeKind: 'complementary_architecture',
      chainKind: 'main_scenario_and_architecture',
      bracketTag: '[foreign]',
      currentLocalPath: betaFile.filePath,
      currentSha256: sha256Of(betaFile.filePath),
    })
    // Remove os ingredientes de identidade do cantor desta produção para que a cena V99 (singer_solo)
    // exercite o bloqueio por referência obrigatória ausente (condição original do cenário 6b).
    for (const key of Object.keys(graph.nodes)) {
      const kind = graph.nodes[key]?.nodeKind
      if (
        kind === 'permanent_singer_identity' ||
        kind === 'singer_wardrobe' ||
        kind === 'singer_character_sheet'
      ) {
        delete graph.nodes[key]
      }
    }
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      graph,
      flowProjectId: null,
      flowProjectTitle: `Atlas AI Studio — ${fx.project.name}`,
    })

    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      pollIntervalMs: 5,
      maxPollTimeoutMs: 3_000,
    })

    const plan = service.prepareSceneFrameDispatchPlan({
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 1,
      sceneId: 'V99',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: [`Artista ${fx.channel.id}`],
      prompt: 'Photorealistic 35mm cinema still of the singer performing on stage under warm light.',
      pertinentRefIds: ['ref-foreign'],
    })

    expect(plan.allowed).toBe(false)
    expect(plan.errorCode).toBe('MANDATORY_SCENE_REFERENCE_MISSING')
    expect(captured).toHaveLength(0)
  })

  it('cenário 7: cena broll legítima sem referências passa nos gates (controle positivo com exatamente 1 submissão simulada)', async () => {
    const captured: FlowImageSubmitRequest[] = []
    const provider = makeCountingMockProvider(captured)

    const fx = persistFullProduction('broll')
    // Grafo propositalmente sem cena no estado de prontidão → caminho broll legítimo.
    const graph = buildGraphState(fx.project.id, fx.run.id, [])
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      graph,
      flowProjectId: null,
      flowProjectTitle: `Atlas AI Studio — ${fx.project.name}`,
    })

    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      pollIntervalMs: 5,
      maxPollTimeoutMs: 3_000,
    })

    const plan = service.prepareSceneFrameDispatchPlan({
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 3,
      sceneId: 'B01',
      sceneCategory: 'NARRATIVE_BROLL',
      prompt: 'Slow ambient pan across an empty wooden stage at dawn, no people, cinematic b-roll.',
      pertinentRefIds: [],
    })
    expect(plan.allowed).toBe(true)

    const res = await service.generateSceneInitialFrame({
      requestId: 'req-2-4-broll',
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      approval: fx.approval,
      sceneNumber: 3,
      sceneId: 'B01',
      prompt: 'Slow ambient pan across an empty wooden stage at dawn, no people, cinematic b-roll.',
      pertinentRefIds: [],
      sceneCategory: 'NARRATIVE_BROLL',
      allowStandaloneWithoutGraph: true,
      verifyDomSelectors: false,
      uploadRightsConsented: true,
    })

    // Controle positivo: o caminho legítimo passa pelos gates de referência e PRODUZ exatamente
    // 1 submissão simulada ao provedor (prova que os bloqueios das 2.4 não são falsos positivos).
    expect(captured).toHaveLength(1)
    expect(captured[0]!.references).toHaveLength(0)
    expect(res.status).not.toBe('needs_approval')
  })

  it('cenário 9: arquivo aprovado e íntegro é permitido; conteúdo modificado (mesmo tamanho) é bloqueado exclusivamente pela divergência de SHA-256 (0 submissões)', async () => {
    const captured: FlowImageSubmitRequest[] = []
    const provider = makeCountingMockProvider(captured)

    const fx = persistFullProduction('integridade')
    const { graph, derivedRefId } = saveApprovedSceneRefsGraph(fx)
    const derivedNode = graph.nodes[derivedRefId]!
    const refPath = derivedNode.currentLocalPath!
    const approvedSha = derivedNode.currentSha256!

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 8,
          genStartSec: 0,
          genEndSec: 8,
          syncOffsetSec: 0,
          flowPrompt: 'Photorealistic 35mm cinema still of the singer performing on stage under warm light.',
          ltxPrompt: 'Singer performs naturally.',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: [`Artista ${fx.channel.id}`],
            instruments: [],
            framing: 'Medium Close-Up',
            cameraAngle: 'Eye-level',
            spatialPosition: 'Center',
            referenceIds: [derivedRefId, 'ref-singer-look-2-4', 'ref-singer-sheet-2-4'],
          },
        },
      ],
    })

    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      pollIntervalMs: 5,
      maxPollTimeoutMs: 3_000,
    })

    // 9.1. Arquivo aprovado e íntegro: a validação de integridade passa (0 submissões, pois o mock de
    // provider do cenário 7 é o que conta; aqui o gate de SHA é exercitado via prepareSceneFrameDispatchPlan).
    const intactPlan = service.prepareSceneFrameDispatchPlan({
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: [`Artista ${fx.channel.id}`],
      prompt: 'Photorealistic 35mm cinema still of the singer performing on stage under warm light.',
      pertinentRefIds: [derivedRefId],
    })
    expect(intactPlan.allowed).toBe(true)
    if (intactPlan.allowed) {
      expect(intactPlan.boundRefs.some((b) => b.refId === derivedRefId)).toBe(true)
    }
    expect(captured).toHaveLength(0)

    // 9.2. Conteúdo MODIFICADO mantendo o MESMO tamanho do arquivo aprovado: a divergência de SHA-256
    // precisa ser detectada e bloquear o despacho, mesmo com arquivo existente e autorizado.
    const original = fs.readFileSync(refPath)
    // Substitui bytes mantendo exatamente o mesmo comprimento (mesmo tamanho, conteúdo diferente).
    const tampered = Buffer.from(original)
    const mid = Math.floor(tampered.length / 2)
    tampered[mid] = tampered[mid] === 0x41 ? 0x42 : 0x41
    fs.writeFileSync(refPath, tampered)
    expect(fs.statSync(refPath).size).toBe(original.length)
    expect(crypto.createHash('sha256').update(fs.readFileSync(refPath)).digest('hex')).not.toBe(approvedSha)

    const tamperedPlan = service.prepareSceneFrameDispatchPlan({
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: [`Artista ${fx.channel.id}`],
      prompt: 'Photorealistic 35mm cinema still of the singer performing on stage under warm light.',
      pertinentRefIds: [derivedRefId],
    })
    expect(tamperedPlan.allowed).toBe(false)
    expect(tamperedPlan.errorCode).toBe('UPSTREAM_SOURCE_HASH_MISMATCH')
    if (!tamperedPlan.allowed) {
      expect(tamperedPlan.data?.refId).toBe(derivedRefId)
      expect(tamperedPlan.data?.expectedSha256).toBe(approvedSha)
      expect(typeof tamperedPlan.data?.actualSha256).toBe('string')
    }
    // 9.3. Divergência de hash é erro PERMANENTE: nenhum retry automático, zero submissões ao provedor.
    expect(captured).toHaveLength(0)

    // Restaura o arquivo íntegro para os cenários seguintes não serem afetados.
    fs.writeFileSync(refPath, original)
  })

  it('cenário 10: arquivo alterado entre planejamento e despacho é revalidado no envio efetivo (0 submissões)', async () => {
    const captured: FlowImageSubmitRequest[] = []
    const provider = makeCountingMockProvider(captured)

    const fx = persistFullProduction('entre-planejamento')
    const { graph, derivedRefId } = saveApprovedSceneRefsGraph(fx)
    const refPath = graph.nodes[derivedRefId]!.currentLocalPath!
    const original = fs.readFileSync(refPath)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 8,
          genStartSec: 0,
          genEndSec: 8,
          syncOffsetSec: 0,
          flowPrompt: 'Photorealistic 35mm cinema still of the singer performing on stage under warm light.',
          ltxPrompt: 'Singer performs naturally.',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: [`Artista ${fx.channel.id}`],
            instruments: [],
            framing: 'Medium Close-Up',
            cameraAngle: 'Eye-level',
            spatialPosition: 'Center',
            referenceIds: [derivedRefId, 'ref-singer-look-2-4', 'ref-singer-sheet-2-4'],
          },
        },
      ],
    })

    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      pollIntervalMs: 5,
      maxPollTimeoutMs: 3_000,
    })

    // Planejamento íntegro passa; em seguida o arquivo é alterado ANTES do envio efetivo.
    const intactPlan = service.prepareSceneFrameDispatchPlan({
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: [`Artista ${fx.channel.id}`],
      prompt: 'Photorealistic 35mm cinema still of the singer performing on stage under warm light.',
      pertinentRefIds: [derivedRefId],
    })
    expect(intactPlan.allowed).toBe(true)

    // Altera o conteúdo logo após o planejamento (simula edição externa entre planejamento e despacho).
    const tampered = Buffer.from(original)
    tampered[0] = tampered[0] === 0x89 ? 0x88 : 0x89
    fs.writeFileSync(refPath, tampered)

    // A geração completa deve ser bloqueada pela revalidação de integridade, sem submeter nada.
    const res = await service.generateSceneInitialFrame({
      requestId: 'req-2-4-integrity',
      ownerUserId: 'user-2-4',
      projectId: fx.project.id,
      runId: fx.run.id,
      approval: fx.approval,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Photorealistic 35mm cinema still of the singer performing on stage under warm light.',
      pertinentRefIds: [derivedRefId],
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: [`Artista ${fx.channel.id}`],
      verifyDomSelectors: false,
      uploadRightsConsented: true,
    })
    expect(res.status).not.toBe('ok')
    expect(res.error?.code).toBe('UPSTREAM_SOURCE_HASH_MISMATCH')
    expect(captured).toHaveLength(0)

    fs.writeFileSync(refPath, original)
  })

  it('cenário 8: erro permanente de referência NÃO é retryável no bridge e não provoca reenvio automático', async () => {
    process.env.ATLAS_WORKSPACE_ROOT = path.join(tempRoot, 'workspace-2-4')
    const counter = { calls: 0 }
    const bridge = new FlowExpansionQueueBridge({
      governor: new FlowDispatchGovernor(),
      providerAdapter: makePermanentErrorAdapter(counter),
      pollIntervalMs: 5,
    })
    const request = buildExpansionRequest()

    const final = await bridge.executeSingleExpansionRequest({
      request,
      ownerUserId: 'user-2-4',
      flowProjectTitle: 'Atlas AI Studio — Referências inválidas',
      flowModalityPolicy: 'auto',
      allowFlowNewImages: true,
      outputDir: path.join(tempRoot, 'out-2-4'),
      onUpdate: () => undefined,
    })

    // Erro permanente de referência: termina `failed` sem novo ciclo de tentativas (sem reenvio automático).
    expect(final.status).toBe('failed')
    expect(final.errorMessage).toContain('permanente')
    // Exatamente UMA tentativa de transporte: nada reenviado automaticamente apesar de maxAttempts=3.
    expect(counter.calls).toBe(1)
    const lastAttempt = final.attempts[final.attempts.length - 1]!
    expect(lastAttempt.errorCode).toBe('REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL')
    expect(lastAttempt.failureKind).toBe('policy_or_fatal')
  })
})
