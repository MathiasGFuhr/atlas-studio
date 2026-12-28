import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorAsset, EditorProject, EditorTimeline } from '../../../shared/editor/types'
import type { MusicTrack } from '../../../shared/musicAnalysis'
import type { Project } from '../../../shared/types'
import { createEmptyTimeline, insertAssetClip } from '../../../shared/editor/timelineOps'

const mockProjects = new Map<string, Project>()
const mockEditorProjects = new Map<string, EditorProject>()
const mockTracks = new Map<string, MusicTrack>()
const mockAssets = new Map<string, EditorAsset[]>()
const mockRefine = vi.hoisted(() => vi.fn())

const mockInbox = vi.hoisted(() => [] as Array<{ projectId: string; status: string }>)

vi.mock('../../repositories/musicInboxRepository', () => ({ musicInboxRepository: { list: () => mockInbox } }))

vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: {
    get: (id: string) => mockProjects.get(id) ?? null,
  },
}))

vi.mock('../../repositories/musicRepository', () => ({
  musicRepository: {
    list: () => [...mockTracks.values()],
    get: (id: string) => mockTracks.get(id) ?? null,
  },
}))

vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    findByMusicProjectId: (musicProjectId: string) =>
      [...mockEditorProjects.values()].find((p) => p.musicProjectId === musicProjectId) ?? null,
    getProject: (id: string) => mockEditorProjects.get(id) ?? null,
    listAssets: (id: string) => mockAssets.get(id) ?? [],
    createProject: (input: {
      name: string
      aspect: '9:16' | '16:9' | '1:1'
      musicProjectId?: string | null
      musicTrackId?: string | null
      channelId?: string | null
    }) => {
      const id = `ed-${mockEditorProjects.size + 1}`
      const project: EditorProject = {
        id,
        name: input.name,
        timeline: { version: 1, aspect: input.aspect, fps: 30, tracks: [], clips: [] },
        musicProjectId: input.musicProjectId ?? null,
        musicTrackId: input.musicTrackId ?? null,
        channelId: input.channelId ?? null,
        duration: 0,
        lastExportPath: null,
        createdAt: '2026-11-18T00:00:00.000Z',
        updatedAt: '2026-11-18T00:00:00.000Z',
      }
      mockEditorProjects.set(id, project)
      return project
    },
    updateProject: (
      id: string,
      patch: { name?: string; channelId?: string | null; musicTrackId?: string | null; timeline?: EditorTimeline },
    ) => {
      const current = mockEditorProjects.get(id)
      if (!current) return null
      const next: EditorProject = {
        ...current,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.channelId !== undefined ? { channelId: patch.channelId } : {}),
        ...(patch.musicTrackId !== undefined ? { musicTrackId: patch.musicTrackId } : {}),
        ...(patch.timeline ? { timeline: patch.timeline } : {}),
      }
      mockEditorProjects.set(id, next)
      return next
    },
  },
}))

vi.mock('./editorAudioAlign', async importOriginal => {
  const actual = await importOriginal<typeof import('./editorAudioAlign')>()
  return { ...actual, refineStartWithSegmentAudio: mockRefine }
})

vi.mock('./editorMedia', () => ({
  importEditorMedia: async ({ projectId }: { projectId: string }) => ({
    assets: (mockAssets.get(projectId) ?? []).filter(asset => asset.kind === 'video'), errors: [],
  }),
  presentEditorAsset: (asset: EditorAsset) => asset,
}))

import {
  ensureEditorProjectForMusicProject,
  ingestComfyVideoToEditor,
  sceneNumberFromComfyPath,
  syncEditorProjectWithMusicProject,
} from './editorComfyIngest'

function makeMusicProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'Tu És a Minha Porção',
    description: '',
    songLyrics: '',
    projectType: 'music',
    channelId: null,
    workspace: 'music',
    channelName: null,
    projectFolderPath: null,
    folderExists: false,
    createdAt: '2026-11-18T00:00:00.000Z',
    updatedAt: '2026-11-18T00:00:00.000Z',
    ...overrides,
  }
}

beforeEach(() => {
  mockProjects.clear()
  mockEditorProjects.clear()
  mockTracks.clear()
  mockAssets.clear()
  mockRefine.mockReset()
})

describe('entrada automática de vídeo do LipSync', () => {
  function setup(cutStart: number, cutEnd: number) {
    mockProjects.set('p1', makeMusicProject({ channelId: 'ch-1' }))
    const track: MusicTrack = {
      id: 'music-1', name: 'Tu És a Minha Porção', originalPath: 'D:/song/master.wav', previewPath: 'D:/song/preview.wav',
      projectId: 'p1', duration: 60, cutMode: 'manual', captions: [],
      cuts: [{ id: 'cut', label: 'Trecho 2', start: cutStart, end: cutEnd, source: 'manual' }],
      createdAt: '2026-12-18', updatedAt: '2026-12-18',
    }
    mockTracks.set(track.id, track)
    const editor = ensureEditorProjectForMusicProject('p1')!
    const audio = { id: 'master', kind: 'audio', sourcePath: track.originalPath, duration: 60 } as EditorAsset
    const video = { id: 'video-2', kind: 'video', name: '2.mp4', sourcePath: 'D:/song/lipsync/2.mp4', duration: 7, origin: 'lipsync' } as EditorAsset
    const inserted = insertAssetClip(createEmptyTimeline(), audio, { start: 12, exactStart: true })
    editor.timeline = { ...inserted.timeline, clips: inserted.timeline.clips.map(c => ({ ...c, inPoint: 10, outPoint: 42 })) }
    mockEditorProjects.set(editor.id, editor)
    mockAssets.set(editor.id, [audio, video])
    return editor
  }
  it('usa o áudio do próprio job e compensa o início e trim do master', async () => {
    setup(8, 15)
    mockRefine.mockResolvedValue({ start: 8, duration: 7, deltaSeconds: 0 })
    const result = await ingestComfyVideoToEditor({
      musicProjectId: 'p1', sceneNumber: 2, videoPath: 'D:/song/lipsync/2.mp4', audioPath: 'D:/song/custom-vocal.wav',
    })
    expect(mockRefine).toHaveBeenCalledWith(expect.objectContaining({ segmentAudioPath: 'D:/song/custom-vocal.wav' }))
    const clip = result?.project.timeline.clips.find(c => c.assetId === 'video-2')
    expect(clip).toMatchObject({ start: 12, inPoint: 2, outPoint: 7, muted: true })
    expect(result?.start).toBe(12)
  })
  it('não usa a posição do corte quando o áudio do job não confirma nem a busca global', async () => {
    const editor = setup(15, 22)
    mockRefine.mockResolvedValue(null)
    expect(await ingestComfyVideoToEditor({ musicProjectId: 'p1', sceneNumber: 2, videoPath: 'D:/song/lipsync/2.mp4', audioPath: 'D:/song/actual.wav' })).toBeNull()
    expect(mockRefine).toHaveBeenCalledTimes(2)
    expect(mockEditorProjects.get(editor.id)?.timeline.clips.map(c => c.assetId)).toEqual(['master'])
  })
  it('mantém na biblioteca sem jogar vídeo fora da janela musical para o final da timeline', async () => {
    const editor = setup(2, 6)
    mockRefine.mockResolvedValue(null)
    expect(await ingestComfyVideoToEditor({
      musicProjectId: 'p1', sceneNumber: 2, videoPath: 'D:/song/lipsync/2.mp4', audioPath: 'D:/song/custom-vocal.wav',
    })).toBeNull()
    expect(mockEditorProjects.get(editor.id)?.timeline.clips.map(c => c.assetId)).toEqual(['master'])
  })
})

describe('sceneNumberFromComfyPath', () => {
  it('lê o número do arquivo', () => {
    expect(sceneNumberFromComfyPath('C:/lipsync/3.mp4', 9)).toBe(3)
  })

  it('usa o fallback quando o nome não é só número', () => {
    expect(sceneNumberFromComfyPath('C:/lipsync/cena.mp4', 4)).toBe(4)
  })

  it('usa o fallback para nomes com sufixo de colisão (4 1.mp4)', () => {
    expect(sceneNumberFromComfyPath('C:/lipsync/4 1.mp4', 4)).toBe(4)
  })
})

describe('syncEditorProjectWithMusicProject', () => {
  it('cria o projeto no Editor em 16:9 ao vincular a um canal/cantor', async () => {
    mockProjects.set('p1', makeMusicProject({ channelId: 'ch-1' }))
    const editor = await syncEditorProjectWithMusicProject('p1')
    expect(editor).not.toBeNull()
    expect(editor?.name).toBe('Tu És a Minha Porção')
    expect(editor?.channelId).toBe('ch-1')
    expect(editor?.musicProjectId).toBe('p1')
    expect(editor?.timeline.aspect).toBe('16:9')
  })

  it('atualiza o canal/cantor no Editor quando o vínculo muda no projeto de Lipsync', async () => {
    mockProjects.set('p1', makeMusicProject({ channelId: 'ch-1' }))
    const created = ensureEditorProjectForMusicProject('p1')
    expect(created?.channelId).toBe('ch-1')

    mockProjects.set('p1', makeMusicProject({ channelId: 'ch-2' }))
    const moved = await syncEditorProjectWithMusicProject('p1')
    expect(moved?.id).toBe(created?.id)
    expect(moved?.channelId).toBe('ch-2')

    mockProjects.set('p1', makeMusicProject({ channelId: null }))
    const unlinked = await syncEditorProjectWithMusicProject('p1')
    expect(unlinked?.id).toBe(created?.id)
    expect(unlinked?.channelId).toBeNull()
  })

  it('não cria edição para projeto a fazer só por salvar o cadastro', async () => {
    mockProjects.set('p1', makeMusicProject({ channelId: 'ch-1' }))
    mockInbox.push({ projectId: 'p1', status: 'todo' })
    expect(await syncEditorProjectWithMusicProject('p1')).toBeNull()
    expect(mockEditorProjects.size).toBe(0)
    mockInbox.length = 0
  })

  it('não cria projeto no Editor quando o projeto não tem cantor e ainda não existia no Editor', async () => {
    mockProjects.set('p1', makeMusicProject({ channelId: null }))
    const editor = await syncEditorProjectWithMusicProject('p1')
    expect(editor).toBeNull()
    expect(mockEditorProjects.size).toBe(0)
  })
})
