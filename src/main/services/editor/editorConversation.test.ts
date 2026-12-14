import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildConversationContextBlock,
  emptyConversation,
  newConversationMessage,
  suggestConversationMode,
} from '../../../shared/editor/editorConversation'
import type { EditorProject } from '../../../shared/editor/types'

/**
 * Conversational Engine — dedicado: persistência do histórico por projeto,
 * continuidade entre turnos/provedores, separação conversar × executar e
 * injeção do contexto contínuo no prompt do provedor.
 */

const state = vi.hoisted(() => ({
  projects: new Map<string, EditorProject>(),
}))

vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    getProject: (id: string) => state.projects.get(id) ?? null,
    listAssets: () => [],
    updateProject: () => null,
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

describe('Conversational Engine — histórico persistente por projeto', () => {
  beforeEach(() => {
    state.projects.clear()
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-conversa-'))
  })

  afterEach(() => {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* melhor esforço */
    }
  })

  it('persiste mensagens por projeto com isolamento absoluto (não mistura produções)', () => {
    const store = new EditorConversationStore(tempRoot)
    store.appendMessage('proj-A', newConversationMessage({ role: 'user', text: 'Pedido A' }))
    store.appendMessage('proj-B', newConversationMessage({ role: 'user', text: 'Pedido B' }))
    expect(store.getConversation('proj-A').messages.map((m) => m.text)).toEqual(['Pedido A'])
    expect(store.getConversation('proj-B').messages.map((m) => m.text)).toEqual(['Pedido B'])
    expect(store.getConversation('proj-C').messages).toEqual([])
  })

  it('sobrevive a reabertura (nova instância do store lê o mesmo arquivo)', () => {
    const store = new EditorConversationStore(tempRoot)
    store.appendMessage('proj-A', newConversationMessage({ role: 'user', text: 'Continuar de onde parou' }))
    const reopened = new EditorConversationStore(tempRoot)
    expect(reopened.getConversation('proj-A').messages).toHaveLength(1)
  })

  it('clearConversation reinicia apenas o projeto solicitado', () => {
    const store = new EditorConversationStore(tempRoot)
    store.appendMessage('proj-A', newConversationMessage({ role: 'user', text: 'x' }))
    store.appendMessage('proj-B', newConversationMessage({ role: 'user', text: 'y' }))
    store.clearConversation('proj-A')
    expect(store.getConversation('proj-A').messages).toEqual([])
    expect(store.getConversation('proj-B').messages).toHaveLength(1)
  })

  it('registra erro real do turno sem mascarar', () => {
    const store = new EditorConversationStore(tempRoot)
    store.appendMessage('proj-A', newConversationMessage({ role: 'assistant', text: '', error: 'Falha real do provedor' }))
    expect(store.getConversation('proj-A').messages[0]!.error).toBe('Falha real do provedor')
  })
})

describe('Conversational Engine — sugestão de modo e contexto contínuo', () => {
  it('suggestConversationMode separa consulta de execução de forma conservadora', () => {
    expect(suggestConversationMode('O que você acha desta edição?')).toBe('consult')
    expect(suggestConversationMode('Remova o texto do clipe e mantenha o resto')).toBe('execute')
    expect(suggestConversationMode('')).toBe('consult')
  })

  it('buildConversationContextBlock mantém as mensagens mais recentes dentro do limite', () => {
    const msgs = Array.from({ length: 50 }, (_, i) =>
      newConversationMessage({ role: i % 2 === 0 ? 'user' : 'assistant', text: `mensagem ${i}` }),
    )
    const block = buildConversationContextBlock({ messages: msgs, maxChars: 2000 })
    expect(block).toContain('CONVERSA ANTERIOR')
    expect(block).toContain('mensagem 49')
    expect(block.length).toBeLessThan(4000)
  })

  it('buildConversationContextBlock retorna vazio sem mensagens', () => {
    expect(buildConversationContextBlock({ messages: [] })).toBe('')
  })
})

describe('Conversational Engine — serviço registra conversa durante o turno', () => {
  beforeEach(() => {
    state.projects.clear()
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-conversa-svc-'))
  })

  afterEach(() => {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* melhor esforço */
    }
  })

  it('getConversation/clearConversation expõem o histórico pelo serviço', () => {
    const service = new EditorAiDirectorService({}, new EditorConversationStore(tempRoot))
    service.recordUserMessage({ projectId: 'ed-1', text: 'Pedir opinião' })
    expect(service.getConversation('ed-1').messages).toHaveLength(1)
    service.clearConversation('ed-1')
    expect(service.getConversation('ed-1').messages).toHaveLength(0)
  })

  it('modo manual (local determinístico) também registra o turno no histórico', async () => {
    const project: EditorProject = {
      id: 'ed-manual',
      name: 'Produção manual',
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
    const service = new EditorAiDirectorService({}, new EditorConversationStore(tempRoot))
    const res = await service.run({
      projectId: 'ed-manual',
      provider: 'manual',
      autonomyMode: 'manual',
      preset: 'auto_polish',
      instruction: 'Aplicar limpeza básica',
    })
    expect(res.ok).toBe(true)
    const conv = service.getConversation('ed-manual')
    expect(conv.messages.length).toBeGreaterThanOrEqual(1)
    expect(conv.messages[0]!.role).toBe('user')
  })
})