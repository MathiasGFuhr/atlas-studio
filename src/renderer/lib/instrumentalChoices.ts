import {
  normalizeInstrumentalChoice,
  type InstrumentalChoice,
} from '@shared/lipSyncRefs'

const STORAGE_KEY = 'atlas.lipsync.instrumentalChoices.v1'
const MAX_SCOPES = 50

type ChoiceMap = Record<string, InstrumentalChoice>

type DismissedScope = {
  numbers: number[]
  itemIds: string[]
}

type StoredChoicesPayload = {
  byProject: Record<string, ChoiceMap>
  byFolder: Record<string, ChoiceMap>
  dismissedByProject: Record<string, DismissedScope>
  dismissedByFolder: Record<string, DismissedScope>
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function normalizeInstrumentalFolderKey(folderPath: string | null | undefined): string {
  return (folderPath ?? '').trim().replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase()
}

function emptyPayload(): StoredChoicesPayload {
  return {
    byProject: {},
    byFolder: {},
    dismissedByProject: {},
    dismissedByFolder: {},
  }
}

function sanitizeChoiceMap(raw: unknown): ChoiceMap {
  if (!raw || typeof raw !== 'object') return {}
  const next: ChoiceMap = {}
  for (const [key, value] of Object.entries(raw)) {
    const number = Number.parseInt(key, 10)
    if (!Number.isInteger(number) || number < 1) continue
    const normalized = normalizeInstrumentalChoice(value)
    if (normalized) next[String(number)] = normalized
  }
  return next
}

function sanitizeScopeMap(raw: unknown): Record<string, ChoiceMap> {
  if (!raw || typeof raw !== 'object') return {}
  const next: Record<string, ChoiceMap> = {}
  for (const [scopeKey, value] of Object.entries(raw)) {
    const key = scopeKey.trim()
    if (!key) continue
    const choices = sanitizeChoiceMap(value)
    if (Object.keys(choices).length > 0) next[key] = choices
  }
  return next
}

function sanitizeDismissedScope(raw: unknown): DismissedScope | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as { numbers?: unknown; itemIds?: unknown }
  const numbers: number[] = []
  if (Array.isArray(candidate.numbers)) {
    for (const entry of candidate.numbers) {
      const value = typeof entry === 'number' ? entry : Number.parseInt(String(entry), 10)
      if (Number.isInteger(value) && value >= 1 && !numbers.includes(value)) {
        numbers.push(value)
      }
    }
  }
  const itemIds: string[] = []
  if (Array.isArray(candidate.itemIds)) {
    for (const entry of candidate.itemIds) {
      if (typeof entry !== 'string') continue
      const trimmed = entry.trim()
      if (trimmed && !itemIds.includes(trimmed)) itemIds.push(trimmed)
    }
  }
  if (numbers.length === 0 && itemIds.length === 0) return null
  numbers.sort((a, b) => a - b)
  return { numbers, itemIds }
}

function sanitizeDismissedScopeMap(raw: unknown): Record<string, DismissedScope> {
  if (!raw || typeof raw !== 'object') return {}
  const next: Record<string, DismissedScope> = {}
  for (const [scopeKey, value] of Object.entries(raw)) {
    const key = scopeKey.trim()
    if (!key) continue
    const scope = sanitizeDismissedScope(value)
    if (scope) next[key] = scope
  }
  return next
}

function readPayload(storage: StorageLike | null): StoredChoicesPayload {
  if (!storage) return emptyPayload()
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return emptyPayload()
    const parsed = JSON.parse(raw) as {
      byProject?: unknown
      byFolder?: unknown
      dismissedByProject?: unknown
      dismissedByFolder?: unknown
    }
    return {
      byProject: sanitizeScopeMap(parsed?.byProject),
      byFolder: sanitizeScopeMap(parsed?.byFolder),
      dismissedByProject: sanitizeDismissedScopeMap(parsed?.dismissedByProject),
      dismissedByFolder: sanitizeDismissedScopeMap(parsed?.dismissedByFolder),
    }
  } catch {
    return emptyPayload()
  }
}

function trimRecord<T>(map: Record<string, T>): Record<string, T> {
  const entries = Object.entries(map)
  if (entries.length <= MAX_SCOPES) return map
  return Object.fromEntries(entries.slice(entries.length - MAX_SCOPES))
}

function writePayload(storage: StorageLike | null, payload: StoredChoicesPayload): void {
  if (!storage) return
  try {
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        byProject: trimRecord(payload.byProject),
        byFolder: trimRecord(payload.byFolder),
        dismissedByProject: trimRecord(payload.dismissedByProject),
        dismissedByFolder: trimRecord(payload.dismissedByFolder),
      }),
    )
  } catch {
    // armazenamento cheio ou indisponível: a sessão atual continua na memória
  }
}

function updateDismissedScope(
  scopes: Record<string, DismissedScope>,
  scopeKey: string,
  add: { numbers?: number[]; itemIds?: string[] },
  remove?: { numbers?: number[]; itemIds?: string[] },
): Record<string, DismissedScope> {
  if (!scopeKey) return scopes
  const next = { ...scopes }
  const current = next[scopeKey] ?? { numbers: [], itemIds: [] }
  const numberSet = new Set(current.numbers)
  const itemIdSet = new Set(current.itemIds)
  for (const n of add.numbers ?? []) {
    if (Number.isInteger(n) && n >= 1) numberSet.add(n)
  }
  for (const id of add.itemIds ?? []) {
    const trimmed = id.trim()
    if (trimmed) itemIdSet.add(trimmed)
  }
  for (const n of remove?.numbers ?? []) {
    numberSet.delete(n)
  }
  for (const id of remove?.itemIds ?? []) {
    itemIdSet.delete(id.trim())
  }
  const numbers = [...numberSet].sort((a, b) => a - b)
  const itemIds = [...itemIdSet]
  if (numbers.length > 0 || itemIds.length > 0) {
    delete next[scopeKey]
    next[scopeKey] = { numbers, itemIds }
  } else {
    delete next[scopeKey]
  }
  return next
}

function toNumberMap(map: ChoiceMap | undefined): Record<number, InstrumentalChoice> {
  if (!map) return {}
  const result: Record<number, InstrumentalChoice> = {}
  for (const [key, choice] of Object.entries(map)) {
    const number = Number.parseInt(key, 10)
    if (Number.isInteger(number) && number >= 1) {
      result[number] = choice
    }
  }
  return result
}

function applyScopeUpdate(
  scopes: Record<string, ChoiceMap>,
  scopeKey: string,
  updates: Record<number, InstrumentalChoice | undefined>,
): Record<string, ChoiceMap> {
  if (!scopeKey) return scopes
  const next = { ...scopes }
  const current: ChoiceMap = { ...(next[scopeKey] ?? {}) }
  for (const [rawNumber, choice] of Object.entries(updates)) {
    const number = Number.parseInt(rawNumber, 10)
    if (!Number.isInteger(number) || number < 1) continue
    const normalized = normalizeInstrumentalChoice(choice)
    if (normalized) {
      current[String(number)] = normalized
    } else {
      delete current[String(number)]
    }
  }
  if (Object.keys(current).length > 0) {
    // Move para o fim para manter os projetos/pastas mais recentes ao limitar o histórico.
    delete next[scopeKey]
    next[scopeKey] = current
  } else {
    delete next[scopeKey]
  }
  return next
}

export function readSavedInstrumentalChoices(
  scope: {
    projectId?: string | null
    folderPath?: string | null
    numbers?: number[]
  },
  storage: StorageLike | null = defaultStorage(),
): Record<number, InstrumentalChoice> {
  const payload = readPayload(storage)
  const folderKey = normalizeInstrumentalFolderKey(scope.folderPath)
  const projectKey = scope.projectId?.trim() ?? ''
  const merged: Record<number, InstrumentalChoice> = {
    ...(folderKey ? toNumberMap(payload.byFolder[folderKey]) : {}),
    ...(projectKey ? toNumberMap(payload.byProject[projectKey]) : {}),
  }
  if (!scope.numbers) return merged
  const allowed = new Set(scope.numbers)
  const filtered: Record<number, InstrumentalChoice> = {}
  for (const number of allowed) {
    const choice = merged[number]
    if (choice) filtered[number] = choice
  }
  return filtered
}

export function writeSavedInstrumentalChoices(
  scope: {
    projectId?: string | null
    folderPath?: string | null
  },
  choices: Record<number, InstrumentalChoice | undefined>,
  storage: StorageLike | null = defaultStorage(),
): void {
  const projectKey = scope.projectId?.trim() ?? ''
  const folderKey = normalizeInstrumentalFolderKey(scope.folderPath)
  if (!projectKey && !folderKey) return
  const payload = readPayload(storage)
  const answeredNumbers: number[] = []
  for (const [rawNumber, choice] of Object.entries(choices)) {
    const number = Number.parseInt(rawNumber, 10)
    if (Number.isInteger(number) && number >= 1 && normalizeInstrumentalChoice(choice)) {
      answeredNumbers.push(number)
    }
  }
  const next: StoredChoicesPayload = {
    byProject: projectKey ? applyScopeUpdate(payload.byProject, projectKey, choices) : payload.byProject,
    byFolder: folderKey ? applyScopeUpdate(payload.byFolder, folderKey, choices) : payload.byFolder,
    dismissedByProject:
      projectKey && answeredNumbers.length > 0
        ? updateDismissedScope(payload.dismissedByProject, projectKey, {}, { numbers: answeredNumbers })
        : payload.dismissedByProject,
    dismissedByFolder:
      folderKey && answeredNumbers.length > 0
        ? updateDismissedScope(payload.dismissedByFolder, folderKey, {}, { numbers: answeredNumbers })
        : payload.dismissedByFolder,
  }
  writePayload(storage, next)
}

export function writeSavedInstrumentalChoice(
  scope: {
    projectId?: string | null
    folderPath?: string | null
  },
  number: number,
  choice: InstrumentalChoice | undefined,
  storage: StorageLike | null = defaultStorage(),
): void {
  writeSavedInstrumentalChoices(scope, { [number]: choice }, storage)
}

export function readDismissedInstrumentalScenes(
  scope: {
    projectId?: string | null
    folderPath?: string | null
  },
  storage: StorageLike | null = defaultStorage(),
): { numbers: Set<number>; itemIds: Set<string> } {
  const payload = readPayload(storage)
  const projectKey = scope.projectId?.trim() ?? ''
  const folderKey = normalizeInstrumentalFolderKey(scope.folderPath)
  const numbers = new Set<number>()
  const itemIds = new Set<string>()
  const scopes = [
    folderKey ? payload.dismissedByFolder[folderKey] : undefined,
    projectKey ? payload.dismissedByProject[projectKey] : undefined,
  ]
  for (const entry of scopes) {
    if (!entry) continue
    for (const n of entry.numbers) numbers.add(n)
    for (const id of entry.itemIds) itemIds.add(id)
  }
  return { numbers, itemIds }
}

export function markInstrumentalScenesDismissed(
  scope: {
    projectId?: string | null
    folderPath?: string | null
  },
  entries: { numbers?: number[]; itemIds?: string[] },
  storage: StorageLike | null = defaultStorage(),
): void {
  const projectKey = scope.projectId?.trim() ?? ''
  const folderKey = normalizeInstrumentalFolderKey(scope.folderPath)
  if (!projectKey && !folderKey) return
  if (!(entries.numbers?.length) && !(entries.itemIds?.length)) return
  const payload = readPayload(storage)
  const next: StoredChoicesPayload = {
    ...payload,
    dismissedByProject: projectKey
      ? updateDismissedScope(payload.dismissedByProject, projectKey, entries)
      : payload.dismissedByProject,
    dismissedByFolder: folderKey
      ? updateDismissedScope(payload.dismissedByFolder, folderKey, entries)
      : payload.dismissedByFolder,
  }
  writePayload(storage, next)
}

export function clearDismissedInstrumentalScene(
  scope: {
    projectId?: string | null
    folderPath?: string | null
  },
  entry: { number?: number; itemId?: string },
  storage: StorageLike | null = defaultStorage(),
): void {
  const projectKey = scope.projectId?.trim() ?? ''
  const folderKey = normalizeInstrumentalFolderKey(scope.folderPath)
  if (!projectKey && !folderKey) return
  const remove = {
    numbers: entry.number != null ? [entry.number] : [],
    itemIds: entry.itemId ? [entry.itemId] : [],
  }
  if (remove.numbers.length === 0 && remove.itemIds.length === 0) return
  const payload = readPayload(storage)
  const next: StoredChoicesPayload = {
    ...payload,
    dismissedByProject: projectKey
      ? updateDismissedScope(payload.dismissedByProject, projectKey, {}, remove)
      : payload.dismissedByProject,
    dismissedByFolder: folderKey
      ? updateDismissedScope(payload.dismissedByFolder, folderKey, {}, remove)
      : payload.dismissedByFolder,
  }
  writePayload(storage, next)
}
