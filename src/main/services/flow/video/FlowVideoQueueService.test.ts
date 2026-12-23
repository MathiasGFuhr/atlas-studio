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
  getMainDir: () => process.cwd(),
}))

import { projectRepository } from '../../../repositories/projectRepository'
import { flowStudioRepository } from '../../../repositories/flowStudioRepository'
import { flowVideoRepository } from '../../../repositories/flowVideoRepository'
import { flowImagesRegistry } from '../../../repositories/flowImagesRegistry'
import { flowStudioService } from '../index'
import { FlowVideoQueueService } from './FlowVideoQueueService'
import { McpFlowProvider, isLoopbackHttpUrl } from './McpFlowProvider'
import { MockFlowProvider } from './MockFlowProvider'
import { FlowPilotHttpProvider } from './FlowPilotHttpProvider'
import { FlowAssetDownloadService } from './FlowAssetDownloadService'
import { createExactReferenceSelection, pickNextVideoQueueAction } from '../../../../shared/flowVideo'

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

  function useAutomaticProvider() {
    service.stop()
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'test' }), {
      fetchImpl: async () => { throw new Error('Live network forbidden in test') },
    })
    service = new FlowVideoQueueService({ flowpilotProvider: provider, autoProvisionEnabled: true, baseOutputRoot: outRoot })
    activeDb!.prepare("INSERT INTO app_settings(key,value) VALUES ('flow_video_active_provider','flowpilot') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
    return provider
  }

  it('cria destino remoto por produção antes de qualquer geração e distribui o mesmo ID entre lotes', async () => {
    const provider = useAutomaticProvider()
    const create = vi.spyOn(provider, 'createEmptyFlowProject').mockResolvedValue({ status: 'linked', id: 'flow-id', title: 'Produção automática' })
    const project = service.createFlowProject({ name: 'Produção automática', projectFolderPath: projectDir })
    const first = flowVideoRepository.listBatches(project.id)[0]!
    expect(first.flowProjectMode).toBe('automatic')
    const second = flowVideoRepository.createBatch({ projectId: project.id, flowProjectMode: 'automatic' })
    await Promise.all([service.syncAutomaticFlowProject(project.id), service.syncAutomaticFlowProject(project.id)])
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith(project.id, project.name)
    for (const id of [first.id, second.id]) {
      expect(flowVideoRepository.getBatch(id)).toMatchObject({ flowProjectMode: 'existing', flowProjectId: 'flow-id', scenes: [] })
    }
    await service.syncAutomaticFlowProject(project.id)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('mantém criação pendente quando o Flow está offline e retenta com a mesma identidade', async () => {
    const provider = useAutomaticProvider()
    const create = vi.spyOn(provider, 'createEmptyFlowProject')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ status: 'linked', id: 'flow-recovered', title: 'Produção offline' })
    const project = service.createFlowProject({ name: 'Produção offline', projectFolderPath: projectDir })
    await service.syncAutomaticFlowProject(project.id)
    expect(flowVideoRepository.listBatches(project.id)[0]).toMatchObject({ flowProjectMode: 'automatic', flowProjectId: null })
    await service.syncAutomaticFlowProject(project.id)
    expect(create.mock.calls).toEqual([[project.id, project.name], [project.id, project.name]])
    expect(flowVideoRepository.listBatches(project.id)[0]).toMatchObject({ flowProjectMode: 'existing', flowProjectId: 'flow-recovered' })
  })

  it('preserva vínculo manual e exige revisão de recibo incerto sem repetir a criação', async () => {
    const provider = useAutomaticProvider()
    const create = vi.spyOn(provider, 'createEmptyFlowProject').mockResolvedValue({ status: 'review', reason: 'uncertain_create' })
    const manual = service.createFlowProject({ name: 'Manual', projectFolderPath: projectDir, flowProjectMode: 'existing', flowProjectId: 'chosen-id' })
    await service.syncAutomaticFlowProject(manual.id)
    expect(create).not.toHaveBeenCalled()
    const project = service.createFlowProject({ name: 'Incerto', projectFolderPath: projectDir })
    await service.syncAutomaticFlowProject(project.id)
    expect(flowVideoRepository.listBatches(project.id)[0]).toMatchObject({ flowProjectMode: 'automatic_review', flowProjectId: null })
    await service.syncAutomaticFlowProject(project.id)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('persiste o intervalo musical e a seleção de referências vazia sem criar jobs', () => {
    const project = projectRepository.create({ name: 'Music Flow', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, title: 'Cortes', mode: 'direct_video' })
    const timing = { trackId: 'track', planId: 'plan', cutNumber: 1, startSec: 0, endSec: 5.23, intervalClass: 'instrumental' as const }
    service.importScenes(batch.id, [{ sceneNumber: 1, mode: 'direct_video', videoPrompt: 'Plateia', durationSec: 8, musicTiming: timing, refOverrides: { selectionMode: 'exact', includeIds: [], excludeIds: [], snapshots: {} } }], false, true)
    const scene = flowVideoRepository.getBatch(batch.id)!.scenes[0]!
    expect(scene.settings.musicTiming).toEqual(timing)
    expect(scene.settings.durationSec).toBe(8)
    expect(scene.jobs).toHaveLength(0)
    expect(scene.refOverrides).toMatchObject({ selectionMode: 'exact', includeIds: [] })
  })

  it('importa a pasta em lote, agrupa tags, preserva metadados e não duplica referências', () => {
    const project = projectRepository.create({ name: 'Folder Import', projectType: 'music', projectFolderPath: projectDir })
    const folder = path.join(outRoot, 'refs-import')
    fs.mkdirSync(folder)
    for (const name of ['cantor.png', 'banda.jpg', 'unknown.webp', 'notes.txt']) fs.writeFileSync(path.join(folder, name), 'fixture')
    const first = flowImagesRegistry.importReferenceFolder(project.id, folder)
    expect(first.imported).toBe(3)
    expect(first.images).toHaveLength(3)
    expect(first.images.find(i => i.name === 'unknown')?.tagKey).toBeNull()
    expect(first.images.every(i => i.approvalStatus === 'approved' && i.reusable && i.uploadRightsConsented)).toBe(true)
    expect(flowStudioRepository.listTags(project.id).map(t => t.normalizedName)).toEqual(expect.arrayContaining(['cantor','banda']))
    const singer = first.images.find(i => i.tagKey === 'cantor')!
    flowImagesRegistry.updateImageMeta(singer.id, { uploadRightsConsented: false, reusable: false })
    const second = flowImagesRegistry.importReferenceFolder(project.id, folder)
    expect(second).toMatchObject({ imported: 0, alreadyRegistered: 3 })
    expect(second.images.find(i => i.id === singer.id)).toMatchObject({ uploadRightsConsented: false, reusable: false })
    expect(second.images).toHaveLength(3)
  })

  it('aprova e autoriza referências selecionadas em tags sem autorizar a descoberta passiva', () => {
    const project = projectRepository.create({ name: 'Explicit references', projectType: 'music', projectFolderPath: projectDir })
    const singer = path.join(outRoot, 'singer.png')
    const band = path.join(outRoot, 'band.jpg')
    fs.writeFileSync(singer, 'synthetic singer image')
    fs.writeFileSync(band, 'synthetic band image')
    const selected = flowStudioRepository.upsertTag({ projectId: project.id, name: 'cantor', imagePaths: [singer] })
    flowImagesRegistry.registerExplicitTagReferences(project.id, [selected])
    const detected = flowStudioRepository.upsertTag({ projectId: project.id, name: 'banda', imagePaths: [band] })
    const images = flowImagesRegistry.syncProjectImages(project.id)
    const ref = images.find(img => img.localPath === singer)!
    expect(ref).toMatchObject({ approvalStatus: 'approved', reusable: true, uploadRightsConsented: true })
    expect(images.find(img => img.localPath === band)).toMatchObject({ uploadRightsConsented: false })
    flowImagesRegistry.updateImageMeta(ref.id, { approvalStatus: 'rejected' })
    flowImagesRegistry.registerExplicitTagReferences(project.id, [selected])
    flowImagesRegistry.syncProjectImages(project.id)
    expect(flowImagesRegistry.getById(ref.id)).toMatchObject({ approvalStatus: 'rejected', reusable: false, uploadRightsConsented: false })
    expect(detected.imagePaths).toEqual([band])
  })

  it('cadastra referências encontradas na pasta, autoriza somente após consentimento e acompanha novas fotos sem importar', async () => {
    const project = projectRepository.create({ name: 'Automatic refs', projectType: 'music', workspace: 'flow', projectFolderPath: projectDir })
    const refsDir = path.join(projectDir, 'Referências')
    fs.mkdirSync(refsDir)
    const singer = path.join(refsDir, 'cantora.png')
    const band = path.join(refsDir, 'banda.jpg')
    const numbered = path.join(projectDir, '1.png')
    for (const file of [singer, band, numbered]) fs.writeFileSync(file, 'fixture')
    // Mesmo fluxo usado na abertura do projeto e no watcher.
    expect(flowStudioService.syncProjectFolderReferences(project.id)).toBe(true)
    const passive = flowImagesRegistry.listProjectImages(project.id)
    expect(passive).toHaveLength(2)
    expect(passive.every(i => i.approvalStatus === 'approved' && i.reusable && !i.uploadRightsConsented)).toBe(true)
    const singerId = passive.find(i => i.tagKey === 'cantor')!.id
    const bandId = passive.find(i => i.tagKey === 'banda')!.id
    expect(flowStudioService.setFolderAutoApproval(project.id, true)?.autoApproveFolderReferences).toBe(true)
    expect(flowImagesRegistry.getById(singerId)?.uploadRightsConsented).toBe(true)
    expect(flowImagesRegistry.getById(bandId)?.uploadRightsConsented).toBe(true)
    // Revogação individual mesmo com aprovação e reúso mantidos.
    flowImagesRegistry.updateImageMeta(singerId, { uploadRightsConsented: false })
    flowImagesRegistry.updateImageMeta(bandId, { approvalStatus: 'rejected' })
    const scenario = path.join(refsDir, 'cenario.webp')
    fs.writeFileSync(scenario, 'fixture')
    expect(flowStudioService.syncProjectFolderReferences(project.id)).toBe(true)
    const ws = await service.getWorkspaceSnapshot(project.id)
    expect(ws?.images.find(i => i.localPath === scenario)).toMatchObject({ approvalStatus: 'approved', reusable: true, uploadRightsConsented: true })
    expect(ws?.images.find(i => i.localPath === numbered)?.uploadRightsConsented).toBe(false)
    expect(flowImagesRegistry.getById(singerId)?.uploadRightsConsented).toBe(false)
    expect(flowImagesRegistry.getById(bandId)).toMatchObject({ approvalStatus: 'rejected', uploadRightsConsented: false })
    expect(flowStudioService.syncProjectFolderReferences(project.id)).toBe(false)
    expect(flowImagesRegistry.listProjectImages(project.id).filter(i => i.origin === 'flow_tag')).toHaveLength(3)
    expect(flowStudioService.setFolderAutoApproval(project.id, false)?.autoApproveFolderReferences).toBe(false)
    const mic = path.join(refsDir, 'microfone.png')
    fs.writeFileSync(mic, 'fixture')
    flowStudioService.syncProjectFolderReferences(project.id)
    expect(flowImagesRegistry.listProjectImages(project.id).find(i => i.localPath === mic)?.uploadRightsConsented).toBe(false)
    flowStudioService.setFolderAutoApproval(project.id, true)
    expect(flowImagesRegistry.getById(singerId)?.uploadRightsConsented).toBe(false)
    expect(flowImagesRegistry.getById(bandId)?.approvalStatus).toBe('rejected')
    projectRepository.update(project.id, { projectFolderPath: outRoot })
    expect(flowImagesRegistry.isFolderAutoApprovalEnabled(project.id)).toBe(false)
    fs.writeFileSync(path.join(outRoot, 'cantor.png'), 'fixture')
    flowStudioService.syncProjectFolderReferences(project.id)
    expect(flowImagesRegistry.listProjectImages(project.id).find(i => i.localPath === path.join(outRoot, 'cantor.png'))?.uploadRightsConsented).toBe(false)
  })

  it('observa novas imagens de uma subpasta criada após abrir um projeto autorizado', async () => {
    const project = projectRepository.create({ name: 'Watch refs', projectType: 'music', workspace: 'flow', projectFolderPath: projectDir })
    flowImagesRegistry.setFolderAutoApproval(project.id, true)
    flowStudioService.setActiveProject(project.id)
    try {
      const refsDir = path.join(projectDir, 'Refs')
      fs.mkdirSync(refsDir)
      const singer = path.join(refsDir, 'cantor.png')
      fs.writeFileSync(singer, 'fixture')
      await waitUntil(() => flowImagesRegistry.listProjectImages(project.id).some(i => i.localPath === singer && i.uploadRightsConsented), 7000)
      const band = path.join(refsDir, 'banda.png')
      fs.writeFileSync(band, 'fixture')
      await waitUntil(() => flowImagesRegistry.listProjectImages(project.id).some(i => i.localPath === band && i.uploadRightsConsented), 7000)
      expect(flowStudioService.getProjectSnapshot(project.id)?.tags.find(t => t.normalizedName === 'banda')?.imagePaths).toEqual([band])
    } finally {
      flowStudioService.setActiveProject(null)
    }
  })

  it('recupera registros legados intactos pela autorização explícita, sem restaurar revogações antigas', () => {
    const project = projectRepository.create({ name: 'Legacy references', projectType: 'music', projectFolderPath: projectDir })
    for (const name of ['cantor.png','banda.png']) fs.writeFileSync(path.join(projectDir,name), 'fixture')
    flowStudioService.syncProjectFolderReferences(project.id)
    const values = flowImagesRegistry.listProjectImages(project.id)
    const singer = values.find(i => i.tagKey === 'cantor')!
    const band = values.find(i => i.tagKey === 'banda')!
    activeDb!.prepare("UPDATE flow_images_meta SET rights_review = 'legacy', updated_at = created_at WHERE project_id = ?").run(project.id)
    activeDb!.prepare("UPDATE flow_images_meta SET updated_at = '2099-01-01T00:00:00Z' WHERE id = ?").run(band.id)
    flowStudioService.setFolderAutoApproval(project.id, true)
    expect(flowImagesRegistry.getById(singer.id)?.uploadRightsConsented).toBe(true)
    expect(flowImagesRegistry.getById(band.id)?.uploadRightsConsented).toBe(false)
  })

  it('recupera uma referência detectada antes de importar explicitamente sem duplicar', () => {
    const project = projectRepository.create({ name: 'Passive before import', projectType: 'music', projectFolderPath: projectDir })
    const singer = path.join(projectDir, 'cantor.png')
    fs.writeFileSync(singer, 'fixture')
    flowStudioService.syncProjectFolderReferences(project.id)
    const before = flowImagesRegistry.listProjectImages(project.id)[0]!
    expect(before.uploadRightsConsented).toBe(false)
    flowImagesRegistry.importReferenceFolder(project.id, projectDir)
    expect(flowImagesRegistry.getById(before.id)?.uploadRightsConsented).toBe(true)
    expect(flowImagesRegistry.listProjectImages(project.id)).toHaveLength(1)
  })

  it('anexa a versão exata de uma imagem gerada sem criar arquivo novo e rejeita IDs de outro projeto ou da lixeira', async () => {
    const project = projectRepository.create({ name: 'Asset reuse', projectType: 'music', projectFolderPath: projectDir })
    const other = projectRepository.create({ name: 'Other', projectType: 'music' })
    const batch = service.createBatch({ projectId: project.id, mode: 'image_only' })
    service.addScene(batch.id, { mode: 'image_only', imagePrompt: 'A scene' })
    const scene = flowVideoRepository.getBatch(batch.id)!.scenes[0]!
    const file1 = path.join(outRoot, 'version-1.png')
    const file2 = path.join(outRoot, 'version-2.png')
    fs.writeFileSync(file1, 'first')
    fs.writeFileSync(file2, 'second')
    function create(filePath: string) {
      return flowVideoRepository.createAsset({ projectId: project.id, batchId: batch.id, sceneId: scene.id, jobId: null,
        kind: 'generated_image', filePath, mimeType: 'image/png', fileSize: 6, isMock: false })
    }
    const first = create(file1)
    const second = create(file2)
    const ref = flowImagesRegistry.registerGeneratedAssetReference(project.id, second.id)
    expect(ref).toMatchObject({ localPath: file2, origin: 'video_generated', approvalStatus: 'approved', reusable: true, uploadRightsConsented: true })
    expect(flowImagesRegistry.registerGeneratedAssetReference(project.id, second.id).id).toBe(ref.id)
    expect(flowVideoRepository.getBatch(batch.id)!.scenes[0]!.assets.find(a => a.id === second.id)?.approvalStatus).toBe('pending')
    expect(flowImagesRegistry.listProjectImages(project.id)).toHaveLength(1)
    // Selecionar a versão como referência não altera o status do resultado original.
    const target = service.createBatch({ projectId: project.id, mode: 'image_only', approvalPolicy: 'auto_first_valid' })
    service.addScene(target.id, { mode: 'image_only', imagePrompt: 'Use the selected reference',
      refOverrides: { includeIds: [ref.id], excludeIds: [], snapshots: {} } })
    await service.startBatch(target.id, { confirmedPaidRun: true })
    await waitUntil(() => flowVideoRepository.getBatch(target.id)!.scenes[0]!.status === 'completed')
    const job = flowVideoRepository.getBatch(target.id)!.scenes[0]!.jobs[0]!
    expect(job.refsSnapshot.map(r => r.localPath)).toEqual([file2])
    expect(job.refsSnapshot[0]?.uploadRightsConsented).toBe(true)
    flowImagesRegistry.updateImageMeta(ref.id, { approvalStatus: 'rejected' })
    expect(() => flowImagesRegistry.registerGeneratedAssetReference(project.id, second.id)).toThrow(/rejeitada/i)
    expect(() => flowImagesRegistry.registerGeneratedAssetReference(other.id, second.id)).toThrow()
    flowVideoRepository.softDeleteAsset(first.id)
    expect(() => flowImagesRegistry.registerGeneratedAssetReference(project.id, first.id)).toThrow()
    flowVideoRepository.softDeleteScene(scene.id)
    expect(() => flowImagesRegistry.registerGeneratedAssetReference(project.id, second.id)).toThrow()
  })

  it('importa cenas preparadas com a numeração original e rejeita colisões sem alterar o lote', () => {
    const project = projectRepository.create({ name: 'Roteiro numerado', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'image_only' })
    const other = service.createBatch({ projectId: project.id, mode: 'image_only' })
    service.importScenes(batch.id, [{ sceneNumber: 2, mode: 'image_only', imagePrompt: 'Já cadastrada' }], false, true)
    service.importScenes(other.id, [{ sceneNumber: 8, mode: 'image_only', imagePrompt: 'Outro lote' }], false, true)
    const updated = service.importScenes(batch.id, [
      { sceneNumber: 5, mode: 'image_only', imagePrompt: 'Cena 5' },
      { sceneNumber: 11, mode: 'image_only', imagePrompt: 'Cena 11' },
    ], false, true)
    expect(updated?.scenes.map(scene => scene.sceneNumber)).toEqual([2, 5, 11])
    expect(updated?.scenes.every(scene => scene.status === 'draft' && scene.jobs.length === 0)).toBe(true)
    expect(() => service.importScenes(batch.id, [{ sceneNumber: 6, mode: 'image_only' }, { sceneNumber: 8, mode: 'image_only' }], false, true)).toThrow(/já existe/)
    expect(() => service.importScenes(batch.id, [{ sceneNumber: 6, mode: 'image_only' }], true, true)).toThrow(/substituir/)
    expect(flowVideoRepository.getBatch(batch.id)?.scenes.map(scene => scene.sceneNumber)).toEqual([2, 5, 11])
  })

  it('separa B-roll de imagens LipSync, numera vídeos a partir de 1 e substitui somente a aba em lixeira', () => {
    const project = projectRepository.create({ name: 'LipSync + B-roll', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'direct_video' })
    service.importScenes(batch.id, Array.from({length:29},(_,i)=>({sceneNumber:i+1,mode:'image_only',imagePrompt:`LipSync ${i+1}`})), false, true)
    const imageRows = flowVideoRepository.getBatch(batch.id)!.scenes
    const imported = service.importScenes(batch.id, [{sceneNumber:1,mode:'direct_video',videoPrompt:'Plateia'},{sceneNumber:2,mode:'direct_video',videoPrompt:'Mesa de som'}],false,false,'videos')!
    const videos=imported.scenes.filter(s=>s.mode==='direct_video')
    expect(videos.map(s=>s.sceneNumber)).toEqual([1,2])
    expect(videos.every(s=>s.useApprovedImageId===null && !s.assets.length && !s.refOverrides.includeIds.length)).toBe(true)
    const ordered=service.reorderScenes(batch.id,[videos[1]!.id,videos[0]!.id],'videos')!
    expect(ordered.scenes.filter(s=>s.mode==='image_only')).toEqual(imageRows)
    expect(ordered.scenes.filter(s=>s.mode==='direct_video').map(s=>s.sceneNumber)).toEqual([2,1])
    expect(()=>service.importScenes(batch.id,[{sceneNumber:1,mode:'image_only',imagePrompt:'Errado'}],true,false,'videos')).toThrow(/outra aba/)
    flowVideoRepository.updateScene(videos[0]!.id,{status:'queued'})
    expect(()=>service.importScenes(batch.id,[{sceneNumber:1,mode:'direct_video',videoPrompt:'Ativo'}],true,false,'videos')).toThrow(/cancele/)
    flowVideoRepository.updateScene(videos[0]!.id,{status:'draft'})
    const replaced=service.importScenes(batch.id,[{sceneNumber:1,mode:'direct_video',videoPrompt:'Novo B-roll'}],true,false,'videos')!
    expect(replaced.scenes.filter(s=>s.mode==='image_only')).toEqual(imageRows)
    expect(replaced.scenes.filter(s=>s.mode==='direct_video').map(s=>s.videoPrompt)).toEqual(['Novo B-roll'])
    expect(flowVideoRepository.listTrashedScenes(project.id).map(item=>item.scene.id).sort()).toEqual(videos.map(s=>s.id).sort())
    service.addScene(batch.id,{mode:'direct_video',surface:'videos',videoPrompt:'Nova cena'})
    expect(flowVideoRepository.getBatch(batch.id)!.scenes.filter(s=>s.mode==='direct_video').map(s=>s.sceneNumber)).toEqual([1,2])
  })

  it('iniciar e cancelar só o B-roll não coloca imagens LipSync pendentes na fila', async () => {
    const project=projectRepository.create({name:'Filas distintas',projectType:'music',projectFolderPath:projectDir})
    const batch=service.createBatch({projectId:project.id})
    service.importScenes(batch.id,[{sceneNumber:1,mode:'image_only',imagePrompt:'LipSync pendente'}],false,true)
    const mixed=service.importScenes(batch.id,[{sceneNumber:1,mode:'direct_video',videoPrompt:'Plateia'}],false,false,'videos')!
    const image=mixed.scenes.find(s=>s.mode==='image_only')!,video=mixed.scenes.find(s=>s.mode==='direct_video')!
    flowVideoRepository.updateScene(image.id,{status:'queued'})
    flowVideoRepository.updateBatch(batch.id,{status:'paused'})
    await service.startBatch(batch.id,{onlySceneIds:[video.id],bulk:true})
    await waitUntil(()=>flowVideoRepository.getScene(video.id)?.status==='completed')
    expect(flowVideoRepository.getScene(image.id)?.status).toBe('paused')
    expect(flowVideoRepository.getScene(image.id)?.jobs).toHaveLength(0)
    await service.cancelPendingOrActive(batch.id,[video.id])
    expect(flowVideoRepository.getScene(image.id)?.status).toBe('paused')
  })

  it('pausar e retomar vídeos preserva a fila de imagens de um lote misto', async () => {
    const project=projectRepository.create({name:'Pausa por aba',projectType:'music',projectFolderPath:projectDir})
    const batch=service.createBatch({projectId:project.id})
    const mixed=service.importScenes(batch.id,[{sceneNumber:1,mode:'image_only',imagePrompt:'Cantor'},{sceneNumber:2,mode:'direct_video',videoPrompt:'Plateia'}])!
    const [image,video]=mixed.scenes
    flowVideoRepository.updateScene(image!.id,{status:'queued'})
    flowVideoRepository.updateScene(video!.id,{status:'queued'})
    flowVideoRepository.updateBatch(batch.id,{status:'running'})
    service.pauseBatch(batch.id,[video!.id])
    expect(flowVideoRepository.getScene(video!.id)?.status).toBe('paused')
    expect(flowVideoRepository.getScene(image!.id)?.status).toBe('queued')
    flowVideoRepository.updateScene(image!.id,{status:'paused'})
    flowVideoRepository.updateBatch(batch.id,{status:'paused'})
    await service.resumeBatch(batch.id,[video!.id])
    await waitUntil(()=>flowVideoRepository.getScene(video!.id)?.status==='completed')
    expect(flowVideoRepository.getScene(image!.id)?.status).toBe('paused')
    expect(flowVideoRepository.getScene(image!.id)?.jobs).toHaveLength(0)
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
    expect(s1!.assets.every(a => a.sceneId === s1!.id)).toBe(true)
    expect(s1!.assets.find(a => a.kind !== 'generated_image')?.filePath).toBe(path.join(projectDir, 'videos', '1.mp4'))

    expect(s2!.assets.some((a) => a.kind === 'generated_image')).toBe(false)
    expect(s2!.assets.some((a) => a.kind === 'direct_video')).toBe(true)
    expect(s2!.assets.every(a => a.sceneId === s2!.id)).toBe(true)
    expect(s2!.assets.find(a => a.kind !== 'generated_image')?.filePath).toBe(path.join(projectDir, 'videos', '2.mp4'))

    expect(s3!.assets.some((a) => a.kind === 'generated_image')).toBe(true)
    expect(s3!.assets.some((a) => a.kind === 'animated_video')).toBe(true)
    expect(s3!.assets.every(a => a.sceneId === s3!.id)).toBe(true)
    expect(s3!.assets.find(a => a.kind !== 'generated_image')?.filePath).toBe(path.join(projectDir, 'videos', '3.mp4'))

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
    // Repetir a mesma versão final é idempotente; outro formato com o mesmo número exige confirmação.
    expect((await service.downloadProjectAssets(request)).exportedFiles).toEqual(downloaded.exportedFiles)
    fs.writeFileSync(path.join(projectDir, '1.jpg'), 'user file')
    await expect(service.downloadProjectAssets(request)).rejects.toThrow('Confirme a substituição')
    await service.downloadProjectAssets({ ...request, replaceExisting: true })
    expect(fs.readFileSync(downloaded.exportedFiles[0]!)).toEqual(originalBytes)
    expect(fs.readdirSync(path.join(projectDir, 'flow-videos', 'download-backups'))).toHaveLength(1)
    expect(fs.readdirSync(path.join(projectDir, 'videos')).sort()).toEqual(['1.mp4', '2.mp4', '3.mp4'])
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
    const plan = vi.spyOn(provider, 'getKnownAccountPlanName').mockReturnValue(null)
    const download = vi.spyOn(provider, 'downloadExistingMedia').mockImplementation(async (_id, _project, dest) => {
      fs.writeFileSync(dest, png(2048, 1152))
      return { filePath: dest, mimeType: 'image/png', fileSize: 32 }
    })
    const exporter = new FlowAssetDownloadService(provider)
    const req = { assetIds: [asset.id], imageQuality: '8k' as const, videoQuality: 'saved' as const, declaredPlan: 'ultra' as const }
    const options = await exporter.getOptions([asset.id], 'ultra')
    expect(options.planSource).toBe('declared')
    expect(options.items[0]!.choices.map((c) => c.quality)).toEqual(['saved', '2k', '4k', '8k'])
    await expect(exporter.download(req)).rejects.toThrow('Aprove a imagem')
    expect(download).not.toHaveBeenCalled()
    flowVideoRepository.updateAssetApproval(asset.id, 'approved')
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
    flowVideoRepository.updateAssetMediaFile({ assetId: asset.id, filePath: source, mimeType: 'image/png', fileSize: 32 })
    expect((await exporter.getOptions([asset.id], 'ultra')).items[0]!.choices.filter(c => c.remoteQuality).map((c) => c.quality)).not.toContain('8k')
    await expect(exporter.download({ ...req, replaceExisting: true })).rejects.toThrow('Resolução indisponível')
  })

  it('baixa 4K do Nano Banana 2.1 após aprovação, com Ultra declarado e número exato', async () => {
    const project = projectRepository.create({ name: 'Ultra', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'image_only' })
    service.importScenes(batch.id, [{ sceneNumber: 1, mode: 'image_only', imagePrompt: 'Palco' }])
    const scene = flowVideoRepository.getBatch(batch.id)!.scenes[0]!
    const job = flowVideoRepository.createJob({ batchId: batch.id, sceneId: scene.id, projectId: project.id, step: 'image', idempotencyKey: 'ultra-4k', providerId: 'flowpilot', isMock: false, requestPayload: {}, refsSnapshot: [] })
    const png = (width: number, height: number) => {
      const bytes = Buffer.alloc(32)
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes)
      bytes.writeUInt32BE(width, 16)
      bytes.writeUInt32BE(height, 20)
      return bytes
    }
    const source = path.join(outRoot, 'preview.png')
    fs.writeFileSync(source, png(1376, 768))
    const asset = flowVideoRepository.createAsset({ projectId: project.id, batchId: batch.id, sceneId: scene.id, jobId: job.id, kind: 'generated_image', filePath: source, mimeType: 'image/png', fileSize: 32, isMock: false, metadata: { mediaId: 'media-1', flowProjectId: 'flow-project', modelUsed: 'Nano Banana 2.1', nativeWidth: 1376, nativeHeight: 768, previewOnly: true } })
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'test' }))
    vi.spyOn(provider, 'getCredits').mockResolvedValue(null)
    const plan = vi.spyOn(provider, 'getKnownAccountPlanName').mockReturnValue(null)
    const remote = vi.spyOn(provider, 'downloadExistingMedia').mockImplementation(async (_id, _project, dest) => {
      fs.writeFileSync(dest, png(1376, 768))
      return { filePath: dest, mimeType: 'image/png', fileSize: 32 }
    })
    const exporter = new FlowAssetDownloadService(provider)
    const request = { assetIds: [asset.id], imageQuality: '4k' as const, videoQuality: 'saved' as const, declaredPlan: 'ultra' as const }
    const dest = path.join(projectDir, '1.png')
    const opts = await exporter.getOptions([asset.id], 'ultra')
    expect(opts.items[0]).toMatchObject({ approvalStatus: 'pending', previewOnly: true })
    expect(opts.items[0]!.choices.map(c => c.quality)).toEqual(['saved', '1k', '2k', '4k'])
    await expect(exporter.download(request)).rejects.toThrow('Aprove a imagem')
    expect(remote).not.toHaveBeenCalled()
    await service.approveSceneImage(scene.id, asset.id)
    plan.mockReturnValue('Google AI Pro')
    await expect(exporter.download(request)).rejects.toThrow('Resolução indisponível')
    plan.mockReturnValue(null)
    await expect(exporter.download(request)).rejects.toThrow('O Flow não retornou 4K')
    expect(fs.existsSync(dest)).toBe(false)
    remote.mockImplementation(async (_id, _project, dest) => {
      fs.writeFileSync(dest, png(4096, 2304))
      return { filePath: dest, mimeType: 'image/png', fileSize: 32 }
    })
    expect((await exporter.download(request)).exportedFiles).toEqual([dest])
    expect(remote).toHaveBeenLastCalledWith('media-1', 'flow-project', expect.any(String), '4k', { timeoutMs: 600_000 })
    expect(fs.readFileSync(dest)).toEqual(png(4096, 2304))
    expect(fs.readFileSync(source)).toEqual(png(1376, 768))
    expect(flowVideoRepository.getAsset(asset.id)).toMatchObject({ filePath: dest, metadata: { previewOnly: false, downloadedQuality: '4k' } })
  })

  it('enfileira todas em 4K sem esperar, aprova prévias selecionadas e continua após falha de resolução', async () => {
    const project = projectRepository.create({ name: 'Lote Ultra', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'image_only' })
    service.importScenes(batch.id, [1, 2, 3].map(sceneNumber => ({ sceneNumber, mode: 'image_only' as const, imagePrompt: 'Palco' })))
    const png = (width: number, height: number) => {
      const bytes = Buffer.alloc(32)
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes)
      bytes.writeUInt32BE(width, 16)
      bytes.writeUInt32BE(height, 20)
      return bytes
    }
    const assets = flowVideoRepository.getBatch(batch.id)!.scenes.map(scene => {
      const job = flowVideoRepository.createJob({ batchId: batch.id, sceneId: scene.id, projectId: project.id, step: 'image', idempotencyKey: 'bulk4k-' + scene.id, providerId: 'flowpilot', isMock: false, requestPayload: {}, refsSnapshot: [] })
      flowVideoRepository.updateJob(job.id, { status: 'completed' })
      const source = path.join(outRoot, 'preview-' + scene.sceneNumber + '.png')
      fs.writeFileSync(source, png(1376, 768))
      const asset = flowVideoRepository.createAsset({ projectId: project.id, batchId: batch.id, sceneId: scene.id, jobId: job.id, kind: 'generated_image', filePath: source, mimeType: 'image/png', fileSize: 32, isMock: false, metadata: { mediaId: 'media-' + scene.sceneNumber, flowProjectId: 'flow-project', modelUsed: 'Nano Banana 2.1', nativeWidth: 1376, nativeHeight: 768, previewOnly: true } })
      flowVideoRepository.updateScene(scene.id, { selectedImageAssetId: asset.id, status: 'completed', activeJobId: null })
      return asset
    })
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'test' }))
    vi.spyOn(provider, 'getCredits').mockResolvedValue(null)
    const plan = vi.spyOn(provider, 'getKnownAccountPlanName').mockReturnValue('Google AI Pro')
    let releaseFirst!: () => void
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve })
    const remote = vi.spyOn(provider, 'downloadExistingMedia').mockImplementation(async (id, _project, dest) => {
      if (id === 'media-1') await firstGate
      fs.writeFileSync(dest, id === 'media-2' ? png(1376, 768) : png(4096, 2304))
      return { filePath: dest, mimeType: 'image/png', fileSize: 32 }
    })
    const local = new FlowVideoQueueService({ baseOutputRoot: outRoot, flowpilotProvider: provider, mockProvider })
    try {
      const assetIds = assets.map(asset => asset.id)
      const request = { projectId: project.id, assetIds, imageQuality: '4k' as const, videoQuality: 'saved' as const, declaredPlan: 'ultra' as const, bulkImage4k: true, approvePendingImageIds: assetIds }
      expect(() => local.enqueueProjectDownloads(request)).toThrow('requer Google AI Ultra')
      expect(local.listDownloadTasks(project.id)).toEqual([])
      plan.mockReturnValue(null)
      expect(local.enqueueProjectDownloads(request)).toEqual({ queued: 3, alreadyQueued: 0 })
      expect(remote).not.toHaveBeenCalled()
      await waitUntil(() => remote.mock.calls.length === 1)
      expect(local.listDownloadTasks(project.id).map(task => task.status)).toEqual(['queued', 'queued', 'running'])
      expect(local.enqueueProjectDownloads(request)).toEqual({ queued: 0, alreadyQueued: 3 })
      releaseFirst()
      await waitUntil(() => local.listDownloadTasks(project.id).every(task => ['completed', 'failed'].includes(task.status)))
      expect(local.listDownloadTasks(project.id).map(task => task.status)).toEqual(['completed', 'failed', 'completed'])
      expect(fs.readFileSync(path.join(projectDir, '1.png'))).toEqual(png(4096, 2304))
      expect(fs.existsSync(path.join(projectDir, '2.png'))).toBe(false)
      expect(fs.readFileSync(path.join(projectDir, '3.png'))).toEqual(png(4096, 2304))
      expect(remote.mock.calls.every(call => call[3] === '4k')).toBe(true)
      const remaining = { ...request, bulkImage4k: false, remainingImagesOnly: true }
      // O arquivo pode ter sido salvo fora do Atlas. Não o substitui nem chama o Flow.
      const externalFile = path.join(projectDir, '2.png')
      fs.writeFileSync(externalFile, png(2752, 1536))
      expect(local.enqueueProjectDownloads(remaining)).toEqual({ queued: 0, alreadyQueued: 0, skippedExisting: 3, skippedUnavailable: 0 })
      expect(remote).toHaveBeenCalledTimes(3)
      expect(fs.readFileSync(externalFile)).toEqual(png(2752, 1536))
      fs.unlinkSync(externalFile)
      // Uma cena que falhou sem salvar pode ser retomada, sem repetir as duas concluídas.
      remote.mockImplementation(async (_id, _project, dest) => {
        fs.writeFileSync(dest, png(4096, 2304))
        return { filePath: dest, mimeType: 'image/png', fileSize: 32 }
      })
      expect(local.enqueueProjectDownloads(remaining)).toEqual({ queued: 1, alreadyQueued: 0, skippedExisting: 2, skippedUnavailable: 0 })
      expect(local.enqueueProjectDownloads(remaining)).toEqual({ queued: 0, alreadyQueued: 1, skippedExisting: 2, skippedUnavailable: 0 })
      await waitUntil(() => local.listDownloadTasks(project.id).every(task => ['completed', 'failed'].includes(task.status)))
      expect(remote).toHaveBeenCalledTimes(4)
      expect(remote.mock.calls[3]?.[0]).toBe('media-2')
      expect(fs.readFileSync(externalFile)).toEqual(png(4096, 2304))
      expect(local.enqueueProjectDownloads(remaining)).toEqual({ queued: 0, alreadyQueued: 0, skippedExisting: 3, skippedUnavailable: 0 })

    } finally { releaseFirst(); local.stop() }
  })

  it('repõe apenas vagas de imagens confirmadas, sem reenviar a cena em download nem liberar vídeos', () => {
    const project = projectRepository.create({name:'Pipeline de downloads', projectType:'music', projectFolderPath:projectDir})
    const batch = service.createBatch({ projectId: project.id, mode: 'image_only' })
    service.importScenes(batch.id, Array.from({length:4}, (_, i) => ({
      sceneNumber: i + 1, mode: 'image_only' as const, imagePrompt: 'Imagem ' + i,
    })))
    const scenes = flowVideoRepository.getBatch(batch.id)!.scenes.map((scene, i) => ({
      ...scene, status: i < 3 ? 'generating_image' as const : 'queued' as const,
    }))
    const input = {scenes, batchStatus:'running' as const, approvalPolicy:'manual' as const,
      batchWaitPolicy:'continue_others' as const, maxConcurrency:3, maxImageOnlyConcurrency:3}
    expect(pickNextVideoQueueAction(input)).toEqual({type:'wait', reason:'capacity'})
    const downloading = new Set([scenes[1]!.id])
    expect(pickNextVideoQueueAction({...input, imageResultsDownloading: downloading})).toMatchObject({
      type:'submit_image', sceneId: scenes[3]!.id,
    })
    const mixed = scenes.map((scene, i) => i === 3 ? {...scene, mode:'direct_video' as const} : scene)
    expect(pickNextVideoQueueAction({...input, scenes:mixed, imageResultsDownloading:downloading})).toEqual({type:'wait',reason:'capacity'})
    expect(pickNextVideoQueueAction({...input, batchStatus:'paused', imageResultsDownloading:downloading})).toEqual({type:'wait',reason:'paused'})
  })

  it('prepara referências autorizadas em grupo, sem POST de geração, e ignora conector antigo', async () => {
    const project = projectRepository.create({name:'Prewarm', projectType:'music', projectFolderPath:projectDir})
    const folder = fs.mkdtempSync(path.join(outRoot, 'refs-'))
    fs.writeFileSync(path.join(folder, 'cantor.png'), 'imagem cantor')
    fs.writeFileSync(path.join(folder, 'banda.png'), 'imagem banda')
    const imported = flowImagesRegistry.importReferenceFolder(project.id, folder).images
    const calls: {path:string; body:unknown}[] = []
    let supported = false
    const engine = new FlowPilotHttpProvider(() => ({
      httpUrl:'http://127.0.0.1:47825', authToken:'test-ref-prewarm',
    }), { fetchImpl: async (url, init) => {
      const route = new URL(String(url)).pathname
      if (route === '/health') return new Response(JSON.stringify({ok:true,atlasConcurrency:{supportsReferencePrewarm:supported}}))
      calls.push({path:route,body:JSON.parse(String(init?.body))})
      return new Response(JSON.stringify({prepared:true,count:2}))
    } })
    expect(await engine.prepareProjectReferences('flow-project', imported)).toBe(false)
    expect(calls).toEqual([])
    supported = true
    expect(await engine.prepareProjectReferences('flow-project', [{...imported[0]!,uploadRightsConsented:false}])).toBe(false)
    expect(calls).toEqual([])
    expect(await engine.prepareProjectReferences('flow-project', imported)).toBe(true)
    expect(calls).toEqual([{path:'/media/prepare-references',body:{
      project:'flow-project', ingredients:imported.map(ref=>path.resolve(ref.localPath)),acceptUploadRights:true,
    }}])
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
    expect(finished.concurrency).toBe(3)
    expect(finished.scenes.every((scene) => scene.status === 'completed' && scene.jobs.length === 1 && scene.assets.length === 1)).toBe(true)
  })


  it('organiza vídeos legados na pasta videos, sem apagar originais nem sobrescrever outro vídeo', async () => {
    const project = projectRepository.create({ name: 'Legado', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'direct_video' })
    service.importScenes(batch.id, [{ sceneNumber: 1, mode: 'direct_video', videoPrompt: 'Festival' }])
    const scene = flowVideoRepository.getBatch(batch.id)!.scenes[0]!
    const oldDir = path.join(projectDir, 'flow-videos', `lote-${batch.id.slice(0,8)}`, 'cena-01')
    fs.mkdirSync(oldDir, { recursive: true })
    const oldFile = path.join(oldDir, 'v1-direto.mp4')
    fs.writeFileSync(oldFile, 'legacy video')
    fs.mkdirSync(path.join(projectDir, 'videos'))
    fs.writeFileSync(path.join(projectDir, 'videos', '1.mp4'), 'user file')
    const asset = flowVideoRepository.createAsset({ projectId: project.id, batchId: batch.id, sceneId: scene.id, jobId: null, kind: 'direct_video', filePath: oldFile, mimeType: 'video/mp4', fileSize: 12, isMock: true })
    flowVideoRepository.updateScene(scene.id, { selectedVideoAssetId: asset.id, status: 'completed' })
    await service.getWorkspaceSnapshot(project.id)
    expect(flowVideoRepository.getAsset(asset.id)?.filePath).toBe(path.join(projectDir, 'videos', '1-v2.mp4'))
    expect(fs.readFileSync(oldFile, 'utf8')).toBe('legacy video')
    expect(fs.readFileSync(path.join(projectDir, 'videos', '1.mp4'), 'utf8')).toBe('user file')
    expect(fs.readFileSync(path.join(projectDir, 'videos', '1-v2.mp4'), 'utf8')).toBe('legacy video')
    await service.getWorkspaceSnapshot(project.id)
    expect(fs.readdirSync(path.join(projectDir, 'videos')).sort()).toEqual(['1-v2.mp4', '1.mp4'])
  })

  it('envia referências selecionadas e tags explícitas, inclusive vídeo sem referências', async () => {
    const project = projectRepository.create({ name: 'Festival', projectType: 'music', projectFolderPath: projectDir })
    for (const tag of ['cantor', 'banda', 'cenario']) {
      const filename = path.join(projectDir, tag + '.png')
      fs.writeFileSync(filename, tag)
      const registered = flowStudioRepository.upsertTag({ projectId: project.id, name: tag, imagePaths: [filename] })
      flowImagesRegistry.registerExplicitTagReferences(project.id, [registered])
    }
    const images = flowImagesRegistry.syncProjectImages(project.id)
    const band = images.find(item => item.tagKey === 'banda')!
    const stage = images.find(item => item.tagKey === 'cenario')!
    const batch = service.createBatch({ projectId: project.id, mode: 'direct_video', concurrency: 3 })
    service.importScenes(batch.id, [
      { sceneNumber: 1, mode: 'direct_video', videoPrompt: 'Público chegando' },
      { sceneNumber: 2, mode: 'direct_video', videoPrompt: '[cantor] em cena' },
      { sceneNumber: 3, mode: 'direct_video', videoPrompt: '[cantor] no festival' },
      { sceneNumber: 4, mode: 'direct_video', videoPrompt: '[cantor] e [banda]' },
    ])
    const scenes = flowVideoRepository.getBatch(batch.id)!.scenes
    service.updateScene(scenes[2]!.id, { refOverrides: createExactReferenceSelection([band, stage]) })
    service.updateScene(scenes[3]!.id, { refOverrides: createExactReferenceSelection([]) })
    expect(flowVideoRepository.getBatch(batch.id)!.scenes[3]!.refOverrides.selectionMode).toBe('exact')
    const sent = new Map<number, string[]>()
    const submit = mockProvider.submitVideo.bind(mockProvider)
    vi.spyOn(mockProvider, 'submitVideo').mockImplementation(async request => {
      sent.set(request.sceneNumber, request.references.map(ref => ref.id))
      return submit(request)
    })
    await service.startBatch(batch.id, { confirmedPaidRun: true, bulk: true })
    await waitUntil(() => flowVideoRepository.getBatch(batch.id)!.status === 'completed')
    expect(sent.get(1)).toEqual([])
    expect(sent.get(2)).toEqual([images.find(item => item.tagKey === 'cantor')!.id])
    expect(sent.get(3)).toEqual([images.find(item => item.tagKey === 'cantor')!.id, band.id, stage.id])
    expect(sent.get(4)).toEqual([images.find(item => item.tagKey === 'cantor')!.id, band.id])
  })

  it('envia os IDs congelados pelo Editor e recusa cenário revogado antes de enfileirar',async()=>{
    const project=projectRepository.create({name:'Editor · show',projectType:'music',projectFolderPath:projectDir})
    for(const tag of ['cantor','cenario']){
      const filename=path.join(projectDir,tag+'.png')
      fs.writeFileSync(filename,tag)
      const registered=flowStudioRepository.upsertTag({projectId:project.id,name:tag,imagePaths:[filename]})
      flowImagesRegistry.registerExplicitTagReferences(project.id,[registered])
    }
    const stage=flowImagesRegistry.syncProjectImages(project.id).find(r=>r.tagKey==='cenario')!
    const batch=service.createBatch({projectId:project.id,mode:'direct_video'})
    const lock={...createExactReferenceSelection([stage]),editorReferenceLock:true}
    service.importScenes(batch.id,[{sceneNumber:1,mode:'direct_video',videoPrompt:'Plateia',refOverrides:lock}],false,true)
    const scene=flowVideoRepository.getBatch(batch.id)!.scenes[0]!
    expect(scene.refOverrides.editorReferenceLock).toBe(true)
    flowImagesRegistry.updateImageMeta(stage.id,{uploadRightsConsented:false,approvalStatus:'rejected'})
    const submit=vi.spyOn(mockProvider,'submitVideo')
    await expect(service.startBatch(batch.id,{confirmedPaidRun:true})).rejects.toThrow(/referência do plano do Editor/i)
    expect(submit).not.toHaveBeenCalled()
    flowImagesRegistry.updateImageMeta(stage.id,{uploadRightsConsented:true,approvalStatus:'approved',reusable:true})
    await service.startBatch(batch.id,{confirmedPaidRun:true})
    await waitUntil(()=>flowVideoRepository.getBatch(batch.id)!.status==='completed')
    expect(submit.mock.calls[0]?.[0].references.map(r=>r.id)).toEqual([stage.id])
  })

  it('aplica referências comuns a todos os vídeos, inclusive novos, sem substituir referências das imagens', async () => {
    const project = projectRepository.create({ name: 'Festival', projectType: 'music', projectFolderPath: projectDir })
    for (const tag of ['cantor', 'banda', 'cenario']) {
      const filename = path.join(projectDir, tag + '.png')
      fs.writeFileSync(filename, tag)
      const registered = flowStudioRepository.upsertTag({ projectId: project.id, name: tag, imagePaths: [filename] })
      flowImagesRegistry.registerExplicitTagReferences(project.id, [registered])
    }
    const images = flowImagesRegistry.syncProjectImages(project.id)
    const singer = images.find(item => item.tagKey === 'cantor')!
    const stage = images.find(item => item.tagKey === 'cenario')!
    const batch = service.createBatch({ projectId: project.id, mode: 'mixed', concurrency: 3 })
    service.importScenes(batch.id, [
      { sceneNumber: 1, mode: 'direct_video', videoPrompt: 'Plateia' },
      { sceneNumber: 2, mode: 'direct_video', videoPrompt: '[cantor] no palco' },
      { sceneNumber: 3, mode: 'image_only', imagePrompt: 'Outra cena' },
    ])
    const scenes = flowVideoRepository.getBatch(batch.id)!.scenes
    service.updateScene(scenes[0]!.id, { refOverrides: createExactReferenceSelection([singer]) })
    service.updateScene(scenes[2]!.id, { refOverrides: createExactReferenceSelection([singer]) })
    service.updateBatch(batch.id, { batchRefOverrides: { ...createExactReferenceSelection([stage]), videoOnly: true }, applyVideoRefsToAllScenes: true })
    const updated = flowVideoRepository.getBatch(batch.id)!
    expect(updated.batchRefOverrides).toMatchObject({ videoOnly: true, includeIds: [stage.id] })
    expect(updated.scenes[0]!.refOverrides.includeIds).toEqual([])
    expect(updated.scenes[2]!.refOverrides.includeIds).toEqual([singer.id])
    service.addScene(batch.id, { mode: 'direct_video', videoPrompt: 'Entrada do festival' })
    const sent = new Map<number, string[]>()
    const submit = mockProvider.submitVideo.bind(mockProvider)
    vi.spyOn(mockProvider, 'submitVideo').mockImplementation(async request => {
      sent.set(request.sceneNumber, request.references.map(ref => ref.id)); return submit(request)
    })
    const ids = flowVideoRepository.getBatch(batch.id)!.scenes.filter(s => s.mode === 'direct_video').map(s => s.id)
    await service.startBatch(batch.id, { onlySceneIds: ids, confirmedPaidRun: true, bulk: true })
    await waitUntil(() => flowVideoRepository.getBatch(batch.id)!.scenes.filter(s => s.mode === 'direct_video').every(s => s.status === 'completed'))
    expect(sent.get(1)).toEqual([stage.id])
    expect(sent.get(2)).toEqual([stage.id, singer.id])
    expect(sent.get(4)).toEqual([stage.id])
    expect(sent.has(3)).toBe(false)
  })

  it('Gerar todos em vídeos usa três vagas e repõe a cena que termina primeiro sem enfileirar imagens da outra aba', async () => {
    const project = projectRepository.create({ name: 'Projeto sintético', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'mixed', concurrency: 1 })
    service.importScenes(batch.id, [
      ...Array.from({ length: 6 }, (_, i) => ({
        sceneNumber: i + 1, mode: 'direct_video' as const, videoPrompt: `Vídeo ${i + 1}`,
      })),
      { sceneNumber: 7, mode: 'image_only' as const, imagePrompt: 'Imagem separada' },
    ])
    const ids = flowVideoRepository.getBatch(batch.id)!.scenes.filter(s => s.mode === 'direct_video').map(s => s.id)
    const submitted = new Map<number, string>()
    const released = new Set<string>()
    const submit = mockProvider.submitVideo.bind(mockProvider)
    const getJob = mockProvider.getJob.bind(mockProvider)
    vi.spyOn(mockProvider, 'submitVideo').mockImplementation(async request => {
      const result = await submit(request)
      submitted.set(request.sceneNumber, result.externalJobId)
      return result
    })
    vi.spyOn(mockProvider, 'getJob').mockImplementation(async id =>
      released.has(id) ? getJob(id) : { externalJobId: id, status: 'running' })
    const snapshot = () => flowVideoRepository.getBatch(batch.id)!
    const statuses = () => snapshot().scenes.map(s => s.status)
    await service.startBatch(batch.id, { onlySceneIds: ids, confirmedPaidRun: true, bulk: true })
    await waitUntil(() => submitted.size === 3)
    expect(snapshot().concurrency).toBe(3)
    expect(statuses()).toEqual(['generating_video', 'generating_video', 'generating_video', 'queued', 'queued', 'queued', 'draft'])
    released.add(submitted.get(2)!)
    await waitUntil(() => submitted.size === 4)
    expect(statuses()).toEqual(['generating_video', 'completed', 'generating_video', 'generating_video', 'queued', 'queued', 'draft'])
    released.add(submitted.get(1)!)
    await waitUntil(() => submitted.size === 5)
    released.add(submitted.get(3)!)
    await waitUntil(() => submitted.size === 6)
    for (const id of submitted.values()) released.add(id)
    await waitUntil(() => statuses().slice(0, 6).every(s => s === 'completed'))
    expect(statuses()[6]).toBe('draft')
    expect(snapshot().scenes.slice(0, 6).every(s => s.jobs.length === 1 && s.assets.length === 1)).toBe(true)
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

  async function interruptedBatch(title: string) {
    const project = projectRepository.create({ name: title, projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, title, mode: 'direct_video' })
    service.importScenes(batch.id, [1, 2].map(n => ({ sceneNumber: n, mode: 'direct_video' as const, videoPrompt: `Cena ${n}` })))
    for (const scene of flowVideoRepository.getBatch(batch.id)!.scenes) flowVideoRepository.updateScene(scene.id, { status: 'queued' })
    flowVideoRepository.updateBatch(batch.id, { status: 'running' })
    return batch.id
  }

  it('ao reabrir o Atlas continua o lote interrompido há pouco', async () => {
    const id = await interruptedBatch('Recente')
    await service.reconcileOnBoot()
    await waitUntil(() => flowVideoRepository.getBatch(id)!.status === 'completed')
    expect(flowVideoRepository.getBatch(id)!.scenes.every(s => s.jobs.length === 1)).toBe(true)
  })

  it('ao reabrir o Atlas pausa o lote antigo com motivo e não envia nada', async () => {
    const id = await interruptedBatch('Antigo')
    activeDb!.prepare('UPDATE flow_video_batches SET updated_at = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', id)
    await service.reconcileOnBoot()
    const batch = flowVideoRepository.getBatch(id)!
    expect(batch.status).toBe('paused')
    expect(batch.scenes.flatMap(s => s.jobs)).toHaveLength(0)
    const snapshot = await service.getWorkspaceSnapshot(batch.projectId, id)
    expect(snapshot?.activeBatch?.notice).toContain('Clique em Continuar')
  })

  it('não mexe nos lotes do Live Director ao reabrir', async () => {
    const id = await interruptedBatch('Live Director — Clipe')
    await service.reconcileOnBoot()
    await new Promise(r => setTimeout(r, 60))
    expect(flowVideoRepository.getBatch(id)!.status).toBe('running')
    expect(flowVideoRepository.getBatch(id)!.scenes.flatMap(s => s.jobs)).toHaveLength(0)
  })

  it('botão de gerar desabilitado tenta de novo sozinho, no máximo duas vezes', async () => {
    const original = mockProvider.getJob.bind(mockProvider)
    const getJob = vi.spyOn(mockProvider, 'getJob').mockImplementation(async id => ({ ...(await original(id)), status: 'failed', assets: [], errorMessage: 'The Start generation button did not become enabled.' }))
    const project = projectRepository.create({ name: 'Botão', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'direct_video' })
    service.importScenes(batch.id, [{ sceneNumber: 1, mode: 'direct_video', videoPrompt: 'Cena' }])
    await service.startBatch(batch.id, { confirmedPaidRun: true })
    await waitUntil(() => flowVideoRepository.getBatch(batch.id)!.scenes[0]!.status === 'failed')
    expect(flowVideoRepository.getBatch(batch.id)!.scenes[0]!.jobs).toHaveLength(3)
    getJob.mockRestore()
  })

  it('cena à espera de confirmação não impede as outras e o lote não fica gerando para sempre', async () => {
    const project = projectRepository.create({ name: 'Confirmar', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'direct_video' })
    service.importScenes(batch.id, [1, 2].map(n => ({ sceneNumber: n, mode: 'direct_video' as const, videoPrompt: `Cena ${n}` })))
    const [held] = flowVideoRepository.getBatch(batch.id)!.scenes
    const job = flowVideoRepository.createJob({ batchId: batch.id, sceneId: held!.id, projectId: project.id, step: 'video', idempotencyKey: 'x', providerId: 'mock', isMock: true, requestPayload: {}, refsSnapshot: [] })
    flowVideoRepository.updateJob(job.id, { status: 'reconciliation_required', reconciliationRequired: true })
    flowVideoRepository.updateScene(held!.id, { status: 'paused' })
    await service.startBatch(batch.id, { confirmedPaidRun: true })
    await waitUntil(() => flowVideoRepository.getBatch(batch.id)!.status === 'paused')
    const after = flowVideoRepository.getBatch(batch.id)!
    expect(after.scenes.map(s => s.status)).toEqual(['paused', 'completed'])
    expect(after.scenes[0]!.jobs).toHaveLength(1)
    await expect(service.startBatch(batch.id, { onlySceneIds: [held!.id], confirmedPaidRun: true })).rejects.toThrow('aguardando reconciliação')
  })

  it('recibo perdido: encontra o pedido pelo prompt e acompanha sem reenviar', async () => {
    service.stop()
    let posts = 0
    let body: Record<string, unknown> = {}
    let createdAt = ''
    const engine = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47825', authToken: 'test-local' }), { fetchImpl: async (url, init) => {
      const route = new URL(String(url)).pathname
      const json = (value: unknown) => new Response(JSON.stringify(value))
      if (route === '/health') return json({ ok: true, version: 'test' })
      if (route === '/config') return json({ acceptUploadRights: false })
      if (route === '/models') return json([{ id: 'Nano Banana 3', type: 'image' }])
      if (route === '/projects') return json([{ id: 'flow-project-a', title: 'A' }])
      const remote = { id: 'job-perdido', status: 'running', createdAt, projectId: 'flow-project-a', request: { ...body, type: 'image' } }
      if (route === '/jobs' && init?.method === 'POST') {
        posts += 1; body = JSON.parse(String(init.body)); createdAt = new Date().toISOString()
        throw new Error('timeout')
      }
      if (route === '/jobs') return json([remote])
      if (route === '/jobs/job-perdido') return json(remote)
      return json({})
    } })
    service = new FlowVideoQueueService({ baseOutputRoot: outRoot, flowpilotProvider: engine })
    await service.updateProviderConfig({ activeProviderId: 'atlas_flow', autoStartFlowPilot: false })
    const project = projectRepository.create({ name: 'Recibo', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'image_only', flowProjectMode: 'existing', flowProjectId: 'flow-project-a' })
    service.addScene(batch.id, { mode: 'image_only', imagePrompt: 'Um palco' })
    const scene = flowVideoRepository.getBatch(batch.id)!.scenes[0]!
    service.updateScene(scene.id, { settings: { ...scene.settings, imageModel: 'Nano Banana 3', maxCreditsPerJob: 0 } })
    await service.startBatch(batch.id, { confirmedPaidRun: true })
    await waitUntil(() => flowVideoRepository.getScene(scene.id)!.status === 'paused')
    await waitUntil(() => flowVideoRepository.getScene(scene.id)!.status === 'generating_image', 9_000)
    expect(flowVideoRepository.getScene(scene.id)!.jobs[0]!.externalJobId).toBe('job-perdido')
    expect(posts).toBe(1)
  }, 15_000)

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
    stdioProvider.close()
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
    expect(doneScene.assets.every(a => a.approvalStatus === 'pending' && a.metadata.previewOnly === true && a.filePath.startsWith(outRoot))).toBe(true)
    expect(fs.existsSync(path.join(p1Folder, '1.png'))).toBe(false)
    expect(() => service.exportAssetToFolder(doneScene.assets[0]!.id, p1Folder)).toThrow('Aprove')
    const approved = await service.approveSceneImage(sceneId, doneScene.assets[0]!.id)
    expect(approved?.scenes[0]?.status).toBe('completed')
    expect(fs.existsSync(path.join(p1Folder, '1.png'))).toBe(false)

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

  it('persiste versões/padrão e não associa projeto remoto sem recibo', async () => {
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

    expect(flowVideoRepository.getBatch(batch.id)!.flowProjectId).toBeNull()
  })
  it('Atlas Flow nativo usa o mesmo sidecar, respeita limite zero e pausa envio incerto', async () => {
    const calls: Record<string, unknown>[] = []
    let fail = false
    const engine = new FlowPilotHttpProvider(() => ({
      httpUrl: 'http://127.0.0.1:47825', authToken: 'test-local',
    }), { fetchImpl: async (url, init) => {
      const route = new URL(String(url)).pathname
      if (route === '/health') return new Response(JSON.stringify({ok:true,version:'test'}))
      if (route === '/config') return new Response(JSON.stringify({acceptUploadRights:false}))
      if (route === '/models') return new Response(JSON.stringify([{id:'Nano Banana 3',type:'image'}]))
      if (route === '/projects') return new Response(JSON.stringify([{id:'flow-project-a',title:'A'}]))
      if (route === '/jobs' && init?.method === 'POST') {
        calls.push(JSON.parse(String(init.body)))
        if (fail) throw new Error('timeout')
        return new Response(JSON.stringify({id:'job-native',status:'queued',projectId:'flow-project-a'}))
      }
      if (route === '/jobs/job-native') return new Response(JSON.stringify({id:'job-native',status:'running',projectId:'flow-project-a'}))
      return new Response('{}')
    } })
    const local = new FlowVideoQueueService({baseOutputRoot:outRoot,flowpilotProvider:engine})
    try {
      const config = await local.updateProviderConfig({activeProviderId:'atlas_flow',autoStartFlowPilot:false})
      expect(config.capabilities.providerId).toBe('atlas_flow')
      expect(config.capabilities.authenticated).toBe(true)
      const project = projectRepository.create({name:'Native MCP',projectType:'music',projectFolderPath:projectDir})
      const batch = local.createBatch({projectId:project.id,mode:'image_only',flowProjectMode:'existing',flowProjectId:'flow-project-a'})
      local.addScene(batch.id,{mode:'image_only',imagePrompt:'One studio shot'})
      const scene = flowVideoRepository.getBatch(batch.id)!.scenes[0]!
      local.updateScene(scene.id,{settings:{...scene.settings,imageModel:'Nano Banana 3',maxCreditsPerJob:0}})
      fail = true
      await local.startBatch(batch.id,{confirmedPaidRun:true})
      await waitUntil(()=>flowVideoRepository.getBatch(batch.id)!.scenes[0]!.status==='paused')
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatchObject({project:'flow-project-a',type:'image',maxCredits:0})
      expect(flowVideoRepository.getBatch(batch.id)!.scenes[0]!.jobs[0]!.reconciliationRequired).toBe(true)
      await local.resumeBatch(batch.id)
      await new Promise(r=>setTimeout(r,120))
      expect(calls).toHaveLength(1)
    } finally { local.stop() }
  })

  it('carrega snapshot local sem aguardar conexão remota fria', async () => {
    let finish: (()=>void) | undefined
    const slow = new Promise<void>(r=>{finish=r})
    const engine = new FlowPilotHttpProvider(()=>({httpUrl:'http://127.0.0.1:47825',authToken:'test'}),{
      fetchImpl: async () => { await slow; return new Response('{}') },
    })
    const local = new FlowVideoQueueService({baseOutputRoot:outRoot,flowpilotProvider:engine})
    try {
      activeDb!.prepare("UPDATE app_settings SET value = 'atlas_flow' WHERE key = 'flow_video_active_provider'").run()
      const project = projectRepository.create({name:'Cold snapshot',projectType:'music',projectFolderPath:projectDir})
      const start = performance.now()
      const snapshot = await local.getWorkspaceSnapshot(project.id)
      expect(snapshot?.projectId).toBe(project.id)
      expect(performance.now()-start).toBeLessThan(1000)
      expect(snapshot?.capabilities.connected).toBe(false)
    } finally { finish?.(); local.stop() }
  })

  it('gera imagem, mantém aprovação manual, anima o frame escolhido e importa ambos pelo conector nativo', async () => {
    const routes: string[] = []
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1+sAAAAASUVORK5CYII=', 'base64')
    const video = Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypmp42'),Buffer.alloc(20)])
    const submitted: Record<string,unknown>[] = []
    let rights = false
    const engine = new FlowPilotHttpProvider(()=>({httpUrl:'http://127.0.0.1:47825',authToken:'test-native'}),{
      fetchImpl: async (url,init) => {
        const route=new URL(String(url)).pathname
        routes.push(route)
        if(route==='/health') return new Response(JSON.stringify({ok:true,version:'test'}))
        if(route==='/config') return new Response(JSON.stringify({acceptUploadRights:rights}))
        if(route==='/config/acceptUploadRights') {
          rights=JSON.parse(String(init?.body)).value==='true'
          return new Response('{}')
        }
        if(route==='/models') return new Response(JSON.stringify([
          {id:'Nano Banana 3',type:'image',ratios:['16:9']},
          {id:'Veo 3.1 - Lite',type:'video',ratios:['16:9'],durations:[8],resolutions:['720p']},
        ]))
        if(route==='/projects') return new Response(JSON.stringify([{id:'p-native',title:'Native'}]))
        if(route==='/jobs' && init?.method==='POST') {
          const req=JSON.parse(String(init.body))
          submitted.push(req)
          return new Response(JSON.stringify({id:'job-'+submitted.length,status:'queued',projectId:'p-native'}))
        }
        if(route==='/jobs/job-1/files/0') return new Response(png,{headers:{'content-type':'image/png'}})
        if(route==='/jobs/job-2/files/0') return new Response(video,{headers:{'content-type':'video/mp4'}})
        if(route==='/jobs/job-1' || route==='/jobs/job-2') {
          const id=route.split('/').at(-1)
          return new Response(JSON.stringify({id,status:'done',request:{project:'p-native'},credits:0,results:[
            {type:id==='job-1'?'image':'video',path:id==='job-1'?'generated.png':'generated.mp4',mimeType:id==='job-1'?'image/png':'video/mp4',mediaId:id+'-media'},
          ]}))
        }
        return new Response('{}')
      },
    })
    const local=new FlowVideoQueueService({baseOutputRoot:outRoot,flowpilotProvider:engine})
    try {
      await local.updateProviderConfig({activeProviderId:'atlas_flow',autoStartFlowPilot:false})
      const discoveryRequests = routes.filter(r => ['/models','/projects','/credits','/doctor'].includes(r)).length
      const project=projectRepository.create({name:'Full MCP',projectType:'music',projectFolderPath:projectDir})
      const batch=local.createBatch({projectId:project.id,mode:'image_then_animate',approvalPolicy:'manual',flowProjectMode:'existing',flowProjectId:'p-native'})
      local.addScene(batch.id,{mode:'image_then_animate',imagePrompt:'Studio scene',motionPrompt:'Slow dolly'})
      const read=()=>flowVideoRepository.getBatch(batch.id)!.scenes[0]!
      local.updateScene(read().id,{settings:{...read().settings,imageModel:'Nano Banana 3',videoModel:'Veo 3.1 - Lite',durationSec:8,resolution:'720p',maxCreditsPerJob:0}})
      await local.startBatch(batch.id,{confirmedPaidRun:true})
      await waitUntil(()=>read().status==='waiting_image_approval')
      expect(submitted).toHaveLength(1)
      const image=read().assets[0]!
      expect(fs.existsSync(image.filePath)).toBe(true)
      await local.approveSceneImage(read().id,image.id)
      await waitUntil(()=>read().status==='completed')
      expect(submitted).toHaveLength(2)
      expect(submitted[1]).toMatchObject({type:'video',project:'p-native',startFrame:image.filePath,maxCredits:0,model:'Veo 3.1 - Lite',duration:8,upscale:'original'})
      expect(submitted[1]).not.toHaveProperty('resolution')
      expect(read().assets.map(a=>a.kind)).toEqual(['generated_image','animated_video'])
      expect(read().assets.every(a=>fs.existsSync(a.filePath))).toBe(true)
      await waitUntil(() => flowVideoRepository.getBatch(batch.id)!.status === 'completed')
      expect(routes.filter(r => ['/models','/projects','/credits','/doctor'].includes(r))).toHaveLength(discoveryRequests)
    } finally {local.stop()}
  })

  it('regenera cena image_only em modo auto criando v2 real sem reaproveitar silenciosamente a v1', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1+sAAAAASUVORK5CYII=', 'base64')
    const submitted: Record<string, unknown>[] = []
    const engine = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47826', authToken: 'test-regen' }), {
      fetchImpl: async (url, init) => {
        const route = new URL(String(url)).pathname
        if (route === '/health') return new Response(JSON.stringify({ ok: true, version: 'test' }))
        if (route === '/config') return new Response(JSON.stringify({ acceptUploadRights: true }))
        if (route === '/models') return new Response(JSON.stringify([{ id: 'Nano Banana 3', type: 'image', ratios: ['16:9'] }]))
        if (route === '/projects') return new Response(JSON.stringify([{ id: 'p-regen', title: 'Regen' }]))
        if (route === '/jobs' && init?.method === 'POST') {
          submitted.push(JSON.parse(String(init.body)))
          return new Response(JSON.stringify({ id: 'regen-' + submitted.length, status: 'queued', projectId: 'p-regen' }))
        }
        if (route.endsWith('/files/0')) return new Response(png, { headers: { 'content-type': 'image/png' } })
        if (route.startsWith('/jobs/regen-')) {
          const id = route.split('/').at(-1)
          return new Response(JSON.stringify({
            id,
            status: 'done',
            request: { project: 'p-regen' },
            credits: 0,
            results: [{ type: 'image', path: `${id}.png`, mimeType: 'image/png', mediaId: `${id}-media` }],
          }))
        }
        return new Response('{}')
      },
    })
    const local = new FlowVideoQueueService({ baseOutputRoot: outRoot, flowpilotProvider: engine })
    try {
      await local.updateProviderConfig({ activeProviderId: 'atlas_flow', autoStartFlowPilot: false })
      const project = projectRepository.create({ name: 'Regen Image', projectType: 'music', projectFolderPath: projectDir })
      const batch = local.createBatch({
        projectId: project.id,
        mode: 'image_only',
        approvalPolicy: 'manual',
        flowProjectMode: 'existing',
        flowProjectId: 'p-regen',
      })
      local.addScene(batch.id, { mode: 'image_only', imagePrompt: 'Stage frontal medium shot' })
      const read = () => flowVideoRepository.getBatch(batch.id)!.scenes[0]!
      await local.startBatch(batch.id, { confirmedPaidRun: true })
      await waitUntil(() => read().status === 'completed' && read().assets.length === 1)
      expect(submitted).toHaveLength(1)
      const firstId = read().selectedImageAssetId

      await local.regenerateScene(read().id, 'auto', true)
      await waitUntil(() => read().status === 'completed' && read().assets.length === 2)
      expect(submitted).toHaveLength(2)
      expect(read().assets.map((a) => a.version)).toEqual([1, 2])
      expect(read().selectedImageAssetId).not.toBe(firstId)
    } finally {
      local.stop()
    }
  })

  it('bloqueia colisão cross-scene quando o provedor devolve mediaId já pertencente a outra cena do mesmo lote', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1+sAAAAASUVORK5CYII=', 'base64')
    const DUPLICATE_MEDIA_ID = 'd9c6f8c2-af6f-4a3e-886b-2c25d0c6d7df'
    let submittedCount = 0
    const engine = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47827', authToken: 'test-dup-media' }), {
      fetchImpl: async (url, init) => {
        const route = new URL(String(url)).pathname
        if (route === '/health') return new Response(JSON.stringify({ ok: true, version: 'test' }))
        if (route === '/config') return new Response(JSON.stringify({ acceptUploadRights: true }))
        if (route === '/models') return new Response(JSON.stringify([{ id: 'Nano Banana 3', type: 'image', ratios: ['16:9'] }]))
        if (route === '/projects') return new Response(JSON.stringify([{ id: 'p-dup-media', title: 'Dup Media' }]))
        if (route === '/jobs' && init?.method === 'POST') {
          submittedCount += 1
          return new Response(JSON.stringify({ id: 'dup-' + submittedCount, status: 'queued', projectId: 'p-dup-media' }))
        }
        if (route.endsWith('/files/0')) return new Response(png, { headers: { 'content-type': 'image/png' } })
        if (route === '/jobs/dup-1' || route === '/jobs/dup-2') {
          const id = route.split('/').at(-1)
          // Ambas as cenas recebem exatamente o mesmo mediaId (simulando roubo cross-scene do provedor)
          return new Response(JSON.stringify({
            id,
            status: 'done',
            request: { project: 'p-dup-media' },
            credits: 0,
            results: [{ type: 'image', path: `${id}.png`, mimeType: 'image/png', mediaId: DUPLICATE_MEDIA_ID }],
          }))
        }
        return new Response('{}')
      },
    })
    const local = new FlowVideoQueueService({ baseOutputRoot: outRoot, flowpilotProvider: engine })
    try {
      await local.updateProviderConfig({ activeProviderId: 'atlas_flow', autoStartFlowPilot: false })
      const project = projectRepository.create({ name: 'Cross-Scene Dup', projectType: 'music', projectFolderPath: projectDir })
      const batch = local.createBatch({
        projectId: project.id,
        mode: 'image_only',
        approvalPolicy: 'manual',
        flowProjectMode: 'existing',
        flowProjectId: 'p-dup-media',
      })
      local.addScene(batch.id, { mode: 'image_only', imagePrompt: 'Cena 01 Microfone isolado' })
      local.addScene(batch.id, { mode: 'image_only', imagePrompt: 'Cena 02 Pátio vazio do show' })
      const scenes = () => flowVideoRepository.getBatch(batch.id)!.scenes
      // Gera Cena 1 primeiro (fica dona do DUPLICATE_MEDIA_ID)
      await local.regenerateScene(scenes()[0]!.id, 'image', true)
      await waitUntil(() => scenes()[0]!.status === 'completed' && scenes()[0]!.assets.length === 1)
      expect(scenes()[0]!.assets[0]!.metadata?.mediaId).toBe(DUPLICATE_MEDIA_ID)

      // Gera Cena 2 recebendo o MESMO mediaId -> DEVE ser bloqueada e pausada para reconciliação sem gravar asset duplicado
      await local.regenerateScene(scenes()[1]!.id, 'image', true)
      await waitUntil(() => scenes()[1]!.status === 'paused')
      const scene2 = scenes()[1]!
      expect(scene2.assets).toHaveLength(0)
      expect(scene2.errorMessage).toMatch(/Cena 01/i)
      expect(scene2.jobs[0]?.status).toBe('reconciliation_required')
      expect(scene2.jobs[0]?.reconciliationRequired).toBe(true)
    } finally {
      local.stop()
    }
  })

  it('reconcilia cena de imagem por evidência (falha definitiva -> failed, incerto -> mantém pausado até acknowledgeSceneReconciliation)', async () => {
    const project = projectRepository.create({ name: 'Reconcile Scene Image', projectType: 'music', projectFolderPath: projectDir })
    const batch = service.createBatch({ projectId: project.id, mode: 'image_only', approvalPolicy: 'manual' })
    service.addScene(batch.id, { mode: 'image_only', imagePrompt: 'Cena falha definitiva' })
    service.addScene(batch.id, { mode: 'image_only', imagePrompt: 'Cena incerta pos-envio' })
    const [sceneFail, sceneUncertain] = flowVideoRepository.getBatch(batch.id)!.scenes

    const jobFail = flowVideoRepository.createJob({
      projectId: project.id,
      batchId: batch.id,
      sceneId: sceneFail!.id,
      step: 'image',
      idempotencyKey: 'reconcile-fail-1',
      providerId: mockProvider.id,
      isMock: true,
      requestPayload: {},
      refsSnapshot: [],
    })
    flowVideoRepository.updateJob(jobFail.id, {
      externalJobId: 'ext-definitive-fail',
      status: 'reconciliation_required',
      reconciliationRequired: true,
    })
    flowVideoRepository.updateScene(sceneFail!.id, { status: 'paused', activeJobId: null, errorMessage: 'Aguardando confirmação' })

    const jobUncertain = flowVideoRepository.createJob({
      projectId: project.id,
      batchId: batch.id,
      sceneId: sceneUncertain!.id,
      step: 'image',
      idempotencyKey: 'reconcile-uncertain-1',
      providerId: mockProvider.id,
      isMock: true,
      requestPayload: {},
      refsSnapshot: [],
    })
    flowVideoRepository.updateJob(jobUncertain.id, {
      externalJobId: 'ext-post-submit-uncertain',
      status: 'reconciliation_required',
      reconciliationRequired: true,
    })
    flowVideoRepository.updateScene(sceneUncertain!.id, { status: 'paused', activeJobId: null, errorMessage: 'Aguardando confirmação' })

    const submitSpy = vi.spyOn(mockProvider, 'submitImage')
    vi.spyOn(mockProvider, 'getJob').mockImplementation(async (externalJobId) => {
      if (externalJobId === 'ext-definitive-fail') {
        return { externalJobId, status: 'failed', errorMessage: 'Nano Banana 3 quota exceeded' }
      }
      return {
        externalJobId,
        status: 'failed',
        errorCode: 'post_submit_uncertain',
        errorMessage: 'Submit sem confirmação final no Flow',
      }
    })

    // 1) Falha definitiva comprovada pelo provedor -> limpa trava sem disparar novo envio
    const outcomeFail = await service.reconcileSceneImage(sceneFail!.id)
    expect(outcomeFail).toBe('proceed')
    expect(submitSpy).not.toHaveBeenCalled()
    const updatedFail = flowVideoRepository.getScene(sceneFail!.id)!
    expect(updatedFail.status).toBe('failed')
    expect(updatedFail.jobs.find((j) => j.id === jobFail.id)?.reconciliationRequired).toBe(false)
    expect(updatedFail.jobs.find((j) => j.id === jobFail.id)?.status).toBe('failed')

    // 2) post_submit_uncertain -> mantém pausado e bloqueado até confirmação humana explícita
    const outcomeUncertain = await service.reconcileSceneImage(sceneUncertain!.id)
    expect(outcomeUncertain).toBe('blocked_transient')
    expect(flowVideoRepository.getScene(sceneUncertain!.id)?.status).toBe('paused')
    expect(flowVideoRepository.getScene(sceneUncertain!.id)?.jobs.find((j) => j.id === jobUncertain.id)?.reconciliationRequired).toBe(true)

    // 3) Confirmação humana explícita libera cena sem enviar automaticamente
    service.acknowledgeSceneReconciliation(sceneUncertain!.id)
    expect(submitSpy).not.toHaveBeenCalled()
    const unlocked = flowVideoRepository.getScene(sceneUncertain!.id)!
    expect(unlocked.status).toBe('failed')
    expect(unlocked.jobs.find((j) => j.id === jobUncertain.id)?.reconciliationRequired).toBe(false)
    expect(unlocked.jobs.find((j) => j.id === jobUncertain.id)?.status).toBe('failed')
  })

})
