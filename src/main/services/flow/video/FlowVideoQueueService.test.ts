import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../../db/database'
import { migrateSchema } from '../../../db/migrations'

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js') as typeof import('sql.js')

let activeDb: AppDatabase | null = null

vi.mock('../../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
}))

vi.mock('../../../paths', () => ({
  getUserDataPath: () => os.tmpdir(),
}))

import { projectRepository } from '../../../repositories/projectRepository'
import { flowStudioRepository } from '../../../repositories/flowStudioRepository'
import { flowVideoRepository } from '../../../repositories/flowVideoRepository'
import { flowImagesRegistry } from '../../../repositories/flowImagesRegistry'
import { FlowVideoQueueService } from './FlowVideoQueueService'
import { McpFlowProvider, isLoopbackHttpUrl } from './McpFlowProvider'
import { MockFlowProvider } from './MockFlowProvider'
import { FlowPilotHttpProvider } from './FlowPilotHttpProvider'
import { FlowAssetDownloadService } from './FlowAssetDownloadService'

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
  CREATE TABLE IF NOT EXISTS music_tracks (
    id TEXT PRIMARY KEY, project_id TEXT, channel_id TEXT, name TEXT NOT NULL,
    original_path TEXT NOT NULL, preview_path TEXT NOT NULL, duration REAL NOT NULL DEFAULT 0,
    cut_mode TEXT NOT NULL DEFAULT 'automatico', cuts_json TEXT NOT NULL DEFAULT '[]',
    captions_json TEXT NOT NULL DEFAULT '[]', captions_language TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS quick_prompts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'custom',
    text TEXT NOT NULL, tab_id TEXT, project_id TEXT, is_public INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
`

async function createTestDb(): Promise<AppDatabase> {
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
  migrateSchema(db)
  return db
}

async function waitUntil(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 40))
  }
  throw new Error('Timeout waiting for condition in FlowVideoQueueService test')
}

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('FlowVideoQueueService + FlowProvider integration', () => {
  let outRoot: string
  let projectDir: string
  let service: FlowVideoQueueService
  let mockProvider: MockFlowProvider

  beforeEach(async () => {
    activeDb = await createTestDb()
    outRoot = makeTempDir('atlas-flow-out-')
    projectDir = makeTempDir('atlas-flow-proj-')
    mockProvider = new MockFlowProvider({ delayMs: 15, skipFfmpeg: true })
    service = new FlowVideoQueueService({
      mockDelayMs: 15,
      baseOutputRoot: outRoot,
      mockProvider,
    })
    await service.updateProviderConfig({ activeProviderId: 'mock' })
  })

  afterEach(() => {
    service.stop()
    activeDb = null
    while (tempDirs.length > 0) {
      try {
        fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
    }
  })

  it('executa lote misto [imagem+animar, vídeo direto, imagem+animar] sem misturar resultados entre cenas', async () => {
    const project = projectRepository.create({
      name: 'Projeto Clipe Misto',
      projectType: 'music',
      projectFolderPath: projectDir,
    })
    const refCantor = path.join(projectDir, 'cantor.png')
    const refBanda = path.join(projectDir, 'banda.png')
    fs.writeFileSync(refCantor, Buffer.from('cantor-png'))
    fs.writeFileSync(refBanda, Buffer.from('banda-png'))

    flowStudioRepository.upsertTag({
      projectId: project.id,
      name: 'cantor',
      imagePaths: [refCantor],
    })
    flowStudioRepository.upsertTag({
      projectId: project.id,
      name: 'banda',
      imagePaths: [refBanda],
    })

    const batch = service.createBatch({
      projectId: project.id,
      title: 'Lote Misto Teste',
      mode: 'mixed',
      approvalPolicy: 'auto_first_valid',
      concurrency: 1,
    })

    service.importScenes(batch.id, [
      { sceneNumber: 1, mode: 'image_then_animate', imagePrompt: '[cantor] no palco', motionPrompt: 'Zoom lento' },
      { sceneNumber: 2, mode: 'direct_video', videoPrompt: '[banda] tocando ao vivo' },
      { sceneNumber: 3, mode: 'image_then_animate', imagePrompt: '[cantor] em close', motionPrompt: 'Olhar para câmera' },
    ])

    await service.startBatch(batch.id, { confirmedPaidRun: true })

    await waitUntil(() => {
      const latest = flowVideoRepository.getBatch(batch.id)!
      return latest.scenes.every((s) => s.status === 'completed')
    })

    const finalBatch = flowVideoRepository.getBatch(batch.id)!
    const [s1, s2, s3] = finalBatch.scenes

    expect(s1!.assets.some((a) => a.kind === 'generated_image')).toBe(true)
    expect(s1!.assets.some((a) => a.kind === 'animated_video')).toBe(true)
    expect(s1!.assets.every((a) => a.sceneId === s1!.id && a.filePath.includes('cena-01'))).toBe(true)

    expect(s2!.assets.some((a) => a.kind === 'generated_image')).toBe(false)
    expect(s2!.assets.some((a) => a.kind === 'direct_video')).toBe(true)
    expect(s2!.assets.every((a) => a.sceneId === s2!.id && a.filePath.includes('cena-02'))).toBe(true)

    expect(s3!.assets.some((a) => a.kind === 'generated_image')).toBe(true)
    expect(s3!.assets.some((a) => a.kind === 'animated_video')).toBe(true)
    expect(s3!.assets.every((a) => a.sceneId === s3!.id && a.filePath.includes('cena-03'))).toBe(true)

    // Exportação do lote com arquivos e metadados separados
    const exportDir = makeTempDir('atlas-flow-export-')
    const exported = service.exportBatchToFolder(batch.id, exportDir, true)
    expect(exported.exportedFiles.length).toBeGreaterThanOrEqual(6)
    expect(fs.existsSync(path.join(exportDir, 'cena-02-prompts.json'))).toBe(true)
    expect(exported.exportedFiles).toContain(path.join(exportDir, '1.png'))
    expect(exported.exportedFiles).toContain(path.join(exportDir, 'videos', '2.mp4'))

    const assetIds = [s1!.selectedImageAssetId!, s2!.selectedVideoAssetId!]
    const options = await service.getAssetDownloadOptions(assetIds)
    expect(options.items.map((item) => item.destinationFolder)).toEqual([projectDir, path.join(projectDir, 'videos')])
    const request = { assetIds, imageQuality: 'saved' as const, videoQuality: 'saved' as const }
    const downloaded = await service.downloadProjectAssets(request)
    expect(downloaded.exportedFiles).toEqual([path.join(projectDir, '1.png'), path.join(projectDir, 'videos', '2.mp4')])
    const originalBytes = fs.readFileSync(downloaded.exportedFiles[0]!)
    await expect(service.downloadProjectAssets(request)).rejects.toThrow('Confirme a substituição')
    await service.downloadProjectAssets({ ...request, replaceExisting: true })
    expect(fs.readFileSync(downloaded.exportedFiles[0]!)).toEqual(originalBytes)
    expect(fs.readdirSync(path.join(projectDir, 'flow-videos', 'download-backups'))).toHaveLength(2)
    expect(fs.existsSync(s1!.assets.find((a) => a.id === assetIds[0])!.filePath)).toBe(true)
  })

  it('baixa 8K do Flow somente quando elegível e rejeita retorno com dimensão menor', async () => {
    const project = projectRepository.create({ name: 'Resolução', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'image_only', concurrency: 1 })
    service.importScenes(batch.id, Array.from({ length: 7 }, (_, index) => ({ sceneNumber: index + 1, mode: 'image_only' as const, imagePrompt: 'Cena de teste' })))
    const scene = flowVideoRepository.getBatch(batch.id)!.scenes[6]!
    const job = flowVideoRepository.createJob({ batchId: batch.id, sceneId: scene.id, projectId: project.id, step: 'image', idempotencyKey: 'download-resolution-test', providerId: 'flowpilot', isMock: false, requestPayload: {}, refsSnapshot: [] })
    // Cabeçalho PNG sintético para exercitar a detecção de dimensões sem gerar mídia real.
    const png = (width: number, height: number) => {
      const bytes = Buffer.alloc(32)
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes)
      bytes.writeUInt32BE(width, 16)
      bytes.writeUInt32BE(height, 20)
      return bytes
    }
    const source = path.join(outRoot, 'native.png')
    fs.writeFileSync(source, png(2048, 1152))
    const asset = flowVideoRepository.createAsset({ projectId: project.id, batchId: batch.id, sceneId: scene.id, jobId: job.id, kind: 'generated_image', filePath: source, mimeType: 'image/png', fileSize: 32, isMock: false, metadata: { mediaId: 'media-7', flowProjectId: 'flow-project', modelUsed: 'Nano Banana 3', nativeWidth: 2048, nativeHeight: 1152 } })
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'test' }))
    vi.spyOn(provider, 'getCredits').mockResolvedValue(null)
    const plan = vi.spyOn(provider, 'getKnownAccountPlanName').mockReturnValue('Google AI Ultra')
    const download = vi.spyOn(provider, 'downloadExistingMedia').mockImplementation(async (_id, _project, dest) => {
      fs.writeFileSync(dest, png(2048, 1152))
      return { filePath: dest, mimeType: 'image/png', fileSize: 32 }
    })
    const exporter = new FlowAssetDownloadService(provider)
    const req = { assetIds: [asset.id], imageQuality: '8k' as const, videoQuality: 'saved' as const }
    expect((await exporter.getOptions([asset.id])).items[0]!.choices.map((c) => c.quality)).toContain('8k')
    await expect(exporter.download(req)).rejects.toThrow('O Flow não retornou 8K')
    expect(download).toHaveBeenCalledWith('media-7', 'flow-project', expect.any(String), '8k', { timeoutMs: 600_000 })
    expect(fs.existsSync(path.join(projectDir, '7.png'))).toBe(false)
    download.mockImplementation(async (_id, _project, dest) => {
      fs.writeFileSync(dest, png(8192, 4608))
      return { filePath: dest, mimeType: 'image/png', fileSize: 32 }
    })
    expect((await exporter.download(req)).exportedFiles).toEqual([path.join(projectDir, '7.png')])
    expect(fs.readFileSync(source)).toEqual(png(2048, 1152))
    plan.mockReturnValue('Google AI Pro')
    expect((await exporter.getOptions([asset.id])).items[0]!.choices.map((c) => c.quality)).not.toContain('8k')
    await expect(exporter.download({ ...req, replaceExisting: true })).rejects.toThrow('Resolução indisponível')
  })

  it('mantém três imagens em voo e repõe a vaga assim que uma termina, inclusive em lote antigo de concorrência 1', async () => {
    const project = projectRepository.create({
      name: 'Projeto Fila de Imagens', projectType: 'music', projectFolderPath: projectDir,
    })
    const batch = service.createBatch({ projectId: project.id, mode: 'image_only', concurrency: 1 })
    service.importScenes(batch.id, Array.from({ length: 6 }, (_, i) => ({
      sceneNumber: i + 1, mode: 'image_only' as const, imagePrompt: `Imagem ${i + 1}`,
    })))
    const submitted = new Map<number, string>()
    const released = new Set<string>()
    const originalSubmit = mockProvider.submitImage.bind(mockProvider)
    const originalGetJob = mockProvider.getJob.bind(mockProvider)
    vi.spyOn(mockProvider, 'submitImage').mockImplementation(async (req) => {
      const result = await originalSubmit(req)
      submitted.set(req.sceneNumber, result.externalJobId)
      return result
    })
    vi.spyOn(mockProvider, 'getJob').mockImplementation(async (externalJobId) => {
      if (!released.has(externalJobId)) return { externalJobId, status: 'running' }
      return originalGetJob(externalJobId)
    })
    const statuses = () => flowVideoRepository.getBatch(batch.id)!.scenes.map((scene) => scene.status)

    await service.startBatch(batch.id, { confirmedPaidRun: true })
    await waitUntil(() => submitted.size === 3)
    expect([...submitted.keys()]).toEqual([1, 2, 3])
    expect(statuses()).toEqual(['generating_image', 'generating_image', 'generating_image', 'queued', 'queued', 'queued'])

    // Cena 2 termina antes da 1 e da 3: a 4 entra imediatamente, sem esperar fechar o trio.
    released.add(submitted.get(2)!)
    await waitUntil(() => submitted.size === 4)
    expect(statuses()).toEqual(['generating_image', 'completed', 'generating_image', 'generating_image', 'queued', 'queued'])

    released.add(submitted.get(1)!)
    await waitUntil(() => submitted.size === 5)
    expect(statuses()).toEqual(['completed', 'completed', 'generating_image', 'generating_image', 'generating_image', 'queued'])

    // Pausar não interrompe imagens em andamento, mas impede que a sexta entre na vaga livre.
    service.pauseBatch(batch.id)
    released.add(submitted.get(3)!)
    await waitUntil(() => statuses()[2] === 'completed')
    expect(submitted.size).toBe(5)
    expect(statuses()[5]).toBe('paused')
    await service.resumeBatch(batch.id)
    await waitUntil(() => submitted.size === 6)
    expect(statuses()[5]).toBe('generating_image')

    for (const id of submitted.values()) released.add(id)
    await waitUntil(() => flowVideoRepository.getBatch(batch.id)!.status === 'completed')
    const finished = flowVideoRepository.getBatch(batch.id)!
    expect(finished.concurrency).toBe(1)
    expect(finished.scenes.every((scene) => scene.status === 'completed' && scene.jobs.length === 1 && scene.assets.length === 1)).toBe(true)
  })

  it('em aprovação manual nunca anima imagem não aprovada e só avança após decisão do usuário', async () => {
    const project = projectRepository.create({
      name: 'Projeto Manual',
      projectType: 'music',
      projectFolderPath: projectDir,
    })

    const batch = service.createBatch({
      projectId: project.id,
      title: 'Lote Manual',
      mode: 'image_then_animate',
      approvalPolicy: 'manual',
      batchWaitPolicy: 'wait_batch',
    })
    service.importScenes(batch.id, [
      { sceneNumber: 1, mode: 'image_then_animate', imagePrompt: 'Cena 1 img', motionPrompt: 'Cena 1 anim' },
      { sceneNumber: 2, mode: 'image_then_animate', imagePrompt: 'Cena 2 img', motionPrompt: 'Cena 2 anim' },
    ])

    await service.startBatch(batch.id, { confirmedPaidRun: true })

    await waitUntil(() => {
      const b = flowVideoRepository.getBatch(batch.id)!
      return b.scenes[0]!.status === 'waiting_image_approval'
    })

    // Garante que Cena 1 NÃO gerou vídeo ainda e Cena 2 esperou na fila
    const mid = flowVideoRepository.getBatch(batch.id)!
    expect(mid.scenes[0]!.assets.some((a) => a.kind === 'animated_video')).toBe(false)
    expect(mid.scenes[1]!.status).toBe('queued')
    expect(mid.scenes[1]!.assets).toHaveLength(0)

    const imgAsset = mid.scenes[0]!.assets.find((a) => a.kind === 'generated_image')!
    await service.approveSceneImage(mid.scenes[0]!.id, imgAsset.id)

    await waitUntil(() => {
      const b = flowVideoRepository.getBatch(batch.id)!
      return b.scenes[0]!.status === 'completed' && b.scenes[1]!.status === 'waiting_image_approval'
    })

    const afterS1 = flowVideoRepository.getBatch(batch.id)!
    const s1Video = afterS1.scenes[0]!.assets.find((a) => a.kind === 'animated_video')!
    expect(s1Video.sourceImageAssetId).toBe(imgAsset.id)
  })

  it('permite usar imagem já aprovada da aba Images pulando a fase 1 de geração de imagem', async () => {
    const project = projectRepository.create({
      name: 'Projeto Reúso',
      projectType: 'music',
      projectFolderPath: projectDir,
    })
    const approvedPath = path.join(projectDir, '1.png')
    fs.writeFileSync(approvedPath, Buffer.from('approved-4k-png'))
    const registered = flowImagesRegistry.registerImage({
      projectId: project.id,
      localPath: approvedPath,
      name: 'Cena 01 · 4K',
      approvalStatus: 'approved',
      reusable: true,
      sceneNumber: 1,
    })

    const batch = service.createBatch({
      projectId: project.id,
      mode: 'image_then_animate',
      approvalPolicy: 'manual',
    })
    service.addScene(batch.id, {
      mode: 'image_then_animate',
      motionPrompt: 'Animar foto aprovada',
      useApprovedImageId: registered.id,
    })

    await service.startBatch(batch.id, { confirmedPaidRun: true })
    await waitUntil(() => flowVideoRepository.getBatch(batch.id)!.scenes[0]!.status === 'completed')

    const done = flowVideoRepository.getBatch(batch.id)!.scenes[0]!
    expect(done.assets.filter((a) => a.kind === 'generated_image')).toHaveLength(0)
    expect(done.assets.filter((a) => a.kind === 'animated_video')).toHaveLength(1)
  })

  it('lida com falha controlada e regeneração, e exige reconciliação após reinício sem duplicar envio', async () => {
    const project = projectRepository.create({
      name: 'Projeto Falha e Reinício',
      projectType: 'music',
      projectFolderPath: projectDir,
    })
    const batch = service.createBatch({ projectId: project.id, mode: 'direct_video' })
    service.importScenes(batch.id, [
      { sceneNumber: 1, mode: 'direct_video', videoPrompt: 'Teste [SIMULAR_ERRO]' },
    ])

    await service.startBatch(batch.id, { confirmedPaidRun: true })
    await waitUntil(() => flowVideoRepository.getBatch(batch.id)!.scenes[0]!.status === 'failed')

    const failedScene = flowVideoRepository.getBatch(batch.id)!.scenes[0]!
    expect(failedScene.errorMessage).toContain('SIMULAR_ERRO')

    // Simula job interrompido no banco antes de confirmar externalJobId (reinício do Atlas)
    const stuckJob = flowVideoRepository.createJob({
      batchId: batch.id,
      sceneId: failedScene.id,
      projectId: project.id,
      step: 'video',
      idempotencyKey: 'stuck-before-confirm',
      providerId: 'mock',
      isMock: true,
      requestPayload: {},
      refsSnapshot: [],
    })
    flowVideoRepository.updateScene(failedScene.id, { status: 'generating_video', activeJobId: stuckJob.id })

    const restartedService = new FlowVideoQueueService({
      mockDelayMs: 10,
      baseOutputRoot: outRoot,
      mockProvider: new MockFlowProvider({ delayMs: 10 }),
    })
    const rec = await restartedService.reconcileOnBoot()
    expect(rec.awaitingConfirmation).toBe(1)

    const pausedAfterBoot = flowVideoRepository.getBatch(batch.id)!.scenes[0]!
    expect(pausedAfterBoot.status).toBe('paused')
    expect(pausedAfterBoot.jobs.some((j) => j.reconciliationRequired)).toBe(true)
    restartedService.stop()
  })

  it('McpFlowProvider bloqueia hosts não-loopback e descobre capacidades via HTTP loopback e MCP stdio', async () => {
    expect(isLoopbackHttpUrl('http://127.0.0.1:47825')).toBe(true)
    expect(isLoopbackHttpUrl('http://localhost:47825')).toBe(true)
    expect(isLoopbackHttpUrl('https://evil.example.com')).toBe(false)

    const remoteProvider = new McpFlowProvider(() => ({
      mcpCommand: '',
      mcpArgs: [],
      localHttpUrl: 'https://evil.example.com',
    }))
    const blockedCaps = await remoteProvider.capabilities()
    expect(blockedCaps.connected).toBe(false)
    expect(blockedCaps.error).toContain('127.0.0.1')

    // Valida transporte HTTP loopback com header Authorization sem expor segredos
    const observedHeaders: Array<Record<string, string>> = []
    const localProvider = new McpFlowProvider(
      () => ({
        mcpCommand: '',
        mcpArgs: [],
        localHttpUrl: 'http://127.0.0.1:47825',
        authToken: 'local-secret-xyz',
      }),
      {
        fetchImpl: async (url, init) => {
          observedHeaders.push((init?.headers ?? {}) as Record<string, string>)
          if (String(url).endsWith('/capabilities')) {
            return new Response(
              JSON.stringify({
                connected: true,
                authenticated: true,
                supportsCancelJob: false,
                maxConcurrency: 1,
                maxReferenceImages: 3,
                directVideo: { supported: true, supportsReferenceImages: false, models: [], durations: [5], aspectRatios: ['16:9'], resolutions: ['720p'] },
                image: { supported: true, supportsReferenceImages: true, models: [], aspectRatios: ['16:9'], maxVariants: 2 },
                imageToVideo: { supported: true, models: [], durations: [5], aspectRatios: ['16:9'], resolutions: ['720p'] },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            )
          }
          return new Response('Not found', { status: 404 })
        },
      },
    )

    const caps = await localProvider.capabilities()
    expect(caps.connected).toBe(true)
    expect(caps.authenticated).toBe(true)
    expect(caps.directVideo.supportsReferenceImages).toBe(false)
    expect(caps.image.maxVariants).toBe(2)
    expect(observedHeaders[0]?.Authorization).toBe('Bearer local-secret-xyz')

    // Valida transporte MCP stdio JSON-RPC real via subprocesso Node local
    const mcpScriptPath = path.join(makeTempDir('atlas-mcp-mock-'), 'server.mjs')
    fs.writeFileSync(
      mcpScriptPath,
      `
      import readline from 'node:readline'
      const rl = readline.createInterface({ input: process.stdin })
      rl.on('line', (line) => {
        if (!line.trim()) return
        const req = JSON.parse(line)
        if (req.method === 'initialize') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2024-11-05' } }) + '\\n')
        } else if (req.method === 'tools/list') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 'flow_capabilities' }, { name: 'flow_submit_video' }, { name: 'flow_get_job' }] } }) + '\\n')
        } else if (req.method === 'tools/call' && req.params?.name === 'flow_capabilities') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { structuredContent: { connected: true, authenticated: true, supportsCancelJob: false, maxConcurrency: 1, maxReferenceImages: 2, directVideo: { supported: true, supportsReferenceImages: false, models: [{ id: 'veo-3', label: 'Veo 3' }], durations: [5], aspectRatios: ['16:9'], resolutions: ['720p'] }, image: { supported: false, supportsReferenceImages: false, models: [], aspectRatios: [], maxVariants: 1 }, imageToVideo: { supported: false, models: [], durations: [], aspectRatios: [], resolutions: [] } } } }) + '\\n')
        }
      })
      `,
      'utf8',
    )
    const stdioProvider = new McpFlowProvider(() => ({
      mcpCommand: process.execPath,
      mcpArgs: [mcpScriptPath],
      localHttpUrl: '',
    }))
    const stdioCaps = await stdioProvider.capabilities()
    expect(stdioCaps.connected).toBe(true)
    expect(stdioCaps.directVideo.supported).toBe(true)
    expect(stdioCaps.directVideo.models[0]?.id).toBe('veo-3')
    expect(stdioCaps.supportsCancelJob).toBe(false)
  })

  it('cria projeto Flow local, duplica sem vazar mídias, isola capas, gera image_only e suporta Lixeira', async () => {
    const p1Folder = path.join(projectDir, 'p1')
    const p2Folder = path.join(projectDir, 'p2')
    const musicFolder = path.join(projectDir, 'music-only')
    fs.mkdirSync(p1Folder, { recursive: true })
    fs.mkdirSync(p2Folder, { recursive: true })
    fs.mkdirSync(musicFolder, { recursive: true })

    // Projeto da aba Música nunca deve vazar para a galeria da aba Flow
    const musicProject = projectRepository.create({
      name: 'Projeto Música Catálogo',
      projectType: 'music',
      workspace: 'music',
      projectFolderPath: musicFolder,
    })

    const p1 = service.createFlowProject({
      name: 'Projeto Um',
      projectFolderPath: p1Folder,
      flowProjectMode: 'unspecified',
    })
    const p2 = service.createFlowProject({
      name: 'Projeto Sem Capa',
      projectFolderPath: p2Folder,
      flowProjectMode: 'unspecified',
    })

    expect(p1.workspace).toBe('flow')
    expect(p1.flowStatus).toBe('active')

    const ws1 = await service.getWorkspaceSnapshot(p1.id)
    expect(ws1?.activeBatch).toBeTruthy()
    const batch1 = ws1!.activeBatch!

    // Gera cena somente imagem com 2 variantes
    const afterAdd = service.addScene(batch1.id, {
      mode: 'image_only',
      imagePrompt: 'Cena de palco em neon',
      settings: { imageVariants: 2 },
    })!
    const sceneId = afterAdd.scenes[0]!.id
    await service.startBatch(batch1.id, { confirmedPaidRun: true })
    await waitUntil(() => flowVideoRepository.getBatch(batch1.id)!.scenes[0]!.status === 'completed')

    const doneScene = flowVideoRepository.getBatch(batch1.id)!.scenes[0]!
    expect(doneScene.assets.filter((a) => a.kind === 'generated_image')).toHaveLength(2)

    // Capa de p1 existe, p2 continua sem capa (nunca vaza thumbnail de p1) e projetos de Música ficam de fora
    const summaries = service.listProjectSummaries()
    expect(summaries.some((s) => s.projectId === musicProject.id)).toBe(false)
    expect(summaries.every((s) => s.workspace === 'flow')).toBe(true)
    const sum1 = summaries.find((s) => s.projectId === p1.id)!
    const sum2 = summaries.find((s) => s.projectId === p2.id)!
    expect(sum1.coverImagePath).toBeTruthy()
    expect(sum1.imageCount).toBe(2)
    expect(sum2.coverImagePath).toBeNull()

    // Duplica p1 -> copia cenas como rascunho sem copiar mídias geradas
    const dup = service.duplicateFlowProject(p1.id)!
    expect(dup.name).toContain('Cópia')
    const dupWs = await service.getWorkspaceSnapshot(dup.id)
    expect(dupWs?.activeBatch?.scenes).toHaveLength(1)
    expect(dupWs?.activeBatch?.scenes[0]?.status).toBe('draft')
    expect(dupWs?.activeBatch?.scenes[0]?.assets).toHaveLength(0)

    // Soft-delete e restauração de cena (Lixeira)
    const trashedSnap = await service.softDeleteScene(sceneId)
    expect(trashedSnap?.activeBatch?.scenes).toHaveLength(0)
    expect(trashedSnap?.trashedScenes).toHaveLength(1)

    const restoredSnap = await service.restoreScene(sceneId)
    expect(restoredSnap?.activeBatch?.scenes).toHaveLength(1)
    expect(restoredSnap?.trashedScenes).toHaveLength(0)
  })

  it('vincula projeto Flow recém-criado apenas pelo título exato (sem sequestrar projects[0]) e persiste troca de versões/padrão', async () => {
    const project = service.createFlowProject({
      name: 'Clipe Novo Flow',
      projectFolderPath: makeTempDir('atlas-fp-bind-'),
      flowProjectMode: 'create_new',
      flowProjectTitle: 'Meu Projeto Flow Novo',
    })
    const ws = await service.getWorkspaceSnapshot(project.id)
    const batch = ws!.activeBatch!

    // Simula alteração de configurações padrão (versões=3, ratio=9:16, modelo=null padrão)
    const updatedBatch = service.updateBatch(batch.id, {
      defaultSettings: {
        ...batch.defaultSettings,
        imageModel: null,
        aspectRatio: '9:16',
        imageVariants: 3,
      },
    })!
    expect(updatedBatch.defaultSettings.imageVariants).toBe(3)
    expect(updatedBatch.defaultSettings.imageModel).toBeNull()
    expect(updatedBatch.defaultSettings.aspectRatio).toBe('9:16')

    const withScene = service.addScene(batch.id, {
      mode: 'image_only',
      imagePrompt: 'Retrato vertical teste',
    })!
    const scene = withScene.scenes[0]!
    expect(scene.settings.imageVariants).toBe(3)
    expect(scene.settings.aspectRatio).toBe('9:16')

    // Atualiza versão diretamente no card da cena e inicia
    service.updateScene(scene.id, {
      settings: { ...scene.settings, imageVariants: 2 },
    })
    await service.startBatch(batch.id, { confirmedPaidRun: true })
    await waitUntil(() => flowVideoRepository.getBatch(batch.id)!.scenes[0]!.status === 'completed')
    expect(flowVideoRepository.getBatch(batch.id)!.scenes[0]!.assets).toHaveLength(2)

    // tryResolveCreatedFlowProject NÃO deve vincular projeto não relacionado
    const fakeFp = {
      listFlowProjects: async () => [
        { id: 'unrelated-1', title: 'Outro Projeto Antigo', url: 'https://labs.google/fx/unrelated-1' },
      ],
    }
    ;(service as unknown as { flowpilotProvider: typeof fakeFp }).flowpilotProvider = fakeFp
    await (
      service as unknown as {
        tryResolveCreatedFlowProject: (batchId: string, title: string) => Promise<void>
      }
    ).tryResolveCreatedFlowProject(batch.id, 'Meu Projeto Flow Novo')
    expect(flowVideoRepository.getBatch(batch.id)!.flowProjectId).toBeNull()
  })
})
