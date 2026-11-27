import rawCatalogData from './catalogData.json'
import {
  ATLAS_MOTION_CATALOG_SCHEMA_VERSION,
  ATLAS_MOTION_ENGINE_VERSION,
  ATLAS_MOTION_GENRES,
  ATLAS_MOTION_KINDS,
  type AtlasMotionGenre,
  type AtlasMotionKind,
  type AtlasMotionModelMeta,
} from './types'
import { inferMotionGenre, validateMotionModelId } from './engine'

export class InvalidMotionModelError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidMotionModelError'
  }
}

export class DuplicateMotionModelError extends Error {
  readonly modelId: string
  constructor(modelId: string) {
    super(`Modelo AtlasMotion com identificador duplicado: "${modelId}".`)
    this.name = 'DuplicateMotionModelError'
    this.modelId = modelId
  }
}

export function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

type IndexedCatalogEntry = {
  meta: AtlasMotionModelMeta
  searchKey: string
}

export type MotionCatalogFilter = {
  genre?: AtlasMotionGenre | 'Todos'
  kind?: AtlasMotionKind | 'Todos'
  category?: string
  query?: string
  favoriteIds?: ReadonlySet<string>
  favoritesOnly?: boolean
}

export type MotionCatalogRegistry = {
  readonly schemaVersion: number
  list: () => readonly AtlasMotionModelMeta[]
  size: () => number
  has: (id: string) => boolean
  get: (id: string) => AtlasMotionModelMeta | undefined
  registerMany: (
    items: readonly AtlasMotionModelMeta[],
    options?: { strictDuplicates?: boolean },
  ) => { added: number; skipped: string[] }
  genreCounts: () => Record<AtlasMotionGenre | 'Todos', number>
  kindCounts: (genre?: AtlasMotionGenre | 'Todos') => Record<AtlasMotionKind | 'Todos', number>
  categoriesForGenre: (genre?: AtlasMotionGenre | 'Todos') => string[]
  filter: (criteria?: MotionCatalogFilter) => AtlasMotionModelMeta[]
  subscribe: (listener: () => void) => () => void
}

function buildSearchKey(meta: AtlasMotionModelMeta): string {
  return stripDiacritics(
    `${meta.id} ${meta.name} ${meta.genre} ${meta.category} ${meta.collection} ${meta.kind} ${meta.description} ${meta.options?.title ?? ''}`,
  )
}

function sanitizeMeta(raw: AtlasMotionModelMeta): AtlasMotionModelMeta {
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (!validateMotionModelId(id)) {
    throw new InvalidMotionModelError(`Identificador de modelo inválido: "${String(raw.id)}".`)
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (!name) {
    throw new InvalidMotionModelError(`Modelo "${id}" sem nome definido.`)
  }
  const category = typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim() : 'Geral'
  const genre: AtlasMotionGenre = ATLAS_MOTION_GENRES.includes(raw.genre)
    ? raw.genre
    : inferMotionGenre(id, category)
  const kind: AtlasMotionKind = ATLAS_MOTION_KINDS.includes(raw.kind) ? raw.kind : 'Abertura'
  return {
    ...raw,
    id,
    name,
    genre,
    category,
    kind,
    description: typeof raw.description === 'string' ? raw.description : '',
    collection: typeof raw.collection === 'string' && raw.collection.trim() ? raw.collection.trim() : category,
    motionFamily: typeof raw.motionFamily === 'string' && raw.motionFamily.trim() ? raw.motionFamily.trim() : name,
    options: raw.options && typeof raw.options === 'object' ? { ...raw.options } : {},
    version: raw.version || ATLAS_MOTION_ENGINE_VERSION,
  }
}

export function createMotionCatalogRegistry(
  initialItems: readonly AtlasMotionModelMeta[] = [],
): MotionCatalogRegistry {
  const entries: IndexedCatalogEntry[] = []
  const metaList: AtlasMotionModelMeta[] = []
  const byId = new Map<string, IndexedCatalogEntry>()
  const listeners = new Set<() => void>()

  let cachedGenreCounts: Record<AtlasMotionGenre | 'Todos', number> | null = null

  const invalidate = () => {
    cachedGenreCounts = null
    for (const listener of listeners) listener()
  }

  function registerMany(
    items: readonly AtlasMotionModelMeta[],
    options?: { strictDuplicates?: boolean },
  ): { added: number; skipped: string[] } {
    const strict = options?.strictDuplicates ?? false
    let added = 0
    const skipped: string[] = []
    for (const raw of items) {
      const meta = sanitizeMeta(raw)
      if (byId.has(meta.id)) {
        if (strict) throw new DuplicateMotionModelError(meta.id)
        skipped.push(meta.id)
        continue
      }
      const indexed: IndexedCatalogEntry = { meta, searchKey: buildSearchKey(meta) }
      entries.push(indexed)
      metaList.push(meta)
      byId.set(meta.id, indexed)
      added += 1
    }
    if (added > 0) invalidate()
    return { added, skipped }
  }

  if (initialItems.length > 0) {
    registerMany(initialItems, { strictDuplicates: true })
  }

  return {
    schemaVersion: ATLAS_MOTION_CATALOG_SCHEMA_VERSION,
    list: () => metaList,
    size: () => metaList.length,
    has: (id: string) => byId.has(id),
    get: (id: string) => byId.get(id)?.meta,
    registerMany,
    genreCounts() {
      if (cachedGenreCounts) return cachedGenreCounts
      const counts: Record<AtlasMotionGenre | 'Todos', number> = {
        Todos: metaList.length,
        Gospel: 0,
        Country: 0,
        Rock: 0,
        Geral: 0,
      }
      for (const item of metaList) {
        counts[item.genre] += 1
      }
      cachedGenreCounts = counts
      return counts
    },
    kindCounts(genre = 'Todos') {
      const counts: Record<AtlasMotionKind | 'Todos', number> = {
        Todos: 0,
        Abertura: 0,
        Encerramento: 0,
        Créditos: 0,
      }
      for (const item of metaList) {
        if (genre !== 'Todos' && item.genre !== genre) continue
        counts.Todos += 1
        counts[item.kind] += 1
      }
      return counts
    },
    categoriesForGenre(genre = 'Todos') {
      const set = new Set<string>()
      for (const item of metaList) {
        if (genre !== 'Todos' && item.genre !== genre) continue
        set.add(item.category)
      }
      return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'))
    },
    filter(criteria: MotionCatalogFilter = {}) {
      const genre = criteria.genre ?? 'Todos'
      const kind = criteria.kind ?? 'Todos'
      const category = criteria.category?.trim() || ''
      const query = criteria.query?.trim() ? stripDiacritics(criteria.query.trim()) : ''
      const tokens = query ? query.split(/\s+/).filter(Boolean) : []
      const favoritesOnly = Boolean(criteria.favoritesOnly)
      const favs = criteria.favoriteIds

      const out: AtlasMotionModelMeta[] = []
      for (let i = 0; i < entries.length; i += 1) {
        const { meta, searchKey } = entries[i]
        if (favoritesOnly && (!favs || !favs.has(meta.id))) continue
        if (genre !== 'Todos' && meta.genre !== genre) continue
        if (kind !== 'Todos' && meta.kind !== kind) continue
        if (category && meta.category !== category) continue
        if (tokens.length > 0) {
          let match = true
          for (let t = 0; t < tokens.length; t += 1) {
            if (!searchKey.includes(tokens[t])) {
              match = false
              break
            }
          }
          if (!match) continue
        }
        out.push(meta)
      }
      return out
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export const motionCatalog: MotionCatalogRegistry = createMotionCatalogRegistry(
  rawCatalogData as unknown as AtlasMotionModelMeta[],
)

export function motionModelMetaById(id: string | null | undefined): AtlasMotionModelMeta | undefined {
  if (!id) return undefined
  return motionCatalog.get(id)
}

export function isAtlasMotionTemplateId(id: string | null | undefined): boolean {
  if (!id) return false
  return motionCatalog.has(id)
}
