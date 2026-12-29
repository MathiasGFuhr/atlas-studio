import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  root: '', broken: '', channels: {} as Record<string, string>, editors: vi.fn(), listBatches: vi.fn(), removeProject: vi.fn(),
}))
vi.mock('../../paths', () => ({ getUserDataPath: () => mocks.root }))
vi.mock('../../repositories/projectRepository', () => ({ projectRepository: {
  get: (id: string) => ({ id, workspace: 'music', channelId: mocks.channels[id] ?? 'daniel', channelName: 'Daniel', name: 'Projeto ' + id }),
  list: () => [], remove: mocks.removeProject, create: () => ({ id: 'flow' }),
} }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: { listProjects: mocks.editors, listAssets: () => [], getProject: (id: string) => mocks.editors().find((e: { id: string }) => e.id === id) ?? null } }))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: {
  get: (id: string) => ({ id, projectId: id.replace('t', 'p'), name: 'Música ' + id, originalPath: path.join(mocks.root, id + '.wav') }), list: () => [],
} }))
vi.mock('../../repositories/flowImagesRegistry', () => ({ flowImagesRegistry: {} }))
vi.mock('../../repositories/flowVideoRepository', () => ({ flowVideoRepository: { listBatches: mocks.listBatches, getBatch: vi.fn(), getScene: vi.fn() } }))
vi.mock('../flow/video/FlowVideoQueueService', () => ({ flowVideoQueueService: {} }))
vi.mock('../liveDirector/LiveDirectorService', () => ({ readArtistCastForChannel: (id: string) => ({ channelId: id, stageName: id, bandMembers: [] }), readNeuralMemoriesForShow: async () => ({ block: '', count: 0, fixedRules: [] }) }))
vi.mock('../media/localImageUrl', () => ({ toAtlasMediaUrl: (f: string) => f }))
vi.mock('../editor/editorMedia', () => ({ buildWaveform: vi.fn() }))
vi.mock('../audio/ffmpeg', () => ({ runFfmpeg: vi.fn(), runFfmpegResult: vi.fn() }))
vi.mock('../audio/audioProbe', () => ({ probeAudioDuration: async (f: string) => (f.endsWith(mocks.broken || '?') ? null : 10) }))
vi.mock('./previewChatContext', () => ({ collectFullPreviewSystemContext: vi.fn() }))
vi.mock('../production/releaseAi', () => ({ runReleaseAi: vi.fn() }))
vi.mock('../audio/VoiceTranscriptionService', () => ({ isVoiceNotePath: () => true }))
vi.mock('../flow/FlowMusicPlanService', () => ({ getFlowMusicSnapshot: () => ({ plan: null }), analyzeFlowMusic: vi.fn() }))

import { createPreview, deletePreview, ideasFromOtherPreviews, openingsFromOtherPreviews, readPreviewPlan, getPreviewProjectDir, shotsFromOtherPreviews } from './AtlasPreviewService'
import { looksFromOtherPreviews } from './previewLooks'
import { createShow, deleteShow, getShow, reorderShow } from './PreviewShowService'
import { listShows, readShow, showOfPreview, writeShow } from './PreviewShowStore'
import { writeJsonDurable } from './durableJson'

const songs = (...ids: string[]) => ids.map((id) => ({ projectId: 'p' + id, trackId: 't' + id }))
const folders = (name: string) => { const dir = path.join(mocks.root, name); return fs.existsSync(dir) ? fs.readdirSync(dir) : [] }
const trash = async (dir: string) => { fs.rmSync(dir, { recursive: true, force: true }) }

beforeEach(() => {
  mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-show-')); mocks.broken = ''; mocks.channels = {}
  mocks.editors.mockReturnValue([]); mocks.listBatches.mockReturnValue([])
  for (const n of [1, 2, 3, 4, 5]) fs.writeFileSync(path.join(mocks.root, `t${n}.wav`), 'som ' + n)
})
afterEach(() => fs.rmSync(mocks.root, { recursive: true, force: true }))

describe('criar show', () => {
  it('cria uma montagem por música, na ordem, com a primeira definindo o visual', async () => {
    const { show, songs: view } = await createShow({ name: 'Ao vivo', songs: songs('2', '1', '3'), secondaryChannelId: null })
    expect(view.map((s) => s.name)).toEqual(['Projeto p2 · Música t2', 'Projeto p1 · Música t1', 'Projeto p3 · Música t3'])
    expect(show.leadId).toBe(show.songs[0])
    for (const id of show.songs) expect(readPreviewPlan(id)).toMatchObject({ showId: show.id, duration: 10, mode: 'automatic' })
    expect(show).toMatchObject({ name: 'Ao vivo', images: 'idle', videos: { status: 'idle', queue: [] }, preset: 'ltx-2.3-hq-b' })
    expect(view.every((s) => s.state === 'waiting')).toBe(true)
    expect(listShows().map((s) => s.id)).toEqual([show.id])
    expect(showOfPreview(show.songs[1]!)?.id).toBe(show.id)
  })
  it('recusa quantidade errada, música repetida e cantores diferentes', async () => {
    const make = (list: ReturnType<typeof songs>) => createShow({ name: '', songs: list, secondaryChannelId: null })
    await expect(make(songs('1'))).rejects.toThrow('Um show tem de 2 a 4 músicas.')
    await expect(make(songs('1', '2', '3', '4', '5'))).rejects.toThrow('Um show tem de 2 a 4 músicas.')
    await expect(make(songs('1', '1'))).rejects.toThrow('Esta música já está no show.')
    mocks.channels = { p2: 'outra' }
    await expect(make(songs('1', '2'))).rejects.toThrow('Todas as músicas do show precisam ser do mesmo cantor.')
    expect(folders('atlas-preview')).toEqual([])
  })
  it('se uma música falha, nada fica pela metade e o erro diz qual foi', async () => {
    mocks.broken = 't3.wav'
    await expect(createShow({ name: '', songs: songs('1', '2', '3'), secondaryChannelId: null })).rejects.toThrow(/Música t3/)
    expect(folders('atlas-preview')).toEqual([])
    expect(folders('atlas-shows')).toEqual([])
  })
})

describe('músicas do mesmo show', () => {
  it('dividem lugar e figurino, mas não repetem cenas nem aberturas', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2'), secondaryChannelId: null })
    const other = await createPreview({ projectId: 'p3', trackId: 't3', mode: 'automatic', importLive: false })
    const [first, second] = show.songs as [string, string]
    for (const id of [first, other.id]) {
      const p = readPreviewPlan(id)
      p.automation = { config: { concept: { title: 'Ideia ' + id, story: 's', scenery: 'c', lighting: 'l', palette: 'p', wardrobeSinger: 'jaqueta de couro preta', wardrobeSecond: '', wardrobeBand: '' } } } as never
      p.scenes = [{ id: 's' + id, track: 'audience', title: 'Cena ' + id, start: 0, end: 5, imagePrompt: 'Plano ' + id, motion: [], images: [], referenceIds: [], generation: null } as never]
      writeJsonDurable(path.join(getPreviewProjectDir(id), 'plan.json'), p)
    }
    expect(ideasFromOtherPreviews(second).join()).toContain(other.id)
    expect(ideasFromOtherPreviews(second).join()).not.toContain(first)
    expect(looksFromOtherPreviews(getPreviewProjectDir(second), ['daniel'])).toHaveLength(1)
    expect(openingsFromOtherPreviews(second).map((o) => o.title).sort()).toEqual(['Cena ' + first, 'Cena ' + other.id].sort())
    expect(shotsFromOtherPreviews(second)).toHaveLength(2)
  })
})

describe('situação de cada música', () => {
  it('produção que ficou sem ninguém trabalhando aparece pausada, não "criando"', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2'), secondaryChannelId: null })
    const p = readPreviewPlan(show.songs[0]!)
    p.automation = { status: 'frames', phase: 'frames', references: [], sceneReferences: {}, config: {} } as never
    writeJsonDurable(path.join(getPreviewProjectDir(p.id), 'plan.json'), p)
    expect(getShow(show.id).songs.map((s) => s.state)).toEqual(['paused', 'waiting'])
  })
})

describe('avisos da tela do show', () => {
  it('projeto apagado no Editor deixa de ser oferecido', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2'), secondaryChannelId: null })
    writeShow({ ...show, editorProjectId: 'e' }); mocks.editors.mockReturnValue([{ id: 'e' }])
    expect(getShow(show.id).show.editorProjectId).toBe('e')
    mocks.editors.mockReturnValue([]); expect(getShow(show.id).show.editorProjectId).toBeUndefined()
  })
  it('aviso antigo some quando a música fica pronta ou volta a gerar', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2'), secondaryChannelId: null }), [a] = show.songs as [string]
    writeJsonDurable(path.join(getPreviewProjectDir(a), 'plan.json'), { ...readPreviewPlan(a), approvedRevision: 1, revision: 1, automation: { status: 'review', phase: 'frames', references: [], sceneReferences: {}, config: {} } })
    writeShow({ ...show, notes: { [a]: '3 vídeos falharam.' } })
    const note = (status: string, scene: string) => { writeJsonDurable(path.join(getPreviewProjectDir(a), 'video-production', 'state.json'), { previewId: a, revision: 1, status, scenes: [{ sceneId: 's', status: scene }] }); return getShow(show.id).songs[0]!.note }
    expect(note('failed', 'failed')).toBe('3 vídeos falharam.'); expect(note('running', 'running')).toBeUndefined(); expect(note('complete', 'ready')).toBeUndefined()
  })
  it('visual encerrado antes de ficar pronto diz o que falta criar', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2'), secondaryChannelId: null })
    const lead = (status: string, jobs: object[]) => { writeJsonDurable(path.join(getPreviewProjectDir(show.leadId), 'plan.json'), { ...readPreviewPlan(show.leadId), automation: { status, phase: 'references', references: jobs.map((j, i) => ({ key: 'k' + i, dependencies: [], sourceIds: [], ...j })), sceneReferences: {}, config: {} } }); return getShow(show.id).visualMissing }
    const ready = { title: 'Cantor', status: 'ready', referenceId: 'r' }, failed = { title: 'Palco', status: 'failed' }
    expect(lead('review', [ready, failed])).toEqual(['Palco'])
    expect(lead('review', [ready, { ...failed, status: 'running' }])).toEqual([]); expect(lead('paused', [ready, failed])).toEqual([]); expect(lead('review', [ready])).toEqual([])
  })
})

describe('o que já pode gerar', () => {
  it('música aprovada pode gerar até ter todos os vídeos; prova de cenas que mudaram não vale', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2'), secondaryChannelId: null }), [a] = show.songs as [string]
    const save = (patch: object) => writeJsonDurable(path.join(getPreviewProjectDir(a), 'plan.json'), { ...readPreviewPlan(a), ...patch })
    const video = (status: string) => writeJsonDurable(path.join(getPreviewProjectDir(a), 'video-production', 'state.json'), { revision: 5, status, scenes: [] })
    const can = () => getShow(show.id).songs.map((s) => s.canGenerate)
    save({ automation: { status: 'review', phase: 'frames', references: [], sceneReferences: {}, config: {} }, revision: 5, approvedRevision: 5 })
    expect(can()).toEqual([true, false]); expect(getShow(show.id).songs.map((s) => s.started)).toEqual([true, false])
    video('failed'); expect(can()).toEqual([true, false])
    for (const status of ['running', 'complete']) { video(status); expect(can()).toEqual([false, false]) }
    writeShow({ ...readShow(show.id), proof: { previewId: a, revision: 5, sceneIds: [], status: 'review' } })
    expect(getShow(show.id).proofStale).toBe(false)
    save({ revision: 6 }); expect(getShow(show.id).proofStale).toBe(true); expect(can()).toEqual([false, false])
  })
})

describe('ordem e exclusão', () => {
  it('show gerando não é excluído', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2'), secondaryChannelId: null }), trash = vi.fn()
    for (const busy of [{ images: 'running' as const }, { videos: { status: 'running' as const, queue: [] } }, { proof: { previewId: show.leadId, revision: 1, sceneIds: [], status: 'running' as const } }]) {
      writeShow({ ...show, ...busy })
      await expect(deleteShow(show.id, trash)).rejects.toThrow('Pause o show antes de excluir.')
    }
    expect(trash).not.toHaveBeenCalled()
  })
  it('muda a ordem sem trocar quem define o visual', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2', '3'), secondaryChannelId: null })
    const [a, b, c] = show.songs as [string, string, string]
    const next = reorderShow(show.id, [c, a, b])
    expect(next.show.songs).toEqual([c, a, b]); expect(next.show.leadId).toBe(a)
    expect(getShow(show.id).songs.map((s) => s.previewId)).toEqual([c, a, b])
    expect(() => reorderShow(show.id, [a, b])).toThrow('A lista precisa ter as mesmas músicas do show.')
    expect(() => reorderShow(show.id, [a, a, b])).toThrow('A lista precisa ter as mesmas músicas do show.')
  })
  it('uma música do show não sai sozinha', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2'), secondaryChannelId: null })
    await expect(deletePreview(show.songs[0]!, trash)).rejects.toThrow('Esta música faz parte de um show. Exclua o show inteiro.')
  })
  it('música que sobrou de uma criação interrompida pode ser excluída sozinha', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2'), secondaryChannelId: null })
    fs.rmSync(path.join(mocks.root, 'atlas-shows', show.id), { recursive: true })
    expect(() => getShow(show.id)).toThrow('Este show não foi encontrado. Se a criação dele foi interrompida, exclua as músicas que sobraram e crie o show de novo.')
    await deletePreview(show.songs[0]!, trash); expect(folders('atlas-preview')).toEqual([show.songs[1]])
    // Arquivo do show com defeito não é show apagado: a música continua protegida.
    fs.mkdirSync(path.join(mocks.root, 'atlas-shows', show.id)); fs.writeFileSync(path.join(mocks.root, 'atlas-shows', show.id, 'show.json'), '{')
    await expect(deletePreview(show.songs[1]!, trash)).rejects.toThrow('Exclua o show inteiro.')
  })
  it('exclui tudo junto, ou nada se uma música está em produção', async () => {
    const { show } = await createShow({ name: '', songs: songs('1', '2'), secondaryChannelId: null })
    const state = path.join(getPreviewProjectDir(show.songs[1]!), 'video-production', 'state.json')
    writeJsonDurable(state, { status: 'running' })
    await expect(deleteShow(show.id, trash)).rejects.toThrow(/em produção/)
    expect(folders('atlas-preview')).toHaveLength(2)
    writeJsonDurable(state, { status: 'paused' })
    await deleteShow(show.id, trash)
    expect(folders('atlas-preview')).toEqual([]); expect(listShows()).toEqual([])
  })
})
