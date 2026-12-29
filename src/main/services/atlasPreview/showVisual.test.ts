import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreviewAutomaticConfig, PreviewConceptIdea } from '../../../shared/atlasPreview/contracts'

const { m, batch } = vi.hoisted(() => {
  const m = { root: '', remote: [] as any[], ai: vi.fn(), addScene: vi.fn(), cast: vi.fn() }
  return { m, batch: () => ({ id: 'batch', projectId: 'flow', scenes: [...m.remote] }) }
})
vi.mock('../../paths', () => ({ getUserDataPath: () => m.root }))
vi.mock('../../repositories/projectRepository', () => ({ projectRepository: { get: (id: string) => ({ id, workspace: 'music', channelId: 'canal', channelName: 'Daniel', name: 'P' + id }), list: () => [], create: () => ({ id: 'flow' }) } }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: { listProjects: () => [], listAssets: () => [] } }))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { get: (id: string) => ({ id, projectId: id.replace('t', 'p'), name: 'M' + id, originalPath: path.join(m.root, 'som.wav') }), list: () => [] } }))
vi.mock('../../repositories/flowImagesRegistry', () => ({ flowImagesRegistry: { registerImage: (i: { localPath: string }) => ({ id: i.localPath }) } }))
vi.mock('../../repositories/flowVideoRepository', () => ({ flowVideoRepository: { listBatches: () => [], getBatch: batch, getScene: (id: string) => m.remote.find((s) => s.id === id) } }))
vi.mock('../flow/video/FlowVideoQueueService', () => ({ flowVideoQueueService: {
  createBatch: batch, addScene: m.addScene,
  startBatch: async (_: string, o: { onlySceneIds: string[] }) => { for (const s of m.remote) if (o.onlySceneIds.includes(s.id)) s.status = 'queued' },
} }))
vi.mock('../liveDirector/LiveDirectorService', () => ({ readArtistCastForChannel: m.cast, readNeuralMemoriesForShow: async () => ({ block: '', count: 0, fixedRules: [] }) }))
vi.mock('../media/localImageUrl', () => ({ toAtlasMediaUrl: (f: string) => f }))
vi.mock('../editor/editorMedia', () => ({ buildWaveform: vi.fn() }))
vi.mock('../audio/ffmpeg', () => ({ runFfmpeg: vi.fn(), runFfmpegResult: vi.fn() }))
vi.mock('../audio/audioProbe', () => ({ probeAudioDuration: async () => 10 }))
vi.mock('../audio/VoiceTranscriptionService', () => ({ isVoiceNotePath: () => true }))
vi.mock('../flow/FlowMusicPlanService', () => ({ analyzeFlowMusic: vi.fn(), getFlowMusicSnapshot: () => ({ plan: { durationSec: 10, bpm: 95, cuts: [
  { sceneNumber: 1, editStartSec: 0, editEndSec: 3, intervalClass: 'instrumental', requiresLipSync: false, section: 'Intro', editorialLyricExcerpt: '' },
  { sceneNumber: 2, editStartSec: 3, editEndSec: 10, intervalClass: 'lead_vocal', requiresLipSync: true, section: 'Refrão', editorialLyricExcerpt: 'Esperança' },
] } }) }))
vi.mock('./previewChatContext', () => ({ collectFullPreviewSystemContext: async () => ({ songLyrics: 'letra da segunda', artistCast: { stageName: 'Daniel', bandMembers: [{ name: 'Léo', instrument: 'Bateria' }] }, audioIntelligence: null, audioCachePath: '', flowMusicPlan: null, sourceProjectName: '' }) }))
vi.mock('./previewAudioIntelligence', () => ({ formatAudioIntelligenceForPrompt: () => '' }))
vi.mock('../production/releaseAi', () => ({ runReleaseAi: m.ai }))

import { applyPreviewBatchMutation, getPreviewProjectDir, importAutomaticReference, readPreviewPlan, regenerateAutomaticReference, selectAutomaticReferenceVersion, startAutomaticPreview, syncPreview } from './AtlasPreviewService'
import { createShow, getShow } from './PreviewShowService'
import { readShow, writeShow } from './PreviewShowStore'
import { getPreviewConcept } from './previewConceptService'
import { staleShowVisual } from '../../../shared/atlasPreview/show'
import { applyShowVisual, showVisualReady, startShow, startShowSong } from './showVisual'

const idea: PreviewConceptIdea = {
  title: 'Abertura', story: 'O show começa', mood: 'força', wardrobeSinger: 'jaqueta de couro preta', wardrobeSecond: '', wardrobeBand: 'coletes jeans',
  scenery: 'galpão de madeira', props: 'microfone vintage', lighting: 'contraluz âmbar', palette: 'âmbar e preto', camera: 'grua', audience: 'jovens em pé',
  moments: [{ start: 0, end: 10, title: 'Entrada', idea: 'luz acende' }], objects: [{ name: 'Baú antigo', english: 'old trunk', look: 'madeira escura' }],
}
const config: PreviewAutomaticConfig = { formation: 'solo', secondaryChannelId: null, withBand: true, presentation: 'dvd', audience: true, brief: '', engine: 'flow', concept: idea }
const finishAll = () => m.remote.forEach((s, i) => {
  if (s.status !== 'queued') return
  const file = path.join(m.root, `f${i}.png`); fs.writeFileSync(file, 'imagem ' + i)
  Object.assign(s, { status: 'waiting_image_approval', assets: [{ id: 'a' + i, kind: 'generated_image', approvalStatus: 'pending', filePath: file }], jobs: [{ step: 'image', status: 'completed' }] })
})
const run = async (id: string, until: (p: ReturnType<typeof syncPreview>) => boolean) => {
  for (let i = 0; i < 60 && !until(syncPreview(id)); i++) { await vi.advanceTimersByTimeAsync(1800); finishAll() }
  expect(until(syncPreview(id))).toBe(true)
  return syncPreview(id)
}
async function ready() {
  const { show } = await createShow({ name: 'Ao vivo', songs: [1, 2, 3].map((n) => ({ projectId: 'p' + n, trackId: 't' + n })), secondaryChannelId: null })
  const [lead, song] = show.songs as [string, string]
  await startShow(show.id, readPreviewPlan(lead).revision, config, true, true)
  await run(lead, (p) => p.automation?.status === 'review')
  return { show, lead, song }
}

beforeEach(() => {
  vi.useFakeTimers()
  m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-show-visual-')); m.remote = []
  for (const f of ['som.wav', 'cantor.png', 'banda.png']) fs.writeFileSync(path.join(m.root, f), f)
  m.cast.mockImplementation((id: string) => ({ channelId: id, stageName: 'Daniel', characterSheetPath: path.join(m.root, 'cantor.png'), bandSheetPath: path.join(m.root, 'banda.png'), bandMembers: [{ name: 'Léo', instrument: 'Bateria' }] }))
  m.addScene.mockReset().mockImplementation((_: string, payload: unknown) => { m.remote.push({ id: 'r' + m.remote.length, projectId: 'flow', batchId: 'batch', mode: 'image_only', status: 'draft', assets: [], jobs: [], payload }); return batch() })
  m.ai.mockReset().mockResolvedValue({ provider: 'Codex', data: { reply: 'Mais íntima.', official: {}, settings: {}, idea: { ...idea, title: 'Vela', wardrobeSinger: 'camisa branca', scenery: 'praia', objects: [], lighting: 'uma única luz quente', moments: [{ start: 0, end: 10, title: 'Silêncio', idea: 'rosto na penumbra' }] } } })
})
afterEach(() => { vi.useRealTimers(); fs.rmSync(m.root, { recursive: true, force: true }) })

describe('começar o show', () => {
  it('recusa tipos que contam uma música só e a aprovação por fora do show', async () => {
    const { show } = await createShow({ name: '', songs: [1, 2].map((n) => ({ projectId: 'p' + n, trackId: 't' + n })), secondaryChannelId: null })
    for (const presentation of ['clip', 'solo'] as const) await expect(startShow(show.id, 1, { ...config, presentation }, true, true)).rejects.toThrow('Este tipo não funciona em show com várias músicas.')
    await expect(startAutomaticPreview(show.songs[1]!, 1, config, true, true)).rejects.toThrow('Esta música faz parte de um show.')
  })
  it('começa pela primeira, guarda a ordem do roteiro e libera as outras só com o visual pronto', async () => {
    const { show } = await createShow({ name: '', songs: [1, 2].map((n) => ({ projectId: 'p' + n, trackId: 't' + n })), secondaryChannelId: null })
    const lead = show.songs[0]!
    const view = await startShow(show.id, readPreviewPlan(lead).revision, config, true, true)
    expect(view.show).toMatchObject({ images: 'running', directedOrder: show.songs })
    expect(view.songs[0]!.state).toBe('creating')
    expect(showVisualReady(readPreviewPlan(lead))).toBe(false)
    await expect(startShowSong(show.id, show.songs[1]!, {})).rejects.toThrow('O visual da primeira música ainda não está pronto.')
    expect(showVisualReady(await run(lead, (p) => p.automation?.phase === 'frames'))).toBe(true)
  })
})

describe('mesmo visual nas outras músicas', () => {
  it('copia as referências sem pedir nenhuma ao Flow e mantém palco, roupa e objetos', async () => {
    const { show, lead, song } = await ready()
    const before = m.addScene.mock.calls.length
    await startShowSong(show.id, song, {})
    const a = readPreviewPlan(lead), b = await run(song, (p) => p.automation?.status === 'review')
    const file = (p: typeof a, key: string) => p.references.find((r) => r.id === p.automation!.references.find((j) => j.key === key)!.referenceId)!.path
    expect(b.automation!.references.map((r) => r.key)).toEqual(a.automation!.references.map((r) => r.key))
    for (const { key } of a.automation!.references) {
      expect(fs.readFileSync(file(b, key))).toEqual(fs.readFileSync(file(a, key)))
      expect(file(b, key).startsWith(getPreviewProjectDir(song))).toBe(true)
    }
    // Só as cenas foram ao Flow, e usam as referências desta música.
    expect(m.addScene.mock.calls.length - before).toBe(b.scenes.length)
    const own = new Set(b.references.map((r) => r.id))
    expect(b.scenes.every((s) => s.referenceIds.length > 0 && s.referenceIds.every((r) => own.has(r)))).toBe(true)
    const places = (p: typeof a) => { const l = p.layouts.find((x) => x.id === p.layoutId)!; return [...l.entities.map((e) => [e.name, e.position, e.rotation]), ...l.cameras.map((c) => [c.name, c.position, c.target])] }
    expect(places(b)).toEqual(places(a))
    expect(b.automation!.config).toMatchObject({ presentation: 'dvd', withBand: true, concept: { title: 'Vela', wardrobeSinger: 'jaqueta de couro preta', wardrobeBand: 'coletes jeans', scenery: 'galpão de madeira', palette: 'âmbar e preto', objects: idea.objects, lighting: 'uma única luz quente' } })
    expect(getPreviewConcept(song).idea?.title).toBe('Vela')
    expect(staleShowVisual(a, b)).toEqual([])
  })
  it('cenas feitas à mão não são apagadas: a música para e diz o que fazer, sem gastar IA', async () => {
    const { show, song } = await ready()
    applyPreviewBatchMutation(song, readPreviewPlan(song).revision, (w) => { w.scenes = structuredClone(readPreviewPlan(show.leadId).scenes); return { changed: true, result: null } })
    const before = readPreviewPlan(song).scenes; m.ai.mockClear()
    await expect(startShowSong(show.id, song, {})).rejects.toThrow('Esta música já tem cenas feitas à mão. Apague essas cenas para o show criar as dela.')
    expect(readPreviewPlan(song).scenes).toEqual(before); expect(m.ai).not.toHaveBeenCalled()
  })
  it('o visual só muda pela primeira música', async () => {
    const { show, song } = await ready()
    await startShowSong(show.id, song, {})
    const p = await run(song, (x) => x.automation?.status === 'review'), look = path.join(m.root, 'look.png'); fs.writeFileSync(look, 'outro')
    const text = 'O visual do show muda só na música que define o visual. Abra essa música para trocar.'
    expect(() => importAutomaticReference(song, p.revision, 'singer', look)).toThrow(text)
    expect(() => selectAutomaticReferenceVersion(song, p.revision, 'singer', p.automation!.references[0]!.referenceId!)).toThrow(text)
    await expect(regenerateAutomaticReference(song, p.revision, { key: 'singer', confirmedPaidRun: true, uploadConsent: true })).rejects.toThrow(text)
  })
  it('enquanto a IA escreve a música aparece criando; pausar nessa hora não começa nada', async () => {
    const { show, song } = await ready()
    let answer!: (value: unknown) => void
    m.ai.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const starting = startShowSong(show.id, song, {})
    await vi.advanceTimersByTimeAsync(10)
    expect(getShow(show.id).songs.map((s) => s.state)).toEqual(['review', 'creating', 'waiting'])
    writeShow({ ...readShow(show.id), images: 'paused' })
    answer({ provider: 'Codex', data: { reply: '', idea } })
    expect(await starting).toBeNull()
    expect(readPreviewPlan(song).automation).toBeUndefined()
  })
  it('a IA recebe o papel da música no show e o visual fixo', async () => {
    const { show, song } = await ready()
    await startShowSong(show.id, song, {})
    const prompt = m.ai.mock.calls[0]![1].prompt as string
    expect(prompt).toContain('Música 2 de 3'); expect(prompt).toContain('momento íntimo')
    expect(prompt).toContain('jaqueta de couro preta'); expect(prompt).not.toContain('FIGURINO ÚNICO')
  })
  it('avisa quando o visual mudou na primeira e troca só o que mudou, sem mexer em cena travada', async () => {
    const { show, lead, song } = await ready()
    await startShowSong(show.id, song, {})
    const look = path.join(m.root, 'look.png'); fs.writeFileSync(look, 'look novo')
    importAutomaticReference(lead, syncPreview(lead).revision, 'singer', look)
    expect(() => applyShowVisual(show.id, song)).toThrow('Espere as imagens desta música terminarem para trocar o visual.')
    let b = await run(song, (p) => p.automation?.status === 'review')
    const locked = b.scenes[0]!.id
    b = applyPreviewBatchMutation(song, b.revision, (w) => { w.scenes[0]!.locked = true; return { changed: true, result: null } }).project
    expect(staleShowVisual(readPreviewPlan(lead), b)).toEqual(['singer'])
    expect(getShow(show.id).songs.map((s) => s.staleVisual)).toEqual([false, true, false])
    const old = b.automation!.references.find((r) => r.key === 'singer')!.referenceId!
    const after = applyShowVisual(show.id, song)
    const singer = after.references.find((r) => r.id === after.automation!.references.find((j) => j.key === 'singer')!.referenceId)!
    expect(fs.readFileSync(singer.path, 'utf8')).toBe('look novo')
    expect(staleShowVisual(readPreviewPlan(lead), after)).toEqual([])
    expect(after.scenes.find((s) => s.id === locked)).toEqual(b.scenes.find((s) => s.id === locked))
    expect(after.scenes.filter((s) => !s.locked).some((s) => s.referenceIds.includes(old))).toBe(false)
    expect(after.scenes.some((s) => s.referenceIds.includes(singer.id))).toBe(true)
    expect(after.approvedRevision).toBeNull()
  })
})
