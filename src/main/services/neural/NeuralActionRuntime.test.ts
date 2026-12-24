import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { EditorTimeline } from '../../../shared/editor/types'

// Só a sessão, o computador autorizado e a janela do sistema são simulados.
// Broker, executor, diário durável e banco são os reais, em um perfil temporário.
const native = vi.hoisted(() => ({ response: 1, dialogs: [] as Array<{ message: string; detail: string }> }))
vi.mock('electron', () => ({
  app: undefined,
  BrowserWindow: { fromWebContents: () => ({ isDestroyed: () => false }) },
  dialog: { showMessageBox: async (_parent: unknown, options: { message: string; detail: string }) => {
    native.dialogs.push(options)
    return { response: native.response }
  } },
}))
vi.mock('../supabase/atlasSupabase', () => ({
  getAtlasSupabase: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: 'owner-a' }, access_token: 'test' } }, error: null }) } }),
}))
vi.mock('../security/ownerStationGate', async importOriginal => ({
  ...await importOriginal<object>(), ownerStationGate: { assertAllowed: async () => undefined, getState: () => ({ allowed: true }) },
}))

import { getDb, initDatabase } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { startElectronInProcessCentralBroker, stopElectronInProcessCentralBroker } from '../aiStudio/mcp/atlasCentralBroker'
import { trackEditorExecution } from '../editor/EditorExecutionFence'
import { expandBeatCuts } from '../../../shared/neural/editorPackage'
import type { NeuralEditorAction } from '../../../shared/neural/editorActions'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { confirmNeuralLockAction, listNeuralLockActions, proposeNeuralEditorPackage, setNeuralActionAccess, undoNeuralEditorAction } from './NeuralActionRuntime'

const query = { expectedAccountId: 'owner-a', projectId: 'project-a', editorProjectId: 'editor-a' }
const frame = { parent: null }
const event = { senderFrame: frame, sender: { isDestroyed: () => false } } as unknown as IpcMainInvokeEvent
const clip = (id: string, start: number) => ({
  id, assetId: 'video-a', trackId: 'v', role: 'media', start, inPoint: 0, outPoint: 4, sourceDuration: 8, fadeIn: 0, fadeOut: 0,
  scale: 1, opacity: 1, fit: 'cover', volume: 0, muted: true, effects: [], effectId: null, text: null,
  animation: { inId: null, outId: null, comboId: null, inDuration: 0.6, outDuration: 0.6 },
})
const actions: NeuralEditorAction[] = [
  { op: 'set_color_grade', clipId: 'c1', colorGrade: { contrast: 1.1, saturation: 1.2 } },
  { op: 'set_fades', clipId: 'c2', fadeIn: 0.5, fadeOut: 0 },
  ...expandBeatCuts('c1', [1, 2, 3], { scale: 1, opacity: 1, fit: 'cover' }, 1.2),
]
const read = () => aiStudioRepository.getEditorTimelineWithVersion('editor-a')!
async function propose() {
  const state = read()
  return proposeNeuralEditorPackage({ ...query, expectedVersion: state.version, actions })
}
const confirm = (plan: { planId: string; planHash: string }) => confirmNeuralLockAction(event, { ...query, planId: plan.planId, planHash: plan.planHash })

beforeAll(async () => {
  await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!)
  const db = getDb(), now = '2026-12-24T12:00:00.000Z'
  db.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('channel-a', 'Cantor', now, now)
  db.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('profile-a', 'owner-a', 'channel-a', 'Cantor', now, now)
  db.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run('project-a', 'Música', 'channel-a', now, now)
  db.prepare('INSERT INTO editor_projects(id,name,music_project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('editor-a', 'Clipe', 'project-a', 'channel-a', now, now)
  db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('run-a', 'owner-a', 'project-a', 'channel-a', 'editor-a', now, now)
  const timeline = { ...read().timeline, tracks: [{ id: 'v', kind: 'video', name: 'Vídeo', muted: false, locked: false }], clips: [clip('c1', 0), clip('c2', 4)] }
  aiStudioRepository.commitEditorTimelineOptimistic({ editorProjectId: 'editor-a', expectedVersion: read().version, nextTimeline: timeline as unknown as EditorTimeline })
  setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
  await startElectronInProcessCentralBroker()
  await setNeuralActionAccess('owner-a', true)
})
afterAll(async () => { await stopElectronInProcessCentralBroker() })
beforeEach(() => { native.response = 1; native.dialogs.length = 0 })

it('aplica o pacote com uma confirmação e desfaz com um clique, voltando à timeline exata', async () => {
  const before = read()
  const plan = await propose()
  expect(read()).toEqual(before)
  const done = await confirm(plan)
  expect(done).toMatchObject({ state: 'succeeded', undo: 'available', receipt: { newVersion: before.version + 1 } })
  expect(native.dialogs).toHaveLength(1)
  expect(native.dialogs[0]!.message).toBe('Aplicar o pacote em 2 clipes?')
  expect(native.dialogs[0]!.detail).toContain('4 trechos, cortes em 0:01,0, 0:02,0, 0:03,0')
  const after = read()
  expect(after.version).toBe(before.version + 1)
  expect(after.timeline.clips.map(c => [c.start, c.scale, c.fadeIn])).toEqual([[0, 1, 0], [1, 1.2, 0], [2, 1, 0], [3, 1.2, 0], [4, 1, 0.5]])

  expect(await undoNeuralEditorAction({ ...query, planId: plan.planId })).toMatchObject({ undo: 'done' })
  expect(read().timeline).toEqual(before.timeline)
  const version = read().version
  expect(await undoNeuralEditorAction({ ...query, planId: plan.planId })).toMatchObject({ undo: 'done' })
  expect(read().version).toBe(version)
  expect((await listNeuralLockActions(query))[0]).toMatchObject({ planId: plan.planId, undo: 'done' })
})

it('cancelar na janela do sistema não muda nada', async () => {
  const before = read()
  native.response = 0
  expect((await confirm(await propose())).state).toBe('proposed')
  expect(read()).toEqual(before)
})

it('não desfaz por cima de edições feitas depois, nem com a IA usando o editor', async () => {
  const plan = await propose()
  await confirm(plan)
  const release = trackEditorExecution('editor-a', 'direcao')
  await expect(undoNeuralEditorAction({ ...query, planId: plan.planId })).rejects.toThrow(/IA está trabalhando/)
  release()
  const applied = read()
  aiStudioRepository.commitEditorTimelineOptimistic({ editorProjectId: 'editor-a', expectedVersion: applied.version, nextTimeline: { ...applied.timeline, clips: applied.timeline.clips.slice(1) } })
  const edited = read()
  expect(await undoNeuralEditorAction({ ...query, planId: plan.planId })).toMatchObject({ undo: 'changed' })
  expect(read()).toEqual(edited)
  await expect(undoNeuralEditorAction({ ...query, planId: '5923eccd-89ee-40c6-b731-17b6906cba15' })).rejects.toThrow(/não disponível/)
})
