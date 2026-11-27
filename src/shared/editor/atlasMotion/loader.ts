import { AtlasMotion, type AtlasMotionEngineInstance } from './engine'
import { motionCatalog } from './catalog'
import type { AtlasMotionModelMeta, AtlasMotionPackManifest } from './types'

type BuiltinPackDef = {
  packId: string
  version: string
  label: string
  loadModule: () => Promise<{ registerPack: (engine: AtlasMotionEngineInstance) => void }>
}

const BUILTIN_PACKS: readonly BuiltinPackDef[] = [
  {
    packId: 'signature-v4',
    version: '1.4.0',
    label: 'Signature v4',
    loadModule: () => import('./packs/packThematic'),
  },
  {
    packId: 'essenciais-v3',
    version: '1.3.0',
    label: 'Essenciais v3',
    loadModule: () => import('./packs/packEssenciais'),
  },
  {
    packId: 'atelier-v5',
    version: '1.5.0',
    label: 'Atelier v5',
    loadModule: () => import('./packs/packExpansion'),
  },
  {
    packId: 'edition-vi',
    version: '1.6.0',
    label: 'Edition VI',
    loadModule: () => import('./packs/packEdition'),
  },
  {
    packId: 'reference-lab-vii',
    version: '1.7.0',
    label: 'Reference Lab VII',
    loadModule: () => import('./packs/packTypography'),
  },
  {
    packId: 'motion-craft-viii',
    version: '1.8.0',
    label: 'Motion Craft VIII',
    loadModule: () => import('./packs/packCollection8'),
  },
  {
    packId: 'motion-atelier-ix',
    version: '1.9.0',
    label: 'Motion Atelier IX',
    loadModule: () => import('./packs/packCollection9'),
  },
  {
    packId: 'sacred-motion-x',
    version: '1.10.0',
    label: 'Sacred Motion X',
    loadModule: () => import('./packs/packCollection10'),
  },
]

const packLoaders = new Map<string, (engine: AtlasMotionEngineInstance) => Promise<void>>()
const modelToPackId = new Map<string, string>()
const loadedPacksByEngine = new WeakMap<AtlasMotionEngineInstance, Set<string>>()
const inflightPacksByEngine = new WeakMap<AtlasMotionEngineInstance, Map<string, Promise<void>>>()

function getLoadedSet(engine: AtlasMotionEngineInstance): Set<string> {
  let set = loadedPacksByEngine.get(engine)
  if (!set) {
    set = new Set<string>()
    loadedPacksByEngine.set(engine, set)
  }
  return set
}

function getInflightMap(engine: AtlasMotionEngineInstance): Map<string, Promise<void>> {
  let map = inflightPacksByEngine.get(engine)
  if (!map) {
    map = new Map<string, Promise<void>>()
    inflightPacksByEngine.set(engine, map)
  }
  return map
}

for (const pack of BUILTIN_PACKS) {
  packLoaders.set(pack.packId, async (engine) => {
    const mod = await pack.loadModule()
    mod.registerPack(engine)
  })
}

for (const meta of motionCatalog.list()) {
  if (meta.packId) {
    modelToPackId.set(meta.id, meta.packId)
  }
}

export function isMotionModelLoaded(modelId: string, engine: AtlasMotionEngineInstance = AtlasMotion): boolean {
  return engine.hasModel(modelId)
}

export function loadedMotionPackCount(engine: AtlasMotionEngineInstance = AtlasMotion): number {
  return getLoadedSet(engine).size
}

export async function ensureMotionPackLoaded(
  packId: string,
  engine: AtlasMotionEngineInstance = AtlasMotion,
): Promise<boolean> {
  const loader = packLoaders.get(packId)
  if (!loader) return false

  const loaded = getLoadedSet(engine)
  if (loaded.has(packId)) return true

  const inflight = getInflightMap(engine)
  const existing = inflight.get(packId)
  if (existing) {
    await existing
    return true
  }

  const task = loader(engine)
    .then(() => {
      loaded.add(packId)
    })
    .finally(() => {
      inflight.delete(packId)
    })

  inflight.set(packId, task)
  await task
  return true
}

export async function ensureMotionModelLoaded(
  modelId: string,
  engine: AtlasMotionEngineInstance = AtlasMotion,
): Promise<boolean> {
  if (engine.hasModel(modelId)) return true
  const packId = modelToPackId.get(modelId) ?? motionCatalog.get(modelId)?.packId
  if (!packId) return false
  await ensureMotionPackLoaded(packId, engine)
  return engine.hasModel(modelId)
}

export async function ensureMotionModelsLoaded(
  modelIds: Iterable<string>,
  engine: AtlasMotionEngineInstance = AtlasMotion,
): Promise<void> {
  const neededPacks = new Set<string>()
  for (const id of modelIds) {
    if (engine.hasModel(id)) continue
    const packId = modelToPackId.get(id) ?? motionCatalog.get(id)?.packId
    if (packId) neededPacks.add(packId)
  }
  if (neededPacks.size === 0) return
  await Promise.all([...neededPacks].map((packId) => ensureMotionPackLoaded(packId, engine)))
}

export async function ensureAllMotionPacksLoaded(
  engine: AtlasMotionEngineInstance = AtlasMotion,
): Promise<void> {
  for (const pack of BUILTIN_PACKS) {
    await ensureMotionPackLoaded(pack.packId, engine)
  }
  for (const packId of packLoaders.keys()) {
    if (!BUILTIN_PACKS.some((b) => b.packId === packId)) {
      await ensureMotionPackLoaded(packId, engine)
    }
  }
}

export async function resolveMotionPackFunctionsForModels(
  modelIds: Iterable<string>,
): Promise<Array<{ packId: string; registerFnSource: string }>> {
  const neededPackIds = new Set<string>()
  for (const id of modelIds) {
    const packId = modelToPackId.get(id) ?? motionCatalog.get(id)?.packId
    if (packId) neededPackIds.add(packId)
  }
  const out: Array<{ packId: string; registerFnSource: string }> = []
  for (const pack of BUILTIN_PACKS) {
    if (!neededPackIds.has(pack.packId)) continue
    const mod = await pack.loadModule()
    out.push({
      packId: pack.packId,
      registerFnSource: Function.prototype.toString.call(mod.registerPack),
    })
  }
  return out
}

/**
 * Registra um novo pacote de modelos (expansão para 500, 1.000+ modelos) sem alterar o núcleo do editor.
 * Valida identificadores, previne duplicatas e conecta o carregamento sob demanda.
 */
export function registerMotionPack(
  manifest: AtlasMotionPackManifest,
  catalogEntries?: readonly AtlasMotionModelMeta[],
  options?: { strictDuplicates?: boolean },
): { added: number; skipped: string[] } {
  const packId = manifest.packId.trim()
  if (!packId) {
    throw new Error('packId obrigatório ao registrar pacote AtlasMotion.')
  }
  if (packLoaders.has(packId) && options?.strictDuplicates) {
    throw new Error(`Pacote AtlasMotion duplicado: "${packId}".`)
  }
  packLoaders.set(packId, async (engine) => {
    await manifest.load(engine)
  })
  for (const id of manifest.modelIds) {
    if (!modelToPackId.has(id)) {
      modelToPackId.set(id, packId)
    }
  }
  if (catalogEntries && catalogEntries.length > 0) {
    const withPack = catalogEntries.map((item) => ({
      ...item,
      packId,
      version: item.version || manifest.version,
    }))
    const result = motionCatalog.registerMany(withPack, options)
    for (const item of withPack) {
      if (!modelToPackId.has(item.id)) {
        modelToPackId.set(item.id, packId)
      }
    }
    return result
  }
  return { added: 0, skipped: [] }
}
