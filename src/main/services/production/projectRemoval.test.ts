import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const trash = vi.hoisted(() => ({ item: vi.fn() }))
vi.mock('electron', () => ({ shell: { trashItem: trash.item }, app: { getPath: () => '', isPackaged: false }, BrowserWindow: { getAllWindows: () => [] } }))

import { getDb, initDatabase } from '../../db/database'
import { getUserDataPath } from '../../paths'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { catalogPreview } from '../atlasPreview/AtlasPreviewService'
import { describeProjectRemoval, removeProjectEverywhere, sweepDeletedProjectPreviews } from './projectRemoval'

const NOW = '2026-12-28T07:00:00.000Z'
const previewRoot = () => path.join(getUserDataPath(), 'atlas-preview')
const names = () => projectRepository.list({ workspace: 'all' }).map((p) => p.name)

function song(name: string) {
  const project = projectRepository.create({ name, projectType: 'music' })
  const trackId = randomUUID()
  const dir = path.join(getUserDataPath(), 'music', trackId)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'original.wav'), 'audio')
  getDb().prepare('INSERT INTO music_tracks(id,name,project_id,original_path,preview_path,duration,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(trackId, name, project.id, path.join(dir, 'original.wav'), '', 180, NOW, NOW)
  return { project, trackId, trackDir: dir }
}
function flow(name: string, sceneStatus = 'completed', batchStatus = 'paused') {
  const project = projectRepository.create({ name, projectType: 'music', workspace: 'flow' })
  const batch = randomUUID()
  getDb().prepare('INSERT INTO flow_video_batches(id,project_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(batch, project.id, 'Frames', batchStatus, NOW, NOW)
  getDb().prepare('INSERT INTO flow_video_scenes(id,batch_id,project_id,scene_number,mode,status,created_at,updated_at) VALUES(?,?,?,1,?,?,?,?)')
    .run(randomUUID(), batch, project.id, 'image_only', sceneStatus, NOW, NOW)
  return project
}
function preview(sourceProjectId: string, trackId: string, name: string, flowProjectId: string | null) {
  const id = randomUUID(), dir = path.join(previewRoot(), id)
  fs.mkdirSync(dir, { recursive: true })
  // "frames" com o app reaberto: o plano diz que está gerando, mas ninguém está trabalhando nele.
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ schemaVersion: 1, id, sourceProjectId, trackId, name, masterPath: '', masterUrl: '', duration: 180, mode: 'automatic', revision: 1,
    layoutId: 'l', layouts: [], references: [], scenes: [], captions: [{ start: 0, end: 1, text: 'a' }], approvedRevision: null, flowProjectId, flowBatchId: null,
    automation: { status: 'frames', phase: 'frames', references: [], sceneReferences: {} }, createdAt: NOW, updatedAt: NOW }))
  return { id, dir }
}
const setting = (key: string, value: unknown) => getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(key, JSON.stringify(value))

beforeAll(async () => { await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!) })
beforeEach(() => {
  getDb().exec("DELETE FROM editor_assets; DELETE FROM editor_projects; DELETE FROM music_tracks; DELETE FROM flow_video_scenes; DELETE FROM flow_video_batches; DELETE FROM projects; DELETE FROM app_settings WHERE key LIKE '%:v1:%';")
  fs.rmSync(previewRoot(), { recursive: true, force: true })
  trash.item.mockReset().mockImplementation(async (dir: string) => fs.rmSync(dir, { recursive: true }))
})

describe('excluir projeto', () => {
  it('leva junto tudo o que saiu dele e não toca nos outros projetos', async () => {
    const mine = song('A Good Look on Me'), other = song('Outra música')
    const mineFlow = flow('Atlas Preview · A Good Look on Me'), release = flow('Lançamento · A Good Look on Me'), clip = flow('Cenas do clipe')
    const otherFlow = flow('Atlas Preview · Outra música')
    const mounted = preview(mine.project.id, mine.trackId, 'A Good Look on Me', mineFlow.id)
    const kept = preview(other.project.id, other.trackId, 'Outra música', otherFlow.id)
    setting('release_package:v1:' + mine.project.id, { flowProjectId: release.id })
    setting('production_center:v1:' + mine.project.id, { flowProjectId: clip.id })
    editorRepository.createProject({ name: 'Edição', aspect: '16:9', musicProjectId: mine.project.id })
    const otherEditor = editorRepository.createProject({ name: 'Outra edição', aspect: '16:9', musicProjectId: other.project.id })

    expect(describeProjectRemoval(mine.project.id)).toEqual([
      { label: 'Atlas Preview', value: 'A Good Look on Me' },
      { label: 'Atlas Flow', value: 'Cenas do clipe, Lançamento · A Good Look on Me' },
      { label: 'Editor', value: 'Edição' },
      { label: 'Faixas', value: 'A Good Look on Me' },
    ])
    expect(await removeProjectEverywhere(mine.project.id)).toBe(true)

    expect(names().sort()).toEqual(['Atlas Preview · Outra música', 'Outra música'])
    expect(catalogPreview().previews.map((p) => p.id)).toEqual([kept.id])
    expect(editorRepository.listProjects().map((e) => e.id)).toEqual([otherEditor.id])
    expect(musicRepository.list().map((t) => t.id)).toEqual([other.trackId])
    expect(trash.item.mock.calls.map(([dir]) => dir).sort()).toEqual([mounted.dir, mine.trackDir].sort())
  })

  it('recusa antes de apagar qualquer coisa quando a montagem ainda gera imagens', async () => {
    const mine = song('Gerando'), mineFlow = flow('Atlas Preview · Gerando', 'generating_image', 'running')
    const mounted = preview(mine.project.id, mine.trackId, 'Gerando', mineFlow.id)
    editorRepository.createProject({ name: 'Edição', aspect: '16:9', musicProjectId: mine.project.id })
    await expect(removeProjectEverywhere(mine.project.id)).rejects.toThrow(/sendo gerados no Flow/)
    expect(names().sort()).toEqual(['Atlas Preview · Gerando', 'Gerando'])
    expect(editorRepository.listProjects()).toHaveLength(1)
    expect(fs.existsSync(mounted.dir)).toBe(true)
    expect(trash.item).not.toHaveBeenCalled()
  })

  it('mantém o projeto quando a Lixeira recusa a montagem', async () => {
    const mine = song('Presa')
    preview(mine.project.id, mine.trackId, 'Presa', null)
    trash.item.mockRejectedValue(new Error('arquivo em uso'))
    await expect(removeProjectEverywhere(mine.project.id)).rejects.toThrow(/em uso/)
    expect(names()).toEqual(['Presa'])
    expect(musicRepository.list()).toHaveLength(1)
  })
})

describe('restos de projetos já excluídos', () => {
  it('some a montagem cujo projeto foi excluído; sem prova da exclusão, fica', async () => {
    const gone = song('A Good Look on Me'), goneFlow = flow('Atlas Preview · A Good Look on Me')
    preview(gone.project.id, gone.trackId, 'A Good Look on Me', goneFlow.id)
    const alive = song('Viva'), livePreview = preview(alive.project.id, alive.trackId, 'Viva', null)
    // Banco restaurado de um backup antigo: nem o projeto nem a faixa existem, e isso não prova exclusão.
    const unknown = preview('sem-projeto', 'sem-faixa', 'Desconhecida', null)
    projectRepository.remove(gone.project.id)

    expect(await sweepDeletedProjectPreviews()).toBe(1)
    expect(names()).toEqual(['Viva'])
    expect(catalogPreview().previews.map((p) => p.id).sort()).toEqual([livePreview.id, unknown.id].sort())
    expect(musicRepository.list().map((t) => t.id)).toEqual([alive.trackId])
    expect(await sweepDeletedProjectPreviews()).toBe(0)
  })
})
