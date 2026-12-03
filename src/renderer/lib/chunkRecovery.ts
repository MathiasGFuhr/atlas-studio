export interface ChunkRecoveryStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export const CHUNK_RELOAD_GUARD_KEY = 'atlas:chunk-reload-guard'
export const CHUNK_RELOAD_COOLDOWN_MS = 15_000

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /unable to preload css for/i,
  /loading chunk [\w-]+ failed/i,
  /loading css chunk [\w-]+ failed/i,
  /chunkloaderror/i,
]

export function formatUiError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack || error.message || error.name
  }
  if (typeof error === 'string') {
    return error
  }
  if (error && typeof error === 'object') {
    const candidate = error as { stack?: unknown; message?: unknown; name?: unknown }
    if (typeof candidate.stack === 'string' && candidate.stack.trim()) return candidate.stack
    if (typeof candidate.message === 'string' && candidate.message.trim()) return candidate.message
    if (typeof candidate.name === 'string' && candidate.name.trim()) return candidate.name
  }
  return String(error)
}

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false

  if (typeof error === 'object') {
    const candidate = error as { name?: unknown; message?: unknown; cause?: unknown }
    if (typeof candidate.name === 'string' && /chunkloaderror/i.test(candidate.name)) {
      return true
    }
    if (typeof candidate.message === 'string' && CHUNK_ERROR_PATTERNS.some((rx) => rx.test(candidate.message as string))) {
      return true
    }
    if (candidate.cause && candidate.cause !== error && isChunkLoadError(candidate.cause)) {
      return true
    }
  }

  const text = formatUiError(error)
  return CHUNK_ERROR_PATTERNS.some((rx) => rx.test(text))
}

function getDefaultStorage(): ChunkRecoveryStorageLike | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null
  } catch {
    return null
  }
}

export function canAttemptChunkReload(
  options: {
    storage?: ChunkRecoveryStorageLike | null
    now?: number
    cooldownMs?: number
  } = {},
): boolean {
  const storage = options.storage === undefined ? getDefaultStorage() : options.storage
  if (!storage) return false

  const now = options.now ?? Date.now()
  const cooldownMs = options.cooldownMs ?? CHUNK_RELOAD_COOLDOWN_MS

  try {
    const raw = storage.getItem(CHUNK_RELOAD_GUARD_KEY)
    if (!raw) return true
    const lastAttempt = Number(raw)
    if (!Number.isFinite(lastAttempt)) return true
    return now - lastAttempt >= cooldownMs
  } catch {
    return false
  }
}

export function clearChunkReloadGuard(storage?: ChunkRecoveryStorageLike | null): void {
  const target = storage === undefined ? getDefaultStorage() : storage
  if (!target) return
  try {
    target.removeItem(CHUNK_RELOAD_GUARD_KEY)
  } catch {
    /* silencioso */
  }
}

export function attemptChunkErrorRecovery(
  error: unknown,
  options: {
    storage?: ChunkRecoveryStorageLike | null
    reload?: () => void
    now?: number
    cooldownMs?: number
  } = {},
): boolean {
  if (!isChunkLoadError(error)) return false

  const storage = options.storage === undefined ? getDefaultStorage() : options.storage
  const now = options.now ?? Date.now()
  if (!canAttemptChunkReload({ storage, now, cooldownMs: options.cooldownMs })) {
    return false
  }

  try {
    storage?.setItem(CHUNK_RELOAD_GUARD_KEY, String(now))
  } catch {
    return false
  }

  const reload =
    options.reload ??
    (() => {
      if (typeof window !== 'undefined') {
        window.location.reload()
      }
    })
  reload()
  return true
}

/**
 * Trata rejeições não capturadas de imports dinâmicos obsoletos (ex.: após rebuild com o app aberto).
 * Pré-carregamentos ociosos que já possuem `.catch()` não disparam `unhandledrejection`.
 */
export function installChunkRecoveryListeners(
  options: {
    target?: Pick<Window, 'addEventListener' | 'removeEventListener'>
    storage?: ChunkRecoveryStorageLike | null
    reload?: () => void
    now?: () => number
  } = {},
): () => void {
  const target = options.target ?? (typeof window !== 'undefined' ? window : null)
  if (!target) return () => {}

  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    if (!isChunkLoadError(event.reason)) return
    const recovered = attemptChunkErrorRecovery(event.reason, {
      storage: options.storage,
      reload: options.reload,
      now: options.now ? options.now() : undefined,
    })
    if (recovered) {
      event.preventDefault()
    }
  }

  target.addEventListener('unhandledrejection', onUnhandledRejection)
  return () => {
    target.removeEventListener('unhandledrejection', onUnhandledRejection)
  }
}
