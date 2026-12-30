import { AsyncLocalStorage } from 'node:async_hooks'
import * as dbModule from '../../db/database'
import { logger } from '../logging/logger'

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
const insideSerializedMutation = new AsyncLocalStorage<boolean>()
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
 * `{ flush: 'required' }`.
 */
export const DB_GROUP_COMMIT_WINDOW_MS = 60

let coalescedFlushTimer: ReturnType<typeof setTimeout> | null = null

function flushOrThrow(): void {
  const startedAt = Date.now()
  try {
    const maybeFlush = (dbModule as { flushDatabasePersist?: () => void }).flushDatabasePersist
    if (typeof maybeFlush === 'function') {
      maybeFlush()
      flushesExecuted += 1
    }
  } finally {
    totalFlushMs += Date.now() - startedAt
  }
}

/** O flush síncrono cancela o timer do banco: sem isto, a gravação que falhou só sairia na próxima escrita. */
function retryPersistSoon(): void {
  try {
    ;(dbModule as { requestDatabasePersistSoon?: () => boolean }).requestDatabasePersistSoon?.()
  } catch {
    /* sem banco aberto */
  }
}

function runFlushNow(): void {
  try {
    flushOrThrow()
  } catch (error) {
    logger.error('db.flush_failed', { error: error instanceof Error ? error.message : String(error) })
    retryPersistSoon()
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
 *  - `'required'`: grava no disco antes de resolver e REJEITA se não gravar (use antes de efeitos externos
 *    irreversíveis). `onFlushFailed` desfaz a mudança em memória, ainda dentro da seção serializada;
 *  - `'immediate'`: grava já; se falhar, registra no log, reagenda e resolve. Use depois do aceite remoto, quando
 *    rejeitar faria um job que existe no provedor parecer não enviado;
 *  - `false`: segue apenas o debounce normal do banco.
 */
export function withSerializedDbMutation<T>(
  fn: () => T | Promise<T>,
  opts: { flush?: boolean | 'immediate' | 'required'; onFlushFailed?: () => void } = {},
): Promise<T> {
  const applyFlush = () => {
    if (opts.flush === 'required') {
      cancelCoalescedFlush()
      flushesImmediate += 1
      try {
        flushOrThrow()
      } catch (error) {
        try {
          opts.onFlushFailed?.()
        } finally {
          retryPersistSoon()
        }
        throw error
      }
    } else if (opts.flush === 'immediate') {
      cancelCoalescedFlush()
      flushesImmediate += 1
      runFlushNow()
    } else if (opts.flush !== false) {
      requestCoalescedFlush()
    }
  }

  // Reentrância segura na mesma cadeia assíncrona (evita deadlock quando um helper já chamado
  // dentro de uma mutação serializada também encapsula sua escrita em withSerializedDbMutation).
  if (insideSerializedMutation.getStore() === true) {
    return (async () => {
      const result = await fn()
      applyFlush()
      return result
    })()
  }

  currentPendingMutations += 1
  if (currentPendingMutations > maxPendingMutationsObserved) {
    maxPendingMutationsObserved = currentPendingMutations
  }

  const run = async (): Promise<T> => {
    serializedMutationsCount += 1
    const result = await insideSerializedMutation.run(true, () => fn())
    applyFlush()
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
