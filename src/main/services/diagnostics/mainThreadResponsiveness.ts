import { logger } from '../logging/logger'

/**
 * Diagnóstico de travamentos do processo principal.
 *
 * O processo principal do Electron atende todo o IPC da interface. Qualquer trabalho síncrono longo
 * (snapshot grande, leitura de disco, export do sql.js) congela a tela inteira enquanto roda.
 * Este módulo mede, sem alterar comportamento:
 *  - a parte síncrona de cada handler `ipcMain.handle` (o trecho que bloqueia a thread);
 *  - o tempo total até a resposta (inclui esperas assíncronas, que não bloqueiam);
 *  - pausas do event loop (timer atrasado), com os canais IPC em execução naquele momento.
 * Os eventos vão para o log diário (`ipc.slow_handler`, `main.event_loop_stall`).
 */

type IpcMainLike = {
  handle: (channel: string, listener: (...args: any[]) => unknown) => void
}

export interface IpcChannelLatencyStats {
  channel: string
  calls: number
  totalSyncMs: number
  maxSyncMs: number
  totalMs: number
  maxMs: number
  slowCalls: number
}

/** Bloqueio síncrono a partir do qual o handler é registrado no log. */
export const IPC_SLOW_SYNC_MS = 150
/** Resposta total a partir da qual o handler é registrado no log (mesmo sem bloquear a thread). */
export const IPC_SLOW_TOTAL_MS = 3_000
/** Atraso do timer de sondagem a partir do qual a pausa do event loop é registrada. */
export const EVENT_LOOP_STALL_MS = 250
const STALL_PROBE_INTERVAL_MS = 500
/** Evita inundar o log quando o mesmo canal fica lento a cada poll. */
const SLOW_LOG_COOLDOWN_MS = 30_000

const statsByChannel = new Map<string, IpcChannelLatencyStats>()
const inFlightChannels = new Map<number, string>()
const lastSlowLogAtByChannel = new Map<string, number>()
let inFlightSeq = 0
let installedOn: IpcMainLike | null = null
let stallTimer: ReturnType<typeof setInterval> | null = null
let lastSyncChannel: { channel: string; endedAt: number; syncMs: number } | null = null

function nowMs(): number {
  return performance.now()
}

function statsFor(channel: string): IpcChannelLatencyStats {
  let entry = statsByChannel.get(channel)
  if (!entry) {
    entry = { channel, calls: 0, totalSyncMs: 0, maxSyncMs: 0, totalMs: 0, maxMs: 0, slowCalls: 0 }
    statsByChannel.set(channel, entry)
  }
  return entry
}

function maybeLogSlow(channel: string, syncMs: number, totalMs: number, failed: boolean) {
  const slow = syncMs >= IPC_SLOW_SYNC_MS || totalMs >= IPC_SLOW_TOTAL_MS
  if (!slow) return
  const entry = statsFor(channel)
  entry.slowCalls += 1
  const now = Date.now()
  const last = lastSlowLogAtByChannel.get(channel) ?? 0
  if (now - last < SLOW_LOG_COOLDOWN_MS) return
  lastSlowLogAtByChannel.set(channel, now)
  logger.warn('ipc.slow_handler', {
    channel,
    blockingMs: Math.round(syncMs),
    totalMs: Math.round(totalMs),
    failed,
    calls: entry.calls,
    slowCalls: entry.slowCalls,
    maxBlockingMs: Math.round(entry.maxSyncMs),
  })
}

function record(channel: string, syncMs: number, totalMs: number, failed: boolean) {
  const entry = statsFor(channel)
  entry.calls += 1
  entry.totalSyncMs += syncMs
  entry.maxSyncMs = Math.max(entry.maxSyncMs, syncMs)
  entry.totalMs += totalMs
  entry.maxMs = Math.max(entry.maxMs, totalMs)
  maybeLogSlow(channel, syncMs, totalMs, failed)
}

function wrapListener(channel: string, listener: (...args: any[]) => unknown) {
  return function measuredIpcListener(this: unknown, ...args: unknown[]) {
    const id = ++inFlightSeq
    inFlightChannels.set(id, channel)
    const startedAt = nowMs()
    let result: unknown
    try {
      result = listener.apply(this, args)
    } catch (error) {
      const syncMs = nowMs() - startedAt
      inFlightChannels.delete(id)
      lastSyncChannel = { channel, endedAt: nowMs(), syncMs }
      record(channel, syncMs, syncMs, true)
      throw error
    }
    const syncMs = nowMs() - startedAt
    lastSyncChannel = { channel, endedAt: nowMs(), syncMs }
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      const finish = (failed: boolean) => {
        inFlightChannels.delete(id)
        record(channel, syncMs, nowMs() - startedAt, failed)
      }
      ;(result as PromiseLike<unknown>).then(
        () => finish(false),
        () => finish(true),
      )
      return result
    }
    inFlightChannels.delete(id)
    record(channel, syncMs, syncMs, false)
    return result
  }
}

/**
 * Envolve `ipcMain.handle` para medir todos os handlers registrados depois desta chamada.
 * Idempotente. Chamar antes de registrar os handlers.
 */
export function installIpcLatencyProbe(ipcMain: IpcMainLike): void {
  if (installedOn === ipcMain) return
  installedOn = ipcMain
  const originalHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel: string, listener: (...args: any[]) => unknown) =>
    originalHandle(channel, wrapListener(channel, listener))
}

/** Sonda de pausas do event loop do processo principal. Idempotente; o timer não segura o encerramento. */
export function startEventLoopStallMonitor(): void {
  if (stallTimer) return
  let expectedAt = nowMs() + STALL_PROBE_INTERVAL_MS
  let lastLogAt = 0
  stallTimer = setInterval(() => {
    const now = nowMs()
    const lagMs = now - expectedAt
    expectedAt = now + STALL_PROBE_INTERVAL_MS
    if (lagMs < EVENT_LOOP_STALL_MS) return
    const wall = Date.now()
    if (wall - lastLogAt < 5_000) return
    lastLogAt = wall
    // O canal que acabou de terminar de forma síncrona logo antes do tique é o suspeito mais provável.
    const recentSync =
      lastSyncChannel && now - lastSyncChannel.endedAt <= lagMs + STALL_PROBE_INTERVAL_MS
        ? { channel: lastSyncChannel.channel, blockingMs: Math.round(lastSyncChannel.syncMs) }
        : null
    logger.warn('main.event_loop_stall', {
      stallMs: Math.round(lagMs),
      inFlightIpc: [...new Set(inFlightChannels.values())].slice(0, 10),
      recentBlockingIpc: recentSync,
    })
  }, STALL_PROBE_INTERVAL_MS)
  stallTimer.unref?.()
}

export function stopEventLoopStallMonitor(): void {
  if (stallTimer) clearInterval(stallTimer)
  stallTimer = null
}

/** Canais IPC ordenados pelo tempo total de bloqueio da thread principal. */
export function getIpcLatencyReport(limit = 25): IpcChannelLatencyStats[] {
  return [...statsByChannel.values()]
    .sort((a, b) => b.totalSyncMs - a.totalSyncMs)
    .slice(0, limit)
    .map((entry) => ({
      ...entry,
      totalSyncMs: Math.round(entry.totalSyncMs),
      maxSyncMs: Math.round(entry.maxSyncMs),
      totalMs: Math.round(entry.totalMs),
      maxMs: Math.round(entry.maxMs),
    }))
}

/** Registra o resumo acumulado no log (útil ao fechar o app). */
export function logIpcLatencyReport(reason: string): void {
  const top = getIpcLatencyReport(15).filter((entry) => entry.totalSyncMs > 0)
  if (top.length === 0) return
  logger.info('ipc.latency_report', { reason, top })
}

/** Somente testes. */
export function resetMainThreadResponsivenessForTests(): void {
  stopEventLoopStallMonitor()
  statsByChannel.clear()
  inFlightChannels.clear()
  lastSlowLogAtByChannel.clear()
  installedOn = null
  lastSyncChannel = null
  inFlightSeq = 0
}
