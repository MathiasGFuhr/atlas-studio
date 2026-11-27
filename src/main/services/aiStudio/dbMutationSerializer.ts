import * as dbModule from '../../db/database'

export interface DbMutationSerializerMetrics {
  serializedMutationsCount: number
  currentPendingMutations: number
  maxPendingMutationsObserved: number
  activeExternalOperationsCount: number
}

let mutationTail: Promise<void> = Promise.resolve()
let serializedMutationsCount = 0
let currentPendingMutations = 0
let maxPendingMutationsObserved = 0
let activeExternalOperationsCount = 0

/**
 * Serializa exclusivamente as mutações no banco SQLite (`sql.js`) e `flushDatabasePersist()`,
 * mantendo leituras concorrentes e esperas externas longas (Google Flow, ComfyUI, RunPod)
 * 100% fora do lock global para nunca bloquear o modo manual, o Editor ou consultas do Broker.
 */
export function withSerializedDbMutation<T>(
  fn: () => T | Promise<T>,
  opts: { flush?: boolean } = {},
): Promise<T> {
  currentPendingMutations += 1
  if (currentPendingMutations > maxPendingMutationsObserved) {
    maxPendingMutationsObserved = currentPendingMutations
  }

  const run = async (): Promise<T> => {
    serializedMutationsCount += 1
    const result = await fn()
    if (opts.flush !== false) {
      try {
        const maybeFlush = (dbModule as { flushDatabasePersist?: () => void }).flushDatabasePersist
        if (typeof maybeFlush === 'function') {
          maybeFlush()
        }
      } catch {
        /* ignore in isolated unit tests without file-backed db */
      }
    }
    return result
  }

  const resultPromise = mutationTail.then(run)
  mutationTail = resultPromise.then(
    () => {
      currentPendingMutations -= 1
    },
    () => {
      currentPendingMutations -= 1
    },
  )
  return resultPromise
}

export async function withTrackedExternalWait<T>(fn: () => Promise<T>): Promise<T> {
  activeExternalOperationsCount += 1
  try {
    return await fn()
  } finally {
    activeExternalOperationsCount = Math.max(0, activeExternalOperationsCount - 1)
  }
}

export async function drainPendingDbMutations(): Promise<void> {
  await mutationTail.catch(() => undefined)
}

export function getDbMutationSerializerMetrics(): DbMutationSerializerMetrics {
  return {
    serializedMutationsCount,
    currentPendingMutations,
    maxPendingMutationsObserved,
    activeExternalOperationsCount,
  }
}
