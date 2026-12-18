import type { ActiveProjectsState } from '@shared/activeProjects'
import type { FlowStorageLike } from './flowPromptSource'

export const LIPSYNC_TABS_STORAGE_KEY = 'atlas.workspace.lipsyncProjects.v2'
const LEGACY_TABS_STORAGE_KEY = 'atlas.workspace.activeProjects.v1'
export const EMPTY_LIPSYNC_TABS: ActiveProjectsState = { openProjectIds: [], activeProjectId: '' }

function parseState(raw: string | null): ActiveProjectsState | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveProjectsState> | null
    if (!parsed || !Array.isArray(parsed.openProjectIds)) return null
    const ids = (values: unknown[]) => [...new Set(values.filter((id): id is string => typeof id === 'string' && id.trim() !== '').map(id => id.trim()))]
    const openProjectIds = ids(parsed.openProjectIds)
    const activeProjectId = typeof parsed.activeProjectId === 'string' ? parsed.activeProjectId.trim() : ''
    const automaticProjectIds = Array.isArray(parsed.automaticProjectIds) ? ids(parsed.automaticProjectIds).filter(id => openProjectIds.includes(id)) : []
    return { openProjectIds, activeProjectId, ...(automaticProjectIds.length ? { automaticProjectIds } : {}) }
  } catch {
    return null
  }
}

export function readLipsyncTabs(storage: FlowStorageLike): ActiveProjectsState | null {
  try { return parseState(storage.getItem(LIPSYNC_TABS_STORAGE_KEY)) } catch { return null }
}

export function readLegacyTabs(storage: FlowStorageLike, fallbackId: string): ActiveProjectsState {
  try { return parseState(storage.getItem(LEGACY_TABS_STORAGE_KEY)) ?? { openProjectIds: fallbackId ? [fallbackId] : [], activeProjectId: fallbackId } } catch { return EMPTY_LIPSYNC_TABS }
}

export function persistLipsyncTabs(storage: FlowStorageLike, state: ActiveProjectsState): void {
  try { storage.setItem(LIPSYNC_TABS_STORAGE_KEY, JSON.stringify(state)) } catch { /* session remains in memory */ }
}
