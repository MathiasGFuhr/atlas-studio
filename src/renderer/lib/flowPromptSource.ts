const LEGACY_FLOW_SOURCE_STORAGE_KEY = 'atlas.flow.prompts.source'
const FLOW_SOURCE_BY_PROJECT_STORAGE_KEY = 'atlas.flow.prompts.byProject.v1'
const LIPSYNC_PROJECT_STORAGE_KEY = 'atlas.lipsync.project'
const FLOW_SOURCE_CHANGED_EVENT = 'atlas:flow-source-changed'
const MAX_STORED_FLOW_PROJECTS = 60

export type FlowStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function defaultStorage(): FlowStorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function readProjectMap(storage: FlowStorageLike | null): Record<string, string> {
  if (!storage) return {}
  try {
    const raw = storage.getItem(FLOW_SOURCE_BY_PROJECT_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const map: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const id = key.trim()
      if (id && typeof value === 'string') {
        map[id] = value
      }
    }
    return map
  } catch {
    return {}
  }
}

function writeProjectMap(storage: FlowStorageLike | null, map: Record<string, string>): void {
  if (!storage) return
  try {
    const entries = Object.entries(map)
    const trimmed =
      entries.length > MAX_STORED_FLOW_PROJECTS
        ? Object.fromEntries(entries.slice(entries.length - MAX_STORED_FLOW_PROJECTS))
        : map
    if (Object.keys(trimmed).length > 0) {
      storage.setItem(FLOW_SOURCE_BY_PROJECT_STORAGE_KEY, JSON.stringify(trimmed))
    } else {
      storage.removeItem(FLOW_SOURCE_BY_PROJECT_STORAGE_KEY)
    }
  } catch {
    // armazenamento cheio ou indisponível: a sessão atual continua na memória
  }
}

function emitFlowSourceChanged(projectId: string) {
  try {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent(FLOW_SOURCE_CHANGED_EVENT, { detail: { projectId } }))
  } catch {
    // ambiente sem window/CustomEvent
  }
}

export function onFlowSourceChanged(callback: (projectId: string) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ projectId?: string }>).detail
    callback(detail?.projectId ?? '')
  }
  window.addEventListener(FLOW_SOURCE_CHANGED_EVENT, handler)
  return () => window.removeEventListener(FLOW_SOURCE_CHANGED_EVENT, handler)
}

/**
 * Lê o documento de Prompts Flow isolado para `projectId`.
 * Nunca mistura o documento de um projeto com outro.
 * Se ainda existir um documento legado global e nenhum projeto tiver sido migrado,
 * migra uma única vez apenas para o último projeto que estava aberto no Lipsync.
 */
export function readFlowSource(
  projectId?: string | null,
  storage: FlowStorageLike | null = defaultStorage(),
): string {
  if (!storage) return ''
  const id = projectId?.trim() ?? ''
  if (!id) return ''
  const map = readProjectMap(storage)
  if (id in map) return map[id] ?? ''

  // Migração única do texto legado somente para o projeto que estava aberto quando a chave global existia.
  if (Object.keys(map).length === 0) {
    try {
      const legacy = storage.getItem(LEGACY_FLOW_SOURCE_STORAGE_KEY) ?? ''
      const legacyProjectId = readLipsyncProjectId(storage)
      if (legacy && legacyProjectId === id) {
        map[id] = legacy
        writeProjectMap(storage, map)
        storage.removeItem(LEGACY_FLOW_SOURCE_STORAGE_KEY)
        return legacy
      }
    } catch {
      return ''
    }
  }
  return ''
}

/** Um documento vazio salvo de propósito também é uma escolha do usuário.
 * A busca automática não deve repor um roteiro apagado nem substituir edições.
 */
export function canAutoImportFlowSource(
  projectId: string,
  storage: FlowStorageLike | null = defaultStorage(),
): boolean {
  const id = projectId.trim()
  if (!id) return false
  if (readFlowSource(id, storage).trim()) return false
  return !Object.prototype.hasOwnProperty.call(readProjectMap(storage), id)
}

/** Grava (ou limpa explicitamente) o documento de Prompts Flow exclusivamente para `projectId`. */
export function writeFlowSource(
  value: string,
  projectId?: string | null,
  storage: FlowStorageLike | null = defaultStorage(),
): void {
  if (!storage) return
  const id = projectId?.trim() || readLipsyncProjectId(storage)
  if (!id) return
  const map = readProjectMap(storage)
  // Move para o fim para manter os projetos mais recentes no limite LRU.
  // A string vazia registra que o usuário limpou o roteiro.
  delete map[id]
  map[id] = value
  writeProjectMap(storage, map)
  try {
    storage.removeItem(LEGACY_FLOW_SOURCE_STORAGE_KEY)
  } catch {
    // ignora
  }
  emitFlowSourceChanged(id)
}

/** Projeto aberto por último na aba Lipsync; mantido em sincronia com o ActiveProjectProvider. */
export function readLipsyncProjectId(storage: FlowStorageLike | null = defaultStorage()): string {
  if (!storage) return ''
  try {
    return storage.getItem(LIPSYNC_PROJECT_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function writeLipsyncProjectId(
  projectId: string,
  storage: FlowStorageLike | null = defaultStorage(),
): void {
  if (!storage) return
  try {
    if (projectId) storage.setItem(LIPSYNC_PROJECT_STORAGE_KEY, projectId)
    else storage.removeItem(LIPSYNC_PROJECT_STORAGE_KEY)
  } catch {
    // sem armazenamento: a sessão segue em memória
  }
}
