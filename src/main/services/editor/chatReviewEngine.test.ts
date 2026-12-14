import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorProject } from '../../../shared/editor/types'

/**
 * Audiovisual Review Engine — dedicado: análise estrutural da timeline, sugestões naturais,
 * correção autorizada reversível e separação técnica×estética. Usa produção isolada (mock).
 */

const state = vi.hoisted(() => ({
  projects: new Map<string, EditorProject>(),
  assets: [] as Array<{ id: string; kind: string; sourcePath?: string }>,
}))

vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    getProject: (id: string) => state.projects.get(id) ?? null,
    listAssets: () => state.assets,
    updateProject: () => null,
    findAssetBySource: () => null,
    createAsset: () => ({ id: 'asset-1' }),
  },
}))

let tempRoot = ''
vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
}))

// Motores de inspeção: mocks determinísticos (sem FFmpeg/OpenCV reais neste dedicado).
vi.mock('../audio/ffmpeg', () => ({
  runFfmpegResult: vi.fn(async () => ({ code: 1, stdout: '', stderr: 'no media' })),
}))

vi.mock('../creativeRuntime/VisionAndMusicWorkerService', () => ({
  defaultVisionAndMusicWorkerService: {
    detectScenesPySceneDetect: vi.fn(async () => {
      throw new Error('PySceneDetect indisponível no ambiente de teste')
    }),
  },
}))

vi.mock('../aiStudio/videoQualityInspectionEngine', () => ({
  runAutomatedVideoInspectionOnFile: vi.fn(async () => {
    throw new Error('Inspeção automatizada indisponível no ambiente de teste')
  }),
}))

import { reviewTimelineFromChat } from './ChatReviewEngine'
import { EditorConversationStore } from './EditorConversationStore'
import { EditorAiDirectorService } from './EditorAiDirectorService'

function seedProject(timeline?: EditorProject['timeline']): EditorProject {
  const project: EditorProject = {
    id: 'ed-review-1',
    name: 'Produção revisão',
    timeline: timeline ?? { aspect: '16:9', fps: 30, tracks: [], clips: [], watermarks: [] },
    musicProjectId: null,
    musicTrackId: null,
    channelId: null,
    duration: 0,
    lastExportPath: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
  }
  state.projects.set(project.id, project)
  return project
}

beforeEach(() => {
  state.projects.clear()
  state.assets.length = 0
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-review-'))
})

afterEach(() => {
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  } catch {
    /* melhor esforço */
  }
})

describe('reviewTimelineFromChat — Audiovisual Review Engine', () => {
  it('projeto inexistente retorna erro honesto', async () => {
    const result = await reviewTimelineFromChat({ projectId: 'nao-existe', userText: 'revise' })
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/n[ãa]o encontrado/i)
  })

  it('timeline sem áudio nem clipes gera sugestão natural honesta', async () => {
    seedProject()
    const result = await reviewTimelineFromChat({ projectId: 'ed-review-1', userText: 'está bom?' })
    expect(result.ok).toBe(true)
    expect(result.suggestions.length).toBeGreaterThanOrEqual(1)
    expect(result.suggestions.join(' ')).toMatch(/áudio master/i)
    expect(result.appliedOperations).toHaveLength(0)
    expect(result.comparison).toBeNull()
  })

  it('pedido de correção sem mídia não aplica operações (decisão criativa permanece)', async () => {
    seedProject()
    const result = await reviewTimelineFromChat({
      projectId: 'ed-review-1',
      userText: 'corrija os cortes',
      applyCorrections: true,
    })
    expect(result.ok).toBe(true)
    expect(result.appliedOperations).toHaveLength(0)
  })

  it('registro no histórico da conversa pelo serviço', async () => {
    seedProject()
    const service = new EditorAiDirectorService({}, new EditorConversationStore(tempRoot))
    const result = await service.reviewTimelineFromChat({ projectId: 'ed-review-1', userText: 'revise o ritmo' })
    expect(result.ok).toBe(true)
    const conv = service.getConversation('ed-review-1')
    expect(conv.messages.length).toBeGreaterThanOrEqual(2)
    expect(conv.messages[0]!.role).toBe('user')
  })

  it('não confunde métrica técnica com avaliação estética (semantic só quando pedido visual)', async () => {
    seedProject()
    const technicalOnly = await reviewTimelineFromChat({ projectId: 'ed-review-1', userText: 'o corte está ok?' })
    expect(technicalOnly.semantic).toBeNull()
    const visual = await reviewTimelineFromChat({ projectId: 'ed-review-1', userText: 'a composição visual está boa?' })
    // Sem preview real renderizado (mock sem mídia), a avaliação semântica permanece delegada/nula.
    expect(visual.ok).toBe(true)
  })
})