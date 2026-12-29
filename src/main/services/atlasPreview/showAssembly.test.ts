import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreviewShow } from '../../../shared/atlasPreview/show'

const m = vi.hoisted(() => ({ show: null as unknown as PreviewShow, missing: [] as string[], editors: [] as any[], importMedia: vi.fn(), loud: vi.fn(), color: vi.fn(), changed: false }))
vi.mock('./PreviewShowStore', () => ({ readShow: () => structuredClone(m.show), writeShow: (s: PreviewShow) => { m.show = structuredClone(s); return s } }))
vi.mock('./PreviewShowService', () => ({
  showView: (show: PreviewShow) => ({ show, songs: [], missing: m.missing, canAssemble: !m.missing.length }),
  readVideoState: (id: string) => ({ revision: 1, status: 'complete', scenes: [{ sceneId: id + '1', status: 'ready', video: { path: `/${id}1.mp4`, url: '', duration: 9, width: 1920, height: 1080, fps: 25 } }, { sceneId: 'coberta', status: 'skipped' }] }),
}))
vi.mock('./AtlasPreviewService', () => ({ readPreviewPlan: (id: string) => ({ id, name: 'Música ' + id, revision: m.changed ? 2 : 1, approvedRevision: 1, masterPath: `/${id}.wav`, masterUrl: '', duration: 10, captions: [], createdAt: '', scenes: [{ id: id + '1', track: 'singer', start: 0, end: 10, title: '', locked: false, chosenImageId: 'i', inputRevision: 1, images: [{ id: 'i', path: `/${id}.png`, url: '', inputRevision: 1 }] }] }) }))
vi.mock('./showLoudness', () => ({ measureLoudness: m.loud }))
vi.mock('./showColor', () => ({ videoColorFix: m.color }))
vi.mock('../editor/editorMedia', () => ({ importEditorMedia: m.importMedia }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: {
  listProjects: () => m.editors, getProject: (id: string) => m.editors.find((e) => e.id === id) ?? null,
  createProject: (input: object) => { const e = { ...input, id: 'e' + m.editors.length, timeline: { clips: [], tracks: [] }, timelineVersion: 1 }; m.editors.push(e); return e },
  updateProject: (id: string, patch: object) => Object.assign(m.editors.find((e) => e.id === id), patch), recordAiAssembledTimeline: vi.fn(),
} }))
import { assembleShow } from './showAssembly'

beforeEach(() => {
  vi.clearAllMocks(); m.missing = []; m.editors = []; m.changed = false
  m.show = { schemaVersion: 1, id: 'show', name: 'Ao vivo', channelId: 'c', secondaryChannelId: null, leadId: 'a', songs: ['a', 'b'], images: 'idle', videos: { status: 'idle', queue: [] }, preset: 'ltx-2.3-hq-b', notes: {}, deliveryNumber: 1, createdAt: '', updatedAt: '' }
  m.importMedia.mockImplementation(async (i: { paths: string[] }) => ({ errors: [], assets: i.paths.map((p) => ({ id: 'm' + p, sourcePath: p, duration: 10 })) }))
  m.loud.mockResolvedValueOnce({ lufs: -14, truePeak: -1 }).mockResolvedValue({ lufs: -20, truePeak: -8 }); m.color.mockResolvedValue(null)
})

describe('montar o show', () => {
  it('cria um projeto só, com as músicas em ordem e no mesmo volume', async () => {
    m.color.mockResolvedValueOnce({ exposure: 0.2 })
    const { editorProjectId } = await assembleShow('show')
    const editor = m.editors[0]
    expect(m.editors).toHaveLength(1); expect(editor).toMatchObject({ id: editorProjectId, name: 'Atlas Preview · Ao vivo · V1', channelId: 'c', aspect: '16:9' })
    const clip = (id: string) => editor.timeline.clips.find((c: { id: string }) => c.id === id)
    expect([clip('master-a').start, clip('master-b').start]).toEqual([0, 10])
    expect(clip('master-b')).toMatchObject({ assetId: 'm/b.wav' }); expect(clip('master-b').volume).toBeCloseTo(1.995, 2)
    expect(clip('a1').colorGrade).toEqual({ exposure: 0.2 }); expect(clip('b1')).not.toHaveProperty('colorGrade')
    expect(m.show).toMatchObject({ editorProjectId, deliveryNumber: 2 })
  })
  it('falta vídeo: não cria nada', async () => {
    m.missing = ['Música b']
    await expect(assembleShow('show')).rejects.toThrow('Ainda faltam vídeos em: Música b.')
    expect(m.editors).toHaveLength(0)
  })
  it('montar de novo cria outro projeto e não mexe no primeiro', async () => {
    await assembleShow('show'); const first = structuredClone(m.editors[0])
    m.show.songs = ['b', 'a']; await assembleShow('show')
    expect(m.editors.map((e) => e.name)).toEqual(['Atlas Preview · Ao vivo · V1', 'Atlas Preview · Ao vivo · V2'])
    expect(m.editors[0]).toEqual(first)
    expect(m.editors[1].timeline.clips.find((c: { id: string }) => c.id === 'master-b').start).toBe(0)
  })
  it('falha ao importar deixa o projeto vazio para a próxima tentativa', async () => {
    m.importMedia.mockResolvedValueOnce({ errors: ['disco cheio'], assets: [] })
    await expect(assembleShow('show')).rejects.toThrow(/disco cheio/)
    await assembleShow('show')
    expect(m.editors).toHaveLength(1); expect(m.editors[0].timeline.clips.length).toBeGreaterThan(0)
  })
  it('música que mudou durante a montagem: avisa e não grava', async () => {
    const normal = m.importMedia.getMockImplementation()!
    m.importMedia.mockImplementationOnce((i) => { m.changed = true; return normal(i) })
    await expect(assembleShow('show')).rejects.toThrow('Uma música mudou durante a montagem. Monte de novo.')
    expect(m.editors[0].timeline.clips).toEqual([]); expect(m.show.editorProjectId).toBeUndefined()
  })
  it('sem medir o volume ou a cor, monta com o som e a cor originais', async () => {
    m.loud.mockReset().mockRejectedValue(new Error('x')); m.color.mockRejectedValue(new Error('x'))
    await assembleShow('show')
    expect(m.editors[0].timeline.clips.filter((c: { id: string }) => c.id.startsWith('master')).map((c: { volume: number }) => c.volume)).toEqual([1, 1])
  })
  it('dois cliques seguidos montam uma vez só', async () => {
    const [one, two] = await Promise.allSettled([assembleShow('show'), assembleShow('show')])
    expect(one.status).toBe('fulfilled'); expect(two).toMatchObject({ status: 'rejected', reason: new Error('O show já está sendo montado.') })
  })
})
