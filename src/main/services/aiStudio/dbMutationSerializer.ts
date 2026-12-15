import * as dbModule from '../../db/database'

export interface DbMutationSerializerMetrics {
  serializedMutationsCount: number
  currentPendingMutations: number
  maxPendingMutationsObserved: number
  activeExternalOperationsCount: number
  /** Flushes integrais efetivamente executados (export + fsync do banco inteiro). */
  flushesExecuted: number
  /** Pedidos de flush que foram agrupados em um flush já agendado (group commit). */
  flushesCoalesced: number
  flushesImmediate: number
  totalFlushMs: number
}

let mutationTail: Promise<void> = Promise.resolve()
let serializedMutationsCount = 0
let currentPendingMutations = 0
let maxPendingMutationsObserved = 0
let activeExternalOperationsCount = 0
let flushesExecuted = 0
let flushesCoalesced = 0
let flushesImmediate = 0
let totalFlushMs = 0

/**
 * Janela do group commit. Antes, CADA mutação serializada exportava e fsyncava o banco inteiro
 * (≈80–235 ms síncronos no processo principal com o banco piloto de 9 MB, medido em 30/11/2026).
 * Agora as mutações de uma mesma janela curta compartilham uma única gravação assíncrona
 * (`requestDatabasePersistSoon`, durável em até ~1 s). Escritas que precisam estar
 * no disco ANTES de um efeito externo (reserva de custo/idempotência antes de enviar ao provedor) usam
 * `{ flush: 'immediate' }`.
 */
export const DB_GROUP_COMMIT_WINDOW_MS = 60

let coalescedFlushTimer: ReturnType<typeof setTimeout> | null = null

function runFlushNow(): void {
  const startedAt = Date.now()
  try {
    const maybeFlush = (dbModule as { flushDatabasePersist?: () => void }).flushDatabasePersist
    if (typeof maybeFlush === 'function') {
      maybeFlush()
      flushesExecuted += 1
    }
  } catch {
    /* ignore in isolated unit tests without file-backed db */
  } finally {
    totalFlushMs += Date.now() - startedAt
  }
}

/**
 * Fim da janela do group commit: grava de forma assíncrona (sem fsync/rename síncronos na thread
 * principal), espaçando os exports pelo custo medido. Antes isto era um flush síncrono completo a cada
 * janela de 60 ms durante a produção, o que travava a interface. Sem banco aberto, cai no caminho síncrono.
 */
function runCoalescedPersist(): void {
  const startedAt = Date.now()
  try {
    const persistSoon = (dbModule as { requestDatabasePersistSoon?: () => boolean }).requestDatabasePersistSoon
    if (typeof persistSoon === 'function' && persistSoon()) {
      flushesExecuted += 1
      return
    }
  } catch {
    /* cai no flush síncrono abaixo */
  } finally {
    totalFlushMs += Date.now() - startedAt
  }
  runFlushNow()
}

function cancelCoalescedFlush(): void {
  if (coalescedFlushTimer) {
    clearTimeout(coalescedFlushTimer)
    coalescedFlushTimer = null
  }
}

function requestCoalescedFlush(): void {
  if (coalescedFlushTimer) {
    flushesCoalesced += 1
    return
  }
  coalescedFlushTimer = setTimeout(() => {
    coalescedFlushTimer = null
    runCoalescedPersist()
  }, DB_GROUP_COMMIT_WINDOW_MS)
  ;(coalescedFlushTimer as { unref?: () => void }).unref?.()
}

/** Grava imediatamente qualquer flush agrupado pendente (encerramento, testes, pontos críticos). */
export function flushPendingDbGroupCommit(): void {
  if (!coalescedFlushTimer) return
  cancelCoalescedFlush()
  runFlushNow()
}

/**
 * Serializa exclusivamente as mutações no banco SQLite (`sql.js`) e `flushDatabasePersist()`,
 * mantendo leituras concorrentes e esperas externas longas (Google Flow, ComfyUI, RunPod)
 * 100% fora do lock global para nunca bloquear o modo manual, o Editor ou consultas do Broker.
 *
 * `flush`:
 *  - `true` (padrão): durável na janela do group commit (≤ DB_GROUP_COMMIT_WINDOW_MS);
 *  - `'immediate'`: grava no disco antes de resolver (use antes de efeitos externos irreversíveis);
 *  - `false`: segue apenas o debounce normal do banco.
 */
export function withSerializedDbMutation<T>(
  fn: () => T | Promise<T>,
  opts: { flush?: boolean | 'immediate' } = {},
): Promise<T> {
  currentPendingMutations += 1
  if (currentPendingMutations > maxPendingMutationsObserved) {
    maxPendingMutationsObserved = currentPendingMutations
  }

  const run = async (): Promise<T> => {
    serializedMutationsCount += 1
    const result = await fn()
    if (opts.flush === 'immediate') {
      cancelCoalescedFlush()
      flushesImmediate += 1
      runFlushNow()
    } else if (opts.flush !== false) {
      requestCoalescedFlush()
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
  flushPendingDbGroupCommit()
}

export function getDbMutationSerializerMetrics(): DbMutationSerializerMetrics {
  return {
    serializedMutationsCount,
    currentPendingMutations,
    maxPendingMutationsObserved,
    activeExternalOperationsCount,
    flushesExecuted,
    flushesCoalesced,
    flushesImmediate,
    totalFlushMs,
  }
}

/** Somente testes. */
export function resetDbMutationSerializerMetricsForTests(): void {
  serializedMutationsCount = 0
  maxPendingMutationsObserved = currentPendingMutations
  flushesExecuted = 0
  flushesCoalesced = 0
  flushesImmediate = 0
  totalFlushMs = 0
}
