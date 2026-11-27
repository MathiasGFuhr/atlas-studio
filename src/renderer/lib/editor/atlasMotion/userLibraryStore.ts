import {
  defaultPropertiesForModel,
  motionModelMetaById,
  normalizeMotionProperties,
  normalizeSavedPresets,
  validateMotionModelId,
  type AtlasMotionProperties,
  type AtlasMotionSavedPreset,
} from '@shared/editor/atlasMotion'
import { createEditorId } from '@shared/editor/timelineOps'
import { getAtlasApi } from '../../api'

const STORAGE_FAVS_KEY = 'atlas:motion:favorites:v1'
const STORAGE_PRESETS_KEY = 'atlas:motion:presets:v1'

export type MotionUserLibrarySnapshot = {
  favoriteIds: string[]
  favoriteSet: ReadonlySet<string>
  savedPresets: AtlasMotionSavedPreset[]
  hydrated: boolean
}

let favoriteIds: string[] = []
let savedPresets: AtlasMotionSavedPreset[] = []
let hydrated = false
let hydratingPromise: Promise<void> | null = null
const listeners = new Set<() => void>()

function readLocalFallback(): { favs: string[]; presets: AtlasMotionSavedPreset[] } {
  if (typeof localStorage === 'undefined') return { favs: [], presets: [] }
  try {
    const rawFavs = JSON.parse(localStorage.getItem(STORAGE_FAVS_KEY) || '[]')
    const favs = Array.isArray(rawFavs)
      ? [...new Set(rawFavs.filter((id): id is string => validateMotionModelId(id)))]
      : []
    const rawPresets = JSON.parse(localStorage.getItem(STORAGE_PRESETS_KEY) || '[]')
    const presets = normalizeSavedPresets(rawPresets, motionModelMetaById)
    return { favs, presets }
  } catch {
    return { favs: [], presets: [] }
  }
}

function writeLocalFallback(favs: string[], presets: AtlasMotionSavedPreset[]) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STORAGE_FAVS_KEY, JSON.stringify(favs))
    localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(presets))
  } catch {
    /* ignore */
  }
}

let cachedSnapshot: MotionUserLibrarySnapshot = {
  favoriteIds: [],
  favoriteSet: new Set<string>(),
  savedPresets: [],
  hydrated: false,
}

function rebuildSnapshot() {
  cachedSnapshot = {
    favoriteIds: [...favoriteIds],
    favoriteSet: new Set(favoriteIds),
    savedPresets: [...savedPresets],
    hydrated,
  }
}

function emit() {
  rebuildSnapshot()
  for (const fn of listeners) fn()
}

function persistToBackend() {
  writeLocalFallback(favoriteIds, savedPresets)
  const api = getAtlasApi()
  void api.settings
    ?.update({
      motionFavoriteIds: [...favoriteIds],
      motionSavedPresets: [...savedPresets],
    })
    .catch((err) => {
      console.warn('[atlas-motion] falha ao persistir favoritos/presets nas configurações', err)
    })
}

export function hydrateMotionUserLibrary(): Promise<void> {
  if (hydrated) return Promise.resolve()
  if (hydratingPromise) return hydratingPromise

  const local = readLocalFallback()
  if (local.favs.length > 0 || local.presets.length > 0) {
    favoriteIds = local.favs
    savedPresets = local.presets
    rebuildSnapshot()
  }

  const api = getAtlasApi()
  hydratingPromise = Promise.resolve(api.settings?.get?.())
    .then((settings) => {
      const dbFavs = Array.isArray(settings?.motionFavoriteIds)
        ? settings.motionFavoriteIds.filter((id): id is string => validateMotionModelId(id))
        : []
      const dbPresets = normalizeSavedPresets(settings?.motionSavedPresets, motionModelMetaById)
      const mergedFavs = [...new Set([...dbFavs, ...favoriteIds])]
      const presetMap = new Map<string, AtlasMotionSavedPreset>()
      for (const p of [...dbPresets, ...savedPresets]) {
        presetMap.set(p.id, p)
      }
      favoriteIds = mergedFavs
      savedPresets = [...presetMap.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      hydrated = true
      writeLocalFallback(favoriteIds, savedPresets)
      emit()
    })
    .catch(() => {
      hydrated = true
      emit()
    })
    .finally(() => {
      hydratingPromise = null
    })

  return hydratingPromise
}

export const motionUserLibraryStore = {
  getSnapshot: (): MotionUserLibrarySnapshot => cachedSnapshot,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    if (!hydrated && !hydratingPromise) {
      void hydrateMotionUserLibrary()
    }
    return () => {
      listeners.delete(listener)
    }
  },
  toggleFavorite(modelId: string): boolean {
    if (!validateMotionModelId(modelId)) return false
    const idx = favoriteIds.indexOf(modelId)
    let nextState: boolean
    if (idx >= 0) {
      favoriteIds = favoriteIds.filter((id) => id !== modelId)
      nextState = false
    } else {
      favoriteIds = [modelId, ...favoriteIds]
      nextState = true
    }
    persistToBackend()
    emit()
    return nextState
  },
  savePreset(input: {
    id?: string
    name: string
    templateId: string
    properties: Partial<AtlasMotionProperties>
  }): AtlasMotionSavedPreset {
    const meta = motionModelMetaById(input.templateId)
    if (!meta) {
      throw new Error(`Modelo "${input.templateId}" não encontrado.`)
    }
    const base = defaultPropertiesForModel(meta.options)
    const properties = normalizeMotionProperties(input.properties, base)
    const now = new Date().toISOString()
    const cleanName = input.name.trim().slice(0, 80) || `${meta.name} (Personalizado)`
    const existing = input.id ? savedPresets.find((p) => p.id === input.id) : undefined
    const preset: AtlasMotionSavedPreset = existing
      ? {
          ...existing,
          name: cleanName,
          templateId: meta.id,
          properties,
          updatedAt: now,
        }
      : {
          id: createEditorId(),
          name: cleanName,
          templateId: meta.id,
          properties,
          createdAt: now,
          updatedAt: now,
        }
    savedPresets = [preset, ...savedPresets.filter((item) => item.id !== preset.id)]
    persistToBackend()
    emit()
    return preset
  },
  removePreset(presetId: string): void {
    const next = savedPresets.filter((item) => item.id !== presetId)
    if (next.length === savedPresets.length) return
    savedPresets = next
    persistToBackend()
    emit()
  },
}
