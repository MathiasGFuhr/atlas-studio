import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../../db/database'

const mocks = vi.hoisted(() => ({ owner: vi.fn(), station: vi.fn(), allowed: { value: true }, accessor: vi.fn() }))
let activeDb: AppDatabase
vi.mock('../../../db/database', async original => ({ ...await original<typeof import('../../../db/database')>(),
  getDb: () => activeDb, requestDatabasePersistSoon: () => true, flushDatabasePersist: () => undefined }))
vi.mock('../NeuralIdentity', () => ({ resolveNeuralOwner: mocks.owner }))
vi.mock('../../security/ownerStationGate', () => ({ ownerStationGate: { assertAllowed: mocks.station, getState: () => ({ allowed: mocks.allowed.value }) } }))
vi.mock('../../../ipc/aiStudioHandlers', () => ({ getAiStudioOrchestrator: mocks.accessor }))

import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { channelRepository } from '../../../repositories/channelRepository'
import { editorRepository } from '../../../repositories/editorRepository'
import { lipSyncRefRepository } from '../../../repositories/lipSyncRefRepository'
import { musicRepository } from '../../../repositories/musicRepository'
import { projectRepository } from '../../../repositories/projectRepository'
import { promptRepository } from '../../../repositories/promptRepository'
import { quickPromptRepository } from '../../../repositories/quickPromptRepository'
import { shortsRepository } from '../../../repositories/shortsRepository'
import { taskRepository } from '../../../repositories/taskRepository'
import { NEURAL_STUDIO_SPECS, type NeuralStudioAction } from '../../../../shared/neural/actions/studio'
import { parseNeuralProductionAction } from '../../../../shared/neural/productionActions'
import { AiStudioProductionOrchestrator } from '../../aiStudio/AiStudioProductionOrchestrator'
import { createIsolatedTestDb, makeTinyPng } from '../../aiStudio/aiStudioTestDb'
import { setNeuralEnabled } from '../NeuralAccessPolicy'
import { studioFamily } from './studio'
import { NeuralNoEffectError } from './types'

const owner = 'owner-a', now = '2026-12-23T08:00:00.000Z', scope = { ownerUserId: owner, projectId: 'project-a' }
const request = (n: number) => 'neural-production-00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const current = async () => undefined
let dir = '', folder = '', runId = '', orchestrator: AiStudioProductionOrchestrator

async function run(action: NeuralStudioAction, n = 1, assertCurrent: () => Promise<void> = current) {
  const { fingerprint } = await studioFamily.preview(scope, action)
  return studioFamily.dispatch(scope, action, fingerprint, request(n), assertCurrent)
}
/** Minimal real PCM file, so the canonical duration probe has something true to read. */
function wav(file: string, seconds: number) {
  const data = Buffer.alloc(8000 * 2 * seconds), h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(8000, 24); h.writeUInt32LE(16000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40)
  fs.writeFileSync(file, Buffer.concat([h, data]))
}
const scene = (n: number) => ({ sceneNumber: n, sceneKind: 'broll' as const, intervalClass: 'x', requiresLipSync: false, editStartSec: (n - 1) * 5, editEndSec: n * 5,
  genStartSec: (n - 1) * 5, genEndSec: n * 5, syncOffsetSec: 0, flowPrompt: 'Quadro ' + n, veoPrompt: 'Vídeo ' + n, ltxPrompt: '', attributes: { sceneId: 'B0' + n } })
const concept = (title: string, slotIndex = 0) => aiStudioRepository.saveConceptProposal({ ownerUserId: owner, runId, projectId: 'project-a', slotIndex, title, format: 'narrative',
  musicalJustification: 'x', summaryScript: 'Roteiro ' + title, locations: ['Estrada'], wardrobeLooks: ['Jaqueta'], bandAndMicSetup: 'x', cinematographyLanguage: 'x',
  artistMovementDirection: 'x', editingStrategy: 'x', researchReferences: [], estimatedResources: { vocalScenes: 0, brollScenes: 2, estimatedFlowCredits: null, estimatedGpuMinutes: null } } as never)
const editor = () => aiStudioRepository.getEditorTimelineWithVersion(aiStudioRepository.getRun(runId)!.editorProjectId!)!
const short = (projectId: string, status = 'ready') => shortsRepository.create({ name: 'Short', sourcePath: path.join(dir, 'short.mp4'), sourceName: 'short.mp4', projectId, status, clips: [{ id: 'c1', title: 'Corte', description: 'Antes', start: 0, end: 10 }] } as never)

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neural-studio-')))
  folder = path.join(dir, 'projeto'); fs.mkdirSync(folder)
  vi.stubEnv('ATLAS_USER_DATA_DIR', path.join(dir, 'dados'))
  activeDb = await createIsolatedTestDb()
  activeDb.exec(`CREATE TABLE IF NOT EXISTS channel_prompts (id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`)
  activeDb.exec(`CREATE TABLE IF NOT EXISTS quick_prompt_favorites (item_id TEXT PRIMARY KEY, created_at TEXT NOT NULL)`)
  for (const c of ['channel-a', 'channel-b']) activeDb.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run(c, c, now, now)
  for (const [p, c] of [['project-a', 'channel-a'], ['project-b', 'channel-b']]) activeDb.prepare('INSERT INTO projects(id,name,folder_path,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(p, p, p === 'project-a' ? folder : null, c, now, now)
  const audio = path.join(dir, 'master.wav'); wav(audio, 10)
  activeDb.prepare('INSERT INTO music_tracks(id,project_id,channel_id,name,original_path,preview_path,duration,captions_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run('track-a', 'project-a', 'channel-a', 'Faixa', audio, audio, 10, JSON.stringify([{ start: 0, end: 2, text: 'Primeiro verso' }]), now, now)
  aiStudioRepository.upsertArtistProfile({ ownerUserId: owner, channelId: 'channel-a', stageName: 'Cantor' })
  runId = aiStudioRepository.createRun({ ownerUserId: owner, projectId: 'project-a', channelId: 'channel-a', trackId: 'track-a', autonomyLevel: 'step_by_step' }).id
  aiStudioRepository.saveStoryboardScenes({ ownerUserId: owner, runId, projectId: 'project-a', scenes: [scene(1), scene(2)] })
  setNeuralEnabled(owner, { expectedAccountId: owner, enabled: true })
  mocks.owner.mockReset().mockResolvedValue(owner); mocks.station.mockReset().mockResolvedValue(undefined); mocks.allowed.value = true
  orchestrator = new AiStudioProductionOrchestrator()
  mocks.accessor.mockReset().mockImplementation(() => orchestrator)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }) })

describe('contratos das ferramentas do Atlas', () => {
  it('recusam caminho, texto fora do limite, data inexistente, publicação afirmada e chaves extras', () => {
    const task = { kind: 'create_project_task', title: 'Rever', description: '', dueDate: '', priority: 'normal' }
    expect(parseNeuralProductionAction(task)).toEqual(task)
    for (const bad of [{ ...task, title: '' }, { ...task, title: 'a\nb' }, { ...task, dueDate: '2026-02-30' }, { ...task, priority: 'x' }, { ...task, path: 'C:/x' }, { ...task, description: 'x'.repeat(1501) },
      { kind: 'set_calendar_video_stage', videoId: 'v', stage: 'publicado' }, { kind: 'update_scene_prompt', runId: 'r', sceneNumber: 0, engine: 'flow', prompt: 'x' },
      { kind: 'export_local_preview', runId: 'r', outputFileName: 'x.mp4' }]) expect(parseNeuralProductionAction(bad)).toBeNull()
    expect(NEURAL_STUDIO_SPECS.every(s => s.lane === 'local' && s.catalog.cost === 'local_free')).toBe(true)
  })
})

describe('registros locais', () => {
  it('cria tarefa vinculada, grava recibo recuperável e não repete a mesma solicitação', async () => {
    const action = { kind: 'create_project_task', title: 'Rever capa', description: 'Detalhe', dueDate: '2026-12-30', priority: 'high' } as const
    const { fingerprint } = await studioFamily.preview(scope, action)
    expect(await studioFamily.dispatch(scope, action, fingerprint, request(1), current)).toEqual({ kind: 'observed', evidenceId: request(1) })
    expect(taskRepository.list()).toMatchObject([{ title: 'Rever capa', relatedType: 'music', relatedId: 'project-a', dueDate: '2026-12-30', priority: 'high' }])
    const again = await studioFamily.dispatch(scope, action, fingerprint, request(1), current).catch((e: unknown) => e)
    expect(again).toBeInstanceOf(Error); expect(again).not.toBeInstanceOf(NeuralNoEffectError)
    expect(taskRepository.list()).toHaveLength(1)
    expect(await studioFamily.recover!(scope, action, request(1))).toEqual({ kind: 'observed', evidenceId: request(1) })
    expect(await studioFamily.reconcile(scope, action, request(1))).toBe('completed')
    expect(await studioFamily.recover!(scope, action, request(2))).toBeNull()
    expect(await studioFamily.recover!(scope, { ...action, title: 'Outra' }, request(1))).toBeNull()
    expect(mocks.accessor).not.toHaveBeenCalled()
  })
  it('edita, conclui e reabre só tarefas do projeto ou do cantor, com valores anteriores na revisão', async () => {
    const mine = taskRepository.create({ title: 'Antes', relatedType: 'channel', relatedId: 'channel-a' })
    const foreign = taskRepository.create({ title: 'Alheia', relatedType: 'music', relatedId: 'project-b' }), loose = taskRepository.create({ title: 'Pessoal' })
    const edit = { kind: 'update_project_task', taskId: mine.id, title: 'Depois', description: '', dueDate: '', priority: 'normal' } as const
    const preview = await studioFamily.preview(scope, edit)
    expect(preview.detail.join('\n')).toContain('Título — antes:\nAntes'); expect(preview.detail.join('\n')).toContain('Título — depois:\nDepois')
    await run(edit, 1)
    await expect(studioFamily.preview(scope, edit)).rejects.toThrow('Nenhuma alteração')
    await run({ kind: 'set_project_task_status', taskId: mine.id, status: 'completed' }, 2); expect(taskRepository.get(mine.id)?.status).toBe('completed')
    await run({ kind: 'set_project_task_status', taskId: mine.id, status: 'pending' }, 3); expect(taskRepository.get(mine.id)?.status).toBe('pending')
    for (const t of [foreign, loose]) await expect(studioFamily.preview(scope, { kind: 'set_project_task_status', taskId: t.id, status: 'completed' })).rejects.toThrow('sem vínculo')
  })
  it('prompts: cria, edita e favorita só os exclusivos do projeto e do cantor comprovado', async () => {
    await run({ kind: 'save_project_prompt', name: 'Luz', text: 'Luz quente' }, 1)
    const p = quickPromptRepository.list({ projectId: 'project-a' }).find(x => x.name === 'Luz')!
    expect(p).toMatchObject({ projectId: 'project-a', isPublic: false })
    await run({ kind: 'update_project_prompt', promptId: p.id, name: 'Luz', text: 'Luz fria' }, 2)
    await run({ kind: 'favorite_project_prompt', promptId: p.id, favorite: 'sim' }, 3)
    expect(quickPromptRepository.get(p.id)?.text).toBe('Luz fria'); expect(quickPromptRepository.listFavorites()).toContain(p.id)
    const global = quickPromptRepository.create({ name: 'Global', text: 'x' })
    await expect(studioFamily.preview(scope, { kind: 'update_project_prompt', promptId: global.id, name: 'y', text: 'y' })).rejects.toThrow('não exclusivo')
    await run({ kind: 'create_channel_prompt', title: 'Voz', content: 'Grave' }, 4)
    const c = promptRepository.list({ channelId: 'channel-a' })[0]!
    await run({ kind: 'update_channel_prompt', promptId: c.id, title: 'Voz', content: 'Aguda' }, 5)
    expect(promptRepository.get(c.id)?.content).toBe('Aguda')
    const other = promptRepository.create({ channelId: 'channel-b', title: 'B', content: 'B' })
    await expect(studioFamily.preview(scope, { kind: 'update_channel_prompt', promptId: other.id, title: 'x', content: 'x' })).rejects.toThrow('outro cantor')
  })
  it('projeto, cantor, faixa, Shorts, agenda e LipSync mudam só os campos aprovados', async () => {
    await run({ kind: 'update_project_details', name: 'Novo nome', description: 'Nova' }, 1)
    expect(projectRepository.get('project-a')).toMatchObject({ name: 'Novo nome', description: 'Nova', channelId: 'channel-a' })
    await run({ kind: 'update_channel_details', name: 'Cantor novo', description: '' }, 2); expect(channelRepository.get('channel-a')?.name).toBe('Cantor novo')
    const audio = musicRepository.get('track-a')!.originalPath
    await run({ kind: 'rename_project_track', trackId: 'track-a', name: 'Faixa nova' }, 3); expect(musicRepository.get('track-a')).toMatchObject({ name: 'Faixa nova', originalPath: audio })
    const s = short('project-a')
    await run({ kind: 'rename_short_project', jobId: s.id, name: 'Short novo' }, 4)
    await run({ kind: 'update_short_copy', jobId: s.id, clipId: 'c1', title: 'Corte novo', description: 'Depois' }, 5)
    expect(shortsRepository.get(s.id)).toMatchObject({ name: 'Short novo', clips: [{ title: 'Corte novo', description: 'Depois', start: 0, end: 10 }] })
    const v = channelRepository.createVideo({ channelId: 'channel-a', projectId: 'project-a', title: 'Clipe', scheduledDate: '2026-12-30', status: 'colocando' } as never)
    await run({ kind: 'set_calendar_video_stage', videoId: v.id, stage: 'editando' }, 6); expect(channelRepository.getVideo(v.id)?.status).toBe('editando')
    fs.writeFileSync(path.join(dir, 'x.png'), makeTinyPng())
    const r = lipSyncRefRepository.create({ projectId: 'project-a', imagePath: path.join(dir, 'x.png'), label: 'Ref', prompt: 'Antes', lyrics: '' } as never)
    await run({ kind: 'update_lipsync_ref_text', refId: r.id, label: 'Ref', prompt: 'Depois', lyrics: 'Verso' }, 7)
    expect(lipSyncRefRepository.get(r.id)).toMatchObject({ prompt: 'Depois', lyrics: 'Verso', projectId: 'project-a' })
  })
  it('recusa Short alheio ou em análise e vídeo marcado como publicado', async () => {
    await expect(studioFamily.preview(scope, { kind: 'rename_short_project', jobId: short('project-b').id, name: 'x' })).rejects.toThrow('outro projeto')
    await expect(studioFamily.preview(scope, { kind: 'rename_short_project', jobId: short('project-a', 'analyzing').id, name: 'x' })).rejects.toThrow('em análise')
    const v = channelRepository.createVideo({ channelId: 'channel-a', projectId: 'project-a', title: 'Clipe', scheduledDate: '2026-12-30', status: 'publicado' } as never)
    await expect(studioFamily.preview(scope, { kind: 'set_calendar_video_stage', videoId: v.id, stage: 'editando' })).rejects.toThrow('publicado')
  })
})

describe('proteções comuns', () => {
  const action = { kind: 'rename_project_track', trackId: 'track-a', name: 'Nova' } as const
  it('recusa conta, projeto e consentimento inválidos', async () => {
    mocks.owner.mockResolvedValue('owner-b'); await expect(studioFamily.preview(scope, action)).rejects.toThrow()
    mocks.owner.mockResolvedValue(owner); await expect(studioFamily.preview({ ownerUserId: owner, projectId: 'project-b' }, action)).rejects.toThrow()
    setNeuralEnabled(owner, { expectedAccountId: owner, enabled: false }); await expect(studioFamily.preview(scope, action)).rejects.toThrow()
  })
  it('estado alterado, autorização revogada ou dono alterado após a revisão não têm efeito', async () => {
    const { fingerprint } = await studioFamily.preview(scope, action)
    musicRepository.update('track-a', { name: 'Mudou na tela' })
    await expect(studioFamily.dispatch(scope, action, fingerprint, request(1), current)).rejects.toBeInstanceOf(NeuralNoEffectError)
    await expect(run(action, 2, async () => { throw new Error('revogado') })).rejects.toBeInstanceOf(NeuralNoEffectError)
    await expect(run(action, 3, async () => { setNeuralEnabled(owner, { expectedAccountId: owner, enabled: false }) })).rejects.toBeInstanceOf(NeuralNoEffectError)
    setNeuralEnabled(owner, { expectedAccountId: owner, enabled: true })
    await expect(run(action, 4, async () => { activeDb.prepare("UPDATE ai_studio_runs SET owner_user_id='owner-b' WHERE id=?").run(runId) })).rejects.toBeInstanceOf(NeuralNoEffectError)
    expect(musicRepository.get('track-a')?.name).toBe('Mudou na tela')
  })
  it('erro depois de iniciar a escrita fica incerto, nunca “sem efeito”', async () => {
    vi.spyOn(musicRepository, 'update').mockImplementation(() => { throw new Error('disco') })
    const error = await run(action).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error); expect(error).not.toBeInstanceOf(NeuralNoEffectError)
    expect(await studioFamily.recover!(scope, action, request(1))).toBeNull()
  })
})

describe('storyboard, conceito e legendas', () => {
  it('altera o prompt da cena pela instância viva do orquestrador', async () => {
    await run({ kind: 'update_scene_prompt', runId, sceneNumber: 2, engine: 'veo', prompt: 'Vídeo novo' })
    expect(mocks.accessor).toHaveBeenCalledTimes(1); expect(mocks.accessor).toHaveBeenCalledWith()
    expect(aiStudioRepository.listStoryboardScenes(runId, owner).map(s => s.veoPrompt)).toEqual(['Vídeo 1', 'Vídeo novo'])
  })
  it('nunca usa outra instância: se o acesso oficial falha, nada acontece', async () => {
    mocks.accessor.mockImplementation(() => { throw new Error('indisponível') })
    await expect(run({ kind: 'update_scene_prompt', runId, sceneNumber: 2, engine: 'veo', prompt: 'Vídeo novo' })).rejects.toBeInstanceOf(NeuralNoEffectError)
    for (const file of fs.readdirSync(__dirname).filter(f => /^studio.*\.ts$/.test(f) && !f.includes('.test.'))) {
      const source = fs.readFileSync(path.join(__dirname, file), 'utf8')
      expect(source, file).not.toMatch(/defaultAiStudioOrchestrator|new AiStudioProductionOrchestrator/)
    }
  })
  it('recusa com geração em aberto e produção de outra conta', async () => {
    activeDb.prepare(`INSERT INTO ai_studio_async_jobs(job_id,request_id,owner_user_id,project_id,run_id,tool_name,status,created_at,updated_at) VALUES ('j','r',?,?,?,'x','running',?,?)`).run(owner, 'project-a', runId, now, now)
    await expect(studioFamily.preview(scope, { kind: 'update_scene_prompt', runId, sceneNumber: 1, engine: 'flow', prompt: 'x' })).rejects.toThrow('em aberto')
    await expect(studioFamily.preview(scope, { kind: 'update_scene_prompt', runId: 'outra', sceneNumber: 1, engine: 'flow', prompt: 'x' })).rejects.toThrow('Produção ausente')
  })
  it('aprova o conceito sem iniciar direção de arte e só no modo passo a passo', async () => {
    const c = concept('Estrada'), art = vi.spyOn(orchestrator, 'runArtDirection')
    const action = { kind: 'approve_creative_concept', runId, conceptId: c.id } as const
    expect(await run(action)).toMatchObject({ kind: 'observed' })
    expect(aiStudioRepository.getRun(runId)?.approvedConceptId).toBe(c.id); expect(art).not.toHaveBeenCalled()
    await expect(studioFamily.preview(scope, action)).rejects.toThrow('já tem conceito')
    activeDb.prepare("UPDATE ai_studio_runs SET approved_concept_id=NULL, autonomy_level='autonomous_bounded' WHERE id=?").run(runId)
    await expect(studioFamily.preview(scope, action)).rejects.toThrow('direção de arte com IA')
  })
  it('exporta legendas e confere o arquivo gravado; sem pasta, recusa', async () => {
    await run({ kind: 'export_captions_file', runId, format: 'srt' })
    expect(fs.readFileSync(path.join(folder, '02_Legendas', 'legendas-revisadas.srt'), 'utf8')).toContain('Primeiro verso')
    expect((await studioFamily.preview(scope, { kind: 'export_captions_file', runId, format: 'srt' })).detail.join(' ')).toContain('será substituído')
    activeDb.prepare("UPDATE projects SET folder_path=NULL WHERE id='project-a'").run()
    await expect(studioFamily.preview(scope, { kind: 'export_captions_file', runId, format: 'srt' })).rejects.toThrow('pasta')
  })
})

describe('Editor', () => {
  const assemble = () => run({ kind: 'assemble_editor_timeline', runId }, 1)
  function editByHand() {
    const t = editor(), timeline = structuredClone(t.timeline)
    timeline.clips.find(c => c.text?.title === 'Primeiro verso')!.text!.title = 'Verso revisado à mão'
    editorRepository.updateProject(t.editorProjectId, { timeline })
    return editor()
  }
  it('monta, preserva edição manual, restaura a montagem da IA e volta pela versão salva', async () => {
    expect((await studioFamily.preview(scope, { kind: 'assemble_editor_timeline', runId })).detail.join(' ')).toContain('por preencher')
    expect(await assemble()).toMatchObject({ kind: 'observed' })
    const original = editor(); expect(original.timeline.clips.length).toBeGreaterThan(0)
    editByHand(); expect(editorRepository.getAiTimelineMeta(original.editorProjectId).hasManualEdits).toBe(true)
    await run({ kind: 'assemble_editor_timeline', runId }, 2)
    const titles = () => editor().timeline.clips.map(c => c.text?.title)
    expect(titles()).toContain('Verso revisado à mão')
    const before = editor()
    expect((await studioFamily.preview(scope, { kind: 'restore_ai_timeline', runId })).detail.join(' ')).toContain('edições manuais saem')
    await run({ kind: 'restore_ai_timeline', runId }, 3)
    expect(editor().version).toBe(before.version + 1); expect(titles()).toContain('Primeiro verso'); expect(titles()).not.toContain('Verso revisado à mão')
    const saved = editorRepository.listTimelineSnapshots(before.editorProjectId).find(s => s.version === before.version)!
    const back = { kind: 'rollback_editor_timeline', runId, snapshotId: saved.snapshotId } as const
    await run(back, 4)
    expect(titles()).toContain('Verso revisado à mão')
    expect(await studioFamily.recover!(scope, back, request(4))).toEqual({ kind: 'observed', evidenceId: request(4) })
    // Lost Neural receipt: the canonical idempotency row still proves the rollback.
    activeDb.prepare('DELETE FROM ai_studio_idempotency WHERE request_id = ?').run(request(4) + ':studio')
    expect(await studioFamily.recover!(scope, back, request(4))).toEqual({ kind: 'observed', evidenceId: request(4) })
  })
  it('timeline alterada depois da revisão e produção pausada não têm efeito', async () => {
    await assemble(); editByHand()
    const action = { kind: 'restore_ai_timeline', runId } as const, { fingerprint } = await studioFamily.preview(scope, action), t = editor()
    editorRepository.updateProject(t.editorProjectId, { timeline: { ...structuredClone(t.timeline), clips: t.timeline.clips.slice(1) } })
    const version = editor().version
    await expect(studioFamily.dispatch(scope, action, fingerprint, request(5), current)).rejects.toBeInstanceOf(NeuralNoEffectError)
    expect(editor().version).toBe(version)
    aiStudioRepository.updateRunStatus(runId, { status: 'paused' })
    for (const kind of ['assemble_editor_timeline', 'restore_ai_timeline', 'export_local_preview'] as const) await expect(studioFamily.preview(scope, { kind, runId })).rejects.toThrow('pausada')
  })

  type Export = Parameters<AiStudioProductionOrchestrator['exportLocalPreview']>[2]
  /** Same files and metadata as the canonical export; no FFmpeg. */
  function write(opts: Export, over: Record<string, unknown> = {}) {
    const out = path.join(folder, '09_Exportacao', opts.outputFileName!); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, 'mp4 de teste')
    fs.writeFileSync(out.replace(/\.mp4$/, '-meta.json'), JSON.stringify({ exportKind: opts.exportKind, usedEditorTimeline: true, editorProjectId: editor().editorProjectId, verificationPassed: true,
      sha256: createHash('sha256').update('mp4 de teste').digest('hex'), ...over }))
    return { outputPath: out } as never
  }
  const action = () => ({ kind: 'export_local_preview', runId }) as const
  it('exporta em segundo plano, reconcilia pelo arquivo e não reenvia', async () => {
    await assemble()
    let finish = () => undefined as void
    const spy = vi.spyOn(orchestrator, 'exportLocalPreview').mockImplementation((_r, _o, opts) => new Promise(resolve => { finish = () => resolve(write(opts)) }))
    expect(await run(action(), 6)).toEqual({ kind: 'submitted', evidenceId: request(6) })
    expect(spy.mock.calls[0]![2]).toMatchObject({ exportKind: 'preview_experimental', useEditorTimeline: true })
    expect(await studioFamily.reconcile(scope, action(), request(6))).toBe('pending')
    finish(); await new Promise(r => setTimeout(r, 0))
    expect(await studioFamily.reconcile(scope, action(), request(6))).toBe('completed')
    expect(await studioFamily.recover!(scope, action(), request(6))).toEqual({ kind: 'observed', evidenceId: request(6) })
    expect(await studioFamily.recover!(scope, action(), request(7))).toBeNull()
    expect(spy).toHaveBeenCalledTimes(1)
  })
  it('arquivo adulterado, reprovado ou de outra exportação nunca vira concluído', async () => {
    await assemble()
    const spy = vi.spyOn(orchestrator, 'exportLocalPreview')
    spy.mockImplementationOnce(async (_r, _o, opts) => write(opts, { sha256: '0'.repeat(64) }))
    expect(await run(action(), 8)).toMatchObject({ kind: 'submitted' }); expect(await studioFamily.reconcile(scope, action(), request(8))).toBe('unknown')
    spy.mockImplementationOnce(async (_r, _o, opts) => { write(opts, { verificationPassed: false }); throw new Error('reprovado') })
    expect(await run(action(), 9)).toMatchObject({ kind: 'submitted' }); expect(await studioFamily.reconcile(scope, action(), request(9))).toBe('failed')
    spy.mockImplementationOnce(async (_r, _o, opts) => write({ ...opts, outputFileName: 'de-outra-tela.mp4' }))
    await expect(run(action(), 10)).rejects.toBeInstanceOf(NeuralNoEffectError)
    spy.mockImplementationOnce(async () => { throw new Error('bloqueada') })
    await expect(run(action(), 11)).rejects.toBeInstanceOf(NeuralNoEffectError)
  })
  it('vídeo final é recusado com cenas sem mídia', async () => {
    await assemble()
    await expect(studioFamily.preview(scope, { kind: 'export_final_video', runId })).rejects.toThrow('incompleta')
  })
})

describe('consultas e opções', () => {
  it('status traz contagens sem IDs, caminhos ou textos; tabela ausente falha fechada por linha', async () => {
    taskRepository.create({ title: 'SEGREDO', relatedType: 'music', relatedId: 'project-a' }); taskRepository.create({ title: 'Alheia', relatedType: 'music', relatedId: 'project-b' })
    const lines = await studioFamily.status!(scope), text = JSON.stringify(lines)
    expect(lines.find(l => l.label === 'Tarefas')?.value).toBe('1 pendentes · 0 concluídas')
    expect(lines.find(l => l.label === 'Storyboard')?.value).toContain('2 cenas'); expect(lines.length).toBeLessThanOrEqual(30)
    for (const secret of ['SEGREDO', 'project-a', runId, 'neural-studio-', 'Primeiro verso']) expect(text).not.toContain(secret)
    activeDb.exec('DROP TABLE channel_prompts')
    expect((await studioFamily.status!(scope)).find(l => l.label === 'Prompts do cantor')?.value).toBe('Leitura indisponível')
  })
  it('oferece só itens do projeto, todos aceitos pelo contrato', async () => {
    const mine = taskRepository.create({ title: 'Minha', relatedType: 'music', relatedId: 'project-a' }), foreign = taskRepository.create({ title: 'Alheia', relatedType: 'music', relatedId: 'project-b' })
    concept('Estrada'); await run({ kind: 'assemble_editor_timeline', runId }, 1)
    const options = await studioFamily.options!(scope), text = JSON.stringify(options)
    expect(options.length).toBeGreaterThan(5); expect(options.length).toBeLessThanOrEqual(40)
    for (const o of options) expect(parseNeuralProductionAction(o.action)).toEqual(o.action)
    expect(text).toContain(mine.id); expect(text).not.toContain(foreign.id); expect(text).not.toContain('neural-studio-')
    expect(options.map(o => o.action.kind)).toEqual(expect.arrayContaining(['approve_creative_concept', 'assemble_editor_timeline', 'export_local_preview', 'set_project_task_status']))
    expect(options.map(o => o.action.kind)).not.toContain('export_final_video')
  })
})
