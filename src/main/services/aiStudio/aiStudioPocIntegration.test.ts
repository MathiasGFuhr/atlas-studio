import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../db/migrations'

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

import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { AntigravityService } from '../antigravity/AntigravityService'
import { AtlasMcpStdioServer } from './mcp/atlasMcpStdioServer'
import { executeApprovedAudioCutPlan } from './audioCutExecutionService'
import { loadKnowledgeBundle, PERMANENT_KNOWLEDGE_DOCS } from './knowledgeLoader'
import { ensureAiStudioProjectLayout, inspectProjectLayout } from './projectWorkspaceLayout'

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

describe('AI Studio PoC-1 & PoC-2 Integration (Gate G1 — MCP, Idempotency, Paid Gate, Knowledge & Security)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-aistudio-poc-'))
    activeDb = await createIsolatedDb()
  })

  afterEach(() => {
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('expõe servidor MCP Stdio válido, preserva layout manual, garante idempotência, bloqueia path traversal e exige Approval antes de gastos', async () => {
    const artistDir = path.join(tempRoot, 'artist-daniel')
    const manualProjectDir = path.join(tempRoot, 'manual-project')
    const aiProjectDir = path.join(tempRoot, 'ai-project')
    fs.mkdirSync(artistDir, { recursive: true })
    fs.mkdirSync(manualProjectDir, { recursive: true })
    fs.mkdirSync(aiProjectDir, { recursive: true })

    // Projeto manual existente NÃO ganha pastas 01_Audio..10_Controle automaticamente
    expect(inspectProjectLayout(manualProjectDir).isStructuredAiStudioLayout).toBe(false)

    // Projeto novo do AI Studio recebe a estrutura 01_Audio..10_Controle
    const structured = ensureAiStudioProjectLayout(aiProjectDir)
    expect(structured.isStructuredAiStudioLayout).toBe(true)
    expect(fs.existsSync(structured.subdirs['01_Audio'])).toBe(true)
    expect(fs.existsSync(structured.subdirs['10_Controle'])).toBe(true)

    const artist = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Cantor Gospel Contemporâneo',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#35e58b',
      channelType: 'music',
      active: true,
      folderPath: artistDir,
    })

    const baseFacePhoto = path.join(artistDir, 'daniel_face_base.png')
    fs.writeFileSync(baseFacePhoto, 'fake-png', 'utf8')
    aiStudioRepository.upsertArtistProfile({
      channelId: artist.id,
      stageName: 'Daniel de Jesus',
      facialIdentityNotes: 'Barba curta bem aparada, olhos castanhos',
      basePhotoPaths: [baseFacePhoto],
      bandMembers: [{ id: 'm1', name: 'Lucas', instrument: 'Guitarra', basePhotoPaths: [] }],
      durablePreferences: ['Iluminação cinematográfica quente'],
    })

    const project = projectRepository.create({
      name: 'Quando Tudo Passar',
      projectType: 'music',
      channelId: artist.id,
      projectFolderPath: aiProjectDir,
    })
    projectRepository.update(project.id, { songLyrics: '[Verse 1]\nQuando tudo passar' })

    const run = aiStudioRepository.createRun({
      projectId: project.id,
      channelId: artist.id,
      sunoStyle: 'Worship Cinematic Acoustic, 74 BPM',
      workspaceFolderPath: aiProjectDir,
    })

    const mcp = new AtlasMcpStdioServer()

    // 1. Handshake MCP + tools/list
    const initRes = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    })
    expect((initRes?.result as { serverInfo: { name: string } }).serverInfo.name).toBe(
      'atlas-ai-studio-mcp',
    )

    const listRes = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    })
    const toolNames = ((listRes?.result as { tools: Array<{ name: string }> }).tools ?? []).map(
      (t) => t.name,
    )
    expect(toolNames).toContain('get_project')
    expect(toolNames).toContain('save_creative_concept')
    expect(toolNames).toContain('timeline_apply_patch')
    expect(toolNames).toContain('flow_generate_image')

    // 2. Idempotência real em save_creative_concept (mesmo requestId não duplica conceito!)
    const conceptArgs = {
      projectId: project.id,
      requestId: 'req-concept-001',
      runId: run.id,
      slotIndex: 1,
      title: 'Amanhecer na Serra',
      format: 'cinematic',
      musicalJustification: 'A dinâmica acústica íntima pede progressão de penumbra para luz dourada.',
      summaryScript: 'Cantor caminha ao amanhecer enquanto cenas simbólicas revelam recomeço.',
      locations: ['Estrada serrana com neblina'],
      wardrobeLooks: ['Casaco de lã grafite fosco sobre camiseta terracota'],
      cinematographyLanguage: 'Lentes prime 35mm e 50mm, luz lateral natural',
      artistMovementDirection: 'Passos calmos e respiração contida no verso, abertura no refrão',
      editingStrategy: 'Planos longos na estrofe e cortes na cabeça do compasso no refrão',
      estimatedResources: {
        vocalScenes: 12,
        brollScenes: 16,
        estimatedFlowCredits: 140,
        estimatedGpuMinutes: 35,
      },
    }
    const call1 = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'save_creative_concept', arguments: conceptArgs },
    })
    const env1 = (call1?.result as { structuredContent: { status: string; data: { id: string } } })
      .structuredContent
    expect(env1.status).toBe('ok')

    const call2 = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'save_creative_concept', arguments: conceptArgs },
    })
    const env2 = (call2?.result as { structuredContent: { status: string; data: { id: string } } })
      .structuredContent
    expect(env2.data.id).toBe(env1.data.id)
    expect(aiStudioRepository.listConcepts(run.id)).toHaveLength(1)

    // 3. Bloqueio de path traversal em save_control_artifact
    const traversalCall = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'save_control_artifact',
        arguments: {
          projectId: project.id,
          requestId: 'req-traversal-1',
          subdir: '10_Controle',
          fileName: '../escape.json',
          payload: { hacked: true },
        },
      },
    })
    const traversalEnv = (traversalCall?.result as { structuredContent: { status: string } })
      .structuredContent
    expect(traversalEnv.status).toBe('fatal_error')

    // 4. Trava de referência (lock_reference)
    const refImgPath = path.join(aiProjectDir, '04_Referencias', 'cantor_sheet.png')
    fs.writeFileSync(refImgPath, 'fake-png-data', 'utf8')
    const registeredRef = flowImagesRegistry.registerImage({
      projectId: project.id,
      localPath: refImgPath,
      name: '[cantor] Character Sheet',
      tagKey: 'cantor',
      type: 'cantor',
    })
    const lockCall = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'lock_reference',
        arguments: {
          projectId: project.id,
          requestId: 'req-lock-1',
          referenceId: registeredRef.id,
          locked: true,
        },
      },
    })
    expect((lockCall?.result as { structuredContent: { status: string } }).structuredContent.status).toBe('ok')
    expect(aiStudioRepository.isReferenceLocked(project.id, registeredRef.id)).toBe(true)

    // 5. Gate estrito de gastos externos (flow_generate_image sem autorização -> needs_approval)
    const unauthFlow = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'flow_generate_image',
        arguments: {
          projectId: project.id,
          requestId: 'req-paid-no-auth',
          runId: run.id,
          estimatedCredits: 20,
        },
      },
    })
    const unauthEnv = (
      unauthFlow?.result as { structuredContent: { status: string; error?: { code: string } } }
    ).structuredContent
    expect(unauthEnv.status).toBe('needs_approval')
    expect(unauthEnv.error?.code).toBe('AUTHORIZATION_REQUIRED')

    // Autorização com teto de 50 créditos bloqueia pedido de 80 créditos, mas aceita pedido de 20 créditos
    const approval = aiStudioRepository.createApproval({
      runId: run.id,
      projectId: project.id,
      conceptId: env1.data.id,
      scope: 'paid_generation',
      allowPaidGeneration: true,
      maxFlowCredits: 50,
      maxRunpodUsd: 1.5,
      allowedTools: ['flow_generate_image'],
    })

    const overBudget = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'flow_generate_image',
        arguments: {
          projectId: project.id,
          requestId: 'req-paid-over',
          runId: run.id,
          authorizationId: approval.id,
          estimatedCredits: 80,
        },
      },
    })
    expect(
      (overBudget?.result as { structuredContent: { error?: { code: string } } }).structuredContent
        .error?.code,
    ).toBe('BUDGET_CREDITS_EXCEEDED')

    const withinBudget = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'flow_generate_image',
        arguments: {
          projectId: project.id,
          requestId: 'req-paid-ok',
          runId: run.id,
          authorizationId: approval.id,
          estimatedCredits: 20,
        },
      },
    })
    expect(
      (withinBudget?.result as { structuredContent: { status: string } }).structuredContent.status,
    ).toBe('accepted')

    // 6. Controle otimista de versão na timeline (conflito quando usuário edita manualmente!)
    const edProj = editorRepository.createProject({
      name: 'Quando Tudo Passar',
      aspect: '16:9',
      musicProjectId: project.id,
      channelId: artist.id,
    })
    const assetV1 = editorRepository.createAsset({
      projectId: edProj.id,
      kind: 'video',
      origin: 'lipsync',
      name: '1.mp4',
      sourcePath: refImgPath,
      duration: 8,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
    })

    const patchOk = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'timeline_apply_patch',
        arguments: {
          projectId: project.id,
          requestId: 'req-patch-v1',
          editorProjectId: edProj.id,
          expectedVersion: 1,
          reason: 'Inserir cena vocal 1 sincronizada',
          operations: [
            {
              op: 'place_synced_vocal_clip',
              assetId: assetV1.id,
              editStart: 0,
              editEnd: 6,
              syncOffsetSec: 1,
              lockClip: false,
            },
          ],
        },
      },
    })
    expect(
      (patchOk?.result as { structuredContent: { status: string; data: { newVersion: number } } })
        .structuredContent.data.newVersion,
    ).toBe(2)

    // Tentar aplicar outro patch ainda informando expectedVersion: 1 retorna status 'conflict'!
    const patchStale = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'timeline_apply_patch',
        arguments: {
          projectId: project.id,
          requestId: 'req-patch-stale',
          editorProjectId: edProj.id,
          expectedVersion: 1,
          reason: 'Patch obsoleto',
          operations: [
            {
              op: 'place_synced_vocal_clip',
              assetId: assetV1.id,
              editStart: 0,
              editEnd: 5,
              syncOffsetSec: 0,
              lockClip: false,
            },
          ],
        },
      },
    })
    expect(
      (patchStale?.result as { structuredContent: { status: string; error?: { code: string } } })
        .structuredContent.status,
    ).toBe('conflict')
  })

  it('carrega os 8 documentos permanentes com progressive disclosure e bloqueia diretórios inseguros no AntigravityService', async () => {
    const conceptBundle = loadKnowledgeBundle('concept_direction')
    expect(conceptBundle.documents.map((d) => d.name)).toEqual([
      'MASTER_DIRECTOR.md',
      'RESEARCH_PROTOCOL.md',
      'CREATIVE_DIRECTION.md',
    ])
    expect(conceptBundle.bundleHash.length).toBeGreaterThanOrEqual(16)

    const fullBundle = loadKnowledgeBundle('full_audit')
    expect(fullBundle.documents).toHaveLength(PERMANENT_KNOWLEDGE_DOCS.length)

    const agy = new AntigravityService()
    await expect(
      agy.runAiStudioStructuredStep({
        schemaFile: 'test.json',
        schema: { type: 'object' },
        prompt: 'teste',
        invalidMessage: 'erro',
        allowedProjectRoot: os.homedir(),
        inspectSubdirs: ['Desktop'],
      }),
    ).rejects.toThrow(/Diretório raiz do usuário não pode ser exposto/i)

    await expect(
      agy.runAiStudioStructuredStep({
        schemaFile: 'test.json',
        schema: { type: 'object' },
        prompt: 'teste',
        invalidMessage: 'erro',
        allowedProjectRoot: path.join(tempRoot, 'proj'),
        inspectSubdirs: ['../../outside'],
      }),
    ).rejects.toThrow(/fora do escopo do projeto bloqueado/i)
  })

  it('opera transporte Stdio real (PassThrough framing) e materializa plano de cortes com syncOffsetSec em 01_Audio', async () => {
    const mcp = new AtlasMcpStdioServer()
    const input = new PassThrough()
    const output = new PassThrough()
    const receivedLines: string[] = []
    let outBuf = ''
    output.on('data', (chunk: Buffer | string) => {
      outBuf += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      let idx = outBuf.indexOf('\n')
      while (idx >= 0) {
        const line = outBuf.slice(0, idx).trim()
        outBuf = outBuf.slice(idx + 1)
        idx = outBuf.indexOf('\n')
        if (line) receivedLines.push(line)
      }
    })

    const detach = mcp.attachStreams(input, output)
    try {
      // Envia fragmentos parciais + notificação sem id + ping com id
      const initHalf1 = '{"jsonrpc":"2.0","id":"init-1",'
      const initHalf2 = '"method":"initialize","params":{"protocolVersion":"2025-03-26"}}\n'
      const notif = '{"jsonrpc":"2.0","method":"notifications/initialized"}\n'
      const ping = '{"jsonrpc":"2.0","id":"ping-1","method":"ping"}\n'

      input.write(initHalf1)
      input.write(initHalf2 + notif + ping)

      await vi.waitFor(() => {
        expect(receivedLines.length).toBe(2)
      })

      const parsed = receivedLines.map((l) => JSON.parse(l) as { id: string; result?: unknown })
      expect(parsed.map((p) => p.id)).toEqual(['init-1', 'ping-1'])
    } finally {
      detach()
    }

    // Materialização de cortes aprovados em 01_Audio + cuts-manifest.json
    const aiProjectDir = path.join(tempRoot, 'ai-cuts-project')
    const exportedCalls: Array<{ start: number; end: number; targetPath: string }> = []
    const planResult = await executeApprovedAudioCutPlan({
      projectRootDir: aiProjectDir,
      trackId: 'track-001',
      cuts: [
        {
          sceneNumber: 1,
          kind: 'instrumental',
          sectionLabel: 'Intro',
          lyricText: '',
          editStart: 0,
          editEnd: 4.5,
          genStart: 0,
          genEnd: 4.5,
          syncOffsetSec: 0,
          reason: 'Intro instrumental',
        },
        {
          sceneNumber: 2,
          kind: 'vocal',
          sectionLabel: 'Verse 1',
          lyricText: 'Quando tudo passar',
          editStart: 4.5,
          editEnd: 9.5,
          genStart: 4.15,
          genEnd: 9.9,
          syncOffsetSec: 0.35,
          reason: 'Frase vocal com respiro natural',
        },
      ],
      exportSegmentFn: async (_id, start, end, targetPath) => {
        fs.writeFileSync(targetPath, `audio:${start}-${end}`, 'utf8')
        exportedCalls.push({ start, end, targetPath })
        return targetPath
      },
    })

    expect(planResult.manifestRelativePath).toBe('01_Audio/cuts-manifest.json')
    expect(exportedCalls).toHaveLength(2)
    expect(exportedCalls[1].start).toBe(4.15)
    expect(exportedCalls[1].end).toBe(9.9)
    expect(planResult.cuts[1].syncOffsetSec).toBe(0.35)
    expect(planResult.cuts[1].relativeAudioPath).toBe('01_Audio/02_scene_02_gen.mp3')
    expect(fs.existsSync(path.join(aiProjectDir, '01_Audio', 'cuts-manifest.json'))).toBe(true)
  })

  it('garante persistência real após reinicialização em disco, ledger cumulativo anti-duplicação e isolamento Personal Intelligence (v59)', async () => {
    const dbDiskFile = path.join(tempRoot, 'cold-restart-test.db')
    const SQL = await initSqlJs({
      locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm'),
    })

    // Sessão 1: cria banco em disco, grava app_settings interno + memórias de dois usuários/artistas + reserva de orçamento
    const raw1 = new SQL.Database()
    raw1.run(BASE_TABLES)
    const wrapRaw = (raw: InstanceType<typeof SQL.Database>): AppDatabase => ({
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
      persist() {
        fs.writeFileSync(dbDiskFile, Buffer.from(raw.export()))
      },
    })

    activeDb = wrapRaw(raw1)
    migrateSchema(activeDb, { dbFilePath: dbDiskFile })
    activeDb
      .prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)')
      .run('flow_bridge_token', 'raw_internal_secret_tok_24')

    const chDaniel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Country Gospel',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#35e58b',
      channelType: 'music',
      active: true,
    })
    const chMaggie = channelRepository.create({
      name: 'Maggie Holloway',
      description: 'Americana Country',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#35e58b',
      channelType: 'music',
      active: true,
    })

    const proj = projectRepository.create({
      name: 'Barulho Que Ele Fez',
      projectType: 'music',
      channelId: chDaniel.id,
      projectFolderPath: path.join(tempRoot, 'proj-barulho'),
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user_alpha',
      projectId: proj.id,
      channelId: chDaniel.id,
      sunoStyle: 'Brazilian roots country gospel, 72 BPM',
      userCreativeNotes: 'Sem clichês de palco com fumaça',
    })

    // Memória isolada por usuário e por artista
    const memAlphaDaniel = aiStudioRepository.recordMemoryItem({
      ownerUserId: 'user_alpha',
      scope: 'artist',
      channelId: chDaniel.id,
      category: 'wardrobe',
      memoryKey: 'gola_tatuagem_cruz',
      memoryValue: { rule: 'Manter gola afastada da cruz no lado esquerdo do pescoço' },
      status: 'candidate',
    })
    aiStudioRepository.recordMemoryItem({
      ownerUserId: 'user_alpha',
      scope: 'artist',
      channelId: chMaggie.id,
      category: 'wardrobe',
      memoryKey: 'maggie_boots',
      memoryValue: { rule: 'Botas western femininas caramelo' },
      status: 'confirmed',
    })
    aiStudioRepository.recordMemoryItem({
      ownerUserId: 'user_beta',
      scope: 'user',
      category: 'editing',
      memoryKey: 'beta_private_pref',
      memoryValue: { secret: 'Somente user_beta pode ver' },
      status: 'confirmed',
    })

    // Revisão humana confirma memória de Daniel
    aiStudioRepository.reviewMemoryItem({
      ownerUserId: 'user_alpha',
      memoryId: memAlphaDaniel.id,
      decision: 'confirmed',
    })

    activeDb.persist()
    raw1.close()
    activeDb = null

    // Sessão 2 (Cold Restart): reabre um novo SQL.Database exclusivamente dos bytes salvos no disco!
    const diskBytes = fs.readFileSync(dbDiskFile)
    const raw2 = new SQL.Database(diskBytes)
    activeDb = wrapRaw(raw2)

    // Verifica que backup automático pode ser disparado quando há arquivo em disco
    const tokRow = activeDb
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get('flow_bridge_token') as { value: string } | undefined
    expect(tokRow?.value).toBe('raw_internal_secret_tok_24')

    // Isolamento estrito entre user_alpha e user_beta, e entre Daniel e Maggie
    const alphaDanielMemories = aiStudioRepository.listMemoryItems({
      ownerUserId: 'user_alpha',
      channelId: chDaniel.id,
      includeCandidates: false,
    })
    expect(alphaDanielMemories.map((m) => m.memoryKey)).toEqual(['gola_tatuagem_cruz'])

    const betaLeakCheck = aiStudioRepository.listMemoryItems({
      ownerUserId: 'user_alpha',
    })
    expect(betaLeakCheck.some((m) => m.memoryKey === 'beta_private_pref')).toBe(false)

    // Exclusão auditável de aprendizado pelo usuário
    aiStudioRepository.reviewMemoryItem({
      ownerUserId: 'user_alpha',
      memoryId: memAlphaDaniel.id,
      decision: 'deleted',
    })
    expect(
      aiStudioRepository.listMemoryItems({
        ownerUserId: 'user_alpha',
        channelId: chDaniel.id,
      }),
    ).toHaveLength(0)

    // Proteção contra gastos cumulativos concorrentes e falhas durante geração externa
    const mcp = new AtlasMcpStdioServer()
    const approval = aiStudioRepository.createApproval({
      ownerUserId: 'user_alpha',
      runId: run.id,
      projectId: proj.id,
      scope: 'paid_generation',
      allowPaidGeneration: true,
      maxFlowCredits: 50,
      maxRunpodUsd: 1.0,
      allowedTools: ['flow_generate_image'],
    })

    // 1ª chamada: 20 créditos (acumulado = 20 <= 50 -> accepted)
    const g1 = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 'g1',
      method: 'tools/call',
      params: {
        name: 'flow_generate_image',
        arguments: {
          projectId: proj.id,
          ownerUserId: 'user_alpha',
          requestId: 'req-ledger-1',
          runId: run.id,
          sceneNumber: 1,
          authorizationId: approval.id,
          estimatedCredits: 20,
          mockMode: true,
        },
      },
    })
    expect(
      (g1?.result as { structuredContent: { status: string } }).structuredContent.status,
    ).toBe('accepted')

    // 2ª chamada: 20 créditos com falha de transporte pós-disparo (acumulado = 40 <= 50 -> fica uncertain_needs_reconciliation)
    const g2Timeout = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 'g2',
      method: 'tools/call',
      params: {
        name: 'flow_generate_image',
        arguments: {
          projectId: proj.id,
          ownerUserId: 'user_alpha',
          requestId: 'req-ledger-2-timeout',
          runId: run.id,
          sceneNumber: 2,
          authorizationId: approval.id,
          estimatedCredits: 20,
          mockMode: true,
          simulateTransportTimeoutAfterDispatch: true,
        },
      },
    })
    expect(
      (g2Timeout?.result as { structuredContent: { error?: { code: string } } }).structuredContent
        .error?.code,
    ).toBe('TRANSPORT_TIMEOUT_RECONCILE_FIRST')

    // Reenvio cego da cena 2 com novo requestId é BLOQUEADO até reconciliar!
    const g2BlindRetry = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 'g2-retry',
      method: 'tools/call',
      params: {
        name: 'flow_generate_image',
        arguments: {
          projectId: proj.id,
          ownerUserId: 'user_alpha',
          requestId: 'req-ledger-2-blind-retry',
          runId: run.id,
          sceneNumber: 2,
          authorizationId: approval.id,
          estimatedCredits: 20,
          mockMode: true,
        },
      },
    })
    expect(
      (g2BlindRetry?.result as { structuredContent: { error?: { code: string } } })
        .structuredContent.error?.code,
    ).toBe('UNCERTAIN_REMOTE_JOB_NEEDS_RECONCILIATION')

    // 3ª chamada em outra cena (cena 3) pedindo 20 créditos estoura o teto acumulado (20 + 20 incertos + 20 = 60 > 50)!
    const g3OverCumulative = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 'g3',
      method: 'tools/call',
      params: {
        name: 'flow_generate_image',
        arguments: {
          projectId: proj.id,
          ownerUserId: 'user_alpha',
          requestId: 'req-ledger-3-over',
          runId: run.id,
          sceneNumber: 3,
          authorizationId: approval.id,
          estimatedCredits: 20,
          mockMode: true,
        },
      },
    })
    expect(
      (g3OverCumulative?.result as { structuredContent: { error?: { code: string } } })
        .structuredContent.error?.code,
    ).toBe('BUDGET_CREDITS_EXCEEDED')

    // Reconcilia req-ledger-2-timeout confirmando que nunca chegou ao provedor -> libera os 20 créditos reservados!
    const recon = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 'recon-1',
      method: 'tools/call',
      params: {
        name: 'reconcile_external_job',
        arguments: {
          projectId: proj.id,
          ownerUserId: 'user_alpha',
          requestId: 'req-reconcile-2',
          targetRequestId: 'req-ledger-2-timeout',
          providerOutcome: 'never_received_by_provider',
        },
      },
    })
    expect(
      (recon?.result as { structuredContent: { status: string } }).structuredContent.status,
    ).toBe('ok')

    // Agora a cena 2 pode ser enviada com segurança (acumulado volta a ser 20 + 20 = 40 <= 50)!
    const g2SafeRetry = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 'g2-safe',
      method: 'tools/call',
      params: {
        name: 'flow_generate_image',
        arguments: {
          projectId: proj.id,
          ownerUserId: 'user_alpha',
          requestId: 'req-ledger-2-safe-after-recon',
          runId: run.id,
          sceneNumber: 2,
          authorizationId: approval.id,
          estimatedCredits: 20,
          mockMode: true,
        },
      },
    })
    expect(
      (g2SafeRetry?.result as { structuredContent: { status: string } }).structuredContent.status,
    ).toBe('accepted')

    raw2.close()
  })
})
