import { describe, expect, it } from 'vitest'
import { EMPTY_LIPSYNC_TABS, LIPSYNC_TABS_STORAGE_KEY, persistLipsyncTabs, readLegacyTabs, readLipsyncTabs } from './lipsyncProjectTabs'

function memoryStorage() {
  const entries = new Map<string, string>()
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value) },
    removeItem: (key: string) => { entries.delete(key) },
  }
}

describe('persistência isolada das abas LipSync', () => {
  it('não mistura o estado antigo do Editor no armazenamento de produção', () => {
    const storage = memoryStorage()
    storage.setItem('atlas.workspace.activeProjects.v1', JSON.stringify({ openProjectIds: ['editor-only'], activeProjectId: 'editor-only' }))
    expect(readLipsyncTabs(storage)).toBeNull()
    expect(readLegacyTabs(storage, '').openProjectIds).toEqual(['editor-only'])
    persistLipsyncTabs(storage, EMPTY_LIPSYNC_TABS)
    expect(readLipsyncTabs(storage)).toEqual(EMPTY_LIPSYNC_TABS)
    expect(readLegacyTabs(storage, '').openProjectIds).toEqual(['editor-only'])
  })
  it('restaura abas explícitas e distingue as abertas só pela fila', () => {
    const storage = memoryStorage()
    const state = { openProjectIds: ['manual', 'running'], activeProjectId: 'running', automaticProjectIds: ['running'] }
    persistLipsyncTabs(storage, state)
    expect(readLipsyncTabs(storage)).toEqual(state)
  })
  it('ignora dados corrompidos, sem escolher projetos do catálogo', () => {
    const storage = memoryStorage()
    storage.setItem(LIPSYNC_TABS_STORAGE_KEY, 'bad json')
    expect(readLipsyncTabs(storage)).toBeNull()
  })
})
