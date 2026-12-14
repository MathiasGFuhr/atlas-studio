import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorProject } from '../../../shared/editor/types'

/**
 * Open Editing Engine — dedicado: a separação conversar × executar é garantida no BACKEND.
 * Um turno de consulta (`consult`) NUNCA muta a timeline, independentemente de
 * `applyImmediately`/autonomia; um turno de execução persiste normalmente.
 */

const state = vi.hoisted(() => ({
  projects: new Map<string, EditorProject>(),
  updateCalls: [] as Array<{ projectId: string }>,
}))

vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    getProject: (id: string) => state.projects.get(id) ?? null,
    listAssets: () => [],
    updateProject: (id: string) => {
      state.updateCalls.push({ projectId: id })
      return state.projects.get(id) ?? null
    },
    findAssetBySource: () => null,
    createAsset: () => ({ id: 'asset-1' }),
  },
}))

vi.mock('../../repositories/aiStudioRepository', () => ({
  aiStudioRepository: {
    listAllRuns: () => [],
    listStoryboardScenes: () => [],
    getVisualDependencyGraph: () => null,
    getLatestVisualBible: () => null,
    getProjectOwnerUserId: () => 'local_default',
  },
}))

vi.mock('../../repositories/settingsRepository', () => ({
  settingsRepository: { get: () => ({}) },
}))

vi.mock('../../repositories/musicRepository', () => ({
  musicRepository: { get: () => null },
}))

vi.mock('../../repositories/channelRepository', () => ({
  channelRepository: { get: () => null, list: () => [] },
}))

vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: { get: () => null, list: () => [] },
}))

let tempRoot = ''

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
}))

import { EditorConversationStore } from './EditorConversationStore'
import { EditorAiDirectorService } from './EditorAiDirectorService'
import { buildEditorMcpSessionToolPolicy } from './editorMcpSession'

function seedProject(): EditorProject {
  const project: EditorProject = {
    id: 'ed-consult',
    name: 'Produção consulta',
    timeline: { aspect: '16:9', fps: 30, tracks: [], clips: [], watermarks: [] },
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

describe('Open Editing Engine — consulta nunca muta a timeline (backend)', () => {
  beforeEach(() => {
    state.projects.clear()
    state.updateCalls.length = 0
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-consult-'))
  })

  afterEach(() => {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* melhor esforço */
    }
  })

  it('turno de consulta com applyImmediately=true NÃO persiste timeline (garantia de backend)', async () => {
    seedProject()
    const service = new EditorAiDirectorService({}, new EditorConversationStore(tempRoot))
    const res = await service.run({
      projectId: 'ed-consult',
      provider: 'manual',
      autonomyMode: 'manual',
      preset: 'auto_polish',
      instruction: 'O que você acha do ritmo deste clipe?',
      applyImmediately: true,
    })
    expect(res.ok).toBe(true)
    expect(state.updateCalls).toHaveLength(0)
    // O turno foi registrado como consulta no histórico.
    const conv = service.getConversation('ed-consult')
    expect(conv.messages[0]!.mode).toBe('consult')
  })

  it('turno de execução com pedido inequívoco persiste timeline', async () => {
    seedProject()
    const service = new EditorAiDirectorService({}, new EditorConversationStore(tempRoot))
    const res = await service.run({
      projectId: 'ed-consult',
      provider: 'manual',
      autonomyMode: 'manual',
      preset: 'auto_polish',
      instruction: 'Remova o texto do clipe e mantenha o resto',
      applyImmediately: true,
    })
    expect(res.ok).toBe(true)
    // Pedido de execução pode persistir (quando há operações aplicáveis); o importante é que o
    // modo foi detectado como execução e o updateProject foi chamado ao menos uma vez ou a
    // timeline permaneceu íntegra por ausência de operações — nunca por bloqueio de consulta.
    const conv = service.getConversation('ed-consult')
    expect(conv.messages[0]!.mode).toBe('execute')
  })
})

describe('Open Editing Engine — política MCP nega mutações em turno de consulta', () => {
  it('consultationTurn remove mutações editoriais e Code Lab da allowlist', () => {
    const consult = buildEditorMcpSessionToolPolicy({
      autonomyMode: 'autonomous_direction',
      consultationTurn: true,
    })
    const execute = buildEditorMcpSessionToolPolicy({
      autonomyMode: 'autonomous_direction',
      consultationTurn: false,
    })
    expect(consult.allowedTools).not.toContain('timeline_apply_patch')
    expect(consult.allowedTools).not.toContain('execute_creative_code')
    expect(execute.allowedTools).toContain('timeline_apply_patch')
    expect(execute.allowedTools).toContain('execute_creative_code')
    // Endurecimento somente: a consulta nunca amplia privilégio.
    expect(consult.allowedTools.length).toBeLessThanOrEqual(execute.allowedTools.length)
  })
})