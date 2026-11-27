import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../db/migrations'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'
import {
  buildBarulhoQueEleFezDependencyGraph,
  checkReferenceGenerationReadiness,
  recordGeneratedReferenceInGraph,
  validateVisualDependencyGraph,
} from '../../../shared/aiStudio/visualDependencyEngine'
import {
  FLOWPILOT_COMPAT_HEADER_NAME,
  FLOWPILOT_COMPAT_HEADER_VALUE,
  PATCHED_INGREDIENT_CHIP_NAME_RE,
  transformFlowPilotModuleSource,
} from './flowPilotSelectorCompatHooks'

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js') as typeof import('sql.js')

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import {
  inspectFlowSessionArbitration,
  resetFlowSessionProbesForTest,
} from '../flow/flowSessionArbitrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import {
  extractImageDimensions,
  FlowReferenceGenerationService,
} from './FlowReferenceGenerationService'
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

function makeTinyPng(width = 1280, height = 720): Buffer {
  // Valid PNG signature + IHDR chunk with exact dimensions + minimal IDAT + IEND
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(width, 0)
  ihdrData.writeUInt32BE(height, 4)
  ihdrData[8] = 8 // bit depth
  ihdrData[9] = 2 // RGB
  const ihdrLen = Buffer.alloc(4)
  ihdrLen.writeUInt32BE(13, 0)
  const ihdrType = Buffer.from('IHDR', 'ascii')
  const ihdrCrc = Buffer.alloc(4)
  const iend = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, iend])
}

async function createIsolatedDb(): Promise<AppDatabase> {
  const SQL = await initSqlJs({
    locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm'),
  })
  const raw = new SQL.Database()
  raw.run(BASE_TABLES)
  const db: AppDatabase = {
    exec(sql: string) {
      raw.run(sql)
    },
    prepare(sql: string) {
      return {
        run(...params: unknown[]) {
          raw.run(sql, params as never[])
        },
        get(...params: unknown[]) {
          const stmt = raw.prepare(sql)
          stmt.bind(params as never[])
          const row = stmt.step() ? (stmt.getAsObject() as Record<string, unknown>) : undefined
          stmt.free()
          return row
        },
        all(...params: unknown[]) {
          const stmt = raw.prepare(sql)
          stmt.bind(params as never[])
          const rows: Record<string, unknown>[] = []
          while (stmt.step()) rows.push(stmt.getAsObject() as Record<string, unknown>)
          stmt.free()
          return rows
        },
      }
    },
    persist() {},
  }
  const migrated = migrateSchema(db)
  expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
  return db
}

describe('PoC-4A Pre-Checks, Visual Dependency Engine & Controlled Real Flow Reference Pipeline', () => {
  beforeEach(async () => {
    resetFlowSessionProbesForTest()
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-poc4a-'))
    activeDb = await createIsolatedDb()
  })

  afterEach(() => {
    resetFlowSessionProbesForTest()
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('separa letra editorial [editStart, editEnd] do vazamento nas margens de geração [genStart, editStart) e (editEnd, genEnd]', () => {
    const summary = planNaturalMusicCuts({
      analysis: {
        duration: 24,
        sampleRate: 48000,
        frameDuration: 0.05,
        energy: Array.from({ length: 480 }, () => 0.12),
        onsets: [2, 10, 11.8, 20],
        silence: [{ start: 10.6, end: 11.6 }],
      },
      masterDurationSec: 24,
      minCutSec: 8,
      maxCutSec: 13,
      generationMarginSec: 1.15,
      captions: [
        { id: 'c1', start: 2.0, end: 10.5, text: 'Verso um exclusivo do primeiro corte' },
        { id: 'c2', start: 11.7, end: 21.0, text: 'Verso dois exclusivo do segundo corte' },
      ],
    })

    expect(summary.coverageGapSec).toBe(0)
    expect(summary.cuts.length).toBeGreaterThanOrEqual(2)
    for (const cut of summary.cuts) {
      expect(cut.editorialLyricExcerpt).toBeDefined()
      expect(cut.generationMarginLyrics.preMarginWindowSec).toEqual([cut.genStartSec, cut.editStartSec])
      expect(cut.generationMarginLyrics.postMarginWindowSec).toEqual([cut.editEndSec, cut.genEndSec])
    }
  })

  it('impõe as 5 cadeias de dependências visuais, bloqueia geração independente da mesma entidade e propaga invalidação sem sobrescrever aprovados', () => {
    const graph = buildBarulhoQueEleFezDependencyGraph({
      projectId: 'proj-1',
      runId: 'run-1',
      permanentSingerAsset: {
        localPath: '/perm/daniel.jpeg',
        sha256: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555ffff66660000111122223333',
        fileSize: 2771221,
      },
      permanentBandAsset: {
        localPath: '/perm/banda.png',
        sha256: 'bbbb2222cccc3333dddd4444eeee5555ffff6666000011112222333344445555',
        fileSize: 2601648,
      },
      storyboardScenes: [
        { sceneId: 'V02', plannedReferences: ['[cantor]', '[cenario_alpendre_a]'] },
        { sceneId: 'V06', plannedReferences: ['[cantor]', '[banda]', '[cenario_salao_b]', '[microfone_salao]'] },
        { sceneId: 'B01', plannedReferences: ['[osvaldo]', '[van_comunitaria]'] },
      ],
    })

    const validation = validateVisualDependencyGraph(graph)
    expect(validation.valid).toBe(true)
    expect(validation.issues).toEqual([])

    // 1. Character Sheet do cantor bloqueado antes de gerar o figurino ref-01-cantor
    const charSheetBefore = checkReferenceGenerationReadiness(graph, 'ref-02-cantor-character-sheet')
    expect(charSheetBefore.ready).toBe(false)
    expect(charSheetBefore.errorCode).toBe('UPSTREAM_NOT_GENERATED')
    expect(charSheetBefore.missingUpstreamRefIds).toEqual(['ref-01-cantor'])

    // 2. Composição coletiva da banda bloqueada antes dos 5 figurinos individuais
    const bandBefore = checkReferenceGenerationReadiness(graph, 'ref-03-banda')
    expect(bandBefore.ready).toBe(false)
    expect(bandBefore.missingUpstreamRefIds).toHaveLength(5)

    // 3. Perspectiva complementar do salão bloqueada antes da arquitetura principal (Setor A)
    const salaoBefore = checkReferenceGenerationReadiness(graph, 'ref-10-cenario-salao-b')
    expect(salaoBefore.ready).toBe(false)
    expect(salaoBefore.missingUpstreamRefIds).toEqual(['ref-09-cenario-alpendre-a'])

    // 4. Figurino narrativo bloqueado antes da identidade do personagem narrativo
    const osvaldoBefore = checkReferenceGenerationReadiness(graph, 'ref-13-osvaldo')
    expect(osvaldoBefore.ready).toBe(false)
    expect(osvaldoBefore.missingUpstreamRefIds).toEqual(['id-narr-osvaldo'])

    // 5. Ref-01-cantor pronto usando identidade permanente real
    const cantorReady = checkReferenceGenerationReadiness(graph, 'ref-01-cantor')
    expect(cantorReady.ready).toBe(true)
    expect(cantorReady.requiredIngredientSources).toHaveLength(1)
    expect(cantorReady.requiredIngredientSources[0]!.sourceRefId).toBe('perm-cantor-daniel')

    // Registrar v1 de ref-01-cantor -> desbloqueia ref-02-cantor-character-sheet exigindo AMBOS (identidade permanente + ref-01-cantor)
    const afterRef1 = recordGeneratedReferenceInGraph(graph, {
      refId: 'ref-01-cantor',
      localPath: '/gen/ref-01-cantor_v1.png',
      relativePath: '04_Referencias/generated/ref-01-cantor_v1.png',
      sha256: '1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff',
      fileSize: 900000,
      mimeType: 'image/png',
      promptUsed: 'Wardrobe prompt',
      sourceOrigins: cantorReady.requiredIngredientSources,
    })

    const charSheetReady = checkReferenceGenerationReadiness(
      afterRef1.nextGraph,
      'ref-02-cantor-character-sheet',
    )
    expect(charSheetReady.ready).toBe(true)
    expect(charSheetReady.requiredIngredientSources.map((s) => s.sourceRefId)).toEqual([
      'perm-cantor-daniel',
      'ref-01-cantor',
    ])

    const afterRef2 = recordGeneratedReferenceInGraph(afterRef1.nextGraph, {
      refId: 'ref-02-cantor-character-sheet',
      localPath: '/gen/ref-02-sheet_v1.png',
      relativePath: '04_Referencias/generated/ref-02-sheet_v1.png',
      sha256: '222233334444555566667777888899990000aaaabbbbccccddddeeeeffff1111',
      fileSize: 950000,
      mimeType: 'image/png',
      promptUsed: 'Character sheet prompt',
      sourceOrigins: charSheetReady.requiredIngredientSources,
    })

    // Simular aprovação humana do Character Sheet v1
    afterRef2.nextGraph.nodes['ref-02-cantor-character-sheet'] = {
      ...afterRef2.nextGraph.nodes['ref-02-cantor-character-sheet']!,
      status: 'approved',
      visuallyApprovedByHuman: true,
      lockedByHuman: true,
    }

    // Atualizar ref-01-cantor para v2 -> deve sinalizar ref-02-cantor-character-sheet e cenas V02/V06 SEM sobrescrever o material aprovado!
    const afterRef1V2 = recordGeneratedReferenceInGraph(afterRef2.nextGraph, {
      refId: 'ref-01-cantor',
      localPath: '/gen/ref-01-cantor_v2.png',
      relativePath: '04_Referencias/generated/ref-01-cantor_v2.png',
      sha256: '9999888877776666555544443333222211110000ffffeeeeddddccccbbbbaaaa',
      fileSize: 910000,
      mimeType: 'image/png',
      promptUsed: 'Wardrobe prompt v2',
      sourceOrigins: cantorReady.requiredIngredientSources,
    })

    expect(afterRef1V2.flaggedDownstreamRefIds).toEqual(['ref-02-cantor-character-sheet'])
    expect(afterRef1V2.flaggedDependentSceneIds).toEqual(['V02', 'V06'])

    const sheetAfterParentUpdate = afterRef1V2.nextGraph.nodes['ref-02-cantor-character-sheet']!
    expect(sheetAfterParentUpdate.status).toBe('approved')
    expect(sheetAfterParentUpdate.lockedByHuman).toBe(true)
    expect(sheetAfterParentUpdate.currentLocalPath).toBe('/gen/ref-02-sheet_v1.png')
    expect(sheetAfterParentUpdate.staleUpstream).toBe(true)
    expect(afterRef1V2.nextGraph.scenes['V02']!.staleUpstream).toBe(true)
    expect(afterRef1V2.nextGraph.scenes['V02']!.approvedMaterialPreserved).toBe(true)

    // Verificar bloqueio contra criação de segunda raiz independente para a mesma pessoa
    const brokenGraph = structuredClone(afterRef1V2.nextGraph)
    brokenGraph.nodes['rogue-daniel'] = {
      ...brokenGraph.nodes['ref-09-cenario-alpendre-a']!,
      refId: 'rogue-daniel',
      entityKey: 'person:daniel_de_jesus',
      upstreamRefIds: [],
    }
    const brokenValidation = validateVisualDependencyGraph(brokenGraph)
    expect(brokenValidation.valid).toBe(false)
    expect(brokenValidation.issues.some((i) => i.code === 'INDEPENDENT_SAME_ENTITY_FORBIDDEN')).toBe(true)
  })

  it('executa fluxo completo da PoC-4A impondo teto de 3 referências, 6 imagens, 20 créditos, US$ 0 RunPod, arbitragem Chrome, consentimento de upload e status pending (locked=false)', async () => {
    const owner = 'user_mathias_authenticated'
    const artistDir = path.join(tempRoot, 'artist')
    const projDir = path.join(tempRoot, 'project')
    fs.mkdirSync(artistDir, { recursive: true })
    ensureAiStudioProjectLayout(projDir)

    const singerPermPath = path.join(artistDir, 'daniel_identidade_permanente_1.jpeg')
    const bandPermPath = path.join(artistDir, 'daniel_banda_permanente_5_integrantes.png')
    fs.writeFileSync(singerPermPath, makeTinyPng(1024, 1024))
    fs.writeFileSync(bandPermPath, makeTinyPng(1280, 720))

    const channel = channelRepository.create({
      name: 'Daniel de Jesus Test',
      channelType: 'music',
      folderPath: artistDir,
    })
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: channel.id,
      stageName: 'Daniel de Jesus',
      basePhotoPaths: [singerPermPath],
      bandMembers: [
        { id: 'bm-1', name: 'Caio', instrument: 'Violão', basePhotoPaths: [bandPermPath] },
      ],
    })

    const project = projectRepository.create({
      name: 'Barulho Que Ele Fez PoC-4A Test',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: projDir,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: project.id,
      channelId: channel.id,
      workspaceFolderPath: projDir,
    })

    let flowBalance = 16195
    let submittedPayloads: Array<Record<string, unknown>> = []
    let uploadRightsResetCount = 0
    let createdProjectVisible = false

    const fakeFlowProvider = {
      id: 'flowpilot' as const,
      kind: 'local_http' as const,
      isMock: false,
      label: 'FlowPilot Fake HTTP',
      async getStatus() {
        return {
          providerId: 'flowpilot' as const,
          kind: 'local_http' as const,
          label: 'FlowPilot',
          isMock: false,
          connected: true,
          authenticated: true,
          message: 'OK',
        }
      },
      async runDoctor() {
        return {
          chromeRunning: true,
          connected: true,
          signedIn: true,
          profileDir: path.join(tempRoot, 'chrome-profile'),
          message: 'Signed in',
          acceptUploadRights: false,
        }
      },
      async capabilities() {
        return {
          providerId: 'flowpilot' as const,
          providerKind: 'local_http' as const,
          providerLabel: 'FlowPilot',
          isMock: false,
          connected: true,
          authenticated: true,
          authHint: 'OK',
          supportsCancelJob: true,
          supportsQueuedCancelOnly: true,
          requiresFlowProjectSelection: true,
          requiresUploadRightsConsent: true,
          acceptUploadRights: false,
          busyWithRunningJob: false,
          chromeRunning: true,
          flowPilotVersion: '0.1.5',
          flowProjects: [],
          credits: { flowBalance: { credits: flowBalance } },
          maxConcurrency: 1,
          maxReferenceImages: 4,
          maxReferenceSizeBytes: 25 * 1024 * 1024,
          supportedReferenceMimeTypes: ['image/png', 'image/jpeg'],
          supportsPriority: false,
          priorities: [],
          directVideo: { supported: true, supportsReferenceImages: true, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
          image: {
            supported: true,
            supportsReferenceImages: true,
            models: [
              {
                id: 'Imagen 3',
                label: 'Imagen 3',
                supportsImage: true,
                supportsVideo: false,
                supportsDirectVideo: false,
                supportsImageToVideo: false,
                supportsReferenceImages: true,
                durations: [],
                aspectRatios: ['16:9'],
                resolutions: [],
                maxImageVariants: 4,
                credits: 2,
              },
            ],
            aspectRatios: ['16:9'],
            maxVariants: 4,
          },
          imageToVideo: { supported: true, models: [], durations: [], aspectRatios: ['16:9'], resolutions: [] },
          discoveredAt: new Date().toISOString(),
          error: null,
        }
      },
      async getCredits() {
        return {
          monthTotal: 0,
          maxCreditsPerJob: 20,
          monthlyCreditLimit: 1000,
          remaining: 1000,
          flowBalance: { credits: flowBalance, readAt: new Date().toISOString() },
        }
      },
      async listFlowProjects() {
        return createdProjectVisible
          ? [{ id: 'flow-proj-isolated-001', name: 'Atlas PoC-4A Isolated — Barulho Que Ele Fez' }]
          : []
      },
      async submitImage(req: Record<string, unknown>) {
        // Durante o submit, o lease da sessão Chrome DEVE estar ativo em 'video_queue'!
        expect(inspectFlowSessionArbitration().owner).toBe('video_queue')
        submittedPayloads.push(req)
        createdProjectVisible = true
        const vars = Number(req.variants ?? 1)
        flowBalance -= 2 * vars
        return {
          externalJobId: `job-ext-${submittedPayloads.length}`,
          acceptedAt: new Date().toISOString(),
        }
      },
      async getJob(externalJobId: string) {
        const idx = Number(externalJobId.split('-').pop() || '1')
        const req = submittedPayloads[idx - 1]!
        const vars = Number(req.variants ?? 1)
        return {
          externalJobId,
          status: 'completed' as const,
          creditsUsed: 2 * vars,
          assets: Array.from({ length: vars }, (_, i) => ({
            id: `media-${externalJobId}-${i}`,
            uri: `/jobs/${externalJobId}/files/${i}`,
            mimeType: 'image/png',
            metadata: {
              flowpilotJobId: externalJobId,
              fileIndex: i,
              mediaId: `media-${externalJobId}-${i}`,
              modelUsed: 'Imagen 3',
            },
          })),
        }
      },
      async downloadAsset(_assetRef: unknown, destPath: string) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        const png = makeTinyPng(1920, 1080)
        fs.writeFileSync(destPath, png)
        return { filePath: destPath, mimeType: 'image/png', fileSize: png.length }
      },
      async cancelJob() {
        return true
      },
      async ensureSafeAcceptUploadRightsFalse() {
        uploadRightsResetCount += 1
        return false
      },
    }

    const service = new FlowReferenceGenerationService({
      provider: fakeFlowProvider as never,
      serviceManager: {
        ensureStarted: async () => ({
          started: false,
          alreadyRunning: true,
          installDir: 'D:\\meus Projetos\\FlowPilot',
          logPath: null,
        }),
        isHealthy: async () => true,
      },
      pollIntervalMs: 10,
    })

    const executor = new AtlasToolsExecutor({ flowRefService: service })
    const authCtx = { authenticatedUserId: owner, authVerified: true }

    // Inicializar grafo de dependências visuais
    const initRes = await executor.execute(
      'init_visual_dependency_graph',
      {
        projectId: project.id,
        requestId: 'req-init-graph-1',
        runId: run.id,
        channelId: channel.id,
      },
      authCtx,
    )
    expect(initRes.status).toBe('ok')

    // Autorizar PoC-4A com limites exatos: 3 refs, 6 imagens, 20 créditos, US$ 0 RunPod
    const authRes = await executor.execute(
      'authorize_paid_reference_stage',
      {
        projectId: project.id,
        requestId: 'req-auth-poc4a-1',
        runId: run.id,
        maxReferences: 3,
        maxGeneratedImages: 6,
        maxFlowCredits: 20,
        maxRunpodUsd: 0,
        allowedReferenceIds: [
          'ref-01-cantor',
          'ref-02-cantor-character-sheet',
          'ref-09-cenario-alpendre-a',
        ],
        allowedTools: ['flow_generate_image'],
        humanAuthorizationNote: 'Autorização controlada PoC-4A',
      },
      authCtx,
    )
    expect(authRes.status).toBe('ok')
    const approvalId = (authRes.data as { approval: { id: string } }).approval.id

    // Bloquear ferramentas fora do escopo (Veo3, LTX, RunPod)
    const blockedVeo = await executor.execute(
      'flow_generate_broll',
      {
        projectId: project.id,
        requestId: 'req-blocked-veo',
        runId: run.id,
        authorizationId: approvalId,
        estimatedCredits: 20,
      },
      authCtx,
    )
    expect(blockedVeo.status).toBe('needs_approval')
    expect(blockedVeo.error?.code).toBe('TOOL_NOT_IN_APPROVAL_SCOPE')

    // Bloquear referência fora das 3 autorizadas
    const blockedRef4 = await executor.execute(
      'flow_generate_image',
      {
        projectId: project.id,
        requestId: 'req-blocked-ref4',
        runId: run.id,
        authorizationId: approvalId,
        referenceId: 'ref-04-rodrigo-guitarra',
        payload: { prompt: 'Photorealistic reference portrait of Rodrigo Lima with guitar.' },
      },
      authCtx,
    )
    expect(blockedRef4.status).toBe('needs_approval')
    expect(blockedRef4.error?.code).toBe('REFERENCE_NOT_AUTHORIZED_IN_STAGE')

    // Bloquear geração fora de ordem do Character Sheet antes do figurino ref-01-cantor
    const outOfOrderSheet = await executor.execute(
      'flow_generate_image',
      {
        projectId: project.id,
        requestId: 'req-sheet-too-early',
        runId: run.id,
        authorizationId: approvalId,
        referenceId: 'ref-02-cantor-character-sheet',
        payload: { prompt: 'Clean photorealistic three-angle turnaround reference sheet of Daniel.' },
      },
      authCtx,
    )
    expect(outOfOrderSheet.status).toBe('conflict')
    expect(outOfOrderSheet.error?.code).toBe('UPSTREAM_NOT_GENERATED')

    // Job 1: ref-01-cantor (usa foto permanente real como ingredient e cria projeto isolado no Flow)
    const job1 = await executor.execute(
      'flow_generate_image',
      {
        projectId: project.id,
        requestId: 'req-job1-cantor',
        runId: run.id,
        authorizationId: approvalId,
        referenceId: 'ref-01-cantor',
        payload: {
          prompt: 'Photorealistic 16:9 medium full-body portrait of Daniel de Jesus in rust-burgundy overshirt.',
          variants: 2,
        },
      },
      authCtx,
    )
    expect(job1.status).toBe('ok')
    expect(job1.jobId).toBe('job-ext-1')
    expect(inspectFlowSessionArbitration().owner).toBe('none')

    const job1Data = job1.data as Record<string, unknown>
    expect(job1Data.flowProjectId).toBe('flow-proj-isolated-001')
    expect((job1Data.uploadedIngredients as Array<{ sourceRefId: string }>).map((i) => i.sourceRefId)).toEqual([
      'perm-cantor-daniel',
    ])
    expect(job1Data.humanApprovalGovernance).toEqual({
      approvalStatus: 'pending',
      locked: false,
      autoApprovedByAi: false,
    })

    // Job 2: ref-02-cantor-character-sheet (envia AMBOS: foto permanente + ref-01-cantor efetivamente gerada e reutiliza flow-proj-isolated-001!)
    const job2 = await executor.execute(
      'flow_generate_image',
      {
        projectId: project.id,
        requestId: 'req-job2-sheet',
        runId: run.id,
        authorizationId: approvalId,
        referenceId: 'ref-02-cantor-character-sheet',
        payload: {
          prompt: 'Clean photorealistic three-angle turnaround reference sheet of Daniel de Jesus.',
          variants: 2,
        },
      },
      authCtx,
    )
    expect(job2.status).toBe('ok')
    expect(submittedPayloads[1]!.flowProjectId).toBe('flow-proj-isolated-001')
    const job2Ings = (job2.data as { uploadedIngredients: Array<{ sourceRefId: string }> }).uploadedIngredients
    expect(job2Ings.map((i) => i.sourceRefId)).toEqual(['perm-cantor-daniel', 'ref-01-cantor'])

    // Job 3: ref-09-cenario-alpendre-a (2 imagens -> total acumulado = 6 imagens, 12 créditos)
    const job3 = await executor.execute(
      'flow_generate_image',
      {
        projectId: project.id,
        requestId: 'req-job3-alpendre',
        runId: run.id,
        authorizationId: approvalId,
        referenceId: 'ref-09-cenario-alpendre-a',
        payload: {
          prompt: 'Photorealistic 16:9 architectural establishing shot of covered Brazilian community house porch.',
          variants: 2,
        },
      },
      authCtx,
    )
    expect(job3.status).toBe('ok')
    expect(job3.cost?.cumulativeReservedCredits).toBe(12)

    // Tentar gerar 7ª imagem (mesmo dentro das 3 referências e com créditos sobrando!) deve ser BLOQUEADO pelo teto de 6 imagens!
    const blocked7thImage = await executor.execute(
      'flow_generate_image',
      {
        projectId: project.id,
        requestId: 'req-job4-over-image-limit',
        runId: run.id,
        authorizationId: approvalId,
        referenceId: 'ref-09-cenario-alpendre-a',
        payload: {
          prompt: 'Photorealistic 16:9 architectural establishing shot retry.',
          variants: 1,
        },
      },
      authCtx,
    )
    expect(blocked7thImage.status).toBe('needs_approval')
    expect(blocked7thImage.error?.code).toBe('MAX_GENERATED_IMAGES_LIMIT_REACHED')

    // Verificar que nenhuma imagem gerada foi auto-aprovada ou travada em flow_images_meta
    const projectImages = flowImagesRegistry
      .listProjectImages(project.id)
      .filter((img) => img.origin === 'video_generated')
    expect(projectImages).toHaveLength(6)
    for (const img of projectImages) {
      expect(img.approvalStatus).toBe('pending')
      expect(img.reusable).toBe(false)
      expect(aiStudioRepository.isReferenceLocked(project.id, img.id)).toBe(false)
      const dims = extractImageDimensions(fs.readFileSync(img.localPath))
      expect(dims).toEqual({ width: 1920, height: 1080, format: 'png' })
      expect(crypto.createHash('sha256').update(fs.readFileSync(img.localPath)).digest('hex')).toHaveLength(64)
    }
    expect(uploadRightsResetCount).toBeGreaterThanOrEqual(3)
  })

  it('corrige em memória a colisão de seletores do FlowPilot v0.1.5 entre addIngredientsButton e ingredientChips', () => {
    expect(PATCHED_INGREDIENT_CHIP_NAME_RE.test('Add ingredients to the prompt box')).toBe(false)
    expect(PATCHED_INGREDIENT_CHIP_NAME_RE.test('Add ingredient')).toBe(false)
    expect(PATCHED_INGREDIENT_CHIP_NAME_RE.test('Remove ingredient')).toBe(true)
    expect(PATCHED_INGREDIENT_CHIP_NAME_RE.test('Character ingredient image')).toBe(true)
    expect(PATCHED_INGREDIENT_CHIP_NAME_RE.test('Remove reference')).toBe(true)

    const patchedSelectors = transformFlowPilotModuleSource(
      'file:///D:/meus%20Projetos/FlowPilot/dist/flow/selectors.js',
      'ingredientChips: { locate: (page) => page.locator("flow-prompt-box").getByRole("button", { name: /ingredient/i }) }',
    )
    expect(patchedSelectors).not.toContain('name: /ingredient/i')
    expect(patchedSelectors).toContain('(?!add\\s+ingredients?\\b)')

    const patchedHttp = transformFlowPilotModuleSource(
      'file:///D:/meus%20Projetos/FlowPilot/dist/server/http.js',
      'res.writeHead(status, { "content-type": "application/json" });',
    )
    expect(patchedHttp).toContain(`"${FLOWPILOT_COMPAT_HEADER_NAME}": "${FLOWPILOT_COMPAT_HEADER_VALUE}"`)
  })
})
