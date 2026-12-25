import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

let activeDb: AppDatabase

vi.mock('../../db/database', () => ({
  getDb: () => activeDb,
  requestDatabasePersistSoon: () => true,
  flushDatabasePersist: () => undefined,
}))
vi.mock('../../paths', () => ({
  getUserDataPath: () => os.tmpdir(),
  getDatabasePath: () => path.join(os.tmpdir(), 'atlas-remove-active.db'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { removeProject } from './musicVideoProjectService'

const NOW = '2026-12-25T12:00:00.000Z'
let projectId = ''

function comfy(batchStatus: string, jobStatus: string) {
  activeDb.prepare(`INSERT INTO comfy_batches (id, project_id, output_dir, status, created_at, updated_at)
    VALUES ('cb', ?, 'x', ?, ?, ?)`).run(projectId, batchStatus, NOW, NOW)
  activeDb.prepare(`INSERT INTO comfy_jobs (id, batch_id, ref_id, scene_number, image_path, audio_path, duration, seed, status, created_at, updated_at)
    VALUES ('cj', 'cb', 'r', 1, 'i', 'a', 5, 1, ?, ?, ?)`).run(jobStatus, NOW, NOW)
}

function flow(batchStatus: string, sceneStatus: string) {
  activeDb.prepare(`INSERT INTO flow_video_batches (id, project_id, title, status, created_at, updated_at)
    VALUES ('fb', ?, 'Lote', ?, ?, ?)`).run(projectId, batchStatus, NOW, NOW)
  activeDb.prepare(`INSERT INTO flow_video_scenes (id, batch_id, project_id, scene_number, status, created_at, updated_at)
    VALUES ('fs', 'fb', ?, 1, ?, ?, ?)`).run(projectId, sceneStatus, NOW, NOW)
}

function run(patch: Parameters<typeof aiStudioRepository.updateRunStatus>[1]) {
  const created = aiStudioRepository.createRun({ ownerUserId: 'u', projectId, autonomyLevel: 'autonomous_bounded' })
  aiStudioRepository.updateRunStatus(created.id, patch)
  return created
}

function asyncJob(status: string) {
  const created = run({ status: 'producing', productionState: 'paused' })
  activeDb.prepare(`INSERT INTO ai_studio_async_jobs (job_id, request_id, owner_user_id, project_id, run_id, tool_name, status, created_at, updated_at)
    VALUES ('aj', 'rq', 'u', ?, ?, 'flow_generate_broll', ?, ?, ?)`).run(projectId, created.id, status, NOW, NOW)
}

describe('excluir projeto com geração em andamento', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    projectId = projectRepository.create({ name: 'Clipe', projectType: 'music' }).id
  })

  it.each([
    ['LipSync renderizando', () => comfy('running', 'queued')],
    ['LipSync na fila', () => comfy('running', 'pending')],
    ['LipSync pausado com vídeo já enviado', () => comfy('paused', 'queued')],
    ['Flow gerando vídeo', () => flow('running', 'generating_video')],
    ['Flow na fila', () => flow('running', 'queued')],
    ['Flow pausado com imagem já enviada', () => flow('paused', 'generating_image')],
    ['Clipe com IA produzindo sozinho', () => run({ status: 'producing', productionState: 'generating' })],
    ['Clipe com IA pausado com envio em andamento', () => asyncJob('awaiting_provider')],
  ])('recusa: %s', (_name, seed) => {
    seed()
    expect(() => removeProject(projectId, { alsoRemovePublication: true })).toThrow(/gera(ção|ndo)/i)
    expect(projectRepository.get(projectId)).not.toBeNull()
  })

  it.each([
    ['sem nada em andamento', () => undefined],
    ['LipSync concluído', () => comfy('done', 'done')],
    ['LipSync pausado sem nada enviado', () => comfy('paused', 'pending')],
    ['Flow concluído', () => flow('completed', 'completed')],
    ['Flow pausado com cenas só na fila', () => flow('paused', 'queued')],
    ['Clipe com IA pausado', () => run({ status: 'producing', productionState: 'paused' })],
    ['Clipe com IA finalizado', () => run({ status: 'completed', productionState: 'exported' })],
    ['job interrompido em outra sessão', () => asyncJob('interrupted_recoverable')],
  ])('permite: %s', (_name, seed) => {
    seed()
    expect(removeProject(projectId)).toBe(true)
    expect(projectRepository.get(projectId)).toBeNull()
  })

  it('a recusa acontece antes de apagar a publicação do calendário', () => {
    const channel = channelRepository.create({ name: 'Canal' })
    const video = channelRepository.createVideo({
      channelId: channel.id, title: 'Clipe', scheduledDate: '2027-01-10', status: 'colocando', projectId,
    })
    flow('running', 'generating_video')
    expect(() => removeProject(projectId, { alsoRemovePublication: true })).toThrow()
    expect(channelRepository.getVideoByProjectId(projectId)?.id).toBe(video.id)
  })
})
